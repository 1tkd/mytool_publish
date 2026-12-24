import type { Element, ElementContent, Root, RootContent } from "hast";
import { words } from "../core/diff.ts";
import { DIAGRAM, diffUnits, type Op, type Token, type Unit, type WordOp } from "../core/treeDiff.ts";

type Item = ElementContent;
/** 文字 1 語か、分けられない要素。`path` は外側から順の、文字を包む要素（強調・リンクなど）。 */
interface Piece { node: Item; path: Element[] }
type Ref = { element?: Element; piece?: Piece };

const BLOCK = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "blockquote", "pre", "hr", "div", "section", "details", "summary", "dl", "dt", "dd"]);
/** 外側に枠を足せない要素。自分に印を付ける。 */
const FIXED = new Set(["thead", "tbody", "tfoot", "tr", "td", "th", "li", "dt", "dd", "summary"]);

const isComment = (node: Item): boolean => node.type === "element" && node.properties.dataMdkComment !== undefined;
const textOf = (node: Item): string => node.type === "text" ? node.value : node.type !== "element" ? "" : isComment(node) ? String(node.properties.dataMdkComment) : node.children.map(textOf).join("");
/** 位置（行・見出しの番号）は中身の違いに数えない。 */
const tagKey = (node: Element) => JSON.stringify([node.tagName, Object.entries(node.properties).filter(([name]) => !/^(id|data-line|dataLine)$/.test(name))]);
const keyOf = (node: Item): string => node.type === "text" ? JSON.stringify(node.value) : node.type === "element" ? `<${tagKey(node)}${node.children.filter((child) => !blank(child)).map(keyOf).join("")}>` : "";
const blank = (node: Item) => node.type === "text" && !node.value.trim();
const isDiagram = (node: Element) => node.tagName === "pre" && node.children.some((child) => child.type === "element" && Array.isArray(child.properties.className) && child.properties.className.includes("language-mermaid"));

function tokensOf(nodes: Item[], path: Element[] = []): Token<Ref>[] {
  const sign = path.map(tagKey).join("");
  return nodes.flatMap((node): Token<Ref>[] => {
    if (node.type === "text") return words(node.value).map((value) => ({ key: `${sign}\0${value}`, ref: { piece: { node: { type: "text", value }, path } } }));
    if (node.type !== "element") return [];
    if (isComment(node) || !node.children.length) return [{ key: `${sign}\0${keyOf(node)}`, note: isComment(node), ref: { piece: { node, path } } }];
    return tokensOf(node.children, [...path, node]);
  });
}
function unitsOf(nodes: Item[], keepBlank = false): Unit<Ref>[] {
  const units: Unit<Ref>[] = [];
  let run: Item[] = [];
  const close = () => {
    if (run.length && (keepBlank || !run.every(blank))) units.push({ key: run.map(keyOf).join(""), type: "", text: run.map(textOf).join(""), ref: {}, tokens: tokensOf(run) });
    run = [];
  };
  for (const node of nodes) {
    if (node.type !== "element" || !BLOCK.has(node.tagName)) { run.push(node); continue; }
    close();
    if (isDiagram(node)) {
      const text = textOf(node);
      units.push({ key: keyOf(node), type: DIAGRAM, text, ref: { element: node }, children: [{ key: text, type: "", text, ref: {}, tokens: [] }] });
      continue;
    }
    const whole = node.tagName === "hr";
    units.push({ key: keyOf(node), type: node.tagName, text: textOf(node), ref: { element: node }, ...(whole ? {} : { children: unitsOf(node.children, node.tagName === "pre") }) });
  }
  close();
  return units;
}

/** 消した物は、行の位置・見出しの番号・コメントの印として働かせない。 */
function dead(node: Item): Item {
  if (isComment(node)) return { type: "text", value: `〔コメント: ${textOf(node)}〕` };
  if (node.type === "text") return struck(node.value);
  if (node.type !== "element") return node;
  if (isDiagram(node)) return { type: "element", tagName: "p", properties: {}, children: [{ type: "text", value: "〔Mermaid の図〕" }] };
  const properties = Object.fromEntries(Object.entries(node.properties).filter(([name]) => !/^(id|data-line|dataLine)$/.test(name)));
  return { type: "element", tagName: node.tagName, properties, children: node.children.map(dead) };
}
/** 消した文字。空白には線を引かないので、言葉ごとに包む。 */
function struck(text: string): Item {
  return { type: "element", tagName: "span", properties: {}, children: text.split(/(\s+)/).filter(Boolean).map((part) => part.trim() ? { type: "element", tagName: "span", properties: { className: ["mdk-cut"] }, children: [{ type: "text", value: part }] } : { type: "text", value: part }) };
}
/** 図は色を重ねず、前のソースを渡して印だけを付けさせる。 */
const compared = (node: Element, before: string): Element => ({ ...node, properties: { ...node.properties, dataMdkBefore: before } });
type Kind = "add" | "del";
function marked(kind: Kind, node: Element): Element {
  const className = [`mdk-${kind}`];
  if (!FIXED.has(node.tagName)) return { type: "element", tagName: "div", properties: { className }, children: [node] };
  const old = node.properties.className;
  return { ...node, properties: { ...node.properties, className: [...(Array.isArray(old) ? old : []), ...className] } };
}

/** 語の並びを、包んでいた要素ごとに組み直す。 */
function build(pieces: Piece[], depth = 0): Item[] {
  const out: Item[] = [];
  for (let at = 0; at < pieces.length;) {
    const outer = pieces[at].path[depth];
    let end = at + 1;
    while (end < pieces.length && pieces[end].path[depth] === outer) end++;
    const group = pieces.slice(at, end);
    if (outer) out.push({ ...outer, children: build(group, depth + 1) });
    else for (const { node } of group) {
      const last = out.at(-1);
      if (node.type === "text" && last?.type === "text") last.value += node.value;
      else out.push(node.type === "text" ? { ...node } : node);
    }
    at = end;
  }
  return out;
}
function inline(ops: WordOp<Ref>[]): Item[] {
  const out: Item[] = [];
  for (let at = 0; at < ops.length;) {
    const { kind } = ops[at];
    let end = at;
    while (end < ops.length && ops[end].kind === kind) end++;
    const nodes = build(ops.slice(at, end).map((op) => op.token.ref.piece!));
    if (kind === "same") out.push(...nodes);
    else out.push({ type: "element", tagName: kind === "add" ? "ins" : "del", properties: { className: [`mdk-${kind}`] }, children: kind === "del" ? nodes.map(dead) : nodes });
    at = end;
  }
  return out;
}
function render(ops: Op<Ref>[]): Item[] {
  return ops.flatMap((op): Item[] => {
    if (op.kind === "words") return inline(op.ops);
    if (op.kind === "into" && op.now.type === DIAGRAM) return [compared(op.now.ref.element!, op.old.text)];
    if (op.kind === "into") return [{ ...op.now.ref.element!, children: render(op.ops) }];
    const unit = op.kind === "del" ? op.old : op.now;
    if (unit.tokens) return inline(unit.tokens.map((token) => ({ kind: op.kind, token })));
    const element = unit.ref.element!;
    if (op.kind === "add" && unit.type === DIAGRAM) return [compared(element, "")];
    return [op.kind === "same" ? element : marked(op.kind, op.kind === "del" ? dead(element) as Element : element)];
  });
}

/** 前の本文の木と比べて、消した物と足した物を 1 つの木に重ねる。 */
export function mergeChanges(before: Root, now: Root): Root {
  return { ...now, children: render(diffUnits(unitsOf(before.children as Item[]), unitsOf(now.children as Item[]))) as RootContent[] };
}
/** 消毒・行番号・コメントの後に掛ける。 */
export function rehypeChanges(before: Root) {
  return (tree: Root) => { tree.children = mergeChanges(before, tree).children; };
}
