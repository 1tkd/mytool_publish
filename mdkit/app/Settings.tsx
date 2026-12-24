import { useId } from "react";
import { prefRanges, usePref, useTextPref, writePref, type NumberPref } from "../src/react/prefs.ts";
import { DEFAULT_NAME } from "../src/core/comments.ts";
import { SYSTEM_THEME, themes } from "./themes.ts";

/** 同じ値を設定と表示パネルの両方に出すので、項目の id は使い回さない。 */
export function NumberRow({ name, label, unit, hint }: { name: NumberPref; label: string; unit: string; hint?: string }) {
  const id = useId();
  const [value, setValue] = usePref(name);
  const { min, max, step, initial } = prefRanges[name];
  return <div className="mdk-setting"><label htmlFor={id}>{label}{hint && <small>{hint}</small>}</label>
    <input id={id} type="range" min={min} max={max} step={step} value={value} aria-valuetext={`${value}${unit}`} onChange={(e) => setValue(Number(e.target.value))} />
    <output>{value}{unit}</output>
    <button type="button" disabled={value === initial} onClick={() => setValue(initial)}>標準</button></div>;
}

/** 変えた値はすぐ画面に効く。決定のボタンを持たないのは、本文を見ながら合わせるため。 */
export function Settings({ native, onClose }: { native: boolean; onClose(): void }) {
  const theme = useTextPref("theme");
  const author = useTextPref("author") ?? "";
  return <>
    <header className="mdk-settings-head"><h2>設定</h2><button type="button" title="閉じる（Esc）" onClick={onClose}>閉じる ✕</button></header>
    <div className="mdk-setting"><label htmlFor="mdk-pref-theme">テーマ</label>
      <select id="mdk-pref-theme" autoFocus value={themes.some((item) => item.id === theme) ? theme! : SYSTEM_THEME} onChange={(e) => writePref("theme", e.target.value)}>
        <option value={SYSTEM_THEME}>Windows の設定に合わせる</option>{themes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></div>
    <div className="mdk-setting"><label htmlFor="mdk-pref-author">自分の名前<small>コメントの名札に使う</small></label>
      <input id="mdk-pref-author" type="text" maxLength={40} placeholder={DEFAULT_NAME} value={author} onChange={(e) => writePref("author", e.target.value)} /></div>
    {native && <NumberRow name="zoom" label="全体のズーム" unit="%" hint="Ctrl+ホイール" />}
    <NumberRow name="textSize" label="本文の文字サイズ" unit="px" />
    <NumberRow name="pageWidth" label="本文の横幅" unit="%" />
  </>;
}
