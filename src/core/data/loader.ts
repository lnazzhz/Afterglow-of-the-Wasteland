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

/** 全部数据表的名字。Node 端按它读文件，浏览器端按它做静态导入，两边用同一份清单 */
export const TABLE_NAMES = [
  'constants',
  'resources',
  'facilities',
  'axes',
  'loot',
  'attributes',
  'items',
  'disasters',
  'actions',
  'gear',
  'mutations',
  'enemies',
  'regions',
  'survivors',
  'recipes',
  'quests',
  'radio',
  'achievements',
] as const

export type TableName = (typeof TABLE_NAMES)[number]

/** 把已经解析好的各张表拼成 Tables 并校验。浏览器端走静态导入时用它 */
export function assembleTables(raw: Record<string, unknown>, baseDir = 'assets/data'): LoadResult {
  const missing = TABLE_NAMES.filter((name) => raw[name] === undefined || raw[name] === null)
  if (missing.length > 0) {
    throw new Error(`缺少数据表：${missing.map((m) => `${baseDir}/${m}.json`).join('、')}`)
  }
  const tables = Object.fromEntries(TABLE_NAMES.map((name) => [name, raw[name]])) as unknown as Tables
  return { tables, issues: validateTables(tables) }
}

export function loadTables(src: TableSources, baseDir = 'assets/data'): LoadResult {
  const raw: Record<string, unknown> = {}
  for (const name of TABLE_NAMES) {
    raw[name] = readJson(src, `${baseDir}/${name}.json`)
  }
  return assembleTables(raw, baseDir)
}
