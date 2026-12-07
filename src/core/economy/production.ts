/**
 * 每日推进：电力 → 生产 → 消耗 → 生存卡点 → 灾变 → 三轴进度。
 *
 * 纯函数：接收 state 与 tables，返回当天报告，不直接改外部状态。
 * 修改 state 的动作集中在 applyDay 里，便于测试与模拟器复用。
 */

import type { DifficultyId, GameState, Tables } from '../types.ts'
import type { Rng } from '../rng.ts'
import { defenseMitigation, rollDisaster } from '../disaster/disaster.ts'
import type { DisasterEvent } from '../disaster/disaster.ts'

export interface DayReport {
  day: number
  powerCapacity: number
  powerDemand: number
  powerEfficiency: number
  produced: Record<string, number>
  consumed: Record<string, number>
  efficiency: number
  /** 感染对治疗效率的影响（W2 起单独暴露，不再混进生产效率） */
  healEfficiency: number
  disaster: DisasterEvent | null
  lossRate: number
  warnings: string[]
}

/** 取某设施的 effect.perLevel，找不到返回 0（校验器已保证设施存在） */
function perLevelOf(tables: Tables, facilityId: string): number {
  const f = tables.facilities.facilities.find((x) => x.id === facilityId)
  return f ? f.effect.perLevel : 0
}

/** 初始状态：全部设施 0 级，只有最基础的资源与人 */
export function createInitialState(tables: Tables): GameState {
  const resources: Record<string, number> = {}
  for (const r of tables.resources.resources) resources[r.id] = r.startAmount
  for (const c of tables.resources.currencies) resources[c.id] = c.startAmount

  const facilityLevels: Record<string, number> = {}
  for (const f of tables.facilities.facilities) facilityLevels[f.id] = 0

  const axisProgress: Record<string, number> = {}
  for (const a of tables.axes.axes) axisProgress[a.id] = 0

  return {
    day: tables.constants.time.startDay,
    resources,
    facilityLevels,
    population: tables.constants.population.startPopulation,
    morale: tables.constants.population.startMorale,
    sanity: tables.constants.survival.startSanity,
    hunger: 0,
    infection: 0,
    radiation: 0,
    traumaPenalty: 0,
    axisProgress,
    alive: true,
    stats: { disasters: 0, bigDisasters: 0, battles: 0, warnings: 0 },
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

/** 单日推进（不修改 state 的纯计算部分） */
export function computeDay(
  state: GameState,
  tables: Tables,
  mode: DifficultyId,
  rng: Rng,
  bigDisasterActive: boolean,
): DayReport {
  const c = tables.constants
  const warnings: string[] = []

  // ---------- 生存卡点带来的效率修正 ----------
  // 所有上限与下限都来自 constants.json，代码里不留魔法数字（W2 常量化）
  const hungerPenalty = Math.min(
    c.survival.hungerPenaltyCap,
    (state.hunger / 10) * c.survival.hungerEfficiencyPenaltyPer10,
  )
  const infectionPenalty = Math.min(
    c.survival.infectionPenaltyCap,
    (state.infection / 10) * c.survival.infectionHealPenaltyPer10,
  )
  const efficiency = clamp(1 - hungerPenalty, c.survival.efficiencyFloor, 1)
  const healEfficiency = clamp(1 - infectionPenalty, c.survival.efficiencyFloor, 1)

  // ---------- 电力 ----------
  let powerDemand = 0
  for (const f of tables.facilities.facilities) {
    const lv = state.facilityLevels[f.id] ?? 0
    if (lv > 0) powerDemand += f.powerUse
  }
  const powerCapacityRaw = (state.facilityLevels['power'] ?? 0) * perLevelOf(tables, 'power')

  // 燃料不足会限制实际发电量（制造燃料循环，不允许死锁：燃料可由拾荒获得）
  const fuelNeeded = powerCapacityRaw * c.power.fuelPerPowerUnit
  const fuelHave = state.resources['fuel'] ?? 0
  const fuelLimitedCapacity = c.power.fuelPerPowerUnit > 0 ? fuelHave / c.power.fuelPerPowerUnit : powerCapacityRaw
  const powerCapacity = Math.min(powerCapacityRaw, fuelLimitedCapacity)

  // 完全没有电时效率为 0 —— 下限只适用于"有电但不够"的情形。
  // 之前的写法会让 0 电力也跑到 35% 产能，等于电力系统形同虚设。
  const powerEfficiency =
    powerDemand <= 0
      ? 1
      : powerCapacity <= 0
        ? 0
        : clamp(powerCapacity / powerDemand, c.power.underSupplyEfficiencyFloor, 1)

  // ---------- 生产 ----------
  const produced: Record<string, number> = {}
  const push = (id: string, amount: number) => {
    if (amount <= 0) return
    produced[id] = (produced[id] ?? 0) + amount
  }

  const workshopLv = state.facilityLevels['workshop'] ?? 0
  const scavengeBonus = 1 + workshopLv * c.scavenge.bonusPerWorkshopLevel

  const waterOut = (state.facilityLevels['water'] ?? 0) * perLevelOf(tables, 'water') * powerEfficiency * efficiency
  if (waterOut > 0) push('water', waterOut)

  const foodOut = (state.facilityLevels['farm'] ?? 0) * perLevelOf(tables, 'farm') * powerEfficiency * efficiency
  if (foodOut > 0) push('food', foodOut)

  for (const r of tables.resources.resources) {
    if (r.scavengePerDay > 0) push(r.id, r.scavengePerDay * scavengeBonus * efficiency)
  }

  // ---------- 消耗 ----------
  const consumed: Record<string, number> = {}
  const take = (id: string, amount: number) => {
    if (amount <= 0) return
    consumed[id] = (consumed[id] ?? 0) + amount
  }

  take('food', state.population * c.population.foodPerSurvivorPerDay)
  take('water', state.population * c.population.waterPerSurvivorPerDay)

  for (const f of tables.facilities.facilities) {
    const lv = state.facilityLevels[f.id] ?? 0
    if (lv <= 0) continue
    for (const [resId, amount] of Object.entries(f.upkeep)) {
      take(resId, amount * lv)
    }
  }

  // 燃料消耗 = 实际发电量
  if (powerCapacity > 0) take('fuel', powerCapacity * c.power.fuelPerPowerUnit)

  // ---------- 结算资源 ----------
  const capacityOf = (id: string) => {
    const r = tables.resources.resources.find((x) => x.id === id)
    if (r) return r.capacity
    const cur = tables.resources.currencies.find((x) => x.id === id)
    return cur ? cur.capacity : Number.MAX_SAFE_INTEGER
  }

  const ids = new Set([...Object.keys(produced), ...Object.keys(consumed), ...Object.keys(state.resources)])
  for (const id of ids) {
    const delta = (produced[id] ?? 0) - (consumed[id] ?? 0)
    const next = (state.resources[id] ?? 0) + delta
    const clamped = clamp(next, 0, capacityOf(id))
    if (next < 0) {
      warnings.push(`${id} 短缺 ${Math.abs(next).toFixed(1)}`)
    }
    state.resources[id] = clamped
  }

  // ---------- 五条卡点 ----------
  state.hunger = clamp(state.hunger + c.survival.hungerPerDay - c.survival.hungerReliefPerDay, 0, 100)
  state.infection = clamp(state.infection, 0, 100)
  state.radiation = clamp(state.radiation, 0, 100)
  state.sanity = clamp(state.sanity + c.survival.recoverSanityPerRadioDay * c.survival.sanityPassiveRecoverRatio, 0, 100)

  // ---------- 灾变 ----------
  const disaster = rollDisaster(state.day, mode, tables, rng, bigDisasterActive)
  const mitigation = defenseMitigation(tables, state.facilityLevels)
  let lossRate = 0

  if (disaster) {
    state.stats.disasters += 1
    if (disaster.kind === 'big') state.stats.bigDisasters += 1

    const eff = disaster.def.effect
    const scaled = 1 - mitigation
    if (eff.resource && eff.ratio) {
      const cur = state.resources[eff.resource] ?? 0
      const lost = cur * eff.ratio * scaled
      state.resources[eff.resource] = clamp(cur - lost, 0, capacityOf(eff.resource))
      lossRate = eff.ratio * scaled
    }
    if (eff.sanity) {
      state.sanity = clamp(
        state.sanity - eff.sanity * (1 - mitigation * c.survival.sanityDamageMitigationFactor),
        0,
        c.survival.startSanity,
      )
    }
    if (eff.population) state.population = Math.max(1, state.population - eff.population)
  }

  // ---------- 三轴进度 ----------
  const ap = c.axisProgress
  const anyProduction = Object.keys(produced).length > 0
  if (anyProduction) state.axisProgress['survival'] += ap.survivalPerProductiveDay
  if (disaster) state.axisProgress['survival'] += ap.survivalPerDisasterHandled

  const totalFacilityLevels = Object.values(state.facilityLevels).reduce((a, b) => a + b, 0)
  // 基地轴：设施等级 × 人口系数。
  // 只用「等级和」会在九设施全满（45 级）后停滞，所以要让人口参与放大；
  // 再加灾变应对项，让"扛过灾变"也被记为文明积累。
  const popCoupling = 1 + ap.basePopCoupling * state.population
  state.axisProgress['base'] += ap.basePerFacilityLevel * totalFacilityLevels * popCoupling + ap.basePerSurvivor * state.population
  if (disaster) state.axisProgress['base'] += ap.basePerDisasterHandled

  state.axisProgress['explore'] += ap.explorePerScoutDay

  state.day += 1
  state.stats.warnings += warnings.length

  return {
    day: state.day - 1,
    powerCapacity: powerCapacityRaw,
    powerDemand,
    powerEfficiency,
    produced,
    consumed,
    efficiency,
    healEfficiency,
    disaster,
    lossRate,
    warnings,
  }
}

/**
 * 尝试升级一座设施（消耗资源）。
 * 返回升级成功的设施 id；资源不够返回 null。
 */
export function tryUpgrade(state: GameState, tables: Tables, facilityId: string): string | null {
  const def = tables.facilities.facilities.find((f) => f.id === facilityId)
  if (!def) return null

  const lv = state.facilityLevels[facilityId] ?? 0
  if (lv >= tables.facilities.maxLevel) return null

  // 第 n 级（lv → lv+1）花费 = baseCost * costGrowth^lv
  const multiplier = Math.pow(def.costGrowth, lv)
  for (const [resId, base] of Object.entries(def.baseCost)) {
    const need = base * multiplier
    if ((state.resources[resId] ?? 0) < need) return null
  }
  for (const [resId, base] of Object.entries(def.baseCost)) {
    state.resources[resId] = (state.resources[resId] ?? 0) - base * multiplier
  }
  state.facilityLevels[facilityId] = lv + 1
  return facilityId
}

/** 简单的自动升级策略：按优先级依次尝试，每天最多升一级 */
export const UPGRADE_PRIORITY = ['power', 'farm', 'water', 'tower', 'warehouse', 'workshop', 'radio', 'medical', 'recruiter']

export function autoUpgradeDaily(state: GameState, tables: Tables): string | null {
  for (const id of UPGRADE_PRIORITY) {
    const ok = tryUpgrade(state, tables, id)
    if (ok) return ok
  }
  return null
}
