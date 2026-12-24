/** 差分の形。2 つの本文を比べた結果と、`git diff` などの出力を読んだ結果を、同じ形にして同じ画面で見せる。 */
export interface DiffPart { text: string; changed: boolean }
export interface DiffLine {
  kind: "same" | "del" | "add";
  text: string;
  /** 前と後の行番号。無い側は null。 */
  old: number | null;
  now: number | null;
  /** 行の中で変わった所。ほとんど別の行になったときは付けない。 */
  parts?: DiffPart[];
  /** 文書の終わりに改行が無い */
  noEol?: boolean;
}
export interface DiffHunk { title: string; lines: DiffLine[] }
export interface DiffFile {
  /** 作った・消したファイルでは、無い側が null。 */
  from: string | null;
  to: string | null;
  hunks: DiffHunk[];
  /** 中身を見せられない理由など */
  note?: string;
}

/** これより違いが多ければ、間は全部書き換わったとみなす（違いの 2 乗の手間と記憶が要るため）。 */
const LIMIT = 1500;

/** 並びを保って一致する物の組（Myers の方法）。 */
export function matches(a: string[], b: string[]): [number, number][] {
  let start = 0;
  let endA = a.length;
  let endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const n = endA - start;
  const m = endB - start;
  const middle: [number, number][] = [];
  const max = Math.min(n + m, LIMIT);
  const mid = max + 1;
  const reach = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  const down = (at: (k: number) => number, k: number, d: number) => k === -d || (k !== d && at(k - 1) < at(k + 1));
  search: for (let d = 0; n && m && d <= max; d++) {
    trace.push(reach.slice(mid - d - 1, mid + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = down((i) => reach[mid + i], k, d) ? reach[mid + k + 1] : reach[mid + k - 1] + 1;
      while (x < n && x - k < m && a[start + x] === b[start + x - k]) x++;
      reach[mid + k] = x;
      if (x < n || x - k < m) continue;
      let y = m;
      x = n;
      for (let back = d; back >= 0; back--) {
        const at = (i: number) => trace[back][i + back + 1];
        const from = down(at, x - y, back) ? x - y + 1 : x - y - 1;
        const fromX = at(from);
        const fromY = fromX - from;
        while (x > fromX && y > fromY) { x--; y--; middle.push([start + x, start + y]); }
        x = fromX; y = fromY;
      }
      break search;
    }
  }
  const head = Array.from({ length: start }, (_, i): [number, number] => [i, i]);
  const tail = Array.from({ length: a.length - endA }, (_, i): [number, number] => [endA + i, endB + i]);
  return [...head, ...middle.reverse(), ...tail];
}

const segmenter = new Intl.Segmenter("ja", { granularity: "word" });
export const words = (text: string) => Array.from(segmenter.segment(text), (item) => item.segment);

function partsOf(tokens: string[], kept: Set<number>): DiffPart[] {
  const parts: DiffPart[] = [];
  tokens.forEach((text, index) => {
    const changed = !kept.has(index);
    const last = parts.at(-1);
    if (last?.changed === changed) last.text += text; else parts.push({ text, changed });
  });
  return parts;
}

/** 続いた削除と追加を上から順に組にして、行の中の違いを付ける。 */
function markParts(lines: DiffLine[]): DiffLine[] {
  for (let at = 0; at < lines.length;) {
    if (lines[at].kind === "same") { at++; continue; }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    for (; at < lines.length && lines[at].kind !== "same"; at++) (lines[at].kind === "del" ? dels : adds).push(lines[at]);
    for (let i = 0; i < Math.min(dels.length, adds.length); i++) {
      const a = words(dels[i].text);
      const b = words(adds[i].text);
      const pairs = matches(a, b);
      const common = pairs.reduce((sum, [index]) => sum + a[index].trim().length, 0);
      // 似ていない行どうしで助詞や記号だけを拾うと、まだらになって読めない。
      if (common < Math.max(dels[i].text.length, adds[i].text.length) * 0.3) continue;
      dels[i].parts = partsOf(a, new Set(pairs.map(([index]) => index)));
      adds[i].parts = partsOf(b, new Set(pairs.map(([, index]) => index)));
    }
  }
  return lines;
}

/** 終わりの改行の有無も違いとして比べられるよう、改行の無い最後の行に印を付ける。 */
function linesOf(text: string): string[] {
  if (!text) return [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop(); else lines[lines.length - 1] += "\0";
  return lines;
}

/** 2 つの本文の差分。変わらない行も全部持ち、どこまで見せるかは画面が決める。 */
export function diffTexts(before: string, after: string, name: string | null = null): DiffFile {
  const a = linesOf(before);
  const b = linesOf(after);
  const lines: DiffLine[] = [];
  const add = (kind: DiffLine["kind"], raw: string, old: number | null, now: number | null) =>
    lines.push({ kind, text: raw.replace("\0", ""), old, now, ...(raw.endsWith("\0") ? { noEol: true } : {}) });
  let i = 0;
  let j = 0;
  for (const [x, y] of [...matches(a, b), [a.length, b.length]]) {
    for (; i < x; i++) add("del", a[i], i + 1, null);
    for (; j < y; j++) add("add", b[j], null, j + 1);
    if (x < a.length) { add("same", a[x], x + 1, y + 1); i++; j++; }
  }
  return { from: name, to: name, hunks: lines.some((line) => line.kind !== "same") ? [{ title: "", lines: markParts(lines) }] : [] };
}

/** git は日本語などの名前を "a/\346\227\245" の形で書く。 */
function fileName(raw: string): string | null {
  let name = raw.replace(/\r$/, "");
  if (name.startsWith('"')) {
    const bytes: number[] = [];
    const escapes: Record<string, number> = { n: 10, t: 9, r: 13, '"': 34, "\\": 92 };
    for (const token of name.slice(1, name.lastIndexOf('"')).match(/\\[0-7]{3}|\\.|[^\\]+/g) ?? []) {
      if (/^\\[0-7]{3}$/.test(token)) bytes.push(parseInt(token.slice(1), 8));
      else if (token.startsWith("\\")) bytes.push(escapes[token[1]] ?? token.charCodeAt(1));
      else bytes.push(...new TextEncoder().encode(token));
    }
    name = new TextDecoder().decode(new Uint8Array(bytes));
  } else name = name.split("\t")[0]; // 名前の後ろに時刻を付ける道具がある
  return name === "/dev/null" ? null : name.replace(/^[abciow]\//, "");
}

/** `git diff` / `git show` / `diff -u` の出力を読む。差分でない行（コミットの説明など）は飛ばす。 */
export function parseUnifiedDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  const rows = text.split("\n");
  let file: DiffFile | null = null;
  const start = (from: string | null, to: string | null) => { file = { from, to, hunks: [] }; files.push(file); return file; };
  for (let at = 0; at < rows.length; at++) {
    const row = rows[at].replace(/\r$/, "");
    const git = /^diff --git ("(?:[^"\\]|\\.)*"|.+?) ("(?:[^"\\]|\\.)*"|[a-z]\/.+)$/.exec(row);
    if (git) { start(fileName(git[1]), fileName(git[2])); continue; }
    if (row.startsWith("--- ") && rows[at + 1]?.startsWith("+++ ")) {
      const from = fileName(row.slice(4));
      const to = fileName(rows[++at].slice(4));
      const current = file as DiffFile | null;
      if (current && !current.hunks.length) { current.from = from; current.to = to; } else start(from, to);
      continue;
    }
    if (!file) continue;
    const current: DiffFile = file;
    const rename = /^rename (from|to) (.+)$/.exec(row);
    if (rename) { current[rename[1] as "from" | "to"] = fileName(rename[2].startsWith('"') ? rename[2] : `a/${rename[2]}`); current.note = "名前の変更"; continue; }
    if (/^new file mode /.test(row)) { current.from = null; continue; }
    if (/^deleted file mode /.test(row)) { current.to = null; continue; }
    if (/^(Binary files .+ differ|GIT binary patch)$/.test(row)) { current.note = "文字ではないファイルのため、中身の違いは表示できません"; continue; }
    if (/^diff --(cc|combined) |^@@@/.test(row)) { current.note = "3 つ以上を比べた差分（マージ）は表示できません"; continue; }
    const head = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(row);
    if (!head) continue;
    let old = Number(head[1]);
    let now = Number(head[3]);
    let oldLeft = Number(head[2] ?? 1);
    let nowLeft = Number(head[4] ?? 1);
    const lines: DiffLine[] = [];
    // 行数で終わりを決める。本文の「--- 」で始まる行を消した差分は、ファイルの見出しと同じ形になるため。
    while ((oldLeft > 0 || nowLeft > 0) && at + 1 < rows.length) {
      const raw = rows[++at].replace(/\r$/, "");
      const body = raw.slice(1);
      if (raw.startsWith("\\")) { if (lines.length) lines[lines.length - 1].noEol = true; }
      else if (raw.startsWith("-")) { lines.push({ kind: "del", text: body, old: old++, now: null }); oldLeft--; }
      else if (raw.startsWith("+")) { lines.push({ kind: "add", text: body, old: null, now: now++ }); nowLeft--; }
      else if (raw.startsWith(" ") || raw === "") { lines.push({ kind: "same", text: body, old: old++, now: now++ }); oldLeft--; nowLeft--; }
      else { at--; break; }
    }
    if (rows[at + 1]?.startsWith("\\")) { at++; if (lines.length) lines[lines.length - 1].noEol = true; }
    current.hunks.push({ title: head[5], lines: markParts(lines) });
  }
  return files;
}

export function countChanges(files: DiffFile[]): { added: number; removed: number } {
  const all = files.flatMap((file) => file.hunks.flatMap((hunk) => hunk.lines));
  return { added: all.filter((line) => line.kind === "add").length, removed: all.filter((line) => line.kind === "del").length };
}
