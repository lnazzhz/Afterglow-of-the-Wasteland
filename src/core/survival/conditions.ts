/**
 * 五条卡点（W3 组 2）：创伤 / 感染 / 饥渴 / 辐射 / 理智。
 *
 * 每条卡点都有自己的累积方式、阈值、对效率的影响和恢复手段（见数值骨架 2.3）：
 *   创伤  战斗受伤累积      → 全局效率下降（最多 traumaMaxPenalty）    → 医疗站 + 时间
 *   感染  污染区域与受伤    → 生命恢复变慢                            → 抗生素、医疗站、自然消退
 *   饥渴  时间流逝          → 采集效率下降                              → 自动进食饮水（营地有存粮时）
 *   辐射  辐射区域          → 每 25 点让全部属性上限降低一档              → 抗辐射药、医疗站、自然消退
 *   理智  灾变、孤立、低士气 → 低于危机线时全局效率下降，并触发异常事件     → 收听电台、休整、有人做伴
 *
 * 理智的真值存在 attributes.sanity.cur 里；state.sanity 是它按 0–100 刻度的镜像，供旧断言使用。
 */

import type { GameState, RegionDef, Tables } from '../types.ts'
import type { AttrBag } from '../attributes/attributes.ts'
import { clamp, round3 } from '../util.ts'
import { gearStat } from '../items/gear.ts'

export type ConditionId = 'trauma' | 'infection' | 'hunger' | 'thirst' | 'radiation'
export type ConditionLevel = 'ok' | 'warn' | 'danger'

export interface ConditionView {
  id: ConditionId
  name: string
  /** 0–100，越高越糟 */
  value: number
  level: ConditionLevel
  warn: number
  danger: number
}

const CONDITION_IDS: ConditionId[] = ['trauma', 'infection', 'hunger', 'thirst', 'radiation']

/** 把 0–100 的数值换成一个百分等级：每 levelSize 点算一档（例如辐射每 25 点一档） */
export function tierOf(value: number, levelSize: number): number {
  return Math.floor(clamp(value, 0, 100) / levelSize)
}

export function conditionValue(state: GameState, id: ConditionId): number {
  return state[id]
}

export function conditionLevel(value: number, warn: number, danger: number): ConditionLevel {
  if (value >= danger) return 'danger'
  if (value >= warn) return 'warn'
  return 'ok'
}

export function conditionViews(state: GameState, tables: Tables): ConditionView[] {
  const out: ConditionView[] = []
  for (const id of CONDITION_IDS) {
    const th = tables.constants.survival.thresholds[id]
    const value = clamp(state[id], 0, 100)
    out.push({ id, name: th.name, value, level: conditionLevel(value, th.warn, th.danger), warn: th.warn, danger: th.danger })
  }
  return out
}

/** 任一条卡点进入危险区时必须给出明确提示（验收 #9） */
export function dangerousConditions(state: GameState, tables: Tables): ConditionView[] {
  return conditionViews(state, tables).filter((c) => c.level !== 'ok')
}

// ---------------- 各条卡点的影响 ----------------

/** 创伤：线性叠到 traumaMaxPenalty 为止 */
export function traumaPenalty(state: GameState, tables: Tables): number {
  const max = tables.constants.survival.traumaMaxPenalty
  return clamp((state.trauma / 100) * max, 0, max)
}

/** 饥渴：取饥饿与口渴中更糟的一项，每 10 点扣 hungerEfficiencyPenaltyPer10 */
export function hungerPenalty(state: GameState, tables: Tables): number {
  const s = tables.constants.survival
  const value = Math.max(state.hunger, state.thirst)
  return Math.min(s.hungerPenaltyCap, (value / 10) * s.hungerEfficiencyPenaltyPer10)
}

/** 感染：每 10 点让治疗效率下降 infectionHealPenaltyPer10 */
export function healPenalty(state: GameState, tables: Tables): number {
  const s = tables.constants.survival
  return Math.min(s.infectionPenaltyCap, (state.infection / 10) * s.infectionHealPenaltyPer10)
}

/** 辐射：每 25 点让全部属性的上限降低 radiationCapLossPer25 */
export function radiationCapMult(state: GameState, tables: Tables): number {
  const s = tables.constants.survival
  const tiers = tierOf(state.radiation, s.radiationTierSize)
  return clamp(1 - tiers * s.radiationCapLossPer25, 0, 1)
}

/** 治疗效率：感染越重，回血、消退感染和创伤越慢 */
export function healEfficiency(state: GameState, tables: Tables): number {
  const s = tables.constants.survival
  return clamp(1 - healPenalty(state, tables), s.efficiencyFloor, 1)
}

export function sanityRatio(state: GameState): number {
  const pair = state.attributes.sanity
  if (!pair || pair.cap <= 0) return 0
  return clamp(pair.cur / pair.cap, 0, 1)
}

/** 理智：低于危机线时全局效率下降，并可能触发异常事件 */
export function sanityCrisisPenalty(state: GameState, tables: Tables): number {
  const s = tables.constants.survival
  return sanityRatio(state) * 100 < s.sanityCrisisThreshold ? s.sanityCrisisPenalty : 0
}

export function inSanityCrisis(state: GameState, tables: Tables): boolean {
  return sanityCrisisPenalty(state, tables) > 0
}

export function inSanityWarning(state: GameState, tables: Tables): boolean {
  return sanityRatio(state) * 100 < tables.constants.survival.sanityWarnThreshold
}

/** 进阶模式的战败 Debuff 是否仍在生效 */
export function debuffActive(state: GameState, now: number): boolean {
  return state.debuffUntil > now
}

/**
 * 全局状态修正：创伤 × 饥渴 × 理智危机 × 战败 Debuff。
 * 先按加法叠加各条的影响再统一乘上去；每一条单独都能被断言。
 */
export function statusMultiplier(state: GameState, tables: Tables, now = Infinity): number {
  const s = tables.constants.survival
  const hungerPart = clamp(1 - hungerPenalty(state, tables), s.efficiencyFloor, 1)
  const traumaPart = 1 - traumaPenalty(state, tables)
  const sanityPart = 1 - sanityCrisisPenalty(state, tables)
  const debuffPart = debuffActive(state, now) ? tables.constants.death.advanced.debuffEfficiency : 1
  return clamp(hungerPart * traumaPart * sanityPart * debuffPart, s.efficiencyFloor, 1)
}

// ---------------- 属性的有效值 ----------------

/**
 * 把辐射、简单模式的临时下降折算进属性，得到「此刻真正能用」的属性。
 * 返回的是新对象，不改动存档里的属性本体。
 */
export function effectiveAttributes(
  state: GameState,
  tables: Tables,
  now = Infinity,
  mode: 'cur' | 'cap' = 'cur',
): AttrBag {
  const radMult = radiationCapMult(state, tables)
  const out: AttrBag = {}
  for (const def of tables.attributes.attributes) {
    const pair = state.attributes[def.id]
    if (!pair) continue
    let cap = Math.max(1, Math.round(pair.cap * radMult))
    // mode = 'cap' 时把当前值也取上限：战力看的是潜力，不随今晚睡得好不好跳动
    let cur = Math.min(mode === 'cap' ? cap : pair.cur, cap)
    if (state.tempDropUntil > now) {
      cap = Math.max(1, Math.round(cap * (1 - tables.constants.death.easy.tempDropRatio)))
      cur = Math.min(cur, cap)
    }
    out[def.id] = { cap, ceiling: pair.ceiling, cur }
  }
  return out
}

// ---------------- 累积与恢复 ----------------

export interface HourContext {
  /** 这个小时营地里有食物可吃 */
  fed: boolean
  /** 这个小时营地里 有水可喝 */
  watered: boolean
  medicalLevel: number
}

/**
 * 按第 1 阶段的刻度增减理智。数据表里所有理智数值（灾变扣多少、听电台回多少）
 * 都是这个刻度；属性本体的上限会随阶段变大，所以这里先换算再落到 cur 上。
 */
export function changeSanity(state: GameState, tables: Tables, deltaMeter: number): void {
  const pair = state.attributes.sanity
  if (!pair || pair.cap <= 0) return
  const meterMax = tables.constants.survival.startSanity
  const scale = pair.cap / meterMax
  pair.cur = clamp(pair.cur + deltaMeter * scale, 0, pair.cap)
}

/**
 * 每个游戏小时结算一次卡点的自然变化。一天调用 24 次。
 * 所有「每天多少」的速率在这里除以 24。
 */
export function applyHourlyConditions(state: GameState, tables: Tables, ctx: HourContext): void {
  const s = tables.constants.survival
  const hour = 1 / 24

  // 饥渴：有得吃就往回走，没得吃就往上走
  const hungerDelta = ctx.fed ? -s.fedRecoverPerDay * hour : s.hungerPerDay * hour
  const thirstDelta = ctx.watered ? -s.fedRecoverPerDay * hour : s.thirstPerDay * hour
  state.hunger = clamp(state.hunger + hungerDelta, 0, 100)
  state.thirst = clamp(state.thirst + thirstDelta, 0, 100)

  const heal = healEfficiency(state, tables)
  const starving = state.hunger >= s.thresholds.hunger.danger || state.thirst >= s.thresholds.thirst.danger

  // 感染：自然消退，医疗站加速
  const infectionClear = (s.infectionNaturalClearPerDay + ctx.medicalLevel * s.medicalInfectionClearBonus) * hour * heal
  state.infection = clamp(state.infection - infectionClear, 0, 100)

  // 创伤：时间与医疗站
  const traumaHeal = (s.traumaHealPerDay + ctx.medicalLevel * s.traumaHealPerMedicalLevel) * hour * heal
  state.trauma = clamp(state.trauma - traumaHeal, 0, 100)

  // 辐射：缓慢自然消退
  state.radiation = clamp(state.radiation - s.radiationNaturalDecayPerDay * hour, 0, 100)

  // 生命：没在挨饿时缓慢回血；辐射系变异会持续掉血
  const drain = mutationDrain(state, tables)
  const health = state.attributes.health
  if (health) {
    let delta = 0
    if (!starving) delta += health.cap * s.healthRegenPerDayRatio * hour * heal
    if (starving) delta -= health.cap * s.starvationHealthLossPerDay * hour
    if (state.infection >= s.thresholds.infection.danger) delta -= health.cap * s.infectionHealthLossPerDay * hour
    delta -= drain.healthPerDay * hour
    health.cur = clamp(health.cur + delta, 0, health.cap)
  }

  // 体力
  const stamina = state.attributes.stamina
  if (stamina) stamina.cur = clamp(stamina.cur + s.staminaRegenPerHour * hour, 0, stamina.cap)

  // 理智：被动恢复、有人做伴加分、独自一人扣分、士气低落扣分、污染系变异扣分
  let sanityDelta = s.recoverSanityPerRadioDay * s.sanityPassiveRecoverRatio * hour
  if (state.population <= 1) {
    sanityDelta -= s.sanityIsolationPerDay * hour
  } else {
    const social = Math.min(s.sanitySocialMaxPerDay, (state.population - 1) * s.sanitySocialPerSurvivorPerDay)
    sanityDelta += social * hour
  }
  if (state.morale < tables.constants.population.moraleLowThreshold) sanityDelta -= s.sanityMoraleLowPerDay * hour
  sanityDelta -= drain.sanityPerDay * hour
  changeSanity(state, tables, sanityDelta)
}

/** 变异带来的持续代价。两槽都算 */
export function mutationDrain(state: GameState, tables: Tables): { healthPerDay: number; sanityPerDay: number } {
  const out = { healthPerDay: 0, sanityPerDay: 0 }
  for (const id of state.mutations) {
    if (!id) continue
    const def = tables.mutations.list.find((m) => m.id === id)
    if (!def) continue
    const line = tables.mutations.lines[def.line]
    out.healthPerDay += line.healthDrainPerDay ?? 0
    out.sanityPerDay += Math.abs(line.sanityPerDay ?? 0)
  }
  return out
}

/** 在区域里活动时接触到的污染与辐射。巡逻的接触量是拾荒的 patrolExposureMult 倍 */
export function applyExposure(state: GameState, tables: Tables, region: RegionDef, kind: 'scavenge' | 'patrol'): void {
  const s = tables.constants.survival
  const mult = kind === 'patrol' ? s.patrolExposureMult : 1
  const resist = infectionResist(state, tables)
  state.infection = clamp(state.infection + s.infectionPerAction * region.pollution * mult * (1 - resist), 0, 100)
  const rad = radResist(state, tables)
  state.radiation = clamp(state.radiation + s.radiationPerAction * region.radiation * mult * (1 - rad), 0, 100)
}

/** 装备提供的感染抗性（0–1），各部位相加后不超过 0.8 */
export function infectionResist(state: GameState, tables: Tables): number {
  let total = 0
  for (const item of Object.values(state.equipment ?? {})) {
    if (!item) continue
    total += gearStat(item, tables, 'infectionResist', state.facilityLevels['workshop'] ?? 0)
  }
  return Math.min(tables.constants.survival.resistCap, round3(total))
}

/** 装备与辐射系变异提供的辐射抗性（0–1） */
export function radResist(state: GameState, tables: Tables): number {
  let total = 0
  for (const item of Object.values(state.equipment ?? {})) {
    if (!item) continue
    total += gearStat(item, tables, 'radResist', state.facilityLevels['workshop'] ?? 0)
  }
  for (const id of state.mutations ?? []) {
    if (!id) continue
    const def = tables.mutations.list.find((m) => m.id === id)
    if (def) total += tables.mutations.lines[def.line].radResist ?? 0
  }
  return Math.min(tables.constants.survival.resistCap, round3(total))
}

/** 战斗中受重伤：留下创伤，伤口也可能感染 */
/**
 * 战斗中受伤：留下创伤，伤口也可能感染。
 * @param severity 这场仗打得多惨，0–1。赢得轻松几乎不留创伤，被打得很惨才会
 */
export function applyInjury(state: GameState, tables: Tables, severity: number): void {
  const s = tables.constants.survival
  state.trauma = clamp(state.trauma + s.injuryTrauma * severity, 0, 100)
  state.infection = clamp(state.infection + s.injuryInfection * severity * (1 - infectionResist(state, tables)), 0, 100)
}

/** 让 state.sanity 与属性里的理智保持一致。每次推进结束时调用 */
export function syncSanity(state: GameState): void {
  const pair = state.attributes.sanity
  if (!pair) return
  const scale = pair.cap > 0 ? pair.cap / 100 : 1
  state.sanity = clamp(pair.cur / Math.max(scale, 1e-9), 0, 100)
}
