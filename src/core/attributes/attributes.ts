/**
 * 属性系统（W2 组 1）。
 *
 * 三元结构：cur（当前值）/ cap（上限）/ ceiling（阶段自然上限）。
 * 规则来自 00-立项定案 8.2 与 A11：
 *   - 死亡扣的是 cap
 *   - 药剂把 cap 修回，但**不得超过 ceiling**（药剂只修不增）
 *   - cur 永远夹在 [0, cap]
 *   - 阶段跃迁会抬高 ceiling，但已损失的上限不会被自动补回
 */

import type { AttributeDef, AttributesTable } from '../types.ts'

export interface AttrPair {
  /** 当前值 */
  cur: number
  /** 当前上限（可被死亡扣减，可被药剂修复） */
  cap: number
  /** 阶段自然上限（cap 的天花板，随阶段变化） */
  ceiling: number
}

export type AttrBag = Record<string, AttrPair>

function stageIndex(stage: number, len: number): number {
  return Math.max(0, Math.min(len - 1, Math.round(stage) - 1))
}

/** 某属性在某阶段的自然上限 */
export function ceilingFor(def: AttributeDef, stage: number, table: AttributesTable): number {
  const m = table.capScale.stageMultiplier
  const mult = m[stageIndex(stage, m.length)] ?? 1
  const grown = def.baseCap * mult + def.capGrowthPerStage * (Math.max(1, Math.round(stage)) - 1)
  return Math.round(grown)
}

/** 初始化一整套属性 */
export function createAttributes(table: AttributesTable, stage = 1): AttrBag {
  const bag: AttrBag = {}
  for (const def of table.attributes) {
    const ceiling = ceilingFor(def, stage, table)
    bag[def.id] = {
      cap: ceiling,
      cur: Math.round(ceiling * def.startRatio),
      ceiling,
    }
  }
  return bag
}

/** 把 cur 夹进 [0, cap]；任何改动后都应该调用 */
export function clampAttr(pair: AttrPair): AttrPair {
  const cap = Math.max(0, pair.cap)
  return {
    cap,
    ceiling: Math.max(cap, pair.ceiling),
    cur: Math.max(0, Math.min(cap, pair.cur)),
  }
}

/** 扣上限（死亡 / 进阶 Debuff）。返回实际扣减量 */
export function damageCap(bag: AttrBag, attrId: string, amount: number): number {
  const pair = bag[attrId]
  if (!pair || amount <= 0) return 0
  const before = pair.cap
  const next = clampAttr({ ...pair, cap: before - amount })
  bag[attrId] = next
  return before - next.cap
}

/** 药剂修复上限：不越过 ceiling。返回实际修复量 */
export function restoreCap(bag: AttrBag, attrId: string, amount: number): number {
  const pair = bag[attrId]
  if (!pair || amount <= 0) return 0
  const before = pair.cap
  const next = clampAttr({ ...pair, cap: Math.min(pair.ceiling, before + amount) })
  bag[attrId] = next
  return next.cap - before
}

/** 改当前值（受伤 / 治疗 / 消耗），夹在 [0, cap] */
export function changeCur(bag: AttrBag, attrId: string, delta: number): number {
  const pair = bag[attrId]
  if (!pair || delta === 0) return 0
  const before = pair.cur
  bag[attrId] = clampAttr({ ...pair, cur: before + delta })
  return bag[attrId].cur - before
}

/**
 * 阶段跃迁：重算 ceiling。
 * 注意已损失的上限**不会**被自动补回 —— 只抬高天花板，不补洞。
 */
export function applyStage(bag: AttrBag, table: AttributesTable, stage: number): void {
  for (const def of table.attributes) {
    const pair = bag[def.id]
    if (!pair) continue
    const ceiling = ceilingFor(def, stage, table)
    bag[def.id] = clampAttr({ ...pair, ceiling })
  }
}

/** 按权重汇总的属性总量，用于战力基线 */
export function weightedTotal(bag: AttrBag, table: AttributesTable): number {
  let total = 0
  for (const def of table.attributes) {
    const pair = bag[def.id]
    if (!pair) continue
    total += pair.cur * def.weight
  }
  return total
}

/** 诊断用：返回所有 cap/ceiling 越界的属性 id（正常应为空） */
export function invariantViolations(bag: AttrBag): string[] {
  const bad: string[] = []
  for (const [id, p] of Object.entries(bag)) {
    if (p.cap > p.ceiling + 1e-9) bad.push(`${id}: cap ${p.cap} > ceiling ${p.ceiling}`)
    if (p.cur > p.cap + 1e-9) bad.push(`${id}: cur ${p.cur} > cap ${p.cap}`)
    if (p.cur < 0 || p.cap < 0) bad.push(`${id}: 出现负值`)
  }
  return bad
}
