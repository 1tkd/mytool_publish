import { addLineAtEnd, all, astName, cutAll, freeName, indentAt, lineEnd, lineStart, oneLine, put, rename, splice, swap } from "./text.ts";
import type { Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

interface Card { ast: string; id: string; label: string; isColumn: boolean; column: number; level: number; assigned?: string; ticket?: string; priority?: string }
interface Property { key: string; range: Span }
const scalar = (value: string) => value === oneLine(value) && !/#\w+;|&(?:#\w+|\w+);|%%/.test(value) ? JSON.stringify(value) : null;
const properties = (code: string, range: Span): Property[] | null => {
  const out: Property[] = [];
  let at = range.start + 2;
  while (at < range.end - 1) {
    while (/[\s,]/.test(code[at] ?? "") && at < range.end - 1) at++;
    if (code[at] === "#") { at = Math.min(lineEnd(code, at), range.end - 1); continue; }
    if (at >= range.end - 1) break;
    const match = /^([A-Za-z_]\w*)[ \t]*:[ \t]*/.exec(code.slice(at, range.end - 1));
    if (!match) return null;
    at += match[0].length;
    const start = at;
    let quote = "", depth = 0;
    for (; at < range.end - 1; at++) {
      const char = code[at];
      if (quote) {
        if (char === "\\" && quote === '"') at++;
        else if (char === quote) { if (quote === "'" && code[at + 1] === "'") at++; else quote = ""; }
      } else if (char === '"' || char === "'") quote = char;
      else if (char === "[" || char === "{") depth++;
      else if (char === "]" || char === "}") depth--;
      else if (!depth && (char === "," || char === "\n" || char === "\r" || char === "#" && /\s/.test(code[at - 1]))) break;
    }
    if (quote || depth) return null;
    const raw = code.slice(start, at);
    if (/^[>|]/.test(raw.trim())) return null;
    out.push({ key: match[1], range: { start, end: at - raw.length + raw.trimEnd().length } });
    if (code[at] === "#") at = Math.min(lineEnd(code, at), range.end - 1);
  }
  return out;
};

export const kanban: Driver = {
  id: "kanban", label: "かんばん", words: /^kanban\b/,
  template: "kanban\n  todo[これから]\n    plan[計画を立てる]@{ assigned: '担当者', priority: 'High' }\n  doing[作業中]\n    work[試作品を作る]\n  done[完了]",
  read(reading) {
    const { code, ast, model } = reading;
    const nodes = all(ast, "Item"), data: Card[] = model.items;
    const columns = data.filter((item) => item.isColumn);
    const nodeOf = (item: Card) => nodes.find((node) => node.id === item.ast)!;
    const dataOf = (node: Ast) => data.find((item) => item.ast === node.id) ?? columns.find((item) => item.id === (node.nodeId ?? node.text) && item.level === node.indent);
    const columnOf = (node: Ast) => dataOf(node)?.column;
    const own = (column: Card) => nodes.filter((node) => columnOf(node) === column.column);
    const parts = (node: Ast): Span[] => [node.range, ...node.decorations.map((decoration: { range: Span }) => decoration.range)];
    const span = (node: Ast): Span => ({ start: node.range.start, end: parts(node).at(-1)!.end });
    const sameIdBefore = (name: string, before: number, except?: Ast) => nodes.filter((node) => node !== except && node.range.start < before && (node.nodeId ?? node.text).trim() === name).length;
    const selected = (name: string, previous = 0) => `n:${astName(name)}${previous ? `@${previous + 1}` : ""}`;
    const setData = (node: Ast, key: string, value: string): Result => {
      const text = scalar(value);
      if (text === null) return null;
      if (!node.data) return { code: put(code, { start: node.range.end, end: node.range.end }, `@{ ${key}: ${text} }`) };
      const found = properties(code, node.data.range);
      if (!found) return null;
      const property = found.find((property) => property.key === key);
      if (property) return { code: put(code, property.range, text) };
      const inner = code.slice(node.data.range.start + 2, node.data.range.end - 1), multiline = /[\r\n]/.test(inner);
      const end = node.data.range.end - 1 - (inner.length - inner.trimEnd().length);
      const indent = multiline ? /^[ \t]*/.exec(inner.split(/\r?\n/).find((line: string) => line.trim()) ?? "")![0] : "";
      return { code: put(code, { start: end, end }, `${found.length ? multiline ? code.includes("\r\n") ? "\r\n" : "\n" : ", " : " "}${indent}${key}: ${text}`) };
    };
    const addCard = (column = columns.at(-1)): Result => {
      if (!column) return { code: addLineAtEnd(code, "column[新しい列]\n  card[新しいカード]"), select: "n:card", write: true };
      const name = freeName(data.map((item) => item.id), "card"), last = own(column).at(-1)!;
      const at = lineEnd(code, span(last).end), indent = indentAt(code, nodeOf(column).range.start) + "  ";
      return { code: put(code, { start: at, end: at }, `\n${indent}${name}[新しいカード]`), select: selected(name), write: true };
    };
    const items: Item[] = [];
    for (const item of data) {
      const node = nodeOf(item);
      if (!node) continue;
      const fields: Field[] = [
        { id: "label", label: "名前", type: "text", value: item.label, set(value) {
          if (!value || scalar(value) === null) return null;
          const display = item.isColumn ? own(item).filter((other) => other.indent === item.level).at(-1)! : node;
          const property = display.data && properties(code, display.data.range)?.find((property) => property.key === "label");
          if (property || value.includes('"')) return setData(display, "label", value);
          const end = display.data?.range.start ?? display.range.end;
          const raw = code.slice(display.range.start, end), id = display.nodeId;
          if (id === undefined) return setData(display, "label", value);
          const symbol = reading.symbols.find((symbol) => symbol.range.start >= display.range.start && symbol.range.end <= end && ["node", "column"].includes(symbol.kind));
          if (!symbol) return setData(display, "label", value);
          const suffix = code.slice(symbol.range.end, end), gap = /^[ \t]*/.exec(suffix)![0].length;
          if (suffix.trim() && !/^\s*\[/.test(suffix)) return setData(display, "label", value);
          const from = suffix.trim() ? symbol.range.end + gap : symbol.range.end;
          return { code: put(code, { start: from, end: Math.max(from, end - raw.length + raw.trimEnd().length) }, `["${value}"]`) };
        } },
        { id: "id", label: "識別名", type: "text", value: item.id, set(value) {
          if (!value || value !== oneLine(value) || /[()[\]{}@\r\n]/.test(value) || /%%|#\w+;/.test(value) || value !== item.id && data.some((other) => other.id === value)) return null;
          const previous = nodes.filter((other) => other.range.start < node.range.start && (other.nodeId ?? other.text).trim() === item.id).length;
          if (node.nodeId === undefined) return { code: put(code, { start: node.range.start, end: node.range.start }, value), select: selected(value) };
          return { code: rename(reading, [item.isColumn ? "column" : "node"], item.id, () => value), select: selected(value, previous) };
        } },
      ];
      if (!item.isColumn) {
        for (const [key, label] of [["assigned", "担当者"], ["ticket", "チケット"]] as const) fields.push({ id: key, label, type: "text", value: item[key] ?? "", set: (value) => setData(node, key, value) });
        const priorities: Choice[] = [["", "なし"], ["Very High", "最優先"], ["High", "高い"], ["Medium", "通常"], ["Low", "低い"], ["Very Low", "ごく低い"]].map(([value, label]) => ({ value, label }));
        const priority = item.priority ?? "";
        if (!priorities.some((choice) => choice.value === priority)) priorities.unshift({ value: priority, label: priority });
        fields.push({ id: "priority", label: "優先度", type: "select", choices: priorities, value: priority, set: (value) => priorities.some((choice) => choice.value === value) ? setData(node, "priority", value) : null });
        fields.push({ id: "column", label: "列", type: "select", value: columns[item.column]?.ast ?? "", choices: columns.map((column) => ({ value: column.ast, label: column.label })), set(value) {
          const column = columns.find((column) => column.ast === value);
          if (!column) return null;
          if (column.column === item.column) return { code };
          const last = own(column).at(-1)!;
          const start = lineStart(code, node.range.start), end = lineEnd(code, span(node).end), destination = lineEnd(code, span(last).end);
          const body = code.slice(start, end), oldIndent = indentAt(code, node.range.start), newIndent = indentAt(code, nodeOf(column).range.start) + "  ";
          const moved = body.split("\n").map((line) => line.startsWith(oldIndent) ? newIndent + line.slice(oldIndent.length) : line).join("\n");
          return { code: splice(code, [{ start, end: end < code.length ? end + 1 : end, text: "" }, { start: destination, end: destination, text: `\n${moved}` }]), select: selected(item.id, sameIdBefore(item.id, destination, node)) };
        } });
      }
      const siblings = data.filter((other) => other.isColumn === item.isColumn && (item.isColumn || other.column === item.column)), index = siblings.indexOf(item);
      const groupSpan = (other: Card): Span => { const children = own(other); return { start: children[0].range.start, end: span(children.at(-1)!).end }; };
      const contiguous = (other: Card) => { const children = own(other), first = children[0].range.start, last = children.at(-1)!.range.end; return nodes.filter((node) => first <= node.range.start && node.range.start <= last).every((node) => columnOf(node) === other.column); };
      const move = (other: Card): Result => item.isColumn ? contiguous(item) && contiguous(other) ? { code: swap(code, groupSpan(item), groupSpan(other)) } : null : { code: swap(code, span(node), span(nodeOf(other))), select: selected(item.id, sameIdBefore(item.id, nodeOf(other).range.start, node) + (nodeOf(other).range.start > node.range.start && other.id === item.id ? 1 : 0)) };
      items.push({
        id: item.ast, kind: item.isColumn ? "列" : "カード", label: item.label, shape: "box", parent: item.isColumn ? undefined : columns[item.column]?.ast, main: "label", fields,
        adds: [{ id: "card", label: "カード", run: () => addCard(item.isColumn ? item : columns[item.column]) }],
        remove: () => ({ code: cutAll(code, (item.isColumn ? own(item) : [node]).flatMap(parts)) }),
        ...(index ? { up: () => move(siblings[index - 1]) } : {}),
        ...(index + 1 < siblings.length ? { down: () => move(siblings[index + 1]) } : {}),
      });
    }
    return { items, fields: [], adds: [
      { id: "column", label: "列", run: () => { const name = freeName(data.map((item) => item.id), "column"), indent = columns[0] ? indentAt(code, nodeOf(columns[0]).range.start) : "  "; return { code: addLineAtEnd(code, `${name}[新しい列]`, indent), select: selected(name), write: true }; } },
      { id: "card", label: "カード", run: () => addCard() },
    ] };
  },
};
