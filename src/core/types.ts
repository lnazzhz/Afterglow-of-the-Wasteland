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
  /** 损失率下限（保证离线确实有风险） */
  lossRateFloor: number
  defenseMitigationMax: number
}

export interface DefenseCfg {
  note?: string
  towerDivisor: number
  towerCap: number
  warehouseCap: number
  warehouseWeight: number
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
  /** 每日基础缓解量（W2 常量化：原为硬编码 -2） */
  hungerReliefPerDay: number
  infectionPerPollutedDay: number
  radiationPerRadDay: number
  sanityPerDisaster: number
  recoverSanityPerRadioDay: number
  /** 被动理智恢复占 recoverSanityPerRadioDay 的比例（W2 常量化：原为 0.2） */
  sanityPassiveRecoverRatio: number
  hungerEfficiencyPenaltyPer10: number
  infectionHealPenaltyPer10: number
  hungerPenaltyCap: number
  infectionPenaltyCap: number
  efficiencyFloor: number
  startSanity: number
  /** 防御减免对理智伤害的削弱系数 */
  sanityDamageMitigationFactor: number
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
  startMorale: number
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
  defense: DefenseCfg
  scavenge: { note?: string; bonusPerWorkshopLevel: number }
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

// ---------------- attributes.json ----------------

export interface AttributeDef {
  id: string
  name: string
  baseCap: number
  capGrowthPerStage: number
  /** 初始当前值占 ceiling 的比例，0–1 */
  startRatio: number
  /** 战力权重，全体合计必须为 1 */
  weight: number
}

export interface AttributesTable {
  note?: string
  attributes: AttributeDef[]
  capScale: {
    note?: string
    /** 阶段 1–5 的上限倍率 */
    stageMultiplier: number[]
  }
}

// ---------------- items.json ----------------

export interface DurabilityCfg {
  min: number
  max: number
  /** 完好度 0% 时的战力乘数 */
  combatMultiplierFloor: number
  /** 维修最高只能到 pristine × 该比例（< 1） */
  repairMaxRatio: number
  degradePerBattle: number
  /** 新掉落物品完好度的上界系数 */
  startLootRatio: number
}

export interface MedicineDef {
  id: string
  name: string
  /** 修复哪个属性的 cap */
  restores: string
  /** 每次修复多少 cap */
  capRestore: number
  note?: string
}

export interface PartsCfg {
  note?: string
  maxAffixesByRarity: Record<string, number>
  transferCostRatio: number
  scrapYieldRatio: number
  scrapWorksOnBroken: boolean
}

export interface VariantsCfg {
  note?: string
  list: string[]
  display: Record<string, string>
  slotCount: number
  setBonusMultiplier: number
}

export interface ItemsTable {
  note?: string
  durability: DurabilityCfg
  slots: string[]
  slotsDisplay: Record<string, string>
  variants: VariantsCfg
  medicines: MedicineDef[]
  parts: PartsCfg
}

// ---------------- disasters.json ----------------

export interface DisasterEffect {
  resource?: string
  /** 掉落比例（占当前库存），0–1 */
  ratio?: number
  sanity?: number
  population?: number
}

export interface DisasterDef {
  id: string
  name: string
  /** 主要防御手段（设施 id） */
  mitigatedBy: string
  effect: DisasterEffect
  /** 该档专属灾变教的机制（仅专属条目有） */
  teaches?: string
}

export interface DisastersTable {
  note?: string
  shared: DisasterDef[]
  exclusive: Record<DifficultyId, DisasterDef>
}

// ---------------- 聚合 ----------------

export interface Tables {
  constants: Constants
  resources: ResourcesTable
  facilities: FacilitiesTable
  axes: AxesTable
  loot: LootTable
  attributes: AttributesTable
  items: ItemsTable
  disasters: DisastersTable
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
