import { parseSync } from "vite";

export function translationKeys(file, source) {
  const keys = new Set();
  const { program, errors } = parseSync(file, source);
  if (errors.length) throw new Error(file + " could not be parsed");
  function check(argument) {
    if (argument?.type === "ConditionalExpression") {
      check(argument.consequent);
      check(argument.alternate);
    } else if (argument?.type === "Literal" && typeof argument.value === "string") {
      keys.add(argument.value);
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
  return keys;
}
