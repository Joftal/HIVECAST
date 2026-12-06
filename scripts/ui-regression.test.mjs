import assert from "node:assert/strict";
import test from "node:test";
import { listenForDrag } from "../src/features/watch/pointerDrag.ts";
import { readFileSync } from "node:fs";
import { createInstance } from "i18next";
import { unsignedSetting } from "../src/features/settings/numberInput.ts";
import { layerHandlesKey } from "../src/lib/keyboard.ts";
import { describeError } from "../src/lib/describeError.ts";
import { translationKeys } from "./translation-keys.mjs";

test("conditional translation calls check both alternatives", () => {
  const keys = translationKeys("test.tsx", 't(ready ? "a" : other ? "b" : "c"); i18n.t("d"); unrelated("x");');
  assert.deepEqual([...keys], ["a", "b", "c", "d"]);
});

test("watch placeholders and structured burn errors render in each locale", async () => {
  for (const [lang, offline, separator] of [["en-US", "Offline", ": "], ["zh-CN", "未开播", "："]]) {
    const translation = JSON.parse(readFileSync(new URL(`../src/i18n/${lang}.json`, import.meta.url)));
    const i18n = createInstance();
    await i18n.init({ lng: lang, resources: { [lang]: { translation } } });
    assert.equal(i18n.t("watch.stage.offline"), offline);
    assert.ok(!i18n.t("watch.stage.starting").includes("watch."));
    const message = i18n.t("burn.preflightFailed");
    const detail = describeError({ code: "io", message: "example" });
    assert.equal(i18n.t("burn.withDetail", { message, detail }), message + separator + "example");
  }
});

test("numeric inputs serialize bounded integers", () => {
  for (const [input, max, min, expected] of [["-3", 9, 0, 0], ["7.9", 9, 0, 7], ["999", 10, 0, 10],
    ["1e99", 10, 0, 10], ["", 70, 60, 60], ["invalid", 70, 60, 60]]) {
    assert.equal(unsignedSetting(input, max, min), expected);
  }
});

test("consumed Escape and nested layers take priority over the owner", (t) => {
  const owner = { contains: () => false };
  let layers = [owner];
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { querySelectorAll: () => layers } });
  t.after(() => { if (original) Object.defineProperty(globalThis, "document", original); else delete globalThis.document; });
  assert.equal(layerHandlesKey({defaultPrevented: false}, owner), false);
  assert.equal(layerHandlesKey({defaultPrevented: true}, owner), true);
  layers = [owner, {contains: () => false}];
  assert.equal(layerHandlesKey({defaultPrevented: false}, owner), true);
});

test("unmounting during drag releases every pointer listener", () => {
  const target = new EventTarget();
  let calls = 0;
  const remove = listenForDrag(target, () => calls++, () => calls++);
  target.dispatchEvent(new Event("pointermove"));
  remove();
  for (const name of ["pointermove", "pointerup", "pointercancel"]) target.dispatchEvent(new Event(name));
  assert.equal(calls, 1);
});
