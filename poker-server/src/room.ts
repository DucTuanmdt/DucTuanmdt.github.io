import { DurableObject } from 'cloudflare:workers'
import { DEFAULT_SPEED, SPEEDS, autoAct, beatMs, botAct, botDelay } from './game/bot'
import { secure } from './game/cards'
import { RuleError, addPlayer, apply, kick, newGame, side, tick } from './game/engine'
import { DEFAULT_PICKS, LIMITS, MAX_SEATS, MIN_SEATS, canDeal, dealsNext, optionsOf, viewFor, type Picks } from './game/rules'
import type { Action, Side, State } from './game/types'
import { DEFAULT_TIMER, MAX_MISS, TURN_S } from './game/timing'
import type { Env } from './index'

interface Seat {
  token: string
  name: string
  bot: boolean
  avatar?: number
  /** Vắng mặt: máy tự check hoặc fold hộ, không bao giờ tự cược */
  away?: boolean
  /** Số lần hết giờ liên tiếp */
  miss?: number
  /** Sẵn sàng cho ván mới */
  ready?: boolean
  /** Bị mời ra giữa buổi: ghế còn giữ chỗ trong ván nhưng không ai ngồi */
  gone?: boolean
}
/** Đồng hồ của người đang được chờ. `key` đổi nghĩa là tình huống đã khác và phải tính giờ lại. */
interface Clock { key: string; end: number; total: number }
interface Data { code: string; owner: string; seats: Seat[]; game: State | null; step: number; touched: number; picks: Picks; speed?: number; timer?: number; clock?: Clock | null; /** Nhịp nghỉ hiện tại kết thúc lúc nào; tin khác đến giữa chừng không làm nó dài thêm */ beatKey?: string; beatEnd?: number; /** Token vừa bị mời ra, để máy của họ không tự nối lại vào bàn */ kicked?: string[] }
type FromClient =
  | { t: 'hello'; token: string; name: string; avatar?: number } | { t: 'avatar'; i: number }
  | { t: 'act'; act: Action; step: number } | { t: 'side'; act: Side } | { t: 'ready' } | { t: 'force' }
  | { t: 'opt'; k: keyof Picks; i: number } | { t: 'finish'; on: boolean }
  | { t: 'bot' } | { t: 'kick'; i: number } | { t: 'start' } | { t: 'lobby' } | { t: 'nudge' } | { t: 'speed'; i: number } | { t: 'timer'; i: number } | { t: 'back' } | { t: 'bye' }

const AVATARS = 12
const okAvatar = (i: unknown): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < AVATARS
/** Bot nhận con vật chưa ai chọn */
const freeAvatar = (seats: Seat[]) => { for (let i = random(AVATARS), k = 0; k < AVATARS; k++, i = (i + 5) % AVATARS) if (!seats.some((s) => s.avatar === i)) return i; return 0 }
const MAX_SOCKETS = 14
const MAX_BYTES = 4096
const MAX_PER_10S = 40
/** Bù độ trễ mạng: đồng hồ trên máy người chơi về 0 rồi server mới ra tay */
const GRACE_MS = 700
const IDLE_MS = 6 * 3600_000
const AWAY_MS = 900
const BOT_NAMES = ['Tèo', 'Tí', 'Bưởi', 'Mận', 'Sửu', 'Lúa']
const cleanName = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 14)
const random = secure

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
    this.data = { code, owner: '', seats: [], game: null, step: 0, touched: Date.now(), picks: { ...DEFAULT_PICKS } }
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
    if (!m) return
    if (m.t === 'hello') { await this.join(ws, String(m.token), cleanName(m.name), m.avatar); return }

    const token = this.tokenOf(ws)
    const me = token ? d.seats.findIndex((s) => s.token === token) : -1
    if (me < 0) return
    const no = (why: string) => this.send(ws, { t: 'no', why })

    if (m.t === 'act') {
      if (!d.game) return
      // Bản gửi lại của hành động đã xử lý (vừa rớt mạng): chỉ gửi lại kết quả
      if (m.step !== d.step) this.snap(me)
      else await this.perform(me, m.act, no, true)
      return
    }
    if (m.t === 'side') {
      if (!d.game) return
      try { d.game = side(d.game, me, m.act) } catch (e) { no(e instanceof RuleError ? e.message : 'Hành động không hợp lệ.'); return }
      if (m.act.a !== 'show') d.seats[me].away = false
      // Nạp chip xong là muốn chơi tiếp, khỏi bấm thêm lần nữa
      if (m.act.a === 'rebuy' && d.game.beat === 'end') d.seats[me].ready = true
      await this.sync()
      return
    }
    if (m.t === 'ready') {
      if (d.game?.beat !== 'end' || d.seats[me].ready) return
      d.seats[me].ready = true
      await this.sync()
      return
    }
    if (m.t === 'avatar') {
      if (okAvatar(m.i)) { d.seats[me].avatar = m.i; await this.sync() }
      return
    }
    if (m.t === 'back') {
      this.present(me)
      await this.sync()
      return
    }
    if (m.t === 'bye') {
      ws.serializeAttachment('')
      if (!d.game) d.seats.splice(me, 1)
      // Chủ động thoát giữa ván: tự fold luôn, khỏi bắt cả bàn chờ
      else this.absent(me)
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
    } else if (m.t === 'kick' && d.game?.phase === 'play' && Number.isInteger(m.i) && m.i !== me && d.seats[m.i] && !d.seats[m.i].gone) {
      const s = d.seats[m.i], other = this.socketOf(s.token), before = `${d.game.turn}|${d.game.beat}`
      if (!s.bot) d.kicked = [...(d.kicked ?? []), s.token].slice(-20)
      Object.assign(s, { token: `gone-${crypto.randomUUID()}`, gone: true, away: true, ready: false })
      d.game = kick(d.game, m.i)
      if (`${d.game.turn}|${d.game.beat}` !== before) d.step++
      if (other) this.reject(other, 'Trưởng phòng đã mời bạn ra.')
    } else if (m.t === 'force' && d.game && dealsNext(d.game)) {
      await this.step()
      return
    } else if (m.t === 'start' && d.seats.filter((s) => !s.gone).length >= MIN_SEATS && (!d.game || d.game.phase === 'over')) {
      d.seats = d.seats.filter((s) => !s.gone)
      for (const s of d.seats) s.ready = false
      for (let i = d.seats.length - 1; i > 0; i--) {
        const j = random(i + 1)
        ;[d.seats[i], d.seats[j]] = [d.seats[j], d.seats[i]]
      }
      d.game = null
      d.seats.forEach((_, i) => this.present(i))
      d.game = newGame(d.seats.map((s) => s.name), optionsOf(d.picks), secure)
      d.step++
    } else if (m.t === 'opt' && !d.game && Object.hasOwn(LIMITS, m.k) && Number.isInteger(m.i) && m.i >= 0 && m.i < LIMITS[m.k]) {
      d.picks[m.k] = m.i
    } else if (m.t === 'finish' && d.game?.phase === 'play') {
      d.game.finish = m.on === true
    } else if (m.t === 'lobby' && d.game?.phase === 'over') {
      d.seats = d.seats.filter((s) => !s.gone)
      d.game = null
      d.step++
    } else if (m.t === 'speed' && Number.isInteger(m.i) && SPEEDS[m.i]) {
      d.speed = m.i
    } else if (m.t === 'timer' && Number.isInteger(m.i) && TURN_S[m.i]) {
      d.timer = m.i
    } else if (m.t === 'nudge' && d.game?.turn != null) {
      const i = d.game.turn
      // Chỉ gỡ kẹt: không cho trưởng phòng ép người đang có mặt fold khi đồng hồ vẫn chạy
      if (d.clock && this.socketOf(d.seats[i].token)) return
      await this.perform(i, autoAct(viewFor(d.game, i), i), no)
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
    if (!/^[\w-]{16,64}$/.test(token) || /^(bot|gone)-/.test(token)) return
    if (d.kicked?.includes(token)) {
      d.kicked = d.kicked.filter((t) => t !== token)
      this.reject(ws, 'Trưởng phòng đã mời bạn ra.')
      await this.save()
      return
    }
    let s = d.seats.find((x) => x.token === token)
    // Đóng tab hoặc đổi máy nên mất token: nhận lại đúng ghế đang vắng nếu trùng tên
    s ??= d.seats.find((x) => !x.bot && !x.gone && !this.socketOf(x.token) && x.name.toLowerCase() === name.toLowerCase())
    if (!s) {
      const open = !d.game || (d.game.phase === 'play' && d.game.opt.mode === 'cash')
      if (!open) { this.reject(ws, 'Giải đang đấu rồi. Nếu bạn bị rớt mạng, hãy nhập đúng tên cũ để vào lại.'); return }
      // Bàn hết chỗ thì lấy ghế của người đã bị mời ra, miễn là ván này không còn tính họ
      const spare = d.game && d.seats.length >= MAX_SEATS ? d.seats.findIndex((x, i) => x.gone && ['out', 'fold'].includes(d.game!.players[i].status) && !d.game!.players[i].total) : -1
      if (d.seats.length >= MAX_SEATS && spare < 0) { this.reject(ws, `Bàn đã đủ ${MAX_SEATS} người.`); return }
      let n = name || 'Khách'
      for (let i = 2; d.seats.some((x) => !x.gone && x.name.toLowerCase() === n.toLowerCase()); i++) n = `${name || 'Khách'} ${i}`
      s = { token, name: n, bot: false }
      const at = spare < 0 ? d.seats.length : spare
      d.seats[at] = s
      if (d.game) d.game = addPlayer(d.game, n, at)
    }
    const old = this.socketOf(s.token, ws)
    if (old) { old.serializeAttachment(''); try { old.close(4001, 'replaced') } catch { /* đã đóng */ } }
    if (!d.owner || d.owner === s.token) d.owner = token
    s.token = token
    if (okAvatar(avatar)) s.avatar = avatar
    this.present(d.seats.indexOf(s))
    ws.serializeAttachment(token)
    await this.sync()
  }

  /* ---------- ván đấu ---------- */
  private present(i: number) {
    const s = this.data!.seats[i]
    if (s.away) this.rest(i, false)
    s.away = false; s.miss = 0
  }
  private absent(i: number) {
    this.data!.seats[i].away = true
    this.rest(i, true)
  }
  /** Chơi tự do: vắng mặt thì ngồi nghỉ, không bị trừ blind. Giải đấu thì vẫn bị trừ như ở sòng. */
  private rest(i: number, on: boolean) {
    const d = this.data!
    if (d.game?.phase === 'play' && d.game.opt.mode === 'cash') d.game = side(d.game, i, { a: 'sit', on })
  }

  private async perform(i: number, a: Action, onError: (why: string) => void, byHuman = false) {
    const d = this.data!
    try {
      d.game = apply(d.game!, i, a)
    } catch (e) {
      onError(e instanceof RuleError ? e.message : 'Hành động không hợp lệ.')
      return
    }
    if (byHuman) this.present(i)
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
        code: d.code, me, host: this.hostIndex(gone), step: d.step, picks: d.picks, speed: d.speed ?? DEFAULT_SPEED, timer: d.timer ?? DEFAULT_TIMER,
        // Gửi số giây còn lại chứ không gửi giờ kết thúc, vì đồng hồ mỗi máy có thể lệch nhau
        left: d.clock ? Math.max(0, d.clock.end - Date.now()) : null, total: d.clock?.total,
        seats: d.seats.map((s, i) => ({ name: s.name, avatar: s.avatar, bot: s.bot, online: s.bot || !!this.socketOf(s.token, gone), away: !!s.away, ready: !!s.ready, need: this.need(i, gone), gone: !!s.gone })),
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
    const key = this.beating(gone) ? `${d.step}|${d.game!.beat}` : ''
    if (d.beatKey !== key) { d.beatKey = key; d.beatEnd = key ? Date.now() + (d.game!.beat === 'end' && d.seats.some((s) => s.ready) ? 250 : beatMs(d.game!) * Number(this.env.TIME_SCALE ?? 1)) : 0 }
    await this.save(gone)
    d.seats.forEach((s, i) => { if (!s.bot) this.snap(i, gone) })
  }
  private async save(gone?: WebSocket) {
    await this.ctx.storage.put('room', this.data)
    await this.ctx.storage.setAlarm(Date.now() + this.delay(gone))
  }
  /** Người đang được chờ mà máy phải đánh: bot thật, hoặc người chơi đang vắng mặt. */
  private autoTurn(): number | undefined {
    const d = this.data
    const i = d?.game?.turn
    return i != null && (d!.seats[i].bot || d!.seats[i].away) ? i : undefined
  }
  /** Không còn ai kết nối thì ván tạm dừng, vừa để chờ họ vừa đỡ tốn hạn mức. */
  private watched(gone?: WebSocket) { return this.data!.seats.some((s) => !s.bot && !!this.socketOf(s.token, gone)) }
  /** Ván mới phải chờ người này sẵn sàng: đang ngồi chơi, có mặt, chưa bấm. Bot, người vắng, nghỉ hoặc bị loại thì không chờ. */
  private need(i: number, gone?: WebSocket) {
    const g = this.data!.game, s = this.data!.seats[i], p = g?.players[i]
    if (!g || !p || !dealsNext(g) || s.bot || s.away || s.gone || s.ready || p.sit || p.place !== null) return false
    return (p.chips > 0 || g.opt.mode === 'cash') && !!this.socketOf(s.token, gone)
  }
  /** Có nhịp nghỉ cần đi tiếp không. Đang chờ đủ người hoặc chờ sẵn sàng thì không. */
  private beating(gone?: WebSocket) {
    const g = this.data!.game
    if (!g?.beat) return false
    if (g.beat === 'wait') return g.finish || canDeal(g)
    return g.beat !== 'end' || !this.data!.seats.some((_, i) => this.need(i, gone))
  }

  /** Lên dây đồng hồ cho người đang được chờ. */
  private wind(gone?: WebSocket) {
    const d = this.data!
    const timer = d.timer ?? DEFAULT_TIMER
    const i = d.game?.turn
    if (i == null || this.autoTurn() !== undefined || !this.watched(gone)) { d.clock = null; return }
    const ms = (sec: number) => sec * 1000 * Number(this.env.TIME_SCALE ?? 1)
    const now = Date.now()
    // Mất mạng hay nối lại giữa chừng không làm đồng hồ đổi
    const key = `${d.step}|${i}|${timer}`
    if (d.clock?.key !== key) d.clock = { key, end: now + ms(TURN_S[timer]), total: ms(TURN_S[timer]) }
  }

  /** Bao lâu nữa thì phòng cần tự làm gì đó. */
  private delay(gone?: WebSocket) {
    const d = this.data!
    if (!this.watched(gone)) return IDLE_MS
    if (this.beating(gone)) return Math.max(0, (d.beatEnd ?? 0) - Date.now())
    const i = this.autoTurn()
    if (i !== undefined) return d.seats[i].bot ? botDelay(d.speed) : AWAY_MS
    return d.clock ? Math.max(0, d.clock.end + GRACE_MS - Date.now()) : IDLE_MS
  }
  /** Đi tiếp sau một nhịp nghỉ. */
  private async step() {
    const d = this.data!
    if (d.game!.beat === 'end') {
      for (const s of d.seats) s.ready = false
      // Bot hết chip thì tự nạp lại
      if (d.game!.opt.mode === 'cash') d.seats.forEach((s, i) => { if (s.bot && !d.game!.players[i].chips) d.game = side(d.game!, i, { a: 'rebuy' }) })
    }
    d.game = tick(d.game!, secure)
    d.step++
    await this.sync()
  }
  async alarm() {
    const d = this.data
    if (!d) return
    const watched = this.watched()
    if (watched && this.beating() && Date.now() >= (d.beatEnd ?? 0) - 20) { await this.step(); return }
    let i = watched ? this.autoTurn() : undefined
    if (i === undefined && watched && d.game?.turn != null && d.clock && Date.now() >= d.clock.end) {
      // Hết giờ
      i = d.game.turn
      const s = d.seats[i]
      s.miss = (s.miss ?? 0) + 1
      if (!this.socketOf(s.token) || s.miss >= MAX_MISS) this.absent(i)
    }
    if (i !== undefined) {
      const v = viewFor(d.game!, i)
      await this.perform(i, d.seats[i].bot ? botAct(v, i, secure) : autoAct(v, i), (why) => console.error('auto', why))
    } else if (Date.now() - d.touched >= IDLE_MS - 1000) await this.destroy()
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
