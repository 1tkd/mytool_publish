import type { Ast, Reading, Span } from "./types.ts";

export interface Change extends Span { text: string }
/** 重ならない差し替えをまとめて行う。同じ所への差し込みは、渡した順に並ぶ。 */
export function splice(code: string, changes: Change[]): string {
  const sorted = changes.map((change, order) => ({ ...change, order })).sort((a, b) => a.start - b.start || a.end - b.end || a.order - b.order);
  let out = "", at = 0;
  for (const change of sorted) {
    if (change.start < at) throw new Error("差し替える範囲が重なっています");
    out += code.slice(at, change.start) + change.text;
    at = change.end;
  }
  return out + code.slice(at);
}
export const put = (code: string, span: Span, text: string): string => splice(code, [{ start: span.start, end: span.end, text }]);
export const textOf = (code: string, span: Span): string => code.slice(span.start, span.end);

/** 構文木を上から順にたどる。`parents` は外側から。 */
export function walk(ast: Ast, visit: (node: Ast, parents: Ast[]) => void, parents: Ast[] = []): void {
  visit(ast, parents);
  for (const child of ast.children ?? []) walk(child, visit, [...parents, ast]);
}
export function all(ast: Ast, ...types: string[]): Ast[] {
  const found: Ast[] = [];
  walk(ast, (node) => { if (types.includes(node.type)) found.push(node); });
  return found;
}

export const lineStart = (code: string, at: number): number => code.lastIndexOf("\n", at - 1) + 1;
/** 行の終わり（改行の手前）。 */
export const lineEnd = (code: string, at: number): number => { const end = code.indexOf("\n", at); return end < 0 ? code.length : end; };
export const indentAt = (code: string, at: number): string => /^[ \t]*/.exec(code.slice(lineStart(code, at)))![0];

/** 改行の後ろに字下げを足す。引用符の中の改行は文字なので触らない。 */
export const indentLines = (text: string, indent: string): string => { let open = false; return text.replace(/["\n]/g, (char) => { if (char === '"') open = !open; return char === "\n" && !open ? char + indent : char; }); };
/** `at` のある行の後ろに行を足す。字下げは `indent` か、その行と同じ。 */
export function addLineAfter(code: string, at: number, text: string, indent = indentAt(code, at)): string {
  const end = lineEnd(code, at);
  return code.slice(0, end) + "\n" + text.split("\n").map((line) => line && indent + line).join("\n") + code.slice(end);
}
/** `at` のある行の前に行を足す。 */
export function addLineBefore(code: string, at: number, text: string, indent = indentAt(code, at)): string {
  const start = lineStart(code, at);
  return code.slice(0, start) + text.split("\n").map((line) => line && indent + line).join("\n") + "\n" + code.slice(start);
}
/** 図の終わりに行を足す。後ろの空行は残す。 */
export function addLineAtEnd(code: string, text: string, indent = "  "): string {
  const end = code.trimEnd().length;
  return code.slice(0, end) + "\n" + text.split("\n").map((line) => line && indent + line).join("\n") + code.slice(end);
}
/**
 * 文を消す。行にそれしか無ければ行ごと、`;` で並んでいれば区切りを 1 つだけ一緒に消す。
 * 行末の `%%` のコメントは文の一部ではないので、あるときはコメントを残す。
 */
export function cut(code: string, span: Span): string {
  const start = lineStart(code, span.start), end = lineEnd(code, span.end);
  const before = code.slice(start, span.start), after = code.slice(span.end, end);
  if (!before.trim() && !after.replace(/;/g, "").trim()) return end < code.length ? code.slice(0, start) + code.slice(end + 1) : code.slice(0, Math.max(0, start - 1));
  const next = /^[ \t]*;[ \t]*/.exec(after);
  if (next) return code.slice(0, span.start) + code.slice(span.end + next[0].length);
  const previous = /[ \t]*;[ \t]*$/.exec(before);
  return code.slice(0, span.start - (previous?.[0].length ?? 0)) + code.slice(span.end);
}
/** いくつかの文を消す。後ろから消すので、前の範囲はずれない。 */
export const cutAll = (code: string, spans: Span[]): string => [...spans].sort((a, b) => b.start - a.start).reduce(cut, code);
/** 前後に並んだ 2 つの文を入れ替える。間の文字（改行・コメント）は動かさない。 */
export const swap = (code: string, a: Span, b: Span): string => {
  const [first, second] = a.start < b.start ? [a, b] : [b, a];
  return code.slice(0, first.start) + textOf(code, second) + code.slice(first.end, second.start) + textOf(code, first) + code.slice(second.end);
};

/** 名前の出てくる所を全部替える。`write` は書き方（引用符など）。引用符の中を指す範囲なら、引用符ごと替える。 */
export function rename(reading: Reading, kinds: string[], name: string, write: (span: Span) => string): string {
  const seen = new Set<number>();
  return splice(reading.code, reading.symbols.filter((symbol) => kinds.includes(symbol.kind) && symbol.name === name).flatMap(({ range }) => {
    const span = quoted(reading.code, range);
    if (seen.has(span.start)) return [];
    seen.add(span.start);
    return [{ ...span, text: write(span) }];
  }));
}
/** 範囲のすぐ外が引用符なら、引用符まで広げる。 */
export function quoted(code: string, span: Span): Span {
  const mark = code[span.start - 1];
  return (mark === '"' || mark === "'") && code[span.end] === mark ? { start: span.start - 1, end: span.end + 1 } : { start: span.start, end: span.end };
}
/** まだ使っていない名前。`A`、`B`、… の順か、`base` に番号を付ける。 */
export function freeName(used: Iterable<string>, base = ""): string {
  const names = new Set(used);
  if (base && !names.has(base)) return base;
  if (base) { let n = 2; while (names.has(`${base}${n}`)) n++; return `${base}${n}`; }
  for (let n = 0; ; n++) { const name = String.fromCharCode(65 + n % 26) + (n >= 26 ? Math.floor(n / 26) : ""); if (!names.has(name)) return name; }
}
/** 名前を `data-ast` / 構文木の `id` に入る形にする（Mermaid の規則と同じ）。 */
export const astName = (name: string): string => name.replace(/[%>@#]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
/** 改行を空白にする。 */
export const oneLine = (text: string): string => text.replace(/\s*[\r\n]+\s*/g, " ").trim();
