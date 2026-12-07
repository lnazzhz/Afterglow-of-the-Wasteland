/**
 * 时间系统（W2）。
 *
 * 基准来自 A2 定案：**现实 1 小时 = 游戏 1 天**。
 * 事件队列的硬要求：跨日推进时**一条事件都不能丢**，
 * 且顺序必须稳定（按 day 升序，同日按入队顺序）。
 */

import type { TimeCfg } from '../types.ts'

export interface Clock {
  /** 游戏内天数 */
  day: number
}

export interface DayEvent {
  /** 事件应在游戏内的第几天触发 */
  day: number
  type: string
  payload?: Record<string, unknown>
}

/** 现实小时 → 游戏天数（可小数） */
export function daysFromRealHours(hours: number, cfg: TimeCfg): number {
  if (cfg.realHoursPerGameDay <= 0) throw new Error('realHoursPerGameDay 必须为正数')
  return hours / cfg.realHoursPerGameDay
}

/** 游戏天数 → 现实小时 */
export function realHoursFromDays(days: number, cfg: TimeCfg): number {
  return days * cfg.realHoursPerGameDay
}

export function createClock(cfg: TimeCfg): Clock {
  return { day: cfg.startDay }
}

/** 推进若干整天（取整数，不足一天不计） */
export function advanceClock(clock: Clock, days: number): number {
  const n = Math.max(0, Math.floor(days))
  clock.day += n
  return n
}

/**
 * 取出所有应到期的事件，并返回剩余队列。
 * - 到期判定：event.day <= upToDay
 * - 顺序：先按 day 升序，同日保持入队顺序
 */
export function drainDue(
  queue: DayEvent[],
  upToDay: number,
): { due: DayEvent[]; rest: DayEvent[] } {
  const indexed = queue.map((e, i) => ({ e, i }))
  const dueIdx = indexed.filter((x) => x.e.day <= upToDay)
  const restIdx = indexed.filter((x) => x.e.day > upToDay)

  dueIdx.sort((a, b) => (a.e.day - b.e.day) || (a.i - b.i))

  return {
    due: dueIdx.map((x) => x.e),
    rest: restIdx.map((x) => x.e),
  }
}

/** 入队（保持稳定：同一天的事件按入队顺序排列） */
export function pushEvent(queue: DayEvent[], event: DayEvent): void {
  queue.push(event)
}

/** 清理已处理事件的辅助：从队列里移除指定天数之前的事件 */
export function pruneBefore(queue: DayEvent[], day: number): DayEvent[] {
  return queue.filter((e) => e.day >= day)
}
