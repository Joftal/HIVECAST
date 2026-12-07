import { layerHandlesKey } from "../../../lib/keyboard.ts";

export interface UndoKeyLike {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  defaultPrevented: boolean;
  target: EventTarget | null;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as {
    isContentEditable?: boolean;
    tagName?: string;
    closest?: (selector: string) => unknown;
  };
  if (el.isContentEditable) return true;
  if (typeof el.closest === "function") {
    if (el.closest("input, textarea, [contenteditable='true'], [contenteditable='']")) {
      return true;
    }
  }
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  return tag === "INPUT" || tag === "TEXTAREA";
}

/**
 * 仅允许纯粹的 Cmd/Ctrl+Z（不含 Shift/Alt）、未在可编辑框内、且当前无模态弹窗接管键盘时触发撤销。
 */
export function shouldHandleUndoHotkey(event: UndoKeyLike): boolean {
  if (!(event.metaKey || event.ctrlKey)) return false;
  if (event.shiftKey || event.altKey) return false;
  if (event.key.toLowerCase() !== "z") return false;
  if (isEditableElement(event.target)) return false;
  if (layerHandlesKey(event as KeyboardEvent)) return false;
  return true;
}
