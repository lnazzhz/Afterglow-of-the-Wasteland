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
