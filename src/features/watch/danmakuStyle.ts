import type { DanmakuFontFamily, DanmakuOutline } from "../../lib/danmakuPrefs";

/** B 站弹幕的基准字号（textData.size 默认 25），不是最终的屏幕字号。 */
export const DANMAKU_BASE_FONT = 25;

/** B 站大表情的默认缩放：1.6 × 1.125em = 1.8em。 */
export const DANMAKU_LARGE_EMOTE_SCALE = 1.8;

// Unicode emoji 也走 Canvas 文本绘制，字体栈末尾必须带系统彩色 emoji 字体，
// 否则 Windows/macOS 会把 emoji 画成单色轮廓或缺字方块。
const EMOJI_FALLBACK =
  '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

// 默认字体栈对齐 B 站（SimHei / Microsoft JhengHei → macOS 回退到系统中文字体）。
// serif/kai 保留为 HIVECAST 的额外选项。
export const DANMAKU_FONT_FAMILIES: Record<DanmakuFontFamily, string> = {
  // Arial 放在 PingFang 前：B 站在 macOS 上 SimHei 缺失时英文回退 Arial，中文再回退 PingFang。
  sans: `SimHei, "Microsoft JhengHei", Arial, Helvetica, "PingFang SC", "Heiti SC", ${EMOJI_FALLBACK}`,
  serif: `"Songti SC", SimSun, serif, ${EMOJI_FALLBACK}`,
  kai: `"Kaiti SC", KaiTi, STKaiti, serif, ${EMOJI_FALLBACK}`,
};

/**
 * B 站 fullScreenSync 的字号公式（danmaku-v2.js getFontSize）。
 *
 * 关掉「弹幕随屏幕缩放」时就是 25 × 用户倍率；打开时按播放器高度分档。
 * 注意 h <= 314 时 B 站返回固定 16px，不再乘用户倍率，这里保持同样的行为。
 */
export function bilibiliFontSize(
  height: number,
  fontScale: number,
  fullScreenSync: boolean,
): number {
  if (!fullScreenSync) return Math.max(12, DANMAKU_BASE_FONT * fontScale);
  const h = Math.max(0, height);
  const r = fontScale;
  let size: number;
  if (h <= 314) size = 16;
  else if (h <= 499) size = r * (0.0385 * h + 3.29);
  else if (h <= 608) size = r * (0.041 * h);
  else if (h <= 700) size = r * (0.022 * h + 12);
  else if (h <= 816) size = 27 * r;
  else if (h <= 980) size = r * (0.0365 * h - 2.5);
  else if (h <= 1300) size = r * (0.022 * h + 18.5);
  else size = 40 * r;
  return Math.max(12, size);
}

export function danmakuFontOf(
  sizePx: number,
  family: DanmakuFontFamily,
  bold: boolean,
): string {
  const size = Math.max(1, Math.round(sizePx * 100) / 100);
  return `${bold ? 700 : 400} ${size}px ${DANMAKU_FONT_FAMILIES[family]}`;
}

/**
 * 绘制一条弹幕文字；Canvas 与设置面板预览共用，避免两处观感不一致。
 *
 * 重墨不是 4px 描边：B 站实测是四向各 1px、模糊 1px 的黑色投影
 * （text-shadow: 1px 0 1px, 0 1px 1px, 0 -1px 1px, -1px 0 1px）。
 * 用 strokeText 会把字压成一圈很粗的黑边，和 B 站差很远。
 */
export function drawDanmakuText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  outline: DanmakuOutline,
  dpr = 1,
): void {
  const shadowScale = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  if (outline === "heavy") {
    ctx.save();
    ctx.shadowColor = "#000000";
    ctx.shadowBlur = 1 * shadowScale;
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
      [0, -1],
      [-1, 0],
    ] as const) {
      ctx.shadowOffsetX = dx * shadowScale;
      ctx.shadowOffsetY = dy * shadowScale;
      ctx.fillText(text, x, y);
    }
    ctx.restore();
    ctx.fillText(text, x, y);
    return;
  }

  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(0, 0, 0, 0.78)";
  ctx.lineWidth = outline === "outline" ? 2.5 : 1.5;
  if (outline === "shadow45") {
    ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
    ctx.shadowOffsetX = 1.5 * shadowScale;
    ctx.shadowOffsetY = 1.5 * shadowScale;
    ctx.shadowBlur = 0;
  } else {
    ctx.shadowColor = "transparent";
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.shadowBlur = 0;
  }
  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);
  ctx.shadowColor = "transparent";
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.shadowBlur = 0;
}
