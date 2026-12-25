import type { Mermaid } from "mermaid";
import { kindOf } from "../diagramKinds.ts";
import { attr, el, escapeXml, hasClass, kids, num, parseSvg, writeSvg, type El } from "../svgTree.ts";
import { unescape } from "./flow.ts";
import { all as treeOf, astName } from "./text.ts";
import type { Ast } from "./types.ts";
import { outline, regionsOf } from "./regions.ts";
import { mermaidConfig, standardStyle, type MermaidStyle } from "./mermaidStyle.ts";
import { arrow, needsRoute, segments, shortRoute, type Wire } from "./swimRoutes.ts";
import { center, compactLanes, openings, placeNotes, shiftBox, stretchFrame, stretchPoint, stretchScene, TAIL, type Leader, type Note, type NoteSize, type Placed, type Pt, type Rect, type Scene, type Side, type Stretch } from "./noteLayout.ts";

/**
 * フロー図とスイムレーンの、メモ（波かっこの図形）を吹き出しに、結んだ囲み（`regions.ts`）を 1 つの枠にして描く。
 * Mermaid はメモも流れの 1 つの箱として並べるので、つなぎの点線が流れの線と同じ縦横の線になり、メモの分だけ流れも間延びする。
 * そこで、メモを除いたソースを Mermaid に並べさせ、空いている所に吹き出しを足す。文書のソースは変えない。
 */
const SHAPES = new Set(["brace", "comment", "brace-l", "brace-r", "braces"]);
const KINDS = new Set(["swimlane", "flow"]);
/** 結んだ囲みを読み直すとき、それぞれの囲みとして数えない物。 */
const NONE: ReadonlySet<string> = new Set();
export type Measure = (text: string, size: number) => number;

interface Vertex { id: string; ast: string; text: string; type?: string; classes?: string[]; styles?: string[] }
interface Edge { ast: string; start: string; end: string; text: string; type: string; stroke: string }
interface Model { direction?: string; vertices: Vertex[]; edges: Edge[]; classes?: { id: string; styles: string[] }[]; subgraphs?: { id: string; nodes: string[] }[] }
interface Lifted { vertex: Vertex; edges: Edge[] }

/** 流れから外してよいメモ。矢印や文字の付いた線でつないだ物は、流れの一部として描かれているので触らない。 */
export function notesOf(model: Model): Lifted[] {
  const groups = new Set((model.subgraphs ?? []).map((group) => group.id));
  const isNote = new Set(model.vertices.filter((vertex) => SHAPES.has(vertex.type ?? "") && !groups.has(vertex.id)).map((vertex) => vertex.id));
  const plain = new Set(model.vertices.filter((vertex) => !isNote.has(vertex.id) && !groups.has(vertex.id)).map((vertex) => vertex.id));
  return model.vertices.filter((vertex) => isNote.has(vertex.id)).flatMap((vertex) => {
    const edges = model.edges.filter((edge) => edge.start === vertex.id || edge.end === vertex.id);
    const good = edges.every((edge) => edge.type === "arrow_open" && !edge.text && plain.has(edge.start === vertex.id ? edge.end : edge.start));
    return good && vertex.text.trim() ? [{ vertex, edges }] : [];
  });
}

/** 画面の無い所で使う、文字の幅のおおよそ。 */
export const roughMeasure: Measure = (text, size) => [...text].reduce((sum, c) => sum + (c > "\u02ff" ? 1 : /[A-Z@%&mwMW]/.test(c) ? .8 : /[ .,:;'|!iljtf()[\]]/.test(c) ? .34 : .57), 0) * size;
const NO_HEAD = /^[、。，．,.:;：；!?！？)\]}）」』】〉》〕・ー～々ぁぃぅぇぉっゃゅょァィゥェォッャュョ％]/, NO_TAIL = /[(\[{（「『【〈《〔]$/;
export function wrap(text: string, limit: number, width: (text: string) => number): string[] {
  const lines: string[] = [];
  for (const line of text.split("\n")) {
    let now = "";
    // 半角の語とカタカナの語は途中で切らない。長すぎる語だけ 1 文字ずつ送る。
    const parts = (line.trim().match(/[!-~]+|\s+|[ァ-ヺー]+|[^!-~\s]/gu) ?? []).flatMap((part) => width(part) > limit ? [...part] : [part]);
    for (const part of parts) {
      if (now && width(now + part.trimEnd()) > limit && !NO_HEAD.test(part)) {
        // 行の終わりに開くかっこを残さない。
        const tail = NO_TAIL.exec(now)?.[0] ?? "", keep = now.slice(0, now.length - tail.length).trimEnd();
        if (keep) { lines.push(keep); now = tail + part.trimStart(); continue; }
      }
      now += part;
    }
    lines.push(now.trimEnd());
  }
  return lines;
}
const PADDING = { x: 11, y: 8 };
function sizesOf(text: string, font: number, measure: Measure): NoteSize[] {
  const width = (value: string) => measure(value, font), out: NoteSize[] = [];
  // 横長に近い物を先に試し、入らなければ細長くする。
  for (const limit of [15, 17, 12, 20, 9, 24]) {
    // 段落ごとに、行数が増えない範囲で狭める（最後の行に 1、2 文字だけ残さない）。
    const lines = text.split("\n").flatMap((part) => {
      let best = wrap(part, limit * font, width);
      for (let less = limit - 1; less >= limit * .5; less--) { const next = wrap(part, less * font, width); if (next.length > best.length) break; best = next; }
      return best;
    });
    const rough = lines.filter((line, index) => /[ァ-ヺー]$/.test(line) && /^[ァ-ヺー]/.test(lines[index + 1] ?? "")).length;
    const size = { lines, rough, w: Math.ceil(Math.max(...lines.map(width))) + PADDING.x * 2, h: Math.ceil(lines.length * font * 1.4) + PADDING.y * 2 };
    if (lines.length > 14 && limit < 19) continue;
    if (!out.some((other) => other.w === size.w && other.h === size.h)) out.push(size);
  }
  return out;
}

interface Paint { fill: string; stroke: string; ink: string }
const rgb = (color: string): number[] | null => {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) return null;
  return (hex.length === 3 ? [...hex].map((c) => c + c) : hex.match(/../g)!).map((part) => parseInt(part, 16));
};
const light = (color: number[]) => color.map((v) => v / 255).map((v) => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, index) => sum + v * [.2126, .7152, .0722][index], 0);
export function contrast(a: string, b: string): number {
  const one = rgb(a), two = rgb(b);
  if (!one || !two) return 0;
  const [low, high] = [light(one), light(two)].sort((x, y) => x - y);
  return (high + .05) / (low + .05);
}
/** `classDef` や `style` の色は使うが、地と文字の組で読めない色になるときは読める色に替える（波かっこの図形は地を塗らないので、暗い画面で黒い文字になりやすい）。 */
export function paintOf(model: Model, vertex: Vertex, dark: boolean): Paint {
  const base: Paint = dark ? { fill: "#3d3413", stroke: "#e3b341", ink: "#fff4cc" } : { fill: "#fff8d6", stroke: "#b07d00", ink: "#3b2f00" };
  const styles = [...(vertex.classes ?? []).flatMap((name) => model.classes?.find((item) => item.id === name)?.styles ?? []), ...(vertex.styles ?? [])];
  const given = new Map(styles.map((style) => { const at = style.indexOf(":"); return [style.slice(0, at).trim(), style.slice(at + 1).replace("!important", "").trim()] as const; }));
  const use = (name: string) => { const value = given.get(name); return value && rgb(value) ? value : null; };
  const fill = use("fill") ?? base.fill, ink = use("color");
  const readable = [ink, base.ink, "#1f1f1f", "#ffffff"].find((color) => color && contrast(color, fill) >= 4.5) ?? "#1f1f1f";
  return { fill, stroke: use("stroke") ?? base.stroke, ink: readable };
}

const r = (value: number) => String(Math.round(value * 100) / 100);
const COUNT: Record<string, number> = { M: 2, L: 2, T: 2, Q: 4, S: 4, C: 6, A: 7, Z: 0 };
interface Step { name: string; values: number[] }
/** 絶対座標の道筋だけを読む。Mermaid がほかの書き方をしたら、呼ぶ側で元の図に戻す。 */
export function steps(d: string): Step[] {
  const out: Step[] = [];
  for (const [, name, body] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const values = (body.match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) ?? []).map(Number), count = COUNT[name];
    if (count === undefined || (count ? !values.length || values.length % count : values.length)) throw new Error(`読めない線です: ${name}`);
    if (!count) out.push({ name, values: [] });
    else for (let i = 0; i < values.length; i += count) out.push({ name: name === "M" && i ? "L" : name, values: values.slice(i, i + count) });
  }
  return out;
}
export const pointsOf = ({ name, values }: Step): Pt[] => name === "A" ? [{ x: values[5], y: values[6] }] : Array.from({ length: values.length / 2 }, (_, i) => ({ x: values[i * 2], y: values[i * 2 + 1] }));
const mapPath = (d: string, to: (p: Pt) => Pt) => steps(d).map((step) => {
  const points = pointsOf(step).map(to), text = points.map((p) => `${r(p.x)},${r(p.y)}`).join(" ");
  return step.name + (step.name === "A" ? `${step.values.slice(0, 5).map(r).join(" ")} ${text}` : text);
}).join("");
export const boxAround = (points: Pt[]): Rect | null => {
  if (!points.length) return null;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y), x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};
export const rectOf = (node: El): Rect => ({ x: num(node, "x"), y: num(node, "y"), w: num(node, "width"), h: num(node, "height") });
export function shapePoints(node: El): Pt[] {
  const corners = (b: Rect): Pt[] => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }];
  if (node.name === "rect") return corners(rectOf(node));
  if (node.name === "circle" || node.name === "ellipse") { const rx = num(node, node.name === "circle" ? "r" : "rx"), ry = num(node, node.name === "circle" ? "r" : "ry"); return corners({ x: num(node, "cx") - rx, y: num(node, "cy") - ry, w: rx * 2, h: ry * 2 }); }
  if (node.name === "path") {
    // 弧のふくらみは端の点に出ないので、縦の半径の分を足しておく。
    return steps(attr(node, "d") ?? "").flatMap((step) => step.name === "A" ? pointsOf(step).flatMap((p) => { const ry = Math.min(step.values[1], 14); return [{ x: p.x, y: p.y - ry }, { x: p.x, y: p.y + ry }]; }) : pointsOf(step));
  }
  if (node.name === "polygon" || node.name === "polyline") return ((attr(node, "points") ?? "").match(/-?[\d.]+/g) ?? []).reduce<Pt[]>((all, value, index, list) => index % 2 ? all : [...all, { x: Number(value), y: Number(list[index + 1]) }], []);
  if (node.name === "line") return [{ x: num(node, "x1"), y: num(node, "y1") }, { x: num(node, "x2"), y: num(node, "y2") }];
  if (node.name === "g" || node.name === "a") { const at = offset(node); return kids(node).flatMap(shapePoints).map((p) => ({ x: p.x + at.x, y: p.y + at.y })); }
  return [];
}
const TRANSLATE = /^\s*translate\(\s*(-?[\d.]+)(?:[\s,]+(-?[\d.]+))?\s*\)\s*$/;
export function offset(node: El): Pt {
  const text = attr(node, "transform");
  if (!text) return { x: 0, y: 0 };
  const found = TRANSLATE.exec(text);
  if (!found) throw new Error("読めない置き方です");
  return { x: Number(found[1]), y: Number(found[2] ?? 0) };
}
/** 図形を動かさずに、属性の座標だけをずらす。 */
function shiftText(node: El, by: Pt) {
  if (!by.x && !by.y) return;
  const turned = /^rotate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)$/.exec(attr(node, "transform") ?? "");
  if (turned) node.attrs.set("transform", `rotate(${turned[1]},${r(Number(turned[2]) + by.x)},${r(Number(turned[3]) + by.y)})`);
  for (const axis of ["x", "y"] as const) if (node.attrs.has(axis)) node.attrs.set(axis, r(num(node, axis) + by[axis]));
  for (const child of kids(node)) shiftText(child, by);
}
const setRect = (node: El, box: Rect) => { node.attrs.set("x", r(box.x)); node.attrs.set("y", r(box.y)); node.attrs.set("width", r(box.w)); node.attrs.set("height", r(box.h)); };

type Moves = ((all: { point: (p: Pt) => Pt; box: (b: Rect) => Rect; frame: (b: Rect) => Rect }) => void)[];
/** 描けた図から、吹き出しを置く計算に使う形を取り出し、広げた後の形を書き戻す口も返す。 */
export function readScene(root: El, model: Model, tied: ReadonlySet<string> = NONE): { scene: Scene; apply: (stretches: Stretch[]) => void; lanes: string[] } {
  const [x, y, w, h] = (attr(root, "viewBox") ?? "").split(/[\s,]+/).map(Number);
  if (![x, y, w, h].every(Number.isFinite)) throw new Error("図の大きさが分かりません");
  const scene: Scene = { view: { x, y, w, h }, lanes: [], groups: [], nodes: new Map(), blocks: [], lines: [], fences: [], joints: [] };
  const undo: Moves = [], lanes: string[] = [];
  for (const layer of kids(root)) {
    if (["style", "defs", "title", "desc"].includes(layer.name)) continue;
    if (hasClass(layer, "clusters")) for (const cluster of kids(layer)) {
      if (tied.has(attr(cluster, "data-id") ?? "")) continue;
      const rects = kids(cluster).filter((child) => child.name === "rect"), text = kids(cluster).find((child) => child.name === "text");
      if (hasClass(cluster, "mdk-region")) {
        const path = kids(cluster)[0], d = attr(path, "d")!;
        for (const loop of d.split("Z").filter(Boolean)) {
          const points = steps(loop).flatMap(pointsOf);
          points.forEach((b, i) => scene.fences.push({ a: points.at(i - 1)!, b }));
        }
        if (text) scene.blocks.push(titleBox(text));
        undo.push(({ point }) => {
          path.attrs.set("d", mapPath(d, point));
          if (text) { const at = { x: num(text, "x"), y: num(text, "y") }, to = point(at); shiftText(text, { x: to.x - at.x, y: to.y - at.y }); }
        });
        continue;
      }
      const title = rects.find((child) => hasClass(child, "swimlane-title")), body = rects.find((child) => hasClass(child, "swimlane-body"));
      if (body && title) { scene.lanes.push(rectOf(body)); scene.joints.push(...[rectOf(title)].map((box) => box.w > box.h ? { ...box, x: box.x, w: 0 } : { ...box, h: 0 })); lanes.push(attr(cluster, "data-id") ?? ""); }
      else if (rects[0]) { const box = rectOf(rects[0]); scene.groups.push(box); if (text) scene.blocks.push({ x: box.x, y: box.y, w: Math.max(40, Math.min(box.w, (num(text, "x") - box.x) * 2)), h: num(text, "y") - box.y + 4 }); }
      undo.push(({ point, frame }) => {
        const from = title ? center(rectOf(title)) : rects[0] ? rectOf(rects[0]) : { x: 0, y: 0 };
        // 見出しの文字は、レーンなら見出しの真ん中に、囲みなら左上に付いて動く。
        const to = title ? center(frame(rectOf(title))) : point(from);
        for (const rect of rects) setRect(rect, frame(rectOf(rect)));
        if (text) shiftText(text, { x: to.x - from.x, y: to.y - from.y });
      });
    } else if (hasClass(layer, "edgePaths")) for (const path of kids(layer).flatMap((edge) => edge.name === "g" ? kids(edge) : [edge])) {
      if (path.name !== "path") throw new Error("読めない線です");
      const d = attr(path, "d") ?? "", all = steps(d);
      if (hasClass(path, "marker")) {
        const box = boxAround(all.flatMap(pointsOf))!;
        scene.blocks.push(box);
        undo.push(({ box: shift }) => { const to = shift(box); path.attrs.set("d", mapPath(d, (p) => ({ x: p.x + to.x - box.x, y: p.y + to.y - box.y }))); });
        continue;
      }
      let now: Pt | null = null;
      for (const step of all) {
        const points = pointsOf(step), end = points.at(-1);
        if (!end) continue;
        if (step.name !== "M" && now) {
          if (step.name !== "L") scene.joints.push(boxAround([now, ...points])!);
          let from: Pt = now;
          for (const to of points) { scene.lines.push({ a: from, b: to }); from = to; }
        }
        now = end;
      }
      undo.push(({ point }) => path.attrs.set("d", mapPath(d, point)));
    } else if (hasClass(layer, "edgeLabels")) for (const label of kids(layer)) {
      const at = offset(label), rect = kids(label).find((child) => child.name === "rect");
      if (!rect) throw new Error("読めない文字です");
      const box = { ...rectOf(rect), x: num(rect, "x") + at.x, y: num(rect, "y") + at.y };
      scene.blocks.push(box);
      undo.push(({ box: shift }) => { const to = shift(box); label.attrs.set("transform", `translate(${r(at.x + to.x - box.x)},${r(at.y + to.y - box.y)})`); });
    } else if (hasClass(layer, "nodes")) for (const node of kids(layer)) {
      const id = attr(node, "data-id") ?? (kids(node)[0] && attr(kids(node)[0], "data-id")), at = offset(node), local = boxAround(kids(node).flatMap(shapePoints));
      if (!id || !local) throw new Error("読めない図形です");
      const box = { ...local, x: local.x + at.x, y: local.y + at.y }, type = model.vertices.find((vertex) => vertex.id === id)?.type ?? "";
      scene.nodes.set(id, { box, outline: type === "diamond" ? "diamond" : /^(?:stadium|round|terminal|pill)/.test(type) ? "round" : /circ|ellipse/.test(type) ? "ellipse" : "rect" });
      undo.push(({ box: shift }) => { const to = shift(box); node.attrs.set("transform", `translate(${r(at.x + to.x - box.x)},${r(at.y + to.y - box.y)})`); });
    } else throw new Error("知らない層のある図です");
  }
  if (!scene.lanes.length) scene.lanes.push(scene.view);
  const apply = (stretches: Stretch[]) => {
    if (!stretches.length) return;
    const all = <T>(one: (value: T, s: Stretch) => T) => (value: T) => stretches.reduce(one, value);
    for (const run of undo) run({ point: all(stretchPoint), box: all(shiftBox), frame: all(stretchFrame) });
  };
  return { scene, apply, lanes };
}

/** 角の丸い四角に、しっぽを付けた輪郭。別々に描くと、しっぽの付け根に線が残る。 */
export function bubble(box: Rect, tails: Leader[]): string {
  const { x, y, w, h } = box, k = 6, half = 7;
  const sides: [Side, Pt, Pt][] = [["top", { x, y }, { x: x + w, y }], ["right", { x: x + w, y }, { x: x + w, y: y + h }], ["bottom", { x: x + w, y: y + h }, { x, y: y + h }], ["left", { x, y: y + h }, { x, y }]];
  let d = "";
  for (const [side, a, b] of sides) {
    const length = side === "top" || side === "bottom" ? w : h, ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
    const on = (t: number) => `${r(a.x + ux * t)},${r(a.y + uy * t)}`;
    d += `${d ? "L" : "M"}${on(k)}`;
    const own = tails.filter((tail) => tail.side === side).map((tail) => ({ tail, at: Math.max(k + half, Math.min(length - k - half, (tail.from.x - a.x) * ux + (tail.from.y - a.y) * uy)) })).sort((p, q) => p.at - q.at);
    for (const { tail, at } of own) d += `L${on(at - half)}L${r(tail.to.x)},${r(tail.to.y)}L${on(at + half)}`;
    d += `L${on(length - k)}Q${r(b.x)},${r(b.y)} `;
    const next = sides[(sides.findIndex((item) => item[0] === side) + 1) % 4], nl = next[0] === "top" || next[0] === "bottom" ? w : h;
    d += `${r(next[1].x + (next[2].x - next[1].x) / nl * k)},${r(next[1].y + (next[2].y - next[1].y) / nl * k)}`;
  }
  return `${d}Z`;
}
function drawNote({ note, size, box, leaders }: Placed, { vertex, edges }: Lifted, paint: Paint, font: number): { lines: El[]; body: El[] } {
  const far = (l: Leader) => Math.hypot(l.to.x - l.from.x, l.to.y - l.from.y) > TAIL;
  const tails: Leader[] = [], lines: El[] = [];
  for (const leader of leaders) {
    const near = tails.some((tail) => tail.side === leader.side && Math.hypot(tail.from.x - leader.from.x, tail.from.y - leader.from.y) < 18);
    const long = far(leader) || near, { from, to } = leader;
    if (!long) tails.push(leader);
    // しっぽにも見えない線を持たせ、図の上でつないだ線として選べるようにする。
    const line = el("path", { d: `M${r(from.x)},${r(from.y)}L${r(to.x)},${r(to.y)}`, fill: "none", stroke: long ? paint.stroke : "none", "stroke-width": 1.5, "stroke-dasharray": "5 4" });
    const edge = edges.find((item) => item.start === leader.target || item.end === leader.target)!;
    lines.push(el("g", { class: "mdk-note-line", "data-ast": edge.ast }, long ? [line, el("circle", { cx: r(to.x), cy: r(to.y), r: 3.5, fill: paint.stroke, stroke: "none" })] : [line]));
  }
  const c = center(box), pitch = font * 1.4, first = -size.h / 2 + PADDING.y + pitch / 2 + font * .35;
  const text = el("text", { fill: paint.ink, "font-size": font, "text-anchor": "start", "xml:space": "preserve" }, size.lines.map((line, index) => el("tspan", { x: r(-size.w / 2 + PADDING.x), y: r(first + index * pitch) }, [escapeXml(line)])));
  const frame = el("rect", { x: r(-size.w / 2), y: r(-size.h / 2), width: r(size.w), height: r(size.h), fill: "none", stroke: "none" });
  return { lines, body: [
    el("path", { class: "mdk-note-bubble", d: bubble(box, tails), fill: paint.fill, stroke: paint.stroke, "stroke-width": 1.5, "stroke-linejoin": "round" }),
    el("g", { class: "node mdk-note", "data-id": note.id, "data-ast": vertex.ast, transform: `translate(${r(c.x)},${r(c.y)})` }, [frame, text]),
  ] };
}

/** メモを除いたソース。項目の「削除」と同じ直し方なので、`linkStyle` の番号なども合う。 */
async function without(mermaid: Mermaid, code: string, asts: string[]): Promise<string | null> {
  for (const ast of asts) {
    const { parse } = await mermaid.prepare(code);
    const sheet = kindOf(code)?.read({ code, ast: parse.ast, model: parse.model, symbols: parse.symbols ?? [] } as Parameters<NonNullable<ReturnType<typeof kindOf>>["read"]>[0]);
    const next = sheet?.items.find((item) => item.id === ast)?.remove?.();
    if (!next) return null;
    code = next.code;
  }
  return code;
}

/** 流れの中に残すメモを、その場で読める色の箱にする。点線も同じ色にして、流れの線と見分けられるようにする。 */
function paintInPlace(root: El, model: Model, vertices: Vertex[], dark: boolean) {
  const layer = (name: string) => kids(root).filter((child) => hasClass(child, name)).flatMap(kids);
  for (const vertex of vertices) {
    const node = layer("nodes").find((item) => attr(item, "data-ast") === vertex.ast), rect = node && kids(node).find((child) => child.name === "rect");
    if (!node || !rect) continue;
    const paint = paintOf(model, vertex, dark), text = kids(node).find((child) => child.name === "text");
    node.children = node.children.filter((child) => typeof child === "string" || child.name !== "path");
    for (const [name, value] of [["fill", paint.fill], ["stroke", paint.stroke], ["stroke-width", "1.5"], ["rx", "6"]]) rect.attrs.set(name, value);
    text?.attrs.set("fill", paint.ink);
    const open = new Set(model.edges.filter((edge) => edge.type === "arrow_open" && (edge.start === vertex.id || edge.end === vertex.id)).map((edge) => edge.ast));
    for (const edge of layer("edgePaths")) if (open.has(attr(edge, "data-ast") ?? "")) for (const path of kids(edge)) path.attrs.set("stroke", paint.stroke);
  }
}

/** メモ、結んだ囲み、縦のスイムレーンの経路を整える。対象外なら呼び側で通常どおり描く。 */
export async function drawWithNotes(mermaid: Mermaid, id: string, source: string, dark: boolean, measure: Measure = roughMeasure, style: MermaidStyle = standardStyle): Promise<string | null> {
  // ソースを読む部品は LF の文書を前提にしている。
  const code = source.replace(/\r\n?/g, "\n");
  const kind = kindOf(code)?.id;
  if (!KINDS.has(kind ?? "") || kind !== "swimlane" && !/brace|comment|mdkit_extension/.test(code)) return null;
  const { parse } = await mermaid.prepare(code), model = parse.model as unknown as Model;
  const all = model.vertices.filter((vertex) => SHAPES.has(vertex.type ?? ""));
  const regions = regionsOf(code, treeOf(parse.ast as unknown as Ast, "Subgraph").filter((node) => kindOf(code)?.id !== "swimlane" || model.subgraphs?.some((group) => group.nodes.includes(node.name))).map((node) => ({ name: node.name, end: node.range.end })));
  const vertical = kind === "swimlane" && (model.direction === "TB" || model.direction === "TD");
  if (!all.length && !regions.length && !vertical) return null;
  const draw = async (text: string) => parseSvg((await mermaid.render(id, text, { config: mermaidConfig(dark, style) })).svg);
  try {
    const lifted = notesOf(model), rest = await without(mermaid, code, lifted.map((item) => item.vertex.ast));
    if (rest !== null) {
      const root = await draw(rest);
      if (float(root, model, lifted, regions, dark, measure, style)) {
        paintInPlace(root, model, all.filter((vertex) => !lifted.some((item) => item.vertex.id === vertex.id)), dark);
        return writeSvg(root);
      }
    }
  } catch (error) {
    // Mermaid が思わぬ形の SVG を書いても、図は出す。
    console.warn("メモを吹き出しにできませんでした", error);
  }
  const root = await draw(code);
  paintInPlace(root, model, all, dark);
  return writeSvg(root);
}

function titleBox(text: El): Rect {
  const size = num(text, "font-size") || 14;
  const wide = Math.max(0, ...text.children.map((child) => roughMeasure(typeof child === "string" ? child : child.children.join(""), size)));
  return { x: num(text, "x") - 4, y: num(text, "y") - size - 2, w: wide + 8, h: size + 8 };
}
/** 結んだ囲みを、全部を囲む 1 つの枠に替える。 */
function uniteRegions(root: El, model: Model, regions: string[][], scene: Scene, dark: boolean) {
  const font = num(root, "font-size") || 14;
  const frames: Rect[] = [];
  const layer = kids(root).find((child) => hasClass(child, "clusters"));
  const within = (group: string): string[] => (model.subgraphs?.find((item) => item.id === group)?.nodes ?? []).flatMap((name) => model.subgraphs?.some((item) => item.id === name) ? within(name) : [name]);
  for (const names of regions) {
    const found = names.flatMap((name) => { const node = layer && kids(layer).find((item) => attr(item, "data-id") === name), rect = node && kids(node).find((child) => child.name === "rect"); return node && rect ? [{ name, node, rect, box: rectOf(rect), inside: within(name).filter((id) => scene.nodes.has(id)) }] : []; });
    // 中身が別の所へ移って空になった枠は、数に入れない。
    const live = found.some((part) => part.inside.length) ? found.filter((part) => part.inside.length) : found;
    if (!live.length) continue;
    const frame = boxAround(live.flatMap(({ box }) => [{ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y + box.h }]))!;
    const own = new Set(live.flatMap((part) => part.inside)), grow = (box: Rect, by: number): Rect => ({ x: box.x - by, y: box.y - by, w: box.w + by * 2, h: box.h + by * 2 });
    const members = [...own].map((id) => scene.nodes.get(id)!.box);
    // Mermaid は分岐をまたぐ空白までレーン内の枠に含めることがある。
    // 結合した枠の上下は、所属する図形と見出しに必要な余白までにする。
    if (members.length) {
      const bottom = Math.min(frame.y + frame.h, Math.max(...members.map((b) => b.y + b.h)) + 20);
      frame.y = Math.max(frame.y, Math.min(...members.map((b) => b.y)) - (font + 26));
      frame.h = bottom - frame.y;
    }
    frames.push(frame);
    const top = live[0];
    const text = kids(top.node).find((child) => child.name === "text");
    const keep = members.map((box) => grow(box, 8));
    if (text) {
      shiftText(text, { x: frame.x + 10 - num(text, "x"), y: frame.y + font + 8 - num(text, "y") });
      text.attrs.set("font-size", String(font));
      text.attrs.set("text-anchor", "start");
      text.attrs.set("font-weight", "bold");
      keep.push(titleBox(text));
    }
    const loops = outline(frame, keep, [...scene.nodes].filter(([id]) => !own.has(id)).map(([, node]) => grow(node.box, 9)));
    const stroke = attr(top.rect, "stroke") ?? "", dash = attr(top.rect, "stroke-dasharray");
    const path = el("path", { fill: "none", "stroke-linejoin": "round",
      stroke: /^#666(?:666)?$/i.test(stroke) || !stroke ? (dark ? "#acd4ff" : "#234466") : stroke,
      "stroke-width": Math.max(dash ? 2.8 : 1.5, parseFloat(attr(top.rect, "stroke-width") ?? "") || 0),
      d: loops.map((loop) => `${loop.map((p, index) => `${index ? "L" : "M"}${r(p.x)},${r(p.y)}`).join("")}Z`).join("") });
    if (dash) path.attrs.set("stroke-dasharray", dash);
    const gone = new Set(found.map((part) => part.node));
    layer!.children = layer!.children.filter((child) => typeof child === "string" || !gone.has(child));
    layer!.children.push(el("g", { class: "cluster mdk-region", "data-id": names[0], "data-ast": `s:${astName(names[0])}` }, text ? [path, text] : [path]));
  }
  return frames;
}

/** 隣り合う枠の間で、図形や矢印の曲がり角を切らずに余白を足す。 */
function separateRegions(root: El, model: Model, frames: Rect[]) {
  if (frames.length < 2) return;
  const layout = readScene(root, model), stretches: Stretch[] = [];
  let scene = layout.scene;
  for (const axis of ["y", "x"] as const) {
    const other = axis === "y" ? "x" : "y";
    const end = (box: Rect, dir: "x" | "y") => dir === "x" ? box.x + box.w : box.y + box.h;
    for (let i = 0; i < frames.length; i++) for (let j = 0; j < frames.length; j++) {
      const a = frames[i], b = frames[j], gap = b[axis] - end(a, axis);
      if (gap < 0 || gap >= 40 || a[other] >= end(b, other) || b[other] >= end(a, other)) continue;
      const at = openings(scene, [], axis, b).find((cut) => cut > end(a, axis) && cut < b[axis]);
      if (at === undefined) continue;
      const s = { axis, at, by: 40 - gap };
      scene = stretchScene(scene, s); stretches.push(s);
      frames = frames.map((frame) => stretchFrame(frame, s));
    }
  }
  if (stretches.length) {
    layout.apply(stretches);
    root.attrs.set("viewBox", [scene.view.x, scene.view.y, scene.view.w, scene.view.h].map(r).join(" "));
    root.attrs.set("style", `max-width:${r(scene.view.w)}px`);
  }
}

function routeLanes(root: El, model: Model, scene: Scene) {
  const layer = (name: string) => kids(root).filter((g) => hasClass(g, name)).flatMap(kids);
  const labels = layer("edgeLabels"), titles = layer("clusters").filter((g) => hasClass(g, "mdk-region"))
    .flatMap((g) => kids(g).filter((child) => child.name === "text").map(titleBox));
  const wires = layer("edgePaths").flatMap((group) => {
    const paths = kids(group), path = paths[0], marker = paths[1];
    if (!path || path.name !== "path") return [];
    const points = steps(attr(path, "d")!).flatMap(pointsOf);
    if (points.length < 2) return [];
    const edge = model.edges.find((item) => item.ast === attr(group, "data-ast"));
    const label = labels.find((el) => attr(el, "data-id") === attr(group, "data-id"));
    const rect = label && kids(label).find((el) => el.name === "rect");
    const box = rect && label ? { ...rectOf(rect), x: num(rect, "x") + offset(label).x, y: num(rect, "y") + offset(label).y } : undefined;
    const wire: Wire = { points, label: box };
    const movable = edge?.type === "arrow_point" && paths.length === 2 && hasClass(marker, "marker") && (!label || !!rect);
    return [{ path, marker, edge, label, box, wire, movable, changed: false }];
  });
  for (const item of wires) {
    if (!item.movable || !item.edge || !needsRoute(item.wire, titles, scene.fences)) continue;
    const from = scene.nodes.get(item.edge.start), to = scene.nodes.get(item.edge.end);
    if (!from || !to || from === to) continue;
    const others = wires.filter((other) => other !== item);
    const blocks = [...scene.nodes.values()].filter((n) => n !== from && n !== to).map((n) => n.box);
    blocks.push(...titles);
    for (const { wire, marker } of others) {
      if (wire.label) blocks.push(wire.label);
      // 矢じりの直前で飛び越すと、交点が接続先のように見えてしまう。
      if (marker) {
        const tip = wire.points.at(-1)!;
        blocks.push({ x: tip.x - 1, y: tip.y - 1, w: 2, h: 2 });
      }
    }
    const route = shortRoute(from.box, to.box, item.box, scene.view, blocks,
      others.flatMap((e) => segments(e.wire.points)), scene.fences, from.outline !== "rect");
    if (route) { item.wire = route; item.changed = true; }
  }
  // 同時に引き直す線同士は、交差する片方だけを飛び越させる。
  for (const [index, item] of wires.entries()) if (item.changed) {
    const { d, marker } = arrow(item.wire.points, wires.filter((e, i) => !e.changed || i < index).flatMap((e) => segments(e.wire.points)));
    item.path.attrs.set("d", d); item.marker.attrs.set("d", marker);
    if (item.label && item.box && item.wire.label) {
      const at = offset(item.label);
      item.label.attrs.set("transform", `translate(${r(at.x + item.wire.label.x - item.box.x)},${r(at.y + item.wire.label.y - item.box.y)})`);
    }
  }
  return wires.some((item) => item.changed);
}

function float(root: El, model: Model, lifted: Lifted[], regions: string[][], dark: boolean, measure: Measure, style: MermaidStyle): boolean {
  if (regions.length) {
    const frames = uniteRegions(root, model, regions, readScene(root, model, new Set(regions.flat())).scene, dark);
    separateRegions(root, model, frames);
  }
  let layout = readScene(root, model);
  if (layout.lanes.length && (model.direction === "TB" || model.direction === "TD") && routeLanes(root, model, layout.scene)) layout = readScene(root, model);
  const { scene, apply, lanes } = layout;
  const gone = new Set(lifted.map((item) => item.vertex.id)), groups = new Set((model.subgraphs ?? []).map((group) => group.id));
  // メモを除いたせいで、ほかの図形まで消えていないか。
  if (model.vertices.some((vertex) => !gone.has(vertex.id) && !groups.has(vertex.id) && !scene.nodes.has(vertex.id))) return false;
  const font = Math.round((parseFloat(attr(root, "font-size") ?? "") || 14) * .93 * 10) / 10;
  const notes = lifted.map(({ vertex, edges }): Note => {
    const text = unescape(vertex.text).replace(/\*\*(.+?)\*\*/g, "$1").trim();
    const home = lanes.indexOf(model.subgraphs?.find((group) => group.nodes.includes(vertex.id))?.id ?? "");
    return { id: vertex.id, targets: [...new Set(edges.map((edge) => edge.start === vertex.id ? edge.end : edge.start))], sizes: sizesOf(text, font, measure), home: Math.max(0, home) };
  });
  const withNotes = placeNotes(scene, notes);
  const vertical = lanes.length && (model.direction === "TB" || model.direction === "TD");
  const titles = vertical && kids(root).find((child) => hasClass(child, "clusters"));
  const widths = titles && lanes.map((id) => {
    const group = kids(titles).find((item) => attr(item, "data-id") === id);
    const label = group && kids(group).find((item) => item.name === "text");
    return label ? Math.max(0, ...label.children.map((line) => measure(typeof line === "string" ? line : line.children.join(""), font / .93))) : 0;
  });
  const { scene: done, placed, stretches } = widths ? compactLanes(withNotes, widths, style.margin / 100) : withNotes;
  apply(stretches);
  if (!placed.length && !stretches.length) return true;
  const drawn = placed.map((item) => { const own = lifted.find((one) => one.vertex.id === item.note.id)!; return drawNote(item, own, paintOf(model, own.vertex, dark), font); });
  if (placed.length) root.children.push(el("g", { class: "mdk-notes" }, [...drawn.flatMap((one) => one.lines), ...drawn.flatMap((one) => one.body)]));
  root.attrs.set("viewBox", [done.view.x, done.view.y, done.view.w, done.view.h].map(r).join(" "));
  root.attrs.set("style", `max-width:${r(done.view.w)}px`);
  return true;
}
