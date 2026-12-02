//! 弹幕观感偏好：全局默认 + 观看/回放会话临时覆盖。
//!
//! 全局默认存数据库（`app_setting.danmaku.profile`），localStorage 只做同步缓存，
//! 保证设置页、所有直播间、回放和后续 ASS 快照使用同一套字段。
//! 播放器面板改的是会话级 override：只影响当前观看页，不写库，关闭页面即丢弃。
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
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
  /** 当前观看页的临时覆盖；不写库。 */
  override: Partial<DanmakuPrefs>;
  hasOverride: boolean;
  /** 是否已经从数据库读过全局默认。 */
  ready: boolean;
  /** 播放器面板：写临时覆盖。 */
  set: (patch: Partial<DanmakuPrefs>) => void;
  /** 设置页：写全局默认并落库（防抖）。 */
  setGlobal: (patch: Partial<DanmakuPrefs>) => void;
  /** 丢弃当前观看页的临时覆盖。 */
  resetOverride: () => void;
  /** 恢复内置默认并落库。 */
  resetGlobal: () => void;
  /** 用数据库/外部快照替换全局默认。 */
  hydrateGlobal: (profile: Partial<DanmakuPrefs>) => void;
  /** 启动时从数据库 hydrate；首次运行把 localStorage 旧值迁到数据库。 */
  loadGlobal: () => Promise<void>;
};

let saveTimer: ReturnType<typeof setTimeout> | undefined;
// loadGlobal 是异步的；如果用户在它返回前已经改过全局值，不能被旧快照覆盖。
let globalEditedBeforeLoad = false;

function scheduleGlobalSave(profile: DanmakuPrefs) {
  if (!isTauri()) return;
  if (saveTimer !== undefined) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    void danmakuProfileSave(profile as DanmakuProfileBinding).catch((err) => {
      console.warn("保存弹幕外观默认值失败", err);
    });
  }, 240);
}

export const useDanmakuPrefs = create<Store>()(
  persist(
    (set, get) => ({
      ...DEFAULT_PREFS,
      global: { ...DEFAULT_PREFS },
      override: {},
      hasOverride: false,
      ready: false,
      set: (patch) =>
        set((state) => {
          const override = { ...state.override, ...sanitizePrefs(patch) };
          return derive(state.global, override);
        }),
      setGlobal: (patch) => {
        globalEditedBeforeLoad = true;
        const global = fullPrefs({ ...get().global, ...sanitizePrefs(patch) });
        set((state) => ({ ...derive(global, {}), ready: state.ready }));
        scheduleGlobalSave(global);
      },
      resetOverride: () => set((state) => derive(state.global, {})),
      resetGlobal: () => {
        globalEditedBeforeLoad = true;
        const global = { ...DEFAULT_PREFS };
        set((state) => ({ ...derive(global, {}), ready: state.ready }));
        scheduleGlobalSave(global);
      },
      hydrateGlobal: (profile) => {
        const global = fullPrefs(profile);
        // 保留用户在 hydrate 之前已经改过的会话覆盖，避免启动慢时把面板操作抹掉。
        set((state) => ({ ...derive(global, state.override), ready: true }));
      },
      loadGlobal: async () => {
        if (!isTauri()) {
          set({ ready: true });
          return;
        }
        try {
          const stored = await danmakuProfileGet();
          if (globalEditedBeforeLoad) {
            set({ ready: true });
            return;
          }
          if (stored) {
            const global = fullPrefs(stored as Partial<DanmakuPrefs>);
            set((state) => ({ ...derive(global, state.override), ready: true }));
            return;
          }
          // 首次运行：把 localStorage 里的旧全局值迁移到数据库。
          const migrated = await danmakuProfileSave(
            get().global as DanmakuProfileBinding,
          );
          const global = fullPrefs(migrated as Partial<DanmakuPrefs>);
          set((state) => ({ ...derive(global, state.override), ready: true }));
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
        return { ...current, ...derive(global, {}), ready: false };
      },
    },
  ),
);
