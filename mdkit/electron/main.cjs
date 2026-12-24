const { app, BrowserWindow, Menu, protocol, ipcMain, dialog, shell, session, nativeTheme } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const files = require('./files.cjs');

protocol.registerSchemesAsPrivileged([
  { scheme: 'mdkit', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'mdkit-file', privileges: { standard: true, secure: true } },
]);
let win;
let initial = argumentFile(process.argv);
const images = new Map();
let imageGeneration = 0;
const mime = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.css': 'text/css;charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.avif': 'image/avif', '.woff2': 'font/woff2' };
function argumentFile(argv) { return argv.find((arg) => typeof arg === 'string' && path.isAbsolute(arg) && /\.(?:md|markdown|textile|diff|patch)$/i.test(arg)) ?? null; }
function response404() { return new Response('', { status: 404 }); }
function handlers() {
  const on = (name, run) => ipcMain.handle(`mdkit:${name}`, async (event, ...args) => {
    const source = new URL(event.senderFrame?.url ?? 'about:blank');
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame
      || source.protocol !== 'mdkit:' || source.host !== 'app') throw new Error('この画面からは使えません');
    // OS の失敗に含まれる本文や絶対パスを、IPC の診断へ流さない。
    try { return await run(...args); }
    catch { throw new Error('操作できませんでした。名前・権限・ファイルの状態を確認してください'); }
  });
  on('open-file', async () => { const result = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: '文書', extensions: ['md', 'markdown', 'textile', 'diff', 'patch'] }] }); return result.canceled ? null : result.filePaths[0]; });
  on('open-folder', async () => { const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'] }); return result.canceled ? null : result.filePaths[0]; });
  on('list', async (folder) => (await fs.readdir(files.absolute(folder), { withFileTypes: true })).filter((entry) => entry.isFile() || entry.isDirectory()).map((entry) => ({ name: entry.name, kind: entry.isDirectory() ? 'folder' : 'file' })));
  on('read', files.readFile);
  on('write', files.writeText);
  on('create', files.createFile);
  on('initial', () => { const result = initial; initial = null; return result; });
  on('theme', (source) => { if (['system', 'light', 'dark'].includes(source)) nativeTheme.themeSource = source; });
  on('paste', () => { win.webContents.paste(); });
  on('external', async (url) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || !['http:', 'https:'].includes(new URL(url).protocol)) throw new Error('http / https だけ開けます');
    await shell.openExternal(url);
  });
  on('image', async (file) => {
    if (file === null) { imageGeneration++; images.clear(); return ''; }
    const generation = imageGeneration;
    const canonical = await fs.realpath(files.absolute(file));
    const type = mime[path.extname(canonical).toLowerCase()];
    if (!type?.startsWith('image/')) throw new Error('画像だけを表示できます');
    if (generation !== imageGeneration) return '';
    const token = randomUUID(); images.set(token, { path: canonical, type });
    return `mdkit-file://image/${token}`;
  });
}
async function createWindow() {
  win = new BrowserWindow({ width: 1280, height: 860, minWidth: 780, minHeight: 480, title: 'mdkit',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, devTools: !app.isPackaged } });
  // 画面が自分のメニューバーを持つ。Electron の物は、キー（F11・コピーなど）のために残して隠す。
  win.setMenuBarVisibility(false);
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(win, { type: 'question', title: '未保存の変更',
      message: '未保存の変更があります。変更を捨てて閉じますか。', buttons: ['戻る', '変更を捨てて閉じる'], defaultId: 0, cancelId: 0 });
    if (choice === 1) event.preventDefault();
  });
  // 直接編集は画面が自分のメニューを出す。それ以外（ソース・入力欄・表示の選択）には、Electron が出さない基本のメニューを出す。
  win.webContents.on('context-menu', (_event, params) => {
    const items = [];
    if (params.isEditable && params.selectionText) items.push({ label: '切り取り', role: 'cut' });
    if (params.selectionText) items.push({ label: 'コピー', role: 'copy' });
    if (params.isEditable) items.push({ label: '貼り付け', role: 'paste' });
    if (params.isEditable || params.selectionText) items.push({ label: 'すべて選択', role: 'selectAll' });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
  win.on('closed', () => { win = null; images.clear(); imageGeneration++; });
  // ズームは画面が倍率を覚えて変える（Ctrl+ホイール・Ctrl +/-/0）。ここの role に任せると、設定画面の値とずれる。
  const view = [{ role: 'togglefullscreen' }];
  if (!app.isPackaged) view.push({ role: 'toggleDevTools' });
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: '編集', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] }, { label: '表示', submenu: view }]));
  await win.loadURL('mdkit://app/index.html');
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_event, argv) => {
    const file = argumentFile(argv);
    if (file) { if (win && !win.webContents.isLoading()) win.webContents.send('mdkit:open', file); else initial = file; }
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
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
    handlers(); await createWindow();
    app.on('activate', () => { if (!win) void createWindow(); });
  }).catch(() => { console.error('mdkit を起動できませんでした。先に画面をビルドしてください'); app.exit(1); });
  app.on('window-all-closed', () => app.quit());
}
