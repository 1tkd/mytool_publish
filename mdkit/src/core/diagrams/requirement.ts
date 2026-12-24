import { addLineAtEnd, all, astName, cutAll, freeName, indentAt, put, rename, splice, swap, textOf } from "./text.ts";
import type { Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

const kinds: Choice[] = [["requirement", "要件"], ["functionalRequirement", "機能要件"], ["interfaceRequirement", "接続要件"], ["performanceRequirement", "性能要件"], ["physicalRequirement", "物理要件"], ["designConstraint", "設計上の制約"]].map(([value, label]) => ({ value, label }));
const links: Choice[] = [["satisfies", "満たす"], ["contains", "含む"], ["copies", "写す"], ["derives", "導く"], ["verifies", "確認する"], ["refines", "詳しくする"], ["traces", "関連づける"]].map(([value, label]) => ({ value, label }));
const directions: Choice[] = [["TB", "上から下"], ["BT", "下から上"], ["LR", "左から右"], ["RL", "右から左"]].map(([value, label]) => ({ value, label }));
const risks: Choice[] = [["", "未指定"], ["Low", "低い"], ["Medium", "中程度"], ["High", "高い"]].map(([value, label]) => ({ value, label }));
const methods: Choice[] = [["", "未指定"], ["Analysis", "分析"], ["Inspection", "点検"], ["Test", "試験"], ["Demonstration", "実演"]].map(([value, label]) => ({ value, label }));
const escape = (value: string): string => value.replace(/[&#"<>]/g, (char) => char === '"' ? "#quot;" : `#${char.charCodeAt(0)};`);
const unescape = (value: string): string => value.replace(/&(?:quot|amp|lt|gt|apos|nbsp|#\d+);/g, (entity) => ({ "&quot;": '"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&apos;": "'", "&nbsp;": " " })[entity] ?? String.fromCodePoint(Number(entity.slice(2, -1))));
const rawName = (value: string): string => escape(value).replace(/#(quot|\d+);/g, "&$1;").replace(/&(\d+);/g, "&#$1;");
const string = (value: string, multiline = false): string | null => /[\r\u0000]/.test(value) || !multiline && value.includes("\n") ? null : `"${escape(value)}"`;
interface Box { ast: string; name: string; requirementId?: string; text?: string; risk?: string; verifyMethod?: string; type?: string; docRef?: string }
interface Property { key: string; keyRange: Span; value: string; valueRange: Span }

export const requirement: Driver = {
  id: "requirement", label: "要件図", words: /^requirementDiagram\b/i,
  template: 'requirementDiagram\n  requirement "注文を保存" {\n    id: "R1"\n    text: "注文を後で確認できる"\n    risk: medium\n    verifymethod: test\n  }\n  element "保存処理" {\n    type: "機能"\n  }\n  "保存処理" - satisfies -> "注文を保存"',
  read(reading) {
    const { code, ast, model } = reading, header = all(ast, "Header")[0];
    if (!header) return null;
    const boxes = all(ast, "Requirement", "Element"), relations = all(ast, "Relation");
    const data: Box[] = [...model.requirements, ...model.elements];
    const names = new Map(data.map((box) => [box.ast, box.name]));
    const idOf = (name: string) => data.find((box) => box.name === name)?.ast;
    const values: Span[] = boxes.flatMap((node) => [node.name.range, ...node.fields.map((field: Property) => field.valueRange)]);
    const erase = (spans: Span[]): string => [...spans].sort((a, b) => b.start - a.start).reduce((next, span) => {
      const comments = [...textOf(code, span).matchAll(/%%[^\r\n]*/g)].filter((match) => !values.some((value) => value.start <= span.start + match.index && span.start + match.index < value.end)).map((match) => indentAt(code, span.start + match.index) + match[0]);
      return comments.length ? put(next, span, comments.join("\n")) : cutAll(next, [span]);
    }, code);
    const relationId = (from: string, to: string, before = Infinity, except?: Ast): string => {
      const n = relations.filter((node) => node !== except && node.range.start < before && node.src.text === from && node.dst.text === to).length;
      return `relation:${astName(from)}->${astName(to)}${n ? `@${n + 1}` : ""}`;
    };
    const add = (kind: string): Result => {
      const name = freeName(data.map((box) => unescape(box.name)), kind === "element" ? "要素" : "要件");
      return { code: addLineAtEnd(code, `${kind} "${name}" {\n  ${kind === "element" ? 'type: "種類"' : 'id: "番号"\n  text: "説明"\n  risk: low\n  verifymethod: test'}\n}`), select: `${kind === "element" ? "element" : "requirement"}:${astName(name)}`, write: true };
    };
    const items: Item[] = data.flatMap((box): Item[] => {
      const own = boxes.filter((node) => node.name.text === box.name), node = own[0];
      if (!node) return [];
      const properties: Property[] = own.flatMap((part) => part.fields);
      const property = (key: string, label: string, value: string, choices?: Choice[]): Field => ({ id: key, label, type: choices ? "select" : key === "text" ? "lines" : "text", value: unescape(value), ...(choices ? { choices } : {}), set(next) {
        if (choices && !choices.some((choice) => choice.value === next)) return null;
        const found = properties.filter((field) => field.key === key), text = choices ? next.toLowerCase() : string(next, key === "text");
        if (text === null) return null;
        if (!next) return { code: cutAll(code, found.map((field) => ({ start: field.keyRange.start, end: field.valueRange.end }))) };
        if (found.length) return { code: put(code, found[0].valueRange, text) };
        const at = node.bodyRange.start + 1;
        return { code: put(code, { start: at, end: at }, `\n${indentAt(code, node.range.start)}  ${key.toLowerCase()}: ${text}`) };
      } });
      const fields: Field[] = [{ id: "name", label: "名前", type: "text", value: unescape(box.name), set(value) {
        const text = string(value), raw = rawName(value);
        return text && value.trim() && !data.some((other) => other !== box && other.name === raw) ? { code: rename(reading, ["requirement", "element"], box.name, () => text), select: `${node.type === "Element" ? "element" : "requirement"}:${astName(raw)}` } : null;
      } }];
      if (node.type === "Requirement") fields.push(
        { id: "kind", label: "要件の種類", type: "select", choices: kinds, value: node.keyword, set(value) { return kinds.some((kind) => kind.value === value) ? { code: splice(code, own.map((part) => ({ start: part.range.start, end: part.range.start + part.keyword.length, text: value }))) } : null; } },
        property("id", "番号", box.requirementId ?? ""), property("text", "文", box.text ?? ""), property("risk", "リスク", box.risk ?? "", risks), property("verifyMethod", "確認方法", box.verifyMethod ?? "", methods),
      );
      else fields.push(property("type", "種類", box.type ?? ""), property("docRef", "参照先", box.docRef ?? ""));
      const index = boxes.indexOf(node), siblings = boxes.filter((part) => part === own[0] || !own.includes(part));
      const at = siblings.indexOf(node);
      return [{ id: box.ast, kind: node.type === "Element" ? "要素" : kinds.find((kind) => kind.value === node.keyword)?.label ?? "要件", label: unescape(box.name), shape: "box" as const, main: "name", connects: true, fields,
        remove: () => ({ code: erase([...own.map((part) => part.range), ...relations.filter((part) => part.src.text === box.name || part.dst.text === box.name).map((part) => part.range)]) }),
        ...(index >= 0 && own.length === 1 && at > 0 ? { up: () => ({ code: swap(code, siblings[at - 1].range, node.range) }) } : {}),
        ...(own.length === 1 && at < siblings.length - 1 ? { down: () => ({ code: swap(code, node.range, siblings[at + 1].range) }) } : {}),
      }];
    });
    for (const node of relations) {
      const first = node.src.range.start < node.dst.range.start ? node.src : node.dst, last = first === node.src ? node.dst : node.src;
      const middle = { start: first.range.end, end: last.range.start }, match = /(?:contains|copies|derives|satisfies|verifies|refines|traces)/i.exec(textOf(code, middle));
      const changeEnd = (from: string, to: string): Result => {
        const a = data.find((box) => box.name === from), b = data.find((box) => box.name === to);
        if (!a || !b) return null;
        const literal = (box: Box) => textOf(code, boxes.find((part) => part.name.text === box.name)!.name.range);
        return { code: splice(code, [{ ...node.src.range, text: literal(a) }, { ...node.dst.range, text: literal(b) }]), select: relationId(from, to, node.range.start, node) };
      };
      items.push({ id: node.id, kind: "関係", label: links.find((link) => link.value === node.kind)?.label ?? node.kind, shape: "line", from: idOf(node.src.text), to: idOf(node.dst.text), fields: [{ id: "kind", label: "関係の種類", type: "select", choices: links, value: node.kind, set(value) { return match && links.some((link) => link.value === value) ? { code: put(code, { start: middle.start + match.index, end: middle.start + match.index + match[0].length }, value) } : null; } }], remove: () => ({ code: cutAll(code, [node.range]) }), reverse: () => node.src.text === node.dst.text ? null : changeEnd(node.dst.text, node.src.text), attach: (end, target) => { const name = names.get(target); return name ? changeEnd(end === "from" ? name : node.src.text, end === "to" ? name : node.dst.text) : null; } });
    }
    const direction = all(ast, "Direction").at(-1);
    const fields: Field[] = [{ id: "direction", label: "向き", type: "select", choices: directions, value: model.direction, set(value) { return !directions.some((choice) => choice.value === value) ? null : { code: direction ? put(code, direction.range, `direction ${value}`) : put(code, { start: header.range.end, end: header.range.end }, `\n  direction ${value}`) }; } }];
    fields.push(titleField(code));
    return { items, fields, adds: [...kinds.map((kind) => ({ id: kind.value, label: kind.label, run: () => add(kind.value) })), { id: "element", label: "要素", run: () => add("element") }], links,
      connect(from, to, kind) { const a = names.get(from), b = names.get(to); if (!a || !b || !links.some((link) => link.value === kind)) return null; const literal = (name: string) => textOf(code, boxes.find((part) => part.name.text === name)!.name.range); return { code: addLineAtEnd(code, `${literal(a)} - ${kind} -> ${literal(b)}`), select: relationId(a, b) }; },
    };
  },
};

function titleField(code: string): Field {
  const front = /^\s*---[^\n]*\n([\s\S]*?)\n---/.exec(code), title = front && /^title:[ \t]*(.*)$/m.exec(front[1]);
  let value = title?.[1] ?? "";
  if (value.startsWith('"')) { try { value = JSON.parse(value); } catch { /* 複雑な YAML の値は変更時に引用する。 */ } }
  else if (value.startsWith("'")) value = value.slice(1, -1).replace(/''/g, "'");
  return { id: "title", label: "題", type: "text", value, set(next) {
    if (/[\r\n]/.test(next)) return null;
    if (front && title) { const start = front.index + front[0].indexOf(front[1]) + title.index; return { code: put(code, { start, end: start + title[0].length }, `title: ${JSON.stringify(next)}`) }; }
    return { code: front ? put(code, { start: front[0].lastIndexOf("\n---"), end: front[0].lastIndexOf("\n---") }, `\ntitle: ${JSON.stringify(next)}`) : `---\ntitle: ${JSON.stringify(next)}\n---\n${code}` };
  } };
}
