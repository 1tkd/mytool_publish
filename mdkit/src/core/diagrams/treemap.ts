import { addLineAfter, all, cut, cutAll, freeName, indentAt, lineEnd, lineStart, put, splice, textOf } from "./text.ts";
import type { Driver, Field, Item, Result, Span } from "./types.ts";

const segment = (value: string) => value.replace(/[%/@]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
const nameText = (value: string): string | null => {
  if (!value || /[\r\n\u2028\u2029]|%%|#[\w]+;/.test(value)) return null;
  const quote = value.includes('"') ? "'" : '"';
  return value.includes(quote) ? null : `${quote}${value}${quote}`;
};

export const treemap: Driver = {
  id: "treemap", label: "ツリーマップ", words: /^treemap(?:-beta)?\b/, template: 'treemap\n"売上"\n  "食品": 60\n  "日用品": 40',
  read({ code, ast, model }) {
    const nodes = all(ast, "Section", "Leaf"), header = all(ast, "Header")[0], title = all(ast, "Title")[0];
    if (!header) return null;
    const preambleEnd = Math.max(header.range.end, ...all(ast, "Title", "AccTitle", "AccDescr").map((node) => node.range.end));
    const order = nodes.map((_, index) => index), parents: (number | undefined)[] = [], stack: number[] = [];
    nodes.forEach((node, index) => { while (stack.length && nodes[stack.at(-1)!].depth >= node.depth) stack.pop(); parents[index] = stack.at(-1); stack.push(index); });
    const descendants = (index: number): number[] => [index, ...order.filter((other) => parents[other] === index).flatMap(descendants)];
    const block = (index: number): Span => ({ start: lineStart(code, nodes[index].range.start), end: lineEnd(code, nodes[descendants(index).at(-1)!].range.end) });
    const standalone = (index: number) => !code.slice(lineStart(code, nodes[index].range.start), nodes[index].range.start).trim() && !nodes.some((node, other) => other !== index && lineStart(code, node.range.start) === lineStart(code, nodes[index].range.start));
    const identities = (sequence = order, changed = -1, parent: number | undefined = undefined, name = nodes[changed]?.name): Map<number, string> => {
      const paths = new Map<number, string>(), counts = new Map<string, number>(), ids = new Map<number, string>();
      const path = (index: number): string => { if (paths.has(index)) return paths.get(index)!; const up = index === changed ? parent : parents[index]; const result = `${up === undefined ? "" : `${path(up)}/`}${segment(index === changed ? name : nodes[index].name)}`; paths.set(index, result); return result; };
      for (const index of sequence) { const base = path(index), count = (counts.get(base) ?? 0) + 1; counts.set(base, count); ids.set(index, `node:${base}${count > 1 ? `@${count}` : ""}`); }
      return ids;
    };
    const rebased = (index: number, indent: string): string => {
      const span = block(index), delta = indent.length - indentAt(code, nodes[index].range.start).length;
      return splice(textOf(code, span), descendants(index).map((other) => ({ start: lineStart(code, nodes[other].range.start) - span.start, end: nodes[other].range.start - span.start, text: " ".repeat(Math.max(0, indentAt(code, nodes[other].range.start).length + delta)) })));
    };
    const add = (parent: number | undefined, section: boolean, after?: number): Result => {
      if (parent !== undefined && nodes[parent].type !== "Section") return null;
      const name = freeName(nodes.map((node) => node.name), section ? "分類" : "項目"), children = order.filter((index) => parents[index] === parent), last = after ?? children.at(-1);
      const at = last === undefined ? parent === undefined ? preambleEnd : lineEnd(code, nodes[parent].range.end) : block(last).end;
      const indent = last !== undefined ? indentAt(code, nodes[last].range.start) : parent === undefined ? "" : indentAt(code, nodes[parent].range.start) + "  ";
      const base = parent === undefined ? "" : `${identities().get(parent)!.slice(5).replace(/@\d+$/, "")}/`;
      const body = `"${name}"${section ? `\n${indent}  "項目": 10` : ": 10"}`;
      return { code: put(code, { start: at, end: at }, `\n${indent}${body}`), select: `node:${base}${segment(name)}`, write: true };
    };
    const items = nodes.map((node, index): Item => {
      const parent = parents[index], branch = descendants(index), siblings = order.filter((other) => parents[other] === parent), position = siblings.indexOf(index);
      const reparent = (value: string): Result => {
        if (value === (parent === undefined ? "" : nodes[parent].id)) return { code };
        const target = value ? nodes.findIndex((other) => other.id === value) : undefined;
        if (target === -1 || target !== undefined && (branch.includes(target) || nodes[target].type !== "Section") || !branch.every(standalone)) return null;
        const span = block(index), at = target === undefined ? lineEnd(code, preambleEnd) : lineEnd(code, nodes[target].range.end);
        const remaining = order.filter((other) => !branch.includes(other)), slot = target === undefined ? 0 : remaining.indexOf(target) + 1;
        remaining.splice(slot, 0, ...branch);
        const firstChild = order.find((other) => parents[other] === target);
        const indent = target === undefined ? indentAt(code, nodes[order.find((other) => parents[other] === undefined)!]?.range.start ?? header.range.end) : firstChild === undefined ? indentAt(code, nodes[target].range.start) + "  " : indentAt(code, nodes[firstChild].range.start);
        return { code: splice(code, [{ start: span.start, end: span.end < code.length ? span.end + 1 : span.end, text: "" }, { start: at, end: at, text: `\n${rebased(index, indent)}` }]), select: identities(remaining, index, target).get(index) };
      };
      const reorder = (other: number): Result => {
        if (![...branch, ...descendants(other)].every(standalone)) return null;
        const a = block(index), b = block(other), sequence = [...order], first = Math.min(sequence.indexOf(index), sequence.indexOf(other)), otherBranch = descendants(other);
        sequence.splice(first, branch.length + otherBranch.length, ...(a.start < b.start ? [...otherBranch, ...branch] : [...branch, ...otherBranch]));
        return { code: splice(code, [{ ...a, text: rebased(other, indentAt(code, node.range.start)) }, { ...b, text: rebased(index, indentAt(code, nodes[other].range.start)) }]), select: identities(sequence).get(index) };
      };
      const fields: Field[] = [
        { id: "name", label: "名前", type: "text", value: node.name, set(value) { const text = nameText(value); return value === node.name ? { code } : text === null ? null : { code: put(code, node.nameRange, text), select: identities(order, index, parent, value).get(index) }; } },
        ...(node.valueRange ? [{ id: "value", label: "値", type: "number" as const, min: 0, value: String(node.value), set: (value: string) => /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && Number.isFinite(Number(value)) ? { code: put(code, node.valueRange, value) } : null }] : []),
        { id: "parent", label: "親", type: "select", value: parent === undefined ? "" : nodes[parent].id, choices: [{ value: "", label: "いちばん上" }, ...nodes.flatMap((other, at) => branch.includes(at) || other.type !== "Section" ? [] : [{ value: other.id, label: other.name }])], set: reparent },
      ];
      return { id: node.id, kind: node.type === "Section" ? "分類" : "項目", label: node.name, shape: "box", parent: parent === undefined ? undefined : nodes[parent].id, main: "name", fields,
        adds: [...(node.type === "Section" ? [{ id: "child", label: "子の項目", run: () => add(index, false) }, { id: "section", label: "子の分類", run: () => add(index, true) }] : []), { id: "sibling", label: "隣の項目", run: () => add(parent, false, index) }],
        remove: () => ({ code: cutAll(code, branch.map((other) => nodes[other].range)) }),
        ...(position > 0 ? { up: () => reorder(siblings[position - 1]) } : {}), ...(position < siblings.length - 1 ? { down: () => reorder(siblings[position + 1]) } : {}),
      };
    });
    const frontTitle = /^title:[^\r\n]*$/m.exec(code.slice(0, ast.range.start));
    return { items, adds: [{ id: "leaf", label: "項目", run: () => add(undefined, false) }, { id: "section", label: "分類", run: () => add(undefined, true) }], fields: [{ id: "title", label: "題", type: "text", value: model.title ?? "", set(value) {
      if (/[\r\n\u2028\u2029]|%%|#[\w]+;/.test(value) || value.trim() !== value) return null;
      if (!value && frontTitle) {
        if (/^[ \t]+\S/m.test(code.slice(frontTitle.index + frontTitle[0].length, ast.range.start).replace(/^\r?\n/, ""))) return null;
        const next = title ? cut(code, title.range) : code;
        return { code: put(next, { start: frontTitle.index, end: frontTitle.index + frontTitle[0].length }, 'title: ""') };
      }
      return { code: title ? value ? put(code, title.range, `title ${value}`) : cut(code, title.range) : value ? addLineAfter(code, header.range.end, `title ${value}`, "") : code };
    } }] };
  },
};
