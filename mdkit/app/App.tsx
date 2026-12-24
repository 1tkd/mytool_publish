import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import type { MdTarget } from "../src/host.ts";
import { MdWorkspace, modeOfKey, showsChanges, toggleChanges, type MdMode, type MdWorkspaceHandle } from "../src/react/MdWorkspace.tsx";
import { TextileView } from "../src/react/TextileView.tsx";
import { draftCount } from "../src/react/drafts.ts";
import { copyText } from "../src/react/clipboard.ts";
import { validName } from "../src/core/names.ts";
import { browserHost } from "./browserHost.ts";
import { electronHost } from "./electronHost.ts";
import type { AppDocument } from "./fileCodec.ts";
import { diffName, documentName, target, type TreeEntry } from "./types.ts";
import { parentPath, pathParts } from "./nativePath.ts";
import { readPref, usePref, useTextPref, writePref } from "../src/react/prefs.ts";
import { useZoomInput } from "../src/react/zoomInput.ts";
import { applyTheme } from "./themes.ts";
import { addRecent, clearRecent, dropRecent, readRecent, type Recent } from "./recent.ts";
import { commentLabels, commentModeOf } from "../src/react/comments.ts";
import { noTrail, step, stepOfButton, stepOfKey, visit, type Spot, type Trail } from "./history.ts";
import { MenuBar, type BarMenu } from "./MenuBar.tsx";
import { ViewPanel, modeLabels } from "./ViewPanel.tsx";
import { DiffFile } from "./DiffFile.tsx";
import { Settings } from "./Settings.tsx";
import { ContextMenu, type MenuState } from "../src/react/ContextMenu.tsx";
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
  const [trail, setTrail] = useState<Trail>(noTrail);
  const scroller = useRef<HTMLDivElement>(null);
  const article = useRef<HTMLElement>(null);
  const pending = useRef<{ hash?: string | null; line?: number } | null>(null);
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
  const [treeMenu, setTreeMenu] = useState<MenuState | null>(null);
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
  const onHash = useCallback((hash: string): boolean => {
    if (!article.current || !scroller.current) return false;
    for (const id of [`user-content-${hash}`, `user-content-${hash.toLowerCase()}`, hash]) {
      const heading = article.current.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
      if (heading) { scroller.current.scrollTop += heading.getBoundingClientRect().top - scroller.current.getBoundingClientRect().top - 8; return true; }
    }
    return false;
  }, []);
  const here = (): Spot | null => live.current && { id: live.current.id, line: workspace.current?.position() ?? 1 };
  const leave = (from: Spot | null) => { if (from) setTrail((old) => visit(old, from)); };
  /** 同じ文書の中のリンク。飛ぶ前の位置へ戻れるようにする。 */
  const jump = (hash: string): boolean => {
    const from = here();
    if (!onHash(hash)) return false;
    leave(from);
    return true;
  };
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
  const workspace = useRef<MdWorkspaceHandle>(null);
  const [saveBar, setSaveBar] = useState<HTMLDivElement | null>(null);
  const sidebar = useTextPref("sidebar") !== "hidden";
  const [panel, setPanel] = useState(260);
  const textile = doc !== null && /\.textile$/i.test(doc.name);
  const diff = doc !== null && diffName(doc.name);
  /** 見せ方が 1 つに決まっている文書 */
  const fixed = textile || diff;
  const install = (loaded: AppDocument) => {
    if (host.native) addRecent({ kind: "file", path: loaded.id });
    host.setDocument(loaded); live.current = loaded; setDoc(loaded); setSelected(loaded.id);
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
  // AI やほかのアプリが書いた分を届ける。書きかけがあるときにどうするかは、文書の側が決める。
  const catchUp = useRef(async (_changed = false) => {});
  const missing = useRef<string | null>(null);
  catchUp.current = async (changed = false) => {
    const id = live.current?.id;
    if (id === undefined || !host.native && !changed) return;
    // 消してから作り直す道具もあるので、読めなくても少し待つ。
    for (let left = changed ? 4 : 0; ; left--) {
      try {
        const loaded = await host.read(id), old = live.current;
        if (old?.id !== id) return;
        missing.current = null;
        if (fixed && old.text !== loaded.text) setNotice({ text: "ほかのアプリが書き換えたので、読み直しました" });
        live.current = loaded; setDoc(loaded);
        return;
      } catch {
        if (live.current?.id !== id) return;
        if (!left) {
          if (changed && missing.current !== id) { missing.current = id; setNotice({ text: "このファイルを読めなくなりました。消されたか、名前が変わったか、ほかのアプリが使っています。開いている本文は残っています" }); }
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
  };
  const docId = doc?.id;
  useEffect(() => docId === undefined ? undefined : host.watch(docId, () => void catchUp.current(true)), [host, docId, scope]);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { document.title = doc ? `${dirty && !fixed ? "●" : ""}${doc.name} - mdkit` : "mdkit"; }, [doc?.name, dirty, fixed]);
  const openWindow = (path: string | null) => void host.openWindow?.(path).catch(() => setNotice({ text: "別のウィンドウを開けませんでした" }));
  useEffect(() => {
    const back = () => void catchUp.current();
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, []);
  const open = async (item: MdTarget, hash: string | null, remember = true, line = 1): Promise<boolean> => {
    const ticket = ++request.current;
    try {
      if (item.type === "folder") { await revealFolder(item.id); return true; }
      if (!item.markdown) { setNotice({ text: "開けるのは md・Textile と差分（.diff / .patch）だけです" }); return true; }
      if (item.id === live.current?.id) { if (!hash) await catchUp.current(); if (hash && !jump(hash)) setNotice({ text: `この文書に「${hash}」は見つかりません` }); return true; }
      const loaded = await host.read(item.id);
      if (ticket !== request.current) return true;
      if (remember) leave(here());
      pending.current = { hash, line };
      install(loaded);
      const folder = host.native ? parentPath(loaded.id) : loaded.id.includes("/") ? loaded.id.slice(0, loaded.id.lastIndexOf("/")) : "";
      if (host.root) await revealFolder(folder);
      setSelected(loaded.id);
      return true;
    } catch { setNotice({ text: "ファイルやフォルダを開けません。権限と大きさ（16 MiB まで）を確認してください" }); return false; }
  };
  const moving = useRef(false);
  const go = useRef(async (_direction: -1 | 1) => {});
  go.current = async (direction) => {
    const spot = (direction < 0 ? trail.past : trail.future).at(-1);
    if (!spot || moving.current) return;
    moving.current = true;
    try {
      const from = here();
      let done = true;
      if (spot.id === live.current?.id) workspace.current?.reveal(spot.line);
      else done = await open({ type: "file", id: spot.id, name: spot.id, markdown: true }, null, false, spot.line);
      setTrail((old) => step(old, direction, done ? from : null));
    } finally { moving.current = false; }
  };
  useEffect(() => {
    const blocked = () => document.querySelector("dialog[open]") !== null;
    // エディタはキーを外へ流さないので、先に受ける。
    const key = (event: KeyboardEvent) => {
      const at = event.target instanceof Element ? event.target : null;
      // 本文の外（メニューや左の欄）にいるときの検索・保存・表示の切り替え。中にいるときは本文の側が受ける。
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && (/^[fhs]$/i.test(event.key) || modeOfKey(event)) && !event.isComposing && !at?.closest(".mdk-workspace") && !blocked()) {
        event.preventDefault();
        const pressed = event.key.toLowerCase(), next = modeOfKey(event);
        if (next) workspace.current?.switchTo(next); else if (pressed === "s") workspace.current?.save(); else workspace.current?.openFind(pressed === "h");
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "n" && host.openWindow) { event.preventDefault(); openWindow(null); return; }
      const direction = stepOfKey(event, !!at?.closest("input, textarea, select, [contenteditable=true]"));
      if (direction === null || blocked()) return;
      event.preventDefault(); event.stopPropagation(); void go.current(direction);
    };
    // 押す・離すの両方を止める。ブラウザ版では、ページごと前へ戻ってしまう。
    const press = (event: MouseEvent) => { if (stepOfButton(event.button) !== null) event.preventDefault(); };
    const release = (event: MouseEvent) => {
      const direction = stepOfButton(event.button);
      if (direction === null) return;
      event.preventDefault();
      if (!blocked()) void go.current(direction);
    };
    window.addEventListener("keydown", key, true); window.addEventListener("mousedown", press, true); window.addEventListener("mouseup", release, true);
    return () => { window.removeEventListener("keydown", key, true); window.removeEventListener("mousedown", press, true); window.removeEventListener("mouseup", release, true); };
  }, []);
  navigate.current = (item, hash) => void open(item, hash);
  useLayoutEffect(() => {
    const move = pending.current;
    if (!doc || !move) return;
    pending.current = null;
    workspace.current?.whenReady(() => { if (move.hash) onHash(move.hash); else if (move.line && move.line > 1) workspace.current?.reveal(move.line); });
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
  // ブラウザの ID は開いたフォルダの中だけの名前なので、開き直すたびに分ける。exe は絶対パスなので、分けると書きかけを見失う。
  const rescope = () => { if (host.native) leave(here()); else { setScope((value) => value + 1); setTrail(noTrail); } };
  const showFolder = async () => {
    ++request.current; host.dispose(); rescope(); live.current = null; setDoc(null);
    if (host.native && host.root) addRecent({ kind: "folder", path: host.root.id });
    await refreshTree();
  };
  const openRecent = async (item: Recent) => {
    if (item.kind === "file") {
      if (!await open({ type: "file", id: item.path, name: item.path, markdown: true }, null)) dropRecent(item);
      return;
    }
    try { await host.openFolder!(item.path); await showFolder(); }
    catch { dropRecent(item); setNotice({ text: "フォルダを開けませんでした。最近の一覧から外しました" }); }
  };
  const menus: BarMenu[] = [
    { label: "開く", sections: () => {
      const list = host.native ? readRecent() : [];
      // 履歴が無くても項目は出す。消すと、この機能があること自体が分からない。
      const recent = (kind: Recent["kind"]) => {
        const items = list.filter((item) => item.kind === kind).map((item) => ({
          label: pathParts(item.path).parts.at(-1) ?? item.path, hint: parentPath(item.path), title: item.path, run: () => void openRecent(item),
        }));
        return items.length ? items : [{ label: "まだありません", disabled: true }];
      };
      return [
        { title: "開く", items: [
          { label: "ファイルを開く…", run: () => void pick(false) }, { label: "フォルダを開く…", run: () => void pick(true) },
          { label: "新しい md…", disabled: !host.fallback && host.creationFolder === null, title: "作る場所は、左の木で選んだフォルダです", run: () => { setName("新しい文書.md"); setNameError(""); } },
        ] },
        ...(host.openWindow ? [{ title: "別のウィンドウ", showTitle: true, items: [
          { label: "このファイルを開く", disabled: !doc, title: "未保存の変更は、今のウィンドウに残ります", run: () => { if (doc) openWindow(doc.id); } },
          { label: "ファイルを選んで開く…", run: () => void window.mdkitNative!.openFileDialog().then((path) => { if (path) openWindow(path); }, () => setNotice({ text: "開けませんでした" })) },
          { label: "新しいウィンドウ", hint: "Ctrl+Shift+N", run: () => openWindow(null) },
        ] }] : []),
        { title: "最近", items: host.native ? [{ label: "最近のファイル", items: recent("file") }, { label: "最近のフォルダ", items: recent("folder") }, { label: "最近の一覧を消す", disabled: !list.length, run: clearRecent }] : [] },
      ];
    } },
    { label: "編集", sections: () => [
      { title: "保存", items: [{ label: "保存", hint: "Ctrl+S", disabled: !doc || fixed, run: () => workspace.current?.save() }] },
      { title: "検索", items: [
        { label: "検索…", hint: "Ctrl+F", disabled: !doc || diff, run: () => workspace.current?.openFind(false) },
        { label: "置換…", hint: "Ctrl+H", disabled: !doc || fixed, run: () => workspace.current?.openFind(true) },
      ] },
    ] },
    { label: "変換", sections: () => [
      { title: "コピー", items: [
        { label: "Redmine 記法でコピー", disabled: !doc || diff, run: () => workspace.current?.copyAs("redmine") },
        { label: "Textile でコピー", disabled: !doc || diff, run: () => workspace.current?.copyAs("textile") },
      ] },
      { title: "変換", items: [{ label: "変換の画面を開く…", disabled: !doc || diff, run: () => workspace.current?.openConvert() }] },
    ] },
    { label: "表示", sections: () => [
      { title: "表示のしかた", showTitle: true, items: modeLabels.map(([value, label, hint]) => ({ label, hint, checked: mode === value, disabled: !doc || fixed, run: () => setMode(value) })) },
      { title: "変更", items: [{ label: "変更を表示", checked: showsChanges(readPref("changes")), disabled: !doc || fixed, run: toggleChanges }] },
      { title: "コメント", showTitle: true, items: commentLabels.map(([value, label]) => ({ label, checked: commentModeOf(readPref("comments")) === value, run: () => writePref("comments", value) })) },
      { title: "欄", showTitle: true, items: [{ label: "左の欄（フォルダと表示）", checked: sidebar, run: () => writePref("sidebar", sidebar ? "hidden" : "shown") }] },
    ] },
  ];
  const pick = async (folder: boolean) => {
    try {
      if (folder) {
        if (!await host.openFolderDialog()) return;
        await showFolder();
      } else {
        const loaded = await host.openFileDialog();
        if (!loaded) return;
        ++request.current; rescope(); pending.current = null; install(loaded); await refreshTree();
      }
    } catch { setNotice({ text: "開けませんでした。ファイルとブラウザの権限を確認してください" }); }
  };
  const drawTree = (entry: TreeEntry, depth: number): ReactNode => <div key={entry.id} role="treeitem" aria-expanded={entry.kind === "folder" ? expanded.has(entry.id) : undefined} aria-selected={selected === entry.id}>
    <button type="button" className="mdk-tree-entry" style={{ paddingLeft: `${depth * 16 + 8}px` }} aria-current={selected === entry.id ? "true" : undefined}
      onContextMenu={(event) => {
        if (entry.kind !== "file" || !host.openWindow) return;
        event.preventDefault();
        setTreeMenu({ x: event.clientX, y: event.clientY, sections: [{ items: [{ label: "開く", run: () => void open(target(entry), null) }, { label: "別のウィンドウで開く", run: () => openWindow(entry.id) }] }] });
      }}
      onClick={() => {
        if (entry.kind === "file") { void open(target(entry), null); return; }
        host.creationFolder = entry.id; setSelected(entry.id);
        if (expanded.has(entry.id)) setExpanded((value) => { const next = new Set(value); next.delete(entry.id); return next; });
        else void loadTree(entry.id).then(() => setExpanded((value) => new Set(value).add(entry.id)), () => setNotice({ text: "フォルダを読めませんでした" }));
      }}><span aria-hidden>{entry.kind === "folder" ? expanded.has(entry.id) ? "▾" : "▸" : "·"}</span> {entry.name}</button>
    {entry.kind === "folder" && expanded.has(entry.id) && <div role="group">{(tree.get(entry.id) ?? []).map((child) => drawTree(child, depth + 1))}</div>}
  </div>;
  return <div className="mdk-app">
    <header className="mdk-app-bar">
      <MenuBar menus={menus} onSettings={() => setSettings(true)} />
      <div className="mdk-app-steps" role="group" aria-label="行き来">
        <button type="button" title="戻る（Alt+←、マウスの戻るボタン）" aria-label="戻る" disabled={!trail.past.length} onClick={() => void go.current(-1)}><ArrowLeft aria-hidden /></button>
        <button type="button" title="進む（Alt+→、マウスの進むボタン）" aria-label="進む" disabled={!trail.future.length} onClick={() => void go.current(1)}><ArrowRight aria-hidden /></button>
      </div>
      <strong className="mdk-app-filename" title={doc?.id}>{doc?.name ?? "mdkit"}</strong>
      <div ref={setSaveBar} className="mdk-app-save" />
    </header>
    {settings && <Modal label="設定" side cancel={() => setSettings(false)}><Settings native={host.native} onClose={() => setSettings(false)} /></Modal>}
    {host.fallback && <div className="mdk-app-notice">ブラウザのファイル API を使えません。元のファイルは読むだけで、保存は同じ名前のダウンロードになります。</div>}
    {notice && <div className="mdk-app-notice" role="status"><span>{notice.text}</span>{notice.url && <><input aria-label="リンクの URL" readOnly value={notice.url} onFocus={(e) => e.currentTarget.select()} /><button type="button" onClick={() => void copyText(notice.url!).catch(() => {})}>コピー</button></>}<button type="button" onClick={() => setNotice(null)}>閉じる</button></div>}
    <div className="mdk-app-body" style={{ gridTemplateColumns: sidebar ? `${width}px 6px minmax(0,1fr)` : "minmax(0,1fr)" }}>
      {sidebar && <><aside className="mdk-app-side-column"><nav className="mdk-app-tree" aria-label="文書のフォルダ"><div role="tree">{host.root ? drawTree(host.root, 0) : <p>フォルダを開くと、文書の木と相対のリンクを使えます。</p>}</div></nav>
        <div className="mdk-divider mdk-divider-row" role="separator" aria-label="表示パネルの高さ" aria-orientation="horizontal" aria-valuemin={80} aria-valuemax={600} aria-valuenow={panel} tabIndex={0}
          onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); setPanel((value) => Math.max(80, Math.min(600, value + (e.key === "ArrowUp" ? 20 : -20)))); } }}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }}
          onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setPanel(Math.max(80, Math.min(600, e.currentTarget.parentElement!.getBoundingClientRect().bottom - e.clientY))); }}
          onPointerUp={(e) => e.currentTarget.releasePointerCapture(e.pointerId)} />
        <div className="mdk-app-panel" style={{ height: panel }}><ViewPanel mode={fixed ? "view" : mode} onMode={setMode} disabled={!doc || fixed} /></div>
      </aside>
      <div className="mdk-divider" role="separator" aria-label="フォルダの木の幅" aria-orientation="vertical" aria-valuemin={200} aria-valuemax={520} aria-valuenow={width} tabIndex={0}
        onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); setWidth((value) => Math.max(200, Math.min(520, value + (e.key === "ArrowLeft" ? -20 : 20)))); } }}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }}
        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(Math.max(200, Math.min(520, e.clientX))); }}
        onPointerUp={(e) => e.currentTarget.releasePointerCapture(e.pointerId)} /></>}
      <main className="mdk-app-main">{doc ? diff ? <DiffFile ref={workspace} key={`${scope}:${doc.id}`} text={doc.text} scrollerRef={scroller} /> : textile
        ? <TextileView ref={workspace} bar={saveBar} key={`${scope}:${doc.id}`} id={`app:${scope}:${doc.id}`} name={doc.name} text={doc.text} host={host} onHash={jump} scrollerRef={scroller} articleRef={article} />
        : <MdWorkspace ref={workspace} bar={saveBar} key={`${scope}:${doc.id}`} id={`app:${scope}:${doc.id}`} text={doc.text} base={doc.base} host={host} mode={mode} onModeChange={setMode}
          onDirtyChange={setDirty} onHash={jump} scrollerRef={scroller} articleRef={article} onReload={async () => { const loaded = await host.read(doc.id); setDoc(loaded); return loaded; }} />
        : <div className="mdk-app-empty"><h1>mdkit</h1><p>Markdown と Textile の文書を開いて読み、Markdown を編集できます。</p><p>左上の「開く」から始めてください。</p></div>}</main>
    </div>
    {treeMenu && <ContextMenu menu={treeMenu} onClose={() => setTreeMenu(null)} />}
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
