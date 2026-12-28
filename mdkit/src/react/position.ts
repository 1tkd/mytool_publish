import { parse } from "../core/markdown.ts";
import { isExtension } from "../core/tableExtension.ts";

/**
 * 読んでいる位置を「元の本文の何行目か」（小数つき）で表す。高さは表示・直接編集・ソースで違うので、
 * px のまま渡すと別の所へ飛ぶ。
 */
/** 直接編集の DOM には行番号がないため、リスト項目・表の行の文書内の順番を使う。 */
export interface OutlineTarget { kind: "item" | "table" | "row"; index: number }
export interface Block { line: number; lines: number }
export interface Span extends Block { top: number; bottom: number }

/** 最上位のかたまり（段落・表・リスト…）が占める行。 */
export function blockLines(text: string): Block[] {
  // 列の決まりは表の一部で、画面には出ない。
  return parse(text).children.filter((node) => node.type !== "html" || !isExtension(node.value)).map((node) => ({ line: node.position!.start.line, lines: node.position!.end.line - node.position!.start.line + 1 }));
}

/** 折れ線の上の値。かたまりの間のすき間も線にしておかないと、行って戻るたびに位置がずれる。 */
function along(points: [number, number][], at: number): number {
  let previous: [number, number] | null = null;
  for (const point of points) {
    if (at < point[0]) return previous ? previous[1] + (at - previous[0]) / (point[0] - previous[0]) * (point[1] - previous[1]) : point[1];
    previous = point;
  }
  return previous?.[1] ?? 0;
}
const corners = (spans: Span[]) => spans.flatMap((item): [number, number][] => [[item.top, item.line], [item.bottom, item.line + item.lines]]);

export const lineAt = (spans: Span[], y: number): number => spans.length ? along(corners(spans), y) : 1;
export const yOf = (spans: Span[], line: number): number => along(corners(spans).map(([y, at]) => [at, y]), line);

function spanOf(box: HTMLElement, element: Element, block: Block): Span {
  const rect = element.getBoundingClientRect();
  const origin = box.getBoundingClientRect().top - box.scrollTop;
  return { ...block, top: rect.top - origin, bottom: rect.bottom - origin };
}

/** `data-line` を持つ画面（表示・並べて・変更）。`blocks` が無ければ、要素 1 つを 1 行とみなす。 */
export function markedSpans(box: HTMLElement, blocks: Block[] | null): Span[] {
  const found = new Map<number, Element>();
  for (const element of box.querySelectorAll<HTMLElement>("[data-line]")) {
    const line = Number(element.dataset.line);
    if (!found.has(line)) found.set(line, element);
  }
  return (blocks ?? [...found.keys()].map((line) => ({ line, lines: 1 }))).flatMap((block) => {
    const element = found.get(block.line);
    return element ? [spanOf(box, element, block)] : [];
  });
}

/** 並びの順だけが分かる画面（直接編集）。空の段落などで数が合わないときは、割合で当てる。 */
export function orderedSpans(box: HTMLElement, elements: Element[], blocks: Block[]): Span[] {
  if (!blocks.length) return [];
  const scale = elements.length === blocks.length || elements.length < 2 ? 1 : (blocks.length - 1) / (elements.length - 1);
  return elements.map((element, index) => spanOf(box, element, blocks[Math.min(blocks.length - 1, Math.round(index * scale))]));
}

export const readTop = (box: HTMLElement, spans: () => Span[]) => box.scrollTop <= 1 ? 1 : lineAt(spans(), box.scrollTop);
export const showLine = (box: HTMLElement, spans: () => Span[], line: number) => { box.scrollTop = line <= 1 ? 0 : yOf(spans(), line); };

/** 変更へ移ったとき、画面の上からどのあたりに置くか。前の文脈も見えるように少し下げる。 */
export const STEP_AT = 0.25;
/** 前（-1）・次（1）の変更へ移る。続いた変更は 1 つと数える。変更が 1 つも見えていなければ false。 */
export function stepChange(box: HTMLElement, direction: -1 | 1): boolean {
  const origin = box.getBoundingClientRect().top - box.scrollTop;
  const tops: number[] = [];
  let bottom = -Infinity;
  for (const element of box.querySelectorAll(".mdk-add, .mdk-del, .mdk-diagram-mark")) {
    const rect = element.getBoundingClientRect();
    if (!rect.height) continue;
    if (rect.top - origin > bottom + 40) tops.push(rect.top - origin);
    bottom = Math.max(bottom, rect.bottom - origin);
  }
  const here = box.scrollTop + box.clientHeight * STEP_AT;
  const target = direction > 0 ? tops.find((top) => top > here + 4) : tops.filter((top) => top < here - 4).at(-1);
  if (target !== undefined) box.scrollTop = target - box.clientHeight * STEP_AT;
  return tops.length > 0;
}
