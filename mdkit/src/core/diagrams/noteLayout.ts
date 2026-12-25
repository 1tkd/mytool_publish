/**
 * メモの吹き出しを、図の空いている所に置く計算。図の形（`Scene`）だけを扱い、SVG も DOM も知らない。
 * 1. 指す相手の近くで、図形・線・文字・レーンの境に当たらない所を探す。
 * 2. 無ければ、図形を横切らない所で図を切り開いて、必要なだけ広げる（列や行の幅が増える）。
 * 3. 切り開ける所も無ければ、図の右の外に並べる。
 */
export interface Pt { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }
export type Axis = "x" | "y";
/** 座標が `at` より大きい物を `by` だけずらす。 */
export interface Stretch { axis: Axis; at: number; by: number }
export type Outline = "rect" | "round" | "diamond" | "ellipse";
export interface Scene {
  view: Rect;
  /** 吹き出しを入れてよい枠。境をまたがせない。 */
  lanes: Rect[];
  /** レーンの中の囲み。中にも外にも置けるが、境はまたがせない。 */
  groups: Rect[];
  nodes: Map<string, { box: Rect; outline: Outline }>;
  /** 重ねてはいけない小さな物（線の文字、矢じり、見出し）。 */
  blocks: Rect[];
  lines: { a: Pt; b: Pt }[];
  /** 四角でない囲みのふち。吹き出しをまたがせない。 */
  fences: { a: Pt; b: Pt }[];
  /** 曲がり角など、途中で切り開くと形が崩れる所。 */
  joints: Rect[];
}
export interface NoteSize { w: number; h: number; lines: string[]; /** 語の途中で折り返した数 */ rough?: number }
export interface Note { id: string; targets: string[]; /** 折り返し方ごとの大きさ */ sizes: NoteSize[]; /** 相手の無いメモを置くレーン */ home?: number }
export type Side = "top" | "right" | "bottom" | "left";
export interface Leader { target: string; from: Pt; to: Pt; side: Side }
export interface Placed { note: Note; size: NoteSize; box: Rect; leaders: Leader[] }

const PAD = { node: 12, block: 5, line: 9, border: 8, note: 10 };
/** これより短ければ吹き出しのしっぽ、長ければ引き出し線にする。 */
export const TAIL = 46;
const STEP = 8, REACH = 130, GOOD = 150, SHORTLIST = 36;
const SPREAD = [16, 32, 48, 64, 88, 112, 144, 176, 216, 264, 320, 400];

const right = (r: Rect) => r.x + r.w, bottom = (r: Rect) => r.y + r.h;
export const center = (r: Rect): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
export const hits = (a: Rect, b: Rect, pad: number) => a.x < right(b) + pad && right(a) > b.x - pad && a.y < bottom(b) + pad && bottom(a) > b.y - pad;
const within = (a: Rect, b: Rect, pad: number) => a.x >= b.x + pad && a.y >= b.y + pad && right(a) <= right(b) - pad && bottom(a) <= bottom(b) - pad;
const gap = (a: Rect, b: Rect) => Math.hypot(Math.max(0, b.x - right(a), a.x - right(b)), Math.max(0, b.y - bottom(a), a.y - bottom(b)));

/** 線分が四角（`pad` だけ太らせた物）を通るか。 */
export function cuts(a: Pt, b: Pt, r: Rect, pad: number): boolean {
  let low = 0, high = 1;
  for (const [p, d, min, max] of [[a.x, b.x - a.x, r.x - pad, right(r) + pad], [a.y, b.y - a.y, r.y - pad, bottom(r) + pad]]) {
    if (d === 0) { if (p <= min || p >= max) return false; continue; }
    const one = (min - p) / d, two = (max - p) / d;
    low = Math.max(low, Math.min(one, two)); high = Math.min(high, Math.max(one, two));
  }
  return low < high;
}
const turn = (a: Pt, b: Pt, c: Pt) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
const crosses = (a: Pt, b: Pt, c: Pt, d: Pt) => turn(a, b, c) !== turn(a, b, d) && turn(c, d, a) !== turn(c, d, b);
function away(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, size = dx * dx + dy * dy;
  const t = size ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / size)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

const move = (value: number, s: Stretch) => value > s.at ? value + s.by : value;
export const stretchPoint = (p: Pt, s: Stretch): Pt => s.axis === "x" ? { x: move(p.x, s), y: p.y } : { x: p.x, y: move(p.y, s) };
/** 枠は伸びる。 */
export function stretchFrame(r: Rect, s: Stretch): Rect {
  const a = stretchPoint(r, s), b = stretchPoint({ x: right(r), y: bottom(r) }, s);
  return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
}
/** 図形は形を変えずにずれる。 */
export function shiftBox(r: Rect, s: Stretch): Rect {
  const from = center(r), to = stretchPoint(from, s);
  return { ...r, x: r.x + to.x - from.x, y: r.y + to.y - from.y };
}
export function stretchScene(scene: Scene, s: Stretch): Scene {
  const end = stretchPoint({ x: right(scene.view), y: bottom(scene.view) }, s);
  return {
    view: { ...scene.view, w: end.x - scene.view.x, h: end.y - scene.view.y },
    lanes: scene.lanes.map((r) => stretchFrame(r, s)), groups: scene.groups.map((r) => stretchFrame(r, s)),
    nodes: new Map([...scene.nodes].map(([id, node]) => [id, { ...node, box: shiftBox(node.box, s) }])),
    blocks: scene.blocks.map((r) => shiftBox(r, s)), joints: scene.joints.map((r) => shiftBox(r, s)),
    lines: scene.lines.map(({ a, b }) => ({ a: stretchPoint(a, s), b: stretchPoint(b, s) })), fences: scene.fences.map(({ a, b }) => ({ a: stretchPoint(a, s), b: stretchPoint(b, s) })),
  };
}
const stretchPlaced = (placed: Placed, s: Stretch): Placed => {
  const box = shiftBox(placed.box, s);
  return { ...placed, box, leaders: placed.leaders.map((l) => ({ ...l, from: { x: l.from.x + box.x - placed.box.x, y: l.from.y + box.y - placed.box.y }, to: stretchPoint(l.to, s) })) };
};

/** 図形のふちの点。ひし形や丸では、囲む四角の角に線を付けると宙に浮く。 */
function rim({ box, outline }: { box: Rect; outline: Outline }): Pt[] {
  const c = center(box), hw = box.w / 2, hh = box.h / 2;
  // 角を指すと、どの箱の話か分かりにくい（端が丸い箱では、ふちから離れてもしまう）。
  if (outline === "rect" || outline === "round") {
    const long = outline === "round" ? [.3, .4, .5, .6, .7] : [.15, .32, .5, .68, .85], short = outline === "round" ? [.5] : [.25, .5, .75];
    return [...long.flatMap((part) => [{ x: box.x + box.w * part, y: box.y }, { x: box.x + box.w * part, y: bottom(box) }]), ...short.flatMap((part) => [{ x: box.x, y: box.y + box.h * part }, { x: right(box), y: box.y + box.h * part }])];
  }
  return Array.from({ length: 24 }, (_, index) => {
    const angle = Math.PI * 2 * (index + .5) / 24, x = Math.cos(angle), y = Math.sin(angle);
    const k = outline === "diamond" ? 1 / (Math.abs(x) + Math.abs(y)) : 1;
    return { x: c.x + x * hw * k, y: c.y + y * hh * k };
  });
}
function ports(box: Rect): { at: Pt; side: Side }[] {
  const out: { at: Pt; side: Side }[] = [];
  for (const part of [.2, .5, .8]) {
    out.push({ at: { x: box.x + box.w * part, y: box.y }, side: "top" }, { at: { x: box.x + box.w * part, y: bottom(box) }, side: "bottom" });
    out.push({ at: { x: box.x, y: box.y + box.h * part }, side: "left" }, { at: { x: right(box), y: box.y + box.h * part }, side: "right" });
  }
  return out;
}

/** 相手が離れて何か所もあるときは、その間の長さは避けようがないので、遠いと数えない。 */
const slack = (scene: Scene, note: Note): number => note.targets.slice(1).reduce((sum, id) => sum + gap(scene.nodes.get(id)!.box, scene.nodes.get(note.targets[0])!.box) + 60, 0);

/** 吹き出しから相手までの線。図形やほかの吹き出しを通る線しか引けなければ null（`force` なら一番ましな物）。 */
function lead(scene: Scene, placed: Placed[], box: Rect, target: string, force = false): { leader: Leader; cost: number } | null {
  const node = scene.nodes.get(target)!;
  let best: { leader: Leader; cost: number } | null = null;
  const ends = rim(node);
  // 流れの線の付け根に重なると、どちらの線か分からない。
  const crowded = ends.map((to) => scene.lines.some(({ a, b }) => away(to, a, b) < 11) ? 45 : 0);
  for (const { at, side } of ports(box)) for (const [index, to] of ends.entries()) {
    const dx = to.x - at.x, dy = to.y - at.y, length = Math.hypot(dx, dy);
    const out = side === "top" ? -dy : side === "bottom" ? dy : side === "left" ? -dx : dx;
    if (out <= 0) continue;
    let cost = length + crowded[index];
    // 流れの線は縦か横にしか走らないので、引き出し線は必ず斜めにする。
    if (length > TAIL && Math.min(Math.abs(dx), Math.abs(dy)) < length * .25) cost += 90;
    if (out < length * .5) cost += 40;
    if (best && cost >= best.cost) continue;
    for (const { a, b } of scene.lines) if (crosses(at, to, a, b)) cost += 60;
    for (const other of placed) for (const l of other.leaders) if (crosses(at, to, l.from, l.to)) cost += 80;
    if (best && cost >= best.cost) continue;
    const inner = { x: to.x - dx / length, y: to.y - dy / length };
    let blocked = cuts(at, inner, node.box, -2) && (node.outline === "rect" || node.outline === "round");
    for (const [id, other] of scene.nodes) if (id !== target && cuts(at, to, other.box, 4)) blocked = true;
    for (const block of scene.blocks) if (cuts(at, to, block, 1)) blocked = true;
    for (const other of placed) if (cuts(at, to, other.box, 4)) blocked = true;
    if (blocked) { if (!force) continue; cost += 1000; if (best && cost >= best.cost) continue; }
    best = { leader: { target, from: at, to, side }, cost };
  }
  return best;
}

interface Found { placed: Placed; cost: number }
function search(scene: Scene, placed: Placed[], note: Note, limit: number): Found | null {
  const targets = note.targets.map((id) => scene.nodes.get(id)!.box);
  const homes = targets.length ? targets.map((box) => scene.lanes.findIndex((lane) => within(box, lane, -1))) : [note.home ?? 0];
  const from = targets.length ? targets : [scene.lanes[homes[0]] ?? scene.view];
  const spots: { box: Rect; size: NoteSize; cost: number }[] = [];
  const x = Math.min(...from.map((box) => box.x)), y = Math.min(...from.map((box) => box.y));
  const whole: Rect = { x, y, w: Math.max(...from.map(right)) - x, h: Math.max(...from.map(bottom)) - y };
  // 相手が離れているほど探す所が広いので、粗く見る。
  const step = STEP * Math.max(1, Math.round(Math.sqrt(whole.w * whole.h) / 250));
  for (const [rank, size] of note.sizes.entries()) {
    const reach = { x: whole.x - REACH - size.w, y: whole.y - REACH - size.h, r: right(whole) + REACH, b: bottom(whole) + REACH };
    const area: Rect = { x: reach.x, y: reach.y, w: reach.r + size.w - reach.x, h: reach.b + size.h - reach.y };
    // 近くの物だけを相手にする。
    const nodes = [...scene.nodes.values()].map((node) => node.box).filter((box) => hits(area, box, PAD.node));
    const blocks = scene.blocks.filter((box) => hits(area, box, PAD.block));
    const lines = scene.lines.filter(({ a, b }) => cuts(a, b, area, PAD.line));
    const notes = placed.filter((other) => hits(area, other.box, PAD.note));
    const leaders = placed.flatMap((other) => other.leaders).filter((l) => cuts(l.from, l.to, area, 4));
    for (const [index, lane] of scene.lanes.entries()) {
      const x0 = Math.max(reach.x, lane.x + PAD.border), x1 = Math.min(reach.r, right(lane) - PAD.border - size.w);
      const y0 = Math.max(reach.y, lane.y + PAD.border), y1 = Math.min(reach.b, bottom(lane) - PAD.border - size.h);
      for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
        const box = { x, y, w: size.w, h: size.h };
        // つなぎの無いメモは、書いてあるレーンだけが手がかりなので、よそへ出さない。
        const near = targets.reduce((sum, target) => sum + gap(box, target), 0);
        // 相手のいない囲みの中に置くと、その囲みの話に見える。
        const stray = targets.length ? scene.groups.filter((group) => within(box, group, 0) !== within(targets[0], group, -1)).length * 60 : 0;
        const cost = near + stray + rank * 4 + (size.rough ?? 0) * 8 + (homes.includes(index) ? 0 : targets.length ? 110 : Infinity);
        if (cost >= limit) continue;
        if (nodes.some((other) => hits(box, other, PAD.node)) || blocks.some((other) => hits(box, other, PAD.block)) || notes.some((other) => hits(box, other.box, PAD.note))) continue;
        if (lines.some(({ a, b }) => cuts(a, b, box, PAD.line)) || leaders.some((l) => cuts(l.from, l.to, box, 4))) continue;
        if (scene.fences.some(({ a, b }) => cuts(a, b, box, PAD.border)) || scene.groups.some((group) => hits(box, group, PAD.border) && !within(box, group, PAD.border))) continue;
        spots.push({ box, size, cost });
      }
    }
  }
  spots.sort((a, b) => a.cost - b.cost);
  let best: Found | null = null;
  for (const { box, size, cost: base } of spots.slice(0, SHORTLIST)) {
    if (base >= (best?.cost ?? limit)) break;
    let cost = base - note.targets.reduce((sum, _, index) => sum + gap(box, targets[index]), 0);
    const leaders: Leader[] = [];
    for (const target of note.targets) { const found = lead(scene, placed, box, target); if (!found) { cost = Infinity; break; } cost += found.cost; leaders.push(found.leader); }
    if (cost < (best?.cost ?? limit)) best = { cost, placed: { note, size, box, leaders } };
  }
  return best;
}

/** 図形・曲がり角・文字のどれも横切らずに切り開ける所。相手に近い順。 */
export function openings(scene: Scene, placed: Placed[], axis: Axis, around: Rect): number[] {
  const span = (r: Rect): [number, number] => axis === "x" ? [r.x, right(r)] : [r.y, bottom(r)];
  const at = (p: Pt) => p[axis], solid: [number, number][] = [];
  for (const r of [...[...scene.nodes.values()].map((node) => node.box), ...scene.blocks, ...scene.joints]) solid.push(span(r));
  for (const { box, leaders } of placed) { solid.push(span(box)); for (const l of leaders) solid.push([Math.min(at(l.from), at(l.to)), Math.max(at(l.from), at(l.to))]); }
  // 切る向きに沿った線は点になり、斜めの線は幅を持つ。まっすぐ横切る線は、伸びるだけなので構わない。
  for (const { a, b } of [...scene.lines, ...scene.fences]) { const other = axis === "x" ? "y" : "x"; if (a[other] !== b[other]) solid.push([Math.min(at(a), at(b)), Math.max(at(a), at(b))]); }
  for (const r of [...scene.lanes, ...scene.groups]) for (const edge of span(r)) solid.push([edge, edge]);
  solid.sort((a, b) => a[0] - b[0]);
  const [low, high] = span(around), out: number[] = [];
  let end = solid[0]?.[1] ?? 0;
  for (const [start, stop] of solid) { if (start - end >= 6) out.push((start + end) / 2); end = Math.max(end, stop); }
  const far = (cut: number) => Math.max(0, low - cut, cut - high);
  return out.filter((cut) => far(cut) < 160).sort((a, b) => far(a) - far(b)).slice(0, 7);
}

export interface Layout { scene: Scene; placed: Placed[]; stretches: Stretch[] }

/** 縦のレーンの中で、水平な直線しか通らない空白を詰める。
 * 右から順に切ると、次に切る位置は元の図の座標のまま使える。 */
export function compactLanes(layout: Layout, titleWidths: number[], margin = 1): Layout {
  const { scene, placed } = layout;
  const occupied: [number, number][] = [];
  const protect = (box: Rect, padding: number) => occupied.push([box.x - padding, right(box) + padding]);
  for (const { box } of scene.nodes.values()) protect(box, 30 * margin);
  for (const box of scene.blocks) protect(box, 18 * margin);
  for (const box of scene.joints) protect(box, 12);
  for (const box of scene.groups) protect(box, 12);
  for (const { a, b } of [...scene.lines, ...scene.fences]) {
    if (a.y !== b.y) occupied.push([Math.min(a.x, b.x) - 16, Math.max(a.x, b.x) + 16]);
    else for (const x of [a.x, b.x]) occupied.push([x - 12, x + 12]);
  }
  for (const { box, leaders } of placed) {
    protect(box, 20);
    for (const { from, to } of leaders) occupied.push([Math.min(from.x, to.x) - 10, Math.max(from.x, to.x) + 10]);
  }
  occupied.sort(([a], [b]) => a - b);
  const cuts: Stretch[] = [];
  scene.lanes.forEach((lane, i) => {
    let budget = lane.w - Math.max(160, titleWidths[i] + 40 * margin);
    let cursor = lane.x + 12 * margin;
    const limit = right(lane) - 12 * margin;
    for (const [start, end] of [...occupied, [limit, limit]]) {
      const gap = Math.min(start, limit) - cursor;
      if (gap >= 12 && budget >= 12) {
        const amount = Math.min(gap, budget);
        cuts.push({ axis: "x", at: cursor + gap / 2, by: -amount });
        budget -= amount;
      }
      cursor = Math.max(cursor, end);
      if (cursor >= limit || budget < 12) break;
    }
  });
  if (!cuts.length) return layout;
  cuts.sort((a, b) => b.at - a.at);
  return { scene: cuts.reduce(stretchScene, scene), placed: placed.map((note) => cuts.reduce(stretchPlaced, note)),
    stretches: [...layout.stretches, ...cuts] };
}

export function placeNotes(start: Scene, notes: Note[]): Layout {
  let scene = start, placed: Placed[] = [];
  const stretches: Stretch[] = [], outside: Note[] = [];
  const top = (note: Note) => note.targets.length ? Math.min(...note.targets.map((id) => start.nodes.get(id)!.box.y)) : Infinity;
  for (const note of [...notes].sort((a, b) => top(a) - top(b))) {
    const spare = slack(scene, note);
    let best = search(scene, placed, note, GOOD + spare), chosen: Stretch | null = null;
    if (!best) {
      const around = note.targets.length ? scene.nodes.get(note.targets[0])!.box : scene.lanes[note.home ?? 0] ?? scene.view;
      let total = Infinity;
      for (const axis of ["y", "x"] as const) for (const at of openings(scene, placed, axis, around)) for (const by of SPREAD) {
        // 横に広げると、画面の幅に合わせて図の全体が縮むので、縦より控える。
        const price = by * (axis === "x" ? .75 : .55);
        if (price >= total) break;
        const stretch: Stretch = { axis, at, by };
        const found = search(stretchScene(scene, stretch), placed.map((other) => stretchPlaced(other, stretch)), note, Math.min(GOOD + 60 + spare + by * Math.max(0, note.targets.length - 1), total - price));
        if (found) { total = found.cost + price; best = found; chosen = stretch; break; }
      }
    }
    if (!best) { outside.push(note); continue; }
    if (chosen) { const s = chosen; stretches.push(s); scene = stretchScene(scene, s); placed = placed.map((other) => stretchPlaced(other, s)); }
    placed.push(best.placed);
  }
  // どうしても入らない物は、図の右の外に縦に並べる。
  let floor = -Infinity;
  const edge = right(scene.view) + 16;
  for (const note of outside) {
    const size = note.sizes[0], aim = note.targets.length ? center(scene.nodes.get(note.targets[0])!.box).y : scene.view.y + size.h;
    const box = { x: edge, y: Math.max(floor, scene.view.y + 8, aim - size.h - 24), w: size.w, h: size.h };
    floor = bottom(box) + PAD.note;
    const leaders = note.targets.flatMap((target) => lead(scene, placed, box, target, true)?.leader ?? []);
    placed.push({ note, size, box, leaders });
    const { view } = scene;
    scene = { ...scene, view: { ...view, w: Math.max(view.w, right(box) + 12 - view.x), h: Math.max(view.h, bottom(box) + 12 - view.y) } };
  }
  return { scene, placed, stretches };
}
