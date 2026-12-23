/**
 * 幸存者与士气（W6 / C4）。
 *
 * - 人口上限由招募所决定；人口不会自己长，只会有人来投奔（candidate），要花瓶盖留下
 * - 每名幸存者有一种职业，职业给营地提供一项加成
 * - 士气是营地整体的数值，不与任何个人的理智共用。它每天向目标值靠拢一点，
 *   目标值由「有没有吃饱」「住得挤不挤」「身上装了什么变异」决定
 */

import type { GameState, Survivor, Tables } from '../types.ts'
import type { Rng } from '../rng.ts'
import { clamp, pick, uid } from '../util.ts'

export function facilityLevel(state: Pick<GameState, 'facilityLevels'>, id: string): number {
  return state.facilityLevels[id] ?? 0
}

/** 人口上限 = 基础值 + 招募所每级加成 */
export function populationCap(tables: Tables, facilityLevels: Record<string, number>, poweredRatio = 1): number {
  const perLevel = tables.facilities.facilities.find((f) => f.id === 'recruiter')?.effect.perLevel ?? 0
  const lv = facilityLevels['recruiter'] ?? 0
  return Math.floor(tables.constants.population.capBase + lv * perLevel * clamp(poweredRatio, 0, 1))
}

export function countJob(state: Pick<GameState, 'survivors'>, jobId: string): number {
  return state.survivors.filter((s) => s.jobId === jobId).length
}

/** 全体幸存者在某一项上的职业加成之和 */
export function jobBonus(state: Pick<GameState, 'survivors'>, tables: Tables, key: 'farmBonus' | 'scavengeBonus' | 'healBonus' | 'defenseBonus'): number {
  let total = 0
  for (const s of state.survivors) {
    const job = tables.survivors.jobs.find((j) => j.id === s.jobId)
    if (job) total += job[key]
  }
  return total
}

/** 哨兵人数（每名哨兵提供额外防御） */
export function sentryCount(state: Pick<GameState, 'survivors'>): number {
  return state.survivors.filter((s) => s.jobId === 'sentry').length
}

/** 此刻的士气目标值 */
export function moraleTarget(state: GameState, tables: Tables): number {
  const p = tables.constants.population
  const th = tables.constants.survival.thresholds
  const starving = state.hunger >= th.hunger.warn || state.thirst >= th.thirst.warn
  let target = starving ? p.starvingMoraleTarget : p.fedMoraleTarget

  const cap = populationCap(tables, state.facilityLevels)
  if (state.population > cap) target -= (state.population - cap) * p.crowdedMoralePenaltyPerExtra

  for (const id of state.mutations) {
    if (!id) continue
    const def = tables.mutations.list.find((m) => m.id === id)
    if (def) target -= tables.mutations.lines[def.line].moralePenalty ?? 0
  }
  return clamp(target, 0, 100)
}

/** 士气向目标值靠拢。@param days 经过了多少天 */
export function driftMorale(state: GameState, tables: Tables, days = 1): void {
  const target = moraleTarget(state, tables)
  const step = tables.constants.population.moraleDriftPerDay * days
  if (state.morale < target) state.morale = Math.min(target, state.morale + step)
  else state.morale = Math.max(target, state.morale - step)
  state.morale = clamp(state.morale, 0, 100)
}

/** 士气对设施产出的乘数：低士气拖后腿，高士气加成，中间线性过渡 */
export function moraleFactor(morale: number, tables: Tables): number {
  const p = tables.constants.population
  if (morale <= p.moraleLowThreshold) return p.moraleLowEfficiency
  if (morale >= p.moraleHighThreshold) return p.moraleHighEfficiency
  const t = (morale - p.moraleLowThreshold) / (p.moraleHighThreshold - p.moraleLowThreshold)
  return p.moraleLowEfficiency + t * (p.moraleHighEfficiency - p.moraleLowEfficiency)
}

export function survivorName(tables: Tables, rng: Rng): Pick<Survivor, 'name' | 'nickname'> {
  const n = tables.survivors.names
  const name = pick(rng, n.family) + pick(rng, n.given)
  // 偶尔有人只记得自己的外号
  if (rng.chance(tables.survivors.nicknameChance)) {
    const nickname = pick(rng, n.nicknames)
    return { name, nickname }
  }
  return { name }
}

export function generateSurvivor(tables: Tables, rng: Rng, day: number): Survivor {
  const job = pick(rng, tables.survivors.jobs)
  return { id: uid('s'), ...survivorName(tables, rng), jobId: job.id, joinedDay: day }
}

/** 每天一次：有人来投奔的概率。已有候选人或人口已满时不判定 */
export function rollRecruit(state: GameState, tables: Tables, rng: Rng): Survivor | null {
  if (state.candidate) return null
  if (state.population >= populationCap(tables, state.facilityLevels)) return null
  if (facilityLevel(state, 'recruiter') <= 0) return null
  if (!rng.chance(tables.constants.population.recruitChancePerDay)) return null
  state.candidate = generateSurvivor(tables, rng, state.day)
  return state.candidate
}

/** 花瓶盖留下候选人 */
export function acceptCandidate(state: GameState, tables: Tables): boolean {
  const c = state.candidate
  if (!c) return false
  const cost = tables.constants.population.recruitCostCaps
  if ((state.resources['caps'] ?? 0) < cost) return false
  state.resources['caps'] -= cost
  state.survivors.push(c)
  state.population += 1
  state.candidate = null
  return true
}

export function declineCandidate(state: Pick<GameState, 'candidate'>): void {
  state.candidate = null
}

/** 走掉一个人：从名册末尾移除，人口至少保留玩家自己 */
export function removeSurvivor(state: GameState): Survivor | null {
  const gone = state.survivors.pop() ?? null
  state.population = Math.max(1, state.population - 1)
  return gone
}

export function displayName(s: Pick<Survivor, 'name' | 'nickname'>): string {
  return s.nickname ? `${s.name}（${s.nickname}）` : s.name
}

export function jobName(s: Pick<Survivor, 'jobId'>, tables: Tables): string {
  return tables.survivors.jobs.find((j) => j.id === s.jobId)?.name ?? s.jobId
}
