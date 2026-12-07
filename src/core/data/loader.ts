/**
 * 数据表加载。
 *
 * 关键设计（见 02-技术架构 第 3 节硬规则 2）：
 * core 层**不直接读文件**，而是由调用方注入 readText。
 * - 在 Node（模拟器）里注入 fs
 * - 在浏览器里注入 fetch / 静态导入
 * 这样同一份加载逻辑可以被两边复用，也能在测试里注入假数据。
 */

import type { Tables } from '../types.ts'
import { validateTables } from './validate.ts'
import type { Issue } from './validate.ts'

export interface TableSources {
  /** 读取相对项目根目录的文本文件 */
  readText(relPath: string): string
}

export interface LoadResult {
  tables: Tables
  issues: Issue[]
}

function readJson<T>(src: TableSources, path: string): T {
  const text = src.readText(path)
  try {
    return JSON.parse(text) as T
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`JSON 解析失败：${path}\n${msg}`)
  }
}

export function loadTables(src: TableSources, baseDir = 'assets/data'): LoadResult {
  const join = (name: string) => `${baseDir}/${name}.json`

  const tables: Tables = {
    constants: readJson(src, join('constants')),
    resources: readJson(src, join('resources')),
    facilities: readJson(src, join('facilities')),
    axes: readJson(src, join('axes')),
    loot: readJson(src, join('loot')),
    attributes: readJson(src, join('attributes')),
    items: readJson(src, join('items')),
    disasters: readJson(src, join('disasters')),
  }

  return { tables, issues: validateTables(tables) }
}
