<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useGameStore } from './ui/gameStore.ts'
import './ui/crt.css'
import OverviewPage from './ui/pages/OverviewPage.vue'
import CharacterPage from './ui/pages/CharacterPage.vue'
import BasePage from './ui/pages/BasePage.vue'
import ExplorePage from './ui/pages/ExplorePage.vue'
import RadioPage from './ui/pages/RadioPage.vue'

const store = useGameStore()
const tab = ref<'overview' | 'character' | 'base' | 'explore' | 'radio'>('overview')
const importText = ref('')
const importOpen = ref(false)
const difficulty = ref<'easy' | 'standard' | 'advanced' | 'wasteland'>('standard')

const TABS = [
  { id: 'overview', name: '总览' },
  { id: 'character', name: '角色' },
  { id: 'base', name: '基地' },
  { id: 'explore', name: '探索' },
  { id: 'radio', name: '电台' },
] as const

const MODE_NAMES = { easy: '简单', standard: '标准', advanced: '进阶', wasteland: '废土末世' } as const
const MODE_DESCS = {
  easy: '灾变稀疏，倒下只是短暂狼狈。适合先把这套废土的规矩摸清楚。',
  standard: '有人会来投奔，也有人会失约。倒下会留下能治的伤。',
  advanced: '灾变频繁，倒下会留下治不好的伤。你得学会在亏欠里过日子。',
  wasteland: '倒下就是终点。档案会被抹去，只有传承档案记得你来过。',
} as const

// 战报逐行播放
let battleTimer = 0
watch(
  () => store.battle,
  (b) => {
    window.clearInterval(battleTimer)
    if (!b) return
    battleTimer = window.setInterval(
      () => {
        const cur = store.battle
        if (!cur || cur.done) {
          window.clearInterval(battleTimer)
          return
        }
        store.revealNextLine()
      },
      store.tables.constants.combat.reportLineMs,
    )
  },
  { deep: true },
)
onUnmounted(() => window.clearInterval(battleTimer))

// 浏览器的自动播放限制：首次交互时把音频上下文解锁
const prime = (): void => {
  store.primeSound()
}
onMounted(() => {
  window.addEventListener('pointerdown', prime, { once: true })
})
onUnmounted(() => {
  window.removeEventListener('pointerdown', prime)
})

const crtClass = computed(() => ({
  crt: true,
  scanlines: store.settings.scanlines,
  'no-motion': !store.motionAllowed(),
}))

function doImport(): void {
  const result = store.importSave(importText.value)
  if (!result.ok) {
    window.alert(result.reason ?? '导入失败')
    return
  }
  importOpen.value = false
  importText.value = ''
}

function exportToFile(): void {
  const text = store.exportSave()
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `废土余晖-第${store.clock.day}天.json`
  a.click()
  URL.revokeObjectURL(url)
}
</script>

<template>
  <div v-if="store.screen === 'title'" class="title-screen">
    <h1 class="game-title glow">废土余晖</h1>
    <div class="subtitle">AFTERGLOW OF THE WASTELAND · 文字放置</div>
    <div class="small">1 现实小时 = 1 游戏日 · 离开时营地会自己过日子</div>
    <div class="difficulty-cards">
      <button
        v-for="mode in (['easy', 'standard', 'advanced', 'wasteland'] as const)"
        :key="mode"
        class="difficulty-card"
        :class="{ on: difficulty === mode }"
        @click="difficulty = mode"
      >
        <div class="name">{{ MODE_NAMES[mode] }}</div>
        <div class="desc">{{ MODE_DESCS[mode] }}</div>
      </button>
    </div>
    <div class="action-row" style="max-width: 900px; width: 100%">
      <button class="primary" @click="store.newGame(difficulty)">开始新的一周目（{{ MODE_NAMES[difficulty] }}）</button>
      <button v-if="store.hasSave" @click="store.continueGame()">继续上次的生活</button>
      <button @click="importOpen = true">导入存档</button>
    </div>
    <div v-if="store.archive.bestDay > 1" class="small">
      传承档案：到过第 {{ store.archive.bestDay }} 天 · 见过 {{ store.archive.gearSeen.length }} 种装备 · {{ store.archive.endings }} 次余晖 · {{ store.archive.deaths }} 次倒下
    </div>
  </div>

  <div v-else-if="store.screen === 'intro'" class="overlay">
    <div class="modal">
      <h2>{{ store.tables.quests.intro.title }}</h2>
      <p v-for="(line, i) in store.tables.quests.intro.lines" :key="i" class="report-line" style="color: var(--text)">{{ line }}</p>
      <div class="actions">
        <button class="primary" @click="store.screen = 'game'">{{ store.tables.quests.intro.skipLabel }}</button>
      </div>
    </div>
  </div>

  <div v-else-if="store.screen === 'ending'" class="title-screen">
    <h1 class="game-title glow">{{ store.tables.quests.ending.title }}</h1>
    <div class="modal" style="max-width: 560px; background: transparent; border-color: transparent">
      <p v-for="(line, i) in store.tables.quests.ending.victory" :key="i" style="color: var(--text)">{{ line }}</p>
    </div>
    <div class="action-row" style="max-width: 560px; width: 100%">
      <button class="primary" @click="store.chooseNewGamePlus()">{{ store.tables.quests.ending.choices.newGamePlus.label }}</button>
      <button @click="store.chooseFreeMode()">{{ store.tables.quests.ending.choices.freeMode.label }}</button>
    </div>
    <div class="small">{{ store.tables.quests.ending.choices.newGamePlus.desc }}</div>
    <div class="small">{{ store.tables.quests.ending.choices.freeMode.desc }}</div>
  </div>

  <div v-else-if="store.screen === 'gameover'" class="title-screen">
    <h1 class="game-title" style="color: var(--danger); text-shadow: 0 0 14px rgba(255, 107, 90, 0.4)">
      {{ store.tables.quests.ending.gameOver.title }}
    </h1>
    <div class="modal" style="max-width: 560px; background: transparent; border-color: transparent">
      <p v-for="(line, i) in store.tables.quests.ending.gameOver.lines" :key="i" style="color: var(--dim)">{{ line }}</p>
    </div>
    <div class="small">传承档案记得你来过：到过第 {{ store.archive.bestDay }} 天，见过 {{ store.archive.gearSeen.length }} 种装备。</div>
    <div class="action-row" style="max-width: 560px; width: 100%">
      <button class="primary" @click="store.screen = 'title'">回到标题</button>
    </div>
  </div>

  <div v-else :class="crtClass">
    <div class="topbar">
      <span class="title">废土余晖</span>
      <span class="clock num">第 {{ store.clock.day }} 天 · {{ store.clock.time }} · {{ store.clock.phase }}</span>
      <span class="clock">
        战力 <span class="num amber">{{ store.power }}</span> · 士气 <span class="num">{{ Math.round(store.state?.morale ?? 0) }}</span> · 人口
        <span class="num">{{ store.state?.population ?? 1 }}</span>
      </span>
      <span v-if="store.activity" class="clock">正在{{ store.activity.name }}（约 {{ store.activity.minutesLeft }} 分钟后）</span>
      <div class="quest-line">
        <span v-if="store.quest">任务 {{ store.quest.index + 1 }}/{{ store.quest.total }} · {{ store.quest.def.title }}：{{ store.quest.def.brief }}</span>
        <span v-else-if="store.state?.freeMode">主线已完成 · 自由生活</span>
      </div>
    </div>

    <div v-for="notice in store.pendingNotices" :key="notice.id" class="notice">
      <span>{{ notice.text }}</span>
      <span class="chips">
        <button v-if="notice.kind === 'candidate'" class="primary" @click="store.recruit()">留下（{{ store.candidate?.cost }} 瓶盖）</button>
        <button v-if="notice.kind === 'candidate'" @click="store.turnAway()">让她走</button>
        <button v-if="notice.kind === 'convoy'" class="primary" :disabled="!store.canAffordConvoy" @click="store.answerConvoy(true)">派人去找</button>
        <button v-if="notice.kind === 'convoy'" @click="store.answerConvoy(false)">当它丢了</button>
        <button @click="store.dismissNotice(notice.id)">不再提示</button>
      </span>
    </div>

    <div class="tabs">
      <button v-for="t in TABS" :key="t.id" :class="{ on: tab === t.id }" @click="tab = t.id">{{ t.name }}</button>
      <span style="flex: 1"></span>
      <button @click="exportToFile()">导出存档</button>
      <button @click="importOpen = true">导入</button>
      <button @click="store.backToTitle()">保存返回</button>
    </div>

    <OverviewPage v-show="tab === 'overview'" />
    <CharacterPage v-show="tab === 'character'" />
    <BasePage v-show="tab === 'base'" />
    <ExplorePage v-show="tab === 'explore'" />
    <RadioPage v-show="tab === 'radio'" />

    <nav class="tabbar-mobile">
      <button v-for="t in TABS" :key="t.id" :class="{ on: tab === t.id }" @click="tab = t.id">
        <span>{{ t.name }}</span>
      </button>
    </nav>

    <!-- 战报 -->
    <div v-if="store.battle" class="overlay">
      <div class="modal">
        <h2>{{ store.battle.title }}</h2>
        <p v-for="(line, i) in store.battle.lines.slice(0, store.battle.shown)" :key="i" class="report-line">{{ line }}</p>
        <p v-if="store.battle.detail" class="warn" style="margin-top: 12px">{{ store.battle.detail }}</p>
        <div class="actions">
          <button v-if="!store.battle.done" @click="store.skipBattle()">跳过播报</button>
          <button v-else class="primary" @click="store.closeBattle()">继续</button>
        </div>
      </div>
    </div>

    <!-- 离线结算 -->
    <div v-if="store.offlineReport && !store.battle" class="overlay">
      <div class="modal">
        <h2>你不在的这些天</h2>
        <p style="color: var(--text)">{{ store.offlineReport.summary }}</p>
        <template v-if="store.state?.pendingRecovery">
          <p class="warn">脚印还没凉。现在追过去，能抢回一部分。</p>
          <div class="actions">
            <button class="primary" @click="store.pursueRecovery()">追讨</button>
            <button @click="store.dismissOffline()">算了</button>
          </div>
        </template>
        <div v-else class="actions">
          <button class="primary" @click="store.dismissOffline()">回到营地</button>
        </div>
      </div>
    </div>

    <!-- 导入存档 -->
    <div v-if="importOpen" class="overlay">
      <div class="modal">
        <h2>导入存档</h2>
        <p class="small">把之前导出的存档文本粘贴到这里。它会覆盖当前进度。</p>
        <textarea v-model="importText" placeholder='{"version":"1.0.0" ...}' style="width: 100%"></textarea>
        <div class="actions">
          <button class="primary" @click="doImport()">读入</button>
          <button @click="importOpen = false">取消</button>
        </div>
      </div>
    </div>
  </div>
</template>
