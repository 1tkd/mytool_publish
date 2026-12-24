import type { Element, ElementContent, Root } from "hast";
import type { Node } from "@milkdown/kit/prose/model";
import { Plugin, TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { isInTable } from "@milkdown/kit/prose/tables";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { commentHtml, commentText } from "../core/comments.ts";

export const commentModes = ["balloon", "inline", "hidden"] as const;
export type CommentMode = (typeof commentModes)[number];
/** 値・名前・説明 */
export const commentLabels: [CommentMode, string, string][] = [["balloon", "吹き出し", "右側に吹き出しで並べる"], ["inline", "その場", "本文の中に、コメントと分かる見た目で出す"], ["hidden", "隠す", "コメントを出さない（文書からは消えない）"]];
export const commentModeOf = (raw: string | null): CommentMode => commentModes.find((mode) => mode === raw) ?? "balloon";

const NO_TEXT_PARENT = new Set(["table", "thead", "tbody", "tfoot", "tr", "ul", "ol", "colgroup"]);
/** 消毒の後で、コメントを印の要素に替える。先に替えると、本文の HTML が同じ印を騙れる。 */
export function rehypeComments() {
  return (tree: Root) => {
    const visit = (parent: Root | Element) => {
      parent.children = (parent.children as ElementContent[]).flatMap((node): ElementContent[] => {
        if (node.type === "element") visit(node);
        if (node.type !== "comment") return [node];
        if (parent.type === "element" && NO_TEXT_PARENT.has(parent.tagName)) return [];
        const text = commentText(`<!--${node.value}-->`) ?? "";
        const mark: Element = { type: "element", tagName: "span", position: node.position, children: [],
          properties: { className: ["mdk-comment"], dataMdkComment: text, role: "note", ariaLabel: `コメント: ${text}` } };
        const alone = parent.type === "root" || ["li", "blockquote", "div"].includes(parent.tagName) && !parent.children.some((child) => child.type === "text" && child.value.trim());
        return [alone ? { type: "element", tagName: "div", position: node.position, properties: { className: ["mdk-comment-only"] }, children: [mark] } : mark];
      });
    };
    visit(tree);
  };
}

const textOf = (node: Node) => node.type.name === "html" ? commentText(String(node.attrs.value)) : null;

/** コメントを選択の終わりに足す。`at` は足した node の位置。 */
export function addComment(state: EditorState): { tr: Transaction; at: number } {
  const node = state.schema.nodes.html.create({ value: commentHtml("") });
  let $at = state.selection.$to;
  if (!$at.parent.inlineContent && $at.depth > 0) $at = TextSelection.near($at, -1).$to;
  if (!$at.parent.inlineContent || $at.parent.type.spec.code) {
    // コードの中に書くとコードの一部になるので、後ろに 1 行で置く。
    const pos = $at.depth === 0 ? state.selection.to : $at.after();
    return { tr: state.tr.insert(pos, state.schema.nodes.paragraph.create(null, node)), at: pos + 1 };
  }
  let offset = $at.parentOffset;
  if ($at.parent.type.name === "paragraph" && !isInTable(state)) {
    // 1 文字 = 1 位置になるよう、葉の node も 1 文字で数える。行の先頭を避ける理由は keepCommentsInline と同じ。
    const line = $at.parent.textBetween(0, $at.parent.content.size, undefined, (leaf) => leaf.type.name === "hardbreak" ? "\n" : "\ufffc");
    const end = line.indexOf("\n", offset) < 0 ? line.length : line.indexOf("\n", offset);
    if (!line.slice(line.lastIndexOf("\n", offset - 1) + 1, offset).trim() || offset === 0) offset = end;
  }
  const pos = $at.start() + offset;
  return { tr: state.tr.insert(pos, node), at: pos };
}

export function editComment(state: EditorState, pos: number, text: string): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node || textOf(node) === null || textOf(node) === text.trim()) return null;
  return state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, value: commentHtml(text) });
}

export function removeComment(state: EditorState, pos: number): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node || textOf(node) === null) return null;
  const $pos = state.doc.resolve(pos);
  // コメントだけの行は、行ごと消す。空の段落を残すと、保存で空行の印が本文に入る。
  const alone = $pos.parent.type.name === "paragraph" && $pos.parent.childCount === 1 && $pos.node(-1).childCount > 1;
  return alone ? state.tr.delete($pos.before(), $pos.after()) : state.tr.delete(pos, pos + node.nodeSize);
}

/** コメントだけの段落に印を付ける。「隠す」のとき、空の行として残さないため。 */
export function commentLines(): Plugin {
  let previous: Node | null = null;
  let decorations = DecorationSet.empty;
  return new Plugin({ props: { decorations(state) {
    if (previous === state.doc) return decorations;
    previous = state.doc;
    const found: Decoration[] = [];
    state.doc.descendants((node, pos) => {
      if (node.type.name !== "paragraph") return;
      let only = node.childCount > 0;
      node.forEach((child) => { if (textOf(child) === null) only = false; });
      if (only) found.push(Decoration.node(pos, pos + node.nodeSize, { class: "mdk-comment-only" }));
      return false;
    });
    decorations = DecorationSet.create(state.doc, found);
    return decorations;
  } } });
}
