import { useEffect, useState } from "react";

/**
 * CRF 输入框的受控草稿：
 * - 允许用户先清空/输入越界值，不会在第一次删字时被旧值弹回；
 * - 只有合法值才实时写入上层，失焦时统一夹紧到 min..max。
 */
export default function CrfInput({
  value,
  min,
  max,
  onChange,
  className,
  ariaLabel,
  disabled,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText(String(value));
  }, [value]);

  const clamp = (raw: string) => {
    if (raw.trim() === "") return value;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return value;
    return Math.min(max, Math.max(min, Math.round(parsed)));
  };

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={1}
      value={text}
      disabled={disabled}
      aria-label={ariaLabel}
      onChange={(event) => {
        const raw = event.target.value;
        setText(raw);
        if (raw.trim() === "") return;
        const parsed = Number(raw);
        if (!Number.isFinite(parsed) || parsed < min || parsed > max) return;
        onChange(Math.round(parsed));
      }}
      onBlur={() => {
        const next = clamp(text);
        setText(String(next));
        if (next !== value) onChange(next);
      }}
      className={className}
    />
  );
}
