import type { DanmakuEmote } from "../../lib/bindings/DanmakuEmote";
import type { DanmakuMessage } from "../../lib/bindings/DanmakuMessage";

/**
 * 一条弹幕拆出来的绘制片段。
 *
 * 文本与表情混排时不能整条二选一：B 站会把每个表情的占位符写在 content 里
 * （例如 `前方高能[嘻嘻]快跑`），同时把图片地址放在 emotes 数组。
 * Canvas 需要按这些占位符拆段，文字和图片各自按顺序排布。
 */
export type DanmakuSegment =
  | { kind: "text"; text: string }
  | { kind: "emote"; emote: DanmakuEmote };

/** B 站把文字和表情紧排在同一行内，没有额外间距。 */
export const SEGMENT_GAP = 0;

function emoteToken(alt: string): string | null {
  const name = alt.trim();
  return name ? `[${name}]` : null;
}

function bodySegments(
  content: string,
  emotes: readonly DanmakuEmote[],
): DanmakuSegment[] {
  if (emotes.length === 0) {
    return content ? [{ kind: "text", text: content }] : [];
  }

  // 纯表情消息时正文可能只写表情名（没有方括号），不能既画文字又补一张图。
  const trimmed = content.trim();
  const direct = emotes.find((emote) => {
    const name = emote.alt.trim();
    return name.length > 0 && (trimmed === name || trimmed === `[${name}]`);
  });
  if (direct) return [{ kind: "emote", emote: direct }];

  // 同一个 alt 只保留第一张图；按 token 长度降序，避免短 token 抢先匹配掉长 token。
  const byToken = new Map<string, DanmakuEmote>();
  for (const emote of emotes) {
    const token = emoteToken(emote.alt);
    if (token && !byToken.has(token)) byToken.set(token, emote);
  }
  const tokens = [...byToken.keys()].sort((left, right) => right.length - left.length);
  const matched = new Set<string>();
  const segments: DanmakuSegment[] = [];
  let cursor = 0;

  while (cursor < content.length) {
    let nextAt = -1;
    let nextToken = "";
    for (const token of tokens) {
      const at = content.indexOf(token, cursor);
      if (at < 0) continue;
      if (
        nextAt < 0 ||
        at < nextAt ||
        (at === nextAt && token.length > nextToken.length)
      ) {
        nextAt = at;
        nextToken = token;
      }
    }
    if (nextAt < 0) break;
    if (nextAt > cursor) {
      segments.push({ kind: "text", text: content.slice(cursor, nextAt) });
    }
    segments.push({ kind: "emote", emote: byToken.get(nextToken)! });
    matched.add(nextToken);
    cursor = nextAt + nextToken.length;
  }

  if (cursor < content.length) {
    segments.push({ kind: "text", text: content.slice(cursor) });
  }

  // 平台给了图片但正文没有对应占位符：不能丢掉图片，按原顺序补在末尾。
  const appended = new Set<string>();
  for (const emote of emotes) {
    const token = emoteToken(emote.alt);
    if (token && matched.has(token)) continue;
    const key = token ?? `url:${emote.url}`;
    if (appended.has(key)) continue;
    appended.add(key);
    segments.push({ kind: "emote", emote });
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
  const segments = bodySegments(message.content, message.emotes);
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
