export interface NoticeInput {
  kind: string;
  hostName: string;
  detail?: string | null;
}

export interface NoticePreferences {
  notifyEnabled: boolean;
  notifyError: boolean;
  notifyAuth: boolean;
}

const KNOWN_PLATFORMS = new Set(["bilibili", "douyu", "huya", "douyin"]);

/** 按事件语义归属通知开关：开录/停录/画质调整归录制通知，登录失效归账号通知，其余归异常通知。 */
export function isAppNoticeAllowed(kind: string, settings: NoticePreferences): boolean {
  if (kind === "credential_expired") return settings.notifyAuth;
  if (
    kind === "started" ||
    kind === "ended" ||
    kind === "quality_fallback" ||
    kind === "quality_upgraded"
  ) {
    return settings.notifyEnabled;
  }
  return settings.notifyError;
}

export function formatAppNotice(
  notice: NoticeInput,
  translate: (key: string, params?: Record<string, string>) => string,
  localizeQuality: (value: string) => string = (value) => value,
): { title: string; body: string; toastType: "success" | "info" | "warning" | "error" } {
  const key =
    notice.kind === "disk_full"
      ? "diskFull"
      : notice.kind === "disk_lost"
        ? "diskLost"
        : notice.kind === "view_failed"
          ? "viewFailed"
          : notice.kind === "credential_expired"
            ? "credentialExpired"
            : notice.kind === "quality_fallback"
              ? "qualityFallback"
              : notice.kind === "quality_upgraded"
                ? "qualityUpgraded"
                : notice.kind;

  const rawDetail = (notice.detail ?? "").trim();
  let detail = rawDetail;
  if (notice.kind === "credential_expired") {
    const platform = rawDetail.toLowerCase();
    detail = KNOWN_PLATFORMS.has(platform) ? translate(`platformName.${platform}`) : rawDetail;
  } else if (notice.kind === "quality_fallback" || notice.kind === "quality_upgraded") {
    detail = localizeQuality(rawDetail);
  }

  const title = translate(`notice.${key}.title`);
  const body = translate(`notice.${key}.body`, {
    host: notice.hostName,
    platform: detail,
    detail,
  });
  const toastType =
    notice.kind === "started" || notice.kind === "ended"
      ? "success"
      : notice.kind === "quality_fallback" || notice.kind === "quality_upgraded"
        ? "info"
        : notice.kind === "credential_expired"
          ? "warning"
          : "error";

  return { title, body, toastType };
}
