import type { ReactNode } from "react";
import { cx } from "./Controls";
import EmptyArt, { type EmptyArtKind } from "./EmptyArt";

/** 局部空态：卡片或分区内部使用，和整页 PageEmpty 共用插画语言。 */
export default function InlineEmpty({
  icon = "search",
  title,
  description,
  action,
  className,
}: {
  icon?: EmptyArtKind | null;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "flex flex-col items-center justify-center gap-2 px-5 py-6 text-center",
        className,
      )}
    >
      {icon ? (
        <span className="text-faint">
          <EmptyArt kind={icon} size={32} />
        </span>
      ) : null}
      <p className="text-body font-medium text-muted">{title}</p>
      {description ? (
        <p className="max-w-[340px] text-caption leading-4 text-faint">{description}</p>
      ) : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}
