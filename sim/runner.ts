/**
 * 数值模拟器入口（纯 Node，零前端依赖）。
 *
 * 用法：
 *   node sim/runner.ts --days 1440 --seed 1234 --mode standard            机器人按「每天 36 次主动行动」游玩
 *   node sim/runner.ts --days 1440 --actions 0                            完全挂机（只自动建造）
 *   node sim/runner.ts --days 1440 --actions 108                          重度玩家
 *   node sim/runner.ts --days 1440 --legacy                                W2 的纯挂机循环（校准阈值用）
 *   node sim/runner.ts --days 1440 --legacy --calibrate                   反推三轴阈值
 *   node sim/runner.ts --days 1440 --json sim/out/run.json                把结果写成 JSON，方便对比
 *
 * 输出七项指标：
 *   1 战力曲线  2 资源与通胀  3 掉落分布  4 损失与倒下  5 三轴进度同期
 *   6 主动与挂机占比  7 变异占比 / 资源浪费 / 电力停摆
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadTables } from '../src/core/data/loader.ts'
import type { TableSources } from '../src/core/data/loader.ts'
import { autoUpgradeDaily, baseAxisStage, capacityOf, computeDay, createInitialState } from '../src/core/economy/production.ts'
import { defenseMitigation } from '../src/core/disaster/disaster.ts'
import { maxDeviation, sampleDistribution, targetForDepth } from '../src/core/loot/loot.ts'
import { gainFactor, lossRate } from '../src/core/offline/offline.ts'
import { createRng } from '../src/core/rng.ts'
import { snapshotAll } from '../src/core/progression/axes.ts'
import { mutationPowerTotal } from '../src/core/items/mutations.ts'
import { gearPowerTotal, playerPower, powerBreakdown } from '../src/core/combat/stats.ts'
import { runBot } from './bot.ts'
import type { BotOptions } from './bot.ts'
import type { DifficultyId, GameState, Tables } from '../src/core/types.ts'

// ---------------------------------------------------------------- 参数

interface Args {
  days: number
  seed: number
  mode: DifficultyId
  actions: number
  patrol: number
  margin: number
  patrolMargin: number
  upgrades: number
  legacy: boolean
  calibrate: boolean
  json: string | null
}

const MODES: DifficultyId[] = ['easy', 'standard', 'advanced', 'wasteland']

function parseArgs(argv: string[]): Args {
  const args: Args = { days: 1440, seed: 1234, mode: 'standard', actions: 24, patrol: 0.5, margin: 0.8, patrolMargin: 1.0, upgrades: 3, legacy: false, calibrate: false, json: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--days') args.days = Number(argv[++i])
    else if (a === '--seed') args.seed = Number(argv[++i])
    else if (a === '--mode') args.mode = argv[++i] as DifficultyId
    else if (a === '--actions') args.actions = Number(argv[++i])
    else if (a === '--patrol') args.patrol = Number(argv[++i])
    else if (a === '--margin') args.margin = Number(argv[++i])
    else if (a === '--patrol-margin') args.patrolMargin = Number(argv[++i])
    else if (a === '--upgrades') args.upgrades = Number(argv[++i])
    else if (a === '--legacy') args.legacy = true
    else if (a === '--calibrate') args.calibrate = true
    else if (a === '--json') args.json = argv[++i]
  }
  if (!Number.isFinite(args.days) || args.days < 1) throw new Error('--days 必须是正整数')
  if (!Number.isFinite(args.seed)) throw new Error('--seed 必须是数字')
  if (!MODES.includes(args.mode)) throw new Error(`--mode 必须是 ${MODES.join(' / ')}`)
  return args
}

// ---------------------------------------------------------------- 输出工具

const W = 78

function hr(ch = '-') {
  return ch.repeat(W)
}

function title(text: string) {
  console.log('\n' + hr('='))
  console.log(text)
  console.log(hr('='))
}

/** 中文字符占两个显示宽度 */
function displayWidth(s: string): number {
  let w = 0
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0
    const wide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6)
    w += wide ? 2 : 1
  }
  return w
}

function pad(s: string | number, n: number, right = false): string {
  const str = String(s)
  const fill = Math.max(0, n - displayWidth(str))
  return right ? ' '.repeat(fill) + str : str + ' '.repeat(fill)
}

function fmt(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return 'NaN'
  return n.toFixed(digits)
}

function verdict(ok: boolean): string {
  return ok ? 'PASS' : 'FAIL'
}

// ---------------------------------------------------------------- W2 纯挂机循环

/** W2 的循环：每天结算一次，每天最多自动升级一座设施。三轴阈值就是按它校准的 */
function runLegacyIdle(tables: Tables, args: Args): GameState {
  const state = createInitialState(tables)
  const rng = createRng(args.seed)
  let big = false
  for (let day = 1; day <= args.days; day++) {
    const report = computeDay(state, tables, args.mode, rng, big)
    autoUpgradeDaily(state, tables)
    big = report.disaster?.kind === 'big'
  }
  return state
}

function printCalibration(tables: Tables, state: GameState): void {
  const days = state.day - 1
  title(`校准模式 · 按「第 ${days} 天三轴同到第 5 段」反推阈值`)
  const ratios = tables.axes.calibration?.ratios ?? [0, 0.15, 0.35, 0.6, 1]
  const out: Record<string, number[]> = {}
  for (const axis of tables.axes.axes) {
    const p = state.axisProgress[axis.id] ?? 0
    const thresholds = axis.stages.map((_, i) => Math.floor(p * (ratios[i] ?? 1)))
    out[axis.id] = thresholds
    console.log(`${pad(axis.name, 12)} 第 ${days} 天进度 ${pad(fmt(p), 10, true)}  →  阈值 ${thresholds.join(' / ')}`)
  }
  console.log('\n把下面的 threshold 填回 assets/data/axes.json（阶段名保持不变）：')
  console.log(JSON.stringify(out, null, 2))
}

// ---------------------------------------------------------------- 主流程

function main(): void {
  const args = parseArgs(process.argv.slice(2))
  const root = fileURLToPath(new URL('..', import.meta.url))
  const sources: TableSources = {
    readText(relPath: string) {
      return readFileSync(join(root, relPath), 'utf8')
    },
  }
  const { tables, issues } = loadTables(sources)
  if (issues.length > 0) {
    console.log(`数据表校验失败（${issues.length} 项）：`)
    for (const i of issues) console.log(`  [${i.table}] ${i.path}: ${i.message}`)
    process.exitCode = 1
    return
  }

  const checks: Array<[string, boolean, string]> = []

  if (args.legacy) {
    const state = runLegacyIdle(tables, args)
    if (args.calibrate) {
      printCalibration(tables, state)
      return
    }
    title(`废土 · 纯挂机基线  |  ${args.days} 天 / seed ${args.seed} / ${args.mode}`)
    for (const s of snapshotAll(tables.axes, state.axisProgress)) {
      console.log(`  ${pad(s.name, 12)} 进度 ${pad(fmt(s.progress), 10, true)}  ${s.stage}. ${s.stageName}`)
    }
    return
  }

  if (args.calibrate) {
    const opts: BotOptions = {
      mode: args.mode,
      seed: args.seed,
      days: args.days,
      actionsPerDay: args.actions,
      patrolShare: args.patrol,
      dungeonMargin: args.margin,
      patrolMargin: args.patrolMargin,
      upgradesPerDay: args.upgrades,
    }
    const report = runBot(tables, opts)
    printCalibration(tables, report.state)
    return
  }

  const opts: BotOptions = {
    mode: args.mode,
    seed: args.seed,
    days: args.days,
    actionsPerDay: args.actions,
    patrolShare: args.patrol,
    dungeonMargin: args.margin,
    patrolMargin: args.patrolMargin,
    upgradesPerDay: args.upgrades,
  }
  const started = performance.now()
  const report = runBot(tables, opts)
  const elapsed = performance.now() - started
  const { state } = report

  title(`废土 · 数值模拟器 v0.3  |  ${args.days} 天 / seed ${args.seed} / ${args.mode} / 每天 ${args.actions} 次主动行动`)
  console.log(`数据表校验：通过    用时 ${fmt(elapsed, 0)} ms`)

  // ---------------- 进度总览 ----------------
  title('进度总览')
  const mainTotal = tables.quests.main.length
  console.log(`  主线：完成 ${Math.min(state.questIndex, mainTotal)}/${mainTotal}${report.storyEndDay ? `，第 ${report.storyEndDay} 天打穿旧世核心` : '，没有打穿'}`)
  console.log(`  存活：${state.alive ? '是' : '否（档案已抹去）'}    倒下 ${report.defeats} 次    打了 ${state.stats.battles} 场，赢 ${state.stats.wins} 场`)
  console.log(`  清理的副本：${state.clearedDungeons.length}/${tables.quests.dungeons.length}    解锁的最深区域：${state.regionDepth}    人口：${state.population}`)
  console.log(`  主动行动 ${state.stats.actions} 次，折合现实 ${fmt(report.realMinutes / 60, 1)} 小时`)
  const stages = Object.entries(report.playerStageDays)
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([s, d]) => `第 ${s} 阶段→第 ${d} 天`)
    .join('，')
  console.log(`  属性成长：${stages}`)
  checks.push(['主线可以打穿', report.storyEndDay !== null, report.storyEndDay ? `第 ${report.storyEndDay} 天` : '未打穿'])

  // ---------------- 指标 1：战力曲线 ----------------
  title('指标 1 · 战力曲线（每 30 天）')
  console.log(`${pad('天', 8)}${pad('个人战力', 12, true)}${pad('成长阶段', 12, true)}${pad('区域深度', 12, true)}${pad('人口', 8, true)}`)
  for (const p of report.powerCurve) {
    console.log(`${pad(p.day, 8)}${pad(p.power, 12, true)}${pad(p.stage, 12, true)}${pad(p.depth, 12, true)}${pad(p.population, 8, true)}`)
  }
  const growthOk = report.powerCurve.length > 1 && report.powerCurve[report.powerCurve.length - 1].power > report.powerCurve[0].power
  checks.push(['战力随时间成长', growthOk, `末期 ${report.powerCurve.at(-1)?.power ?? 0}`])

  // ---------------- 指标 2：资源与通胀 ----------------
  title('指标 2 · 资源与通胀（九种资源受仓储上限硬约束；瓶盖是货币，不计入通胀）')
  const resTotal = tables.resources.resources.reduce((a, r) => a + (state.resources[r.id] ?? 0), 0)
  const caps = state.resources['caps'] ?? 0
  const startTotal = [...tables.resources.resources, ...tables.resources.currencies].reduce((a, r) => a + r.startAmount, 0)
  console.log(`  起始库存总量：${fmt(startTotal)}    末期资源存量：${fmt(resTotal)}    瓶盖：${fmt(caps, 0)}`)
  console.log(`  设施等级：${tables.facilities.facilities.map((f) => `${f.name} ${state.facilityLevels[f.id] ?? 0}`).join('，')}`)
  let withinCaps = true
  for (const r of tables.resources.resources) {
    const cap = capacityOf(tables, state.facilityLevels, r.id, baseAxisStage(state, tables))
    const stock = state.resources[r.id] ?? 0
    if (stock > cap + 0.01) withinCaps = false
  }
  const last = report.powerCurve.at(-1)
  const first = report.powerCurve[0]
  const growth = first && last && report.powerCurve.length > 1 ? (resTotal - first.resTotal) / Math.max(1, first.resTotal) : 0
  if (report.powerCurve.length > 1) console.log(`  全程资源存量增长：${fmt(growth * 100, 0)}%（首日 ${fmt(first?.resTotal ?? 0)} → 末期 ${fmt(resTotal)}）`)
  checks.push(['每种资源都不超过仓储上限', withinCaps, ''])
  const prev = report.powerCurve.at(-2)?.resTotal ?? resTotal
  const lastGrowth = prev > 0 ? (resTotal - prev) / prev : 0
  if (report.powerCurve.length > 1) console.log(`  最后 30 天资源存量增长：${fmt(lastGrowth * 100, 0)}%`)
  checks.push(['最后 30 天存量增长 ≤ 50%（通胀受控）', lastGrowth <= 0.5, `${fmt(lastGrowth * 100, 0)}%`])

  // ---------------- 指标 3：掉落分布 ----------------
  title('指标 3 · 掉落分布（深度 3，10000 次；目标偏差 ≤ ±2%）')
  const dist = sampleDistribution(tables.loot, 3, 10000, createRng(args.seed + 999))
  const target3 = targetForDepth(tables.loot, 3)
  const dev = maxDeviation(dist, target3)
  console.log(`${pad('稀有度', 10)}${pad('实际%', 10, true)}${pad('目标%', 10, true)}${pad('偏差', 10, true)}`)
  for (const r of tables.loot.rarities) {
    const target = target3[r.id] ?? 0
    console.log(`${pad(r.name, 10)}${pad(fmt(dist[r.id] ?? 0, 2), 10, true)}${pad(fmt(target, 2), 10, true)}${pad(fmt((dist[r.id] ?? 0) - target, 2), 10, true)}`)
  }
  console.log(`  最大偏差：${fmt(dev, 2)} 个百分点 → ${verdict(dev <= 2)}`)
  checks.push(['掉落分布偏差 ≤ 2 个百分点', dev <= 2, `${fmt(dev, 2)}`])

  // ---------------- 指标 4：损失与倒下 ----------------
  title('指标 4 · 损失与倒下')
  const mitigation = defenseMitigation(tables, state.facilityLevels)
  const lr = lossRate(mitigation, tables.constants.offline)
  console.log(`  末期防御减免：${fmt(mitigation * 100)}%  →  离线损失率：${fmt(lr * 100)}%（目标区间 10%–30%）`)
  console.log(`  离线收益系数：8h → ${fmt(gainFactor(8, 8, tables.constants.offline), 3)}；24h → ${fmt(gainFactor(24, 24, tables.constants.offline), 3)}`)
  console.log(`  灾变 ${state.stats.disasters} 次（大灾变 ${state.stats.bigDisasters}），倒下 ${report.defeats} 次`)
  const lossOk = lr >= 0.1 && lr <= 0.3
  console.log(`  损失率是否落在 10%–30%：${verdict(lossOk)}`)
  checks.push(['离线损失率在 10%–30%', lossOk, `${fmt(lr * 100)}%`])
  const deathRuleOk = args.mode !== 'wasteland' ? report.defeats < Math.max(5, state.stats.battles * 0.1) : true
  checks.push(['倒下次数可控（少于战斗数的 10%）', deathRuleOk, `${report.defeats}/${state.stats.battles}`])

  // ---------------- 指标 5：三轴进度同期 ----------------
  title('指标 5 · 三轴进度同期（目标：三轴到第 5 段的时间相差 ≤ 30%）')
  for (const s of snapshotAll(tables.axes, state.axisProgress)) {
    const days = report.stageDays[s.id]?.[5]
    console.log(`  ${pad(s.name, 12)} 进度 ${pad(fmt(s.progress), 10, true)}  ${s.stage}. ${s.stageName}    到第 5 段：${days ? `第 ${days} 天` : '未到达'}`)
  }
  const finals = tables.axes.axes.map((a) => report.stageDays[a.id]?.[5]).filter((d): d is number => !!d)
  if (finals.length === tables.axes.axes.length) {
    const div = (Math.max(...finals) - Math.min(...finals)) / Math.max(...finals)
    console.log(`  同期差值：${fmt(div * 100)}% → ${verdict(div <= 0.3)}`)
    checks.push(['三轴同期差值 ≤ 30%', div <= 0.3, `${fmt(div * 100)}%`])
  } else {
    console.log('  同期差值：无法评估（存在未到第 5 段的轴）')
    checks.push(['三轴在限定天数内都到第 5 段', false, `${finals.length}/${tables.axes.axes.length}`])
  }

  // ---------------- 指标 6：主动与挂机 ----------------
  title('指标 6 · 主动与挂机占比')
  const active = state.counters['activeYield'] ?? 0
  const passive = state.counters['passiveYield'] ?? 0
  const total = active + passive
  console.log(`  主动行动产出：${fmt(active)}    挂机产出：${fmt(passive)}    主动占比：${fmt(total > 0 ? (active / total) * 100 : 0)}%`)
  console.log(`  行动次数：${Object.entries(report.actions)
    .map(([k, v]) => `${k} ${v}`)
    .join('，')}`)
  console.log('  目标：每天主动行动 36 次时，主动产出明显高于挂机，但挂机仍占相当一部分。')
  checks.push(['主动行动确实有产出', args.actions === 0 || active > 0, `${fmt(active)}`])

  // ---------------- 指标 7：交叉依赖 ----------------
  title('指标 7 · 变异占比 / 资源浪费 / 电力停摆')
  const pb = powerBreakdown(state, tables)
  console.log(`  战力构成：属性 ${fmt(pb.base)} + 装备 ${fmt(pb.gear)} + 变异 ${fmt(pb.mutation)}，状态修正 ×${fmt(pb.status, 2)} → ${fmt(pb.total)}`)
  if (pb.total > 0) console.log(`  变异占战力：${fmt((pb.mutation / (pb.base + pb.gear + pb.mutation)) * 100)}%    装备占：${fmt((pb.gear / (pb.base + pb.gear + pb.mutation)) * 100)}%`)
  const slots = state.mutations.filter((m) => !!m).length
  if (slots > 0) {
    const withSet = mutationPowerTotal(state, tables)
    const noSet = tables.mutations.list.filter((m) => state.mutations.includes(m.id)).reduce((a, m) => a + m.power, 0)
    const bonus = (withSet - noSet) / Math.max(1, pb.base + pb.gear + noSet)
    console.log(`  同系集满时的额外战力：+${fmt(bonus * 100)}%（N1 目标：与装备相比偏差不超过 ±25%）`)
  }
  const wastedIds = Object.keys(state.counters).filter((k) => k.startsWith('wasted_'))
  if (wastedIds.length > 0) {
    console.log(`  因为装不下而浪费：${wastedIds
      .map((k) => `${k.slice('wasted_'.length)} ${fmt(state.counters[k], 0)}`)
      .join('，')}`)
  } else {
    console.log('  因为装不下而浪费：0')
  }
  console.log(`  电力完全停摆的小时数：${fmt(state.counters['powerDeadlockHours'] ?? 0, 0)}（N7 目标：不会因为没电而卡死）`)
  checks.push(['没有因缺电而长期停摆', (state.counters['powerDeadlockHours'] ?? 0) < args.days, `${fmt(state.counters['powerDeadlockHours'] ?? 0, 0)} 小时`])
  void gearPowerTotal
  void playerPower

  // ---------------- 汇总 ----------------
  title('汇总')
  let failed = 0
  for (const [name, ok, detail] of checks) {
    if (!ok) failed += 1
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `（${detail}）` : ''}`)
  }
  console.log(`\n${checks.length - failed}/${checks.length} 项通过。`)

  if (args.json) {
    const out = {
      args,
      storyEndDay: report.storyEndDay,
      defeats: report.defeats,
      battles: state.stats.battles,
      wins: state.stats.wins,
      stageDays: report.stageDays,
      playerStageDays: report.playerStageDays,
      powerCurve: report.powerCurve,
      power: powerBreakdown(state, tables),
      activeYield: active,
      passiveYield: passive,
      actions: report.actions,
      realMinutes: report.realMinutes,
      counters: state.counters,
      checks,
    }
    const path = join(root, args.json)
    mkdirSync(join(root, args.json, '..'), { recursive: true })
    writeFileSync(path, JSON.stringify(out, null, 2) + '\n', 'utf8')
    console.log(`结果已写入 ${args.json}`)
  }

  if (failed > 0) process.exitCode = 1
}

main()
