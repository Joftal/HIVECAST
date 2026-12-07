import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useDanmakuPrefs } from "../../lib/danmakuPrefs";
import { danmakuFontOf, drawDanmakuText } from "./danmakuStyle";

/** 高级设置里的实时预览：字体、粗体、描边都直接走播放器的 Canvas 绘制参数。 */
export default function DanmakuFontPreview() {
  const { t } = useTranslation();
  const fontFamily = useDanmakuPrefs((state) => state.fontFamily);
  const bold = useDanmakuPrefs((state) => state.bold);
  const outline = useDanmakuPrefs((state) => state.outline);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const render = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixelWidth = Math.round(rect.width * dpr);
      const pixelHeight = Math.round(rect.height * dpr);
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);
      // 预览只展示字体族/粗体/描边，字号固定 20px；实际直播字号由播放器高度决定。
      ctx.font = danmakuFontOf(20, fontFamily, bold);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      const text = t("watch.danmakuPreviewSample");
      const metrics = ctx.measureText(text);
      const ascent = metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent;
      const descent = metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent;
      const baselineY = rect.height / 2 + (ascent - descent) / 2;
      ctx.fillStyle = "#ffffff";
      drawDanmakuText(ctx, text, 10, baselineY, outline, dpr);
    };

    let dprQuery: MediaQueryList | null = null;
    const onDprChange = () => {
      render();
      bindDpr();
    };
    const bindDpr = () => {
      dprQuery?.removeEventListener?.("change", onDprChange);
      if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
        dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
        dprQuery.addEventListener?.("change", onDprChange);
      }
    };
    bindDpr();

    render();
    const observer = new ResizeObserver(render);
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      dprQuery?.removeEventListener?.("change", onDprChange);
    };
  }, [fontFamily, bold, outline, t]);

  return (
    <div className="dm-settings__block">
      <div className="dm-settings__field-label">{t("watch.danmakuPreview")}</div>
      <canvas
        ref={canvasRef}
        className="dm-settings__preview-canvas"
        role="img"
        aria-label={t("watch.danmakuPreview")}
      />
    </div>
  );
}
