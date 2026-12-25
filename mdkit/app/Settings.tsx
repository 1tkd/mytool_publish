import { useId, useState } from "react";
import { labelStyles, standardStyle, type LabelStyle } from "../src/core/diagrams/mermaidStyle.ts";
import { useDiagramPrefs } from "../src/react/diagramPrefs.ts";
import { useDiagram } from "../src/react/mermaid.tsx";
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
export function Settings({ native, diagrams, onClose }: { native: boolean; diagrams: boolean; onClose(): void }) {
  const [mermaid, setMermaid] = useState(false);
  const theme = useTextPref("theme");
  const author = useTextPref("author") ?? "";
  return <>
    <header className="mdk-settings-head"><h2>設定</h2><button type="button" title="閉じる（Esc）" onClick={onClose}>閉じる ✕</button></header>
    <div className="mdk-choice mdk-setting-pages" role="group" aria-label="設定の種類">
      <button type="button" aria-pressed={!mermaid} onClick={() => setMermaid(false)}>一般</button>
      <button type="button" aria-pressed={mermaid} onClick={() => setMermaid(true)}>Mermaid</button>
    </div>
    {mermaid ? <DiagramSettings diagrams={diagrams} /> : <>
    <div className="mdk-setting"><label htmlFor="mdk-pref-theme">テーマ</label>
      <select id="mdk-pref-theme" autoFocus value={themes.some((item) => item.id === theme) ? theme! : SYSTEM_THEME} onChange={(e) => writePref("theme", e.target.value)}>
        <option value={SYSTEM_THEME}>Windows の設定に合わせる</option>{themes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></div>
    <div className="mdk-setting"><label htmlFor="mdk-pref-author">自分の名前<small>コメントの名札に使う</small></label>
      <input id="mdk-pref-author" type="text" maxLength={40} placeholder={DEFAULT_NAME} value={author} onChange={(e) => writePref("author", e.target.value)} /></div>
    {native && <NumberRow name="zoom" label="全体のズーム" unit="%" hint="Ctrl+ホイール" />}
    <NumberRow name="textSize" label="本文の文字サイズ" unit="px" />
    <NumberRow name="pageWidth" label="本文の横幅" unit="%" />
    </>}
  </>;
}

const sample = "flowchart LR\n  A[注文] -->|決済を依頼| B[決済]";
function DiagramSettings({ diagrams }: { diagrams: boolean }) {
  const { labels, crowdedOnly } = useDiagramPrefs();
  const { drawn, error } = useDiagram(sample, diagrams);
  const reset = () => {
    for (const key of ["mermaidFont", "mermaidStroke", "mermaidMargin"] as const) writePref(key, String(prefRanges[key].initial));
    writePref("mermaidLabels", standardStyle.labels);
    writePref("mermaidPointer", "crowded");
  };
  return <section className="mdk-diagram-settings" aria-label="Mermaid の設定">
    {diagrams && <div className="mdk-diagram-sample">{drawn ? <img src={drawn.url} alt="線の説明のプレビュー" /> : error ?? "図を描いています…"}</div>}
    <NumberRow name="mermaidFont" label="文字サイズ" unit="px" />
    <NumberRow name="mermaidStroke" label="線の太さ" unit="px" />
    <NumberRow name="mermaidMargin" label="余白" unit="%" />
    <fieldset><legend>線の説明</legend>
      {(Object.keys(labelStyles) as LabelStyle[]).map((key) => <label key={key}>
        <input type="radio" name="mermaid-labels" checked={labels === key} onChange={() => writePref("mermaidLabels", key)} />
        {labelStyles[key]}
      </label>)}
    </fieldset>
    {labels === "beside" && <>
      <label className="mdk-pointer-choice"><input type="checkbox" checked={crowdedOnly}
        onChange={(e) => writePref("mermaidPointer", e.target.checked ? "crowded" : "always")} />混み合う場所だけ三角の目印を付ける</label>
      <small>オフにすると常に目印を付けます。線の両側に空きがない場合は、元の位置に破線の枠で表示します。</small>
    </>}
    <footer><small>表示と SVG・PNG の書き出しに適用します。</small><button type="button" onClick={reset}>すべて標準に戻す</button></footer>
  </section>;
}
