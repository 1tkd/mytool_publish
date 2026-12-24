import { addLineAfter, addLineAtEnd, all, cut, cutAll, put, splice, textOf } from "./text.ts";
import type { Ast, Driver, Field, Result } from "./types.ts";

const decode = (s: string): string => s.replace(/&(?:quot|amp|lt|gt|percnt|num|semi|#(\d+));/g, (s, n) => n ? String.fromCodePoint(Number(n)) : ({ "&quot;": '\"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&percnt;": "%", "&num;": "#", "&semi;": ";" }[s]!));
const encode = (s: string): string => s.replace(/[&%#]/g, (char) => ({ "&": "#amp;", "%": "#percnt;", "#": "#num;" }[char]!));
const quote = (s: string): string => JSON.stringify(encode(s));
const integer = (s: string) => /^\d+$/.test(s) && Number.isSafeInteger(Number(s));

export const packet: Driver = {
  id: "packet", label: "パケット図", words: /^packet(?:-beta)?\b/, template: 'packet\n  title 通信データ\n  +8: "種類"\n  +16: "長さ"\n  +8: "予備"',
  read({ code, ast, model }) {
    const header = all(ast, "Header")[0];
    if (!header) return null;
    const nodes = all(ast, "Field"), title = all(ast, "Title").at(-1);
    const contiguous = nodes.every((node, index) => !index || node.start === nodes[index - 1].end + 1);
    const token = (node: Ast, start: number, bits: number) => textOf(code, node.bitsRange).startsWith("+") ? `+${bits}` : bits === 1 ? String(start) : `${start}-${start + bits - 1}`;
    const shift = (from: number, delta: number) => nodes.slice(from).filter((node) => !textOf(code, node.bitsRange).startsWith("+")).map((node) => ({ ...node.bitsRange, text: token(node, node.start + delta, node.end - node.start + 1) }));
    const add = (index: number): Result => {
      if (!contiguous) return null;
      const start = index ? nodes[index - 1].end + 1 : nodes[0]?.start ?? 0;
      const next = splice(code, shift(index, 8));
      return { code: index ? addLineAfter(next, nodes[index - 1].range.end, '+8: "項目"') : addLineAtEnd(code, '+8: "項目"'), select: `field:${start}-${start + 7}`, write: true };
    };
    const front = /^\s*---[^\n]*\n([\s\S]*?)\n---/.exec(code), frontTitle = front && /^title:[ \t]*(.*)$/m.exec(front[1]);
    const titleValue = title ? decode(model.title ?? title.text) : frontTitle ? (() => { try { return JSON.parse(frontTitle[1]); } catch { return frontTitle[1].replace(/^'(.*)'$/, "$1"); } })() : "";
    const fields: Field[] = [{ id: "title", label: "題", type: "text", value: titleValue, set(value) {
      if (/[\r\n]/.test(value) || value !== value.trim()) return null;
      if (!value) { const next = cutAll(code, all(ast, "Title").map((node) => node.range)); if (!front || !frontTitle) return { code: next }; const start = front[0].indexOf(front[1]) + frontTitle.index; return { code: put(next, { start, end: start + frontTitle[0].length }, 'title: ""') }; }
      if (title) return { code: put(code, title.range, value ? `title ${encode(value)}` : "") };
      if (front && frontTitle) { const start = front[0].indexOf(front[1]) + frontTitle.index; return { code: put(code, { start, end: start + frontTitle[0].length }, `title: ${JSON.stringify(value)}`) }; }
      return { code: value ? addLineAfter(code, header.range.end, `title ${encode(value)}`, "  ") : code };
    } }];
    return { fields, items: nodes.map((node, index) => {
      const bits = node.end - node.start + 1;
      const move = (otherIndex: number): Result => {
        if (!contiguous) return null;
        const other = nodes[otherIndex], first = Math.min(index, otherIndex), a = nodes[first], b = nodes[first + 1];
        const aBits = a.end - a.start + 1, bBits = b.end - b.start + 1;
        const fragment = (part: Ast, start: number, width: number) => put(textOf(code, part.range), { start: part.bitsRange.start - part.range.start, end: part.bitsRange.end - part.range.start }, token(part, start, width));
        const next = splice(code, [{ ...a.range, text: fragment(b, a.start, bBits) }, { ...b.range, text: fragment(a, a.start + bBits, aBits) }]);
        if (next === code) return null;
        const start = otherIndex < index ? other.start : other.end - bits + 1;
        return { code: next, select: `field:${start}-${start + bits - 1}` };
      };
      return { id: node.id, kind: "領域", label: decode(node.label), shape: "box" as const, main: "label", fields: [
        { id: "label", label: "名前", type: "text" as const, value: decode(node.label), set: (value: string) => !/[\r\n]/.test(value) ? { code: put(code, node.labelRange, quote(value)) } : null },
        { id: "bits", label: "ビット数", type: "number" as const, min: 1, step: 1, value: String(bits), set(value: string): Result {
          if (!contiguous || !integer(value) || Number(value) < 1 || !Number.isSafeInteger((nodes.at(-1)?.end ?? 0) + Number(value))) return null;
          const width = Number(value);
          return { code: splice(code, [{ ...node.bitsRange, text: token(node, node.start, width) }, ...shift(index + 1, width - bits)]), select: `field:${node.start}-${node.start + width - 1}` };
        } },
      ], adds: [{ id: "field", label: "次の領域", run: () => add(index + 1) }],
      remove: (): Result => contiguous ? { code: cut(splice(code, shift(index + 1, -bits)), node.range) } : null,
      ...(index > 0 ? { up: () => move(index - 1) } : {}), ...(index < nodes.length - 1 ? { down: () => move(index + 1) } : {}),
      };
    }), adds: [{ id: "field", label: "領域", run: () => add(nodes.length) }] };
  },
};
