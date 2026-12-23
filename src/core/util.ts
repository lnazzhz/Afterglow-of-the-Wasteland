/**
 * 通用小工具。这里只放与玩法无关的技术性函数，不含任何业务数值。
 * MINUTES_PER_DAY、SECONDS_PER_HOUR 之类的换算单位不算业务数值。
 */

import type { Rng } from './rng.ts'

export const MINUTES_PER_DAY = 1440
export const SECONDS_PER_HOUR = 3600

export function clamp(v: number, lo: number, hi: number): number {
  if (Number.isNaN(v)) return lo
  return Math.max(lo, Math.min(hi, v))
}

/** 保留三位小数。存档里的资源数字都经过它，避免浮点误差在读写之间累积 */
export function round3(v: number): number {
  return Math.round(v * 1000) / 1000
}

export function pick<T>(rng: Rng, arr: readonly T[]): T {
  return arr[rng.int(0, arr.length)]
}

/** 现实秒数 → 游戏分钟数，四舍五入到整分 */
export function gameMinutesForRealSeconds(seconds: number, realHoursPerGameDay: number): number {
  return Math.max(1, Math.round((seconds * MINUTES_PER_DAY) / (SECONDS_PER_HOUR * realHoursPerGameDay)))
}

/** 自开档起经过的游戏分钟数，用作行动、远征的时间戳 */
export function absMinute(day: number, minute: number): number {
  return day * MINUTES_PER_DAY + minute
}

export function minuteOfDay(abs: number): number {
  return ((abs % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY
}

export function dayOfAbs(abs: number): number {
  return Math.floor(abs / MINUTES_PER_DAY)
}

let uidCounter = 0

/** 物品与幸存者的短标识。只在同一次运行里保证唯一，存档靠它找回对象 */
export function uid(prefix: string): string {
  uidCounter += 1
  return `${prefix}_${Date.now().toString(36)}_${uidCounter.toString(36)}`
}

/** 稳定的字符串哈希，用来按天数轮换播报这类「不需要真随机」的场合 */
export function hashString(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}
