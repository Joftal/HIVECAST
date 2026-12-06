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
    assert.equal(i18n.t("settings.aboutTagLatest"), lang === "en-US" ? "Latest" : "最新版");
    assert.equal(i18n.t("settings.aboutTagPrerelease"), lang === "en-US" ? "Pre-release" : "预发布");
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

test("hidden windows suspend polling and showing them fetches once", async (t) => {
  const { pollWhileVisible } = await import("../src/lib/windowPolling.ts");
  const doc = new EventTarget();
  doc.hidden = false;
  let next = 0;
  const timers = new Set();
  const globals = { document: doc, window: { setInterval: () => { timers.add(++next); return next; }, clearInterval: (id) => timers.delete(id) } };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => { if (old) Object.defineProperty(globalThis, key, old); else delete globalThis[key]; });
  }
  let visible, calls = 0, stopped = false;
  const stop = pollWhileVisible(() => calls++, 2000, async (cb) => { visible = cb; return () => { stopped = true; }; });
  assert.equal(timers.size, 1);
  visible(false);
  assert.equal(timers.size, 0);
  doc.hidden = true;
  visible(true);
  assert.equal(timers.size, 0);
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls, 1);
  assert.equal(timers.size, 1);
  stop();
  await Promise.resolve();
  assert.ok(stopped);
  assert.equal(timers.size, 0);
});

test("installer browse is serial and completion follows the current language", async () => {
  const { runInNewContext } = await import("node:vm");
  const html = readFileSync(new URL("../src-tauri/installer-win/src/ui.html", import.meta.url), "utf8");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const elements = new Map();
  function el(id) {
    if (!elements.has(id)) elements.set(id, { style: {}, value: "", classList: { toggle() {}, add() {}, remove() {} },
      addEventListener(event, cb) { this[event] = cb; }, setAttribute() {}, appendChild() {} });
    return elements.get(id);
  }
  const messages = [];
  const win = { ipc: { postMessage: (message) => messages.push(JSON.parse(message).cmd) }, addEventListener() {} };
  runInNewContext(script, { document: { documentElement: el("html"), getElementById: el, createElement: el, querySelectorAll: () => [] },
    window: win, __BOOT_JSON__: { lang: "en", mode: "install", installDir: "test", version: "1" } });
  el("browseBtn").click();
  el("browseBtn").click();
  el("installBtn").click();
  assert.deepEqual(messages, ["browse"]);
  win.__installerEvent({ type: "browseCancelled" });
  el("browseBtn").click();
  assert.deepEqual(messages, ["browse","browse"]);
  win.__installerEvent({ type: "dirSelected", dir: "chosen" });
  win.__installerEvent({ type: "installDone", installDir: "chosen" });
  const en = el("doneTitle").textContent;
  el("langBtn").click();
  assert.ok(en && el("doneTitle").textContent !== en);
  assert.equal(el("doneDesc").textContent, "chosen");
});
