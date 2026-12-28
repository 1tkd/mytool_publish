const { app, BrowserWindow, Menu, screen, protocol, ipcMain, dialog, shell, session, nativeTheme } = require('electron');
const fs = require('node:fs/promises');
const { watchFile, unwatchFile } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const files = require('./files.cjs');
const { lastWindow } = require('./lastWindow.cjs');

protocol.registerSchemesAsPrivileged([
  { scheme: 'mdkit', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'mdkit-file', privileges: { standard: true, secure: true } },
]);
/** 開いている窓。最後に使った物が末尾。initial は、画面ができたら開くファイル。 */
const windows = [];
const images = new Map();
const mime = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.css': 'text/css;charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.avif': 'image/avif', '.woff2': 'font/woff2' };
function argumentFile(argv) { return argv.find((arg) => typeof arg === 'string' && path.isAbsolute(arg) && /\.(?:md|markdown|txt|textile|diff|patch)$/i.test(arg)) ?? null; }
let locations;
function response404() { return new Response('', { status: 404 }); }
async function documentStat(file) {
  if (argumentFile([file]) !== file) throw new Error('文書を指定してください');
  const stat = await fs.lstat(file, { bigint: true });
  if (!stat.isFile()) throw new Error('通常のファイルを指定してください');
  return stat;
}
function handlers() {
  const on = (name, run) => ipcMain.handle(`mdkit:${name}`, async (event, ...args) => {
    const source = new URL(event.senderFrame?.url ?? 'about:blank');
    const own = windows.find((item) => item.win.webContents === event.sender);
    if (!own || event.senderFrame !== own.win.webContents.mainFrame
      || source.protocol !== 'mdkit:' || source.host !== 'app') throw new Error('この画面からは使えません');
    // OS の失敗に含まれる本文や絶対パスを、IPC の診断へ流さない。
    try { return await run(own, ...args); }
    catch { throw new Error('操作できませんでした。名前・権限・ファイルの状態を確認してください'); }
  });
  on('open-file', async ({ win }) => { const result = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: '文書', extensions: ['md', 'markdown', 'txt', 'textile', 'diff', 'patch'] }] }); return result.canceled ? null : result.filePaths[0]; });
  on('open-folder', async ({ win }) => { const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'] }); return result.canceled ? null : result.filePaths[0]; });
  on('list', async (_own, folder) => (await fs.readdir(files.absolute(folder), { withFileTypes: true })).filter((entry) => entry.isFile() || entry.isDirectory()).map((entry) => ({ name: entry.name, kind: entry.isDirectory() ? 'folder' : 'file' })));
  on('read', (_own, file) => files.readFile(file));
  on('write', (_own, ...args) => files.writeText(...args));
  on('create', (_own, ...args) => files.createFile(...args));
  on('reveal-file', async (_own, value) => {
    const file = files.absolute(value);
    if (!(await fs.lstat(file)).isDirectory()) await documentStat(file);
    shell.showItemInFolder(file);
  });
  on('trash-file', async (own, value) => {
    const file = files.absolute(value);
    const before = await documentStat(file);
    const busy = () => windows.some((other) => other !== own && other.watching?.file.toLowerCase() === file.toLowerCase());
    if (busy()) return 'busy';
    const answer = await dialog.showMessageBox(own.win, {
      type: 'warning', title: 'ファイルの削除', message: 'このファイルをごみ箱に移動しますか？', detail: file,
      buttons: ['キャンセル', 'ごみ箱に移動'], defaultId: 0, cancelId: 0,
    });
    if (answer.response !== 1) return 'cancel';
    const after = await documentStat(file);
    if (busy() || before.dev !== after.dev || before.ino !== after.ino || before.mtimeNs !== after.mtimeNs) return 'busy';
    await shell.trashItem(file);
    return 'trashed';
  });
  on('remember-location', (own, folder, file) => {
    if (own.sub) return;
    own.location = locations.location(folder, file);
    locations.save(own.location);
  });
  on('watch', (own, file) => watch(own, file));
  on('save-copy', async ({ win }, original, bytes) => {
    const file = files.absolute(original);
    const ext = path.extname(file);
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: '別名保存（新しいファイル）', defaultPath: path.join(path.dirname(file), path.basename(file, ext) + ' - コピー' + ext),
    });
    if (canceled || !filePath) return false;
    await files.createFile(path.dirname(filePath), path.basename(filePath), bytes);
    return true;
  });
  on('open-window', async (own, file, hash) => {
    if (file !== null && argumentFile([file]) !== file) throw new Error('文書だけを開けます');
    await createWindow(file && typeof hash === 'string' && hash ? { file, hash } : file, { from: own.win, sub: true });
  });
  on('initial', (own) => { const result = own.initial; own.initial = null; return result; });
  on('theme', (_own, source) => { if (['system', 'light', 'dark'].includes(source)) nativeTheme.themeSource = source; });
  on('paste', ({ win }) => { win.webContents.paste(); });
  on('external', async (_own, url) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || !['http:', 'https:'].includes(new URL(url).protocol)) throw new Error('http / https だけ開けます');
    await shell.openExternal(url);
  });
  on('image', async (own, file) => {
    if (file === null) { dropImages(own); return ''; }
    const { generation } = own;
    const canonical = await fs.realpath(files.absolute(file));
    const type = mime[path.extname(canonical).toLowerCase()];
    if (!type?.startsWith('image/')) throw new Error('画像だけを表示できます');
    if (generation !== own.generation) return '';
    const token = randomUUID(); images.set(token, { path: canonical, type, own });
    return `mdkit-file://image/${token}`;
  });
}
function dropImages(own) { own.generation++; for (const [token, image] of images) if (image.own === own) images.delete(token); }
/** 更新時刻を見に行く方法にする。フォルダの変更の通知は、共有フォルダでは届かないことがある。 */
function watch(own, file) {
  if (own.watching) unwatchFile(own.watching.file, own.watching.changed);
  own.watching = null;
  if (file === null) return;
  file = files.absolute(file);
  const changed = () => { if (!own.win.isDestroyed()) own.win.webContents.send('mdkit:changed', file); };
  watchFile(file, { interval: 1000, persistent: false }, changed);
  own.watching = { file, changed };
}
/** 元の窓に重ならないよう少しずらす。画面からはみ出すなら左上へ戻す。 */
function placeOf(from) {
  if (!from) return { width: 1280, height: 860 };
  const { x, y, width, height } = from.getNormalBounds(), area = screen.getDisplayMatching({ x, y, width, height }).workArea;
  const next = { x: x + 32, y: y + 32, width, height };
  return next.x + width > area.x + area.width || next.y + height > area.y + area.height ? { ...next, x: area.x, y: area.y } : next;
}
// 位置をずらすための from と、保存対象を区別する sub は独立。exe の再起動もメインになる。
async function createWindow(file = null, { from = null, sub = false } = {}) {
  const win = new BrowserWindow({ ...placeOf(from), minWidth: 780, minHeight: 480, title: 'mdkit',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, devTools: !app.isPackaged } });
  const own = { win, sub, initial: file ?? locations.read(), location: null, generation: 0, watching: null };
  windows.push(own);
  win.on('focus', () => { windows.push(...windows.splice(windows.indexOf(own), 1)); });
  // 画面が自分のメニューバーを持つ。Electron の物は、キー（F11・コピーなど）のために残して隠す。
  win.setMenuBarVisibility(false);
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  // 直接編集は画面が自分のメニューを出す。それ以外（ソース・入力欄・表示の選択）には、Electron が出さない基本のメニューを出す。
  win.webContents.on('context-menu', (_event, params) => {
    const items = [];
    if (params.isEditable && params.selectionText) items.push({ label: '切り取り', role: 'cut' });
    if (params.selectionText) items.push({ label: 'コピー', role: 'copy' });
    if (params.isEditable) items.push({ label: '貼り付け', role: 'paste' });
    if (params.isEditable || params.selectionText) items.push({ label: 'すべて選択', role: 'selectAll' });
    const current = own.watching?.file;
    if (params.isEditable && current) items.push({ type: 'separator' }, { label: 'エクスプローラーで表示', click: () => shell.showItemInFolder(current) });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
  win.on('closed', () => {
    // 閉じるのをキャンセルした窓は優先しない。サブには location がない。
    try { locations.save(own.location); } catch { console.warn('前回開いた場所を記録できませんでした'); }
    watch(own, null); dropImages(own); windows.splice(windows.indexOf(own), 1);
  });
  // ズームは画面が倍率を覚えて変える（Ctrl+ホイール・Ctrl +/-/0）。ここの role に任せると、設定画面の値とずれる。
  const view = [{ role: 'togglefullscreen' }];
  if (!app.isPackaged) view.push({ role: 'toggleDevTools' });
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: '編集', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] }, { label: '表示', submenu: view }]));
  await win.loadURL('mdkit://app/index.html');
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  locations = lastWindow(app.getPath('userData'), (file) => !!argumentFile([file]));
  app.on('second-instance', (_event, argv) => {
    const file = argumentFile(argv);
    const own = windows.at(-1);
    // ファイルは最後に使った窓で開く。ファイルなしでもう 1 度起動したら、新しい窓を出す。
    if (!own || !file) { if (app.isReady()) void createWindow(file, { from: own?.win }); return; }
    if (own.win.webContents.isLoading()) own.initial = file; else own.win.webContents.send('mdkit:open', file);
    if (own.win.isMinimized()) own.win.restore();
    own.win.focus();
  });
  app.whenReady().then(async () => {
    const dist = await fs.realpath(app.isPackaged ? path.join(__dirname, 'app') : path.join(__dirname, '../dist'));
    protocol.handle('mdkit', async (request) => {
      try {
        const url = new URL(request.url);
        if (url.host !== 'app' || request.method !== 'GET') return response404();
        const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
        const candidate = path.resolve(dist, rel);
        const real = await fs.realpath(candidate);
        const inside = path.relative(dist, real);
        if (!inside || inside.startsWith('..') || path.isAbsolute(inside) || !(await fs.stat(real)).isFile()) return response404();
        return new Response(await fs.readFile(real), { headers: { 'Content-Type': mime[path.extname(real)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' } });
      } catch { return response404(); }
    });
    protocol.handle('mdkit-file', async (request) => {
      try {
        const url = new URL(request.url);
        const allowed = url.host === 'image' && images.get(url.pathname.slice(1));
        if (!allowed || request.method !== 'GET') return response404();
        return new Response(await files.readFile(allowed.path), { headers: { 'Content-Type': allowed.type, 'Content-Security-Policy': 'sandbox', 'X-Content-Type-Options': 'nosniff' } });
      } catch { return response404(); }
    });
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    handlers(); await createWindow(argumentFile(process.argv));
    app.on('activate', () => { if (!windows.length) void createWindow(); });
  }).catch(() => { console.error('mdkit を起動できませんでした。先に画面をビルドしてください'); app.exit(1); });
  app.on('window-all-closed', () => app.quit());
}
