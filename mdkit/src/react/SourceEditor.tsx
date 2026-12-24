import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, drawSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { defaultHighlightStyle, HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { markdown } from "@codemirror/lang-markdown";
import { search, searchKeymap } from "@codemirror/search";
import "./mdkit.css";

/** 位置の数え方は position.ts と同じ。 */
export interface SourceEditorHandle { top(): number; reveal(line: number): void }
interface Props {
  value: string;
  onChange(value: string): void;
  readOnly?: boolean;
  onTopLine?(line: number): void;
  onSave?(): void;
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
          markdown(), history(), search(), lineNumbers(), drawSelection(), EditorView.lineWrapping,
          syntaxHighlighting(HighlightStyle.define(defaultHighlightStyle.specs.map((rule) => ({ ...rule, color: rule.color ? "var(--primary, #0969da)" : undefined })))),
          access.current.of(EditorState.readOnly.of(!!current.current.readOnly)),
          keymap.of([{ key: "Mod-s", run: () => { current.current.onSave?.(); return true; } }, ...defaultKeymap, ...historyKeymap, ...searchKeymap]),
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
    reveal(line) {
      const view = editor.current;
      if (!view) return;
      const target = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, Math.floor(line))));
      // 画面に無い行の高さは推測なので、px ではなく文字の位置で頼む。折り返した長い行は、行の中の割合で近い文字へ。
      const at = target.from + Math.floor((line - Math.floor(line)) * target.length);
      view.dispatch({ effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 0 }) });
    },
  }), []);
  useEffect(() => {
    const view = editor.current;
    if (!view || props.value === view.state.doc.toString()) return;
    // 自分の入力では dispatch しない。IME の変換と履歴を途切れさせないため。
    replacing.current = true;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: props.value } });
    replacing.current = false;
  }, [props.value]);
  useEffect(() => { editor.current?.dispatch({ effects: access.current.reconfigure(EditorState.readOnly.of(!!props.readOnly)) }); }, [props.readOnly]);
  return <div ref={root} className="mdk-source-editor" onKeyDown={(e) => {
    e.stopPropagation();
    if (!e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); props.onSave?.(); }
  }} />;
}
