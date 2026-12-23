/**
 * 游戏状态仓库（Pinia）：核心引擎与界面之间的唯一桥梁。
 *
 * 职责：
 *   - 持有 GameState 与随机数发生器，按现实时间推进游戏时间（1 现实小时 = 1 游戏日）
 *   - 把引擎产生的事件分发到日志流 / 战报弹窗 / 离线报告 / 结局画面
 *   - 暴露给五个页面的全部操作（行动、制作、装备、副本、交易、治疗……）
 *   - 存档：自动保存、手动导出导入、离线结算、传承档案
 *
 * 界面组件不直接 import 任何 core 模块，都从这里拿。
 */

import { defineStore } from 'pinia'
import { reactive, ref, computed } from 'vue'

import constantsJson from '../../assets/data/constants.json'
import resourcesJson from '../../assets/data/resources.json'
import facilitiesJson from '../../assets/data/facilities.json'
import axesJson from '../../assets/data/axes.json'
import lootJson from '../../assets/data/loot.json'
import attributesJson from '../../assets/data/attributes.json'
import itemsJson from '../../assets/data/items.json'
import disastersJson from '../../assets/data/disasters.json'
import actionsJson from '../../assets/data/actions.json'
import gearJson from '../../assets/data/gear.json'
import mutationsJson from '../../assets/data/mutations.json'
import enemiesJson from '../../assets/data/enemies.json'
import regionsJson from '../../assets/data/regions.json'
import survivorsJson from '../../assets/data/survivors.json'
import recipesJson from '../../assets/data/recipes.json'
import questsJson from '../../assets/data/quests.json'
import radioJson from '../../assets/data/radio.json'
import achievementsJson from '../../assets/data/achievements.json'

import { assembleTables } from '../core/data/loader.ts'
import { assertTablesValid } from '../core/data/validate.ts'
import type { DifficultyId, GameState } from '../core/types.ts'
import { createRng } from '../core/rng.ts'
import type { Rng } from '../core/rng.ts'
import { createNewGame } from '../core/game/state.ts'
import {
  advance,
  cancelActivity,
  dungeonFight,
  enterFreeMode,
  leaveDungeon,
  recoveryBattle,
  resolveConvoy,
  settleOffline,
  signalTowerBattle,
  startAction,
  canStartAction,
} from '../core/game/engine.ts'
import type { GameEvent, OfflineReport } from '../core/game/engine.ts'
import * as ops from '../core/game/actions.ts'
import { startQuest, questView, checkQuests } from '../core/quests/quests.ts'
import {
  canEnter,
  dungeonUnlocked,
  nextDungeonEnemy,
  dungeonProgress,
  setRegion,
  unlockedDepth,
  regionOf,
  regionStateOf,
  threatMultiplier,
} from '../core/explore/expedition.ts'
import { acceptCandidate, declineCandidate, displayName, jobName } from '../core/base/survivors.ts'
import { canSendExpedition, sendExpedition as sendExpeditionCore } from '../core/explore/expedition.ts'
import { trade as tradeCore } from '../core/economy/trade.ts'
import { tryUpgrade, upgradeMissing } from '../core/economy/production.ts'
import { conditionViews, statusMultiplier } from '../core/survival/conditions.ts'
import { playerPower, powerBreakdown, tacticOf } from '../core/combat/stats.ts'
import { snapshotAll } from '../core/progression/axes.ts'
import { serialize, deserialize } from '../core/save/save.ts'
import { emptyArchive, observe, recordRunEnd } from '../core/save/archive.ts'
import type { Archive } from '../core/types.ts'
import { MINUTES_PER_DAY, clamp } from '../core/util.ts'
import { ARCHIVE_KEY, SAVE_KEY, SETTINGS_KEY, readStored, writeStored, removeStored } from './storage.ts'
import { beep, blipBad, blipGood, dayChime, fanfare, primeAudio, powerDown, setSoundEnabled } from './audio.ts'

const { tables } = assembleTables({
  constants: constantsJson,
  resources: resourcesJson,
  facilities: facilitiesJson,
  axes: axesJson,
  loot: lootJson,
  attributes: attributesJson,
  items: itemsJson,
  disasters: disastersJson,
  actions: actionsJson,
  gear: gearJson,
  mutations: mutationsJson,
  enemies: enemiesJson,
  regions: regionsJson,
  survivors: survivorsJson,
  recipes: recipesJson,
  quests: questsJson,
  radio: radioJson,
  achievements: achievementsJson,
} as unknown as Record<string, unknown>)
assertTablesValid(tables)

/** 现实毫秒 → 游戏分钟 */
const MS_PER_GAME_MINUTE = (tables.constants.time.realHoursPerGameDay * 3600 * 1000) / MINUTES_PER_DAY

export interface FeedItem {
  id: number
  day: number
  kind: GameState['log'][number]['kind']
  text: string
}

export interface BattleModal {
  title: string
  lines: string[]
  outcome: string
  detail: string
  shown: number
  done: boolean
}

export interface Settings {
  scanlines: boolean
  sound: boolean
  motion: boolean
}

let rng: Rng = createRng(1)
let feedSeq = 0

export const useGameStore = defineStore('game', () => {
  // ---------------- 基础状态 ----------------
  const state = ref<GameState | null>(null)
  const screen = ref<'title' | 'intro' | 'game' | 'ending' | 'gameover'>('title')
  const feed = ref<FeedItem[]>([])
  const battle = ref<BattleModal | null>(null)
  const offlineReport = ref<OfflineReport | null>(null)
  const settings = reactive<Settings>({ scanlines: true, sound: true, motion: true })
  const archive = ref<Archive>(emptyArchive())
  const newAchievements = ref<string[]>([])
  const pendingNotices = ref<{ id: number; text: string; kind: 'candidate' | 'convoy' | 'signal' }[]>([])

  let lastTick = performance.now()
  let running = false

  // ---------------- 时间 ----------------
  const clock = computed(() => {
    if (!state.value) return { day: 1, time: '06:00', phase: '清晨' }
    const s = state.value
    const hour = Math.floor(s.minute / 60)
    const minute = Math.floor(s.minute % 60)
    const phase = hour < 6 ? '深夜' : hour < 12 ? '清晨' : hour < 18 ? '白天' : '夜晚'
    return { day: s.day, time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`, phase }
  })

  // ---------------- 派生视图 ----------------
  const quest = computed(() => (state.value ? questView(state.value, tables) : null))
  const conditions = computed(() => (state.value ? conditionViews(state.value, tables) : null))
  const power = computed(() => (state.value ? Math.floor(playerPower(state.value, tables)) : 0))
  const powerDetail = computed(() => (state.value ? powerBreakdown(state.value, tables) : null))
  const statusMult = computed(() => (state.value ? statusMultiplier(state.value, tables) : 1))
  const axes = computed(() => (state.value ? snapshotAll(tables.axes, state.value.axisProgress) : []))
  const activity = computed(() => {
    const s = state.value
    if (!s || !s.activity) return null
    const def = tables.actions.actions.find((a) => a.id === s.activity!.id)
    const left = Math.max(0, s.activity.endsAt - (s.day * MINUTES_PER_DAY + s.minute))
    return { id: s.activity.id, name: def?.name ?? s.activity.id, minutesLeft: left }
  })
  const region = computed(() => {
    const s = state.value
    if (!s) return null
    const r = regionOf(tables, s.regionDepth)
    const rs = regionStateOf(s, tables, s.regionDepth)
    return { depth: r.depth, name: r.name, state: rs.name, threat: threatMultiplier(s, tables, r.depth) }
  })
  const dungeonInfo = computed(() => {
    const s = state.value
    if (!s) return null
    if (!s.dungeonRun) return null
    const enemy = nextDungeonEnemy(s, tables)
    const prog = dungeonProgress(s, tables)
    const d = tables.quests.dungeons.find((x) => x.id === s.dungeonRun!.id)
    return { name: d?.name ?? '', step: prog.step, total: prog.total, enemyName: enemy?.name ?? '', enemyPower: enemy ? Math.round(enemy.power * threatMultiplier(s, tables, regionOf(tables, s.regionDepth).depth)) : 0, finished: enemy === null }
  })
  const candidate = computed(() => {
    const s = state.value
    if (!s || !s.candidate) return null
    return { name: displayName(s.candidate), job: jobName(s.candidate, tables), cost: tables.constants.population.recruitCostCaps, caps: Math.floor(s.resources['caps'] ?? 0) }
  })
  const convoyEvent = computed(() => (state.value?.pendingEvent?.id === 'convoy_lost' ? tables.disasters.exclusive.standard : null))

  const canAffordConvoy = computed(() => {
    const s = state.value
    if (!s) return false
    const cost = tables.constants.disasters.convoy.rescueCost
    return Object.entries(cost).every(([id, n]) => (s.resources[id] ?? 0) >= n)
  })

  // ---------------- 工具 ----------------
  function pushFeed(kind: FeedItem['kind'], text: string, day: number): void {
    feed.value.unshift({ id: (feedSeq += 1), day, kind, text })
    if (feed.value.length > 120) feed.value.pop()
  }

  function handleEvents(events: GameEvent[]): void {
    const s = state.value
    if (!s) return
    for (const ev of events) {
      if (ev.type === 'note') {
        pushFeed(ev.kind, ev.text, s.day)
        if (ev.kind === 'disaster' || ev.kind === 'warning') blipBad()
        else blipGood()
      } else if (ev.type === 'battle') {
        battle.value = { title: ev.title, lines: ev.lines, outcome: ev.outcome, detail: ev.detail, shown: 1, done: ev.lines.length <= 1 }
        if (ev.outcome === 'win') fanfare()
        else if (ev.outcome === 'lose') powerDown()
      } else if (ev.type === 'defeat') {
        pushFeed('warning', ev.text, s.day)
        powerDown()
      } else if (ev.type === 'death') {
        pushFeed('warning', ev.text, s.day)
        gameOver()
      } else if (ev.type === 'ending') {
        showEnding()
      } else if (ev.type === 'stageUp') {
        pushFeed('system', `你成长到了第 ${ev.stage} 阶段。`, s.day)
        dayChime()
      }
    }
  }

  // ---------------- 游戏循环 ----------------
  function tick(): void {
    const s = state.value
    if (!s || !running || screen.value !== 'game') {
      lastTick = performance.now()
      return
    }
    if (battle.value && !battle.value.done) {
      // 战报没放完，时间停住
      lastTick = performance.now()
      return
    }
    const now = performance.now()
    const elapsed = now - lastTick
    lastTick = now
    const gameMinutes = elapsed / MS_PER_GAME_MINUTE
    if (gameMinutes <= 0) return

    const beforeDay = s.day
    const result = advance(s, tables, gameMinutes, rng)
    s.rngState = rng.getState()
    handleEvents(result.events)
    if (beforeDay !== s.day) dayChime()
    if (s.pendingEvent?.id === 'convoy_lost' && !pendingNotices.value.some((n) => n.kind === 'convoy')) {
      pendingNotices.value.push({ id: (feedSeq += 1), text: '前哨广播在等你对失联车队表态。', kind: 'convoy' })
    }
    if (s.candidate && !pendingNotices.value.some((n) => n.kind === 'candidate')) {
      pendingNotices.value.push({ id: (feedSeq += 1), text: `有人想留下来：${displayName(s.candidate)}。`, kind: 'candidate' })
    }
  }

  function startLoop(): void {
    if (running) return
    running = true
    lastTick = performance.now()
    window.setInterval(tick, 250)
    window.setInterval(() => save(), 30_000)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) save()
      else lastTick = performance.now()
    })
    window.addEventListener('beforeunload', () => save())
  }

  // ---------------- 存档 ----------------
  function save(): void {
    const s = state.value
    if (!s || !s.alive) return
    s.savedAt = Date.now()
    const unlocked = observe(archive.value, s, tables)
    if (unlocked.length > 0) {
      newAchievements.value.push(...unlocked)
      for (const name of unlocked) pushFeed('system', `成就解锁：${name}。`, s.day)
    }
    writeStored(SAVE_KEY, serialize(s))
    writeStored(ARCHIVE_KEY, serialize(archive.value as unknown as GameState))
  }

  function loadSave(): boolean {
    const text = readStored(SAVE_KEY)
    if (!text) return false
    const result = deserialize(text)
    if (!result.ok || !result.state) {
      removeStored(SAVE_KEY)
      return false
    }
    state.value = result.state
    rng = createRng(result.state.seed)
    rng.setState(result.state.rngState)
    const archiveText = readStored(ARCHIVE_KEY)
    if (archiveText) {
      try {
        archive.value = JSON.parse(archiveText) as Archive
      } catch {
        archive.value = emptyArchive()
      }
    }
    return true
  }

  function loadSettings(): void {
    const text = readStored(SETTINGS_KEY)
    if (!text) return
    try {
      const parsed = JSON.parse(text) as Partial<Settings>
      if (typeof parsed.scanlines === 'boolean') settings.scanlines = parsed.scanlines
      if (typeof parsed.sound === 'boolean') settings.sound = parsed.sound
      if (typeof parsed.motion === 'boolean') settings.motion = parsed.motion
    } catch {
      // 设置坏了就用默认值
    }
    setSoundEnabled(settings.sound)
  }

  function persistSettings(): void {
    writeStored(SETTINGS_KEY, JSON.stringify(settings))
    setSoundEnabled(settings.sound)
  }

  // ---------------- 开局 / 结束 ----------------
  function newGame(mode: DifficultyId, seed = Date.now() % 2147483647): void {
    primeAudio()
    const fresh = createNewGame(tables, mode, seed)
    state.value = fresh
    rng = createRng(seed)
    fresh.rngState = rng.getState()
    startQuest(fresh, tables, 0)
    feed.value = []
    pushFeed('system', `第 1 天。近郊。你蹲在一间废车棚里，外面有动静。`, 1)
    screen.value = 'intro'
    startLoop()
    save()
  }

  function continueGame(): boolean {
    primeAudio()
    if (!loadSave()) return false
    screen.value = 'game'
    startLoop()
    const s = state.value!
    const absenceMinutes = s.savedAt > 0 ? (Date.now() - s.savedAt) / 60_000 : 0
    if (absenceMinutes >= tables.constants.time.offlineThresholdMinutes) {
      settle(absenceMinutes / 60)
    } else if (absenceMinutes > 0.5) {
      // 短暂离开：当作在线补算，不结算损失
      const result = advance(s, tables, absenceMinutes * 60_000 / MS_PER_GAME_MINUTE, rng)
      s.rngState = rng.getState()
      handleEvents(result.events)
    }
    return true
  }

  function settle(realHours: number): void {
    const s = state.value
    if (!s) return
    const report = settleOffline(s, tables, rng, realHours)
    s.rngState = rng.getState()
    offlineReport.value = report
    for (const ev of report.events) handleEvents([ev])
    pushFeed('system', report.summary, s.day)
    save()
  }

  function showEnding(): void {
    const s = state.value
    if (!s) return
    recordRunEnd(archive.value, s)
    save()
    screen.value = 'ending'
  }

  function gameOver(): void {
    const s = state.value
    if (!s) return
    recordRunEnd(archive.value, s)
    if (s.mode === 'wasteland') {
      removeStored(SAVE_KEY)
      writeStored(ARCHIVE_KEY, serialize(archive.value as unknown as GameState))
    } else {
      save()
    }
    screen.value = 'gameover'
    running = false
  }

  function chooseNewGamePlus(): void {
    const s = state.value
    if (!s) return
    newGame(s.mode)
  }

  function chooseFreeMode(): void {
    const s = state.value
    if (!s) return
    enterFreeMode(s)
    pushFeed('system', '你留在了废土上。这里已经是你的家了。', s.day)
    screen.value = 'game'
  }

  function backToTitle(): void {
    save()
    running = false
    screen.value = 'title'
  }

  // ---------------- 战报 ----------------
  function revealNextLine(): void {
    const b = battle.value
    if (!b) return
    if (b.shown < b.lines.length) b.shown += 1
    if (b.shown >= b.lines.length) b.done = true
    tickLineSound()
  }

  function tickLineSound(): void {
    // 循环里 import 会绕远，直接用动态注册的音效
    beep()
  }

  function skipBattle(): void {
    const b = battle.value
    if (!b) return
    b.shown = b.lines.length
    b.done = true
  }

  function closeBattle(): void {
    battle.value = null
  }

  // ---------------- 玩家操作（全部薄封装，失败原因原样带给界面） ----------------
  function act(id: string, repeat: boolean): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false, reason: '还没有开始游戏' }
    const check = canStartAction(s, tables, id)
    if (!check.ok) return check
    const result = startAction(s, tables, id, repeat)
    if (result.ok) beep()
    return result
  }

  function stopActivity(): void {
    const s = state.value
    if (!s) return
    cancelActivity(s)
  }

  function moveTo(depth: number): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const check = canEnter(s, tables, depth)
    if (!check.ok) return check
    setRegion(s, tables, depth)
    pushFeed('expedition', `你把工作区域换到了${regionOf(tables, depth).name}。`, s.day)
    beep()
    return { ok: true }
  }

  function enterDungeon(id: string): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const check = dungeonUnlocked(s, tables, id)
    if (!check.ok) return check
    ops.startDungeonPublic(s, tables, id)
    pushFeed('expedition', `你走进了${tables.quests.dungeons.find((d) => d.id === id)?.name ?? ''}。`, s.day)
    beep()
    return { ok: true }
  }

  function fightDungeonStep(): void {
    const s = state.value
    if (!s || !s.dungeonRun || battle.value) return
    const result = dungeonFight(s, tables, rng)
    s.rngState = rng.getState()
    if (result) handleEvents(result.events)
    checkQuestsFlow()
  }

  function retreatDungeon(): void {
    const s = state.value
    if (!s) return
    leaveDungeon(s, tables)
    beep()
  }

  function checkQuestsFlow(): void {
    const s = state.value
    if (!s) return
    const done = checkQuests(s, tables)
    for (const q of done) pushFeed('quest', `任务完成：${q.title}。`, s.day)
    if (done.length > 0) blipGood()
    if (s.ended) showEnding()
  }

  function pursueRecovery(): void {
    const s = state.value
    if (!s || !s.pendingRecovery || battle.value) return
    const events = recoveryBattle(s, tables, rng)
    s.rngState = rng.getState()
    handleEvents(events)
    if (offlineReport.value) offlineReport.value = null
  }

  function dismissOffline(): void {
    offlineReport.value = null
  }

  function dismantleSignalTower(): void {
    const s = state.value
    if (!s || s.signalTowerUntil <= 0 || battle.value) return
    const events = signalTowerBattle(s, tables, rng)
    s.rngState = rng.getState()
    handleEvents(events)
  }

  function answerConvoy(rescue: boolean): void {
    const s = state.value
    if (!s || !s.pendingEvent) return
    const text = resolveConvoy(s, tables, rng, rescue)
    s.rngState = rng.getState()
    pushFeed('disaster', text, s.day)
    pendingNotices.value = pendingNotices.value.filter((n) => n.kind !== 'convoy')
    beep()
  }

  function recruit(): void {
    const s = state.value
    if (!s) return
    if (acceptCandidate(s, tables)) {
      pushFeed('system', `${s.survivors.at(-1) ? displayName(s.survivors.at(-1)!) : '新人'}入伙了。`, s.day)
      blipGood()
      pendingNotices.value = pendingNotices.value.filter((n) => n.kind !== 'candidate')
    }
  }

  function turnAway(): void {
    const s = state.value
    if (!s) return
    declineCandidate(s)
    pushFeed('system', '那人朝你点了点头，走进风里去了。', s.day)
    pendingNotices.value = pendingNotices.value.filter((n) => n.kind !== 'candidate')
  }

  function setTactic(id: string): void {
    const s = state.value
    if (!s) return
    if (tables.constants.tactics.list.some((t) => t.id === id)) s.tactic = id
    beep()
  }

  function setStation(id: string): void {
    const s = state.value
    if (!s) return
    const station = tables.radio.stations.find((x) => x.id === id)
    if (!station) return
    const radioLv = s.facilityLevels['radio'] ?? 0
    if (radioLv < station.minRadioLevel) return
    s.radioStation = id
    beep()
  }

  function dismissNotice(id: number): void {
    pendingNotices.value = pendingNotices.value.filter((n) => n.id !== id)
  }

  function clearAchievements(): void {
    newAchievements.value = []
  }

  // ---------------- 需要随机数的操作（界面统一走这里，随机数状态随用随存） ----------------

  function afterOps(): void {
    const s = state.value
    if (!s) return
    s.rngState = rng.getState()
    checkQuestsFlow()
  }

  function craftItem(recipeId: string): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const result = ops.craft(s, tables, recipeId, rng)
    if (result.ok) blipGood()
    afterOps()
    return result
  }

  function equipById(itemId: string): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const result = ops.equipById(s, tables, itemId)
    if (result.ok) beep()
    afterOps()
    return result
  }

  function unequipSlot(slot: string): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const result = ops.unequipSlot(s, slot)
    if (result.ok) beep()
    afterOps()
    return result
  }

  function repairById(itemId: string): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const result = ops.repairById(s, tables, itemId)
    if (result.ok) blipGood()
    afterOps()
    return result
  }

  function dismantleById(itemId: string): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const result = ops.dismantleInto(s, tables, itemId)
    if (result.ok) beep()
    afterOps()
    return result
  }

  function installMutation(id: string): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const result = ops.install(s, tables, id)
    if (result.ok) blipGood()
    afterOps()
    return result
  }

  function useItem(id: string): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const result = ops.useItem(s, tables, id)
    afterOps()
    return result
  }

  function treat(kind: 'antibiotic' | 'radMedicine'): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const result = ops.treat(s, tables, kind)
    if (result.ok) blipGood()
    afterOps()
    return result
  }

  function research(): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const result = ops.researchReverseEngineering(s, tables)
    if (result.ok) blipGood()
    afterOps()
    return result
  }

  function sendExpedition(): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const check = canSendExpedition(s, tables)
    if (!check.ok) return check
    if (sendExpeditionCore(s, tables, rng)) beep()
    afterOps()
    return { ok: true }
  }

  function tradeUnits(id: string, qty: number, side: 'buy' | 'sell'): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const result = tradeCore(s, tables, id, qty, side)
    if (result.ok) beep()
    afterOps()
    return result
  }

  function upgradeFacility(id: string): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const ok = tryUpgrade(s, tables, id)
    if (ok) blipGood()
    afterOps()
    return ok ? { ok: true } : { ok: false, reason: upgradeMissing(s, tables, id) ?? '升不了' }
  }

  function canCraftCheck(recipeId: string): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    return ops.canCraft(s, tables, recipeId)
  }

  function canInstallCheck(id: string): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    return ops.canInstallPublic(s, id, tables)
  }

  function upgradeReason(id: string): string | null {
    const s = state.value
    if (!s) return null
    return upgradeMissing(s, tables, id)
  }

  function attachPart(itemId: string, partIndex: number): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const result = ops.attachFromBin(s, tables, itemId, partIndex)
    if (result.ok) beep()
    afterOps()
    return result
  }

  function detachPart(itemId: string, partId: string): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    const result = ops.detachToBin(s, itemId, partId)
    if (result.ok) beep()
    afterOps()
    return result
  }

  // ---------------- 导出 / 导入 ----------------
  function exportSave(): string {
    const s = state.value
    if (!s) return ''
    s.savedAt = Date.now()
    return serialize(s)
  }

  function importSave(text: string): { ok: boolean; reason?: string } {
    const result = deserialize(text.trim())
    if (!result.ok || !result.state) return result
    state.value = result.state
    rng = createRng(result.state.seed)
    rng.setState(result.state.rngState)
    feed.value = []
    for (const entry of [...result.state.log].reverse().slice(0, 40)) pushFeed(entry.kind, entry.text, entry.day)
    screen.value = 'game'
    startLoop()
    save()
    blipGood()
    return { ok: true }
  }

  function wipeSave(): void {
    removeStored(SAVE_KEY)
    state.value = null
    feed.value = []
    running = false
    screen.value = 'title'
  }

  function primeSound(): void {
    primeAudio()
  }

  function soundOn(): boolean {
    return settings.sound
  }

  function motionAllowed(): boolean {
    return settings.motion && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }

  // ---------------- 透传给页面的只读数据 ----------------
  function canStart(id: string): { ok: boolean; reason?: string } {
    const s = state.value
    if (!s) return { ok: false }
    return canStartAction(s, tables, id)
  }

  const currentTactic = computed(() => (state.value ? tacticOf(state.value.tactic, tables) : null))
  const unlockedDepths = computed(() => {
    const s = state.value
    if (!s) return [1]
    return Array.from({ length: 5 }, (_, i) => i + 1).filter((d) => d === 1 || canEnter(s, tables, d).ok)
  })

  const deepestUnlocked = computed(() => {
    const s = state.value
    return s ? unlockedDepth(s, tables) : 1
  })

  const hasSave = computed(() => !!readStored(SAVE_KEY))

  loadSettings()

  return {
    tables,
    state,
    screen,
    feed,
    battle,
    offlineReport,
    settings,
    archive,
    newAchievements,
    pendingNotices,
    clock,
    quest,
    conditions,
    power,
    powerDetail,
    statusMult,
    axes,
    activity,
    region,
    dungeonInfo,
    candidate,
    convoyEvent,
    canAffordConvoy,
    currentTactic,
    unlockedDepths,
    deepestUnlocked,
    hasSave,
    newGame,
    continueGame,
    backToTitle,
    chooseNewGamePlus,
    chooseFreeMode,
    tick,
    revealNextLine,
    skipBattle,
    closeBattle,
    act,
    stopActivity,
    moveTo,
    enterDungeon,
    fightDungeonStep,
    retreatDungeon,
    pursueRecovery,
    dismissOffline,
    dismantleSignalTower,
    answerConvoy,
    recruit,
    turnAway,
    setTactic,
    setStation,
    dismissNotice,
    clearAchievements,
    persistSettings,
    craftItem,
    equipById,
    unequipSlot,
    repairById,
    dismantleById,
    installMutation,
    useItem,
    treat,
    research,
    sendExpedition,
    tradeUnits,
    upgradeFacility,
    canCraftCheck,
    canInstallCheck,
    upgradeReason,
    attachPart,
    detachPart,
    exportSave,
    importSave,
    wipeSave,
    primeSound,
    soundOn,
    motionAllowed,
    canStart,
    save,
    clamp,
    ops,
  }
})
