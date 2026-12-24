import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { MdTarget } from "../src/host.ts";
import { MdWorkspace, type MdMode } from "../src/react/MdWorkspace.tsx";
import { TextileView } from "../src/react/TextileView.tsx";
import { draftCount } from "../src/react/drafts.ts";
import { copyText } from "../src/react/clipboard.ts";
import { validName } from "../src/core/names.ts";
import { browserHost } from "./browserHost.ts";
import { electronHost } from "./electronHost.ts";
import type { AppDocument } from "./fileCodec.ts";
import { documentName, target, type TreeEntry } from "./types.ts";
import { parentPath } from "./nativePath.ts";
import { usePref, useTextPref } from "../src/react/prefs.ts";
import { useZoomInput } from "../src/react/zoomInput.ts";
import { applyTheme } from "./themes.ts";
import { Settings } from "./Settings.tsx";
import "./app.css";

function Modal({ children, label, cancel, side }: { children: ReactNode; label: string; cancel(): void; side?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const previous = document.activeElement;
    ref.current?.showModal();
    return () => { ref.current?.close(); if (previous instanceof HTMLElement) previous.focus({ preventScroll: true }); };
  }, []);
  return <dialog ref={ref} className={side ? "mdk-app-dialog mdk-app-side" : "mdk-app-dialog"} aria-label={label} onCancel={(event) => { event.preventDefault(); cancel(); }}>{children}</dialog>;
}

export function App() {
  const [doc, setDoc] = useState<AppDocument | null>(null);
  const [mode, setMode] = useState<MdMode>("view");
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<{ text: string; url?: string } | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [nameError, setNameError] = useState("");
  const [creating, setCreating] = useState(false);
  const [utf8, setUtf8] = useState<((accepted: boolean) => void) | null>(null);
  const [tree, setTree] = useState(new Map<string, TreeEntry[]>());
  const [expanded, setExpanded] = useState(new Set<string>());
  const [selected, setSelected] = useState<string | null>(null);
  const [width, setWidth] = useState(250);
  const [scope, setScope] = useState(0);
  const [back, setBack] = useState<{ id: string; scroll: number }[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  const article = useRef<HTMLElement>(null);
  const pending = useRef<{ hash?: string | null; scroll?: number } | null>(null);
  const live = useRef(doc); live.current = doc;
  const request = useRef(0);
  const initialFile = useRef<Promise<string | null> | null>(null);
  const navigate = useRef<(item: MdTarget, hash: string | null) => void>(() => {});
  const [host] = useState(() => {
    const events = {
      open: (item: MdTarget, hash: string | null) => navigate.current(item, hash),
      notify: (text: string, url?: string) => setNotice({ text, url }),
      confirmUtf8: () => new Promise<boolean>((resolve) => setUtf8(() => resolve)),
    };
    return window.mdkitNative ? electronHost(window.mdkitNative, events) : browserHost(events);
  });
  const [settings, setSettings] = useState(false);
  const theme = useTextPref("theme");
  const [zoom] = usePref("zoom");
  // ブラウザは Ctrl+ホイールの拡大を自分で持つので、exe のときだけ受ける。
  useZoomInput(null, host.native ? "zoom" : null);
  useLayoutEffect(() => { window.mdkitNative?.setZoom(zoom / 100); }, [zoom]);
  useLayoutEffect(() => {
    applyTheme();
    const media = matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", applyTheme);
    return () => media.removeEventListener("change", applyTheme);
  }, [theme]);
  const onDirty = useCallback((value: boolean) => setDirty(value), []);
  const onHash = useCallback((hash: string): boolean => {
    if (!article.current || !scroller.current) return false;
    for (const id of [`user-content-${hash}`, `user-content-${hash.toLowerCase()}`, hash]) {
      const heading = article.current.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
      if (heading) { scroller.current.scrollTop += heading.getBoundingClientRect().top - scroller.current.getBoundingClientRect().top - 8; return true; }
    }
    return false;
  }, []);
  const loadTree = async (folder: string) => {
    const entries = (await host.list(folder)).filter((entry) => entry.kind === "folder" || documentName(entry.name))
      .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "folder" ? -1 : 1) || a.name.localeCompare(b.name, "ja", { numeric: true }));
    setTree((current) => new Map(current).set(folder, entries));
    return entries;
  };
  const refreshTree = async () => {
    setTree(new Map());
    if (host.root) { setExpanded(new Set([host.root.id])); await loadTree(host.root.id); }
    else setExpanded(new Set());
  };
  const install = (loaded: AppDocument) => {
    host.setDocument(loaded); live.current = loaded; setDoc(loaded); setDirty(false); setSelected(loaded.id);
  };
  const revealFolder = async (folder: string) => {
    const root = host.root;
    if (!root) return;
    const parents = [folder];
    let current = folder;
    while (current !== root.id) {
      const parent = host.native ? parentPath(current) : current.includes("/") ? current.slice(0, current.lastIndexOf("/")) : "";
      if (parent === current || parents.includes(parent)) break;
      parents.push(parent); current = parent;
    }
    if (!parents.includes(root.id)) { host.root = { id: folder, name: folder, kind: "folder" }; parents.splice(0, parents.length, folder); }
    for (const parent of parents.reverse()) await loadTree(parent);
    setExpanded((value) => new Set([...value, ...parents]));
    host.creationFolder = folder; setSelected(folder);
  };
  const open = async (item: MdTarget, hash: string | null, remember = true, scroll = 0) => {
    const ticket = ++request.current;
    try {
      if (item.type === "folder") { await revealFolder(item.id); return; }
      if (!item.markdown) { setNotice({ text: "この欄では md と Textile だけを開けます" }); return; }
      if (item.id === live.current?.id) { if (hash && !onHash(hash)) setNotice({ text: `この文書に「${hash}」は見つかりません` }); return; }
      const loaded = await host.read(item.id);
      if (ticket !== request.current) return;
      const previous = live.current ? { id: live.current.id, scroll: scroller.current?.scrollTop ?? 0 } : null;
      if (remember && previous) setBack((value) => [...value, previous].slice(-50));
      pending.current = { hash, scroll: hash ? undefined : scroll };
      install(loaded);
      const folder = host.native ? parentPath(loaded.id) : loaded.id.includes("/") ? loaded.id.slice(0, loaded.id.lastIndexOf("/")) : "";
      if (host.root) await revealFolder(folder);
      setSelected(loaded.id);
    } catch { setNotice({ text: "ファイルやフォルダを開けません。権限と大きさ（16 MiB まで）を確認してください" }); }
  };
  navigate.current = (item, hash) => void open(item, hash);
  useLayoutEffect(() => {
    const move = pending.current;
    if (!doc || !move) return;
    pending.current = null;
    if (move.hash) onHash(move.hash);
    else if (scroller.current) scroller.current.scrollTop = move.scroll ?? 0;
  }, [doc, onHash]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => { if (draftCount()) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", beforeUnload);
    const api = window.mdkitNative;
    let active = true;
    if (api && !initialFile.current) initialFile.current = api.initialFile();
    void initialFile.current?.then((path) => { if (path && active) navigate.current({ type: "file", id: path, name: path, markdown: true }, null); });
    const remove = api?.onOpenFile((path) => navigate.current({ type: "file", id: path, name: path, markdown: true }, null));
    return () => { active = false; window.removeEventListener("beforeunload", beforeUnload); remove?.(); host.dispose(); };
  }, [host]);
  const pick = async (folder: boolean) => {
    try {
      if (folder) {
        if (!await host.openFolderDialog()) return;
        ++request.current; host.dispose(); setScope((value) => value + 1); setBack([]); live.current = null; setDoc(null); setDirty(false);
        await refreshTree();
      } else {
        const loaded = await host.openFileDialog();
        if (!loaded) return;
        ++request.current; setScope((value) => value + 1); setBack([]); pending.current = { scroll: 0 }; install(loaded); await refreshTree();
      }
    } catch { setNotice({ text: "開けませんでした。ファイルとブラウザの権限を確認してください" }); }
  };
  const drawTree = (entry: TreeEntry, depth: number): ReactNode => <div key={entry.id} role="treeitem" aria-expanded={entry.kind === "folder" ? expanded.has(entry.id) : undefined} aria-selected={selected === entry.id}>
    <button type="button" className="mdk-tree-entry" style={{ paddingLeft: `${depth * 16 + 8}px` }} aria-current={selected === entry.id ? "true" : undefined}
      onClick={() => {
        if (entry.kind === "file") { setBack([]); void open(target(entry), null, false); return; }
        host.creationFolder = entry.id; setSelected(entry.id);
        if (expanded.has(entry.id)) setExpanded((value) => { const next = new Set(value); next.delete(entry.id); return next; });
        else void loadTree(entry.id).then(() => setExpanded((value) => new Set(value).add(entry.id)), () => setNotice({ text: "フォルダを読めませんでした" }));
      }}><span aria-hidden>{entry.kind === "folder" ? expanded.has(entry.id) ? "▾" : "▸" : "·"}</span> {entry.name}</button>
    {entry.kind === "folder" && expanded.has(entry.id) && <div role="group">{(tree.get(entry.id) ?? []).map((child) => drawTree(child, depth + 1))}</div>}
  </div>;
  const textile = doc !== null && /\.textile$/i.test(doc.name);
  return <div className="mdk-app">
    <header className="mdk-app-bar">
      <button type="button" onClick={() => void pick(true)}>フォルダを開く</button><button type="button" onClick={() => void pick(false)}>ファイルを開く</button>
      <button type="button" disabled={!host.fallback && host.creationFolder === null} onClick={() => { setName("新しい文書.md"); setNameError(""); }}>新しい md</button>
      {back.length > 0 && <button type="button" onClick={() => {
        const previous = back.at(-1)!; setBack((value) => value.slice(0, -1));
        void open({ type: "file", id: previous.id, name: previous.id, markdown: true }, null, false, previous.scroll);
      }}>戻る</button>}
      <strong className="mdk-app-filename" title={doc?.id}>{doc?.name ?? "mdkit"}{dirty ? " ●未保存" : ""}</strong>
      {doc && !textile && <div role="group" aria-label="表示のしかた">{([["view", "表示"], ["split", "並べて"], ["rich", "直接編集"], ["source", "ソース"]] as [MdMode, string][]).map(([value, label]) =>
        <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}>{label}</button>)}</div>}
      <button type="button" onClick={() => setSettings(true)}>設定</button>
    </header>
    {settings && <Modal label="設定" side cancel={() => setSettings(false)}><Settings native={host.native} onClose={() => setSettings(false)} /></Modal>}
    {host.fallback && <div className="mdk-app-notice">ブラウザのファイル API を使えません。元のファイルは読むだけで、保存は同じ名前のダウンロードになります。</div>}
    {notice && <div className="mdk-app-notice" role="status"><span>{notice.text}</span>{notice.url && <><input aria-label="リンクの URL" readOnly value={notice.url} onFocus={(e) => e.currentTarget.select()} /><button type="button" onClick={() => void copyText(notice.url!).catch(() => {})}>コピー</button></>}<button type="button" onClick={() => setNotice(null)}>閉じる</button></div>}
    <div className="mdk-app-body" style={{ gridTemplateColumns: `${width}px 6px minmax(0,1fr)` }}>
      <nav className="mdk-app-tree" aria-label="文書のフォルダ"><div role="tree">{host.root ? drawTree(host.root, 0) : <p>フォルダを開くと、文書の木と相対のリンクを使えます。</p>}</div></nav>
      <div className="mdk-divider" role="separator" aria-label="フォルダの木の幅" aria-orientation="vertical" aria-valuemin={160} aria-valuemax={520} aria-valuenow={width} tabIndex={0}
        onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); setWidth((value) => Math.max(160, Math.min(520, value + (e.key === "ArrowLeft" ? -20 : 20)))); } }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }}
        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(Math.max(160, Math.min(520, e.clientX))); }}
        onPointerUp={(e) => e.currentTarget.releasePointerCapture(e.pointerId)} />
      <main className="mdk-app-main">{doc ? textile
        ? <TextileView key={`${scope}:${doc.id}`} id={`app:${scope}:${doc.id}`} name={doc.name} text={doc.text} host={host} onHash={onHash} scrollerRef={scroller} articleRef={article} />
        : <MdWorkspace key={`${scope}:${doc.id}`} id={`app:${scope}:${doc.id}`} text={doc.text} base={doc.base} host={host} mode={mode} onModeChange={setMode}
          onDirtyChange={onDirty} onHash={onHash} scrollerRef={scroller} articleRef={article} onReload={async () => { const loaded = await host.read(doc.id); setDoc(loaded); return loaded; }} />
        : <div className="mdk-app-empty"><h1>mdkit</h1><p>Markdown と Textile の文書を開いて読み、Markdown を編集できます。</p><p>左上の「フォルダを開く」から始めてください。</p></div>}</main>
    </div>
    {name !== null && <Modal label="新しい md" cancel={() => setName(null)}><form onSubmit={async (event) => {
      event.preventDefault();
      if (creating) return;
      if (!validName(name) || !/\.md$/i.test(name)) { setNameError("使える名前を .md 付きで入力してください"); return; }
      setCreating(true);
      try { const loaded = await host.newDocument(name); install(loaded); setName(null); setMode("source"); if (host.root) await loadTree(host.creationFolder ?? host.root.id); }
      catch { setNameError("作れませんでした。同じ名前とフォルダの権限を確認してください"); }
      finally { setCreating(false); }
    }}><h2>新しい md</h2><label>名前 <input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label><p role="status">{nameError}</p><div className="mdk-dialog-actions"><button type="button" onClick={() => setName(null)}>戻る</button><button disabled={creating}>作る</button></div></form></Modal>}
    {utf8 && <Modal label="保存の符号化" cancel={() => { utf8(false); setUtf8(null); }}><p>この文書は UTF-8 以外で書かれています。UTF-8 で保存し直しますか。</p>
      <div className="mdk-dialog-actions"><button type="button" onClick={() => { utf8(false); setUtf8(null); }}>戻る</button><button autoFocus type="button" onClick={() => { utf8(true); setUtf8(null); }}>UTF-8 で保存し直す</button></div></Modal>}
  </div>;
}
