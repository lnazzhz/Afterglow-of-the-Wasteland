<script setup lang="ts">
import { computed } from 'vue'
import { useGameStore } from '../gameStore.ts'
import { canEnter, regionOf, dungeonUnlocked } from '../../core/explore/expedition.ts'
import { playerStage } from '../../core/progression/axes.ts'

const store = useGameStore()
const s = computed(() => store.state)

const regions = computed(() => {
  const st = s.value
  if (!st) return []
  return store.tables.regions.regions.map((r) => {
    const check = canEnter(st, store.tables, r.depth)
    const state = store.tables.regions.states[st.regionStates[String(r.depth)] ?? 'contested']
    const materials = Object.entries(r.materials)
      .map(([id, chance]) => `${matName(id)} ${(chance * 100).toFixed(0)}%`)
      .join('、')
    return {
      depth: r.depth,
      name: r.name,
      desc: r.desc,
      minPower: r.minPower,
      check,
      current: st.regionDepth === r.depth,
      stateName: state.name,
      stateDesc: state.desc,
      materials,
      pollution: r.pollution,
      radiation: r.radiation,
    }
  })
})

const myStage = computed(() => (s.value ? playerStage(store.tables.axes, s.value.axisProgress) : 1))

function matName(id: string): string {
  return store.tables.gear.materials.find((m) => m.id === id)?.name ?? id
}

const dungeons = computed(() => {
  const st = s.value
  if (!st) return []
  return store.tables.quests.dungeons.map((d) => {
    const check = dungeonUnlocked(st, store.tables, d.id)
    return {
      id: d.id,
      kind: d.kind,
      kindName: d.kind === 'main' ? '主线' : '支线',
      name: d.name,
      desc: d.desc,
      depth: d.depth,
      check,
      cleared: st.clearedDungeons.includes(d.id),
      intelCost: d.intelCost ?? 0,
      enemies: d.encounters.map((id) => store.tables.enemies.enemies.find((e) => e.id === id)?.name ?? id),
    }
  })
})

function doMove(depth: number): void {
  const result = store.moveTo(depth)
  if (!result.ok && result.reason) window.alert(result.reason)
}

function doEnter(id: string): void {
  const result = store.enterDungeon(id)
  if (!result.ok && result.reason) window.alert(result.reason)
}

const expeditionInfo = computed(() => {
  const st = s.value
  if (!st) return null
  if (!st.expedition) return null
  const abs = st.day * 1440 + st.minute
  return { members: st.expedition.squad.length, minutesLeft: Math.max(0, st.expedition.returnAt - abs), depth: regionOf(store.tables, st.expedition.depth).name }
})
</script>

<template>
  <div v-if="s" class="grid-2">
    <div>
      <!-- 区域 -->
      <section class="panel">
        <h3>荒野（成长阶段 {{ myStage }}/5 · 进哪一层由战力、主线和身板一起决定）</h3>
        <div style="max-height: 480px; overflow-y: auto">
          <div v-for="r in regions" :key="r.depth" class="item-line" style="flex-direction: column; align-items: stretch">
            <div style="display: flex; justify-content: space-between; gap: 8px; align-items: center">
              <span>
                <span :class="r.current ? 'amber' : ''">{{ r.name }}</span>
                <span class="small"> · 战力门槛 {{ r.minPower }} · {{ r.stateName }}</span>
                <span v-if="r.current" class="small good">（现在在这里）</span>
              </span>
              <span class="ops">
                <button :disabled="r.current || !r.check.ok" :title="r.check.reason" @click="doMove(r.depth)">转移过去</button>
              </span>
            </div>
            <div class="small faint">{{ r.desc }}</div>
            <div class="small">
              污染 {{ r.pollution }} · 辐射 {{ r.radiation }}<template v-if="r.materials"> · 稀有材料：{{ r.materials }}</template>
            </div>
          </div>
        </div>
      </section>

      <!-- 远征 -->
      <section class="panel">
        <h3>远征</h3>
        <template v-if="expeditionInfo">
          <div class="kv"><span class="k">在外的人</span><span class="num">{{ expeditionInfo.members }} 人</span></div>
          <div class="kv"><span class="k">方向</span><span>{{ expeditionInfo.depth }}</span></div>
          <div class="kv"><span class="k">归期</span><span class="num">约 {{ expeditionInfo.minutesLeft }} 分钟后</span></div>
        </template>
        <template v-else>
          <div class="small" style="margin-bottom: 8px">
            派营地里的其他人带上补给外出 1–3 天。他们会带回物资和情报，也可能有人带伤回来。
            补给：{{ Object.entries(store.tables.actions.expedition.supplyPerSurvivor).map(([id, n]) => `${matName(id)} ${n}`).join('、') }}/人 +
            燃料 {{ store.tables.actions.expedition.fuelBase }}。
          </div>
          <button class="primary" :disabled="s.survivors.length === 0" @click="store.sendExpedition()">把人派出去</button>
          <div v-if="s.survivors.length === 0" class="small warn" style="margin-top: 6px">营地里有别人才能派人。</div>
        </template>
      </section>

      <!-- 信号塔（进阶专属灾变） -->
      <section v-if="s.signalTowerUntil > 0" class="panel" style="border-color: var(--warn)">
        <h3 style="color: var(--warn)">信号塔在闪</h3>
        <div class="small warn">还有 {{ Math.max(0, s.signalTowerUntil - s.day) }} 天。击破它的中继器就能解除，拖过去它会替你做决定。</div>
        <button class="danger" style="margin-top: 8px" @click="store.dismantleSignalTower()">去拆塔（要打一场）</button>
      </section>
    </div>

    <div>
      <!-- 副本 -->
      <section class="panel">
        <h3>副本（{{ s.clearedDungeons.length }}/{{ store.tables.quests.dungeons.length }} 已打通）</h3>

        <!-- 进行中 -->
        <div v-if="store.dungeonInfo" style="border: 1px solid var(--amber); padding: 10px 12px; margin-bottom: 12px">
          <div class="kv"><span class="amber">{{ store.dungeonInfo.name }}</span><span class="muted">第 {{ store.dungeonInfo.step }}/{{ store.dungeonInfo.total }} 场</span></div>
          <div v-if="!store.dungeonInfo.finished" class="small">
            下一个对手：{{ store.dungeonInfo.enemyName }}（威胁约 {{ store.dungeonInfo.enemyPower }}，你的战力 {{ store.power }}）
          </div>
          <div class="actions" style="display: flex; gap: 10px; margin-top: 10px">
            <button v-if="!store.dungeonInfo.finished" class="primary" @click="store.fightDungeonStep()">上</button>
            <button @click="store.retreatDungeon()">带着东西撤退</button>
          </div>
        </div>

        <div style="max-height: 420px; overflow-y: auto">
          <div v-for="d in dungeons" :key="d.id" class="item-line" style="flex-direction: column; align-items: stretch">
            <div style="display: flex; justify-content: space-between; gap: 8px; align-items: center">
              <span>
                <span :class="d.cleared ? 'faint' : ''">{{ d.name }}</span>
                <span class="small"> · {{ d.kindName }} · 深度 {{ d.depth }}<template v-if="d.intelCost"> · 情报 {{ d.intelCost }}</template></span>
                <span v-if="d.cleared" class="small good">（已打通）</span>
              </span>
              <span class="ops">
                <button v-if="!d.cleared" :disabled="!d.check.ok" :title="d.check.reason" @click="doEnter(d.id)">进去</button>
              </span>
            </div>
            <div class="small faint">{{ d.desc }}</div>
            <div class="small">对手：{{ d.enemies.join(' → ') }}</div>
          </div>
        </div>
      </section>

      <!-- 变异来源说明 -->
      <section class="panel">
        <h3>关于变异样本</h3>
        <div class="small">
          巡逻撞上变异生物或外星造物时，有几率捡到污染系样本；在有辐射的区域拾荒，有几率捡到辐射系样本。样本档位跟区域深度走，
          越深越强。装上就卸不下来，所以别急着把第一枚塞进槽里。
        </div>
      </section>
    </div>
  </div>
</template>
