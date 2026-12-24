import { useMemo } from "react";
import { compareSheets, type Mark } from "../core/diagrams/compare.ts";
import type { Sheet } from "../core/diagrams/types.ts";
import type { Figure, Point } from "./diagramFigure.ts";
import { useSheet, type SheetReading } from "./diagramSheet.ts";

const LABEL: Record<Mark, string> = { add: "追加", change: "変更" };
const SHOWN = 6;
export interface DiagramNote { mark: Mark; label: string; detail: string }

/** 前のソースとの違い。`before` は、新しく足した図なら空、変更を見せないなら null。 */
export function useDiagramChanges(before: string | null, code: string, now: SheetReading | null) {
  const old = useSheet(before?.trim() ? before : null);
  const changes = useMemo(() => before !== null && old?.code === before && now?.code === code && old.sheet && now.sheet ? compareSheets(old.sheet, now.sheet) : null, [before, code, old, now]);
  const note = useMemo((): DiagramNote | null => {
    if (before === null) return null;
    if (!before.trim()) return { mark: "add", label: "追加した図", detail: "" };
    if (before.trim() === code.trim()) return null;
    const gone = changes?.removed.map((item) => `${item.kind}「${item.label.replace(/\s+/g, " ")}」`) ?? [];
    return { mark: "change", label: "変更あり", detail: gone.length ? `削除: ${gone.slice(0, SHOWN).join("、")}${gone.length > SHOWN ? ` ほか ${gone.length - SHOWN} 件` : ""}` : "" };
  }, [before, code, changes]);
  return { note, changes };
}
export const NoteLine = ({ note }: { note: DiagramNote }) => <p className="mdk-diagram-note"><span className="mdk-diagram-mark" data-mark={note.mark}>{note.label}</span>{note.detail}</p>;

/** 変わった項目に付ける印。絵の中には手を入れず、上に重ねる。 */
export function DiagramMarks({ figure, sheet, changed }: { figure: Figure; sheet: Sheet; changed: Map<string, Mark> }) {
  const found = useMemo<{ mark: Mark; at: Point }[]>(() => sheet.items.flatMap((item) => {
    const mark = changed.get(item.id), place = figure.places.get((item.marks ?? [item.id])[0]);
    if (!mark || !place) return [];
    if (item.shape === "line") return [{ mark, at: { x: place.middle.x, y: place.middle.y + 14 } }];
    const box = place.boxes[0], shape = item.fields.find((field) => field.id === "shape")?.value;
    // 四角い枠の角ではなく、図形のふちに寄せる。
    const cut = shape === "diamond" ? .25 : shape && /circle|ellipse/.test(shape) ? .14 : 0;
    return [{ mark, at: { x: Math.min(box.x + box.width * (1 - cut) - 8, figure.view.x + figure.view.width - 15), y: Math.max(box.y + box.height * cut, figure.view.y + 8) } }];
  }), [figure, sheet, changed]);
  const { x, y, width, height } = figure.view;
  return <svg className="mdk-diagram-layer mdk-diagram-badges" viewBox={`${x} ${y} ${width} ${height}`} aria-hidden>
    {found.map(({ mark, at }, index) => <g key={index} data-mark={mark} transform={`translate(${at.x} ${at.y})`}><rect x={-14} y={-8} width={28} height={16} rx={8} /><text textAnchor="middle" y={3.5}>{LABEL[mark]}</text></g>)}
  </svg>;
}
