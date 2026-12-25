import { documentName, type AppHost, type TreeEntry } from "./types.ts";
import { normalizeLf } from "../src/core/text.ts";

export interface Hit { line: number; column: number; before: string; match: string; after: string }
export interface SearchFile { entry: TreeEntry; path: string; hits: Hit[] }
export interface Results { files: SearchFile[]; count: number; skipped: number; limited: boolean }

/** 相対パスは表示専用。リンクを開くときは一覧から得た ID をそのまま使う。 */
export async function searchFolder(host: Pick<AppHost, "list" | "read">, folder: string, query: string,
  signal: AbortSignal, draft: (id: string) => string | undefined, limit = 2000): Promise<Results> {
  const results: Results = { files: [], count: 0, skipped: 0, limited: false };
  if (!query) return results;
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  async function visit(id: string, prefix: string): Promise<void> {
    signal.throwIfAborted();
    let entries;
    try { entries = await host.list(id); }
    catch { results.skipped++; return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, "ja", { numeric: true }))) {
      signal.throwIfAborted();
      const path = prefix + entry.name;
      if (entry.kind === "folder") {
        await visit(entry.id, path + "/");
        if (results.limited) return;
        continue;
      }
      if (!documentName(entry.name)) continue;
      let text;
      try { text = draft(entry.id) ?? (await host.read(entry.id)).text; }
      catch { results.skipped++; continue; }
      signal.throwIfAborted();
      const hits: Hit[] = [];
      const value = normalizeLf(text);
      let line = 1, lineStart = 0, lineEnd = value.indexOf("\n");
      for (const match of value.matchAll(pattern)) {
        if (results.count >= limit) { results.limited = true; return; }
        const start = match.index, end = start + match[0].length;
        while (lineEnd !== -1 && lineEnd < start) {
          line++; lineStart = lineEnd + 1;
          lineEnd = value.indexOf("\n", lineStart);
        }
        const stop = lineEnd === -1 ? value.length : lineEnd;
        if (!hits.length) results.files.push({ entry, path, hits });
        hits.push({ line, column: start - lineStart + 1, match: match[0],
          before: (start - lineStart > 55 ? "…" : "") + value.slice(Math.max(lineStart, start - 55), start),
          after: value.slice(end, Math.min(stop, end + 80)) + (stop > end + 80 ? "…" : "") });
        results.count++;
      }
    }
  }
  await visit(folder, "");
  return results;
}
