import { Component, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type Ref, type RefObject, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import type { MdHost, MdSaveBase } from "../host.ts";
import { normalizeLf } from "../core/text.ts";
import { clearDraft, draftSaveText, resumeDraft, setDraft, type MdDraft } from "./drafts.ts";
import { MarkdownView } from "./MarkdownView.tsx";
import { SourceEditor, type SourceEditorHandle } from "./SourceEditor.tsx";
import { RichEditor, type RichEditorHandle } from "./RichEditor.tsx";
import { pinTableHeaders, scrollToAnchor } from "./tableHeader.ts";
import { blockLines, markedSpans, readTop, showLine, stepChange, type OutlineTarget } from "./position.ts";
import { ConvertDialog } from "./ConvertDialog.tsx";
import { countChanges, diffTexts } from "../core/diff.ts";
import { convert, type Format } from "../core/formats/index.ts";
import { copyText } from "./clipboard.ts";
import { prefRanges, readPref, stepPref, usePref, useTextPref, writePref } from "./prefs.ts";
import { commentLabels, commentModeOf } from "./comments.ts";
import { CommentLayer } from "./CommentLayer.tsx";
import { useZoomInput } from "./zoomInput.ts";
import { FindBar, type FindBarHandle } from "./FindBar.tsx";
import { noResult, type Finder } from "./finder.ts";
import { viewFinder } from "./viewFind.ts";
import { TableFilters } from "../core/tableFilter.ts";
import { MergeDialog, type MergeInput } from "./MergeDialog.tsx";
import "./mdkit.css";

export type MdMode = "view" | "split" | "rich" | "source";
/** Ctrl+1〜4 の順。殻のボタンの並びもこれに合わせる。 */
export const modeOrder: readonly MdMode[] = ["view", "rich", "source", "split"];
export const modeNames: Record<MdMode, string> = { view: "表示", rich: "編集", source: "ソース", split: "並列" };
export function modeOfKey(event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): MdMode | null {
  return (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && /^[1-4]$/.test(event.key) ? modeOrder[Number(event.key) - 1] : null;
}
export interface MdWorkspaceHandle {
  copyAs(format: Format): void;
  openConvert(): void;
  /** 読んでいる位置（元の本文の行、小数つき）。モードが変わっても同じ所を指す。 */
  position(): number;
  reveal(line: number, hit?: { column: number; match: string }, target?: OutlineTarget): void;
  /** 本文が出てから行う。直接編集は少し遅れてできる。 */
  whenReady(run: () => void): void;
  openFind(replace: boolean): void;
  flush?(): void;
  save(): void;
  /** 表示のしかたを替えて、本文にフォーカスを移す。 */
  switchTo(mode: MdMode): void;
}
/** 「変更を表示」。文書ごとではなく端末の好みとして覚える。 */
export const showsChanges = (raw: string | null) => raw === "shown";
export const toggleChanges = () => writePref("changes", showsChanges(readPref("changes")) ? "hidden" : "shown");
/** 見せ方を替える直前の画面から位置を読む。関数の部品では、読む前に前の画面が外れてしまう。 */
class BeforeSwitch extends Component<{ view: string; take(): void }> {
  getSnapshotBeforeUpdate(previous: { view: string; take(): void }) { if (previous.view !== this.props.view) previous.take(); return null; }
  componentDidUpdate() {}
  render() { return null; }
}
interface Props {
  id: string;
  text: string;
  base: MdSaveBase | null;
  host: MdHost;
  mode: MdMode;
  onModeChange(mode: MdMode): void;
  onOutlineChange?(text: string): void;
  onDirtyChange?(dirty: boolean): void;
  onReload?(): Promise<{ text: string; base: MdSaveBase }>;
  onHash(hash: string): boolean;
  scrollerRef?: RefObject<HTMLDivElement | null>;
  articleRef?: RefObject<HTMLElement | null>;
  /** 殻に全体のズームが無いとき、Ctrl+ホイールで文字の大きさを変える。 */
  wheelTextSize?: boolean;
  /**
   * 殻が表示と変換のメニューを自分で持つとき、保存のボタンを出す場所（まだ無ければ null）。
   * 省くと、この部品が全部を 1 段の帯に出す。
   */
  bar?: HTMLElement | null;
  ref?: Ref<MdWorkspaceHandle>;
}

export function MdWorkspace(props: Props) {
  const { id, text, base, host, mode } = props;
  const initial = () => base ? resumeDraft(id, text, base) : null;
  const [draft, updateDraft] = useState<MdDraft | null>(initial);
  const live = useRef(draft);
  const rich = useRef<RichEditorHandle>(null);
  const sourceEditor = useRef<SourceEditorHandle>(null);
  const latest = useRef(props);
  latest.current = props;
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [message, setMessage] = useState("");
  const [converting, setConverting] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const localScroll = useRef<HTMLDivElement>(null);
  const scroller = props.scrollerRef ?? localScroll;
  useLayoutEffect(() => {
    if (scroller.current) return pinTableHeaders(scroller.current);
  }, [scroller, mode]);
  const line = useRef(1);
  const anchors = useRef<{ line: number; element: HTMLElement }[]>([]);
  const [ratio, setRatio] = useState(50);
  const [pageWidth, setPageWidth] = usePref("pageWidth");
  const [textSize] = usePref("textSize");
  const comments = commentModeOf(useTextPref("comments"));
  const wantsChanges = showsChanges(useTextPref("changes"));
  const root = useRef<HTMLDivElement>(null);
  useZoomInput(root, props.wheelTextSize ? "textSize" : null);
  const split = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState(draft?.text ?? normalizeLf(text));
  const value = draft?.text ?? normalizeLf(text);
  const dirty = draft !== null && draft.cleanText !== draft.text;
  const editable = base !== null && !!host.save;
  const [merging, setMerging] = useState<(MergeInput & { original: string; base: MdSaveBase }) | null>(null);
  // 外での書き換えを読み直したときの、読み直す前の本文。何が変わったかを見られるように持つ。
  const [reread, setReread] = useState<{ before: string; shown: boolean } | null>(null);
  const [adopted, setAdopted] = useState(0);
  const overlay = wantsChanges || !!reread?.shown;

  const [filters] = useState(() => new TableFilters());
  const [finding, setFinding] = useState<{ replacing: boolean; selected: string } | null>(null);
  const [found, setFound] = useState(noResult);
  const findBar = useRef<FindBarHandle>(null);
  const ownArticle = useRef<HTMLElement>(null);
  const articleBox = props.articleRef ?? ownArticle;
  const reader = useRef<ReturnType<typeof viewFinder> | null>(null);
  const finder = (): Finder | null => {
    if (mode === "rich") return rich.current?.finder ?? null;
    if (mode !== "view") return sourceEditor.current?.finder ?? null;
    return reader.current ??= viewFinder(() => articleBox.current, () => scroller.current, setFound);
  };
  useEffect(() => { if (mode !== "view") { reader.current?.dispose(); reader.current = null; } }, [mode]);
  useEffect(() => () => reader.current?.dispose(), []);
  const openFind = (replace: boolean) => {
    // 置き換えは、書ける画面でしかできない。
    const replacing = replace && editable;
    if (replacing && mode === "view") props.onModeChange("rich");
    const inBar = document.activeElement?.closest(".mdk-find-bar"), text = inBar ? "" : window.getSelection()?.toString().trim() ?? "";
    const selected = text.length <= 200 && !/[\r\n\t]/.test(text) ? text : "";
    setFinding((now) => ({ replacing: replacing || !!now?.replacing, selected }));
    findBar.current?.focus(selected);
  };
  const focusBody = () => { if (mode === "rich") rich.current?.whenReady(() => rich.current?.focus()); else if (mode === "view") scroller.current?.focus({ preventScroll: true }); else sourceEditor.current?.focus(); };
  const closeFind = () => { finder()?.find(null); setFinding(null); focusBody(); };
  // キーで替えたときは、続けて打てるように本文へ移す。替える前の本文は消えるので、移さないとキーが届かなくなる。
  const refocus = useRef(false);
  const switchTo = (next: MdMode) => { if (next === mode) return; refocus.current = true; props.onModeChange(next); };
  const onKey = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.altKey || event.target instanceof Element && event.target.closest("dialog, .mdk-menu")) return;
    const key = event.key.toLowerCase(), control = event.ctrlKey || event.metaKey, next = modeOfKey(event);
    if (next) switchTo(next);
    else if (control && !event.shiftKey && (key === "f" || key === "h")) openFind(key === "h");
    else if (key === "f3" && !control) { if (finding) findBar.current?.step(event.shiftKey ? -1 : 1); else openFind(false); }
    else return;
    event.preventDefault(); event.stopPropagation();
  };

  const commit = useCallback((next: MdDraft) => {
    live.current = next;
    updateDraft(next);
    if (next.cleanText !== next.text || next.conflict) setDraft(id, next);
    else clearDraft(id);
  }, [id]);

  useEffect(() => {
    if (!base) return;
    const current = live.current;
    if (!current) { commit(resumeDraft(id, text, base)); return; }
    // 自分の保存後の通知なら何もしない。カーソル・スクロール・モードを残すため。
    if (base.sha256 === current.base.sha256) {
      // 外での書き換えが、元に戻された。
      if (current.conflict) { commit({ ...current, conflict: false }); setMessage(""); }
      return;
    }
    if (current.cleanText !== current.text || current.conflict) {
      commit({ ...current, conflict: true });
      setMessage("");
    } else {
      kept.current = settled.current ?? position();
      const before = normalizeLf(current.original);
      if (before !== normalizeLf(text)) setReread((now) => ({ before: now?.before ?? before, shown: !!now?.shown }));
      setAdopted((count) => count + 1);
      commit({ original: text, text: normalizeLf(text), cleanText: normalizeLf(text), base, origin: "source", noticed: current.noticed, conflict: false });
    }
  }, [id, text, base, commit]);
  useEffect(() => {
    const update = props.onOutlineChange;
    if (!update) return;
    const timer = setTimeout(() => update(value), 160);
    return () => clearTimeout(timer);
  }, [value, props.onOutlineChange]);
  useEffect(() => { props.onDirtyChange?.(dirty || !!draft?.conflict); }, [dirty, draft?.conflict, props.onDirtyChange]);

  const change = (next: string, origin: MdDraft["origin"]) => {
    const current = live.current;
    if (!current || !editable) return;
    commit({ ...current, text: normalizeLf(next), origin });
    setDiscarding(false);
  };
  const notice = (notice: string) => {
    const current = live.current;
    if (!current || current.noticed) return;
    commit({ ...current, noticed: true });
    host.notify(notice);
  };

  const save = async () => {
    if (busy.current || !latest.current.host.save) return;
    rich.current?.flush();
    const snapshot = live.current;
    if (!snapshot) return;
    if (snapshot.conflict) { setMessage("保存していません"); return; }
    if (snapshot.cleanText === snapshot.text) return;
    busy.current = true;
    setSaving(true);
    setMessage("");
    try {
      const outgoing = draftSaveText(snapshot);
      const result = await latest.current.host.save(outgoing, snapshot.base);
      const current = live.current;
      if (!current) return;
      if (result.ok) {
        const stored = result.base.crlf ? outgoing.replace(/\n/g, "\r\n") : outgoing;
        // 保存待ちの間に入力した分は残す。成功した本文だけを次の照合元にする。
        commit({ ...current, original: stored, text: current.text, cleanText: snapshot.text, base: result.base, conflict: false });
        setMessage("保存しました"); setReread(null);
      } else if (result.reason === "conflict") {
        commit({ ...current, conflict: true });
        setMessage("保存していません");
      } else setMessage(result.reason === "unrepresentable" ? `この符号化（${snapshot.base.encoding}）で表せない文字があります` : result.message);
    } catch { setMessage("保存できませんでした。本文は下書きに残っています"); }
    finally { busy.current = false; setSaving(false); }
  };

  const reload = async () => {
    if (busy.current) return;
    try {
      const loaded = props.onReload ? await props.onReload() : base ? { text, base } : null;
      if (!loaded) return;
      clearDraft(id);
      commit({ original: loaded.text, text: normalizeLf(loaded.text), cleanText: normalizeLf(loaded.text), base: loaded.base, origin: "source", noticed: live.current?.noticed ?? false, conflict: false });
      setMessage(""); setDiscarding(false);
    } catch { setMessage("読み直せませんでした。下書きは残っています"); }
  };
  const openMerge = async () => {
    if (busy.current) return;
    rich.current?.flush();
    try {
      const loaded = props.onReload ? await props.onReload() : base ? { text, base } : null, current = live.current;
      if (!loaded || !current) return;
      if (loaded.base.sha256 === current.base.sha256) { commit({ ...current, conflict: false }); setMessage(""); return; }
      setMerging({ before: normalizeLf(current.original), mine: draftSaveText(current), theirs: normalizeLf(loaded.text), original: loaded.text, base: loaded.base });
    } catch { host.notify("今のファイルを読めませんでした。消されたか、名前が変わったか、ほかのアプリが使っています。自分の本文は残っています"); }
  };
  const applyMerge = (merged: string, thenSave: boolean) => {
    const current = live.current;
    if (!merging || !current) return;
    const newest = latest.current.base;
    // 合わせている間にまた書き換えられていたら、もう 1 度知らせる。
    commit({ original: merging.original, text: merged, cleanText: merging.theirs, base: merging.base, origin: "source", noticed: current.noticed, conflict: !!newest && newest.sha256 !== merging.base.sha256 });
    setMerging(null); setReread(null); setMessage(""); setDiscarding(false);
    setTimeout(() => { if (thenSave) void save(); focusBody(); });
  };
  const discard = () => {
    const current = live.current;
    if (!current) return;
    commit({ ...current, text: normalizeLf(current.original), cleanText: normalizeLf(current.original), origin: "source", conflict: false });
    clearDraft(id);
    setMessage(""); setDiscarding(false);
  };

  useEffect(() => {
    if (mode !== "split") return;
    const timer = window.setTimeout(() => setPreview(value), 150);
    return () => window.clearTimeout(timer);
  }, [value, mode]);
  const syncLine = useCallback((top: number) => {
    line.current = top;
    const box = scroller.current;
    if (!box) return;
    let closest: HTMLElement | null = null;
    let distance = Infinity;
    for (const anchor of anchors.current) {
      const difference = Math.abs(anchor.line - top);
      if (difference < distance) { closest = anchor.element; distance = difference; }
    }
    if (closest) scrollToAnchor(box, closest);
  }, [scroller]);
  useEffect(() => {
    if (mode !== "split") return;
    anchors.current = Array.from(scroller.current?.querySelectorAll<HTMLElement>("[data-line]") ?? [], (element) => ({ element, line: Number(element.dataset.line) }));
    syncLine(line.current);
  }, [preview, mode, syncLine, scroller]);

  /** 重ねて見せる相手。保存先の無い文書（変換して見せている物など）では比べない。 */
  const before = reread?.shown ? reread.before : wantsChanges && draft ? normalizeLf(draft.original) : null;
  const position = (): number | null => {
    if (mode === "rich") return rich.current?.top() ?? null;
    if (mode === "source" || mode === "split") return sourceEditor.current?.top() ?? null;
    return scroller.current && readTop(scroller.current, () => markedSpans(scroller.current!, blockLines(value)));
  };
  // モードを替えて着いた位置。動かさずに次のモードへ替えたら、測り直さずこれを渡す（短い画面では、測ると別の行になる）。
  const settled = useRef<number | null>(null);
  const reveal = (to: number, hit?: { column: number; match: string }, target?: OutlineTarget) => {
    settled.current = to;
    line.current = Math.floor(to);
    if (mode === "rich") rich.current?.whenReady(() => rich.current?.reveal(to, target));
    else if (mode === "source" || mode === "split") sourceEditor.current?.reveal(to, hit, !!target);
    else if (scroller.current) {
      const item = scroller.current.querySelector<HTMLElement>(`tr[data-line="${to}"], li[data-line="${to}"]`);
      if (item?.getClientRects().length) scrollToAnchor(scroller.current, item);
      else showLine(scroller.current, () => markedSpans(scroller.current!, blockLines(value)), to);
    }
  };
  const kept = useRef<number | null>(null);
  useLayoutEffect(() => { if (kept.current !== null) reveal(kept.current); kept.current = null; if (refocus.current) { refocus.current = false; focusBody(); } }, [mode, overlay]);
  // 読み直した本文は編集欄が effect で入れ替えるので、その後に元の位置へ戻す。
  useEffect(() => { if (adopted && kept.current !== null) { reveal(kept.current); kept.current = null; } }, [adopted]);
  const onHash = (hash: string) => {
    const found = props.onHash(hash);
    settled.current = null;
    // 並べては、プレビューだけ飛ぶと次にソースを動かしたとき元の所へ引き戻される。
    if (found && mode === "split" && scroller.current) sourceEditor.current?.reveal(readTop(scroller.current, () => markedSpans(scroller.current!, blockLines(preview))));
    return found;
  };
  // 保存で実際に書く本文と比べる。直接編集の書式の整え直しも、保存の前に見えるように。
  const count = useMemo(() => before !== null && draft ? countChanges([diffTexts(before, draftSaveText(draft))]) : null, [before, draft]);
  const step = (direction: -1 | 1) => {
    const found = mode === "source" || mode === "split" ? sourceEditor.current?.step(direction) : scroller.current && stepChange(scroller.current, direction);
    if (!found) host.notify("この見た目に出る変更はありません。書き方だけの違いは「ソース」で見られます");
  };

  const article = (body: string) => <div ref={scroller} tabIndex={-1} className="mdk-preview-scroll">
    <article ref={articleBox} className="md-body mdk-article"><MarkdownView text={body} before={before} hasSource={mode === "split"} filters={filters} host={host} onHash={onHash} /></article>
    <CommentLayer mode={comments} />
  </div>;
  const currentText = () => { rich.current?.flush(); return live.current ? draftSaveText(live.current) : normalizeLf(text); };
  const copyAs = async (format: Format) => {
    try {
      const result = convert(currentText(), "markdown", format);
      await copyText(result.text);
      host.notify(`コピーしました。警告 ${result.warnings.length} 件${result.warnings.length ? `\n${result.warnings.join("\n")}` : ""}`);
    } catch { host.notify("変換結果をコピーできませんでした"); }
  };
  const openConvert = () => { currentText(); setConverting(true); };
  useImperativeHandle(props.ref, () => ({ flush: () => rich.current?.flush(), copyAs: (format) => void copyAs(format), openConvert, openFind, save: () => void save(), switchTo, position: () => settled.current ?? position() ?? 1, reveal,
    whenReady: (run) => { if (mode === "rich") rich.current?.whenReady(run); else run(); } }));
  const saveGroup = editable && <div className="mdk-bar-group" role="group" aria-label="保存と下書き">
    {message && <span role="status">{message}</span>}
    <span role="status">{dirty || draft?.conflict ? "●未保存" : "保存済み"}{saving ? "・保存中…" : ""}</span>
    <button type="button" title="保存（Ctrl+S）" disabled={!dirty || saving} onClick={() => void save()}>保存</button>
    <button type="button" disabled={!dirty || saving} onClick={() => setDiscarding(true)}>破棄</button>
  </div>;
  const moved = (event: SyntheticEvent) => { if (!(event.target instanceof Element && event.target.closest(".mdk-savebar"))) settled.current = null; };
  return <div ref={root} className="mdk-workspace" onWheelCapture={moved} onPointerDownCapture={moved} onKeyDownCapture={(event) => { moved(event); onKey(event); }} onTouchMoveCapture={moved} style={{ "--mdk-text-size": `${textSize}px`, "--mdk-page-width": mode === "split" ? "100%" : `${pageWidth}%` } as CSSProperties} onKeyDown={(event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && !event.nativeEvent.isComposing) {
      event.preventDefault(); void save();
    }
    if (mode !== "view") event.stopPropagation();
  }}>
    <BeforeSwitch view={`${mode}${overlay}`} take={() => { kept.current = settled.current ?? position(); }} />
    {props.bar !== undefined ? props.bar && createPortal(saveGroup, props.bar) : <div className="mdk-savebar">
      {saveGroup}
      <div className="mdk-bar-group mdk-bar-end">
        {props.wheelTextSize && textSize !== prefRanges.textSize.initial && <button type="button" title="Ctrl+ホイールで変えた文字サイズを標準に戻す" onClick={() => stepPref("textSize", 0)}>文字 {textSize}px ✕</button>}
        {(mode === "view" || mode === "rich") && <label className="mdk-width" title="本文の横幅。右端で画面いっぱい">横幅
          <input type="range" min={prefRanges.pageWidth.min} max={prefRanges.pageWidth.max} step={prefRanges.pageWidth.step} value={pageWidth} aria-valuetext={`${pageWidth}%`} onChange={(e) => setPageWidth(Number(e.target.value))} />
          <output>{pageWidth}%</output></label>}
        {editable && <label className="mdk-changes-toggle" title="保存していない変更を重ねて見せる。削除は赤、追加は青"><input type="checkbox" checked={wantsChanges} onChange={toggleChanges} />変更を表示</label>}
        {mode !== "source" && <div className="mdk-bar-group" role="group" aria-label="コメントの見せ方">コメント
          <span className="mdk-switch">{commentLabels.map(([value, label, title]) => <button key={value} type="button" title={title} aria-pressed={comments === value} onClick={() => writePref("comments", value)}>{label}</button>)}</span></div>}
        <div className="mdk-bar-group" role="group" aria-label="記法の変換">
          <button type="button" onClick={() => void copyAs("redmine")}>Redmine 記法でコピー</button>
          <button type="button" onClick={() => void copyAs("textile")}>Textile でコピー</button>
          <button type="button" onClick={openConvert}>変換…</button>
        </div>
      </div>
    </div>}
    {converting && <ConvertDialog text={live.current ? draftSaveText(live.current) : value} host={host} onClose={() => setConverting(false)} />}
    {draft?.conflict && <div className="mdk-message" role="alert">
      <span>ほかのアプリがこのファイルを書き換えました。未保存の変更は、ここに残っています。</span>
      <button type="button" className="mdk-primary" disabled={saving} onClick={() => void openMerge()}>違いを見て合わせる…</button>
      <button type="button" disabled={saving} onClick={() => void reload()}>読み直す（自分の変更を捨てる）</button>
      <button type="button" onClick={() => {
        const current = live.current;
        if (current) void navigator.clipboard?.writeText(draftSaveText(current)).then(() => setMessage("コピーしました"), () => host.notify("本文をコピーできませんでした"));
      }}>自分の本文をコピー</button>
    </div>}
    {reread && !draft?.conflict && <div className="mdk-message" role="status">
      <span>ほかのアプリが書き換えたので、読み直しました。</span>
      <button type="button" aria-pressed={reread.shown} onClick={() => setReread({ ...reread, shown: !reread.shown })}>変わった所を見る</button>
      <button type="button" onClick={() => setReread(null)}>閉じる</button>
    </div>}
    {merging && <MergeDialog before={merging.before} mine={merging.mine} theirs={merging.theirs} canSave={!!host.save} onApply={applyMerge} onClose={() => { setMerging(null); setTimeout(focusBody); }} />}
    {discarding && <div className="mdk-message" role="alertdialog" aria-label="変更を破棄">
      <span>変更を捨てて、読んだ本文へ戻しますか。</span>
      <button type="button" onClick={discard}>変更を捨てる</button><button type="button" onClick={() => setDiscarding(false)}>戻る</button>
    </div>}
    {finding && <FindBar ref={findBar} finder={finder} ready={(run) => { if (mode === "rich") rich.current?.whenReady(run); else run(); }} result={found} selected={finding.selected} replacing={finding.replacing} view={`${mode}${overlay}`} onClose={closeFind} onNotice={(text) => host.notify(text)}
      onReplacing={!editable ? null : (on) => { if (on && mode === "view") props.onModeChange("rich"); setFinding((now) => now && { ...now, replacing: on }); }} />}
    {count && <div className="mdk-changes" role="group" aria-label="変更">
      {count.added || count.removed ? <><del>− 削除 {count.removed} 行</del><ins>＋ 追加 {count.added} 行</ins>
        <button type="button" onClick={() => step(-1)}>↑ 前の変更</button><button type="button" onClick={() => step(1)}>↓ 次の変更</button></> : <span>保存していない変更はありません</span>}
    </div>}
    {mode === "view" ? article(value) : mode === "rich" ? <RichEditor ref={rich} value={value} before={before} host={host} readOnly={!editable}
      onChange={(next) => change(next, "rich")} onNotice={notice} onHash={onHash} onSave={() => void save()} onSource={() => props.onModeChange("source")}
      scrollerRef={scroller} articleRef={props.articleRef} comments={comments} filters={filters} onFind={setFound} />
      : <div ref={split} className={mode === "split" ? "mdk-split" : "mdk-source-only"} style={{ gridTemplateColumns: mode === "split" ? `${ratio}% 6px minmax(0, 1fr)` : undefined }}>
        <SourceEditor ref={sourceEditor} value={value} before={before} readOnly={!editable} onChange={(next) => change(next, "source")} onTopLine={mode === "split" ? syncLine : undefined} onSave={() => void save()} onFind={setFound} />
        {mode === "split" && <><div className="mdk-divider" role="separator" aria-label="編集欄の幅" aria-orientation="vertical" aria-valuenow={ratio} tabIndex={0}
          onKeyDown={(e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); setRatio((n) => Math.max(20, Math.min(80, n + (e.key === "ArrowLeft" ? -5 : 5)))); } }}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }}
          onPointerMove={(e) => { if (!e.currentTarget.hasPointerCapture(e.pointerId) || !split.current) return; const bounds = split.current.getBoundingClientRect(); setRatio(Math.max(20, Math.min(80, (e.clientX - bounds.left) / bounds.width * 100))); }}
          onPointerUp={(e) => e.currentTarget.releasePointerCapture(e.pointerId)} />{article(preview)}</>}
      </div>}
  </div>;
}
