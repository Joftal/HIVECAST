export type DanmakuFontFamily = "sans" | "serif" | "kai";
export type DanmakuOutline = "heavy" | "outline" | "shadow45";
export type DanmakuScMode = "scroll" | "card";
export type DanmakuScSide = "left" | "right";

export type DanmakuPrefs = {
  /** 不透明度 0.3 – 1 */
  opacity: number;
  /** 字号倍率 0.75 – 1.6 */
  fontScale: number;
  /** 滚动速度倍率 0.5 – 2（越大越快） */
  speed: number;
  /** 弹幕占画面高度的比例；只允许 25%、50%、75%、100% 四档 */
  area: number;
  /** 轨道全满时是否允许叠加显示；默认 true，避免高弹幕量下持续排队。 */
  overlap: boolean;
  /** 字号是否随播放器尺寸缩放 */
  scaleWithScreen: boolean;
  /** 高级设置里的字体族；只影响 Canvas 渲染。 */
  fontFamily: DanmakuFontFamily;
  /** 是否使用粗体。 */
  bold: boolean;
  /** 描边样式，对齐 B 站的重墨 / 描边 / 45°投影三档。 */
  outline: DanmakuOutline;
  /** SC 的展示方式：滚动弹幕或独立卡片。 */
  scMode: DanmakuScMode;
  /** SC 卡片固定在画面左侧还是右侧；只对 card 模式生效。 */
  scSide: DanmakuScSide;
};

export const DEFAULT_PREFS: DanmakuPrefs = {
  opacity: 1,
  fontScale: 1,
  speed: 1,
  area: 1,
  overlap: true,
  scaleWithScreen: true,
  fontFamily: "sans",
  bold: true,
  outline: "heavy",
  scMode: "card",
  scSide: "left",
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** 面板只提供四档；旧版本存过的连续值在读取时也归一到最近一档。 */
export const AREA_STEPS = [0.25, 0.5, 0.75, 1] as const;

export function snapArea(value: number): number {
  const target = clamp(value, 0.25, 1);
  let best: number = AREA_STEPS[0];
  for (const step of AREA_STEPS) {
    if (Math.abs(step - target) < Math.abs(best - target)) best = step;
  }
  return best;
}

/** 把外部输入夹到合法区间；面板与持久化恢复都走它，避免手改 localStorage 把画布搞崩。 */
export function sanitizePrefs(input: Partial<DanmakuPrefs>): Partial<DanmakuPrefs> {
  const out: Partial<DanmakuPrefs> = {};
  if (input.opacity !== undefined) out.opacity = clamp(input.opacity, 0.3, 1);
  if (input.fontScale !== undefined) out.fontScale = clamp(input.fontScale, 0.75, 1.6);
  if (input.speed !== undefined) out.speed = clamp(input.speed, 0.5, 2);
  if (input.area !== undefined) out.area = snapArea(input.area);
  if (input.overlap !== undefined) out.overlap = Boolean(input.overlap);
  if (input.scaleWithScreen !== undefined) out.scaleWithScreen = Boolean(input.scaleWithScreen);
  if (input.fontFamily !== undefined) {
    out.fontFamily = ["sans", "serif", "kai"].includes(input.fontFamily)
      ? input.fontFamily
      : DEFAULT_PREFS.fontFamily;
  }
  if (input.bold !== undefined) out.bold = Boolean(input.bold);
  if (input.outline !== undefined) {
    out.outline = ["heavy", "outline", "shadow45"].includes(input.outline)
      ? input.outline
      : DEFAULT_PREFS.outline;
  }
  if (input.scMode !== undefined) {
    out.scMode = ["scroll", "card"].includes(input.scMode)
      ? input.scMode
      : DEFAULT_PREFS.scMode;
  }
  if (input.scSide !== undefined) {
    out.scSide = ["left", "right"].includes(input.scSide)
      ? input.scSide
      : DEFAULT_PREFS.scSide;
  }
  return out;
}

export function fullPrefs(input: Partial<DanmakuPrefs>): DanmakuPrefs {
  return { ...DEFAULT_PREFS, ...sanitizePrefs(input) };
}

export function prefsEqual(a: DanmakuPrefs, b: DanmakuPrefs): boolean {
  return (
    a.opacity === b.opacity &&
    a.fontScale === b.fontScale &&
    a.speed === b.speed &&
    a.area === b.area &&
    a.overlap === b.overlap &&
    a.scaleWithScreen === b.scaleWithScreen &&
    a.fontFamily === b.fontFamily &&
    a.bold === b.bold &&
    a.outline === b.outline &&
    a.scMode === b.scMode &&
    a.scSide === b.scSide
  );
}

/**
 * 合并数据库读取结果与本地缓存（含旧版 localStorage 迁移值）：
 * - 数据库已有记录：以数据库为准；
 * - 数据库为空且本地存在非默认迁移配置：保留本地配置并标记需写回数据库。
 */
export function resolveLoadedGlobalPrefs(
  stored: Partial<DanmakuPrefs> | null | undefined,
  localGlobal: DanmakuPrefs,
  migratedLegacy: boolean,
): { global: DanmakuPrefs; shouldPersist: boolean } {
  if (stored != null) {
    return { global: fullPrefs(stored), shouldPersist: false };
  }
  const sanitizedLocal = fullPrefs(localGlobal);
  if (migratedLegacy || !prefsEqual(sanitizedLocal, DEFAULT_PREFS)) {
    return { global: sanitizedLocal, shouldPersist: true };
  }
  return { global: { ...DEFAULT_PREFS }, shouldPersist: false };
}
