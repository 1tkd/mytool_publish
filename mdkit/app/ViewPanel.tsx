import type { MdMode } from "../src/react/MdWorkspace.tsx";
import { commentLabels, commentModeOf } from "../src/react/comments.ts";
import { useTextPref, writePref } from "../src/react/prefs.ts";
import { NumberRow } from "./Settings.tsx";

export const modeLabels: [MdMode, string][] = [["view", "表示"], ["rich", "直接編集"], ["split", "並べて"], ["source", "ソース"], ["diff", "変更"]];

/** 見え方だけを変える物を集める。文書を変える操作は置かない。 */
export function ViewPanel({ mode, onMode, disabled }: { mode: MdMode; onMode(mode: MdMode): void; disabled: boolean }) {
  const comments = commentModeOf(useTextPref("comments"));
  return <section className="mdk-view-panel" aria-label="表示">
    <h2>表示のしかた</h2>
    <div className="mdk-choice" role="group" aria-label="表示のしかた">{modeLabels.map(([value, label]) =>
      <button key={value} type="button" title={value === "diff" ? "保存していない変更。削除は赤、追加は青" : undefined} disabled={disabled} aria-pressed={mode === value} onClick={() => onMode(value)}>{label}</button>)}</div>
    <h2>コメント</h2>
    <div className="mdk-choice" role="group" aria-label="コメントの見せ方">{commentLabels.map(([value, label, title]) =>
      <button key={value} type="button" title={title} aria-pressed={comments === value} onClick={() => writePref("comments", value)}>{label}</button>)}</div>
    <NumberRow name="pageWidth" label="本文の横幅" unit="%" />
    <NumberRow name="textSize" label="文字サイズ" unit="px" />
  </section>;
}
