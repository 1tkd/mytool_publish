import { addLineAfter, addLineAtEnd, all, astName, cut, freeName, indentAt, lineStart, put, rename, swap, textOf } from "./text.ts";
import type { Driver, Span } from "./types.ts";

type Notation = "ir" | "ebnf" | "abnf" | "peg";
const commentPattern = (notation: Notation) => "%%[^\\n]*" + (notation === "ir" || notation === "ebnf" ? "|/\\*[\\s\\S]*?\\*/" : "") + (notation === "ebnf" ? "|\\(\\*[\\s\\S]*?\\*\\)" : notation === "peg" ? "|#[^\\n]*" : notation === "abnf" ? "|;[^\\n]+" : "");
const comments = (text: string, notation: Notation) => [...text.matchAll(new RegExp(`"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|${commentPattern(notation)}`, "g"))].filter((match) => !/^["']/.test(match[0])).map((match) => match[0]);
// 画面に戻す前に、右辺だけで規則やコメントを飲み込まないことを確かめる。
function definition(value: string, notation: Notation): boolean {
  if (!value.trim() || /%%|[\u0000-\u0008\u000b-\u001f]/.test(value)) return false;
  const tokens: string[] = [];
  let at = 0;
  while (at < value.length) {
    const rest = value.slice(at), blank = /^\s+/.exec(rest);
    if (blank) { at += blank[0].length; continue; }
    const comment = new RegExp(`^(?:${commentPattern(notation)})`).exec(rest);
    if (comment) { at += comment[0].length; continue; }
    const token = /^(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|%[xXdDbB][0-9a-fA-F]+(?:[-.][0-9a-fA-F]+)*|[A-Za-z_][\w-]*|\d*\*\d*|\d+|\?[^?;]+\?|[()[\]{},|?+*/!&.\-])/.exec(rest);
    if (!token) return false;
    tokens.push(token[0]); at += token[0].length;
  }
  let index = 0, depth = 0;
  const take = (text: string) => tokens[index] === text ? (index++, true) : false;
  const identifier = (text = "") => notation === "abnf" ? /^[A-Za-z][A-Za-z0-9-]*$/.test(text) : /^[A-Za-z_][\w-]*$/.test(text);
  const literal = (text = "") => /^(["'])[\s\S]*\1$/.test(text) && (notation !== "abnf" || text[0] === '"' && !/[\r\n]/.test(text));
  const atom = (): boolean => {
    if (++depth > 100) return false;
    const result = primary(); depth--; return result;
  };
  const primary = (): boolean => {
    const text = tokens[index];
    if (notation === "ir") {
      index++;
      if (!take("(")) return false;
      if (["terminal", "nonterminal", "special"].includes(text)) { const yes = literal(tokens[index]); if (yes) index++; return yes && take(")"); }
      if (!["optional", "zeroOrMore", "oneOrMore", "sequence", "choice"].includes(text) || !atom()) return false;
      if (["sequence", "choice"].includes(text)) while (take(",")) if (!atom()) return false;
      return take(")");
    }
    if (notation === "peg" && (take("!") || take("&"))) return atom();
    if (notation === "abnf" && /^(?:\d*\*\d*|\d+)$/.test(text ?? "")) { index++; return atom(); }
    if (take("(")) { if (!expression() || !take(")")) return false; }
    else if (notation !== "peg" && take("[")) { if (!expression() || !take("]")) return false; }
    else if (notation === "ebnf" && take("{")) { if (!expression() || !take("}")) return false; }
    else if (literal(text) || identifier(text) && !/^title|^railroad(?:-|$)/.test(text) && !["accTitle", "accDescr"].includes(text) || notation === "peg" && text === "." || notation === "abnf" && /^%[xXdDbB]/.test(text ?? "") || notation === "ebnf" && /^\?[^?]+\?$/.test(text ?? "")) index++;
    else return false;
    if (notation === "ebnf" || notation === "peg") while (["?", "*", "+"].includes(tokens[index])) index++;
    return true;
  };
  const sequence = (): boolean => {
    if (!atom()) return false;
    while (index < tokens.length && !["|", "/", ")", "]", "}"].includes(tokens[index])) {
      if (notation === "ebnf" && (take(",") || take("-"))) { if (!atom()) return false; }
      else if (!atom()) return false;
    }
    return true;
  };
  const expression = (): boolean => {
    if (!sequence()) return false;
    while (take(notation === "ebnf" ? "|" : "/")) if (!sequence()) return false;
    return true;
  };
  return (notation === "ir" ? atom() : expression()) && index === tokens.length;
}

export const railroad: Driver = {
  id: "railroad", label: "構文図", words: /^railroad(?:-(?:ebnf|abnf|peg))?(?:-beta)?\b/, template: 'railroad-ebnf-beta\n  title "数の書き方"\n  digit = "0" | "1" ;\n  number = digit+ ;',
  read(reading) {
    const { code, ast, model } = reading;
    const header = all(ast, "Header")[0], title = all(ast, "Title").at(-1), rules = all(ast, "Rule");
    if (!header) return null;
    const word = textOf(code, header.range).trim(), notation: Notation = word.includes("-ebnf") ? "ebnf" : word.includes("-abnf") ? "abnf" : word.includes("-peg") ? "peg" : "ir";
    const name = (value: string) => (notation === "abnf" ? /^[A-Za-z][A-Za-z0-9-]*$/ : /^[A-Za-z_][\w-]*$/).test(value) && !/^title|^railroad(?:-|$)/.test(value) && !["accTitle", "accDescr", ...(notation === "ir" ? ["terminal", "nonterminal", "sequence", "choice", "optional", "zeroOrMore", "oneOrMore", "special"] : [])].includes(value);
    const id = (value: string, before = Infinity) => { const n = rules.filter((rule) => rule.name === value && rule.range.start < before).length; return `rule:${astName(value)}${n ? `@${n + 1}` : ""}`; };
    return { items: rules.map((rule, index) => {
      const body = code.slice(rule.nameRange.end, rule.range.end), start = new RegExp(`^\\s*(?:::?=|=|<-)\\s*(?:(?:${commentPattern(notation)})\\s*)*`).exec(body), end = /\s*;\s*$/.exec(body);
      const span: Span | undefined = start && end && end.index >= start[0].length ? { start: rule.nameRange.end + start[0].length, end: rule.nameRange.end + end.index } : undefined;
      const move = (offset: number) => {
        const other = rules[index + offset];
        if (textOf(code, rule.range) === textOf(code, other.range)) return null;
        const reordered = [...rules]; [reordered[index], reordered[index + offset]] = [other, rule];
        const n = reordered.slice(0, index + offset).filter((node) => node.name === rule.name).length;
        return { code: swap(code, rule.range, other.range), select: `rule:${astName(rule.name)}${n ? `@${n + 1}` : ""}` };
      };
      return { id: rule.id, kind: "規則", label: rule.name, shape: "box" as const, main: "name", fields: [
        { id: "name", label: "規則名", type: "text" as const, value: rule.name, set(value: string) {
          if (!name(value) || value !== rule.name && rules.some((other) => other.name === value)) return null;
          // IR の参照は文字列なので、引用符が含まれる範囲は引用符を保つ。
          return { code: rename(reading, ["rule"], rule.name, (span) => /^["']/.test(textOf(code, span)) ? JSON.stringify(value) : value), select: id(value, rule.range.start) };
        } }, ...(span ? [{ id: "definition", label: "定義", type: "lines" as const, value: textOf(code, span), set(value: string) {
          if (value === textOf(code, span)) return { code };
          if (!definition(value, notation)) return null;
          const kept = comments(textOf(code, span), notation), indent = indentAt(code, rule.range.start);
          return { code: put(code, span, kept.length ? `${kept.join(`\n${indent}`)}\n${indent}${value}` : value) };
        } }] : [])], remove: () => {
          const kept = comments(textOf(code, rule.range), notation);
          return { code: kept.length ? put(code, rule.range, kept.join(`\n${indentAt(code, rule.range.start)}`)) : code.slice(lineStart(code, rule.range.start), rule.range.start).trim() ? put(code, rule.range, "") : cut(code, rule.range) };
        },
        ...(index ? { up: () => move(-1) } : {}),
        ...(index + 1 < rules.length ? { down: () => move(1) } : {}),
      };
    }), fields: [{ id: "title", label: "題", type: "text", value: model.title ?? "", set(value) {
      if (/[\r\n]|%%/.test(value) || value !== value.trim().replace(/\s+/g, " ")) return null;
      const text = notation === "abnf" ? `"${value}"` : JSON.stringify(value);
      return { code: title ? put(code, title.range, `title ${text}`) : addLineAfter(code, header.range.end, `title ${text}`, "  ") };
    } }], adds: [{ id: "rule", label: "規則", run() {
      const name = freeName(rules.map((rule) => rule.name), "rule");
      return { code: addLineAtEnd(code, `${name} ${notation === "peg" ? "<-" : "="} ${notation === "ir" ? 'terminal("文字")' : '"文字"'} ;`), select: id(name), write: true };
    } }] };
  },
};
