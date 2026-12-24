import { createContext, useContext, useMemo, useState, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";
import type { ExtraProps } from "react-markdown";
import type { Element, ElementContent, Root } from "hast";
import { colorLook, colorOf, colorsOf, columnName, fits, isExtension, isOn, parseExtension, rulesOf, type ColumnDef } from "../core/tableExtension.ts";
import { columnValues, hiddenRows, isActive, tableKeys, TableFilters } from "../core/tableFilter.ts";
import { FilterPanel } from "./FilterPanel.tsx";

export const FiltersContext = createContext<TableFilters | null>(null);
const isElement = (node: Root["children"][number] | ElementContent): node is Element => node.type === "element";
const has = (node: Element, name: string) => Array.isArray(node.properties.className) && node.properties.className.includes(name);
/** 直接編集のセルの文字と同じ読み方。コメントと、変更の表示で消した文字は数えない。 */
function textOf(node: ElementContent): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element" || has(node, "mdk-comment") || has(node, "mdk-del")) return "";
  return node.tagName === "br" ? "\n" : node.tagName === "img" ? String(node.properties.alt ?? "") : node.children.map(textOf).join("");
}
/** 値の全部に取り消し線が付いているか。直接編集の `cellStruck` と同じ決まり。 */
function struckOf(cell: Element): boolean {
  let seen = false, all = true;
  const visit = (node: ElementContent, on: boolean) => {
    if (node.type === "text" ? node.value.trim() : node.type === "element" && node.tagName === "img") { seen = true; if (!on) all = false; }
    else if (isElement(node) && !has(node, "mdk-comment") && !has(node, "mdk-del")) node.children.forEach((child) => visit(child, on || /^(?:del|s|strike)$/.test(node.tagName)));
  };
  cell.children.forEach((child) => visit(child, false));
  return seen && all;
}
const changed = (node: Element): boolean => node.children.some((child) => isElement(child) && (has(child, "mdk-add") || has(child, "mdk-del") || changed(child)));
const parts = (node: Element, tag: RegExp) => node.children.filter((child): child is Element => child.type === "element" && tag.test(child.tagName));
/** 見出しが 1 行だけの表（Markdown の表）だけを扱う。 */
function read(table: Element): { header: Element; rows: Element[] } | null {
  const [head, ...more] = parts(table, /^thead$/), header = head && parts(head, /^tr$/);
  return header?.length === 1 && !more.length ? { header: header[0], rows: parts(table, /^tbody$/).flatMap((body) => parts(body, /^tr$/)) } : null;
}
const cellsOf = (row: Element) => parts(row, /^t[hd]$/);

/** 表の直後の列の決まりを表に持たせ、文書の中の何番目の表かを決める。消毒の後に掛けるので、本文の HTML が騙ることはできない。 */
export function rehypeTables() {
  return (tree: Root) => {
    const tables: { node: Element; headers: string[] }[] = [];
    const visit = (parent: Root | Element) => {
      let last: Element | null = null;
      parent.children = (parent.children as ElementContent[]).filter((node) => {
        if (node.type === "comment" && isExtension(`<!--${node.value}-->`)) { if (last) last.properties.dataMdkRules = `<!--${node.value}-->`; return !last; }
        if (isElement(node)) {
          const found = node.tagName === "table" ? read(node) : null;
          if (found) tables.push({ node, headers: cellsOf(found.header).map(textOf) }); else visit(node);
          last = found ? node : null;
        } else if (node.type !== "text" || node.value.trim()) last = null;
        return true;
      });
    };
    visit(tree);
    const keys = tableKeys(tables.map((item) => item.headers));
    tables.forEach(({ node }, index) => { node.properties.dataMdkTable = keys[index]; });
  };
}

interface TableValue { rules: Map<unknown, { rule: ColumnDef | null; text: string; color: string | null; struck: boolean }>; hidden: Set<unknown>; heads: Element[]; active: boolean[]; open(anchor: globalThis.Element, col: number): void }
const TableContext = createContext<TableValue | null>(null);

export function FilterBar({ rows, onClear }: { rows: string; onClear(): void }) {
  return <div className="mdk-filter-bar">絞り込み中 {rows}<button type="button" onClick={onClear}>絞り込みを解除</button></div>;
}

export function MdTable({ node, ...props }: ComponentProps<"table"> & ExtraProps) {
  const store = useContext(FiltersContext)!;
  const version = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  const [open, setOpen] = useState<{ anchor: DOMRect; col: number } | null>(null);
  const key = typeof node?.properties.dataMdkTable === "string" ? node.properties.dataMdkTable : null;
  const table = useMemo(() => {
    const found = node && key !== null ? read(node) : null;
    if (!found) return null;
    const rows = found.rows.map((row) => cellsOf(row)), texts = rows.map((row) => row.map(textOf)), heads = cellsOf(found.header), headers = heads.map(textOf);
    const extension = typeof node!.properties.dataMdkRules === "string" ? parseExtension(node!.properties.dataMdkRules) : null, defs = rulesOf(extension, headers), colors = colorsOf(extension, headers), rules: TableValue["rules"] = new Map();
    for (const cell of heads) if (struckOf(cell)) rules.set(cell, { rule: null, text: "", color: null, struck: true });
    rows.forEach((row, y) => row.forEach((cell, x) => {
      const text = columnName(texts[y][x]), struck = struckOf(cell), color = struck ? null : colorOf(colors[x] ?? [], text), rule = changed(cell) ? null : defs[x] ?? null;
      if (rule || color || struck) rules.set(cell, { rule, text, color, struck });
    }));
    return { rows: found.rows, texts, heads, headers, rules };
  }, [node, key]);
  const { dataMdkTable: _key, dataMdkRules: _rules, "data-mdk-table": _dataKey, "data-mdk-rules": _dataRules, ...rest } = props as Record<string, unknown>;
  const context = useMemo<TableValue | null>(() => {
    if (!table) return null;
    const filters = store.of(key!, table.headers), gone = hiddenRows(table.texts, filters);
    return { rules: table.rules, heads: table.heads, active: filters.map(isActive), hidden: new Set(table.rows.filter((_, index) => gone[index])), open: (anchor, col) => setOpen({ anchor: anchor.getBoundingClientRect(), col }) };
  }, [table, key, store, version]);
  return <div className="mdk-table">
    {context?.active.includes(true) && <FilterBar rows={`${table!.rows.length - context.hidden.size} / ${table!.rows.length} 行`} onClear={() => store.clear(key!)} />}
    <TableContext.Provider value={context}><table {...rest} /></TableContext.Provider>
    {open && table && <FilterPanel key={open.col} anchor={open.anchor} title={columnName(table.headers[open.col])} values={columnValues(table.texts, store.of(key!, table.headers), open.col)} filter={store.of(key!, table.headers)[open.col]}
      onApply={(filter) => { store.set(key!, table.headers, open.col, filter); setOpen(null); }} onClose={() => setOpen(null)} />}
  </div>;
}
export function MdRow({ node, className, ...props }: ComponentProps<"tr"> & ExtraProps) {
  const hidden = useContext(TableContext)?.hidden.has(node);
  return <tr {...props} className={[className, hidden && "mdk-row-hidden"].filter(Boolean).join(" ") || undefined} />;
}
export function MdHead({ node, children, className, ...props }: ComponentProps<"th"> & ExtraProps) {
  const table = useContext(TableContext), col = node && table ? table.heads.indexOf(node) : -1;
  return <th {...props} className={[className, table?.rules.get(node)?.struck && "mdk-cell-struck"].filter(Boolean).join(" ") || undefined}>{col >= 0 && <button type="button" className={`mdk-filter-button${table!.active[col] ? " mdk-filter-on" : ""}`} title={table!.active[col] ? "この列で絞り込み中" : "この列で絞り込む"} aria-label="この列で絞り込む"
    onClick={(event) => { event.stopPropagation(); table!.open(event.currentTarget, col); }} />}{children}</th>;
}
export function MdCell({ node, children, className, ...props }: ComponentProps<"td"> & ExtraProps) {
  const found = useContext(TableContext)?.rules.get(node);
  if (!found) return <td {...props} className={className}>{children}</td>;
  const { rule, text } = found, look = found.color === null ? null : colorLook(found.color), struck = found.struck && "mdk-cell-struck";
  const paint = look ? { "data-color": look.name, style: { ...props.style, ...look.style } } : {};
  if (!rule) return <td {...props} {...paint} className={[className, look?.className, struck].filter(Boolean).join(" ")}>{children}</td>;
  const good = fits(rule, text), on = isOn(rule, text);
  const mark: ReactNode = rule.kind === "checkbox" ? <span className="mdk-check" role="checkbox" aria-checked={good ? on : "mixed"} aria-disabled="true" aria-label={text || "（空）"} title={text || undefined} /> : <span className="mdk-choose" aria-hidden />;
  return <td {...props} {...paint} className={[className, look?.className, struck, `mdk-cell-${rule.kind}`, good ? "" : "mdk-cell-bad"].filter(Boolean).join(" ")} data-state={rule.kind !== "checkbox" ? undefined : !good ? "bad" : on ? "on" : "off"} title={good ? undefined : "この列で決めた値ではありません"}>{mark}<span className="mdk-cell-text">{children}</span></td>;
}
