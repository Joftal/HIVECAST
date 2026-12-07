/**
 * 直播弹幕后台恢复防爆与单帧上限守卫（纯逻辑模块，供 DanmakuCanvas 与回归单测共用）。
 *
 * 窗口最小化或切到后台时 rAF 暂停，但 IPC 仍持续收到实时弹幕；
 * 恢复前景时按真实墙钟丢弃过期积压并限制单帧入屏量，避免单帧渲染数千条卡死。
 */

export const MAX_HIDDEN_SCROLL_QUEUE = 60;
export const MAX_HIDDEN_FIXED_QUEUE = 20;
export const MAX_HIDDEN_SC_QUEUE = 20;
export const LIVE_RESUME_GAP_MS = 1500;
export const LIVE_STALE_MS = 2000;
export const MAX_LIVE_SPAWN_PER_FRAME = 40;
export const MAX_LIVE_FIXED_SPAWN_PER_FRAME = 12;
export const MAX_LIVE_ANIMATED_NODES = 60;

export type LiveTimedEntry = {
  at: number;
  wallAt?: number;
};

/**
 * 在检测到 rAF 长时间暂停后恢复时清理过期的实时滚动弹幕：
 * - 真实墙钟超过 `staleMs` 的旧弹幕直接丢弃；
 * - 仍在窗口内的新鲜弹幕将逻辑时间戳重置到当前 `animClock`，避免恢复瞬间跳到屏幕中段。
 */
export function pruneStaleLiveScrollQueue<T extends LiveTimedEntry>(
  queue: T[],
  wallNow: number,
  animClock: number,
  staleMs = LIVE_STALE_MS,
): void {
  let write = 0;
  for (let read = 0; read < queue.length; read += 1) {
    const entry = queue[read];
    if (entry.wallAt !== undefined && wallNow - entry.wallAt > staleMs) {
      continue;
    }
    entry.at = animClock;
    queue[write++] = entry;
  }
  queue.length = write;
}

/** 清理过期的实时固定/SC 队列项（按真实墙钟寿命判定）。 */
export function pruneStaleLiveEntries<T extends { wallAt?: number }>(
  queue: T[],
  wallNow: number,
  staleMs: number,
): void {
  let write = 0;
  for (let read = 0; read < queue.length; read += 1) {
    const entry = queue[read];
    if (entry.wallAt !== undefined && wallNow - entry.wallAt > staleMs) {
      continue;
    }
    queue[write++] = entry;
  }
  queue.length = write;
}
