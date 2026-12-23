/**
 * 装备实例（W5 组 4）：生成、属性计算、穿脱、拆解、维修、零件移植。
 *
 * 一件装备 = 目录条目（gear.json bases）× 稀有度 × 完好度 × 词条。
 *   属性 = 目录属性 × 稀有度倍率 × 完好度乘数 + 词条
 *
 * 两条硬规则：
 *   - 交叉依赖 X1：词条的总强度受工坊等级限制，上限 = 基础战力 × 每级加成 × 工坊等级。
 *     超出的部分按比例压到上限（E5：压到 cap，而不是丢弃装备）。
 *   - 完好度 0 的装备不可用（属性为 0），但仍可拆解。
 */

import type { AffixDef, GearBaseDef, GearItem, Tables } from '../types.ts'
import type { Part } from './parts.ts'
import { affixLimit } from './parts.ts'
import { durabilityMultiplier, isUsable, repairDurability } from './quality.ts'
import { rollRarity } from '../loot/loot.ts'
import type { Rng } from '../rng.ts'
import { clamp, pick, uid } from '../util.ts'

export interface GearStats {
  atk: number
  def: number
  gather: number
  hp: number
  crit: number
  infectionResist: number
  radResist: number
  /** 用于战力汇总的总战力 */
  power: number
}

const EMPTY: GearStats = { atk: 0, def: 0, gather: 0, hp: 0, crit: 0, infectionResist: 0, radResist: 0, power: 0 }

export function baseOf(item: GearItem, tables: Tables): GearBaseDef | undefined {
  return tables.gear.bases.find((b) => b.id === item.baseId)
}

export function affixDefOf(part: Part, tables: Tables): AffixDef | undefined {
  return tables.gear.affixes.find((a) => a.id === part.id)
}

/** 该稀有度的名称，例如「稀有」。未知稀有度回落到第一个 */
export function rarityName(rarity: string, tables: Tables): string {
  return tables.loot.rarities.find((r) => r.id === rarity)?.name ?? tables.loot.rarities[0].name
}

/** 词条强度的缩放系数：没有工坊时词条完全用不上，工坊越高可用得越充分（X1） */
export function affixCapMult(item: GearItem, tables: Tables, workshopLevel: number): number {
  if (item.parts.length === 0) return 1
  const base = baseOf(item, tables)
  const perLevel = tables.facilities.facilities.find((f) => f.id === 'workshop')?.effect.perLevel ?? 0
  const cap = (base?.power ?? 0) * perLevel * Math.max(0, workshopLevel)
  const total = item.parts.reduce((sum, p) => sum + (affixDefOf(p, tables)?.power ?? 0), 0)
  if (total <= 0 || cap >= total) return 1
  return cap / total
}

export function gearStats(item: GearItem, tables: Tables, workshopLevel: number): GearStats {
  const base = baseOf(item, tables)
  if (!base) return { ...EMPTY }
  const out: GearStats = { ...EMPTY }
  if (!isUsable(item.durability, tables.items.durability)) return out

  const rarityMult = tables.gear.rarityMult[item.rarity] ?? 1
  const durMult = durabilityMultiplier(item.durability, tables.items.durability)
  const scale = rarityMult * durMult
  for (const [stat, value] of Object.entries(base.stats)) {
    if (stat in out && typeof value === 'number') out[stat as keyof GearStats] += value * scale
  }

  const affixMult = affixCapMult(item, tables, workshopLevel)
  let affixPower = 0
  for (const part of item.parts) {
    const def = affixDefOf(part, tables)
    if (!def) continue
    if (def.stat in out) out[def.stat as keyof GearStats] += def.value * affixMult
    affixPower += def.power * affixMult
  }

  out.power = base.power * scale + affixPower
  return out
}

/** 装备某个单独属性；不存在的属性返回 0 */
export function gearStat(item: GearItem, tables: Tables, stat: string, workshopLevel = 0): number {
  const stats = gearStats(item, tables, workshopLevel)
  return (stats as unknown as Record<string, number>)[stat] ?? 0
}

export function gearName(item: GearItem, tables: Tables): string {
  return baseOf(item, tables)?.name ?? item.baseId
}

// ---------------- 生成 ----------------

function rollAffixes(base: GearBaseDef, count: number, tables: Tables, rng: Rng): Part[] {
  const pool = tables.gear.affixes.filter((a) => a.slots.includes(base.slot))
  const parts: Part[] = []
  const used = new Set<string>()
  for (let i = 0; i < count && pool.length > 0; i++) {
    const candidates = pool.filter((a) => !used.has(a.id))
    if (candidates.length === 0) break
    const def = pick(rng, candidates)
    used.add(def.id)
    parts.push({ id: def.id, slot: base.slot, stat: def.stat, value: def.value })
  }
  return parts
}

/**
 * 随机生成一件装备。深度决定掉哪个档位的目录条目与什么稀有度。
 * @param fixedRarity 指定稀有度（任务奖励用），不指定则按掉落窗口抽取
 */
export function rollGear(
  tables: Tables,
  depth: number,
  rng: Rng,
  options: { baseId?: string; rarity?: string; pristine?: boolean } = {},
): GearItem {
  const maxTier = clamp(Math.round(depth), 1, 5)
  let candidates = tables.gear.bases.filter((b) => b.tier <= maxTier)
  if (options.baseId) candidates = candidates.filter((b) => b.id === options.baseId)
  if (candidates.length === 0) candidates = tables.gear.bases.filter((b) => b.tier <= maxTier)
  if (candidates.length === 0) throw new Error('装备目录是空的')

  // 越接近当前深度的档位越容易出（权重见 gear.json tierWeight）
  const tw = tables.gear.tierWeight
  const weights = candidates.map((b) => tw[String(Math.min(2, maxTier - b.tier))] ?? 1)
  const base = candidates[rng.weightedIndex(weights)]

  const rarity = options.rarity ?? rollRarity(tables.loot, depth, rng).rarityId
  const affixCount = Math.min(tables.loot.vocabulary.affixCountByRarity[rarity] ?? 0, affixLimit(rarity, tables.items))

  const cond = tables.gear.condition
  const durability = options.pristine
    ? tables.items.durability.max
    : rng.int(Math.round(cond.dropMin), Math.round(cond.dropMax) + 1)

  return {
    id: uid('g'),
    baseId: base.id,
    slot: base.slot,
    rarity,
    durability,
    pristine: durability,
    parts: rollAffixes(base, affixCount, tables, rng),
  }
}

// ---------------- 穿脱与整理 ----------------

export function findItem(state: { inventory: GearItem[]; equipment: Record<string, GearItem | null> }, itemId: string): GearItem | null {
  const inBag = state.inventory.find((g) => g.id === itemId)
  if (inBag) return inBag
  for (const item of Object.values(state.equipment)) {
    if (item && item.id === itemId) return item
  }
  return null
}

/** 穿上一件装备，原来占着这个槽位的回到背包。返回被换下来的那件 */
export function equipItem(state: { inventory: GearItem[]; equipment: Record<string, GearItem | null> }, tables: Tables, itemId: string): GearItem | null {
  const idx = state.inventory.findIndex((g) => g.id === itemId)
  if (idx < 0) return null
  const item = state.inventory[idx]
  if (!isUsable(item.durability, tables.items.durability)) return null
  if (!(item.slot in state.equipment)) return null
  const previous = state.equipment[item.slot] ?? null
  state.inventory.splice(idx, 1)
  state.equipment[item.slot] = item
  if (previous) state.inventory.push(previous)
  return previous
}

/** 脱下一件装备放回背包 */
export function unequipItem(state: { inventory: GearItem[]; equipment: Record<string, GearItem | null> }, slot: string): GearItem | null {
  const item = state.equipment[slot]
  if (!item) return null
  state.equipment[slot] = null
  state.inventory.push(item)
  return item
}

/** 每打一场，身上带电的装备都磨损一点 */
export function wearEquipped(state: { equipment: Record<string, GearItem | null> }, tables: Tables): void {
  const cfg = tables.items.durability
  for (const item of Object.values(state.equipment)) {
    if (!item) continue
    item.durability = Math.max(cfg.min, item.durability - cfg.degradePerBattle)
  }
}

/** 维修花费：按基础战力折算的零件 */
export function repairCost(item: GearItem, tables: Tables): Record<string, number> {
  const base = baseOf(item, tables)
  return { parts: Math.max(1, Math.ceil((base?.power ?? 1) * tables.items.parts.transferCostRatio)) }
}

/** 维修：最高只能修到出厂完好度的 repairMaxRatio。返回是否真的修了 */
export function repairItem(item: GearItem, tables: Tables): boolean {
  const before = item.durability
  item.durability = repairDurability(item.durability, item.pristine, tables.items.durability)
  return item.durability > before
}

export type DismantleResult =
  | { ok: false; reason: string }
  | {
      ok: true
      /** 回收到的资源 */
      gained: Record<string, number>
      /** 拆出来的散装词条 */
      parts: Part[]
    }

/**
 * 拆解：完好度 0 也能拆。回收零件，并按 scrapYieldRatio 取出词条。
 * 外星装备额外给外星残骸。
 */
export function dismantleItem(item: GearItem, tables: Tables): DismantleResult {
  const base = baseOf(item, tables)
  if (!base) return { ok: false, reason: '目录里没有这件装备' }
  const gained: Record<string, number> = { parts: Math.max(1, Math.round(base.power * tables.items.parts.scrapYieldRatio)) }
  const dm = tables.gear.dismantle
  if (base.origin === 'alien') gained.alien_alloy = dm.alienAlloyPerItem
  else if (base.origin === 'prewar') gained.metal = Math.max(1, Math.round(base.power * dm.prewarMetalRatio))

  const keep = Math.floor(item.parts.length * (1 - tables.items.parts.scrapYieldRatio))
  return { ok: true, gained, parts: item.parts.slice(0, keep).map((p) => ({ ...p })) }
}
