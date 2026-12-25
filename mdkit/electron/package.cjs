const { packager } = require('@electron/packager');
const fs = require('node:fs/promises');
const path = require('node:path');
const pkg = require('./package.json');

async function cachedZip(dir, name) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  if (entries.some((entry) => entry.isFile() && entry.name === name)) return dir;
  for (const entry of entries) if (entry.isDirectory()) {
    const found = await cachedZip(path.join(dir, entry.name), name);
    if (found) return found;
  }
  return undefined;
}
(async () => {
  const dist = path.resolve(__dirname, '../dist');
  await fs.access(path.join(dist, 'index.html'));
  // 前回の束が残らないように、検査済みの固定の app だけを置き換える。
  const appDir = path.join(__dirname, 'app');
  await fs.rm(appDir, { recursive: true, force: true });
  await fs.cp(dist, appDir, { recursive: true });
  const electronVersion = pkg.devDependencies.electron;
  const cache = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'electron/Cache');
  const electronZipDir = cache ? await cachedZip(cache, `electron-v${electronVersion}-win32-x64.zip`) : undefined;
  if (!electronZipDir) throw new Error('Electron の zip がキャッシュにありません。接続できる PC で electron の同じ版を準備し、%LOCALAPPDATA%/electron/Cache を写してください');
  const results = await packager({ dir: __dirname, name: 'mdkit', platform: 'win32', arch: 'x64',
    // 一時フォルダの低整合性ラベルを引き継がないよう、out 配下で展開・作成する。
    tmpdir: false,
    electronVersion, electronZipDir, out: path.join(__dirname, 'out'), overwrite: true, prune: true, asar: true,
    ignore: [/^\/out(?:\/|$)/, /^\/node_modules(?:\/|$)/, /^\/make-zip\.ps1$/, /^\/package\.cjs$/] });
  for (const result of results) console.log(`作成しました: ${result}`);
})().catch((error) => { console.error(`配布物を作れませんでした: ${error.message}`); process.exitCode = 1; });
