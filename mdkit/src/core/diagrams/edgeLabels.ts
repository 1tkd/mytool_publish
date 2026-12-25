import { attr, el, hasClass, kids, num, parseSvg, writeSvg, type El } from "../svgTree.ts";
import { boxAround, contrast, offset, pointsOf, rectOf, roughMeasure, shapePoints, steps } from "./noteDraw.ts";
import { center, cuts, hits, type Pt, type Rect } from "./noteLayout.ts";
import { segments, type Segment } from "./swimRoutes.ts";
import type { MermaidStyle } from "./mermaidStyle.ts";

const fmt = (n: number) => String(Math.round(n * 100) / 100);
const at = (p: Pt) => `${fmt(p.x)},${fmt(p.y)}`;
const shift = (box: Rect, delta: Pt) => ({ ...box, x: box.x + delta.x, y: box.y + delta.y });

function nearest(p: Pt, lines: Segment[]) {
  return lines.map(({ a, b }) => {
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    const q = { x: a.x + dx * t, y: a.y + dy * t };
    return { q, horizontal: Math.abs(dx) >= Math.abs(dy), distance: Math.hypot(q.x - p.x, q.y - p.y), a, b };
  }).sort((a, b) => a.distance - b.distance);
}

/** 線と同じ色の帯。両端を曲線で絞り、文字の部分だけ高さ（縦線なら幅）を持たせる。 */
export function bandPath(box: Rect, horizontal: boolean, shoulder: number): string {
  const c = center(box), u = (horizontal ? box.w : box.h) / 2, v = (horizontal ? box.h : box.w) / 2;
  const pt = (x: number, y: number) => at({ x: c.x + (horizontal ? x : y), y: c.y + (horizontal ? y : x) });
  const start = u + shoulder, bend = u + shoulder * .3;
  return `M${pt(-start, 0)}C${pt(-bend, 0)} ${pt(-bend, -v)} ${pt(-u + 3, -v)}L${pt(u - 3, -v)}` +
    `C${pt(bend, -v)} ${pt(bend, 0)} ${pt(start, 0)}C${pt(bend, 0)} ${pt(bend, v)} ${pt(u - 3, v)}` +
    `L${pt(-u + 3, v)}C${pt(-bend, v)} ${pt(-bend, 0)} ${pt(-start, 0)}Z`;
}

/** 近くの空いた側を探す。目印は文字から線に向く小さな塗りつぶしの三角で、線の手前で止める。 */
export function beside(box: Rect, lines: Segment[], blocks: Rect[], others: Segment[], view: Rect, crowdedOnly: boolean) {
  const { w, h } = box;
  let best: { box: Rect; triangle: Pt[]; cost: number } | undefined;
  for (const { q, horizontal, distance, a, b } of nearest(center(box), lines)) {
    if (distance > Math.max(w, h) + 60 || Math.hypot(a.x - b.x, a.y - b.y) < 10) continue;
    // 線の中央に別の線や囲みの境があれば、同じ直線の上で少しずらして探す。
    const span = horizontal ? w : h;
    const shifts = Math.abs(a.x - b.x) < .01 || Math.abs(a.y - b.y) < .01 ? [0, -span * .6, span * .6, -span, span] : [0];
    for (const shift of shifts) for (const side of [-1, 1]) {
      const base = { x: q.x + (horizontal ? shift : 0), y: q.y + (horizontal ? 0 : shift) };
      if (shift && (Math.hypot(base.x - a.x, base.y - a.y) + Math.hypot(base.x - b.x, base.y - b.y) > Math.hypot(a.x - b.x, a.y - b.y) + .1 ||
        Math.min(Math.hypot(base.x - a.x, base.y - a.y), Math.hypot(base.x - b.x, base.y - b.y)) < 10)) continue;
      const x = base.x - w / 2 + (horizontal ? 0 : side * (w / 2 + 10));
      const y = base.y - h / 2 + (horizontal ? side * (h / 2 + 10) : 0);
      const candidate = { x, y, w, h };
      if (blocks.some((r) => hits(candidate, r, 4)) || lines.some((s) => cuts(s.a, s.b, candidate, 3)) ||
        others.some((s) => cuts(s.a, s.b, candidate, 4))) continue;
      const outside = Math.max(0, view.x - x, view.y - y, x + w - view.x - view.w, y + h - view.y - view.h);
      const cost = distance + Math.abs(shift) + outside * 3;
      if (best && best.cost <= cost) continue;
      const crowded = blocks.some((r) => hits(candidate, r, 22)) || others.some((s) => cuts(s.a, s.b, candidate, 22));
      const point = (d: number, t: number): Pt => ({ x: base.x + (horizontal ? t : side * d), y: base.y + (horizontal ? side * d : t) });
      if (others.some((s) => cuts(s.a, s.b, { x: base.x - 4, y: base.y - 4, w: 8, h: 8 }, 2))) continue;
      best = { box: candidate, cost, triangle: !crowdedOnly || crowded ? [point(2, 0), point(10, -5), point(10, 5)] : [] };
    }
  }
  return best;
}

function decorate(root: El, style: MermaidStyle) {
  const layer = (name: string) => kids(root).find((node) => hasClass(node, name));
  const labels = layer("edgeLabels"), paths = layer("edgePaths");
  if (!labels || !paths) return;
  const [x, y, w, h] = attr(root, "viewBox")!.split(/[ ,]+/).map(Number);
  const view = { x, y, w, h };
  const reserved: Rect[] = [];
  const borders: Segment[] = [];
  const wires = new Map<string, Segment[]>();
  for (const group of kids(paths)) {
    const id = attr(group, "data-id");
    if (!id) continue;
    for (const path of kids(group)) {
      const d = attr(path, "d");
      if (!d) continue;
      const points = steps(d).flatMap(pointsOf);
      if (hasClass(path, "marker")) { const box = boxAround(points); if (box) reserved.push(box); }
      else wires.set(id, segments(points));
    }
  }
  for (const name of ["nodes", "mdk-notes", "clusters"]) {
    const group = layer(name);
    if (!group) continue;
    for (const node of kids(group)) {
      if (name === "clusters") {
        for (const child of kids(node)) {
          if (hasClass(child, "swimlane-title")) reserved.push(rectOf(child));
          if (hasClass(node, "mdk-region") && child.name === "path") {
            for (const loop of (attr(child, "d") ?? "").split("Z").filter(Boolean)) {
              const points = steps(loop).flatMap(pointsOf);
              borders.push(...segments([...points, points[0]]));
            }
          }
          if (child.name === "text") {
            const width = roughMeasure(child.children.join(""), style.font);
            reserved.push({ x: num(child, "x") - (attr(child, "text-anchor") === "middle" ? width / 2 : 0),
              y: num(child, "y") - style.font, w: width, h: style.font + 6 });
          }
        }
      } else if (hasClass(node, "mdk-note-line")) {
        borders.push(...segments(shapePoints(node)));
      } else if (hasClass(node, "node")) {
        const box = boxAround(shapePoints(node));
        if (box) reserved.push(box);
      }
    }
  }
  const items = kids(labels).flatMap((group) => {
    const rect = kids(group).find((n) => n.name === "rect"), text = kids(group).find((n) => n.name === "text");
    const lines = wires.get(attr(group, "data-id") ?? "");
    if (!rect || !text || !lines?.length) return [];
    const local = rectOf(rect);
    return [{ group, rect, text, lines, local, box: shift(local, offset(group)) }];
  });
  let left = x, top = y, right = x + w, bottom = y + h;
  for (const item of items) {
    const { group, rect, text, lines, local, box } = item;
    const ink = [attr(rect, "stroke"), attr(paths, "stroke"), attr(text, "fill")].find((color) => color && color !== "none" && color !== "transparent") ?? "#345";
    const blocks = [...reserved, ...items.filter((entry) => entry !== item).map((entry) => entry.box)];
    if (style.labels === "band") {
      const { horizontal } = nearest(center(box), lines)[0];
      const shoulder = [16, 10, 5, 0].find((size) => {
        const extended = horizontal ? { ...box, x: box.x - size, w: box.w + size * 2 } : { ...box, y: box.y - size, h: box.h + size * 2 };
        return !blocks.some((block) => hits(extended, block, 2));
      }) ?? 0;
      const path = el("path", { class: "mdk-edge-band", d: bandPath(local, horizontal, shoulder), fill: ink });
      group.children[group.children.indexOf(rect)] = path;
      text.attrs.set("fill", contrast(ink, "#fff") >= contrast(ink, "#111") ? "#fff" : "#111");
      continue;
    }
    if (style.labels === "beside") {
      const others = [...borders, ...[...wires.values()].filter((line) => line !== lines).flat()];
      const moved = beside(box, lines, blocks, others, view, style.crowdedOnly);
      if (moved) {
        const delta = { x: moved.box.x - local.x, y: moved.box.y - local.y };
        group.attrs.set("transform", `translate(${fmt(delta.x)},${fmt(delta.y)})`);
        rect.attrs.set("stroke", "none"); rect.attrs.set("fill", "none");
        if (moved.triangle.length) group.children.unshift(el("polygon", { class: "mdk-edge-pointer", fill: ink,
          points: moved.triangle.map((p) => at({ x: p.x - delta.x, y: p.y - delta.y })).join(" ") }));
        item.box = moved.box;
        left = Math.min(left, item.box.x - 6); top = Math.min(top, item.box.y - 6);
        right = Math.max(right, item.box.x + item.box.w + 6); bottom = Math.max(bottom, item.box.y + item.box.h + 6);
        continue;
      }
    }
    // 両側に空きがないときも、元の説明位置なら文字を隠さずにすむ。
    rect.attrs.set("stroke-dasharray", "4 3");
  }
  root.attrs.set("viewBox", [left, top, right - left, bottom - top].map(fmt).join(" "));
}

export function styleEdgeLabels(svg: string, style: MermaidStyle): string {
  if (style.labels === "box" || !svg.includes("edgeLabels")) return svg;
  try {
    const root = parseSvg(svg);
    decorate(root, style);
    return writeSvg(root);
  } catch {
    // 未対応の SVG 要素があるときは Mermaid が描いた図をそのまま残す。
    return svg;
  }
}
