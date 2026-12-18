import { detectCrlf, normalizeLf, sha256 } from "../src/core/text.ts";
import type { MdSaveBase } from "../src/host.ts";

export const MAX_BYTES = 16 * 1024 * 1024;
/** 主プロセスの decodeText と同じ順序。hash は改行を正規化する前に取る。 */
export function decodeText(bytes: Uint8Array): { text: string; encoding: string; bom: boolean } {
  if (bytes.byteLength > MAX_BYTES) throw new Error("16 MiB を超えるファイルは開けません");
  let encoding = "UTF-8";
  let skip = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) skip = 3;
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) { encoding = "UTF-16LE"; skip = 2; }
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) { encoding = "UTF-16BE"; skip = 2; }
  else {
    try { return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes), encoding, bom: false }; }
    catch { encoding = "Shift_JIS"; }
  }
  return { text: new TextDecoder(encoding, { ignoreBOM: true }).decode(bytes.subarray(skip)), encoding, bom: skip > 0 };
}

export async function readDocument(id: string, name: string, bytes: Uint8Array): Promise<AppDocument> {
  const decoded = decodeText(bytes);
  return { id, name, text: decoded.text, base: { sha256: await sha256(decoded.text), encoding: decoded.encoding, bom: decoded.bom, crlf: detectCrlf(decoded.text) } };
}

export async function utf8Output(text: string, base: MdSaveBase, confirm: () => Promise<boolean>) {
  if (base.encoding.toUpperCase() !== "UTF-8" && !await confirm()) return null;
  const stored = base.crlf ? normalizeLf(text).replace(/\n/g, "\r\n") : normalizeLf(text);
  const bom = base.encoding.toUpperCase() === "UTF-8" && base.bom;
  const bytes = new TextEncoder().encode((bom ? "\ufeff" : "") + stored);
  if (bytes.byteLength > MAX_BYTES) throw new Error("16 MiB を超える本文は保存できません");
  return { bytes, base: { ...base, encoding: "UTF-8", bom, sha256: await sha256(stored) } };
}
export interface AppDocument { id: string; name: string; text: string; base: MdSaveBase }
