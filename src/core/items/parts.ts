/**
 * 零件 / 词条模型（W2）。
 *
 * 核心不变式：**移植后原装备不得残留该词条**（防复制）。
 * 所以所有操作都返回新对象，不就地改参数。
 */

import type { ItemsTable } from '../types.ts'

export interface Part {
  id: string
  /** 能装到哪个槽位（与装备 slot 相同才可移植） */
  slot: string
  /** 作用属性 id */
  stat: string
  value: number
}

export interface EquipItem {
  id: string
  slot: string
  rarity: string
  durability: number
  /** 出厂完好度，用于维修上限计算 */
  pristine: number
  parts: Part[]
}

export interface TransferResult {
  ok: boolean
  reason?: string
  source: EquipItem
  target: EquipItem
}

/** 该稀有度允许的词条上限 */
export function affixLimit(rarity: string, table: ItemsTable): number {
  return table.parts.maxAffixesByRarity[rarity] ?? 0
}

/** 能否把某零件装到某装备上 */
export function canAttach(target: EquipItem, part: Part, table: ItemsTable): { ok: boolean; reason?: string } {
  if (part.slot !== target.slot) return { ok: false, reason: '槽位不匹配' }
  if (target.parts.length >= affixLimit(target.rarity, table)) return { ok: false, reason: '词条已满' }
  if (target.parts.some((p) => p.id === part.id)) return { ok: false, reason: '零件重复' }
  return { ok: true }
}

/** 装上零件，返回新装备 */
export function attach(target: EquipItem, part: Part, table: ItemsTable): EquipItem {
  const check = canAttach(target, part, table)
  if (!check.ok) throw new Error(`无法装配：${check.reason}`)
  return { ...target, parts: [...target.parts, { ...part }] }
}

/** 拆下零件，原装备不残留 */
export function detach(item: EquipItem, partId: string): { item: EquipItem; part: Part | null } {
  const idx = item.parts.findIndex((p) => p.id === partId)
  if (idx < 0) return { item, part: null }
  const part = { ...item.parts[idx] }
  const rest = item.parts.filter((_, i) => i !== idx)
  return { item: { ...item, parts: rest }, part }
}

/**
 * 从 source 移植一个零件到 target。
 * 成功后 source 不再包含该零件（这是防复制的关键断言）。
 */
export function transfer(
  source: EquipItem,
  partId: string,
  target: EquipItem,
  table: ItemsTable,
): TransferResult {
  const { item: sourceAfter, part } = detach(source, partId)
  if (!part) {
    return { ok: false, reason: '源装备没有该零件', source, target }
  }
  const check = canAttach(target, part, table)
  if (!check.ok) {
    return { ok: false, reason: check.reason, source, target }
  }
  return { ok: true, source: sourceAfter, target: attach(target, part, table) }
}

export interface ScrapResult {
  parts: Part[]
  /** 回收到的材料（W2 只给零件计数，材质映射待 W5 与资源表对接） */
  materials: { parts: number }
}

/**
 * 拆解装备。
 * 完好度 0% 也能拆（见 quality.canScrap）——破烂不该变成纯负担。
 */
export function scrap(item: EquipItem, table: ItemsTable): ScrapResult {
  const recovered = Math.max(0, Math.floor(item.parts.length * table.parts.scrapYieldRatio))
  const parts = item.parts.slice(0, recovered).map((p) => ({ ...p }))
  return { parts, materials: { parts: recovered } }
}
