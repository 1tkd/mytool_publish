import { DOMSerializer, Fragment, Slice, type Node } from "@milkdown/kit/prose/model";
import { TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { CellSelection, isInTable, selectedRect } from "@milkdown/kit/prose/tables";
import type { EditorView } from "@milkdown/kit/prose/view";
import { parseTsv, readGrid, transpose } from "../core/tableText.ts";
import { inCodeBlock } from "./blockCommands.ts";
import { clearCells, clipboardOf, cellsOf, inlineOf, insertTable, newTable, pasteCells, pastedCells, selectedCells, type Cells } from "./tableCells.ts";
import { hiddenHere } from "./richTables.ts";

export interface Pasted { text: string; html: string }
export type PasteMode = "plain" | "markdown" | "code" | "quote" | "table" | "transpose" | "skip-empty" | "values" | "one-cell";
export const pastedOf = (data: DataTransfer): Pasted => ({ text: data.getData("text/plain"), html: data.getData("text/html") });
const lf = (text: string) => text.replace(/\r\n?/g, "\n");

/** 文字だけ。空行で段落を分け、表の中ではセルの中の改行にする。 */
function plain(state: EditorState, source: string): Transaction {
  const text = lf(source).replace(/\n$/, ""), { schema } = state;
  if (inCodeBlock(state)) return state.tr.insertText(text);
  if (state.selection instanceof CellSelection) return pasteCells(state, [[inlineOf(schema, text)]], hiddenHere(state));
  const blocks = isInTable(state) ? [text] : text.split(/\n[ \t]*\n+/);
  if (blocks.length === 1) { const tr = state.tr.replaceSelection(new Slice(inlineOf(schema, blocks[0]), 0, 0)); return tr.scrollIntoView(); }
  return state.tr.replaceSelection(new Slice(Fragment.from(blocks.map((block) => schema.nodes.paragraph.create(null, inlineOf(schema, block)))), 1, 1)).scrollIntoView();
}

/** 形式を選んだ貼り付け。できない所では null。 */
export function pasteAs(state: EditorState, { text, html }: Pasted, mode: PasteMode, parse: (markdown: string) => Node | null): Transaction | null {
  const { schema } = state, hidden = hiddenHere(state), grid = () => readGrid(text, { format: "auto", transpose: mode === "transpose", trim: false });
  if (mode === "plain") return plain(state, text);
  if (mode === "one-cell") return isInTable(state) ? pasteCells(state, [[inlineOf(schema, lf(text).replace(/\n$/, ""))]], hidden) : null;
  if (mode === "transpose" || mode === "skip-empty" || mode === "values") {
    if (!isInTable(state)) return null;
    if (mode === "transpose") { const rich = pastedCells(schema, html, text); if (rich) return pasteCells(state, transpose(rich, null), hidden); }
    const found = grid();
    return found && pasteCells(state, cellsOf(schema, found, mode === "skip-empty"), hidden);
  }
  if (isInTable(state)) return null;
  if (mode === "table") { const cells = pastedCells(schema, html, text), found = cells ? null : grid(); return cells ? insertTable(state, cells) : found && insertTable(state, cellsOf(schema, found)); }
  if (mode === "code") { const node = schema.nodes.code_block.create(null, text ? schema.text(lf(text).replace(/\n$/, "")) : null); return state.tr.replaceSelectionWith(node, false).scrollIntoView(); }
  const doc = parse(lf(text));
  if (!doc) return null;
  if (mode === "quote") return state.tr.replaceSelectionWith(schema.nodes.blockquote.create(null, doc.content), false).scrollIntoView();
  return state.tr.replaceSelection(doc.childCount === 1 && doc.firstChild!.isTextblock ? new Slice(doc.content, 1, 1) : new Slice(doc.content, 0, 0)).scrollIntoView();
}

const single = (cells: Cells) => cells.length === 1 && cells[0].length === 1;
/** ふつうの貼り付けのうち、表に関わる物。表に関わらなければ null で、元の貼り付けに任せる。 */
export function pasteTable(state: EditorState, data: Pasted): Transaction | null {
  if (inCodeBlock(state)) return null;
  const inside = isInTable(state), chosen = state.selection instanceof CellSelection, text = lf(data.text);
  const cells = pastedCells(state.schema, data.html, data.text) ?? (chosen && text || inside && text.replace(/\n$/, "").includes("\t") ? cellsOf(state.schema, parseTsv(text)) : null);
  if (!cells) {
    // 何行もの文字をそのまま読ませると、表がそこで 2 つに割れる。
    return inside && !data.html && text.replace(/\n$/, "").includes("\n") ? plain(state, text) : null;
  }
  if (single(cells) && !chosen) return state.tr.replaceSelection(new Slice(cells[0][0] ?? Fragment.empty, 0, 0)).scrollIntoView();
  return inside ? pasteCells(state, cells, hiddenHere(state)) : insertTable(state, cells);
}

/** セルを選んでいるときだけ、Excel と同じ形で置く。 */
export function copyCells(view: EditorView, event: ClipboardEvent, cut: boolean): boolean {
  const { state } = view;
  if (!event.clipboardData || !(state.selection instanceof CellSelection)) return false;
  const cells = selectedCells(state, hiddenHere(state));
  if (!cells.length) return false;
  const data = clipboardOf(cells);
  event.preventDefault();
  event.clipboardData.clearData();
  event.clipboardData.setData("text/plain", data.text);
  event.clipboardData.setData("text/html", data.html);
  if (cut && view.editable) { const tr = clearCells(state, hiddenHere(state)); if (tr) view.dispatch(tr); }
  return true;
}

/** 選んだ文章を、形を指定して書き出す。 */
export function textAs(state: EditorState, format: "plain" | "markdown" | "html", serialize: (doc: Node) => string): string {
  const slice = state.selection.content();
  if (format === "plain") return slice.content.textBetween(0, slice.content.size, "\n", (leaf) => leaf.type.name === "hardbreak" ? "\n" : leaf.type.name === "image" ? String(leaf.attrs.alt ?? "") : "");
  if (format === "html") {
    const box = document.implementation.createHTMLDocument("").createElement("div");
    box.append(DOMSerializer.fromSchema(state.schema).serializeFragment(slice.content, { document: box.ownerDocument }));
    return box.innerHTML;
  }
  const doc = state.schema.topNodeType.createAndFill(null, slice.content);
  return doc ? serialize(doc).trimEnd() : "";
}
/** この表の後ろに、別の表を置く。 */
export function insertAfterTable(state: EditorState, cells: Cells): Transaction {
  const rect = selectedRect(state), end = rect.tableStart - 1 + rect.table.nodeSize, tr = state.tr.insert(end, newTable(state.schema, cells));
  return tr.setSelection(TextSelection.near(tr.doc.resolve(end + 3))).scrollIntoView();
}
