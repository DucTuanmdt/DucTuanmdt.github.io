/** Bot chỉ nhận view đã che (giống hệt người thật), nên không thể "nhìn bài". */
import { CARDS } from './data'
import { alive, beatOf, distance, type Beat, freeShots, gunOf, handSize, isDodge, isShot, rangeOf, targetsOf, whyNot } from './rules'
import type { Action, Card, Kind, Player, State } from './types'

export const SPEEDS = ['Chậm', 'Vừa', 'Nhanh'] as const
export const DEFAULT_SPEED = 1
/** Bot nghỉ bao lâu trước khi đánh, để người chơi kịp nhìn nước vừa rồi. */
const PACE = [1.6, 1, 0.45]
/** Nhịp nghỉ dài bao lâu. `self` = có người thật đang ngồi đó và có thể tự bấm. */
export function beatMs(beat: Beat, self: boolean, speed: number = DEFAULT_SPEED): number {
  if (beat === 'show') return 2300
  if (self) return 5000
  return Math.round((beat === 'draw' ? 1200 : 1500) * Math.max(0.6, PACE[speed] ?? 1))
}
export function botDelay(s: State, speed: number = DEFAULT_SPEED): number {
  if (s.phase === 'pick') return 300
  const t = s.stack.at(-1)?.t
  const own = t === 'play' || t === 'draw' || t === 'discard'
  return Math.round((own ? 2600 : 1800) * (PACE[speed] ?? 1))
}

const VALUE: Record<Kind, number> = {
  missed: 8, beer: 9, bang: 6, barrel: 7, mustang: 7, scope: 6, train: 10, stage: 9, panic: 7, cat: 6, duel: 6, gatling: 7,
  ambush: 6, store: 5, saloon: 4, jail: 5, dynamite: 2, gun1: 6, gun2: 4, gun3: 5, gun4: 5, gun5: 6,
}

/** Mức độ muốn đánh người `q`: dương = thù, âm = bạn. */
function hate(v: State, me: Player, q: Player): number {
  const g = v.aggro[q.id]
  const n = alive(v).length
  const sheriff = q.role === 'sheriff'
  switch (me.role) {
    case 'outlaw': return sheriff ? 10 : g > 0 ? -5 : g < 0 ? 4 : 1
    case 'renegade':
      if (sheriff) return n === 2 ? 10 : n > 3 && q.hp > 3 ? 0 : -3
      return g > 0 ? 4 : 2
    case 'deputy': return sheriff ? -10 : g > 0 ? 6 : g < 0 ? -2 : 1
    default: return g > 0 ? 6 : g < 0 ? -3 : 1
  }
}

export function botAct(v: State, pid: number, rnd: () => number = Math.random): Action {
  const me = v.players[pid]
  if (v.phase === 'pick') return { a: 'pick', char: me.options[Math.floor(rnd() * me.options.length)] }
  if (beatOf(v)) return { a: 'go' }
  const t = v.stack.at(-1)!
  const best = (cs: Card[]) => [...cs].sort((a, b) => VALUE[b.kind] - VALUE[a.kind])
  const worst = (cs: Card[]) => best(cs).reverse()

  switch (t.t) {
    case 'draw': {
      if (me.char === 'seer') return { a: 'keep', cards: best(t.cards!).slice(0, 2).map((c) => c.id) }
      if (me.char === 'scrap') return { a: 'draw', from: VALUE[v.discard.at(-1)!.kind] >= 7 ? 'discard' : 'deck' }
      const q = alive(v).filter((x) => x.id !== pid && handSize(x) > 0).sort((a, b) => hate(v, me, b) - hate(v, me, a))[0]
      return { a: 'draw', from: q && hate(v, me, q) > 0 ? q.id : 'deck' }
    }
    case 'store': return { a: 'choose', card: best(t.cards)[0].id }
    case 'check': {
      const good = (c: Card) => (t.why === 'dynamite' ? !(c.suit === 'S' && c.rank <= 9) : c.suit === 'H')
      return { a: 'choose', card: (t.cards!.find(good) ?? t.cards![0]).id }
    }
    case 'dying': {
      const beer = alive(v).length > 2 && me.hand.find((c) => c.kind === 'beer')
      if (beer) return { a: 'respond', card: beer.id }
      return me.char === 'healer' && me.hand.length > 1
        ? { a: 'heal', cards: worst(me.hand).slice(0, 2).map((c) => c.id) } : { a: 'take' }
    }
    case 'respond': {
      const use = me.hand.filter((c) => (t.kind === 'ambush' ? isShot(me, c) : isDodge(me, c)))
      return use.length >= t.need ? { a: 'respond', card: worst(use)[0].id } : { a: 'take' }
    }
    case 'duel': {
      const use = me.hand.filter((c) => isShot(me, c))
      return use.length && hate(v, me, v.players[t.other]) > -8 ? { a: 'respond', card: worst(use)[0].id } : { a: 'take' }
    }
    case 'discard': return { a: 'discard', cards: worst(me.hand).slice(0, me.hand.length - me.hp).map((c) => c.id) }
    default: return playTurn(v, me, rnd)
  }
}

function playTurn(v: State, me: Player, rnd: () => number): Action {
  const pid = me.id
  const others = alive(v).filter((q) => q.id !== pid)
  const usable = me.hand.filter((c) => !whyNot(v, pid, c))
  const get = (k: Kind) => usable.find((c) => c.kind === k)
  // Chỉ thỉnh thoảng mới gây hấn với người chưa rõ phe
  const bold = rnd() < 0.35 || others.length <= 2
  const foe = (c: Card, extra: (q: Player) => boolean = () => true) =>
    targetsOf(v, pid, c).map((i) => v.players[i])
      .filter((q) => hate(v, me, q) >= (bold ? 1 : 2) && extra(q))
      .sort((a, b) => hate(v, me, b) - hate(v, me, a) || a.hp - b.hp)[0]

  for (const k of ['train', 'stage', 'store'] as Kind[]) { const c = get(k); if (c) return { a: 'play', card: c.id } }
  const beer = get('beer')
  if (beer && me.hp < me.maxHp) return { a: 'play', card: beer.id }
  for (const k of ['barrel', 'mustang', 'scope'] as Kind[]) { const c = get(k); if (c) return { a: 'play', card: c.id } }

  const cur = gunOf(me)
  const score = (c?: Card) => (c ? (c.kind === 'gun1' ? 2.5 : CARDS[c.kind].range!) : 1)
  const gun = usable.filter((c) => CARDS[c.kind].group === 'gun').sort((a, b) => score(b) - score(a))[0]
  if (gun && score(gun) > score(cur)) return { a: 'play', card: gun.id }

  if (me.char === 'healer' && me.hp <= 2 && me.hand.length >= 4) {
    const cs = [...me.hand].sort((a, b) => VALUE[a.kind] - VALUE[b.kind]).slice(0, 2)
    return { a: 'heal', cards: cs.map((c) => c.id) }
  }
  for (const k of ['panic', 'cat'] as Kind[]) {
    const c = get(k)
    const own = (q: Player) => q.table.filter((x) => x.kind !== 'jail' && x.kind !== 'dynamite')
    const q = c && foe(c, (x) => own(x).length + handSize(x) > 0)
    if (c && q) {
      const gear = own(q).sort((a, b) => VALUE[b.kind] - VALUE[a.kind])[0]
      return { a: 'play', card: c.id, target: q.id, pick: gear && (rnd() < 0.7 || !handSize(q)) ? gear.id : 'hand' }
    }
  }
  const jail = get('jail')
  if (jail) { const q = foe(jail); if (q) return { a: 'play', card: jail.id, target: q.id } }

  const crowd = others.reduce((n, q) => n + hate(v, me, q), 0)
  const boss = others.find((q) => q.role === 'sheriff')
  const spare = boss && (me.role === 'deputy' || (me.role === 'renegade' && others.length > 1)) && boss.hp <= 2
  if (crowd > 0 && !spare) for (const k of ['gatling', 'ambush'] as Kind[]) { const c = get(k); if (c) return { a: 'play', card: c.id } }

  const shots = me.hand.filter((c) => isShot(me, c))
  const duel = get('duel')
  if (duel && shots.length) { const q = foe(duel); if (q) return { a: 'play', card: duel.id, target: q.id } }
  const shot = usable.find((c) => isShot(me, c))
  if (shot && (v.shots === 0 || freeShots(me))) {
    const q = foe(shot, (x) => distance(v, pid, x.id) <= rangeOf(me))
    if (q) return { a: 'play', card: shot.id, target: q.id }
  }
  const saloon = get('saloon')
  if (saloon && me.hp <= me.maxHp - 2) return { a: 'play', card: saloon.id }
  const dyn = get('dynamite')
  if (dyn && me.role !== 'sheriff' && rnd() < 0.5) return { a: 'play', card: dyn.id }
  return { a: 'end' }
}
