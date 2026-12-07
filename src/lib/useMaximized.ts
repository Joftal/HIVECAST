import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

/** 当前窗口是否最大化或全屏；监听 resize 与 fullscreenchange 同步。只在 Tauri 窗口内调用。 */
export function useWindowShellFlags(): { maximized: boolean; fullscreen: boolean } {
  const [maximized, setMaximized] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    let disposed = false;
    let unlisten: (() => void) | null = null;
    const sync = () => {
      win
        .isMaximized()
        .then((value) => {
          if (!disposed) setMaximized(value);
        })
        .catch(() => undefined);
      win
        .isFullscreen()
        .then((value) => {
          if (!disposed) setFullscreen(value || Boolean(document.fullscreenElement));
        })
        .catch(() => {
          if (!disposed) setFullscreen(Boolean(document.fullscreenElement));
        });
    };
    sync();
    document.addEventListener("fullscreenchange", sync);
    win
      .onResized(sync)
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      document.removeEventListener("fullscreenchange", sync);
      unlisten?.();
    };
  }, []);

  return { maximized, fullscreen };
}

/** 当前窗口是否最大化；监听 resize 同步。只在 Tauri 窗口内调用。 */
export function useMaximized(): boolean {
  return useWindowShellFlags().maximized;
}
