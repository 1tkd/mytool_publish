import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, writeFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeText, readDocument, utf8Output, MAX_BYTES } from "../app/fileCodec.ts";
import { parentPath, relativePath } from "../app/nativePath.ts";
import { availableName, validName } from "../src/core/names.ts";
import native from "../electron/files.cjs";

test("画面と主プロセスは BOM・UTF-8・Shift_JIS を同じ本文に復号して照合する", async () => {
  const samples = [
    new TextEncoder().encode("日本語\r\n"),
    Uint8Array.from([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("日本語\n")]),
    Uint8Array.from([0xff, 0xfe, 0xe5, 0x65, 0x2c, 0x67, 0x9e, 0x8a, 13, 0, 10, 0]),
    Uint8Array.from([0xfe, 0xff, 0x65, 0xe5, 0x67, 0x2c, 0x8a, 0x9e]),
    Uint8Array.from([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea]),
    Uint8Array.from([0xff, 0xfe, 0xff, 0xfe, 0x41, 0]),
  ];
  for (const bytes of samples) {
    const decoded = decodeText(bytes);
    assert.equal(decoded.text, native.decodeText(bytes));
    assert.equal((await readDocument("a", "a.md", bytes)).base.sha256, native.hash(bytes));
  }
  assert.equal(decodeText(samples[4]).encoding, "Shift_JIS");
  assert.throws(() => decodeText(new Uint8Array(MAX_BYTES + 1)), /16 MiB/);
});

test("UTF-8 以外は確認後だけ書き直し、CRLF と UTF-8 の BOM は保つ", async () => {
  const doc = await readDocument("a", "a.md", Uint8Array.from([0xff, 0xfe, 0x41, 0, 13, 0, 10, 0]));
  assert.equal(await utf8Output("次\n", doc.base, async () => false), null);
  const output = await utf8Output("次\n", doc.base, async () => true);
  assert.equal(new TextDecoder().decode(output.bytes), "次\r\n");
  assert.equal(output.base.encoding, "UTF-8"); assert.equal(output.base.bom, false);
  const bom = await utf8Output("本文\n", { ...doc.base, encoding: "UTF-8" }, async () => { throw new Error("確認は不要"); });
  assert.deepEqual([...bom.bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
});

test("Electron の相対パスは親へたどり、ドライブと UNC の根を残す", () => {
  assert.equal(parentPath("C:\\資料\\a.md"), "C:\\資料");
  assert.equal(relativePath("C:\\資料\\章", "../../other/a%20b.md"), "C:\\other\\a b.md");
  assert.equal(relativePath("\\\\server\\share\\章", "../../img.png"), "\\\\server\\share\\img.png");
  for (const value of ["/root/a", "C:/a", "%2Fetc", "a%5Cb", "file:///a"]) assert.equal(relativePath("C:\\a", value), null);
});

test("空き名は大文字小文字を同一視し、Windows の予約名・区切り・末尾を断る", () => {
  assert.equal(availableName("資料.md", ["資料.MD", "資料 (2).md"]), "資料 (3).md");
  for (const value of ["", "..", "CON.md", "nul", "lpt1.md", "a/b.md", "a\\b.md", "a.", "a "]) { assert.equal(validName(value), false); assert.equal(native.validName(value), false); }
  assert.ok(validName("資料 (2).md"));
});

test("Electron は排他的に作成し、同じ hash の同時保存は一件だけ通す", async () => {
  const folder = await mkdtemp(join(tmpdir(), "mdkit-native-"));
  try {
    const bytes = new TextEncoder().encode("本文\r\n");
    const file = await native.createFile(folder, "資料.md", bytes);
    await assert.rejects(native.createFile(folder, "資料.md", bytes), (error) => error.code === "EEXIST");
    for (const name of ["../bad.md", "nul.md", "a."]) await assert.rejects(native.createFile(folder, name, bytes));
    const base = native.hash(bytes);
    const results = await Promise.all([native.writeText(file, new TextEncoder().encode("一"), base), native.writeText(file, new TextEncoder().encode("二"), base)]);
    assert.equal(results.filter((result) => result.ok).length, 1);
    assert.equal(results.filter((result) => result.conflict).length, 1);
    const current = await readFile(file);
    await writeFile(file, "外の変更");
    assert.equal((await native.writeText(file, current, native.hash(current))).conflict, true);
    assert.equal(await readFile(file, "utf8"), "外の変更");
    assert.deepEqual(await readdir(folder), ["資料.md"]);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
