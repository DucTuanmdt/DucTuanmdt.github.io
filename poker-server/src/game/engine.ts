import { FULL, bestFive, cardText, catOf, handName, score, shuffled, type Rng } from './cards'
import { blindAt, canDeal, dealt, eligible, live, money, needsToAct, nextAfter, owed, potsOf, raiseRange } from './rules'
import type { Action, Cue, CueEvent, Move, Options, Player, Side, State } from './types'

export class RuleError extends Error {}
const fail = (m: string): never => { throw new RuleError(m) }

const say = (s: State, m: string) => { s.log.push(m); if (s.log.length > 80) s.log.splice(0, s.log.length - 80) }
const cue = (s: State, c: Cue, o: Omit<CueEvent, 'n' | 'c'> = {}) => {
  s.cues.push({ n: (s.cues.at(-1)?.n ?? 0) + 1, c, ...o })
  if (s.cues.length > 14) s.cues.splice(0, s.cues.length - 14)
}

const seat = (id: number, name: string, o: Options): Player => ({
  id, name, chips: o.chips, bet: 0, total: 0, cards: [], status: 'out', acted: false, shown: false, last: null,
  sit: false, bought: o.chips, start: o.chips, place: null,
})

/* ---------- mở ván ---------- */
export function newGame(names: string[], opt: Options, rng: Rng): State {
  const s: State = {
    opt, phase: 'play', players: names.map((n, i) => seat(i, n, opt)), deck: [], board: [], beat: null, turn: null,
    dealer: 0, sbAt: 0, bbAt: rng(names.length), sb: 0, bb: 0, level: 0, hand: 0, bet: 0, minRaise: 0, runout: false,
    wins: [], finish: false, log: [], cues: [],
  }
  startHand(s, rng)
  return s
}

/** Thêm người vào bàn chơi tự do; họ được chia bài từ ván sau. */
export function addPlayer(old: State, name: string, at = old.players.length): State {
  const s = structuredClone(old)
  // `at` là ghế của người đã bị mời ra, khi bàn hết chỗ
  s.players[at] = seat(at, name, s.opt)
  say(s, `${name} vào bàn với ${money(s.opt.chips)} chip.`)
  return s
}

/** Trưởng phòng mời một người ra giữa buổi. Đang cầm bài thì coi như fold; đã all-in thì ván này vẫn tính. */
export function kick(old: State, id: number): State {
  const s = structuredClone(old)
  const p = s.players[id]
  if (s.phase !== 'play' || p.out || p.place !== null) return s
  p.out = true
  say(s, `${p.name} bị mời ra khỏi bàn.`)
  const betting = s.beat === null || s.beat === 'deal' || s.beat === 'street'
  if (p.status !== 'in' || s.runout || !betting) return s
  p.status = 'fold'; p.last = { k: 'fold', x: 0 }
  cue(s, 'fold', { a: id })
  if (live(s).length === 1 || s.turn === id) advance(s, id)
  else if (s.turn !== null && !needsToAct(s, s.players[s.turn])) advance(s, s.turn)
  return s
}

/** Đặt chip xuống trước mặt; không đủ thì đặt hết và thành all-in. Trả về số thật sự đặt. */
function put(p: Player, x: number): number {
  const n = Math.min(x, p.chips)
  p.chips -= n; p.bet += n; p.total += n
  if (p.chips === 0) p.status = 'allin'
  return n
}

function startHand(s: State, rng: Rng) {
  s.hand++
  const level = s.opt.mode === 'tour' ? Math.floor((s.hand - 1) / s.opt.pace) : 0
  const bb = blindAt(s.opt, level)
  const up = s.hand > 1 && bb > s.bb
  s.level = level; s.bb = bb; s.sb = bb / 2
  s.board = []; s.wins = []; s.runout = false; s.aggr = null; s.deck = shuffled(rng)
  for (const p of s.players) Object.assign(p, { bet: 0, total: 0, cards: [], acted: false, shown: false, last: null, start: p.chips, status: eligible(p) ? 'in' : 'out' })

  // Big blind luôn chuyển sang người kế tiếp còn chơi, nên không ai phải trả hai ván liền hoặc trốn được blind.
  // Small blind và dealer tính lùi lại từ đó. Còn hai người thì dealer chính là small blind.
  const before = (id: number) => { const n = s.players.length; for (let k = 1; k <= n; k++) { const p = s.players[(id - k + n) % n]; if (dealt(p)) return p.id } return id }
  s.bbAt = nextAfter(s, s.bbAt, dealt)
  s.sbAt = before(s.bbAt)
  s.dealer = s.players.filter(dealt).length === 2 ? s.sbAt : before(s.sbAt)

  if (up) { say(s, `Blind tăng lên ${money(s.sb)}/${money(s.bb)}.`); cue(s, 'level', { x: s.bb }) }
  say(s, `Ván ${s.hand}: ${s.players[s.dealer].name} làm dealer.`)
  cue(s, 'shuffle')
  const order: number[] = []
  for (let i = nextAfter(s, s.dealer, dealt); !order.includes(i); i = nextAfter(s, i, dealt)) order.push(i)
  for (let r = 0; r < 2; r++) for (const i of order) s.players[i].cards.push(s.deck.pop()!)
  const blind = (id: number, x: number, k: Move) => { const p = s.players[id]; const n = put(p, x); p.last = { k, x: n }; cue(s, 'blind', { a: id, x: n }) }
  blind(s.sbAt, s.sb, 'sb')
  blind(s.bbAt, s.bb, 'bb')
  say(s, `${s.players[s.sbAt].name} đặt small blind ${money(s.players[s.sbAt].bet)}, ${s.players[s.bbAt].name} đặt big blind ${money(s.players[s.bbAt].bet)}.`)
  cue(s, 'deal', { who: order })
  s.bet = s.bb; s.minRaise = s.bb
  s.turn = null; s.beat = 'deal'
}

/* ---------- hành động ---------- */
export function apply(old: State, id: number, a: Action): State {
  if (old.phase !== 'play' || old.turn !== id) fail('Chưa tới lượt bạn.')
  const s = structuredClone(old)
  const p = s.players[id]
  const due = owed(s, p)
  switch (a.a) {
    case 'fold':
      p.status = 'fold'; p.last = { k: 'fold', x: 0 }
      say(s, `${p.name} fold.`); cue(s, 'fold', { a: id })
      break
    case 'check':
      if (due > 0) fail(`Phải theo ${money(due)} hoặc fold.`)
      p.acted = true; p.last = { k: 'check', x: 0 }
      say(s, `${p.name} check.`); cue(s, 'check', { a: id })
      break
    case 'call': {
      if (due <= 0) fail('Không có gì để theo, bạn check được.')
      const n = put(p, due)
      p.acted = true
      const all = p.status === 'allin'
      p.last = { k: all ? 'allin' : 'call', x: n }
      say(s, all ? `${p.name} theo hết ${money(n)} chip, all-in!` : `${p.name} call ${money(n)}.`)
      cue(s, all ? 'allin' : 'call', { a: id, x: n })
      break
    }
    case 'raise': {
      const r = raiseRange(s, p)
      if (!r) return fail('Bạn không được raise lúc này, chỉ được call hoặc fold.')
      if (!Number.isInteger(a.to) || a.to < r.min || a.to > r.max) fail(r.min === r.max ? 'Chỉ còn đủ chip để all-in.' : `Mức cược phải từ ${money(r.min)} đến ${money(r.max)}.`)
      const opening = s.bet === 0
      const by = a.to - s.bet
      const n = put(p, a.to - p.bet)
      // Raise đủ mức thì mọi người được hành động lại từ đầu; all-in thiếu mức thì không
      if (by >= s.minRaise) { s.minRaise = by; for (const q of s.players) q.acted = false }
      p.acted = true
      s.bet = p.bet; s.aggr = id
      const all = p.status === 'allin'
      p.last = { k: all ? 'allin' : opening ? 'bet' : 'raise', x: p.bet }
      say(s, all ? `${p.name} all-in ${money(p.bet)}!` : opening ? `${p.name} bet ${money(p.bet)}.` : `${p.name} raise lên ${money(p.bet)}.`)
      cue(s, all ? 'allin' : opening ? 'bet' : 'raise', { a: id, x: n })
      break
    }
    default: fail('Hành động không hợp lệ.')
  }
  advance(s, id)
  return s
}

/** Tìm người kế tiếp phải quyết định, hoặc khép vòng cược. */
function advance(s: State, from: number) {
  s.turn = null; s.beat = null
  if (live(s).length === 1) { giveBack(s); award(s); return }
  const next = nextAfter(s, from, (p) => needsToAct(s, p))
  if (next >= 0) s.turn = next
  else s.beat = 'street'
}

/** Việc phụ, không cần đợi tới lượt. Làm lại lần nữa cũng không đổi gì. */
export function side(old: State, id: number, a: Side): State {
  const s = structuredClone(old)
  const p = s.players[id]
  if (s.phase !== 'play') fail('Buổi chơi đã kết thúc.')
  if (a.a === 'show') {
    if (s.beat !== 'end' || p.cards.length !== 2) fail('Chỉ khoe bài được khi ván vừa xong.')
    if (p.shown) return old
    p.shown = true
    say(s, `${p.name} khoe bài ${p.cards.map(cardText).join(' ')}.`)
    cue(s, 'reveal', { who: [id] })
    return s
  }
  if (s.opt.mode !== 'cash') fail('Giải đấu không có nạp thêm hay nghỉ giữa chừng.')
  if (a.a === 'rebuy') {
    if (p.chips > 0 || (p.status === 'allin' && s.beat !== 'end')) return fail('Chỉ nạp thêm khi đã hết chip.')
    p.chips = s.opt.chips; p.bought += s.opt.chips; p.sit = false
    say(s, `${p.name} nạp thêm ${money(s.opt.chips)} chip ảo.`)
    cue(s, 'rebuy', { a: id })
  } else if (a.a === 'sit') {
    const on = a.on === true
    if (p.sit === on) return old
    p.sit = on
    say(s, on ? `${p.name} nghỉ, không nhận bài từ ván sau.` : `${p.name} chơi tiếp từ ván sau.`)
  } else fail('Hành động không hợp lệ.')
  return s
}

/* ---------- kết thúc vòng cược và ván ---------- */
/** Phần cược không ai theo thì trả lại chủ. */
function giveBack(s: State) {
  const [top, second] = [...s.players].sort((a, b) => b.bet - a.bet)
  const extra = top.bet - (second?.bet ?? 0)
  if (extra <= 0 || !dealt(top) || top.status === 'fold') return
  top.bet -= extra; top.total -= extra; top.chips += extra
  if (top.status === 'allin') top.status = 'in'
  if (live(s).length > 1) say(s, `Trả lại ${top.name} ${money(extra)} chip không ai theo.`)
}
function collect(s: State) {
  giveBack(s)
  if (s.players.some((p) => p.bet > 0)) cue(s, 'collect', { who: s.players.filter((p) => p.bet > 0).map((p) => p.id) })
  for (const p of s.players) { p.bet = 0; p.acted = false; if (p.status === 'in') p.last = null }
  s.bet = 0; s.minRaise = s.bb; s.aggr = null
}
function reveal(s: State) {
  const who = live(s).filter((p) => !p.shown)
  for (const p of who) p.shown = true
  if (who.length) cue(s, 'reveal', { who: who.map((p) => p.id), big: s.runout })
}

/**
 * Lật bài so theo luật TDA. Có người all-in thì mọi tay bài đều phải lật. Không thì người cược cuối ở river lật trước
 * (không ai cược thì người gần dealer nhất), những người sau thua tay đang dẫn đầu được úp bài bỏ.
 */
function showdown(s: State, aggr: number | null) {
  const alive = live(s)
  if (s.opt.reveal || s.runout || alive.some((p) => p.status === 'allin')) { reveal(s); return }
  const from = alive.some((p) => p.id === aggr) ? aggr! : nextAfter(s, s.dealer, (p) => p.status === 'in')
  const n = s.players.length, who: number[] = []
  let top = -1
  for (const p of [...alive].sort((a, b) => ((a.id - from + n) % n) - ((b.id - from + n) % n))) {
    const x = score([...p.cards, ...s.board])
    if (x >= top) { top = x; p.shown = true; who.push(p.id) } else say(s, `${p.name} úp bài, không lật.`)
  }
  cue(s, 'reveal', { who })
}

/** Trả từng pot cho bộ bài mạnh nhất trong số người có phần ở pot đó. */
function award(s: State) {
  const pots = potsOf(s)
  const alone = live(s).length === 1
  // Chip lẻ khi chia pot đưa cho người ngồi gần dealer nhất theo chiều kim đồng hồ
  const n = s.players.length
  const near = (id: number) => (id - s.dealer - 1 + n) % n
  s.wins = []
  pots.forEach((pot, k) => {
    const sc = new Map(pot.who.map((i) => [i, alone ? 0 : score([...s.players[i].cards, ...s.board])]))
    const top = Math.max(...sc.values())
    const best = pot.who.filter((i) => sc.get(i) === top).sort((a, b) => near(a) - near(b))
    const share = Math.floor(pot.x / best.length)
    let odd = pot.x - share * best.length
    for (const i of best) {
      const x = share + (odd-- > 0 ? 1 : 0)
      const cards = [...s.players[i].cards, ...s.board]
      s.players[i].chips += x
      s.wins.push({ p: i, x, pot: k, ...(alone ? {} : { hand: handName(cards), best: bestFive(cards), cat: catOf(top) }) })
    }
  })
  const by = new Map<number, number>()
  for (const w of s.wins) by.set(w.p, (by.get(w.p) ?? 0) + w.x)
  for (const [i, x] of by) {
    const w = s.wins.find((q) => q.p === i)!
    say(s, `${s.players[i].name} thắng ${money(x)} chip${w.hand ? ` với ${w.hand}` : ''}.`)
    cue(s, 'win', { a: i, x, big: (w.cat ?? 0) >= FULL })
  }
  for (const p of s.players) { p.bet = 0; p.total = 0 }
  for (const p of s.players) if (dealt(p) && p.chips === 0) cue(s, 'bust', { a: p.id })
  s.turn = null; s.beat = 'end'
}

/** Đi tiếp sau một nhịp nghỉ. */
export function tick(old: State, rng: Rng): State {
  const s = structuredClone(old)
  if (s.phase !== 'play' || !s.beat) return s
  switch (s.beat) {
    case 'deal':
      s.beat = null
      // Người đầu tiên nói: sau big blind
      advance(s, s.bbAt)
      break
    case 'street': street(s); break
    case 'show': award(s); break
    case 'end': settle(s, rng); break
    case 'wait': if (s.finish || canDeal(s)) settle(s, rng); break
  }
  return s
}

function street(s: State) {
  const aggr = s.aggr ?? null
  collect(s)
  const deciding = live(s).filter((p) => p.status === 'in').length
  if (s.board.length === 5) { showdown(s, aggr); s.beat = 'show'; return }
  if (deciding < 2 && !s.runout) {
    // Không còn ai cược được nữa: lật bài tẩy trước, rồi mới lật nốt các lá chung
    s.runout = true
    reveal(s)
    return
  }
  s.deck.pop() // bỏ một lá trước khi lật, đúng thủ tục ở sòng
  const name = s.board.length === 0 ? 'flop' : s.board.length === 3 ? 'turn' : 'river'
  for (let i = name === 'flop' ? 3 : 1; i > 0; i--) s.board.push(s.deck.pop()!)
  say(s, `${name[0].toUpperCase() + name.slice(1)}: ${s.board.slice(name === 'flop' ? 0 : -1).map(cardText).join(' ')}`)
  cue(s, name, { big: s.runout })
  if (s.runout) { s.beat = s.board.length === 5 ? 'show' : 'street'; return }
  s.beat = null
  advance(s, s.dealer)
}

function settle(s: State, rng: Rng) {
  const tour = s.opt.mode === 'tour'
  const broke = s.players.filter((p) => p.place === null && (p.out || (dealt(p) && p.chips === 0))).sort((a, b) => Number(!!b.out) - Number(!!a.out) || a.start - b.start)
  if (tour) {
    // Cùng bị loại một ván: ai vào ván với nhiều chip hơn thì hạng cao hơn
    let left = s.players.filter((p) => p.place === null).length
    for (const p of broke) { p.place = left--; say(s, p.out ? `${p.name} dừng ở hạng ${p.place}.` : `${p.name} hết chip, dừng ở hạng ${p.place}.`) }
  }
  const standing = s.players.filter((p) => p.place === null)
  if (s.finish || (tour && standing.length === 1)) {
    standing.sort((a, b) => b.chips - a.chips).forEach((p, i) => { if (tour) p.place = i + 1 })
    s.phase = 'over'; s.beat = null; s.turn = null
    say(s, tour && standing[0] ? `${standing[0].name} vô địch!` : 'Buổi chơi kết thúc.')
    return
  }
  if (canDeal(s)) startHand(s, rng)
  else {
    s.beat = 'wait'; s.board = []; s.wins = []
    for (const p of s.players) Object.assign(p, { status: 'out', cards: [], shown: false, last: null })
  }
}
