import { addLineAtEnd, splice, type Change } from "./text.ts";
import type { Span } from "./types.ts";

/**
 * 図の一部を囲む破線の枠。Mermaid の `subgraph` は 1 つのレーンの中にしか置けないので、レーンごとに同じ題の `subgraph` を書き、
 * それぞれの `end` のすぐ後ろに `%% mdkit_extension group: 番号` を付ける（番号は囲んだときに自動で振る）。同じ番号の枠を、mdkit は 1 つの枠で描く。ほかのツールでは同じ題の枠が並ぶ。
 */
const TAG = /(?:[\s;]*%%(?![ \t]*mdkit_extension)[^\n]*(?=\n))*[\s;]*(%%[ \t]*mdkit_extension[ \t]+group:[ \t]*([^\n]*))/y;
export interface Tag extends Span { group: string }
/** `end`（枠の終わりの位置）のすぐ後ろに書いてあるグループ。間にあってよいのは、空行とほかのコメントだけ。 */
export function tagAt(code: string, end: number): Tag | null {
  TAG.lastIndex = end;
  const found = TAG.exec(code), group = found?.[2].trim();
  return found && group ? { group, start: TAG.lastIndex - found[1].length, end: TAG.lastIndex } : null;
}
/** 枠を作った順に並べる。手で名前を付けた枠が先、自動の名前（area、area2、…）は番号の順。書いてある順だけにすると、後から前のレーンに枠が増えたときに代表が替わる。 */
export const byAge = (names: string[]): string[] => { const age = (name: string) => { const auto = /^(?:area|group)(\d*)$/.exec(name); return auto ? Number(auto[1] || 1) : 0; }; return [...names].sort((a, b) => age(a) - age(b)); };
/** まだ使っていない番号。 */
export const nextGroup = (used: string[]): string => { let n = 1; while (used.includes(String(n))) n++; return String(n); };
export const writeTag = (group: string): string => `%% mdkit_extension group: ${group}`;
/** 同じグループの枠の組。1 つしかないグループは、ただの枠なので入れない。先頭が代表。 */
export function regionsOf(code: string, frames: { name: string; end: number }[]): string[][] {
  const found = new Map<string, string[]>();
  for (const { name, end } of frames) { const tag = tagAt(code, end); if (tag) found.set(tag.group, [...found.get(tag.group) ?? [], name]); }
  return [...found.values()].filter((names) => names.length > 1).map(byAge);
}

const STYLE = /^([ \t]*style[ \t]+)([^\s,;]+)([ \t]+)([^\r\n;]+)/gm;
const properties = (text: string): [string, string][] => text.split(/,(?![^(]*\))/).map((part) => { const at = part.indexOf(":"); return at < 0 ? [part.trim(), ""] : [part.slice(0, at).trim(), part.slice(at + 1).trim()]; });
/** `style 名前 …` に書いてある見た目。 */
export const styleOf = (code: string, name: string): Map<string, string> => new Map([...code.matchAll(STYLE)].filter((found) => found[2] === name).flatMap((found) => properties(found[4])));
/** `style` の一部だけを替える。空の値はその指定を消す。 */
export function setStyle(code: string, names: string[], next: Record<string, string>): string {
  const missing = new Set(names), changes: Change[] = [];
  for (const found of code.matchAll(STYLE)) {
    if (!names.includes(found[2])) continue;
    const start = found.index + found[1].length + found[2].length + found[3].length, end = found.index + found[0].length;
    const first = missing.delete(found[2]);
    // 同じ名前の指定が何行もあれば、最初の行にまとめる。
    const kept = properties(found[4]).filter(([key]) => !(key in next));
    const list = [...kept, ...(first ? Object.entries(next).filter(([, value]) => value) : [])];
    if (list.length) changes.push({ start, end, text: list.map(([key, value]) => value ? `${key}:${value}` : key).join(",") });
    else changes.push({ start: found.index, end, text: "" });
  }
  let out = splice(code, changes);
  const added = Object.entries(next).filter(([, value]) => value).map(([key, value]) => `${key}:${value}`).join(",");
  if (added) for (const name of missing) out = addLineAtEnd(out, `style ${name} ${added}`);
  return out;
}
/** 新しい囲みの見た目。地は塗らない（中の線や、下のレーンの色を隠さないため）。 */
export const REGION_LOOK = { fill: "none", stroke: "#3b82f6", "stroke-dasharray": "5 5" };
export const DASHES = [{ value: "", label: "実線" }, { value: "5 5", label: "破線" }, { value: "2 3", label: "点線" }, { value: "10 4", label: "長い破線" }];
export const COLORS = [["", "自動"], ["#3b82f6", "青"], ["#22a06b", "緑"], ["#e5484d", "赤"], ["#e8590c", "橙"], ["#c99700", "黄"], ["#9b5de5", "紫"], ["#8c959f", "灰"]].map(([value, label]) => ({ value, label }));

interface Box { x: number; y: number; w: number; h: number }
export interface Spot { x: number; y: number }
const meets = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/**
 * 囲みの輪郭。全体は四角で、囲まない物（`out`）が入り込むときは、そこだけ欠いた形にする（入っていない物を、入っているように見せない）。
 * 返すのは角の並び。離れた 2 つになることもある。
 */
export function outline(frame: Box, keep: Box[], out: Box[]): Spot[][] {
  const right = frame.x + frame.w, bottom = frame.y + frame.h, holes: Box[] = [];
  for (const o of out) {
    if (!meets(o, frame)) continue;
    const x1 = o.x, x2 = o.x + o.w, y1 = o.y, y2 = o.y + o.h;
    const box = (l: number, t: number, r: number, b: number): Box => ({ x: Math.max(l, frame.x), y: Math.max(t, frame.y), w: Math.min(r, right) - Math.max(l, frame.x), h: Math.min(b, bottom) - Math.max(t, frame.y) });
    const pick = (list: Box[]) => list.filter((hole) => !keep.some((other) => meets(hole, other))).sort((a, b) => a.w * a.h - b.w * b.h)[0];
    // 角ごと落とす方が、細い切れ込みより形が素直になる。
    const hole = pick([box(frame.x, frame.y, x2, y2), box(x1, frame.y, right, y2), box(frame.x, y1, x2, bottom), box(x1, y1, right, bottom)]) ?? pick([box(frame.x, y1, x2, y2), box(x1, y1, right, y2), box(x1, frame.y, x2, y2), box(x1, y1, x2, bottom)]);
    if (hole) holes.push(hole);
  }
  const lines = (from: number, to: number, list: number[]) => [...new Set([from, to, ...list])].filter((v) => v >= from && v <= to).sort((a, b) => a - b);
  const xs = lines(frame.x, right, holes.flatMap((h) => [h.x, h.x + h.w])), ys = lines(frame.y, bottom, holes.flatMap((h) => [h.y, h.y + h.h]));
  const full = (i: number, j: number) => i >= 0 && j >= 0 && i < xs.length - 1 && j < ys.length - 1 && !holes.some((h) => meets(h, { x: xs[i], y: ys[j], w: xs[i + 1] - xs[i], h: ys[j + 1] - ys[j] }));
  // 塗ったますのふちを、中を右に見る向きでたどる。
  const next = new Map<string, [number, number][]>();
  const edge = (a: [number, number], b: [number, number]) => next.set(a.join(), [...next.get(a.join()) ?? [], b]);
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ys.length - 1; j++) if (full(i, j)) {
    if (!full(i, j - 1)) edge([i, j], [i + 1, j]);
    if (!full(i + 1, j)) edge([i + 1, j], [i + 1, j + 1]);
    if (!full(i, j + 1)) edge([i + 1, j + 1], [i, j + 1]);
    if (!full(i - 1, j)) edge([i, j + 1], [i, j]);
  }
  const loops: Spot[][] = [];
  while (next.size) {
    const start = next.keys().next().value!, loop: [number, number][] = [];
    let at = start;
    do {
      const list = next.get(at)!, to = list.pop()!;
      if (!list.length) next.delete(at);
      loop.push(at.split(",").map(Number) as [number, number]);
      at = to.join();
    } while (at !== start && next.has(at));
    loops.push(loop.filter(([i, j], k) => { const [a, b] = loop.at(k - 1)!, [c, d] = loop[(k + 1) % loop.length]; return !(a === i && i === c) && !(b === j && j === d); }).map(([i, j]) => ({ x: xs[i], y: ys[j] })));
  }
  return loops;
}
