import { prefRanges, usePref, useTextPref, writePref, type NumberPref } from "../src/react/prefs.ts";
import { SYSTEM_THEME, themes } from "./themes.ts";

function NumberRow({ name, label, unit, hint }: { name: NumberPref; label: string; unit: string; hint?: string }) {
  const [value, setValue] = usePref(name);
  const { min, max, step, initial } = prefRanges[name];
  return <div className="mdk-setting"><label htmlFor={`mdk-pref-${name}`}>{label}{hint && <small>{hint}</small>}</label>
    <input id={`mdk-pref-${name}`} type="range" min={min} max={max} step={step} value={value} aria-valuetext={`${value}${unit}`} onChange={(e) => setValue(Number(e.target.value))} />
    <output>{value}{unit}</output>
    <button type="button" disabled={value === initial} onClick={() => setValue(initial)}>標準</button></div>;
}

/** 変えた値はすぐ画面に効く。決定のボタンを持たないのは、本文を見ながら合わせるため。 */
export function Settings({ native, onClose }: { native: boolean; onClose(): void }) {
  const theme = useTextPref("theme");
  return <>
    <header className="mdk-settings-head"><h2>設定</h2><button type="button" title="閉じる（Esc）" onClick={onClose}>閉じる ✕</button></header>
    <div className="mdk-setting"><label htmlFor="mdk-pref-theme">テーマ</label>
      <select id="mdk-pref-theme" autoFocus value={themes.some((item) => item.id === theme) ? theme! : SYSTEM_THEME} onChange={(e) => writePref("theme", e.target.value)}>
        <option value={SYSTEM_THEME}>Windows の設定に合わせる</option>{themes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></div>
    {native && <NumberRow name="zoom" label="全体のズーム" unit="%" hint="Ctrl+ホイール" />}
    <NumberRow name="textSize" label="本文の文字サイズ" unit="px" />
    <NumberRow name="pageWidth" label="本文の横幅" unit="%" />
  </>;
}
