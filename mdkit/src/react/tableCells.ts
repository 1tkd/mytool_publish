import { DOMParser, DOMSerializer, Fragment, type Node, type Schema } from "@milkdown/kit/prose/model";
import { TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { CellSelection, selectedRect, TableMap } from "@milkdown/kit/prose/tables";
import { MARK, gridHtml, parseTsv, toTsv, type Grid } from "../core/tableText.ts";
import { commentText } from "../core/comments.ts";
import { childrenOf, tableOf } from "./tableCommands.ts";

/** セルの文字。改行は `\n`、コメントは含めない。 */
const texts = new WeakMap<Node, string>();
export function cellText(cell: Node): string {
  let text = texts.get(cell);
  if (text === undefined) {
    text = cell.textBetween(0, cell.content.size, "\n", (leaf) => leaf.type.name === "hardbreak" ? "\n" : leaf.type.name === "image" ? String(leaf.attrs.alt ?? "") : leaf.type.name === "html" && /^<br\b/i.test(leaf.attrs.value) ? "\n" : "");
    texts.set(cell, text);
  }
  return text;
}
/** 値の全部に取り消し線が付いているか（`~~` と `<del>` `<s>`）。会話のコメントは値に数えない。 */
export function cellStruck(cell: Node): boolean {
  let open = 0, seen = false, all = true;
  cell.descendants((node) => {
    if (node.type.name === "html") {
      const tag = /^<(\/?)(?:del|s|strike)\b[^>]*>$/i.exec(node.attrs.value);
      if (tag) open = Math.max(0, open + (tag[1] ? -1 : 1));
    } else if (node.isText ? node.text!.trim() : node.type.name === "image") {
      seen = true;
      if (!open && !node.marks.some((mark) => mark.type.name === "strike_through")) all = false;
    }
  });
  return seen && all;
}
export const rowTexts = (table: Node): string[][] => childrenOf(table).map((row) => childrenOf(row).map(cellText));

/** 文字をセルの中身にする。`null` は「変えない」。 */
export function inlineOf(schema: Schema, text: string): Fragment {
  return Fragment.from(text.split("\n").flatMap((line, index) => [...(index ? [schema.nodes.hardbreak.create()] : []), ...(line ? [schema.text(line)] : [])]));
}
export type Cells = (Fragment | null)[][];
export const cellsOf = (schema: Schema, grid: Grid, skipEmpty = false): Cells => {
  const width = Math.max(...grid.map((row) => row.length));
  return grid.map((row) => Array.from({ length: width }, (_, col) => skipEmpty && !row[col] ? null : inlineOf(schema, row[col] ?? "")));
};

/** 絞り込みで見えない行。見えない物は、コピーも書き換えもしない。 */
export type Hidden = readonly boolean[];
export function selectedCells(state: EditorState, hidden: Hidden, whole = false): Node[][] {
  const rect = selectedRect(state), all = whole ? { top: 0, bottom: rect.map.height, left: 0, right: rect.map.width } : rect;
  return childrenOf(rect.table).flatMap((row, index) => index < all.top || index >= all.bottom || hidden[index] ? [] : [childrenOf(row).slice(all.left, all.right)]);
}
export const headerCells = (state: EditorState): Node[] => { const rect = selectedRect(state); return childrenOf(rect.table.child(0)).slice(rect.left, rect.right); };

/** Excel にも、この編集欄にも貼れる形。 */
export function clipboardOf(cells: Node[][]): { text: string; html: string } {
  const schema = cells[0][0].type.schema, serializer = DOMSerializer.fromSchema(schema);
  return { text: toTsv(cells.map((row) => row.map(cellText))), html: gridHtml(cells.map((row) => row.map((cell) => {
    const box = document.implementation.createHTMLDocument("").createElement("div");
    cell.forEach((block) => { box.append(serializer.serializeFragment(block.content, { document: box.ownerDocument })); });
    // Excel に貼ったとき、コメントの書き方が文字として出ないようにする。中身は属性に残る。
    for (const note of box.querySelectorAll<HTMLElement>('[data-type="html"]')) if (commentText(note.dataset.value ?? "") !== null) note.textContent = "";
    return box.innerHTML;
  }))) };
}

/** 自分で置いた表は装飾ごと読む。ほかの表は、Excel と同じ区切りの文字の方を信じる（HTML の側には見た目の改行や空白が混ざる）。 */
export function pastedCells(schema: Schema, html: string, text: string): Cells | null {
  if (!/<table\b/i.test(html)) return null;
  const page = new window.DOMParser().parseFromString(html, "text/html"), tables = page.querySelectorAll("table");
  if (tables.length !== 1) return null;
  const rows = [...tables[0].rows];
  if (tables[0].hasAttribute(MARK)) {
    const parser = DOMParser.fromSchema(schema);
    return rows.map((row) => [...row.cells].map((cell) => { const block = schema.nodes.paragraph.create(); return parser.parse(cell, { topNode: block, preserveWhitespace: "full" }).content; }));
  }
  // 表のほかに文があるページの切り抜きは、表だけの貼り付けではない。
  const rest = page.body.cloneNode(true) as HTMLElement;
  rest.querySelectorAll("table, style, script").forEach((node) => { node.remove(); });
  if (rest.textContent?.trim()) return null;
  if (text) return cellsOf(schema, parseTsv(text));
  return rows.length ? cellsOf(schema, rows.map((row) => [...row.cells].map((cell) => { cell.querySelectorAll("br").forEach((br) => { br.replaceWith("\n"); }); return (cell.textContent ?? "").trim(); }))) : null;
}

const fill = (cell: Node, content: Fragment) => cell.type.create(cell.attrs, cell.type.schema.nodes.paragraph.create(null, content));

/**
 * 選んだ所の左上から埋める。Excel と同じく、選んだ範囲が貼る物の整数倍なら繰り返し、足りない行と列は足す。
 * 絞り込み中は見えている行だけに入れる（Excel は隠れた行も書き換えるが、見えない物が消えたことに気付けない）。
 */
export function pasteCells(state: EditorState, cells: Cells, hidden: Hidden): Transaction {
  const rect = selectedRect(state), { table, tableStart } = rect, grid = childrenOf(table).map(childrenOf);
  const height = cells.length, width = Math.max(...cells.map((row) => row.length));
  const rows = grid.flatMap((_, index) => index >= rect.top && !hidden[index] ? [index] : []);
  const chosen = state.selection instanceof CellSelection ? { rows: rows.filter((index) => index < rect.bottom).length, cols: rect.right - rect.left } : { rows: 0, cols: 0 };
  const down = chosen.rows && chosen.rows % height === 0 ? chosen.rows : height, across = chosen.cols && chosen.cols % width === 0 ? chosen.cols : width;
  const headerCell = table.child(0).child(0).type, bodyCell = table.child(1).child(0).type;
  while (rows.length < down) { rows.push(grid.length); grid.push(grid[0].map((cell) => bodyCell.createAndFill({ alignment: cell.attrs.alignment })!)); }
  for (const [index, row] of grid.entries()) while (row.length < rect.left + across) row.push((index ? bodyCell : headerCell).createAndFill({ alignment: null })!);
  for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) {
    const content = cells[y % height][x % width], row = grid[rows[y]], col = rect.left + x;
    if (content) row[col] = fill(row[col], content);
  }
  const next = tableOf(table, grid), tr = state.tr.replaceWith(tableStart - 1, tableStart - 1 + table.nodeSize, next), map = TableMap.get(next);
  const at = (row: number, col: number) => tableStart + map.map[row * map.width + col];
  const first = at(rows[0], rect.left), last = at(rows[down - 1], rect.left + across - 1);
  return tr.setSelection(first === last ? TextSelection.near(tr.doc.resolve(first + tr.doc.nodeAt(first)!.nodeSize - 1), -1) : CellSelection.create(tr.doc, first, last)).scrollIntoView();
}

/** 選んだセルを空にする。セルが選ばれていなければ null。 */
export function clearCells(state: EditorState, hidden: Hidden): Transaction | null {
  if (!(state.selection instanceof CellSelection)) return null;
  const rect = selectedRect(state), tr = state.tr;
  for (let row = rect.bottom - 1; row >= rect.top; row--) for (let col = rect.right - 1; !hidden[row] && col >= rect.left; col--) {
    const pos = rect.tableStart + rect.map.map[row * rect.map.width + col], cell = state.doc.nodeAt(pos)!;
    if (cell.textContent || cell.content.size > 2) tr.replaceWith(pos + 1, pos + cell.nodeSize - 1, state.schema.nodes.paragraph.create());
  }
  return tr.setSelection(CellSelection.create(tr.doc, tr.mapping.map(state.selection.$anchorCell.pos), tr.mapping.map(state.selection.$headCell.pos)));
}

/** セル 1 つの中身を入れ替える。 */
/**
 * セルの値だけを替えた段落。セル全体に付いた書式（取り消し線・太字・リンク・`<u>` など）と、会話のコメントは残す。
 * 一部にだけ付いた書式は、新しい値のどこに当てるか決まらないので外す。
 */
export function restyled(schema: Schema, cell: Node, text: string): Node {
  const leaves: Node[] = [];
  cell.descendants((node) => { if (node.isLeaf) leaves.push(node); });
  const isText = (node: Node) => node.isText && !!node.text!.trim();
  const words = leaves.filter(isText), first = leaves.findIndex(isText), last = leaves.length - 1 - [...leaves].reverse().findIndex(isText);
  const comments = leaves.filter((node) => node.type.name === "html" && commentText(node.attrs.value) !== null);
  const marks = words[0]?.marks.filter((mark) => words.every((node) => mark.isInSet(node.marks))) ?? [];
  const tag = (node: Node | undefined, shape: RegExp) => node?.type.name === "html" ? shape.exec(node.attrs.value)?.[1].toLowerCase() : undefined;
  const wraps: [Node, Node][] = [];
  if (words.length) {
    const before = leaves.slice(0, first).filter((node) => !comments.includes(node)).reverse(), after = leaves.slice(last + 1).filter((node) => !comments.includes(node));
    for (let at = 0; tag(before[at], /^<([a-z][\w-]*)\b[^>]*>$/i) && tag(before[at], /^<([a-z][\w-]*)\b[^>]*>$/i) === tag(after[at], /^<\/([a-z][\w-]*)\s*>$/i); at++) wraps.push([before[at], after[at]]);
  }
  const body = childNodes(inlineOf(schema, text)).map((node) => node.isText ? node.mark(marks) : node);
  return schema.nodes.paragraph.create(null, [...(text ? [...wraps.map(([open]) => open).reverse(), ...body, ...wraps.map(([, close]) => close)] : []), ...comments]);
}
const childNodes = (fragment: Fragment): Node[] => { const out: Node[] = []; fragment.forEach((node) => { out.push(node); }); return out; };
export function setCellText(state: EditorState, pos: number, text: string): Transaction {
  const cell = state.doc.nodeAt(pos)!;
  const tr = state.tr.replaceWith(pos + 1, pos + cell.nodeSize - 1, restyled(state.schema, cell, text));
  return tr.setSelection(state.selection instanceof CellSelection ? CellSelection.create(tr.doc, tr.mapping.map(state.selection.$anchorCell.pos, -1), tr.mapping.map(state.selection.$headCell.pos, -1)) : TextSelection.near(tr.doc.resolve(pos + tr.doc.nodeAt(pos)!.nodeSize - 1), -1));
}

/** 1 行目を見出しにした新しい表。 */
export function newTable(schema: Schema, cells: Cells): Node {
  const { table, table_header_row: headerRow, table_row: row, table_header: header, table_cell: cell, paragraph } = schema.nodes;
  const width = Math.max(...cells.map((line) => line.length)), body = cells.length > 1 ? cells : [...cells, []];
  return table.create(null, body.map((line, index) => (index ? row : headerRow).create(null, Array.from({ length: width }, (_, col) => (index ? cell : header).create({ alignment: null }, paragraph.create(null, line[col] ?? Fragment.empty))))));
}
export function insertTable(state: EditorState, cells: Cells): Transaction {
  const node = newTable(state.schema, cells), { paragraph } = state.schema.nodes, tr = state.tr;
  let { $to } = state.selection;
  if (!state.selection.empty) { tr.deleteSelection(); $to = tr.selection.$to; }
  let at: number;
  if ($to.depth === 0) { at = $to.pos; tr.insert(at, node); }
  else if ($to.parent.type === paragraph && !$to.parent.content.size) { at = $to.before(); tr.replaceWith(at, $to.after(), node); }
  else { at = $to.after(); tr.insert(at, node); }
  return tr.setSelection(TextSelection.near(tr.doc.resolve(at + 3))).scrollIntoView();
}

/** 本文の行を列の値で並べ替える。空のセルは、どちらの向きでも最後。 */
export function sortRows(state: EditorState, pos: number, col: number, compare: (a: string, b: string) => number, direction: 1 | -1): Transaction {
  const table = state.doc.nodeAt(pos)!, [head, ...rows] = childrenOf(table);
  const value = (row: Node) => cellText(row.child(col)).trim();
  const sorted = rows.map((row, index) => ({ row, index })).sort((a, b) => {
    const x = value(a.row), y = value(b.row);
    return !x || !y ? Number(!x) - Number(!y) || a.index - b.index : direction * compare(x, y) || a.index - b.index;
  });
  return state.tr.replaceWith(pos + 1, pos + table.nodeSize - 1, [head, ...sorted.map((item) => item.row)]);
}
