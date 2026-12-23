<script setup lang="ts">
import { computed } from 'vue'
import { useGameStore } from '../gameStore.ts'

const store = useGameStore()
const s = computed(() => store.state)

const resourceName = (id: string): string =>
  store.tables.resources.resources.find((r) => r.id === id)?.name ?? store.tables.resources.currencies.find((c) => c.id === id)?.name ?? id

const resourceRows = computed(() => {
  const st = s.value
  if (!st) return []
  return store.tables.resources.resources.map((r) => ({
    id: r.id,
    name: r.name,
    value: st.resources[r.id] ?? 0,
    tradable: r.tradable,
    market: st.market[r.id] ?? 0,
  }))
})

const ACTIONS = computed(() =>
  store.tables.actions.actions.map((a) => {
    const check = store.canStart(a.id)
    const stamina = s.value?.attributes.stamina
    return {
      id: a.id,
      name: a.name,
      desc: a.desc,
      cost: a.staminaCost,
      gain: a.staminaGain ?? 0,
      duration: a.durationSec,
      disabled: !check.ok,
      reason: check.reason ?? '',
      staminaNow: stamina?.cur ?? 0,
    }
  }),
)

const feedKinds = ['battle', 'disaster', 'warning', 'quest', 'radio', 'expedition', 'system', 'economy']
const feedFilter = ref<'all' | 'important'>('important')
import { ref } from 'vue'

const shownFeed = computed(() =>
  feedFilter.value === 'all' ? store.feed : store.feed.filter((f) => f.kind === 'disaster' || f.kind === 'warning' || f.kind === 'quest' || f.kind === 'battle'),
)

void feedKinds

const gapHint = computed(() => {
  const st = s.value
  if (!st) return []
  const axis = store.tables.axes.axes.find((a) => a.id === 'explore')
  void axis
  return store.axes.map((a) => {
    const sources = gapSourcesOf(a.id)
    return { name: a.name, stage: `${a.stage}. ${a.stageName}`, ratio: a.ratio, gap: a.gap, next: a.nextStageName, sources }
  })
})

function gapSourcesOf(axisId: string): string[] {
  const t = store.tables
  const ap = t.constants.axisProgress
  const st = s.value
  if (!st) return []
  if (axisId === 'survival') {
    const parts: string[] = []
    if (ap.survivalPerProductiveDay > 0) parts.push(`有产出的日子 +${ap.survivalPerProductiveDay}/天`)
    parts.push(`打赢一场 +${ap.survivalPerBattleWon}`)
    return parts
  }
  if (axisId === 'base') {
    const levels = Object.values(st.facilityLevels).reduce((a, b) => a + b, 0)
    const perDay = ap.basePerFacilityLevel * levels * (1 + ap.basePopCoupling * st.population) + ap.basePerSurvivor * st.population
    return [`现在每天 +${perDay.toFixed(1)}（设施等级 ${levels}、人口 ${st.population}）`, `升级设施 +${ap.basePerUpgrade}`]
  }
  return [`守着区域每天 +${ap.explorePerScoutDay}`, `远征一趟 +${ap.explorePerExpedition}`, `打通副本 +${ap.explorePerDungeon}`]
}

function act(id: string, repeat: boolean): void {
  const result = store.act(id, repeat)
  if (!result.ok && result.reason) {
    window.alert(result.reason)
  }
}
</script>

<template>
  <div v-if="s" class="grid-2">
    <div>
      <!-- 五条卡点 -->
      <section class="panel">
        <h3>身体账目</h3>
        <div v-for="c in store.conditions" :key="c.id" class="bar-row">
          <span class="label">{{ c.name }}</span>
          <div class="bar">
            <div class="fill" :class="c.level === 'danger' ? 'danger' : c.level === 'warn' ? 'warn' : ''" :style="{ width: `${c.value}%` }"></div>
            <div class="tick"></div>
          </div>
          <span class="value" :class="c.level === 'ok' ? 'muted' : c.level === 'warn' ? 'warn' : 'danger'">
            {{ Math.floor(c.value) }}/100 · {{ c.level === 'ok' ? '还好' : c.level === 'warn' ? '注意' : '危险' }}
          </span>
        </div>
        <div class="small" style="margin-top: 8px">状态修正 ×{{ store.statusMult.toFixed(2) }}（创伤、饥渴、理智和伤都会让干活变慢）</div>
      </section>

      <!-- 行动 -->
      <section class="panel">
        <h3>现在做什么（体力 {{ Math.floor(s.attributes.stamina?.cur ?? 0) }}/{{ Math.floor(s.attributes.stamina?.cap ?? 0) }}）</h3>
        <div class="action-row">
          <button v-for="a in ACTIONS" :key="a.id" :disabled="a.disabled" :title="a.reason" @click="act(a.id, false)">
            {{ a.name }}
            <span class="small">（{{ a.duration }} 秒 · 体力 {{ a.cost > 0 ? '-' + a.cost : '+' + a.gain }}）</span>
          </button>
        </div>
        <div class="small" style="margin-top: 8px">
          挂机时营地照样运转：设施产出的水粮、幸存者捡回的零件都不用你盯着。行动花的是体力和现实时间。
        </div>
      </section>

      <!-- 资源 -->
      <section class="panel">
        <h3>仓库 · 瓶盖 {{ Math.floor(s.resources['caps'] ?? 0) }}</h3>
        <div class="rows">
          <div v-for="r in resourceRows" :key="r.id" class="kv">
            <span class="k">{{ r.name }}</span>
            <span class="num">{{ r.value < 10 ? r.value.toFixed(1) : Math.floor(r.value) }}</span>
          </div>
        </div>
      </section>
    </div>

    <div>
      <!-- 三轴 -->
      <section class="panel">
        <h3>这条路走了多远</h3>
        <div v-for="a in gapHint" :key="a.name" style="margin-bottom: 10px">
          <div class="kv">
            <span>{{ a.name }}</span>
            <span class="muted">{{ a.stage }}{{ a.next ? ' → ' + a.next : '' }}</span>
          </div>
          <div class="bar">
            <div class="fill" :style="{ width: `${a.ratio * 100}%` }"></div>
            <div class="tick"></div>
          </div>
          <div v-if="a.gap !== null && a.next" class="small">还差 {{ Math.ceil(a.gap) }} 点到{{ a.next }}。{{ a.sources.join('；') }}。</div>
          <div v-else class="small">这条轴已经走到头了。</div>
        </div>
      </section>

      <!-- 日志 -->
      <section class="panel">
        <h3>
          今日流水
          <span class="chips" style="display: inline-flex; margin-left: 10px">
            <button class="chip" :class="{ on: feedFilter === 'important' }" @click="feedFilter = 'important'">要紧的</button>
            <button class="chip" :class="{ on: feedFilter === 'all' }" @click="feedFilter = 'all'">全部</button>
          </span>
        </h3>
        <div class="feed">
          <div v-for="item in shownFeed" :key="item.id" class="entry" :class="item.kind">
            <span class="d">第{{ item.day }}天</span>{{ item.text }}
          </div>
          <div v-if="shownFeed.length === 0" class="faint">还没有事情发生。这未必是坏事。</div>
        </div>
      </section>
    </div>
  </div>
</template>
