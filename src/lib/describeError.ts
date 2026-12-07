export type ErrorTranslator = (key: string, params?: Record<string, string>) => string;

let registeredTranslator: ErrorTranslator | null = null;

/** 由 i18n 模块在初始化时注册，使 describeError 保持无浏览器全局依赖、可在 Node 单测直接导入。 */
export function registerErrorTranslator(translator: ErrorTranslator): void {
  registeredTranslator = translator;
}

const FALLBACK_COPY: Record<"zh-CN" | "en-US", Record<string, string>> = {
  "zh-CN": {
    "error.ffmpegMissing": "未找到 ffmpeg，请检查安装或稍后在设置中指定路径。",
    "error.ffmpegFailed": "FFmpeg 执行失败：{{detail}}",
    "error.io": "文件读写失败：{{detail}}",
    "error.pathInvalid": "路径不可访问：{{detail}}",
    "error.db": "数据库读写失败：{{detail}}",
    "error.internal": "内部错误：{{detail}}",
  },
  "en-US": {
    "error.ffmpegMissing": "ffmpeg was not found. Install it or set its path in Settings later.",
    "error.ffmpegFailed": "FFmpeg failed: {{detail}}",
    "error.io": "File I/O error: {{detail}}",
    "error.pathInvalid": "Path is not accessible: {{detail}}",
    "error.db": "Database error: {{detail}}",
    "error.internal": "Internal error: {{detail}}",
  },
};

function resolveFallbackLang(explicit?: "zh-CN" | "en-US"): "zh-CN" | "en-US" {
  if (explicit) return explicit;
  if (typeof document !== "undefined") {
    const lang = (document.documentElement?.lang ?? "").toLowerCase();
    if (lang.startsWith("en")) return "en-US";
    if (lang.startsWith("zh")) return "zh-CN";
  }
  return "zh-CN";
}

function defaultTranslate(
  key: string,
  params?: Record<string, string>,
  lng?: "zh-CN" | "en-US",
): string {
  const table = FALLBACK_COPY[resolveFallbackLang(lng)];
  let text = table[key] ?? params?.detail ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replace(new RegExp(`\\{\\{${k}\\}\\}`, "g"), v);
    }
  }
  return text;
}

function stripPrefix(message: string, prefixes: string[]): { stripped: string; matched: boolean } {
  const trimmed = message.trim();
  const lower = trimmed.toLowerCase();
  for (const prefix of prefixes) {
    if (lower.startsWith(prefix)) {
      return { stripped: trimmed.slice(prefix.length).trim(), matched: true };
    }
  }
  return { stripped: trimmed, matched: false };
}

function looksLikeMissingFfmpeg(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("program not found") ||
    lower.includes("ffmpeg not found") ||
    (lower.includes("ffmpeg") &&
      (lower.includes("no such file") || lower.includes("cannot find the file") || lower.includes("os error 2")))
  );
}

export function describeError(
  err: unknown,
  options?: { t?: ErrorTranslator; lng?: "zh-CN" | "en-US" },
): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const record = err as { code?: unknown; message?: unknown };
    const code = typeof record.code === "string" ? record.code : null;
    const rawMessage = typeof record.message === "string" ? record.message.trim() : "";
    const tr: ErrorTranslator =
      options?.t ??
      (options?.lng
        ? (key, params) => defaultTranslate(key, params, options.lng)
        : registeredTranslator ?? ((key, params) => defaultTranslate(key, params)));

    if (code === "ffmpeg_missing" || (code === "ffmpeg_failed" && looksLikeMissingFfmpeg(rawMessage))) {
      return tr("error.ffmpegMissing");
    }
    if (code === "ffmpeg_failed") {
      const { stripped, matched } = stripPrefix(rawMessage, ["ffmpeg failed:"]);
      if (!stripped) return tr("error.ffmpegMissing");
      return matched ? tr("error.ffmpegFailed", { detail: stripped }) : stripped;
    }
    if (code === "io") {
      const { stripped, matched } = stripPrefix(rawMessage, ["io error:", "i/o error:"]);
      if (stripped) return matched ? tr("error.io", { detail: stripped }) : stripped;
    }
    if (code === "path_invalid") {
      const { stripped, matched } = stripPrefix(rawMessage, ["path is not accessible:"]);
      if (stripped) return matched ? tr("error.pathInvalid", { detail: stripped }) : stripped;
    }
    if (code === "db") {
      const { stripped, matched } = stripPrefix(rawMessage, ["database error:"]);
      if (stripped) return matched ? tr("error.db", { detail: stripped }) : stripped;
    }
    if (code === "internal") {
      const { stripped, matched } = stripPrefix(rawMessage, ["internal error:"]);
      if (stripped) return matched ? tr("error.internal", { detail: stripped }) : stripped;
    }
    if (rawMessage) return rawMessage;
  }
  return String(err);
}
