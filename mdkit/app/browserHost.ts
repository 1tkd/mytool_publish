import type { MdSaveBase, MdSaveResult } from "../src/host.ts";
import { availableName, validName } from "../src/core/names.ts";
import { inlineScriptsBlocked } from "../src/react/mermaid.tsx";
import { MAX_BYTES, readDocument, utf8Output, type AppDocument } from "./fileCodec.ts";
import { imageName, target, type AppEvents, type AppHost, type TreeEntry } from "./types.ts";

// File System Access API が無いブラウザでも型と束を共用する。
interface FileHandle {
  kind: "file"; name: string; getFile(): Promise<File>;
  createWritable(): Promise<{ write(bytes: Uint8Array): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>;
}
interface DirHandle {
  kind: "directory"; name: string;
  values(): AsyncIterable<FileHandle | DirHandle>;
  getDirectoryHandle(name: string): Promise<DirHandle>;
  getFileHandle(name: string, options?: { create: boolean }): Promise<FileHandle>;
}
interface PickerWindow {
  showDirectoryPicker?: (options?: { mode: string }) => Promise<DirHandle>;
  showOpenFilePicker?: (options: object) => Promise<FileHandle[]>;
}
const pickers = window as unknown as PickerWindow;

function inputFiles(folder: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    if (folder) { input.setAttribute("webkitdirectory", ""); input.multiple = true; }
    else input.accept = ".md,.markdown,.txt,.textile,.diff,.patch";
    input.hidden = true;
    input.onchange = () => { const files = Array.from(input.files ?? []); input.remove(); resolve(files); };
    input.addEventListener("cancel", () => { input.remove(); resolve([]); }, { once: true });
    document.body.append(input); input.click();
  });
}
function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "text/markdown;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** 根から外へ出ず、文書のフォルダから相対パスをたどる。 */
export function relativeParts(folder: string, rel: string): string[] | null {
  if (/^[\\/]|^[a-z][\w+.-]*:/i.test(rel)) return null;
  const parts = folder.split("/").filter(Boolean);
  for (const raw of rel.split("/")) {
    let part: string;
    try { part = decodeURIComponent(raw); } catch { return null; }
    if (part === "" || part === ".") continue;
    if (part === "..") { if (!parts.length) return null; parts.pop(); }
    else { if (/[\\/\u0000]/.test(part)) return null; parts.push(part); }
  }
  return parts;
}

export function browserHost(events: AppEvents): AppHost {
  const dirs = new Map<string, DirHandle>();
  const handles = new Map<string, FileHandle>();
  const files = new Map<string, File>();
  const importedDirs = new Set<string>();
  const images = new Map<string, string>();
  let doc: AppDocument | null = null;
  let generation = 0;
  let fallback = !pickers.showDirectoryPicker || !pickers.showOpenFilePicker;
  let pendingSave = false;
  const parent = (id: string) => id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : "";
  const resetImages = () => { generation++; for (const url of images.values()) URL.revokeObjectURL(url); images.clear(); };
  const reset = () => { resetImages(); dirs.clear(); handles.clear(); files.clear(); importedDirs.clear(); host.root = null; host.creationFolder = null; };
  const getFile = async (id: string) => {
    const file = handles.has(id) ? await handles.get(id)!.getFile() : files.get(id);
    if (!file) throw new Error("ファイルを見つけられません");
    if (file.size > MAX_BYTES) throw new Error("16 MiB を超えるファイルは開けません");
    return file;
  };
  const importFiles = (picked: File[], folder: boolean) => {
    reset(); fallback = true;
    for (const file of picked) {
      const id = folder ? file.webkitRelativePath.split("/").slice(1).join("/") : file.name;
      if (!id) continue;
      files.set(id, file);
      let at = parent(id);
      while (at) { importedDirs.add(at); at = parent(at); }
    }
    if (folder) { host.root = { id: "", name: picked[0]?.webkitRelativePath.split("/")[0] ?? "フォルダ", kind: "folder" }; host.creationFolder = ""; importedDirs.add(""); }
    events.notify("ブラウザのファイル API を使えないため、読み込みとダウンロードで使います");
  };
  const create = async (folder: string, name: string, text: string): Promise<AppDocument> => {
    if (!validName(name)) throw new Error("使えるファイル名を入力してください");
    const listing = await host.list(folder);
    if (listing.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) throw new Error("同じ名前があります。別の名前にしてください");
    const id = folder ? `${folder}/${name}` : name;
    const bytes = new TextEncoder().encode(text);
    if (fallback) { download(name, bytes); files.set(id, new File([bytes], name)); }
    else {
      const dir = dirs.get(folder);
      if (!dir) throw new Error("フォルダを開いてください");
      try { await dir.getFileHandle(name); throw new Error("同じ名前があります。別の名前にしてください"); }
      catch (error) { if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error; }
      // この API には排他的作成が無い。再照合の直後に作り、既存を見つけた場合は書かない。
      const handle = await dir.getFileHandle(name, { create: true });
      if ((await handle.getFile()).size !== 0) throw new Error("同じ名前が作られたため保存を止めました");
      const writable = await handle.createWritable();
      try { await writable.write(bytes); await writable.close(); } catch (error) { await writable.abort().catch(() => {}); throw error; }
      handles.set(id, handle);
    }
    return readDocument(id, name, bytes);
  };
  const host: AppHost = {
    native: false, get fallback() { return fallback; }, root: null, creationFolder: null,
    diagrams: inlineScriptsBlocked(), notify: events.notify, open: events.open,
    async openExternal(url) { if (!/^https?:\/\//i.test(url)) throw new Error("http / https だけ開けます"); window.open(url, "_blank", "noopener,noreferrer"); },
    async openFileDialog() {
      if (!fallback && pickers.showOpenFilePicker) {
        try {
          const [handle] = await pickers.showOpenFilePicker({ multiple: false, types: [{ description: "文書", accept: { "text/plain": [".md", ".markdown", ".txt", ".textile", ".diff", ".patch"] } }] });
          if (!handle) return null;
          reset(); handles.set(handle.name, handle);
          events.notify("フォルダを開くと相対のリンクと画像をたどれます");
          return host.read(handle.name);
        } catch (error) { if (error instanceof DOMException && error.name === "AbortError") return null; }
      }
      const picked = await inputFiles(false);
      if (!picked.length) return null;
      importFiles(picked, false);
      return host.read(picked[0].name);
    },
    async openFolderDialog() {
      if (!fallback && pickers.showDirectoryPicker) {
        try {
          const dir = await pickers.showDirectoryPicker({ mode: "readwrite" });
          reset(); dirs.set("", dir); host.root = { id: "", name: dir.name, kind: "folder" }; host.creationFolder = "";
          return true;
        } catch (error) { if (error instanceof DOMException && error.name === "AbortError") return false; }
      }
      const picked = await inputFiles(true);
      if (!picked.length) return false;
      importFiles(picked, true); return true;
    },
    async list(folder) {
      if (fallback) {
        const entries: TreeEntry[] = [];
        for (const id of importedDirs) if (id !== folder && parent(id) === folder) entries.push({ id, name: id.split("/").at(-1)!, kind: "folder" });
        for (const [id, file] of files) if (parent(id) === folder) entries.push({ id, name: file.name, kind: "file" });
        return entries;
      }
      const dir = dirs.get(folder);
      if (!dir) return [];
      const entries: TreeEntry[] = [];
      for await (const handle of dir.values()) {
        const id = folder ? `${folder}/${handle.name}` : handle.name;
        if (handle.kind === "directory") dirs.set(id, handle); else handles.set(id, handle);
        entries.push({ id, name: handle.name, kind: handle.kind === "directory" ? "folder" : "file" });
      }
      return entries;
    },
    async read(id) { const file = await getFile(id); return readDocument(id, file.name, new Uint8Array(await file.arrayBuffer())); },
    watch(id, changed) {
      const handle = handles.get(id);
      if (!handle) return () => {};
      let stamp: string | null = null;
      const look = () => void handle.getFile().then((file) => { const now = `${file.lastModified}:${file.size}`; if (stamp !== null && stamp !== now) changed(); stamp = now; }, () => {});
      look();
      const timer = setInterval(look, 2000);
      return () => clearInterval(timer);
    },
    setDocument(next) { resetImages(); doc = next; },
    async resolve(rel) {
      const source = doc;
      const stamp = generation;
      if (!source || !host.root) { events.notify("フォルダを開くと相対のリンクと画像をたどれます"); return null; }
      const parts = relativeParts(parent(source.id), rel);
      if (!parts) return null;
      let folder = "";
      let found: TreeEntry = host.root;
      for (const part of parts) {
        const entries = await host.list(folder);
        const exact = entries.find((entry) => entry.name === part);
        const loose = entries.filter((entry) => entry.name.toLowerCase() === part.toLowerCase());
        const entry = exact ?? (loose.length === 1 ? loose[0] : null);
        if (!entry) return null;
        found = entry; folder = entry.id;
      }
      if (found.kind === "file" && imageName(found.name) && !images.has(found.id)) {
        const file = await getFile(found.id);
        if (stamp !== generation) return null;
        if (!images.has(found.id)) images.set(found.id, URL.createObjectURL(file));
      }
      return stamp === generation ? target(found) : null;
    },
    imageUrl: (item) => images.get(item.id) ?? "data:,",
    async save(text: string, base: MdSaveBase): Promise<MdSaveResult> {
      if (!doc || pendingSave) return { ok: false, reason: "failed", message: "保存処理を待ってください" };
      const source = doc; pendingSave = true;
      try {
        const output = await utf8Output(text, base, events.confirmUtf8);
        if (!output) return { ok: false, reason: "failed", message: "保存を取りやめました" };
        if (fallback) { download(source.name, output.bytes); files.set(source.id, new File([output.bytes], source.name)); }
        else {
          const current = await host.read(source.id);
          if (current.base.sha256 !== base.sha256) return { ok: false, reason: "conflict", message: "読んだ後でファイルが変わりました" };
          const writable = await handles.get(source.id)!.createWritable();
          try { await writable.write(output.bytes); await writable.close(); } catch (error) { await writable.abort().catch(() => {}); throw error; }
        }
        return { ok: true, base: output.base };
      } catch { return { ok: false, reason: "failed", message: "保存できませんでした。権限とファイルの状態を確認してください" }; }
      finally { pendingSave = false; }
    },
    async saveAs(name, text) {
      try {
        const created = await create(doc ? parent(doc.id) : host.creationFolder ?? "", name, text);
        return { ok: true, base: created.base, target: { type: "file", id: created.id, name, markdown: true } };
      } catch (error) { return { ok: false, reason: "failed", message: error instanceof Error ? error.message : "保存できませんでした" }; }
    },
    async suggestName(name) { return availableName(name, (await host.list(doc ? parent(doc.id) : host.creationFolder ?? "")).map((entry) => entry.name)); },
    async newDocument(name) { return create(host.creationFolder ?? "", name, ""); },
    dispose: resetImages,
  };
  return host;
}
