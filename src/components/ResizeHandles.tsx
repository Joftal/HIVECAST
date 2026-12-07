import type { PointerEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useWindowShellFlags } from "../lib/useMaximized";

type ResizeDirection = "East" | "North" | "NorthEast" | "NorthWest" | "South" | "SouthEast" | "SouthWest" | "West";

/** Windows 无边框窗口的四边/底角缩放热区。
    tao 在「无边框 + 阴影」下只处理上边缘，其余方向要靠 startResizeDragging 自己补。
    最大化或全屏时隐藏，仅响应左键，且避让右上角 3 枚窗口控制键（3×46px）。 */
export default function ResizeHandles() {
  const { maximized, fullscreen } = useWindowShellFlags();
  if (maximized || fullscreen) return null;

  const win = getCurrentWindow();
  const start = (direction: ResizeDirection) => (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    void win.startResizeDragging(direction).catch(() => undefined);
  };

  const edge = "fixed z-[55]";
  return (
    <>
      <div className={`${edge} left-0 right-[140px] top-0 h-[5px] cursor-ns-resize`} onPointerDown={start("North")} />
      <div className={`${edge} inset-x-0 bottom-0 h-[5px] cursor-ns-resize`} onPointerDown={start("South")} />
      <div className={`${edge} bottom-0 left-0 top-14 w-[5px] cursor-ew-resize`} onPointerDown={start("West")} />
      <div className={`${edge} bottom-0 right-0 top-14 w-[5px] cursor-ew-resize`} onPointerDown={start("East")} />
      <div className={`${edge} bottom-0 left-0 h-3 w-3 cursor-nesw-resize`} onPointerDown={start("SouthWest")} />
      <div className={`${edge} bottom-0 right-0 h-3 w-3 cursor-nwse-resize`} onPointerDown={start("SouthEast")} />
    </>
  );
}
