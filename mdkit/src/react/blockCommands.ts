import { Fragment, type Node } from "@milkdown/kit/prose/model";
import { TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { CellSelection, isInTable } from "@milkdown/kit/prose/tables";
import type { EditorView } from "@milkdown/kit/prose/view";

export const inCodeBlock = (state: EditorState): boolean => !!state.selection.$from.parent.type.spec.code;

/** 選んだ段落を 1 つのコードブロックにする。コードブロックの中なら、ただの文字に戻す。 */
export function toggleCodeBlock(state: EditorState): Transaction | null {
  const { $from, $to } = state.selection;
  const { paragraph, hardbreak, code_block: code } = state.schema.nodes;
  if (inCodeBlock(state)) {
    // 空行で段落に分け、それ以外の改行は見たまま残す。行頭の字下げは md の段落では表せない。
    const blocks = $from.parent.textContent.split(/\n[ \t]*\n+/).map((block) => {
      const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
      return paragraph.create(null, lines.flatMap((line, index) => index ? [hardbreak.create(), state.schema.text(line)] : [state.schema.text(line)]));
    }).filter((node) => node.content.size);
    const from = $from.before();
    const tr = state.tr.replaceWith(from, $from.after(), blocks.length ? blocks : paragraph.create());
    return tr.setSelection(TextSelection.near(tr.doc.resolve(from + 1))).scrollIntoView();
  }
  if (isInTable(state)) return null;
  const range = $from.blockRange($to);
  if (!range) return null;
  const lines: string[] = [];
  for (let index = range.startIndex; index < range.endIndex; index++) {
    const node = range.parent.child(index);
    if (!node.isTextblock) return null;
    lines.push(node.textBetween(0, node.content.size, "\n", (leaf: Node) => leaf.type.name === "hardbreak" ? "\n" : leaf.type.name === "html" ? String(leaf.attrs.value) : ""));
  }
  if (!range.parent.canReplaceWith(range.startIndex, range.endIndex, code)) return null;
  const text = lines.join("\n");
  const tr = state.tr.replaceWith(range.start, range.end, code.create(null, text ? Fragment.from(state.schema.text(text)) : null));
  return tr.setSelection(TextSelection.create(tr.doc, range.start + 1 + text.length)).scrollIntoView();
}

/** 表のセルの中の改行。md では `<br>` で書く。 */
export function breakInCell(state: EditorState): Transaction | null {
  if (!isInTable(state)) return null;
  // セルをまとめて選んでいるときに置き換えると、選んだ中身が消える。
  if (state.selection instanceof CellSelection || !state.selection.$from.parent.inlineContent) return state.tr;
  return state.tr.replaceSelectionWith(state.schema.nodes.hardbreak.create(), false).scrollIntoView();
}

/** 既定の Enter は表の外へ出る。日本語の確定で続けて押しやすいので、セルの中の改行にする。外へは Ctrl+Enter か矢印キー。 */
export function handleCellEnter(view: EditorView, event: KeyboardEvent): boolean {
  // keyCode 229 は変換中のキー。isComposing が先に下りる環境がある。
  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey || !view.editable) return false;
  const tr = breakInCell(view.state);
  if (!tr) return false;
  event.preventDefault();
  if (tr.docChanged) view.dispatch(tr);
  return true;
}
