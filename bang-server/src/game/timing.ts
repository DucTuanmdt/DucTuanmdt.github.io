/** Thời gian chờ tối đa (chỉ có ở bản chơi qua server). Đơn vị: giây. */
export const TIMERS = ['Tắt', 'Vừa', 'Nhanh'] as const
export const DEFAULT_TIMER = 1
/** Chỉ số theo TIMERS; Tắt = chờ mãi. */
export const TURN_S = [0, 60, 35]
export const REACT_S = [0, 25, 15]
export const PICK_S = [0, 60, 35]
/** Người đang mất mạng */
export const OFFLINE_S = 20
/** Hết giờ liên tiếp bấy nhiêu lần thì coi như treo máy */
export const MAX_MISS = 2
