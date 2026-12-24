import type { Node } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey, NodeSelection, TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";

const FRONT_MATTER = new Set(["yaml", "toml"]);
const isText = (node: Node | null) => node?.type.name === "paragraph" || node?.type.name === "heading";

/**
 * 表・コード・リストなどが文書の端にあるか隣り合っていて、間に文字を置く段落が無い位置。
 * 段落と見出しは端で Enter を押せば行を増やせるので数えない。
 */
export function gapPositions(doc: Node): number[] {
  const result: number[] = [];
  let before: Node | null = null;
  doc.forEach((node, pos) => {
    // front matter は先頭にあるときだけ効く。前に行を作らせると、ただの横線と本文に化ける。
    if (!isText(before) && !isText(node) && !(pos === 0 && FRONT_MATTER.has(node.type.name))) result.push(pos);
    before = node;
  });
  if (before && !isText(before)) result.push(doc.content.size);
  return result;
}

// 仮の行の位置。中身が空のまま離れたら消すために覚える。
const key = new PluginKey<number | null>("mdkit-gaps");

/** 仮の行を本物の空の段落に替えて、カーソルを入れる。 */
export function openGap(state: EditorState, pos: number): Transaction {
  const tr = state.tr.insert(pos, state.schema.nodes.paragraph.create());
  // 行を開けただけでは編集と数えない。「元に戻す」で空の行だけが出入りするのを避ける。
  return tr.setSelection(TextSelection.create(tr.doc, pos + 1)).setMeta(key, pos).setMeta("addToHistory", false).scrollIntoView();
}

function emptyLine(state: EditorState): { from: number; to: number } | null {
  const pos = key.getState(state);
  if (pos === null || pos === undefined) return null;
  const node = state.doc.nodeAt(pos);
  return node?.type.name === "paragraph" && node.content.size === 0 && state.doc.childCount > 1 ? { from: pos, to: pos + node.nodeSize } : null;
}

/** 書かれなかった仮の行を消す。残すと、保存で空行の印（<br />）が本文に入るため。 */
export function closeEmptyGap(state: EditorState): Transaction | null {
  const line = emptyLine(state);
  return line && state.tr.delete(line.from, line.to).setMeta(key, null).setMeta("addToHistory", false);
}

/** カーソルが塊の端の行にあるとき、上下キーで入れる仮の行の位置。 */
export function gapFrom(state: EditorState, dir: "up" | "down"): number | null {
  const { selection } = state;
  const down = dir === "down";
  let pos: number;
  if (selection instanceof NodeSelection && selection.$from.depth === 0) pos = down ? selection.to : selection.from;
  else {
    const at = down ? selection.$to : selection.$from;
    if (!selection.empty || at.depth === 0) return null;
    for (let depth = at.depth - 1; depth > 0; depth--) {
      const parent = at.node(depth);
      // 表の中の横の位置は問わない。どの列にいても、端の行なら外へ出る。
      if (/^table_(header_)?row$/.test(parent.type.name)) continue;
      if (at.index(depth) !== (down ? parent.childCount - 1 : 0)) return null;
    }
    pos = down ? at.after(1) : at.before(1);
  }
  return gapPositions(state.doc).includes(pos) ? pos : null;
}

export function handleGapKey(view: EditorView, event: KeyboardEvent): boolean {
  if (event.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || !view.editable) return false;
  const dir = event.key === "ArrowDown" ? "down" : event.key === "ArrowUp" ? "up" : null;
  if (!dir) return false;
  const pos = gapFrom(view.state, dir);
  // 折り返した行の途中では、普通に 1 行動かす。
  if (pos === null || (!(view.state.selection instanceof NodeSelection) && !view.endOfTextblock(dir))) return false;
  event.preventDefault();
  view.dispatch(openGap(view.state, pos));
  return true;
}

export function enterGap(view: EditorView, pos: number): void {
  // 別の仮の行が空で開いていると、片付けで位置がずれる。先に消してから対応する位置へ開く。
  const close = closeEmptyGap(view.state);
  if (close) view.dispatch(close);
  const target = close ? close.mapping.map(pos) : pos;
  if (gapPositions(view.state.doc).includes(target)) view.dispatch(openGap(view.state, target));
  view.focus();
}

/** 仮の行か、最後の塊より下の余白を指していれば、その位置。 */
export function gapAtEvent(view: EditorView, event: MouseEvent): number | null {
  const gaps = gapPositions(view.state.doc);
  const element = event.target instanceof Element ? event.target.closest(".mdk-gap") : null;
  if (element) { const pos = view.posAtDOM(element, 0); return gaps.includes(pos) ? pos : null; }
  const end = view.state.doc.content.size;
  const last = view.dom.lastElementChild;
  return last && event.clientY > last.getBoundingClientRect().bottom && gaps.includes(end) ? end : null;
}

function line(view: EditorView, getPos: () => number | undefined, edge: boolean): HTMLElement {
  const element = document.createElement("div");
  element.className = edge ? "mdk-gap mdk-gap-edge" : "mdk-gap";
  element.contentEditable = "false";
  element.title = "ここに行を追加";
  element.dataset.label = "ここに入力";
  element.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || !view.editable) return;
    event.preventDefault();
    const pos = getPos();
    if (pos !== undefined) enterGap(view, pos);
  });
  return element;
}

/** 表などの前後に、文書には入らない仮の行を出す。選ばれたときだけ本物の段落にする。 */
export function richGaps(): Plugin<number | null> {
  let previous: Node | null = null;
  let decorations = DecorationSet.empty;
  return new Plugin<number | null>({
    key,
    state: {
      init: () => null,
      apply(tr, value) {
        const next = tr.getMeta(key) as number | null | undefined;
        if (next !== undefined) return next;
        if (value === null || !tr.docChanged) return value;
        const mapped = tr.mapping.mapResult(value, 1);
        return mapped.deletedAfter ? null : mapped.pos;
      },
    },
    appendTransaction(_transactions, _before, state) {
      const at = emptyLine(state);
      if (!at || (state.selection.from >= at.from && state.selection.to <= at.to)) return null;
      return closeEmptyGap(state);
    },
    props: {
      decorations(state) {
        if (previous === state.doc) return decorations;
        previous = state.doc;
        const end = state.doc.content.size;
        decorations = DecorationSet.create(state.doc, gapPositions(state.doc).map((pos) => {
          const edge = pos === 0 || pos === end;
          return Decoration.widget(pos, (view, getPos) => line(view, getPos, edge), {
            key: edge ? "mdk-gap-edge" : "mdk-gap", side: pos === end ? 1 : -1, ignoreSelection: true, stopEvent: () => true,
          });
        }));
        return decorations;
      },
      handleDOMEvents: {
        mousedown(view, event) {
          // 本文の下の余白を押したら続きを書く、という期待に合わせる。既定では表の最後のセルへ入る。
          const pos = event.button === 0 && view.editable && event.target === view.dom ? gapAtEvent(view, event) : null;
          if (pos === null) return false;
          event.preventDefault();
          enterGap(view, pos);
          return true;
        },
      },
    },
  });
}
