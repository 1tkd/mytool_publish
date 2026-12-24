import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { findAll, nextIndex, pattern, replacement, type Match, type Query } from "../core/find.ts";
import { PAINT, type Finder, type FindResult } from "./finder.ts";

interface Shown { query: Query | null; matches: Match[]; index: number; marks: DecorationSet }
const none: Shown = { query: null, matches: [], index: -1, marks: Decoration.none };
const change = StateEffect.define<{ query?: Query | null; from?: number; index?: number }>();
const mark = Decoration.mark({ class: "mdk-find" }), current = Decoration.mark({ class: "mdk-find mdk-find-now" });
const draw = (matches: Match[], index: number) => Decoration.set(matches.flatMap((match, at) => at < PAINT || at === index ? [(at === index ? current : mark).range(match.from, match.to)] : []));
function search(state: EditorState, query: Query, from: number): Shown {
  const regexp = pattern(query), matches = regexp ? findAll(state.doc.toString(), regexp) : [], index = nextIndex(matches, from, from, 1);
  return { query, matches, index, marks: draw(matches, index) };
}
export const sourceFind = StateField.define<Shown>({
  create: () => none,
  update(old, tr) {
    let next = old;
    if (tr.docChanged && old.query) next = search(tr.state, old.query, tr.changes.mapPos(old.matches[old.index]?.from ?? tr.newSelection.main.from, -1));
    for (const effect of tr.effects) if (effect.is(change)) {
      const { query = next.query, from, index } = effect.value;
      next = !query ? none : index !== undefined ? { ...next, index, marks: draw(next.matches, index) } : search(tr.state, query, from ?? 0);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field, (shown) => shown.marks),
});
export const reportFind = (report: () => (result: FindResult) => void) => EditorView.updateListener.of((update) => {
  const now = update.state.field(sourceFind);
  if (now !== update.startState.field(sourceFind)) report()({ count: now.matches.length, index: now.index, invalid: !!now.query?.text && !pattern(now.query) });
});

export function sourceFinder(getView: () => EditorView | null): Finder {
  const show = (view: EditorView) => { const { matches, index } = view.state.field(sourceFind), match = matches[index]; if (match) view.dispatch({ selection: { anchor: match.from, head: match.to }, effects: EditorView.scrollIntoView(match.from, { y: "center" }) }); };
  return {
    find(query) {
      const view = getView();
      if (!view || !query && !view.state.field(sourceFind).query) return;
      view.dispatch({ effects: change.of({ query, from: view.state.selection.main.from }) });
      if (query) show(view);
    },
    step(direction) {
      const view = getView(), now = view?.state.field(sourceFind);
      if (!view || !now?.matches.length) return;
      view.dispatch({ effects: change.of({ index: now.index < 0 ? 0 : (now.index + direction + now.matches.length) % now.matches.length }) });
      show(view);
    },
    replace(template, all) {
      const view = getView(), now = view?.state.field(sourceFind);
      if (!view || view.state.readOnly || !now?.query || !now.matches.length) return 0;
      const query = now.query, chosen = all ? now.matches : [now.matches[Math.max(0, now.index)]];
      const changes = view.state.changes(chosen.map((match) => ({ from: match.from, to: match.to, insert: replacement(query, template, match.groups) })));
      // 置き換えた文字の中をもう 1 度見つけないよう、その後ろから探す。
      view.dispatch({ changes, effects: change.of({ from: changes.mapPos(chosen[0].to, 1) }), annotations: isolateHistory.of("full"), userEvent: "input.replace" });
      show(view);
      return chosen.length;
    },
  };
}
