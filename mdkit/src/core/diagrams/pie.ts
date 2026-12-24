import { addLineAfter, addLineAtEnd, all, astName, cut, freeName, oneLine, put, quoted, swap } from "./text.ts";
import type { Driver, Field, Item } from "./types.ts";

export const pie: Driver = {
  id: "pie", label: "円グラフ", words: /^pie\b/, template: 'pie title 内訳\n  "A" : 60\n  "B" : 40',
  read({ code, ast }) {
    const header = all(ast, "Header")[0], title = all(ast, "Title")[0], slices = all(ast, "Slice");
    if (!header) return null;
    // 名前の中の `"` は書けない。
    const name = (text: string) => { const plain = oneLine(text); return plain && !plain.includes('"') ? `"${plain}"` : null; };
    const items = slices.map((slice, index): Item => {
      const label: Field = { id: "label", label: "名前", type: "text", value: slice.label, set(value) {
        const text = name(value);
        return text && !slices.some((other) => other !== slice && other.label === oneLine(value)) ? { code: put(code, quoted(code, slice.labelRange), text), select: `slice:${astName(oneLine(value))}` } : null;
      } };
      const amount: Field = { id: "value", label: "値", type: "number", min: 0, value: String(slice.value), set: (value) => Number(value) > 0 ? { code: put(code, slice.valueRange, String(Number(value))) } : null };
      return {
        id: slice.id, kind: "項目", label: slice.label, shape: "box", main: "label", fields: [label, amount],
        remove: () => ({ code: cut(code, slice.range) }),
        ...(index > 0 ? { up: () => ({ code: swap(code, slices[index - 1].range, slice.range) }) } : {}),
        ...(index < slices.length - 1 ? { down: () => ({ code: swap(code, slice.range, slices[index + 1].range) }) } : {}),
      };
    });
    return {
      items,
      fields: [
        { id: "title", label: "題", type: "text", value: title?.text ?? "", set(value) {
          const text = oneLine(value);
          if (title) return { code: text ? put(code, title.range, `title ${text}`) : put(code, title.range, "") };
          return { code: text ? addLineAfter(code, header.range.end, `title ${text}`, "  ") : code };
        } },
        { id: "showData", label: "値も出す", type: "check", value: header.showData ? "true" : "", set: (value) => {
          const at = code.indexOf("pie", header.range.start) + 3;
          return { code: value ? header.showData ? code : put(code, { start: at, end: at }, " showData") : code.slice(0, at) + code.slice(at).replace(/^\s+showData/, "") };
        } },
      ],
      adds: [{ id: "slice", label: "項目", run: () => { const label = freeName(slices.map((slice) => slice.label), "項目"); return { code: addLineAtEnd(code, `"${label}" : 10`), select: `slice:${label}`, write: true }; } }],
    };
  },
};
