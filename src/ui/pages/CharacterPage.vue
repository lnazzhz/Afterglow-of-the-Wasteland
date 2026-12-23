<script setup lang="ts">
import { computed, ref } from 'vue'
import { useGameStore } from '../gameStore.ts'
import { gearStats, gearName, rarityName } from '../../core/items/gear.ts'

const store = useGameStore()
const s = computed(() => store.state)
const confirmMutation = ref<string | null>(null)

const attrs = computed(() => {
  const st = s.value
  if (!st) return []
  return store.tables.attributes.attributes.map((def) => {
    const pair = st.attributes[def.id]
    const meter = def.id === 'sanity' ? Math.round((pair.cur / Math.max(1, pair.cap)) * 100) : null
    return {
      id: def.id,
      name: def.name,
      cur: Math.floor(pair.cur),
      cap: Math.floor(pair.cap),
      ceiling: Math.floor(pair.ceiling),
      ratio: pair.cur / Math.max(1, pair.cap),
      meter,
    }
  })
})

const slots = computed(() => {
  const st = s.value
  if (!st) return []
  return store.tables.items.slots.map((slot) => {
    const item = st.equipment[slot]
    const workshop = st.facilityLevels['workshop'] ?? 0
    const stats = item ? gearStats(item, store.tables, workshop) : null
    return { slot, label: store.tables.items.slotsDisplay[slot], item, stats }
  })
})

const inventory = computed(() => {
  const st = s.value
  if (!st) return []
  const workshop = st.facilityLevels['workshop'] ?? 0
  return st.inventory.map((item) => ({
    id: item.id,
    name: gearName(item, store.tables),
    rarity: rarityName(item.rarity, store.tables),
    slotLabel: store.tables.items.slotsDisplay[item.slot],
    durability: Math.floor(item.durability),
    power: Math.floor(gearStats(item, store.tables, workshop).power),
    parts: item.parts.map((p) => store.tables.gear.affixes.find((a) => a.id === p.id)?.name ?? p.id),
  }))
})

const samples = computed(() => {
  const st = s.value
  if (!st) return []
  return st.mutationSamples.map((id) => {
    const def = store.tables.mutations.list.find((m) => m.id === id)
    return { id, def, check: store.canInstallCheck(id) }
  })
})

const installed = computed(() => {
  const st = s.value
  if (!st) return []
  return st.mutations.map((id) => (id ? store.tables.mutations.list.find((m) => m.id === id) ?? null : null))
})

const consumables = computed(() => {
  const st = s.value
  if (!st) return []
  return store.tables.recipes.consumables.map((c) => ({ def: c, count: st.items[c.id] ?? 0 }))
})

const craftable = computed(() => {
  const st = s.value
  if (!st) return []
  const workshop = st.facilityLevels['workshop'] ?? 0
  return store.tables.recipes.recipes
    .filter((r) => r.workshop <= workshop + 1)
    .map((r) => ({
      def: r,
      check: store.canCraftCheck(r.id),
      costText: Object.entries(r.cost)
        .map(([id, n]) => `${costName(id)} ${n}`)
        .join('，'),
    }))
})

function costName(id: string): string {
  return (
    store.tables.resources.resources.find((r) => r.id === id)?.name ??
    store.tables.resources.currencies.find((c) => c.id === id)?.name ??
    store.tables.gear.materials.find((m) => m.id === id)?.name ??
    id
  )
}

const partBin = computed(() => {
  const st = s.value
  if (!st) return []
  return st.partBin.map((p, index) => ({ index, name: store.tables.gear.affixes.find((a) => a.id === p.id)?.name ?? p.id, stat: p.stat }))
})

const mutationSlotsFull = computed(() => (s.value?.mutations.every((m) => !!m) ?? false))

function confirmInstall(id: string): void {
  confirmMutation.value = id
}

function reallyInstall(): void {
  if (!confirmMutation.value) return
  const result = store.installMutation(confirmMutation.value)
  if (!result.ok && result.reason) window.alert(result.reason)
  confirmMutation.value = null
}

function doEquip(id: string): void {
  const result = store.equipById(id)
  if (!result.ok && result.reason) window.alert(result.reason)
}

function doUnequip(slot: string): void {
  store.unequipSlot(slot)
}

function doDismantle(id: string): void {
  store.dismantleById(id)
}

function doRepair(id: string): void {
  const result = store.repairById(id)
  if (!result.ok && result.reason) window.alert(result.reason)
}

function doUse(id: string): void {
  store.useItem(id)
}

function doCraft(id: string): void {
  const result = store.craftItem(id)
  if (!result.ok && result.reason) window.alert(result.reason)
}

function statLine(stats: { atk: number; def: number; gather: number; hp: number; crit: number; infectionResist: number; radResist: number }): string {
  const parts: string[] = []
  if (stats.atk) parts.push(`攻击 ${Math.floor(stats.atk)}`)
  if (stats.def) parts.push(`防御 ${Math.floor(stats.def)}`)
  if (stats.gather) parts.push(`采集 ${Math.floor(stats.gather)}`)
  if (stats.hp) parts.push(`生命 +${Math.floor(stats.hp)}`)
  if (stats.crit) parts.push(`暴击 ${(stats.crit * 100).toFixed(0)}%`)
  if (stats.infectionResist) parts.push(`抗感染 ${(stats.infectionResist * 100).toFixed(0)}%`)
  if (stats.radResist) parts.push(`抗辐射 ${(stats.radResist * 100).toFixed(0)}%`)
  return parts.join(' · ')
}

function attachTo(itemId: string, index: number): void {
  const result = store.attachPart(itemId, index)
  if (!result.ok && result.reason) window.alert(result.reason)
}
</script>

<template>
  <div v-if="s" class="grid-2">
    <div>
      <!-- 属性 -->
      <section class="panel">
        <h3>这副身板</h3>
        <div v-for="a in attrs" :key="a.id" class="bar-row">
          <span class="label">{{ a.name }}</span>
          <div class="bar">
            <div class="fill" :class="a.id === 'health' ? 'hp' : ''" :style="{ width: `${a.ratio * 100}%` }"></div>
            <div class="tick"></div>
          </div>
          <span class="value">{{ a.cur }}/{{ a.cap }}<span v-if="a.cap < a.ceiling" class="warn">（上限 {{ a.ceiling }}）</span></span>
        </div>
        <div class="small" style="margin-top: 8px">
          上限被扣掉的只能用对应的药剂修回来；天花板随成长阶段抬高。战力构成：属性 {{ Math.floor(store.powerDetail?.base ?? 0) }} + 装备
          {{ Math.floor(store.powerDetail?.gear ?? 0) }} + 变异 {{ Math.floor(store.powerDetail?.mutation ?? 0) }}，状态修正 ×{{ store.statusMult.toFixed(2) }}。
        </div>
      </section>

      <!-- 战术 -->
      <section class="panel">
        <h3>接敌方式</h3>
        <div class="chips">
          <button v-for="t in store.tables.constants.tactics.list" :key="t.id" class="chip" :class="{ on: s.tactic === t.id }" :title="t.desc" @click="store.setTactic(t.id)">
            {{ t.name }}
          </button>
        </div>
        <div class="small" style="margin-top: 8px">{{ store.currentTactic?.desc }}</div>
      </section>

      <!-- 变异 -->
      <section class="panel">
        <h3>变异（装上就卸不下来）</h3>
        <div class="rows">
          <div v-for="(m, i) in installed" :key="i" class="kv">
            <span class="k">槽位 {{ i + 1 }}</span>
            <span :class="m ? 'amber' : 'faint'">{{ m ? `${m.name}（战力 ${m.power}）` : '空着' }}</span>
          </div>
        </div>
        <div v-if="samples.length > 0" style="margin-top: 10px">
          <div class="small" style="margin-bottom: 6px">手上的样本：</div>
          <div v-for="sample in samples" :key="sample.id" class="item-line">
            <span>
              <span class="amber">{{ sample.def?.name }}</span>
              <span class="small"> · {{ sample.def?.desc }}</span>
            </span>
            <span class="ops">
              <button :disabled="mutationSlotsFull || !sample.check.ok" :title="sample.check.reason" @click="confirmInstall(sample.id)">装上</button>
            </span>
          </div>
        </div>
      </section>

      <!-- 药品 -->
      <section class="panel">
        <h3>医疗与药剂</h3>
        <div class="rows">
          <div v-for="c in consumables" :key="c.def.id" class="item-line">
            <span :class="c.count > 0 ? '' : 'faint'">{{ c.def.name }} ×{{ c.count }}</span>
            <span class="ops">
              <button :disabled="c.count <= 0" :title="c.def.desc" @click="doUse(c.def.id)">用</button>
            </span>
          </div>
          <div class="item-line">
            <span>现配抗生素（{{ Object.entries(store.tables.constants.survival.antibiotic.cost).map(([id, n]) => `${costName(id)} ${n}`).join('，') }}）</span>
            <span class="ops"><button @click="store.treat('antibiotic')">服用</button></span>
          </div>
          <div class="item-line">
            <span>现配抗辐射药（{{ Object.entries(store.tables.constants.survival.radMedicine.cost).map(([id, n]) => `${costName(id)} ${n}`).join('，') }}）</span>
            <span class="ops"><button @click="store.treat('radMedicine')">服用</button></span>
          </div>
        </div>
      </section>
    </div>

    <div>
      <!-- 装备槽 -->
      <section class="panel">
        <h3>身上带着的</h3>
        <div class="slot-grid">
          <div v-for="sl in slots" :key="sl.slot" class="slot">
            <span>
              <span class="where">{{ sl.label }}</span>
              <template v-if="sl.item">
                <div>{{ sl.item ? sl.stats ? gearName(sl.item, store.tables) : '' : '' }}</div>
                <div class="small" :class="sl.item.durability < 30 ? 'warn' : 'faint'">
                  完好 {{ Math.floor(sl.item.durability) }}% · 战力 {{ Math.floor(sl.stats?.power ?? 0) }}
                </div>
              </template>
              <template v-else><div class="faint">空</div></template>
            </span>
            <span v-if="sl.item" class="ops"><button class="chip" @click="doUnequip(sl.slot)">脱下</button></span>
          </div>
        </div>
        <div class="small" style="margin-top: 8px">
          <template v-for="sl in slots.filter((x) => x.item && x.stats && statLine(x.stats))" :key="sl.slot">
            {{ sl.label }}：{{ statLine(sl.stats!) }}<br />
          </template>
        </div>
      </section>

      <!-- 背包 -->
      <section class="panel">
        <h3>背包（{{ inventory.length }} 件）</h3>
        <div style="max-height: 300px; overflow-y: auto">
          <div v-for="item in inventory" :key="item.id" class="item-line">
            <span>
              <span>{{ item.name }}</span>
              <span class="small"> · {{ item.rarity }} · {{ item.slotLabel }} · 完好 {{ item.durability }}% · 战力 {{ item.power }}</span>
              <span v-if="item.parts.length" class="small amber"> · {{ item.parts.join('、') }}</span>
            </span>
            <span class="ops">
              <button :disabled="item.durability <= 0" @click="doEquip(item.id)">穿</button>
              <button @click="doRepair(item.id)">修</button>
              <button @click="doDismantle(item.id)">拆</button>
              <template v-if="partBin.length > 0">
                <button v-for="part in partBin" :key="part.index" :title="`把「${part.name}」装到这件上`" @click="attachTo(item.id, part.index)">
                  +{{ part.name }}
                </button>
              </template>
            </span>
          </div>
          <div v-if="inventory.length === 0" class="faint">空空如也。废土不会永远这么慷慨，也不会永远这么吝啬。</div>
        </div>
        <div v-if="partBin.length > 0" class="small" style="margin-top: 8px">
          零件盒：{{ partBin.map((p) => p.name).join('、') }}（用「+」按钮装到背包里的装备上）
        </div>
      </section>

      <!-- 制作 -->
      <section class="panel">
        <h3>工坊（{{ s.facilityLevels['workshop'] ?? 0 }} 级）</h3>
        <div v-if="!store.state?.reverseEngineered && (s.facilityLevels['workshop'] ?? 0) >= store.tables.recipes.reverseEngineering.workshopLevel" style="margin-bottom: 10px">
          <div class="kv"><span class="k">{{ store.tables.recipes.reverseEngineering.name }}</span><span class="ops"><button class="primary" @click="store.research()">研究</button></span></div>
          <div class="small">{{ store.tables.recipes.reverseEngineering.desc }}</div>
        </div>
        <div style="max-height: 340px; overflow-y: auto">
          <div v-for="r in craftable" :key="r.def.id" class="item-line">
            <span>
              <span :class="r.check.ok ? '' : 'faint'">{{ r.def.name }}</span>
              <span class="small"> · {{ r.costText }} · 需要 {{ r.def.workshop }} 级工坊</span>
            </span>
            <span class="ops">
              <button :disabled="!r.check.ok" :title="r.check.reason" @click="doCraft(r.def.id)">制作</button>
            </span>
          </div>
        </div>
      </section>
    </div>
  </div>

  <!-- 变异确认 -->
  <div v-if="confirmMutation" class="overlay">
    <div class="modal">
      <h2>这没有回头路</h2>
      <p style="color: var(--warn)">{{ store.tables.mutations.confirmWarning }}</p>
      <p>{{ store.tables.mutations.list.find((m) => m.id === confirmMutation)?.desc }}</p>
      <div class="actions">
        <button class="danger" @click="reallyInstall()">我知道我在做什么</button>
        <button @click="confirmMutation = null">再想想</button>
      </div>
    </div>
  </div>
</template>
