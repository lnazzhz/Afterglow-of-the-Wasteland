/**
 * 数值模拟器入口（纯 Node，零前端依赖）。
 *
 * 用法：
 *   node sim/runner.ts --days 30 --seed 1234 --mode standard
 *   node sim/runner.ts --days 300 --seed 1234
 *
 * 输出五项核心指标（design/gdd/01 与 数值骨架 第 8 节）：
 *   1 产出曲线  2 物资通胀  3 掉落分布  4 死亡与损失率  5 三轴进度同期
 *
 * 设计约束：不 import 任何 Vue / Pinia / DOM。数据表通过 readText 注入。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadTables } from '../src/core/data/loader.ts'
import type { TableSources } from '../src/core/data/loader.ts'
import { autoUpgradeDaily, computeDay, createInitialState } from '../src/core/economy/production.ts'
import { defenseMitigation } from '../src/core/disaster/disaster.ts'
import { maxDeviation, sampleDistribution, targetForDepth } from '../src/core/loot/loot.ts'
import { gainFactor, lossRate } from '../src/core/offline/offline.ts'
import { createRng } from '../src/core/rng.ts'
import { snapshotAll } from '../src/core/progression/axes.ts'
import type { DifficultyId, GameState, Tables } from '../src/core/types.ts'

// ---------------------------------------------------------------- 参数

interface Args {
  days: number
  seed: number
  mode: DifficultyId
  calibrate: boolean
}

function parseArgs(argv: string[]): Args {
  const args: Args = { days: 30, seed: 1234, mode: 'standard', calibrate: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--days') args.days = Number(argv[++i])
    else if (a === '--seed') args.seed = Number(argv[++i])
    else if (a === '--mode') args.mode = argv[++i] as DifficultyId
    else if (a === '--calibrate') args.calibrate = true
  }
  if (!Number.isFinite(args.days) || args.days < 1) throw new Error('--days 必须是正整数')
  if (!Number.isFinite(args.seed)) throw new Error('--seed 必须是数字')
  const modes: DifficultyId[] = ['easy', 'standard', 'advanced', 'wasteland']
  if (!modes.includes(args.mode)) throw new Error(`--mode 必须是 ${modes.join(' / ')}`)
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

/** 中文字符占两个显示宽度，padStart/padEnd 按字符数算会导致表格错位 */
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

// ---------------------------------------------------------------- 校准

/**
 * 由「目标通关天数」反推三轴阈值。
 * 思路：跑满目标天数后读取各轴最终进度 P，按 0 / 15% / 35% / 60% / 100% 切五段。
 * 这样三轴会在同一天（目标天数）到达第 5 段，同期差值由构造保证为 0。
 * 阈值不该拍脑袋——它应该由目标解出来。
 */
function printCalibration(tables: Tables, state: GameState): void {
  const days = state.day - 1
  title(`校准模式 · 按「第 ${days} 天三轴同到第 5 段」反推阈值`)

  const ratios = [0, 0.15, 0.35, 0.6, 1]
  const out: Record<string, number[]> = {}

  for (const axis of tables.axes.axes) {
    const p = state.axisProgress[axis.id] ?? 0
    // 用 floor 而不是 round：round 可能把阈值抬高到当天进度之上，
    // 造成"第 1440 天差 0.2 点没到第 5 段"这种荒唐结果。
    const thresholds = axis.stages.map((_, i) => Math.floor(p * (ratios[i] ?? 1)))
    out[axis.id] = thresholds
    console.log(`${pad(axis.name, 12)} 第 ${days} 天进度 ${pad(fmt(p), 10, true)}  →  阈值 ${thresholds.join(' / ')}`)
  }

  console.log('\n把下面的 threshold 数组填回 assets/data/axes.json（阶段名保持不变）：')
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

  title(`废土 · 数值模拟器 v0  |  ${args.days} 天 / seed ${args.seed} / ${args.mode}`)

  if (issues.length > 0) {
    console.log(`数据表校验失败（${issues.length} 项）：`)
    for (const i of issues) console.log(`  [${i.table}] ${i.path}: ${i.message}`)
    process.exitCode = 1
    return
  }
  console.log('数据表校验：通过')

  const rng = createRng(args.seed)
  const state = createInitialState(tables)

  // ---- 跑循环 ----
  interface Snap {
    day: number
    totalRes: number
    facilityLevels: number
    disasters: number
  }
  const snaps: Snap[] = []
  const producedTotal: Record<string, number> = {}
  const startRes = Object.values(state.resources).reduce((a, b) => a + b, 0)
  // 第 0 天基线：没有它就算不出通胀率
  snaps.push({ day: 0, totalRes: startRes, facilityLevels: 0, disasters: 0 })
  let potentialLossSum = 0
  let potentialLossDays = 0
  let bigDisasterActive = false

  // 记录每条轴各阶段的到达天
  const stageDays: Record<string, Record<number, number>> = {}
  for (const a of tables.axes.axes) stageDays[a.id] = { 1: 1 }

  for (let day = 1; day <= args.days; day++) {
    const beforeProgress = { ...state.axisProgress }
    const report = computeDay(state, tables, args.mode, rng, bigDisasterActive)
    autoUpgradeDaily(state, tables)

    // 记录跃迁天
    for (const axis of tables.axes.axes) {
      const before = beforeProgress[axis.id] ?? 0
      const after = state.axisProgress[axis.id] ?? 0
      for (const s of axis.stages) {
        if (s.threshold > 0 && before < s.threshold && after >= s.threshold && !stageDays[axis.id][s.id]) {
          stageDays[axis.id][s.id] = state.day - 1
        }
      }
    }

    // 灾变状态跟踪（大灾变当天不允许叠加）
    bigDisasterActive = report.disaster?.kind === 'big'

    // 记录潜在离线损失率（按当天防御水平）
    potentialLossSum += lossRate(defenseMitigation(tables, state.facilityLevels), tables.constants.offline)
    potentialLossDays += 1

    for (const [id, n] of Object.entries(report.produced)) {
      producedTotal[id] = (producedTotal[id] ?? 0) + n
    }

    if (day % 30 === 0 || day === args.days) {
      snaps.push({
        day,
        totalRes: Object.values(state.resources).reduce((a, b) => a + b, 0),
        facilityLevels: Object.values(state.facilityLevels).reduce((a, b) => a + b, 0),
        disasters: state.stats.disasters,
      })
    }
  }

  // ---------------- 校准模式：反推三轴阈值 ----------------
  if (args.calibrate) {
    printCalibration(tables, state)
    return
  }

  // ---------------- 指标 1：产出曲线 ----------------
  title('指标 1 · 产出曲线（每 30 天快照）')
  console.log(`${pad('天', 6)}${pad('资源总量', 14, true)}${pad('设施等级和', 14, true)}${pad('累计灾变', 12, true)}`)
  for (const s of snaps) {
    console.log(`${pad(s.day, 6)}${pad(fmt(s.totalRes), 14, true)}${pad(s.facilityLevels, 14, true)}${pad(s.disasters, 12, true)}`)
  }

  // ---------------- 指标 2：物资通胀 ----------------
  title('指标 2 · 物资通胀（目标：30 天增长 ≤ 50%）')
  const growth: Array<{ from: number; to: number; ratio: number }> = []
  for (let i = 1; i < snaps.length; i++) {
    const prev = snaps[i - 1]
    const cur = snaps[i]
    const ratio = prev.totalRes > 0 ? (cur.totalRes - prev.totalRes) / prev.totalRes : 0
    growth.push({ from: prev.day, to: cur.day, ratio })
  }
  for (const g of growth) {
    console.log(`  第 ${pad(g.from, 3)} → ${pad(g.to, 3)} 天：${pad((g.ratio * 100).toFixed(1), 6, true)}%`)
  }
  const first30 = growth.find((g) => g.from === 0 || g.from === 1)
  if (first30) {
    const ok = first30.ratio <= 0.5
    console.log(`  首个 30 天是否 ≤ 50%：${ok ? 'PASS' : 'FAIL'}`)
  }

  // ---------------- 指标 3：掉落分布 ----------------
  title('指标 3 · 掉落分布（深度 3，10000 次；目标偏差 ≤ ±2%）')
  const lootRng = createRng(args.seed + 999)
  const dist = sampleDistribution(tables.loot, 3, 10000, lootRng)
  const target3 = targetForDepth(tables.loot, 3)
  const dev = maxDeviation(dist, target3)
  console.log(`${pad('稀有度', 10)}${pad('实际%', 10, true)}${pad('目标%', 10, true)}${pad('偏差', 10, true)}`)
  for (const r of tables.loot.rarities) {
    const target = target3[r.id] ?? 0
    console.log(`${pad(r.name, 10)}${pad(fmt(dist[r.id] ?? 0, 2), 10, true)}${pad(fmt(target, 2), 10, true)}${pad(fmt((dist[r.id] ?? 0) - target, 2), 10, true)}`)
  }
  console.log(`  最大偏差：${fmt(dev, 2)} 个百分点 → ${dev <= 2 ? 'PASS' : 'FAIL'}`)

  // ---------------- 指标 4：死亡与损失率 ----------------
  title('指标 4 · 离线损失率（目标区间 10%–30%）')
  const avgLoss = potentialLossDays > 0 ? potentialLossSum / potentialLossDays : 0
  const mitAtEnd = defenseMitigation(tables, state.facilityLevels)
  const lrAtEnd = lossRate(mitAtEnd, tables.constants.offline)
  console.log(`  平均损失率：${fmt(avgLoss * 100)}%`)
  console.log(`  末期防御减免：${fmt(mitAtEnd * 100)}%  → 末期损失率：${fmt(lrAtEnd * 100)}%`)
  console.log(`  离线收益系数：8h → ${fmt(gainFactor(8, 8, tables.constants.offline), 3)}；24h → ${fmt(gainFactor(24, 24, tables.constants.offline), 3)}；48h（上限 24h）→ ${fmt(gainFactor(48, 24, tables.constants.offline), 3)}`)
  const lossOk = avgLoss >= 0.1 && avgLoss <= 0.3
  console.log(`  是否落在 10%–30%：${lossOk ? 'PASS' : 'FAIL'}`)

  // ---------------- 指标 5：三轴进度同期 ----------------
  title('指标 5 · 三轴进度同期（目标：三轴到第 5 段相差 ≤ 30%）')
  const finalSnap = snapshotAll(tables.axes, state.axisProgress)
  console.log(`${pad('轴', 12)}${pad('进度', 10, true)}${pad('当前阶段', 20)}${pad('下一阶段', 20)}`)
  for (const s of finalSnap) {
    console.log(`${pad(s.name, 12)}${pad(fmt(s.progress), 10, true)}${pad(`${s.stage}. ${s.stageName}`, 20)}${pad(s.maxed ? '（已满级）' : (s.nextStageName ?? '-'), 20)}`)
  }

  const finals: number[] = []
  for (const a of tables.axes.axes) {
    const days5 = stageDays[a.id][5]
    console.log(`  ${pad(a.name, 12)} 第 5 段到达：${days5 ? `第 ${days5} 天` : '未到达'}`)
    if (days5) finals.push(days5)
  }
  if (finals.length === tables.axes.axes.length) {
    const max = Math.max(...finals)
    const min = Math.min(...finals)
    const div = max > 0 ? (max - min) / max : 0
    console.log(`  同期差值：${fmt(div * 100)}% → ${div <= 0.3 ? 'PASS' : 'FAIL'}`)
  } else {
    console.log('  同期差值：无法评估（存在未到第 5 段的轴）')
  }

  // ---------------- 汇总 ----------------
  title('汇总')
  const totalProduced = Object.values(producedTotal).reduce((a, b) => a + b, 0)
  const endRes = Object.values(state.resources).reduce((a, b) => a + b, 0)
  console.log(`  起始资源总量：${fmt(startRes)}  末期：${fmt(endRes)}  累计产出：${fmt(totalProduced)}`)
  console.log(`  累计灾变：${state.stats.disasters}（大灾变 ${state.stats.bigDisasters}）  警告次数：${state.stats.warnings}`)
  console.log(`  最终人口：${state.population}  士气：${fmt(state.morale)}  理智：${fmt(state.sanity)}`)

  const negative = Object.entries(state.resources).filter(([, v]) => !Number.isFinite(v) || v < 0)
  if (negative.length > 0) {
    console.log(`  异常资源：${negative.map(([k]) => k).join(', ')}`)
    process.exitCode = 1
  }

  console.log('\n提示：本报告数值来自 assets/data 的占位值，不是平衡结论。')
}

main()
