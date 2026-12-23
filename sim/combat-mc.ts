// 战斗平衡探针：不同成长阶段 × 装备档位 的玩家，对上各深度的敌人，胜率是多少
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadTables } from '../src/core/data/loader.ts'
import { createNewGame } from '../src/core/game/state.ts'
import { createRng } from '../src/core/rng.ts'
import { growOnStageUp } from '../src/core/progression/axes.ts'
import { applyStage } from '../src/core/attributes/attributes.ts'
import { rollGear } from '../src/core/items/gear.ts'
import { equipItem } from '../src/core/items/gear.ts'
import { playerCombatant, playerPower } from '../src/core/combat/stats.ts'
import { resolveBattle } from '../src/core/combat/combat.ts'
import type { GameState } from '../src/core/types.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const { tables } = loadTables({ readText: (p: string) => readFileSync(join(root, p), 'utf8') })
const rng = createRng(11)

function build(stage: number, tier: number, rarity: string, withMut: boolean): GameState {
  const s = createNewGame(tables)
  growOnStageUp(s.attributes, tables.attributes, 1, stage)
  applyStage(s.attributes, tables.attributes, stage)
  s.counters['playerStage'] = stage
  const rng2 = createRng(stage * 10 + tier)
  for (const base of tables.gear.bases) {
    if (base.tier > tier) continue
    const g = rollGear(tables, tier, rng2, { baseId: base.id, rarity, pristine: true })
    s.inventory.push(g)
    equipItem(s, tables, g.id)
  }
  if (withMut) {
    const pool = tables.mutations.list.filter((m) => m.tier === tier).slice(0, 2)
    s.mutations = [pool[0]?.id ?? null, pool[1]?.id ?? null]
  }
  return s
}

const atk = tables.constants.combat.atkPerPower
const N = 400
console.log(`atkPerPower = ${atk}`)
console.log('阶段 装备 变异  战力 | 各深度普通敌人胜率 → 各深度头目胜率')
for (let stage = 1; stage <= 5; stage++) {
  for (const tier of [Math.max(1, stage - 1), stage]) {
    for (const withMut of [false, true]) {
      const s = build(stage, tier, 'white', withMut)
      const p = playerPower(s, tables)
      const row: string[] = []
      for (let depth = 1; depth <= 5; depth++) {
        const regs = tables.regions.regions.find((r) => r.depth === depth)!
        let wins = 0
        for (const id of regs.enemies) for (let i = 0; i < N / regs.enemies.length; i++) {
          const e = tables.enemies.enemies.find((x) => x.id === id)!
          const fresh = build(stage, tier, 'white', withMut)
          const r = resolveBattle(playerCombatant(fresh, tables), e, tables.constants.combat, rng)
          if (r.outcome === 'win') wins++
          if (r.outcome === 'draw') wins += 0.5
        }
        row.push(`${depth}:${((wins / N) * 100).toFixed(0)}`)
      }
      const boss = tables.quests.dungeons.find((d) => d.kind === 'main' && d.depth === tier)?.encounters.at(-1)
      let bw = 0
      if (boss) for (let i = 0; i < N; i++) {
        const e = tables.enemies.enemies.find((x) => x.id === boss)!
        const fresh = build(stage, tier, 'white', withMut)
        const r = resolveBattle(playerCombatant(fresh, tables), e, tables.constants.combat, rng)
        if (r.outcome === 'win') bw++
      }
      console.log(`  ${stage}   T${tier}  ${withMut ? '有' : '无'}  ${String(Math.round(p)).padStart(5)} | ${row.join('  ')} | 头目T${tier}: ${boss ? ((bw / N) * 100).toFixed(0) : '-'}  hp=${playerCombatant(s, tables).maxHp}`)
    }
  }
}
