/** 表の絞り込み。見え方だけの物で、文書には書かない。 */
export const ops = { contains: "を含む", "not-contains": "を含まない", equals: "と等しい", "not-equals": "と等しくない", starts: "で始まる", ends: "で終わる", gt: "より大きい", ge: "以上", lt: "より小さい", le: "以下" } as const;
export type Op = keyof typeof ops;
export interface Condition { op: Op; value: string }
export interface ColumnFilter { /** 出す値。null なら値では絞らない */ values: string[] | null; conditions: Condition[]; join: "and" | "or" }
export const noFilter: ColumnFilter = { values: null, conditions: [], join: "and" };
export const isActive = (filter: ColumnFilter | undefined): filter is ColumnFilter => !!filter && (filter.values !== null || filter.conditions.some((item) => item.value !== ""));

/** 桁区切り・通貨・% を付けたままでも数として比べる。数でなければ null。 */
export function numberOf(text: string): number | null {
  const plain = text.trim().normalize("NFKC").replace(/^[¥$€£]\s*|\s*[%円]$/g, "").replace(/(\d),(?=\d{3}(?:\D|$))/g, "$1");
  return /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : null;
}
const collator = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });
export function compareValues(a: string, b: string): number {
  const x = numberOf(a), y = numberOf(b);
  if (x !== null && y !== null) return x - y;
  return x !== null ? -1 : y !== null ? 1 : collator.compare(a, b);
}
export const cellKey = (text: string) => text.replace(/\s+/g, " ").trim();

function meets(text: string, { op, value }: Condition): boolean {
  const a = cellKey(text).toLowerCase(), b = cellKey(value).toLowerCase();
  switch (op) {
    case "contains": return a.includes(b);
    case "not-contains": return !a.includes(b);
    case "equals": return a === b || !!a && compareValues(a, b) === 0 && numberOf(a) !== null;
    case "not-equals": return !meets(text, { op: "equals", value });
    case "starts": return a.startsWith(b);
    case "ends": return a.endsWith(b);
  }
  // 大小は、空のセルと、数と文字の組では決められないので外す。
  if (!a || (numberOf(a) === null) !== (numberOf(b) === null)) return false;
  const order = compareValues(a, b);
  return op === "gt" ? order > 0 : op === "ge" ? order >= 0 : op === "lt" ? order < 0 : order <= 0;
}
export function passes(filter: ColumnFilter, text: string): boolean {
  if (filter.values && !filter.values.includes(cellKey(text))) return false;
  const used = filter.conditions.filter((item) => item.value !== "");
  return !used.length || (filter.join === "or" ? used.some((item) => meets(text, item)) : used.every((item) => meets(text, item)));
}
/** 見出しを除いた行ごとに、隠すかどうか。 */
export function hiddenRows(rows: string[][], filters: (ColumnFilter | undefined)[]): boolean[] {
  const active = filters.flatMap((filter, col) => isActive(filter) ? [{ filter, col }] : []);
  return rows.map((row) => active.some(({ filter, col }) => !passes(filter, row[col] ?? "")));
}
/** 選べる値の一覧。ほかの列の絞り込みで消えている行の値は、Excel と同じく出さない。空のセルは最後。 */
export function columnValues(rows: string[][], filters: (ColumnFilter | undefined)[], col: number): { value: string; count: number }[] {
  const hidden = hiddenRows(rows, filters.map((filter, index) => index === col ? undefined : filter));
  const count = new Map<string, number>();
  rows.forEach((row, index) => { if (!hidden[index]) { const value = cellKey(row[col] ?? ""); count.set(value, (count.get(value) ?? 0) + 1); } });
  return [...count].map(([value, n]) => ({ value, count: n })).sort((a, b) => a.value === "" ? 1 : b.value === "" ? -1 : compareValues(a.value, b.value));
}

/** 文書 1 つの、表ごと・列ごとの絞り込み。表示と直接編集で同じ物を見せるため、部品の外に置く。 */
export class TableFilters {
  tables = new Map<string, Map<string, ColumnFilter>>();
  listeners = new Set<() => void>();
  version = 0;
  subscribe = (run: () => void) => { this.listeners.add(run); return () => { this.listeners.delete(run); }; };
  snapshot = () => this.version;
  changed() { this.version++; for (const run of this.listeners) run(); }
  of(key: string, headers: string[]): (ColumnFilter | undefined)[] { const found = this.tables.get(key); return columnKeys(headers).map((name) => found?.get(name)); }
  set(key: string, headers: string[], col: number, filter: ColumnFilter): void {
    const found = this.tables.get(key) ?? new Map<string, ColumnFilter>(), name = columnKeys(headers)[col];
    if (isActive(filter)) found.set(name, filter); else found.delete(name);
    if (found.size) this.tables.set(key, found); else this.tables.delete(key);
    this.changed();
  }
  clear(key: string): void { if (this.tables.delete(key)) this.changed(); }
  /** 見出しを書き換えても、列を足しても、絞り込みを保つ。 */
  move(from: string, to: string, before: string[], now: string[]): void {
    const found = this.tables.get(from);
    if (!found || from === to) return;
    const old = columnKeys(before), next = columnKeys(now);
    this.tables.delete(from);
    const kept = [...found].flatMap(([name, filter]): [string, ColumnFilter][] => next.includes(name) ? [[name, filter]] : old.length === next.length ? [[next[old.indexOf(name)], filter]] : []);
    // 知らせない。打っている間に絞り込み直すと、書きかけの行が消える。
    if (kept.length) this.tables.set(to, new Map(kept));
  }
}
const numbered = (names: string[]): string[] => { const seen = new Map<string, number>(); return names.map((name) => { const n = (seen.get(name) ?? 0) + 1; seen.set(name, n); return `${name}\u0001${n}`; }); };
const columnKeys = (headers: string[]) => numbered(headers.map(cellKey));
/** 同じ見出しの表が並んでいても分かれるよう、何番目かを付ける。 */
export const tableKeys = (headers: string[][]): string[] => numbered(headers.map((row) => row.map(cellKey).join("\u0000")));
