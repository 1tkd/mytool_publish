import { invertedEffects, isolateHistory } from "@codemirror/commands";
import { EditorState, StateEffect, StateField, type Extension, type Range, type TransactionSpec } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { choicesOf, chosenLines, firstChoice, joinLines, type MergeChoice, type MergeChunk, type MergeKind } from "../core/merge.ts";

/** 合わせた結果の中の、変わった所 1 つ。行の頭から次の行の頭まで。 */
export interface MergeRegion { chunk: MergeChunk; from: number; to: number; /** 重なった所で、どうするか決めたか */ settled: boolean }
const names: Record<MergeChoice, string> = { mine: "自分", theirs: "ほか", "mine+theirs": "両方", before: "元のまま" };
const titles: Record<MergeChoice, string> = { mine: "自分の版を入れる", theirs: "ほかのアプリの版を入れる", "mine+theirs": "自分の版の下に、ほかのアプリの版を続ける", before: "どちらの変更も入れず、元の版に戻す" };
const labels: Record<MergeKind, string> = { same: "", mine: "自分の変更", theirs: "ほかの変更", both: "同じ変更", conflict: "重なった変更" };

const pick = StateEffect.define<{ index: number; length: number }>();
/** 元に戻すときに、決めたかどうかも一緒に戻す。 */
const flags = StateEffect.define<boolean[]>();
const redraw = StateEffect.define<null>();

export function chooseMerge(state: EditorState, picks: { index: number; choice: MergeChoice }[]): TransactionSpec {
  const regions = mergeRegions(state);
  const items = picks.map(({ index, choice }) => ({ index, region: regions[index], text: joinLines(chosenLines(regions[index].chunk, choice)) }));
  return {
    changes: items.filter(({ region, text }) => state.sliceDoc(region.from, region.to) !== text).map(({ region, text }) => ({ from: region.from, to: region.to, insert: text })),
    effects: items.map(({ index, text }) => pick.of({ index, length: text.length })), annotations: isolateHistory.of("full"), userEvent: "input.merge",
  };
}
export const chooseAll = (state: EditorState, choice: "mine" | "theirs") => chooseMerge(state, mergeRegions(state).map((_, index) => ({ index, choice })));

class Bar extends WidgetType {
  readonly index: number; readonly kind: MergeKind; readonly settled: boolean; readonly chosen: MergeChoice | null;
  constructor(index: number, region: MergeRegion, chosen: MergeChoice | null) { super(); this.index = index; this.kind = region.chunk.kind; this.settled = region.settled; this.chosen = chosen; }
  eq(other: Bar) { return other.index === this.index && other.kind === this.kind && other.settled === this.settled && other.chosen === this.chosen; }
  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = `mdk-merge-bar mdk-merge-${this.kind}${this.settled ? "" : " mdk-merge-open"}`;
    const label = document.createElement("span");
    label.textContent = labels[this.kind] + (!this.settled ? "：どちらにしますか" : this.kind !== "both" && !this.chosen ? "（手で編集）" : "");
    box.append(label);
    for (const choice of choicesOf(this.kind)) {
      const button = document.createElement("button");
      button.type = "button"; button.textContent = names[choice]; button.title = titles[choice];
      button.setAttribute("aria-pressed", String(this.settled && this.chosen === choice));
      button.addEventListener("mousedown", (event) => event.preventDefault());
      button.addEventListener("click", () => { view.dispatch(chooseMerge(view.state, [{ index: this.index, choice }])); });
      box.append(button);
    }
    return box;
  }
  ignoreEvent() { return true; }
}

interface Shown { regions: MergeRegion[]; marks: DecorationSet }
function draw(state: EditorState, regions: MergeRegion[]): DecorationSet {
  const marks: Range<Decoration>[] = [];
  regions.forEach((region, index) => {
    const text = state.sliceDoc(region.from, region.to), { kind } = region.chunk;
    const chosen = choicesOf(kind).find((choice) => joinLines(chosenLines(region.chunk, choice)) === text) ?? null;
    marks.push(Decoration.widget({ widget: new Bar(index, region, chosen), block: true, side: -1 }).range(state.doc.lineAt(region.from).from));
    for (let at = region.from; at < region.to;) { const line = state.doc.lineAt(at); marks.push(Decoration.line({ class: `mdk-merge-line mdk-merge-${kind}${region.settled ? "" : " mdk-merge-open"}` }).range(line.from)); at = line.to + 1; }
  });
  return Decoration.set(marks, true);
}
const field = StateField.define<Shown>({
  create: () => ({ regions: [], marks: Decoration.none }),
  update(old, tr) {
    const picks = new Map(tr.effects.flatMap((effect) => effect.is(pick) ? [[effect.value.index, effect.value.length] as const] : []));
    const back = tr.effects.find((effect) => effect.is(flags))?.value as boolean[] | undefined;
    if (!tr.docChanged && !picks.size && !back) return tr.effects.some((effect) => effect.is(redraw)) ? { ...old, marks: draw(tr.state, old.regions) } : old;
    const regions = old.regions.map((region, index) => {
      const from = tr.changes.mapPos(region.from, -1), length = picks.get(index);
      // 次の行の頭に打った字を、かたまりに入れない。空のかたまりだけは、そこに打った字を受ける。
      const to = length === undefined ? Math.max(from, tr.changes.mapPos(region.to, region.from === region.to ? 1 : -1)) : from + length;
      const settled = back?.[index] ?? (region.settled || length !== undefined || tr.startState.sliceDoc(region.from, region.to) !== tr.state.sliceDoc(from, to));
      return { ...region, from, to, settled };
    });
    // 変換中の文字の周りを描き直すと、IME の変換が途切れる。終わってから描き直す。
    return { regions, marks: tr.isUserEvent("input.type.compose") ? old.marks.map(tr.changes) : draw(tr.state, regions) };
  },
  provide: (self) => EditorView.decorations.from(self, (value) => value.marks),
});
export const mergeRegions = (state: EditorState): MergeRegion[] => state.field(field).regions;

/** 合わせた結果の最初の本文と、それを編集するための部品。 */
export function mergeDocument(chunks: MergeChunk[]): { doc: string; extension: Extension } {
  let doc = "";
  const regions: MergeRegion[] = [];
  for (const chunk of chunks) {
    const from = doc.length;
    doc += joinLines(chosenLines(chunk, firstChoice(chunk.kind)));
    if (chunk.kind !== "same") regions.push({ chunk, from, to: doc.length, settled: chunk.kind !== "conflict" });
  }
  return { doc, extension: [
    field.init((state) => ({ regions, marks: draw(state, regions) })),
    invertedEffects.of((tr) => tr.docChanged || tr.effects.some((effect) => effect.is(pick) || effect.is(flags)) ? [flags.of(tr.startState.field(field).regions.map((region) => region.settled))] : []),
    EditorView.domEventHandlers({ compositionend(_event, view) { setTimeout(() => { if (view.dom.isConnected && !view.composing) view.dispatch({ effects: redraw.of(null) }); }, 80); return false; } }),
  ] };
}

/** 左右の版の中で、変わった所の行に色を付ける。`ends` は、変わった所の始まりと終わりの位置を順に並べた物。 */
export function sideDocument(chunks: MergeChunk[], side: "mine" | "theirs"): { doc: string; ends: number[]; extension: Extension } {
  let doc = "";
  const ends: number[] = [], lines: Range<Decoration>[] = [];
  for (const chunk of chunks) {
    let at = doc.length;
    if (chunk.kind !== "same") ends.push(at);
    for (const line of chunk[side]) { if (chunk.kind !== "same") lines.push(Decoration.line({ class: `mdk-merge-line mdk-merge-${chunk.kind}` }).range(at)); at += line.length + 1; }
    doc += joinLines(chunk[side]);
    if (chunk.kind !== "same") ends.push(at);
  }
  return { doc, ends, extension: EditorView.decorations.of(Decoration.set(lines)) };
}
