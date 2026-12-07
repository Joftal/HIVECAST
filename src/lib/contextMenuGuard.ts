const NON_TEXT_INPUT_TYPES = new Set([
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "range",
  "color",
  "file",
  "hidden",
  "image",
]);

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const node = target as {
    nodeType?: number;
    parentElement?: unknown;
    isContentEditable?: boolean;
    tagName?: string;
    type?: string;
    closest?: (selector: string) => unknown;
  };
  const el =
    node.nodeType === 3 && node.parentElement && typeof node.parentElement === "object"
      ? (node.parentElement as typeof node)
      : node;
  if (el.isContentEditable) return true;
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const inputType = typeof el.type === "string" ? el.type.toLowerCase() : "text";
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  if (typeof el.closest === "function") {
    const match = el.closest("input, textarea, [contenteditable='true'], [contenteditable='']") as
      | { tagName?: string; type?: string }
      | null;
    if (match) {
      if (match.tagName?.toUpperCase() === "INPUT") {
        const inputType = typeof match.type === "string" ? match.type.toLowerCase() : "text";
        return !NON_TEXT_INPUT_TYPES.has(inputType);
      }
      return true;
    }
  }
  return false;
}

/**
 * 桌面壳体仅屏蔽非编辑壳体区域的默认浏览器右键菜单；
 * 文本输入框、可编辑区及存在选中文本时放行原生复制/剪切/粘贴菜单。
 */
export function shouldAllowNativeContextMenu(
  target: EventTarget | null,
  selectionText = "",
): boolean {
  if (selectionText.trim().length > 0) return true;
  return isEditableTarget(target);
}
