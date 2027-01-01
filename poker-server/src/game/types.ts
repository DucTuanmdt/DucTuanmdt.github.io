/** Một lá bài là số 0..51: chất = c % 4 (♠♥♦♣), số = floor(c / 4) + 2 (11 J, 12 Q, 13 K, 14 A) */
export type Card = number
export type Mode = 'tour' | 'cash'

/** in: còn tính tiếp, allin: đã cược hết, fold: đã bỏ, out: không được chia ván này */
export type Status = 'in' | 'allin' | 'fold' | 'out'
export type Move = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allin' | 'sb' | 'bb'

export interface Player {
  id: number
  name: string
  chips: number
  /** Đã đặt trong vòng cược này, còn nằm trước mặt */
  bet: number
  /** Tổng đã bỏ vào pot cả ván, gồm cả `bet` */
  total: number
  /** Bài tẩy. Trong view của người khác thì rỗng cho tới khi lật */
  cards: Card[]
  status: Status
  /** Đã hành động kể từ lần raise đủ mức gần nhất */
  acted: boolean
  /** Bài tẩy đã công khai cho cả bàn */
  shown: boolean
  last: { k: Move; x: number } | null
  /** Chơi tự do: đang nghỉ, không được chia bài */
  sit: boolean
  /** Tổng chip đã nhận từ đầu buổi, để tính lời lỗ */
  bought: number
  /** Chip lúc bắt đầu ván, để xếp hạng khi nhiều người cùng bị loại */
  start: number
  /** Bị mời ra: không được chia bài nữa */
  out?: boolean
  /** Giải đấu: hạng khi bị loại */
  place: number | null
}

/**
 * Nhịp nghỉ: không cần ai quyết định, chỉ dừng cho cả bàn kịp nhìn.
 * deal vừa chia bài, street vừa xong vòng cược hoặc chờ lật lá kế (all-in), show lật bài so, end đã trả pot, wait chờ đủ người
 */
export type Beat = 'deal' | 'street' | 'show' | 'end' | 'wait'

/** Phần thưởng của một pot cho một người. `hand` có khi phải so bài. */
export interface Win { p: number; x: number; pot: number; hand?: string; best?: Card[]; cat?: number }

export type Cue =
  | 'shuffle' | 'deal' | 'blind' | 'check' | 'call' | 'bet' | 'raise' | 'allin' | 'fold' | 'collect'
  | 'flop' | 'turn' | 'river' | 'reveal' | 'win' | 'bust' | 'level' | 'rebuy'
/** `a` người gây ra, `x` số chip hoặc số thứ tự, `big` khoảnh khắc lớn (all-in lật bài, bài rất mạnh) */
export interface CueEvent { n: number; c: Cue; a?: number; x?: number; big?: boolean; who?: number[] }

export interface Options { mode: Mode; chips: number; bb: number; /** Giải đấu: bao nhiêu ván thì tăng blind */ pace: number; /** Tới showdown thì lật cả bài người thua */ reveal?: boolean }

export interface State {
  opt: Options
  phase: 'play' | 'over'
  players: Player[]
  deck: Card[]
  board: Card[]
  beat: Beat | null
  /** Người đang được chờ, null khi đang nghỉ nhịp */
  turn: number | null
  dealer: number
  sbAt: number
  bbAt: number
  sb: number
  bb: number
  level: number
  hand: number
  /** Mức cược cao nhất của vòng này */
  bet: number
  /** Mức raise tối thiểu tính thêm vào `bet` */
  minRaise: number
  /** Người bet hoặc raise cuối cùng của vòng này, phải lật bài trước ở showdown */
  aggr?: number | null
  /** Mọi người đã all-in: lật bài và chia nốt các lá chung */
  runout: boolean
  wins: Win[]
  /** Chủ phòng muốn dừng sau ván này */
  finish: boolean
  log: string[]
  cues: CueEvent[]
}

/** Hành động trong lượt, và các việc phụ (show, rebuy, sit) làm được ngoài lượt. */
export type Action = { a: 'fold' } | { a: 'check' } | { a: 'call' } | { a: 'raise'; /** Tổng mức cược của vòng sau khi raise */ to: number }
export type Side = { a: 'show' } | { a: 'rebuy' } | { a: 'sit'; on: boolean }
