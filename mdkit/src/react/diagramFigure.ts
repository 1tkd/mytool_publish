export interface Box { x: number; y: number; width: number; height: number }
export interface Point { x: number; y: number }
/** 図の中の 1 つの要素。`boxes` は面（離れた 2 か所に出る物もある）、`areas` は四角でない面（円グラフの扇など）、`line` は線の道筋。 */
export interface Place {
  boxes: Box[];
  areas: { d: string; transform: string }[];
  line: { d: string; start: Point; end: Point; exact?: { d: string; transform: string } } | null;
  label?: Box;
  middle: Point;
}
/** 図の中の場所。鍵は `data-ast`、単位は図の `viewBox`。 */
export interface Figure { view: Box; places: Map<string, Place> }

const SVG = "http://www.w3.org/2000/svg";
const SHAPE = ["transform", "d", "points", "x", "y", "width", "height", "r", "cx", "cy", "rx", "ry", "x1", "y1", "x2", "y2", "dx", "dy", "text-anchor", "font-size", "font-weight", "font-family"];
const TAGS = new Set(["g", "a", "rect", "polygon", "polyline", "line", "circle", "ellipse", "path", "text", "tspan"]);
const LINES_ONLY = new Set(["text", "tspan", "line", "polyline"]);
const LINES = new Set(["path", "line", "polyline"]);

/**
 * できた SVG から、要素の場所を測る。画像の中は覗けないので、形と大きさの属性、文字だけを写した見えない SVG を一時的に置いて測る。
 * 見た目・リンク・動作は写さない（図の中身を画面の DOM に持ち込まないため）。
 */
export function measureFigure(svg: string): Figure {
  const source = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  const [x, y, width, height] = (source.getAttribute("viewBox") ?? "0 0 1 1").trim().split(/[\s,]+/).map(Number);
  const root = document.createElementNS(SVG, "svg");
  for (const [name, value] of [["width", width], ["height", height], ["viewBox", `${x} ${y} ${width} ${height}`], ["font-family", source.getAttribute("font-family")], ["font-size", source.getAttribute("font-size")]] as const) if (value !== null) root.setAttribute(name, String(value));
  root.style.cssText = "position:fixed;left:0;top:0;visibility:hidden;pointer-events:none";
  const marked = new Map<string, SVGGraphicsElement[]>();
  const byData = new Map<string, string>();
  const labels = new Map<string, SVGGraphicsElement>();
  // 凡例にだけ `data-ast` が付き、扇や棒の側は `data-id` しか持たない図がある。
  const extras: { data: string; made: SVGGraphicsElement }[] = [];
  const copy = (from: Element, to: Element, over: string | null) => {
    for (const child of from.children) {
      const tag = child.localName === "a" ? "g" : child.localName;
      if (!TAGS.has(child.localName)) continue;
      const made = document.createElementNS(SVG, tag) as SVGGraphicsElement;
      for (const name of SHAPE) { const value = child.getAttribute(name); if (value !== null) made.setAttribute(name, value); }
      to.append(made);
      const mark = child.getAttribute("data-ast"), data = child.getAttribute("data-id");
      if (mark && mark !== over) { const list = marked.get(mark) ?? []; list.push(made); marked.set(mark, list); if (data) byData.set(data, mark); }
      else if (!mark && data && !over && child.localName === "g") labels.set(data, made);
      else if (!mark && data && !over && !LINES_ONLY.has(child.localName) && child.getAttribute("fill") !== "none") extras.push({ data, made });
      if (child.localName === "tspan" || child.localName === "text" && !child.children.length) made.textContent = child.textContent;
      else copy(child, made, mark ?? over);
    }
  };
  copy(source, root, null);
  document.body.append(root);
  const places = new Map<string, Place>();
  try {
    const frame = root.getBoundingClientRect();
    // 画面全体を拡大していても、図の単位に戻す。
    const unit = width / (frame.width || width);
    const boxOf = (element: Element): Box => { const rect = element.getBoundingClientRect(); return { x: x + (rect.left - frame.left) * unit, y: y + (rect.top - frame.top) * unit, width: rect.width * unit, height: rect.height * unit }; };
    const base = root.getScreenCTM()!.inverse();
    const labelOf = new Map([...labels].flatMap(([data, element]): [string, SVGGraphicsElement][] => { const mark = byData.get(data); return mark ? [[mark, element]] : []; }));
    for (const [mark, list] of marked) {
      let line: Place["line"] = null, longest = 0, half: Point | null = null;
      for (const made of list) {
        // 矢じりなどの飾りは線より短いので、一番長い物が線になる。
        for (const element of [made, ...made.querySelectorAll("*")]) {
          if (!LINES.has(element.localName)) continue;
          const shape = element as SVGGeometryElement, length = shape.getTotalLength();
          if (length <= longest) continue;
          const m = base.multiply(shape.getScreenCTM()!);
          const point = (at: number): Point => { const p = shape.getPointAtLength(at); return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f }; };
          const steps = Math.min(80, Math.max(2, Math.ceil(length / 6)));
          const points = Array.from({ length: steps + 1 }, (_, index) => point(length * index / steps));
          longest = length; half = point(length / 2);
          line = { d: "M" + points.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L"), start: points[0], end: points.at(-1)! };
          const d = element.getAttribute("d");
          if (d) line.exact = { d, transform: `matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].join(" ")})` };
        }
      }
      const boxes = list.map(boxOf).filter((box) => box.width || box.height);
      if (!boxes.length) continue;
      const label = labelOf.get(mark), labelBox = label && boxOf(label);
      // 閉じた形（ひし形など）の道のりの半分は、ふちの上になる。
      const closed = line && Math.hypot(line.start.x - line.end.x, line.start.y - line.end.y) < 1;
      const middle = labelBox?.width ? centerOf(labelBox) : (closed ? null : half) ?? centerOf(boxes[0]);
      places.set(mark, { boxes, areas: [], line, middle, label: labelBox });
    }
    for (const { data, made } of extras) {
      const place = places.get(byData.get(data) ?? ""), d = made.getAttribute("d");
      if (!place) continue;
      const m = base.multiply(made.getScreenCTM()!);
      if (d) place.areas.push({ d, transform: `matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].join(" ")})` }); else place.boxes.push(boxOf(made));
    }
  } finally { root.remove(); }
  return { view: { x, y, width, height }, places };
}

export const inside = (box: Box, point: Point): boolean => point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height;
export const centerOf = (box: Box): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
export const areaOf = (box: Box): number => box.width * box.height;
