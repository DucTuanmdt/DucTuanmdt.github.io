import { DurableObject } from 'cloudflare:workers'
import { DEFAULT_SPEED, SPEEDS, beatMs, botAct, botDelay } from './game/bot'
import { RuleError, apply, newGame, tick } from './game/engine'
import { beatOf, viewFor, waitingFor } from './game/rules'
import type { Action, State } from './game/types'
import { DEFAULT_TIMER, MAX_MISS, OFFLINE_S, PICK_S, REACT_S, TIMERS, TURN_S } from './game/timing'
import type { Env } from './index'

interface Seat {
  token: string
  name: string
  bot: boolean
  avatar?: number
  /** Bot đang đánh thay vì người này vắng mặt */
  away?: boolean
  /** Số lần hết giờ liên tiếp */
  miss?: number
}
/** Đồng hồ của người đang được chờ. `key` đổi nghĩa là tình huống đã khác và phải tính giờ lại. */
interface Clock { key: string; step: number; end: number; total: number }
interface Data { code: string; owner: string; seats: Seat[]; game: State | null; step: number; touched: number; speed?: number; timer?: number; clock?: Clock | null }
type FromClient =
  | { t: 'hello'; token: string; name: string; avatar?: number } | { t: 'avatar'; i: number }
  | { t: 'act'; act: Action; step: number }
  | { t: 'bot' } | { t: 'kick'; i: number } | { t: 'start' } | { t: 'lobby' } | { t: 'nudge' } | { t: 'speed'; i: number } | { t: 'timer'; i: number } | { t: 'back' } | { t: 'bye' }

const AVATARS = 12
const okAvatar = (i: unknown): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < AVATARS
/** Bot nhận con vật chưa ai chọn */
const freeAvatar = (seats: Seat[]) => { for (let i = random(AVATARS), k = 0; k < AVATARS; k++, i = (i + 5) % AVATARS) if (!seats.some((s) => s.avatar === i)) return i; return 0 }
const MAX_SEATS = 7
const MAX_SOCKETS = 14
const MAX_BYTES = 4096
const MAX_PER_10S = 40
/** Bù độ trễ mạng: đồng hồ trên máy người chơi về 0 rồi server mới ra tay */
const GRACE_MS = 700
const IDLE_MS = 6 * 3600_000
const BOT_NAMES = ['Tèo', 'Tí', 'Bưởi', 'Mận', 'Sửu', 'Lúa']
const cleanName = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 14)
const random = (n: number) => crypto.getRandomValues(new Uint32Array(1))[0] % n

/**
 * Một phòng chơi. Giữ state thật của ván, kiểm tra luật và chỉ gửi cho mỗi người phần họ được thấy.
 * Dùng WebSocket Hibernation: không ai làm gì thì object ngủ và không tính thời gian chạy,
 * nên mọi thứ cần nhớ đều nằm trong storage, không nằm trong biến.
 */
export class Room extends DurableObject<Env> {
  private data: Data | null = null
  private rate = new WeakMap<WebSocket, { from: number; n: number }>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    void ctx.blockConcurrencyWhile(async () => { this.data = (await ctx.storage.get<Data>('room')) ?? null })
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  /** Worker gọi khi tạo phòng. false = mã này đang có người dùng. */
  async create(code: string): Promise<boolean> {
    if (this.data) return false
    this.data = { code, owner: '', seats: [], game: null, step: 0, touched: Date.now() }
    await this.save()
    return true
  }

  async fetch(): Promise<Response> {
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response('Phòng quá đông', { status: 429 })
    const { 0: client, 1: server } = new WebSocketPair()
    this.ctx.acceptWebSocket(server)
    return new Response(null, { status: 101, webSocket: client })
  }

  /* ---------- kết nối ---------- */
  private tokenOf = (ws: WebSocket) => (ws.deserializeAttachment() as string | null) ?? ''
  private socketOf(token: string, except?: WebSocket) {
    return this.ctx.getWebSockets().find((w) => w !== except && w.readyState === WebSocket.OPEN && this.tokenOf(w) === token)
  }
  private send(ws: WebSocket | undefined, m: unknown) { try { ws?.send(JSON.stringify(m)) } catch { /* vừa đóng */ } }
  private reject(ws: WebSocket, why: string) {
    this.send(ws, { t: 'no', final: true, why })
    ws.serializeAttachment('')
    try { ws.close(4000, 'rejected') } catch { /* đã đóng */ }
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== 'string' || raw.length > MAX_BYTES) { ws.close(1009, 'too big'); return }
    const now = Date.now()
    const r = this.rate.get(ws)
    if (!r || now - r.from > 10_000) this.rate.set(ws, { from: now, n: 1 })
    else if (++r.n > MAX_PER_10S) { ws.close(1008, 'too fast'); return }

    let m: FromClient
    try { m = JSON.parse(raw) as FromClient } catch { return }
    const d = this.data
    if (!d) { this.reject(ws, 'Không tìm thấy phòng này. Kiểm tra lại mã, hoặc tạo phòng mới.'); return }
    if (m?.t === 'hello') { await this.join(ws, String(m.token), cleanName(m.name), m.avatar); return }

    const token = this.tokenOf(ws)
    const me = token ? d.seats.findIndex((s) => s.token === token) : -1
    if (me < 0) return
    const no = (why: string) => this.send(ws, { t: 'no', why })

    if (m.t === 'act') {
      if (!d.game) return
      // Bản gửi lại của hành động đã xử lý (vừa rớt mạng): chỉ gửi lại kết quả
      const done = d.game.phase === 'pick' ? !!d.game.players[me].char : m.step !== d.step
      if (done) this.snap(me)
      else await this.perform(me, m.act, no, true)
      return
    }
    if (m.t === 'avatar') {
      if (okAvatar(m.i)) { d.seats[me].avatar = m.i; await this.sync() }
      return
    }
    if (m.t === 'back') {
      this.present(d.seats[me])
      await this.sync()
      return
    }
    if (m.t === 'bye') {
      ws.serializeAttachment('')
      if (!d.game) d.seats.splice(me, 1)
      // Chủ động thoát giữa ván: bot đánh thay luôn, khỏi bắt cả bàn chờ
      else d.seats[me].away = true
      ws.close(1000, 'bye')
      await this.sync()
      return
    }
    // Phần còn lại là quyền của trưởng phòng
    if (me !== this.hostIndex()) return
    if (m.t === 'bot' && !d.game && d.seats.length < MAX_SEATS) {
      const base = BOT_NAMES.find((n) => !d.seats.some((s) => s.name === `${n} (bot)`)) ?? 'Bot'
      d.seats.push({ token: `bot-${crypto.randomUUID()}`, name: `${base} (bot)`, bot: true, avatar: freeAvatar(d.seats) })
    } else if (m.t === 'kick' && !d.game && Number.isInteger(m.i) && m.i !== me && d.seats[m.i]) {
      const [s] = d.seats.splice(m.i, 1)
      const other = this.socketOf(s.token)
      if (other) this.reject(other, 'Trưởng phòng đã mời bạn ra.')
    } else if (m.t === 'start' && d.seats.length >= 4 && (!d.game || d.game.phase === 'over')) {
      for (let i = d.seats.length - 1; i > 0; i--) {
        const j = random(i + 1)
        ;[d.seats[i], d.seats[j]] = [d.seats[j], d.seats[i]]
      }
      d.seats.forEach((s) => this.present(s))
      d.game = newGame(d.seats.map((s) => s.name), random(2 ** 31))
      d.step++
    } else if (m.t === 'lobby' && d.game?.phase === 'over') {
      d.game = null
      d.step++
    } else if (m.t === 'speed' && Number.isInteger(m.i) && SPEEDS[m.i]) {
      d.speed = m.i
    } else if (m.t === 'timer' && Number.isInteger(m.i) && TIMERS[m.i]) {
      d.timer = m.i
    } else if (m.t === 'nudge' && d.game) {
      const i = waitingFor(d.game)[0]
      if (i !== undefined) await this.perform(i, botAct(viewFor(d.game, i), i), no)
      return
    } else return
    await this.sync()
  }

  async webSocketClose(ws: WebSocket) { await this.gone(ws) }
  async webSocketError(ws: WebSocket) { await this.gone(ws) }
  private async gone(ws: WebSocket) {
    const token = this.tokenOf(ws)
    // Người chơi đã nối lại bằng socket mới thì không có gì thay đổi
    if (this.data && token && !this.socketOf(token, ws)) await this.sync(ws)
  }

  private async join(ws: WebSocket, token: string, name: string, avatar?: unknown) {
    const d = this.data!
    if (!/^[\w-]{16,64}$/.test(token) || token.startsWith('bot-')) return
    let s = d.seats.find((x) => x.token === token)
    // Đóng tab hoặc đổi máy nên mất token: nhận lại đúng ghế đang vắng nếu trùng tên
    s ??= d.seats.find((x) => !x.bot && !this.socketOf(x.token) && x.name.toLowerCase() === name.toLowerCase())
    if (!s) {
      if (d.game) { this.reject(ws, 'Ván đang chơi rồi. Nếu bạn bị rớt mạng, hãy nhập đúng tên cũ để vào lại.'); return }
      if (d.seats.length >= MAX_SEATS) { this.reject(ws, 'Phòng đã đủ 7 người.'); return }
      let n = name || 'Khách'
      for (let i = 2; d.seats.some((x) => x.name.toLowerCase() === n.toLowerCase()); i++) n = `${name || 'Khách'} ${i}`
      s = { token, name: n, bot: false }
      d.seats.push(s)
    }
    const old = this.socketOf(s.token, ws)
    if (old) { old.serializeAttachment(''); try { old.close(4001, 'replaced') } catch { /* đã đóng */ } }
    if (!d.owner || d.owner === s.token) d.owner = token
    s.token = token
    if (okAvatar(avatar)) s.avatar = avatar
    this.present(s)
    ws.serializeAttachment(token)
    await this.sync()
  }

  /* ---------- ván đấu ---------- */
  private present(s: Seat) { s.away = false; s.miss = 0 }

  private async perform(i: number, a: Action, onError: (why: string) => void, byHuman = false) {
    const d = this.data!
    try {
      d.game = apply(d.game!, i, a)
    } catch (e) {
      onError(e instanceof RuleError ? e.message : 'Hành động không hợp lệ.')
      return
    }
    if (byHuman) this.present(d.seats[i])
    d.step++
    await this.sync()
  }

  /** Người tạo phòng; nếu họ vắng thì người đầu tiên đang có mặt tạm giữ quyền. */
  private hostIndex(gone?: WebSocket): number {
    const { seats, owner } = this.data!
    const here = (s: Seat) => !s.bot && !!this.socketOf(s.token, gone)
    const i = seats.findIndex((s) => s.token === owner && here(s))
    return i >= 0 ? i : seats.findIndex(here)
  }
  private snap(me: number, gone?: WebSocket) {
    const d = this.data!
    const ws = this.socketOf(d.seats[me].token, gone)
    if (!ws) return
    this.send(ws, {
      t: 'snap',
      snap: {
        code: d.code, me, host: this.hostIndex(gone), rev: d.touched, step: d.step, speed: d.speed ?? DEFAULT_SPEED, timer: d.timer ?? DEFAULT_TIMER,
        // Gửi số giây còn lại chứ không gửi giờ kết thúc, vì đồng hồ mỗi máy có thể lệch nhau
        left: d.clock ? Math.max(0, d.clock.end - Date.now()) : null, total: d.clock?.total,
        seats: d.seats.map((s) => ({ name: s.name, avatar: s.avatar, bot: s.bot, online: s.bot || !!this.socketOf(s.token, gone), away: !!s.away })),
        view: d.game && viewFor(d.game, me),
      },
    })
  }

  /** Lưu, gửi cho mọi người, rồi hẹn giờ việc kế tiếp. */
  private async sync(gone?: WebSocket) {
    const d = this.data!
    if (!d.game && !d.seats.some((s) => !s.bot)) { await this.destroy(); return }
    d.touched = Math.max(d.touched + 1, Date.now())
    this.wind(gone)
    await this.save(gone)
    d.seats.forEach((s, i) => { if (!s.bot) this.snap(i, gone) })
  }
  private async save(gone?: WebSocket) {
    await this.ctx.storage.put('room', this.data)
    await this.ctx.storage.setAlarm(Date.now() + this.delay(gone))
  }
  /** Người đang được chờ mà bot phải đánh: bot thật, hoặc người chơi đang vắng mặt. */
  private botTurn(): number | undefined {
    const d = this.data
    return d?.game ? waitingFor(d.game).find((i) => d.seats[i].bot || d.seats[i].away) : undefined
  }
  /** Không còn ai kết nối thì ván tạm dừng, vừa để chờ họ vừa đỡ tốn hạn mức. */
  private watched(gone?: WebSocket) { return this.data!.seats.some((s) => !s.bot && !!this.socketOf(s.token, gone)) }

  /** Lên dây đồng hồ cho người đang được chờ. */
  private wind(gone?: WebSocket) {
    const d = this.data!
    const timer = d.timer ?? DEFAULT_TIMER
    const wait = d.game ? waitingFor(d.game) : []
    if (!timer || !wait.length || beatOf(d.game!) || !this.watched(gone) || this.botTurn() !== undefined && d.game!.phase !== 'pick') { d.clock = null; return }
    const ms = (sec: number) => sec * 1000 * Number(this.env.TIME_SCALE ?? 1)
    const now = Date.now()
    if (d.game!.phase === 'pick') {
      // Cả bàn chọn cùng lúc nên dùng chung một đồng hồ
      const key = `pick|${timer}`
      if (d.clock?.key !== key) d.clock = { key, step: d.step, end: now + ms(PICK_S[timer]), total: ms(PICK_S[timer]) }
      return
    }
    const online = !!this.socketOf(d.seats[wait[0]].token, gone)
    const key = `${d.step}|${wait[0]}|${timer}|${online}`
    if (d.clock?.key === key) return
    const full = ms(d.game!.stack.at(-1)!.t === 'play' ? TURN_S[timer] : REACT_S[timer])
    if (online) { d.clock = { key, step: d.step, end: now + full, total: full }; return }
    // Vừa rớt mạng giữa lúc đang đếm: không được chờ lâu hơn phần giờ còn lại, nhưng vẫn cho vài giây để nối lại
    const left = d.clock?.step === d.step ? Math.max(ms(8), Math.min(d.clock.end - now, ms(OFFLINE_S))) : ms(OFFLINE_S)
    d.clock = { key, step: d.step, end: now + left, total: ms(OFFLINE_S) }
  }

  /** Bao lâu nữa thì phòng cần tự làm gì đó. */
  private delay(gone?: WebSocket) {
    const d = this.data!
    if (!this.watched(gone)) return IDLE_MS
    const beat = d.game && beatOf(d.game)
    if (beat) {
      const s = d.seats[waitingFor(d.game!)[0]]
      return beatMs(beat, !!s && !s.bot && !s.away && !!this.socketOf(s.token, gone), d.speed) * Number(this.env.TIME_SCALE ?? 1)
    }
    if (this.botTurn() !== undefined) return botDelay(d.game!, d.speed)
    return d.clock ? Math.max(0, d.clock.end + GRACE_MS - Date.now()) : IDLE_MS
  }
  async alarm() {
    const d = this.data
    if (!d) return
    const watched = this.watched()
    if (watched && d.game && beatOf(d.game)) {
      d.game = tick(d.game)
      d.step++
      await this.sync()
      return
    }
    let i = watched ? this.botTurn() : undefined
    if (i === undefined && watched && d.game && d.clock && Date.now() >= d.clock.end) {
      // Hết giờ
      i = waitingFor(d.game)[0]
      const s = d.seats[i]
      if (d.game.phase === 'play') s.miss = (s.miss ?? 0) + 1
      if (!this.socketOf(s.token) || (s.miss ?? 0) >= MAX_MISS) s.away = true
    }
    if (i !== undefined) await this.perform(i, botAct(viewFor(d.game!, i), i), (why) => console.error('bot', why))
    else if (Date.now() - d.touched >= IDLE_MS - 1000) await this.destroy()
    else await this.ctx.storage.setAlarm(Date.now() + Math.min(this.delay(), Math.max(1000, d.touched + IDLE_MS - Date.now())))
  }
  /** Phòng bỏ trống hoặc 6 giờ không ai động tới: xoá sạch dữ liệu. */
  private async destroy() {
    this.data = null
    for (const w of this.ctx.getWebSockets()) this.reject(w, 'Phòng đã đóng vì không còn ai chơi.')
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
  }
}
