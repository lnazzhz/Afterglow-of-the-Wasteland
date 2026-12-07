/**
 * 灾变系统（8 种共享 + 4 种专属，见 00-立项定案 7.5）。
 *
 * 规则：
 * - 大灾变按难度固定间隔触发，可预期、可备战
 * - 小灾变每日按概率触发，不可预测
 * - **大灾变当天小灾变概率减半**（防止残酷叠加，风险 R1）
 * - 同一时间只允许 1 个大灾变在场
 */

import type { DifficultyId, Tables } from '../types.ts'
import type { Rng } from '../rng.ts'

export interface DisasterEffect {
  /** 打击的资源 id，缺省表示不掉资源 */
  resource?: string
  /** 掉多少（占当前库存比例，0-1） */
  ratio?: number
  /** 理智损失 */
  sanity?: number
  /** 人口损失 */
  population?: number
}

export interface DisasterDef {
  id: string
  name: string
  /** 主要防御手段（用于 UI 提示与损失减免） */
  mitigatedBy: string
  effect: DisasterEffect
}

/** 8 种共享灾变，所有难度都可能遇到 */
export const SHARED_DISASTERS: DisasterDef[] = [
  { id: 'sandstorm', name: '沙暴', mitigatedBy: 'warehouse', effect: { resource: 'food', ratio: 0.08 } },
  { id: 'rad_rain', name: '辐射雨', mitigatedBy: 'water', effect: { resource: 'water', ratio: 0.1 } },
  { id: 'horde', name: '尸潮', mitigatedBy: 'tower', effect: { resource: 'parts', ratio: 0.07, sanity: 6 } },
  { id: 'raiders', name: '掠夺者袭击', mitigatedBy: 'tower', effect: { resource: 'metal', ratio: 0.1 } },
  { id: 'alien_patrol', name: '外星巡逻', mitigatedBy: 'tower', effect: { resource: 'electronics', ratio: 0.15 } },
  { id: 'climate', name: '气候异常', mitigatedBy: 'power', effect: { resource: 'fuel', ratio: 0.12, sanity: 4 } },
  { id: 'aquifer', name: '地下水枯竭', mitigatedBy: 'water', effect: { resource: 'water', ratio: 0.2 } },
  { id: 'desertion', name: '幸存者叛逃', mitigatedBy: 'recruiter', effect: { population: 1, sanity: 3 } },
]

/** 四档专属灾变，各教一种新玩法（00-立项定案 7.5） */
export const MODE_EXCLUSIVE_DISASTER: Record<DifficultyId, DisasterDef> = {
  easy: { id: 'neighbor_quarrel', name: '邻里纠纷', mitigatedBy: 'recruiter', effect: {} },
  standard: { id: 'convoy_lost', name: '补给车队失联', mitigatedBy: 'tower', effect: { resource: 'fuel', ratio: 0.1 } },
  advanced: { id: 'signal_tower', name: '信号塔启动', mitigatedBy: 'tower', effect: { resource: 'parts', ratio: 0.15, sanity: 8 } },
  wasteland: { id: 'silent_tide', name: '静默潮', mitigatedBy: 'tower', effect: { resource: 'food', ratio: 0.25, sanity: 12 } },
}

export interface DisasterEvent {
  kind: 'big' | 'small'
  def: DisasterDef
}

/**
 * 判定当天是否发生灾变。大灾变优先，且当天小灾变概率减半。
 */
export function rollDisaster(
  day: number,
  mode: DifficultyId,
  tables: Tables,
  rng: Rng,
  bigDisasterActive: boolean,
): DisasterEvent | null {
  const cfg = tables.constants.difficulty[mode]

  // 大灾变：固定间隔，且不允许叠加
  const isBigDay = day > 0 && day % cfg.bigDisasterEveryDays === 0
  if (isBigDay && !bigDisasterActive) {
    // 八种共享里抽一种作为大灾变（专属灾变按设计应独立处理，W1 先用共享池）
    const idx = rng.weightedIndex(SHARED_DISASTERS.map(() => 1))
    return { kind: 'big', def: SHARED_DISASTERS[idx] }
  }

  const smallChance = isBigDay ? cfg.smallDisasterChance / 2 : cfg.smallDisasterChance
  if (rng.chance(smallChance)) {
    const idx = rng.weightedIndex(SHARED_DISASTERS.map(() => 1))
    return { kind: 'small', def: SHARED_DISASTERS[idx] }
  }

  return null
}

/**
 * 计算防御减免比例。
 * 哨塔提供主体减伤，仓库提供二次减伤（对应 00-立项定案 7.3）。
 */
export function defenseMitigation(tables: Tables, facilityLevels: Record<string, number>): number {
  const towerLv = facilityLevels['tower'] ?? 0
  const warehouseLv = facilityLevels['warehouse'] ?? 0
  const towerPerLevel = tables.facilities.facilities.find((f) => f.id === 'tower')?.effect.perLevel ?? 10
  const warehousePerLevel = tables.facilities.facilities.find((f) => f.id === 'warehouse')?.effect.perLevel ?? 0.12

  const towerPart = Math.min(0.6, (towerLv * towerPerLevel) / 100)
  const warehousePart = Math.min(0.3, warehouseLv * warehousePerLevel * 0.5)
  return Math.min(tables.constants.offline.defenseMitigationMax, towerPart + warehousePart)
}
