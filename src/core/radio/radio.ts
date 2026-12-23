/**
 * 电台：三个频段，靠无线电台的等级解锁。
 *
 * 电台是理智的主要恢复手段，也是灾变预警和世界观的出口。
 * 每天的播报按日期轮换，同一天听到的内容固定，不消耗随机数。
 */

import type { GameState, StationDef, Tables } from '../types.ts'
import type { Rng } from '../rng.ts'
import { changeSanity } from '../survival/conditions.ts'
import { bump } from '../game/state.ts'
import { hashString, pick } from '../util.ts'

export function stationOf(tables: Tables, id: string): StationDef | undefined {
  return tables.radio.stations.find((s) => s.id === id)
}

/** 现在能收听的频段：无线电台等级够，而且电台通着电 */
export function availableStations(state: GameState, tables: Tables, powered = true): StationDef[] {
  const level = state.facilityLevels['radio'] ?? 0
  return tables.radio.stations.filter((s) => s.minRadioLevel <= level && (powered || s.minRadioLevel <= 0))
}

export function setStation(state: Pick<GameState, 'radioStation'>, stations: StationDef[], id: string): boolean {
  if (!stations.some((s) => s.id === id)) return false
  state.radioStation = id
  return true
}

export function currentStation(state: Pick<GameState, 'radioStation'>, tables: Tables): StationDef {
  return stationOf(tables, state.radioStation) ?? tables.radio.stations[0]
}

/** 当天的播报。按日期取，不用随机数 */
export function dailyLine(state: Pick<GameState, 'radioStation' | 'day'>, tables: Tables): string {
  const station = currentStation(state, tables)
  if (station.daily.length === 0) return ''
  const index = hashString(`${station.id}#${state.day}`) % station.daily.length
  return station.daily[index]
}

export function lowSanityLine(state: Pick<GameState, 'radioStation' | 'day'>, tables: Tables, rng: Rng): string {
  const station = currentStation(state, tables)
  if (station.lowSanity.length === 0) return dailyLine(state, tables)
  return pick(rng, station.lowSanity)
}

export function stageUpLine(state: Pick<GameState, 'radioStation'>, tables: Tables, rng: Rng): string {
  const station = currentStation(state, tables)
  return station.stageUp.length > 0 ? pick(rng, station.stageUp) : ''
}

export function fallenLine(state: Pick<GameState, 'radioStation'>, tables: Tables, rng: Rng): string {
  const station = currentStation(state, tables)
  return station.fallen.length > 0 ? pick(rng, station.fallen) : ''
}

export interface ListenResult {
  sanity: number
  intel: number
  text: string
}

/** 收听一次：恢复理智，偶尔听到一条有用的情报 */
export function listen(state: GameState, tables: Tables, rng: Rng, sanityGain: number): ListenResult {
  const cfg = tables.actions.listen
  const station = currentStation(state, tables)
  changeSanity(state, tables, sanityGain)
  const intel = rng.chance(cfg.intelChance) ? 1 : 0
  state.intel += intel
  bump(state, 'listens')
  const text = `${station.host}：${dailyLine(state, tables)}`
  return { sanity: sanityGain, intel, text }
}
