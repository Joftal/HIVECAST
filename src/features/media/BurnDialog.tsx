import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/Controls";
import { SelectMenu } from "../../components/ui/SelectMenu";
import { Dialog, DialogContent } from "../../components/arc/dialog/dialog";
import { sessionBurnPreflight, type BurnOptions, type BurnPreflight, type MediaItem, type Settings } from "../../lib/ipc";
import {
  BURN_AUDIO_OPTIONS,
  BURN_CRF_MAX,
  BURN_CRF_MIN,
  BURN_PRESET_OPTIONS,
  BURN_RESOLUTION_OPTIONS,
  burnOptionsFromSettings,
  sanitizeBurnOptions,
} from "../../lib/burnOptions";

function baseName(path: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index >= 0 ? path.slice(index + 1) : path;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return (unit === 0 ? value.toFixed(0) : value.toFixed(1)) + " " + units[unit];
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const total = Math.round(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

function resolutionText(width: number | null, height: number | null): string {
  return width && height ? `${width}×${height}` : "—";
}

function blockKey(code: string | null): string | null {
  switch (code) {
    case "no_source":
      return "burn.blockNoSource";
    case "already_burned":
      return "burn.blockAlreadyBurned";
    case "recording":
      return "burn.blockRecording";
    case "no_jsonl":
      return "burn.blockNoJsonl";
    case "probe_failed":
      return "burn.blockProbeFailed";
    case "no_video":
      return "burn.blockNoVideo";
    case "no_libass":
      return "burn.blockNoLibass";
    case "audio_not_aac":
      return "burn.blockAudioNotAac";
    case "low_disk":
      return "burn.blockLowDisk";
    default:
      return null;
  }
}

export default function BurnDialog({
  open,
  item,
  settings,
  onOpenChange,
  onStart,
}: {
  open: boolean;
  item: MediaItem | null;
  settings: Settings | null;
  onOpenChange: (open: boolean) => void;
  onStart: (item: MediaItem, options: BurnOptions) => void;
}) {
  const { t } = useTranslation();
  const defaults = useMemo(
    () => (settings ? burnOptionsFromSettings(settings) : sanitizeBurnOptions({ resolution: "source", crf: 20, preset: "medium", audio: "aac192" })),
    [settings],
  );
  const [options, setOptions] = useState<BurnOptions>(defaults);
  const [preflight, setPreflight] = useState<BurnPreflight | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setOptions(defaults);
    setPreflight(null);
    setFailed(null);
  }, [open, item?.id, defaults]);

  useEffect(() => {
    if (!open || !item) return;
    let alive = true;
    setLoading(true);
    setPreflight(null);
    setFailed(null);
    const timer = window.setTimeout(() => {
      void sessionBurnPreflight(item.id, sanitizeBurnOptions(options))
        .then((next) => {
          if (alive) setPreflight(next);
        })
        .catch((err) => {
          if (alive) {
            setPreflight(null);
            setFailed(err instanceof Error ? err.message : String(err));
          }
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    }, 180);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [open, item, options]);

  const blocked = preflight?.blockedCode ?? null;
  const blockedKey = blockKey(blocked);
  const canStart = Boolean(item && preflight && !loading && !failed && !blocked);
  const resolution = preflight ? resolutionText(preflight.width, preflight.height) : "—";
  const audioOptions = BURN_AUDIO_OPTIONS.map((option) => ({
    value: option.value,
    label: t(option.labelKey),
    disabled: option.value === "copy" && Boolean(preflight && !preflight.audioCopyOk),
  }));

  const start = () => {
    if (!item || !canStart) return;
    onStart(item, sanitizeBurnOptions(options));
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t("burn.dialogTitle")}
        description={t("burn.dialogHint")}
        size="md"
      >
        {item ? (
          <div className="space-y-4">
            <div className="rounded-[8px] border border-line bg-raised/50 px-3 py-2.5 text-[11.5px] leading-5">
              <div className="flex gap-2">
                <span className="w-14 shrink-0 text-faint">{t("burn.source")}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-ink-soft" title={preflight?.sourcePath || item.path}>
                  {baseName(preflight?.sourcePath || item.path)}
                </span>
              </div>
              <div className="mt-1 flex gap-2 text-muted">
                <span className="w-14 shrink-0" />
                <span className="min-w-0 flex-1">
                  {formatDuration(preflight?.durationMs || item.durationMs)} · {resolution} · {formatBytes(preflight?.sourceSize || item.size)}
                </span>
              </div>
              <div className="mt-1 flex gap-2">
                <span className="w-14 shrink-0 text-faint">{t("burn.output")}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-ink-soft" title={preflight?.targetPath}>
                  {preflight?.targetPath ? baseName(preflight.targetPath) : "—"}
                </span>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span className="block text-[11px] text-muted">{t("burn.resolution")}</span>
                <SelectMenu
                  size="md"
                  ariaLabel={t("burn.resolution")}
                  value={options.resolution}
                  onChange={(value) => setOptions((current) => ({ ...current, resolution: value }))}
                  options={BURN_RESOLUTION_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) }))}
                  className="w-full justify-between"
                />
                <p className="text-[10px] leading-4 text-faint">{t("burn.noUpscaleHint")}</p>
              </div>
              <div className="space-y-1.5">
                <span className="block text-[11px] text-muted">{t("burn.preset")}</span>
                <SelectMenu
                  size="md"
                  ariaLabel={t("burn.preset")}
                  value={options.preset}
                  onChange={(value) => setOptions((current) => ({ ...current, preset: value }))}
                  options={BURN_PRESET_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) }))}
                  className="w-full justify-between"
                />
              </div>
              <div className="space-y-1.5">
                <span className="block text-[11px] text-muted">{t("burn.crf")}</span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={BURN_CRF_MIN}
                    max={BURN_CRF_MAX}
                    step={1}
                    value={options.crf}
                    aria-label={t("burn.crf")}
                    onChange={(event) => {
                      // 清空输入框时不要立刻变成 0；保留原值，等用户输入合法数字。
                      if (event.target.value.trim() === "") return;
                      const next = Number(event.target.value);
                      if (!Number.isFinite(next)) return;
                      setOptions((current) => ({ ...current, crf: Math.round(next) }));
                    }}
                    className="focus-ring h-9 w-[92px] rounded-[7px] border border-line bg-surface px-3 font-mono text-[12.5px] tabular-nums text-ink"
                  />
                  <span className="text-[10.5px] text-faint">{BURN_CRF_MIN}–{BURN_CRF_MAX}</span>
                </div>
              </div>
              <div className="space-y-1.5">
                <span className="block text-[11px] text-muted">{t("burn.audio")}</span>
                <SelectMenu
                  size="md"
                  ariaLabel={t("burn.audio")}
                  value={options.audio}
                  onChange={(value) => setOptions((current) => ({ ...current, audio: value }))}
                  options={audioOptions}
                  className="w-full justify-between"
                />
              </div>
            </div>

            <div className="rounded-[8px] border border-line px-3 py-2.5 text-[11px] leading-5 text-muted">
              <div className="flex justify-between gap-3">
                <span>{t("burn.estimated")}</span>
                <span className="font-mono text-ink-soft">
                  {preflight ? t("burn.estimatedValue", { time: formatDuration(preflight.estimatedMs) }) : "—"}
                </span>
              </div>
              <div className="mt-1 flex justify-between gap-3">
                <span>{t("burn.disk")}</span>
                <span className="text-right font-mono text-ink-soft">
                  {preflight
                    ? t("burn.diskValue", {
                        need: formatBytes(preflight.requiredBytes),
                        free: preflight.freeBytes == null ? "—" : formatBytes(preflight.freeBytes),
                      })
                    : "—"}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-3">
                <span>{t("burn.libass")}</span>
                <span
                  className={
                    !preflight ? "text-faint" : preflight.libassReady ? "text-ok" : "text-rec"
                  }
                >
                  {preflight
                    ? preflight.libassReady
                      ? t("burn.libassReady")
                      : t("burn.libassMissing")
                    : "—"}
                </span>
              </div>
            </div>

            <p className="text-[10.5px] leading-4 text-faint">{t("burn.appearanceNote")}</p>
            <p className="text-[10.5px] leading-4 text-faint">{t("burn.keepOriginal")}</p>

            {failed ? (
              <p className="rounded-[7px] border border-rec/30 bg-rec/10 px-3 py-2 text-[11px] text-rec">
                {t("burn.preflightFailed")}：{failed}
              </p>
            ) : blockedKey ? (
              <p className="rounded-[7px] border border-rec/30 bg-rec/10 px-3 py-2 text-[11px] text-rec">
                {t(blockedKey)}
                {preflight?.blockedDetail ? `：${preflight.blockedDetail}` : ""}
              </p>
            ) : loading ? (
              <p className="text-[11px] text-faint">{t("common.loading")}</p>
            ) : null}

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                {t("burn.cancel")}
              </Button>
              <Button variant="primary" disabled={!canStart} onClick={start}>
                {t("burn.start")}
              </Button>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
