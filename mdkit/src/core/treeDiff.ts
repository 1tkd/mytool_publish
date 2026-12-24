import { matches, words } from "./diff.ts";

/**
 * 整形した本文どうしの差。表示（HTML の木）と直接編集（エディタの木）で同じ比べ方をするため、木の種類を知らない形にしてある。
 */
export interface Token<T> { key: string; ref: T; /** コメント */ note?: boolean }
export interface Unit<T> {
  /** 同じ中身なら同じ文字 */
  key: string;
  type: string;
  text: string;
  ref: T;
  /** かたまりの中のかたまり（リスト・表・引用…）。段落は文字の並び 1 つを中に持つ。 */
  children?: Unit<T>[];
  /** 文字の並び */
  tokens?: Token<T>[];
}
export type WordOp<T> = { kind: "same" | "add"; token: Token<T> } | { kind: "del"; token: Token<T> };
export type Op<T> =
  | { kind: "same" | "add"; now: Unit<T> } | { kind: "del"; old: Unit<T> }
  | { kind: "into"; old: Unit<T>; now: Unit<T>; ops: Op<T>[] } | { kind: "words"; now: Unit<T>; ops: WordOp<T>[] };

/** 似ていると見なす、共通の文字の割合 */
const ALIKE = 0.3;
/** 組になる相手を先まで探す数 */
const AHEAD = 30;

/** 並びを見ない共通の割合。大きな表やリストでも手間が文字の数で済む。 */
export function alike(a: string, b: string): boolean {
  const count = new Map<string, number>();
  for (const word of words(a)) count.set(word, (count.get(word) ?? 0) + 1);
  let common = 0;
  for (const word of words(b)) {
    const left = count.get(word) ?? 0;
    if (left) { count.set(word, left - 1); common += word.trim().length; }
  }
  return common >= Math.max(a.trim().length, b.trim().length) * ALIKE;
}
const CELL = /^(td|th|table_cell|table_header)$/;
/** 図のかたまりの種類の名前。書き直した図は、似ていなくても「変えた図」として組にする。 */
export const DIAGRAM = "diagram";
function pairs<T>(old: Unit<T>, now: Unit<T>, inCell: boolean): boolean {
  if (old.tokens && now.tokens) return true;
  // セルは中身が総入れ替えでも同じ列の物。組にしないと列がずれ、中の段落も縦に積まれる。
  return old.type === now.type && !!old.children && !!now.children && (old.type === DIAGRAM || inCell || CELL.test(old.type) || alike(old.text, now.text));
}

function diffWords<T>(old: Unit<T>, now: Unit<T>): WordOp<T>[] {
  const a = old.tokens!;
  const b = now.tokens!;
  const found = alike(old.text, now.text) ? matches(a.map((token) => token.key), b.map((token) => token.key)) : [];
  const ops: WordOp<T>[] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...found, [a.length, b.length]]) {
    const added = b.slice(j, y);
    // 書き直したコメントは、新しい方だけで足りる。
    const removed = a.slice(i, x).filter((token) => !token.note || !added.some((other) => other.note));
    ops.push(...removed.map((token) => ({ kind: "del" as const, token })), ...added.map((token) => ({ kind: "add" as const, token })));
    if (y < b.length) ops.push({ kind: "same", token: b[y] });
    i = x + 1; j = y + 1;
  }
  return ops;
}

export function diffUnits<T>(a: Unit<T>[], b: Unit<T>[], inCell = false): Op<T>[] {
  const ops: Op<T>[] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...matches(a.map((unit) => unit.key), b.map((unit) => unit.key)), [a.length, b.length]]) {
    for (; i < x; i++) {
      const old = a[i];
      let at = j;
      while (at < Math.min(y, j + AHEAD) && !pairs(old, b[at], inCell)) at++;
      if (at >= Math.min(y, j + AHEAD)) { ops.push({ kind: "del", old }); continue; }
      for (; j < at; j++) ops.push({ kind: "add", now: b[j] });
      const now = b[j++];
      ops.push(old.tokens ? { kind: "words", now, ops: diffWords(old, now) } : { kind: "into", old, now, ops: diffUnits(old.children!, now.children!, CELL.test(old.type)) });
    }
    for (; j < y; j++) ops.push({ kind: "add", now: b[j] });
    if (y < b.length) { ops.push({ kind: "same", now: b[y] }); i++; j++; }
  }
  return ops;
}
