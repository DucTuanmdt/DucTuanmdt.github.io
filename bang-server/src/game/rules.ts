/** Các hàm luật thuần, dùng chung cho engine (state đầy đủ), UI và bot (view đã che). */
import { CARDS } from './data'
import type { Card, Kind, Player, State } from './types'

export const alive = (s: State) => s.players.filter((p) => p.alive)
export const handSize = (p: Player) => p.handCount ?? p.hand.length
export const has = (p: Player, k: Kind) => p.table.some((c) => c.kind === k)
export const gunOf = (p: Player) => p.table.find((c) => CARDS[c.kind].group === 'gun')
export const rangeOf = (p: Player) => { const g = gunOf(p); return g ? CARDS[g.kind].range! : 1 }
export const isRed = (c: Card) => c.suit === 'H' || c.suit === 'D'

export function distance(s: State, from: number, to: number): number {
  if (from === to) return 0
  const ring = alive(s)
  const i = ring.findIndex((p) => p.id === from)
  const j = ring.findIndex((p) => p.id === to)
  if (i < 0 || j < 0) return 99
  const gap = Math.abs(i - j)
  const a = ring[i], b = ring[j]
  let d = Math.min(gap, ring.length - gap)
  if (has(b, 'mustang')) d++
  if (b.char === 'ghost') d++
  if (has(a, 'scope')) d--
  if (a.char === 'eagle') d--
  return Math.max(1, d)
}

export const isShot = (p: Player, c: Card) => c.kind === 'bang' || (p.char === 'swap' && c.kind === 'missed')
export const isDodge = (p: Player, c: Card) => c.kind === 'missed' || (p.char === 'swap' && c.kind === 'bang')
export const freeShots = (p: Player) => has(p, 'gun1') || p.char === 'rapid'

export const needsTarget = (p: Player, c: Card) =>
  isShot(p, c) || ['panic', 'cat', 'duel', 'jail'].includes(c.kind)

/** Lý do không đánh được lá này (trong lượt mình), null = đánh được. */
export function whyNot(s: State, pid: number, c: Card): string | null {
  const p = s.players[pid]
  if (isShot(p, c)) {
    if (s.shots > 0 && !freeShots(p)) return 'Bạn đã bắn trong lượt này rồi.'
    return targetsOf(s, pid, c).length ? null : 'Không có ai trong tầm súng.'
  }
  if (c.kind === 'missed') return 'Missed! chỉ dùng khi bị bắn.'
  if (c.kind === 'beer') {
    if (alive(s).length <= 2) return 'Còn 2 người thì Beer vô dụng.'
    if (p.hp >= p.maxHp) return 'Máu đang đầy.'
  }
  if (needsTarget(p, c)) return targetsOf(s, pid, c).length ? null : 'Không có mục tiêu hợp lệ.'
  if (CARDS[c.kind].group === 'gear' && has(p, c.kind)) return 'Trước mặt bạn đã có lá này.'
  return null
}

export function targetsOf(s: State, pid: number, c: Card): number[] {
  const p = s.players[pid]
  return alive(s)
    .filter((q) => {
      if (q.id === pid) return false
      if (isShot(p, c)) return distance(s, pid, q.id) <= rangeOf(p)
      const owns = handSize(q) + q.table.length > 0
      if (c.kind === 'panic') return owns && distance(s, pid, q.id) <= 1
      if (c.kind === 'cat') return owns
      if (c.kind === 'duel') return true
      if (c.kind === 'jail') return q.role !== 'sheriff' && !has(q, 'jail')
      return false
    })
    .map((q) => q.id)
}

/**
 * Nhịp nghỉ: việc không cần ai quyết định, chỉ dừng lại cho cả bàn kịp nhìn.
 * 'draw' rút bài đầu lượt, 'flip' sắp lật lá phán xét, 'show' đã lật và đang cho xem kết quả.
 */
export type Beat = 'draw' | 'flip' | 'show'
export function beatOf(s: State): Beat | null {
  if (s.phase !== 'play') return null
  const t = s.stack.at(-1)
  if (t?.t === 'check') return t.shown ? 'show' : t.cards ? null : 'flip'
  if (t?.t !== 'draw') return null
  const p = s.players[t.p]
  if (p.char === 'seer') return null
  if (p.char === 'scrap' && s.discard.length) return null
  if (p.char === 'pickpocket' && s.players.some((q) => q.id !== p.id && q.alive && handSize(q) > 0)) return null
  return 'draw'
}

/** Những người đang cần ra quyết định. */
export function waitingFor(s: State): number[] {
  if (s.phase === 'pick') return s.players.filter((p) => !p.char).map((p) => p.id)
  if (s.phase === 'over') return []
  const t = s.stack.at(-1)
  if (!t || (t.t === 'check' && t.shown)) return []
  return [t.t === 'store' ? t.order[0] : t.p]
}

/** Bản state mà người `me` được phép thấy. */
export function viewFor(s: State, me: number): State {
  const over = s.phase === 'over'
  return {
    ...s,
    seed: 0,
    deck: [],
    deckCount: s.deck.length,
    players: s.players.map((p) => ({
      ...p,
      role: over || p.id === me || !p.alive || p.role === 'sheriff' ? p.role : null,
      options: p.id === me ? p.options : [],
      hand: over || p.id === me ? p.hand : [],
      handCount: p.hand.length,
    })),
    stack: s.stack.map((t) => (t.t === 'draw' && t.p !== me ? { t: 'draw', p: t.p } : t)),
  }
}
