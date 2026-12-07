import { layerHandlesKey } from "../../lib/keyboard.ts";

export type PlayerHotkeyEvent = {
  key: string;
  defaultPrevented: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  target: EventTarget | null;
};

/**
 * 判断剧院快捷键是否应跳过本次按键事件：
 * 1. 若有其它弹窗/菜单/列表层（如 BurnDialog、DropdownMenu、弹幕设置浮层）在剧院之上打开，全部跳过；
 * 2. 若焦点位于可编辑输入控件或滑块上，全部跳过；
 * 3. 若焦点停留在普通 `<button>` / `[role="button"]` / `<a>` 上，只跳过 `Space`（避免与按钮原生激活冲突），
 *    保留 `ArrowLeft`/`ArrowRight`/`F`/`M`/`D` 正常响应。
 */
export function shouldIgnorePlayerHotkey(
  event: PlayerHotkeyEvent,
  ownerDialog?: Element | null,
): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
    return true;
  }
  if (layerHandlesKey(event as KeyboardEvent, ownerDialog)) {
    return true;
  }
  const target = event.target as HTMLElement | null;
  if (!target) return false;
  const tag = target.tagName;
  if (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable ||
    target.getAttribute?.("role") === "slider"
  ) {
    return true;
  }
  if (
    event.key === " " &&
    (tag === "BUTTON" || tag === "A" || target.getAttribute?.("role") === "button")
  ) {
    return true;
  }
  return false;
}
