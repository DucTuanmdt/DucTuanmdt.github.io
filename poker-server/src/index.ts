import { Room } from './room'
export { Room }

export interface Env { ROOMS: DurableObjectNamespace<Room>; ALLOWED_ORIGINS: string; /** Chỉ dùng khi test: 0.1 = đồng hồ chạy nhanh gấp 10 */ TIME_SCALE?: string }

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const newCode = () => Array.from(crypto.getRandomValues(new Uint32Array(5)), (n) => LETTERS[n % LETTERS.length]).join('')

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url)
    if (pathname === '/') return new Response('Poker server đang chạy.', { headers: { 'content-type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' } })

    // Trình duyệt luôn gửi Origin thật, nên trang web khác không mượn được server này
    const origin = req.headers.get('Origin') ?? ''
    if (!env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).includes(origin)) return new Response('Không được phép', { status: 403 })
    const headers = { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' }
    // Đặt phòng ở châu Á cho gần người chơi
    const room = (code: string) => env.ROOMS.get(env.ROOMS.idFromName(code), { locationHint: 'apac' })

    if (pathname === '/rooms' && req.method === 'POST') {
      for (let i = 0; i < 5; i++) {
        const code = newCode()
        if (await room(code).create(code)) return Response.json({ code }, { headers })
      }
      return new Response('Thử lại sau', { status: 503, headers })
    }
    const m = /^\/rooms\/([A-Z2-9]{5})$/.exec(pathname)
    if (m && req.headers.get('Upgrade') === 'websocket') return room(m[1]).fetch(req)
    return new Response('Không có trang này', { status: 404, headers })
  },
} satisfies ExportedHandler<Env>
