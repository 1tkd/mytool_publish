import type { Nodes } from "mdast";
import { parse, stringLength } from "./markdown.ts";
import { escapeHtml } from "./text.ts";

/** 表の四角い範囲。セルの中の改行は `\n`。 */
export type Grid = string[][];

/**
 * Excel が貼り付け用に置く文字と同じ形。引用符で囲むのは改行（かタブ）を含むセルだけで、そのときだけ中の `"` を重ねる。
 * ふつうのセルの `"` に手を加えないのも Excel と同じ。
 */
export const toTsv = (grid: Grid): string => grid.map((row) => row.map((cell) => /[\t\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell).join("\t")).join("\r\n");
export const toCsv = (grid: Grid): string => grid.map((row) => row.map((cell) => /[",\r\n]|^\s|\s$/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell).join(",")).join("\r\n");

/** 区切り文字の表を読む。引用符はセルの先頭にあるときだけ効き、閉じていなければただの文字とみなす。 */
export function parseSeparated(text: string, separator: string): Grid {
  const source = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const grid: Grid = [[]];
  let at = 0;
  for (;;) {
    let cell = "";
    if (source[at] === '"') {
      const quoted = /^"((?:[^"]|"")*)"/.exec(source.slice(at));
      const after = quoted ? at + quoted[0].length : -1;
      if (quoted && (after === source.length || source[after] === "\n" || source.startsWith(separator, after))) { cell = quoted[1].replace(/""/g, '"'); at = after; }
    }
    while (at < source.length && source[at] !== "\n" && !source.startsWith(separator, at)) cell += source[at++];
    grid[grid.length - 1].push(cell);
    if (at >= source.length) return grid;
    if (source[at] === "\n") { grid.push([]); at++; } else at += separator.length;
  }
}
export const parseTsv = (text: string): Grid => parseSeparated(text, "\t");

/** 表として扱える、列のそろったタブ区切りか。字下げにタブを使った文を表にしない。 */
export function looksTabular(text: string): boolean {
  if (!text.includes("\t") || /^\t/m.test(text)) return false;
  const grid = parseTsv(text);
  return grid.every((row) => row.length === grid[0].length) && grid[0].length > 1;
}

export const transpose = <T>(grid: T[][], empty: T): T[][] => Array.from({ length: Math.max(0, ...grid.map((row) => row.length)) }, (_, col) => grid.map((row) => row[col] ?? empty));

/**
 * 表計算へ渡す HTML。セルの中は渡された HTML のまま。
 * `mso-data-placement` が無いと、Excel はセルの中の改行を別の行に分ける。
 */
export const MARK = "data-mdkit-cells";
export function gridHtml(cells: string[][], marked = true): string {
  const rows = cells.map((row) => `<tr>${row.map((cell) => `<td>${cell.replace(/<br\b[^>]*>/gi, '<br style="mso-data-placement:same-cell">')}</td>`).join("")}</tr>`).join("");
  return `<table${marked ? ` ${MARK}="1"` : ""}><tbody>${rows}</tbody></table>`;
}
export const plainHtml = (text: string): string => escapeHtml(text).replace(/\n/g, "<br>");

export type BreakStyle = "keep" | "space" | "br";
export const withBreaks = (grid: Grid, style: BreakStyle): Grid => style === "keep" ? grid : grid.map((row) => row.map((cell) => cell.replace(/\n/g, style === "br" ? "<br>" : " ")));

/** 1 行目を名前にした一覧。同じ見出しは後ろに番号を付けて、値を失わない。 */
export function toJson(grid: Grid): string {
  const seen = new Map<string, number>();
  const names = (grid[0] ?? []).map((name, index) => {
    const base = name.replace(/\s+/g, " ").trim() || `列${index + 1}`, count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count > 1 ? `${base}_${count}` : base;
  });
  return JSON.stringify(grid.slice(1).map((row) => Object.fromEntries(names.map((name, index) => [name, row[index] ?? ""]))), null, 2);
}
export function toMarkdownTable(grid: Grid): string {
  const cell = (text: string) => text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, "<br>");
  const line = (row: string[]) => `| ${row.map(cell).join(" | ")} |`;
  return [line(grid[0] ?? []), line((grid[0] ?? []).map(() => "---")).replace(/\\/g, ""), ...grid.slice(1).map(line)].join("\n");
}

/** 等幅で読むと桁がそろう文字。メールやチャットに貼るための形。 */
export function toAligned(grid: Grid): string {
  const flat = withBreaks(grid, "space"), widths = transpose(flat, "").map((col) => Math.max(...col.map(stringLength)));
  return flat.map((row) => row.map((cell, col) => cell + " ".repeat(Math.max(0, widths[col] - stringLength(cell)))).join("  ").trimEnd()).join("\n");
}

export const copyFormats = { tsv: "Excel（タブ区切り）", csv: "CSV（カンマ区切り）", markdown: "Markdown の表", html: "HTML のソース", json: "JSON", aligned: "桁をそろえた文字" } as const;
export interface CopyOptions { format: keyof typeof copyFormats; breaks: BreakStyle; transpose: boolean }
export function writeGrid(grid: Grid, options: CopyOptions): string {
  const cells = withBreaks(options.transpose ? transpose(grid, "") : grid, options.breaks);
  switch (options.format) {
    case "tsv": return toTsv(cells);
    case "csv": return toCsv(cells);
    case "markdown": return toMarkdownTable(cells);
    case "html": return gridHtml(cells.map((row) => row.map(plainHtml)), false).replace(/<br [^>]*>/g, "<br>").replace(/<\/tr>/g, "</tr>\n");
    case "json": return toJson(cells);
    case "aligned": return toAligned(cells);
  }
}

export const pasteFormats = { auto: "自動で見分ける", tsv: "タブ区切り（Excel）", csv: "カンマ区切り（CSV）", markdown: "Markdown の表", json: "JSON", spaces: "2 つ以上の空白で区切る", lines: "1 行を 1 つのセルに" } as const;
export type PasteFormat = keyof typeof pasteFormats;
export interface PasteOptions { format: PasteFormat; transpose: boolean; trim: boolean }

function markdownGrid(text: string): Grid | null {
  const table = parse(text).children.find((node) => node.type === "table");
  const plain = (node: Nodes): string => node.type === "break" || node.type === "html" && /^<br\b/i.test(node.value) ? "\n" : node.type === "html" ? "" : "value" in node ? node.value : "children" in node ? node.children.map(plain).join("") : "";
  return table?.type === "table" ? table.children.map((row) => row.children.map(plain)) : null;
}
function jsonGrid(text: string): Grid | null {
  let data: unknown;
  try { data = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(data) || !data.length) return null;
  const show = (value: unknown) => value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  if (data.every(Array.isArray)) return data.map((row: unknown[]) => row.map(show));
  if (!data.every((row) => row && typeof row === "object")) return null;
  const names = [...new Set(data.flatMap((row: object) => Object.keys(row)))];
  return [names, ...data.map((row: Record<string, unknown>) => names.map((name) => show(row[name])))];
}
export function guessFormat(text: string): Exclude<PasteFormat, "auto"> {
  if (/^[^\n]*\|[^\n]*\n[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\||\n|$)/m.test(text) && markdownGrid(text)) return "markdown";
  if (text.includes("\t")) return "tsv";
  if (/^\s*\[/.test(text) && jsonGrid(text)) return "json";
  const commas = parseSeparated(text, ",");
  if (commas[0].length > 1 && commas.every((row) => row.length === commas[0].length)) return "csv";
  const lines = text.trim().split(/\n/);
  return lines.length > 1 && lines.every((line) => /\S {2,}\S/.test(line)) ? "spaces" : "lines";
}
/** 読めない形なら null。 */
export function readGrid(source: string, options: PasteOptions): Grid | null {
  const text = source.replace(/\r\n?/g, "\n");
  if (!text.trim()) return null;
  const format = options.format === "auto" ? guessFormat(text) : options.format;
  const grid = format === "tsv" ? parseTsv(text) : format === "csv" ? parseSeparated(text, ",") : format === "markdown" ? markdownGrid(text) : format === "json" ? jsonGrid(text)
    : text.replace(/\n+$/, "").split("\n").map((line) => format === "spaces" ? line.trim().split(/ {2,}/) : [line]);
  if (!grid) return null;
  const cells = options.trim ? grid.map((row) => row.map((cell) => cell.trim())) : grid;
  return options.transpose ? transpose(cells, "") : cells;
}
