import { modeNames, modeOrder, showsChanges, toggleChanges, type MdMode } from "../src/react/MdWorkspace.tsx";
import { commentLabels, commentModeOf } from "../src/react/comments.ts";
import { useTextPref, writePref } from "../src/react/prefs.ts";
import { NumberRow } from "./Settings.tsx";

export const modeLabels = modeOrder.map((mode, index) => [mode, modeNames[mode], `Ctrl+${index + 1}`] as const);

/** 見え方だけを変える物を集める。文書を変える操作は置かない。 */
export function ViewPanel({ mode, onMode, disabled }: { mode: MdMode; onMode(mode: MdMode): void; disabled: boolean }) {
  const comments = commentModeOf(useTextPref("comments"));
  const changes = showsChanges(useTextPref("changes"));
  return <section className="mdk-view-panel" aria-label="表示">
    <h2>表示のしかた</h2>
    <div className="mdk-choice" role="group" aria-label="表示のしかた">{modeLabels.map(([value, label, key]) =>
      <button key={value} type="button" title={key} disabled={disabled} aria-pressed={mode === value} onClick={() => onMode(value)}>{label}</button>)}</div>
    <label className="mdk-changes-toggle" title="保存していない変更を、今の表示に重ねて見せる。削除は赤、追加は青"><input type="checkbox" disabled={disabled} checked={changes} onChange={toggleChanges} />変更を表示</label>
    <h2>コメント</h2>
    <div className="mdk-choice" role="group" aria-label="コメントの見せ方">{commentLabels.map(([value, label, title]) =>
      <button key={value} type="button" title={title} aria-pressed={comments === value} onClick={() => writePref("comments", value)}>{label}</button>)}</div>
    <NumberRow name="pageWidth" label="本文の横幅" unit="%" />
    <NumberRow name="textSize" label="文字サイズ" unit="px" />
  </section>;
}
