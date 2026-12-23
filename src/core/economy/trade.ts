/**
 * 前哨广播的行情：用瓶盖买卖资源。
 *
 * - 价格每天在基准价上下浮动
 * - 买入要加价，卖出要打折，倒卖不赚钱
 * - 每天能交易的总量有上限
 */

import type { GameState, Tables } from '../types.ts'
import { gainResource, resourceName } from '../economy/production.ts'

export type TradeSide = 'buy' | 'sell'

/** 电台通电且达到前哨广播的等级时才能交易 */
export function tradeUnlocked(state: GameState, tables: Tables, radioPowered = true): boolean {
  const outpost = tables.radio.stations.find((s) => s.id === 'outpost')
  if (!outpost) return false
  return radioPowered && (state.facilityLevels['radio'] ?? 0) >= outpost.minRadioLevel
}

export function unitPrice(state: Pick<GameState, 'market'>, tables: Tables, id: string, side: TradeSide): number {
  const cfg = tables.constants.trade
  const base = state.market[id] ?? cfg.pricePerUnit[id] ?? 0
  return side === 'buy' ? base * cfg.buyMarkup : base * cfg.sellRatio
}

export function tradeLeft(state: Pick<GameState, 'tradesToday'>, tables: Tables): number {
  return Math.max(0, tables.constants.trade.maxTradePerDay - state.tradesToday)
}

export function canTrade(state: GameState, tables: Tables, id: string, qty: number, side: TradeSide, radioPowered = true): { ok: boolean; reason?: string } {
  if (!tradeUnlocked(state, tables, radioPowered)) return { ok: false, reason: '需要 1 级无线电台，并且通着电' }
  if (!(id in tables.constants.trade.pricePerUnit)) return { ok: false, reason: '这样东西没人收' }
  if (!Number.isInteger(qty) || qty <= 0) return { ok: false, reason: '数量不对' }
  if (qty > tradeLeft(state, tables)) return { ok: false, reason: `今天最多再交易 ${tradeLeft(state, tables)} 个单位` }
  const cost = unitPrice(state, tables, id, side) * qty
  if (side === 'buy' && (state.resources['caps'] ?? 0) < cost) return { ok: false, reason: '瓶盖不够' }
  if (side === 'sell' && (state.resources[id] ?? 0) < qty) return { ok: false, reason: '库存不够' }
  return { ok: true }
}

/** 交易一次。买入花瓶盖，卖出得瓶盖 */
export function trade(state: GameState, tables: Tables, id: string, qty: number, side: TradeSide, radioPowered = true): { ok: boolean; reason?: string } {
  const check = canTrade(state, tables, id, qty, side, radioPowered)
  if (!check.ok) return check
  const amount = unitPrice(state, tables, id, side) * qty
  if (side === 'buy') {
    state.resources['caps'] = (state.resources['caps'] ?? 0) - amount
    gainResource(state, tables, id, qty)
  } else {
    state.resources[id] = (state.resources[id] ?? 0) - qty
    gainResource(state, tables, 'caps', amount)
  }
  state.tradesToday += qty
  void resourceName(tables, id)
  return { ok: true }
}
