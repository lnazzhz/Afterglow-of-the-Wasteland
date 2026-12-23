/**
 * 数据表校验入口。
 *
 * 用法：node sim/validate.ts
 * 输出全部校验问题；有问题时以非零状态退出，可以直接放进提交前检查。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadTables } from '../src/core/data/loader.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const { issues } = loadTables({
  readText(relPath: string) {
    return readFileSync(join(root, relPath), 'utf8')
  },
})

if (issues.length === 0) {
  console.log('数据表校验通过：0 个问题。')
} else {
  console.log(`数据表校验发现 ${issues.length} 个问题：`)
  for (const i of issues) console.log(`  [${i.table}] ${i.path}: ${i.message}`)
  process.exitCode = 1
}
