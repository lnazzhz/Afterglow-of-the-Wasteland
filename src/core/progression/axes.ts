/**
 * 三轴进度（见 00-立项定案 第 5 节、C7 定案）。
 *
 * C7 要求：三条进度条并列，且必须给出"下一阶段还差什么"的具体条目，
 * 不允许只显示百分比。所以这里返回的结构里必须含 gap 与 nextStageName。
 */

import type { AxesTable, AxisDef, AxisStage } from '../types.ts'
import type { AttrBag } from '../attributes/attributes.ts'
import { ceilingFor, clampAttr } from '../attributes/attributes.ts'
import type { AttributesTable } from '../types.ts'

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

/** 玩家的成长阶段 = 三条轴里最低的那一段。短板决定成长，逼玩家三条线都照顾 */
export function playerStage(table: AxesTable, progress: Record<string, number>): number {
  let lowest = Infinity
  for (const axis of table.axes) {
    lowest = Math.min(lowest, stageOf(axis, progress[axis.id] ?? 0).id)
  }
  return Number.isFinite(lowest) ? lowest : 1
}

/**
 * 阶段跃迁时的成长：把「新增的那一段上限」直接补到 cap 与 cur 上。
 * 之前因为倒下而损失的上限不在新增的范围里，所以不会被顺带修好（A11）。
 */
export function growOnStageUp(bag: AttrBag, attrs: AttributesTable, from: number, to: number): void {
  for (const def of attrs.attributes) {
    const pair = bag[def.id]
    if (!pair) continue
    const gain = ceilingFor(def, to, attrs) - ceilingFor(def, from, attrs)
    if (gain <= 0) continue
    bag[def.id] = clampAttr({ ...pair, cap: pair.cap + gain, cur: pair.cur + gain })
  }
}

/**
 * 「下一阶段还差什么」的具体条目（C7）。
 * 不给百分比，只说清楚还差多少进度点，以及这些点最常从哪里来。
 */
export function gapItems(table: AxesTable, axisId: string, progress: number): { text: string; amount: number }[] {
  const ap = table.gapSources?.[axisId]
  const axis = table.axes.find((a) => a.id === axisId)
  if (!axis) return []
  const snap = snapshot(axis, progress)
  if (snap.maxed || snap.gap === null) return []
  const gap = snap.gap
  return (ap ?? []).map((g) => ({ text: g.text, amount: Math.max(1, Math.ceil(gap / g.perDay)) }))
}
