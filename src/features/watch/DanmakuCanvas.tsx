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

type Props = {
  roomId?: string;
  enabled: boolean;
  /** 录像回放：整段弹幕（按 offsetMs 升序）；给了就不再订阅直播。 */
  messages?: DanmakuMessage[] | null;
  /** 录像回放：当前播放位置（相对整段开头，毫秒）。 */
  positionMs?: number;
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
  | { kind: "emote"; emote: Emote; x: number; width: number; height: number };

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
// B 站 SC 卡：左下角滑入，按价格停留后滑出；最多同时叠 3 条。
const SC_ENTER = 280;
const SC_EXIT = 420;
const SC_MAX = 3;
const SC_BOTTOM = 84;
const SC_GAP = 8;
const SC_MAX_LINES = 3;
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
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const { t } = useTranslation();
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const replayRef = useRef<{ messages: DanmakuMessage[]; positionMs: number } | null>(null);
  replayRef.current = messages ? { messages, positionMs } : null;
  const opacity = useDanmakuPrefs((state) => state.opacity);
  const fontScale = useDanmakuPrefs((state) => state.fontScale);
  const speedScale = useDanmakuPrefs((state) => state.speed);
  const area = useDanmakuPrefs((state) => state.area);
  const overlap = useDanmakuPrefs((state) => state.overlap);
  const scaleWithScreen = useDanmakuPrefs((state) => state.scaleWithScreen);
  const fontFamily = useDanmakuPrefs((state) => state.fontFamily);
  const bold = useDanmakuPrefs((state) => state.bold);
  const outline = useDanmakuPrefs((state) => state.outline);

  useEffect(() => {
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
    const scItems: SuperChatItem[] = [];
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

    // SC 卡片里的头像/头像框/背景图/角标都是异步资源；失败时保留纯色卡片。
    const scImages = new Map<string, HTMLImageElement>();
    const scFailed = new Set<string>();
    const preloadScImage = (url: string) => {
      if (!url || scImages.has(url) || scFailed.has(url)) return;
      const image = new Image();
      image.decoding = "async";
      image.referrerPolicy = "no-referrer";
      image.onload = () => {
        if (!disposed) scImages.set(url, image);
      };
      image.onerror = () => {
        if (!disposed) scFailed.add(url);
      };
      image.src = url;
    };

    // 动图（GIF/WebP/APNG）交给浏览器原生 img 解码，Canvas 只负责静态首帧和排版。
    // 这样不需要引入 GIF 解码器，也能完整支持 WebP 动图与透明通道。
    const animatedNodes = new Map<LaidSegment, HTMLImageElement>();
    const animatedFailed = new Set<string>();
    const clearAnimated = () => {
      for (const node of animatedNodes.values()) node.remove();
      animatedNodes.clear();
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
        node.style.visibility = "visible";
        node.style.transform = `translate3d(${segmentX}px, ${segmentY}px, 0)`;
      }
    };
    const releaseAnimated = (laid: LaidSegment[]) => {
      for (const segment of laid) {
        if (segment.kind !== "emote" || !segment.emote.animated) continue;
        animatedNodes.get(segment)?.remove();
        animatedNodes.delete(segment);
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
      // 尺寸变了就把在飞的清掉，避免坐标错位。
      items.length = 0;
      fixedItems.length = 0;
      scItems.length = 0;
      clearAnimated();
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    /** 把一条消息排成文字/表情片段；滚动与固定弹幕共用同一套测量。 */
    const layout = (message: DanmakuMessage) => {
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
      return itemWidth > 0 ? { segments: laid, width: itemWidth, height: itemHeight } : null;
    };

    const spawnFixed = (now: number) => {
      while (fixedQueue.length > 0) {
        const message = fixedQueue.shift();
        if (!message) break;
        const laid = layout(message);
        if (!laid) continue;
        const position = message.position === "top" ? "top" : "bottom";
        const limit = height * FIXED_AREA;
        let top =
          position === "top"
            ? AREA_TOP
            : Math.floor(height - laid.height - AREA_TOP);
        let placed = false;
        // 与 B 站一样按“上一条的 bottom + 1”向下/向上堆叠；固定弹幕只占各自半屏。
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
          if (!overlap) continue;
          // 放不下时和滚动弹幕一样允许叠在首行，避免固定弹幕被静默丢掉。
          top =
            position === "top"
              ? AREA_TOP
              : Math.floor(height - laid.height - AREA_TOP);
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
            // 不允许重叠：放回队首，等下一帧有空间；队列本身不丢消息。
            queue.unshift(message);
            break;
          }
          // 允许重叠：没有完整空位时从首行开始叠，避免高弹幕量下持续排队。
          top = AREA_TOP;
        }

        items.push({
          segments: laid,
          color: colorOf(message.color),
          top,
          bornAt: now,
          startX: width,
          width: itemWidth,
          height: itemHeight,
          speed,
        });
      }
    };

    /** SC 卡片按 B 站价格档停留：最低 30 元约 8s，越贵停留越久，最多 15s。 */
    const scDuration = (price: number) => {
      if (price >= 500) return 15000;
      if (price >= 200) return 12000;
      if (price >= 100) return 10000;
      if (price >= 50) return 9000;
      return 8000;
    };

    const scColor = (value: string, fallback: string) => {
      const color = value.trim();
      if (!color) return fallback;
      // 平台颜色来自服务端；只接受 CSS 颜色，避免坏值把整张卡画黑。
      return /^(#[0-9a-f]{3,8}|rgba?\(|hsla?\()/i.test(color) ? color : fallback;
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
          // canvas 手动折行时让标点悬挂，避免出现“，继续加油”这种行首标点。
          if (SC_CLOSING_PUNCT.includes(char)) {
            line = candidate;
            continue;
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

    /** SC 卡片的 1:1 几何：276px 宽、34px 顶栏、底部正文随行数增长。 */
    const scLayout = (item: SuperChatItem) => {
      // 以 B 站 825px 播放器里的 276px 卡片为 1×，随画面宽度等比放大，
      // 这样窗口/全屏下卡片与视频的比例仍接近 B 站聊天栏；最高 1.55×。
      const scale = Math.min(1.55, Math.max(0.78, width / 825));
      const cardW = 276 * scale;
      const topH = 34 * scale;
      ctx.font = `400 ${Math.round(12 * scale)}px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;
      const lines = wrapScText(item.card.message, cardW - 20 * scale, SC_MAX_LINES);
      const bottomH = Math.max(38 * scale, 16 * scale + lines.length * 20 * scale);
      return { scale, cardW, topH, bottomH, cardH: topH + bottomH, lines };
    };

    const drawScImage = (
      url: string,
      x: number,
      y: number,
      w: number,
      h: number,
      mode: "cover" | "contain" | "contain-right",
    ) => {
      const image = scImages.get(url);
      if (!image || image.naturalWidth === 0 || image.naturalHeight === 0) return;
      const scale =
        mode === "cover"
          ? Math.max(w / image.naturalWidth, h / image.naturalHeight)
          : Math.min(w / image.naturalWidth, h / image.naturalHeight);
      const dw = image.naturalWidth * scale;
      const dh = image.naturalHeight * scale;
      // 顶栏主题图在 B 站是 background-position:right top + contain。
      const dx = mode === "contain-right" ? x + w - dw : x + (w - dw) / 2;
      ctx.drawImage(image, dx, y + (h - dh) / 2, dw, dh);
    };

    const paintSuperChat = (item: SuperChatItem, y: number, now: number) => {
      const age = now - item.bornAt;
      if (age < 0) return;
      const layout = scLayout(item);
      const { scale, cardW, topH, cardH, lines } = layout;
      const enter = easeOutCubic(age / SC_ENTER);
      const duration = scDuration(item.card.price);
      const exit = Math.min(1, Math.max(0, (age - duration) / SC_EXIT));
      const alpha = 1 - exit;
      const x = 16 * scale - (1 - enter) * (cardW + 24) - exit * (cardW + 32);
      const radius = 6 * scale;
      const topColor = scColor(item.card.backgroundColor, "#2EA7E0");
      const bottomColor = scColor(item.card.backgroundBottomColor, "#1E88E5");
      const nameColor = scColor(item.card.nameColor, "#333333");
      const messageColor = scColor(item.card.messageFontColor, "#FFFFFF");
      const user = item.user.trim() || t("watch.giftAnonymous");

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = bottomColor;
      roundRect(ctx, x, y, cardW, cardH, radius);
      ctx.fill();

      ctx.save();
      roundRect(ctx, x, y, cardW, cardH, radius);
      ctx.clip();

      // 顶栏：B 站 .card-item-middle-top 是 backgroundColor 纯色底 + 右侧 contain
      // 主题图 + 1px backgroundBottomColor 边框；start/end 字段 Web 端并不使用。
      const topPath = () => {
        ctx.beginPath();
        ctx.moveTo(x, y + radius);
        ctx.arcTo(x, y, x + radius, y, radius);
        ctx.lineTo(x + cardW - radius, y);
        ctx.arcTo(x + cardW, y, x + cardW, y + radius, radius);
        ctx.lineTo(x + cardW, y + topH);
        ctx.lineTo(x, y + topH);
        ctx.closePath();
      };
      topPath();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = topColor;
      ctx.fillRect(x, y, cardW, topH);
      drawScImage(item.card.backgroundImage, x, y, cardW, topH, "contain-right");
      ctx.restore();
      topPath();
      ctx.lineWidth = Math.max(1, scale);
      ctx.strokeStyle = bottomColor;
      ctx.stroke();

      // 头像/头像框：30px 圆形头像，34px 框向四周溢出 2px；没有平台头像时画首字。
      const avatarSize = 30 * scale;
      const avatarX = x + 5 * scale;
      const avatarY = y + (topH - avatarSize) / 2;
      ctx.save();
      ctx.beginPath();
      ctx.arc(avatarX + avatarSize / 2, avatarY + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = "rgba(255,255,255,.28)";
      ctx.fillRect(avatarX, avatarY, avatarSize, avatarSize);
      drawScImage(item.card.face, avatarX, avatarY, avatarSize, avatarSize, "cover");
      ctx.restore();
      if (!scImages.has(item.card.face) || scFailed.has(item.card.face)) {
        ctx.fillStyle = "#FFFFFF";
        ctx.font = `600 ${Math.round(14 * scale)}px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(Array.from(user)[0] ?? "?", avatarX + avatarSize / 2, avatarY + avatarSize / 2 + 0.5);
      }
      if (item.card.faceFrame) {
        // B 站头像框 34px，相对 30px 头像四周各溢出 2px。
        drawScImage(item.card.faceFrame, avatarX - 2 * scale, avatarY - 2 * scale, 34 * scale, 34 * scale, "contain");
      }

      // 用户名：14px/700、opacity .78、最多 125px，与 B 站 .card-item-name 对齐。
      ctx.globalAlpha = alpha * 0.78;
      ctx.font = `700 ${Math.round(14 * scale)}px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;
      ctx.fillStyle = nameColor;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(
        fitText(ctx, user, 125 * scale),
        x + 44 * scale,
        y + topH / 2,
      );
      ctx.globalAlpha = alpha;

      // 价格徽标：绝对定位 top 10/right 8、高 20、圆角 0 5 0 4。
      const priceText = `¥${item.card.price}`;
      // B 站 .card-item-top-right 只有 font-size:14px，未加粗；用 400 才和 1:1 一致。
      ctx.font = `400 ${Math.round(14 * scale)}px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;
      const priceW = ctx.measureText(priceText).width + 8 * scale;
      const priceH = 20 * scale;
      const priceX = x + cardW - 8 * scale - priceW;
      const priceY = y + 10 * scale;
      ctx.fillStyle = scColor(item.card.backgroundPriceColor, "rgba(255,255,255,.78)");
      // 对齐 B 站 border-radius: 0 5px 0 4px（右上 5、左下 4，其余直角）。
      ctx.beginPath();
      ctx.moveTo(priceX, priceY);
      ctx.lineTo(priceX + priceW - 5 * scale, priceY);
      ctx.arcTo(priceX + priceW, priceY, priceX + priceW, priceY + 5 * scale, 5 * scale);
      ctx.lineTo(priceX + priceW, priceY + priceH);
      ctx.lineTo(priceX + 4 * scale, priceY + priceH);
      ctx.arcTo(priceX, priceY + priceH, priceX, priceY + priceH - 4 * scale, 4 * scale);
      ctx.lineTo(priceX, priceY);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#333333";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(priceText, priceX + priceW / 2, priceY + priceH / 2 + 0.5);

      // 正文：12px / 行高 20 / 底部 8px 内边距；超出 3 行用省略号。
      ctx.font = `400 ${Math.round(12 * scale)}px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;
      ctx.fillStyle = messageColor;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const textX = x + 10 * scale;
      const textTop = y + topH;
      lines.forEach((line, lineIndex) => {
        ctx.fillText(line, textX, textTop + (8 + lineIndex * 20 + 10) * scale);
      });

      // 右下角 16px 的 SC 装饰角标（平台有下发才画）。
      if (item.card.backgroundIcon) {
        drawScImage(item.card.backgroundIcon, x + cardW - 16 * scale, y + cardH - 16 * scale, 16 * scale, 16 * scale, "cover");
      }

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
          bornAt: now,
        });
        if (scItems.length > SC_MAX) scItems.shift();
      }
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
      for (const segment of laid) {
        const segmentX = left + segment.x;
        if (segment.kind === "text") {
          const baselineY = textBaselineY(top, itemHeight, segment.ascent, segment.descent);
          ctx.font = font;
          ctx.fillStyle = color;
          drawDanmakuText(ctx, segment.text, segmentX, baselineY, outline);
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

    const preloadSuperChat = (card: SuperChatInfo) => {
      preloadScImage(card.backgroundImage);
      preloadScImage(card.face);
      preloadScImage(card.faceFrame);
      preloadScImage(card.backgroundIcon);
    };

    const enqueue = (message: DanmakuMessage) => {
      preloadEmotes(message.emotes);
      // 只有带 B 站 SC 样式的超级留言才进卡片队列；礼物/上舰和无样式的 SC
      // 都走普通滚动弹幕，保持原来的彩色文字表现。
      if (message.kind === "super_chat" && message.superChat) {
        preloadSuperChat(message.superChat);
        scQueue.push(message);
        if (scQueue.length > MAX_QUEUE) scQueue.splice(0, scQueue.length - MAX_QUEUE);
        return;
      }
      if (isFixedMessage(message)) fixedQueue.push(message);
      else queue.push(message);
    };

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (disposed) return;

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
        const seeked = replay.messages !== replayMessages || pos < replayLastPos - 1500;
        // 向前跳超过 2.5s 也按 seek 处理，避免把错过的几百条一次性倒进队列。
        if (seeked || pos > replayLastPos + 2500) {
          queue.length = 0;
          items.length = 0;
          fixedQueue.length = 0;
          fixedItems.length = 0;
          scQueue.length = 0;
          scItems.length = 0;
          if (animatedNodes.size > 0) clearAnimated();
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

      for (let index = fixedItems.length - 1; index >= 0; index -= 1) {
        const item = fixedItems[index];
        if (now - item.bornAt > FIXED_DURATION) {
          releaseAnimated(item.segments);
          fixedItems.splice(index, 1);
          continue;
        }
        // 固定弹幕水平居中，不会横向移动。
        const left = Math.round((width - item.width) / 2);
        paint(item.segments, item.color, item.top, item.height, left);
        syncAnimated(item.segments, item.top, item.height, left);
      }

      for (let index = items.length - 1; index >= 0; index -= 1) {
        const item = items[index];
        const elapsed = now - item.bornAt;
        const x = item.startX - elapsed * item.speed;
        if (x + item.width < -8) {
          releaseAnimated(item.segments);
          items.splice(index, 1);
          continue;
        }
        paint(item.segments, item.color, item.top, item.height, x);
        syncAnimated(item.segments, item.top, item.height, x);
      }

      // 最新 SC 在最下方，旧的按各自实际卡片高度向上堆；最多同时展示 3 张。
      // 不能再用固定 index * cardH：不同价格的正文行数不同，卡片高度会变。
      let stackBottom = height - Math.max(44, SC_BOTTOM * (height < 420 ? 0.72 : 1));
      let shown = 0;
      for (let index = scItems.length - 1; index >= 0 && shown < SC_MAX; index -= 1) {
        const item = scItems[index];
        if (now - item.bornAt > scDuration(item.card.price) + SC_EXIT) {
          scItems.splice(index, 1);
          continue;
        }
        const layout = scLayout(item);
        const y = Math.max(8, stackBottom - layout.cardH);
        paintSuperChat(item, y, now);
        stackBottom = y - SC_GAP * layout.scale;
        shown += 1;
      }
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
      cancelAnimationFrame(raf);
      observer.disconnect();
      off?.();
      items.length = 0;
      queue.length = 0;
      fixedItems.length = 0;
      fixedQueue.length = 0;
      scItems.length = 0;
      scQueue.length = 0;
      clearAnimated();
      images.clear();
      failedEmotes.clear();
    };
  }, [roomId, fontScale, speedScale, area, overlap, scaleWithScreen, fontFamily, bold, outline, t]);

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
