import type { ReactNode } from "react";
import { CircleCheck, CircleX, Info, TriangleAlert } from "lucide-react";
import { cx } from "./Controls";

export type InlineAlertTone = "info" | "success" | "warning" | "error";

const TONES: Record<
  InlineAlertTone,
  { box: string; icon: typeof Info }
> = {
  info: { box: "border-accent-line bg-accent-soft text-accent-text", icon: Info },
  success: { box: "border-ok/30 bg-ok/10 text-ok", icon: CircleCheck },
  warning: { box: "border-warn/30 bg-warn/10 text-warn", icon: TriangleAlert },
  error: { box: "border-rec/30 bg-rec/10 text-rec", icon: CircleX },
};

/** 行内提示：统一 warning/error 的底色、描边、圆角、字号和图标。 */
export default function InlineAlert({
  tone = "info",
  icon = true,
  className,
  children,
  role,
}: {
  tone?: InlineAlertTone;
  icon?: boolean;
  className?: string;
  children: ReactNode;
  role?: "alert" | "status";
}) {
  const meta = TONES[tone];
  const Icon = meta.icon;
  return (
    <div
      role={role ?? (tone === "warning" || tone === "error" ? "alert" : "status")}
      className={cx(
        "flex items-start gap-2 rounded-[8px] border px-3 py-2 text-[12px] leading-5",
        meta.box,
        className,
      )}
    >
      {icon ? <Icon className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" /> : null}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
