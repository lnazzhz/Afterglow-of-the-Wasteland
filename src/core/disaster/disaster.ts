/**
 * 灾变系统（8 种共享 + 4 种专属）。
 *
 * v0.2（W2）：灾变内容与效果数值全部外置到 assets/data/disasters.json，
 * 代码里不再出现任何 ratio/sanity 之类的业务数字。
 *
 * 规则：
 * - 大灾变按难度固定间隔触发，可预期、可备战
 * - 小灾变每日按概率触发；**大灾变当天小灾变概率减半**（防残酷叠加，风险 R1）
 * - 同一时间只允许 1 个大灾变在场
 */

import type { DifficultyId, DisasterDef, Tables } from '../types.ts'
import type { Rng } from '../rng.ts'

export interface DisasterEvent {
  kind: 'big' | 'small'
  def: DisasterDef
}

/** 判定当天是否发生灾变。大灾变优先，且当天小灾变概率减半。 */
export function rollDisaster(
  day: number,
  mode: DifficultyId,
  tables: Tables,
  rng: Rng,
  bigDisasterActive: boolean,
): DisasterEvent | null {
  const cfg = tables.constants.difficulty[mode]
  const pool = tables.disasters.shared
  if (!pool || pool.length === 0) return null

  const isBigDay = day > 0 && day % cfg.bigDisasterEveryDays === 0
  if (isBigDay && !bigDisasterActive) {
    const idx = rng.weightedIndex(pool.map(() => 1))
    return { kind: 'big', def: pool[idx] }
  }

  const smallChance = isBigDay ? cfg.smallDisasterChance / 2 : cfg.smallDisasterChance
  if (rng.chance(smallChance)) {
    const idx = rng.weightedIndex(pool.map(() => 1))
    return { kind: 'small', def: pool[idx] }
  }

  return null
}

/** 取某难度档的专属灾变 */
export function exclusiveDisaster(mode: DifficultyId, tables: Tables): DisasterDef | undefined {
  return tables.disasters.exclusive[mode]
}

/**
 * 防御减免比例。
 * 哨塔提供主体减伤，仓库提供二次减伤（对应 00-立项定案 7.3）。
 * 所有系数来自 constants.json 的 defense 段。
 */
export function defenseMitigation(tables: Tables, facilityLevels: Record<string, number>): number {
  const d = tables.constants.defense
  const towerLv = facilityLevels['tower'] ?? 0
  const warehouseLv = facilityLevels['warehouse'] ?? 0

  const towerPerLevel = tables.facilities.facilities.find((f) => f.id === 'tower')?.effect.perLevel ?? 0
  const warehousePerLevel = tables.facilities.facilities.find((f) => f.id === 'warehouse')?.effect.perLevel ?? 0

  const towerPart = Math.min(d.towerCap, (towerLv * towerPerLevel) / d.towerDivisor)
  const warehousePart = Math.min(d.warehouseCap, warehouseLv * warehousePerLevel * d.warehouseWeight)
  return Math.min(tables.constants.offline.defenseMitigationMax, towerPart + warehousePart)
}
