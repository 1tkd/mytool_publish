import { useState, type Ref } from "react";
import { countChanges, type DiffFile, type DiffHunk, type DiffLine } from "../core/diff.ts";

/** 変わった所の前後に残す行数 */
const AROUND = 3;

function Row({ line }: { line: DiffLine }) {
  const text = line.parts ? line.parts.map((part, index) => part.changed ? <mark key={index}>{part.text}</mark> : part.text) : line.text;
  return <div className={`mdk-diff-line mdk-diff-${line.kind}`} data-line={line.now ?? undefined}>
    <span className="mdk-diff-number">{line.old}</span><span className="mdk-diff-number">{line.now}</span>
    {/* 色だけに頼らないよう、記号も出す。 */}
    <span className="mdk-diff-sign">{line.kind === "add" ? "+" : line.kind === "del" ? "−" : ""}</span>
    {line.kind === "add" ? <ins>{text}</ins> : line.kind === "del" ? <del>{text}</del> : <span>{text}</span>}
    {line.noEol && <small>（終わりに改行なし）</small>}
  </div>;
}

function Hunk({ hunk }: { hunk: DiffHunk }) {
  const [open, setOpen] = useState(new Set<number>());
  const { lines } = hunk;
  const out = [];
  for (let at = 0; at < lines.length;) {
    let end = at;
    while (end < lines.length && lines[end].kind === "same") end++;
    if (end === at) { out.push(<Row key={at} line={lines[at]} />); at++; continue; }
    const from = at === 0 ? 0 : at + AROUND;
    const to = end === lines.length ? end : end - AROUND;
    const fold = to - from > 1 && !open.has(at);
    const key = at;
    for (let i = at; i < end; i++) {
      if (!fold || i < from || i >= to) out.push(<Row key={i} line={lines[i]} />);
      else if (i === from) out.push(<button key={`fold-${i}`} type="button" className="mdk-diff-fold" onClick={() => setOpen((old) => new Set(old).add(key))}>変わらない {to - from} 行を表示</button>);
    }
    at = end;
  }
  return <>{out}</>;
}

/** 差分を見せる。2 つの本文を比べた物でも、git の出力を読んだ物でもよい。 */
export function DiffView({ files, empty = "変更はありません", ref }: { files: DiffFile[]; empty?: string; ref?: Ref<HTMLDivElement> }) {
  const { added, removed } = countChanges(files);
  const shown = files.filter((file) => file.hunks.length || file.note);
  return <div ref={ref} tabIndex={-1} className="mdk-diff" aria-label="変更">
    {!shown.length ? <p className="mdk-diff-empty">{empty}</p> : <>
      <p className="mdk-diff-summary"><del>− 削除 {removed} 行</del><ins>＋ 追加 {added} 行</ins></p>
      {shown.map((file, index) => <section key={index}>
        {(file.from ?? file.to) !== null && <h2>{file.from === null ? `${file.to}（新しいファイル）` : file.to === null ? `${file.from}（削除）` : file.from === file.to ? file.to : `${file.from} → ${file.to}`}</h2>}
        {file.note && <p className="mdk-diff-empty">{file.note}</p>}
        {file.hunks.map((hunk, at) => <div key={at} className="mdk-diff-hunk">{hunk.title && <div className="mdk-diff-title">{hunk.title}</div>}<Hunk hunk={hunk} /></div>)}
      </section>)}</>}
  </div>;
}
