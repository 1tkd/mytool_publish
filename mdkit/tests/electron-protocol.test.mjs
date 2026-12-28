import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { lastWindow } from "../electron/lastWindow.cjs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { EventEmitter } from "node:events";
import { runInNewContext } from "node:vm";
import native from "../electron/files.cjs";

async function profile(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "mdkit-window-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("復元用ファイルが空・破損・相対パスでも起動し、パスだけを記録する", async (t) => {
  const userData = await profile(t);
  const saved = path.join(userData, "last-window.json");
  const store = () => lastWindow(userData, (name) => typeof name === "string" && name.endsWith(".md"));
  assert.equal(store().read(), null);
  for (const text of ["", "{", "null", '{"folder":"relative","file":null}']) {
    await writeFile(saved, text);
    assert.equal(store().read(), null);
  }
  const current = store();
  current.save(current.location(userData, path.join(userData, "unrelated.exe")));
  assert.deepEqual(store().read(), { folder: userData, file: null });
  const file = path.join(userData, "サブ", "文書.md");
  current.save(current.location(userData, file));
  assert.deepEqual(JSON.parse(await readFile(saved, "utf8")), { folder: userData, file });
  assert.deepEqual(store().read(), { folder: userData, file });
});

test("Electron の殻は窓を隔離し、dist の外と未登録の画像を配らない", async (t) => {
  const userData = await profile(t);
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
  const opened = [], watched = new Map();
  class Window extends EventEmitter {
    constructor(options) {
      super(); this.options = options; window ??= this; opened.push(this);
      this.sent = [];
      this.webContents = new EventEmitter();
      this.webContents.mainFrame = { url: "mdkit://app/index.html" };
      this.webContents.isLoading = () => false; this.webContents.send = (...args) => this.sent.push(args);
      this.webContents.setWindowOpenHandler = (fn) => { this.openWindow = fn; };
    }
    getNormalBounds() { return { x: 0, y: 0, width: 1280, height: 860 }; }
    isDestroyed() { return false; } isMinimized() { return false; } focus() { this.emit("focus"); }
    setMenuBarVisibility(shown) { this.menuShown = shown; }
    async loadURL(url) { this.url = url; }
  }
  const app = new EventEmitter();
  Object.assign(app, { getPath: (name) => { assert.equal(name, "userData"); return userData; }, isPackaged: false, isReady: () => true, requestSingleInstanceLock: () => true,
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
    ipcMain: { handle: (name, fn) => ipc.set(name, fn) }, dialog: {}, nativeTheme, screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
    shell: { openExternal: async (url) => external.push(url) },
    session: { defaultSession: { setPermissionRequestHandler: (fn) => { requested = fn; }, setPermissionCheckHandler: (fn) => { checked = fn; } } },
  };
  const require = createRequire(main);
  runInNewContext(await readFile(main, "utf8"), {
    require: (name) => name === "electron" ? electron : name === "node:fs/promises" ? mockFs
      : name === "node:fs" ? { watchFile: (file, _options, run) => watched.set(file, run), unwatchFile: (file) => watched.delete(file) } : name === "./files.cjs" ? { ...native, readFile: async () => new TextEncoder().encode("<svg/>") } : require(name),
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
  // 窓ごとに、最初に開くファイル・画像の許可・見張りを分ける。
  const file = path.resolve(dirname, "資料.md");
  const revealed = [], trashed = [];
  let responseId = 0, ino = 1;
  mockFs.lstat = async (name) => ({ ino, isFile: () => name === file, isDirectory: () => name === dirname });
  electron.shell.showItemInFolder = (name) => revealed.push(name);
  electron.shell.trashItem = async (name) => trashed.push(name);
  electron.dialog.showMessageBox = async (owner, options) => {
    assert.equal(owner, window); assert.equal(options.detail, file);
    assert.equal(options.defaultId, 0); assert.equal(options.cancelId, 0);
    if (responseId === 2) ino++;
    return { response: responseId ? 1 : 0 };
  };
  for (const bad of ["a.md", path.resolve(dirname, "folder.md"), path.resolve(dirname, "a.exe")]) {
    await assert.rejects(ipc.get("mdkit:reveal-file")(event, bad));
    await assert.rejects(ipc.get("mdkit:trash-file")(event, bad));
  }
  await ipc.get("mdkit:reveal-file")(event, file);
  await ipc.get("mdkit:reveal-file")(event, dirname);
  await assert.rejects(ipc.get("mdkit:trash-file")(event, dirname));
  assert.deepEqual(revealed, [file, dirname]);
  assert.equal(await ipc.get("mdkit:trash-file")(event, file), "cancel");
  responseId = 2;
  assert.equal(await ipc.get("mdkit:trash-file")(event, file), "busy");
  assert.deepEqual(trashed, []);
  responseId = 1;
  assert.equal(await ipc.get("mdkit:trash-file")(event, file), "trashed");
  assert.deepEqual(trashed, [file]);
  for (const bad of [path.resolve(dirname, "a.exe"), "a.md", 1, undefined]) await assert.rejects(ipc.get("mdkit:open-window")(event, bad));
  await ipc.get("mdkit:open-window")(event, file);
  assert.equal(opened.length, 2); assert.deepEqual([opened[1].options.x, opened[1].options.y], [32, 32]);
  assert.equal(opened[1].options.webPreferences.sandbox, true); assert.equal(opened[1].openWindow().action, "deny");
  const second = { sender: opened[1].webContents, senderFrame: opened[1].webContents.mainFrame };
  await assert.rejects(ipc.get("mdkit:initial")({ sender: opened[1].webContents, senderFrame: opened[0].webContents.mainFrame }));
  assert.equal(await ipc.get("mdkit:initial")(event), null); assert.equal(await ipc.get("mdkit:initial")(second), file); assert.equal(await ipc.get("mdkit:initial")(second), null);
  const other = await ipc.get("mdkit:image")(second, path.resolve(dirname, "image.svg"));
  await ipc.get("mdkit:image")(event, null);
  assert.equal((await image(new Request(imageUrl))).status, 404); assert.equal((await image(new Request(other))).status, 200);
  await ipc.get("mdkit:watch")(second, file); watched.get(file)();
  assert.equal(await ipc.get("mdkit:trash-file")(event, file), "busy");
  assert.deepEqual(trashed, [file]);
  assert.deepEqual(opened[1].sent, [["mdkit:changed", file]]); assert.deepEqual(opened[0].sent, []);
  await assert.rejects(ipc.get("mdkit:watch")(second, "a.md"));
  await ipc.get("mdkit:watch")(second, file);
  // もう 1 度の起動: ファイルは最後に使った窓へ、ファイルなしなら新しい窓。
  opened[0].focus(); app.emit("second-instance", null, [file]); assert.deepEqual(opened[0].sent, [["mdkit:open", file]]);
  app.emit("second-instance", null, []); assert.equal(opened.length, 3);
  const third = { sender: opened[2].webContents, senderFrame: opened[2].webContents.mainFrame };
  const remember = ipc.get("mdkit:remember-location");
  const read = async () => JSON.parse(await readFile(path.join(userData, "last-window.json"), "utf8"));
  await assert.rejects(remember(event, "not-absolute", file));
  await remember(event, dirname, file);
  assert.deepEqual(await read(), { folder: dirname, file }); // closed が来なくても残る
  await remember(second, dist, path.join(dist, "sub.md"));
  opened[1].emit("closed"); assert.equal(watched.size, 0); assert.equal((await image(new Request(other))).status, 404);
  await assert.rejects(ipc.get("mdkit:initial")(second));
  assert.deepEqual(await read(), { folder: dirname, file }); // サブの終了は無視
  await remember(third, dist, null);
  assert.deepEqual(await read(), { folder: dist, file: null });
  opened[2].emit("closed");
  opened[0].emit("closed");
  assert.deepEqual(await read(), { folder: dirname, file }); // 最後に閉じたメインが優先
  for (const i of [3, 4]) {
    app.emit("second-instance", null, []);
    const sender = opened[i].webContents;
    assert.deepEqual(await ipc.get("mdkit:initial")({ sender, senderFrame: sender.mainFrame }), { folder: dirname, file });
  }
});
