import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { MdHost } from "../host.ts";
import { convert, detectFormat, type Format } from "../core/formats/index.ts";
import { MarkdownView } from "./MarkdownView.tsx";
import { copyText } from "./clipboard.ts";
import "./mdkit.css";

const formats: [Format, string][] = [["markdown", "Markdown"], ["textile", "Textile"], ["redmine", "Redmine"]];
export function ConvertDialog({ text, host, onClose }: { text: string; host: MdHost; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [input, setInput] = useState(text);
  const [from, setFrom] = useState<Format | "auto">("auto");
  const [to, setTo] = useState<Format>("redmine");
  const [preview, setPreview] = useState(false);
  const [message, setMessage] = useState("");
  const detected = from === "auto" ? detectFormat(undefined, input) : from;
  const result = useMemo(() => {
    try { return convert(input, detected, to); }
    catch { return { text: "", warnings: ["変換できませんでした。入力と元の記法を確認してください"] }; }
  }, [input, detected, to]);
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.showModal(); // ブラウザが focus を閉じ込め、背景を操作できなくする。
    return () => { dialog.current?.close(); if (previous instanceof HTMLElement) previous.focus({ preventScroll: true }); };
  }, []);
  return <dialog ref={dialog} className="mdk-convert" aria-labelledby={title} onCancel={(e) => { e.preventDefault(); onClose(); }}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); onClose(); } }}>
    <div className="mdk-savebar"><strong id={title}>記法の変換</strong><button type="button" onClick={onClose}>閉じる（Esc）</button></div>
    <div className="mdk-convert-columns">
      <div className="mdk-convert-column">
        <label>元の記法 <select value={from} onChange={(e) => setFrom(e.target.value as Format | "auto")}><option value="auto">自動判定</option>{formats.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        {from === "auto" && <span>判定: {formats.find(([value]) => value === detected)?.[1]}</span>}
        <label className="mdk-convert-text">入力（貼り付け）<textarea autoFocus value={input} onChange={(e) => setInput(e.target.value)} spellCheck={false} /></label>
      </div>
      <div className="mdk-convert-column">
        <label>先の記法 <select value={to} onChange={(e) => setTo(e.target.value as Format)}>{formats.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="mdk-convert-text">結果<textarea readOnly value={result.text} spellCheck={false} /></label>
        <div><button type="button" onClick={() => void copyText(result.text).then(() => setMessage("コピーしました"), (e: Error) => setMessage(e.message))}>コピー</button> <span role="status">{message}</span></div>
        <details open={result.warnings.length > 0}><summary>警告 {result.warnings.length} 件</summary><ul>{result.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></details>
        {to === "markdown" && <><label><input type="checkbox" checked={preview} onChange={(e) => setPreview(e.target.checked)} />整形の見本を表示</label>
          {preview && <article className="md-body mdk-convert-preview"><MarkdownView text={result.text} host={host} onHash={() => false} /></article>}</>}
      </div>
    </div>
  </dialog>;
}
