import { addLineAfter, addLineAtEnd, all, astName, cut, cutAll, freeName, indentAt, put, splice, swap, textOf } from "./text.ts";
import type { Add, Ast, Choice, Driver, Field, Item, Result } from "./types.ts";

const domains: Choice[] = [["complex", "複雑"], ["complicated", "込み入った"], ["clear", "明白"], ["chaotic", "混沌"], ["confusion", "未分類"]].map(([value, label]) => ({ value, label }));
const string = (value: string) => /[\r\n\u0000-\u001f]/.test(value) ? null : JSON.stringify(value);

export const cynefin: Driver = {
  id: "cynefin", label: "クネビン", words: /^cynefin(?:-beta)?\b/, template: 'cynefin\n  title 課題の整理\n  complex\n    "新しい試み"\n  clear\n    "いつもの手順"\n  complex --> clear : "手順が分かった"',
  read({ code, ast, model }) {
    const header = all(ast, "Header")[0], title = all(ast, "Title").at(-1), blocks = all(ast, "Domain"), transitions = all(ast, "Transition");
    if (!header) return null;
    const active = (name: string) => blocks.filter((node) => node.name === name).at(-1);
    const domainId = (name: string) => active(name)?.id;
    const itemId = (block: Ast, label: string, before = Infinity, omit?: Ast) => {
      const n = blocks.filter((other) => other.name === block.name).flatMap((other) => other.children ?? []).filter((other) => other !== omit && other.label === label && other.range.start < before).length;
      return `i:${block.name}/${astName(label)}${n ? `@${n + 1}` : ""}`;
    };
    const edgeId = (from: string, to: string, before = Infinity, omit?: Ast) => {
      const n = transitions.filter((node) => node !== omit && node.from === from && node.to === to && node.range.start < before).length;
      return `t:${from}>${to}${n ? `#${n + 1}` : ""}`;
    };
    const addItem = (block: Ast): Result => {
      const name = freeName((block.children ?? []).map((node) => node.label), "課題");
      const at = block.range.end;
      return { code: put(code, { start: at, end: at }, `\n${indentAt(code, block.range.start)}  ${string(name)}`), select: itemId(block, name), write: true };
    };
    const items: Item[] = [];
    for (const block of blocks) {
      const visible = active(block.name) === block;
      items.push({ id: block.id, ...(visible ? {} : { marks: [] }), kind: "領域", label: domains.find((choice) => choice.value === block.name)!.label, shape: "box", fields: [], connects: visible,
        adds: [{ id: "item", label: "課題", run: () => addItem(block) }],
        remove: () => ({ code: cutAll(code, [block.nameRange, ...(block.children ?? []).map((node) => node.range), ...transitions.filter((node) => node.from === block.name || node.to === block.name).map((node) => node.range)]) }),
      });
      const children = block.children ?? [];
      for (const [index, node] of children.entries()) {
        const move = (other: Ast): Result => textOf(code, other.range) === textOf(code, node.range) ? null : { code: swap(code, other.range, node.range) };
        const fields: Field[] = [{ id: "label", label: "文字", type: "text", value: node.label, set(value) {
          const text = string(value);
          return text === null ? null : { code: put(code, node.range, text), select: itemId(block, value, node.range.start, node) };
        } }, { id: "domain", label: "領域", type: "select", choices: domains.filter((choice) => !!active(choice.value)), value: block.name, set(value) {
          const target = active(value);
          if (!target) return null;
          if (value === block.name) return { code };
          const at = target.range.end;
          return { code: splice(code, [{ ...node.range, text: "" }, { start: at, end: at, text: `\n${indentAt(code, target.range.start)}  ${textOf(code, node.range)}` }]), select: itemId(target, node.label) };
        } }];
        items.push({ id: node.id, ...(!visible || block.name === "confusion" && index >= 3 ? { marks: [] } : {}), kind: "課題", label: node.label, shape: "box", parent: block.id, main: "label", fields,
          remove: () => ({ code: cut(code, node.range) }),
          ...(index ? { up: () => move(children[index - 1]) } : {}),
          ...(index + 1 < children.length ? { down: () => move(children[index + 1]) } : {}),
        });
      }
    }
    for (const node of transitions) {
      const change = (from: string, to: string): Result => domains.some((choice) => choice.value === from) && domains.some((choice) => choice.value === to) && from !== to ? {
        code: splice(code, [{ ...node.fromRange, text: from }, { ...node.toRange, text: to }]), select: edgeId(from, to, node.range.start, node),
      } : null;
      items.push({ id: node.id, ...(node.from === node.to ? { marks: [] } : {}), kind: "移り変わり", label: node.label ?? `${domains.find((choice) => choice.value === node.from)!.label} → ${domains.find((choice) => choice.value === node.to)!.label}`, shape: "line", from: domainId(node.from), to: domainId(node.to), main: "label",
        fields: [{ id: "label", label: "文字", type: "text", value: node.label ?? "", set(value) {
          const text = string(value);
          return text === null ? null : { code: node.labelRange ? put(code, node.labelRange, text) : put(code, { start: node.range.end, end: node.range.end }, ` : ${text}`) };
        } }], remove: () => ({ code: cut(code, node.range) }), reverse: () => change(node.to, node.from),
        attach: (end, target) => { const block = blocks.find((block) => block.id === target); return block ? change(end === "from" ? block.name : node.from, end === "to" ? block.name : node.to) : null; },
      });
    }
    const adds: Add[] = domains.filter((choice) => !active(choice.value)).map((choice) => ({ id: choice.value, label: `${choice.label}の領域`, run: () => ({ code: addLineAtEnd(code, choice.value), select: `d:${choice.value}` }) }));
    if (blocks.length) adds.unshift({ id: "item", label: "課題", run: () => addItem(blocks.find((block) => active(block.name) === block)!) });
    return { items, adds, fields: [{ id: "title", label: "題", type: "text", value: model.title ?? "", set(value) {
      const text = string(value);
      return text === null || value.includes("%%") || value !== value.trim().replace(/\s+/g, " ") ? null : { code: title ? put(code, title.range, `title ${value}`) : addLineAfter(code, header.range.end, `title ${value}`, "  ") };
    } }], links: [{ value: "transition", label: "移り変わり" }], connect(from, to) {
      const a = blocks.find((node) => node.id === from), b = blocks.find((node) => node.id === to);
      return a && b && a.name !== b.name ? { code: addLineAtEnd(code, `${a.name} --> ${b.name}`), select: edgeId(a.name, b.name) } : null;
    } };
  },
};
