import { cx } from "./ui/Controls";

type BrandWordmarkSize = "sm" | "lg";

/**
 * OmniRec 字标：主题渐变文字 + 录制红点。
 * 顶栏（15/17px）和关于页（20px）共用，避免两处样式漂移。
 */
export default function BrandWordmark({
  size = "sm",
  dragRegion = false,
  className,
}: {
  size?: BrandWordmarkSize;
  dragRegion?: boolean;
  className?: string;
}) {
  const drag = dragRegion ? { "data-tauri-drag-region": true } : {};
  return (
    <span className={cx("inline-flex items-center", className)} {...drag}>
      <span className={cx("app-wordmark", size === "lg" && "app-wordmark-lg")} {...drag}>
        OmniRec
      </span>
      <span
        aria-hidden="true"
        className={cx("app-wordmark-dot", size === "lg" && "app-wordmark-dot-lg")}
      />
    </span>
  );
}
