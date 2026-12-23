/**
 * 存档：序列化、反序列化、一致性检查。
 *
 * 三条规则（00-立项定案 / 02-技术架构 对存档的要求）：
 *   1. 带版本号。版本不一致时明确拒绝，不静默加载
 *   2. 带随机数状态。读档之后随机序列和存档那一刻完全一样，反复读档刷不出好结果
 *   3. 往返一致：存 → 读 → 再存，两次得到的文本必须逐字相同
 *
 * 这里只处理字符串，不碰 localStorage。读写浏览器存储的适配器在前端层。
 */

import type { GameState } from '../types.ts'
import { SAVE_VERSION } from '../game/state.ts'

export interface LoadResult {
  ok: boolean
  state?: GameState
  reason?: string
}

/** 存档里必须有、而且类型固定的字段 */
const REQUIRED: Array<[keyof GameState, string]> = [
  ['version', 'string'],
  ['mode', 'string'],
  ['seed', 'number'],
  ['rngState', 'number'],
  ['day', 'number'],
  ['minute', 'number'],
  ['population', 'number'],
  ['morale', 'number'],
  ['sanity', 'number'],
  ['hunger', 'number'],
  ['thirst', 'number'],
  ['infection', 'number'],
  ['radiation', 'number'],
  ['trauma', 'number'],
  ['questIndex', 'number'],
  ['savedAt', 'number'],
]

const NUMBER_BAGS: Array<keyof GameState> = ['resources', 'facilityLevels', 'axisProgress', 'market', 'materials', 'items', 'counters']

function bad(reason: string): LoadResult {
  return { ok: false, reason }
}

/** 把存档写成一行文本 */
export function serialize(state: GameState): string {
  return JSON.stringify(state)
}

/** 把一行文本读回存档。任何一处不对都会拒绝，并说明原因 */
export function deserialize(text: string): LoadResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return bad('这段文本不是一份存档')
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('这段文本不是一份存档')
  const state = raw as Partial<GameState>

  if (typeof state.version !== 'string') return bad('存档缺少版本号')
  if (state.version !== SAVE_VERSION) return bad(`存档版本 ${state.version} 与当前版本 ${SAVE_VERSION} 不一致，无法读取`)

  for (const [key, type] of REQUIRED) {
    const value = state[key]
    if (value === undefined || value === null) return bad(`存档不完整：缺少 ${String(key)}`)
    if (typeof value !== type) return bad(`存档损坏：${String(key)} 的类型不对`)
    if (type === 'number' && !Number.isFinite(value)) return bad(`存档损坏：${String(key)} 不是有效数字`)
  }

  for (const key of NUMBER_BAGS) {
    const bag = state[key]
    if (!bag || typeof bag !== 'object') return bad(`存档不完整：缺少 ${String(key)}`)
    for (const [id, value] of Object.entries(bag as Record<string, unknown>)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return bad(`存档损坏：${String(key)}.${id} 不是有效数字`)
    }
  }

  const attrs = state.attributes
  for (const id of ['health', 'stamina', 'combat', 'gather', 'sanity']) {
    const pair = attrs?.[id]
    if (!pair || !Number.isFinite(pair.cur) || !Number.isFinite(pair.cap)) return bad(`存档不完整：缺少属性 ${id}`)
  }
  if (!Array.isArray(state.mutations) || state.mutations.length !== 2) return bad('存档损坏：变异槽的数量不对')
  if (!Array.isArray(state.inventory) || !Array.isArray(state.log) || !Array.isArray(state.survivors) || !Array.isArray(state.clearedDungeons)) {
    return bad('存档损坏：列表字段的类型不对')
  }
  if (!state.equipment || typeof state.equipment !== 'object') return bad('存档不完整：缺少装备')

  return { ok: true, state: state as GameState }
}

/** 存 → 读 → 再存，文本必须逐字相同 */
export function roundTripConsistent(state: GameState): boolean {
  const first = serialize(state)
  const loaded = deserialize(first)
  if (!loaded.ok || !loaded.state) return false
  return serialize(loaded.state) === first
}

/** 存档体积（字符数），界面上显示「存档已保存 · N KB」用 */
export function saveSize(state: GameState): number {
  return serialize(state).length
}
