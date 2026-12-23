/**
 * 传承档案：跨周目保留的记录。
 *
 * 它不是 GameState 的一部分。废土末世版删档之后，这份档案还在：
 * 你到过哪里、见过什么东西，下一个走到这里的人能看到。
 */

import type { Archive, GameState, Tables } from '../types.ts'

export function emptyArchive(): Archive {
  return { version: '1', gearSeen: [], enemiesSeen: [], mutationsSeen: [], achievements: [], endings: 0, deaths: 0, bestDay: 0 }
}

function pushUnique(list: string[], id: string): void {
  if (id && !list.includes(id)) list.push(id)
}

/**
 * 把这一局里新出现的东西记进档案。
 * 每次存档前调用一次即可，重复调用不会重复记录。
 */
export function observe(archive: Archive, state: GameState, tables: Tables): string[] {
  const newlyUnlocked: string[] = []
  for (const key of Object.keys(state.counters)) {
    if (key.startsWith('fought_')) pushUnique(archive.enemiesSeen, key.slice('fought_'.length))
  }
  const allGear = [...state.inventory, ...Object.values(state.equipment).filter((g): g is NonNullable<typeof g> => !!g)]
  for (const item of allGear) pushUnique(archive.gearSeen, item.baseId)
  for (const id of [...state.mutationSamples, ...state.mutations]) if (id) pushUnique(archive.mutationsSeen, id)

  if (state.day > archive.bestDay) archive.bestDay = state.day

  for (const def of tables.achievements.list) {
    if (archive.achievements.includes(def.id)) continue
    if (!achieved(def.id, state, archive, tables)) continue
    archive.achievements.push(def.id)
    newlyUnlocked.push(def.name)
  }
  return newlyUnlocked
}

function stageReached(state: GameState, tables: Tables, stage: number): boolean {
  return tables.axes.axes.some((axis) => {
    let current = 1
    for (const s of axis.stages) if ((state.axisProgress[axis.id] ?? 0) >= s.threshold) current = s.id
    return current >= stage
  })
}

function achieved(id: string, state: GameState, archive: Archive, tables: Tables): boolean {
  switch (id) {
    case 'first_blood':
      return state.stats.wins >= 1
    case 'scrap_king':
      return state.clearedDungeons.includes('md_scrap_yard')
    case 'mutated':
      return state.mutations.some((m) => !!m)
    case 'crowd':
      return state.population >= 5
    case 'tinkerer':
      return state.reverseEngineered
    case 'halfway':
      return stageReached(state, tables, 3)
    case 'collector':
      return archive.gearSeen.length >= 20
    case 'afterglow':
      return state.questIndex >= tables.quests.main.length
    case 'hundred_days':
      return state.day >= 100
    default:
      return false
  }
}

/** 这一局结束（打穿核心或倒下）时更新统计 */
export function recordRunEnd(archive: Archive, state: Pick<GameState, 'ended' | 'alive' | 'day'>): void {
  if (state.ended) archive.endings += 1
  else if (!state.alive) archive.deaths += 1
  if (state.day > archive.bestDay) archive.bestDay = state.day
}
