import type { RoomRecord } from "../../lib/bindings/RoomRecord";
import type { RoomRulesInput } from "../../lib/ipc";

export function parseTags(tags: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags.split(/[,，]/)) {
    const tag = raw.trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

/** 单个直播间最多 3 个标签；展示与内联创建共用。 */
export const MAX_ROOM_TAGS = 3;

/** 把房间当前规则拼成保存载荷；内联备注/标签只覆盖自己的字段，其余保持原值。 */
export function toRulesInput(
  room: RoomRecord,
  patch: Partial<RoomRulesInput> = {},
): RoomRulesInput {
  return {
    note: room.note,
    tags: room.tags,
    titleInclude: room.titleInclude,
    titleExclude: room.titleExclude,
    splitMaxDurationSec: room.splitMaxDurationSec,
    splitMaxSizeMb: room.splitMaxSizeMb,
    notifyLive: room.notifyLive,
    notifyError: room.notifyError,
    ...patch,
  };
}
