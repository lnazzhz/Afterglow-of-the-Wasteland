/**
 * 掉落窗口（见数值骨架 5.2）。
 *
 * v0.2 改动（由模拟器暴露后修正）：
 * 原来是 `权重 × depthCoefficient^稀有度下标` 的幂函数。
 * 模拟发现它在深度 3 就把传说放大到 3.65%（设计目标 1.5%），中期满地橙装。
 * 现改为**每个深度一行显式百分比**：设计意图直接可见，可校验单调性，
 * 也不再需要反推"系数该取多少"这种拍脑袋过程。
 *
 * 注意：本项目**不做动态保底**（E5 定案）。若体验过差再单独评估。
 */

import type { LootTable } from '../types.ts'
import type { Rng } from '../rng.ts'

export const MIN_DEPTH = 1
export const MAX_DEPTH = 5

function clampDepth(depth: number): number {
  return Math.max(MIN_DEPTH, Math.min(MAX_DEPTH, Math.round(depth)))
}

/** 取某深度的目标分布（百分比），用于抽样权重与验收对比 */
export function targetForDepth(table: LootTable, depth: number): Record<string, number> {
  const key = String(clampDepth(depth))
  const row = table.distributions[key]
  if (!row) throw new Error(`掉落表缺少深度 ${key} 的分布`)
  return row
}

/** 转成按 rarities 顺序排列的权重数组，供 weightedIndex 使用 */
export function weightsForDepth(table: LootTable, depth: number): number[] {
  const row = targetForDepth(table, depth)
  return table.rarities.map((r) => row[r.id] ?? 0)
}

export interface LootRoll {
  rarityId: string
  rarityName: string
  affixCount: number
}

export function rollRarity(table: LootTable, depth: number, rng: Rng): LootRoll {
  const weights = weightsForDepth(table, depth)
  const i = rng.weightedIndex(weights)
  const rarity = table.rarities[i]
  return {
    rarityId: rarity.id,
    rarityName: rarity.name,
    affixCount: table.vocabulary.affixCountByRarity[rarity.id] ?? 0,
  }
}

/**
 * 抽样统计稀有度分布，返回百分比（合计约 100）。
 * 注意：N4 验收通过它验证的是**抽样实现是否正确**；
 * 设计层面的验证在 loot.json 的 distributions 表与单调性校验上。
 */
export function sampleDistribution(
  table: LootTable,
  depth: number,
  samples: number,
  rng: Rng,
): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const r of table.rarities) counts[r.id] = 0
  for (let i = 0; i < samples; i++) {
    const roll = rollRarity(table, depth, rng)
    counts[roll.rarityId] += 1
  }
  const out: Record<string, number> = {}
  for (const [id, n] of Object.entries(counts)) {
    out[id] = (n / samples) * 100
  }
  return out
}

/** 与目标分布的偏差（百分点），返回最大值 */
export function maxDeviation(actual: Record<string, number>, target: Record<string, number>): number {
  let max = 0
  for (const [id, targetPct] of Object.entries(target)) {
    if (typeof targetPct !== 'number') continue
    const actualPct = actual[id] ?? 0
    max = Math.max(max, Math.abs(actualPct - targetPct))
  }
  return max
}
