import { CARDS, CHARS, ROLES, ROLE_SETS, SUIT, cardText, makeDeck, rankText } from './data'
import { alive, beatOf, freeShots, gunOf, has, isDodge, isRed, isShot, needsTarget, targetsOf, waitingFor, whyNot } from './rules'
import type { Action, Card, CharId, Cue, CueEvent, Player, State, Task, Winner } from './types'

export class RuleError extends Error {}
const fail = (m: string): never => { throw new RuleError(m) }

/* ---------- tiện ích ---------- */
function rand(s: State): number {
  // mulberry32: seed nằm trong state nên ván đấu tái lập được khi test
  s.seed = (s.seed + 0x6d2b79f5) | 0
  let t = s.seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
function shuffle<T>(s: State, a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand(s) * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
type CueInfo = Omit<CueEvent, 'n' | 'c'>
function cue(s: State, c: Cue, info: CueInfo = {}) {
  const q = (s.cues ??= [])
  q.push({ n: (q.at(-1)?.n ?? 0) + 1, c, ...info })
  if (q.length > 12) q.shift()
}
function say(s: State, m: string, c?: Cue, info?: CueInfo) {
  s.log.push(m)
  if (s.log.length > 100) s.log.shift()
  if (c) cue(s, c, info)
}
const name = (s: State, id: number) => s.players[id].name

function take(s: State): Card | undefined {
  if (!s.deck.length && s.discard.length > 1) {
    const top = s.discard.pop()!
    s.deck = shuffle(s, s.discard)
    s.discard = [top]
    say(s, 'Hết bài rút, xáo lại chồng bài bỏ.', 'shuffle')
  }
  return s.deck.pop()
}
function draw(s: State, p: Player, n: number): Card[] {
  const got: Card[] = []
  for (let i = 0; i < n; i++) { const c = take(s); if (c) got.push(c) }
  p.hand.push(...got)
  return got
}
function removeFrom(list: Card[], id: number): Card {
  const i = list.findIndex((c) => c.id === id)
  if (i < 0) fail('Không có lá bài này.')
  return list.splice(i, 1)[0]
}
const cardIn = (p: Player, id: number): Card => p.hand.find((c) => c.id === id) ?? fail('Bạn không có lá bài này.')
function nextAlive(s: State, from: number): number {
  for (let i = 1; i <= s.players.length; i++) {
    const q = s.players[(from + i) % s.players.length]
    if (q.alive) return q.id
  }
  return from
}
/** Những người còn sống khác, theo chiều kim đồng hồ tính từ `from`. */
function othersFrom(s: State, from: number): number[] {
  const n = s.players.length
  return Array.from({ length: n - 1 }, (_, i) => (from + i + 1) % n).filter((i) => s.players[i].alive)
}

/* ---------- khởi tạo ---------- */
export function newGame(names: string[], seed: number): State {
  const roles = ROLE_SETS[names.length]
  if (!roles) fail('Cần 4 đến 7 người chơi.')
  const s: State = {
    seed, phase: 'pick', players: [], deck: [], discard: [], stack: [], turn: 0, shots: 0,
    aggro: names.map(() => 0), log: [], last: null, winner: null,
  }
  s.deck = shuffle(s, makeDeck())
  const r = shuffle(s, [...roles])
  const chars = shuffle(s, Object.keys(CHARS) as CharId[])
  s.players = names.map((n, id) => ({
    id, name: n, role: r[id], char: null, options: [chars[id * 2], chars[id * 2 + 1]],
    hp: 0, maxHp: 0, hand: [], table: [], alive: true,
  }))
  s.turn = s.players.findIndex((p) => p.role === 'sheriff')
  say(s, `${name(s, s.turn)} là Cảnh sát trưởng.`)
  return s
}

function begin(s: State) {
  for (const p of s.players) {
    p.maxHp = CHARS[p.char!].hp + (p.role === 'sheriff' ? 1 : 0)
    p.hp = p.maxHp
    draw(s, p, p.hp)
  }
  s.phase = 'play'
  cue(s, 'shuffle')
  s.stack = [{ t: 'turn', p: s.turn, stage: 0 }]
}

/* ---------- máu, chết, thắng ---------- */
function damage(s: State, p: Player, n: number, src: number | null) {
  p.hp -= n
  say(s, `${p.name} mất ${n} máu.`, 'hit', { b: p.id, x: n, ...(src !== null && { a: src }) })
  if (p.hp <= 0) s.stack.push({ t: 'dying', p: p.id, n, src })
  else afterHit(s, p, n, src)
}
function afterHit(s: State, p: Player, n: number, src: number | null) {
  if (p.char === 'tough') { draw(s, p, n); say(s, `${p.name} lì đòn, rút ${n} lá.`, 'draw', { b: p.id, x: n }) }
  if (p.char === 'revenge' && src !== null && src !== p.id) {
    const q = s.players[src]
    for (let i = 0; i < n && q.hand.length; i++) {
      p.hand.push(q.hand.splice(Math.floor(rand(s) * q.hand.length), 1)[0])
      say(s, `${p.name} trả đũa, rút 1 lá của ${q.name}.`, 'panic', { a: p.id, b: q.id })
    }
  }
}
function canSurvive(s: State, p: Player): boolean {
  const need = 1 - p.hp
  const beers = alive(s).length > 2 ? p.hand.filter((c) => c.kind === 'beer').length : 0
  const viaHeal = p.char === 'healer' ? Math.floor((p.hand.length - beers) / 2) : 0
  return beers + viaHeal >= need || (p.char === 'healer' && Math.floor(p.hand.length / 2) >= need)
}
function die(s: State, p: Player, src: number | null) {
  p.alive = false
  p.hp = 0
  say(s, `${p.name} bị loại. Vai: ${ROLES[p.role!].name}.`, 'dead', { b: p.id })
  const loot = [...p.hand.splice(0), ...p.table.splice(0)]
  const v = s.players.find((q) => q.alive && q.char === 'vulture')
  if (v) { v.hand.push(...loot); if (loot.length) say(s, `${v.name} gom hết bài của ${p.name}.`) }
  else s.discard.push(...loot)

  if (checkWin(s)) return
  if (src === null || src === p.id || !s.players[src].alive) return
  const k = s.players[src]
  if (p.role === 'outlaw') { draw(s, k, 3); say(s, `${k.name} nhận thưởng 3 lá vì hạ Cướp.`, 'draw', { b: k.id, x: 3 }) }
  if (p.role === 'deputy' && k.role === 'sheriff') {
    s.discard.push(...k.hand.splice(0), ...k.table.splice(0))
    say(s, `${k.name} hạ nhầm Phó cảnh sát, bỏ hết bài.`)
  }
}
function checkWin(s: State): boolean {
  const left = alive(s)
  const roles = left.map((p) => p.role)
  let w: Winner | null = null
  if (!roles.includes('sheriff')) w = left.length === 1 && roles[0] === 'renegade' ? 'renegade' : 'outlaw'
  else if (!roles.includes('outlaw') && !roles.includes('renegade')) w = 'law'
  if (!w) return false
  s.winner = w
  s.phase = 'over'
  s.stack = []
  say(s, { law: 'Phe Cảnh sát thắng!', outlaw: 'Phe Cướp thắng!', renegade: 'Kẻ phản bội thắng!' }[w])
  return true
}

/* ---------- vòng chạy tự động ---------- */
function run(s: State) {
  for (let i = 0; i < 2000; i++) {
    if (s.phase !== 'play') return
    // Suzy Lafayette: luật gốc quy định đang đấu tay đôi thì chưa được rút
    const e = s.players.find((p) => p.alive && p.char === 'empty' && !p.hand.length)
    if (e && !s.stack.some((t) => t.t === 'duel') && (s.deck.length || s.discard.length > 1)) {
      draw(s, e, 1)
      say(s, `${e.name} trắng tay, rút 1 lá.`, 'draw', { b: e.id, x: 1 })
    }
    if (!step(s, s.stack.at(-1)!)) return
  }
  throw new Error('Engine bị lặp vô hạn')
}
const goNext = (s: State, from: number) => {
  s.stack.pop()
  s.stack.push({ t: 'turn', p: nextAlive(s, from), stage: 0 })
  return true
}

/** Trả về true nếu đã xử lý xong một bước, false nếu phải chờ người chơi. */
function step(s: State, t: Task): boolean {
  const p = s.players[t.p]
  switch (t.t) {
    case 'turn':
      if (!p.alive) return goNext(s, t.p)
      if (t.stage === 0) {
        s.turn = t.p
        s.shots = 0
        t.stage = 1
        say(s, `Đến lượt ${p.name}.`)
        if (has(p, 'dynamite')) judge(s, t.p, 'dynamite')
      } else if (t.stage === 1) {
        t.stage = 2
        if (has(p, 'jail')) judge(s, t.p, 'jail')
      } else {
        s.stack.pop()
        s.stack.push({ t: 'play', p: t.p }, { t: 'draw', p: t.p })
      }
      return true
    case 'draw': {
      if (p.char === 'seer') {
        if (t.cards) return false
        t.cards = [take(s), take(s), take(s)].filter((c): c is Card => !!c)
        if (t.cards.length > 2) return false
        p.hand.push(...t.cards)
        s.stack.pop()
        return true
      }
      return false
    }
    case 'play':
      return p.alive ? false : goNext(s, t.p)
    case 'discard':
      return p.alive && p.hand.length > p.hp ? false : goNext(s, t.p)
    case 'respond':
      if (!p.alive || t.need <= 0) { s.stack.pop(); return true }
      if (t.barrels > 0) {
        t.barrels--
        judge(s, t.p, 'barrel')
        return true
      }
      if (p.hand.length) return false
      s.stack.pop()
      damage(s, p, 1, t.src)
      return true
    case 'duel':
      if (!p.alive || !s.players[t.other].alive) { s.stack.pop(); return true }
      if (p.hand.length) return false
      loseDuel(s, t)
      return true
    case 'store': {
      t.order = t.order.filter((i) => s.players[i].alive)
      if (t.cards.length && t.order.length > 1) return false
      if (t.cards.length && t.order.length) s.players[t.order[0]].hand.push(t.cards.pop()!)
      s.discard.push(...t.cards)
      s.stack.pop()
      return true
    }
    case 'dying':
      if (p.hp > 0) { s.stack.pop(); afterHit(s, p, t.n, t.src); return true }
      if (canSurvive(s, p)) return false
      s.stack.pop()
      die(s, p, t.src)
      return true
    case 'check':
      return false
  }
}

/** Rút bài đầu lượt theo cách thường. */
function plainDraw(s: State, p: Player) {
  const got = draw(s, p, 2)
  cue(s, 'draw', { b: p.id, x: got.length })
  if (p.char === 'redblack' && got[1]) {
    const more = isRed(got[1])
    say(s, `${p.name} lật ${cardText(got[1])}${more ? ', rút thêm 1 lá.' : '.'}`)
    if (more) { draw(s, p, 1); cue(s, 'draw', { b: p.id, x: 1 }) }
  }
}

/* ---------- lật bài phán xét: chờ → lật → cho xem → áp dụng ---------- */
type Check = Extract<Task, { t: 'check' }>
function judge(s: State, p: number, why: Check['why']) {
  s.stack.push({ t: 'check', p, why })
  cue(s, 'suspense', { b: p, k: why })
}
const isGood = (why: Check['why'], c: Card) => (why === 'dynamite' ? !(c.suit === 'S' && c.rank <= 9) : c.suit === 'H')
function flip(s: State, t: Check) {
  const c = take(s)
  if (!c) { s.stack.pop(); resolveCheck(s, s.players[t.p], t.why, undefined); return }
  if (s.players[t.p].char === 'lucky') {
    const d = take(s)
    if (d) { t.cards = [c, d]; cue(s, 'flip', { b: t.p }); return }
  }
  reveal(s, t, c)
}
function reveal(s: State, t: Check, c: Card) {
  delete t.cards
  t.shown = c
  t.good = isGood(t.why, c)
  cue(s, 'flip', { b: t.p })
  cue(s, t.good ? 'good' : 'bad', { b: t.p, k: t.why })
}

/** Hết nhịp nghỉ (xem `beatOf`): đi tiếp một bước mà không cần ai bấm. */
export function tick(prev: State): State {
  const beat = beatOf(prev)
  if (!beat) return prev
  const s = structuredClone(prev)
  advance(s, beat)
  run(s)
  return s
}
function advance(s: State, beat: NonNullable<ReturnType<typeof beatOf>>) {
  const t = s.stack.at(-1)!
  const p = s.players[t.p]
  if (beat === 'draw') { s.stack.pop(); plainDraw(s, p) }
  else if (t.t === 'check') {
    if (beat === 'flip') { flip(s, t); return }
    s.stack.pop()
    s.discard.push(t.shown!)
    resolveCheck(s, p, t.why, t.shown)
  }
}

function resolveCheck(s: State, p: Player, why: 'dynamite' | 'jail' | 'barrel', c: Card | undefined) {
  const shown = c ? `${rankText(c.rank)}${SUIT[c.suit]}` : 'không có bài'
  if (why === 'barrel') {
    const ok = c?.suit === 'H'
    say(s, `${p.name} núp Barrel, lật ${shown}: ${ok ? 'né được!' : 'trượt.'}`, ok ? 'barrel' : undefined, { b: p.id })
    const r = s.stack.at(-1)
    if (ok && r?.t === 'respond') r.need--
  } else if (why === 'jail') {
    s.discard.push(removeFrom(p.table, p.table.find((x) => x.kind === 'jail')!.id))
    const ok = c?.suit === 'H'
    say(s, `${p.name} trong Jail, lật ${shown}: ${ok ? 'vượt ngục!' : 'mất lượt.'}`, ok ? 'free' : 'jail', { b: p.id })
    if (!ok) goNext(s, p.id)
  } else {
    const dyn = removeFrom(p.table, p.table.find((x) => x.kind === 'dynamite')!.id)
    const boom = !!c && c.suit === 'S' && c.rank <= 9
    if (boom) {
      s.discard.push(dyn)
      say(s, `${p.name} lật ${shown}: Dynamite phát nổ!`, 'boom', { b: p.id })
      damage(s, p, 3, null)
    } else {
      const q = s.players[nextAlive(s, p.id)]
      q.table.push(dyn)
      say(s, `${p.name} lật ${shown}: an toàn, chuyền Dynamite cho ${q.name}.`, 'fuse', { a: p.id, b: q.id })
    }
  }
}
function loseDuel(s: State, t: Extract<Task, { t: 'duel' }>) {
  s.stack.pop()
  // Người thách đấu tự thua thì không ai được tính là gây sát thương
  damage(s, s.players[t.p], 1, t.p === t.starter ? null : t.starter)
}

/* ---------- hành động của người chơi ---------- */
export function apply(prev: State, pid: number, act: Action): State {
  if (!waitingFor(prev).includes(pid)) fail('Chưa đến lúc bạn hành động.')
  const s = structuredClone(prev)
  const p = s.players[pid]

  if (s.phase === 'pick') {
    if (act.a !== 'pick' || !p.options.includes(act.char)) fail('Hãy chọn một trong hai nhân vật.')
    else p.char = act.char
    if (s.players.every((q) => q.char)) begin(s)
    run(s)
    return s
  }
  const t = s.stack.at(-1)!
  const bad = () => fail('Hành động không hợp lệ lúc này.')

  if (act.a === 'go') {
    const beat = beatOf(s)
    if (beat !== 'draw' && beat !== 'flip') return bad()
    advance(s, beat)
    run(s)
    return s
  }
  if (act.a === 'heal') {
    if (p.char !== 'healer' || (t.t !== 'play' && t.t !== 'dying')) bad()
    if (p.hp >= p.maxHp) fail('Máu đang đầy.')
    if (act.cards.length !== 2 || act.cards[0] === act.cards[1]) fail('Chọn đúng 2 lá để bỏ.')
    for (const id of act.cards) s.discard.push(removeFrom(p.hand, id))
    p.hp++
    say(s, `${p.name} bỏ 2 lá, hồi 1 máu.`, 'beer', { b: p.id, x: 1 })
    run(s)
    return s
  }

  switch (t.t) {
    case 'draw': {
      if (p.char === 'seer') {
        if (act.a !== 'keep' || act.cards.length !== 2 || act.cards[0] === act.cards[1]) return fail('Chọn 2 lá để giữ.')
        for (const id of act.cards) p.hand.push(removeFrom(t.cards!, id))
        cue(s, 'draw', { b: pid, x: 2 })
        s.deck.push(...t.cards!)
      } else {
        if (act.a !== 'draw') return bad()
        if (act.from === 'deck') plainDraw(s, p)
        else if (act.from === 'discard') {
          if (p.char !== 'scrap' || !s.discard.length) return bad()
          const c = s.discard.pop()!
          p.hand.push(c)
          say(s, `${p.name} nhặt ${cardText(c)} từ bài bỏ.`)
          draw(s, p, 1)
          cue(s, 'draw', { b: pid, x: 2 })
        } else {
          const q = s.players[act.from]
          if (p.char !== 'pickpocket' || !q?.alive || q.id === pid || !q.hand.length) return bad()
          p.hand.push(q.hand.splice(Math.floor(rand(s) * q.hand.length), 1)[0])
          say(s, `${p.name} móc túi ${q.name} 1 lá.`, 'panic', { a: pid, b: q.id })
          draw(s, p, 1)
          cue(s, 'draw', { b: pid, x: 1 })
        }
      }
      s.stack.pop()
      break
    }
    case 'play':
      if (act.a === 'end') { s.stack.pop(); s.stack.push({ t: 'discard', p: pid }) }
      else if (act.a === 'play') playCard(s, p, act)
      else bad()
      break
    case 'discard': {
      if (act.a !== 'discard') return bad()
      const n = p.hand.length - p.hp
      if (act.cards.length !== n || new Set(act.cards).size !== n) return fail(`Phải bỏ đúng ${n} lá.`)
      for (const id of act.cards) s.discard.push(removeFrom(p.hand, id))
      say(s, `${p.name} bỏ ${n} lá.`, 'discard', { a: pid, x: n })
      break
    }
    case 'respond':
      if (act.a === 'take') { s.stack.pop(); damage(s, p, 1, t.src) }
      else if (act.a === 'respond') {
        const c = cardIn(p, act.card)
        if (!(t.kind === 'ambush' ? isShot(p, c) : isDodge(p, c))) return fail('Lá này không đỡ được.')
        s.discard.push(removeFrom(p.hand, c.id))
        t.need--
        say(s, `${p.name} đỡ bằng ${CARDS[c.kind].name}${t.need > 0 ? ' Cần thêm 1 lá nữa.' : ''}`, t.kind === 'ambush' ? 'shot' : 'dodge', t.kind === 'ambush' ? { a: pid } : { a: t.src, b: pid })
      } else bad()
      break
    case 'duel':
      if (act.a === 'take') loseDuel(s, t)
      else if (act.a === 'respond') {
        const c = cardIn(p, act.card)
        if (!isShot(p, c)) return fail('Duel phải dùng lá Bang!')
        s.discard.push(removeFrom(p.hand, c.id))
        say(s, `${p.name} bỏ Bang! trong trận Duel.`, 'shot', { a: t.p, b: t.other })
        ;[t.p, t.other] = [t.other, t.p]
      } else bad()
      break
    case 'store': {
      if (act.a !== 'choose') return bad()
      const c = removeFrom(t.cards, act.card)
      p.hand.push(c)
      t.order.shift()
      say(s, `${p.name} lấy ${cardText(c)}.`, 'draw', { b: pid, x: 1 })
      break
    }
    case 'dying':
      if (act.a === 'take') { s.stack.pop(); die(s, p, t.src) }
      else if (act.a === 'respond') {
        const c = cardIn(p, act.card)
        if (c.kind !== 'beer' || alive(s).length <= 2) return fail('Lúc này chỉ Beer mới cứu được.')
        s.discard.push(removeFrom(p.hand, c.id))
        p.hp++
        say(s, `${p.name} uống Beer cứu mạng.`, 'beer', { b: pid, x: 1 })
      } else bad()
      break
    case 'check': {
      if (act.a !== 'choose') return bad()
      if (!t.cards) return bad()
      const c = removeFrom(t.cards, act.card)
      s.discard.push(...t.cards)
      reveal(s, t, c)
      break
    }
    default: bad()
  }
  run(s)
  return s
}

function hostile(s: State, by: number, to: number) {
  if (s.players[to].role === 'sheriff') s.aggro[by] += 2
  else if (s.aggro[to] !== 0) s.aggro[by] -= Math.sign(s.aggro[to])
}

function playCard(s: State, p: Player, act: Extract<Action, { a: 'play' }>) {
  const c = cardIn(p, act.card)
  const why = whyNot(s, p.id, c)
  if (why) fail(why)
  const info = CARDS[c.kind]
  let q: Player | null = null
  if (needsTarget(p, c)) {
    if (act.target === undefined || !targetsOf(s, p.id, c).includes(act.target)) fail('Mục tiêu không hợp lệ.')
    q = s.players[act.target!]
    if ((c.kind === 'panic' || c.kind === 'cat') && !isShot(p, c)) {
      const ok = act.pick === 'hand' ? q.hand.length > 0 : q.table.some((x) => x.id === act.pick)
      if (!ok) fail('Chọn lá bài muốn lấy.')
    }
  }
  removeFrom(p.hand, c.id)
  s.last = { n: (s.last?.n ?? 0) + 1, by: p.id, to: q?.id ?? null, card: c }
  if (q) hostile(s, p.id, q.id)

  // Trang bị nằm lại trên bàn
  if (c.kind === 'jail') { q!.table.push(c); say(s, `${p.name} nhốt ${q!.name} vào Jail.`, 'jail', { a: p.id, b: q!.id, k: 'jail' }); return }
  if (info.group === 'gear' || info.group === 'gun') {
    const old = info.group === 'gun' ? gunOf(p) : undefined
    if (old) s.discard.push(removeFrom(p.table, old.id))
    p.table.push(c)
    say(s, `${p.name} trang bị ${info.name}.`, info.group === 'gun' ? 'gun' : ({ barrel: 'barrel', mustang: 'horse', dynamite: 'fuse' } as Partial<Record<string, Cue>>)[c.kind] ?? 'gear', { a: p.id, b: p.id, k: c.kind })
    return
  }
  s.discard.push(c)

  if (isShot(p, c)) {
    if (!freeShots(p)) s.shots++
    say(s, `${p.name} bắn ${q!.name}!`, 'shot', { a: p.id, b: q!.id })
    s.stack.push(shotAt(q!, p.id, 'bang', p.char === 'double' ? 2 : 1))
    return
  }
  switch (c.kind) {
    case 'beer':
      p.hp++
      say(s, `${p.name} uống Beer, hồi 1 máu.`, 'beer', { b: p.id, x: 1 })
      break
    case 'saloon':
      for (const x of alive(s)) x.hp = Math.min(x.maxHp, x.hp + 1)
      say(s, `${p.name} mở Saloon, cả bàn hồi 1 máu.`, 'saloon', { a: p.id })
      break
    case 'stage': draw(s, p, 2); say(s, `${p.name} dùng Stagecoach, rút 2 lá.`, 'horse', { a: p.id, k: 'stage', x: 2 }); break
    case 'train': draw(s, p, 3); say(s, `${p.name} chặn Wells Fargo, rút 3 lá.`, 'train', { a: p.id, k: 'train', x: 3 }); break
    case 'store': {
      const order = [p.id, ...othersFrom(s, p.id)]
      const cards = order.map(() => take(s)).filter((x): x is Card => !!x)
      say(s, `${p.name} mở General Store.`, 'store', { a: p.id })
      s.stack.push({ t: 'store', p: p.id, cards, order })
      break
    }
    case 'panic':
    case 'cat': {
      const fromHand = act.pick === 'hand'
      const got = fromHand
        ? q!.hand.splice(Math.floor(rand(s) * q!.hand.length), 1)[0]
        : removeFrom(q!.table, act.pick as number)
      const what = fromHand ? '1 lá trên tay' : CARDS[got.kind].name
      if (c.kind === 'panic') { p.hand.push(got); say(s, `${p.name} dùng Panic! lấy ${what} của ${q!.name}.`, 'panic', { a: p.id, b: q!.id }) }
      else { s.discard.push(got); say(s, `${p.name} dùng Cat Balou bỏ ${fromHand ? cardText(got) : what} của ${q!.name}.`, 'cat', { a: p.id, b: q!.id }) }
      break
    }
    case 'duel':
      say(s, `${p.name} thách ${q!.name} đấu Duel.`, 'duel', { a: p.id, b: q!.id })
      s.stack.push({ t: 'duel', p: q!.id, other: p.id, starter: p.id })
      break
    case 'gatling':
    case 'ambush': {
      const kind = c.kind
      say(s, kind === 'gatling' ? `${p.name} xả Gatling vào cả bàn!` : `${p.name} đánh Indians! vào cả bàn.`, kind === 'gatling' ? 'gatling' : 'indians', { a: p.id })
      for (const id of othersFrom(s, p.id).reverse()) {
        s.stack.push(kind === 'gatling' ? shotAt(s.players[id], p.id, kind, 1)
          : { t: 'respond', p: id, src: p.id, kind, need: 1, barrels: 0 })
      }
      break
    }
  }
}
const shotAt = (q: Player, src: number, kind: 'bang' | 'gatling', need: number): Task => ({
  t: 'respond', p: q.id, src, kind, need, barrels: (has(q, 'barrel') ? 1 : 0) + (q.char === 'barrel' ? 1 : 0),
})
