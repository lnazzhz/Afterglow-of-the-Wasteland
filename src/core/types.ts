/**
 * 全局类型定义。只有类型，没有运行时代码。
 * 注意：Node 原生 TS 运行要求类型导入必须用 `import type`（否则会被当作运行时导入而报错）。
 */

import type { AttrPair } from './attributes/attributes.ts'
import type { EquipItem, Part } from './items/parts.ts'

export type DifficultyId = 'easy' | 'standard' | 'advanced' | 'wasteland'

// ---------------- constants.json ----------------

export interface TimeCfg {
  realHoursPerGameDay: number
  startDay: number
  /** 一周目目标通关游戏天数，三轴阈值由此反推 */
  endgameTargetGameDays: number
  /** 离开超过这个现实分钟数按离线结算 */
  offlineThresholdMinutes: number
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
  recoveryWinMinRatio: number
  recoveryWinMaxRatio: number
  recoveryLossMorale: number
}

export interface DefenseCfg {
  note?: string
  towerDivisor: number
  towerCap: number
  warehouseCap: number
  warehouseWeight: number
  sentryDefensePerSurvivor: number
}

export interface DifficultyCfg {
  bigDisasterEveryDays: number
  smallDisasterChance: number
  lossCap: number
  deathRule: string
}

export interface DeathCfgEasy {
  tempDropHours: number
  tempDropRatio: number
}
export interface DeathCfgStandard {
  attributes: string[]
  capLossRatio: number
  /** 上限最低还剩自然上限的多大比例 */
  capLossFloorRatio: number
}
export interface DeathCfgAdvanced {
  attributes: string[]
  capLossRatio: number
  capLossFloorRatio: number
  debuffHours: number
  debuffEfficiency: number
  cureMedicine: string
}
export interface DeathCfgWasteland {
  message: string
}
export interface DeathCfg {
  note?: string
  /** 倒下后在营地醒来时，生命恢复到上限的比例 */
  wakeUpHpRatio: number
  easy: DeathCfgEasy
  standard: DeathCfgStandard
  advanced: DeathCfgAdvanced
  wasteland: DeathCfgWasteland
}

export interface SurvivalCfg {
  note?: string
  hungerPerDay: number
  thirstPerDay: number
  /** 每日基础缓解量（W2 常量化：原为硬编码 -2） */
  hungerReliefPerDay: number
  fedRecoverPerDay: number
  infectionPerPollutedDay: number
  radiationPerRadDay: number
  injuryInfection: number
  injuryTrauma: number
  infectionNaturalClearPerDay: number
  infectionPerAction: number
  radiationPerAction: number
  patrolExposureMult: number
  radiationNaturalDecayPerDay: number
  sanitySocialPerSurvivorPerDay: number
  medicalInfectionClearBonus: number
  antibiotic: { cost: CostMap; reduce: number }
  radMedicine: { cost: CostMap; reduce: number }
  traumaMaxPenalty: number
  traumaHealPerDay: number
  traumaHealPerMedicalLevel: number
  sanityPerDisaster: number
  recoverSanityPerRadioDay: number
  /** 被动理智恢复占 recoverSanityPerRadioDay 的比例（W2 常量化：原为 0.2） */
  sanityPassiveRecoverRatio: number
  sanityIsolationPerDay: number
  sanitySocialMaxPerDay: number
  sanityMoraleLowPerDay: number
  hungerEfficiencyPenaltyPer10: number
  infectionHealPenaltyPer10: number
  hungerPenaltyCap: number
  infectionPenaltyCap: number
  efficiencyFloor: number
  startSanity: number
  /** 防御减免对理智伤害的削弱系数 */
  sanityDamageMitigationFactor: number
  radiationCapLossPer25: number
  /** 每 radiationTierSize 点辐射算一档 */
  radiationTierSize: number
  /** 装备与变异提供的抗性各自的合计上限 */
  resistCap: number
  sanityWarnThreshold: number
  sanityCrisisThreshold: number
  sanityCrisisPenalty: number
  sanityCrisisLossChance: number
  sanityCrisisLossRatio: number
  healthRegenPerDayRatio: number
  /** 饥饿或口渴进入危险区时，每天流失的生命占上限的比例 */
  starvationHealthLossPerDay: number
  /** 感染进入危险区时，每天流失的生命占上限的比例 */
  infectionHealthLossPerDay: number
  staminaRegenPerHour: number
  thresholds: Record<
    'trauma' | 'infection' | 'hunger' | 'thirst' | 'radiation',
    { name: string; warn: number; danger: number; warnTip: string; dangerTip: string }
  >
}

export interface PowerCfg {
  fuelPerPowerUnit: number
  underSupplyEfficiencyFloor: number
  /** 电力不足时的供电顺序，靠后的先降载 */
  priority: string[]
  note?: string
}

export interface PopulationCfg {
  foodPerSurvivorPerDay: number
  waterPerSurvivorPerDay: number
  startPopulation: number
  startMorale: number
  moraleDecayPerLoss: number
  capBase: number
  moraleLowThreshold: number
  moraleLowEfficiency: number
  moraleHighThreshold: number
  moraleHighEfficiency: number
  moraleDriftPerDay: number
  recruitChancePerDay: number
  recruitCostCaps: number
  upkeepShortMoraleHit: number
  fedMoraleTarget: number
  starvingMoraleTarget: number
  crowdedMoralePenaltyPerExtra: number
}

export interface EconomyCfg {
  upkeepShortEfficiency: number
  upkeepShortDays: number
  farmWaterPerLevel: number
  workshopScavengeBonusPerLevel: number
  /** 没有工坊时词条强度只有 affixCapBase，工坊每级按 gear_cap_ratio 提高 */
  affixCapBase: number
  /** 基地轴每跃迁一段，全部仓储容量增加的比例 */
  capacityBonusPerBaseStage: number
  note?: string
}

export interface TradeCfg {
  note?: string
  pricePerUnit: Record<string, number>
  buyMarkup: number
  sellRatio: number
  dailyVariance: number
  maxTradePerDay: number
}

export interface CombatCfg {
  note?: string
  roundsMin: number
  roundsMax: number
  varianceMin: number
  varianceMax: number
  defenseK: number
  critChance: number
  critMult: number
  atkPerPower: number
  /** 战斗生命随总战力放大的系数 */
  hpScalePerPowerRatio: number
  reportLineMs: number
  /** 剩余生命比例之差小于该值时算平局 */
  drawMargin: number
  enemyCritFactor: number
  threatLowRatio: number
  threatHighRatio: number
  note2?: string
}

export interface TacticDef {
  id: string
  name: string
  desc: string
  atkMult: number
  defMult: number
  critBonus: number
}

export interface AxisProgressCfg {
  note?: string
  survivalPerProductiveDay: number
  survivalPerDisasterHandled: number
  survivalPerBattleWon: number
  basePerFacilityLevel: number
  basePerSurvivor: number
  /** 人口对基地进度的放大系数（避免设施等级封顶后停滞） */
  basePopCoupling: number
  basePerDisasterHandled: number
  basePerUpgrade: number
  explorePerScoutDay: number
  explorePerRegionCleared: number
  explorePerExpedition: number
  explorePerDungeon: number
}

export interface Constants {
  version: string
  note?: string
  time: TimeCfg
  offline: OfflineCfg
  difficulty: Record<DifficultyId, DifficultyCfg>
  death: DeathCfg
  disasters: DisasterFlowCfg
  survival: SurvivalCfg
  power: PowerCfg
  population: PopulationCfg
  economy: EconomyCfg
  trade: TradeCfg
  combat: CombatCfg
  tactics: { note?: string; list: TacticDef[] }
  defense: DefenseCfg
  scavenge: { note?: string; bonusPerWorkshopLevel: number }
  axisProgress: AxisProgressCfg
}

export interface DisasterFlowCfg {
  note?: string
  /** 大灾变在场的天数 */
  bigDisasterDays: number
  /** 大灾变之日改用本难度专属灾变的概率 */
  exclusiveChance: number
  signalTowerDays: number
  signalTowerThreatMult: number
  /** 大灾变在场期间区域威胁的倍率 */
  bigDisasterThreatMult: number
  /** 进阶专属灾变：各深度要击破的中继器敌人 */
  signalTowerEnemyByDepth: Record<string, string>
  signalTowerDismantleReward: CostMap
  signalTowerDeadlineLoss: { resource: string; ratio: number; sanity: number }
  convoy: {
    rescueCost: CostMap
    successChance: number
    rewardFuel: number
    rewardCaps: number
    moraleSuccess: number
    moraleFail: number
    moraleAbandon: number
  }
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
  desc?: string
  effect: FacilityEffect
  powerUse: number
  baseCost: CostMap
  costGrowth: number
  upkeep: CostMap
  /** 交叉依赖 X3：达到某等级时额外需要的荒野稀有材料（键为等级） */
  materialCost?: Record<string, CostMap>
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
  desc?: string
  stages: AxisStage[]
}

export interface AxesTable {
  note?: string
  axes: AxisDef[]
  calibration?: {
    targetGameDays: number
    targetRealDays: number
    ratios: number[]
    simulatedProgressAtTarget: Record<string, number>
    calibratedAt?: string
    note?: string
  }
  /** 「下一阶段还差什么」用的来源说明：perDay 是这条来源平均每天给多少进度 */
  gapSources?: Record<string, { text: string; perDay: number }[]>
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
  /** 士气损失量 */
  morale?: number
}

export interface DisasterDef {
  id: string
  name: string
  /** 主要防御手段（设施 id） */
  mitigatedBy: string
  effect: DisasterEffect
  /** 该档专属灾变教的机制（仅专属条目有） */
  teaches?: string
  desc?: string
}

export interface DisastersTable {
  note?: string
  shared: DisasterDef[]
  exclusive: Record<DifficultyId, DisasterDef>
}

// ---------------- actions.json ----------------

export interface ActionDef {
  id: string
  name: string
  desc: string
  durationSec: number
  staminaCost: number
  staminaGain?: number
  healthGainRatio?: number
  sanityGain?: number
  /** 休整时缓解多少创伤与感染 */
  traumaRelief?: number
  infectionRelief?: number
  repeatable: boolean
}

export interface ActionsTable {
  note?: string
  actions: ActionDef[]
  /** 休整结束时随机显示的一句话 */
  restLines: string[]
  scavenge: { note?: string; yieldRatio: number; gearDropChance: number; capsMin: number; capsMax: number }
  patrol: { note?: string; gearDropChance: number; gearDropBonusPerDepth: number; capsMin: number; capsMax: number }
  expedition: {
    note?: string
    daysMin: number
    daysMax: number
    supplyPerSurvivor: CostMap
    fuelBase: number
    lootMultPerSurvivor: number
    intelMin: number
    intelMax: number
    injuryChance: number
  }
  listen: { note?: string; intelChance: number }
}

// ---------------- gear.json ----------------

export type GearOrigin = 'scrap' | 'prewar' | 'alien'

export interface AffixDef {
  id: string
  name: string
  stat: string
  value: number
  power: number
  slots: string[]
  desc?: string
}

export interface MaterialDef {
  id: string
  name: string
  source: string
  desc?: string
}

export interface GearBaseDef {
  id: string
  name: string
  slot: string
  tier: number
  origin: GearOrigin
  power: number
  stats: Record<string, number>
  desc: string
}

export interface GearTable {
  note?: string
  rarityMult: Record<string, number>
  condition: { note?: string; dropMin: number; dropMax: number }
  tierWeight: Record<string, number>
  dismantle: { note?: string; prewarMetalRatio: number; alienAlloyPerItem: number }
  weaponClassById: Record<string, string>
  affixes: AffixDef[]
  materials: MaterialDef[]
  bases: GearBaseDef[]
}

// ---------------- mutations.json ----------------

export type MutationLineId = 'pollution' | 'radiation'

export interface MutationLineCfg {
  name: string
  origin: string
  sanityPerDay?: number
  moralePenalty?: number
  burstRounds?: number
  burstAtkMult?: number
  lateAtkMult?: number
  hpBonusRatio?: number
  healthDrainPerDay?: number
  radResist?: number
  dropFromClasses?: string[]
  dropFromDepths?: number
  dropChance: number
  note?: string
}

export interface MutationDef {
  id: string
  line: MutationLineId
  tier: number
  name: string
  power: number
  desc: string
}

export interface MutationsTable {
  note?: string
  lines: Record<MutationLineId, MutationLineCfg>
  list: MutationDef[]
  confirmWarning: string
}

// ---------------- enemies.json ----------------

export type EnemyClassId = 'raider' | 'mutant' | 'alien'

export interface EnemyClassDef {
  id: EnemyClassId
  name: string
  lines: { attack: string[]; hurt: string[] }
}

export interface EnemyDef {
  id: string
  name: string
  class: EnemyClassId
  depth: number
  power: number
  hp: number
  atk: number
  def: number
  boss?: boolean
  desc?: string
  appear: string[]
  down: string[]
}

export interface CombatTemplates {
  note?: string
  weaponLines: Record<string, string[]>
  crit: string[]
  playerHurt: string[]
  graze: string[]
  victory: string[]
  defeat: string[]
  draw: string[]
  recovery: { intro: string[]; win: string[]; lose: string[] }
}

export interface EnemiesTable {
  note?: string
  classes: EnemyClassDef[]
  enemies: EnemyDef[]
  templates: CombatTemplates
}

// ---------------- regions.json ----------------

export type RegionStateId = 'contested' | 'cleared' | 'fallen'

export interface RegionStateDef {
  name: string
  desc: string
  threatMult: number
  yieldMult: number
  rareMult: number
}

export interface RegionDef {
  depth: number
  id: string
  name: string
  minPower: number
  scavengeMult: number
  pollution: number
  radiation: number
  desc: string
  enemies: string[]
  materials: Record<string, number>
}

export interface RegionsTable {
  note?: string
  states: Record<RegionStateId, RegionStateDef>
  fallenDays: number
  fallenByDisasters: string[]
  regions: RegionDef[]
}

// ---------------- survivors.json ----------------

export interface JobDef {
  id: string
  name: string
  desc: string
  farmBonus: number
  scavengeBonus: number
  healBonus: number
  defenseBonus: number
}

export interface SurvivorsTable {
  note?: string
  jobs: JobDef[]
  names: { note?: string; family: string[]; given: string[]; nicknames: string[] }
  nicknameChance: number
}

// ---------------- recipes.json ----------------

export interface ReverseEngineeringCfg {
  name: string
  workshopLevel: number
  cost: CostMap
  desc?: string
}

export interface ConsumableDef {
  id: string
  name: string
  use: 'antibiotic' | 'radMedicine' | 'heal' | 'restoreCap'
  restores?: string
  healRatio?: number
  desc?: string
}

export interface RecipeDef {
  id: string
  name: string
  gear?: string
  item?: string
  qty?: number
  workshop: number
  reverseEngineering?: boolean
  cost: CostMap
}

export interface RecipesTable {
  note?: string
  reverseEngineering: ReverseEngineeringCfg
  consumables: ConsumableDef[]
  recipes: RecipeDef[]
}

// ---------------- quests.json ----------------

export type ObjectiveType =
  | 'equip_slot'
  | 'win_battle'
  | 'rest'
  | 'facility'
  | 'facilities'
  | 'listen'
  | 'power'
  | 'population'
  | 'clear_dungeon'

export interface QuestObjective {
  type: ObjectiveType
  slot?: string
  count?: number
  id?: string
  ids?: string[]
  level?: number
  value?: number
  /** power 类任务：完成后开放这个深度的区域 */
  depth?: number
  dungeonId?: string
  /** win_battle 专用：必须战胜指定敌人 */
  enemy?: string
}

export interface Reward {
  caps?: number
  resources?: CostMap
  materials?: CostMap
  items?: CostMap
  intel?: number
}

export interface QuestDef {
  id: string
  title: string
  brief: string
  objective: QuestObjective
  reward: Reward
}

export interface DungeonDef {
  id: string
  kind: 'main' | 'side'
  depth: number
  name: string
  desc: string
  intelCost?: number
  encounters: string[]
  reward: Reward & { gear?: string; gearRarity?: string }
}

export interface QuestsTable {
  note?: string
  intro: { title: string; lines: string[]; skipLabel: string }
  main: QuestDef[]
  dungeons: DungeonDef[]
  ending: {
    title: string
    victory: string[]
    choices: { newGamePlus: { label: string; desc: string }; freeMode: { label: string; desc: string } }
    gameOver: { title: string; lines: string[] }
  }
}

// ---------------- achievements.json ----------------

export interface AchievementDef {
  id: string
  name: string
  desc: string
}

export interface AchievementsTable {
  note?: string
  list: AchievementDef[]
}

// ---------------- radio.json ----------------

export interface StationDef {
  id: string
  name: string
  host: string
  minRadioLevel: number
  desc: string
  daily: string[]
  lowSanity: string[]
  disaster: Record<string, string>
  stageUp: string[]
  fallen: string[]
}

export interface RadioTable {
  note?: string
  stations: StationDef[]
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
  actions: ActionsTable
  gear: GearTable
  mutations: MutationsTable
  enemies: EnemiesTable
  regions: RegionsTable
  survivors: SurvivorsTable
  recipes: RecipesTable
  quests: QuestsTable
  radio: RadioTable
  achievements: AchievementsTable
}

// ---------------- 运行时状态 ----------------

export type AttrBag = Record<string, AttrPair>

/** 一件具体的装备：在 W2 的 EquipItem 之上记录它来自哪个目录条目 */
export interface GearItem extends EquipItem {
  baseId: string
}

export interface Survivor {
  id: string
  name: string
  nickname?: string
  jobId: string
  joinedDay: number
}

/** 正在进行中的行动。时间用「自开档起的游戏分钟数」表示 */
export interface Activity {
  id: string
  startedAt: number
  endsAt: number
  repeat: boolean
  /** 体力不支改成休整时记下原来在做什么，休整结束后接着做 */
  resumeId?: string
}

export interface Expedition {
  id: string
  depth: number
  squad: string[]
  departDay: number
  /** 出发时刻，自开档起的游戏分钟数 */
  departAt: number
  returnAt: number
}

export type LogKind =
  | 'system'
  | 'battle'
  | 'disaster'
  | 'radio'
  | 'quest'
  | 'expedition'
  | 'economy'
  | 'warning'

export interface LogEntry {
  day: number
  kind: LogKind
  text: string
}

export interface GameState {
  version: string
  mode: DifficultyId
  seed: number
  rngState: number
  /** 游戏天数（整数，从 startDay 起） */
  day: number
  /** 当天第几分钟，0–1439 */
  minute: number
  resources: Record<string, number>
  facilityLevels: Record<string, number>
  /** 营地人口，含玩家自己 */
  population: number
  morale: number
  /** 理智（0–100 刻度的镜像，真值在 attributes.sanity.cur） */
  sanity: number
  hunger: number
  thirst: number
  infection: number
  radiation: number
  trauma: number
  attributes: AttrBag
  /** 临时属性下降截止的时刻，自开档起的游戏分钟数（简单模式） */
  tempDropUntil: number
  /** 进阶模式 Debuff 截止的时刻，自开档起的游戏分钟数 */
  debuffUntil: number
  axisProgress: Record<string, number>
  alive: boolean
  equipment: Record<string, GearItem | null>
  inventory: GearItem[]
  /** 拆解得到的散装零件（词条），可以移植到别的装备上 */
  partBin: Part[]
  /** 变异双槽，空槽为 null。一经装上不可卸下 */
  mutations: (string | null)[]
  /** 捡到但还没装上的变异样本 */
  mutationSamples: string[]
  items: Record<string, number>
  materials: Record<string, number>
  survivors: Survivor[]
  candidate: Survivor | null
  /** 维护欠账：设施 id → 还要带病运转的天数 */
  upkeepShort: Record<string, number>
  regionDepth: number
  regionStates: Record<string, RegionStateId>
  regionFallenUntil: Record<string, number>
  intel: number
  clearedDungeons: string[]
  expedition: Expedition | null
  questIndex: number
  questProgress: number
  /** 战斗中已经推进到的副本与第几场；不在副本中为 null */
  dungeonRun: { id: string; step: number } | null
  ended: boolean
  freeMode: boolean
  activity: Activity | null
  tactic: string
  radioStation: string
  bigDisaster: { id: string; untilDay: number } | null
  /** 离线结算后等待玩家决定是否追讨的损失 */
  pendingRecovery: Record<string, number> | null
  /** 等待玩家做选择的专属灾变事件，例如补给车队失联 */
  pendingEvent: { id: string; day: number } | null
  /** 进阶专属灾变「信号塔启动」的截止天数；在此之前拆掉信号塔即可解除 */
  signalTowerUntil: number
  market: Record<string, number>
  tradesToday: number
  reverseEngineered: boolean
  counters: Record<string, number>
  /** 上一次写入存档的现实时间（毫秒时间戳），用来计算离线了多久 */
  savedAt: number
  log: LogEntry[]
  stats: {
    disasters: number
    bigDisasters: number
    battles: number
    wins: number
    warnings: number
    upgrades: number
    actions: number
    powerDeadlocks: number
  }
}

/** 跨周目保留的传承档案。它不是 GameState 的一部分：删档后仍然保留 */
export interface Archive {
  version: string
  gearSeen: string[]
  enemiesSeen: string[]
  mutationsSeen: string[]
  achievements: string[]
  endings: number
  deaths: number
  bestDay: number
}
