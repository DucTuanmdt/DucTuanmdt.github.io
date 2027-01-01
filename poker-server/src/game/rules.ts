/** Các hàm luật thuần, dùng chung cho engine (state đầy đủ), UI và bot (view đã che). */
import { score, shuffled, type Rng } from './cards'
import type { Mode, Options, Player, State } from './types'

export const MIN_SEATS = 2
export const MAX_SEATS = 6

/* ---------- tuỳ chọn của trưởng phòng ---------- */
export const MODES: { id: Mode; name: string; text: string }[] = [
  { id: 'tour', name: 'Giải đấu', text: 'Blind tăng dần, hết chip là bị loại, còn một người thì thắng.' },
  { id: 'cash', name: 'Chơi tự do', text: 'Blind giữ nguyên, hết chip thì nạp lại chip ảo. Bạn bè vào giữa chừng được.' },
]
export const STACKS = [500, 1000, 2000, 5000]
export const BLINDS = [10, 20, 50, 100]
export const PACES = [{ name: 'Chậm', hands: 12 }, { name: 'Vừa', hands: 8 }, { name: 'Nhanh', hands: 5 }]
/** Chỉ số vào các bảng trên */
export interface Picks { mode: number; chips: number; blind: number; pace: number; /** 1 = tự lật cả bài người thua */ reveal: number }
export const DEFAULT_PICKS: Picks = { mode: 0, chips: 1, blind: 0, pace: 1, reveal: 0 }
export const LIMITS: Record<keyof Picks, number> = { mode: MODES.length, chips: STACKS.length, blind: BLINDS.length, pace: PACES.length, reveal: 2 }
export const optionsOf = (p: Picks): Options => ({ mode: MODES[p.mode].id, chips: STACKS[p.chips], bb: BLINDS[p.blind], pace: PACES[p.pace].hands, reveal: p.reveal === 1 })

const STEPS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 100, 150, 200, 300, 400, 600, 800, 1000]
export const blindAt = (o: Options, level: number) => o.bb * STEPS[Math.min(level, STEPS.length - 1)]
/** Số ván còn lại tới lúc tăng blind (giải đấu) */
export const handsLeft = (s: State) => s.opt.pace - ((s.hand - 1) % s.opt.pace)

export const money = (x: number) => String(Math.round(x)).replace(/\B(?=(\d{3})+$)/g, '.')

/* ---------- ai còn trong ván ---------- */
export const live = (s: State) => s.players.filter((p) => p.status === 'in' || p.status === 'allin')
export const dealt = (p: Player) => p.status !== 'out'
/** Được chia bài ở ván sau */
export const eligible = (p: Player) => p.chips > 0 && !p.sit && !p.out && p.place === null
/** Đủ người để chia ván mới */
export const canDeal = (s: State) => s.players.filter(eligible).length >= 2
/** Ván vừa xong và sau đó là một ván mới, chứ không phải kết thúc hay chờ người */
export const dealsNext = (s: State) => s.beat === 'end' && !s.finish && canDeal(s)
/** Người kế tiếp theo chiều kim đồng hồ thoả điều kiện, tính từ sau `from`; quay đủ một vòng mà không có thì -1 */
export function nextAfter(s: State, from: number, ok: (p: Player) => boolean): number {
  const n = s.players.length
  for (let k = 1; k <= n; k++) { const p = s.players[(((from + k) % n) + n) % n]; if (ok(p)) return p.id }
  return -1
}

/* ---------- cược ---------- */
/** Số chip còn thiếu để theo. Khi mọi đối thủ đã all-in thì chỉ cần bằng người cao nhất trong số họ. */
export function owed(s: State, p: Player): number {
  const foes = live(s).filter((q) => q.id !== p.id)
  const top = foes.some((q) => q.status === 'in') ? s.bet : Math.max(0, ...foes.map((q) => q.bet))
  return Math.max(0, top - p.bet)
}
export const needsToAct = (s: State, p: Player) => {
  if (p.status !== 'in') return false
  if (owed(s, p) > 0) return true
  return !p.acted && live(s).some((q) => q.id !== p.id && q.status === 'in')
}
/** Khoảng raise hợp lệ (tổng mức cược sau khi raise), null = không được raise. */
export function raiseRange(s: State, p: Player): { min: number; max: number } | null {
  const max = p.bet + p.chips
  if (p.status !== 'in' || max <= s.bet) return null
  if (!live(s).some((q) => q.id !== p.id && q.status === 'in')) return null
  // Đã hành động rồi mà chỉ gặp all-in thiếu mức: chỉ được theo hoặc bỏ, trừ khi phần thiếu cộng dồn đủ một lần raise
  if (p.acted && s.bet - p.bet < s.minRaise) return null
  return { min: Math.min(max, s.bet + s.minRaise), max }
}
export const potTotal = (s: State) => s.players.reduce((n, p) => n + p.total, 0)

export interface Pot { x: number; who: number[] }
/** Chia tổng đã đặt thành pot chính và các side pot. `settled` = bỏ qua phần còn nằm trước mặt. */
export function potsOf(s: State, settled = false): Pot[] {
  const put = (p: Player) => p.total - (settled ? p.bet : 0)
  const alive = live(s)
  const levels = [...new Set(alive.map(put))].filter((x) => x > 0).sort((a, b) => a - b)
  const pots: Pot[] = []
  let prev = 0
  for (const lv of levels) {
    const x = s.players.reduce((n, p) => n + Math.min(put(p), lv) - Math.min(put(p), prev), 0)
    pots.push({ x, who: alive.filter((p) => put(p) >= lv).map((p) => p.id) })
    prev = lv
  }
  const rest = s.players.reduce((n, p) => n + Math.max(0, put(p) - prev), 0)
  if (rest) { if (pots.length) pots.at(-1)!.x += rest; else pots.push({ x: rest, who: alive.map((p) => p.id) }) }
  return pots
}

/* ---------- che bài ---------- */
/** Bản state mà người `me` được phép thấy. */
export function viewFor(s: State, me: number): State {
  return { ...s, deck: [], players: s.players.map((p) => ({ ...p, cards: p.id === me || p.shown ? p.cards : [] })) }
}

/* ---------- xác suất ---------- */
export const loose: Rng = (n) => Math.floor(Math.random() * n)
/**
 * Phần pot kỳ vọng của từng tay bài, ước lượng bằng cách chia thử. `null` = bài chưa biết, coi như ngẫu nhiên.
 * Bàn đã đủ 5 lá và biết hết bài thì kết quả chính xác.
 */
export function equity(hands: (number[] | null)[], board: number[], runs = 200, rng: Rng = loose): number[] {
  const known = [...board, ...hands.flatMap((h) => h ?? [])]
  const pool = shuffled(rng, known)
  const need = 5 - board.length, blank = hands.filter((h) => !h).length * 2
  const take = need + blank
  if (!take) runs = 1
  const out = hands.map(() => 0)
  for (let k = 0; k < runs; k++) {
    for (let i = 0; i < take; i++) { const j = i + rng(pool.length - i); [pool[i], pool[j]] = [pool[j], pool[i]] }
    const b = [...board, ...pool.slice(0, need)]
    let at = need
    const sc = hands.map((h) => score([...(h ?? [pool[at++], pool[at++]]), ...b]))
    const top = Math.max(...sc), ties = sc.filter((x) => x === top).length
    sc.forEach((x, i) => { if (x === top) out[i] += 1 / ties })
  }
  return out.map((x) => x / runs)
}
