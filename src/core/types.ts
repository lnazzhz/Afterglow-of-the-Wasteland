/**
 * 全局类型定义。只有类型，没有运行时代码。
 * 注意：Node 原生 TS 运行要求类型导入必须用 `import type`（否则会被当作运行时导入而报错）。
 */

export type DifficultyId = 'easy' | 'standard' | 'advanced' | 'wasteland'

// ---------------- constants.json ----------------

export interface TimeCfg {
  realHoursPerGameDay: number
  startDay: number
  /** 一周目目标通关游戏天数，三轴阈值由此反推 */
  endgameTargetGameDays: number
  note?: string
}

export interface OfflineCfg {
  baseCapHours: number
  maxCapHours: number
  fullRateHours: number
  decayUntilHours: number
  minFactor: number
  lossCap: number
  defenseMitigationMax: number
}

export interface DifficultyCfg {
  bigDisasterEveryDays: number
  smallDisasterChance: number
  lossCap: number
  deathRule: string
}

export interface SurvivalCfg {
  hungerPerDay: number
  thirstPerDay: number
  infectionPerPollutedDay: number
  radiationPerRadDay: number
  sanityPerDisaster: number
  recoverSanityPerRadioDay: number
  hungerEfficiencyPenaltyPer10: number
  infectionHealPenaltyPer10: number
  radiationCapLossPer25: number
  sanityWarnThreshold: number
  sanityCrisisThreshold: number
}

export interface PowerCfg {
  fuelPerPowerUnit: number
  underSupplyEfficiencyFloor: number
}

export interface PopulationCfg {
  foodPerSurvivorPerDay: number
  waterPerSurvivorPerDay: number
  startPopulation: number
  moraleDecayPerLoss: number
}

export interface AxisProgressCfg {
  note?: string
  survivalPerProductiveDay: number
  survivalPerDisasterHandled: number
  basePerFacilityLevel: number
  basePerSurvivor: number
  /** 人口对基地进度的放大系数（避免设施等级封顶后停滞） */
  basePopCoupling: number
  basePerDisasterHandled: number
  explorePerScoutDay: number
  explorePerRegionCleared: number
}

export interface Constants {
  version: string
  note?: string
  time: TimeCfg
  offline: OfflineCfg
  difficulty: Record<DifficultyId, DifficultyCfg>
  survival: SurvivalCfg
  power: PowerCfg
  population: PopulationCfg
  axisProgress: AxisProgressCfg
}

// ---------------- resources.json ----------------

export interface ResourceDef {
  id: string
  name: string
  startAmount: number
  capacity: number
  scavengePerDay: number
  tradable: boolean
}

export interface CurrencyDef {
  id: string
  name: string
  startAmount: number
  capacity: number
}

export interface ResourcesTable {
  note?: string
  resources: ResourceDef[]
  currencies: CurrencyDef[]
}

// ---------------- facilities.json ----------------

export type CostMap = Record<string, number>

export interface FacilityEffect {
  type: string
  perLevel: number
}

export interface FacilityDef {
  id: string
  name: string
  effect: FacilityEffect
  powerUse: number
  baseCost: CostMap
  costGrowth: number
  upkeep: CostMap
}

export interface FacilitiesTable {
  note?: string
  maxLevel: number
  facilities: FacilityDef[]
}

// ---------------- axes.json ----------------

export interface AxisStage {
  id: number
  name: string
  threshold: number
}

export interface AxisDef {
  id: string
  name: string
  stages: AxisStage[]
}

export interface AxesTable {
  note?: string
  axes: AxisDef[]
}

// ---------------- loot.json ----------------

export interface RarityDef {
  id: string
  name: string
  weight: number
}

export interface LootTable {
  note?: string
  rarities: RarityDef[]
  /**
   * 每个探索深度（1–5）一行目标分布，百分比合计 100。
   * key 用字符串形式 "1".."5"，因为 JSON 的键只能是字符串。
   */
  distributions: Record<string, Record<string, number>>
  monotonicRule?: string
  vocabulary: { affixCountByRarity: Record<string, number> }
}

// ---------------- 聚合 ----------------

export interface Tables {
  constants: Constants
  resources: ResourcesTable
  facilities: FacilitiesTable
  axes: AxesTable
  loot: LootTable
}

// ---------------- 运行时状态 ----------------

export interface GameState {
  day: number
  resources: Record<string, number>
  facilityLevels: Record<string, number>
  population: number
  morale: number
  sanity: number
  hunger: number
  infection: number
  radiation: number
  traumaPenalty: number
  axisProgress: Record<string, number>
  alive: boolean
  stats: {
    disasters: number
    bigDisasters: number
    battles: number
    warnings: number
  }
}
