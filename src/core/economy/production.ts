/**
 * 基地经济：电力 → 维护 → 生产 → 吃喝，按游戏时间连续结算。
 *
 * v0.3（W3）：从「一天一结算」改成「按小时结算」。
 *   applyRates(state, tables, days)   结算一段时间的产出与消耗，days 可以是不足一天的数
 *   dailyEvents(...)                  一天结束时的结算：灾变、三轴进度、士气、招募、行情
 *   computeDay(...)                   把上面两步按一天串起来，供自检与模拟器使用
 *
 * 这一层只改数字，不产生战斗、不弹选择。所有数值来自 assets/data。
 */

import type { CostMap, DifficultyId, GameState, LogKind, Tables } from '../types.ts'
import type { Rng } from '../rng.ts'
import { defenseMitigation, rollDisaster } from '../disaster/disaster.ts'
import type { DisasterEvent } from '../disaster/disaster.ts'
import {
  applyHourlyConditions,
  changeSanity,
  healEfficiency,
  inSanityCrisis,
  statusMultiplier,
  syncSanity,
} from '../survival/conditions.ts'
import { addLog, bump, createNewGame } from '../game/state.ts'
import { driftMorale, jobBonus, moraleFactor, populationCap, removeSurvivor, rollRecruit } from '../base/survivors.ts'
import { growOnStageUp, playerStage, stageOf } from '../progression/axes.ts'
import { clamp, round3 } from '../util.ts'

export interface DayReport {
  day: number
  powerCapacity: number
  powerDemand: number
  powerEfficiency: number
  produced: Record<string, number>
  consumed: Record<string, number>
  /** 玩家状态对个人行动的修正（创伤、饥渴、理智危机、战败 Debuff） */
  efficiency: number
  /** 感染对治疗效率的影响（W2 起单独暴露，不再混进生产效率） */
  healEfficiency: number
  disaster: DisasterEvent | null
  lossRate: number
  warnings: string[]
}

/** 结算过程中产生的、需要让玩家看到的消息 */
export interface Note {
  kind: LogKind
  text: string
}

export interface DayEventsResult extends DayReport {
  notes: Note[]
  /** 本次结算期间属性成长到了第几阶段；没有跃迁为 0 */
  stageUp: number
}

export interface RatesResult {
  produced: Record<string, number>
  consumed: Record<string, number>
  /** 因为仓库装不下而浪费掉的量 */
  wasted: Record<string, number>
  power: PowerPlan
  fed: boolean
  watered: boolean
}

export function facilityOf(tables: Tables, id: string) {
  return tables.facilities.facilities.find((f) => f.id === id)
}

export function facilityLevel(state: Pick<GameState, 'facilityLevels'>, id: string): number {
  return state.facilityLevels[id] ?? 0
}

export function resourceName(tables: Tables, id: string): string {
  return (
    tables.resources.resources.find((r) => r.id === id)?.name ??
    tables.resources.currencies.find((c) => c.id === id)?.name ??
    tables.gear.materials.find((m) => m.id === id)?.name ??
    id
  )
}

function add(map: Record<string, number>, id: string, amount: number): void {
  if (amount <= 0) return
  map[id] = (map[id] ?? 0) + amount
}

// ---------------- 仓储 ----------------

export function baseAxisStage(state: Pick<GameState, 'axisProgress'>, tables: Tables): number {
  const axis = tables.axes.axes.find((a) => a.id === 'base')
  return axis ? stageOf(axis, state.axisProgress['base'] ?? 0).id : 1
}

/** 某项资源的仓储上限。仓库按比例放大，基地轴每升一段再放大一截 */
export function capacityOf(tables: Tables, facilityLevels: Record<string, number>, id: string, baseStage = 1): number {
  const currency = tables.resources.currencies.find((c) => c.id === id)
  if (currency) return currency.capacity
  const def = tables.resources.resources.find((r) => r.id === id)
  if (!def) return Number.MAX_SAFE_INTEGER

  const warehouseLv = facilityLevels['warehouse'] ?? 0
  const warehousePerLevel = facilityOf(tables, 'warehouse')?.effect.perLevel ?? 0
  const stageBonus = 1 + Math.max(0, baseStage - 1) * tables.constants.economy.capacityBonusPerBaseStage
  return def.capacity * (1 + warehouseLv * warehousePerLevel) * stageBonus
}

// ---------------- 电力 ----------------

export interface PowerPlan {
  /** 不考虑燃料时的发电能力 */
  raw: number
  /** 这段时间实际能发出的电 */
  capacity: number
  demand: number
  /** 供电率（有电但不够时保底 underSupplyEfficiencyFloor；完全没电为 0） */
  efficiency: number
  /** 每座用电设施实际拿到的电力比例 */
  ratio: Record<string, number>
}

/**
 * 供电计划。电力不足时按 constants.json power.priority 的顺序供电，排在后面的先被降载。
 * 燃料不够时，能发多少电由手上的燃料决定（燃料可以靠拾荒获得，所以不会死锁）。
 */
export function planPower(tables: Tables, facilityLevels: Record<string, number>, fuel: number, days: number): PowerPlan {
  const c = tables.constants
  const raw = (facilityLevels['power'] ?? 0) * (facilityOf(tables, 'power')?.effect.perLevel ?? 0)

  const users: string[] = []
  let demand = 0
  for (const f of tables.facilities.facilities) {
    if ((facilityLevels[f.id] ?? 0) > 0 && f.powerUse > 0) {
      demand += f.powerUse
      users.push(f.id)
    }
  }

  const perUnit = c.power.fuelPerPowerUnit
  const fuelLimit = perUnit > 0 && days > 0 ? Math.max(0, fuel) / (perUnit * days) : Infinity
  const capacity = Math.max(0, Math.min(raw, fuelLimit))

  const ratio: Record<string, number> = {}
  for (const id of users) ratio[id] = 0
  const listed = c.power.priority.filter((id) => users.includes(id))
  const order = [...listed, ...users.filter((id) => !c.power.priority.includes(id))]
  let remaining = capacity
  for (const id of order) {
    const need = facilityOf(tables, id)?.powerUse ?? 0
    if (need <= 0) continue
    const got = clamp(remaining / need, 0, 1)
    // 一点电都没分到就是停机；分到了一点，至少按保底效率运转
    ratio[id] = got > 0 ? Math.max(got, c.power.underSupplyEfficiencyFloor) : 0
    remaining -= got * need
  }

  const efficiency = demand <= 0 ? 1 : capacity <= 0 ? 0 : clamp(capacity / demand, c.power.underSupplyEfficiencyFloor, 1)
  return { raw, capacity, demand, efficiency, ratio }
}

// ---------------- 生产与消耗 ----------------

/**
 * 结算一段时间（days 可以小于 1）的生产与消耗，直接写回 state.resources。
 * @param yieldFactor 产出乘数。离线结算时收益随时间衰减，用它表示；在线时为 1
 */
export function applyRates(state: GameState, tables: Tables, days: number, yieldFactor = 1): RatesResult {
  const c = tables.constants
  const lv = state.facilityLevels
  const produced: Record<string, number> = {}
  const consumed: Record<string, number> = {}
  const wasted: Record<string, number> = {}

  const stock = (id: string): number => (state.resources[id] ?? 0) + (produced[id] ?? 0) - (consumed[id] ?? 0)
  const take = (id: string, amount: number): number => {
    const got = Math.max(0, Math.min(amount, stock(id)))
    add(consumed, id, got)
    return got
  }

  const plan = planPower(tables, lv, state.resources['fuel'] ?? 0, days)
  const morale = moraleFactor(state.morale, tables)
  const facilityEff = (id: string): number => {
    const powered = plan.ratio[id] ?? 1
    const short = (state.upkeepShort[id] ?? 0) > 0 ? c.economy.upkeepShortEfficiency : 1
    return powered * short * morale
  }

  // ---------- 维护 ----------
  for (const f of tables.facilities.facilities) {
    const level = lv[f.id] ?? 0
    if (level <= 0) continue
    for (const [resId, amount] of Object.entries(f.upkeep)) {
      const need = amount * level * days
      if (need <= 0) continue
      const paid = take(resId, need)
      if (paid < need - 1e-9 && (state.upkeepShort[f.id] ?? 0) <= 0) {
        state.upkeepShort[f.id] = c.economy.upkeepShortDays
        state.morale = clamp(state.morale - c.population.upkeepShortMoraleHit, 0, 100)
        bump(state, `upkeepShort_${f.id}`)
      }
    }
  }

  // ---------- 燃料 ----------
  if (plan.capacity > 0) take('fuel', plan.capacity * c.power.fuelPerPowerUnit * days)

  // ---------- 净水 ----------
  const waterLv = lv['water'] ?? 0
  if (waterLv > 0) {
    add(produced, 'water', waterLv * (facilityOf(tables, 'water')?.effect.perLevel ?? 0) * facilityEff('water') * days * yieldFactor)
  }

  // ---------- 农田（要先有水浇） ----------
  const farmLv = lv['farm'] ?? 0
  if (farmLv > 0) {
    const waterNeed = farmLv * c.economy.farmWaterPerLevel * days
    const waterGot = waterNeed > 0 ? take('water', waterNeed) : 1
    const waterRatio = waterNeed > 0 ? waterGot / waterNeed : 1
    const farmerBonus = 1 + jobBonus(state, tables, 'farmBonus')
    add(
      produced,
      'food',
      farmLv * (facilityOf(tables, 'farm')?.effect.perLevel ?? 0) * facilityEff('farm') * waterRatio * farmerBonus * days * yieldFactor,
    )
  }

  // ---------- 幸存者在营地周围捡东西（被动拾荒） ----------
  const region = tables.regions.regions.find((r) => r.depth === state.regionDepth) ?? tables.regions.regions[0]
  const regionState = region ? tables.regions.states[state.regionStates[String(region.depth)] ?? 'contested'] : undefined
  const scavengeMult =
    (1 + (lv['workshop'] ?? 0) * c.economy.workshopScavengeBonusPerLevel + jobBonus(state, tables, 'scavengeBonus')) *
    (regionState?.yieldMult ?? 1) *
    (region?.scavengeMult ?? 1)
  for (const r of tables.resources.resources) {
    if (r.scavengePerDay > 0) add(produced, r.id, r.scavengePerDay * days * scavengeMult * morale * yieldFactor)
  }

  // ---------- 吃饭喝水 ----------
  const pop = Math.max(1, state.population)
  const foodNeed = pop * c.population.foodPerSurvivorPerDay * days
  const waterNeed = pop * c.population.waterPerSurvivorPerDay * days
  const fed = take('food', foodNeed) >= foodNeed - 1e-9
  const watered = take('water', waterNeed) >= waterNeed - 1e-9

  // ---------- 写回库存 ----------
  const baseStage = baseAxisStage(state, tables)
  const ids = new Set([...Object.keys(produced), ...Object.keys(consumed)])
  let passiveTotal = 0
  for (const id of ids) {
    const next = stock(id)
    const cap = capacityOf(tables, lv, id, baseStage)
    if (next > cap) {
      add(wasted, id, next - cap)
      bump(state, `wasted_${id}`, next - cap)
    }
    passiveTotal += produced[id] ?? 0
    state.resources[id] = round3(clamp(next, 0, cap))
  }
  // 统计用：被动产出有多少、有没有因为没电而停摆
  if (passiveTotal > 0) bump(state, 'passiveYield', passiveTotal)
  if (plan.demand > 0 && plan.capacity <= 0) {
    state.stats.powerDeadlocks += 1
    bump(state, 'powerDeadlockHours', days * 24)
  }

  return { produced, consumed, wasted, power: plan, fed, watered }
}

/**
 * 入账一笔资源，夹在仓储上限内。战利品、奖励、交易收入都走这里，
 * 保证「仓储装不下就是装不下」对每一条进账路径都成立。
 */
export function gainResource(state: GameState, tables: Tables, id: string, amount: number): number {
  if (amount <= 0) return 0
  const cap = capacityOf(tables, state.facilityLevels, id, baseAxisStage(state, tables))
  const next = clamp((state.resources[id] ?? 0) + amount, 0, cap)
  const gained = next - (state.resources[id] ?? 0)
  state.resources[id] = round3(next)
  if (gained < amount - 1e-9) bump(state, `overflowed_${id}`, amount - gained)
  return gained
}

/** 人口上限（把招募所是否通电考虑进去） */
export function currentPopulationCap(state: GameState, tables: Tables): number {
  const plan = planPower(tables, state.facilityLevels, state.resources['fuel'] ?? 0, 1)
  return populationCap(tables, state.facilityLevels, plan.ratio['recruiter'] ?? 1)
}

/** 三条轴此刻每天各自动涨多少（用来告诉玩家「照这个速度还要几天」） */
export function axisAutoPerDay(state: GameState, tables: Tables): Record<string, number> {
  const ap = tables.constants.axisProgress
  const levels = Object.values(state.facilityLevels).reduce((a, b) => a + b, 0)
  const pop = state.population
  return {
    survival: ap.survivalPerProductiveDay,
    base: ap.basePerFacilityLevel * levels * (1 + ap.basePopCoupling * pop) + ap.basePerSurvivor * pop,
    explore: ap.explorePerScoutDay,
  }
}

// ---------------- 一天的结算 ----------------

export function regionName(tables: Tables, depth: number): string {
  return tables.regions.regions.find((r) => r.depth === depth)?.name ?? `深度 ${depth}`
}

/** 把灾变效果落到存档上。防御设施按 defenseMitigation 削弱资源与理智损失 */
function applyDisaster(state: GameState, tables: Tables, event: DisasterEvent): { lossRate: number; texts: string[] } {
  const c = tables.constants
  const mitigation = defenseMitigation(tables, state.facilityLevels)
  const eff = event.def.effect
  const texts: string[] = []
  let lossRate = 0

  if (eff.resource && eff.ratio) {
    const cur = state.resources[eff.resource] ?? 0
    const lost = cur * eff.ratio * (1 - mitigation)
    state.resources[eff.resource] = round3(clamp(cur - lost, 0, capacityOf(tables, state.facilityLevels, eff.resource, baseAxisStage(state, tables))))
    lossRate = eff.ratio * (1 - mitigation)
    if (lost >= 0.05) texts.push(`${resourceName(tables, eff.resource)}损失 ${lost.toFixed(1)}`)
  }
  if (eff.sanity) {
    changeSanity(state, tables, -eff.sanity * (1 - mitigation * c.survival.sanityDamageMitigationFactor))
    texts.push(`理智 -${eff.sanity}`)
  }
  if (eff.population && state.population > 1) {
    const gone = removeSurvivor(state)
    texts.push(gone ? `${gone.name}离开了营地` : '有人离开了营地')
  }
  if (eff.morale) {
    state.morale = clamp(state.morale - eff.morale, 0, 100)
    texts.push(`士气 -${eff.morale}`)
  }
  return { lossRate, texts }
}

/** 电台对某次灾变的点评。当前电台没提过的话，换成提过的那一家 */
export function radioLineFor(state: Pick<GameState, 'radioStation'>, tables: Tables, disasterId: string): string {
  const current = tables.radio.stations.find((s) => s.id === state.radioStation)
  const speaker = current?.disaster[disasterId] ? current : tables.radio.stations.find((s) => s.disaster[disasterId])
  const line = speaker?.disaster[disasterId]
  return line ? `${speaker?.host ?? '电台'}：${line}` : ''
}

/**
 * 属性成长：三条轴里最低的一段抬高时，把新增的那一段上限补到属性上。
 * 返回新的阶段；没有跃迁返回 0。
 */
export function syncPlayerStage(state: GameState, tables: Tables): number {
  const before = state.counters['playerStage'] ?? 1
  const after = playerStage(tables.axes, state.axisProgress)
  if (after <= before) return 0
  growOnStageUp(state.attributes, tables.attributes, before, after)
  state.counters['playerStage'] = after
  bump(state, 'stageUps')
  syncSanity(state)
  return after
}

export interface DailyContext {
  /** 这一天累计的产出，用来判断今天算不算「有产出的一天」 */
  producedToday: Record<string, number>
}

/**
 * 一天结束时结算一次：灾变、三轴进度、士气、招募、行情，然后把日期推进到下一天。
 * @param bigDisasterActive 今天是否已有大灾变在场（在场期间不会再叠加第二个）
 */
export function dailyEvents(
  state: GameState,
  tables: Tables,
  mode: DifficultyId,
  rng: Rng,
  bigDisasterActive: boolean,
  ctx: DailyContext = { producedToday: {} },
): DayEventsResult {
  const c = tables.constants
  const flow = c.disasters
  const notes: Note[] = []
  const day = state.day
  const note = (kind: LogKind, text: string): void => {
    notes.push({ kind, text })
    addLog(state, kind, text, day)
  }

  // ---------- 上一轮灾变的收尾 ----------
  if (state.signalTowerUntil > 0 && day >= state.signalTowerUntil) {
    const loss = flow.signalTowerDeadlineLoss
    const cur = state.resources[loss.resource] ?? 0
    const lost = cur * loss.ratio
    state.resources[loss.resource] = round3(Math.max(0, cur - lost))
    changeSanity(state, tables, -loss.sanity)
    state.signalTowerUntil = 0
    bump(state, 'signalTowerMissed')
    note('disaster', `信号塔把东西召来了。${resourceName(tables, loss.resource)}损失 ${lost.toFixed(1)}，理智 -${loss.sanity}。`)
  }
  if (state.bigDisaster && day >= state.bigDisaster.untilDay) {
    note('disaster', `${tables.disasters.shared.find((d) => d.id === state.bigDisaster?.id)?.name ?? '那场灾变'}过去了。`)
    state.bigDisaster = null
  }
  for (const region of tables.regions.regions) {
    const key = String(region.depth)
    if (state.regionStates[key] === 'fallen' && day >= (state.regionFallenUntil[key] ?? 0)) {
      const dungeon = tables.quests.dungeons.find((d) => d.kind === 'main' && d.depth === region.depth)
      state.regionStates[key] = dungeon && state.clearedDungeons.includes(dungeon.id) ? 'cleared' : 'contested'
      note('expedition', `${region.name}的威胁散了，可以正常进入了。`)
    }
  }

  // ---------- 灾变 ----------
  let disaster: DisasterEvent | null = null
  let lossRate = 0
  const rolled = rollDisaster(day, mode, tables, rng, bigDisasterActive || !!state.bigDisaster)
  if (rolled) {
    // 大灾变日有一定概率换成当前难度的专属灾变
    const exclusive =
      rolled.kind === 'big' && tables.disasters.exclusive[mode] && rng.chance(flow.exclusiveChance) ? tables.disasters.exclusive[mode] : null
    disaster = exclusive ? { kind: 'big', def: exclusive } : rolled
    const def = disaster.def

    state.stats.disasters += 1
    if (disaster.kind === 'big') {
      state.stats.bigDisasters += 1
      state.bigDisaster = { id: def.id, untilDay: day + flow.bigDisasterDays }
    }

    if (def.id === 'signal_tower' && mode === 'advanced') {
      state.signalTowerUntil = day + flow.signalTowerDays
      bump(state, 'signalTowers')
      note('disaster', `大灾变 · ${def.name}：${def.desc ?? ''}`)
      note('warning', `${flow.signalTowerDays} 天内击破中继器就能解除，拖过去它会替你做决定。`)
    } else if (def.id === 'convoy_lost' && mode === 'standard') {
      state.pendingEvent = { id: def.id, day }
      bump(state, 'convoys')
      note('disaster', `大灾变 · ${def.name}：${def.desc ?? ''}`)
    } else {
      const { lossRate: lr, texts } = applyDisaster(state, tables, disaster)
      lossRate = lr
      state.morale = clamp(state.morale - c.population.moraleDecayPerLoss, 0, 100)
      const head = disaster.kind === 'big' ? '大灾变' : '灾变'
      const detail = texts.length > 0 ? texts.join('，') : (def.desc ?? '')
      note('disaster', `${head} · ${def.name}：${detail}`)
      const radio = radioLineFor(state, tables, def.id)
      if (radio) note('radio', radio)
    }

    if (disaster.kind === 'big' && tables.regions.fallenByDisasters.includes(def.id)) {
      const key = String(state.regionDepth)
      state.regionStates[key] = 'fallen'
      state.regionFallenUntil[key] = day + tables.regions.fallenDays
      note('expedition', `${regionName(tables, state.regionDepth)}沦陷了。${tables.regions.states.fallen.desc}`)
    }
  }

  // ---------- 理智危机：手抖打翻了储物 ----------
  if (inSanityCrisis(state, tables) && rng.chance(c.survival.sanityCrisisLossChance)) {
    const pool = tables.resources.resources.filter((r) => (state.resources[r.id] ?? 0) >= 1)
    if (pool.length > 0) {
      const victim = pool[rng.weightedIndex(pool.map(() => 1))]
      const lost = (state.resources[victim.id] ?? 0) * c.survival.sanityCrisisLossRatio
      state.resources[victim.id] = round3(Math.max(0, (state.resources[victim.id] ?? 0) - lost))
      bump(state, 'sanityIncidents')
      note('warning', `你半夜起来检查了三遍门锁，出门时踢翻了${victim.name}的储物罐，损失 ${lost.toFixed(1)}。`)
    }
  }

  // ---------- 三轴进度 ----------
  const ap = c.axisProgress
  if (Object.values(ctx.producedToday).some((v) => v > 0)) state.axisProgress['survival'] += ap.survivalPerProductiveDay
  // 基地轴：设施等级 × 人口系数。只用「等级和」会在九设施全满后停滞，所以让人口参与放大
  const totalFacilityLevels = Object.values(state.facilityLevels).reduce((a, b) => a + b, 0)
  const popCoupling = 1 + ap.basePopCoupling * state.population
  state.axisProgress['base'] += ap.basePerFacilityLevel * totalFacilityLevels * popCoupling + ap.basePerSurvivor * state.population
  if (disaster) {
    state.axisProgress['survival'] += ap.survivalPerDisasterHandled
    state.axisProgress['base'] += ap.basePerDisasterHandled
  }
  state.axisProgress['explore'] += ap.explorePerScoutDay

  // ---------- 士气与招募 ----------
  driftMorale(state, tables)
  const recruit = rollRecruit(state, tables, rng)
  if (recruit) {
    const job = tables.survivors.jobs.find((j) => j.id === recruit.jobId)?.name ?? ''
    note('system', `有人来投奔：${recruit.name}${recruit.nickname ? `（${recruit.nickname}）` : ''}，${job}。留下她要花 ${c.population.recruitCostCaps} 个瓶盖。`)
  }

  // ---------- 行情 ----------
  for (const [id, price] of Object.entries(c.trade.pricePerUnit)) {
    state.market[id] = round3(price * (1 + (rng.next() * 2 - 1) * c.trade.dailyVariance))
  }
  state.tradesToday = 0

  // ---------- 成长与换日 ----------
  const stageUp = syncPlayerStage(state, tables)
  if (stageUp > 0) note('system', `你成长到了第 ${stageUp} 阶段，各项属性的上限提高了。`)

  state.day += 1
  syncSanity(state)

  const plan = planPower(tables, state.facilityLevels, state.resources['fuel'] ?? 0, 1)
  return {
    day,
    powerCapacity: plan.raw,
    powerDemand: plan.demand,
    powerEfficiency: plan.efficiency,
    produced: ctx.producedToday,
    consumed: {},
    efficiency: statusMultiplier(state, tables),
    healEfficiency: healEfficiency(state, tables),
    disaster,
    lossRate,
    warnings: [],
    notes,
    stageUp,
  }
}

/** 一个游戏小时的五条卡点结算。医疗站的等级与医师人数在这里生效 */
export function applyHourly(state: GameState, tables: Tables, fed: boolean, watered: boolean): void {
  const perLevel = facilityOf(tables, 'medical')?.effect.perLevel ?? 0
  const medicalLevel = (state.facilityLevels['medical'] ?? 0) + jobBonus(state, tables, 'healBonus') * perLevel
  applyHourlyConditions(state, tables, { fed, watered, medicalLevel })
  syncSanity(state)
}

/**
 * 推进一整天：24 次按小时的产出结算 + 24 次卡点结算 + 一次日结。
 * 在线游玩时引擎按更细的步长调用同样的三个函数，所以两条路径的结果一致。
 */
export function computeDay(state: GameState, tables: Tables, mode: DifficultyId, rng: Rng, bigDisasterActive: boolean): DayReport {
  const produced: Record<string, number> = {}
  const consumed: Record<string, number> = {}
  for (let hour = 0; hour < 24; hour++) {
    const r = applyRates(state, tables, 1 / 24)
    for (const [id, v] of Object.entries(r.produced)) produced[id] = (produced[id] ?? 0) + v
    for (const [id, v] of Object.entries(r.consumed)) consumed[id] = (consumed[id] ?? 0) + v
    applyHourly(state, tables, r.fed, r.watered)
  }
  const result = dailyEvents(state, tables, mode, rng, bigDisasterActive, { producedToday: produced })
  return { ...result, consumed }
}

// ---------------- 升级 ----------------

/** 升到下一级的全部花费：资源 + 这一级要求的稀有材料（交叉依赖 X3） */
export function upgradeCost(tables: Tables, facilityId: string, currentLevel: number): { resources: CostMap; materials: CostMap } {
  const def = facilityOf(tables, facilityId)
  if (!def) return { resources: {}, materials: {} }
  const multiplier = Math.pow(def.costGrowth, Math.max(0, currentLevel))
  const resources: CostMap = {}
  for (const [resId, base] of Object.entries(def.baseCost)) resources[resId] = base * multiplier
  return { resources, materials: { ...(def.materialCost?.[String(currentLevel + 1)] ?? {}) } }
}

/** 缺什么就返回什么的说明；什么都不缺返回 null */
export function upgradeMissing(state: GameState, tables: Tables, facilityId: string): string | null {
  const lv = state.facilityLevels[facilityId] ?? 0
  if (lv >= tables.facilities.maxLevel) return '已满级'
  const { resources, materials } = upgradeCost(tables, facilityId, lv)
  for (const [id, need] of Object.entries(materials)) {
    if ((state.materials[id] ?? 0) < need) return `还缺 ${resourceName(tables, id)} ${Math.ceil(need - (state.materials[id] ?? 0))} 个`
  }
  for (const [id, need] of Object.entries(resources)) {
    if ((state.resources[id] ?? 0) < need) return `还缺 ${resourceName(tables, id)} ${(need - (state.resources[id] ?? 0)).toFixed(1)}`
  }
  return null
}

/**
 * 尝试升级一座设施（消耗资源与稀有材料）。
 * 返回升级成功的设施 id；资源不够返回 null。
 */
export function tryUpgrade(state: GameState, tables: Tables, facilityId: string): string | null {
  if (!facilityOf(tables, facilityId)) return null
  const lv = state.facilityLevels[facilityId] ?? 0
  if (lv >= tables.facilities.maxLevel) return null
  if (upgradeMissing(state, tables, facilityId) !== null) return null

  const { resources, materials } = upgradeCost(tables, facilityId, lv)
  for (const [resId, need] of Object.entries(resources)) state.resources[resId] = (state.resources[resId] ?? 0) - need
  for (const [matId, need] of Object.entries(materials)) state.materials[matId] = (state.materials[matId] ?? 0) - need
  state.facilityLevels[facilityId] = lv + 1
  state.stats.upgrades += 1
  state.axisProgress['base'] += tables.constants.axisProgress.basePerUpgrade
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

/** 初始状态：全部设施 0 级，只有最基础的资源与人 */
export function createInitialState(tables: Tables): GameState {
  return createNewGame(tables, 'standard', 1)
}
