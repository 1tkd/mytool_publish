import { useEffect, useRef, useState } from "react";
import { getDraft } from "../src/react/drafts.ts";
import { searchFolder, type Hit, type Results } from "./folderSearch.ts";
import type { AppHost, TreeEntry } from "./types.ts";

export function FolderSearch({ host, folder, scope, visible, open, close }: {
  host: AppHost; folder: TreeEntry; scope: number; visible: boolean;
  open(entry: TreeEntry, hit?: Hit): void; close(): void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Results | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const job = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => job.current?.abort(), []);
  useEffect(() => { if (visible) input.current?.focus({ preventScroll: true }); }, [visible]);
  async function search() {
    if (!query || busy) return;
    const task = new AbortController();
    job.current = task;
    setResults(null); setBusy(true); setStatus("検索中…");
    try {
      const found = await searchFolder(host, folder.id, query, task.signal, (id) => getDraft(`app:${scope}:${id}`)?.text);
      if (task.signal.aborted) return;
      setResults(found);
      setStatus(`「${query}」${found.files.length} ファイル、${found.count} 件` +
        (found.limited ? "（先頭の 2,000 件まで表示）" : "") +
        (found.skipped ? `　読み取れなかった項目 ${found.skipped} 件` : ""));
    } catch {
      if (!task.signal.aborted) setStatus("検索できませんでした");
    } finally { if (!task.signal.aborted) setBusy(false); }
  }
  return <section className="mdk-folder-search" hidden={!visible} aria-label="フォルダ内の全文検索">
    <form onSubmit={(e) => { e.preventDefault(); void search(); }}>
      <label>全文検索<input ref={input} type="search" value={query} disabled={busy} maxLength={300}
        onChange={(e) => setQuery(e.target.value)} placeholder="検索する文字列" /></label>
      {busy ? <button type="button" onClick={() => { job.current?.abort(); setBusy(false); setStatus("検索を中止しました"); }}>中止</button>
        : <button disabled={!query}>検索</button>}
      <button type="button" onClick={close}>閉じる</button>
    </form>
    <article>
      <h1>{folder.name} の検索結果</h1>
      <p>{folder.id || folder.name} 以下の Markdown・Textile・差分を検索します。英字の大文字と小文字は区別しません。</p>
      <p role="status">{status}</p>
      {results?.files.map(({ entry, path, hits }) => <section key={entry.id}>
        <h2><button type="button" role="link" onClick={() => open(entry)}>{path}</button> <small>{hits.length} 件</small></h2>
        <ul>{hits.map((hit) => <li key={`${hit.line}:${hit.column}`}>
          <button type="button" role="link" onClick={() => open(entry, hit)}>
            <span>{hit.line} 行 {hit.column} 列</span> {hit.before}<mark>{hit.match}</mark>{hit.after}
          </button>
        </li>)}</ul>
      </section>)}
    </article>
  </section>;
}
