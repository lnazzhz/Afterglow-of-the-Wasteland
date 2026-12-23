/**
 * 游戏引擎：让时间往前走，并在该结算的时候结算。
 *
 * 在线时前端每隔一会儿调用一次 advance(state, tables, 游戏分钟数)；
 * 离线结算、自检、模拟器也走同一个函数，所以「挂着」和「离线」用的是同一套规则。
 *
 * 一次推进按下面这些时刻切成小段，每一段之间什么都不发生：
 *   整点（卡点结算）、换日（日结）、行动结束、远征回营
 * 战斗只在玩家主动巡逻或进副本时发生。战斗结果当场算完，文字战报交给前端逐行播放。
 */

import type { EnemyDef, GameState, GearItem, LogKind, Tables } from '../types.ts'
import type { Rng } from '../rng.ts'
import type { BattleOutcome, BattleResult } from '../combat/combat.ts'
import { resolveBattle } from '../combat/combat.ts'
import { buildBattleReport, outcomeLabel } from '../combat/report.ts'
import type { ReportMode } from '../combat/report.ts'
import { playerCombatant, playerPower } from '../combat/stats.ts'
import { applyExposure, applyInjury, changeSanity, dangerousConditions, statusMultiplier } from '../survival/conditions.ts'
import { damageCap } from '../attributes/attributes.ts'
import { MINUTES_PER_DAY, absMinute, clamp, gameMinutesForRealSeconds, round3 } from '../util.ts'
import { addLog, bump, createNewGame } from './state.ts'
import { applyHourly, applyRates, dailyEvents, gainResource, planPower } from '../economy/production.ts'
import type { Note } from '../economy/production.ts'
import { gainFactor, lossRate } from '../offline/offline.ts'
import { defenseMitigation } from '../disaster/disaster.ts'
import {
  enemyOf,
  finishDungeon,
  nextDungeonEnemy,
  patrolEnemy,
  patrolLoot,
  regionOf,
  resolveExpedition,
  retreatFromDungeon,
  scaleEnemy,
  scavengeLoot,
  threatMultiplier,
} from '../explore/expedition.ts'
import { checkQuests } from '../quests/quests.ts'
import { currentQuest } from '../quests/quests.ts'
import { listen, stageUpLine } from '../radio/radio.ts'
import { wearEquipped } from '../items/gear.ts'
import { gearName } from '../items/gear.ts'
import { resourceName } from '../economy/production.ts'

const MINUTES_PER_HOUR = 60

export type GameEvent =
  | { type: 'note'; kind: LogKind; text: string }
  | { type: 'battle'; lines: string[]; outcome: BattleOutcome; mode: ReportMode; title: string; enemyName: string; detail: string }
  | { type: 'defeat'; text: string }
  | { type: 'death'; text: string }
  | { type: 'ending' }
  | { type: 'stageUp'; stage: number; line: string }

export interface AdvanceResult {
  events: GameEvent[]
  /** 因为出现了需要玩家看过才继续的事情，这段时间还没有推进 */
  leftover: number
  blocked: boolean
}

export function absOf(state: Pick<GameState, 'day' | 'minute'>): number {
  return absMinute(state.day, state.minute)
}

export function actionOf(tables: Tables, id: string) {
  return tables.actions.actions.find((a) => a.id === id)
}

/** 一次行动要花多少游戏时间 */
export function actionMinutes(tables: Tables, id: string): number {
  const def = actionOf(tables, id)
  return def ? gameMinutesForRealSeconds(def.durationSec, tables.constants.time.realHoursPerGameDay) : 0
}

// ---------------- 行动 ----------------

export function canStartAction(state: GameState, tables: Tables, id: string): { ok: boolean; reason?: string } {
  const def = actionOf(tables, id)
  if (!def) return { ok: false, reason: '没有这个行动' }
  if (state.ended || !state.alive) return { ok: false, reason: '现在不行' }
  if (state.dungeonRun) return { ok: false, reason: '你还在副本里面' }
  if (state.activity) return { ok: false, reason: '上一件事还没做完' }
  const stamina = state.attributes.stamina
  if (!stamina || stamina.cur < def.staminaCost) return { ok: false, reason: '体力不够，先休整一下' }
  if (id === 'listen' && (state.facilityLevels['radio'] ?? 0) < tables.radio.stations[0]?.minRadioLevel) {
    return { ok: false, reason: '需要一座无线电台' }
  }
  return { ok: true }
}

/**
 * 开始一个行动。立刻扣除体力，到达 endsAt 时刻由 advance 结算。
 * @param repeat 做完之后是否自动再来一次；体力跟不上时自动改为休整，缓过来后接着做
 */
export function startAction(state: GameState, tables: Tables, id: string, repeat = false): { ok: boolean; reason?: string } {
  const check = canStartAction(state, tables, id)
  if (!check.ok) return check
  const def = actionOf(tables, id)
  if (!def) return { ok: false, reason: '没有这个行动' }
  const abs = absOf(state)
  const stamina = state.attributes.stamina
  if (stamina) stamina.cur = Math.max(0, stamina.cur - def.staminaCost)
  state.activity = { id, startedAt: abs, endsAt: abs + actionMinutes(tables, id), repeat }
  bump(state, `actions_${id}`)
  state.stats.actions += 1
  return { ok: true }
}

export function cancelActivity(state: Pick<GameState, 'activity'>): void {
  state.activity = null
}

function addLoot(state: GameState, tables: Tables, resources: Record<string, number>, materials: Record<string, number>): void {
  for (const [id, n] of Object.entries(resources)) {
    if (id in state.materials && !(id in state.resources)) state.materials[id] = round3((state.materials[id] ?? 0) + n)
    else gainResource(state, tables, id, n)
  }
  for (const [id, n] of Object.entries(materials)) state.materials[id] = round3((state.materials[id] ?? 0) + n)
}

/** 把一件新装备放进背包，并在传承档案里记一笔 */
function receiveGear(state: GameState, tables: Tables, gear: GearItem | null): string {
  if (!gear) return ''
  state.inventory.push(gear)
  return gearName(gear, tables)
}

// ---------------- 战斗 ----------------

export interface FightResult {
  result: BattleResult
  lines: string[]
  title: string
  detail: string
}

function weaponInfo(state: GameState, tables: Tables): { name: string; cls: string } {
  for (const slot of ['primary', 'secondary']) {
    const item = state.equipment[slot]
    if (!item) continue
    const cls = tables.gear.weaponClassById[item.baseId]
    if (cls) return { name: gearName(item, tables), cls }
  }
  return { name: '拳头', cls: 'unarmed' }
}

/**
 * 打一场。结果当场落到存档上：生命、装备磨损、创伤、任务进度。
 * 战败时按难度执行倒下规则；废土末世版会在这里删掉这一局。
 */
export function fight(state: GameState, tables: Tables, rng: Rng, enemy: EnemyDef, mode: ReportMode = 'battle', enemyName?: string): FightResult {
  const player = playerCombatant(state, tables)
  const cfg = tables.constants.combat
  const result = resolveBattle(player, enemy, cfg, rng)
  state.stats.battles += 1
  bump(state, `fought_${enemy.id}`)

  const weapon = weaponInfo(state, tables)
  const lines = buildBattleReport(result, tables, rng, enemy, { mode, weaponClass: weapon.cls, weaponName: weapon.name, enemyOverrideName: enemyName })
  const name = enemyName ?? enemy.name

  // 生命：装备加的那部分先扛，剩下的才扣到本人身上
  const health = state.attributes.health
  const healthBefore = health?.cur ?? 0
  if (health) {
    const gearPart = player.maxHp - healthBefore
    health.cur = clamp(result.playerHpLeft - gearPart, 0, health.cap)
  }
  wearEquipped(state, tables)

  let detail = ''
  if (result.outcome === 'win') {
    state.stats.wins += 1
    bump(state, `wins_${enemy.id}`)
    state.axisProgress['survival'] += tables.constants.axisProgress.survivalPerBattleWon
    const hurtRatio = player.maxHp > 0 ? result.playerHpLost / player.maxHp : 0
    if (hurtRatio > 0) applyInjury(state, tables, hurtRatio)
    applyExposure(state, tables, regionOf(tables, state.regionDepth), 'patrol')
  } else {
    applyInjury(state, tables, 1)
    if (result.outcome === 'lose') {
      const text = applyDefeat(state, tables)
      detail = text
    }
  }

  const title = `${name} · ${outcomeLabel(result.outcome, mode)}（${result.rounds} 回合）`
  addLog(state, 'battle', `${title}。剩余生命 ${Math.ceil(health?.cur ?? 0)}/${Math.ceil(health?.cap ?? 0)}。`, state.day)
  return { result, lines, title, detail }
}

/** 按倒下规则结算。返回给玩家看的一段话 */
export function applyDefeat(state: GameState, tables: Tables): string {
  const d = tables.constants.death
  const abs = absOf(state)
  const attrName = (id: string): string => tables.attributes.attributes.find((a) => a.id === id)?.name ?? id
  const take = (ids: string[], ratio: number, permanent: boolean): string =>
    ids
      .map((id) => {
        const pair = state.attributes[id]
        if (!pair) return ''
        // 上限损失有底线：累计不超过自然上限的 1 − capLossFloorRatio，免得越倒越弱、再也爬不起来
        const natural = pair.ceiling + (state.counters[`perm_${id}`] ?? 0)
        const floorRatio = permanent ? d.advanced.capLossFloorRatio : d.standard.capLossFloorRatio
        const room = Math.max(0, pair.cap - natural * floorRatio)
        const lost = damageCap(state.attributes, id, Math.min(natural * ratio, room))
        if (permanent && lost > 0) {
          pair.ceiling = Math.max(pair.cap, pair.ceiling - lost)
          bump(state, `perm_${id}`, lost)
        }
        return lost > 0 ? `${attrName(id)}上限 -${lost.toFixed(0)}` : ''
      })
      .filter((s) => s.length > 0)
      .join('，')

  let text: string
  if (state.mode === 'easy') {
    state.tempDropUntil = abs + d.easy.tempDropHours * MINUTES_PER_HOUR
    text = `你醒过来的时候天已经黑了。接下来的 ${d.easy.tempDropHours} 个游戏小时，你使不上全力。`
  } else if (state.mode === 'standard') {
    const lost = take(d.standard.attributes, d.standard.capLossRatio, false)
    text = `你在营地的毯子上醒了过来。${lost ? `${lost}。` : ''}对应的药剂能把它们修回来。`
  } else if (state.mode === 'advanced') {
    const lost = take(d.advanced.attributes, d.advanced.capLossRatio, true)
    state.debuffUntil = abs + d.advanced.debuffHours * MINUTES_PER_HOUR
    const cure = tables.recipes.consumables.find((c) => c.id === d.advanced.cureMedicine)?.name ?? d.advanced.cureMedicine
    text = `你在营地的毯子上醒了过来。${lost ? `${lost}，而且修不回来。` : ''}之后 ${d.advanced.debuffHours} 个游戏小时你会慢半拍，提前用${cure}可以解除。`
  } else {
    state.alive = false
    state.activity = null
    state.dungeonRun = null
    text = d.wasteland.message
  }
  const health = state.attributes.health
  if (state.alive && health) health.cur = Math.max(health.cur, health.cap * d.wakeUpHpRatio)
  bump(state, 'defeats')
  addLog(state, 'warning', text, state.day)
  return text
}

/** 巡逻：主动找上区域里的敌人。主线开头的遭遇由任务指定 */
function resolvePatrol(state: GameState, tables: Tables, rng: Rng): GameEvent[] {
  const quest = currentQuest(state, tables)
  const forced = quest?.objective.type === 'win_battle' ? quest.objective.enemy : undefined
  const depth = state.regionDepth
  let enemy = patrolEnemy(tables, depth, rng, forced)
  if (!enemy) return [{ type: 'note', kind: 'system', text: '你在附近转了一圈，什么都没碰上。' }]
  enemy = scaleEnemy(enemy, threatMultiplier(state, tables, depth))

  const fought = fight(state, tables, rng, enemy)
  const events: GameEvent[] = [{ type: 'battle', lines: fought.lines, outcome: fought.result.outcome, mode: 'battle', title: fought.title, enemyName: enemy.name, detail: fought.detail }]
  if (fought.result.outcome === 'win') {
    const loot = patrolLoot(state, tables, rng, enemy)
    gainResource(state, tables, 'caps', loot.caps)
    const gearText = receiveGear(state, tables, loot.gear)
    if (loot.mutation) state.mutationSamples.push(loot.mutation)
    const bits = [`瓶盖 +${loot.caps}`]
    if (gearText) bits.push(`捡到 ${gearText}`)
    if (loot.mutation) bits.push(`变异样本：${tables.mutations.list.find((m) => m.id === loot.mutation)?.name ?? ''}`)
    events.push({ type: 'note', kind: 'battle', text: `战利品：${bits.join('，')}。` })
  }
  return events
}

/** 副本里的下一场。打赢最后一场算通关；打输则被抬出副本 */
export function dungeonFight(state: GameState, tables: Tables, rng: Rng): { events: GameEvent[]; blocked: boolean } | null {
  const enemy = nextDungeonEnemy(state, tables)
  if (!enemy) return null
  const fought = fight(state, tables, rng, enemy)
  const events: GameEvent[] = [{ type: 'battle', lines: fought.lines, outcome: fought.result.outcome, mode: 'battle', title: fought.title, enemyName: enemy.name, detail: fought.detail }]
  if (fought.result.outcome === 'lose') {
    if (state.dungeonRun) {
      addLog(state, 'expedition', '你被人从里面拖了出来。那个地方还没有打扫干净。', state.day)
      state.dungeonRun = null
    }
    return { events, blocked: true }
  }
  if (fought.result.outcome === 'win' && state.dungeonRun) {
    state.dungeonRun.step += 1
    if (!nextDungeonEnemy(state, tables)) {
      const done = finishDungeon(state, tables, rng)
      if (done.gear) receiveGear(state, tables, done.gear)
      events.push({ type: 'note', kind: 'expedition', text: done.text })
      for (const q of checkQuests(state, tables)) events.push({ type: 'note', kind: 'quest', text: `任务完成：${q.title}` })
      if (state.ended) events.push({ type: 'ending' })
    }
  }
  return { events, blocked: true }
}

/**
 * 追讨战：离线期间被顺走的东西，可以打回来一部分。
 * 赢了按战力差距夺回一部分；输了照常执行倒下规则。
 */
export function recoveryBattle(state: GameState, tables: Tables, rng: Rng): GameEvent[] {
  const lost = state.pendingRecovery
  if (!lost) return []
  const depth = state.regionDepth
  const region = regionOf(tables, depth)
  const base = enemyOf(tables, region.enemies.find((id) => enemyOf(tables, id)?.class === 'raider') ?? region.enemies[0])
  state.pendingRecovery = null
  if (!base) return [{ type: 'note', kind: 'system', text: '你顺着脚印找过去，对方已经走远了。' }]
  const enemy = scaleEnemy(base, threatMultiplier(state, tables, depth))

  const before = playerPower(state, tables)
  const fought = fight(state, tables, rng, enemy, 'recovery', '劫掠者')
  const events: GameEvent[] = [{ type: 'battle', lines: fought.lines, outcome: fought.result.outcome, mode: 'recovery', title: fought.title, enemyName: '劫掠者', detail: fought.detail }]
  if (fought.result.outcome === 'lose') return events

  const cfg = tables.constants.offline
  const ratio = clamp(before / Math.max(1, enemy.power), 0, 1.5)
  const share = ratio <= 1 ? cfg.recoveryWinMinRatio : cfg.recoveryWinMinRatio + (cfg.recoveryWinMaxRatio - cfg.recoveryWinMinRatio) * ((ratio - 1) / 0.5)
  const back: string[] = []
  for (const [id, n] of Object.entries(lost)) {
    const got = n * clamp(share, cfg.recoveryWinMinRatio, cfg.recoveryWinMaxRatio)
    addLoot(state, tables, { [id]: got }, {})
    back.push(`${resourceName(tables, id)} ${got.toFixed(1)}`)
  }
  state.morale = clamp(state.morale + tables.constants.population.moraleDriftPerDay, 0, 100)
  events.push({ type: 'note', kind: 'battle', text: `你夺回了 ${back.join('、')}。` })
  return events
}

/** 进阶专属灾变：击破信号塔的中继器，解除它带来的威胁 */
export function signalTowerBattle(state: GameState, tables: Tables, rng: Rng): GameEvent[] {
  const cfg = tables.constants.disasters
  const enemyId = cfg.signalTowerEnemyByDepth[String(state.regionDepth)] ?? cfg.signalTowerEnemyByDepth['1']
  const base = enemyOf(tables, enemyId ?? '')
  if (!base || state.signalTowerUntil <= 0) return []
  const fought = fight(state, tables, rng, base, 'battle', `${base.name}（中继器）`)
  const events: GameEvent[] = [{ type: 'battle', lines: fought.lines, outcome: fought.result.outcome, mode: 'battle', title: fought.title, enemyName: base.name, detail: fought.detail }]
  if (fought.result.outcome === 'win') {
    state.signalTowerUntil = 0
    if (state.bigDisaster?.id === 'signal_tower') state.bigDisaster = null
    const reward = cfg.signalTowerDismantleReward
    for (const [id, n] of Object.entries(reward)) gainResource(state, tables, id, n)
    bump(state, 'signalTowersDismantled')
    const text = `信号塔不亮了。你从上面拆下来一些还能用的东西：${Object.entries(reward)
      .map(([id, n]) => `${resourceName(tables, id)} ${n}`)
      .join('、')}。`
    addLog(state, 'disaster', text, state.day)
    events.push({ type: 'note', kind: 'disaster', text })
  }
  return events
}

/** 标准专属灾变「补给车队失联」的选择：派人去找（花补给，可能失败），或者认了 */
export function resolveConvoy(state: GameState, tables: Tables, rng: Rng, rescue: boolean): string {
  const cfg = tables.constants.disasters.convoy
  state.pendingEvent = null
  if (!rescue) {
    state.morale = clamp(state.morale + cfg.moraleAbandon, 0, 100)
    return '你把这件事记在了账上，然后去干别的了。大家都没说话。'
  }
  for (const [id, n] of Object.entries(cfg.rescueCost)) state.resources[id] = Math.max(0, (state.resources[id] ?? 0) - n)
  if (rng.chance(cfg.successChance)) {
    gainResource(state, tables, 'fuel', cfg.rewardFuel)
    gainResource(state, tables, 'caps', cfg.rewardCaps)
    state.morale = clamp(state.morale + cfg.moraleSuccess, 0, 100)
    return `车队找到了。司机说他只是睡过头。你带回了燃料 ${cfg.rewardFuel} 和 ${cfg.rewardCaps} 个瓶盖。`
  }
  state.morale = clamp(state.morale + cfg.moraleFail, 0, 100)
  changeSanity(state, tables, -tables.constants.survival.sanityPerDisaster / 2)
  return '派去的人空手回来了。车队只剩下车辙，车辙的尽头什么都没有。'
}

// ---------------- 行动结算 ----------------

function restart(state: GameState, tables: Tables, id: string, repeat: boolean): void {
  state.activity = null
  if (state.ended || !state.alive || state.dungeonRun) return
  const stamina = state.attributes.stamina
  const def = actionOf(tables, id)
  if (!stamina || !def) return
  if (stamina.cur >= def.staminaCost) {
    startAction(state, tables, id, repeat)
    return
  }
  // 体力跟不上：自动改为休整，缓过来之后接着做原来那件事
  state.activity = { id: 'rest', startedAt: absOf(state), endsAt: absOf(state) + actionMinutes(tables, 'rest'), repeat: false, resumeId: repeat ? id : undefined }
}

function resolveActivity(state: GameState, tables: Tables, rng: Rng): { events: GameEvent[]; blocking: boolean } {
  const act = state.activity
  if (!act) return { events: [], blocking: false }
  const def = actionOf(tables, act.id)
  if (!def) {
    state.activity = null
    return { events: [], blocking: false }
  }
  const events: GameEvent[] = []
  let blocking = false

  if (act.id === 'patrol') {
    const result = resolvePatrol(state, tables, rng)
    events.push(...result)
    blocking = true
    for (const q of checkQuests(state, tables)) events.push({ type: 'note', kind: 'quest', text: `任务完成：${q.title}` })
    if (state.ended) events.push({ type: 'ending' })
  } else if (act.id === 'scavenge') {
    const loot = scavengeLoot(state, tables, rng)
    addLoot(state, tables, loot.resources, loot.materials)
    state.resources['caps'] = round3((state.resources['caps'] ?? 0) + loot.caps)
    const gearText = receiveGear(state, tables, loot.gear)
    const bits = Object.entries(loot.resources)
      .filter(([, n]) => n >= 0.05)
      .map(([id, n]) => `${resourceName(tables, id)} +${n.toFixed(1)}`)
    for (const [id, n] of Object.entries(loot.materials)) bits.push(`${resourceName(tables, id)} +${n}`)
    if (loot.caps > 0) bits.push(`瓶盖 +${loot.caps}`)
    if (gearText) bits.push(`捡到 ${gearText}`)
    const text = bits.length > 0 ? `你翻了半天，拿到：${bits.join('，')}。` : '你翻了半天，只翻到一堆别人不要的东西。'
    events.push({ type: 'note', kind: 'economy', text })
    addLog(state, 'economy', text, state.day)
  } else if (act.id === 'rest') {
    const health = state.attributes.health
    const stamina = state.attributes.stamina
    if (health) health.cur = clamp(health.cur + health.cap * (def.healthGainRatio ?? 0), 0, health.cap)
    if (stamina) stamina.cur = clamp(stamina.cur + (def.staminaGain ?? 0), 0, stamina.cap)
    if (def.sanityGain) changeSanity(state, tables, def.sanityGain)
    if (def.traumaRelief) state.trauma = clamp(state.trauma - def.traumaRelief, 0, 100)
    if (def.infectionRelief) state.infection = clamp(state.infection - def.infectionRelief, 0, 100)
    bump(state, 'rests')
    events.push({ type: 'note', kind: 'system', text: pickRest(tables, rng) })
    for (const q of checkQuests(state, tables)) events.push({ type: 'note', kind: 'quest', text: `任务完成：${q.title}` })
  } else if (act.id === 'listen') {
    const result = listen(state, tables, rng, def.sanityGain ?? 0)
    events.push({ type: 'note', kind: 'radio', text: `${result.text}${result.intel > 0 ? '（情报 +1）' : ''}` })
    addLog(state, 'radio', result.text, state.day)
    for (const q of checkQuests(state, tables)) events.push({ type: 'note', kind: 'quest', text: `任务完成：${q.title}` })
  }

  const resume = act.resumeId
  if (resume) restart(state, tables, resume, true)
  else if (act.repeat) restart(state, tables, act.id, true)
  else state.activity = null
  return { events, blocking }
}

function pickRest(tables: Tables, rng: Rng): string {
  const lines = tables.actions.restLines
  return lines.length > 0 ? lines[rng.int(0, lines.length)] : '你歇了一会儿。'
}

// ---------------- 推进时间 ----------------

function notesToEvents(notes: Note[]): GameEvent[] {
  return notes.map((n) => ({ type: 'note', kind: n.kind, text: n.text }) as GameEvent)
}

/**
 * 让游戏时间前进 gameMinutes 分钟（可以带小数）。
 * 遇到战斗、倒下、结局这类需要玩家看过的事情时立刻停下，把剩下的时间留在 leftover 里。
 */
export function advance(state: GameState, tables: Tables, gameMinutes: number, rng: Rng, yieldFactor = 1): AdvanceResult {
  const events: GameEvent[] = []
  let remaining = Math.max(0, gameMinutes) + (state.counters['carryMin'] ?? 0)
  state.counters['carryMin'] = 0
  const stop = (blocked: boolean): AdvanceResult => {
    state.counters['carryMin'] = blocked ? remaining : Math.min(remaining, 0.999)
    return { events, leftover: blocked ? remaining : 0, blocked }
  }

  let dayProduced: Record<string, number> = {}
  let hourFed = true
  let hourWatered = true

  for (let guard = 0; guard < 1_000_000; guard++) {
    if (!state.alive || state.ended) return stop(false)

    // ---- 到点的行动与远征 ----
    if (state.activity && state.activity.endsAt <= absOf(state)) {
      const r = resolveActivity(state, tables, rng)
      events.push(...r.events)
      if (!state.alive) {
        events.push({ type: 'death', text: tables.constants.death.wasteland.message })
        return stop(true)
      }
      if (r.blocking || state.ended) {
        if (state.ended) events.push({ type: 'ending' })
        return stop(true)
      }
      continue
    }
    if (state.expedition && state.expedition.returnAt <= absOf(state)) {
      const outcome = resolveExpedition(state, tables, rng)
      if (outcome.ok) events.push({ type: 'note', kind: 'expedition', text: outcome.text })
      continue
    }
    if (remaining < 1) break

    // ---- 走一段 ----
    const abs = absOf(state)
    let step = Math.min(Math.floor(remaining), MINUTES_PER_HOUR - (state.minute % MINUTES_PER_HOUR), MINUTES_PER_DAY - state.minute)
    if (state.activity) step = Math.min(step, state.activity.endsAt - abs)
    if (state.expedition) step = Math.min(step, state.expedition.returnAt - abs)
    if (step <= 0) step = Math.min(Math.floor(remaining), 1)

    const rates = applyRates(state, tables, step / MINUTES_PER_DAY, yieldFactor)
    for (const [id, v] of Object.entries(rates.produced)) dayProduced[id] = (dayProduced[id] ?? 0) + v
    hourFed = hourFed && rates.fed
    hourWatered = hourWatered && rates.watered
    state.minute += step
    remaining -= step

    // ---- 整点：五条卡点 ----
    if (state.minute % MINUTES_PER_HOUR === 0) {
      applyHourly(state, tables, hourFed, hourWatered)
      hourFed = true
      hourWatered = true
      for (const cond of dangerousConditions(state, tables)) {
        if (state.counters[`warn_${cond.id}`] === state.day) continue
        state.counters[`warn_${cond.id}`] = state.day
        state.stats.warnings += 1
        events.push({ type: 'note', kind: 'warning', text: `${cond.name}到了${cond.level === 'danger' ? '危险' : '警示'}线（${cond.value.toFixed(0)}/100）。${cond.level === 'danger' ? tables.constants.survival.thresholds[cond.id].dangerTip : tables.constants.survival.thresholds[cond.id].warnTip}` })
      }
      // 生命力耗尽：按难度执行倒下规则
      if (state.attributes.health.cur <= 0) {
        const text = applyDefeat(state, tables)
        if (!state.alive) {
          events.push({ type: 'death', text })
          return stop(true)
        }
        events.push({ type: 'defeat', text })
        return stop(true)
      }
    }

    // ---- 换日 ----
    if (state.minute >= MINUTES_PER_DAY) {
      state.minute = 0
      const day = dailyEvents(state, tables, state.mode, rng, false, { producedToday: dayProduced })
      dayProduced = {}
      events.push(...notesToEvents(day.notes))
      if (day.stageUp > 0) {
        const line = stageUpLine(state, tables, rng)
        if (line) events.push({ type: 'note', kind: 'radio', text: line })
        events.push({ type: 'stageUp', stage: day.stageUp, line: '' })
      }
    }
  }
  return stop(false)
}

// ---------------- 离线结算 ----------------

export interface OfflineReport {
  requestedHours: number
  cappedHours: number
  /** 离线期间按折算后的收益系数，折合成了多少个「满额小时」 */
  effectiveHours: number
  lossRate: number
  lost: Record<string, number>
  events: GameEvent[]
  summary: string
}

/** 无线电台把离线结算的上限从 8 小时往上抬 */
export function offlineCapHours(state: GameState, tables: Tables): number {
  const cfg = tables.constants.offline
  const perLevel = tables.facilities.facilities.find((f) => f.id === 'radio')?.effect.perLevel ?? 0
  const plan = planPower(tables, state.facilityLevels, state.resources['fuel'] ?? 0, 1)
  const radioOn = plan.ratio['radio'] ?? 0
  return Math.min(cfg.maxCapHours, cfg.baseCapHours + (state.facilityLevels['radio'] ?? 0) * perLevel * radioOn)
}

/**
 * 离线结算：玩家离开了一段时间，回来时把这段时间补算完。
 * 直接用 advance 把这段时间走一遍，所以离线和在线的规则完全一样；
 * 区别只有两点：离线期间的产出按离开时长打折，以及会被顺走一部分产出（可以追讨）。
 */
export function settleOffline(state: GameState, tables: Tables, rng: Rng, realHours: number): OfflineReport {
  const cfg = tables.constants.offline
  const capHours = offlineCapHours(state, tables)
  const cappedHours = clamp(realHours, 0, capHours)
  const events: GameEvent[] = []

  // 离开时手里正在做的事不接着做，回来重新安排
  const resumeId = state.activity?.repeat ? state.activity.id : null
  state.activity = null

  const produced: Record<string, number> = {}
  let effectiveHours = 0
  const totalMinutes = cappedHours * tables.constants.time.realHoursPerGameDay * MINUTES_PER_DAY
  for (let done = 0; done < totalMinutes && state.alive && !state.ended; done += MINUTES_PER_HOUR) {
    const elapsedHours = (done + MINUTES_PER_HOUR) / (tables.constants.time.realHoursPerGameDay * MINUTES_PER_DAY)
    const factor = gainFactor(elapsedHours, capHours, cfg)
    effectiveHours += factor * (MINUTES_PER_HOUR / (tables.constants.time.realHoursPerGameDay * MINUTES_PER_DAY))
    const before: Record<string, number> = { ...state.resources }
    const result = advance(state, tables, Math.min(MINUTES_PER_HOUR, totalMinutes - done), rng, factor)
    events.push(...result.events)
    for (const id of Object.keys(state.resources)) {
      const delta = state.resources[id] - (before[id] ?? 0)
      if (delta > 0) produced[id] = (produced[id] ?? 0) + delta
    }
  }
  checkQuests(state, tables)

  // 被顺走的只会是离线期间新产出的东西，不会动离开前就有的库存
  const rate = lossRate(defenseMitigation(tables, state.facilityLevels), cfg)
  const lost: Record<string, number> = {}
  let lostTotal = 0
  for (const [id, n] of Object.entries(produced)) {
    const amount = Math.min(n * rate, state.resources[id] ?? 0)
    if (amount < 0.5) continue
    lost[id] = amount
    lostTotal += amount
  }
  if (lostTotal >= 1) {
    for (const [id, amount] of Object.entries(lost)) state.resources[id] = round3((state.resources[id] ?? 0) - amount)
    state.pendingRecovery = lost
  } else {
    state.pendingRecovery = null
  }

  const days = Math.floor(cappedHours / tables.constants.time.realHoursPerGameDay)
  const lostText = Object.entries(lost)
    .map(([id, n]) => `${resourceName(tables, id)} ${n.toFixed(1)}`)
    .join('、')
  const summary =
    cappedHours <= 0
      ? '你离开了，但什么都没发生。'
      : `你离开了 ${cappedHours.toFixed(1)} 小时，营地自己过了 ${days} 天。${lostText ? `回来一清点，少了 ${lostText}。` : '东西一样没少。'}`
  addLog(state, 'system', summary, state.day)

  if (resumeId && state.alive && !state.ended) {
    const started = startAction(state, tables, resumeId, true)
    if (!started.ok) cancelActivity(state)
  }
  return { requestedHours: realHours, cappedHours, effectiveHours, lossRate: rate, lost, events, summary }
}

// ---------------- 结局之后 ----------------

/** 新周目：从头开始，传承档案由调用方保留 */
export function newGamePlus(tables: Tables, mode: GameState['mode'], seed: number): GameState {
  return createNewGame(tables, mode, seed)
}

/** 继续生活：留在废土上，不再有主线 */
export function enterFreeMode(state: Pick<GameState, 'freeMode' | 'ended'>): void {
  state.freeMode = true
  state.ended = false
}

/** 撤退按钮：带着已经拿到的东西离开副本 */
export function leaveDungeon(state: GameState, tables: Tables): void {
  retreatFromDungeon(state, tables)
  checkQuests(state, tables)
}

export { statusMultiplier }
