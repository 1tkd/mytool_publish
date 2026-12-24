import { all, astName, cutAll, freeName, indentAt, lineEnd, lineStart, put, splice, textOf } from "./text.ts";
import type { Ast, Choice, Driver, Item, Result, Span } from "./types.ts";

const shapes: Choice[] = [["default", "おまかせ"], ["rect", "四角"], ["rounded", "角丸"], ["circle", "丸"], ["bang", "強調"], ["cloud", "雲"], ["hexagon", "六角形"]].map(([value, label]) => ({ value, label }));
const borders: Record<string, [string, string]> = { rect: ["[", "]"], rounded: ["(", ")"], circle: ["((", "))"], bang: ["))", "(("], cloud: [")", "("], hexagon: ["{{", "}}"] };
interface Node { ast: string; id: string; label: string; shape: string; parent?: number; children: number[]; markdown?: boolean }

export const mindmap: Driver = {
  id: "mindmap", label: "マインドマップ", words: /^mindmap\b/, template: "mindmap\n  中心((旅行の計画))\n    行き先\n      海\n      山\n    持ち物",
  read({ code, ast, model }) {
    const nodes: Node[] = model.nodes, statements = all(ast, "Node");
    if (!nodes?.length) return null;
    const own = (index: number): Ast => statements.find((node) => node.id === nodes[index].ast)!;
    const descendants = (index: number): number[] => [index, ...nodes[index].children.flatMap(descendants)];
    const parts = (index: number): Span[] => descendants(index).flatMap((at) => [own(at).range, ...(own(at).decorations ?? []).map((decoration: { range: Span }) => decoration.range)]);
    const block = (index: number): Span => ({ start: lineStart(code, own(index).range.start), end: lineEnd(code, Math.max(...parts(index).map((span) => span.end))) });
    const nodeId = (name: string, index: number) => `n:${astName(name.trim())}${nodes.slice(0, index).filter((node) => node.id.trim() === name.trim()).length ? `@${nodes.slice(0, index).filter((node) => node.id.trim() === name.trim()).length + 1}` : ""}`;
    const movedId = (index: number, sequence: number[]) => { const count = sequence.slice(0, sequence.indexOf(index)).filter((other) => nodes[other].id.trim() === nodes[index].id.trim()).length; return `n:${astName(nodes[index].id.trim())}${count ? `@${count + 1}` : ""}`; };
    const labelText = (value: string, shape: string, id: string): string | null => {
      if (!value.trim() || value.trim() !== value || /[\r\u2028\u2029]|%%|#[\w]+;/.test(value)) return null;
      if (shape === "default") return /[\n()[\]{}]|::|^mindmap\b/.test(value) ? null : value;
      const border = borders[shape];
      if (!border || /["`]/.test(value)) return null;
      return `${id}${border[0]}"${value.includes("\n") ? `\`${value}\`` : value}"${border[1]}`;
    };
    const rebased = (index: number, indent: string): string => {
      const span = block(index), before = indentAt(code, own(index).range.start), delta = indent.length - before.length;
      const starts = [...new Set(parts(index).map((part) => lineStart(code, part.start)))];
      return splice(textOf(code, span), starts.map((start) => ({ start: start - span.start, end: start - span.start + indentAt(code, start).length, text: " ".repeat(Math.max(0, indentAt(code, start).length + delta)) })));
    };
    const move = (index: number, target: number): Result => {
      if (target === nodes[index].parent) return { code };
      if (descendants(index).includes(target)) return null;
      const span = block(index), destination = lineEnd(code, Math.max(own(target).range.end, ...(own(target).decorations ?? []).map((decoration: { range: Span }) => decoration.range.end)));
      const first = nodes[target].children[0];
      const text = rebased(index, first === undefined ? indentAt(code, own(target).range.start) + "  " : indentAt(code, own(first).range.start));
      const start = span.start, end = span.end < code.length ? span.end + 1 : span.end;
      const branch = descendants(index), sequence = nodes.map((_, at) => at).filter((at) => !branch.includes(at));
      sequence.splice(sequence.indexOf(target) + 1, 0, ...branch);
      return { code: splice(code, [{ start, end, text: "" }, { start: destination, end: destination, text: `\n${text}` }]), select: movedId(index, sequence) };
    };
    const add = (parent: number, after?: number): Result => {
      const name = freeName(nodes.map((node) => node.id), "項目"), span = block(after ?? parent), at = span.end;
      const children = nodes[parent].children;
      const last = after ?? children.at(-1);
      const indent = last === undefined ? indentAt(code, own(parent).range.start) + "  " : indentAt(code, own(last).range.start);
      return { code: put(code, { start: at, end: at }, `\n${indent}${name}`), select: `n:${astName(name)}`, write: true };
    };
    const items = nodes.map((node, index): Item => {
      const statement = own(index), siblings = node.parent === undefined ? [index] : nodes[node.parent].children, at = siblings.indexOf(index);
      const reorder = (other: number): Result => {
        const a = block(index), b = block(other), branch = descendants(index), otherBranch = descendants(other), sequence = nodes.map((_, at) => at), first = Math.min(index, other);
        sequence.splice(first, branch.length + otherBranch.length, ...(a.start < b.start ? [...otherBranch, ...branch] : [...branch, ...otherBranch]));
        return { code: splice(code, [{ ...a, text: rebased(other, indentAt(code, statement.range.start)) }, { ...b, text: rebased(index, indentAt(code, own(other).range.start)) }]), select: movedId(index, sequence) };
      };
      const write = (label: string, shape: string): Result => {
        const name = /[\n()[\]{}]|::|^mindmap\b/.test(node.id) ? freeName(nodes.map((other) => other.id), "項目") : node.id;
        const text = labelText(label, shape, name), id = shape === "default" ? nodeId(label, index) : nodeId(name, index);
        return text === null ? null : { code: put(code, statement.range, text), select: id };
      };
      return {
        id: node.ast, kind: node.parent === undefined ? "中心" : "項目", label: node.label, shape: "box", parent: node.parent === undefined ? undefined : nodes[node.parent].ast, main: "label",
        fields: [
          { id: "label", label: "文字", type: "lines", value: node.label, set: (value) => value === node.label ? { code } : write(value, node.shape) },
          { id: "shape", label: "形", type: "select", choices: shapes, value: node.shape, set: (value) => value === node.shape ? { code } : write(node.label, value) },
          { id: "icon", label: "絵記号", type: "text", value: [...statement.decorations].reverse().find((decoration: { type: string }) => decoration.type === "Icon")?.text ?? "", set(value) {
            if (/[)\r\n\u2028\u2029]|%%|#[\w]+;/.test(value) || value.trim() !== value) return null;
            const icons: { range: Span }[] = statement.decorations.filter((decoration: { type: string }) => decoration.type === "Icon");
            if (!value) return { code: cutAll(code, icons.map((icon) => icon.range)) };
            if (icons.length) return { code: put(code, icons.at(-1)!.range, `::icon(${value})`) };
            const end = lineEnd(code, Math.max(statement.range.end, ...statement.decorations.map((decoration: { range: Span }) => decoration.range.end)));
            return { code: put(code, { start: end, end }, `\n${indentAt(code, statement.range.start)}::icon(${value})`) };
          } },
          ...(node.parent === undefined ? [] : [{ id: "parent", label: "親", type: "select" as const, value: nodes[node.parent].ast, choices: nodes.flatMap((candidate, other) => descendants(index).includes(other) ? [] : [{ value: candidate.ast, label: candidate.label }]), set: (value: string) => { const target = nodes.findIndex((candidate) => candidate.ast === value); return target < 0 ? null : move(index, target); } }]),
        ],
        adds: [{ id: "child", label: "子の項目", run: () => add(index) }, ...(node.parent === undefined ? [] : [{ id: "sibling", label: "隣の項目", run: () => add(node.parent!, index) }])],
        ...(node.parent === undefined ? {} : { remove: () => ({ code: cutAll(code, parts(index)) }) }),
        ...(at > 0 ? { up: () => reorder(siblings[at - 1]) } : {}),
        ...(at < siblings.length - 1 ? { down: () => reorder(siblings[at + 1]) } : {}),
      };
    });
    return { items, fields: [], adds: [{ id: "node", label: "項目", run: () => add(0) }] };
  },
};
