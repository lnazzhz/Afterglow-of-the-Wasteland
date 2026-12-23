/**
 * 重新生成 src/core/data/required-constants.ts。
 *
 * 它记录了 constants.json 里所有必须是数字的路径。启动时校验器逐个检查，
 * 少一个数字就报错，而不是让游戏在某个角落悄悄算出 NaN。
 *
 * 用法：node scripts/gen-required-constants.ts
 * 改了 constants.json 的结构之后运行一次，然后提交生成结果。
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('..', import.meta.url))
const data = JSON.parse(readFileSync(join(root, 'assets/data/constants.json'), 'utf8')) as Record<string, unknown>

/** 这些键是给人看的说明文字，不参与校验 */
const NOTES = new Set(['note', 'note2', 'burstNote'])

function walk(node: unknown, prefix: string, out: string[]): void {
  if (!node || typeof node !== 'object') return
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (NOTES.has(key)) continue
    const path = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'number') {
      out.push(path)
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${path}[${index}]`, out))
    } else if (value && typeof value === 'object') {
      walk(value, path, out)
    }
  }
}

const paths: string[] = []
walk(data, '', paths)

const lines = [
  '/**',
  ' * constants.json 里必须存在、而且必须是有限数字的全部路径。',
  ' * 由 scripts/gen-required-constants.ts 生成，不要手改。',
  ' * 少一个数字，启动时就会报错，而不是在游戏里悄悄算出 NaN。',
  ' */',
  '',
  'export const REQUIRED_NUMBERS: string[] = [',
]
for (const p of paths) lines.push(`  '${p}',`)
lines.push(']', '')

writeFileSync(join(root, 'src/core/data/required-constants.ts'), lines.join('\n'), 'utf8')
console.log(`已生成 ${paths.length} 条数字路径 → src/core/data/required-constants.ts`)
