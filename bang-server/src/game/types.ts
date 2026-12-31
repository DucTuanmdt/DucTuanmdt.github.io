export type Suit = 'S' | 'H' | 'D' | 'C'
export type Kind =
  | 'bang' | 'missed' | 'beer' | 'panic' | 'cat' | 'duel' | 'store' | 'gatling' | 'ambush' | 'stage' | 'train' | 'saloon'
  | 'barrel' | 'scope' | 'mustang' | 'jail' | 'dynamite' | 'gun1' | 'gun2' | 'gun3' | 'gun4' | 'gun5'
export type Role = 'sheriff' | 'deputy' | 'outlaw' | 'renegade'
export type CharId =
  | 'tough' | 'redblack' | 'swap' | 'revenge' | 'pickpocket' | 'barrel' | 'seer' | 'lucky'
  | 'ghost' | 'scrap' | 'eagle' | 'healer' | 'double' | 'empty' | 'vulture' | 'rapid'
/** rank: 2..14 (11=J, 12=Q, 13=K, 14=A) */
export interface Card { id: number; kind: Kind; suit: Suit; rank: number }

export interface Player {
  id: number
  name: string
  /** null trong view = chưa lộ vai */
  role: Role | null
  char: CharId | null
  options: CharId[]
  hp: number
  maxHp: number
  hand: Card[]
  /** Chỉ có trong view: số lá trên tay, vì `hand` của người khác bị xoá */
  handCount?: number
  table: Card[]
  alive: boolean
}

/** Các việc đang dang dở, xếp chồng: việc trên cùng được xử lý trước. */
export type Task =
  | { t: 'turn'; p: number; stage: number }
  | { t: 'draw'; p: number; cards?: Card[] }
  | { t: 'play'; p: number }
  | { t: 'discard'; p: number }
  | { t: 'respond'; p: number; src: number; kind: 'bang' | 'gatling' | 'ambush'; need: number; barrels: number }
  | { t: 'duel'; p: number; other: number; starter: number }
  | { t: 'store'; p: number; cards: Card[]; order: number[] }
  | { t: 'dying'; p: number; n: number; src: number | null }
  | { t: 'check'; p: number; why: 'dynamite' | 'jail' | 'barrel'; cards?: Card[]; /** Lá phán xét đã lật, đang cho cả bàn xem */ shown?: Card; good?: boolean }

export type Winner = 'law' | 'outlaw' | 'renegade'

/** Tín hiệu âm thanh kèm theo một diễn biến. Engine chỉ báo "có chuyện gì", UI tự chọn tiếng. */
export type Cue =
  | 'shot' | 'gatling' | 'dodge' | 'hit' | 'dead' | 'barrel' | 'flip' | 'draw' | 'discard' | 'shuffle' | 'beer' | 'saloon' | 'panic' | 'cat'
  | 'duel' | 'store' | 'indians' | 'horse' | 'train' | 'gun' | 'gear' | 'jail' | 'free' | 'fuse' | 'boom'
  | 'suspense' | 'good' | 'bad'

/** `a` người gây ra, `b` người chịu, `x` số lượng (máu, lá), `k` lá bài liên quan */
export interface CueEvent { n: number; c: Cue; a?: number; b?: number; x?: number; k?: Kind }

export interface State {
  /** Các tín hiệu gần nhất, `n` tăng dần (ván lưu từ bản cũ có thể chưa có) */
  cues?: CueEvent[]
  seed: number
  phase: 'pick' | 'play' | 'over'
  players: Player[]
  deck: Card[]
  deckCount?: number
  discard: Card[]
  stack: Task[]
  turn: number
  /** Số lá Bang! đã đánh trong lượt */
  shots: number
  /** >0: từng đánh Cảnh sát trưởng, <0: từng đánh kẻ thù của họ. Thông tin công khai, bot dùng để đoán vai. */
  aggro: number[]
  log: string[]
  last: { n: number; by: number; to: number | null; card: Card } | null
  winner: Winner | null
}

export type Action =
  | { a: 'pick'; char: CharId }
  | { a: 'play'; card: number; target?: number; pick?: number | 'hand' }
  | { a: 'end' }
  | { a: 'discard'; cards: number[] }
  | { a: 'respond'; card: number }
  | { a: 'take' }
  | { a: 'draw'; from: 'deck' | 'discard' | number }
  | { a: 'keep'; cards: number[] }
  | { a: 'choose'; card: number }
  | { a: 'heal'; cards: number[] }
  /** Rút bài đầu lượt, hoặc lật lá phán xét */
  | { a: 'go' }
