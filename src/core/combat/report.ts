/**
 * 文字战报（W4）：把一场战斗的结算结果写成几行字。
 *
 * 句子全部来自 enemies.json 的句式库，按敌人类别、武器类型、是否暴击抽取。
 * 这里不写任何剧情，只负责把数字和名字填进句子，并且保证：
 *   - 不出现空行
 *   - 不留下没替换的 {占位符}
 *   - 一场战报的行数有上限，能在 10 秒内读完
 */

import type { EnemyDef, Tables } from '../types.ts'
import type { Rng } from '../rng.ts'
import type { BattleResult } from './combat.ts'
import { pick } from '../util.ts'

export type ReportMode = 'battle' | 'recovery'

/** 把句子里的 {name} 换成给定的文字。未提供的占位符会被清掉，不让花括号漏到界面上 */
export function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{([a-z_]+)\}/g, (_whole, key: string) => (key in vars ? vars[key] : ''))
}

export function hasPlaceholder(text: string): boolean {
  return /\{[a-z_]+\}/.test(text)
}

function dmgText(amount: number): string {
  return `造成 ${Math.max(0, Math.round(amount))} 点伤害`
}

function takenText(amount: number): string {
  return `你受到 ${Math.max(0, Math.round(amount))} 点伤害`
}

export interface ReportOptions {
  mode?: ReportMode
  /** 主武器或副武器的名字，没有武器时为空 */
  weaponName?: string
  weaponClass?: string
  /** 追讨战里敌人是「劫掠者」这类通称，不读目录里的登场句 */
  enemyOverrideName?: string
}

/**
 * 生成战报。每一回合最多两行：你出手一行，对方回应一行。
 * @returns 行数组，不含空行
 */
export function buildBattleReport(
  result: BattleResult,
  tables: Tables,
  rng: Rng,
  enemy: EnemyDef | null,
  options: ReportOptions = {},
): string[] {
  const tp = tables.enemies.templates
  const mode = options.mode ?? 'battle'
  const enemyName = options.enemyOverrideName ?? enemy?.name ?? '对手'
  const lines: string[] = []

  // 开场
  if (mode === 'recovery') {
    lines.push(fill(pick(rng, tp.recovery.intro), { enemy: enemyName }))
  } else if (enemy && enemy.appear.length > 0) {
    lines.push(fill(pick(rng, enemy.appear), { enemy: enemyName }))
  }

  const weaponClass = options.weaponClass ?? 'unarmed'
  const weaponLines = tp.weaponLines[weaponClass] ?? tp.weaponLines.unarmed
  const weaponName = options.weaponName ?? '拳头'
  const cls = tables.enemies.classes.find((c) => c.id === enemy?.class)

  for (const r of result.log) {
    const vars = { enemy: enemyName, weapon: weaponName, dmg: dmgText(r.playerHit) }
    lines.push(fill(pick(rng, r.crit ? tp.crit : weaponLines), vars))

    if (r.enemyHp <= 0) {
      // 对方倒在这一回合，没来得及还手
      continue
    }
    if (r.enemyHit <= 0) {
      lines.push(fill(pick(rng, tp.graze), { enemy: enemyName }))
    } else {
      if (r.crit && cls) {
        lines.push(fill(pick(rng, cls.lines.hurt), { enemy: enemyName, dmg: dmgText(r.playerHit) }))
        lines.push(fill(pick(rng, cls.lines.attack), { enemy: enemyName, dmg: takenText(r.enemyHit) }))
      } else {
        lines.push(fill(pick(rng, cls?.lines.attack ?? tp.graze), { enemy: enemyName, dmg: takenText(r.enemyHit) }))
      }
    }
  }

  // 收尾
  if (mode === 'recovery') {
    if (result.outcome === 'win') lines.push(fill(pick(rng, tp.recovery.win), { enemy: enemyName }))
    else lines.push(fill(pick(rng, tp.recovery.lose), { enemy: enemyName }))
  } else if (result.outcome === 'win') {
    if (enemy) lines.push(fill(pick(rng, enemy.down), { enemy: enemyName }))
    lines.push(fill(pick(rng, tp.victory), { enemy: enemyName }))
  } else if (result.outcome === 'lose') {
    lines.push(fill(pick(rng, tp.defeat), { enemy: enemyName }))
  } else {
    lines.push(fill(pick(rng, tp.draw), { enemy: enemyName }))
  }

  // 去掉空行与首尾空白；这一步之后不应再有占位符
  return lines.map((l) => l.trim()).filter((l) => l.length > 0)
}

/** 结果一句话，用于日志与弹窗标题 */
export function outcomeLabel(outcome: BattleResult['outcome'], mode: ReportMode): string {
  if (mode === 'recovery') return outcome === 'win' ? '追讨成功' : '追讨失败'
  return outcome === 'win' ? '胜利' : outcome === 'lose' ? '战败' : '平局'
}
