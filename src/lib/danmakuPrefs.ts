//! 弹幕观感偏好：全局默认 + 观看/回放会话临时覆盖。
//!
//! 全局默认存数据库（`app_setting.danmaku.profile`），localStorage 只做同步缓存，
//! 保证设置页、所有直播间、回放和后续 ASS 快照使用同一套字段。
//! 播放器面板改的是会话级 override：只影响当前观看页，不写库，关闭页面即丢弃。
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  describeError,
  danmakuProfileGet,
  danmakuProfileSave,
  isTauri,
  type DanmakuProfile as DanmakuProfileBinding,
} from "./ipc";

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

export type DanmakuFontFamily = "sans" | "serif" | "kai";
export type DanmakuOutline = "heavy" | "outline" | "shadow45";
export type DanmakuScMode = "scroll" | "card";
export type DanmakuScSide = "left" | "right";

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

function fullPrefs(input: Partial<DanmakuPrefs>): DanmakuPrefs {
  return { ...DEFAULT_PREFS, ...sanitizePrefs(input) };
}

function derive(global: DanmakuPrefs, override: Partial<DanmakuPrefs>) {
  const effective = { ...global, ...override };
  return {
    ...effective,
    global,
    override,
    hasOverride: Object.keys(override).length > 0,
  };
}

type Store = DanmakuPrefs & {
  /** 设置页保存的全局默认。 */
  global: DanmakuPrefs;
  /** 最近一次确认写入数据库的值；写库失败时回滚到它。 */
  lastConfirmed: DanmakuPrefs;
  /** 最近一次写库失败时的用户目标草稿；点击「重试」时重放该草稿而非回滚后的旧值。 */
  failedDraft: DanmakuPrefs | null;
  /** 当前观看页的临时覆盖；不写库。 */
  override: Partial<DanmakuPrefs>;
  hasOverride: boolean;
  /** 是否已经从数据库读过全局默认。 */
  ready: boolean;
  saveError: string | null;
  /** 播放器面板：写临时覆盖。 */
  set: (patch: Partial<DanmakuPrefs>) => void;
  /** 设置页：写全局默认并按编辑顺序落库。 */
  setGlobal: (patch: Partial<DanmakuPrefs>) => void;
  /** 丢弃当前观看页的临时覆盖。 */
  resetOverride: () => void;
  /** 恢复内置默认并落库。 */
  resetGlobal: () => void;
  /** 重试上次写库失败的草稿。 */
  retrySave: () => void;
  /** 用数据库/外部快照替换全局默认。 */
  hydrateGlobal: (profile: Partial<DanmakuPrefs>) => void;
  /** 启动时加载数据库中的全局外观。 */
  loadGlobal: () => Promise<void>;
};

// 串行写库；拖动滑杆时 240ms 内只保留最后一版，避免每个 pointermove
// 都往 SQLite 写一次。排在慢写入之后的中间草稿可以跳过，只落最新的一次。
let saveVersion = 0;
let saving = Promise.resolve();
let saveTimer: ReturnType<typeof setTimeout> | undefined;
type PendingSave = {
  version: number;
  profile: DanmakuPrefs;
  confirmed: (profile: DanmakuPrefs, isLatest: boolean) => void;
  failed: (error: string, profile: DanmakuPrefs) => void;
};
let pendingSave: PendingSave | null = null;

function dispatchSave(entry: PendingSave) {
  saving = saving.then(async () => {
    if (entry.version !== saveVersion) return;
    try {
      await danmakuProfileSave(entry.profile as DanmakuProfileBinding);
      // 只要 SQLite 写入成功就必须刷新 lastConfirmed，即使后面又来了新版本，
      // 否则新版本失败时会回滚到比库里更旧的值。
      entry.confirmed(entry.profile, entry.version === saveVersion);
    } catch (err) {
      if (entry.version === saveVersion) entry.failed(describeError(err), entry.profile);
    }
  });
}

export function flushPendingDanmakuSave() {
  if (saveTimer !== undefined) {
    clearTimeout(saveTimer);
    saveTimer = undefined;
  }
  const entry = pendingSave;
  pendingSave = null;
  if (entry) dispatchSave(entry);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushPendingDanmakuSave);
  window.addEventListener("beforeunload", flushPendingDanmakuSave);
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushPendingDanmakuSave();
  });
}

const CONTINUOUS_KEYS = new Set<keyof DanmakuPrefs>(["opacity", "fontScale", "speed"]);

function scheduleSave(
  profile: DanmakuPrefs,
  confirmed: (profile: DanmakuPrefs, isLatest: boolean) => void,
  failed: (error: string, profile: DanmakuPrefs) => void,
  immediate = false,
) {
  const version = ++saveVersion;
  if (!isTauri()) {
    confirmed(profile, true);
    return;
  }
  if (saveTimer !== undefined) clearTimeout(saveTimer);
  const entry: PendingSave = { version, profile, confirmed, failed };
  if (immediate) {
    saveTimer = undefined;
    pendingSave = null;
    dispatchSave(entry);
    return;
  }
  pendingSave = entry;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    if (pendingSave === entry) pendingSave = null;
    dispatchSave(entry);
  }, 240);
}

export const useDanmakuPrefs = create<Store>()(
  persist(
    (set, get) => ({
      ...DEFAULT_PREFS,
      global: { ...DEFAULT_PREFS },
      lastConfirmed: { ...DEFAULT_PREFS },
      failedDraft: null,
      override: {},
      hasOverride: false,
      ready: false,
      saveError: null,
      set: (patch) =>
        set((state) => {
          const override = { ...state.override, ...sanitizePrefs(patch) };
          return derive(state.global, override);
        }),
      setGlobal: (patch) => {
        const sanitized = sanitizePrefs(patch);
        const global = fullPrefs({ ...get().global, ...sanitized });
        const keys = Object.keys(sanitized) as (keyof DanmakuPrefs)[];
        // 离散选项（分段按钮、复选框、字体/描边等）立即落库，仅连续滑杆保留 240ms 防抖。
        const immediate = keys.length === 0 || keys.some((key) => !CONTINUOUS_KEYS.has(key));
        set({ ...derive(global, {}), saveError: null, failedDraft: null });
        scheduleSave(
          global,
          (savedProfile, isLatest) =>
            set((state) => ({
              lastConfirmed: savedProfile,
              saveError: isLatest ? null : state.saveError,
              failedDraft: isLatest ? null : state.failedDraft,
            })),
          (saveError, failedProfile) =>
            set((state) => ({
              // 写库失败时回到上一次确认值，并保留 failedDraft 供点击「重试」重放。
              ...derive(state.lastConfirmed, state.override),
              saveError,
              failedDraft: failedProfile,
            })),
          immediate,
        );
      },
      resetOverride: () => set((state) => derive(state.global, {})),
      resetGlobal: () => {
        const global = { ...DEFAULT_PREFS };
        set({ ...derive(global, {}), saveError: null, failedDraft: null });
        scheduleSave(
          global,
          (savedProfile, isLatest) =>
            set((state) => ({
              lastConfirmed: savedProfile,
              saveError: isLatest ? null : state.saveError,
              failedDraft: isLatest ? null : state.failedDraft,
            })),
          (saveError, failedProfile) =>
            set((state) => ({
              ...derive(state.lastConfirmed, state.override),
              saveError,
              failedDraft: failedProfile,
            })),
          true,
        );
      },
      retrySave: () => {
        const draft = get().failedDraft ?? get().global;
        set({ ...derive(draft, {}), saveError: null, failedDraft: null });
        scheduleSave(
          draft,
          (savedProfile, isLatest) =>
            set((state) => ({
              lastConfirmed: savedProfile,
              saveError: isLatest ? null : state.saveError,
              failedDraft: isLatest ? null : state.failedDraft,
            })),
          (saveError, failedProfile) =>
            set((state) => ({
              ...derive(state.lastConfirmed, state.override),
              saveError,
              failedDraft: failedProfile,
            })),
          true,
        );
      },
      hydrateGlobal: (profile) => {
        const global = fullPrefs(profile);
        // 保留用户在 hydrate 之前已经改过的会话覆盖，避免启动慢时把面板操作抹掉。
        set((state) => ({
          ...derive(global, state.override),
          lastConfirmed: global,
          ready: true,
        }));
      },
      loadGlobal: async () => {
        if (!isTauri()) {
          set({ ready: true });
          return;
        }
        try {
          const stored = await danmakuProfileGet();
          if (saveVersion > 0) {
            set({ ready: true });
            return;
          }
          // 空库与录制进程读取同一套内置默认值，无需再写一遍。
          const global = fullPrefs((stored ?? DEFAULT_PREFS) as Partial<DanmakuPrefs>);
          set((state) => ({
            ...derive(global, state.override),
            lastConfirmed: global,
            ready: true,
          }));
        } catch (err) {
          console.warn("读取弹幕外观默认值失败，继续使用本地缓存", err);
          set({ ready: true });
        }
      },
    }),
    {
      name: "hivecast.danmaku",
      // 只持久化全局默认；会话 override 和 ready 不落盘。
      partialize: (state) => ({ global: state.global }),
      // 旧版本直接持久化了 opacity/fontScale 等字段；这里兼容读取并迁移到 global。
      merge: (persisted, current) => {
        const raw = (persisted ?? {}) as Partial<DanmakuPrefs> & {
          global?: Partial<DanmakuPrefs>;
        };
        const global = fullPrefs(raw.global ?? raw);
        return {
          ...current,
          ...derive(global, {}),
          lastConfirmed: global,
          ready: false,
        };
      },
    },
  ),
);
