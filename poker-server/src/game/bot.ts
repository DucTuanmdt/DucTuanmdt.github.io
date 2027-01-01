/** Bot chỉ nhận view đã che (giống hệt người thật), nên không thể "nhìn bài". */
import { equity, live, loose, owed, potTotal, raiseRange } from './rules'
import type { Rng } from './cards'
import type { Action, State } from './types'

export const SPEEDS = ['Chậm', 'Vừa', 'Nhanh'] as const
export const DEFAULT_SPEED = 1
/** Bot nghỉ bao lâu trước khi đánh, để người chơi kịp nhìn nước vừa rồi. */
const PACE = [1.6, 1, 0.45]
export const botDelay = (speed: number = DEFAULT_SPEED) => Math.round(1900 * (PACE[speed] ?? 1))

/** Nhịp nghỉ dài bao lâu (mili giây). */
export function beatMs(s: State): number {
  switch (s.beat) {
    case 'deal': return 1000 + 160 * s.players.filter((p) => p.status !== 'out').length
    case 'street': return !s.runout ? 900 : s.board.length === 0 ? 2200 : 2600
    case 'show': return s.runout ? 2200 : 1700
    case 'end': return s.wins.some((w) => w.hand) ? 6500 + 1200 * Math.max(0, ...s.wins.map((w) => w.pot)) : 3800
    default: return 400
  }
}

/** Người vắng mặt: check nếu được, không thì fold. Không bao giờ tự cược chip của người thật. */
export const autoAct = (v: State, id: number): Action => ({ a: owed(v, v.players[id]) > 0 ? 'fold' : 'check' })

export function botAct(v: State, id: number, rng: Rng = loose): Action {
  const me = v.players[id]
  const chance = (p: number) => rng(1000) < p * 1000
  const foes = live(v).length - 1
  const eq = equity([me.cards, ...Array<null>(foes).fill(null)], v.board, 160, rng)[0]
  /** 1 = bài trung bình so với số người còn lại */
  const rel = eq * (foes + 1)
  const pot = potTotal(v), due = Math.min(owed(v, me), me.chips), range = raiseRange(v, me)
  const pre = v.board.length === 0

  const raise = (frac: number): Action => {
    if (!range) return due ? { a: 'call' } : { a: 'check' }
    const want = v.bet + Math.max(v.minRaise, Math.round((pot + due) * frac))
    let to = Math.round(want / v.sb) * v.sb
    // Cược gần hết thì cược hết luôn
    if (to - me.bet > me.chips * 0.65) to = range.max
    return { a: 'raise', to: Math.min(range.max, Math.max(range.min, to)) }
  }
  const size = () => (pre ? 0.6 : 0.4 + rng(5) / 10)

  if (due <= 0) {
    if (rel > 1.4 && chance(0.72)) return raise(size())
    if (rel < 0.9 && !pre && foes <= 2 && chance(0.13)) return raise(0.5)
    return { a: 'check' }
  }
  const odds = due / (pot + due)
  const risk = due / (me.chips + me.bet)
  // Người ta cược thì thường có bài khá hơn ngẫu nhiên: cược càng lớn càng phải chắc tay
  const need = odds + 0.03 + risk * 0.16
  const calm = v.bet <= v.bb * 4 || risk < 0.15
  if (rel > 1.75 && eq > need + 0.12 && chance(calm ? 0.55 : 0.3)) return raise(size())
  if (pre && calm && rel > 1.35 && chance(0.35)) return raise(size())
  if (eq > need) return { a: 'call' }
  if (pre && due <= v.bb && rel > 0.8 && chance(0.6)) return { a: 'call' }
  if (calm && foes === 1 && chance(0.05)) return raise(0.7)
  return { a: 'fold' }
}
