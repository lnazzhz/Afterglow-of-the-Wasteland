/**
 * 变异双槽（W5 / 门 2）。
 *
 * 规则（C1 / A9 / 数值骨架 2.2）：
 *   - 两个槽位，可混搭；同系集满 2 槽时，两枚变异的战力各乘 setBonusMultiplier
 *   - 变异不可卸下：install 没有对应的反向操作
 *   - 污染系是爆发型：前几回合攻击更高，之后略低；代价是理智消耗加快、营地士气目标下降
 *   - 辐射系是持续型：生命更高、辐射抗性更高；代价是持续掉血
 */

import type { GameState, MutationDef, Tables } from '../types.ts'
import type { Rng } from '../rng.ts'

export function mutationDef(id: string | null, tables: Tables): MutationDef | undefined {
  if (!id) return undefined
  return tables.mutations.list.find((m) => m.id === id)
}

export function lineOf(def: MutationDef, tables: Tables) {
  return tables.mutations.lines[def.line]
}

/** 两槽都装了，并且属于同一条路线 */
export function hasSetBonus(state: Pick<GameState, 'mutations'>, tables: Tables): boolean {
  const [a, b] = state.mutations
  if (!a || !b) return false
  const da = mutationDef(a, tables)
  const db = mutationDef(b, tables)
  return !!da && !!db && da.line === db.line
}

export function emptyMutationSlot(state: Pick<GameState, 'mutations'>): number {
  return state.mutations.findIndex((m) => !m)
}

/** 单枚变异计入战力的数值 */
export function singleMutationPower(state: Pick<GameState, 'mutations'>, def: MutationDef, tables: Tables): number {
  const set = hasSetBonus(state, tables)
  return def.power * (set ? tables.items.variants.setBonusMultiplier : 1)
}

/** 两槽变异计入战力的总和 */
export function mutationPowerTotal(state: Pick<GameState, 'mutations'>, tables: Tables): number {
  let total = 0
  for (const id of state.mutations) {
    const def = mutationDef(id, tables)
    if (def) total += singleMutationPower(state, def, tables)
  }
  return total
}

export interface MutationBonuses {
  hpRatio: number
  radResist: number
  burstRounds: number
  burstAtkMult: number
  lateAtkMult: number
  moralePenalty: number
}

export function mutationBonuses(state: Pick<GameState, 'mutations'>, tables: Tables): MutationBonuses {
  const out: MutationBonuses = { hpRatio: 0, radResist: 0, burstRounds: 0, burstAtkMult: 1, lateAtkMult: 1, moralePenalty: 0 }
  let sawPollution = false
  for (const id of state.mutations) {
    const def = mutationDef(id, tables)
    if (!def) continue
    const line = lineOf(def, tables)
    out.hpRatio += line.hpBonusRatio ?? 0
    out.radResist += line.radResist ?? 0
    out.moralePenalty += line.moralePenalty ?? 0
    if (def.line === 'pollution') {
      sawPollution = true
      out.burstAtkMult = Math.max(out.burstAtkMult, line.burstAtkMult ?? 1)
      out.lateAtkMult = Math.min(out.lateAtkMult, line.lateAtkMult ?? 1)
    }
  }
  const pollution = tables.mutations.lines.pollution
  out.burstRounds = sawPollution ? pollution.burstRounds ?? 0 : 0
  return out
}

export function canInstall(
  state: Pick<GameState, 'mutations' | 'mutationSamples'>,
  id: string,
  tables: Tables,
): { ok: boolean; reason?: string } {
  if (!mutationDef(id, tables)) return { ok: false, reason: '没有这枚变异' }
  if (!state.mutationSamples.includes(id)) return { ok: false, reason: '你手上没有这枚变异样本' }
  if (state.mutations.includes(id)) return { ok: false, reason: '你已经装着同一枚变异了' }
  if (emptyMutationSlot(state) < 0) return { ok: false, reason: '两个变异槽都已经满了' }
  return { ok: true }
}

/**
 * 装上变异。**没有卸下函数**，这是有意的。
 * 调用方（界面）必须先用 mutations.json 的 confirmWarning 做二次确认。
 */
export function installMutation(state: Pick<GameState, 'mutations' | 'mutationSamples'>, id: string, tables: Tables): boolean {
  const def = mutationDef(id, tables)
  if (!def) return false
  const slot = emptyMutationSlot(state)
  if (slot < 0 || !state.mutationSamples.includes(id)) return false
  // 同一枚变异装两遍没有任何意义，底层也拦住
  if (state.mutations.includes(id)) return false
  state.mutationSamples.splice(state.mutationSamples.indexOf(id), 1)
  state.mutations[slot] = id
  return true
}

/**
 * 判定是否捡到变异样本。
 * 污染系来自变异生物与外星造物；辐射系来自有辐射的区域（拾荒时）。
 * 只会掉不高于当前深度档位的变异，越接近当前深度的档位越常见。
 */
export function rollMutationDrop(
  tables: Tables,
  depth: number,
  source: { kind: 'patrol' | 'scavenge'; enemyClass?: string },
  rng: Rng,
): string | null {
  for (const lineId of tables.items.variants.list as ('pollution' | 'radiation')[]) {
    const line = tables.mutations.lines[lineId]
    if (source.kind === 'patrol') {
      if (!source.enemyClass || !line.dropFromClasses?.includes(source.enemyClass)) continue
    } else if ((line.dropFromDepths ?? 99) > depth) {
      continue
    }
    if (!rng.chance(line.dropChance)) continue
    const pool = tables.mutations.list.filter((m) => m.line === lineId && m.tier <= depth)
    if (pool.length === 0) continue
    const weights = pool.map((m) => Math.max(1, m.tier))
    return pool[rng.weightedIndex(weights)].id
  }
  return null
}
