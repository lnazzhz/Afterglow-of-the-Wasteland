/**
 * 离线结算（见 00-立项定案 第 7 节、数值骨架 第 6 节）。
 *
 * 三条硬规则：
 * 1. 收益按离线时长衰减：8h 内全额，8–24h 线性衰减到 minFactor，超过上限按 minFactor
 * 2. 损失**只按离线期间本该产出的物资**计算，不碰历史库存
 * 3. 损失率硬封顶 30%，且不得低于 10%（对应验收 N5 的 10%–30% 区间）
 */

import type { OfflineCfg } from '../types.ts'

export interface OfflineSettlement {
  requestedHours: number
  cappedHours: number
  gainFactor: number
  lossRate: number
  produced: Record<string, number>
  lost: Record<string, number>
}

/**
 * 计算离线收益系数。
 * @param hours 实际离线小时数
 * @param capHours 当前上限（由无线电台等级决定，8–24h）
 */
export function gainFactor(hours: number, capHours: number, cfg: OfflineCfg): number {
  const effective = Math.min(hours, capHours)
  if (effective <= cfg.fullRateHours) return 1
  if (effective >= cfg.decayUntilHours) return cfg.minFactor
  const span = cfg.decayUntilHours - cfg.fullRateHours
  if (span <= 0) return cfg.minFactor
  const t = (effective - cfg.fullRateHours) / span
  return 1 - t * (1 - cfg.minFactor)
}

/**
 * 损失率：基础为 lossCap，防御减免后按比例下降，但夹在 [0.10, lossCap]。
 * 10% 下限是为了保证"离线确实有风险"，上限是残酷叠加的保护（风险 R1）。
 */
export function lossRate(defenseMitigation: number, cfg: OfflineCfg): number {
  const raw = cfg.lossCap * (1 - Math.max(0, Math.min(1, defenseMitigation)))
  const lower = Math.min(cfg.lossRateFloor, cfg.lossCap)
  return Math.max(lower, Math.min(cfg.lossCap, raw))
}

/**
 * 完整离线结算。
 * @param dailyProduction 离线期间"本该每日产出"的资源（不含消耗）
 */
export function settleOffline(
  hours: number,
  capHours: number,
  dailyProduction: Record<string, number>,
  defenseMitigation: number,
  cfg: OfflineCfg,
): OfflineSettlement {
  const cappedHours = Math.min(hours, capHours)
  const factor = gainFactor(hours, capHours, cfg)
  const days = cappedHours / 24
  const rate = lossRate(defenseMitigation, cfg)

  const produced: Record<string, number> = {}
  const lost: Record<string, number> = {}

  for (const [id, perDay] of Object.entries(dailyProduction)) {
    if (perDay <= 0) continue
    const total = perDay * days * factor
    produced[id] = total
    // 只对离线产出计算损失，不碰历史库存
    lost[id] = total * rate
  }

  return { requestedHours: hours, cappedHours, gainFactor: factor, lossRate: rate, produced, lost }
}
