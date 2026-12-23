/**
 * 模拟机器人：像一个普通玩家那样把游戏玩下去。
 *
 * 它不是最优解，只是「一个会看任务提示、会把好装备穿上、会在打不过的时候不去打」的玩家。
 * 用它回答三个问题：
 *   1. 这游戏能不能打通？第几天打通主线？
 *   2. 主动游玩和挂机各占多少？
 *   3. 四个难度分别会倒下几次、死几次？
 *
 * 纯 Node，不依赖前端。用法见 sim/runner.ts。
 */

import type { DifficultyId, DungeonDef, GameState, Tables } from '../src/core/types.ts'
import { createNewGame } from '../src/core/game/state.ts'
import { actionMinutes, advance, dungeonFight, enterFreeMode, recoveryBattle, resolveConvoy, signalTowerBattle, startAction } from '../src/core/game/engine.ts'
import { autoEquipBest, canCraft, canPay, canResearch, craft, equipById, install, researchReverseEngineering, treat, useItem } from '../src/core/game/actions.ts'
import { createRng } from '../src/core/rng.ts'
import type { Rng } from '../src/core/rng.ts'
import { playerPower } from '../src/core/combat/stats.ts'
import { currentQuest, startQuest } from '../src/core/quests/quests.ts'
import { canSendExpedition, dungeonUnlocked, enemyOf, regionOf, sendExpedition, setRegion, threatMultiplier, unlockedDepth } from '../src/core/explore/expedition.ts'
import { acceptCandidate } from '../src/core/base/survivors.ts'
import { facilityOf, tryUpgrade } from '../src/core/economy/production.ts'
import { canInstall } from '../src/core/items/mutations.ts'

const MINUTES_PER_HOUR = 60

export interface BotOptions {
  mode: DifficultyId
  seed: number
  /** 最多玩多少个游戏日 */
  days: number
  /** 每个游戏日主动行动多少次（拾荒、巡逻、休整、收听）。一次大约 10–20 秒现实时间 */
  actionsPerDay: number
  /** 巡逻占主动行动的比例，其余是拾荒 */
  patrolShare: number
  /** 打副本前要求的战力余量：个人战力 ≥ 最终头目战力 × margin */
  dungeonMargin: number
  /** 巡逻前要求的战力余量。巡逻会撞上这一带最强的敌人 */
  patrolMargin: number
  /** 每天最多升级几座设施 */
  upgradesPerDay: number
}

export interface BotReport {
  state: GameState
  /** 主线打穿是第几天；没打穿为 null */
  storyEndDay: number | null
  /** 三条轴各自到达每一段的天数 */
  stageDays: Record<string, Record<number, number>>
  /** 属性阶段跃迁的天数 */
  playerStageDays: Record<number, number>
  powerCurve: Array<{ day: number; power: number; stage: number; depth: number; population: number; resTotal: number }>
  defeats: number
  realMinutes: number
  /** 主动行动的次数，按类型 */
  actions: Record<string, number>
}

/** 建造时的先后顺序。吃喝排在最前面，享受排在最后面 */
const BUILD_ORDER = ['power', 'farm', 'water', 'workshop', 'warehouse', 'recruiter', 'tower', 'radio', 'medical']

/** 一个像样的玩家此刻希望每座设施有几级 */
function desiredLevels(state: GameState, tables: Tables): Record<string, number> {
  const lv = state.facilityLevels
  const c = tables.constants
  const pop = state.population
  const per = (id: string): number => facilityOf(tables, id)?.effect.perLevel ?? 1
  const want: Record<string, number> = {}

  const farmNeed = Math.max(1, Math.ceil((pop * c.population.foodPerSurvivorPerDay) / per('farm')))
  want['farm'] = farmNeed
  want['water'] = Math.max(1, Math.ceil((pop * c.population.waterPerSurvivorPerDay + farmNeed * c.economy.farmWaterPerLevel) / per('water')))

  let demand = 0
  for (const f of tables.facilities.facilities) demand += f.powerUse * Math.max(lv[f.id] ?? 0, want[f.id] ?? 0)
  want['power'] = Math.max(1, Math.ceil(demand / per('power')))

  const day = state.day
  want['workshop'] = Math.min(3, 1 + Math.floor(day / 45))
  want['warehouse'] = Math.min(3, Math.floor(day / 80))
  want['tower'] = Math.min(3, Math.floor((day + 40) / 60))
  want['radio'] = day >= 12 ? Math.min(2, 1 + Math.floor(day / 200)) : 0
  want['medical'] = day >= 15 ? Math.min(2, 1 + Math.floor(day / 150)) : 0
  const recruiter = facilityOf(tables, 'recruiter')
  const cap = c.population.capBase + (lv['recruiter'] ?? 0) * (recruiter?.effect.perLevel ?? 0)
  want['recruiter'] = day >= 60 && pop >= cap ? (lv['recruiter'] ?? 0) + 1 : (lv['recruiter'] ?? 0)

  // 任务点名要建的设施，立刻要
  const quest = currentQuest(state, tables)
  const o = quest?.objective
  if (o?.type === 'facility' && o.id) want[o.id] = Math.max(want[o.id] ?? 0, o.level ?? 1)
  if (o?.type === 'facilities') for (const id of o.ids ?? []) want[id] = Math.max(want[id] ?? 0, o.level ?? 1)

  // 后期材料够了就把所有设施往满级推
  const late = Math.min(5, 3 + Math.floor(Math.max(0, day - 600) / 200))
  for (const f of tables.facilities.facilities) want[f.id] = Math.max(want[f.id] ?? 0, late)
  return want
}

function manage(state: GameState, tables: Tables, rng: Rng, upgradesLeft: number): void {
  const essentialsUp = (state.facilityLevels['farm'] ?? 0) > 0 && (state.facilityLevels['water'] ?? 0) > 0 && (state.facilityLevels['power'] ?? 0) > 0
  const questNeedsGear = currentQuest(state, tables)?.objective.type === 'equip_slot'

  // 有人在门口等着
  if (state.candidate && (state.resources['caps'] ?? 0) >= tables.constants.population.recruitCostCaps) acceptCandidate(state, tables)

  // 装备：哪个槽位换上更强的就换
  autoEquipBest(state, tables)

  // 变异：卸不下来，所以只在样本强度跟得上当前深度的时候才装
  for (const sample of [...state.mutationSamples].sort((a, b) => (mutationPower(b, tables) ?? 0) - (mutationPower(a, tables) ?? 0))) {
    const tier = tables.mutations.list.find((m) => m.id === sample)?.tier ?? 0
    if (tier < state.regionDepth - 1) continue
    if (canInstall(state, sample, tables).ok) install(state, tables, sample)
  }

  // 治疗与药剂
  const s = tables.constants.survival
  if (state.infection >= s.thresholds.infection.warn) treat(state, tables, 'antibiotic')
  if (state.radiation >= s.thresholds.radiation.warn) treat(state, tables, 'radMedicine')
  for (const med of tables.items.medicines) {
    const pair = state.attributes[med.restores]
    if (!pair || pair.cap >= pair.ceiling) continue
    if ((state.items[med.id] ?? 0) > 0) useItem(state, tables, med.id)
    else {
      const recipe = tables.recipes.recipes.find((r) => r.item === med.id)
      if (recipe && canCraft(state, tables, recipe.id).ok) {
        craft(state, tables, recipe.id, rng)
        useItem(state, tables, med.id)
      }
    }
  }

  // 逆向工程
  if (canResearch(state, tables).ok) researchReverseEngineering(state, tables)

  // 制作：吃喝有着落之后，只做能换下身上那件的
  if (essentialsUp || questNeedsGear) {
    for (const recipe of tables.recipes.recipes) {
      if (!recipe.gear || !canCraft(state, tables, recipe.id).ok) continue
      const base = tables.gear.bases.find((b) => b.id === recipe.gear)
      if (!base) continue
      const worn = state.equipment[base.slot]
      if (worn && worn.rarity !== 'white') continue
      const made = craft(state, tables, recipe.id, rng)
      if (made.gear) equipById(state, tables, made.gear.id)
    }
  }

  // 建造：按需要程度排队
  const want = desiredLevels(state, tables)
  let left = upgradesLeft
  for (const id of BUILD_ORDER) {
    if (left <= 0) break
    if ((state.facilityLevels[id] ?? 0) >= (want[id] ?? 0)) continue
    if (tryUpgrade(state, tables, id)) left -= 1
  }

  // 远征：有人就派
  if (canSendExpedition(state, tables).ok) sendExpedition(state, tables, rng)

  // 工作区域：去已经解锁的最深处
  setRegion(state, tables, unlockedDepth(state, tables))

  // 灾变带来的选择
  if (state.pendingEvent?.id === 'convoy_lost' && canPay(state, tables.constants.disasters.convoy.rescueCost).ok) {
    resolveConvoy(state, tables, rng, true)
  }
}

function mutationPower(id: string, tables: Tables): number | undefined {
  return tables.mutations.list.find((m) => m.id === id)?.power
}

/** 这个副本最难的一场，按战力算 */
function dungeonThreat(state: GameState, tables: Tables, d: DungeonDef): number {
  const mult = threatMultiplier(state, tables, d.depth)
  return Math.max(...d.encounters.map((id) => (enemyOf(tables, id)?.power ?? 0) * mult))
}

function playerReadyFor(state: GameState, tables: Tables, threat: number, margin: number): boolean {
  const health = state.attributes.health
  const hpOk = !!health && health.cur >= health.cap * tables.constants.offline.recoveryWinMinRatio
  return hpOk && playerPower(state, tables) >= threat * margin
}

let chooseSeed = 7
function rngChance(p: number): boolean {
  // 用一个独立的廉价随机源决定这次是巡逻还是拾荒，不占用游戏随机数
  chooseSeed = (chooseSeed * 48271) % 2147483647
  return chooseSeed / 2147483647 < p
}

/** 主动行动：按任务提示、按自身状态挑一件最该做的事 */
function chooseAction(state: GameState, tables: Tables, opts: BotOptions): string {
  const need = currentQuest(state, tables)?.objective.type
  if (need === 'rest') return 'rest'
  if (need === 'listen') return 'listen'
  if (need === 'win_battle') return 'patrol'

  const s = tables.constants.survival
  const starving = state.hunger >= s.thresholds.hunger.warn || state.thirst >= s.thresholds.thirst.warn
  const health = state.attributes.health
  if (!starving && health && health.cur < health.cap * tables.constants.offline.recoveryWinMinRatio) return 'rest'

  // 巡逻划算的时候才巡逻：要打得过这一带最强的敌人
  const region = regionOf(tables, state.regionDepth)
  const mult = threatMultiplier(state, tables, region.depth)
  const strongest = Math.max(...region.enemies.map((id) => enemyOf(tables, id)?.power ?? 0)) * mult
  const wantPatrol = rngChance(opts.patrolShare) && playerPower(state, tables) >= strongest * opts.patrolMargin
  return wantPatrol ? 'patrol' : 'scavenge'
}

/** 副本：打得过就去，进去了就一路打到底 */
function handleDungeon(state: GameState, tables: Tables, rng: Rng, opts: BotOptions): void {
  const cfg = tables.constants.disasters
  if (state.signalTowerUntil > 0) {
    const enemy = enemyOf(tables, cfg.signalTowerEnemyByDepth[String(state.regionDepth)] ?? '')
    if (enemy && playerReadyFor(state, tables, enemy.power * cfg.signalTowerThreatMult, opts.dungeonMargin)) signalTowerBattle(state, tables, rng)
  }
  if (!state.dungeonRun) {
    for (const d of tables.quests.dungeons) {
      if (!dungeonUnlocked(state, tables, d.id).ok) continue
      // 支线副本只在情报富余的时候顺手清掉
      if (d.kind !== 'main' && state.intel < (d.intelCost ?? 0) + 3) continue
      if (!playerReadyFor(state, tables, dungeonThreat(state, tables, d), opts.dungeonMargin)) continue
      if (d.intelCost) state.intel -= d.intelCost
      state.dungeonRun = { id: d.id, step: 0 }
      break
    }
  }
  let guard = 0
  while (state.dungeonRun && guard < 10 && state.alive) {
    dungeonFight(state, tables, rng)
    guard += 1
  }
}

export function runBot(tables: Tables, opts: BotOptions): BotReport {
  const state = createNewGame(tables, opts.mode, opts.seed)
  const rng = createRng(opts.seed)
  startQuest(state, tables, 0)

  const stageDays: Record<string, Record<number, number>> = {}
  for (const a of tables.axes.axes) stageDays[a.id] = { 1: 1 }
  const playerStageDays: Record<number, number> = { 1: 1 }
  const powerCurve: BotReport['powerCurve'] = []
  const actions: Record<string, number> = {}
  let storyEndDay: number | null = null
  let budget = opts.actionsPerDay
  let upgradesLeft = opts.upgradesPerDay
  let realSeconds = 0

  const recordStages = (): void => {
    for (const axis of tables.axes.axes) {
      const p = state.axisProgress[axis.id] ?? 0
      for (const st of axis.stages) if (st.id > 1 && p >= st.threshold && !stageDays[axis.id][st.id]) stageDays[axis.id][st.id] = state.day
    }
    const stage = state.counters['playerStage'] ?? 1
    if (!playerStageDays[stage]) playerStageDays[stage] = state.day
  }

  const snapshot = (): void => {
    powerCurve.push({ day: state.day, power: Math.round(playerPower(state, tables)), stage: state.counters['playerStage'] ?? 1, depth: state.regionDepth, population: state.population, resTotal: tables.resources.resources.reduce((acc, r) => acc + (state.resources[r.id] ?? 0), 0) })
  }
  snapshot()

  let lastDay = state.day
  manage(state, tables, rng, upgradesLeft)
  handleDungeon(state, tables, rng, opts)
  for (let guard = 0; guard < opts.days * 3000 && state.alive && state.day <= opts.days; guard++) {
    // 打穿主线之后选择「继续生活」，校准和长跑模拟都需要完整的 1440 天
    if (state.ended && !state.freeMode) enterFreeMode(state)
    if (state.day !== lastDay) {
      lastDay = state.day
      budget = opts.actionsPerDay
      upgradesLeft = opts.upgradesPerDay
      recordStages()
      if (state.day % 30 === 1) snapshot()
      manage(state, tables, rng, upgradesLeft)
      handleDungeon(state, tables, rng, opts)
      if (state.ended && storyEndDay === null) storyEndDay = state.day
      if (!state.alive) break
    }

    let minutes = MINUTES_PER_HOUR - (state.minute % MINUTES_PER_HOUR)
    if (!state.activity && budget > 0) {
      let pick: string = chooseAction(state, tables, opts)
      let started: { ok: boolean; reason?: string } = startAction(state, tables, pick, false)
      // 体力不支时改成休整：等体力回来，而不是干等着
      if (!started.ok && pick !== 'rest') {
        started = startAction(state, tables, 'rest', false)
        pick = 'rest'
      }
      if (started.ok) {
        budget -= 1
        actions[pick] = (actions[pick] ?? 0) + 1
        realSeconds += tables.actions.actions.find((a) => a.id === pick)?.durationSec ?? 0
        minutes = Math.min(minutes, actionMinutes(tables, pick))
      }
    }
    advance(state, tables, minutes, rng)
    if (state.pendingRecovery) recoveryBattle(state, tables, rng)
    if (state.ended && storyEndDay === null) storyEndDay = state.day
  }
  recordStages()
  snapshot()

  return { state, storyEndDay, defeats: state.counters['defeats'] ?? 0, realMinutes: realSeconds / 60, actions, stageDays, playerStageDays, powerCurve }
}
