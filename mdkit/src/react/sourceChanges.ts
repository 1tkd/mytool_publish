import { StateEffect, StateField, type EditorState, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { diffTexts, type DiffLine } from "../core/diff.ts";

class Removed extends WidgetType {
  readonly key: string;
  readonly lines: DiffLine[];
  constructor(lines: DiffLine[]) { super(); this.lines = lines; this.key = JSON.stringify(lines.map((line) => line.parts ?? line.text)); }
  eq(other: Removed) { return other.key === this.key; }
  toDOM() {
    const box = document.createElement("div");
    box.className = "mdk-del mdk-source-removed";
    for (const line of this.lines) {
      const row = document.createElement("div");
      for (const part of line.parts ?? [{ text: line.text, changed: false }]) {
        if (!part.changed) { row.append(part.text); continue; }
        const mark = document.createElement("mark");
        mark.textContent = part.text;
        row.append(mark);
      }
      if (!line.text) row.append("\u200b");
      box.append(row);
    }
    return box;
  }
  ignoreEvent() { return true; }
}

/** 比べる相手。null は見せない。undefined は同じ相手で比べ直す。 */
const compare = StateEffect.define<string | null | undefined>();
export const compareWith = (before: string | null) => compare.of(before);

interface Shown { before: string | null; marks: DecorationSet; /** 続いた変更 1 つずつの先頭 */ starts: number[] }
function draw(state: EditorState, before: string | null): Shown {
  const marks: Range<Decoration>[] = [];
  const starts: number[] = [];
  const lines = before === null ? [] : diffTexts(before, state.doc.toString()).hunks.flatMap((hunk) => hunk.lines);
  let next = 1;
  let within = false;
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at];
    if (line.kind === "same") { within = false; next++; continue; }
    const place = next <= state.doc.lines ? state.doc.line(next).from : state.doc.length;
    if (!within) starts.push(place);
    within = true;
    if (line.kind === "del") {
      const removed = [line];
      while (lines[at + 1]?.kind === "del") removed.push(lines[++at]);
      marks.push(Decoration.widget({ widget: new Removed(removed), block: true, side: next <= state.doc.lines ? -1 : 1 }).range(place));
      continue;
    }
    marks.push(Decoration.line({ class: "mdk-add" }).range(place));
    let from = place;
    for (const part of line.parts ?? []) {
      if (part.changed && part.text) marks.push(Decoration.mark({ class: "mdk-word" }).range(from, from + part.text.length));
      from += part.text.length;
    }
    next++;
  }
  return { before, marks: Decoration.set(marks, true), starts };
}

const field = StateField.define<Shown>({
  create: (state) => draw(state, null),
  update(old, tr) {
    const effect = tr.effects.find((item) => item.is(compare));
    if (effect) return draw(tr.state, effect.value === undefined ? old.before : effect.value);
    if (!tr.docChanged || old.before === null) return old;
    // 変換中の文字の周りを描き直すと、IME の変換が途切れる。終わってから比べ直す。
    if (tr.isUserEvent("input.type.compose")) return { ...old, marks: old.marks.map(tr.changes), starts: old.starts.map((at) => tr.changes.mapPos(at)) };
    return draw(tr.state, old.before);
  },
  provide: (self) => EditorView.decorations.from(self, (value) => value.marks),
});
export const sourceChanges = [field, EditorView.domEventHandlers({
  compositionend(_event, view) { setTimeout(() => { if (view.dom.isConnected && !view.composing) view.dispatch({ effects: compare.of(undefined) }); }, 80); return false; },
})];
export const changeStarts = (state: EditorState) => state.field(field).starts;
