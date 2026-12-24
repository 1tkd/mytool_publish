import { addLineAtEnd, all, astName, cut, cutAll, freeName, put, swap, textOf } from "./text.ts";
import type { Driver, Field, Item, Result, Span } from "./types.ts";

const decode = (s: string): string => s.replace(/&(?:quot|amp|lt|gt|percnt|num|semi|#(\d+));/g, (s, n) => n ? String.fromCodePoint(Number(n)) : ({ "&quot;": '\"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&percnt;": "%", "&num;": "#", "&semi;": ";" }[s]!));
const encode = (s: string): string => s.replace(/[&"<>%#;]/g, (char) => ({ "&": "#amp;", '\"': "#quot;", "<": "#lt;", ">": "#gt;", "%": "#percnt;", "#": "#num;", ";": "#semi;" }[char]!));
const valid = (s: string) => !!s && s === s.trim() && !/[\r\n]/.test(s);
const label = (s: string) => `"${encode(s)}"`;

export const quadrant: Driver = {
  id: "quadrant", label: "四象限図", words: /^quadrantChart\b/, template: 'quadrantChart\n  title 取り組みの比較\n  x-axis 小さい --> 大きい\n  y-axis 低い --> 高い\n  quadrant-1 優先する\n  quadrant-2 育てる\n  quadrant-3 見直す\n  quadrant-4 改善する\n  計画 A: [0.3, 0.6]\n  計画 B: [0.7, 0.4]',
  read({ code, ast, model }) {
    if (!all(ast, "Header").length) return null;
    const points = all(ast, "Point"), quadrants = all(ast, "Quadrant"), axes = all(ast, "Axis"), title = all(ast, "Title").at(-1);
    const items: Item[] = [], fields: Field[] = [];
    const front = /^\s*---[^\n]*\n([\s\S]*?)\n---/.exec(code), frontTitle = front && /^title:[ \t]*(.*)$/m.exec(front[1]);
    const frontSpan = front && frontTitle ? { start: front[0].indexOf(front[1]) + frontTitle.index, end: front[0].indexOf(front[1]) + frontTitle.index + frontTitle[0].length } : null;
    const changeLabel = (span: Span, value: string): Result => valid(value) ? { code: put(code, span, label(value)) } : null;
    fields.push({ id: "title", label: "題", type: "text", value: decode(model.title ?? ""), set(value) {
      if (value !== value.trim() || /[\r\n]/.test(value)) return null;
      if (!value) { const next = cutAll(code, all(ast, "Title").map((node) => node.range)); return { code: frontSpan ? put(next, frontSpan, 'title: ""') : next }; }
      if (!title && frontSpan) return { code: put(code, frontSpan, `title: ${JSON.stringify(value)}`) };
      return { code: title ? put(code, title.range, value ? `title ${encode(value)}` : "") : value ? addLineAtEnd(code, `title ${encode(value)}`) : code };
    } });
    for (const axis of axes) {
      const end = axis.children?.find((node) => node.type === "AxisEnd"), name = axis.axis === "x" ? "横軸" : "縦軸";
      const active = (axis.axis === "x" ? model.xAxis : model.yAxis)?.ast === axis.id;
      const axisFields: Field[] = [
        { id: "start", label: axis.axis === "x" ? "左端" : "下端", type: "text", value: decode(axis.label.text), set: (value) => changeLabel(axis.label.range, value) },
        { id: "end", label: axis.axis === "x" ? "右端" : "上端", type: "text", value: decode(end?.label.text ?? ""), set(value) {
          if (end) return changeLabel(end.label.range, value);
          return valid(value) ? { code: put(code, { start: axis.range.end, end: axis.range.end }, ` --> ${label(value)}`) } : value === "" ? { code } : null;
        } },
      ];
      items.push({ id: axis.id, marks: active ? [axis.id, ...(end ? [end.id] : [])] : [], kind: name, label: `${decode(axis.label.text)} → ${decode(end?.label.text ?? "")}`, shape: "box", main: "start", fields: axisFields, remove: () => ({ code: cut(code, axis.range) }) });
      if (active) fields.push(...axisFields.map((field) => ({ ...field, id: `${axis.axis}-${field.id}`, label: `${name}の${field.label}` })));
    }
    for (const node of quadrants) items.push({ id: node.id, ...(model.quadrants[node.quadrant - 1]?.ast === node.id ? {} : { marks: [] }), kind: "領域", label: decode(node.label.text), shape: "box", main: "label", fields: [{ id: "label", label: "名前", type: "text", value: decode(node.label.text), set: (value) => changeLabel(node.label.range, value) }], remove: () => ({ code: cut(code, node.range) }) });
    points.forEach((node, index) => {
      const raw = textOf(code, node.range), afterLabel = node.classRange?.end ?? node.label.range.end;
      const coords = /^\s*:\s*\[\s*([+\-]?(?:\d*\.)?\d+)\s*,\s*([+\-]?(?:\d*\.)?\d+)\s*\]/.exec(code.slice(afterLabel, node.range.end));
      const own: Field[] = [{ id: "label", label: "名前", type: "text", value: decode(node.label.text), set(value) {
        if (!valid(value)) return null;
        const name = encode(value).replace(/#(\w+);/g, "&$1;"), nth = points.slice(0, index).filter((other) => other.name === name).length;
        return { code: put(code, node.label.range, label(value)), select: `pt:${astName(name)}${nth ? `@${nth + 1}` : ""}` };
      } }];
      if (coords) {
        const start = afterLabel + coords[0].indexOf("[") + 1;
        const nums = [...code.slice(start, afterLabel + coords[0].length - 1).matchAll(/[+\-]?(?:\d*\.)?\d+/g)];
        for (const [at, id] of ["x", "y"].entries()) own.push({ id, label: id === "x" ? "横の位置" : "縦の位置", type: "number", min: 0, max: 1, step: 0.01, value: String(Number(node[id])), set(value) {
          return value.trim() && Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 1 ? { code: put(code, { start: start + nums[at].index!, end: start + nums[at].index! + nums[at][0].length }, value) } : null;
        } });
      }
      const move = (at: number): Result => { const order = [...points]; [order[index], order[at]] = [order[at], order[index]]; const nth = order.slice(0, at).filter((other) => other.name === node.name).length; return { code: swap(code, node.range, points[at].range), select: `pt:${astName(node.name)}${nth ? `@${nth + 1}` : ""}` }; };
      items.push({ id: node.id, kind: "点", label: decode(node.label.text), shape: "box", main: "label", fields: own, remove: () => ({ code: cut(code, node.range) }),
        ...(index > 0 && textOf(code, points[index - 1].range) !== raw ? { up: () => move(index - 1) } : {}),
        ...(index < points.length - 1 && textOf(code, points[index + 1].range) !== raw ? { down: () => move(index + 1) } : {}),
      });
    });
    return { items, fields, adds: [
      { id: "point", label: "点", run() { const name = freeName(points.map((node) => decode(node.name)), "項目"); return { code: addLineAtEnd(code, `${label(name)}: [0.5, 0.5]`), select: `pt:${astName(name)}`, write: true }; } },
      ...[1, 2, 3, 4].filter((n) => !quadrants.some((node) => node.quadrant === n)).map((n) => ({ id: `quadrant-${n}`, label: ["右上の領域", "左上の領域", "左下の領域", "右下の領域"][n - 1], run: () => ({ code: addLineAtEnd(code, `quadrant-${n} 領域${n}`), select: `q:${n}`, write: true }) })),
      ...["x", "y"].filter((axis) => !axes.some((node) => node.axis === axis)).map((axis) => ({ id: `${axis}-axis`, label: axis === "x" ? "横軸" : "縦軸", run: () => ({ code: addLineAtEnd(code, `${axis}-axis 小さい --> 大きい`), select: `ax:${axis}`, write: true }) })),
    ] };
  },
};
