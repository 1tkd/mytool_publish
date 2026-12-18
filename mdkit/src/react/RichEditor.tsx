import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref, type RefObject } from "react";
import { Editor, defaultValueCtx, rootCtx, editorViewCtx, editorViewOptionsCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import {
  commonmark, turnIntoTextCommand, wrapInHeadingCommand, toggleStrongCommand, toggleEmphasisCommand,
  toggleInlineCodeCommand, toggleBulletListCommand, toggleOrderedListCommand, toggleBlockquoteCommand,
  setLinkCommand, insertImageCommand, createCodeBlockCommand, insertHrCommand, headingIdGenerator,
} from "@milkdown/kit/preset/commonmark";
import {
  gfm, toggleStrikethroughCommand, toggleTaskListCommand, insertTableCommand,
  addRowAfterCommand, addColBeforeCommand, addColAfterCommand, taskCheckboxPlugin,
} from "@milkdown/kit/preset/gfm";
import { history, undoCommand, redoCommand } from "@milkdown/kit/plugin/history";
import { listener, listenerCtx, listenerConfigCtx } from "@milkdown/kit/plugin/listener";
import { clipboard } from "@milkdown/kit/plugin/clipboard";
import { callCommand, replaceAll, insert, $prose, type $Command } from "@milkdown/kit/utils";
import { Plugin } from "@milkdown/kit/prose/state";
import { isInTable } from "@milkdown/kit/prose/tables";
import {
  Bold, Italic, Strikethrough, Code, List, ListOrdered, ListTodo, Quote, Table2, Link,
  Image, SquareCode, Workflow, Minus, Undo2, Redo2, Rows3, Columns3, Trash2,
  ArrowUp, ArrowDown, ArrowLeft, ArrowRight,
} from "lucide-react";
import { matterNodes, configureRichMarkdown } from "./richMarkdown.ts";
import type { MdHost } from "../host.ts";
import { addRowAbove, deleteTablePart } from "./tableCommands.ts";
import { richViews } from "./richViews.tsx";
import { richHeadings } from "./richHeadings.ts";
import { ZoomView } from "./MarkdownView.tsx";
import "./mdkit.css";

export interface RichEditorHandle { flush(): void }
interface Props {
  value: string;
  onChange(value: string): void;
  host: MdHost;
  readOnly?: boolean;
  onHash(hash: string): boolean;
  onSave(): void;
  onNotice(text: string): void;
  onSource?(): void;
  scrollerRef?: RefObject<HTMLDivElement | null>;
  articleRef?: RefObject<HTMLElement | null>;
  ref?: Ref<RichEditorHandle>;
}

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
  const [form, setForm] = useState<"link" | "image" | null>(null);
  const [url, setUrl] = useState("");
  const [alt, setAlt] = useState("");
  const [zoom, setZoom] = useState<string | null>(null);
  const refresh = useRef<() => void>(() => {});
  useImperativeHandle(props.ref, () => ({ flush: () => { editor.current?.action((ctx) => ctx.get(listenerCtx).flush()); } }), []);

  useEffect(() => {
    if (!root.current) return;
    let active = true;
    // StrictMode の作り直し中に、前の非同期 create が次の root を使わないようにする。
    const mount = document.createElement("div");
    root.current.append(mount);
    const views = richViews(() => current.current.host, (hash) => {
      const box = scroller.current;
      if (!root.current || !box) return false;
      for (const id of [`user-content-${hash}`, `user-content-${hash.toLowerCase()}`, hash]) {
        const target = root.current.querySelector(`#${CSS.escape(id)}`);
        if (target) { box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top - 8; return true; }
      }
      return false;
    }, setZoom);
    refresh.current = views.refresh;
    const selection = (ctx: Ctx) => {
      if (!active) return;
      const state = ctx.get(editorViewCtx).state;
      setInTable(isInTable(state));
      setHeading(state.selection.$from.parent.type.name === "heading" ? state.selection.$from.parent.attrs.level : 0);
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
        handleKeyDown: (_view, event) => {
          event.stopPropagation();
          if (!event.isComposing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
            event.preventDefault(); current.current.onSave(); return true;
          }
          return false;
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
      .use($prose(richHeadings))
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
    }).catch(() => { mount.remove(); if (active) setError("直接編集を開けませんでした。ソースで編集できます"); });
    return () => {
      // モード変更直前の入力も下書きへ渡す。遅延中の listener を失わないため。
      if (editor.current === instance) instance.action((ctx) => ctx.get(listenerCtx).flush());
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

  const act = (fn: (ctx: Ctx) => void) => {
    if (!editor.current || props.readOnly) return;
    editor.current.action((ctx) => { fn(ctx); ctx.get(editorViewCtx).focus(); ctx.get(listenerCtx).flush(); });
  };
  const command = <T,>(cmd: $Command<T>, payload?: T) => act(callCommand(cmd.key, payload));
  const remove = (kind: "row" | "col" | "table") => act((ctx) => deleteTablePart(ctx, kind));
  const button = (title: string, Icon: typeof Bold, run: () => void, disabled = false) => <button key={title} type="button" className="mdk-tool" title={title} aria-label={title}
    disabled={!ready || props.readOnly || disabled} onMouseDown={(e) => e.preventDefault()} onClick={run}><Icon aria-hidden /></button>;
  return <div className="mdk-rich-editor" onKeyDown={(e) => {
    e.stopPropagation();
    if (!e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); props.onSave(); }
  }}>
    <div className="mdk-toolbar" role="toolbar" aria-label="書式">
      <select aria-label="段落の種類" value={heading} disabled={!ready || props.readOnly} onChange={(e) => {
        const level = Number(e.target.value);
        if (level) command(wrapInHeadingCommand, level); else command(turnIntoTextCommand);
      }}><option value={0}>本文</option>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>見出し {n}</option>)}</select>
      {button("太字（Ctrl+B）", Bold, () => command(toggleStrongCommand))}
      {button("斜体（Ctrl+I）", Italic, () => command(toggleEmphasisCommand))}
      {button("打ち消し", Strikethrough, () => command(toggleStrikethroughCommand))}
      {button("行内コード", Code, () => command(toggleInlineCodeCommand))}
      {button("箇条書き", List, () => command(toggleBulletListCommand))}
      {button("番号付きリスト", ListOrdered, () => command(toggleOrderedListCommand))}
      {button("タスクリスト", ListTodo, () => command(toggleTaskListCommand))}
      {button("引用", Quote, () => command(toggleBlockquoteCommand))}
      {button("表を挿入（3×3）", Table2, () => command(insertTableCommand, { row: 3, col: 3 }))}
      {button("リンク", Link, () => { setForm(form === "link" ? null : "link"); setUrl(""); })}
      {button("画像", Image, () => { setForm(form === "image" ? null : "image"); setUrl(""); setAlt(""); })}
      {button("コードブロック", SquareCode, () => command(createCodeBlockCommand))}
      {button("Mermaid", Workflow, () => act(insert("```mermaid\ngraph TD\n  A[開始] --> B[次の処理]\n```")))}
      {button("横線", Minus, () => command(insertHrCommand))}
      {button("元に戻す", Undo2, () => command(undoCommand))}
      {button("やり直す", Redo2, () => command(redoCommand))}
    </div>
    {inTable && <div className="mdk-toolbar" role="toolbar" aria-label="表の操作">
      {button("行を上に追加", ArrowUp, () => act(addRowAbove))}
      {button("行を下に追加", ArrowDown, () => command(addRowAfterCommand))}
      {button("列を左に追加", ArrowLeft, () => command(addColBeforeCommand))}
      {button("列を右に追加", ArrowRight, () => command(addColAfterCommand))}
      {button("行を削除", Rows3, () => remove("row"))}
      {button("列を削除", Columns3, () => remove("col"))}
      {button("表を削除", Trash2, () => remove("table"))}
    </div>}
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
    <div ref={attachScroller} className="mdk-rich-scroll"><div ref={attachRoot} /></div>
    {zoom !== null && <ZoomView url={zoom} onClose={() => setZoom(null)} />}
  </div>;
}

