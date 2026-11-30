import type { DanmakuFontFamily, DanmakuOutline } from "../../lib/danmakuPrefs";

/** 弹幕字号基准；实际字号还会乘以窗口缩放与用户字号倍率。 */
export const DANMAKU_BASE_FONT = 15;

/** 表情在 100% 字号下的基准高度；实际高度与字号使用同一倍率。 */
export const DANMAKU_EMOTE_BASE_HEIGHT = 22;
/** 表情在 100% 字号下的最大宽度，避免超宽表情占满整条轨道。 */
export const DANMAKU_EMOTE_BASE_MAX_WIDTH = 132;

export const DANMAKU_FONT_FAMILIES: Record<DanmakuFontFamily, string> = {
  sans: '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  serif: '"Songti SC", SimSun, serif',
  kai: '"Kaiti SC", KaiTi, STKaiti, serif',
};

export function danmakuFontSize(scale: number): number {
  return Math.max(1, Math.round(DANMAKU_BASE_FONT * scale));
}

export function danmakuFontOf(
  scale: number,
  family: DanmakuFontFamily,
  bold: boolean,
): string {
  return `${bold ? 700 : 400} ${danmakuFontSize(scale)}px ${DANMAKU_FONT_FAMILIES[family]}`;
}

/** Canvas 和设置面板预览共用同一套描边参数，避免两处看起来不一致。 */
export function applyDanmakuOutline(
  ctx: CanvasRenderingContext2D,
  outline: DanmakuOutline,
): void {
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(0, 0, 0, 0.78)";
  ctx.lineWidth = outline === "heavy" ? 4 : outline === "outline" ? 2.5 : 1.5;
  if (outline === "shadow45") {
    ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
    ctx.shadowOffsetX = 1.5;
    ctx.shadowOffsetY = 1.5;
    ctx.shadowBlur = 0;
  } else {
    ctx.shadowColor = "transparent";
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.shadowBlur = 0;
  }
}
