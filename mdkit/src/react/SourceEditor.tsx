import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, drawSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { defaultHighlightStyle, HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { markdown } from "@codemirror/lang-markdown";
import { searchKeymap } from "@codemirror/search";
import type { Finder, FindResult } from "./finder.ts";
import { reportFind, sourceFind, sourceFinder } from "./sourceFind.ts";
import { STEP_AT } from "./position.ts";
import { changeStarts, compareWith, sourceChanges } from "./sourceChanges.ts";
import "./mdkit.css";

/** 位置の数え方は position.ts と同じ。 */
export interface SourceEditorHandle { top(): number; reveal(line: number, hit?: { column: number; match: string }, alignRow?: boolean): void; /** 前（-1）・次（1）の変更へ */ step(direction: -1 | 1): boolean; finder: Finder; focus(): void }
interface Props {
  value: string;
  onChange(value: string): void;
  readOnly?: boolean;
  /** これと比べた変更を重ねて見せる。 */
  before?: string | null;
  onTopLine?(line: number): void;
  onSave?(): void;
  onFind?(result: FindResult): void;
  ref?: Ref<SourceEditorHandle>;
}

export function SourceEditor(props: Props) {
  const root = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const current = useRef(props);
  current.current = props;
  const access = useRef(new Compartment());
  const replacing = useRef(false);
  useLayoutEffect(() => {
    if (!root.current) return;
    const view = new EditorView({
      parent: root.current,
      state: EditorState.create({
        doc: current.current.value,
        extensions: [
          markdown(), history(), sourceFind, reportFind(() => (result) => current.current.onFind?.(result)), lineNumbers(), sourceChanges, drawSelection(), EditorView.lineWrapping,
          syntaxHighlighting(HighlightStyle.define(defaultHighlightStyle.specs.map((rule) => ({ ...rule, color: rule.color ? "var(--primary, #0969da)" : undefined })))),
          access.current.of(EditorState.readOnly.of(!!current.current.readOnly)),
          keymap.of([{ key: "Mod-s", run: () => { current.current.onSave?.(); return true; } }, ...defaultKeymap, ...historyKeymap, ...searchKeymap.filter((item) => /^Mod-(Shift-l|Alt-g|d)$/.test(item.key ?? ""))]),
          EditorView.contentAttributes.of({ "aria-label": "Markdown のソース" }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !replacing.current) current.current.onChange(update.state.doc.toString());
          }),
          EditorView.domEventHandlers({
            // ネイティブの bubble を止めても、同じエディタのキーと IME は処理を続ける。
            keydown: (event) => { event.stopPropagation(); return false; },
            scroll: (_event, view) => {
              const block = view.lineBlockAtHeight(view.scrollDOM.scrollTop);
              current.current.onTopLine?.(view.state.doc.lineAt(block.from).number);
            },
          }),
        ],
      }),
    });
    editor.current = view;
    return () => { editor.current = null; view.destroy(); };
  }, []);
  useImperativeHandle(props.ref, () => ({
    top() {
      const view = editor.current;
      if (!view || view.scrollDOM.scrollTop <= 1) return 1;
      const block = view.lineBlockAtHeight(view.scrollDOM.scrollTop);
      return view.state.doc.lineAt(block.from).number + Math.max(0, Math.min(0.999, (view.scrollDOM.scrollTop - block.top) / block.height));
    },
    reveal(line, hit, alignRow) {
      const view = editor.current;
      if (!view) return;
      const target = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, Math.floor(line))));
      if (hit && target.text.slice(hit.column - 1, hit.column - 1 + hit.match.length) === hit.match) {
        const anchor = target.from + hit.column - 1;
        view.dispatch({ selection: { anchor, head: anchor + hit.match.length }, effects: EditorView.scrollIntoView(anchor, { y: "center" }) });
        view.focus();
        return;
      }
      // 画面に無い行の高さは推測なので、px ではなく文字の位置で頼む。折り返した長い行は、行の中の割合で近い文字へ。
      const at = target.from + Math.floor((line - Math.floor(line)) * target.length);
      view.dispatch({ effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 0 }) });
      if (alignRow) {
        // 長い表では未描画の行の折り返しで高さが変わる。測定後に再度合わせ、
        // ソース側が末尾でスクロールできないときも本文側を指定行へ移動する。
        const doc = view.state.doc;
        requestAnimationFrame(() => {
          if (editor.current !== view || view.state.doc !== doc) return;
          view.scrollDOM.scrollTop = view.lineBlockAt(target.from).top + view.documentPadding.top;
          requestAnimationFrame(() => {
            if (editor.current === view && view.state.doc === doc) current.current.onTopLine?.(target.number);
          });
        });
      }
    },
    step(direction) {
      const view = editor.current;
      if (!view) return false;
      const starts = changeStarts(view.state);
      const margin = view.scrollDOM.clientHeight * STEP_AT;
      const here = view.scrollDOM.scrollTop + margin;
      // 消した行（行の上に挟んだ物）も含めた、かたまりの上端。
      const top = (pos: number) => view.lineBlockAt(pos).top + view.documentPadding.top;
      const target = direction > 0 ? starts.find((pos) => top(pos) > here + 4) : starts.filter((pos) => top(pos) < here - 4).at(-1);
      if (target !== undefined) {
        const go = () => { view.scrollDOM.scrollTop = top(target) - margin; };
        go();
        // 離れた行の高さは推測なので、近くが描かれて測れてから合わせ直す。scrollIntoView は消した行の下を上端とみなすので使わない。
        requestAnimationFrame(() => requestAnimationFrame(() => { if (editor.current === view) go(); }));
      }
      return starts.length > 0;
    },
    finder: sourceFinder(() => editor.current),
    focus() { editor.current?.focus(); },
  }), []);
  useEffect(() => {
    const view = editor.current;
    if (!view || props.value === view.state.doc.toString()) return;
    // 自分の入力では dispatch しない。IME の変換と履歴を途切れさせないため。
    replacing.current = true;
    // 変わった所だけを入れ替える。全部を入れ替えると、カーソルと見ている位置を失う。
    const old = view.state.doc.toString(), next = props.value;
    let head = 0, tail = 0;
    const most = Math.min(old.length, next.length);
    while (head < most && old[head] === next[head]) head++;
    while (tail < most - head && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
    view.dispatch({ changes: { from: head, to: old.length - tail, insert: next.slice(head, next.length - tail) } });
    replacing.current = false;
  }, [props.value]);
  // 本文を入れ替えた後に比べる（上の effect より後に置く）。
  useLayoutEffect(() => { editor.current?.dispatch({ effects: compareWith(props.before ?? null) }); }, [props.before]);
  useEffect(() => { editor.current?.dispatch({ effects: access.current.reconfigure(EditorState.readOnly.of(!!props.readOnly)) }); }, [props.readOnly]);
  return <div ref={root} className="mdk-source-editor" onKeyDown={(e) => {
    e.stopPropagation();
    if (!e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); props.onSave?.(); }
  }} />;
}
