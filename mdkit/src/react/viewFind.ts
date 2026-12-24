import { findAll, pattern, type Query } from "../core/find.ts";
import { PAINT, type Finder, type FindResult } from "./finder.ts";

const SKIP = "button, svg, style, script, .mdk-row-hidden, .mdk-del, .mdk-filter-bar, .mdk-diagram-tools, [hidden]";
const INLINE = new Set(["A", "SPAN", "STRONG", "EM", "B", "I", "CODE", "DEL", "INS", "S", "U", "MARK", "SUP", "SUB", "KBD", "SMALL", "ABBR", "FONT"]);
/** 装飾で分かれた文字をつなぎ、段落ごとに探す。 */
function rangesIn(root: HTMLElement, regexp: RegExp): Range[] {
  const found: Range[] = [];
  let block: Element | null = null, text = "", nodes: { node: Text; at: number }[] = [];
  const finish = () => {
    if (nodes.length) for (const match of findAll(text, regexp)) {
      const place = (at: number) => { const item = nodes.filter((entry) => entry.at <= at).at(-1)!; return [item.node, at - item.at] as const; };
      const range = document.createRange(), [last, end] = place(match.to - 1);
      range.setStart(...place(match.from)); range.setEnd(last, end + 1);
      found.push(range);
    }
    text = ""; nodes = [];
  };
  const visit = (parent: Node, owner: Element) => {
    for (const node of parent.childNodes) {
      if (node instanceof Text) { if (block !== owner) { finish(); block = owner; } nodes.push({ node, at: text.length }); text += node.data; }
      else if (node instanceof Element && !node.matches(SKIP)) {
        if (node.tagName === "BR") text += "\n"; else if (INLINE.has(node.tagName)) visit(node, owner); else { visit(node, node); if (block === node) { finish(); block = null; } }
      }
    }
  };
  visit(root, root); finish();
  return found;
}

/**
 * 表示の画面で探す。色は CSS の Highlight で重ねる。本文は React が持っているので、印の要素を挟むと描き直しで壊れる。
 * 使えない古い画面では、色の代わりに選択で示す。
 */
export function viewFinder(getRoot: () => HTMLElement | null, getBox: () => HTMLElement | null, report: (result: FindResult) => void): Finder & { dispose(): void } {
  const marks = typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : null;
  let query: Query | null = null, ranges: Range[] = [], index = -1, watched: HTMLElement | null = null, timer = 0;
  const paint = () => {
    marks?.delete("mdk-find"); marks?.delete("mdk-find-now");
    if (ranges.length) marks?.set("mdk-find", new Highlight(...ranges.slice(0, PAINT)));
    if (ranges[index]) { const now = new Highlight(ranges[index]); now.priority = 1; marks?.set("mdk-find-now", now); }
    report({ count: ranges.length, index, invalid: !!query?.text && !pattern(query) });
  };
  const search = () => { const root = getRoot(), regexp = query && pattern(query); ranges = root && regexp ? rangesIn(root, regexp) : []; };
  const show = () => {
    const range = ranges[index], element = range?.startContainer.parentElement;
    if (!element) return;
    // たたんだ所にある物は、開かないと見えない。
    for (let fold = element.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) fold.open = true;
    element.scrollIntoView({ block: "center", inline: "nearest" });
    if (!marks) { const selection = getSelection(); selection?.removeAllRanges(); selection?.addRange(range); }
  };
  const observer = new MutationObserver(() => { clearTimeout(timer); timer = window.setTimeout(() => { if (query) { search(); index = ranges.length ? Math.max(0, Math.min(index, ranges.length - 1)) : -1; paint(); } }, 150); });
  const stop = () => { observer.disconnect(); clearTimeout(timer); watched = null; };
  return {
    find(next) {
      const last = ranges[index], before = last?.getBoundingClientRect().top;
      query = next;
      if (!query) {
        stop(); ranges = [];
        if (last) { const selection = getSelection(); selection?.removeAllRanges(); selection?.addRange(last); }
        index = -1; paint();
        return;
      }
      const root = getRoot();
      if (root && watched !== root) { stop(); watched = root; observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class"] }); }
      search();
      // 今指している所か、画面の上端から先の最初の物へ。
      const top = before ?? getBox()?.getBoundingClientRect().top ?? 0;
      index = ranges.findIndex((range) => range.getBoundingClientRect().top >= top - 1);
      if (index < 0 && ranges.length) index = 0;
      paint(); show();
    },
    step(direction) { if (!ranges.length) return; index = index < 0 ? 0 : (index + direction + ranges.length) % ranges.length; paint(); show(); },
    dispose() { stop(); marks?.delete("mdk-find"); marks?.delete("mdk-find-now"); },
  };
}
