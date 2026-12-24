import { toggleMark } from "@milkdown/kit/prose/commands";
import type { EditorState, Transaction } from "@milkdown/kit/prose/state";

export const styleNames = ["strong", "emphasis", "strike_through", "inlineCode", "link"] as const;
export type StyleName = (typeof styleNames)[number];

/** 選んだ文字の全部にその装飾が付いているか。選んでいなければ、次に打つ文字に付くか。 */
export function styleOn(state: EditorState, name: StyleName): boolean {
  const type = state.schema.marks[name], { empty, ranges, $from } = state.selection;
  if (empty) return !!type.isInSet(state.storedMarks ?? $from.marks());
  let seen = false, all = true;
  for (const { $from: from, $to: to } of ranges) state.doc.nodesBetween(from.pos, to.pos, (node, pos) => {
    // 語の間の空白だけ装飾が無くても、見た目には全部に付いている。
    if (!node.isText || !node.text!.slice(Math.max(0, from.pos - pos), to.pos - pos).trim()) return;
    seen = true;
    if (!type.isInSet(node.marks)) all = false;
  });
  return seen && all;
}
export const stylesOf = (state: EditorState): StyleName[] => styleNames.filter((name) => styleOn(state, name));

/**
 * ボタンの見た目どおりに切り替える。選択状態なら外し、そうでなければ全部に付ける。
 * 部品の既定は、一部にでも付いていれば外すので、選択状態でないボタンを押して装飾が消えてしまう。
 */
export function toggleStyle(state: EditorState, name: Exclude<StyleName, "link">, dispatch: (tr: Transaction) => void): boolean {
  const type = state.schema.marks[name], on = styleOn(state, name);
  if (name !== "inlineCode" || on || state.selection.empty) return toggleMark(type, null, { removeWhenPresent: on })(state, dispatch);
  // 行内コードの中には、ほかの装飾を書けない。
  if (!toggleMark(type)(state)) return false;
  const tr = state.tr;
  for (const { $from, $to } of state.selection.ranges) tr.removeMark($from.pos, $to.pos).addMark($from.pos, $to.pos, type.create());
  dispatch(tr.scrollIntoView());
  return true;
}

/** 装飾のキー。Ctrl+Shift+X のほか、部品が持つ Ctrl+Alt+X も効く。 */
export function styleOfKey(event: KeyboardEvent): Exclude<StyleName, "link"> | null {
  if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return null;
  const key = event.key.toLowerCase();
  if (event.shiftKey) return key === "x" ? "strike_through" : null;
  return key === "b" ? "strong" : key === "i" ? "emphasis" : key === "e" ? "inlineCode" : null;
}
