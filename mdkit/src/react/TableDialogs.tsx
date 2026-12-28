import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { colorLook, colorOps, colors as palette, columnName, formatExtension, type ColorMark, type ColumnRule } from "../core/tableExtension.ts";
import { numberOf } from "../core/tableFilter.ts";
import { copyFormats, guessFormat, pasteFormats, readGrid, writeGrid, type BreakStyle, type CopyOptions, type Grid, type PasteFormat, type PasteOptions } from "../core/tableText.ts";

export function Dialog({ title, children, foot, onClose, onSubmit, className = "" }: { title: string; children: ReactNode; foot: ReactNode; onClose(): void; onSubmit(): void; className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { dialog.current?.showModal(); dialog.current?.querySelector<HTMLElement>("[data-focus]")?.focus(); return () => { dialog.current?.close(); }; }, []);
  return <dialog ref={dialog} className={`mdk-convert mdk-table-dialog ${className}`} aria-labelledby={id} onCancel={(event) => { event.preventDefault(); onClose(); }}
    onContextMenu={(event) => event.stopPropagation()} onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.preventDefault(); onClose(); } }}>
    <form onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
      <header className="mdk-convert-head"><strong id={id}>{title}</strong><button type="button" title="閉じる（Esc）" onClick={onClose}>閉じる ✕</button></header>
      <div className="mdk-table-dialog-body">{children}</div>
      <footer className="mdk-convert-foot">{foot}</footer>
    </form></dialog>;
}

export function TableSizeDialog({ onClose, onInsert }: { onClose(): void; onInsert(row: number, col: number): void }) {
  const [rows, setRows] = useState("3");
  const [cols, setCols] = useState("3");
  const row = Number(rows), col = Number(cols);
  const valid = [row, col].every((n) => Number.isInteger(n) && n >= 1) && row * col <= 10000;
  return <Dialog title="表を挿入" onClose={onClose} onSubmit={() => { if (valid) onInsert(row, col); }}
    foot={<><button type="button" onClick={onClose}>キャンセル</button><button type="submit" disabled={!valid}>挿入</button></>}>
    <label>行数（見出し行を含む）<input data-focus type="number" min="1" required value={rows} onFocus={(e) => e.target.select()} onChange={(e) => setRows(e.target.value)} /></label>
    <label>列数<input type="number" min="1" required value={cols} onFocus={(e) => e.target.select()} onChange={(e) => setCols(e.target.value)} /></label>
    {!valid && <p role="alert">行数・列数は 1 以上の整数で、合計 10,000 セル以内にしてください。</p>}
  </Dialog>;
}

const YES = /^(済|済み|完了|対応済|対応済み|ok|yes|true|on|x|1|はい|有|あり|○|◯|✓|✔|☑)$/i;
/** 今入っている値から、オン・オフの値を当てる。 */
export function guessCheck(values: string[]): { on: string; off: string } {
  const on = values.find((value) => YES.test(value));
  const off = values.find((value) => value !== on);
  return { on: on ?? (values.length === 2 ? values[0] : "✓"), off: values.length <= 2 ? off ?? "" : "" };
}

/** 列の決まりを決める画面。 */
export function ColumnDialog({ name, rule, colors, values, onApply, onClose }: { name: string; rule: ColumnRule | null; colors: ColorMark[]; /** 今この列に入っている値（空を除く、重なりなし） */ values: string[]; onApply(rule: ColumnRule | null, colors: ColorMark[]): void; onClose(): void }) {
  const guessed = useMemo(() => guessCheck(values), [values]);
  const [kind, setKind] = useState<ColumnRule["kind"] | "none">(rule?.kind ?? "none");
  const [choices, setChoices] = useState(rule?.kind === "select" ? rule.choices.join("\n") : values.join("\n"));
  const [on, setOn] = useState(rule?.kind === "checkbox" ? rule.on : guessed.on);
  const [off, setOff] = useState(rule?.kind === "checkbox" ? rule.off : guessed.off);
  const [marks, setMarks] = useState<ColorMark[]>(() => colors.map(({ op, value, color }) => ({ op, value, color })));
  const list = [...new Set(choices.split("\n").map(columnName).filter(Boolean))];
  const next: ColumnRule | null = kind === "select" ? { kind, choices: list } : kind === "checkbox" ? { kind, on: columnName(on), off: columnName(off) } : null;
  const problem = kind === "select" && !list.length ? "選択肢を 1 つ以上書いてください" : kind === "checkbox" && !columnName(on) ? "オンの値を書いてください" : kind === "checkbox" && columnName(on) === columnName(off) ? "オンとオフは別の値にしてください" : marks.some((mark) => mark.op === "contains" && !columnName(mark.value)) ? "色の条件の文字を書いてください" : marks.some((mark) => mark.op.length === 1 && numberOf(mark.value) === null) ? "色の条件に数を書いてください" : "";
  const outside = next && !problem ? values.filter((value) => next.kind === "select" ? !next.choices.includes(value) : value !== next.on && value !== next.off) : [];
  return <Dialog title={`列の設定: ${name || "（名前の無い列）"}`} onClose={onClose} onSubmit={() => { if (!problem) onApply(next, marks); }}
    foot={<><span role="status">{problem}</span><button type="button" onClick={onClose}>戻る</button><button type="submit" className="mdk-primary" disabled={!!problem}>決定</button></>}>
    <div className="mdk-radio-row" role="radiogroup" aria-label="値の入れ方">
      {([["none", "ふつうの文字"], ["select", "選択肢から選ぶ"], ["checkbox", "チェックボックス"]] as const).map(([value, label]) => <label key={value}><input type="radio" name="kind" checked={kind === value} data-focus={kind === value || undefined} onChange={() => setKind(value)} />{label}</label>)}</div>
    {kind === "select" && <label className="mdk-field">選択肢（1 行に 1 つ）<textarea rows={6} value={choices} onChange={(event) => setChoices(event.target.value)} spellCheck={false} /></label>}
    {kind === "checkbox" && <div className="mdk-check-values"><label className="mdk-field"><span><span className="mdk-check" data-on aria-hidden /> オンの値</span><input value={on} onChange={(event) => setOn(event.target.value)} /></label>
      <label className="mdk-field"><span><span className="mdk-check" aria-hidden /> オフの値</span><input value={off} placeholder="（空のまま）" onChange={(event) => setOff(event.target.value)} /></label></div>}
    {outside.length > 0 && <p className="mdk-dialog-note">決めた値に無い文字が入っているセルがあります（{outside.slice(0, 5).join("、")}{outside.length > 5 ? " ほか" : ""}）。文字はそのまま残し、赤い波線を付けます。</p>}
    <ColorMarks marks={marks} first={values[0] ?? ""} onChange={setMarks} />
    {(next || marks.length > 0) && !problem && <details><summary>文書に書かれる内容</summary><pre className="mdk-dialog-source">{formatExtension({ defs: next ? [{ ...next, name: columnName(name) }] : [], colors: marks.map((mark) => ({ ...mark, value: columnName(mark.value), name: columnName(name) })), rest: [] })}</pre></details>}
  </Dialog>;
}

/** 値の条件でセルに色を付ける。 */
function ColorMarks({ marks, first, onChange }: { marks: ColorMark[]; /** 足したときに入れておく値 */ first: string; onChange(marks: ColorMark[]): void }) {
  const set = (at: number, part: Partial<ColorMark>) => onChange(marks.map((mark, index) => index === at ? { ...mark, ...part } : mark));
  const names = Object.keys(palette);
  return <fieldset className="mdk-color-marks"><legend>セルの色</legend>
    {marks.map((mark, at) => {
      const { className, name, style } = colorLook(mark.color);
      return <div key={at} className="mdk-color-row" role="group" aria-label={`条件 ${at + 1}`}>
        <span>値が</span><input aria-label="条件の値" value={mark.value} placeholder={mark.op === "equals" ? "（空のセル）" : mark.op === "contains" ? "文字" : "数"} onChange={(event) => set(at, { value: event.target.value })} />
        <select aria-label="条件" value={mark.op} onChange={(event) => set(at, { op: event.target.value as ColorMark["op"] })}>{Object.entries(colorOps).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <select aria-label="色" value={name ?? "other"} onChange={(event) => set(at, { color: event.target.value === "other" ? "#ffd8a8" : event.target.value })}>{Object.entries(palette).map(([value, label]) => <option key={value} value={value}>{label}</option>)}<option value="other">ほかの色</option></select>
        {!name && <input type="color" aria-label="ほかの色" value={mark.color} onChange={(event) => set(at, { color: event.target.value })} />}
        <span className={`mdk-color-sample ${className}`} data-color={name} style={style}>見本</span>
        <button type="button" title="上へ（先に当てはめる）" aria-label="上へ" disabled={!at} onClick={() => onChange(marks.map((item, index) => index === at - 1 ? mark : index === at ? marks[at - 1] : item))}>↑</button>
        <button type="button" title="この条件を消す" aria-label="この条件を消す" onClick={() => onChange(marks.filter((_, index) => index !== at))}>✕</button>
      </div>;
    })}
    <div className="mdk-color-foot"><button type="button" onClick={() => onChange([...marks, { op: "equals", value: first, color: names.find((color) => !marks.some((mark) => mark.color === color)) ?? names[0] }])}>＋ 条件を足す</button>
      {marks.length > 1 && <span className="mdk-dialog-note">上から見て、最初に当てはまった色になります</span>}</div>
  </fieldset>;
}

function Sample({ grid }: { grid: Grid }) {
  const rows = grid.slice(0, 30);
  return <div className="mdk-sample"><table><tbody>{rows.map((row, y) => <tr key={y}>{row.slice(0, 20).map((cell, x) => <td key={x}>{cell}</td>)}</tr>)}</tbody></table>
    {grid.length > rows.length && <p className="mdk-dialog-note">見本は先頭の {rows.length} 行だけです（全部で {grid.length} 行）</p>}</div>;
}
const breakLabels: [BreakStyle, string][] = [["keep", "そのまま"], ["space", "空白にする"], ["br", "<br> と書く"]];

export type CopyRange = "selection" | "with-header" | "table";
export function CopyDialog({ ranges, onCopy, onClose }: { ranges: { value: CopyRange; label: string; grid: Grid }[]; onCopy(text: string, options: CopyOptions, range: CopyRange): void; onClose(): void }) {
  const [range, setRange] = useState(ranges[0].value);
  const [options, setOptions] = useState<CopyOptions>({ format: "tsv", breaks: "keep", transpose: false });
  const text = useMemo(() => writeGrid(ranges.find((item) => item.value === range)!.grid, options), [ranges, range, options]);
  return <Dialog title="形式を選んでコピー" onClose={onClose} onSubmit={() => onCopy(text, options, range)}
    foot={<><span role="status" /><button type="button" onClick={onClose}>戻る</button><button type="submit" className="mdk-primary">コピー</button></>}>
    <div className="mdk-dialog-grid">
      <label className="mdk-field">範囲<select value={range} onChange={(event) => setRange(event.target.value as CopyRange)}>{ranges.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
      <label className="mdk-field">形式<select data-focus value={options.format} onChange={(event) => setOptions({ ...options, format: event.target.value as CopyOptions["format"] })}>{Object.entries(copyFormats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="mdk-field">セルの中の改行<select value={options.breaks} disabled={options.format === "markdown" || options.format === "aligned"} onChange={(event) => setOptions({ ...options, breaks: event.target.value as BreakStyle })}>{breakLabels.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="mdk-check-line"><input type="checkbox" checked={options.transpose} onChange={(event) => setOptions({ ...options, transpose: event.target.checked })} />行と列を入れ替える</label>
    </div>
    <label className="mdk-field">コピーする内容<textarea readOnly rows={10} value={text} spellCheck={false} /></label>
  </Dialog>;
}

export type PastePlace = "cells" | "table";
export interface PasteChoice { grid: Grid; place: PastePlace; skipEmpty: boolean }
/** 貼る文字は、この画面の欄に Ctrl+V で入れてもらう。クリップボードを読めない殻でも同じに使えるようにするため。 */
export function PasteDialog({ inTable, fetch, onPaste, onClose }: { inTable: boolean; /** 開いたときにクリップボードから欄へ入れる */ fetch(field: HTMLTextAreaElement): Promise<string | null>; onPaste(choice: PasteChoice): void; onClose(): void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [options, setOptions] = useState<PasteOptions>({ format: "auto", transpose: false, trim: false });
  const [place, setPlace] = useState<PastePlace>(inTable ? "cells" : "table");
  const [skipEmpty, setSkipEmpty] = useState(false);
  useEffect(() => { let live = true; field.current!.focus(); void fetch(field.current!).then((found) => { if (live && found) setText(found); }); return () => { live = false; }; }, []);
  const grid = useMemo(() => readGrid(text, options), [text, options]);
  const status = !text.trim() ? "" : !grid ? "この形では読めません" : `${grid.length} 行 × ${Math.max(...grid.map((row) => row.length))} 列${options.format === "auto" ? `（${pasteFormats[guessFormat(text)]}として読みました）` : ""}`;
  return <Dialog title="形式を選んで貼り付け" onClose={onClose} onSubmit={() => { if (grid) onPaste({ grid, place, skipEmpty }); }}
    foot={<><span role="status">{status}</span><button type="button" onClick={onClose}>戻る</button><button type="submit" className="mdk-primary" disabled={!grid}>貼り付け</button></>}>
    <label className="mdk-field">貼る内容（Ctrl+V で入れられます）<textarea ref={field} rows={6} value={text} onChange={(event) => setText(event.target.value)} spellCheck={false} /></label>
    <div className="mdk-dialog-grid">
      <label className="mdk-field">読み方<select value={options.format} onChange={(event) => setOptions({ ...options, format: event.target.value as PasteFormat })}>{Object.entries(pasteFormats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="mdk-field">置く所<select value={place} disabled={!inTable} onChange={(event) => setPlace(event.target.value as PastePlace)}>{inTable && <option value="cells">選んだセルから上書き</option>}<option value="table">{inTable ? "この表の後ろに新しい表" : "新しい表"}</option></select></label>
      <label className="mdk-check-line"><input type="checkbox" checked={options.transpose} onChange={(event) => setOptions({ ...options, transpose: event.target.checked })} />行と列を入れ替える</label>
      <label className="mdk-check-line"><input type="checkbox" checked={options.trim} onChange={(event) => setOptions({ ...options, trim: event.target.checked })} />前後の空白を取る</label>
      <label className="mdk-check-line"><input type="checkbox" disabled={place !== "cells"} checked={skipEmpty} onChange={(event) => setSkipEmpty(event.target.checked)} />空のセルは上書きしない</label>
    </div>
    {grid && <Sample grid={grid} />}
  </Dialog>;
}
