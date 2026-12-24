/**
 * 表の列の決まり。表のすぐ後ろの HTML コメントに書くので、ほかの Markdown の道具では何も出ず、表はただの表のまま読める。
 *
 *   | 本人の状況 | 確認 |
 *   | --- | --- |
 *   | fix | 済 |
 *   <!-- mdkit_extension
 *   coldef 本人の状況 select(fix, 調整残, 未着手)
 *   coldef 確認 checkbox(済, 未)
 *   colordef 本人の状況 equals(fix) green
 *   colordef 件数 number(> 100) #ffd0d0
 *   -->
 *
 * 同じ見出しの列が並ぶときは、`coldef 状況#2 …` のように何番目かを付ける。
 */
import { numberOf } from "./tableFilter.ts";

export type ColumnRule = { kind: "select"; choices: string[] } | { kind: "checkbox"; on: string; off: string };
interface Target { /** 見出しの文字 */ name: string; /** 同じ見出しの何番目か（0 から）。0 なら省く */ nth?: number }
export type ColumnDef = ColumnRule & Target;
export const colorOps = { contains: "を含む", equals: "と同じ", "=": "＝（数）", ">": "より大きい（数）", "<": "より小さい（数）" } as const;
export const colors = { red: "赤", orange: "橙", yellow: "黄", green: "緑", blue: "青", purple: "紫", gray: "灰" } as const;
export interface ColorMark { op: keyof typeof colorOps; value: string; /** `colors` の名前か `#rrggbb` */ color: string }
export type ColorRule = ColorMark & Target;
/** `rest` は知らない行。新しい版や手で書いた物を、書き直しで消さない。 */
export interface TableExtension { defs: ColumnDef[]; colors: ColorRule[]; rest: string[] }

const BODY = /^\s*<!--\s*(?:'{3}|`{3})?[ \t]*mdkit_extension\b[ \t]*((?:(?!-->)[\s\S])*)-->\s*$/;
export const isExtension = (html: string): boolean => BODY.test(html);
export const columnName = (text: string): string => text.replace(/\s+/g, " ").trim();

const unquote = (text: string) => /^"(?:[^"]|"")*"$/.test(text) ? text.slice(1, -1).replace(/""/g, '"') : text;
const quote = (text: string, needs: RegExp) => { const safe = text.replace(/\r?\n/g, " ").replace(/--+>/g, "→"); return !safe || needs.test(safe) || /^\s|\s$|^"/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
export function parseExtension(html: string): TableExtension | null {
  const body = BODY.exec(html)?.[1];
  if (body === undefined) return null;
  const defs: ColumnDef[] = [], marks: ColorRule[] = [], rest: string[] = [];
  for (const line of body.split(/\r?\n|<br\s*\/?>/i).map((part) => part.trim())) {
    if (!line || /^(?:'{3}|`{3})$/.test(line)) continue;
    const mark = /^colordef\s+("(?:[^"]|"")*"|.+?)(?:#(\d+))?\s*\b(contains|equals|number)\s*\((.*)\)\s*([a-z]+|#[\da-f]{6})$/i.exec(line);
    const test = mark && colorTest(mark[3].toLowerCase(), mark[4].trim()), color = mark?.[5].toLowerCase() ?? "";
    if (mark && test && (Object.hasOwn(colors, color) || color[0] === "#")) { marks.push({ ...target(mark[1], mark[2]), ...test, color }); continue; }
    const found = /^coldef\s+("(?:[^"]|"")*"|.+?)(?:#(\d+))?\s*\b(select|checkbox)\s*\((.*)\)$/.exec(line);
    const list = found && splitValues(found[4]);
    if (!found || !list) { rest.push(line); continue; }
    const at = target(found[1], found[2]);
    // 番号の無い同じ見出しは、書いた順に左の列から当てる。
    if (found[2] === undefined) { const nth = defs.filter((def) => def.name === at.name).length; if (nth) at.nth = nth; }
    defs.push(found[3] === "select" ? { ...at, kind: "select", choices: [...new Set(list.filter(Boolean))] } : { ...at, kind: "checkbox", on: list[0] || "✓", off: list[1] ?? "" });
  }
  return { defs, colors: marks, rest };
}
const target = (name: string, nth?: string): Target => ({ name: columnName(unquote(name)), ...(Number(nth) > 1 ? { nth: Number(nth) - 1 } : {}) });
function colorTest(kind: string, inside: string): Pick<ColorMark, "op" | "value"> | null {
  if (kind !== "number") { const value = columnName(unquote(inside)); return kind === "contains" && !value ? null : { op: kind as "contains" | "equals", value }; }
  const found = /^([=<>＝＜＞])\s*(.+)$/.exec(inside);
  return found && numberOf(found[2]) !== null ? { op: found[1].normalize("NFKC") as "=" | "<" | ">", value: found[2].trim() } : null;
}
export function formatExtension({ defs, colors: marks, rest }: TableExtension): string {
  if (!defs.length && !marks.length && !rest.length) return "";
  const head = ({ name, nth = 0 }: Target, needs: RegExp, usual = 0) => quote(name, needs) + (nth === usual ? "" : `#${nth + 1}`);
  const lines = defs.map((def, index) => `coldef ${head(def, /["()]|#\d+$|\b(?:select|checkbox)\b/, defs.slice(0, index).filter((item) => item.name === def.name).length)} ${def.kind}(${(def.kind === "select" ? def.choices : [def.on, def.off]).map((value) => quote(value, /[",()]/)).join(", ")})`);
  const tints = marks.map((mark) => `colordef ${head(mark, /["()]|#\d+$|\b(?:contains|equals|number)\b/)} ${mark.op.length > 1 ? `${mark.op}(${quote(mark.value, /["()]/)})` : `number(${mark.op} ${mark.value})`} ${mark.color}`);
  return `<!-- mdkit_extension\n${[...lines, ...tints, ...rest].join("\n")}\n-->`;
}
const occurrence = (names: string[], at: number) => names.slice(0, at).filter((name) => name === names[at]).length;
const indexOfNth = (names: string[], name: string, nth: number) => names.findIndex((item, at) => item === name && occurrence(names, at) === nth);
const columnOf = (names: string[], { name, nth = 0 }: Target) => indexOfNth(names, name, nth);
const targetOf = (names: string[], col: number): Target => { const nth = occurrence(names, col); return { name: names[col], ...(nth ? { nth } : {}) }; };
/** 列ごとの決まり。 */
export function rulesOf(extension: TableExtension | null, headers: string[]): (ColumnDef | null)[] {
  if (!extension?.defs.length) return headers.map(() => null);
  const names = headers.map(columnName), found = extension.defs.map((def) => columnOf(names, def));
  return names.map((_, at) => extension.defs[found.indexOf(at)] ?? null);
}
export function withRule(extension: TableExtension | null, headers: string[], col: number, rule: ColumnRule | null): TableExtension {
  const now = extension ?? { defs: [], colors: [], rest: [] }, old = rulesOf(now, headers)[col], defs = [...now.defs];
  const at = old ? defs.indexOf(old) : defs.length;
  defs.splice(at, old ? 1 : 0, ...(rule ? [{ ...rule, ...targetOf(headers.map(columnName), col) } as ColumnDef] : []));
  return { ...now, defs };
}
/** 列ごとの色の条件。書いた順。 */
export function colorsOf(extension: TableExtension | null, headers: string[]): ColorRule[][] {
  const names = headers.map(columnName), found = extension?.colors.map((mark) => columnOf(names, mark)) ?? [];
  return names.map((_, at) => found.flatMap((col, index) => col === at ? [extension!.colors[index]] : []));
}
export function withColors(extension: TableExtension | null, headers: string[], col: number, marks: ColorMark[]): TableExtension {
  const now = extension ?? { defs: [], colors: [], rest: [] }, names = headers.map(columnName), old = now.colors.map((mark) => columnOf(names, mark) === col);
  const at = old.includes(true) ? old.indexOf(true) : now.colors.length, kept = (from: number, to?: number) => now.colors.slice(from, to).filter((_, index) => !old[from + index]);
  return { ...now, colors: [...kept(0, at), ...marks.map(({ op, value, color }) => ({ op, value: columnName(value), color, ...targetOf(names, col) })), ...kept(at)] };
}
/** 決まりに合う値か。空のセルは「まだ入れていない」なので、いつも合う。 */
export const fits = (rule: ColumnRule, value: string): boolean => !value || (rule.kind === "select" ? rule.choices.includes(value) : value === rule.on || value === rule.off);
export const isOn = (rule: ColumnRule, value: string): boolean => rule.kind === "checkbox" && value === rule.on;

/** 色の条件に合うか。文字は大文字と小文字を区別しない。数として読めない値は、数の条件に合わない。 */
function matches({ op, value }: ColorRule, text: string): boolean {
  const a = columnName(text).toLowerCase(), b = columnName(value).toLowerCase();
  if (op === "equals") return a === b;
  if (op === "contains") return !!b && a.includes(b);
  const x = numberOf(a), y = numberOf(b);
  return x !== null && y !== null && (op === "=" ? x === y : op === ">" ? x > y : x < y);
}
/** 上から見て、最初に合った条件の色。 */
export const colorOf = (rules: ColorRule[], value: string): string | null => rules.find((rule) => matches(rule, value))?.color ?? null;
/** セルに付ける属性。名前の色は明暗で変わるので CSS に任せ、番号の色はその色のまま塗って、読める文字の色を選ぶ。 */
export function colorLook(color: string): { className: string; name?: string; style?: { backgroundColor: string; color: string } } {
  if (color in colors) return { className: "mdk-cell-color", name: color };
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  return { className: "mdk-cell-color", style: { backgroundColor: color, color: r * 0.299 + g * 0.587 + b * 0.114 > 140 ? "#1f2328" : "#ffffff" } };
}

/**
 * 見出しの変更に合わせて決まりを付け替え、消えた列の決まりを外す。変わらなければ同じ物を返す。
 * 見出しを 1 つ打ち替えただけなら、列の位置で追う。打っている途中で隣の列と同じ見出しになっても、決まりが隣へ移らないように。
 */
export function followHeaders(extension: TableExtension, before: string[], now: string[]): TableExtension {
  const old = before.map(columnName), next = now.map(columnName);
  const typed = old.length === next.length && old.filter((name, at) => name !== next[at]).length === 1;
  const follow = <T extends Target>(items: T[]): T[] => items.flatMap((item) => {
    const col = columnOf(old, item);
    if (col < 0 || !typed && columnOf(next, item) >= 0) return [item];
    if (old.length !== next.length) return [];
    const target = targetOf(next, col);
    return target.name === item.name && (target.nth ?? 0) === (item.nth ?? 0) ? [item] : [{ ...item, nth: undefined, ...target }];
  });
  const defs = follow(extension.defs), marks = follow(extension.colors);
  const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((item, index) => item === b[index]);
  return same(defs, extension.defs) && same(marks, extension.colors) ? extension : { ...extension, defs, colors: marks };
}
/** 引用符の中のコンマでは切らない。 */
function splitValues(text: string): string[] {
  const out: string[] = [];
  let part = "", inside = false;
  for (const char of text) {
    if (char === '"') inside = !inside;
    if (char === "," && !inside) { out.push(unquote(part.trim())); part = ""; } else part += char;
  }
  return [...out, unquote(part.trim())];
}
