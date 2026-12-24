import { Fragment, type Node } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { isInTable, selectedRect, TableMap, type TableRect } from "@milkdown/kit/prose/tables";

export type TableEdit = "row-above" | "row-below" | "col-left" | "col-right" | "delete-row" | "delete-col" | "delete-table";

/**
 * 実際に消える範囲。見本（赤）と削除の両方がこれを使い、見せた物と違う物を消さない。
 * GFM の表は見出し行と本文 1 行が必須なので、残りが足りなければ表ごと消す。
 */
function removal(rect: TableRect, kind: TableEdit): "row" | "col" | "table" {
  if (kind === "delete-row" && rect.map.height - (rect.bottom - rect.top) >= 2) return "row";
  if (kind === "delete-col" && rect.map.width > rect.right - rect.left) return "col";
  return "table";
}

export const childrenOf = (node: Node) => Array.from({ length: node.childCount }, (_, index) => node.child(index));

/** 並べ直したセルで表を作り直す。先頭の行が替わったら、見出しと本文のセルの種類も入れ替える。 */
export function tableOf(table: Node, grid: Node[][]): Node {
  const rows = [table.child(0).type, table.child(1).type], cells = [table.child(0).child(0).type, table.child(1).child(0).type];
  return table.copy(Fragment.from(grid.map((row, index) => rows[Math.min(index, 1)].create(null, row.map((cell) => {
    const type = cells[Math.min(index, 1)];
    return cell.type === type ? cell : type.create({ alignment: cell.attrs.alignment }, cell.content);
  })))));
}

/** 選んでいるセルを基準にした行・列の追加と削除。「元に戻す」1 回で戻るように 1 つの変更にまとめる。 */
export function editTable(state: EditorState, kind: TableEdit): Transaction | null {
  if (!isInTable(state)) return null;
  const rect = selectedRect(state);
  const { table, tableStart } = rect;
  const from = tableStart - 1;
  const to = from + table.nodeSize;
  const removing = kind.startsWith("delete") ? removal(rect, kind) : null;
  if (removing === "table") {
    const parent = state.doc.resolve(from).parent;
    const tr = parent.childCount === 1 ? state.tr.replaceWith(from, to, state.schema.nodes.paragraph.create()) : state.tr.delete(from, to);
    return tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(from, tr.doc.content.size)))).scrollIntoView();
  }
  const headerCell = table.child(0).child(0).type;
  const bodyCell = table.child(1).child(0).type;
  // 揃えの指定が無い列は null。node の既定（left）に任せると、足した列だけ `:---` になる。
  const empty = (index: number, alignment: unknown = null) => (index === 0 ? headerCell : bodyCell).createAndFill({ alignment })!;
  let grid = childrenOf(table).map(childrenOf);
  let row = rect.top;
  let col = rect.left;
  if (kind === "row-above" || kind === "row-below") {
    row = kind === "row-above" ? rect.top : rect.bottom;
    grid.splice(row, 0, grid[0].map((cell) => empty(row, cell.attrs.alignment)));
  } else if (kind === "col-left" || kind === "col-right") {
    col = kind === "col-left" ? rect.left : rect.right;
    grid.forEach((cells, index) => cells.splice(col, 0, empty(index)));
  } else if (removing === "row") grid = grid.filter((_, index) => index < rect.top || index >= rect.bottom);
  else grid = grid.map((cells) => cells.filter((_, index) => index < rect.left || index >= rect.right));
  const next = tableOf(table, grid);
  const tr = state.tr.replaceWith(from, to, next);
  const map = TableMap.get(next);
  const cell = map.map[Math.min(row, map.height - 1) * map.width + Math.min(col, map.width - 1)];
  return tr.setSelection(TextSelection.near(tr.doc.resolve(tableStart + cell + 1))).scrollIntoView();
}

const key = new PluginKey<TableEdit | null>("mdkit-table-preview");

/** 押す前の見本を出す・消す。文書は変えないので、履歴にも保存の状態にも残らない。 */
export function previewTableEdit(state: EditorState, kind: TableEdit | null): Transaction | null {
  return key.getState(state) === kind ? null : state.tr.setMeta(key, kind).setMeta("addToHistory", false);
}

function added(tag: "tr" | "td" | "th", cells: ("td" | "th")[] = []): HTMLElement {
  const element = document.createElement(tag);
  element.contentEditable = "false";
  if (tag !== "tr") element.className = "mdk-table-add";
  for (const cell of cells) element.append(added(cell));
  if (!cells.length) element.textContent = "\u00a0";
  return element;
}

export function tablePreviewDecorations(state: EditorState, kind: TableEdit | null): DecorationSet {
  if (!kind || !isInTable(state)) return DecorationSet.empty;
  const rect = selectedRect(state);
  const { map, table, tableStart } = rect;
  const marks: Decoration[] = [];
  if (kind.startsWith("delete")) {
    const range = removal(rect, kind);
    map.map.forEach((pos, index) => {
      const row = Math.floor(index / map.width);
      const col = index % map.width;
      const hit = range === "table" || (range === "row" ? row >= rect.top && row < rect.bottom : col >= rect.left && col < rect.right);
      if (hit) marks.push(Decoration.node(tableStart + pos, tableStart + pos + table.nodeAt(pos)!.nodeSize, { class: "mdk-table-remove" }));
    });
  } else if (kind === "row-above" || kind === "row-below") {
    const row = kind === "row-above" ? rect.top : rect.bottom;
    let pos = tableStart;
    for (let index = 0; index < row; index++) pos += table.child(index).nodeSize;
    marks.push(Decoration.widget(pos, () => added("tr", Array<"td" | "th">(map.width).fill(row === 0 ? "th" : "td")), { key: kind, side: -1, ignoreSelection: true }));
  } else {
    const col = kind === "col-left" ? rect.left : rect.right;
    for (let row = 0; row < map.height; row++) {
      marks.push(Decoration.widget(tableStart + map.positionAt(row, col, table), () => added(row === 0 ? "th" : "td"), { key: `${kind}-${row}`, side: -1, ignoreSelection: true }));
    }
  }
  return DecorationSet.create(state.doc, marks);
}

export function tablePreview(): Plugin<TableEdit | null> {
  return new Plugin<TableEdit | null>({
    key,
    state: {
      init: () => null,
      // 文書が変わったら見本を消す。押した直後に、次の 1 回分の見本を出し続けると、まだ終わっていないように見える。
      apply: (tr, value) => { const next = tr.getMeta(key) as TableEdit | null | undefined; return next !== undefined ? next : tr.docChanged ? null : value; },
    },
    props: { decorations: (state) => tablePreviewDecorations(state, key.getState(state) ?? null) },
  });
}
