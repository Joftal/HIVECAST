import { useEffect, useRef } from "react";
import { onDanmakuBatch, type DanmakuMessage } from "../../lib/ipc";
import { snapArea, useDanmakuPrefs } from "../../lib/danmakuPrefs";
import { applyDanmakuOutline, danmakuFontOf } from "./danmakuStyle";

type Props = {
  roomId?: string;
  enabled: boolean;
  /** 录像回放：整段弹幕（按 offsetMs 升序）；给了就不再订阅直播。 */
  messages?: DanmakuMessage[] | null;
  /** 录像回放：当前播放位置（相对整段开头，毫秒）。 */
  positionMs?: number;
};

type Emote = NonNullable<DanmakuMessage["emote"]>;

type Item = {
  text: string;
  color: string;
  weight: number;
  lane: number;
  /** 出生时刻（performance.now） */
  bornAt: number;
  /** 左边缘的起始 x（画布宽） */
  startX: number;
  /** 轨道占用宽度（文字或表情的较大值） */
  width: number;
  /** px / ms */
  speed: number;
  emote?: Emote;
  /** 表情实际绘制宽度，通常小于轨道占用宽度 */
  emoteWidth?: number;
  emoteHeight?: number;
};

const LANE_HEIGHT = 26;
const LANE_GAP = 18;
// 只做极端窗口的兜底；75% 与 100% 在 1080p 下分别约 25 / 34 轨，上限必须高于它们。
const MAX_LANES = 96;
// 仅防止极端情况下队列无限增长；不参与密度/重叠策略。
const MAX_QUEUE = 5000;
const DURATION = 9000;
// 表情按行高的约 85% 显示：22px 能完整落在 26px 轨道内，又不会明显小于文字。
const EMOTE_HEIGHT = 22;
const EMOTE_MAX_WIDTH = 132;

function colorOf(value: number): string {
  // B 站把白色存成 0xFFFFFF，也有房间/旧客户端下发 0；ASS 导出把 0 当白色，
  // Canvas 如果按位取色会变成黑字，叠在黑边上直接看不见。
  if (value === 0) return "#ffffff";
  const rgb = (value & 0xffffff).toString(16).padStart(6, "0");
  return "#" + rgb;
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

function labelOf(message: DanmakuMessage): string {
  const content = message.content;
  if (!message.user) return content;
  // 礼物 / SC / 舰长带用户名更有信息量；普通聊天只显示正文，避免刷屏。
  return message.kind === "chat" ? content : message.user + "：" + content;
}

function fallbackTextOf(message: DanmakuMessage): string {
  const label = labelOf(message);
  if (label.trim()) return label;
  return message.emote ? "[" + message.emote.alt + "]" : "";
}

function emoteWidthOf(emote: Emote): number {
  const ratio = emote.width > 0 && emote.height > 0 ? emote.width / emote.height : 1;
  return Math.max(EMOTE_HEIGHT, Math.min(EMOTE_MAX_WIDTH, EMOTE_HEIGHT * ratio));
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

    const queue: DanmakuMessage[] = [];
    const items: Item[] = [];
    let width = 0;
    let height = 0;
    let lanes = 0;
    let laneStep = LANE_HEIGHT;
    let laneReadyAt: number[] = [];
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
    // 用户改字号/速度/区域/重叠时整体重建绘制循环：参数少、重建便宜，比在循环里读 ref 更不容易出错。
    let font = danmakuFontOf(fontScale, fontFamily, bold);
    // 回放游标：只按播放位置单调推进，seek 时重置。
    let replayCursor = 0;
    let replayMessages: DanmakuMessage[] | null = null;
    let replayLastPos = 0;
    const duration = DURATION / speedScale;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // B 站式「弹幕随屏幕缩放」：以大画面 1280px 为 1x，小窗不缩得太小。
      const screen = scaleWithScreen ? Math.max(0.8, Math.min(1.45, width / 1280)) : 1;
      font = danmakuFontOf(fontScale * screen, fontFamily, bold);
      const areaHeight = height * snapArea(area);
      lanes = Math.max(1, Math.min(MAX_LANES, Math.floor(areaHeight / LANE_HEIGHT)));
      // 轨道数受 26px 行高取整；把行距摊到所选区域内，避免 25% 只用到两成高度。
      laneStep = Math.max(LANE_HEIGHT, areaHeight / lanes);
      laneReadyAt = new Array(lanes).fill(0);
      // 尺寸变了就把在飞的清掉，避免坐标错位。
      items.length = 0;
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    const spawn = (now: number) => {
      // 不再按“密度”限制每帧条数或同屏条数：收到的弹幕全部排队，按轨道顺序上屏。
      while (queue.length > 0) {
        const message = queue.shift();
        if (!message) break;
        const text = fallbackTextOf(message);
        if (!message.emote && !text.trim()) continue;
        preloadEmote(message.emote);

        ctx.font = font;
        const textWidth = text.trim() ? ctx.measureText(text).width : 0;
        const emoteWidth = message.emote ? emoteWidthOf(message.emote) : 0;
        const itemWidth = Math.max(textWidth, emoteWidth);
        if (itemWidth > width * 1.35) continue;

        let lane = -1;
        for (let index = 0; index < lanes; index += 1) {
          if (laneReadyAt[index] <= now) {
            lane = index;
            break;
          }
        }
        if (lane < 0) {
          if (!overlap) {
            // 不允许重叠：放回队首，等下一帧有轨道空出来；队列本身不丢消息。
            queue.unshift(message);
            break;
          }
          // 允许重叠：所有轨道都忙时，选最早空出的轨道直接叠上去，
          // 这样高弹幕量下也不会把消息留在队列里。
          lane = 0;
          for (let index = 1; index < lanes; index += 1) {
            if (laneReadyAt[index] < laneReadyAt[lane]) lane = index;
          }
        }

        const speed = (width + itemWidth) / duration;
        laneReadyAt[lane] = now + (itemWidth + LANE_GAP) / speed;
        items.push({
          text,
          color: colorOf(message.color),
          weight: message.kind === "chat" ? 600 : 700,
          lane,
          bornAt: now,
          startX: width,
          width: itemWidth,
          speed,
          emote: message.emote ?? undefined,
          emoteWidth,
          emoteHeight: message.emote ? Math.min(EMOTE_HEIGHT, laneStep - 2) : undefined,
        });
      }
    };

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (disposed) return;

      ctx.clearRect(0, 0, width, height);
      if (!enabledRef.current) {
        queue.length = 0;
        items.length = 0;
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
          replayCursor = lowerBound(replay.messages, pos);
          replayMessages = replay.messages;
        }
        while (
          replayCursor < replay.messages.length &&
          replay.messages[replayCursor].offsetMs <= pos
        ) {
          const message = replay.messages[replayCursor];
          preloadEmote(message.emote);
          queue.push(message);
          replayCursor += 1;
        }
        replayLastPos = pos;
      }

      spawn(now);

      for (let index = items.length - 1; index >= 0; index -= 1) {
        const item = items[index];
        const elapsed = now - item.bornAt;
        const x = item.startX - elapsed * item.speed;
        if (x + item.width < -8) {
          items.splice(index, 1);
          continue;
        }
        const y = 8 + item.lane * laneStep;
        const image = item.emote ? images.get(item.emote.url) : undefined;
        if (image && item.emoteWidth && item.emoteHeight) {
          // drawImage 也会受 shadow 状态影响；画表情前清掉上一段文字留下的投影。
          ctx.shadowColor = "transparent";
          ctx.shadowBlur = 0;
          ctx.shadowOffsetX = 0;
          ctx.shadowOffsetY = 0;
          const top = y + Math.max(0, (laneStep - item.emoteHeight) / 2);
          ctx.drawImage(image, x, top, item.emoteWidth, item.emoteHeight);
          continue;
        }
        // 图片还在加载或加载失败：先画占位文字，成功后下一帧自动换成图片。
        ctx.font = font;
        applyDanmakuOutline(ctx, outline);
        ctx.strokeText(item.text, x, y + 16);
        ctx.fillStyle = item.color;
        ctx.fillText(item.text, x, y + 16);
      }
    };

    raf = requestAnimationFrame(draw);

    let off: (() => void) | undefined;
    if (roomId) {
      void onDanmakuBatch((batch) => {
        if (batch.roomId !== roomId) return;
        for (const message of batch.messages) {
          preloadEmote(message.emote);
          queue.push(message);
        }
        if (queue.length > MAX_QUEUE) {
          queue.splice(0, queue.length - MAX_QUEUE);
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
      images.clear();
      failedEmotes.clear();
    };
  }, [roomId, fontScale, speedScale, area, overlap, scaleWithScreen, fontFamily, bold, outline]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full transition-opacity duration-200"
      style={{ opacity: enabled ? opacity : 0 }}
    />
  );
}
