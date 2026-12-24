import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cellKey, noFilter, ops, type ColumnFilter, type Condition, type Op } from "../core/tableFilter.ts";

interface Props {
  anchor: DOMRect;
  title: string;
  values: { value: string; count: number }[];
  filter: ColumnFilter | undefined;
  onApply(filter: ColumnFilter): void;
  onClose(): void;
  /** 並べ替えは文書を書き換えるので、編集できる画面だけが渡す。 */
  onSort?(direction: 1 | -1): void;
}
const empty: Condition = { op: "contains", value: "" };

/** Excel のフィルターと同じ並び: 並べ替え、条件、値の一覧。OK を押すまで表は変わらない。 */
export function FilterPanel({ anchor, title, values, filter = noFilter, onApply, onClose, onSort }: Props) {
  const root = useRef<HTMLFormElement>(null);
  const [find, setFind] = useState("");
  const [chosen, setChosen] = useState(() => new Set(filter.values ?? values.map((item) => item.value)));
  const [conditions, setConditions] = useState<[Condition, Condition]>([filter.conditions[0] ?? empty, filter.conditions[1] ?? empty]);
  const [join, setJoin] = useState(filter.join);
  const shown = useMemo(() => values.filter((item) => cellKey(item.value).toLowerCase().includes(find.trim().toLowerCase())), [values, find]);
  const marked = shown.filter((item) => chosen.has(item.value)).length;
  useLayoutEffect(() => {
    const element = root.current!, { width, height } = element.getBoundingClientRect();
    element.style.left = `${Math.max(4, Math.min(anchor.right - width, window.innerWidth - width - 4))}px`;
    element.style.top = `${Math.max(4, Math.min(anchor.bottom + 2, window.innerHeight - height - 4))}px`;
    element.querySelector<HTMLInputElement>(".mdk-filter-find")?.focus({ preventScroll: true });
  }, [anchor]);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const outside = (event: Event) => { if (!(event.target instanceof Node) || !root.current?.contains(event.target)) close.current(); };
    const resize = () => close.current();
    document.addEventListener("pointerdown", outside, true); document.addEventListener("wheel", outside, true); window.addEventListener("resize", resize);
    return () => { document.removeEventListener("pointerdown", outside, true); document.removeEventListener("wheel", outside, true); window.removeEventListener("resize", resize); };
  }, []);
  const apply = () => {
    // 検索で絞ってから OK を押したときは、Excel と同じく、見えている中で選んだ物だけを出す。
    const list = (find.trim() ? shown : values).filter((item) => chosen.has(item.value)).map((item) => item.value);
    // ほかの列の絞り込みで一覧に出ていない値は、選んだままにする。
    if (!find.trim()) list.push(...(filter.values ?? []).filter((value) => !values.some((item) => item.value === value)));
    onApply({ values: values.every((item) => list.includes(item.value)) ? null : list, conditions: conditions.filter((item) => item.value !== ""), join });
  };
  const toggle = (value: string, on: boolean) => setChosen((now) => { const next = new Set(now); if (on) next.add(value); else next.delete(value); return next; });
  const condition = (index: 0 | 1) => {
    const set = (part: Partial<Condition>) => setConditions((now) => { const next: [Condition, Condition] = [...now]; next[index] = { ...now[index], ...part }; return next; });
    return <div className="mdk-filter-condition"><input aria-label={`条件 ${index + 1} の値`} placeholder="文字・数" value={conditions[index].value} onChange={(event) => set({ value: event.target.value })} />
      <select aria-label={`条件 ${index + 1}`} value={conditions[index].op} onChange={(event) => set({ op: event.target.value as Op })}>{Object.entries(ops).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>;
  };
  return createPortal(<form ref={root} className="mdk-menu mdk-filter-panel" role="dialog" aria-label={`「${title}」の絞り込み`}
    onSubmit={(event) => { event.preventDefault(); apply(); }}
    onContextMenu={(event) => { event.stopPropagation(); }}
    onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.preventDefault(); onClose(); } }}>
    <strong className="mdk-filter-title">{title || "（名前の無い列）"}</strong>
    {onSort && <div className="mdk-filter-row"><button type="button" onClick={() => onSort(1)}>昇順に並べ替え</button><button type="button" onClick={() => onSort(-1)}>降順に並べ替え</button></div>}
    <fieldset><legend>条件</legend>{condition(0)}
      {(conditions[0].value || conditions[1].value) && <><div className="mdk-filter-row"><label><input type="radio" name="join" checked={join === "and"} onChange={() => setJoin("and")} />かつ</label><label><input type="radio" name="join" checked={join === "or"} onChange={() => setJoin("or")} />または</label></div>{condition(1)}</>}</fieldset>
    <fieldset><legend>値</legend>
      <input className="mdk-filter-find" type="search" aria-label="値を探す" placeholder="値を探す" value={find} onChange={(event) => setFind(event.target.value)} />
      <div className="mdk-filter-values">
        <label><input type="checkbox" checked={shown.length > 0 && marked === shown.length} ref={(input) => { if (input) input.indeterminate = marked > 0 && marked < shown.length; }}
          onChange={(event) => { for (const item of shown) toggle(item.value, event.target.checked); }} />{find.trim() ? "（見つかった物すべて）" : "（すべて選択）"}</label>
        {shown.map(({ value, count }) => <label key={value}><input type="checkbox" checked={chosen.has(value)} onChange={(event) => toggle(value, event.target.checked)} /><span>{value || "（空白）"}</span><small>{count}</small></label>)}
      </div></fieldset>
    <div className="mdk-filter-row mdk-filter-foot"><button type="button" onClick={() => onApply(noFilter)}>解除</button><button type="button" onClick={onClose}>戻る</button><button type="submit" disabled={!marked} className="mdk-primary">OK</button></div>
  </form>, document.body);
}
