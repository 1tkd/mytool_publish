import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

const notices = [];
const directory = (name, entries = []) => ({ kind: "directory", name, entries,
  async *values() { yield* this.entries; },
  async getFileHandle(name, options) {
    const found = this.entries.find((item) => item.name === name);
    if (found) return found;
    if (!options?.create) throw new DOMException("見つかりません", "NotFoundError");
    const created = file(name, ""); this.entries.push(created); return created;
  },
});
const file = (name, text) => ({ kind: "file", name, text,
  async getFile() { return new File([this.text], this.name); },
  async createWritable() { return { write: async (bytes) => { this.text = new TextDecoder().decode(bytes); }, close: async () => {}, abort: async () => {} }; },
});
const image = file("図.png", "画像");
const chapter = directory("章", [file("本文.md", "# 見出し\r\n"), file("変換.textile", "h1. 題")]);
const root = directory("資料", [chapter, file("別.md", "別の文書"), image]);
globalThis.window = { showDirectoryPicker: async () => root, showOpenFilePicker: async () => [chapter.entries[0]] };
const mermaid = new URL("../src/react/mermaid.tsx", import.meta.url).href;
const hook = registerHooks({ load(url, context, next) { return url === mermaid ? { format: "module", source: "export const inlineScriptsBlocked = () => true;", shortCircuit: true } : next(url, context); } });
const { browserHost, relativeParts } = await import("../app/browserHost.ts");
hook.deregister();

test("ブラウザの相対パスは文書の親から解き、根より外と符号化された区切りを断る", () => {
  assert.deepEqual(relativeParts("章/節", "../../図.png"), ["図.png"]);
  assert.deepEqual(relativeParts("章", "../別.md"), ["別.md"]);
  for (const value of ["../../x", "%2e%2e/%2e%2e/x", "%2Fx", "a%5Cb", "/x", "C:/x"]) assert.equal(relativeParts("章", value), null);
});

test("フォルダの handle でリンクと画像を解き、競合と新規の同名を断る", async () => {
  const host = browserHost({ open() {}, notify: (text) => notices.push(text), confirmUtf8: async () => true });
  await host.openFolderDialog();
  await host.list(""); await host.list("章");
  const doc = await host.read("章/本文.md"); host.setDocument(doc);
  assert.equal((await host.resolve("../別.md")).id, "別.md");
  assert.equal(await host.resolve("../../x.md"), null);
  const target = await host.resolve("../図.png");
  assert.match(host.imageUrl(target), /^blob:/);
  host.setDocument(doc); assert.equal(host.imageUrl(target), "data:,");
  const saved = await host.save("編集\n", doc.base);
  assert.equal(saved.ok, true); assert.equal(chapter.entries[0].text, "編集\r\n");
  assert.equal((await host.save("上書き", doc.base)).reason, "conflict");
  const created = await host.saveAs("新しい.md", "# 新規"); assert.equal(created.ok, true);
  assert.equal((await host.saveAs("新しい.md", "壊さない")).ok, false);
  assert.equal(await host.suggestName("新しい.md"), "新しい (2).md");
  assert.equal((await host.openFileDialog()).name, "本文.md");
  host.setDocument(doc); assert.equal(await host.resolve("../図.png"), null);
  assert.ok(notices.includes("フォルダを開くと相対のリンクと画像をたどれます"));
  host.dispose();
});
