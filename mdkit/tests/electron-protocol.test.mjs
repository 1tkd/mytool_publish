import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { EventEmitter } from "node:events";
import { runInNewContext } from "node:vm";
import native from "../electron/files.cjs";

test("Electron の殻は窓を隔離し、dist の外と未登録の画像を配らない", async () => {
  const main = new URL("../electron/main.cjs", import.meta.url);
  const dirname = path.dirname(fileURLToPath(main));
  const dist = path.resolve(dirname, "../dist");
  const handlers = new Map();
  const ipc = new Map();
  let schemes;
  let window;
  let requested;
  let checked;
  let startup;
  const external = [];
  class Window extends EventEmitter {
    constructor(options) {
      super(); this.options = options; window = this;
      this.webContents = new EventEmitter();
      this.webContents.mainFrame = { url: "mdkit://app/index.html" };
      this.webContents.setWindowOpenHandler = (fn) => { this.openWindow = fn; };
    }
    setMenuBarVisibility(shown) { this.menuShown = shown; }
    async loadURL(url) { this.url = url; }
  }
  const app = new EventEmitter();
  Object.assign(app, { isPackaged: false, requestSingleInstanceLock: () => true,
    whenReady: () => ({ then: (run) => { startup = Promise.resolve().then(run); return startup; } }),
    quit() {}, exit() { throw new Error("起動に失敗"); } });
  const mockFs = {
    realpath: async (value) => path.resolve(value), stat: async () => ({ isFile: () => true }),
    readFile: async () => new TextEncoder().encode("画面の資産"), readdir: async () => [],
  };
  const nativeTheme = { themeSource: "system" };
  const electron = { app, BrowserWindow: Window,
    Menu: { buildFromTemplate: (value) => value, setApplicationMenu() {} },
    protocol: { registerSchemesAsPrivileged: (value) => { schemes = value; }, handle: (scheme, fn) => handlers.set(scheme, fn) },
    ipcMain: { handle: (name, fn) => ipc.set(name, fn) }, dialog: {}, nativeTheme,
    shell: { openExternal: async (url) => external.push(url) },
    session: { defaultSession: { setPermissionRequestHandler: (fn) => { requested = fn; }, setPermissionCheckHandler: (fn) => { checked = fn; } } },
  };
  const require = createRequire(main);
  runInNewContext(await readFile(main, "utf8"), {
    require: (name) => name === "electron" ? electron : name === "node:fs/promises" ? mockFs
      : name === "./files.cjs" ? { ...native, readFile: async () => new TextEncoder().encode("<svg/>") } : require(name),
    __dirname: dirname, process: { argv: [] }, Response, URL, console,
  });
  await startup;
  const settings = window.options.webPreferences;
  assert.equal(settings.contextIsolation, true); assert.equal(settings.sandbox, true);
  assert.equal(settings.nodeIntegration, false); assert.equal(settings.webSecurity, true);
  assert.equal(window.url, "mdkit://app/index.html");
  for (const scheme of schemes) { assert.equal(scheme.privileges.standard, true); assert.equal(scheme.privileges.secure, true); }
  assert.equal(window.openWindow().action, "deny");
  let stopped = 0;
  for (const name of ["will-navigate", "will-attach-webview"]) window.webContents.emit(name, { preventDefault: () => stopped++ });
  assert.equal(stopped, 2);
  assert.equal(checked(), false);
  requested(null, "camera", (allowed) => assert.equal(allowed, false));
  const page = handlers.get("mdkit");
  assert.equal((await page(new Request("mdkit://app/index.html"))).status, 200);
  for (const url of ["mdkit://other/index.html", "mdkit://app/..%2fmain.cjs", "mdkit://app/%2e%2e%2fprivate.md"]) assert.equal((await page(new Request(url))).status, 404);
  assert.ok(dist.endsWith("dist"));
  const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
  await ipc.get("mdkit:external")(event, "https://example.test");
  await assert.rejects(ipc.get("mdkit:external")(event, "file:///private"));
  await ipc.get("mdkit:theme")(event, "dark"); assert.equal(nativeTheme.themeSource, "dark");
  await ipc.get("mdkit:theme")(event, "x"); assert.equal(nativeTheme.themeSource, "dark");
  assert.deepEqual(external, ["https://example.test"]);
  await assert.rejects(ipc.get("mdkit:initial")({ sender: {}, senderFrame: { url: "https://example.test" } }));
  const image = handlers.get("mdkit-file");
  assert.equal((await image(new Request("mdkit-file://image/unregistered"))).status, 404);
  const imageUrl = await ipc.get("mdkit:image")(event, path.resolve(dirname, "image.svg"));
  const response = await image(new Request(imageUrl));
  assert.equal(response.status, 200); assert.equal(response.headers.get("content-type"), "image/svg+xml");
  assert.equal(response.headers.get("content-security-policy"), "sandbox");
  await assert.rejects(ipc.get("mdkit:image")(event, path.resolve(dirname, "secret.txt")));
  await ipc.get("mdkit:image")(event, null);
  assert.equal((await image(new Request(imageUrl))).status, 404);
});
