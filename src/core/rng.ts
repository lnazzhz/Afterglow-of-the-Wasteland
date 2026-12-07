/**
 * 可复现随机数（mulberry32）。
 *
 * 为什么不用 Math.random：
 * 1. 模拟器必须同 seed 同结果，否则无法做回归对比
 * 2. 存档要保存随机状态，防止玩家反复存读刷新掉落（见 02-技术架构 6.3）
 */

export interface Rng {
  /** 返回 [0, 1) */
  next(): number
  /** 返回 [min, max) 的整数 */
  int(min: number, max: number): number
  /** 以概率 p 返回 true */
  chance(p: number): boolean
  /** 从权重表里抽一项的下标 */
  weightedIndex(weights: number[]): number
  getState(): number
  setState(state: number): void
}

export function createRng(seed: number): Rng {
  let state = seed >>> 0

  function next(): number {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  return {
    next,
    int(min, max) {
      if (max <= min) return min
      return min + Math.floor(next() * (max - min))
    },
    chance(p) {
      return next() < p
    },
    weightedIndex(weights) {
      const total = weights.reduce((a, b) => a + b, 0)
      if (total <= 0) return 0
      let roll = next() * total
      for (let i = 0; i < weights.length; i++) {
        roll -= weights[i]
        if (roll < 0) return i
      }
      return weights.length - 1
    },
    getState() {
      return state
    },
    setState(s) {
      state = s >>> 0
    },
  }
}
