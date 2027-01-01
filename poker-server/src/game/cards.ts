import type { Card } from './types'

export const SUITS = ['♠', '♥', '♦', '♣'] as const
export const rankOf = (c: Card) => (c >> 2) + 2
export const suitOf = (c: Card) => c & 3
export const isRed = (c: Card) => suitOf(c) === 1 || suitOf(c) === 2
export const rankText = (r: number) => ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A' })[r] ?? String(r)
export const cardText = (c: Card) => rankText(rankOf(c)) + SUITS[suitOf(c)]
/** "As Kh Td" → số, dùng trong test và bảng luật */
export const parse = (s: string): Card[] => s.trim().split(/\s+/).map((t) => ('23456789TJQKA'.indexOf(t[0]) << 2) | 'shdc'.indexOf(t[1]))

/** `below(n)` phải trả số nguyên đều trong [0, n). */
export type Rng = (below: number) => number
/** Ngẫu nhiên mã hoá, lấy mẫu loại bỏ nên không lệch về phía số nhỏ. */
export const secure: Rng = (n) => {
  const limit = Math.floor(2 ** 32 / n) * n
  const a = new Uint32Array(1)
  do crypto.getRandomValues(a); while (a[0] >= limit)
  return a[0] % n
}
export function shuffled(rng: Rng, skip: Card[] = []): Card[] {
  const d = Array.from({ length: 52 }, (_, i) => i).filter((c) => !skip.includes(c))
  for (let i = d.length - 1; i > 0; i--) { const j = rng(i + 1); [d[i], d[j]] = [d[j], d[i]] }
  return d
}

/* ---------- xếp hạng ---------- */
export const HIGH = 0, PAIR = 1, TWO = 2, TRIPS = 3, STRAIGHT = 4, FLUSH = 5, FULL = 6, QUADS = 7, SFLUSH = 8
/** Số cao nhất của sảnh trong tập các số (bit thứ r), 0 = không có. A tính được là 1. */
function straightTop(mask: number): number {
  if (mask & (1 << 14)) mask |= 2
  for (let t = 14; t >= 5; t--) if (((mask >> (t - 4)) & 31) === 31) return t
  return 0
}
const pack = (cat: number, r: number[]) => { let s = cat; for (let i = 0; i < 5; i++) s = s * 16 + (r[i] ?? 0); return s }
export const catOf = (score: number) => Math.floor(score / 16 ** 5)

/** Điểm của bộ 5 lá mạnh nhất trong 5–7 lá. Điểm cao hơn thắng, bằng nhau thì chia pot. */
export function score(cards: Card[]): number {
  const n = new Array<number>(15).fill(0), suits = [0, 0, 0, 0], masks = [0, 0, 0, 0]
  let all = 0
  for (const c of cards) { const r = rankOf(c), s = suitOf(c); n[r]++; suits[s]++; masks[s] |= 1 << r; all |= 1 << r }
  const f = suits.findIndex((x) => x >= 5)
  if (f >= 0) { const t = straightTop(masks[f]); if (t) return pack(SFLUSH, [t]) }
  let four = 0, three = 0, three2 = 0, two = 0, two2 = 0
  for (let r = 14; r >= 2; r--) {
    if (n[r] === 4) four ||= r
    else if (n[r] === 3) { if (!three) three = r; else three2 ||= r }
    else if (n[r] === 2) { if (!two) two = r; else two2 ||= r }
  }
  const kick = (k: number, ...not: number[]) => { const o: number[] = []; for (let r = 14; r >= 2 && o.length < k; r--) if (n[r] && !not.includes(r)) o.push(r); return o }
  if (four) return pack(QUADS, [four, ...kick(1, four)])
  if (three && (three2 || two)) return pack(FULL, [three, Math.max(three2, two)])
  if (f >= 0) { const o: number[] = []; for (let r = 14; o.length < 5; r--) if (masks[f] & (1 << r)) o.push(r); return pack(FLUSH, o) }
  const t = straightTop(all)
  if (t) return pack(STRAIGHT, [t])
  if (three) return pack(TRIPS, [three, ...kick(2, three)])
  if (two2) return pack(TWO, [two, two2, ...kick(1, two, two2)])
  if (two) return pack(PAIR, [two, ...kick(3, two)])
  return pack(HIGH, kick(5))
}

/** Đúng 5 lá tạo nên bộ mạnh nhất, để làm sáng trên bàn. */
export function bestFive(cards: Card[]): Card[] {
  if (cards.length <= 5) return cards
  const want = score(cards)
  const go = (i: number, got: Card[]): Card[] | null => {
    if (got.length === 5) return score(got) === want ? got : null
    if (cards.length - i < 5 - got.length) return null
    return go(i + 1, [...got, cards[i]]) ?? go(i + 1, got)
  }
  return go(0, [])!
}

/** Tên bộ bài đang có, chạy được từ 2 lá. */
export function handName(cards: Card[]): string {
  const s = score(cards), cat = catOf(s)
  const r = [4, 3].map((i) => rankText(Math.floor(s / 16 ** i) % 16))
  switch (cat) {
    case SFLUSH: return r[0] === 'A' ? 'Sảnh chúa' : `Thùng phá sảnh tới ${r[0]}`
    case QUADS: return `Tứ quý ${r[0]}`
    case FULL: return `Cù lũ ${r[0]}, đôi ${r[1]}`
    case FLUSH: return `Thùng, cao nhất ${r[0]}`
    case STRAIGHT: return `Sảnh tới ${r[0]}`
    case TRIPS: return `Ba lá ${r[0]}`
    case TWO: return `Hai đôi ${r[0]} và ${r[1]}`
    case PAIR: return `Đôi ${r[0]}`
    default: return `Bài lẻ, cao nhất ${r[0]}`
  }
}
