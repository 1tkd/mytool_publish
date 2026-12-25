import { center, cuts, hits, type Pt, type Rect } from "./noteLayout.ts";

export interface Wire { points: Pt[]; label?: Rect }
export interface Segment { a: Pt; b: Pt }
export const segments = (points: Pt[]): Segment[] => points.slice(1).map((b, i) => ({ a: points[i], b }));
const distance = (a: Pt, b: Pt) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const length = (points: Pt[]) => segments(points).reduce((sum, { a, b }) => sum + distance(a, b), 0);
const span = ({ a, b }: Segment): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
const parallel = (p: Segment, q: Segment) => (p.a.x === p.b.x) === (q.a.x === q.b.x);
const touches = (p: Segment, q: Segment) => parallel(p, q) && hits(span(p), span(q), 6);
const within = (p: Pt, box: Rect) => p.x >= box.x && p.y >= box.y && p.x <= box.x + box.w && p.y <= box.y + box.h;

export function needsRoute(wire: Wire, titles: Rect[], fences: Segment[]): boolean {
  const p = wire.points, first = p[0], last = p.at(-1)!;
  return first.y > p[1].y || last.y < p.at(-2)!.y || length(p) > distance(first, last) * 1.3 + 60 ||
    segments(p).some((s) => titles.some((r) => cuts(s.a, s.b, r, 3)) || fences.some((f) => touches(s, f)));
}

/** 上から下へ進む矢印。入口は上か側面、出口は下か側面に限る。
 *  段の間を横切る形と、列の間を縦に通る形を試す。 */
function* candidates(from: Rect, to: Rect): Generator<Pt[]> {
  const a = center(from), b = center(to), sign = Math.sign(b.x - a.x) || 1;
  const start = { x: a.x + sign * from.w / 2, y: a.y }, end = { x: b.x - sign * to.w / 2, y: b.y };
  const bottom = from.y + from.h, top = { x: b.x, y: to.y };
  if (a.x === b.x && bottom < to.y) yield [{ x: a.x, y: bottom }, top];
  if ((end.x - start.x) * sign > 0) {
    if (a.y === b.y) yield [start, end];
    // レーンの内側が埋まっていれば、接続先の反対側から入る。
    const far = { x: b.x + sign * to.w / 2, y: b.y };
    for (const dx of [48, 96, 144]) {
      const x = far.x + sign * dx;
      yield [start, { x, y: a.y }, { x, y: b.y }, far];
    }
    for (const dx of [24, 48, 80, (end.x - start.x) * sign / 2]) {
      const x = start.x + sign * dx;
      if ((end.x - x) * sign > 16) yield [start, { x, y: a.y }, { x, y: b.y }, end];
    }
  }
  for (const gap of [24, 42, 64, 88, 112]) {
    const y = bottom + gap;
    for (const offset of [0, 16, 32, -16, -32]) {
      if (Math.abs(offset) > from.w / 2 - 8) continue;
      const x = a.x + sign * offset, out = { x, y: bottom }, bend = { x, y };
      if (b.y > bottom && (end.x - x) * sign > 16) yield [out, { x, y: b.y }, end];
      if (y < to.y - 16) yield [out, bend, { x: b.x, y }, top];
      for (const dx of [32, 72]) {
        const side = end.x - sign * dx;
        if ((side - x) * sign > 0) yield [out, bend, { x: side, y }, { x: side, y: b.y }, end];
      }
    }
    // 同じ高さの箱の間に別の箱があるときは、上の空きも使う。
    for (const shift of [0, -12, 12]) {
      if (Math.abs(shift) > from.h / 2 - 4) continue;
      const out = { x: start.x, y: start.y + shift }, row = Math.min(from.y, to.y) - gap;
      for (const dx of [32, 72, 144]) {
        const x = start.x + sign * dx;
        if ((end.x - x) * sign <= 0) continue;
        yield [out, { x, y: out.y }, { x, y: row }, { x: b.x, y: row }, top];
        const side = end.x - sign * 36;
        if ((side - x) * sign > 0) yield [out, { x, y: out.y }, { x, y: row }, { x: side, y: row }, { x: side, y: b.y }, end];
      }
    }
  }
}

function labelOn(lines: Segment[], label: Rect, blocks: Rect[], other: Segment[], view: Rect): Rect | undefined {
  const { w, h } = label;
  for (const { a, b } of [...lines].sort((p, q) => distance(q.a, q.b) - distance(p.a, p.b))) {
    const size = a.x === b.x ? h : w;
    if (distance(a, b) < size + 32) continue;
    for (const t of [.5, .35, .65, .2, .8]) {
      if (distance(a, b) * Math.min(t, 1 - t) < size / 2 + 16) continue;
      const x = a.x + (b.x - a.x) * t - w / 2, y = a.y + (b.y - a.y) * t - h / 2;
      const box = { x, y, w, h };
      if (within(box, view) && within({ x: x + w, y: y + h }, view) && !blocks.some((r) => hits(r, box, 5)) &&
        !other.some((s) => cuts(s.a, s.b, box, 6))) return box;
    }
  }
}

/** 重なる線は禁止、直交する線は飛び越せる。既存の線を残せるように候補が無ければ何も返さない。 */
export function shortRoute(from: Rect, to: Rect, label: Rect | undefined, view: Rect, obstacles: Rect[], other: Segment[], fences: Segment[], centered = false): Wire | undefined {
  let best: Wire | undefined, cost = Infinity;
  const blocks = [...obstacles, from, to];
  for (const points of candidates(from, to)) {
    const start = points[0], source = center(from);
    const shift = start.y === from.y + from.h ? Math.abs(start.x - source.x) : Math.abs(start.y - source.y);
    if (centered && shift > .01) continue;
    let score = length(points) + 18 * (points.length - 2) + shift * 1.25;
    if (score >= cost || points.some((p) => !within(p, view))) continue;
    const lines = segments(points);
    if (lines.some(({ a, b }, i) => distance(a, b) < (i === lines.length - 1 ? 18 : 10) ||
      cuts(a, b, from, i ? 9 : 0) || cuts(a, b, to, i === lines.length - 1 ? 0 : 9) ||
      obstacles.some((r) => cuts(a, b, r, 8)))) continue;
    if (lines.some((s) => fences.some((f) => touches(s, f)) || other.some((e) => touches(s, e)))) continue;
    for (const s of lines) for (const e of other) if (hits(span(s), span(e), 1)) score += 8;
    if (score >= cost) continue;
    const box = label && labelOn(lines, label, blocks, [...other, ...fences], view);
    if (label && !box) continue;
    best = { points, label: box }; cost = score;
  }
  return best;
}

const xy = (p: Pt) => `${+p.x.toFixed(2)},${+p.y.toFixed(2)}`;
/** 直交する別の矢印には半円を描く。矢じりは最後の辺に合わせて回す。 */
export function arrow(points: Pt[], other: Segment[]) {
  let d = "M" + xy(points[0]), marker = "";
  for (const [i, s] of segments(points).entries()) {
    const { a, b } = s, dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y);
    const last = i === points.length - 2, size = distance(a, b) - (last ? 13.5 : 0);
    const at = (t: number, side = 0) => xy({ x: a.x + dx * t - dy * side, y: a.y + dy * t + dx * side });
    let prev = -5;
    const crossings = other.filter((e) => !parallel(s, e) && (e.a.x === e.b.x || e.a.y === e.b.y) && hits(span(s), span(e), 0))
      .map((e) => dx ? (e.a.x - a.x) * dx : (e.a.y - a.y) * dy).sort((x, y) => x - y);
    for (const t of crossings) if (t > prev + 11 && t < size - 6) {
      d += `L${at(t - 5)}A5 5 0 0 ${dx > 0 || dy > 0 ? 1 : 0} ${at(t + 5)}`;
      prev = t;
    }
    d += "L" + at(size);
    if (last) marker = `M${at(size + 9.5)}L${at(size - 1, 6.39)}L${at(size - 1, -6.39)}Z`;
  }
  return { d, marker };
}
