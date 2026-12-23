/**
 * 数据表校验。启动时立即校验，失败直接报错而不是静默降级。
 * 对应 design/gdd/02-技术架构.md 第 5.2 节与门 1 验收标准 #7。
 */

import type { Tables } from '../types.ts'
import { REQUIRED_NUMBERS } from './required-constants.ts'
import { validateContentTables } from './validate-content.ts'

export interface Issue {
  table: string
  path: string
  message: string
}

const DIFFICULTIES = ['easy', 'standard', 'advanced', 'wasteland'] as const

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

/**
 * 返回所有问题。空数组表示通过。
 * 故意不做“自动修复”，避免掩盖配置错误。
 */
export function validateTables(t: Tables): Issue[] {
  const issues: Issue[] = []
  const add = (table: string, path: string, message: string) => {
    issues.push({ table, path, message })
  }

  // ---------- constants ----------
  const c = t.constants
  if (!c || typeof c !== 'object') {
    add('constants', '', '缺失或不是对象')
    return issues
  }
  // 规则常量一个都不能少：逐个检查 REQUIRED_NUMBERS 列出的路径都是有限数字
  for (const path of REQUIRED_NUMBERS) {
    let node: unknown = c
    for (const key of path.split('.')) {
      const index = key.match(/^(.*)\[(\d+)\]$/)
      if (index) {
        const arr = (node as Record<string, unknown> | undefined)?.[index[1]]
        node = Array.isArray(arr) ? arr[Number(index[2])] : undefined
      } else {
        node = node && typeof node === 'object' ? (node as Record<string, unknown>)[key] : undefined
      }
    }
    if (!isFiniteNumber(node)) add('constants', path, '缺失或不是数字（改了 constants.json 之后请重新运行 node scripts/gen-required-constants.ts）')
  }
  if (!c.time || !isFiniteNumber(c.time.realHoursPerGameDay) || c.time.realHoursPerGameDay <= 0) {
    add('constants', 'time.realHoursPerGameDay', '必须是正数')
  }
  if (!c.offline) {
    add('constants', 'offline', '缺失')
  } else {
    const o = c.offline
    if (!isFiniteNumber(o.baseCapHours) || o.baseCapHours <= 0) add('constants', 'offline.baseCapHours', '必须是正数')
    if (!isFiniteNumber(o.maxCapHours) || o.maxCapHours < o.baseCapHours) add('constants', 'offline.maxCapHours', '不得小于 baseCapHours')
    if (!isFiniteNumber(o.lossCap) || o.lossCap <= 0 || o.lossCap > 1) add('constants', 'offline.lossCap', '必须在 (0,1]')
    if (!isFiniteNumber(o.minFactor) || o.minFactor <= 0 || o.minFactor > 1) add('constants', 'offline.minFactor', '必须在 (0,1]')
  }

  for (const mode of DIFFICULTIES) {
    const d = c.difficulty?.[mode]
    if (!d) {
      add('constants', `difficulty.${mode}`, '缺失该难度档')
      continue
    }
    if (!isFiniteNumber(d.bigDisasterEveryDays) || d.bigDisasterEveryDays < 1) {
      add('constants', `difficulty.${mode}.bigDisasterEveryDays`, '必须 >= 1')
    }
    if (!isFiniteNumber(d.smallDisasterChance) || d.smallDisasterChance < 0 || d.smallDisasterChance > 1) {
      add('constants', `difficulty.${mode}.smallDisasterChance`, '必须在 [0,1]')
    }
    if (!isFiniteNumber(d.lossCap) || d.lossCap <= 0 || d.lossCap > 1) {
      add('constants', `difficulty.${mode}.lossCap`, '必须在 (0,1]')
    }
    if (!d.deathRule || typeof d.deathRule !== 'string') {
      add('constants', `difficulty.${mode}.deathRule`, '必须是非空字符串')
    }
  }

  const s = c.survival
  if (!s) {
    add('constants', 'survival', '缺失')
  } else {
    const survivalKeys: Array<[keyof typeof s, string]> = [
      ['hungerPerDay', '每日饥饿增量'],
      ['thirstPerDay', '每日口渴增量'],
      ['infectionPerPollutedDay', '污染区感染增量'],
      ['radiationPerRadDay', '辐射区累积'],
      ['sanityPerDisaster', '灾变扣理智'],
      ['recoverSanityPerRadioDay', '听电台恢复理智'],
    ]
    for (const [key] of survivalKeys) {
      if (!isFiniteNumber(s[key])) add('constants', `survival.${String(key)}`, '必须是数字')
    }
  }

  // ---------- resources ----------
  const resIds = new Set<string>()
  if (!t.resources || !Array.isArray(t.resources.resources)) {
    add('resources', 'resources', '缺失或不是数组')
  } else {
    if (t.resources.resources.length !== 9) {
      add('resources', 'resources.length', `期望 9 种资源，实际 ${t.resources.resources.length}`)
    }
    for (const r of t.resources.resources) {
      if (!r.id) add('resources', 'resources[].id', '不能为空')
      if (resIds.has(r.id)) add('resources', `resources.${r.id}`, 'id 重复')
      resIds.add(r.id)
      if (!r.name) add('resources', `resources.${r.id}.name`, '不能为空')
      if (!isFiniteNumber(r.startAmount) || r.startAmount < 0) add('resources', `resources.${r.id}.startAmount`, '必须 >= 0')
      if (!isFiniteNumber(r.capacity) || r.capacity <= 0) add('resources', `resources.${r.id}.capacity`, '必须 > 0')
      if (isFiniteNumber(r.startAmount) && isFiniteNumber(r.capacity) && r.startAmount > r.capacity) {
        add('resources', `resources.${r.id}`, 'startAmount 不得超过 capacity')
      }
    }
  }

  // ---------- facilities ----------
  const facIds = new Set<string>()
  if (!t.facilities || !Array.isArray(t.facilities.facilities)) {
    add('facilities', 'facilities', '缺失或不是数组')
  } else {
    if (t.facilities.facilities.length !== 9) {
      add('facilities', 'facilities.length', `期望 9 座设施，实际 ${t.facilities.facilities.length}`)
    }
    if (!isFiniteNumber(t.facilities.maxLevel) || t.facilities.maxLevel < 1) {
      add('facilities', 'maxLevel', '必须 >= 1')
    }
    for (const f of t.facilities.facilities) {
      const p = `facilities.${f.id || '(no-id)'}`
      if (!f.id) add('facilities', 'facilities[].id', '不能为空')
      if (facIds.has(f.id)) add('facilities', p, 'id 重复')
      facIds.add(f.id)
      if (!f.name) add('facilities', `${p}.name`, '不能为空')
      if (!f.effect || !f.effect.type) add('facilities', `${p}.effect.type`, '不能为空')
      if (!isFiniteNumber(f.effect?.perLevel) || f.effect.perLevel <= 0) add('facilities', `${p}.effect.perLevel`, '必须 > 0')
      if (!isFiniteNumber(f.costGrowth) || f.costGrowth < 1) add('facilities', `${p}.costGrowth`, '必须 >= 1')
      if (!isFiniteNumber(f.powerUse) || f.powerUse < 0) add('facilities', `${p}.powerUse`, '必须 >= 0')
      for (const [resId, amount] of Object.entries(f.baseCost ?? {})) {
        if (!resIds.has(resId)) add('facilities', `${p}.baseCost.${resId}`, '引用了不存在的资源')
        if (!isFiniteNumber(amount) || amount < 0) add('facilities', `${p}.baseCost.${resId}`, '必须 >= 0')
      }
      for (const [resId, amount] of Object.entries(f.upkeep ?? {})) {
        if (!resIds.has(resId)) add('facilities', `${p}.upkeep.${resId}`, '引用了不存在的资源')
        if (!isFiniteNumber(amount) || amount < 0) add('facilities', `${p}.upkeep.${resId}`, '必须 >= 0')
      }
    }
  }

  // ---------- axes ----------
  if (!t.axes || !Array.isArray(t.axes.axes)) {
    add('axes', 'axes', '缺失或不是数组')
  } else {
    if (t.axes.axes.length !== 3) {
      add('axes', 'axes.length', `期望 3 条轴，实际 ${t.axes.axes.length}`)
    }
    const axisIds = new Set<string>()
    for (const a of t.axes.axes) {
      const p = `axes.${a.id || '(no-id)'}`
      if (!a.id) add('axes', 'axes[].id', '不能为空')
      if (axisIds.has(a.id)) add('axes', p, 'id 重复')
      axisIds.add(a.id)
      if (!a.name) add('axes', `${p}.name`, '不能为空')
      const stages = a.stages ?? []
      if (stages.length !== 5) add('axes', `${p}.stages`, `期望 5 段，实际 ${stages.length}`)
      if (stages.length > 0 && stages[0].threshold !== 0) add('axes', `${p}.stages[0].threshold`, '第一段阈值必须为 0')
      for (let i = 1; i < stages.length; i++) {
        if (!isFiniteNumber(stages[i].threshold)) {
          add('axes', `${p}.stages[${i}].threshold`, '必须是数字')
        } else if (stages[i].threshold <= stages[i - 1].threshold) {
          add('axes', `${p}.stages[${i}].threshold`, '阈值必须严格递增')
        }
      }
    }
  }

  // ---------- loot ----------
  if (!t.loot || !Array.isArray(t.loot.rarities)) {
    add('loot', 'rarities', '缺失或不是数组')
  } else {
    if (t.loot.rarities.length !== 5) {
      add('loot', 'rarities.length', `期望 5 档稀有度，实际 ${t.loot.rarities.length}`)
    }
    const ids = new Set<string>()
    for (const r of t.loot.rarities) {
      if (!r.id) add('loot', 'rarities[].id', '不能为空')
      if (ids.has(r.id)) add('loot', `rarities.${r.id}`, 'id 重复')
      ids.add(r.id)
      if (!isFiniteNumber(r.weight) || r.weight <= 0) add('loot', `rarities.${r.id}.weight`, '必须 > 0')
    }
    const rarityIds = t.loot.rarities.map((r) => r.id)

    // 每个深度一行显式分布，合计必须为 100
    for (let d = 1; d <= 5; d++) {
      const row = t.loot.distributions?.[String(d)]
      if (!row) {
        add('loot', `distributions.${d}`, '缺失该深度的分布')
        continue
      }
      let sum = 0
      for (const id of rarityIds) {
        const v = row[id]
        if (!isFiniteNumber(v) || v < 0) add('loot', `distributions.${d}.${id}`, '必须 >= 0')
        else sum += v
      }
      if (Math.abs(sum - 100) > 0.5) {
        add('loot', `distributions.${d}`, `合计必须为 100，实际 ${sum.toFixed(2)}`)
      }
    }

    // 单调性：最低稀有度随深度不增，其余随深度不减
    for (const id of rarityIds) {
      const isLowest = id === rarityIds[0]
      for (let d = 2; d <= 5; d++) {
        const prev = t.loot.distributions?.[String(d - 1)]?.[id]
        const cur = t.loot.distributions?.[String(d)]?.[id]
        if (!isFiniteNumber(prev) || !isFiniteNumber(cur)) continue
        if (isLowest && cur > prev + 1e-9) {
          add('loot', `distributions.${d}.${id}`, '最低稀有度应随深度不增')
        }
        if (!isLowest && cur < prev - 1e-9) {
          add('loot', `distributions.${d}.${id}`, '高稀有度应随深度不减')
        }
      }
    }
  }

  // ---------- disasters（W2 外置） ----------
  if (!t.disasters || !Array.isArray(t.disasters.shared)) {
    add('disasters', 'shared', '缺失或不是数组')
  } else {
    const dIds = new Set<string>()
    if (t.disasters.shared.length !== 8) {
      add('disasters', 'shared.length', `期望 8 种共享灾变，实际 ${t.disasters.shared.length}`)
    }
    for (const d of t.disasters.shared) {
      const p = `shared.${d.id || '(no-id)'}`
      if (!d.id) add('disasters', 'shared[].id', '不能为空')
      if (dIds.has(d.id)) add('disasters', p, 'id 重复')
      dIds.add(d.id)
      if (!d.name) add('disasters', `${p}.name`, '不能为空')
      if (!facIds.has(d.mitigatedBy)) add('disasters', `${p}.mitigatedBy`, '引用了不存在的设施')
      const eff = d.effect ?? {}
      if (eff.resource && !resIds.has(eff.resource)) add('disasters', `${p}.effect.resource`, '引用了不存在的资源')
      if (eff.ratio !== undefined && (!isFiniteNumber(eff.ratio) || eff.ratio < 0 || eff.ratio > 1)) {
        add('disasters', `${p}.effect.ratio`, '必须在 [0,1]')
      }
    }
    for (const mode of DIFFICULTIES) {
      const ex = t.disasters.exclusive?.[mode]
      if (!ex) {
        add('disasters', `exclusive.${mode}`, '缺失该难度的专属灾变')
        continue
      }
      if (!ex.name) add('disasters', `exclusive.${mode}.name`, '不能为空')
      if (dIds.has(ex.id)) add('disasters', `exclusive.${mode}.id`, `与共享灾变 id 冲突：${ex.id}`)
      if (!facIds.has(ex.mitigatedBy)) add('disasters', `exclusive.${mode}.mitigatedBy`, '引用了不存在的设施')
    }
  }

  // ---------- attributes（W2） ----------
  const attrIds = new Set<string>()
  if (!t.attributes || !Array.isArray(t.attributes.attributes)) {
    add('attributes', 'attributes', '缺失或不是数组')
  } else {
    for (const a of t.attributes.attributes) {
      const p = `attributes.${a.id || '(no-id)'}`
      if (!a.id) add('attributes', 'attributes[].id', '不能为空')
      if (attrIds.has(a.id)) add('attributes', p, 'id 重复')
      attrIds.add(a.id)
      if (!a.name) add('attributes', `${p}.name`, '不能为空')
      if (!isFiniteNumber(a.baseCap) || a.baseCap <= 0) add('attributes', `${p}.baseCap`, '必须 > 0')
      if (!isFiniteNumber(a.capGrowthPerStage) || a.capGrowthPerStage < 0) add('attributes', `${p}.capGrowthPerStage`, '必须 >= 0')
      if (!isFiniteNumber(a.startRatio) || a.startRatio < 0 || a.startRatio > 1) add('attributes', `${p}.startRatio`, '必须在 [0,1]')
      if (!isFiniteNumber(a.weight) || a.weight < 0) add('attributes', `${p}.weight`, '必须 >= 0')
    }
    const wsum = t.attributes.attributes.reduce((s, a) => s + (isFiniteNumber(a.weight) ? a.weight : 0), 0)
    if (Math.abs(wsum - 1) > 0.01) add('attributes', 'attributes[].weight', `权重合计必须为 1，实际 ${wsum.toFixed(3)}`)

    const m = t.attributes.capScale?.stageMultiplier
    if (!Array.isArray(m) || m.length !== 5) {
      add('attributes', 'capScale.stageMultiplier', '长度必须为 5（对应五个阶段）')
    } else {
      for (let i = 0; i < m.length; i++) {
        if (!isFiniteNumber(m[i]) || m[i] <= 0) add('attributes', `capScale.stageMultiplier[${i}]`, '必须 > 0')
        if (i > 0 && isFiniteNumber(m[i]) && isFiniteNumber(m[i - 1]) && m[i] < m[i - 1]) {
          add('attributes', `capScale.stageMultiplier[${i}]`, '必须随阶段递增')
        }
      }
    }
  }

  // ---------- items（W2） ----------
  if (!t.items || !t.items.durability) {
    add('items', '', '缺失或缺少 durability 段')
  } else {
    const d = t.items.durability
    if (!isFiniteNumber(d.min) || d.min < 0) add('items', 'durability.min', '必须 >= 0')
    if (!isFiniteNumber(d.max) || d.max <= d.min) add('items', 'durability.max', '必须大于 min')
    if (!isFiniteNumber(d.combatMultiplierFloor) || d.combatMultiplierFloor <= 0 || d.combatMultiplierFloor > 1) {
      add('items', 'durability.combatMultiplierFloor', '必须在 (0,1]')
    }
    if (!isFiniteNumber(d.repairMaxRatio) || d.repairMaxRatio <= 0 || d.repairMaxRatio >= 1) {
      add('items', 'durability.repairMaxRatio', '必须在 (0,1) 内 —— 完好度不允许修回 100%')
    }
    if (!isFiniteNumber(d.degradePerBattle) || d.degradePerBattle <= 0) add('items', 'durability.degradePerBattle', '必须 > 0')

    if (!Array.isArray(t.items.slots) || t.items.slots.length !== 8) {
      add('items', 'slots', `必须为 8 个装备槽，实际 ${t.items.slots?.length ?? 0}`)
    } else {
      for (const s of t.items.slots) {
        if (!t.items.slotsDisplay?.[s]) add('items', `slotsDisplay.${s}`, '缺少显示名')
      }
    }

    if (!t.items.variants || t.items.variants.slotCount !== 2) {
      add('items', 'variants.slotCount', '变异槽数量必须为 2（C1 定案）')
    } else {
      if (t.items.variants.list.length !== 2) add('items', 'variants.list', '必须有两条变异路线（A9 定案）')
      if (!isFiniteNumber(t.items.variants.setBonusMultiplier) || t.items.variants.setBonusMultiplier < 1) {
        add('items', 'variants.setBonusMultiplier', '必须 >= 1')
      }
    }

    if (!Array.isArray(t.items.medicines) || t.items.medicines.length === 0) {
      add('items', 'medicines', '必须至少一种药品')
    } else {
      for (const med of t.items.medicines) {
        if (!med.id) add('items', 'medicines[].id', '不能为空')
        if (!attrIds.has(med.restores)) add('items', `medicines.${med.id}.restores`, '引用了不存在的属性')
        if (!isFiniteNumber(med.capRestore) || med.capRestore <= 0) add('items', `medicines.${med.id}.capRestore`, '必须 > 0')
      }
    }

    const parts = t.items.parts
    if (!parts) {
      add('items', 'parts', '缺失')
    } else {
      const rarityIds = (t.loot?.rarities ?? []).map((r) => r.id)
      for (const rid of rarityIds) {
        if (!isFiniteNumber(parts.maxAffixesByRarity?.[rid])) {
          add('items', `parts.maxAffixesByRarity.${rid}`, '缺少该稀有度的词条上限')
        }
      }
      if (!isFiniteNumber(parts.scrapYieldRatio) || parts.scrapYieldRatio < 0 || parts.scrapYieldRatio > 1) {
        add('items', 'parts.scrapYieldRatio', '必须在 [0,1]')
      }
    }
  }

  // ---------- W3–W7 新增的内容表 ----------
  try {
    issues.push(...validateContentTables(t))
  } catch (err) {
    add('content', '', `内容表结构损坏，无法完成校验：${err instanceof Error ? err.message : String(err)}`)
  }

  return issues
}

/** 校验失败时抛出带明细的错误，方便在启动时快速定位 */
export function assertTablesValid(t: Tables): void {
  const issues = validateTables(t)
  if (issues.length === 0) return
  const lines = issues.map((i) => `  [${i.table}] ${i.path}: ${i.message}`)
  throw new Error(`数据表校验失败（${issues.length} 项）：\n${lines.join('\n')}`)
}
