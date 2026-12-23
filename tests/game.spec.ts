/**
 * 核心规则测试（Vitest）。
 *
 * 与 sim/selftest.ts 覆盖同一批不变量——自检脚本可以在没有依赖的机器上跑，
 * 这里则是开发时的回归网。数据表来自 assets/data 的真实内容。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { loadTables } from '../src/core/data/loader.ts'
import type { TableSources } from '../src/core/data/loader.ts'
import { createNewGame } from '../src/core/game/state.ts'
import { createRng } from '../src/core/rng.ts'
import { rollGear, gearStats, equipItem, dismantleItem } from '../src/core/items/gear.ts'
import { installMutation, mutationPowerTotal, canInstall } from '../src/core/items/mutations.ts'
import { playerCombatant, playerPower } from '../src/core/combat/stats.ts'
import { resolveBattle } from '../src/core/combat/combat.ts'
import { buildBattleReport } from '../src/core/combat/report.ts'
import { serialize, deserialize, roundTripConsistent } from '../src/core/save/save.ts'
import { planPower, capacityOf, applyRates, tryUpgrade } from '../src/core/economy/production.ts'
import { applyHourlyConditions } from '../src/core/survival/conditions.ts'
import { runBot } from '../sim/bot.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const sources: TableSources = {
  readText(relPath: string) {
    return readFileSync(join(root, relPath), 'utf8')
  },
}
const { tables, issues } = loadTables(sources)

describe('数据表', () => {
  it('正式数据表零问题', () => {
    expect(issues).toEqual([])
  })

  it('17 张表全部加载', () => {
    for (const name of ['constants', 'resources', 'facilities', 'axes', 'loot', 'attributes', 'items', 'disasters', 'actions', 'gear', 'mutations', 'enemies', 'regions', 'survivors', 'recipes', 'quests', 'radio', 'achievements']) {
      expect(tables[name as keyof typeof tables], `缺少 ${name}`).toBeTruthy()
    }
  })
})

describe('存档', () => {
  it('往返一致：存 -> 读 -> 再存，逐字相同', () => {
    const state = createNewGame(tables, 'standard', 7)
    expect(roundTripConsistent(state)).toBe(true)
  })

  it('随机数状态随存档保存', () => {
    const state = createNewGame(tables, 'standard', 7)
    const loaded = deserialize(serialize(state))
    expect(loaded.ok).toBe(true)
    expect(loaded.state?.rngState).toBe(state.rngState)
  })

  it('版本不符时拒绝读档', () => {
    const state = createNewGame(tables)
    const bad = deserialize(serialize(state).replace(state.version, '0.0.1'))
    expect(bad.ok).toBe(false)
    expect(bad.reason).toContain('版本')
  })

  it('残缺存档被拒绝', () => {
    expect(deserialize('{"version":"' + createNewGame(tables).version + '"}').ok).toBe(false)
    expect(deserialize('不是 json').ok).toBe(false)
  })
})

describe('战斗', () => {
  it('回合数在 3–6 之间，且保底回合内不倒人', () => {
    const state = createNewGame(tables)
    const enemy = tables.enemies.enemies[0]
    const cfg = tables.constants.combat
    for (let seed = 1; seed <= 20; seed++) {
      const r = resolveBattle(playerCombatant(state, tables), enemy, cfg, createRng(seed))
      expect(r.rounds).toBeGreaterThanOrEqual(cfg.roundsMin)
      expect(r.rounds).toBeLessThanOrEqual(cfg.roundsMax)
      expect(r.log.slice(0, cfg.roundsMin - 1).every((l) => l.playerHp >= 1 && l.enemyHp >= 1)).toBe(true)
    }
  })

  it('同种子结果完全一致（防读档刷）', () => {
    const state = createNewGame(tables)
    const enemy = tables.enemies.enemies[0]
    const a = resolveBattle(playerCombatant(state, tables), enemy, tables.constants.combat, createRng(3))
    const b = resolveBattle(playerCombatant(state, tables), enemy, tables.constants.combat, createRng(3))
    expect(a).toEqual(b)
  })

  it('战报没有占位符与空行', () => {
    const state = createNewGame(tables)
    const enemy = tables.enemies.enemies[0]
    const r = resolveBattle(playerCombatant(state, tables), enemy, tables.constants.combat, createRng(5))
    const report = buildBattleReport(r, tables, createRng(9), enemy, { weaponClass: 'blunt', weaponName: '钢管' })
    expect(report.length).toBeGreaterThan(0)
    for (const line of report) {
      expect(line.trim()).toBe(line)
      expect(line).not.toMatch(/\{[a-z_]+\}/)
    }
  })
})

describe('装备与变异', () => {
  it('随机生成的装备合法', () => {
    const rng = createRng(11)
    for (let i = 0; i < 100; i++) {
      const g = rollGear(tables, rng.int(1, 6), rng)
      const base = tables.gear.bases.find((b) => b.id === g.baseId)
      expect(base).toBeTruthy()
      expect(base!.slot).toBe(g.slot)
      expect(g.parts.length).toBeLessThanOrEqual(tables.items.parts.maxAffixesByRarity[g.rarity])
    }
  })

  it('词条强度受工坊压制（X1），压制而不是丢弃（E5）', () => {
    const g = rollGear(tables, 3, createRng(2), { baseId: 'axe_fire', rarity: 'blue', pristine: true })
    const withAffix = structuredClone(g)
    withAffix.parts.push({ id: 'honed', slot: 'primary', stat: 'atk', value: 6 })
    const bare = gearStats(g, tables, 0)
    const capped = gearStats(withAffix, tables, 0)
    const full = gearStats(withAffix, tables, 5)
    expect(capped.atk).toBeCloseTo(bare.atk, 5)
    expect(full.atk).toBeGreaterThan(bare.atk)
  })

  it('穿脱装备往返一致', () => {
    const state = createNewGame(tables)
    const g = rollGear(tables, 1, createRng(3), { baseId: 'cap_baseball', pristine: true })
    state.inventory.push(g)
    equipItem(state, tables, g.id)
    expect(state.equipment['head']?.id).toBe(g.id)
    expect(state.inventory).toHaveLength(0)
  })

  it('拆解必定回收零件', () => {
    const g = rollGear(tables, 1, createRng(4), { baseId: 'screwdriver', pristine: true })
    const dm = dismantleItem(g, tables)
    expect(dm.ok).toBe(true)
    if (dm.ok) expect(dm.gained['parts']).toBeGreaterThan(0)
  })

  it('变异不可卸下、不可重复，同系集满有套装加成', () => {
    const state = createNewGame(tables)
    state.mutationSamples.push('p_gland')
    expect(canInstall(state, 'p_gland', tables).ok).toBe(true)
    expect(installMutation(state, 'p_gland', tables)).toBe(true)
    state.mutationSamples.push('p_gland')
    expect(installMutation(state, 'p_gland', tables)).toBe(false)
    state.mutations = ['p_gland', 'r_skin']
    const mixed = mutationPowerTotal(state, tables)
    state.mutations = ['p_gland', 'p_fiber']
    const sameLine = mutationPowerTotal(state, tables)
    expect(sameLine).toBeGreaterThan(mixed)
  })
})

describe('经济', () => {
  it('电力不足时按优先级供电', () => {
    const lv = { power: 1, water: 2, farm: 2 }
    const full = planPower(tables, lv, 999, 1)
    expect(Object.values(full.ratio).every((r) => r === 1)).toBe(true)
    const dark = planPower(tables, lv, 0, 1)
    expect(Object.values(dark.ratio).every((r) => r === 0)).toBe(true)
    const tight = planPower(tables, lv, 1, 1)
    expect(tight.ratio['water']).toBeGreaterThanOrEqual(tight.ratio['farm'] ?? 0)
  })

  it('资源不会为负或 NaN', () => {
    const state = createNewGame(tables)
    for (let i = 0; i < 30; i++) applyRates(state, tables, 1)
    for (const v of Object.values(state.resources)) {
      expect(Number.isFinite(v)).toBe(true)
      expect(v).toBeGreaterThanOrEqual(0)
    }
  })

  it('升级设施消耗资源', () => {
    const state = createNewGame(tables)
    const metalBefore = state.resources['metal']
    expect(tryUpgrade(state, tables, 'power')).toBe('power')
    expect(state.facilityLevels['power']).toBe(1)
    expect(state.resources['metal']).toBeLessThan(metalBefore)
  })

  it('仓储上限随仓库与基地阶段放大', () => {
    const base = capacityOf(tables, {}, 'metal')
    const bigger = capacityOf(tables, { warehouse: 3 }, 'metal')
    expect(bigger).toBeGreaterThan(base)
  })
})

describe('生存', () => {
  it('五条卡点结算后仍在 0–100', () => {
    const state = createNewGame(tables)
    for (let i = 0; i < 24; i++) applyHourlyConditions(state, tables, { fed: i % 2 === 0, watered: i % 3 === 0, medicalLevel: 1 })
    for (const id of ['trauma', 'infection', 'hunger', 'thirst', 'radiation']) {
      const v = (state as unknown as Record<string, number>)[id]
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(100)
    }
  })
})

describe('机器人通关（冒烟）', () => {
  it('200 天不出现 NaN，存活且主线在推进', () => {
    const report = runBot(tables, { mode: 'standard', seed: 1234, days: 200, actionsPerDay: 24, patrolShare: 0.5, dungeonMargin: 0.8, patrolMargin: 1.0, upgradesPerDay: 3 })
    const { state } = report
    expect(state.alive).toBe(true)
    expect(state.questIndex).toBeGreaterThan(3)
    for (const v of Object.values(state.resources)) expect(Number.isFinite(v)).toBe(true)
    expect(playerPower(state, tables)).toBeGreaterThan(100)
  })
})
