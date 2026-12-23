/**
 * 零依赖自检（替代 W1 无法安装的 Vitest）。
 *
 * 背景：本机没有 npm、也连不上 npm registry，装不了 Vitest。
 * 这份脚本用最朴素的断言先把"该被验证的东西"钉住；
 * 网络恢复后，这批断言会原样搬进 tests/*.spec.ts，逻辑不变。
 *
 * 用法：node sim/selftest.ts
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadTables } from '../src/core/data/loader.ts'
import type { TableSources } from '../src/core/data/loader.ts'
import { validateTables } from '../src/core/data/validate.ts'
import { autoUpgradeDaily, computeDay, createInitialState } from '../src/core/economy/production.ts'
import { defenseMitigation, rollDisaster } from '../src/core/disaster/disaster.ts'
import { maxDeviation, sampleDistribution, targetForDepth, weightsForDepth } from '../src/core/loot/loot.ts'
import { gainFactor, lossRate, settleOffline } from '../src/core/offline/offline.ts'
import { createRng } from '../src/core/rng.ts'
import { snapshot, stageOf } from '../src/core/progression/axes.ts'
import {
  applyStage,
  ceilingFor,
  changeCur,
  createAttributes,
  damageCap,
  invariantViolations,
  restoreCap,
} from '../src/core/attributes/attributes.ts'
import { canScrap, degrade, durabilityMultiplier, isUsable, itemPower, repairDurability } from '../src/core/items/quality.ts'
import { canAttach, detach, scrap, transfer } from '../src/core/items/parts.ts'
import type { EquipItem, Part } from '../src/core/items/parts.ts'
import { advanceClock, createClock, daysFromRealHours, drainDue, pushEvent } from '../src/core/time/time.ts'
import { rollGear, gearStats, equipItem, unequipItem, dismantleItem } from '../src/core/items/gear.ts'
import { canInstall, installMutation, mutationPowerTotal, rollMutationDrop } from '../src/core/items/mutations.ts'
import { playerCombatant, threatLevel } from '../src/core/combat/stats.ts'
import { resolveBattle, damageDealt } from '../src/core/combat/combat.ts'
import { buildBattleReport } from '../src/core/combat/report.ts'
import { createNewGame, SAVE_VERSION } from '../src/core/game/state.ts'
import { serialize, deserialize, roundTripConsistent } from '../src/core/save/save.ts'
import { planPower, capacityOf } from '../src/core/economy/production.ts'
import { populationCap, driftMorale, moraleFactor } from '../src/core/base/survivors.ts'
import { hungerPenalty, radiationCapMult, applyHourlyConditions } from '../src/core/survival/conditions.ts'
import type { GameState } from '../src/core/types.ts'

import type { DayEvent } from '../src/core/time/time.ts'

// ---------------------------------------------------------------- 断言框架

let passed = 0
const failures: string[] = []

function check(name: string, condition: boolean, detail?: string): void {
  if (condition) {
    passed += 1
    console.log(`  PASS  ${name}`)
  } else {
    failures.push(name + (detail ? ` （${detail}）` : ''))
    console.log(`  FAIL  ${name}${detail ? ` （${detail}）` : ''}`)
  }
}

function section(title: string): void {
  console.log(`\n[${title}]`)
}

// ---------------------------------------------------------------- 准备

const root = fileURLToPath(new URL('..', import.meta.url))
const sources: TableSources = {
  readText(relPath: string) {
    return readFileSync(join(root, relPath), 'utf8')
  },
}

const { tables, issues } = loadTables(sources)

// ---------------------------------------------------------------- 1 数据表

section('数据表校验')

check('正式数据表应零问题', issues.length === 0, issues.map((i) => `${i.table}/${i.path}`).join(', '))

{
  const bad = structuredClone(tables)
  bad.resources.resources.push({ ...bad.resources.resources[0] })
  const found = validateTables(bad).some((i) => i.message.includes('id 重复'))
  check('重复资源 id 应被发现', found)
}

{
  const bad = structuredClone(tables)
  bad.axes.axes[0].stages[2].threshold = 0
  const found = validateTables(bad).some((i) => i.message.includes('严格递增'))
  check('非递增的轴阈值应被发现', found)
}

{
  const bad = structuredClone(tables)
  bad.facilities.facilities[0].baseCost['unobtainium'] = 5
  const found = validateTables(bad).some((i) => i.path.includes('unobtainium') && i.message.includes('不存在的资源'))
  check('设施引用不存在的资源应被发现', found)
}

{
  const bad = structuredClone(tables)
  bad.constants.difficulty.standard.smallDisasterChance = 1.5
  const found = validateTables(bad).some((i) => i.message.includes('[0,1]'))
  check('概率越界应被发现', found)
}

{
  const bad = structuredClone(tables)
  delete (bad.constants.difficulty as Record<string, unknown>)['wasteland']
  const found = validateTables(bad).some((i) => i.message.includes('缺失该难度档'))
  check('缺失难度档应被发现', found)
}

// ---------------------------------------------------------------- 2 随机数

section('随机数可复现')

{
  const a = createRng(42)
  const b = createRng(42)
  const seqA = Array.from({ length: 10 }, () => a.next())
  const seqB = Array.from({ length: 10 }, () => b.next())
  check('同 seed 序列一致', JSON.stringify(seqA) === JSON.stringify(seqB))

  const c = createRng(43)
  const seqC = Array.from({ length: 10 }, () => c.next())
  check('不同 seed 序列不同', JSON.stringify(seqA) !== JSON.stringify(seqC))

  const d = createRng(42)
  d.next()
  d.next()
  const saved = d.getState()
  const after = Array.from({ length: 5 }, () => d.next())
  d.setState(saved)
  const replayed = Array.from({ length: 5 }, () => d.next())
  check('随机状态可保存与恢复（防存读刷掉落）', JSON.stringify(after) === JSON.stringify(replayed))
}

// ---------------------------------------------------------------- 3 离线结算

section('离线结算')

{
  const cfg = tables.constants.offline
  check('8 小时为全额收益', gainFactor(8, 8, cfg) === 1)
  check('到达上限时取 minFactor', gainFactor(24, 24, cfg) === cfg.minFactor)
  check('超过上限不再增加', gainFactor(100, 24, cfg) === gainFactor(24, 24, cfg))

  const samples = [1, 4, 8, 12, 16, 20, 24].map((h) => gainFactor(h, 24, cfg))
  const monotone = samples.every((v, i) => i === 0 || v <= samples[i - 1] + 1e-9)
  check('收益系数随时长单调不增', monotone, samples.map((v) => v.toFixed(2)).join(' > '))

  const lrs = [0, 0.3, 0.6, 1].map((m) => lossRate(m, cfg))
  check('损失率始终在 [10%, 30%]', lrs.every((v) => v >= 0.1 - 1e-9 && v <= cfg.lossCap + 1e-9), lrs.map((v) => (v * 100).toFixed(1) + '%').join(', '))

  const settle = settleOffline(10, 8, { food: 10, water: 8 }, 0.2, cfg)
  check('离线结算只损失产出、不超上限', settle.cappedHours === 8 && settle.lost['food'] === settle.produced['food'] * settle.lossRate)
}

// ---------------------------------------------------------------- 4 掉落

section('掉落窗口')

{
  // 五个深度的分布必须各自合计 100
  let allSumOk = true
  for (let d = 1; d <= 5; d++) {
    const row = targetForDepth(tables.loot, d)
    const sum = Object.values(row).reduce((a, b) => a + b, 0)
    if (Math.abs(sum - 100) > 0.5) allSumOk = false
  }
  check('五个深度的分布各自合计 100%', allSumOk)

  // 单调性：传说随深度上升，普通随深度下降
  const w1 = weightsForDepth(tables.loot, 1)
  const w5 = weightsForDepth(tables.loot, 5)
  check('传说权重随深度上升', w5[w5.length - 1] > w1[w1.length - 1], `${w1[w1.length - 1]} → ${w5[w5.length - 1]}`)
  check('普通权重随深度下降', w5[0] < w1[0], `${w1[0]} → ${w5[0]}`)

  // 抽样实现正确性（N4 验的是采样器，设计本身由 distributions 表与单调性保证）
  const dist = sampleDistribution(tables.loot, 3, 20000, createRng(7))
  const sum = Object.values(dist).reduce((a, b) => a + b, 0)
  check('抽样分布合计约 100%', Math.abs(sum - 100) < 0.5, `实际 ${sum.toFixed(2)}`)

  const dev = maxDeviation(dist, targetForDepth(tables.loot, 3))
  check('抽样与目标偏差 ≤ 2 个百分点（统计误差内，验收 N4）', dev <= 2, `最大偏差 ${dev.toFixed(2)}`)

  check('深度 5 传说不超过 10%（防后期橙装泛滥）', (targetForDepth(tables.loot, 5)['orange'] ?? 0) <= 10)
}

// ---------------------------------------------------------------- 5 三轴

section('三轴进度')

{
  const axis = tables.axes.axes[0]
  check('进度 0 时处于第 1 段', stageOf(axis, 0).id === 1)

  const s = snapshot(axis, axis.stages[1].threshold + 1)
  check('跨过阈值后进入第 2 段', s.stage === 2, `实际 ${s.stage}`)
  check('进度比在 0–1 之间', s.ratio >= 0 && s.ratio <= 1)
  check('给出下一阶段名称与差距（C7 要求）', s.nextStageName !== null && s.gap !== null)

  const maxed = snapshot(axis, 999999)
  check('超出最高阈值时标记满级', maxed.maxed === true && maxed.nextStageName === null)
}

// ---------------------------------------------------------------- 6 每日循环

section('每日循环稳定性')

{
  const state = createInitialState(tables)
  const rng = createRng(2024)
  let upgradedTimes = 0
  let negativeFound = false
  let nanFound = false

  for (let i = 0; i < 300; i++) {
    computeDay(state, tables, 'standard', rng, false)
    const up = autoUpgradeDaily(state, tables)
    if (up) upgradedTimes += 1

    for (const [, v] of Object.entries(state.resources)) {
      if (!Number.isFinite(v)) nanFound = true
      if (v < 0) negativeFound = true
    }
  }

  check('300 天资源不出现负数', !negativeFound)
  check('300 天资源不出现 NaN', !nanFound)
  check('自动升级会实际发生（否则基地轴不走）', upgradedTimes > 0, `升级 ${upgradedTimes} 次`)
  check('基地轴进度有增长', (state.axisProgress['base'] ?? 0) > 0, `base = ${(state.axisProgress['base'] ?? 0).toFixed(1)}`)
  check('五条卡点数值在合法区间', state.hunger >= 0 && state.hunger <= 100 && state.sanity >= 0 && state.sanity <= 100)
}

// ---------------------------------------------------------------- 7 防御减免

section('防御减免')

{
  const s0 = { ...createInitialState(tables).facilityLevels }
  const m0 = defenseMitigation(tables, s0)
  const s1 = { ...s0, tower: 5, warehouse: 5 }
  const m1 = defenseMitigation(tables, s1)
  check('无设施时减免为 0', m0 === 0, `实际 ${m0}`)
  check('建塔与仓库后减免上升', m1 > m0, `${m0.toFixed(2)} → ${m1.toFixed(2)}`)
  check('减免不超过配置上限', m1 <= tables.constants.offline.defenseMitigationMax + 1e-9)
}

// ---------------------------------------------------------------- W2 · 灾变表外置

section('灾变表（W2 外置）')

{
  check('共享灾变 8 种', tables.disasters.shared.length === 8, `实际 ${tables.disasters.shared.length}`)
  const modes = ['easy', 'standard', 'advanced', 'wasteland'] as const
  check(
    '四档专属灾变齐全',
    modes.every((m) => !!tables.disasters.exclusive[m]?.id),
    modes.map((m) => `${m}:${tables.disasters.exclusive[m]?.id ?? '缺失'}`).join(' '),
  )
  check('每种专属都标注了它教的机制', modes.every((m) => !!tables.disasters.exclusive[m]?.teaches))

  const ev = rollDisaster(1, 'standard', tables, createRng(1), false)
  check('灾变判定可运行且返回结构合法', ev === null || typeof ev.def.id === 'string')
}

// ---------------------------------------------------------------- W2 · 属性 cap/cur

section('属性系统（W2）')

{
  const bag = createAttributes(tables.attributes, 1)
  check('初始化后无不变式违反', invariantViolations(bag).length === 0, invariantViolations(bag).join('; '))

  const def = tables.attributes.attributes[0]
  const c1 = ceilingFor(def, 1, tables.attributes)
  check('阶段 1 的 ceiling 等于 baseCap', c1 === def.baseCap, `${c1} vs ${def.baseCap}`)

  const before = bag[def.id].cap
  const applied = damageCap(bag, def.id, 30)
  check('扣上限扣到位', applied === 30 && bag[def.id].cap === before - 30, `applied=${applied}`)

  const restored = restoreCap(bag, def.id, 1000)
  check(
    '药剂修复不超过 ceiling（只修不增）',
    restored === 30 && bag[def.id].cap === bag[def.id].ceiling,
    `cap=${bag[def.id].cap} ceiling=${bag[def.id].ceiling}`,
  )

  check('上限已满时再用药无效', restoreCap(bag, def.id, 50) === 0)

  changeCur(bag, def.id, -9999)
  check('当前值不会跌破 0', bag[def.id].cur === 0)

  damageCap(bag, def.id, 40)
  const capAfterDamage = bag[def.id].cap
  applyStage(bag, tables.attributes, 5)
  check('阶段跃迁抬高 ceiling', bag[def.id].ceiling > c1, `${c1} → ${bag[def.id].ceiling}`)
  check(
    '阶段跃迁不自动补回已损失的上限',
    bag[def.id].cap === capAfterDamage,
    `${bag[def.id].cap} vs ${capAfterDamage}`,
  )
  check('跃迁后仍无不变式违反', invariantViolations(bag).length === 0, invariantViolations(bag).join('; '))
}

// ---------------------------------------------------------------- W2 · 品质双维度

section('品质双维度（W2）')

{
  const cfg = tables.items.durability
  check('完好度 0% 时战力乘数 = 下限', Math.abs(durabilityMultiplier(0, cfg) - cfg.combatMultiplierFloor) < 1e-9)
  check('完好度 100% 时战力乘数 = 1', Math.abs(durabilityMultiplier(100, cfg) - 1) < 1e-9)
  check('完好度 0% 不可用', isUsable(0, cfg) === false)
  check('完好度 0% 仍可拆解', canScrap(0, { ...cfg, scrapWorksOnBroken: true }) === true)
  check(
    '战力按完好度折扣（乘法修正）',
    Math.abs(itemPower(100, 50, cfg) - 100 * durabilityMultiplier(50, cfg)) < 1e-9,
  )

  const repaired = repairDurability(10, 100, cfg)
  check('维修最高只到 pristine × repairMaxRatio', Math.abs(repaired - 100 * cfg.repairMaxRatio) < 1e-9, `${repaired}`)
  check('维修不会超过上限值', repairDurability(10, 200, cfg) <= cfg.max)
  check('磨损不会低于下限', degrade(cfg.min, cfg, 5) === cfg.min)
}

// ---------------------------------------------------------------- W2 · 零件与词条

section('零件 / 词条（W2）')

{
  const mk = (id: string, rarity: string, slot: string, parts: Part[] = []): EquipItem => ({
    id,
    slot,
    rarity,
    durability: 50,
    pristine: 100,
    parts,
  })

  const src = mk('src', 'purple', 'primary', [
    { id: 'p1', slot: 'primary', stat: 'combat', value: 10 },
    { id: 'p2', slot: 'primary', stat: 'gather', value: 5 },
  ])
  const dst = mk('dst', 'blue', 'primary')

  const res = transfer(src, 'p1', dst, tables.items)
  check('移植成功', res.ok === true, res.reason)
  check('源装备不再残留该零件（防复制）', res.source.parts.some((p) => p.id === 'p1') === false)
  check('目标装备获得该零件', res.target.parts.some((p) => p.id === 'p1') === true)

  const wrongSlot = mk('x', 'orange', 'torso')
  check(
    '槽位不匹配拒绝移植',
    canAttach(wrongSlot, { id: 'p9', slot: 'primary', stat: 'combat', value: 1 }, tables.items).ok === false,
  )

  const full = mk('full', 'green', 'primary', [{ id: 'a', slot: 'primary', stat: 'combat', value: 1 }])
  check(
    '稀有度决定词条上限（绿装 1 条已满）',
    canAttach(full, { id: 'b', slot: 'primary', stat: 'combat', value: 1 }, tables.items).ok === false,
  )

  const broken = mk('broken', 'blue', 'primary', [
    { id: 'c', slot: 'primary', stat: 'combat', value: 1 },
    { id: 'd', slot: 'primary', stat: 'gather', value: 1 },
  ])
  broken.durability = 0
  const sc = scrap(broken, tables.items)
  check('破损装备可拆出零件', Number.isFinite(sc.materials.parts) && Array.isArray(sc.parts))

  const d = detach(src, 'p2')
  check('拆下后原装备减少一条且返回该零件', d.item.parts.length === src.parts.length - 1 && d.part !== null)
}

// ---------------------------------------------------------------- W2 · 时间系统

section('时间系统（W2）')

{
  check('现实 24 小时 = 24 游戏天', daysFromRealHours(24, tables.constants.time) === 24)
  check('现实 1 小时 = 1 游戏天', daysFromRealHours(1, tables.constants.time) === 1)

  const clock = createClock(tables.constants.time)
  const d0 = clock.day
  advanceClock(clock, 7)
  check('推进 7 天后日期正确', clock.day === d0 + 7)
  advanceClock(clock, 0.9)
  check('不足一天不计', clock.day === d0 + 7)

  const queue: DayEvent[] = []
  for (let i = 1; i <= 7; i++) pushEvent(queue, { day: i, type: `e${i}` })

  const { due, rest } = drainDue(queue, 5)
  check('跨日推进不丢事件（到期 5 条）', due.length === 5, `实际 ${due.length}`)
  check('未到期事件仍留在队列', rest.length === 2)
  check('到期事件按时间有序', due.map((e) => e.type).join(',') === 'e1,e2,e3,e4,e5')

  check('全部到期时一条不丢', drainDue(queue, 100).due.length === 7)
}

// ---------------------------------------------------------------- W5 · 装备与词条

section('装备生成与属性（W5）')

{
  const rng = createRng(77)
  let ok = true
  let detail = ''
  for (let i = 0; i < 200; i++) {
    const depth = rng.int(1, 6)
    const g = rollGear(tables, depth, rng)
    const base = tables.gear.bases.find((b) => b.id === g.baseId)
    if (!base) { ok = false; detail = `未知目录条目 ${g.baseId}`; break }
    if (base.slot !== g.slot) { ok = false; detail = `${g.baseId} 槽位不符`; break }
    if (!(g.rarity in tables.gear.rarityMult)) { ok = false; detail = `未知稀有度 ${g.rarity}`; break }
    if (g.parts.length > tables.items.parts.maxAffixesByRarity[g.rarity]) { ok = false; detail = '词条超过稀有度上限'; break }
    if (g.parts.some((part) => !part.slot)) { ok = false; detail = '词条缺槽位'; break }
    if (g.durability < tables.gear.condition.dropMin || g.durability > tables.gear.condition.dropMax + 1) { ok = false; detail = '完好度越界'; break }
  }
  check('随机生成的装备全部合法', ok, detail)

  const state = createNewGame(tables)
  const g = rollGear(tables, 1, createRng(1), { baseId: 'pipe_steel', rarity: 'purple', pristine: true })
  const g2 = structuredClone(g)
  g2.parts.push({ id: 'honed', slot: 'primary', stat: 'atk', value: 6 })
  const bare0 = gearStats(g, tables, 0)
  const affix0 = gearStats(g2, tables, 0)
  const affix3 = gearStats(g2, tables, 3)
  check('工坊等级提高词条强度（X1）', affix3.atk > affix0.atk, `${affix0.atk} -> ${affix3.atk}`)
  check('没有工坊时词条强度为 0（E5：压制而非丢弃装备）', Math.abs(affix0.atk - bare0.atk) < 1e-9, `atk = ${affix0.atk}`)

  state.inventory.push(g)
  equipItem(state, tables, g.id)
  check('穿上装备占用对应槽位', state.equipment['primary']?.id === g.id)
  const back = unequipItem(state, 'primary')
  check('脱下装备回到背包', back?.id === g.id && state.equipment['primary'] === null)

  const dm = dismantleItem(g, tables)
  check('拆解回收零件与材料', dm.ok && (dm.ok ? (dm.gained['parts'] ?? 0) > 0 : false), dm.ok ? JSON.stringify(dm.gained) : dm.reason)
}

// ---------------------------------------------------------------- W5 · 变异

section('变异双槽（W5）')

{
  const state = createNewGame(tables)
  state.mutationSamples.push('p_gland', 'r_skin')
  check('空槽可以从样本安装', canInstall(state, 'p_gland', tables).ok)
  installMutation(state, 'p_gland', tables)
  check('装上后样本被消耗', !state.mutationSamples.includes('p_gland'))
  check('同枚变异不能重复安装', !canInstall(state, 'p_gland', tables).ok)
  state.mutationSamples.push('p_gland')
  check('重复变异被拒绝', !canInstall(state, 'p_gland', tables).ok)
  state.mutations = ['p_gland', 'r_skin']
  const mixed = mutationPowerTotal(state, tables)
  state.mutations = ['p_gland', 'p_fiber']
  const same = mutationPowerTotal(state, tables)
  const a = tables.mutations.list.find((m) => m.id === 'p_gland')!.power
  const b = tables.mutations.list.find((m) => m.id === 'p_fiber')!.power
  check('同系集满触发套装加成', Math.abs(same - (a + b) * 1.4) < 1e-9 && same > mixed, `${mixed} -> ${same}`)

  const drop = rollMutationDrop(tables, 3, { kind: 'patrol', enemyClass: 'mutant' }, createRng(9))
  const dropOk = drop === null || (() => {
    const def = tables.mutations.list.find((m) => m.id === drop)!
    return def.line === 'pollution' && def.tier <= 3
  })()
  check('巡逻掉落的变异来自污染系且档位不超过深度', dropOk, drop ?? '这次没掉')
}

// ---------------------------------------------------------------- W4 · 战斗

section('自动战斗（W4）')

{
  const state = createNewGame(tables)
  const player = playerCombatant(state, tables)
  const enemy = tables.enemies.enemies.find((e) => e.id === 'mutant_bug')!
  const cfg = tables.constants.combat

  const r = resolveBattle(player, enemy, cfg, createRng(5))
  check('回合数在 3-6 之间', r.rounds >= cfg.roundsMin && r.rounds <= cfg.roundsMax, `rounds = ${r.rounds}`)
  check('保底回合内双方都不倒下', r.log.slice(0, cfg.roundsMin - 1).every((l) => l.playerHp >= 1 && l.enemyHp >= 1))
  check('结算后生命不为负', r.playerHpLeft >= 0 && r.enemyHpLeft >= 0)

  function winRateOf(st: GameState, n: number): number {
    let score = 0
    const rng = createRng(31)
    for (let i = 0; i < n; i++) {
      const rr = resolveBattle(playerCombatant(st, tables), enemy, cfg, rng)
      score += rr.outcome === 'win' ? 1 : rr.outcome === 'draw' ? 0.5 : 0
    }
    return score / n
  }
  const weak = createNewGame(tables)
  for (const pair of Object.values(weak.attributes)) {
    pair.cap = 20
    pair.cur = 20
  }
  const strong = createNewGame(tables)
  const wr = winRateOf(weak, 50)
  const sr = winRateOf(strong, 50)
  check('战力更高胜率更高', sr > wr, `弱 ${wr.toFixed(2)} vs 强 ${sr.toFixed(2)}`)
  check('满状态新手赢得过近郊的虫子', sr >= 0.5, sr.toFixed(2))

  const a = resolveBattle(player, enemy, cfg, createRng(21))
  const b = resolveBattle(player, enemy, cfg, createRng(21))
  check('同随机种子的战斗结果一致（可复现）', JSON.stringify(a) === JSON.stringify(b))

  const dmgLow = damageDealt(100, 30, cfg, 0, createRng(2))
  const dmgHigh = damageDealt(1000, 300, cfg, 0, createRng(2))
  check('攻防同比例放大时减伤比例不变', Math.abs(dmgHigh.dmg / dmgLow.dmg - 10) < 0.5, `${dmgLow.dmg} -> ${dmgHigh.dmg}`)

  const report = buildBattleReport(r, tables, createRng(6), enemy, { weaponClass: 'blunt', weaponName: '钢管' })
  const placeholderRe = /\{[a-z_]+\}/
  check('战报没有未替换的占位符', report.every((line) => !placeholderRe.test(line)))
  check('战报没有空行', report.every((line) => line.trim().length > 0))
  check('战报行数有上限（10 秒内读完）', report.length <= (cfg.roundsMax + 1) * 3, `${report.length} 行`)

  check('威胁等级随战力差上升', threatLevel(0.5, tables) === 'low' && threatLevel(0.9, tables) === 'medium' && threatLevel(1.5, tables) === 'high')
}

// ---------------------------------------------------------------- W3 · 五条卡点

section('五条卡点（W3）')

{
  const state = createNewGame(tables)
  state.hunger = 60
  state.thirst = 10
  const s = tables.constants.survival
  const pen = Math.min(s.hungerPenaltyCap, 6 * s.hungerEfficiencyPenaltyPer10)
  check('饥饿按每 10 点扣效率', Math.abs(hungerPenalty(state, tables) - pen) < 1e-9, `${hungerPenalty(state, tables)} vs ${pen}`)
  state.radiation = 55
  check('辐射按档扣属性上限', Math.abs(radiationCapMult(state, tables) - (1 - 2 * s.radiationCapLossPer25)) < 1e-9)

  const fed = createNewGame(tables)
  fed.hunger = 50
  applyHourlyConditions(fed, tables, { fed: true, watered: true, medicalLevel: 0 })
  const starved = createNewGame(tables)
  starved.hunger = 50
  applyHourlyConditions(starved, tables, { fed: false, watered: false, medicalLevel: 0 })
  check('吃饱让饥饿回落', fed.hunger < 50, fed.hunger.toFixed(1))
  check('挨饿让饥饿上升', starved.hunger > 50, starved.hunger.toFixed(1))

  let bounded = true
  for (const id of ['trauma', 'infection', 'hunger', 'thirst', 'radiation']) {
    const v = (fed as unknown as Record<string, number>)[id]
    if (v < 0 || v > 100) bounded = false
  }
  check('卡点数值始终在 0-100', bounded)
}

// ---------------------------------------------------------------- W3 · 电力

section('电力优先级（W3）')

{
  const lv: Record<string, number> = { power: 1, water: 2, farm: 2, workshop: 2 }
  const plan = planPower(tables, lv, 999, 1)
  check('供电充足时全部满载', Object.values(plan.ratio).every((r) => r === 1), JSON.stringify(plan.ratio))

  const scarce = planPower(tables, lv, 0, 1)
  check('没有燃料时全部停机', Object.values(scarce.ratio).every((r) => r === 0))
  check('完全停电的效率为 0（不是保底值）', scarce.efficiency === 0)

  const tight = planPower(tables, { power: 1, water: 2, farm: 2 }, 1, 1)
  check('断电时优先保 priority 靠前的设施', (tight.ratio['water'] ?? 0) >= (tight.ratio['farm'] ?? 0), `water ${tight.ratio['water']} vs farm ${tight.ratio['farm']}`)

  const state = createNewGame(tables)
  state.facilityLevels['power'] = 1
  state.facilityLevels['warehouse'] = 3
  const cap = capacityOf(tables, state.facilityLevels, 'metal')
  const cap0 = capacityOf(tables, {}, 'metal')
  check('仓库等级放大仓储上限', cap > cap0, `${cap0} -> ${cap}`)
}

// ---------------------------------------------------------------- W6 · 幸存者

section('幸存者与士气（W6）')

{
  const state = createNewGame(tables)
  state.facilityLevels['recruiter'] = 2
  check('人口上限随招募所增长', populationCap(tables, state.facilityLevels) > populationCap(tables, {}), `${populationCap(tables, state.facilityLevels)}`)
  state.morale = 20
  state.hunger = 0
  driftMorale(state, tables, 1)
  check('士气向目标值靠拢', state.morale > 20, state.morale.toFixed(1))
  check('士气修正在两端取配置值', moraleFactor(0, tables) === tables.constants.population.moraleLowEfficiency && moraleFactor(100, tables) === tables.constants.population.moraleHighEfficiency)
}

// ---------------------------------------------------------------- W7 · 存档

section('存档（W7）')

{
  const state = createNewGame(tables, 'standard', 42)
  check('新档可以往返读写', roundTripConsistent(state))
  const loaded = deserialize(serialize(state))
  check('读档后随机数状态一致（防读档刷）', loaded.ok && loaded.state !== undefined && loaded.state.rngState === state.rngState)
  const bad = deserialize(serialize(state).replace(SAVE_VERSION, '0.0.1'))
  check('版本不符时明确拒绝', !bad.ok && (bad.reason ?? '').includes('版本'))
  const broken = deserialize('{"version":"' + SAVE_VERSION + '"}')
  check('残缺存档被拒绝而不是静默加载', !broken.ok)
  const mutated = structuredClone(state)
  mutated.resources['metal'] = Number.NaN
  check('NaN 资源在读档时被发现', !deserialize(serialize(mutated)).ok)
}

// ---------------------------------------------------------------- 汇总

console.log('\n' + '='.repeat(60))
console.log(`自检结果：${passed} 通过 / ${failures.length} 失败`)
if (failures.length > 0) {
  console.log('失败项：')
  for (const f of failures) console.log(`  - ${f}`)
  process.exitCode = 1
} else {
  console.log('全部通过。')
}
