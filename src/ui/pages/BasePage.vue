<script setup lang="ts">
import { computed, ref } from 'vue'
import { useGameStore } from '../gameStore.ts'
import { planPower, currentPopulationCap, capacityOf, baseAxisStage, upgradeCost } from '../../core/economy/production.ts'
import { jobName, displayName } from '../../core/base/survivors.ts'
import { tradeUnlocked, tradeLeft, unitPrice } from '../../core/economy/trade.ts'

const store = useGameStore()
const s = computed(() => store.state)
const tradeQty = ref(10)

const power = computed(() => {
  const st = s.value
  if (!st) return null
  const plan = planPower(store.tables, st.facilityLevels, st.resources['fuel'] ?? 0, 1)
  return { plan, efficiency: plan.efficiency, demand: plan.demand, capacity: plan.capacity, ratio: plan.ratio }
})

const facilities = computed(() => {
  const st = s.value
  if (!st) return []
  return store.tables.facilities.facilities.map((f) => {
    const lv = st.facilityLevels[f.id] ?? 0
    const reason = store.upgradeReason(f.id)
    const { resources, materials } = upgradeCost(store.tables, f.id, lv)
    const costText = [...Object.entries(resources), ...Object.entries(materials)].map(([id, n]) => `${costName(id)} ${Math.round(n * 10) / 10}`).join('，')
    const powered = power.value?.ratio[f.id]
    return {
      id: f.id,
      name: f.name,
      desc: f.desc ?? '',
      lv,
      max: store.tables.facilities.maxLevel,
      effectText: effectText(f.id, lv),
      reason,
      costText,
      powered: f.powerUse > 0 ? (powered ?? 1) : null,
      short: (st.upkeepShort[f.id] ?? 0) > 0,
    }
  })
})

function effectText(id: string, lv: number): string {
  const t = store.tables
  const f = t.facilities.facilities.find((x) => x.id === id)
  if (!f || lv === 0) return '还没搭起来'
  const per = f.effect.perLevel
  switch (f.effect.type) {
    case 'power_output':
      return `发电 ${lv * per} 度`
    case 'produce_water':
      return `净水 ${lv * per}/天`
    case 'produce_food':
      return `产粮 ${lv * per}/天（每天喝掉 ${lv * t.constants.economy.farmWaterPerLevel} 水）`
    case 'gear_cap_ratio':
      return `词条强度上限 ${(lv * per * 100).toFixed(0)}%`
    case 'heal_rate':
      return `医疗加成 ${lv * per}`
    case 'defense':
      return `防御 ${lv * per}`
    case 'capacity_ratio':
      return `仓储 +${((lv * per) * 100).toFixed(0)}%`
    case 'population_cap':
      return `可住 ${t.constants.population.capBase + lv * per} 人`
    case 'offline_hours':
      return `离线上限 ${t.constants.offline.baseCapHours + lv * per} 小时`
    default:
      return f.effect.type
  }
}

function costName(id: string): string {
  return (
    store.tables.resources.resources.find((r) => r.id === id)?.name ??
    store.tables.resources.currencies.find((c) => c.id === c)?.name ??
    store.tables.gear.materials.find((m) => m.id === id)?.name ??
    id
  )
}

const survivors = computed(() => {
  const st = s.value
  if (!st) return []
  return st.survivors.map((sv) => ({ id: sv.id, name: displayName(sv), job: jobName(sv, store.tables), joined: sv.joinedDay }))
})

const popCap = computed(() => (s.value ? currentPopulationCap(s.value, store.tables) : 1))

const tradables = computed(() => {
  const st = s.value
  if (!st) return []
  return store.tables.resources.resources
    .filter((r) => r.tradable)
    .map((r) => ({
      id: r.id,
      name: r.name,
      stock: st.resources[r.id] ?? 0,
      buy: unitPrice(st, store.tables, r.id, 'buy'),
      sell: unitPrice(st, store.tables, r.id, 'sell'),
    }))
})

const tradeReady = computed(() => (s.value ? tradeUnlocked(s.value, store.tables) : false))
const tradeLimit = computed(() => (s.value ? tradeLeft(s.value, store.tables) : 0))

function doUpgrade(id: string): void {
  const result = store.upgradeFacility(id)
  if (!result.ok && result.reason) window.alert(result.reason)
}

function doTrade(id: string, side: 'buy' | 'sell'): void {
  const result = store.tradeUnits(id, tradeQty.value, side)
  if (!result.ok && result.reason) window.alert(result.reason)
}
</script>

<template>
  <div v-if="s && power" class="grid-2">
    <div>
      <!-- 电力 -->
      <section class="panel">
        <h3>电闸</h3>
        <div class="kv"><span class="k">发电能力</span><span class="num">{{ power.capacity }} 度</span></div>
        <div class="kv"><span class="k">全营需求</span><span class="num">{{ power.demand }} 度</span></div>
        <div class="kv"><span class="k">供电率</span><span class="num" :class="power.efficiency < 1 ? 'warn' : 'good'">{{ (power.efficiency * 100).toFixed(0) }}%</span></div>
        <div class="small" style="margin-top: 6px">
          电力不够时按「净水站 → 农田 → 医疗站 → 招募所 → 电台 → 工坊」的顺序保前面的。发电烧燃料，燃料靠拾荒和远征。
        </div>
      </section>

      <!-- 设施 -->
      <section class="panel">
        <h3>设施</h3>
        <div style="max-height: 460px; overflow-y: auto">
          <div v-for="f in facilities" :key="f.id" class="item-line" style="flex-direction: column; align-items: stretch">
            <div style="display: flex; justify-content: space-between; gap: 8px; align-items: center">
              <span>
                <span>{{ f.name }}</span>
                <span class="small"> · {{ f.lv }}/{{ f.max }} 级 · {{ f.effectText }}</span>
              </span>
              <span class="ops">
                <button :disabled="!!f.reason" :title="f.reason ?? ''" @click="doUpgrade(f.id)">
                  {{ f.reason === '已满级' ? '满级' : '升级' }}
                </button>
              </span>
            </div>
            <div class="small faint">{{ f.costText }}<template v-if="f.reason && f.reason !== '已满级'"> · {{ f.reason }}</template></div>
            <div v-if="f.short" class="small warn">维护费欠着，效率减半。把{{ f.name }}要的材料补上就好。</div>
            <div v-else-if="f.powered !== null && f.powered < 1" class="small warn">供电不足，产出打折（{{ (f.powered * 100).toFixed(0) }}%）。</div>
          </div>
        </div>
      </section>
    </div>

    <div>
      <!-- 人员 -->
      <section class="panel">
        <h3>营地的人（{{ s.population }}/{{ popCap }}）</h3>
        <div class="rows">
          <div class="kv"><span class="k">你</span><span class="muted">幸存者</span></div>
          <div v-for="sv in survivors" :key="sv.id" class="kv">
            <span class="k">{{ sv.name }}</span>
            <span class="muted">{{ sv.job }}（第 {{ sv.joined }} 天入伙）</span>
          </div>
          <div class="kv"><span class="k">士气</span><span class="num" :class="s.morale < 40 ? 'warn' : ''">{{ Math.round(s.morale) }}/100</span></div>
        </div>
        <div class="small" style="margin-top: 8px">
          想住更多人，得有招募所和瓶盖。士气看吃饱穿暖，也看你身上装着什么变异。
        </div>
      </section>

      <!-- 行情 -->
      <section class="panel">
        <h3>前哨广播 · 行情</h3>
        <div v-if="!tradeReady" class="faint">建一座 1 级无线电台并通上电，就能听到前哨广播的行情。</div>
        <template v-else>
          <div class="small" style="margin-bottom: 8px">
            今日还能交易 {{ tradeLimit }} 个单位 · 瓶盖 {{ Math.floor(s.resources['caps'] ?? 0) }}
            <span class="chips" style="margin-left: 8px">
              <button class="chip" @click="tradeQty = 5">×5</button>
              <button class="chip" @click="tradeQty = 10">×10</button>
              <button class="chip" @click="tradeQty = 50">×50</button>
            </span>
          </div>
          <div style="max-height: 300px; overflow-y: auto">
            <div v-for="r in tradables" :key="r.id" class="item-line">
              <span>{{ r.name }} <span class="small">· 存 {{ Math.floor(r.stock) }} · 买 {{ r.buy.toFixed(1) }} 卖 {{ r.sell.toFixed(1) }} 盖</span></span>
              <span class="ops">
                <button :disabled="tradeLimit < tradeQty || (s.resources['caps'] ?? 0) < r.buy * tradeQty" @click="doTrade(r.id, 'buy')">买{{ tradeQty }}</button>
                <button :disabled="tradeLimit < tradeQty || r.stock < tradeQty" @click="doTrade(r.id, 'sell')">卖{{ tradeQty }}</button>
              </span>
            </div>
          </div>
        </template>
      </section>

      <!-- 仓储 -->
      <section class="panel">
        <h3>仓储</h3>
        <div class="rows">
          <div v-for="r in store.tables.resources.resources" :key="r.id" class="kv">
            <span class="k">{{ r.name }}</span>
            <span class="num muted">
              {{ Math.floor(s.resources[r.id] ?? 0) }}/{{ Math.floor(capacityOf(store.tables, s.facilityLevels, r.id, baseAxisStage(s, store.tables))) }}
            </span>
          </div>
        </div>
        <div class="small" style="margin-top: 8px">仓库每级 +12% 容量，基地建设每升一段全体 +25%。</div>
      </section>
    </div>
  </div>
</template>
