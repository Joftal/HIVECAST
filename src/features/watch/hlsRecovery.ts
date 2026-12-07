/**
 * HLS 清单加载与点播起播恢复策略（纯逻辑模块，供 Player 与回归单测共用）。
 *
 * hls.js 在首个清单尚未加载成功时调用 `startLoad()` 是空操作（levels 为空），
 * 必须对清单阶段错误重新调用 `loadSource(url)` 并设置有限次退避重试，
 * 避免播放器永久卡死在「缓冲中」。
 */

export const MANIFEST_RETRY_DELAYS_MS = [500, 1000, 1500] as const;

export const MANIFEST_BOOT_TIMEOUT_MS = 12_000;

const MANIFEST_ERROR_DETAILS = new Set([
  "manifestLoadError",
  "manifestLoadTimeOut",
  "manifestParsingError",
  "manifestIncompatibleCodecsError",
]);

export function isManifestStageError(manifestLoaded: boolean, details: string | undefined): boolean {
  if (!manifestLoaded) return true;
  return Boolean(details && MANIFEST_ERROR_DETAILS.has(details));
}

/** 返回第 `attempt` 次（从 1 开始）清单重试前的退避毫秒数；超出上限返回 null 表示应上报致命错误。 */
export function manifestRetryDelayMs(attempt: number): number | null {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > MANIFEST_RETRY_DELAYS_MS.length) {
    return null;
  }
  return MANIFEST_RETRY_DELAYS_MS[attempt - 1];
}

/**
 * 计算 hls.js 的 `startPosition`：
 * - 点播（VOD）：永远显式给出非负秒数（优先卡死重载前的 `resumeAtSec`，其次 `startAtSec`，最低为 0），
 *   避免渐进 `EVENT` 播放列表尚无 `#EXT-X-ENDLIST` 时 `-1` 跳到直播边缘。
 * - 直播：保持 `-1` 贴近直播边缘。
 */
export function computeInitialStartPosition(
  vod: boolean,
  startAtSec: number | undefined,
  resumeAtSec: number | null | undefined,
): number {
  if (!vod) return -1;
  if (typeof resumeAtSec === "number" && Number.isFinite(resumeAtSec) && resumeAtSec >= 0) {
    return resumeAtSec;
  }
  if (typeof startAtSec === "number" && Number.isFinite(startAtSec) && startAtSec >= 0) {
    return startAtSec;
  }
  return 0;
}
