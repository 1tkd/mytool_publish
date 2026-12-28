import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, RefreshCw, Table2 } from "lucide-react";
import type { MdTarget } from "../src/host.ts";
import { MdWorkspace, modeOfKey, showsChanges, toggleChanges, type MdMode, type MdWorkspaceHandle } from "../src/react/MdWorkspace.tsx";
import { TextileView } from "../src/react/TextileView.tsx";
import { clearDraft, draftCount, draftSaveText, type MdDraft, getDraft, hasDraftIgnoringCase, pendingDrafts } from "../src/react/drafts.ts";
import { FolderSearch } from "./FolderSearch.tsx";
import type { Hit } from "./folderSearch.ts";
import { copyText } from "../src/react/clipboard.ts";
import { Drawers, useDrawers } from "./Drawers.tsx";
import { outline, type OutlineEntry } from "./drawers.ts";
import { utf8Output, type AppDocument } from "./fileCodec.ts";
import { documentActions } from "../src/react/links.ts";
import { documentFileName, validName } from "../src/core/names.ts";
import type { MdkitNative } from "./native.d.ts";
import { browserHost } from "./browserHost.ts";
import { electronHost } from "./electronHost.ts";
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

const nativeDraftPrefix = "app:0:";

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
  const detailed = useTextPref("outlineMode") === "detailed";
  const [entries, setEntries] = useState<OutlineEntry[]>([]);
  const updateOutline = useCallback((text: string) => {
    try { setEntries(outline(text, detailed)); } catch { setEntries([]); }
  }, [detailed]);
  const [scope, setScope] = useState(0);
  const [trail, setTrail] = useState<Trail>(noTrail);
  const scroller = useRef<HTMLDivElement>(null);
  const article = useRef<HTMLElement>(null);
  const pending = useRef<{ hash?: string | null; line?: number; hit?: Hit; target?: OutlineEntry["target"] } | null>(null);
  const live = useRef(doc); live.current = doc;
  const request = useRef(0);
  const initialFile = useRef<ReturnType<MdkitNative["initialFile"]> | null>(null);
  const navigate = useRef<(item: MdTarget, hash: string | null) => void>(() => {});
  const confirmUtf8 = () => new Promise<boolean>((resolve) => setUtf8(() => resolve));
  const [host] = useState(() => {
    const events = {
      open: (item: MdTarget, hash: string | null) => navigate.current(item, hash),
      notify: (text: string, url?: string) => setNotice({ text, url }),
      confirmUtf8,
    };
    return window.mdkitNative ? electronHost(window.mdkitNative, events) : browserHost(events);
  });
  const [settings, setSettings] = useState(false);
  const [treeMenu, setTreeMenu] = useState<MenuState | null>(null);
  const [search, setSearch] = useState<TreeEntry | null>(null);
  const [searchVisible, setSearchVisible] = useState(false);
  const [raw, setRaw] = useState(false);
  const closeSearch = () => { setSearch(null); setSearchVisible(false); };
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
  const listing = useRef(new Map<string, symbol>());
  const loadTree = useCallback(async (folder: string) => {
    const ticket = Symbol();
    listing.current.set(folder, ticket);
    const root = host.root;
    const entries = (await host.list(folder)).filter((entry) => entry.kind === "folder" || documentName(entry.name))
      .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "folder" ? -1 : 1) || a.name.localeCompare(b.name, "ja", { numeric: true }));
    if (root === host.root && listing.current.get(folder) === ticket) setTree((current) => {
      const old = current.get(folder);
      if (old?.length === entries.length && entries.every((entry, i) => old[i].id === entry.id && old[i].kind === entry.kind && old[i].name === entry.name)) return current;
      return new Map(current).set(folder, entries);
    });
    return entries;
  }, [host]);
  const refreshTree = async () => {
    listing.current.clear();
    setTree(new Map());
    if (host.root) { setExpanded(new Set([host.root.id])); await loadTree(host.root.id); }
    else setExpanded(new Set());
  };
  const workspace = useRef<MdWorkspaceHandle>(null);
  const [saveBar, setSaveBar] = useState<HTMLDivElement | null>(null);
  const drawers = useDrawers();
  const filesVisible = drawers.visible("files");
  const checking = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const root = host.root;
  // 表示中の階層だけ再取得する。本文の読み直しや、選択・展開状態の変更はしない。
  const updateTree = useCallback(async (manual: boolean) => {
    if (!root || checking.current) return;
    checking.current = true;
    if (manual) setRefreshing(true);
    const visit = async (folder: string) => {
      if (host.root !== root) return;
      const entries = await loadTree(folder).catch(() => {
        if (manual) setNotice({ text: "一覧を更新できないフォルダがありました" });
        return [];
      });
      if (expanded.has(folder)) for (const entry of entries) {
        if (entry.kind === "folder" && expanded.has(entry.id)) await visit(entry.id);
      }
    };
    try { await visit(root.id); }
    finally { checking.current = false; if (manual) setRefreshing(false); }
  }, [root, host, expanded, loadTree]);
  useEffect(() => {
    if (!root || !filesVisible || host.fallback) return;
    const check = () => { if (!document.hidden) void updateTree(false); };
    const interval = window.setInterval(check, 3000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [root, host, filesVisible, updateTree]);
  const textile = doc !== null && /\.textile$/i.test(doc.name);
  const diff = doc !== null && diffName(doc.name);
  /** 見せ方が 1 つに決まっている文書 */
  const fixed = textile || diff;
  const install = (loaded: AppDocument) => {
    setEntries([]); setSearchVisible(false); setRaw(false);
    if (host.native) addRecent({ kind: "file", path: loaded.id });
    host.setDocument(loaded); live.current = loaded; setDoc(loaded); setSelected(loaded.id);
  };
  const revealFolder = async (folder: string, keepRoot = false) => {
    const root = host.root;
    if (!root) return;
    const parents = [folder];
    let current = folder;
    while (current !== root.id) {
      const parent = host.native ? parentPath(current) : current.includes("/") ? current.slice(0, current.lastIndexOf("/")) : "";
      if (parent === current || parents.includes(parent)) break;
      parents.push(parent); current = parent;
    }
    if (!parents.includes(root.id)) {
      // フォルダへのリンクで、本文と別の場所をツリーに表示していた場合も復元する。
      if (keepRoot) { await refreshTree(); return; }
      host.root = { id: folder, name: folder, kind: "folder" };
      parents.splice(0, parents.length, folder);
    }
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
  const [restoring, setRestoring] = useState(false);
  const folderId = root?.id;
  useLayoutEffect(() => {
    // 初期画面と、復元中にフォルダだけ開いた一瞬の状態では記録を更新しない。
    if (!folderId || (restoring && !docId)) return;
    void window.mdkitNative?.rememberLocation(folderId, docId ?? null)
      .catch(() => setNotice({ text: "次回起動時に開く場所を記録できませんでした" }));
  }, [folderId, docId, restoring]);
  useEffect(() => docId === undefined ? undefined : host.watch(docId, () => void catchUp.current(true)), [host, docId, scope]);
  const [dirty, setDirty] = useState(false);
  useEffect(() => { document.title = doc ? `${dirty && !fixed ? "●" : ""}${doc.name} - mdkit` : "mdkit"; }, [doc?.name, dirty, fixed]);
  const openWindow = (path: string | null) => void host.openWindow?.(path).catch(() => setNotice({ text: "別のウィンドウを開けませんでした" }));
  useEffect(() => {
    const back = () => void catchUp.current();
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, []);
  const open = async (item: MdTarget, hash: string | null, remember = true, line = 1, hit?: Hit): Promise<boolean> => {
    const ticket = ++request.current;
    try {
      if (item.type === "folder") { await revealFolder(item.id); return true; }
      if (!item.markdown) { setNotice({ text: "開けるのは md・txt・Textile と差分（.diff / .patch）だけです" }); return true; }
      const showHit = () => {
        if (!hit) return;
        if (diffName(item.name) || /\.textile$/i.test(item.name)) setRaw(true);
        else if (mode !== "split") setMode("source");
      };
      if (item.id === live.current?.id) {
        setSearchVisible(false);
        if (hit) { leave(here()); pending.current = { line, hit }; showHit(); }
        else if (!hash) { setRaw(false); await catchUp.current(); }
        if (hash && !jump(hash)) setNotice({ text: `この文書に「${hash}」は見つかりません` });
        return true;
      }
      const loaded = await host.read(item.id);
      if (ticket !== request.current) return true;
      if (remember) leave(here());
      pending.current = { hash, line, hit };
      install(loaded);
      showHit();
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
  const [closing, setClosing] = useState<ReturnType<typeof pendingDrafts> | null>(null);
  const approved = useRef(new Map<string, MdDraft>());
  const [closeError, setCloseError] = useState("");
  const [savingOnClose, setSavingOnClose] = useState(false);
  const cancelClose = () => {
    if (savingOnClose) return;
    approved.current.clear(); setClosing(null); setCloseError("");
  };
  const finishDraft = async (choice: "save" | "copy" | "discard") => {
    const api = window.mdkitNative;
    if (!closing?.length || !api || savingOnClose) return;
    const [[id, draft], ...rest] = closing;
    setSavingOnClose(true); setCloseError("");
    try {
      const path = id.slice(nativeDraftPrefix.length);
      if (choice !== "discard") {
        const output = await utf8Output(draftSaveText(draft), draft.base, confirmUtf8);
        if (!output) return;
        if (choice === "copy") {
          if (!await api.saveCopy(path, output.bytes)) return;
        } else {
          if (draft.conflict || !(await api.writeText(path, output.bytes, draft.base.sha256)).ok) {
            setCloseError("ファイルが変更されています。別名保存するか、キャンセルして変更を確認してください。"); return;
          }
        }
        if (getDraft(id) === draft && id !== nativeDraftPrefix + live.current?.id) clearDraft(id);
      }
      approved.current.set(id, draft);
      if (rest.length) setClosing(rest);
      else { setClosing(null); window.close(); }
    } catch {
      setCloseError(choice === "copy" ? "別名保存できませんでした。新しい名前と保存先の権限を確認してください。" : "保存できませんでした。保存先の権限を確認してください。");
    } finally { setSavingOnClose(false); }
  };
  navigate.current = (item, hash) => void open(item, hash);
  useLayoutEffect(() => {
    const move = pending.current;
    if (!doc || !move) return;
    pending.current = null;
    workspace.current?.whenReady(() => { if (move.hash) onHash(move.hash); else if (move.line && (move.hit || move.line > 1 || move.hash === undefined)) workspace.current?.reveal(move.line, move.hit, move.target); });
  }, [doc, onHash, searchVisible, mode, raw]);
  useEffect(() => {
    // 「破棄」は全件を確認してから反映する。確認後に更新された下書きはもう一度確認する。
    const beforeUnload = (event: BeforeUnloadEvent) => {
      workspace.current?.flush?.();
      if (!draftCount()) return;
      const pending = pendingDrafts(nativeDraftPrefix + live.current?.id);
      if (pending.every(([id, draft]) => approved.current.get(id) === draft)) return;
      event.preventDefault(); event.returnValue = "";
      if (window.mdkitNative) setClosing((old) => old ?? pending);
    };
    window.addEventListener("beforeunload", beforeUnload);
    const api = window.mdkitNative;
    let active = true;
    if (api && !initialFile.current) initialFile.current = api.initialFile();
    void initialFile.current?.then((item) => {
      if (!item || !active || request.current) return;
      if (typeof item === "object" && "folder" in item) {
        void restoreLocation(item.folder, item.file);
        return;
      }
      const { file, hash } = typeof item === "string" ? { file: item, hash: null } : item;
      navigate.current({ type: "file", id: file, name: file, markdown: true }, hash);
    });
    const remove = api?.onOpenFile((path) => navigate.current({ type: "file", id: path, name: path, markdown: true }, null));
    return () => { active = false; window.removeEventListener("beforeunload", beforeUnload); remove?.(); host.dispose(); };
  }, [host]);
  // ブラウザの ID は開いたフォルダの中だけの名前なので、開き直すたびに分ける。exe は絶対パスなので、分けると書きかけを見失う。
  const rescope = () => { if (host.native) leave(here()); else { setScope((value) => value + 1); setTrail(noTrail); } };
  const showFolder = async () => {
    closeSearch();
    ++request.current; host.dispose(); rescope(); live.current = null; setDoc(null);
    if (host.native && host.root) addRecent({ kind: "folder", path: host.root.id });
    await refreshTree();
  };
  const restoreLocation = async (folder: string, file: string | null) => {
    const ticket = ++request.current;
    const current = () => ticket === request.current;
    setRestoring(true);
    try {
      // ネットワーク上のフォルダの応答を待つ間に、別の文書が指定されることがある。
      try { await host.openFolder?.(folder, current); }
      catch { if (current()) setNotice({ text: "前回のフォルダを開けませんでした" }); }
      if (!current()) return;
      if (file) {
        const loaded = await host.read(file).catch(() => null);
        if (!current()) return;
        if (loaded) {
          install(loaded);
          await revealFolder(parentPath(file), true);
          if (current()) setSelected(file);
          return;
        }
        setNotice({ text: "前回のファイルを開けませんでした。移動や削除、アクセス権を確認してください" });
      }
      if (host.root) await refreshTree();
    } catch { if (current()) setNotice({ text: "前回開いていた場所を復元できませんでした" }); }
    finally { setRestoring(false); }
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
          { label: "新しい md…", disabled: !host.fallback && host.creationFolder === null, title: "作る場所は、ファイル一覧で選んだフォルダです", run: () => { setName("新しい文書"); setNameError(""); } },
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
      { title: "ドロワー", showTitle: true, items: drawers.menu },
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
        ++request.current; rescope(); closeSearch(); pending.current = null; install(loaded); await refreshTree();
      }
    } catch { setNotice({ text: "開けませんでした。ファイルとブラウザの権限を確認してください" }); }
  };
  const trash = async (id: string) => {
    const same = (path?: string) => path?.toLowerCase() === id.toLowerCase();
    if (hasDraftIgnoringCase(`app:${scope}:${id}`) || (same(live.current?.id) && dirty && !fixed)) {
      setNotice({ text: "未保存の変更があります。保存するか変更を取り消してから削除してください" }); return;
    }
    try {
      const result = await window.mdkitNative!.trashFile(id);
      if (result === "cancel") return;
      if (result === "busy") { setNotice({ text: "別のウィンドウで開いているか、ファイルが変更されました" }); return; }
      ++request.current;
      if (same(live.current?.id)) {
        pending.current = null; live.current = null; host.dispose(); setDoc(null); setDirty(false); setRaw(false);
      }
      setSelected((old) => old && same(old) ? null : old);
      setTree((old) => new Map([...old].map(([dir, entries]) => [dir, entries.filter((item) => !same(item.id))])));
      setTrail((old) => ({ past: old.past.filter((spot) => !same(spot.id)), future: old.future.filter((spot) => !same(spot.id)) }));
      dropRecent({ kind: "file", path: id });
      setNotice({ text: "ごみ箱に移動しました" });
    } catch { setNotice({ text: "ごみ箱に移動できませんでした" }); }
  };
  const treeActions = (entry: TreeEntry): MenuState["sections"] => {
    const api = window.mdkitNative;
    const reveal = { label: "エクスプローラーで表示", run: () => void api?.revealFile(entry.id).catch(() => setNotice({ text: "場所を表示できませんでした" })) };
    if (entry.kind === "folder") return [{ items: [
      ...(api ? [reveal] : []),
      { label: "新しい md…", run: () => { host.creationFolder = entry.id; setSelected(entry.id); setName("新しい文書"); setNameError(""); } },
      { label: "フォルダ内を全文検索…", run: () => { setSearch(entry); setSearchVisible(true); } },
    ] }];
    if (!api) return [];
    return [
      { items: [{ label: "開く", run: () => void open(target(entry), null) }, { label: "別のウィンドウで開く", run: () => openWindow(entry.id) }] },
      { items: [
        reveal,
        { label: "パスをコピー", run: () => void copyText(entry.id).catch(() => setNotice({ text: "パスをコピーできませんでした", url: entry.id })) },
      ] },
      { items: [{ label: "削除（ごみ箱へ）…", danger: true, run: () => void trash(entry.id) }] },
    ];
  };
  const drawTree = (entry: TreeEntry, depth: number): ReactNode => <div key={entry.id} role="treeitem" aria-expanded={entry.kind === "folder" ? expanded.has(entry.id) : undefined} aria-selected={selected === entry.id}>
    <button type="button" className="mdk-tree-entry" style={{ paddingLeft: `${depth * 16 + 8}px` }} aria-current={selected === entry.id ? "true" : undefined}
      onContextMenu={(event) => {
        const sections = treeActions(entry);
        if (!sections.length) return;
        event.preventDefault();
        setTreeMenu({ x: event.clientX, y: event.clientY, sections });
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
      {search && <button type="button" onClick={() => setSearchVisible(!searchVisible)}>{searchVisible ? "文書に戻る" : "検索結果に戻る"}</button>}
      {raw && !searchVisible && <button type="button" onClick={() => setRaw(false)}>通常表示に戻る</button>}
      <div ref={setSaveBar} className="mdk-app-save" />
    </header>
    {settings && <Modal label="設定" side cancel={() => setSettings(false)}><Settings native={host.native} diagrams={host.diagrams} onClose={() => setSettings(false)} /></Modal>}
    {host.fallback && <div className="mdk-app-notice">ブラウザのファイル API を使えません。元のファイルは読むだけで、保存は同じ名前のダウンロードになります。</div>}
    {notice && <div className="mdk-app-notice" role="status"><span>{notice.text}</span>{notice.url && <><input aria-label="リンクの URL" readOnly value={notice.url} onFocus={(e) => e.currentTarget.select()} /><button type="button" onClick={() => void copyText(notice.url!).catch(() => {})}>コピー</button></>}<button type="button" onClick={() => setNotice(null)}>閉じる</button></div>}
    <Drawers drawers={drawers} actions={{
      outline: <button type="button" aria-pressed={detailed} title="表の先頭列とリスト項目も表示する"
        onClick={() => writePref("outlineMode", detailed ? "headings" : "detailed")}>詳細</button>,
      files: root && !host.fallback &&
      <button type="button" title="ファイル一覧を更新" aria-label="ファイル一覧を更新" disabled={refreshing}
        onClick={() => void updateTree(true)}><RefreshCw size={15} aria-hidden />更新</button>,
    }}
      panels={{
        files: <nav className="mdk-app-tree" aria-label="文書のフォルダ"><div role="tree">{root ? drawTree(root, 0) : <p>フォルダを開くと、文書の一覧を表示します。</p>}</div></nav>,
        outline: <nav className="mdk-outline" aria-label="アウトライン">
          {!doc || fixed || !entries.length ? <p>{!doc || fixed ? "Markdown の文書を開くとアウトラインを表示します。" :
            detailed ? "見出し、表、リストがありません。" : "見出しがありません。"}</p> :
            entries.map(({ title, depth, line, target }) => <button type="button" key={`${line}-${target?.kind ?? "heading"}`}
              data-level={depth} data-kind={target?.kind} title={title} style={{ paddingLeft: 12 + Math.min(depth - 1, 6) * 12 }}
              onClick={() => {
                leave(here());
                if (searchVisible) { pending.current = { line, target }; setSearchVisible(false); }
                else workspace.current?.whenReady(() => workspace.current?.reveal(line, undefined, target));
              }}>
              {target?.kind === "table" && <Table2 size={14} aria-hidden />}
              {target?.kind === "item" && <span aria-hidden>•</span>}
              {title}
            </button>)}
        </nav>,
        view: <ViewPanel mode={fixed ? "view" : mode} onMode={setMode} disabled={!doc || fixed} />,
      }}>
      <main className="mdk-app-main">
        {search && <FolderSearch key={search.id} host={host} folder={search} scope={scope} visible={searchVisible}
          open={(entry, hit) => void open(target(entry), null, true, hit?.line, hit)} close={closeSearch} />}
        <div className="mdk-app-document" hidden={searchVisible} onContextMenu={(event) => {
          if (!doc || event.defaultPrevented || !(event.target instanceof Element) || event.target.closest("input, textarea, dialog, [contenteditable=true], .mdk-toolbar")) return;
          const items = documentActions(host, event.target);
          if (!items.length) return;
          const selection = window.getSelection()?.toString();
          if (selection) items.unshift({ label: "コピー", run: () => void copyText(selection).catch(() => setNotice({ text: "コピーできませんでした" })) });
          event.preventDefault();
          setTreeMenu({ x: event.clientX, y: event.clientY, sections: [{ items }] });
        }}>
        {doc ? fixed && raw ? <MdWorkspace ref={workspace} key={doc.id} id={`raw:${doc.id}`} text={doc.text} base={null}
          host={host} mode="source" onModeChange={() => {}} onHash={jump} />
        : diff ? <DiffFile ref={workspace} key={`${scope}:${doc.id}`} text={doc.text} scrollerRef={scroller} /> : textile
        ? <TextileView ref={workspace} bar={saveBar} key={`${scope}:${doc.id}`} id={`app:${scope}:${doc.id}`} name={doc.name} text={doc.text} host={host} onHash={jump} scrollerRef={scroller} articleRef={article} />
        : <MdWorkspace ref={workspace} bar={saveBar} key={`${scope}:${doc.id}`} id={`app:${scope}:${doc.id}`} text={doc.text} base={doc.base} host={host} mode={mode} onModeChange={setMode}
          onOutlineChange={drawers.visible("outline") ? updateOutline : undefined} onDirtyChange={setDirty} onHash={jump} scrollerRef={scroller} articleRef={article} onReload={async () => { const loaded = await host.read(doc.id); setDoc(loaded); return loaded; }} />
        : <div className="mdk-app-empty"><h1>mdkit</h1><p>Markdown と Textile の文書を開いて読み、Markdown を編集できます。</p><p>左上の「開く」から始めてください。</p></div>}</div></main>
    </Drawers>
    {treeMenu && <ContextMenu menu={treeMenu} onClose={() => setTreeMenu(null)} />}
    {name !== null && <Modal label="新しい md" cancel={() => setName(null)}><form onSubmit={async (event) => {
      event.preventDefault();
      if (creating) return;
      const filename = documentFileName(name);
      if (!validName(filename)) { setNameError("使えるファイル名を入力してください"); return; }
      setCreating(true);
      try {
        const loaded = await host.newDocument(filename);
        ++request.current; leave(here()); install(loaded); setName(null); setMode("source");
        if (host.root) {
          const folder = host.creationFolder ?? host.root.id;
          setExpanded((old) => new Set(old).add(folder));
          await loadTree(folder).catch(() => setNotice({ text: "文書を作りましたが、一覧を更新できませんでした" }));
        }
      }
      catch { setNameError("作れませんでした。同じ名前とフォルダの権限を確認してください"); }
      finally { setCreating(false); }
    }}><h2>新しい md</h2><label>名前 <input autoFocus onFocus={(e) => e.target.select()} value={name} onChange={(e) => setName(e.target.value)} /></label><p>拡張子を省略すると .md が付きます。</p><p role="status">{nameError}</p><div className="mdk-dialog-actions"><button type="button" onClick={() => setName(null)}>戻る</button><button disabled={creating}>作る</button></div></form></Modal>}
    {closing?.length ? <Modal label="未保存の変更" cancel={cancelClose}>
      <h2>閉じる前に変更を保存しますか？</h2>
      <p style={{ overflowWrap: "anywhere" }}>{closing[0][0].slice(nativeDraftPrefix.length)}</p>
      {closing.length > 1 && <p>未保存の文書はあと {closing.length} 件です。順番に確認します。</p>}
      {closeError && <p role="alert">{closeError}</p>}
      <div className="mdk-dialog-actions">
        <button type="button" disabled={savingOnClose} onClick={() => void finishDraft("save")}>上書き保存</button>
        <button type="button" disabled={savingOnClose} onClick={() => void finishDraft("copy")}>別名保存…</button>
        <button type="button" disabled={savingOnClose} onClick={() => void finishDraft("discard")}>変更を破棄</button>
        <button autoFocus type="button" disabled={savingOnClose} onClick={cancelClose}>キャンセル</button>
      </div>
    </Modal> : null}
    {utf8 && <Modal label="保存の符号化" cancel={() => { utf8(false); setUtf8(null); }}><p>この文書は UTF-8 以外で書かれています。UTF-8 で保存し直しますか。</p>
      <div className="mdk-dialog-actions"><button type="button" onClick={() => { utf8(false); setUtf8(null); }}>戻る</button><button autoFocus type="button" onClick={() => { utf8(true); setUtf8(null); }}>UTF-8 で保存し直す</button></div></Modal>}
  </div>;
}
