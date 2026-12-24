import type { Node } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey, TextSelection, type Transaction } from "@milkdown/kit/prose/state";
import { closeHistory } from "@milkdown/kit/prose/history";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { findAll, nextIndex, pattern, replacement, type Match, type Query } from "../core/find.ts";
import { PAINT, type Finder, type FindResult } from "./finder.ts";
import { inlineOf } from "./tableCells.ts";
import { tableInfos, hiddenAt, tablesRedrawn } from "./richTables.ts";
import type { EditorState } from "@milkdown/kit/prose/state";

const LEAF = "\ufffc";
/** 画像やコメントをまたぐ一致は数えない。置き換えると、その画像ごと消えるため。 */
export function richMatches(doc: Node, regexp: RegExp, skip: (pos: number) => boolean = () => false): Match[] {
  const found: Match[] = [];
  doc.descendants((node, pos) => {
    if (skip(pos)) return false;
    if (!node.isTextblock) return true;
    // 1 文字 = 1 位置になるよう、葉の node も 1 文字で数える。
    const text = node.textBetween(0, node.content.size, undefined, (leaf) => leaf.type.name === "hardbreak" ? "\n" : LEAF);
    for (const match of findAll(text, regexp)) if (!text.slice(match.from, match.to).includes(LEAF)) found.push({ ...match, from: match.from + pos + 1, to: match.to + pos + 1 });
    return false;
  });
  return found;
}
export function replaceMatches(state: EditorState, query: Query, matches: Match[], template: string): Transaction {
  const tr = state.tr;
  for (const { from, to, groups } of [...matches].reverse()) {
    const text = replacement(query, template, groups), $from = tr.doc.resolve(from);
    if (text.includes("\n") && !$from.parent.type.spec.code) tr.replaceWith(from, to, inlineOf(state.schema, text)); else tr.insertText(text, from, to);
  }
  return tr;
}

interface Shown { query: Query | null; matches: Match[]; index: number; marks: DecorationSet }
const key = new PluginKey<Shown>("mdkit-find");
const none: Shown = { query: null, matches: [], index: -1, marks: DecorationSet.empty };

export function richFind(report: (result: FindResult) => void): Plugin<Shown> {
  let view: EditorView | null = null;
  const draw = (doc: Node, matches: Match[], index: number) => {
    const marks = matches.slice(0, PAINT).map((match, at) => Decoration.inline(match.from, match.to, { class: at === index ? "mdk-find mdk-find-now" : "mdk-find" }));
    const now = matches[index];
    if (now) {
      if (index >= PAINT) marks.push(Decoration.inline(now.from, now.to, { class: "mdk-find mdk-find-now" }));
      // 図のソースは普段隠れている。見つけた物が見えるように開かせる。
      const $at = doc.resolve(now.from);
      if ($at.parent.type.spec.code) marks.push(Decoration.node($at.before(), $at.after(), {}, { mdkFound: true }));
    }
    return DecorationSet.create(doc, marks);
  };
  const search = (state: EditorState, query: Query): Match[] => {
    const regexp = pattern(query);
    if (!regexp) return [];
    const gone = new Set<number>();
    for (const info of tableInfos(state)) { let at = info.pos + 1; const hidden = hiddenAt(state, info.pos); info.node.forEach((row, _offset, index) => { if (hidden[index]) gone.add(at); at += row.nodeSize; }); }
    return richMatches(state.doc, regexp, (pos) => gone.has(pos));
  };
  return new Plugin<Shown>({
    key,
    state: {
      init: () => none,
      apply(tr, old, _before, state) {
        const change = tr.getMeta(key) as { query?: Query | null; from?: number; index?: number } | undefined;
        const query = change?.query === undefined ? old.query : change.query;
        if (!query) return none;
        if (change?.index !== undefined) return { ...old, index: change.index, marks: draw(tr.doc, old.matches, change.index) };
        if (!change && !tr.docChanged && !tablesRedrawn(tr)) return old;
        // 変換中の文字に色を付け直すと、IME の変換が途切れる。
        if (!change && view?.composing) return { ...old, marks: old.marks.map(tr.mapping, tr.doc) };
        const matches = search(state, query), at = change?.from ?? tr.mapping.map(old.matches[old.index]?.from ?? tr.selection.from, -1);
        const index = nextIndex(matches, at, at, 1);
        return { query, matches, index, marks: draw(tr.doc, matches, index) };
      },
    },
    view: (next) => {
      view = next;
      return {
        update(current, previous) {
          const now = key.getState(current.state)!, old = key.getState(previous);
          if (now !== old) report({ count: now.matches.length, index: now.index, invalid: !!now.query?.text && !pattern(now.query) });
        },
        destroy: () => { view = null; },
      };
    },
    props: { decorations: (state) => key.getState(state)?.marks,
      handleDOMEvents: { compositionend: () => { setTimeout(() => { if (view && !view.isDestroyed && !view.composing && key.getState(view.state)?.query) view.dispatch(view.state.tr.setMeta(key, {}).setMeta("addToHistory", false)); }, 90); return false; } } },
  });
}

export function richFinder(getView: () => EditorView | null): Finder {
  const send = (view: EditorView, meta: object, tr = view.state.tr) => { view.dispatch(tr.setMeta(key, meta).setMeta("addToHistory", false)); };
  const show = (view: EditorView) => {
    const now = key.getState(view.state), match = now?.matches[now.index];
    if (!match) return;
    const { node } = view.domAtPos(match.from, 1), element = node instanceof Element ? node : node.parentElement;
    // 図のソースを開いた直後は、まだ高さが決まっていない。
    requestAnimationFrame(() => { element?.scrollIntoView({ block: "center", inline: "nearest" }); });
  };
  return {
    find(query) {
      const view = getView();
      if (!view) return;
      const now = key.getState(view.state), match = now?.matches[now.index];
      if (query) { send(view, { query, from: match?.from ?? view.state.selection.from }); show(view); }
      else if (now?.query) send(view, { query: null }, match ? view.state.tr.setSelection(TextSelection.create(view.state.doc, match.from, match.to)) : undefined);
    },
    step(direction) {
      const view = getView(), now = view && key.getState(view.state);
      if (!view || !now?.matches.length) return;
      send(view, { index: now.index < 0 ? 0 : (now.index + direction + now.matches.length) % now.matches.length });
      show(view);
    },
    replace(template, all) {
      const view = getView(), now = view && key.getState(view.state);
      if (!view?.editable || !now?.query || !now.matches.length) return 0;
      const chosen = all ? now.matches : [now.matches[Math.max(0, now.index)]], tr = replaceMatches(view.state, now.query, chosen, template);
      // 置き換えた文字の中をもう 1 度見つけないよう、その後ろから探す。
      tr.setMeta(key, { from: tr.mapping.map(chosen[0].to, 1) });
      view.dispatch(closeHistory(tr));
      show(view);
      return chosen.length;
    },
  };
}
