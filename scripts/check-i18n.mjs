// CI 用：确保中英两套文案 key 完全一致，避免出现只翻译一半的界面。
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, "../src/i18n");
const locales = ["zh-CN", "en-US"];

function flatten(value, prefix = "", out = new Set()) {
  for (const [key, child] of Object.entries(value)) {
    const next = prefix ? prefix + "." + key : key;
    if (child && typeof child === "object" && !Array.isArray(child)) flatten(child, next, out);
    else out.add(next);
  }
  return out;
}

const sets = Object.fromEntries(
  locales.map((code) => [code, flatten(JSON.parse(readFileSync(join(dir, code + ".json"), "utf8")))]),
);

let failed = false;
for (const code of locales) {
  for (const other of locales) {
    if (code === other) continue;
    const missing = [...sets[other]].filter((key) => !sets[code].has(key));
    if (missing.length) {
      failed = true;
      console.error(code + " missing " + missing.length + " keys: " + missing.slice(0, 10).join(", "));
    }
  }
}

// TypeScript AST avoids treating comments, unrelated strings and dynamic keys as translations.
const { parseSync } = await import("vite");
function scan(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) { scan(file); continue; }
    if (!/\.tsx?$/.test(entry.name)) continue;
    const { program, errors } = parseSync(file, readFileSync(file, "utf8"));
    if (errors.length) throw new Error(file + " could not be parsed");
    function check(argument) {
      if (argument?.type === "ConditionalExpression") {
        check(argument.consequent);
        check(argument.alternate);
      } else if (argument?.type === "Literal" && typeof argument.value === "string") {
        for (const code of locales) {
          if (!sets[code].has(argument.value)) {
            console.error(file, code, "missing", argument.value);
            failed = true;
          }
        }
      }
    }
    function visit(node) {
      if (!node || typeof node !== "object") return;
      if (node.type === "CallExpression" && (node.callee.name === "t" ||
          (node.callee.object?.name === "i18n" && node.callee.property?.name === "t"))) {
        check(node.arguments[0]);
      }
      for (const child of Object.values(node)) visit(child);
    }
    visit(program);
  }
}
scan(join(here, "../src"));
if (failed) process.exit(1);
console.log("i18n ok: " + sets[locales[0]].size + " keys");
