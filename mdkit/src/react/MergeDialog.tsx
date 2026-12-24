import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, drawSelection, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { joinLines, merge3, mergedEnd, mergeLines } from "../core/merge.ts";
import { chooseAll, mergeDocument, mergeRegions, sideDocument } from "./mergeState.ts";
import { compareWith, sourceChanges } from "./sourceChanges.ts";
import { STEP_AT } from "./position.ts";
import "./mdkit.css";

export interface MergeInput { /** 最後に読んだ・保存した本文 */ before: string; mine: string; theirs: string }

/** 自分の版・合わせた結果・ほかのアプリの版を並べる。左右は元の版からの違いを重ねて見せ、真ん中だけを編集できる。 */
export function MergeDialog({ before, mine, theirs, canSave, onApply, onClose }: MergeInput & { canSave: boolean; onApply(text: string, save: boolean): void; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null), title = useId();
  const boxes = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)];
  const views = useRef<EditorView[]>([]);
  const chunks = useMemo(() => merge3(mergeLines(before), mergeLines(mine), mergeLines(theirs)), [before, mine, theirs]);
  const conflicts = chunks.filter((chunk) => chunk.kind === "conflict").length, count = chunks.filter((chunk) => chunk.kind !== "same").length;
  const [open, setOpen] = useState(conflicts);
  const [leaving, setLeaving] = useState(false);
  const touched = useRef(false);
  const go = useRef((_index: number) => {});
  const ends = useRef<(() => number[])[]>([]);

  useLayoutEffect(() => {
    dialog.current?.showModal();
    const left = sideDocument(chunks, "mine"), right = sideDocument(chunks, "theirs"), middle = mergeDocument(chunks);
    // 自分で動かした分の合図まで追うと、互いに動かし続ける。
    const expected = new Map<EditorView, number>();
    const height = (view: EditorView, pos: number) => view.lineBlockAt(Math.min(pos, view.state.doc.length)).top + view.documentPadding.top;
    const marksOf = (at: number) => { const view = views.current[at]; return [0, ...ends.current[at]().map((pos) => height(view, pos)), view.contentHeight]; };
    const follow = (from: number) => {
      const source = views.current[from], box = source.scrollDOM, wanted = expected.get(source);
      if (wanted !== undefined && Math.abs(wanted - box.scrollTop) < 2) { expected.delete(source); return; }
      const here = box.scrollTop + box.clientHeight * STEP_AT, own = marksOf(from);
      let part = 0;
      for (let index = 0; index < own.length - 1; index++) if (own[index] <= here) part = index;
      const ratio = own[part + 1] > own[part] ? Math.min(1, (here - own[part]) / (own[part + 1] - own[part])) : 0;
      views.current.forEach((view, index) => {
        if (index === from) return;
        const other = marksOf(index), target = view.scrollDOM, most = target.scrollHeight - target.clientHeight;
        const place = box.scrollTop <= 0 ? 0 : box.scrollTop >= box.scrollHeight - box.clientHeight - 1 ? most : other[part] + ratio * (other[part + 1] - other[part]) - target.clientHeight * STEP_AT;
        const next = Math.round(Math.max(0, Math.min(most, place)));
        if (Math.abs(next - target.scrollTop) < 1) return;
        expected.set(view, next); target.scrollTop = next;
      });
    };
    const make = (at: number, doc: string, label: string, extra: Extension) => new EditorView({ parent: boxes[at].current!, state: EditorState.create({ doc, extensions: [
      lineNumbers(), drawSelection(), EditorView.lineWrapping, EditorView.contentAttributes.of({ "aria-label": label }), extra,
      EditorView.domEventHandlers({ scroll: () => { follow(at); } }),
    ] }) });
    const side = (at: number, made: typeof left, label: string) => {
      const view = make(at, made.doc, label, [EditorState.readOnly.of(true), keymap.of(defaultKeymap), sourceChanges, made.extension]);
      view.dispatch({ effects: compareWith(joinLines(mergeLines(before))) });
      return view;
    };
    views.current = [
      side(0, left, "自分の版"),
      make(1, middle.doc, "合わせた結果", [middle.extension, history(), keymap.of([...defaultKeymap, ...historyKeymap]), EditorView.updateListener.of((update) => {
        if (!update.docChanged && !update.transactions.some((tr) => tr.effects.length)) return;
        if (update.docChanged) touched.current = true;
        setOpen(mergeRegions(update.state).filter((region) => !region.settled).length);
      })]),
      side(2, right, "ほかのアプリの版"),
    ];
    ends.current = [() => left.ends, () => mergeRegions(views.current[1].state).flatMap((region) => [region.from, region.to]), () => right.ends];
    go.current = (index) => {
      const view = views.current[1], region = mergeRegions(view.state)[index];
      if (!region) return;
      const move = () => { view.scrollDOM.scrollTop = height(view, region.from) - view.scrollDOM.clientHeight * STEP_AT; };
      view.dispatch({ selection: { anchor: region.from } }); move();
      // 離れた行の高さは推測なので、近くが描かれて測れてから合わせ直す。
      requestAnimationFrame(() => requestAnimationFrame(() => { if (views.current[1] === view) { move(); follow(1); } }));
    };
    views.current[1].focus();
    go.current(Math.max(0, mergeRegions(views.current[1].state).findIndex((region) => !region.settled)));
    return () => { for (const view of views.current) view.destroy(); views.current = []; dialog.current?.close(); };
  }, []);

  const step = (direction: -1 | 1, only: boolean) => {
    const { state } = views.current[1], regions = mergeRegions(state), here = state.selection.main.head;
    const list = regions.map((region, index) => ({ ...region, index })).filter((region) => !only || !region.settled);
    const next = direction > 0 ? list.find((region) => region.from > here) ?? list[0] : list.filter((region) => region.from < here).at(-1) ?? list.at(-1);
    if (next) { go.current(next.index); views.current[1].focus(); }
  };
  const all = (choice: "mine" | "theirs") => { const view = views.current[1]; view.dispatch(chooseAll(view.state, choice)); view.focus(); };
  const apply = (save: boolean) => {
    if (open) { step(1, true); return; }
    const text = views.current[1].state.doc.toString(), body = text.replace(/\n$/, "");
    onApply(body + (body && mergedEnd(before, mine, theirs) ? "\n" : ""), save && canSave);
  };
  const leave = () => { if (touched.current && !leaving) setLeaving(true); else onClose(); };
  return <dialog ref={dialog} className="mdk-convert mdk-merge" aria-labelledby={title} onCancel={(event) => { event.preventDefault(); leave(); }} onKeyDown={(event) => {
    event.stopPropagation();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s" && !event.nativeEvent.isComposing) { event.preventDefault(); apply(true); }
  }}>
    <header className="mdk-convert-head"><strong id={title}>外での書き換えと合わせる</strong>
      <span className="mdk-merge-count" role="status">{open ? `決めていない所 ${open} / ${conflicts}` : conflicts ? "重なった所は全部決めました" : "重なった変更はありません"}</span>
      <div className="mdk-bar-group">
        {open > 0 && <button type="button" className="mdk-primary" onClick={() => step(1, true)}>次の決めていない所</button>}
        <button type="button" disabled={!count} onClick={() => step(-1, false)}>↑ 前の変更</button><button type="button" disabled={!count} onClick={() => step(1, false)}>↓ 次の変更</button>
        <button type="button" title="変わった所を全部、自分の版にする" onClick={() => all("mine")}>全部 自分</button><button type="button" title="変わった所を全部、ほかのアプリの版にする" onClick={() => all("theirs")}>全部 ほか</button>
      </div></header>
    <div className="mdk-merge-columns">
      {["自分の版（まだ保存していない）", "合わせた結果（ここを編集できます）", "ほかのアプリの版（今のファイル）"].map((label, index) => <section key={label}><h3>{label}</h3><div ref={boxes[index]} className="mdk-source-editor" /></section>)}
    </div>
    <footer className="mdk-convert-foot">{leaving
      ? <><span role="alert">合わせた内容を捨てて戻りますか。自分の版は残ります。</span><div className="mdk-bar-group"><button type="button" onClick={onClose}>捨てて戻る</button><button type="button" autoFocus onClick={() => setLeaving(false)}>続ける</button></div></>
      : <><span className="mdk-dialog-note">左右の赤は消した行、青は足した行です。</span><div className="mdk-bar-group"><button type="button" onClick={leave}>やめる</button>
        <button type="button" disabled={open > 0} title="編集に戻る。まだ保存しない" onClick={() => apply(false)}>結果を編集に入れる</button>
        {canSave && <button type="button" className="mdk-primary" disabled={open > 0} title="Ctrl+S" onClick={() => apply(true)}>この内容で保存</button>}</div></>}</footer>
  </dialog>;
}
