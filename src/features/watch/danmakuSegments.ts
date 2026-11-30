import type { DanmakuEmote } from "../../lib/bindings/DanmakuEmote";
import type { DanmakuMessage } from "../../lib/bindings/DanmakuMessage";

/**
 * 一条弹幕拆出来的绘制片段。
 *
 * 文本与表情混排时不能整条二选一：B 站会把表情的占位符写在 content 里
 * （例如 `前方高能[嘻嘻]快跑`），同时把图片地址放在 emote 字段。
 * Canvas 需要按这个占位符拆段，文字和图片各自按顺序排布。
 */
export type DanmakuSegment =
  | { kind: "text"; text: string }
  | { kind: "emote"; emote: DanmakuEmote };

/** 文字和表情之间的视觉间隔；纯文字/纯表情不会产生这个间距。 */
export const SEGMENT_GAP = 2;

function emoteToken(alt: string): string | null {
  const name = alt.trim();
  return name ? `[${name}]` : null;
}

function bodySegments(content: string, emote: DanmakuEmote | null): DanmakuSegment[] {
  if (!emote) {
    return content ? [{ kind: "text", text: content }] : [];
  }

  const token = emoteToken(emote.alt);
  if (!token) {
    // 平台没给 alt 时无法定位表情在正文里的位置；保留正文，把图片放在末尾。
    return content ? [{ kind: "text", text: content }, { kind: "emote", emote }] : [{ kind: "emote", emote }];
  }

  const segments: DanmakuSegment[] = [];
  let cursor = 0;
  while (cursor < content.length) {
    const at = content.indexOf(token, cursor);
    if (at < 0) break;
    if (at > cursor) {
      segments.push({ kind: "text", text: content.slice(cursor, at) });
    }
    segments.push({ kind: "emote", emote });
    cursor = at + token.length;
  }

  if (segments.length === 0) {
    const trimmed = content.trim();
    if (!trimmed || trimmed === emote.alt || trimmed === token) {
      return [{ kind: "emote", emote }];
    }
    // 有表情数据但正文没有 `[alt]` 占位符：正文照常显示，图片补在末尾。
    return [{ kind: "text", text: content }, { kind: "emote", emote }];
  }

  if (cursor < content.length) {
    segments.push({ kind: "text", text: content.slice(cursor) });
  }
  return segments;
}

/**
 * 把一条弹幕拆成按顺序绘制的文字/表情片段。
 *
 * 礼物、SC、上舰仍保留 `用户名：` 前缀；普通聊天只保留正文，
 * 与之前的展示规则一致。拆段只影响绘制，不改变消息本身或录像数据。
 */
export function segmentsOf(message: DanmakuMessage): DanmakuSegment[] {
  const segments = bodySegments(message.content, message.emote);
  if (message.kind !== "chat" && message.user) {
    segments.unshift({ kind: "text", text: message.user + "：" });
  }
  return segments;
}

/** 表情图片还没加载或加载失败时的回退文字。 */
export function emoteFallbackText(emote: DanmakuEmote): string {
  const alt = emote.alt.trim();
  return alt ? `[${alt}]` : "[表情]";
}
