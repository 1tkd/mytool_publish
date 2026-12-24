import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { ArrowDown, ArrowUp, CaseSensitive, Regex, Replace, ReplaceAll, WholeWord, X } from "lucide-react";
import type { Query } from "../core/find.ts";
import type { Finder, FindResult } from "./finder.ts";

export interface FindBarHandle { focus(selected?: string): void; step(direction: 1 | -1): void }
/** 閉じて開き直しても、別の文書へ移っても続きから探せるように、窓の中で覚える。 */
const last = { query: { text: "", matchCase: false, word: false, regex: false } as Query, template: "" };

export function FindBar({ finder, ready, result, replacing, onReplacing, selected, onClose, onNotice, view, ref }: {
  finder(): Finder | null; /** 直接編集は少し遅れてできるので、できてから探す。 */ ready(run: () => void): void; result: FindResult; replacing: boolean;
  /** 置換の欄を出す。編集できない画面では null */
  onReplacing: ((on: boolean) => void) | null;
  /** 開いたときに選ばれていた文字 */
  selected: string; onClose(): void; onNotice(text: string): void;
  /** 見せ方。変わったら、新しい画面で探し直す。 */
  view: string; ref?: Ref<FindBarHandle>;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<Query>(() => ({ ...last.query, text: selected || last.query.text }));
  const [template, setTemplate] = useState(last.template);
  const [composing, setComposing] = useState(false);
  const focus = () => { field.current?.focus({ preventScroll: true }); field.current?.select(); };
  useImperativeHandle(ref, () => ({ focus: (text) => { if (text) setQuery((now) => ({ ...now, text })); setTimeout(focus); }, step: (direction) => finder()?.step(direction) }));
  useEffect(focus, []);
  useEffect(() => { last.query = query; if (!composing) ready(() => finder()?.find(query)); }, [query, composing, view]);
  useEffect(() => { last.template = template; }, [template]);
  const flag = (name: "matchCase" | "word" | "regex", label: string, Icon: typeof Regex) => <button type="button" className="mdk-tool" title={label} aria-label={label} aria-pressed={query[name]} onClick={() => setQuery({ ...query, [name]: !query[name] })}><Icon aria-hidden /></button>;
  const replace = (all: boolean) => { const count = finder()?.replace?.(template, all) ?? 0; if (all) onNotice(count ? `${count} か所を置き換えました` : "置き換える所はありません"); };
  const canReplace = replacing && !!onReplacing && result.count > 0;
  return <div className="mdk-find-bar" role="search" aria-label="文書の中を検索" onKeyDown={(event) => {
    // 保存のキーだけは、本文にいるときと同じに効かせる。
    if (!((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s")) event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") { event.preventDefault(); onClose(); }
    else if (event.key === "Enter" && event.target === field.current) { event.preventDefault(); finder()?.step(event.shiftKey ? -1 : 1); }
    else if (event.key === "Enter" && event.target instanceof HTMLInputElement) { event.preventDefault(); if (canReplace) replace(event.ctrlKey); }
  }}>
    <div className="mdk-find-row">
      <input ref={field} type="text" aria-label="検索する文字" placeholder="検索" value={query.text} spellCheck={false} aria-invalid={result.invalid || undefined}
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} onChange={(event) => setQuery({ ...query, text: event.target.value })} />
      <span className="mdk-find-count" role="status">{!query.text ? "" : result.invalid ? "式の誤り" : result.count ? `${result.index + 1} / ${result.count}` : "見つかりません"}</span>
      {flag("matchCase", "大文字と小文字を区別する", CaseSensitive)}{flag("word", "単語の単位で探す", WholeWord)}{flag("regex", "正規表現", Regex)}
      <button type="button" className="mdk-tool" title="前へ（Shift+Enter、Shift+F3）" aria-label="前へ" disabled={!result.count} onClick={() => finder()?.step(-1)}><ArrowUp aria-hidden /></button>
      <button type="button" className="mdk-tool" title="次へ（Enter、F3）" aria-label="次へ" disabled={!result.count} onClick={() => finder()?.step(1)}><ArrowDown aria-hidden /></button>
      {onReplacing && <button type="button" className="mdk-tool" title="置換（Ctrl+H）" aria-label="置換の欄" aria-pressed={replacing} onClick={() => onReplacing(!replacing)}><Replace aria-hidden /></button>}
      <button type="button" className="mdk-tool" title="閉じる（Esc）" aria-label="検索を閉じる" onClick={onClose}><X aria-hidden /></button>
    </div>
    {replacing && onReplacing && <div className="mdk-find-row">
      <input type="text" aria-label="置き換える文字" placeholder={query.regex ? "置換（$1、$&、\\n が使えます）" : "置換"} value={template} spellCheck={false} onChange={(event) => setTemplate(event.target.value)} />
      <button type="button" className="mdk-find-button" title="今の 1 つを置き換えて次へ（Enter）" disabled={!canReplace} onClick={() => replace(false)}><Replace aria-hidden />置換</button>
      <button type="button" className="mdk-find-button" title="すべて置き換える（Ctrl+Enter）" disabled={!canReplace} onClick={() => replace(true)}><ReplaceAll aria-hidden />すべて置換</button>
    </div>}
  </div>;
}
