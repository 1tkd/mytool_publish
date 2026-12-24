import { addLineAfter, all, freeName, indentAt, lineEnd, lineStart, put, splice, textOf, walk } from "./text.ts";
import type { Add, Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

interface Value { ast: string; path: string; range: Span; type: string; value?: string | boolean; text?: string; name?: string; target?: string; members?: Member[]; items?: Value[] }
interface Member { key: string; keyRange: Span; value: Value }
interface Entry { value: Value; parent?: Value; member?: Member; node: Ast; index: number; depth: number; hidden: boolean; expanded: boolean }
const kinds: Choice[] = [["string", "文字"], ["number", "数値"], ["boolean", "真偽"], ["null", "空"], ["object", "項目の組"], ["array", "配列"]].map(([value, label]) => ({ value, label }));
const defaults: Record<string, string> = { string: '"値"', number: "0", boolean: "false", null: "null", object: "{}", array: "[]" };
const directions: Choice[] = [["LR", "左から右"], ["RL", "右から左"], ["TB", "上から下"], ["BT", "下から上"]].map(([value, label]) => ({ value, label }));
const keyPath = (parent: string, key: string): string => {
  const base = parent === "$" ? "" : parent;
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) && !(base === "" && key === "$") ? `${base}${base && "."}${key}` : `${base}[${JSON.stringify(key)}]`;
};
const children = (value: Value) => value.members?.map((member) => member.value) ?? value.items ?? [];
const scalarText = (value: Value) => value.type === "string" ? String(value.value) : value.type === "number" ? value.text! : value.type === "boolean" ? String(value.value) : value.type === "alias" ? `参照 ${value.name}` : value.type === "null" ? "空" : value.type === "array" ? "配列" : "項目の組";

/** パスの引用符内の空白やカンマは、文の区切りにはならない。 */
function pathToken(text: string, at: number): { end: number; path: string } | null {
  let end = at, depth = 0, quote = false;
  for (; end < text.length; end++) {
    const char = text[end];
    if (quote) { if (char === "\\") end++; else if (char === '"') quote = false; }
    else if (char === '"') quote = true;
    else if (char === "[") depth++;
    else if (char === "]") depth--;
    else if (!depth && /[\s,@]/.test(char)) break;
  }
  const raw = text.slice(at, end);
  let path = "$", cursor = 0;
  if (raw === "$" || raw.startsWith("$.") || raw.startsWith("$[")) cursor = 1;
  while (cursor < raw.length) {
    if (raw[cursor] === ".") cursor++;
    if (raw[cursor] === "[") {
      const token = /^\[("(?:[^"\\]|\\.)*"|\d+)\]/.exec(raw.slice(cursor));
      if (!token) return null;
      path = token[1].startsWith('"') ? keyPath(path, JSON.parse(token[1])) : `${path}[${token[1]}]`;
      cursor += token[0].length;
    } else {
      const token = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(raw.slice(cursor));
      if (!token) return null;
      path = keyPath(path, token[0]); cursor += token[0].length;
    }
  }
  return raw ? { end, path } : null;
}

export const json: Driver = {
  id: "json", label: "JSON／YAML", words: /^(?:json|yaml)(?:-beta)?\b/, template: 'json\n{\n  "名前": "旅行",\n  "人数": 3,\n  "持ち物": ["切符", "地図"],\n  "予約": true\n}',
  read({ code, ast, model }) {
    const root: Value | undefined = model.root, header = all(ast, "Header")[0];
    if (!root || !header) return null;
    const yaml = /^yaml/.test(textOf(code, header.range)), nodes = new Map<string, Ast>();
    walk(ast, (node) => nodes.set(node.id, node));
    const entries: Entry[] = [], folded: string[] = model.folded ?? [], expanded: string[] = model.expanded ?? [];
    const preamble = code.slice(0, ast.range.start), collapseDepth = Number(/\bcollapseDepth:\s*(\d+)/.exec(preamble)?.[1] ?? Infinity);
    const visit = (value: Value, parent?: Value, member?: Member, index = 0, depth = 0, hidden = false, open = false) => {
      const ownOpen = open || expanded.includes(value.ast), collapsed = !!parent && children(value).length > 0 && (folded.includes(value.ast) || !ownOpen && depth >= collapseDepth);
      entries.push({ value, parent, member, node: nodes.get(value.ast)!, index, depth, hidden, expanded: ownOpen });
      if (value.members) value.members.forEach((child, at) => visit(child.value, value, child, at, depth + 1, hidden || collapsed, ownOpen));
      else value.items?.forEach((child, at) => visit(child, value, undefined, at, depth + 1, hidden || collapsed, ownOpen));
    };
    visit(root);
    const byId = new Map(entries.map((entry) => [entry.value.ast, entry]));
    const flow = (value: Value) => !yaml || /^[\[{]/.test(textOf(code, value.range));
    const entrySpan = (entry: Entry): Span => entry.member ? nodes.get(`key:${entry.value.ast}`)!.range : entry.value.range;
    const commentSpans: Span[] = [];
    if (yaml) {
      const strings = entries.filter((entry) => entry.value.type === "string").map((entry) => entry.value.range);
      for (let start = lineStart(code, root.range.start); start < code.length;) {
        const end = lineEnd(code, start);
        let quote = "";
        for (let at = start; at < end; at++) {
          const char = code[at];
          if (quote) { if (char === "\\" && quote === '"') at++; else if (char === quote) { if (quote === "'" && code[at + 1] === "'") at++; else quote = ""; } }
          else if (char === '"' || char === "'") quote = char;
          else if (char === "#" && (at === start || /\s/.test(code[at - 1])) && !strings.some((span) => span.start <= at && at < span.end)) { commentSpans.push({ start: at, end }); break; }
        }
        start = end + 1;
      }
    }
    const retained = (span: Span) => commentSpans.filter((comment) => comment.start >= span.start && comment.end <= span.end).map((comment) => `${indentAt(code, comment.start)}${textOf(code, comment)}`).join("\n");
    const refs = (oldPath: string, newPath: string): { start: number; end: number; text: string }[] => {
      const changes: { start: number; end: number; text: string }[] = [];
      for (const statement of all(ast, "Class", "Style", "Fold")) {
        const text = textOf(code, statement.range), start = /^(?:class|style)\s+/.exec(text)?.[0].length ?? 0;
        let cursor = start;
        do {
          const token = pathToken(text, cursor);
          if (!token) break;
          if (token.path === oldPath || token.path.startsWith(`${oldPath}.`) || token.path.startsWith(`${oldPath}[`)) changes.push({ start: statement.range.start + cursor, end: statement.range.start + token.end, text: newPath + token.path.slice(oldPath.length) });
          cursor = token.end;
          if (text[cursor] !== ",") break;
          cursor++; while (/\s/.test(text[cursor] ?? "") && cursor < text.length) cursor++;
        } while (statement.type === "Class");
      }
      return changes;
    };
    const foldedField = (entry: Entry): Field => ({ id: "folded", label: "折りたたむ", type: "check", value: folded.includes(entry.value.ast) || !entry.expanded && entry.depth >= collapseDepth ? "true" : "", set(value) {
      const statement = [...all(ast, "Fold")].reverse().find((node) => node.path === entry.value.path);
      const text = `${entry.value.path}@{ view: ${value ? "collapsed" : "expanded"} }`;
      return { code: statement ? put(code, statement.range, text) : addLineAfter(code, header.range.end, text, "") };
    } });
    const add = (container: Value, type: string, after?: number): Result => {
      if (container.type !== "object" && container.type !== "array") return null;
      const name = freeName(container.members?.map((member) => member.key) ?? [], "項目"), text = `${container.members ? `${JSON.stringify(name)}: ` : ""}${defaults[type]}`;
      const list = children(container), last = after === undefined ? list.at(-1) : list[after], at = last?.range.end ?? container.range.start + 1;
      const select = container.members ? keyPath(container.ast, name) : `${container.ast}[${after === undefined ? list.length : after + 1}]`;
      if (flow(container)) {
        return { code: put(code, { start: at, end: at }, `${last ? ", " : ""}${text}`), select, write: type === "string" };
      }
      const first = byId.get(list[0].ast)!, lastEntry = byId.get(last!.ast)!, end = lineEnd(code, entrySpan(lastEntry).end);
      const firstSpan = entrySpan(first), prefix = code.slice(lineStart(code, firstSpan.start), firstSpan.start);
      let indent: string;
      if (container.members) indent = " ".repeat(firstSpan.start - lineStart(code, firstSpan.start));
      else if (/^[ \t]*-\s*$/.test(prefix)) indent = `${indentAt(code, firstSpan.start)}- `;
      else if (/^[ \t]*$/.test(prefix) && code[firstSpan.start] === "-") indent = prefix + "- ";
      else return null;
      return { code: put(code, { start: end, end }, `\n${indent}${text}`), select, write: type === "string" };
    };
    const adds = (container: Value): Add[] => kinds.map((kind) => ({ id: kind.value, label: kind.label, run: () => add(container, kind.value) }));
    const remove = (entry: Entry): Result => {
      const parent = entry.parent!;
      if (entries.some((other) => other.value.type === "alias" && entries.some((inside) => inside.value.range.start >= entrySpan(entry).start && inside.value.range.end <= entrySpan(entry).end && inside.value.ast === other.value.target) && (other.value.range.start < entrySpan(entry).start || other.value.range.end > entrySpan(entry).end))) return null;
      const list = children(parent), span = entrySpan(entry), comments = retained(span);
      if (flow(parent)) {
        const next = list[entry.index + 1], previous = list[entry.index - 1];
        const before = previous ? previous.range.end : parent.range.start + 1, after = next ? entrySpan(byId.get(next.ast)!).start : parent.range.end - 1;
        const following = code.slice(span.end, after).indexOf(","), preceding = code.slice(before, span.start).lastIndexOf(",");
        return { code: splice(code, [{ ...span, text: comments }, ...(following >= 0 ? [{ start: span.end + following, end: span.end + following + 1, text: "" }] : preceding >= 0 ? [{ start: before + preceding, end: before + preceding + 1, text: "" }] : [])]) };
      }
      if (list.length === 1) {
        const text = parent.members ? "{}" : "[]";
        return { code: put(code, parent.range, text + (comments ? `\n${comments}` : "")) };
      }
      let start = span.start;
      if (parent.items) {
        const prefix = code.slice(lineStart(code, span.start), span.start), dash = /^[ \t]*-\s*/.exec(prefix);
        if (!dash || dash[0].length !== prefix.length) return null;
        start = lineStart(code, span.start);
      } else if (!code.slice(lineStart(code, start), start).trim()) start = lineStart(code, start);
      let end = span.end;
      if (!code.slice(end, lineEnd(code, end)).trim()) end = Math.min(code.length, lineEnd(code, end) + 1);
      return { code: put(code, { start, end }, comments ? `${comments}\n` : "") };
    };
    const items = entries.map((entry): Item => {
      const { value, parent, member } = entry, count = children(value).length, fields: Field[] = [];
      if (member) fields.push({ id: "key", label: "名前", type: "text", value: member.key, set(text) {
        if (text === member.key) return { code };
        if (parent!.members!.some((other) => other !== member && other.key === text)) return null;
        const newPath = keyPath(parent!.path, text), select = keyPath(parent!.ast, text);
        const first = value.ast === value.path;
        return { code: splice(code, [{ ...member.keyRange, text: JSON.stringify(text) }, ...(first ? refs(value.path, newPath) : [])]), select };
      } });
      if (!count) fields.push({ id: "type", label: "型", type: "select", value: value.type, choices: value.type === "alias" ? [{ value: "alias", label: "参照" }, ...kinds] : kinds, set(type) {
        if (type === value.type) return { code };
        if (!defaults[type]) return null;
        return { code: put(code, value.range, `${value.range.start === value.range.end && yaml ? " " : ""}${defaults[type]}`) };
      } });
      if (value.type === "string") fields.push({ id: "value", label: "値", type: "lines", value: String(value.value), set: (text) => ({ code: put(code, value.range, JSON.stringify(text)) }) });
      if (value.type === "number") fields.push({ id: "value", label: "値", type: "number", value: value.text!, set: (text) => /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text) && Number.isFinite(Number(text)) ? { code: put(code, value.range, text) } : text === value.text ? { code } : null });
      if (value.type === "boolean") fields.push({ id: "value", label: "値", type: "check", value: value.value ? "true" : "", set: (text) => ({ code: put(code, value.range, text ? "true" : "false") }) });
      const container = value.type === "object" || value.type === "array";
      if (container && parent && count && !entries.some((other) => other !== entry && other.value.path === value.path && other.value.range.start < value.range.start)) fields.push(foldedField(entry));
      const siblings = parent ? children(parent) : [], position = entry.index;
      const reorder = (other: number): Result => {
        const sibling = byId.get(siblings[other].ast)!;
        const a = entrySpan(entry), b = entrySpan(sibling);
        const [first, second] = a.start < b.start ? [a, b] : [b, a];
        const offset = (at: number) => {
          if (at >= first.start && at < first.end) return at + second.end - first.end;
          if (at >= second.start && at < second.end) return at + first.start - second.start;
          if (at >= first.end && at < second.start) return at + second.end - second.start - (first.end - first.start);
          return at;
        };
        if (entries.some((candidate) => { const target = byId.get(candidate.value.target ?? ""); return candidate.value.type === "alias" && target && offset(target.value.range.start) >= offset(candidate.value.range.start); })) return null;
        let select = value.ast;
        if (parent?.items) select = `${parent.ast}[${other}]`;
        else if (member && parent?.members) {
          const sequence = [...parent.members]; [sequence[position], sequence[other]] = [sequence[other], sequence[position]];
          const nth = sequence.slice(0, other).filter((candidate) => candidate.key === member.key).length + 1;
          select = keyPath(parent.ast, member.key) + (nth > 1 ? `@${nth}` : "");
        }
        return { code: splice(code, [{ ...a, text: textOf(code, b) }, { ...b, text: textOf(code, a) }]), select };
      };
      const main = fields.some((field) => field.id === "value") ? "value" : member ? "key" : undefined;
      return { id: value.ast, ...(entry.hidden ? { marks: [] } : {}), kind: "項目", label: member?.key ?? (parent ? scalarText(value) : "全体"), shape: "box", parent: parent?.ast, main, fields,
        adds: [...(container ? adds(value) : []), ...(parent ? [{ id: "sibling", label: "隣に足す", run: () => add(parent, "string", entry.index) }] : [])],
        ...(parent ? { remove: () => remove(entry) } : {}),
        ...(position > 0 ? { up: () => reorder(position - 1) } : {}), ...(position < siblings.length - 1 ? { down: () => reorder(position + 1) } : {}),
      };
    });
    const direction = all(ast, "Direction").at(-1);
    const titleMatch = /^title:[ \t]*(.*)\r?$/m.exec(preamble), titleStart = titleMatch?.index;
    return { items, adds: root.type === "object" || root.type === "array" ? adds(root) : [], fields: [
      { id: "direction", label: "向き", type: "select", choices: directions, value: model.direction ?? "LR", set: (value) => directions.some((choice) => choice.value === value) ? { code: direction ? put(code, direction.range, `direction ${value}`) : addLineAfter(code, header.range.end, `direction ${value}`, "") } : null },
      { id: "title", label: "題", type: "text", value: model.title ?? "", set(value) {
        if (/[\r\n]/.test(value)) return null;
        if (value === (model.title ?? "")) return { code };
        if (titleStart !== undefined && titleMatch) {
          if (/^[ \t]+\S/.test(preamble.slice(titleStart + titleMatch[0].length).replace(/^\r?\n/, ""))) return null;
          return { code: put(code, { start: titleStart, end: titleStart + titleMatch[0].length }, `title: ${JSON.stringify(value)}`) };
        }
        if (!value) return { code };
        if (/^---\r?\n/.test(preamble)) return { code: put(code, { start: preamble.indexOf("\n") + 1, end: preamble.indexOf("\n") + 1 }, `title: ${JSON.stringify(value)}\n`) };
        return { code: `---\ntitle: ${JSON.stringify(value)}\n---\n${code}` };
      } },
    ] };
  },
};
