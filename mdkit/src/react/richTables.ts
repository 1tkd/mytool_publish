import type { Node } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { closeHistory } from "@milkdown/kit/prose/history";
import { CellSelection, isInTable, selectedRect } from "@milkdown/kit/prose/tables";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { colorLook, colorOf, colorsOf, columnName, fits, followHeaders, formatExtension, isOn, parseExtension, rulesOf, type ColorRule, type ColumnDef, type TableExtension } from "../core/tableExtension.ts";
import { hiddenRows, isActive, tableKeys, type TableFilters } from "../core/tableFilter.ts";
import { childrenOf } from "./tableCommands.ts";
import { cellStruck, restyled, rowTexts, setCellText, type Hidden } from "./tableCells.ts";

/** 表の列の決まり（選択肢・チェックボックス）と絞り込みを、直接編集の画面に出す。文書は、値を選んだときだけ変える。 */
export interface TableInfo { pos: number; node: Node; key: string; headers: string[]; /** 見出しを除く */ rows: string[][]; extension: TableExtension | null; rules: (ColumnDef | null)[]; colors: ColorRule[][] }
interface Shown { tables: TableInfo[]; hidden: Hidden[]; marks: DecorationSet }
export interface TableHandlers { onFilter(anchor: Element, pos: number, col: number): void; onChoose(anchor: Element, cell: number, rule: ColumnDef): void }

const read = new WeakMap<Node, Pick<TableInfo, "headers" | "rows" | "extension" | "rules" | "colors">>();
function contentOf(node: Node) {
  let found = read.get(node);
  if (!found) {
    const [headers, ...rows] = rowTexts(node), extension = node.attrs.extension ? parseExtension(node.attrs.extension) : null;
    read.set(node, found = { headers, rows, extension, rules: rulesOf(extension, headers), colors: colorsOf(extension, headers) });
  }
  return found;
}
export function tablesIn(doc: Node): TableInfo[] {
  const found: Omit<TableInfo, "key">[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "table") { found.push({ pos, node, ...contentOf(node) }); return false; }
    return !node.isTextblock;
  });
  const keys = tableKeys(found.map((item) => item.headers));
  return found.map((item, index) => ({ ...item, key: keys[index] }));
}

/** 表を書き換えたとき、隠れていた行だけを隠したままにする。絞り込み直すと、打っている行や足した行が目の前で消える。 */
export function carryHidden(old: Node, now: Node, hidden: Hidden): Hidden {
  if (old === now || !hidden.includes(true)) return hidden;
  const a = childrenOf(old), b = childrenOf(now);
  if (a.length === b.length) return hidden;
  let head = 0, tail = 0;
  while (head < Math.min(a.length, b.length) && a[head].eq(b[head])) head++;
  while (tail < Math.min(a.length, b.length) - head && a[a.length - 1 - tail].eq(b[b.length - 1 - tail])) tail++;
  return b.map((_, index) => index < head ? hidden[index] : index >= b.length - tail ? hidden[index - b.length + a.length] : false);
}

const key = new PluginKey<Shown>("mdkit-tables");
/** 絞り込み直しで、見える行が変わった */
export const tablesRedrawn = (tr: Transaction) => !!tr.getMeta(key);
export const tableInfos = (state: EditorState): TableInfo[] => key.getState(state)?.tables ?? [];
export const infoAt = (state: EditorState, pos: number) => tableInfos(state).find((item) => item.pos === pos) ?? null;
export function hiddenAt(state: EditorState, pos: number): Hidden {
  const shown = key.getState(state), at = shown?.tables.findIndex((item) => item.pos === pos) ?? -1;
  return at < 0 ? [] : shown!.hidden[at];
}
/** 選んでいる表の、見えない行。 */
export const hiddenHere = (state: EditorState): Hidden => isInTable(state) ? hiddenAt(state, selectedRect(state).tableStart - 1) : [];

/** セルの中の位置から、行・列・決まりを引く。 */
export function cellInfo(state: EditorState, pos: number) {
  const $pos = state.doc.resolve(pos);
  for (let depth = $pos.depth; depth > 1; depth--) {
    if (!/^table_(?:cell|header)$/.test($pos.node(depth).type.name)) continue;
    const table = infoAt(state, $pos.before(depth - 2)), row = $pos.index(depth - 2), col = $pos.index(depth - 1);
    return table && { table, row, col, cell: $pos.before(depth), value: row ? table.rows[row - 1]?.[col] ?? "" : table.headers[col] ?? "", rule: row ? table.rules[col] : null };
  }
  return null;
}
export type CellInfo = NonNullable<ReturnType<typeof cellInfo>>;

const value = (text: string) => columnName(text);
function put(view: EditorView, tr: Transaction) { view.dispatch(closeHistory(tr)); }
export function chooseValue(view: EditorView, cell: number, text: string): void {
  if (!view.editable || !view.state.doc.nodeAt(cell)) return;
  put(view, setCellText(view.state, cell, text));
  view.focus();
}
/** 選んでいるチェックのセルを、まとめて切り替える。1 つでもオフがあれば全部オンにする。 */
function toggleSelected(view: EditorView): boolean {
  const { state } = view;
  const cells: CellInfo[] = [];
  if (state.selection instanceof CellSelection) state.selection.forEachCell((_node, pos) => { const info = cellInfo(state, pos + 1); if (info) cells.push(info); });
  else { const info = cellInfo(state, state.selection.from); if (info) cells.push(info); }
  const hidden = hiddenHere(state), targets = cells.filter((item) => item.row > 0 && !hidden[item.row]);
  if (!targets.length || targets.some((item) => item.rule?.kind !== "checkbox")) return false;
  const on = targets.some((item) => !isOn(item.rule!, value(item.value)));
  let tr = state.tr;
  for (const { cell, rule } of [...targets].sort((a, b) => b.cell - a.cell)) {
    if (rule?.kind !== "checkbox") continue;
    // 後ろから書くので、前のセルの位置は動かない。
    const old = tr.doc.nodeAt(cell)!, text = on ? rule.on : rule.off;
    tr = tr.replaceWith(cell + 1, cell + old.nodeSize - 1, restyled(state.schema, old, text));
  }
  tr.setSelection(state.selection instanceof CellSelection
    ? CellSelection.create(tr.doc, tr.mapping.map(state.selection.$anchorCell.pos, -1), tr.mapping.map(state.selection.$headCell.pos, -1))
    : TextSelection.near(tr.doc.resolve(targets[0].cell + 2)));
  put(view, tr);
  return true;
}
const checked = (info: CellInfo | null): info is CellInfo => info?.rule?.kind === "checkbox" && fits(info.rule, value(info.value));

function button(className: string, label: string): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button"; element.className = className; element.contentEditable = "false"; element.tabIndex = -1;
  element.title = label; element.setAttribute("aria-label", label);
  // 押した時点で止めないと、カーソルが先に動いてスクロールする。
  element.addEventListener("mousedown", (event) => { event.preventDefault(); });
  return element;
}

export function richTables(filters: TableFilters, handlers: TableHandlers): Plugin<Shown> {
  const hide = (info: TableInfo): Hidden => [false, ...hiddenRows(info.rows, filters.of(info.key, info.headers))];
  const draw = (doc: Node, tables: TableInfo[], hidden: Hidden[]): DecorationSet => {
    if (!tables.length) return DecorationSet.empty;
    const marks: Decoration[] = [];
    tables.forEach((info, at) => {
      const { node, pos, rules, headers } = info, off = hidden[at], active = filters.of(info.key, headers);
      const gone = off.filter(Boolean).length;
      if (active.some(isActive)) marks.push(Decoration.node(pos, pos + node.nodeSize, {}, { mdkRows: `${off.length - 1 - gone} / ${off.length - 1} 行` }));
      let rowPos = pos + 1;
      node.forEach((row, _offset, index) => {
        if (off[index]) marks.push(Decoration.node(rowPos, rowPos + row.nodeSize, { class: "mdk-row-hidden" }));
        let cellPos = rowPos + 1;
        row.forEach((cell, _at, col) => {
          const rule = rules[col], text = value(index ? info.rows[index - 1][col] ?? "" : "");
          // 取り消した値は済んだ物なので、条件の色より優先して薄くする。
          const struck = !off[index] && cellStruck(cell);
          if (struck) marks.push(Decoration.node(cellPos, cellPos + cell.nodeSize, { class: "mdk-cell-struck" }));
          const color = index && !struck && !off[index] ? colorOf(info.colors[col], text) : null;
          if (color) {
            const { className, name, style } = colorLook(color);
            marks.push(Decoration.node(cellPos, cellPos + cell.nodeSize, { class: className, ...(name ? { "data-color": name } : {}), ...(style ? { style: `background-color: ${style.backgroundColor}; color: ${style.color}` } : {}) }));
          }
          if (!index) {
            const on = isActive(active[col]);
            marks.push(Decoration.widget(cellPos + 1, (view, getPos) => {
              const element = button(`mdk-filter-button${on ? " mdk-filter-on" : ""}`, on ? "この列で絞り込み中" : "この列で絞り込む・並べ替える");
              element.addEventListener("click", (event) => { event.preventDefault(); const here = getPos(), found = here === undefined ? null : cellInfo(view.state, here); if (found) handlers.onFilter(element, found.table.pos, found.col); });
              return element;
            }, { side: -1, ignoreSelection: true, stopEvent: () => true, key: `filter${on}` }));
          } else if (rule && !off[index]) {
            const good = fits(rule, text), state = rule.kind !== "checkbox" ? "" : !good ? "bad" : isOn(rule, text) ? "on" : "off";
            marks.push(Decoration.node(cellPos, cellPos + cell.nodeSize, { class: `mdk-cell-${rule.kind}${good ? "" : " mdk-cell-bad"}`, ...(state ? { "data-state": state } : {}), ...(good ? {} : { title: "この列で決めた値ではありません" }) }));
            marks.push(Decoration.widget(cellPos + 1, (view, getPos) => {
              const element = button(rule.kind === "checkbox" ? "mdk-check" : "mdk-choose", rule.kind === "checkbox" ? `${text || "（空）"}。押すと切り替え` : "値を選ぶ（Alt+↓）");
              if (rule.kind === "checkbox") { element.setAttribute("role", "checkbox"); element.setAttribute("aria-checked", state === "bad" ? "mixed" : String(state === "on")); }
              element.addEventListener("click", (event) => {
                event.preventDefault();
                const here = getPos(), found = here === undefined ? null : cellInfo(view.state, here);
                if (!found?.rule || !view.editable) return;
                if (found.rule.kind === "select") handlers.onChoose(element, found.cell, found.rule);
                else chooseValue(view, found.cell, isOn(found.rule, value(found.value)) ? found.rule.off : found.rule.on);
              });
              return element;
            }, { side: -1, ignoreSelection: true, stopEvent: () => true, key: `${rule.kind}${state}${state === "bad" ? "" : text}` }));
          }
          cellPos += cell.nodeSize;
        });
        rowPos += row.nodeSize;
      });
    });
    return DecorationSet.create(doc, marks);
  };
  const fresh = (doc: Node): Shown => { const tables = tablesIn(doc), hidden = tables.map(hide); return { tables, hidden, marks: draw(doc, tables, hidden) }; };
  return new Plugin<Shown>({
    key,
    state: {
      init: (_config, state) => fresh(state.doc),
      apply(tr, old) {
        if (tr.getMeta(key)) return fresh(tr.doc);
        if (!tr.docChanged) return old;
        const tables = tablesIn(tr.doc);
        const hidden = tables.map((info, index) => tables.length === old.tables.length ? carryHidden(old.tables[index].node, info.node, old.hidden[index]) : hide(info));
        return { tables, hidden, marks: draw(tr.doc, tables, hidden) };
      },
    },
    appendTransaction(transactions, old, state) {
      const before = tableInfos(old), now = tableInfos(state);
      if (transactions.some((tr) => tr.docChanged)) {
        if (before.length !== now.length) return null;
        const tr = state.tr;
        now.forEach((info, index) => {
          if (!info.extension || before[index].node === info.node) return;
          const next = followHeaders(info.extension, before[index].headers, info.headers);
          if (next !== info.extension) tr.setNodeAttribute(info.pos, "extension", formatExtension(next));
        });
        return tr.docChanged ? tr : null;
      }
      // カーソルだけが動いて隠れた行に入ったら、同じ向きの次の見える行へ送る。
      if (!(state.selection instanceof TextSelection) || old.selection.eq(state.selection)) return null;
      const here = cellInfo(state, state.selection.head);
      const hidden = here && hiddenAt(state, here.table.pos);
      if (!here || !hidden?.[here.row]) return null;
      const step = state.selection.head < old.selection.head ? -1 : 1;
      let row = here.row;
      while (hidden[row]) row += step;
      if (row >= hidden.length) return state.tr.setSelection(Selection.near(state.doc.resolve(here.table.pos + here.table.node.nodeSize), 1)).scrollIntoView();
      let pos = here.table.pos + 1;
      for (let index = 0; index < row; index++) pos += here.table.node.child(index).nodeSize;
      for (let col = 0; col < here.col; col++) pos += here.table.node.child(row).child(col).nodeSize;
      return state.tr.setSelection(TextSelection.near(state.doc.resolve(pos + 2))).scrollIntoView();
    },
    view(view) {
      const stop = filters.subscribe(() => { if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, true).setMeta("addToHistory", false)); });
      return {
        destroy: stop,
        update(_view, previous) {
          const before = tableInfos(previous), now = tableInfos(view.state);
          if (before === now || before.length !== now.length) return;
          now.forEach((info, index) => { if (info.key !== before[index].key) filters.move(before[index].key, info.key, before[index].headers, info.headers); });
        },
      };
    },
    props: {
      decorations(state) {
        const { marks } = key.getState(state)!, here = isInTable(state) && state.selection instanceof TextSelection ? cellInfo(state, state.selection.head) : null;
        // 文字を隠したチェックのセルでは、カーソルが見えない。どこに居るかを枠で出す。
        return checked(here) ? marks.add(state.doc, [Decoration.node(here.cell, here.cell + state.doc.nodeAt(here.cell)!.nodeSize, { class: "mdk-cell-here" })]) : marks;
      },
      handleTextInput(view) { return !(view.state.selection instanceof CellSelection) && checked(cellInfo(view.state, view.state.selection.from)); },
    },
  });
}

/** 表の plugin より先に受けるキー。 */
export function handleTableKey(view: EditorView, event: KeyboardEvent, choose: TableHandlers["onChoose"]): boolean {
  if (!view.editable || event.isComposing || event.keyCode === 229 || !isInTable(view.state)) return false;
  const here = cellInfo(view.state, view.state.selection.from);
  if (event.altKey && event.key === "ArrowDown" && here?.rule?.kind === "select") {
    const dom = view.nodeDOM(here.cell);
    if (dom instanceof Element) choose(dom.querySelector(".mdk-choose") ?? dom, here.cell, here.rule);
    event.preventDefault();
    return true;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (event.key === " " || event.key === "Enter" && checked(here)) { if (!toggleSelected(view)) return false; event.preventDefault(); return true; }
  if ((event.key === "Backspace" || event.key === "Delete") && checked(here) && !(view.state.selection instanceof CellSelection)) { event.preventDefault(); if (here.value) chooseValue(view, here.cell, ""); return true; }
  return false;
}
