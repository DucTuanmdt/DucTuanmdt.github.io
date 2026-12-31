import type { Card, CharId, Kind, Role, Suit } from './types'

export interface CardInfo { name: string; text: string; group: 'attack' | 'help' | 'gear' | 'gun'; range?: number }

export const CARDS: Record<Kind, CardInfo> = {
  bang: { name: 'Bang!', group: 'attack', text: 'Bắn một người trong tầm súng. Mỗi lượt chỉ được bắn 1 lần.' },
  missed: { name: 'Missed!', group: 'help', text: 'Dùng khi bị bắn để tránh mất máu.' },
  beer: { name: 'Beer', group: 'help', text: 'Hồi 1 máu. Cứu được mạng khi sắp gục. Vô dụng khi chỉ còn 2 người.' },
  panic: { name: 'Panic!', group: 'attack', text: 'Lấy 1 lá của người ở khoảng cách 1.' },
  cat: { name: 'Cat Balou', group: 'attack', text: 'Bắt một người bất kỳ bỏ 1 lá.' },
  duel: { name: 'Duel', group: 'attack', text: 'Thách một người. Hai bên lần lượt bỏ lá Bang!, ai hết trước mất 1 máu.' },
  store: { name: 'General Store', group: 'help', text: 'Lật số lá bằng số người còn sống, lần lượt mỗi người chọn 1 lá.' },
  gatling: { name: 'Gatling', group: 'attack', text: 'Bắn tất cả người khác, không tính vào giới hạn 1 lần bắn.' },
  ambush: { name: 'Indians!', group: 'attack', text: 'Mọi người khác phải bỏ 1 lá Bang! hoặc mất 1 máu.' },
  stage: { name: 'Stagecoach', group: 'help', text: 'Rút 2 lá.' },
  train: { name: 'Wells Fargo', group: 'help', text: 'Rút 3 lá.' },
  saloon: { name: 'Saloon', group: 'help', text: 'Mọi người còn sống hồi 1 máu.' },
  barrel: { name: 'Barrel', group: 'gear', text: 'Khi bị bắn thì lật 1 lá, ra chất cơ ♥ là né được.' },
  scope: { name: 'Scope', group: 'gear', text: 'Bạn nhìn người khác gần hơn 1.' },
  mustang: { name: 'Mustang', group: 'gear', text: 'Người khác nhìn bạn xa hơn 1.' },
  jail: { name: 'Jail', group: 'gear', text: 'Nhốt một người (trừ Cảnh sát trưởng). Đầu lượt lật ra ♥ mới thoát, không thì mất lượt.' },
  dynamite: { name: 'Dynamite', group: 'gear', text: 'Đặt trước mặt mình. Đầu lượt lật ra 2–9 bích ♠ là nổ mất 3 máu, không thì chuyền cho người kế.' },
  gun1: { name: 'Volcanic', group: 'gun', range: 1, text: 'Tầm 1. Được bắn không giới hạn trong lượt.' },
  gun2: { name: 'Schofield', group: 'gun', range: 2, text: 'Súng tầm 2.' },
  gun3: { name: 'Remington', group: 'gun', range: 3, text: 'Súng tầm 3.' },
  gun4: { name: 'Rev. Carabine', group: 'gun', range: 4, text: 'Súng tầm 4.' },
  gun5: { name: 'Winchester', group: 'gun', range: 5, text: 'Súng tầm 5.' },
}

export const ROLES: Record<Role, { name: string; goal: string; tip: string }> = {
  sheriff: { name: 'Cảnh sát trưởng', goal: 'Diệt hết Cướp và Kẻ phản bội.', tip: 'Ai cũng biết bạn là ai. Để ý người bắn mình để tìm kẻ địch, và đừng bắn bừa kẻo trúng Phó cảnh sát.' },
  deputy: { name: 'Phó cảnh sát', goal: 'Bảo vệ Cảnh sát trưởng, thắng cùng phe với họ.', tip: 'Đánh những ai tấn công Cảnh sát trưởng. Đừng để Cảnh sát trưởng hiểu lầm mình là Cướp.' },
  outlaw: { name: 'Cướp', goal: 'Hạ Cảnh sát trưởng.', tip: 'Dồn sức vào Cảnh sát trưởng. Còn xa quá thì tìm súng tầm xa hoặc phá đồ của họ trước. Ai cũng bắn Cảnh sát trưởng thì nhiều khả năng là đồng bọn.' },
  renegade: { name: 'Kẻ phản bội', goal: 'Là người cuối cùng sống sót, hạ Cảnh sát trưởng sau cùng.', tip: 'Giữ thế cân bằng: giúp bên yếu, đừng để Cảnh sát trưởng gục sớm vì khi đó phe Cướp thắng.' },
}

export const ROLE_SETS: Record<number, Role[]> = {
  4: ['sheriff', 'renegade', 'outlaw', 'outlaw'],
  5: ['sheriff', 'renegade', 'outlaw', 'outlaw', 'deputy'],
  6: ['sheriff', 'renegade', 'outlaw', 'outlaw', 'outlaw', 'deputy'],
  7: ['sheriff', 'renegade', 'outlaw', 'outlaw', 'outlaw', 'deputy', 'deputy'],
}

export const CHARS: Record<CharId, { name: string; hp: number; text: string }> = {
  tough: { name: 'Bart Cassidy', hp: 4, text: 'Mỗi lần mất 1 máu thì rút 1 lá.' },
  redblack: { name: 'Black Jack', hp: 4, text: 'Đầu lượt lật lá rút thứ hai cho mọi người xem, nếu đỏ (♥♦) thì rút thêm 1 lá.' },
  swap: { name: 'Calamity Janet', hp: 4, text: 'Dùng Bang! như Missed! và ngược lại.' },
  revenge: { name: 'El Gringo', hp: 3, text: 'Ai làm mất máu thì rút ngẫu nhiên 1 lá trên tay người đó, theo từng máu.' },
  pickpocket: { name: 'Jesse Jones', hp: 4, text: 'Lá rút đầu tiên của lượt có thể lấy từ tay người khác.' },
  barrel: { name: 'Jourdonnais', hp: 4, text: 'Luôn có sẵn một Barrel, cộng dồn với Barrel thật.' },
  seer: { name: 'Kit Carlson', hp: 4, text: 'Đầu lượt xem 3 lá trên cùng và giữ 2.' },
  lucky: { name: 'Lucky Duke', hp: 4, text: 'Mỗi lần phải lật bài thì lật 2 lá và chọn 1.' },
  ghost: { name: 'Paul Regret', hp: 3, text: 'Người khác luôn nhìn bạn xa hơn 1.' },
  scrap: { name: 'Pedro Ramirez', hp: 4, text: 'Lá rút đầu tiên của lượt có thể lấy từ chồng bài bỏ.' },
  eagle: { name: 'Rose Doolan', hp: 4, text: 'Luôn nhìn người khác gần hơn 1.' },
  healer: { name: 'Sid Ketchum', hp: 4, text: 'Bỏ 2 lá để hồi 1 máu, trong lượt mình hoặc khi sắp gục.' },
  double: { name: 'Slab the Killer', hp: 4, text: 'Phải dùng 2 lần Missed! mới tránh được lá Bang! của bạn.' },
  empty: { name: 'Suzy Lafayette', hp: 4, text: 'Hễ hết bài trên tay thì rút 1 lá.' },
  vulture: { name: 'Vulture Sam', hp: 4, text: 'Khi có người bị loại thì lấy hết bài của họ.' },
  rapid: { name: 'Willy the Kid', hp: 4, text: 'Được bắn không giới hạn trong lượt.' },
}

export const SUIT: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' }
export const rankText = (r: number) => ({ 11: 'J', 12: 'Q', 13: 'K', 14: 'A' })[r] ?? String(r)
export const cardText = (c: Card) => `${CARDS[c.kind].name} ${rankText(c.rank)}${SUIT[c.suit]}`

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)
const DECK: [Kind, Suit, number[]][] = [
  ['bang', 'S', [14]], ['bang', 'D', range(2, 14)], ['bang', 'H', [12, 13, 14]], ['bang', 'C', range(2, 9)],
  ['missed', 'S', range(2, 8)], ['missed', 'C', range(10, 14)],
  ['beer', 'H', range(6, 11)],
  ['panic', 'H', [11, 12, 14]], ['panic', 'D', [8]],
  ['cat', 'H', [13]], ['cat', 'D', [9, 10, 11]],
  ['duel', 'D', [12]], ['duel', 'S', [11]], ['duel', 'C', [8]],
  ['store', 'C', [9]], ['store', 'S', [12]],
  ['gatling', 'H', [10]], ['ambush', 'D', [13, 14]],
  ['stage', 'S', [9, 9]], ['train', 'H', [3]], ['saloon', 'H', [5]],
  ['barrel', 'S', [12, 13]], ['scope', 'S', [14]], ['mustang', 'H', [8, 9]],
  ['jail', 'S', [10, 11]], ['jail', 'H', [4]], ['dynamite', 'H', [2]],
  ['gun1', 'S', [10]], ['gun1', 'C', [10]], ['gun2', 'C', [11, 12]], ['gun2', 'S', [13]],
  ['gun3', 'C', [13]], ['gun4', 'C', [14]], ['gun5', 'S', [8]],
]
export function makeDeck(): Card[] {
  let id = 1
  return DECK.flatMap(([kind, suit, ranks]) => ranks.map((rank) => ({ id: id++, kind, suit, rank })))
}
