/**
 * 新开一档：把 GameState 的每个字段都填上初始值。
 *
 * 这里不写任何起始数值，全部来自数据表（资源起始量、士气、理智、人口等）。
 */

import type { GameState, DifficultyId, RegionStateId, Tables } from '../types.ts'
import { createAttributes } from '../attributes/attributes.ts'
import { clamp } from '../util.ts'

/** 存档结构版本。读档时先比对它：不一致就明确拒绝，不静默加载 */
export const SAVE_VERSION = '1.0.0'

/** 日志最多保留多少条。这是界面体积的限制，不是玩法数值 */
const LOG_LIMIT = 200

export function createNewGame(tables: Tables, mode: DifficultyId = 'standard', seed = 1): GameState {
  const c = tables.constants
  const resources: Record<string, number> = {}
  for (const r of tables.resources.resources) resources[r.id] = r.startAmount
  for (const currency of tables.resources.currencies) resources[currency.id] = currency.startAmount

  const facilityLevels: Record<string, number> = {}
  for (const f of tables.facilities.facilities) facilityLevels[f.id] = 0

  const attributes = createAttributes(tables.attributes, 1)
  if (attributes.sanity) attributes.sanity.cur = clamp(c.survival.startSanity, 0, attributes.sanity.cap)

  const equipment: GameState['equipment'] = {}
  for (const slot of tables.items.slots) equipment[slot] = null

  const regionStates: Record<string, RegionStateId> = {}
  const regionFallenUntil: Record<string, number> = {}
  for (const r of tables.regions.regions) {
    regionStates[String(r.depth)] = 'contested'
    regionFallenUntil[String(r.depth)] = 0
  }

  const axisProgress: Record<string, number> = {}
  for (const a of tables.axes.axes) axisProgress[a.id] = 0

  const market: Record<string, number> = {}
  for (const [id, price] of Object.entries(c.trade.pricePerUnit)) market[id] = price

  const state: GameState = {
    version: SAVE_VERSION,
    mode,
    seed,
    rngState: seed >>> 0,
    day: c.time.startDay,
    minute: 0,
    resources,
    facilityLevels,
    population: c.population.startPopulation,
    morale: c.population.startMorale,
    sanity: c.survival.startSanity,
    hunger: 0,
    thirst: 0,
    infection: 0,
    radiation: 0,
    trauma: 0,
    attributes,
    tempDropUntil: 0,
    debuffUntil: 0,
    axisProgress,
    alive: true,
    equipment,
    inventory: [],
    partBin: [],
    mutations: [null, null],
    mutationSamples: [],
    items: {},
    materials: {},
    survivors: [],
    candidate: null,
    upkeepShort: {},
    regionDepth: 1,
    regionStates,
    regionFallenUntil,
    intel: 0,
    clearedDungeons: [],
    expedition: null,
    questIndex: 0,
    questProgress: 0,
    dungeonRun: null,
    ended: false,
    freeMode: false,
    activity: null,
    tactic: c.tactics.list[0]?.id ?? 'balanced',
    radioStation: tables.radio.stations[0]?.id ?? 'rust',
    bigDisaster: null,
    pendingRecovery: null,
    pendingEvent: null,
    market,
    tradesToday: 0,
    reverseEngineered: false,
    signalTowerUntil: 0,
    counters: {},
    savedAt: 0,
    log: [],
    stats: {
      disasters: 0,
      bigDisasters: 0,
      battles: 0,
      wins: 0,
      warnings: 0,
      upgrades: 0,
      actions: 0,
      powerDeadlocks: 0,
    },
  }
  return state
}

/** 追加一条日志，并保持日志条数有上限 */
export function addLog(state: Pick<GameState, 'log'>, kind: GameState['log'][number]['kind'], text: string, day: number): void {
  state.log.push({ day, kind, text })
  if (state.log.length > LOG_LIMIT) state.log.splice(0, state.log.length - LOG_LIMIT)
}

export function bump(state: Pick<GameState, 'counters'>, key: string, by = 1): void {
  state.counters[key] = (state.counters[key] ?? 0) + by
}
