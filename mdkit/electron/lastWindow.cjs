const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { absolute } = require('./files.cjs');

// 画面が終了時に応答できなくても復元できるよう、主プロセスで開いた場所だけを保存する。
function lastWindow(directory, isDocument) {
  const filename = path.join(directory, 'last-window.json');
  function location(folder, file) {
    return { folder: absolute(folder), file: isDocument(file) ? absolute(file) : null };
  }
  function read() {
    try {
      const { folder, file } = JSON.parse(fs.readFileSync(filename, 'utf8'));
      return location(folder, file);
    } catch { return null; }
  }
  let last = read();
  function save(next) {
    if (!next || (last?.folder === next.folder && last.file === next.file)) return;
    // パスが変わった時だけ同期的に置換し、複数の窓の終了順を保つ。
    const temp = filename + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600, flush: true });
      fs.renameSync(temp, filename);
      last = next;
    } catch (error) {
      try { fs.unlinkSync(temp); } catch { /* 作成前の失敗 */ }
      throw error;
    }
  }
  return { read: () => last, location, save };
}

module.exports = { lastWindow };
