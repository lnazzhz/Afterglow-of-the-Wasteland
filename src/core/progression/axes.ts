/**
 * 三轴进度（见 00-立项定案 第 5 节、C7 定案）。
 *
 * C7 要求：三条进度条并列，且必须给出"下一阶段还差什么"的具体条目，
 * 不允许只显示百分比。所以这里返回的结构里必须含 gap 与 nextStageName。
 */

import type { AxesTable, AxisDef, AxisStage } from '../types.ts'

export interface AxisSnapshot {
  id: string
  name: string
  stage: number
  stageName: string
  progress: number
  nextStageName: string | null
  nextThreshold: number | null
  /** 距下一阶段还差多少进度点 */
  gap: number | null
  /** 0–1，用于进度条；已满级为 1 */
  ratio: number
  maxed: boolean
}

export function stageOf(axis: AxisDef, progress: number): AxisStage {
  let current = axis.stages[0]
  for (const s of axis.stages) {
    if (progress >= s.threshold) current = s
  }
  return current
}

export function snapshot(axis: AxisDef, progress: number): AxisSnapshot {
  const stage = stageOf(axis, progress)
  const next = axis.stages.find((s) => s.threshold > progress) ?? null
  const maxed = next === null

  const ratio = maxed
    ? 1
    : (progress - stage.threshold) / Math.max(1, (next as AxisStage).threshold - stage.threshold)

  return {
    id: axis.id,
    name: axis.name,
    stage: stage.id,
    stageName: stage.name,
    progress,
    nextStageName: next ? next.name : null,
    nextThreshold: next ? next.threshold : null,
    gap: next ? Math.max(0, next.threshold - progress) : null,
    ratio: Math.max(0, Math.min(1, ratio)),
    maxed,
  }
}

export function snapshotAll(table: AxesTable, progress: Record<string, number>): AxisSnapshot[] {
  return table.axes.map((a) => snapshot(a, progress[a.id] ?? 0))
}

/** 判断某进度值是否跨过了新阶段，用于产生「跃迁」事件 */
export function reachedStage(axis: AxisDef, before: number, after: number): AxisStage | null {
  const s0 = stageOf(axis, before)
  const s1 = stageOf(axis, after)
  return s1.id > s0.id ? s1 : null
}
