/**
 * 荒野：区域、拾荒、巡逻、远征、副本。
 *
 * - 五个区域按个人战力解锁（交叉依赖 X2）。越深产出越高，威胁也越高
 * - 区域有三种状态：拉锯 / 已清理 / 沦陷，分别改变威胁、产出与稀有材料的出现率
 * - 副本是一串连续的遭遇。打赢一场可以继续深入，也可以带着东西撤退
 */

import type { EnemyDef, GameState, RegionDef, RegionStateDef, Tables } from '../types.ts'
import type { Rng } from '../rng.ts'
import type { GearItem } from '../types.ts'
import { rollGear } from '../items/gear.ts'
import { rollMutationDrop } from '../items/mutations.ts'
import { rollRarity } from '../loot/loot.ts'
import { applyExposure, effectiveAttributes, statusMultiplier } from '../survival/conditions.ts'
import { playerPower } from '../combat/stats.ts'
import { playerStage } from '../progression/axes.ts'
import { addLog, bump } from '../game/state.ts'
import { clamp, uid } from '../util.ts'
import { gainResource } from '../economy/production.ts'

export function regionOf(tables: Tables, depth: number): RegionDef {
  return tables.regions.regions.find((r) => r.depth === depth) ?? tables.regions.regions[0]
}

export function regionStateOf(state: Pick<GameState, 'regionStates'>, tables: Tables, depth: number): RegionStateDef {
  return tables.regions.states[state.regionStates[String(depth)] ?? 'contested']
}

/** 已经解锁的最深区域 */
export function unlockedDepth(state: GameState, tables: Tables): number {
  let depth = 1
  for (const r of tables.regions.regions) if (canEnter(state, tables, r.depth).ok) depth = Math.max(depth, r.depth)
  return depth
}

/**
 * 进入一片区域要过三道门（交叉依赖 X2 的完整形态）：
 *   1. 个人战力 ≥ minPower（装备与变异扛不扛得住）
 *   2. 主线推进到对应的任务（剧情没走到那里，路就不通）
 *   3. 成长阶段 ≥ depth − 1（三轴练出来的身板跟不跟得上——这是整个 60 天弧线的节奏骨架）
 */
export function canEnter(state: GameState, tables: Tables, depth: number): { ok: boolean; reason?: string } {
  const region = tables.regions.regions.find((r) => r.depth === depth)
  if (!region) return { ok: false, reason: '没有这片区域' }
  const power = playerPower(state, tables)
  if (power < region.minPower) return { ok: false, reason: `个人战力要达到 ${region.minPower}（现在 ${Math.floor(power)}）` }
  const gate = tables.quests.main.findIndex((q) => q.objective.depth === depth)
  if (gate >= 0 && state.questIndex <= gate) {
    return { ok: false, reason: `主线「${tables.quests.main[gate].title}」之后才能进入` }
  }
  const stage = playerStage(tables.axes, state.axisProgress)
  if (depth >= 2 && stage < depth - 1) {
    return { ok: false, reason: `成长阶段要练到 ${depth - 1}（现在 ${stage}）。多打仗、多干活、多派人出去，身板是熬出来的` }
  }
  return { ok: true }
}

/** 把营地的工作区域换到另一片已经解锁的地方。能进多深由战力与主线决定（X2） */
export function setRegion(state: GameState, tables: Tables, depth: number): boolean {
  if (!canEnter(state, tables, depth).ok) return false
  state.regionDepth = depth
  return true
}

/** 此刻这片区域的威胁倍率：区域状态 × 大灾变在场 × 信号塔启动 */
export function threatMultiplier(state: GameState, tables: Tables, depth: number): number {
  const c = tables.constants
  let mult = regionStateOf(state, tables, depth).threatMult
  if (state.bigDisaster) mult *= c.disasters.bigDisasterThreatMult
  if (state.signalTowerUntil > 0) mult *= c.disasters.signalTowerThreatMult
  return mult
}

/** 把敌人按威胁倍率加强或削弱 */
export function scaleEnemy(enemy: EnemyDef, mult: number): EnemyDef {
  if (Math.abs(mult - 1) < 1e-9) return enemy
  return { ...enemy, power: Math.round(enemy.power * mult), hp: Math.round(enemy.hp * mult), atk: enemy.atk * mult, def: enemy.def * mult }
}

export function enemyOf(tables: Tables, id: string): EnemyDef | undefined {
  return tables.enemies.enemies.find((e) => e.id === id)
}

/** 巡逻时在这片区域撞上谁 */
export function patrolEnemy(tables: Tables, depth: number, rng: Rng, forcedId?: string): EnemyDef | null {
  if (forcedId) return enemyOf(tables, forcedId) ?? null
  const list = regionOf(tables, depth).enemies
  if (list.length === 0) return null
  return enemyOf(tables, list[rng.int(0, list.length)]) ?? null
}

export interface ScavengeLoot {
  resources: Record<string, number>
  materials: Record<string, number>
  gear: GearItem | null
  caps: number
}

/**
 * 拾荒一次的收获。
 * 产出 = 资源表每日拾荒量 × 区域产出倍率 × yieldRatio × 采集效率 × 状态修正。
 */
export function scavengeLoot(state: GameState, tables: Tables, rng: Rng): ScavengeLoot {
  const cfg = tables.actions.scavenge
  const region = regionOf(tables, state.regionDepth)
  const rs = regionStateOf(state, tables, region.depth)
  const gather = effectiveAttributes(state, tables).gather
  const gatherBase = tables.attributes.attributes.find((a) => a.id === 'gather')?.baseCap || 1
  const mult = region.scavengeMult * rs.yieldMult * cfg.yieldRatio * ((gather?.cur ?? 0) / gatherBase) * statusMultiplier(state, tables)

  const resources: Record<string, number> = {}
  for (const r of tables.resources.resources) {
    if (r.scavengePerDay > 0) resources[r.id] = r.scavengePerDay * mult
  }

  const materials: Record<string, number> = {}
  for (const [mat, chance] of Object.entries(region.materials)) {
    if (rng.chance(chance * rs.rareMult)) materials[mat] = 1
  }

  const gear = rng.chance(cfg.gearDropChance * rs.rareMult) ? rollGear(tables, region.depth, rng) : null
  const caps = rng.int(cfg.capsMin, cfg.capsMax + 1)

  // 在外头翻东西，总会沾上一点什么
  applyExposure(state, tables, region, 'scavenge')
  bump(state, 'scavenges')
  bump(state, 'activeYield', Object.values(resources).reduce((a, b) => a + b, 0))
  return { resources, materials, gear, caps }
}

export interface PatrolResult {
  enemy: EnemyDef | null
  gear: GearItem | null
  caps: number
  mutation: string | null
}

/** 巡逻胜利后的战利品（战斗本身由引擎结算） */
export function patrolLoot(state: GameState, tables: Tables, rng: Rng, enemy: EnemyDef): PatrolResult {
  const cfg = tables.actions.patrol
  const region = regionOf(tables, state.regionDepth)
  const rs = regionStateOf(state, tables, region.depth)
  const depth = region.depth
  const gear = rng.chance((cfg.gearDropChance + cfg.gearDropBonusPerDepth * depth) * rs.rareMult) ? rollGear(tables, depth, rng) : null
  const caps = rng.int(cfg.capsMin, cfg.capsMax + 1) * depth
  const mutation = rollMutationDrop(tables, depth, { kind: 'patrol', enemyClass: enemy.class }, rng)
  bump(state, 'patrolWins')
  return { enemy, gear, caps, mutation }
}

// ---------------- 远征 ----------------

export function canSendExpedition(state: GameState, tables: Tables): { ok: boolean; reason?: string } {
  if (state.expedition) return { ok: false, reason: '已经有一支小队在外面了' }
  if (state.survivors.length === 0) return { ok: false, reason: '营地里有别人才能派人出去' }
  for (const [id, need] of Object.entries(tables.actions.expedition.supplyPerSurvivor)) {
    if ((state.resources[id] ?? 0) < need * state.survivors.length) return { ok: false, reason: `${tables.resources.resources.find((r) => r.id === id)?.name ?? id}不够` }
  }
  const fuelNeed = tables.actions.expedition.fuelBase
  if ((state.resources['fuel'] ?? 0) < fuelNeed) return { ok: false, reason: '燃料不够' }
  return { ok: true }
}

/** 派出全部幸存者外出远征。玩家自己留下看家 */
export function sendExpedition(state: GameState, tables: Tables, rng: Rng): boolean {
  if (!canSendExpedition(state, tables).ok) return false
  const cfg = tables.actions.expedition
  const squad = state.survivors.map((s) => s.id)
  for (const [id, need] of Object.entries(cfg.supplyPerSurvivor)) state.resources[id] = (state.resources[id] ?? 0) - need * squad.length
  state.resources['fuel'] = (state.resources['fuel'] ?? 0) - cfg.fuelBase
  const abs = state.day * 1440 + state.minute
  const days = rng.int(cfg.daysMin, cfg.daysMax + 1)
  state.expedition = { id: uid('e'), depth: state.regionDepth, squad, departDay: state.day, departAt: abs, returnAt: abs + days * 1440 }
  bump(state, 'expeditions')
  addLog(state, 'expedition', `${squad.length} 个人带上补给出发了，预计 ${days} 天后回来。`, state.day)
  return true
}

export interface ExpeditionOutcome {
  ok: boolean
  text: string
  resources: Record<string, number>
  intel: number
  injured: string | null
}

/** 小队回营：带回物资与情报，也可能有人带着伤回来 */
export function resolveExpedition(state: GameState, tables: Tables, rng: Rng): ExpeditionOutcome {
  const trip = state.expedition
  const none: ExpeditionOutcome = { ok: false, text: '', resources: {}, intel: 0, injured: null }
  if (!trip) return none
  state.expedition = null
  const cfg = tables.actions.expedition
  const region = regionOf(tables, trip.depth)
  const rs = regionStateOf(state, tables, trip.depth)
  const size = trip.squad.length

  const resources: Record<string, number> = {}
  for (const r of tables.resources.resources) {
    if (r.scavengePerDay <= 0) continue
    const days = Math.max(1, Math.round((trip.returnAt - trip.departAt) / 1440))
    resources[r.id] = r.scavengePerDay * days * region.scavengeMult * (1 + cfg.lootMultPerSurvivor * (size - 1)) * rs.yieldMult
  }
  for (const [id, n] of Object.entries(resources)) gainResource(state, tables, id, n)

  const intel = rng.int(cfg.intelMin, cfg.intelMax + 1)
  state.intel += intel
  state.axisProgress['explore'] += tables.constants.axisProgress.explorePerExpedition

  let injured: string | null = null
  if (rng.chance(cfg.injuryChance * rs.threatMult)) {
    const victim = state.survivors.find((s) => trip.squad.includes(s.id)) ?? null
    if (victim) {
      injured = victim.name
      state.morale = clamp(state.morale - tables.constants.population.moraleDecayPerLoss, 0, 100)
    }
  }

  const text = `远征小队回来了，带回 ${Object.entries(resources)
    .map(([id, n]) => `${tables.resources.resources.find((r) => r.id === id)?.name ?? id} ${n.toFixed(0)}`)
    .join('、')} 和 ${intel} 条情报${injured ? `。${injured}受了伤，大家情绪不高` : ''}。`
  addLog(state, 'expedition', text, state.day)
  return { ok: true, text, resources, intel, injured }
}

// ---------------- 副本 ----------------

export function dungeonOf(tables: Tables, id: string) {
  return tables.quests.dungeons.find((d) => d.id === id)
}

export function dungeonUnlocked(state: GameState, tables: Tables, id: string): { ok: boolean; reason?: string } {
  const d = dungeonOf(tables, id)
  if (!d) return { ok: false, reason: '没有这个地方' }
  if (state.clearedDungeons.includes(id)) return { ok: false, reason: '已经打通了' }
  if (state.dungeonRun) return { ok: false, reason: '你还在另一个地方里面' }
  const enter = canEnter(state, tables, d.depth)
  if (!enter.ok) return enter
  if (d.intelCost && state.intel < d.intelCost) return { ok: false, reason: `需要 ${d.intelCost} 条情报才能找到入口` }
  return { ok: true }
}

/** 进入一个副本。主线副本直接进；支线副本要花情报 */
export function startDungeon(state: GameState, tables: Tables, id: string): boolean {
  if (!dungeonUnlocked(state, tables, id).ok) return false
  const d = dungeonOf(tables, id)
  if (!d) return false
  if (d.intelCost) state.intel -= d.intelCost
  state.dungeonRun = { id, step: 0 }
  bump(state, 'dungeonAttempts')
  addLog(state, 'expedition', `你走进了${d.name}。`, state.day)
  return true
}

/** 这场副本里下一个对手是谁；已经打完了返回 null */
export function nextDungeonEnemy(state: Pick<GameState, 'dungeonRun'>, tables: Tables): EnemyDef | null {
  const run = state.dungeonRun
  if (!run) return null
  const d = dungeonOf(tables, run.id)
  const enemyId = d?.encounters[run.step]
  return enemyId ? (enemyOf(tables, enemyId) ?? null) : null
}

export function dungeonProgress(state: Pick<GameState, 'dungeonRun'>, tables: Tables): { step: number; total: number } {
  const run = state.dungeonRun
  const d = run ? dungeonOf(tables, run.id) : null
  return { step: (run?.step ?? 0) + 1, total: d?.encounters.length ?? 0 }
}

/** 带着已经拿到的东西撤退。副本不算打通 */
export function retreatFromDungeon(state: GameState, tables: Tables): void {
  if (!state.dungeonRun) return
  const d = dungeonOf(tables, state.dungeonRun.id)
  addLog(state, 'expedition', `你从${d?.name ?? '那里'}退了出来。里面还没打扫干净。`, state.day)
  state.dungeonRun = null
}

/** 打完最后一场：发奖、标记已清理，并让这片区域安静下来 */
export function finishDungeon(state: GameState, tables: Tables, rng: Rng): { text: string; gear: GearItem | null } {
  const run = state.dungeonRun
  const d = run ? dungeonOf(tables, run.id) : null
  state.dungeonRun = null
  if (!run || !d) return { text: '', gear: null }

  if (!state.clearedDungeons.includes(d.id)) state.clearedDungeons.push(d.id)
  gainResource(state, tables, 'caps', d.reward.caps ?? 0)
  for (const [id, n] of Object.entries(d.reward.resources ?? {})) gainResource(state, tables, id, n)
  for (const [id, n] of Object.entries(d.reward.materials ?? {})) state.materials[id] = (state.materials[id] ?? 0) + n
  state.intel += d.reward.intel ?? 0

  const ap = tables.constants.axisProgress
  state.axisProgress['explore'] += ap.explorePerDungeon
  if (d.kind === 'main') {
    state.axisProgress['explore'] += ap.explorePerRegionCleared
    state.regionStates[String(d.depth)] = 'cleared'
    state.regionFallenUntil[String(d.depth)] = 0
  }

  let gear: GearItem | null = null
  if (d.reward.gear) gear = rollGear(tables, d.depth, rng, { baseId: d.reward.gear, rarity: d.reward.gearRarity ?? rollRarity(tables.loot, d.depth, rng).rarityId, pristine: true })

  const text = `${d.name}打通了。${gear ? `你还带出来一件完好的装备：${tables.gear.bases.find((b) => b.id === gear?.baseId)?.name ?? gear.baseId}。` : ''}`
  addLog(state, 'expedition', text, state.day)
  bump(state, 'dungeonsCleared')
  return { text, gear }
}
