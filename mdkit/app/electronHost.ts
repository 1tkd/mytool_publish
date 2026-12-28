import type { MdSaveResult } from "../src/host.ts";
import { availableName, validName } from "../src/core/names.ts";
import { inlineScriptsBlocked } from "../src/react/mermaid.tsx";
import { readDocument, utf8Output, type AppDocument } from "./fileCodec.ts";
import { joinPath, parentPath, pathParts, relativePath } from "./nativePath.ts";
import type { MdkitNative } from "./native.d.ts";
import { imageName, target, type AppEvents, type AppHost, type TreeEntry } from "./types.ts";

export function electronHost(api: MdkitNative, events: AppEvents): AppHost {
  let doc: AppDocument | null = null;
  let generation = 0;
  let pendingSave = false;
  const images = new Map<string, string>();
  const basename = (path: string) => pathParts(path).parts.at(-1) ?? path;
  const folderRoot = (folder: string) => { host.root = { id: folder, name: basename(folder), kind: "folder" }; host.creationFolder = folder; };
  const create = async (folder: string | null, name: string, text: string) => {
    if (!folder) throw new Error("先にフォルダを開いてください");
    if (!validName(name)) throw new Error("使えるファイル名を入力してください");
    const bytes = new TextEncoder().encode(text);
    const path = await api.createFile(folder, name, bytes);
    return readDocument(path, name, bytes);
  };
  const host: AppHost = {
    native: true, fallback: false, root: null, creationFolder: null,
    diagrams: inlineScriptsBlocked(), notify: events.notify, open: events.open, paste: () => api.paste(),
    async openExternal(url) { if (!/^https?:\/\//i.test(url)) throw new Error("http / https だけ開けます"); await api.openExternal(url); },
    async openFileDialog() { const path = await api.openFileDialog(); if (!path) return null; const loaded = await host.read(path); folderRoot(parentPath(path)); return loaded; },
    async openFolderDialog() { const folder = await api.openFolderDialog(); if (!folder) return false; folderRoot(folder); return true; },
    async openFolder(path, current) { await api.listDir(path); if (!current || current()) folderRoot(path); },
    async list(folder): Promise<TreeEntry[]> { return (await api.listDir(folder)).map((entry) => ({ ...entry, id: joinPath(folder, entry.name) })); },
    async read(path) { const loaded = await readDocument(path, basename(path), new Uint8Array(await api.readFile(path))); if (!host.root) folderRoot(parentPath(path)); return loaded; },
    watch(path, changed) {
      const stop = api.onFileChanged((file) => { if (file === path) changed(); });
      void api.watchFile(path).catch(() => {});
      return () => { stop(); void api.watchFile(null).catch(() => {}); };
    },
    openWindow: (path) => api.openWindow(path),
    async openLinkedWindow(path, hash) {
      if (!doc) throw new Error("文書が開かれていません");
      if (path === null) return api.openWindow(doc.id, hash);
      const linked = await host.resolve(path);
      if (linked?.type !== "file" || !linked.markdown) throw new Error("文書が見つかりません");
      return api.openWindow(linked.id, hash);
    },
    async revealDocument() { if (doc) await api.revealFile(doc.id); },
    setDocument(next) { generation++; doc = next; images.clear(); void api.allowImage(null); },
    async resolve(rel) {
      if (!doc) return null;
      const stamp = generation;
      const path = relativePath(parentPath(doc.id), rel);
      if (!path) return null;
      // 一覧で実在と種類を確かめる。根の外の ../ も普通のエディタと同じように解く。
      let entry: TreeEntry | undefined;
      if (parentPath(path) === path) entry = { id: path, name: path, kind: "folder" };
      else entry = (await host.list(parentPath(path))).find((item) => item.id.toLowerCase() === path.toLowerCase());
      if (!entry) return null;
      if (entry.kind === "file" && imageName(entry.name) && !images.has(entry.id)) {
        if (stamp !== generation) return null;
        const url = await api.allowImage(entry.id);
        if (stamp !== generation) return null;
        images.set(entry.id, url);
      }
      return stamp === generation ? target(entry) : null;
    },
    imageUrl: (entry) => images.get(entry.id) ?? "data:,",
    async save(text, base): Promise<MdSaveResult> {
      if (!doc || pendingSave) return { ok: false, reason: "failed", message: "保存処理を待ってください" };
      const path = doc.id; pendingSave = true;
      try {
        const output = await utf8Output(text, base, events.confirmUtf8);
        if (!output) return { ok: false, reason: "failed", message: "保存を取りやめました" };
        const saved = await api.writeText(path, output.bytes, base.sha256);
        if (!saved.ok) return { ok: false, reason: saved.conflict ? "conflict" : "failed", message: "読んだ後でファイルが変わりました。読み直してください" };
        return { ok: true, base: output.base };
      } catch { return { ok: false, reason: "failed", message: "保存できませんでした。権限と使用中の状態を確認してください" }; }
      finally { pendingSave = false; }
    },
    async saveAs(name, text) {
      try { const created = await create(doc ? parentPath(doc.id) : host.creationFolder, name, text); return { ok: true, base: created.base, target: { type: "file", id: created.id, name, markdown: true } }; }
      catch { return { ok: false, reason: "failed", message: "保存できませんでした。同じ名前と保存先の権限を確認してください" }; }
    },
    async suggestName(name) { const folder = doc ? parentPath(doc.id) : host.creationFolder; return availableName(name, folder ? (await host.list(folder)).map((entry) => entry.name) : []); },
    async newDocument(name) { return create(host.creationFolder, name, ""); },
    dispose() { generation++; doc = null; images.clear(); void api.allowImage(null); },
  };
  return host;
}
