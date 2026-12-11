// 设计系统防回退检查：只报告，不阻断 CI；加 --strict 才在发现问题时退出 1。
//
// 检查范围：
// - 业务/UI CSS 中的固定字号（player-controls.css 这类组件样式）
// - TSX 中的任意阴影字面值 shadow-[0_...]，以及内联 boxShadow 字面值
//
// Arc 组件和全局 token 定义不在范围内：它们是设计系统底层，允许出现实现细节。
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const strict = process.argv.includes("--strict");

const CSS_ROOTS = ["src/features", "src/components/ui"];
const TSX_ROOTS = ["src/features", "src/components/ui", "src/App.tsx"];
const TSX_EXCLUDE = ["src/features/design/"];

function filesUnder(path, extensions) {
  const absolute = join(root, path);
  let stat;
  try {
    stat = statSync(absolute);
  } catch {
    return [];
  }
  if (!stat.isDirectory()) return extensions.test(absolute) ? [absolute] : [];
  const out = [];
  for (const entry of readdirSync(absolute, { withFileTypes: true })) {
    const child = join(absolute, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(relative(root, child), extensions));
    else if (extensions.test(entry.name)) out.push(child);
  }
  return out;
}

const cssFiles = CSS_ROOTS.flatMap((dir) => filesUnder(dir, /\.css$/));
const tsxFiles = TSX_ROOTS.flatMap((dir) => filesUnder(dir, /\.tsx$/)).filter(
  (file) => !TSX_EXCLUDE.some((prefix) => relative(root, file).startsWith(prefix)),
);

const findings = [];
const lineOf = (text, index) => text.slice(0, index).split("\n").length;

function scan(file, pattern, message) {
  const text = readFileSync(file, "utf8");
  for (const match of text.matchAll(pattern)) {
    findings.push({
      file: relative(root, file),
      line: lineOf(text, match.index ?? 0),
      text: match[0],
      message,
    });
  }
}

for (const file of cssFiles) {
  scan(file, /font-size:\s*[0-9.]+(?:px|rem|em)\b/g, "固定字号，请使用 --text-* token");
}

for (const file of tsxFiles) {
  // drop-shadow-[...] 是文字/图标投影，不强制走卡片阴影 token；只查真正的阴影工具类。
  scan(file, /(?<!drop-)shadow-\[(?!var\()[^\]]+\]/g, "任意阴影，请使用 --shadow-* token");
  scan(file, /boxShadow\s*:\s*["'`](?!var\()[^"'`]+["'`]/g, "内联 boxShadow，请使用 --shadow-* token");
}

if (findings.length === 0) {
  console.log(`design system ok: ${cssFiles.length} css, ${tsxFiles.length} tsx`);
  process.exit(0);
}

console.log(`design system warnings: ${findings.length}`);
for (const finding of findings) {
  console.log(`${finding.file}:${finding.line} ${finding.message}: ${finding.text}`);
}
if (strict) {
  console.error("--strict: design system warnings are treated as errors");
  process.exit(1);
}
console.log("warning mode: not failing the build");
