import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { onDanmakuBatch, type DanmakuMessage } from "../../lib/ipc";
import { snapArea, useDanmakuPrefs } from "../../lib/danmakuPrefs";
import { SEGMENT_GAP, emoteFallbackText, segmentsOf } from "./danmakuSegments";
import type { SuperChatInfo } from "../../lib/bindings/SuperChatInfo";
import {
  DANMAKU_LARGE_EMOTE_SCALE,
  bilibiliFontSize,
  danmakuFontOf,
  drawDanmakuText,
} from "./danmakuStyle";
import { superChatTier } from "./superChatStyle";

type Props = {
  roomId?: string;
  enabled: boolean;
  /** 录像回放：整段弹幕（按 offsetMs 升序）；给了就不再订阅直播。 */
  messages?: DanmakuMessage[] | null;
  /** 录像回放：当前播放位置（相对整段开头，毫秒）。 */
  positionMs?: number;
  /** 开发预览用：用外部虚拟时钟驱动布局与动画；正式播放不传。 */
  clock?: () => number;
  /** 回放暂停：冻结滚动/固定/SC 的动画与生命周期。 */
  paused?: boolean;
};

type Emote = DanmakuMessage["emotes"][number];

type LaidSegment =
  | {
      kind: "text";
      text: string;
      x: number;
      width: number;
      /** 字体 ascent/descent；绘制时按 B 站 DOM 的 line box 居中，不按实际字形盒。 */
      ascent: number;
      descent: number;
    }
  | { kind: "emote"; emote: Emote; x: number; width: number; height: number }
  /** SC 滚动弹幕的金额徽标：独立底色 + 文字，用来做金额档位区分。 */
  | {
      kind: "badge";
      text: string;
      x: number;
      width: number;
      height: number;
      bg: string;
      fg: string;
      font: string;
    };

type Item = {
  /** 按顺序排好的文字/表情片段；混排不再整条二选一。 */
  segments: LaidSegment[];
  color: string;
  /** 顶部 y（CSS px）；B 站按实际 item 高度向上堆叠，不是固定轨道。 */
  top: number;
  /** 出生时刻（performance.now） */
  bornAt: number;
  /** 左边缘的起始 x（画布宽） */
  startX: number;
  /** 整条弹幕的占用宽度（所有片段 + 片段间距） */
  width: number;
  /** 整条弹幕的占用高度；文字=1.125em，大表情=1.8em。 */
  height: number;
  /** px / ms */
  speed: number;
};

/** 一条待展示的 B 站 SC：平台样式 + 进入画布的时刻。 */
type SuperChatItem = {
  card: SuperChatInfo;
  user: string;
  /** 原始 content，用于 card.message 为空时兜底。 */
  content: string;
  bornAt: number;
};

/** B 站顶部/底部固定弹幕：水平居中、不滚动，显示 4.5s 后消失。 */
type FixedItem = {
  segments: LaidSegment[];
  color: string;
  top: number;
  bornAt: number;
  width: number;
  height: number;
  position: "top" | "bottom";
};

// B 站 spaceManager 的首条 top 与下一条 bottom+1；这里保持同样的 4px / 1px。
const AREA_TOP = 4;
const ITEM_GAP = 1;
// 仅防止极端情况下队列无限增长；不参与密度/重叠策略。
const MAX_QUEUE = 5000;
const DURATION = 7900;
// B 站固定弹幕 config.setting.duration = 4.5s；顶部/底部各占半屏（area=50）。
const FIXED_DURATION = 4500;
const FIXED_AREA = 0.5;
// SC 卡片：从选定一侧滑入，按金额配色，向上堆叠；10 秒后销毁。
const SC_ENTER = 220;
const SC_HOLD = 10000;
const SC_EXIT = 320;
// 只作为内存安全阀，不参与同屏数量限制：超过后丢弃最旧的历史卡。
const SC_MAX_HISTORY = 200;
const SC_BOTTOM = 84;
const SC_GAP = 8;
const SC_MAX_LINES = 3;
// 经典 SC 卡片 1× 几何：300px 宽、36px 顶栏、正文 13px/19px。
const SC_CARD_W = 300;
const SC_HEADER_H = 36;
const SC_BODY_FONT = 13;
const SC_HEADER_FONT = 14;
const SC_LINE_H = 19;
const SC_BODY_MIN_H = 34;
const SC_PAD_X = 12;
const SC_PAD_Y = 10;
// 行首/行尾禁则标点，对齐浏览器中文换行。
const SC_CLOSING_PUNCT = "，。、；：！？）》」』】…％‰";
const SC_OPENING_PUNCT = "（《「『【";

function colorOf(value: number): string {
  // B 站把白色存成 0xFFFFFF，也有房间/旧客户端下发 0；ASS 导出把 0 当白色，
  // Canvas 如果按位取色会变成黑字，叠在黑边上直接看不见。
  if (value === 0) return "#ffffff";
  const rgb = (value & 0xffffff).toString(16).padStart(6, "0");
  return "#" + rgb;
}

/** 把字形盒垂直居中到 item；alpha 基线 = 字形上沿 + ascent。 */
function textBaselineY(top: number, height: number, ascent: number, descent: number): number {
  return top + (height + ascent - descent) / 2;
}

function isFixedMessage(message: DanmakuMessage): boolean {
  return message.position === "top" || message.position === "bottom";
}

function lowerBound(messages: DanmakuMessage[], positionMs: number): number {
  let low = 0;
  let high = messages.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (messages[mid].offsetMs < positionMs) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** B 站：内联小表情高 1em，大表情/表情包高 1.8em；宽度都按原图比例。 */
function emoteSizeOf(emote: Emote, fontSize: number): { width: number; height: number } {
  const height = Math.max(1, fontSize * (emote.large ? DANMAKU_LARGE_EMOTE_SCALE : 1));
  const ratio = emote.width > 0 && emote.height > 0 ? emote.width / emote.height : 1;
  return { width: Math.max(1, height * ratio), height };
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 按像素宽度裁文字，超出部分用省略号代替；返回原串或截断串。 */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0) return "";
  if (ctx.measureText(text).width <= maxWidth) return text;
  const chars = Array.from(text);
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    const candidate = chars.slice(0, mid).join("") + "…";
    if (ctx.measureText(candidate).width <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return chars.slice(0, low).join("") + "…";
}

function easeOutCubic(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return 1 - (1 - t) ** 3;
}

/**
 * Canvas 弹幕层。
 *
 * 为什么不用 DOM：200 条/分钟的直播弹幕在 4 宫格里会产生大量节点，
 * Canvas 只维护一个绘制循环，帧率稳定且不参与 React 渲染。
 */
export default function DanmakuCanvas({
  roomId,
  enabled,
  messages,
  positionMs = 0,
  clock,
  paused = false,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const { t } = useTranslation();
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const replayRef = useRef<{ messages: DanmakuMessage[]; positionMs: number } | null>(null);
  replayRef.current = messages ? { messages, positionMs } : null;
  // SC 卡片是持久堆叠：调字号/字体/描边时 effect 会重启，但卡片不能跟着清空。
  // 把卡片列表放在 ref 里跨 effect 存活；房间/录像/SC 模式变化时再显式清空。
  const scItemsRef = useRef<SuperChatItem[]>([]);
  // 外观设置变化会重启绘制 effect；动画时钟必须跨 effect 保留，
  // 否则暂停/后台切换设置后 SC 的 bornAt 与 now 会重新对表。
  const animClockRef = useRef(0);
  // 暂停/恢复时由 effect 外部触发一帧重绘；暂停时不再保留 60fps rAF。
  const redrawRef = useRef<(() => void) | null>(null);
  const scSessionRef = useRef("");
  const scMessagesRef = useRef<DanmakuMessage[] | null>(null);
  const opacity = useDanmakuPrefs((state) => state.opacity);
  const fontScale = useDanmakuPrefs((state) => state.fontScale);
  const speedScale = useDanmakuPrefs((state) => state.speed);
  const area = useDanmakuPrefs((state) => state.area);
  const overlap = useDanmakuPrefs((state) => state.overlap);
  const scaleWithScreen = useDanmakuPrefs((state) => state.scaleWithScreen);
  const fontFamily = useDanmakuPrefs((state) => state.fontFamily);
  const bold = useDanmakuPrefs((state) => state.bold);
  const outline = useDanmakuPrefs((state) => state.outline);
  const scMode = useDanmakuPrefs((state) => state.scMode);
  const scSide = useDanmakuPrefs((state) => state.scSide);

  useEffect(() => {
    redrawRef.current?.();
  }, [paused]);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    // B 站用 DOM flex 的 align-items:center 对齐；Canvas 按每个片段的字形盒算基线，
    // 不能直接用 middle：middle 对齐的是 em 方块，中文会比 B 站高约 6px。
    ctx.textBaseline = "alphabetic";
    const overlay = overlayRef.current;

    const queue: DanmakuMessage[] = [];
    const items: Item[] = [];
    // 固定弹幕不能排在滚动队列后面，否则 4.5s 展示期会被滚动弹幕拖没。
    const fixedQueue: DanmakuMessage[] = [];
    const fixedItems: FixedItem[] = [];
    // B 站 SC 单独一条队列：礼物/上舰仍走滚动弹幕，只有带平台样式的 SC 才进卡片。
    const scQueue: DanmakuMessage[] = [];
    const scItems = scItemsRef.current;
    const scSession = `${roomId ?? ""}|${scMode}`;
    if (scSessionRef.current !== scSession || scMessagesRef.current !== (messages ?? null)) {
      scItems.length = 0;
      scSessionRef.current = scSession;
      scMessagesRef.current = messages ?? null;
    }
    // 回放暂停时 rAF 仍在跑，但动画时钟不能前进；否则 SC 会在暂停的
    // 静态画面上按墙钟 10 秒消失、滚动弹幕也会自己飞走。
    let animClock = animClockRef.current;
    let lastFrame: number | null = null;
    let width = 0;
    let height = 0;
    let fontSize = 25;
    let font = danmakuFontOf(fontSize, fontFamily, bold);
    let raf = 0;
    let disposed = false;
    // 表情图片只在本轮绘制循环内缓存；加载失败后回退占位文字，不阻塞队列。
    const images = new Map<string, HTMLImageElement>();
    const failedEmotes = new Set<string>();
    const preloadEmote = (emote: Emote | null | undefined) => {
      if (!emote || images.has(emote.url) || failedEmotes.has(emote.url)) return;
      if (images.size >= 200) images.clear();
      const image = new Image();
      image.decoding = "async";
      image.referrerPolicy = "no-referrer";
      image.onload = () => {
        if (!disposed) images.set(emote.url, image);
      };
      image.onerror = () => {
        if (!disposed) failedEmotes.add(emote.url);
      };
      image.src = emote.url;
    };
    const preloadEmotes = (emotes: readonly Emote[]) => {
      for (const emote of emotes) preloadEmote(emote);
    };

    // 动图（GIF/WebP/APNG）交给浏览器原生 img 解码，Canvas 只负责静态首帧和排版。
    // 这样不需要引入 GIF 解码器，也能完整支持 WebP 动图与透明通道。
    const animatedNodes = new Map<LaidSegment, HTMLImageElement>();
    const animatedFailed = new Set<string>();
    // 暂停时把动图当前帧冻结为静态 canvas，隐藏会继续播放的 DOM <img>。
    const animatedSnapshots = new Map<LaidSegment, HTMLCanvasElement>();
    const clearAnimated = () => {
      for (const node of animatedNodes.values()) node.remove();
      animatedNodes.clear();
      animatedSnapshots.clear();
    };
    const animatedReady = (segment: LaidSegment): boolean => {
      if (segment.kind !== "emote") return false;
      const node = animatedNodes.get(segment);
      return !!node && node.complete && node.naturalWidth > 0;
    };
    const syncAnimated = (
      laid: LaidSegment[],
      top: number,
      itemHeight: number,
      left: number,
    ) => {
      for (const segment of laid) {
        if (segment.kind !== "emote" || !segment.emote.animated) continue;
        if (animatedFailed.has(segment.emote.url)) continue;
        let node = animatedNodes.get(segment);
        if (!node) {
          node = document.createElement("img");
          node.alt = "";
          node.decoding = "async";
          node.referrerPolicy = "no-referrer";
          node.draggable = false;
          node.style.position = "absolute";
          node.style.left = "0";
          node.style.top = "0";
          node.style.width = `${segment.width}px`;
          node.style.height = `${segment.height}px`;
          node.style.maxWidth = "none";
          node.style.pointerEvents = "none";
          node.style.userSelect = "none";
          node.style.willChange = "transform";
          node.onerror = () => {
            animatedFailed.add(segment.emote.url);
            node?.remove();
            animatedNodes.delete(segment);
          };
          node.src = segment.emote.url;
          overlay?.appendChild(node);
          animatedNodes.set(segment, node);
        }
        const segmentX = left + segment.x;
        const segmentY = top + (itemHeight - segment.height) / 2;
        if (segmentX + segment.width < -4 || segmentX > width) {
          node.style.visibility = "hidden";
          continue;
        }
        if (pausedRef.current) {
          let snapshot = animatedSnapshots.get(segment);
          if (!snapshot && node.complete && node.naturalWidth > 0) {
            snapshot = document.createElement("canvas");
            snapshot.width = Math.max(1, Math.round(segment.width));
            snapshot.height = Math.max(1, Math.round(segment.height));
            snapshot
              .getContext("2d")
              ?.drawImage(node, 0, 0, snapshot.width, snapshot.height);
            animatedSnapshots.set(segment, snapshot);
          }
          if (snapshot) {
            ctx.drawImage(snapshot, segmentX, segmentY, segment.width, segment.height);
            node.style.visibility = "hidden";
          } else {
            // 图片尚未解码完时先保持可见，避免暂停瞬间表情直接消失。
            node.style.visibility = "visible";
            node.style.transform = `translate3d(${segmentX}px, ${segmentY}px, 0)`;
          }
          continue;
        }
        animatedSnapshots.delete(segment);
        node.style.visibility = "visible";
        node.style.transform = `translate3d(${segmentX}px, ${segmentY}px, 0)`;
      }
    };
    const releaseAnimated = (laid: LaidSegment[]) => {
      for (const segment of laid) {
        if (segment.kind !== "emote" || !segment.emote.animated) continue;
        animatedNodes.get(segment)?.remove();
        animatedNodes.delete(segment);
        animatedSnapshots.delete(segment);
      }
    };
    // 回放游标：只按播放位置单调推进，seek 时重置。
    let replayCursor = 0;
    let replayMessages: DanmakuMessage[] | null = null;
    let replayLastPos = 0;
    const duration = DURATION / speedScale;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const nextWidth = Math.max(1, Math.round(rect.width));
      const nextHeight = Math.max(1, Math.round(rect.height));
      // ResizeObserver 在 observe 后还会补发一次初始回调；尺寸没变就不要清空在飞的弹幕，
      // 否则单条回放/预览的第一帧会被这次空回调吞掉。
      if (
        nextWidth === width &&
        nextHeight === height &&
        canvas.width === Math.round(nextWidth * dpr) &&
        canvas.height === Math.round(nextHeight * dpr)
      ) {
        return;
      }
      width = nextWidth;
      height = nextHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // B 站 fullScreenSync：字号随播放器高度分档，而不是随宽度线性缩放。
      fontSize = bilibiliFontSize(height, fontScale, scaleWithScreen);
      font = danmakuFontOf(fontSize, fontFamily, bold);
      // 尺寸变了就把在飞的滚动/固定弹幕清掉，避免坐标错位。
      // SC 卡片只存消息与进入时间，坐标每帧重算，所以保留下来重新排版。
      items.length = 0;
      fixedItems.length = 0;
      clearAnimated();
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    const scBodyOf = (card: SuperChatInfo, content: string) =>
      card.message.trim() ||
      content.replace(/^\[\s*\d+(?:\.\d+)?\s*元\]\s*/, "").trim();

    /** SC 滚动模式：正文用价格档亮色，前面加一枚金额徽标。 */
    const layoutSuperChatScroll = (message: DanmakuMessage) => {
      const card = message.superChat;
      if (!card) return null;
      const tier = superChatTier(card.price);
      const badgeFont = danmakuFontOf(Math.round(fontSize * 0.82), fontFamily, true);
      const badgeText = `¥${card.price}`;
      ctx.font = badgeFont;
      const badgeTextWidth = ctx.measureText(badgeText).width;
      const badgeHeight = Math.max(20, fontSize * 1.12);
      const badgeWidth = Math.max(badgeHeight, badgeTextWidth + badgeHeight * 0.62);
      const gap = Math.max(4, fontSize * 0.24);
      const user = message.user?.trim() || t("watch.giftAnonymous");
      const body = scBodyOf(card, message.content);
      const text = body ? `${user}：${body}` : `${user}：`;
      ctx.font = font;
      const metrics = ctx.measureText(text);
      const textHeight = fontSize * 1.125;
      const itemHeight = Math.max(badgeHeight, textHeight);
      const laid: LaidSegment[] = [
        {
          kind: "badge",
          text: badgeText,
          x: 0,
          width: badgeWidth,
          height: badgeHeight,
          bg: tier.badgeBg,
          fg: tier.badgeFg,
          font: badgeFont,
        },
        {
          kind: "text",
          text,
          x: badgeWidth + gap,
          width: metrics.width,
          ascent: metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent,
          descent: metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent,
        },
      ];
      return {
        segments: laid,
        width: badgeWidth + gap + metrics.width,
        height: itemHeight,
        color: tier.scrollFg,
      };
    };

    /** 把一条消息排成文字/表情片段；滚动与固定弹幕共用同一套测量。 */
    const layout = (message: DanmakuMessage) => {
      if (message.kind === "super_chat" && message.superChat) {
        const special = layoutSuperChatScroll(message);
        if (special) return special;
      }
      const segments = segmentsOf(message);
      if (segments.length === 0) return null;
      for (const segment of segments) {
        if (segment.kind === "emote") preloadEmote(segment.emote);
      }

      ctx.font = font;
      const laid: LaidSegment[] = [];
      let itemWidth = 0;
      // B 站纯表情消息的高度就是图片本身（1em/1.8em）；只有带文字时才按 1.125em 行高。
      let itemHeight = 0;
      for (const segment of segments) {
        if (laid.length > 0) itemWidth += SEGMENT_GAP;
        if (segment.kind === "text") {
          const metrics = ctx.measureText(segment.text);
          const segmentWidth = metrics.width;
          laid.push({
            ...segment,
            x: itemWidth,
            width: segmentWidth,
            ascent: metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent,
            descent: metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent,
          });
          itemWidth += segmentWidth;
          itemHeight = Math.max(itemHeight, fontSize * 1.125);
        } else {
          const size = emoteSizeOf(segment.emote, fontSize);
          laid.push({ ...segment, x: itemWidth, ...size });
          itemWidth += size.width;
          itemHeight = Math.max(itemHeight, size.height);
        }
      }
      return itemWidth > 0
        ? { segments: laid, width: itemWidth, height: itemHeight, color: undefined }
        : null;
    };

    const spawnFixed = (now: number) => {
      while (fixedQueue.length > 0) {
        const message = fixedQueue.shift();
        if (!message) break;
        const laid = layout(message);
        if (!laid) continue;
        const position = message.position === "top" ? "top" : "bottom";
        const limit = height * FIXED_AREA;
        if (laid.height > limit) continue;
        let top =
          position === "top"
            ? AREA_TOP
            : Math.floor(height - laid.height - AREA_TOP);
        let placed = false;
        // B 站 TopSpaceManager / BottomSpaceManager 只在自己的固定弹幕列表里找空位，
        // 不会避让滚动弹幕；滚动弹幕也不会避让固定弹幕。三种模式允许视觉重叠，
        // 由 DOM 插入顺序决定谁盖住谁。
        for (let guard = 0; guard <= fixedItems.length; guard += 1) {
          let blocked = false;
          for (const item of fixedItems) {
            if (item.position !== position) continue;
            if (top + laid.height <= item.top || top >= item.top + item.height) continue;
            blocked = true;
            top =
              position === "top"
                ? Math.ceil(item.top + item.height + ITEM_GAP)
                : Math.floor(item.top - laid.height - ITEM_GAP);
          }
          if (!blocked) {
            placed = true;
            break;
          }
        }
        if (
          !placed ||
          (position === "top" ? top + laid.height > limit : top < limit)
        ) {
          // B 站固定弹幕没有“排队”语义：半屏内没有空位就丢弃这条，
          // 不能延后 4.5 秒再出现，否则多条固定弹幕会队头阻塞、时间轴错乱。
          continue;
        }
        fixedItems.push({
          segments: laid.segments,
          color: colorOf(message.color),
          top,
          bornAt: now,
          width: laid.width,
          height: laid.height,
          position,
        });
      }
    };

    const spawn = (now: number) => {
      // 不再按“密度”限制每帧条数或同屏条数：收到的弹幕全部排队，按顺序上屏。
      while (queue.length > 0) {
        const message = queue.shift();
        if (!message) break;
        const measured = layout(message);
        if (!measured) continue;
        const { segments: laid, width: itemWidth, height: itemHeight } = measured;
        const itemColor = measured.color ?? colorOf(message.color);

        // B 站 spaceManager 不是“一条占一轨到离场”，而是允许同一 top 里前后错开：
        // 只要新弹幕在旧弹幕离场前追不上它的尾巴，就可以复用这一行。
        const areaBottom = height * snapArea(area);
        const speed = (width + itemWidth) / duration;
        const newRightAtSpawn = width;
        let top = AREA_TOP;
        let placed = false;
        // 每次被挡住就跳到阻挡项底部，最多检查到区域底部，避免死循环。
        for (let attempt = 0; attempt <= Math.ceil(areaBottom); attempt += 1) {
          if (top + itemHeight > areaBottom) break;
          let blockedBottom = -1;
          for (const item of items) {
            if (top + itemHeight <= item.top || top >= item.top + item.height) continue;
            const elapsed = now - item.bornAt;
            const oldLeft = item.startX - elapsed * item.speed;
            const oldTail = oldLeft + item.width;
            // 新弹幕从右边界外进入；旧弹幕尾巴已经离开右边界时，先检查两者会不会在
            // 旧弹幕离场前相交。不会相交就可以共用 top，这是 B 站同屏两行的关键。
            let safe = true;
            if (oldTail > newRightAtSpawn - ITEM_GAP) {
              safe = false;
            } else if (speed > item.speed) {
              const catchUp = (newRightAtSpawn - oldTail) / (speed - item.speed);
              const oldLeaves = (oldTail + 8) / item.speed;
              // 追上时旧尾巴已经出左边界（或正好出界），不会真正压在一起。
              safe = catchUp >= oldLeaves;
            }
            if (!safe) blockedBottom = Math.max(blockedBottom, item.top + item.height);
          }
          if (blockedBottom < 0) {
            placed = true;
            break;
          }
          // B 站 --top 是整数 px；bottom+1 后向上取整，下一行 top 才能和 DOM 的 4/29 对齐。
          top = Math.ceil(blockedBottom + ITEM_GAP);
        }
        if (!placed) {
          if (!overlap) {
            // 没有任何在飞项时强制落首行，避免高表情/小区域导致队列头永久卡死。
            if (items.length === 0) {
              placed = true;
              top = AREA_TOP;
            } else {
              // 不允许重叠：放回队首，等下一帧有空间；队列本身不丢消息。
              queue.unshift(message);
              break;
            }
          } else {
            // 允许重叠：没有完整空位时从首行开始叠，避免高弹幕量下持续排队。
            top = AREA_TOP;
          }
        }

        items.push({
          segments: laid,
          color: itemColor,
          top,
          bornAt: now,
          startX: width,
          width: itemWidth,
          height: itemHeight,
          speed,
        });
      }
    };

    /** 把文字按宽度折行；中文逐字折，英文优先在空格处断，最多 SC_MAX_LINES 行。 */
    const wrapScText = (text: string, maxWidth: number, maxLines: number) => {
      const chars = Array.from(text.replace(/\r/g, ""));
      const all: string[] = [];
      let line = "";
      for (const char of chars) {
        if (char === "\n") {
          all.push(line);
          line = "";
          continue;
        }
        const candidate = line + char;
        if (line && ctx.measureText(candidate).width > maxWidth) {
          // 行首禁则：B 站是 DOM 排版，浏览器不会把逗号/句号甩到下一行；
          // canvas 手动折行时最多悬挂 2 个标点，连续 12 个“！”不能一路溢出卡片。
          if (SC_CLOSING_PUNCT.includes(char)) {
            const chars = Array.from(line);
            let trailing = 0;
            for (let index = chars.length - 1; index >= 0; index -= 1) {
              if (!SC_CLOSING_PUNCT.includes(chars[index])) break;
              trailing += 1;
            }
            if (trailing < 2) {
              line = candidate;
              continue;
            }
          }
          // 行尾禁则：左引号/左括号不能留在上一行末尾。
          const last = Array.from(line).pop() ?? "";
          if (last && SC_OPENING_PUNCT.includes(last)) {
            const head = line.slice(0, line.length - last.length);
            if (head) {
              all.push(head);
              line = last + char;
              continue;
            }
          }
          const space = line.lastIndexOf(" ");
          if (space > 0 && space > line.length * 0.45) {
            all.push(line.slice(0, space));
            line = line.slice(space + 1) + char;
          } else {
            all.push(line);
            line = char;
          }
        } else {
          line = candidate;
        }
      }
      all.push(line);
      if (all.length <= maxLines) return all;
      // 只保留前 maxLines 行；最后一行补省略号，并按剩余宽度收缩。
      const kept = all.slice(0, maxLines);
      kept[kept.length - 1] = fitText(ctx, kept[kept.length - 1] + "…", maxWidth);
      return kept;
    };

    /**
     * 经典 SC 卡片的 1× 几何：300px 宽、36px 顶栏、13px/19px 正文。
     *
     * 「随屏幕缩放」关闭时固定 1×；打开时以 825px 播放器为基准等比缩放。
     * 「字体大小」再乘一次倍率，因此字号滑杆会整体放大卡片与文字。
     */
    const scLayout = (item: SuperChatItem) => {
      const base = scaleWithScreen
        ? Math.min(1.55, Math.max(0.78, width / 825))
        : 1;
      const scale = Math.min(2.5, Math.max(0.6, base * fontScale));
      const margin = Math.max(10, 16 * scale);
      const cardW = Math.min(SC_CARD_W * scale, Math.max(80, width - margin * 2));
      const headerH = SC_HEADER_H * scale;
      const padX = SC_PAD_X * scale;
      const padY = SC_PAD_Y * scale;
      const bodyFont = danmakuFontOf(Math.round(SC_BODY_FONT * scale), fontFamily, bold);
      const headerFont = danmakuFontOf(Math.round(SC_HEADER_FONT * scale), fontFamily, bold);
      const amountFont = danmakuFontOf(Math.round(SC_HEADER_FONT * scale), fontFamily, true);
      ctx.font = bodyFont;
      const lines = wrapScText(
        scBodyOf(item.card, item.content),
        cardW - padX * 2,
        SC_MAX_LINES,
      );
      const lineH = SC_LINE_H * scale;
      const bodyH = Math.max(SC_BODY_MIN_H * scale, padY * 2 + lines.length * lineH);
      return {
        scale,
        margin,
        cardW,
        headerH,
        padX,
        padY,
        lineH,
        bodyH,
        cardH: headerH + bodyH,
        lines,
        bodyFont,
        headerFont,
        amountFont,
        tier: superChatTier(item.card.price),
      };
    };

    const paintSuperChat = (item: SuperChatItem, y: number, now: number) => {
      const age = now - item.bornAt;
      if (age < 0) return;
      const layout = scLayout(item);
      const {
        scale,
        margin,
        cardW,
        headerH,
        padX,
        padY,
        lineH,
        cardH,
        lines,
        bodyFont,
        headerFont,
        amountFont,
        tier,
      } = layout;
      const enter = easeOutCubic(age / SC_ENTER);
      // 10 秒生命周期：最后 320ms 淡出并向选定侧滑走，正好在 10s 时移除。
      const exit = Math.min(1, Math.max(0, (age - (SC_HOLD - SC_EXIT)) / SC_EXIT));
      const alpha = enter * (1 - exit);
      // 固定侧滑入：左侧从画面外向右，右侧从画面外向左。
      const baseX =
        scSide === "right"
          ? width - margin - cardW + (1 - enter) * (cardW + margin)
          : margin - (1 - enter) * (cardW + margin);
      const x =
        baseX + (scSide === "right" ? 1 : -1) * exit * (cardW + margin);
      const radius = 4 * scale;
      const user = item.user.trim() || t("watch.giftAnonymous");
      const amount = `¥${item.card.price}`;

      ctx.save();
      ctx.globalAlpha = alpha;

      // 整卡投影：先铺一层正文底色，顶栏随后覆盖上半部分。
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,.35)";
      ctx.shadowBlur = 10 * scale;
      ctx.shadowOffsetY = 3 * scale;
      ctx.fillStyle = tier.contentBg;
      roundRect(ctx, x, y, cardW, cardH, radius);
      ctx.fill();
      ctx.restore();

      // 顶栏：只保留上方两角圆角，底边平直。
      ctx.save();
      roundRect(ctx, x, y, cardW, cardH, radius);
      ctx.clip();
      ctx.fillStyle = tier.headerBg;
      ctx.fillRect(x, y, cardW, headerH);
      ctx.restore();
      ctx.fillStyle = "rgba(0,0,0,.12)";
      ctx.fillRect(x, y + headerH - Math.max(1, scale), cardW, Math.max(1, scale));

      // 顶栏左侧用户名、右侧金额；头像已按需求移除。
      const headerCenterY = y + headerH / 2;
      ctx.font = amountFont;
      const amountWidth = ctx.measureText(amount).width;
      const maxNameWidth = Math.max(0, cardW - padX * 2 - amountWidth - 8 * scale);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      // 卡片是实色底，文字不再套用滚动弹幕的重墨/描边：
      // 重墨会在实色底上形成一圈黑边，缩放后看起来发糊、可读性差。
      ctx.font = headerFont;
      ctx.globalAlpha = alpha * 0.78;
      ctx.fillStyle = tier.headerFg;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(fitText(ctx, user, maxNameWidth), x + padX, headerCenterY);

      ctx.globalAlpha = alpha;
      ctx.font = amountFont;
      ctx.fillStyle = tier.headerFg;
      ctx.textAlign = "right";
      ctx.fillText(amount, x + cardW - padX, headerCenterY);

      // 正文：最多 3 行，超出省略；跟随字体族/粗体。
      // 再夹一层 clip：极端标点/字体测量误差也不能画到卡片右边界外。
      ctx.save();
      ctx.beginPath();
      ctx.rect(x + padX, y + headerH, cardW - padX * 2, cardH - headerH);
      ctx.clip();
      ctx.font = bodyFont;
      ctx.fillStyle = tier.contentFg;
      ctx.textAlign = "left";
      lines.forEach((line, index) => {
        ctx.fillText(
          line,
          x + padX,
          y + headerH + padY + lineH * (index + 0.5),
        );
      });
      ctx.restore();

      ctx.restore();
    };

    const spawnSuperChat = (now: number) => {
      while (scQueue.length > 0) {
        const message = scQueue.shift();
        if (!message?.superChat) continue;
        scItems.push({
          card: message.superChat,
          user: message.user ?? "",
          content: message.content,
          bornAt: now,
        });
        // 不按同屏数量截断；只保留最近 200 条作为内存安全阀。
        if (scItems.length > SC_MAX_HISTORY) {
          scItems.splice(0, scItems.length - SC_MAX_HISTORY);
        }
      }
    };

    /**
     * 回放跳转时重建历史卡片。
     *
     * 卡片生命周期是 10 秒；跳到某个位置时，只重建该位置前 10 秒内
     * 仍然“活着”的 SC。更早的 SC 已经超时销毁，不能重新出现。
     * bornAt 按真实经过时间回推，卡片会在剩余寿命结束后正常销毁。
     */
    const rebuildSuperChatHistory = (
      messages: DanmakuMessage[],
      end: number,
      now: number,
      positionMs: number,
    ) => {
      scItems.length = 0;
      if (scMode !== "card") return;
      const history: SuperChatItem[] = [];
      const oldest = positionMs - SC_HOLD;
      for (let index = end - 1; index >= 0 && history.length < SC_MAX_HISTORY; index -= 1) {
        const message = messages[index];
        if (message.offsetMs < oldest) break;
        if (message.kind !== "super_chat" || !message.superChat) continue;
        history.push({
          card: message.superChat,
          user: message.user ?? "",
          content: message.content,
          bornAt: now - (positionMs - message.offsetMs),
        });
      }
      history.reverse();
      scItems.push(...history);
    };

    /** 绘制一条已排版的弹幕；滚动与固定弹幕共用。 */
    const paint = (
      laid: LaidSegment[],
      color: string,
      top: number,
      itemHeight: number,
      left: number,
    ) => {
      const centerY = top + itemHeight / 2;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      for (const segment of laid) {
        const segmentX = left + segment.x;
        if (segment.kind === "text") {
          const baselineY = textBaselineY(top, itemHeight, segment.ascent, segment.descent);
          ctx.font = font;
          ctx.fillStyle = color;
          drawDanmakuText(ctx, segment.text, segmentX, baselineY, outline);
          continue;
        }

        if (segment.kind === "badge") {
          const badgeY = top + (itemHeight - segment.height) / 2;
          const radius = Math.min(segment.height / 2, Math.max(3, fontSize * 0.18));
          ctx.fillStyle = segment.bg;
          roundRect(ctx, segmentX, badgeY, segment.width, segment.height, radius);
          ctx.fill();
          ctx.font = segment.font;
          ctx.fillStyle = segment.fg;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(segment.text, segmentX + segment.width / 2, badgeY + segment.height / 2 + 0.5);
          ctx.textAlign = "left";
          ctx.textBaseline = "alphabetic";
          continue;
        }

        // 动图由 overlay 里的原生 img 播放；加载完成后不再画静态首帧，避免透明区域叠影。
        if (segment.emote.animated && animatedReady(segment)) continue;

        const image = images.get(segment.emote.url);
        if (image && segment.height > 0) {
          // drawImage 也会受 shadow 状态影响；画表情前清掉上一段文字留下的投影。
          ctx.shadowColor = "transparent";
          ctx.shadowBlur = 0;
          ctx.shadowOffsetX = 0;
          ctx.shadowOffsetY = 0;
          ctx.drawImage(image, segmentX, centerY - segment.height / 2, segment.width, segment.height);
          continue;
        }

        // 图片还在加载或加载失败：先画占位文字，成功后下一帧自动换成图片。
        ctx.font = font;
        ctx.fillStyle = color;
        const fallback = emoteFallbackText(segment.emote);
        const metrics = ctx.measureText(fallback);
        const baselineY = textBaselineY(
          top,
          itemHeight,
          metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent,
          metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent,
        );
        if (laid.length > 1) {
          // 混排时占位文字可能比表情宽；裁到片段宽度，避免压住后面的文字。
          ctx.save();
          ctx.beginPath();
          ctx.rect(segmentX, top, segment.width, itemHeight);
          ctx.clip();
          drawDanmakuText(ctx, fallback, segmentX, baselineY, outline);
          ctx.restore();
        } else {
          drawDanmakuText(ctx, fallback, segmentX, baselineY, outline);
        }
      }
    };

    const enqueue = (message: DanmakuMessage) => {
      preloadEmotes(message.emotes);
      // card 模式下，带 B 站 SC 样式的超级留言进独立卡片队列；
      // scroll 模式或没有平台样式的 SC（如斗鱼 ssd）走普通滚动弹幕。
      if (scMode === "card" && message.kind === "super_chat" && message.superChat) {
        scQueue.push(message);
        if (scQueue.length > MAX_QUEUE) scQueue.splice(0, scQueue.length - MAX_QUEUE);
        return;
      }
      if (isFixedMessage(message)) fixedQueue.push(message);
      else queue.push(message);
    };

    const draw = (_frameAt: number) => {
      if (disposed) return;
      const frameNow = clock ? clock() : _frameAt;
      if (lastFrame === null) {
        lastFrame = frameNow;
        animClock = frameNow;
      } else {
        const delta = pausedRef.current
          ? 0
          : Math.min(100, Math.max(0, frameNow - lastFrame));
        animClock += delta;
        lastFrame = frameNow;
      }
      const now = animClock;
      animClockRef.current = now;

      ctx.clearRect(0, 0, width, height);
      if (!enabledRef.current) {
        queue.length = 0;
        items.length = 0;
        fixedQueue.length = 0;
        fixedItems.length = 0;
        scQueue.length = 0;
        scItems.length = 0;
        if (animatedNodes.size > 0) clearAnimated();
        return;
      }

      const replay = replayRef.current;
      if (replay) {
        const pos = replay.positionMs;
        const messagesChanged = replay.messages !== replayMessages;
        // 只有真正的时间跳变才清屏。滑窗每 ~90 秒换一批 messages 是常态，
        // 若按数组引用清空，在飞弹幕和 SC 会在窗口边缘瞬间消失。
        const jumped =
          pos < replayLastPos - 1500 || pos > replayLastPos + 2500;
        if (jumped) {
          queue.length = 0;
          items.length = 0;
          fixedQueue.length = 0;
          fixedItems.length = 0;
          scQueue.length = 0;
          scItems.length = 0;
          if (animatedNodes.size > 0) clearAnimated();
          replayCursor = lowerBound(replay.messages, pos);
          rebuildSuperChatHistory(replay.messages, replayCursor, now, pos);
          replayMessages = replay.messages;
        } else if (messagesChanged) {
          // 新窗口与旧窗口有重叠：保留在飞项，只把游标移到新数组的当前位置。
          replayCursor = lowerBound(replay.messages, pos);
          replayMessages = replay.messages;
        }
        while (
          replayCursor < replay.messages.length &&
          replay.messages[replayCursor].offsetMs <= pos
        ) {
          enqueue(replay.messages[replayCursor]);
          replayCursor += 1;
        }
        replayLastPos = pos;
      }

      spawnFixed(now);
      spawn(now);
      spawnSuperChat(now);

      // 先移除离场项，再按“到达顺序”合并绘制滚动与固定弹幕。
      // B 站三种模式共用同一个 z-index，DOM 后插入的盖住先插入的；
      // Canvas 用 bornAt 近似 DOM 顺序，跨模式重叠时后来者在上。
      for (let index = fixedItems.length - 1; index >= 0; index -= 1) {
        const item = fixedItems[index];
        if (now - item.bornAt > FIXED_DURATION) {
          releaseAnimated(item.segments);
          fixedItems.splice(index, 1);
        }
      }
      for (let index = items.length - 1; index >= 0; index -= 1) {
        const item = items[index];
        const elapsed = now - item.bornAt;
        const x = item.startX - elapsed * item.speed;
        if (x + item.width < -8) {
          releaseAnimated(item.segments);
          items.splice(index, 1);
        }
      }
      let scrollIndex = 0;
      let fixedIndex = 0;
      while (scrollIndex < items.length || fixedIndex < fixedItems.length) {
        const scroll = items[scrollIndex];
        const fixed = fixedItems[fixedIndex];
        const takeScroll = !fixed || (scroll && scroll.bornAt <= fixed.bornAt);
        if (takeScroll && scroll) {
          const elapsed = now - scroll.bornAt;
          const x = scroll.startX - elapsed * scroll.speed;
          paint(scroll.segments, scroll.color, scroll.top, scroll.height, x);
          syncAnimated(scroll.segments, scroll.top, scroll.height, x);
          scrollIndex += 1;
          continue;
        }
        if (fixed) {
          // 固定弹幕水平居中，不会横向移动。
          const left = Math.round((width - fixed.width) / 2);
          paint(fixed.segments, fixed.color, fixed.top, fixed.height, left);
          syncAnimated(fixed.segments, fixed.top, fixed.height, left);
          fixedIndex += 1;
        }
      }

      // SC 卡片不设同屏数量上限：最新一张贴底，旧的按各自实际高度向上堆。
      // 10 秒后销毁；堆到画面顶部之外就自然裁掉。
      for (let index = scItems.length - 1; index >= 0; index -= 1) {
        if (now - scItems[index].bornAt >= SC_HOLD) scItems.splice(index, 1);
      }
      let stackBottom = height - Math.max(44, SC_BOTTOM * (height < 420 ? 0.72 : 1));
      for (let index = scItems.length - 1; index >= 0; index -= 1) {
        const item = scItems[index];
        const layout = scLayout(item);
        const y = stackBottom - layout.cardH;
        if (y + layout.cardH <= 0) break;
        paintSuperChat(item, y, now);
        stackBottom = y - SC_GAP * layout.scale;
        if (stackBottom <= 0) break;
      }
      if (!pausedRef.current) {
        raf = requestAnimationFrame(draw);
      }
    };

    redrawRef.current = () => {
      if (disposed) return;
      cancelAnimationFrame(raf);
      raf = 0;
      if (!pausedRef.current) {
        animatedSnapshots.clear();
      } else {
        for (const [segment, node] of animatedNodes) {
          if (segment.kind !== "emote") continue;
          if (!node.complete || node.naturalWidth <= 0) continue;
          if (!animatedSnapshots.has(segment)) {
            const snapshot = document.createElement("canvas");
            snapshot.width = Math.max(1, Math.round(segment.width));
            snapshot.height = Math.max(1, Math.round(segment.height));
            snapshot
              .getContext("2d")
              ?.drawImage(node, 0, 0, snapshot.width, snapshot.height);
            animatedSnapshots.set(segment, snapshot);
          }
          node.style.visibility = "hidden";
        }
      }
      draw(performance.now());
    };

    raf = requestAnimationFrame(draw);

    let off: (() => void) | undefined;
    if (roomId) {
      void onDanmakuBatch((batch) => {
        if (batch.roomId !== roomId) return;
        for (const message of batch.messages) enqueue(message);
        if (queue.length > MAX_QUEUE) {
          queue.splice(0, queue.length - MAX_QUEUE);
        }
        if (fixedQueue.length > MAX_QUEUE) {
          fixedQueue.splice(0, fixedQueue.length - MAX_QUEUE);
        }
      }).then((unlisten) => {
        if (disposed) unlisten();
        else off = unlisten;
      });
    }

    return () => {
      disposed = true;
      redrawRef.current = null;
      cancelAnimationFrame(raf);
      observer.disconnect();
      off?.();
      items.length = 0;
      queue.length = 0;
      fixedItems.length = 0;
      fixedQueue.length = 0;
      scQueue.length = 0;
      clearAnimated();
      images.clear();
      failedEmotes.clear();
    };
  }, [
    enabled,
    roomId,
    fontScale,
    speedScale,
    area,
    overlap,
    scaleWithScreen,
    fontFamily,
    bold,
    outline,
    scMode,
    scSide,
    t,
  ]);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 transition-opacity duration-200"
      style={{ opacity: enabled ? opacity : 0 }}
    >
      {/* 动图 img 在下、Canvas 在上：文字和 SC 卡片能正常盖住表情，
          而 Canvas 在动图位置留空，动图仍可从透明画布下面透出来。 */}
      <div ref={overlayRef} className="pointer-events-none absolute inset-0 overflow-hidden" />
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
    </div>
  );
}
