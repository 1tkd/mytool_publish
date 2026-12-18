// 読み口と保存直前の照合は、画面の fileCodec.ts と同じ復号規則を使う。
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const MAX_BYTES = 16 * 1024 * 1024;
function decodeText(bytes) {
  let encoding = 'utf-8';
  let skip = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) skip = 3;
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) { encoding = 'utf-16le'; skip = 2; }
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) { encoding = 'utf-16be'; skip = 2; }
  else {
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
    catch { encoding = 'shift_jis'; }
  }
  return new TextDecoder(encoding, { ignoreBOM: true }).decode(bytes.subarray(skip));
}
const hash = (bytes) => createHash('sha256').update(decodeText(bytes), 'utf8').digest('hex');
function absolute(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')) throw new Error('絶対パスを指定してください');
  return path.normalize(value);
}
function validName(name) {
  return typeof name === 'string' && !!name && name !== '.' && name !== '..' && !/[<>:"/\\|?*\x00-\x1f]/.test(name)
    && !/[. ]$/.test(name) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
}
function byteArray(value) {
  if (!(value instanceof Uint8Array) || value.byteLength > MAX_BYTES) throw new Error('本文は 16 MiB までです');
  return value;
}
async function readFile(file) {
  const handle = await fs.open(absolute(file), 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('普通のファイルを 16 MiB まで読めます');
    const buffer = Buffer.alloc(Math.min(stat.size + 1, MAX_BYTES + 1));
    let total = 0;
    while (total < buffer.length) {
      const { bytesRead } = await handle.read(buffer, total, buffer.length - total, null);
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total > MAX_BYTES || total > stat.size) throw new Error('読み込み中にファイルの大きさが変わりました');
    return buffer.subarray(0, total);
  } finally { await handle.close(); }
}
const writes = new Map();
function writeText(file, value, expected) {
  file = absolute(file);
  const bytes = byteArray(value);
  if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected)) throw new Error('保存元の hash が必要です');
  const previous = writes.get(file) ?? Promise.resolve();
  const pending = previous.catch(() => {}).then(async () => {
    const matches = async () => { try { return hash(await readFile(file)) === expected; } catch { return false; } };
    if (!await matches()) return { ok: false, conflict: true };
    const temporary = path.join(path.dirname(file), `.~md-${randomUUID()}.tmp`);
    let output;
    try {
      output = await fs.open(temporary, 'wx');
      await output.writeFile(bytes); await output.sync(); await output.close(); output = null;
      if (!await matches()) return { ok: false, conflict: true };
      await fs.rename(temporary, file);
      return { ok: true };
    } finally {
      if (output) await output.close().catch(() => {});
      await fs.unlink(temporary).catch(() => {});
    }
  });
  writes.set(file, pending);
  void pending.finally(() => { if (writes.get(file) === pending) writes.delete(file); }).catch(() => {});
  return pending;
}
async function createFile(folder, name, value) {
  if (!validName(name)) throw new Error('名前に使えない文字があります');
  const bytes = byteArray(value);
  const file = path.join(absolute(folder), name);
  const output = await fs.open(file, 'wx');
  try { await output.writeFile(bytes); await output.sync(); }
  catch (error) { await output.close(); await fs.unlink(file).catch(() => {}); throw error; }
  await output.close(); return file;
}
module.exports = { MAX_BYTES, decodeText, hash, absolute, validName, readFile, writeText, createFile };
