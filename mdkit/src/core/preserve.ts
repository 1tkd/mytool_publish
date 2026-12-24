import { isExtension } from "./tableExtension.ts";
import { parse as parseMarkdown, stringify, visitCells } from "./markdown.ts";

/** 直接編集はセルの改行を `<br>` に揃えて書く。綴り（`<br />`）だけの違いを、触った印と数えない。 */
function parse(text: string) {
  const tree = parseMarkdown(text);
  visitCells(tree, (node) => node.type === "html" && /^<br\s*\/?>$/i.test(node.value) ? { ...node, value: "<br>" } : node);
  return tree;
}

function blocks(text: string) {
  return parse(text).children.map((node) => {
    const start = node.position!.start.offset!;
    const end = node.position!.end.offset!;
    return { start, end, type: node.type, raw: text.slice(start, end), key: stringify({ type: "root", children: [node] }) };
  });
}

/** 一致する最上位ブロックの書き方を残す。区切りも、元で隣り合う一致ブロックの間だけ残す。 */
export function preserveUnchanged(original: string, edited: string): string {
  if (stringify(parse(original)) === stringify(parse(edited))) return original;
  const a = blocks(original);
  const b = blocks(edited);
  // LCS の行だけを持ち、対応の列はリンクで共有する。大きな文書で二次元の数表を持たないため。
  type Match = { i: number; j: number; next: Match | null };
  let lengths = new Uint32Array(b.length + 1);
  let heads: (Match | null)[] = Array(b.length + 1).fill(null);
  for (let i = a.length - 1; i >= 0; i--) {
    const row = new Uint32Array(b.length + 1);
    const nextHeads: (Match | null)[] = Array(b.length + 1).fill(null);
    for (let j = b.length - 1; j >= 0; j--) {
      if (a[i].key === b[j].key) {
        row[j] = lengths[j + 1] + 1;
        nextHeads[j] = { i, j, next: heads[j + 1] };
      } else if (lengths[j] >= row[j + 1]) {
        row[j] = lengths[j]; nextHeads[j] = heads[j];
      } else {
        row[j] = row[j + 1]; nextHeads[j] = nextHeads[j + 1];
      }
    }
    lengths = row; heads = nextHeads;
  }
  const matched = new Map<number, number>();
  for (let match = heads[0]; match; match = match.next) matched.set(match.j, match.i);
  let result = "";
  for (let j = 0; j < b.length; j++) {
    const i = matched.get(j);
    if (j === 0) {
      if (i === 0) result += original.slice(0, a[0].start);
    } else {
      const previous = matched.get(j - 1);
      result += i !== undefined && previous !== undefined && i === previous + 1
        ? original.slice(a[previous].end, a[i].start) : b[j - 1].type === "table" && isExtension(b[j].raw) ? "\n" : "\n\n";
    }
    result += i !== undefined ? a[i].raw : b[j].raw;
  }
  // 最後の空行も含めて元に合わせる。CRLF の文書をそのまま保存する試験でも同一になる。
  return result + (original.match(/(?:\r?\n)+$/)?.[0] ?? "");
}
