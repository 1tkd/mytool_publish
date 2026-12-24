import { DOMSerializer, Fragment, type Node } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey, type EditorState } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { commentText } from "../core/comments.ts";
import { words } from "../core/diff.ts";
import { isDiagram } from "./diagramCaret.ts";
import { DIAGRAM, diffUnits, type Op, type Token, type Unit } from "../core/treeDiff.ts";

interface At { node: Node; from: number; to: number }

/** エディタが付け直す値（番号・見出しの ID など）は、中身の違いに数えない。 */
const DERIVED = new Set(["id", "label", "order", "spread"]);
const keys = new WeakMap<Node, string>();
function keyOf(node: Node): string {
  let key = keys.get(node);
  if (key === undefined) {
    const parts = [node.type.name, node.text ?? "", JSON.stringify(Object.entries(node.attrs).filter(([name]) => !DERIVED.has(name))), node.marks.map((mark) => JSON.stringify(mark)).join("")];
    node.forEach((child) => parts.push(keyOf(child)));
    keys.set(node, key = `(${parts.join("\0")})`);
  }
  return key;
}
const noteOf = (node: Node) => node.type.name === "html" ? commentText(String(node.attrs.value)) : null;
const textOf = (node: Node) => node.textBetween(0, node.content.size, "\n", (leaf) => noteOf(leaf) ?? "");

function unitsOf(parent: Node, start: number): Unit<At>[] {
  const units: Unit<At>[] = [];
  parent.forEach((node, offset) => {
    const from = start + offset;
    const ref = { node, from, to: from + node.nodeSize };
    // 仮の行など、まだ何も書いていない段落。
    if (node.type.name === "paragraph" && !node.content.size && parent.type.name === "doc") return;
    const unit: Unit<At> = { key: keyOf(node), type: isDiagram(node) ? DIAGRAM : node.type.name + (node.attrs.level ?? ""), text: textOf(node), ref };
    if (node.isTextblock) {
      const tokens: Token<At>[] = [];
      node.forEach((child, at) => {
        let pos = from + 1 + at;
        const sign = child.marks.map((mark) => JSON.stringify(mark)).join("");
        if (!child.isText) { tokens.push({ key: keyOf(child), note: noteOf(child) !== null, ref: { node: child, from: pos, to: pos + child.nodeSize } }); return; }
        for (const word of words(child.text!)) {
          tokens.push({ key: `${sign}\0${word}`, ref: { node: child.cut(pos - from - 1 - at, pos - from - 1 - at + word.length), from: pos, to: pos + word.length } });
          pos += word.length;
        }
      });
      unit.children = [{ key: unit.key, type: "", text: unit.text, ref: { node, from: from + 1, to: ref.to - 1 }, tokens }];
    } else if (!node.isLeaf) unit.children = unitsOf(node, from + 1);
    units.push(unit);
  });
  return units;
}

/** 消した物の見た目。画像を読みに行かないよう、画面と別の文書で作ってから持ってくる。 */
function ghost(nodes: Node[], inline: boolean): HTMLElement {
  const inert = document.implementation.createHTMLDocument("");
  const box = inert.createElement(inline ? "del" : "div");
  box.append(DOMSerializer.fromSchema(nodes[0].type.schema).serializeFragment(Fragment.from(nodes), { document: inert }));
  if (!inline && isDiagram(nodes[0])) { box.className = "mdk-del"; box.textContent = "〔Mermaid の図〕"; return document.adoptNode(box); }
  // 空白には線を引かないので、言葉ごとに包む。
  const texts = inert.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  while (texts.nextNode()) if (!texts.currentNode.parentElement?.closest('[data-type="html"]')) found.push(texts.currentNode as Text);
  for (const text of found) text.replaceWith(...text.data.split(/(\s+)/).filter(Boolean).map((part) => { if (!part.trim()) return part; const cut = inert.createElement("span"); cut.className = "mdk-cut"; cut.textContent = part; return cut; }));
  for (const image of box.querySelectorAll("img")) image.replaceWith(`〔画像: ${image.getAttribute("alt") ?? ""}〕`);
  for (const html of box.querySelectorAll<HTMLElement>('[data-type="html"]')) {
    const note = commentText(html.textContent ?? "");
    if (note !== null) html.replaceWith(`〔コメント: ${note}〕`);
  }
  for (const element of box.querySelectorAll("*")) { element.removeAttribute("id"); element.removeAttribute("href"); element.removeAttribute("src"); }
  // 表の行・セルとリストの項目は、外に枠を足すと表が崩れる。
  const only = box.firstElementChild;
  const dom = !inline && box.childNodes.length === 1 && only && /^(TR|TD|TH|LI)$/.test(only.tagName) ? only as HTMLElement : box;
  dom.classList.add("mdk-del");
  return document.adoptNode(dom);
}

export interface Change { kind: "add" | "del" | "diagram"; /** 図だけが持つ、前のソース。足した図なら空 */ before?: string; from: number; to: number; inline: boolean; nodes: Node[] }
/** 今の文書のどこに何を重ねるか。画面なしで試せるよう、装飾にする前の形で返す。 */
export function changesOf(before: Node, doc: Node): Change[] {
  const found: Change[] = [];
  const diagram = ({ node, from, to }: At, before: string) => { found.push({ kind: "diagram", before, from, to, inline: false, nodes: [node] }); };
  const put = (kind: "add" | "del", ref: At, pos: number, inline: boolean) => {
    const [from, to] = kind === "add" ? [ref.from, ref.to] : [pos, pos];
    const last = found.at(-1);
    if (inline && last?.inline && last.kind === kind && last.to === from) { last.to = to; last.nodes.push(ref.node); }
    else found.push({ kind, from, to, inline, nodes: [ref.node] });
  };
  const walk = (ops: Op<At>[], start: number) => {
    let pos = start;
    for (const op of ops) {
      if (op.kind === "words") {
        let at = op.now.ref.from;
        for (const { kind, token } of op.ops) {
          if (kind !== "same") put(kind, token.ref, at, true);
          if (kind !== "del") at = token.ref.to;
        }
      } else if (op.kind === "into") { if (op.now.type === DIAGRAM) diagram(op.now.ref, op.old.text); walk(op.ops, op.now.ref.from + 1); }
      else if (op.kind === "del") put("del", op.old.ref, pos, false);
      else if (op.kind === "add" && op.now.type === DIAGRAM) diagram(op.now.ref, "");
      else if (op.kind === "add") put("add", op.now.ref, pos, false);
      if (op.kind !== "del") pos = op.now.ref.to;
    }
  };
  walk(diffUnits(unitsOf(before, 0), unitsOf(doc, 0)), 0);
  return found;
}

const key = new PluginKey<DecorationSet>("mdkit-changes");
/** 比べる相手が変わった・見せるのをやめたとき。 */
export const refreshChanges = (state: EditorState) => state.tr.setMeta(key, true).setMeta("addToHistory", false);

export function richChanges(getBefore: () => Node | null): Plugin {
  let view: EditorView | null = null;
  const draw = (doc: Node) => {
    const before = getBefore();
    if (!before) return DecorationSet.empty;
    return DecorationSet.create(doc, changesOf(before, doc).map((change) => change.kind === "del"
      ? Decoration.widget(change.from, () => ghost(change.nodes, change.inline), { side: -1, ignoreSelection: true, key: `del${change.inline}${change.nodes.map(keyOf).join("")}` })
      : change.kind === "diagram" ? Decoration.node(change.from, change.to, {}, { diagram: change.before })
      : change.inline ? Decoration.inline(change.from, change.to, { class: "mdk-add" }) : Decoration.node(change.from, change.to, { class: "mdk-add" })));
  };
  return new Plugin<DecorationSet>({
    key,
    state: {
      init: (_config, state) => draw(state.doc),
      apply(tr, old) {
        if (tr.getMeta(key)) return draw(tr.doc);
        if (!tr.docChanged) return old;
        // 変換中の文字の周りを描き直すと、IME の変換が途切れる。終わってから比べ直す。
        return view?.composing ? old.map(tr.mapping, tr.doc) : draw(tr.doc);
      },
    },
    view: (next) => { view = next; return { destroy: () => { view = null; } }; },
    props: {
      decorations: (state) => key.getState(state),
      handleDOMEvents: { compositionend: () => { setTimeout(() => { if (view && !view.isDestroyed && !view.composing) view.dispatch(refreshChanges(view.state)); }, 80); return false; } },
    },
  });
}
