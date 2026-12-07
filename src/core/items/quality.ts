/**
 * 品质双维度（W2）：完好度（0–100 连续）× 稀有度（白绿蓝紫橙离散）。
 *
 * 关键设计（数值骨架 E4）：
 * - 完好度是**乘法**修正，不是线性加值
 * - 完好度 0% 时装备不可用，但**仍可拆解**
 * - 完好度**不可修复到 100%**：最高只能修到 pristine × repairMaxRatio
 */

import type { DurabilityCfg } from '../types.ts'

/** 完好度对战斗力的乘数：0% → floor，100% → 1 */
export function durabilityMultiplier(durability: number, cfg: DurabilityCfg): number {
  const d = Math.max(cfg.min, Math.min(cfg.max, durability))
  const t = (d - cfg.min) / Math.max(1e-9, cfg.max - cfg.min)
  return cfg.combatMultiplierFloor + (1 - cfg.combatMultiplierFloor) * t
}

/** 装备实际战力 = 基础战力 × 完好度乘数 */
export function itemPower(basePower: number, durability: number, cfg: DurabilityCfg): number {
  if (basePower <= 0) return 0
  return basePower * durabilityMultiplier(durability, cfg)
}

/** 是否还能装上去用 */
export function isUsable(durability: number, cfg: DurabilityCfg): boolean {
  return durability > cfg.min
}

/**
 * 完好度 0% 仍可拆解 —— 这是有意的：破烂也能出零件，
 * 否则玩家会觉得"掉落破烂等于白捡"，挫败感无谓增加。
 */
export function canScrap(_durability: number, cfg: DurabilityCfg & { scrapWorksOnBroken?: boolean }): boolean {
  return cfg.scrapWorksOnBroken ?? true
}

/** 维修：回到 pristine × repairMaxRatio，且不超过 max */
export function repairDurability(current: number, pristine: number, cfg: DurabilityCfg): number {
  const repairable = Math.min(cfg.max, pristine * cfg.repairMaxRatio)
  return Math.max(current, Math.min(cfg.max, repairable))
}

/** 每场战斗后的磨损 */
export function degrade(durability: number, cfg: DurabilityCfg, battles = 1): number {
  return Math.max(cfg.min, durability - cfg.degradePerBattle * battles)
}

/** 新掉落物品的初始完好度上限（随机值的上界系数） */
export function lootDurabilityRoll(roll01: number, cfg: DurabilityCfg): number {
  const r = Math.max(0, Math.min(1, roll01))
  return Math.round(cfg.max * cfg.startLootRatio * r + cfg.min)
}
