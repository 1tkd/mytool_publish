export interface Query { text: string; matchCase: boolean; word: boolean; regex: boolean }
export interface Match { from: number; to: number; groups: RegExpMatchArray | null }

/** 使えない正規表現は null。 */
export function pattern(query: Query): RegExp | null {
  if (!query.text) return null;
  const source = query.regex ? query.text : query.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // `\b` は日本語の文字の間に効かないので、英数字の続きだけを見る。
  const whole = query.word ? `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])` : source;
  // `u` では `\-` のような余分な `\` が誤りになる。ほかの道具で書いた式も通るように、付けずにもう 1 度試す。
  for (const unicode of query.word ? ["u"] : ["u", ""]) {
    try { return new RegExp(whole, `gm${unicode}${query.matchCase ? "" : "i"}`); } catch { /* 次を試す */ }
  }
  return null;
}
export function findAll(text: string, regexp: RegExp, limit = Infinity): Match[] {
  const found: Match[] = [];
  regexp.lastIndex = 0;
  for (let match; found.length < limit && (match = regexp.exec(text));) {
    // 空に一致する式（`a*` など）は、進まずに回り続ける。
    if (!match[0]) { regexp.lastIndex += text.codePointAt(regexp.lastIndex)! > 0xffff ? 2 : 1; if (regexp.lastIndex > text.length) break; continue; }
    found.push({ from: match.index, to: match.index + match[0].length, groups: match });
  }
  return found;
}
/** 正規表現のときだけ `$1`・`$&`・`\n`・`\t` を読む。ふつうの置換では打ったままの文字を入れる。 */
export function replacement(query: Query, template: string, groups: RegExpMatchArray | null): string {
  if (!query.regex || !groups) return template;
  return template.replace(/\$(\$|&|\d{1,2})|\\([nt\\])/g, (all, group: string | undefined, escaped: string | undefined) =>
    escaped ? { n: "\n", t: "\t", "\\": "\\" }[escaped]! : group === "$" ? "$" : group === "&" ? groups[0] : Number(group) < groups.length ? groups[Number(group)] ?? "" : all);
}
/** 次（前）の一致の番号。端まで行ったら反対の端へ回る。 */
export function nextIndex(matches: { from: number; to: number }[], from: number, to: number, direction: 1 | -1): number {
  if (!matches.length) return -1;
  if (direction > 0) { const at = matches.findIndex((match) => match.from >= to); return at < 0 ? 0 : at; }
  const at = matches.filter((match) => match.to <= from).length - 1;
  return at < 0 ? matches.length - 1 : at;
}
