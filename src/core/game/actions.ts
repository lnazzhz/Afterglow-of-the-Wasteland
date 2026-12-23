/**
 * 玩家的主动操作：制作、用药、治疗、装备整理、逆向工程。
 *
 * 这些操作不占用游戏时间，也不消耗随机数以外的任何状态（随机数只用于制作时的品质）。
 * 需要花时间的事情（拾荒、巡逻、休整、收听）在 engine.ts 里按行动结算。
 */

import type { ConsumableDef, GameState, RecipeDef, Tables } from '../types.ts'
import type { Rng } from '../rng.ts'
import type { GearItem } from '../types.ts'
import type { Part } from '../items/parts.ts'
import { affixLimit, canAttach, transfer } from '../items/parts.ts'
import { dismantleItem, equipItem, findItem, gearName, gearStats, rollGear, unequipItem } from '../items/gear.ts'
import { installMutation, canInstall } from '../items/mutations.ts'
import { startDungeon as startDungeonCore } from '../explore/expedition.ts'
import { restoreCap } from '../attributes/attributes.ts'
import { addLog, bump } from '../game/state.ts'
import { resourceName } from '../economy/production.ts'
import { clamp, round3 } from '../util.ts'

export interface OpResult {
  ok: boolean
  reason?: string
}

// ---------------- 制作 ----------------

export function recipeOf(tables: Tables, id: string): RecipeDef | undefined {
  return tables.recipes.recipes.find((r) => r.id === id)
}

/** 一笔花费是否付得起。资源、瓶盖、稀有材料都可以出现在花费里 */
export function canPay(state: Pick<GameState, 'resources' | 'materials'>, cost: Record<string, number>): { ok: boolean; missing?: string } {
  for (const [id, need] of Object.entries(cost)) {
    const have = state.materials[id] ?? state.resources[id] ?? 0
    if (have < need) return { ok: false, missing: id }
  }
  return { ok: true }
}

export function pay(state: Pick<GameState, 'resources' | 'materials'>, cost: Record<string, number>): void {
  for (const [id, need] of Object.entries(cost)) {
    if (id in state.materials) state.materials[id] = round3(state.materials[id] - need)
    else state.resources[id] = round3((state.resources[id] ?? 0) - need)
  }
}

export function canCraft(state: GameState, tables: Tables, recipeId: string): OpResult {
  const recipe = recipeOf(tables, recipeId)
  if (!recipe) return { ok: false, reason: '没有这个配方' }
  if ((state.facilityLevels['workshop'] ?? 0) < recipe.workshop) return { ok: false, reason: `需要 ${recipe.workshop} 级工坊` }
  if (recipe.reverseEngineering && !state.reverseEngineered) return { ok: false, reason: '要先完成逆向工程' }
  const paid = canPay(state, recipe.cost)
  if (!paid.ok) return { ok: false, reason: `还缺 ${resourceName(tables, paid.missing ?? '')}` }
  return { ok: true }
}

/** 照着配方做一件东西。装备出厂时完好度是满的，品质按它所在档位的掉落分布抽取 */
export function craft(state: GameState, tables: Tables, recipeId: string, rng: Rng): OpResult & { gear?: GearItem } {
  const check = canCraft(state, tables, recipeId)
  if (!check.ok) return check
  const recipe = recipeOf(tables, recipeId)
  if (!recipe) return { ok: false, reason: '没有这个配方' }
  pay(state, recipe.cost)

  if (recipe.gear) {
    const base = tables.gear.bases.find((b) => b.id === recipe.gear)
    const gear = rollGear(tables, base?.tier ?? 1, rng, { baseId: recipe.gear, pristine: true })
    state.inventory.push(gear)
    bump(state, 'crafted')
    addLog(state, 'system', `你做出了${gearName(gear, tables)}。`, state.day)
    return { ok: true, gear }
  }
  if (recipe.item) {
    state.items[recipe.item] = (state.items[recipe.item] ?? 0) + (recipe.qty ?? 1)
    bump(state, 'crafted')
    addLog(state, 'system', `你做出了${tables.recipes.consumables.find((c) => c.id === recipe.item)?.name ?? recipe.item} ×${recipe.qty ?? 1}。`, state.day)
  }
  return { ok: true }
}

export function canResearch(state: GameState, tables: Tables): OpResult {
  const re = tables.recipes.reverseEngineering
  if (state.reverseEngineered) return { ok: false, reason: '已经研究过了' }
  if ((state.facilityLevels['workshop'] ?? 0) < re.workshopLevel) return { ok: false, reason: `需要 ${re.workshopLevel} 级工坊` }
  const paid = canPay(state, re.cost)
  if (!paid.ok) return { ok: false, reason: `还缺 ${resourceName(tables, paid.missing ?? '')}` }
  return { ok: true }
}

/** 逆向工程：一次性付费，之后就能照着外星装备的配方制作 */
export function researchReverseEngineering(state: GameState, tables: Tables): OpResult {
  const check = canResearch(state, tables)
  if (!check.ok) return check
  pay(state, tables.recipes.reverseEngineering.cost)
  state.reverseEngineered = true
  addLog(state, 'system', '逆向工程完成了。外星造物不再是只能拆开看的东西。', state.day)
  return { ok: true }
}

// ---------------- 用药 ----------------

export function consumableOf(tables: Tables, id: string): ConsumableDef | undefined {
  return tables.recipes.consumables.find((c) => c.id === id)
}

/** 用一件消耗品 */
export function useItem(state: GameState, tables: Tables, itemId: string): OpResult {
  const def = consumableOf(tables, itemId)
  if (!def) return { ok: false, reason: '没有这件东西' }
  if ((state.items[itemId] ?? 0) <= 0) return { ok: false, reason: '你没有这件东西' }
  const s = tables.constants.survival

  if (def.use === 'antibiotic') state.infection = clamp(state.infection - s.antibiotic.reduce, 0, 100)
  else if (def.use === 'radMedicine') state.radiation = clamp(state.radiation - s.radMedicine.reduce, 0, 100)
  else if (def.use === 'heal') {
    const health = state.attributes.health
    if (health) health.cur = clamp(health.cur + health.cap * (def.healRatio ?? 0), 0, health.cap)
  } else if (def.use === 'restoreCap' && def.restores) {
    restoreCap(state.attributes, def.restores, tables.items.medicines.find((m) => m.id === itemId)?.capRestore ?? 0)
    // 进阶模式的战败 Debuff：提前用对应的药剂可以解除
    if (itemId === tables.constants.death.advanced.cureMedicine) state.debuffUntil = 0
  }
  state.items[itemId] -= 1
  if (state.items[itemId] <= 0) delete state.items[itemId]
  bump(state, `used_${itemId}`)
  addLog(state, 'system', `你用了${def.name}。`, state.day)
  return { ok: true }
}

/**
 * 直接治疗：手上没有成品，也可以拿原料现配。
 * 抗生素压感染，抗辐射药压辐射。
 */
export function treat(state: GameState, tables: Tables, kind: 'antibiotic' | 'radMedicine'): OpResult {
  const s = tables.constants.survival
  const cfg = kind === 'antibiotic' ? s.antibiotic : s.radMedicine
  const meter = kind === 'antibiotic' ? state.infection : state.radiation
  if (meter <= 0) return { ok: false, reason: kind === 'antibiotic' ? '你没有感染' : '你身上没有辐射' }

  if ((state.items[kind] ?? 0) > 0) {
    return useItem(state, tables, kind)
  }
  const paid = canPay(state, cfg.cost)
  if (!paid.ok) return { ok: false, reason: `还缺 ${resourceName(tables, paid.missing ?? '')}` }
  pay(state, cfg.cost)
  if (kind === 'antibiotic') state.infection = clamp(state.infection - cfg.reduce, 0, 100)
  else state.radiation = clamp(state.radiation - cfg.reduce, 0, 100)
  bump(state, `treated_${kind}`)
  addLog(state, 'system', kind === 'antibiotic' ? '你服下了抗生素。伤口的跳动感轻了一些。' : '你吞下了抗辐射药。舌头麻了半小时，值得。', state.day)
  return { ok: true }
}

// ---------------- 变异 ----------------

/** 装上变异。调用方必须先用 mutations.json 的 confirmWarning 做二次确认，因为它卸不下来 */
export function install(state: GameState, tables: Tables, id: string): OpResult {
  const check = canInstall(state, id, tables)
  if (!check.ok) return check
  installMutation(state, id, tables)
  const def = tables.mutations.list.find((m) => m.id === id)
  addLog(state, 'system', `${def?.name ?? id}成了你的一部分。这件事没有回头路。`, state.day)
  return { ok: true }
}

// ---------------- 装备整理 ----------------

export function equipById(state: GameState, tables: Tables, itemId: string): OpResult {
  const item = findItem(state, itemId)
  if (!item) return { ok: false, reason: '没有这件装备' }
  if (item.durability <= 0) return { ok: false, reason: '它已经坏了，先修一修' }
  equipItem(state, tables, itemId)
  bump(state, 'equips')
  return { ok: true }
}

export function unequipSlot(state: GameState, slot: string): OpResult {
  if (!unequipItem(state, slot)) return { ok: false, reason: '这个位置没有装备' }
  return { ok: true }
}

export function dismantleInto(state: GameState, tables: Tables, itemId: string): OpResult & { gained?: Record<string, number> } {
  const item = findItem(state, itemId)
  if (!item) return { ok: false, reason: '没有这件装备' }
  const result = dismantleItem(item, tables)
  if (!result.ok) return { ok: false, reason: result.reason }
  // 从原来的位置拿走
  const idx = state.inventory.findIndex((g) => g.id === itemId)
  if (idx >= 0) state.inventory.splice(idx, 1)
  else if (state.equipment[item.slot]?.id === itemId) state.equipment[item.slot] = null

  for (const [id, n] of Object.entries(result.gained)) {
    if (id in state.materials || tables.gear.materials.some((m) => m.id === id)) state.materials[id] = (state.materials[id] ?? 0) + n
    else state.resources[id] = round3((state.resources[id] ?? 0) + n)
  }
  for (const part of result.parts) state.partBin.push(part)
  bump(state, 'dismantled')
  addLog(state, 'system', `你把${gearName(item, tables)}拆了，回收了 ${Object.entries(result.gained)
    .map(([id, n]) => `${resourceName(tables, id)} ${n}`)
    .join('、')}${result.parts.length > 0 ? `，还拆出 ${result.parts.length} 个零件` : ''}。`, state.day)
  return { ok: true, gained: result.gained }
}

/** 把背包里的一件装备直接穿上，如果它比身上那件强 */
export function autoEquipBest(state: GameState, tables: Tables): string[] {
  const workshop = state.facilityLevels['workshop'] ?? 0
  const worn: string[] = []
  for (const slot of tables.items.slots) {
    let best: GearItem | null = null
    let bestPower = -1
    for (const item of [...state.inventory, ...(state.equipment[slot] ? [state.equipment[slot] as GearItem] : [])]) {
      if (item.slot !== slot || item.durability <= 0) continue
      const power = gearStats(item, tables, workshop).power
      if (power > bestPower + 1e-9) {
        best = item
        bestPower = power
      }
    }
    if (best && state.equipment[slot]?.id !== best.id) {
      equipItem(state, tables, best.id)
      worn.push(gearName(best, tables))
    }
  }
  return worn
}

export function canRepair(state: GameState, tables: Tables, itemId: string): OpResult {
  const item = findItem(state, itemId)
  if (!item) return { ok: false, reason: '没有这件装备' }
  const cost = repairCostOf(item, tables)
  const paid = canPay(state, cost)
  if (!paid.ok) return { ok: false, reason: `还缺 ${resourceName(tables, paid.missing ?? '')}` }
  if (item.durability >= Math.floor(item.pristine * tables.items.durability.repairMaxRatio)) return { ok: false, reason: '它已经修到头了' }
  return { ok: true }
}

function repairCostOf(item: GearItem, tables: Tables): Record<string, number> {
  const base = tables.gear.bases.find((b) => b.id === item.baseId)
  return { parts: Math.max(1, Math.ceil((base?.power ?? 1) * tables.items.parts.transferCostRatio)) }
}

export function repairById(state: GameState, tables: Tables, itemId: string): OpResult {
  const check = canRepair(state, tables, itemId)
  if (!check.ok) return check
  const item = findItem(state, itemId)
  if (!item) return { ok: false, reason: '没有这件装备' }
  pay(state, repairCostOf(item, tables))
  item.durability = Math.min(item.pristine * tables.items.durability.repairMaxRatio, tables.items.durability.max)
  bump(state, 'repaired')
  return { ok: true }
}

/** 把一件装备上的词条拆下来，放进零件盒 */
export function detachToBin(state: GameState, itemId: string, partId: string): OpResult {
  const item = findItem(state, itemId)
  if (!item) return { ok: false, reason: '没有这件装备' }
  const idx = item.parts.findIndex((p: Part) => p.id === partId)
  if (idx < 0) return { ok: false, reason: '这件装备上没有这个零件' }
  const [part] = item.parts.splice(idx, 1)
  state.partBin.push({ ...part })
  return { ok: true }
}

/** 把零件盒里的一个零件装到一件装备上。要花零件，并且受稀有度的词条上限约束 */
export function attachFromBin(state: GameState, tables: Tables, itemId: string, partIndex: number): OpResult {
  const item = findItem(state, itemId)
  if (!item) return { ok: false, reason: '没有这件装备' }
  const part: Part | undefined = state.partBin[partIndex]
  if (!part) return { ok: false, reason: '没有这个零件' }
  const fixed = { ...part, slot: item.slot }
  const check = canAttach(item, fixed, tables.items)
  if (!check.ok) return check
  const base = tables.gear.bases.find((b) => b.id === item.baseId)
  const cost = { parts: Math.max(1, Math.ceil((base?.power ?? 1) * tables.items.parts.transferCostRatio)) }
  const paid = canPay(state, cost)
  if (!paid.ok) return { ok: false, reason: `还缺 ${resourceName(tables, paid.missing ?? '')}` }
  pay(state, cost)
  state.partBin.splice(partIndex, 1)
  // 直接移植：零件离开盒子，落到装备上，两边不会同时存在
  const src: GearItem = { id: 'bin', baseId: '', slot: item.slot, rarity: 'orange', durability: 100, pristine: 100, parts: [fixed] }
  const moved = transfer(src, part.id, item, tables.items)
  if (!moved.ok) {
    state.partBin.splice(partIndex, 0, part)
    return { ok: false, reason: moved.reason }
  }
  bump(state, 'partsMoved')
  return { ok: true }
}

/** 变异安装前的完整检查（界面入口） */
export function canInstallPublic(state: GameState, id: string, tables: Tables): OpResult {
  const check = canInstall(state, id, tables)
  return check.ok ? { ok: true } : { ok: false, reason: check.reason }
}

/** 进入副本（界面入口）。真正的判定在 explore/expedition.ts */
export function startDungeonPublic(state: GameState, tables: Tables, id: string): boolean {
  return startDungeonCore(state, tables, id)
}

export { affixLimit }
