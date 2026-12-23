/**
 * 主线任务（17 个，串成一条链）。
 *
 * 任务进度完全由存档状态推出来，不单独记账（除了「接任务时的起点」）。
 * 这样读档之后任务状态一定和存档一致，也不会出现「完成了却没标记」的情况。
 */

import type { GameState, QuestDef, Tables } from '../types.ts'
import { playerPower } from '../combat/stats.ts'
import { gainResource } from '../economy/production.ts'
import { addLog, bump } from '../game/state.ts'

export function mainQuest(tables: Tables, index: number): QuestDef | null {
  return tables.quests.main[index] ?? null
}

export function currentQuest(state: Pick<GameState, 'questIndex'>, tables: Tables): QuestDef | null {
  return mainQuest(tables, state.questIndex)
}

/** 接任务那一刻计数器的读数。之后的进度 = 现在的读数 − 起点 */
function counterValue(state: GameState, tables: Tables, def: QuestDef): number {
  const o = def.objective
  switch (o.type) {
    case 'win_battle':
      return o.enemy ? (state.counters[`wins_${o.enemy}`] ?? 0) : state.stats.wins
    case 'rest':
      return state.counters['rests'] ?? 0
    case 'listen':
      return state.counters['listens'] ?? 0
    case 'equip_slot':
      return state.equipment[o.slot ?? ''] ? 1 : 0
    case 'facility':
      return state.facilityLevels[o.id ?? ''] ?? 0
    case 'facilities':
      return Math.min(...(o.ids ?? []).map((id) => state.facilityLevels[id] ?? 0))
    case 'power':
      return Math.floor(playerPower(state, tables))
    case 'population':
      return state.population
    case 'clear_dungeon':
      return state.clearedDungeons.includes(o.dungeonId ?? '') ? 1 : 0
  }
}

function targetOf(def: QuestDef): number {
  const o = def.objective
  return o.count ?? o.level ?? o.value ?? 1
}

export interface QuestView {
  def: QuestDef
  index: number
  total: number
  value: number
  target: number
  done: boolean
  /** 一句话说明现在该做什么，已经完成了就说明去哪领奖 */
  hint: string
}

export function questView(state: GameState, tables: Tables): QuestView | null {
  const def = currentQuest(state, tables)
  if (!def) return null
  const value = Math.max(0, counterValue(state, tables, def) - (state.questProgress ?? 0))
  const target = targetOf(def)
  const done = value >= target
  return { def, index: state.questIndex, total: tables.quests.main.length, value: Math.min(value, target), target, done, hint: done ? '已经做到了。' : def.brief }
}

/** 把「接任务那一刻」的读数记下来。只有计数型任务需要起点，其余任务看的是当前状态 */
export function startQuest(state: GameState, tables: Tables, index: number): void {
  state.questIndex = index
  const def = mainQuest(tables, index)
  const counted = def && (def.objective.type === 'win_battle' || def.objective.type === 'rest' || def.objective.type === 'listen')
  state.questProgress = def && counted ? counterValue(state, tables, def) : 0
}

function grantReward(state: GameState, tables: Tables, def: QuestDef): string[] {
  const r = def.reward
  const parts: string[] = []
  const nameOf = (id: string): string =>
    tables.resources.resources.find((x) => x.id === id)?.name ?? tables.resources.currencies.find((x) => x.id === id)?.name ?? tables.gear.materials.find((m) => m.id === id)?.name ?? id

  if (r.caps) {
    gainResource(state, tables, 'caps', r.caps)
    parts.push(`${r.caps} 个瓶盖`)
  }
  for (const [id, n] of Object.entries(r.resources ?? {})) {
    gainResource(state, tables, id, n)
    parts.push(`${nameOf(id)} ${n}`)
  }
  for (const [id, n] of Object.entries(r.materials ?? {})) {
    state.materials[id] = (state.materials[id] ?? 0) + n
    parts.push(`${nameOf(id)} ${n}`)
  }
  for (const [id, n] of Object.entries(r.items ?? {})) {
    state.items[id] = (state.items[id] ?? 0) + n
    const item = tables.recipes.consumables.find((c) => c.id === id)
    parts.push(`${item?.name ?? id} ${n}`)
  }
  if (r.intel) {
    state.intel += r.intel
    parts.push(`情报 ${r.intel}`)
  }
  return parts
}

/**
 * 检查当前任务是否完成；完成了就发奖、写日志，并接着检查下一条。
 * 任何可能改变任务条件的事情做完之后都应该调用它。
 * @returns 这次完成的任务
 */
export function checkQuests(state: GameState, tables: Tables): QuestDef[] {
  const done: QuestDef[] = []
  if (state.ended) return done
  for (let guard = 0; guard < tables.quests.main.length + 1; guard++) {
    const def = currentQuest(state, tables)
    if (!def) break
    const value = counterValue(state, tables, def) - state.questProgress
    if (value < targetOf(def)) break

    done.push(def)
    bump(state, 'questsDone')
    const parts = grantReward(state, tables, def)
    addLog(state, 'quest', `任务完成：${def.title}${parts.length > 0 ? `。得到 ${parts.join('、')}` : ''}`, state.day)

    const nextIndex = state.questIndex + 1
    if (nextIndex >= tables.quests.main.length) {
      state.ended = true
      state.questIndex = nextIndex
      break
    }
    startQuest(state, tables, nextIndex)
    addLog(state, 'quest', `新任务：${currentQuest(state, tables)?.title ?? ''}`, state.day)
  }
  return done
}
