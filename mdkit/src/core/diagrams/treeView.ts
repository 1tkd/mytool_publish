import { addLineAfter, all, cut, cutAll, freeName, indentAt, lineEnd, lineStart, put, splice, textOf } from "./text.ts";
import type { Driver, Field, Item, Result, Span } from "./types.ts";

const segment = (value: string) => value.replace(/[%/@]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
const quotedName = (value: string): string | null => {
  if (!value || /[\r\n\u2028\u2029]|%%|#[\w]+;/.test(value)) return null;
  const quote = value.includes('"') ? "'" : '"';
  return value.includes(quote) ? null : `${quote}${value}${quote}`;
};

export const treeView: Driver = {
  id: "treeView", label: "ツリー", words: /^treeView(?:-beta)?\b/, template: 'treeView\n  資料/\n    計画書\n    写真/\n      海.jpg\n  メモ.txt',
  read({ code, ast, model }) {
    const nodes = all(ast, "Node"), header = all(ast, "Header")[0], title = all(ast, "Title")[0];
    if (!header) return null;
    const parents: (number | undefined)[] = [], stack: number[] = [];
    nodes.forEach((node, index) => { while (stack.length && nodes[stack.at(-1)!].depth >= node.depth) stack.pop(); parents[index] = stack.at(-1); stack.push(index); });
    const order = nodes.map((_, index) => index);
    const descendants = (index: number): number[] => [index, ...order.filter((other) => parents[other] === index).flatMap(descendants)];
    const prefix = (index: number) => ({ start: lineStart(code, nodes[index].range.start), end: nodes[index].range.start });
    const boxed = nodes.some((_, index) => /[├└┣┗]/.test(textOf(code, prefix(index))));
    const preambleEnd = Math.max(header.range.end, ...all(ast, "Title", "AccTitle", "AccDescr").map((node) => node.range.end));
    const standalone = (index: number) => /^[\s│┃├└┣┗─━]*$/.test(textOf(code, prefix(index))) && !nodes.some((node, other) => other !== index && lineStart(code, node.range.start) === prefix(index).start);
    const block = (index: number): Span => ({ start: prefix(index).start, end: lineEnd(code, nodes[descendants(index).at(-1)!].range.end) });
    const identities = (sequence = order, changed = -1, parent: number | undefined = undefined, name = nodes[changed]?.name): Map<number, string> => {
      const paths = new Map<number, string>(), counts = new Map<string, number>(), ids = new Map<number, string>();
      const path = (index: number): string => { if (paths.has(index)) return paths.get(index)!; const up = index === changed ? parent : parents[index]; const result = `${up === undefined ? "" : `${path(up)}/`}${segment(index === changed ? name : nodes[index].name)}`; paths.set(index, result); return result; };
      for (const index of sequence) { const base = path(index), count = (counts.get(base) ?? 0) + 1; counts.set(base, count); ids.set(index, `node:${base}${count > 1 ? `@${count}` : ""}`); }
      return ids;
    };
    const rebased = (index: number, indent: string, depth: number): string => {
      const span = block(index), old = indentAt(code, nodes[index].range.start).length;
      return splice(textOf(code, span), descendants(index).map((other) => ({ start: prefix(other).start - span.start, end: prefix(other).end - span.start, text: boxed ? `${"│   ".repeat(depth + nodes[other].depth - nodes[index].depth)}├── ` : " ".repeat(Math.max(0, indentAt(code, nodes[other].range.start).length - old + indent.length)) })));
    };
    const insertAt = (index: number) => lineEnd(code, nodes[index].range.end);
    const add = (parent?: number, after?: number): Result => {
      const name = freeName(nodes.map((node) => node.name), "項目"), children = order.filter((index) => parents[index] === parent), last = after ?? children.at(-1);
      const at = last === undefined ? parent === undefined ? preambleEnd : insertAt(parent) : block(last).end;
      const indent = boxed ? `${"│   ".repeat(parent === undefined ? 0 : nodes[parent].depth + 1)}├── ` : last !== undefined ? indentAt(code, nodes[last].range.start) : parent === undefined ? "  " : indentAt(code, nodes[parent].range.start) + "  ";
      const base = parent === undefined ? "" : `${identities().get(parent)!.slice(5).replace(/@\d+$/, "")}/`;
      return { code: put(code, { start: at, end: at }, `\n${indent}"${name}"`), select: `node:${base}${segment(name)}`, write: true };
    };
    const items = nodes.map((node, index): Item => {
      const parent = parents[index], branch = descendants(index), siblings = order.filter((other) => parents[other] === parent), position = siblings.indexOf(index);
      const rename = (value: string, directory: boolean): Result => {
        const text = quotedName(value + (directory ? "/" : ""));
        return text === null || !directory && value.endsWith("/") ? null : { code: put(code, node.nameRange, text), select: identities(order, index, parent, value).get(index) };
      };
      const reparent = (value: string): Result => {
        if (value === (parent === undefined ? "" : nodes[parent].id)) return { code };
        const target = value ? nodes.findIndex((other) => other.id === value) : undefined;
        if (target === -1 || target !== undefined && branch.includes(target) || !branch.every(standalone)) return null;
        const span = block(index), at = target === undefined ? lineEnd(code, preambleEnd) : insertAt(target);
        const remaining = order.filter((other) => !branch.includes(other)), slot = target === undefined ? 0 : remaining.indexOf(target) + 1;
        remaining.splice(slot, 0, ...branch);
        const firstChild = order.find((other) => parents[other] === target);
        const indent = target === undefined ? boxed ? "" : indentAt(code, nodes[order.find((other) => parents[other] === undefined)!].range.start) : firstChild === undefined ? indentAt(code, nodes[target].range.start) + "  " : indentAt(code, nodes[firstChild].range.start);
        return { code: splice(code, [{ start: span.start, end: span.end < code.length ? span.end + 1 : span.end, text: "" }, { start: at, end: at, text: `\n${rebased(index, indent, target === undefined ? 0 : nodes[target].depth + 1)}` }]), select: identities(remaining, index, target).get(index) };
      };
      const reorder = (other: number): Result => {
        if (![...branch, ...descendants(other)].every(standalone)) return null;
        const a = block(index), b = block(other), sequence = [...order], first = Math.min(sequence.indexOf(index), sequence.indexOf(other));
        const aBranch = branch, bBranch = descendants(other), length = aBranch.length + bBranch.length;
        sequence.splice(first, length, ...(a.start < b.start ? [...bBranch, ...aBranch] : [...aBranch, ...bBranch]));
        return { code: splice(code, [{ ...a, text: rebased(other, indentAt(code, node.range.start), node.depth) }, { ...b, text: rebased(index, indentAt(code, nodes[other].range.start), nodes[other].depth) }]), select: identities(sequence).get(index) };
      };
      const fields: Field[] = [
        { id: "name", label: "名前", type: "text", value: node.name, set: (value) => value === node.name ? { code } : rename(value, node.directory) },
        { id: "directory", label: "フォルダー", type: "check", value: node.directory ? "true" : "", set: (value) => rename(node.name, !!value) },
        { id: "icon", label: "絵記号", type: "text", value: node.icon ?? "", set(value) {
          if (!/^[\w-]*(?::[\w-]+)?$/.test(value)) return null;
          return { code: node.iconRange ? put(code, node.iconRange, `icon(${value})`) : put(code, { start: node.nameRange.end, end: node.nameRange.end }, value ? ` icon(${value})` : "") };
        } },
        { id: "description", label: "説明", type: "text", value: node.description ?? "", set(value) {
          if (/[\r\n\u2028\u2029]|%%|#[\w]+;/.test(value) || value.trim() !== value) return null;
          return { code: node.descriptionRange ? put(code, node.descriptionRange, value ? `## ${value}` : "") : put(code, { start: node.range.end, end: node.range.end }, value ? ` ## ${value}` : "") };
        } },
        { id: "parent", label: "親", type: "select", value: parent === undefined ? "" : nodes[parent].id, choices: [{ value: "", label: "いちばん上" }, ...nodes.flatMap((other, at) => branch.includes(at) ? [] : [{ value: other.id, label: other.name }])], set: reparent },
      ];
      return { id: node.id, kind: "項目", label: node.name, shape: "box", parent: parent === undefined ? undefined : nodes[parent].id, main: "name", fields,
        adds: [{ id: "child", label: "子の項目", run: () => standalone(index) ? add(index) : null }, { id: "sibling", label: "隣の項目", run: () => standalone(index) ? add(parent, index) : null }],
        remove: () => ({ code: cutAll(code, branch.map((other) => boxed && standalone(other) ? { start: prefix(other).start, end: nodes[other].range.end } : nodes[other].range)) }),
        ...(position > 0 ? { up: () => reorder(siblings[position - 1]) } : {}), ...(position < siblings.length - 1 ? { down: () => reorder(siblings[position + 1]) } : {}),
      };
    });
    const frontTitle = /^title:[^\r\n]*$/m.exec(code.slice(0, ast.range.start));
    return { items, adds: [{ id: "node", label: "項目", run: () => add() }], fields: [{ id: "title", label: "題", type: "text", value: model.title ?? "", set(value) {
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
