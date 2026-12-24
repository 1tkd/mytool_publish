import { matches } from "./diff.ts";

/** どちらが変えたか。`both` は同じ変え方をした所、`conflict` は違う変え方をした所。 */
export type MergeKind = "same" | "mine" | "theirs" | "both" | "conflict";
export interface MergeChunk { kind: MergeKind; before: string[]; mine: string[]; theirs: string[] }
export type MergeChoice = "mine" | "theirs" | "mine+theirs" | "before";

/** 終わりの改行は行に数えず、別に合わせる（`mergedEnd`）。 */
export const mergeLines = (text: string): string[] => text ? text.replace(/\n$/, "").split("\n") : [];
export const joinLines = (lines: readonly string[]): string => lines.map((line) => `${line}\n`).join("");
/** 終わりの改行。片方だけが変えていれば、変えた方に合わせる。 */
export function mergedEnd(before: string, mine: string, theirs: string): boolean {
  const [a, b, c] = [before, mine, theirs].map((text) => text.endsWith("\n"));
  return a === b ? c : b;
}

const equal = (a: string[], b: string[]) => a.length === b.length && a.every((line, index) => line === b[index]);
function kindOf(before: string[], mine: string[], theirs: string[]): MergeKind {
  if (equal(before, mine)) return equal(before, theirs) ? "same" : "theirs";
  if (equal(before, theirs)) return "mine";
  return equal(mine, theirs) ? "both" : "conflict";
}

/** 元の版・自分の版・ほかの版を行で合わせる（diff3 の方法）。3 つとも同じ行で区切り、間を 1 かたまりにする。 */
export function merge3(before: string[], mine: string[], theirs: string[]): MergeChunk[] {
  const toMine = new Map(matches(before, mine)), toTheirs = new Map(matches(before, theirs));
  const chunks: MergeChunk[] = [];
  let i = 0, a = 0, b = 0;
  const add = (endI: number, endA: number, endB: number) => {
    if (endI === i && endA === a && endB === b) return;
    const chunk = { before: before.slice(i, endI), mine: mine.slice(a, endA), theirs: theirs.slice(b, endB) }, kind = kindOf(chunk.before, chunk.mine, chunk.theirs), last = chunks.at(-1);
    if (last && last.kind === "same" && kind === "same") { last.before.push(...chunk.before); last.mine.push(...chunk.mine); last.theirs.push(...chunk.theirs); }
    else chunks.push({ kind, ...chunk });
    i = endI; a = endA; b = endB;
  };
  for (let at = 0; at < before.length; at++) {
    const x = toMine.get(at), y = toTheirs.get(at);
    if (x === undefined || y === undefined) continue;
    add(at, x, y);
    add(at + 1, x + 1, y + 1);
  }
  add(before.length, mine.length, theirs.length);
  return chunks;
}

export function chosenLines(chunk: MergeChunk, choice: MergeChoice): string[] {
  return choice === "mine+theirs" ? [...chunk.mine, ...chunk.theirs] : chunk[choice];
}
/** 決めなくてよい所は変えた方を入れる。重なった所は自分の版を置いておき、選んでもらう。 */
export const firstChoice = (kind: MergeKind): MergeChoice => kind === "theirs" ? "theirs" : "mine";
/** その所で選べる物。 */
export const choicesOf = (kind: MergeKind): MergeChoice[] => kind === "conflict" ? ["mine", "theirs", "mine+theirs", "before"] : kind === "mine" ? ["mine", "before"] : kind === "theirs" ? ["theirs", "before"] : [];
