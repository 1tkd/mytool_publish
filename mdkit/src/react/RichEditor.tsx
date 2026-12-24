import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type Ref, type RefObject } from "react";
import { Editor, defaultValueCtx, parserCtx, rootCtx, editorViewCtx, editorViewOptionsCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import {
  commonmark, turnIntoTextCommand, wrapInHeadingCommand, toggleStrongCommand, toggleEmphasisCommand,
  toggleInlineCodeCommand, toggleBulletListCommand, toggleOrderedListCommand, toggleBlockquoteCommand,
  setLinkCommand, insertImageCommand, insertHrCommand, headingIdGenerator,
} from "@milkdown/kit/preset/commonmark";
import {
  gfm, toggleStrikethroughCommand, toggleTaskListCommand, insertTableCommand, taskCheckboxPlugin,
} from "@milkdown/kit/preset/gfm";
import { history, undoCommand, redoCommand } from "@milkdown/kit/plugin/history";
import { listener, listenerCtx, listenerConfigCtx } from "@milkdown/kit/plugin/listener";
import { clipboard } from "@milkdown/kit/plugin/clipboard";
import { callCommand, replaceAll, insert, $prose, type $Command } from "@milkdown/kit/utils";
import { Plugin, TextSelection } from "@milkdown/kit/prose/state";
import { isInTable } from "@milkdown/kit/prose/tables";
import type { Node } from "@milkdown/kit/prose/model";
import type { EditorView } from "@milkdown/kit/prose/view";
import {
  Bold, Italic, Strikethrough, Code, List, ListOrdered, ListTodo, Table2, Link,
  Image, SquareCode, Workflow, Minus, Undo2, Redo2, Scissors, Copy, ClipboardPaste, MessageSquarePlus, MessageSquareReply,
} from "lucide-react";
import { matterNodes, configureRichMarkdown } from "./richMarkdown.ts";
import type { MdHost } from "../host.ts";
import { editTable, previewTableEdit, tablePreview, type TableEdit } from "./tableCommands.ts";
import { QuoteIcon, tableIcons } from "./tableIcons.tsx";
import { handleCellEnter, inCodeBlock, toggleCodeBlock } from "./blockCommands.ts";
import { addComment, commentLines, commentModeOf, editComment, removeComment, type CommentMode } from "./comments.ts";
import { CommentLayer, type CommentLayerHandle } from "./CommentLayer.tsx";
import { readPref, writePref } from "./prefs.ts";
import { ContextMenu, type MenuItem, type MenuState } from "./ContextMenu.tsx";
import { blockLines, orderedSpans, readTop, showLine } from "./position.ts";
import { commentPositions, richViews } from "./richViews.tsx";
import { richHeadings } from "./richHeadings.ts";
import { refreshChanges, richChanges } from "./richChanges.ts";
import { closeEmptyGap, enterGap, gapAtEvent, handleGapKey, richGaps } from "./richGaps.ts";
import { ZoomView } from "./MarkdownView.tsx";
import "./mdkit.css";

export interface RichEditorHandle { flush(): void; whenReady(run: () => void): void; top(): number | null; reveal(line: number): void }
interface Props {
  value: string;
  /** これと比べた変更を重ねて見せる。 */
  before?: string | null;
  onChange(value: string): void;
  host: MdHost;
  readOnly?: boolean;
  onHash(hash: string): boolean;
  onSave(): void;
  onNotice(text: string): void;
  onSource?(): void;
  comments: CommentMode;
  scrollerRef?: RefObject<HTMLDivElement | null>;
  articleRef?: RefObject<HTMLElement | null>;
  ref?: Ref<RichEditorHandle>;
}

/** 保存・モード変更の前に、書かれなかった仮の行を消して、遅延中の変更を渡す。 */
function settle(ctx: Ctx): void {
  const view = ctx.get(editorViewCtx);
  const close = closeEmptyGap(view.state);
  if (close) view.dispatch(close);
  ctx.get(listenerCtx).flush();
}

/** 段落の種類の選択肢で、コードブロックを表す値。 */
const CODE = -1;

const tableEdits: [TableEdit, string][] = [
  ["row-above", "行を上に追加"], ["row-below", "行を下に追加"], ["col-left", "列を左に追加"], ["col-right", "列を右に追加"],
  ["delete-row", "行を削除"], ["delete-col", "列を削除"], ["delete-table", "表を削除"],
];

export function RichEditor(props: Props) {
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const articleRef = props.articleRef;
  const scrollerRef = props.scrollerRef;
  const attachRoot = useCallback((element: HTMLDivElement | null) => { root.current = element; if (articleRef) articleRef.current = element; }, [articleRef]);
  const attachScroller = useCallback((element: HTMLDivElement | null) => { scroller.current = element; if (scrollerRef) scrollerRef.current = element; }, [scrollerRef]);
  const editor = useRef<Editor | null>(null);
  const current = useRef(props);
  current.current = props;
  const emitted = useRef(props.value);
  const applied = useRef(props.value);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inTable, setInTable] = useState(false);
  const [heading, setHeading] = useState(0);
  const comments = useRef<CommentLayerHandle>(null);
  const [inComment, setInComment] = useState(false);
  const [form, setForm] = useState<"link" | "image" | null>(null);
  const [url, setUrl] = useState("");
  const [alt, setAlt] = useState("");
  const [zoom, setZoom] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const refresh = useRef<() => void>(() => {});
  const commentRef = useRef<() => void>(() => {});
  // エディタは非同期にできる。できる前に頼まれた移動は、できてから行う。
  const waiting = useRef<(() => void) | null>(null);
  const spans = () => {
    const view = editor.current!.ctx.get(editorViewCtx);
    const elements: Element[] = [];
    view.state.doc.forEach((_node, pos) => { const dom = view.nodeDOM(pos); if (dom instanceof Element) elements.push(dom); });
    return orderedSpans(scroller.current!, elements, blockLines(emitted.current));
  };
  useImperativeHandle(props.ref, () => ({
    flush: () => { editor.current?.action(settle); },
    whenReady: (run) => { if (editor.current) run(); else waiting.current = run; },
    top: () => editor.current && scroller.current ? readTop(scroller.current, spans) : null,
    reveal: (line) => { if (editor.current && scroller.current) showLine(scroller.current, spans, line); },
  }), []);

  useEffect(() => {
    if (!root.current) return;
    let active = true;
    // StrictMode の作り直し中に、前の非同期 create が次の root を使わないようにする。
    const mount = document.createElement("div");
    root.current.append(mount);
    const views = richViews(() => current.current.host, (hash) => current.current.onHash(hash), setZoom);
    refresh.current = views.refresh;
    const selection = (ctx: Ctx) => {
      if (!active) return;
      const state = ctx.get(editorViewCtx).state;
      setInTable(isInTable(state));
      setHeading(state.selection.$from.parent.type.name === "heading" ? state.selection.$from.parent.attrs.level : inCodeBlock(state) ? CODE : 0);
      views.refresh();
    };
    const startingValue = current.current.value;
    const instance = Editor.make().config((ctx) => {
      ctx.set(rootCtx, mount);
      ctx.set(defaultValueCtx, startingValue);
      ctx.set(headingIdGenerator.key, (node) => `user-content-${node.textContent.toLowerCase().trim().replace(/\s+/g, "-")}`);
      ctx.set(listenerConfigCtx, { debounce: 0 });
      configureRichMarkdown(ctx);
      ctx.update(editorViewOptionsCtx, (options) => ({ ...options, ...views.props, editable: () => !current.current.readOnly,
        attributes: { class: "mdk-prose md-body", "aria-label": "Markdown を直接編集" },
        handleKeyDown: (view, event) => {
          event.stopPropagation();
          if (!event.isComposing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
            event.preventDefault(); current.current.onSave(); return true;
          }
          if (event.ctrlKey && event.altKey && !event.isComposing && event.code === "KeyM") { event.preventDefault(); commentRef.current(); return true; }
          // 表の plugin も Enter と矢印キーを受けるので、それより先に見る。
          return handleCellEnter(view, event) || handleGapKey(view, event);
        },
      }));
      ctx.get(listenerCtx).markdownUpdated((_ctx, markdown) => {
        if (!active || markdown === emitted.current) return;
        emitted.current = markdown;
        applied.current = markdown;
        current.current.onNotice("書き換えた段落は、保存のとき書式が整え直されます（触っていない所はそのまま）");
        current.current.onChange(markdown);
      }).stateUpdated(selection);
    }).use(commonmark).use(gfm).use(taskCheckboxPlugin).use(matterNodes).use(history).use(listener).use(clipboard)
      .use($prose(richHeadings)).use($prose(richGaps)).use($prose(tablePreview)).use($prose(commentLines))
      .use($prose((ctx) => { let text: string | null = null; let doc: Node | null = null; return richChanges(() => {
        const next = current.current.before ?? null;
        if (next !== text) { text = next; doc = next === null ? null : ctx.get(parserCtx)(next); }
        return doc;
      }); }))
      .use($prose(() => new Plugin({ view: () => ({ update: () => { if (active) views.refresh(); } }) })));
    const destroy = () => {
      views.dispose();
      // Milkdown は利用者の plugin の ctx を先に外す。DOMObserver と view を同期的に
      // 止めてから destroy し、headingAttr が外れた後の再描画を防ぐ。
      if (instance.status === "Created") instance.action((ctx) => ctx.get(editorViewCtx).destroy());
      void instance.destroy().catch(() => {}).finally(() => mount.remove());
    };
    void instance.create().then(() => {
      if (!active) { destroy(); return; }
      editor.current = instance;
      applied.current = current.current.value;
      emitted.current = current.current.value;
      if (startingValue !== current.current.value) instance.action(replaceAll(current.current.value, true));
      instance.action(selection);
      setReady(true);
      waiting.current?.(); waiting.current = null;
    }).catch(() => { mount.remove(); if (active) setError("直接編集を開けませんでした。ソースで編集できます"); });
    return () => {
      // モード変更直前の入力も下書きへ渡す。遅延中の listener を失わないため。
      if (editor.current === instance) instance.action(settle);
      active = false;
      refresh.current = () => {};
      if (editor.current === instance) { editor.current = null; destroy(); }
    };
  }, []);

  useEffect(() => {
    const instance = editor.current;
    if (!instance || props.value === emitted.current || props.value === applied.current) return;
    instance.action((ctx) => ctx.get(listenerCtx).flush());
    applied.current = props.value;
    emitted.current = props.value;
    // 外から来た本文だけを交換する。自分の出力で選択と履歴を消さないため。
    instance.action(replaceAll(props.value, true));
    refresh.current();
  }, [props.value, ready]);
  useEffect(() => { refresh.current(); }, [props.host]);
  useLayoutEffect(() => { editor.current?.action((ctx) => { const view = ctx.get(editorViewCtx); view.dispatch(refreshChanges(view.state)); }); }, [props.before]);

  const act = (fn: (ctx: Ctx) => void) => {
    if (!editor.current || props.readOnly) return;
    editor.current.action((ctx) => { fn(ctx); ctx.get(editorViewCtx).focus(); ctx.get(listenerCtx).flush(); });
  };
  const command = <T,>(cmd: $Command<T>, payload?: T) => act(callCommand(cmd.key, payload));
  const table = (kind: TableEdit) => act((ctx) => { const view = ctx.get(editorViewCtx); const tr = editTable(view.state, kind); if (tr) view.dispatch(tr); });
  // 見本は focus も履歴も動かさない。
  const preview = (kind: TableEdit | null) => {
    if (kind && props.readOnly) return;
    editor.current?.action((ctx) => { const view = ctx.get(editorViewCtx); const tr = previewTableEdit(view.state, kind); if (tr) view.dispatch(tr); });
  };
  const code = () => act((ctx) => { const view = ctx.get(editorViewCtx); const tr = toggleCodeBlock(view.state); if (tr) view.dispatch(tr); else props.onNotice("ここはコードブロックにできません。段落を選んでください"); });
  const comment = () => {
    const instance = editor.current;
    if (!instance || props.readOnly) return;
    // 隠したままだと、足した物がどこへ行ったか分からない。
    if (commentModeOf(readPref("comments")) === "hidden") writePref("comments", "balloon");
    instance.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const { tr, at } = addComment(view.state);
      view.dispatch(tr);
      const mark = view.nodeDOM(at);
      if (mark instanceof Element) comments.current?.open(mark);
    });
  };
  commentRef.current = comment;
  const changeComment = (mark: Element, make: (view: EditorView, pos: number) => void) => editor.current?.action((ctx) => {
    const pos = commentPositions.get(mark)?.();
    if (pos === undefined) return;
    make(ctx.get(editorViewCtx), pos);
    ctx.get(listenerCtx).flush();
  });
  // 表のボタンは表を出ると消える。指したまま消えると「離れた」が来ず、見本が残る。
  useEffect(() => { if (!inTable) preview(null); }, [inTable]);
  const mermaid = () => act(insert("```mermaid\ngraph TD\n  A[開始] --> B[次の処理]\n```"));
  const openForm = (kind: "link" | "image") => { setForm(kind); setUrl(""); setAlt(""); };
  const paste = async (view: EditorView) => {
    if (props.host.paste) { view.focus(); await props.host.paste(); return; }
    try {
      const [item] = await navigator.clipboard.read();
      const read = async (type: string) => item?.types.includes(type) ? (await item.getType(type)).text() : "";
      const html = await read("text/html");
      view.focus();
      if (html) view.pasteHTML(html); else view.pasteText(await read("text/plain"));
    } catch { props.onNotice("この画面ではメニューから貼り付けられません。Ctrl+V を使ってください"); view.focus(); }
  };
  const openMenu = (event: ReactMouseEvent) => {
    const instance = editor.current;
    if (!instance || (event.target instanceof Element && event.target.closest("input, .mdk-zoom, .mdk-comment-card"))) return;
    event.preventDefault();
    const view = instance.ctx.get(editorViewCtx);
    // メニューのキーで開くと座標が無いので、カーソルの所に出す。
    const keyboard = event.clientX <= 0 && event.clientY <= 0;
    const caret = view.coordsAtPos(view.state.selection.head);
    const at = keyboard ? { left: caret.left, top: caret.bottom } : { left: event.clientX, top: event.clientY };
    if (!keyboard) {
      const gap = props.readOnly ? null : gapAtEvent(view, event.nativeEvent);
      const hit = view.posAtCoords(at);
      const kept = hit && !view.state.selection.empty && view.state.selection.ranges.some((range) => range.$from.pos <= hit.pos && hit.pos <= range.$to.pos);
      if (gap !== null) enterGap(view, gap);
      else if (hit && !kept) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(hit.pos))));
    }
    view.focus();
    const { state } = view;
    const chosen = !state.selection.empty;
    const editable = !props.readOnly;
    const inCode = inCodeBlock(state);
    const cell = isInTable(state);
    const clip: MenuItem[] = [];
    if (chosen && editable) clip.push({ label: "切り取り", icon: Scissors, hint: "Ctrl+X", run: () => { view.focus(); document.execCommand("cut"); } });
    if (chosen) clip.push({ label: "コピー", icon: Copy, hint: "Ctrl+C", run: () => { view.focus(); document.execCommand("copy"); } });
    if (editable) clip.push({ label: "貼り付け", icon: ClipboardPaste, hint: "Ctrl+V", run: () => void paste(view) });
    const decorate: MenuItem[] = !chosen || inCode || !editable ? [] : [
      { label: "太字", icon: Bold, hint: "Ctrl+B", run: () => command(toggleStrongCommand) },
      { label: "斜体", icon: Italic, hint: "Ctrl+I", run: () => command(toggleEmphasisCommand) },
      { label: "打ち消し", icon: Strikethrough, run: () => command(toggleStrikethroughCommand) },
      { label: "行内コード", icon: Code, run: () => command(toggleInlineCodeCommand) },
      ...(cell ? [] : [{ label: "コードブロック", icon: SquareCode, run: code }]),
      { label: "リンクにする…", icon: Link, run: () => openForm("link") },
    ];
    const tables: MenuItem[] = !cell || !editable ? [] : tableEdits.map(([kind, label]) => ({
      label, icon: tableIcons[kind], danger: kind.startsWith("delete"), run: () => table(kind), preview: (on) => preview(on ? kind : null),
    }));
    // セルの中には段落しか置けないので、表の中では画像だけを出す。
    const blocks: MenuItem[] = chosen || inCode || !editable ? [] : [
      { label: "画像を挿入…", icon: Image, run: () => openForm("image") },
      ...(cell ? [] : [
        { label: "表を挿入（3×3）", icon: Table2, run: () => command(insertTableCommand, { row: 3, col: 3 }) },
        { label: "箇条書き", icon: List, run: () => command(toggleBulletListCommand) },
        { label: "番号付きリスト", icon: ListOrdered, run: () => command(toggleOrderedListCommand) },
        { label: "タスクリスト", icon: ListTodo, run: () => command(toggleTaskListCommand) },
        { label: "引用", icon: QuoteIcon, run: () => command(toggleBlockquoteCommand) },
        { label: "コードブロック", icon: SquareCode, run: code },
        { label: "Mermaid の図", icon: Workflow, run: mermaid },
        { label: "横線", icon: Minus, run: () => command(insertHrCommand) },
      ]),
    ];
    const mark = event.target instanceof Element ? event.target.closest(".mdk-comment") : null;
    const notes: MenuItem[] = !editable ? [] : [
      ...(mark ? [{ label: "このコメントに返信", icon: MessageSquareReply, run: () => comments.current?.open(mark, true) }] : []),
      ...(inCode ? [{ label: "コードブロックを解除（ただの文字にする）", icon: SquareCode, run: code }] : []),
      { label: "コメントを追加", icon: MessageSquarePlus, hint: "Ctrl+Alt+M", run: comment },
    ];
    const sections = [{ title: "編集", items: clip }, { title: "コメント", items: notes }, { title: "文字の装飾", items: decorate }, { title: "表", items: tables }, { title: "挿入", items: blocks }];
    if (sections.some((section) => section.items.length)) setMenu({ x: at.left, y: at.top, sections });
  };
  const button = (title: string, Icon: typeof Bold | typeof QuoteIcon, run: () => void, disabled = false, kind?: TableEdit, pressed?: boolean) => <button key={title} aria-pressed={pressed} type="button" className="mdk-tool" title={title} aria-label={title}
    disabled={!ready || props.readOnly || disabled} onMouseDown={(e) => e.preventDefault()} onClick={run}
    onPointerEnter={kind && (() => preview(kind))} onPointerLeave={kind && (() => preview(null))} onFocus={kind && (() => preview(kind))} onBlur={kind && (() => preview(null))}><Icon aria-hidden /></button>;
  return <div className="mdk-rich-editor" onKeyDown={(e) => {
    e.stopPropagation();
    if (!e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); props.onSave(); }
  }}>
    <div className="mdk-toolbar-box"><div className="mdk-toolbar" role="toolbar" aria-label="書式" data-context={inTable || inComment || undefined}>
      <select aria-label="段落の種類" value={heading} disabled={!ready || props.readOnly} onChange={(e) => {
        const level = Number(e.target.value);
        if (level === CODE || heading === CODE) code();
        if (level === CODE) return;
        if (level) command(wrapInHeadingCommand, level); else command(turnIntoTextCommand);
      }}><option value={0}>本文</option>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>見出し {n}</option>)}<option value={CODE} disabled={inTable}>コードブロック</option></select>
      <div className="mdk-tools" role="group" aria-label="文字の装飾">
        {button("太字（Ctrl+B）", Bold, () => command(toggleStrongCommand))}
        {button("斜体（Ctrl+I）", Italic, () => command(toggleEmphasisCommand))}
        {button("打ち消し", Strikethrough, () => command(toggleStrikethroughCommand))}
        {button("リンク", Link, () => { setForm(form === "link" ? null : "link"); setUrl(""); })}
        {button("行内コード", Code, () => command(toggleInlineCodeCommand))}
        {button(heading === CODE ? "コードブロックを解除（ただの文字にする）" : "コードブロック", SquareCode, code, inTable, undefined, heading === CODE)}
      </div>
      <div className="mdk-tools mdk-not-in-cell" role="group" aria-label="段落">
        {button("箇条書き", List, () => command(toggleBulletListCommand))}
        {button("番号付きリスト", ListOrdered, () => command(toggleOrderedListCommand))}
        {button("タスクリスト", ListTodo, () => command(toggleTaskListCommand))}
        {button("引用", QuoteIcon, () => command(toggleBlockquoteCommand))}
      </div>
      <div className="mdk-tools" role="group" aria-label="挿入">
        <span className="mdk-not-in-cell">{button("表を挿入（3×3）", Table2, () => command(insertTableCommand, { row: 3, col: 3 }))}</span>
        {button("画像", Image, () => { setForm(form === "image" ? null : "image"); setUrl(""); setAlt(""); })}
        <span className="mdk-not-in-cell">{button("Mermaid", Workflow, mermaid)}</span>
        <span className="mdk-not-in-cell">{button("横線", Minus, () => command(insertHrCommand))}</span>
        {button("コメントを追加（Ctrl+Alt+M）", MessageSquarePlus, comment)}
      </div>
      {/* いる場所だけで使う道具は、元に戻すの左に出す。元に戻す・やり直すの位置は動かさない。 */}
      <div className="mdk-tools-end">
        {/* コメントを書いている間も、本文のカーソルは表の中に残ることがある。今いる方だけを出す。 */}
        {inComment && <div className="mdk-tools" role="group" aria-label="コメントの操作">
          {button("返信を追記（Ctrl+Enter）", MessageSquareReply, () => comments.current?.reply())}
        </div>}
        {inTable && !inComment && <div className="mdk-tools" role="group" aria-label="表の操作">
          {tableEdits.map(([kind, label]) => button(label, tableIcons[kind], () => table(kind), false, kind))}
        </div>}
        <div className="mdk-tools" role="group" aria-label="履歴">
          {button("元に戻す", Undo2, () => command(undoCommand))}
          {button("やり直す", Redo2, () => command(redoCommand))}
        </div>
      </div>
    </div></div>
    {form && <form className="mdk-insert-form" onSubmit={(e) => {
      e.preventDefault();
      if (!url.trim()) return;
      if (form === "link") command(setLinkCommand, { href: url.trim() });
      else command(insertImageCommand, { src: url.trim(), alt });
      setForm(null);
    }}>
      <input autoFocus aria-label={form === "link" ? "リンクの URL" : "画像の URL・相対パス"} placeholder={form === "link" ? "URL" : "URL・相対パス"} value={url} onChange={(e) => setUrl(e.target.value)} />
      {form === "image" && <input aria-label="画像の代替文字" placeholder="代替文字" value={alt} onChange={(e) => setAlt(e.target.value)} />}
      <button type="submit">挿入</button><button type="button" onClick={() => setForm(null)}>閉じる</button>
    </form>}
    {error && <div className="mdk-message" role="alert"><span>{error}</span>{props.onSource && <button type="button" onClick={props.onSource}>ソースで編集</button>}</div>}
    <div ref={attachScroller} className="mdk-rich-scroll" onContextMenu={openMenu}
      // 右ボタンを押した時点でブラウザが選択を動かすと、選んだ範囲へのメニューを出せない。
      onMouseDownCapture={(e) => { if (e.button === 2) { e.preventDefault(); e.stopPropagation(); } }}><div ref={attachRoot} />
      <CommentLayer ref={comments} mode={props.comments} onActive={setInComment}
        onEdit={props.readOnly ? undefined : (mark, text) => changeComment(mark, (view, pos) => { const tr = editComment(view.state, pos, text); if (tr) view.dispatch(tr); })}
        onRemove={props.readOnly ? undefined : (mark) => changeComment(mark, (view, pos) => { const tr = removeComment(view.state, pos); if (tr) view.dispatch(tr); })}
        onLeave={() => editor.current?.action((ctx) => ctx.get(editorViewCtx).focus())} /></div>
    {menu && <ContextMenu menu={menu} onClose={(restore) => { setMenu(null); preview(null); if (restore) editor.current?.action((ctx) => ctx.get(editorViewCtx).focus()); }} />}
    {zoom !== null && <ZoomView url={zoom} onClose={() => setZoom(null)} />}
  </div>;
}

