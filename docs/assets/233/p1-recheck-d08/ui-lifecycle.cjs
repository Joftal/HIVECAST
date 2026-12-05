// Run from a checkout with project dependencies. An optional argument points to
// a directory containing an isolated installation of happy-dom 21.0.4.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const { pathToFileURL } = require("node:url");
const repo = path.resolve(__dirname, "../../../..");
const project = createRequire(path.join(repo, "package.json"));
const domModules = createRequire(path.resolve(process.argv[2] || repo, "package.json"));

async function run() {
  const { Window } = await import(pathToFileURL(domModules.resolve("happy-dom")).href);
  const w = new Window();
  for (const key of ["window", "document", "HTMLElement", "Node", "navigator"]) {
    Object.defineProperty(globalThis, key, { configurable: true, value: key === "window" ? w : w[key] });
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const React = project("react");
  const { act, createElement: h } = React;
  const { createRoot } = project("react-dom/client");
  const esbuildPath = fs.readdirSync(path.join(repo, "node_modules/.pnpm"))
    .filter((name) => name.startsWith("esbuild@"));
  assert.equal(esbuildPath.length, 1, "expected one esbuild version from the candidate lockfile");
  const esbuild = project(path.join(repo, "node_modules/.pnpm", esbuildPath[0], "node_modules/esbuild"));
  const intervals = new Map();
  let nextId = 0;
  w.setInterval = (callback, ms) => {
    intervals.set(++nextId, { callback, ms });
    return nextId;
  };
  w.clearInterval = (id) => intervals.delete(id);
  function timers(ms) { return [...intervals.values()].filter((entry) => entry.ms === ms); }
  function tick(ms) {
    const due = timers(ms);
    assert.equal(due.length, 1);
    return due[0].callback();
  }

  const polls = [];
  let tickets = 0;
  const ipc = {
    isTauri: () => true,
    credentialsList: async () => [],
    onAccountRefresh: async () => () => {},
    onWindowVisibility: async () => () => {},
    bilibiliQrStart: async () => ({ qrcodeKey: "display-" + (++tickets), svg: "<svg/>", expiresIn: 180 }),
    bilibiliQrPoll: (key) => new Promise((resolve) => polls.push({ key, resolve })),
  };
  const noopIcon = () => null;
  const notices = [];
  const notify = { error: (v) => notices.push(v), success: (v) => notices.push(v) };
  const translations = { t: (key) => key, i18n: { resolvedLanguage: "zh-CN" } };
  const modules = {
    react: React,
    "react/jsx-runtime": project("react/jsx-runtime"),
    "react-i18next": { useTranslation: () => translations },
    "lucide-react": new Proxy({}, { get: () => noopIcon }),
    "../../lib/ipc": ipc,
    "../../lib/notify": { useNotify: () => notify },
    "../../components/ui/Controls": {
      Button: ({ children, size, variant, ...props }) => h("button", props, children),
      cx: (...args) => args.filter(Boolean).join(" "),
    },
    "../../components/ui/PlatformBadge": {
      PlatformBadge: noopIcon, platformBrandStyle: () => ({}), getPlatformVisual: () => ({ keywords: "" }),
    },
    "../../components/arc/dialog/dialog": {
      Dialog: ({ open, onOpenChange, children }) => open && h("section", { role: "dialog" },
        h("button", { onClick: () => onOpenChange(false) }, "close"), children),
      DialogContent: ({ children }) => h("div", {}, children),
    },
  };
  function load(file) {
    const source = fs.readFileSync(path.join(repo, file), "utf8");
    const { code } = esbuild.transformSync(source, {
      sourcefile: file, target: "es2022", format: "cjs", jsx: "automatic", loader: "tsx",
    });
    const mod = { exports: {} };
    Function("require", "module", "exports", code)((key) => {
      assert(Object.hasOwn(modules, key), key);
      return modules[key];
    }, mod, mod.exports);
    return mod.exports;
  }
  modules["../../lib/countdown"] = load("src/lib/countdown.ts");
  const AccountSection = load("src/features/settings/AccountSection.tsx").default;
  const host = w.document.createElement("div");
  w.document.body.append(host);
  const root = createRoot(host);
  const dialog = () => host.querySelector('[role="dialog"]');
  async function click(parent, text) {
    const button = [...parent.querySelectorAll("button")].find((b) => b.textContent.trim() === text);
    assert(button, text);
    await act(async () => button.click());
  }
  function open() {
    const card = [...host.querySelectorAll("article")].find((el) => el.textContent.includes("platformName.bilibili"));
    return click(card, "account.signInAction");
  }
  function reply(index, message) {
    polls[index].resolve({ state: "scanned", message, expiresIn: 0, credential: null });
  }
  const systemNow = Date.now;
  let now = systemNow();
  Date.now = () => now;
  try {
    await act(async () => root.render(h(AccountSection)));
    await open();
    const first = tick(1600);
    await act(async () => { await tick(1600); });
    assert.equal(polls.length, 1);
    await act(async () => { reply(0, "current display status"); await first; });
    assert(dialog().textContent.includes("current display status"));
    console.log("PASS current scanned status renders; two ticks while pending yielded one IPC poll.");

    const beforeClose = tick(1600);
    await click(dialog(), "close");
    assert.equal(dialog(), null);
    assert.equal(timers(1600).length, 0);
    await open();
    const newPoll = tick(1600);
    assert.equal(polls.length, 3);
    assert.notEqual(polls[1].key, polls[2].key);
    await act(async () => { reply(2, "new display status"); await newPoll; });
    await act(async () => { reply(1, "closed display status"); await beforeClose; });
    assert(dialog().textContent.includes("new display status"));
    assert(!dialog().textContent.includes("closed display status"));
    console.log("PASS close removed the polling timer; reopening kept the new display after a late scanned status.");

    const beforeExpiry = tick(1600);
    now += 181000;
    await act(async () => { tick(500); });
    assert(dialog().textContent.includes("account.qrExpired"));
    assert.equal(timers(1600).length, 0);
    await act(async () => { reply(3, "late display status"); await beforeExpiry; });
    assert(dialog().textContent.includes("account.qrExpired"));
    assert(!dialog().textContent.includes("late display status"));
    await click(dialog(), "account.qrRefresh");
    assert.equal(timers(1600).length, 1);
    assert(!dialog().textContent.includes("account.qrExpired"));
    assert.equal(tickets, 3);
    assert.equal(polls.length, 4);
    assert.equal(notices.length, 0);
    console.log("PASS expiry stopped polling and kept the expired display; refresh created one active polling timer.");
    console.log("RESULT 3/3 passed. Display-only fixtures, no QR confirmation or credential service.");
  } finally {
    Date.now = systemNow;
    await act(async () => root.unmount());
    await w.close();
  }
}

run().catch((err) => { console.error(err); process.exitCode = 1; });
