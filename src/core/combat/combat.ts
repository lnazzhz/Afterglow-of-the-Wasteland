/**
 * 自动战斗结算（W4 组 3）。
 *
 * 玩家不做任何操作：装备、变异、战术在开打前定好，回合里只有结算。
 *   - 一场固定在 roundsMin–roundsMax 回合之间（3–6 回合）
 *   - 前 roundsMin 回合双方都至少留 1 点生命，保证不会「一回合结束」
 *   - 没有人倒下时，比谁剩下的生命比例更高；差距太小算平局
 *   - 伤害带随机浮动，暴击有额外倍率
 *
 * 这个模块只算数，不生成文字；文字在 report.ts。
 */

import type { CombatCfg, EnemyDef, Tables } from '../types.ts'
import type { Rng } from '../rng.ts'
import type { Combatant } from './stats.ts'

export type BattleOutcome = 'win' | 'lose' | 'draw'

export interface RoundRecord {
  round: number
  /** 玩家这一回合造成的伤害，0 表示没打中 */
  playerHit: number
  enemyHit: number
  crit: boolean
  playerHp: number
  enemyHp: number
}

export interface BattleResult {
  outcome: BattleOutcome
  rounds: number
  log: RoundRecord[]
  playerHpLeft: number
  enemyHpLeft: number
  /** 玩家在这场战斗里损失的生命 */
  playerHpLost: number
}

/** 一次攻击的伤害：防守方的防御按 def / (def + K) 减免 */
export function damageDealt(atk: number, defenderDef: number, cfg: CombatCfg, critChance: number, rng: Rng): { dmg: number; crit: boolean } {
  const variance = cfg.varianceMin + rng.next() * (cfg.varianceMax - cfg.varianceMin)
  // 防御与攻击同比例增长：K 乘的是攻击方的攻击，所以同样的攻防比在任何阶段减伤相同
  const reduction = defenderDef / (defenderDef + cfg.defenseK * atk)
  const crit = rng.next() < critChance
  const raw = atk * variance * (1 - reduction) * (crit ? cfg.critMult : 1)
  return { dmg: Math.max(1, Math.round(raw)), crit }
}

/**
 * 结算一场战斗。
 * @param player 玩家的战斗属性（已含战术与变异加成）
 * @param enemy 敌人目录条目
 */
export function resolveBattle(player: Combatant, enemy: EnemyDef, cfg: CombatCfg, rng: Rng): BattleResult {
  let playerHp = player.hp
  let enemyHp = enemy.hp
  const startHp = player.hp
  const log: RoundRecord[] = []
  let outcome: BattleOutcome = 'draw'
  let rounds = 0

  for (let round = 1; round <= cfg.roundsMax; round++) {
    rounds = round
    const early = round < cfg.roundsMin

    // 玩家出手
    let atkMult = 1
    if (player.burstRounds > 0) atkMult = round <= player.burstRounds ? player.burstAtkMult : player.lateAtkMult
    const hit = damageDealt(player.atk * atkMult, enemy.def, cfg, player.crit, rng)
    enemyHp = early ? Math.max(1, enemyHp - hit.dmg) : Math.max(0, enemyHp - hit.dmg)

    // 敌人出手（它还站着的话）
    let taken = 0
    if (enemyHp > 0) {
      taken = damageDealt(enemy.atk, player.def, cfg, cfg.critChance * cfg.enemyCritFactor, rng).dmg
      playerHp = early ? Math.max(1, playerHp - taken) : Math.max(0, playerHp - taken)
    }

    log.push({ round, playerHit: hit.dmg, enemyHit: taken, crit: hit.crit, playerHp, enemyHp })

    if (enemyHp <= 0) {
      outcome = 'win'
      break
    }
    if (playerHp <= 0) {
      outcome = 'lose'
      break
    }
  }

  if (outcome === 'draw') {
    const margin = cfg.drawMargin
    const diff = playerHp / Math.max(1, player.maxHp) - enemyHp / Math.max(1, enemy.hp)
    if (diff > margin) outcome = 'win'
    else if (diff < -margin) outcome = 'lose'
  }

  return { outcome, rounds, log, playerHpLeft: playerHp, enemyHpLeft: enemyHp, playerHpLost: Math.max(0, startHp - playerHp) }
}

/** 批量模拟用的快捷入口：返回胜率（平局算一半） */
export function winRate(player: Combatant, enemy: EnemyDef, tables: Tables, rng: Rng, battles: number): number {
  let score = 0
  for (let i = 0; i < battles; i++) {
    const r = resolveBattle(player, enemy, tables.constants.combat, rng)
    score += r.outcome === 'win' ? 1 : r.outcome === 'draw' ? 0.5 : 0
  }
  return score / battles
}
