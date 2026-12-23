<script setup lang="ts">
import { computed, ref } from 'vue'
import { useGameStore } from '../gameStore.ts'
import { availableStations, currentStation, dailyLine } from '../../core/radio/radio.ts'

const store = useGameStore()
const s = computed(() => store.state)
const tab = ref<'stations' | 'archive' | 'settings'>('stations')
const exportText = ref('')
const exportOpen = ref(false)

/** 把存档文本带出去：优先直接复制到剪贴板，失败（无权限/旧协议）就弹出文本框手动复制 */
async function doExport(): Promise<void> {
  exportText.value = store.exportSave()
  try {
    await navigator.clipboard.writeText(exportText.value)
    window.alert('存档文本已复制到剪贴板。把它粘贴到微信、备忘录或新设备即可。')
  } catch {
    exportOpen.value = true
  }
}

async function copyFromBox(): Promise<void> {
  try {
    await navigator.clipboard.writeText(exportText.value)
    window.alert('已复制到剪贴板。')
    exportOpen.value = false
  } catch {
    window.alert('复制失败。请手动全选上面的文本复制。')
  }
}

function doExportFile(): void {
  const blob = new Blob([store.exportSave()], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `废土余晖-第${store.clock.day}天.json`
  a.click()
  URL.revokeObjectURL(url)
}

const stations = computed(() => {
  const st = s.value
  if (!st) return []
  return store.tables.radio.stations.map((station) => ({
    id: station.id,
    name: station.name,
    host: station.host,
    desc: station.desc,
    minLevel: station.minRadioLevel,
    current: st.radioStation === station.id,
    locked: (st.facilityLevels['radio'] ?? 0) < station.minRadioLevel,
    lockedText: `需要 ${station.minRadioLevel} 级无线电台`,
  }))
})

const radioLevel = computed(() => s.value?.facilityLevels['radio'] ?? 0)

const currentLine = computed(() => {
  const st = s.value
  if (!st) return ''
  const station = currentStation(st, store.tables)
  return `${station.host}：${dailyLine(st, store.tables)}`
})

const listenCheck = computed(() => store.canStart('listen'))

const achievements = computed(() =>
  store.tables.achievements.list.map((a) => ({ ...a, got: store.archive.achievements.includes(a.id) })),
)

const materialsSeen = computed(() => {
  const st = s.value
  if (!st) return []
  return Object.entries(st.materials)
    .filter(([, n]) => n > 0)
    .map(([id, n]) => ({ name: store.tables.gear.materials.find((m) => m.id === id)?.name ?? id, n }))
})

function actListen(): void {
  const result = store.act('listen', false)
  if (!result.ok && result.reason) window.alert(result.reason)
}
</script>

<template>
  <div v-if="s">
    <div class="chips" style="margin-bottom: 14px">
      <button class="chip" :class="{ on: tab === 'stations' }" @click="tab = 'stations'">频道</button>
      <button class="chip" :class="{ on: tab === 'archive' }" @click="tab = 'archive'">档案</button>
      <button class="chip" :class="{ on: tab === 'settings' }" @click="tab = 'settings'">设置</button>
    </div>

    <div v-if="tab === 'stations'" class="grid-2">
      <div>
        <section class="panel">
          <h3>手摇收音机（电台 {{ radioLevel }} 级）</h3>
          <div class="chips">
            <button
              v-for="st in stations"
              :key="st.id"
              class="chip"
              :class="{ on: st.current }"
              :disabled="st.locked"
              :title="st.locked ? st.lockedText : st.desc"
              @click="store.setStation(st.id)"
            >
              {{ st.name }}
            </button>
          </div>
          <div class="small" style="margin: 8px 0">{{ currentStation(s, store.tables).desc }}</div>
          <div style="border-left: 2px solid #2f6c8f; padding: 6px 12px; color: #9ecfdd">{{ currentLine }}</div>
          <div class="action-row" style="margin-top: 12px">
            <button class="primary" :disabled="!listenCheck.ok" :title="listenCheck.reason" @click="actListen()">
              收听一次（{{ store.tables.actions.actions.find((a) => a.id === 'listen')?.durationSec }} 秒 · 理智 +
              {{ store.tables.actions.actions.find((a) => a.id === 'listen')?.sanityGain ?? 0 }}）
            </button>
          </div>
          <div class="small" style="margin-top: 8px">收听是恢复理智最省事的办法，偶尔还能白捡一条情报。现在有情报 {{ s.intel }} 条（找副本入口用）。</div>
        </section>
      </div>

      <div>
        <section class="panel">
          <h3>今天听到的</h3>
          <div class="feed">
            <div v-for="item in store.feed.filter((f) => f.kind === 'radio')" :key="item.id" class="entry radio">
              <span class="d">第{{ item.day }}天</span>{{ item.text }}
            </div>
            <div v-if="store.feed.filter((f) => f.kind === 'radio').length === 0" class="faint">还没开过机。</div>
          </div>
        </section>
      </div>
    </div>

    <div v-else-if="tab === 'archive'" class="grid-2">
      <div>
        <section class="panel">
          <h3>传承档案</h3>
          <div class="rows">
            <div class="kv"><span class="k">走到过的最远的一天</span><span class="num">{{ store.archive.bestDay }}</span></div>
            <div class="kv"><span class="k">见过的装备</span><span class="num">{{ store.archive.gearSeen.length }}/{{ store.tables.gear.bases.length }}</span></div>
            <div class="kv"><span class="k">交过手的敌人</span><span class="num">{{ store.archive.enemiesSeen.length }}/{{ store.tables.enemies.enemies.length }}</span></div>
            <div class="kv"><span class="k">见过的变异</span><span class="num">{{ store.archive.mutationsSeen.length }}/{{ store.tables.mutations.list.length }}</span></div>
            <div class="kv"><span class="k">余晖次数</span><span class="num">{{ store.archive.endings }}</span></div>
            <div class="kv"><span class="k">倒下次数</span><span class="num">{{ store.archive.deaths }}</span></div>
          </div>
          <div class="small" style="margin-top: 8px">这份档案跨周目保留。废土末世难度删档之后，只有它还记得你来过。</div>
        </section>
      </div>

      <div>
        <section class="panel">
          <h3>成就</h3>
          <div class="rows">
            <div v-for="a in achievements" :key="a.id" class="kv">
              <span :class="a.got ? 'amber' : 'faint'">{{ a.got ? a.name : '？？？' }}</span>
              <span class="small faint" style="text-align: right">{{ a.got ? a.desc : '还没解锁' }}</span>
            </div>
          </div>
        </section>

        <section class="panel">
          <h3>稀有材料</h3>
          <div class="rows">
            <div v-for="m in materialsSeen" :key="m.name" class="kv">
              <span class="k">{{ m.name }}</span><span class="num">{{ Math.floor(m.n) }}</span>
            </div>
            <div v-if="materialsSeen.length === 0" class="faint">一块都没有。它们在更深的地方。</div>
          </div>
        </section>
      </div>
    </div>

    <div v-else class="grid-2">
      <div>
        <section class="panel">
          <h3>画面与声音</h3>
          <div class="kv">
            <span class="k">扫描线（CRT 质感）</span>
            <span class="chips">
              <button class="chip" :class="{ on: store.settings.scanlines }" @click="store.settings.scanlines = true">开</button>
              <button class="chip" :class="{ on: !store.settings.scanlines }" @click="store.settings.scanlines = false">关</button>
            </span>
          </div>
          <div class="kv">
            <span class="k">音效</span>
            <span class="chips">
              <button class="chip" :class="{ on: store.settings.sound }" @click="store.settings.sound = true">开</button>
              <button class="chip" :class="{ on: !store.settings.sound }" @click="store.settings.sound = false">关</button>
            </span>
          </div>
          <div class="kv">
            <span class="k">动画</span>
            <span class="chips">
              <button class="chip" :class="{ on: store.settings.motion }" @click="store.settings.motion = true">开</button>
              <button class="chip" :class="{ on: !store.settings.motion }" @click="store.settings.motion = false">关</button>
            </span>
          </div>
          <button class="primary" style="margin-top: 10px" @click="store.persistSettings()">保存设置</button>
          <div class="small" style="margin-top: 8px">系统开了「减少动态效果」时会自动关掉全部动画。</div>
        </section>
      </div>

      <div>
        <section class="panel">
          <h3>存档</h3>
          <div class="small" style="margin-bottom: 8px">
            存档每 30 秒自动写一次，也在切走标签页和关掉页面时写。导出的文本拿到任何一台设备都能接着玩。
          </div>
          <div class="action-row">
            <button class="primary" @click="doExport()">导出存档（复制文本）</button>
            <button @click="doExportFile()">导出为文件</button>
            <button @click="store.save()">现在就存一次</button>
            <button @click="store.wipeSave()">删档（不可恢复）</button>
          </div>
          <div class="small" style="margin-top: 8px">
            换设备玩法：在这台设备导出，到新设备的标题画面点「导入存档」粘贴进去。导入会覆盖新设备上的当前进度。
          </div>
        </section>

        <section class="panel">
          <h3>这一局的账</h3>
          <div class="rows">
            <div class="kv"><span class="k">打了多少场</span><span class="num">{{ s.stats.battles }}</span></div>
            <div class="kv"><span class="k">赢了多少场</span><span class="num">{{ s.stats.wins }}</span></div>
            <div class="kv"><span class="k">扛过多少次灾变</span><span class="num">{{ s.stats.disasters }}</span></div>
            <div class="kv"><span class="k">升级次数</span><span class="num">{{ s.stats.upgrades }}</span></div>
            <div class="kv"><span class="k">主动行动次数</span><span class="num">{{ s.stats.actions }}</span></div>
          </div>
        </section>
      </div>
    </div>

    <!-- 存档文本（剪贴板不可用时手动复制） -->
    <div v-if="exportOpen" class="overlay">
      <div class="modal">
        <h2>存档文本</h2>
        <p class="small">长按全选复制（或点下面的按钮），粘贴到微信、备忘录或新设备的导入框里。</p>
        <textarea :value="exportText" readonly style="width: 100%; height: 200px"></textarea>
        <div class="actions">
          <button class="primary" @click="copyFromBox()">复制</button>
          <button @click="doExportFile()">存成文件</button>
          <button @click="exportOpen = false">关闭</button>
        </div>
      </div>
    </div>
  </div>
</template>
