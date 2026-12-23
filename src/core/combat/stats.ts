/**
 * 玩家的战力与战斗属性（数值骨架 1.3）。
 *
 *   战力 = (基础属性战力 + 装备战力 + 变异战力) × 状态修正
 *
 *   基础属性战力 = Σ(属性 cur × 权重)
 *   装备战力     = Σ(各槽装备战力，已含完好度与稀有度)
 *   变异战力     = Σ(两槽变异，同系集满时各乘套装倍率)
 *   状态修正     = 创伤 × 饥渴 × 理智危机 × 战败 Debuff
 */

import type { GameState, Tables, TacticDef } from '../types.ts'
import { weightedTotal } from '../attributes/attributes.ts'
import { gearStats } from '../items/gear.ts'
import { mutationBonuses, mutationPowerTotal } from '../items/mutations.ts'
import { effectiveAttributes, statusMultiplier } from '../survival/conditions.ts'

export function workshopLevel(state: Pick<GameState, 'facilityLevels'>, tables: Tables): number {
  const perLevel = tables.facilities.facilities.find((f) => f.id === 'workshop')?.effect.perLevel ?? 0
  return perLevel > 0 ? (state.facilityLevels['workshop'] ?? 0) : 0
}

/** 基础属性战力 */
export function basePower(state: GameState, tables: Tables, now = Infinity): number {
  return weightedTotal(effectiveAttributes(state, tables, now, 'cap'), tables.attributes)
}

/** 八个槽位装备的总战力 */
export function gearPowerTotal(state: GameState, tables: Tables): number {
  let total = 0
  const workshop = workshopLevel(state, tables)
  for (const item of Object.values(state.equipment)) {
    if (!item) continue
    total += gearStats(item, tables, workshop).power
  }
  return total
}

/** 战力明细，供角色页显示「我为什么这么强 / 这么弱」 */
export function powerBreakdown(state: GameState, tables: Tables, now = Infinity): { base: number; gear: number; mutation: number; status: number; total: number } {
  const base = basePower(state, tables, now)
  const gear = gearPowerTotal(state, tables)
  const mutation = mutationPowerTotal(state, tables)
  const status = statusMultiplier(state, tables, now)
  return { base, gear, mutation, status, total: (base + gear + mutation) * status }
}

/** 个人战力。区域门槛（X2）与敌人威胁评估都用它 */
export function playerPower(state: GameState, tables: Tables, now = Infinity): number {
  return powerBreakdown(state, tables, now).total
}

export function tacticOf(id: string | undefined, tables: Tables): TacticDef {
  return tables.constants.tactics.list.find((t) => t.id === id) ?? tables.constants.tactics.list[0]
}

/** 可以参战的单位：玩家或敌人 */
export interface Combatant {
  name: string
  hp: number
  maxHp: number
  atk: number
  def: number
  crit: number
  power: number
  /** 爆发型加成：前 burstRounds 回合攻击 × burstAtkMult，之后 × lateAtkMult */
  burstRounds: number
  burstAtkMult: number
  lateAtkMult: number
}

export function emptyCombatant(name: string): Combatant {
  return { name, hp: 0, maxHp: 0, atk: 0, def: 0, crit: 0, power: 0, burstRounds: 0, burstAtkMult: 1, lateAtkMult: 1 }
}

/**
 * 玩家此刻的战斗属性。
 * 生命取当前值：带着伤上阵就是带着伤打。装备提供的生命加在当前值之上。
 */
export function playerCombatant(state: GameState, tables: Tables, tacticId = state.tactic, now = Infinity): Combatant {
  const tactic = tacticOf(tacticId, tables)
  const attrs = effectiveAttributes(state, tables, now)
  const cfg = tables.constants.combat
  const workshop = workshopLevel(state, tables)

  let gearHp = 0
  let def = 0
  let crit = 0
  for (const item of Object.values(state.equipment)) {
    if (!item) continue
    const stats = gearStats(item, tables, workshop)
    gearHp += stats.hp
    def += stats.def
    crit += stats.crit
  }

  const bonus = mutationBonuses(state, tables)
  const power = playerPower(state, tables, now)
  // 装备与变异带来的战力同样让你更耐打：战斗生命按「总战力 / 属性战力」等比放大
  const attrPower = weightedTotal(attrs, tables.attributes)
  const hpScale = attrPower > 0 ? 1 + (power / attrPower - 1) * cfg.hpScalePerPowerRatio : 1
  const hp = Math.max(1, Math.round(((attrs.health?.cur ?? 0) + gearHp * (1 + bonus.hpRatio)) * Math.max(1, hpScale)))

  return {
    name: '你',
    hp,
    maxHp: hp,
    atk: power * cfg.atkPerPower * tactic.atkMult,
    def: def * tactic.defMult,
    crit: Math.min(0.5, cfg.critChance + crit + tactic.critBonus),
    power: power * tactic.atkMult,
    burstRounds: bonus.burstRounds,
    burstAtkMult: bonus.burstAtkMult,
    lateAtkMult: bonus.lateAtkMult,
  }
}

/** 威胁评估：敌人战力与玩家战力的比值 */
export function threatRatio(player: number, enemyPower: number): number {
  return player > 0 ? enemyPower / player : Infinity
}

export type ThreatLevel = 'low' | 'medium' | 'high'

export function threatLevel(ratio: number, tables: Tables): ThreatLevel {
  const cfg = tables.constants.combat
  if (ratio < cfg.threatLowRatio) return 'low'
  if (ratio <= cfg.threatHighRatio) return 'medium'
  return 'high'
}
