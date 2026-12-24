import { addLineAfter, addLineAtEnd, all, cut, cutAll, freeName, put, splice, swap, textOf } from "./text.ts";
import type { Change } from "./text.ts";
import type { Ast, Driver, Field, Item, Result, Span } from "./types.ts";

interface Point { value: string; label?: string; range: Span }
interface Category { text: string; range: Span }
const decode = (s: string): string => s.replace(/&(?:quot|amp|lt|gt|percnt|num|semi|#(\d+));/g, (s, n) => n ? String.fromCodePoint(Number(n)) : ({ "&quot;": '\"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&percnt;": "%", "&num;": "#", "&semi;": ";" }[s]!));
const encode = (s: string): string => s.replace(/[&"<>%#;]/g, (char) => ({ "&": "#amp;", '\"': "#quot;", "<": "#lt;", ">": "#gt;", "%": "#percnt;", "#": "#num;", ";": "#semi;" }[char]!));
const quote = (s: string) => `"${encode(s)}"`;
const numeric = (s: string) => s.trim() !== "" && Number.isFinite(Number(s));
const textOK = (s: string) => s === s.trim() && !/[\r\n]/.test(s);

export const xychart: Driver = {
  id: "xychart", label: "棒・折れ線グラフ", words: /^xychart(?:-beta)?\b/, template: 'xychart\n  title "月ごとの比較"\n  x-axis "月" ["一月", "二月", "三月"]\n  y-axis "件数" 0 --> 10\n  bar "計画" [3, 5, 7]\n  line "実績" [2, 6, 8]',
  read({ code, ast, model }) {
    const header = all(ast, "Header")[0];
    if (!header) return null;
    const axes = all(ast, "Axis"), plots = all(ast, "Plot"), title = all(ast, "Title").at(-1), x = axes.find((node) => node.id === model.xAxis.ast);
    const items: Item[] = [];
    const valuesRange = (node: Ast): Span | null => {
      const start = code.indexOf("[", node.name?.range.end ?? node.range.start), end = node.range.end - 1;
      return start >= node.range.start && start < end && code[end] === "]" ? { start: start + 1, end } : null;
    };
    const listChanges = (spans: Span[], range: Span, values: string[]): Change[] | null => {
      const changes = spans.slice(0, values.length).flatMap((span, index) => textOf(code, span) === values[index] ? [] : [{ ...span, text: values[index] }]);
      if (values.length > spans.length) { const at = spans.at(-1)?.end ?? range.start; changes.push({ start: at, end: at, text: `${spans.length ? ", " : ""}${values.slice(spans.length).join(", ")}` }); }
      if (values.length < spans.length) { const start = values.length ? spans[values.length - 1].end : range.start, end = spans.at(-1)!.end; if (/%%/.test(code.slice(start, end))) return null; changes.push({ start, end, text: "" }); }
      return changes;
    };
    const categoriesField = (node: Ast): Field => ({ id: "categories", label: "項目（1行に1つ）", type: "lines", value: (node.categories as Category[]).map((category) => decode(category.text)).join("\n"), set(value): Result {
      const names = value.split(/\r?\n/);
      if (!names.length || names.some((name) => !name || !textOK(name))) return null;
      const old = (node.categories as Category[]).map((category) => decode(category.text));
      const used = new Set<number>(), order = names.map((name) => { const at = old.findIndex((other, index) => name === other && !used.has(index)); if (at >= 0) used.add(at); return at; });
      if (names.length <= old.length) order.forEach((at, index) => { if (at >= 0) return; const next = old.findIndex((_, index) => !used.has(index)); if (next >= 0) { order[index] = next; used.add(next); } });
      const categories: Category[] = node.categories;
      const changes = listChanges(categories.map((category) => category.range), { start: node.bandRange.start + 1, end: node.bandRange.end - 1 }, names.map((name, index) => old[order[index]] === name ? textOf(code, categories[order[index]].range) : quote(name)));
      if (!changes) return null;
      for (const plot of node.id === model.xAxis.ast ? plots : []) {
        const range = valuesRange(plot), points: Point[] = plot.points;
        if (!range || points.length !== old.length) return null;
        const edits = listChanges(points.map((point) => point.range), range, order.map((at) => at < 0 ? "0" : textOf(code, points[at].range)));
        if (!edits) return null;
        changes.push(...edits);
      }
      return { code: splice(code, changes) };
    } });
    const axisFields = (node: Ast): Field[] => {
      const data = node.data ? { min: Number(node.data.min), max: Number(node.data.max) } : node.axis === "x" ? model.xAxis : model.yAxis;
      const fields: Field[] = [{ id: "title", label: "名前", type: "text", value: decode(node.title?.text ?? ""), set(value) {
        if (!textOK(value)) return null;
        const at = node.range.start + 6;
        return { code: node.title ? put(code, node.title.range, quote(value)) : value ? put(code, { start: at, end: at }, ` ${quote(value)}`) : code };
      } }];
      if (node.categories) fields.push(categoriesField(node));
      else for (const [id, label] of [["min", "最小値"], ["max", "最大値"]]) fields.push({ id, label, type: "number", value: String(data[id]), set(value) {
        if (!numeric(value)) return null;
        const min = id === "min" ? Number(value) : data.min, max = id === "max" ? Number(value) : data.max;
        if (min >= max) return null;
        if (!node.data) return { code: put(code, { start: node.range.end, end: node.range.end }, ` ${min} --> ${max}`) };
        const raw = textOf(code, node.data.range), match = /^(\s*)([+\-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+\-]?\d+)?)(\s*-->\s*)([+\-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+\-]?\d+)?)\s*$/.exec(raw);
        if (!match) return null;
        const start = node.data.range.start + match[1].length + (id === "min" ? 0 : match[2].length + match[3].length);
        return { code: put(code, { start, end: start + match[id === "min" ? 2 : 4].length }, String(Number(value))) };
      } });
      return fields;
    };
    const front = /^\s*---[^\n]*\n([\s\S]*?)\n---/.exec(code), frontTitle = front && /^title:[ \t]*(.*)$/m.exec(front[1]);
    const frontSpan = front && frontTitle ? { start: front[0].indexOf(front[1]) + frontTitle.index, end: front[0].indexOf(front[1]) + frontTitle.index + frontTitle[0].length } : null;
    const fields: Field[] = [
      { id: "title", label: "題", type: "text", value: decode(model.title ?? ""), set(value) {
        if (!textOK(value)) return null;
        if (!value) { const next = cutAll(code, all(ast, "Title").map((node) => node.range)); return { code: frontSpan ? put(next, frontSpan, 'title: ""') : next }; }
        if (!title && frontSpan) return { code: put(code, frontSpan, `title: ${JSON.stringify(value)}`) };
        return { code: title ? put(code, title.range, value ? `title ${quote(value)}` : "") : value ? addLineAfter(code, header.range.end, `title ${quote(value)}`, "  ") : code };
      } },
      { id: "direction", label: "向き", type: "select", value: model.orientation ?? "vertical", choices: [{ value: "vertical", label: "縦" }, { value: "horizontal", label: "横" }], set(value) {
        const word = /^(xychart(?:-beta)?)/.exec(textOf(code, header.range));
        return word && ["vertical", "horizontal"].includes(value) ? { code: put(code, header.range, `${word[1]} ${value}`) } : null;
      } },
    ];
    for (const node of axes) {
      const own = axisFields(node), name = node.axis === "x" ? "横軸" : "縦軸";
      const active = node.id === (node.axis === "x" ? model.xAxis : model.yAxis).ast;
      items.push({ id: node.id, ...(active ? {} : { marks: [] }), kind: name, label: decode(node.title?.text ?? name), shape: "box", main: "title", fields: own });
      if (active) fields.push(...own.map((field) => ({ ...field, id: `${node.axis}-${field.id}`, label: `${name}の${field.label}` })));
    }
    plots.forEach((node, index) => {
      const data = model.plots.find((plot: { ast: string }) => plot.ast === node.id), points: Point[] = node.points;
      const own: Field[] = [{ id: "name", label: "系列名", type: "text", value: decode(node.name?.text ?? ""), set(value) {
        if (!textOK(value)) return null;
        const at = node.range.start + node.kind.length;
        return { code: node.name ? put(code, node.name.range, quote(value)) : value ? put(code, { start: at, end: at }, ` ${quote(value)}`) : code };
      } }, { id: "kind", label: "種類", type: "select", value: node.kind, choices: [{ value: "bar", label: "棒" }, { value: "line", label: "折れ線" }], set: (value) => ["bar", "line"].includes(value) ? { code: put(code, { start: node.range.start, end: node.range.start + node.kind.length }, value) } : null }];
      own.push({ id: "values", label: "値（1行に1つ）", type: "lines", value: points.map((point) => String(Number(point.value))).join("\n"), set(value) {
        const values = value.split(/\r?\n/), range = valuesRange(node);
        if (!range || values.some((value) => !numeric(value)) || x?.categories && values.length !== x.categories.length) return null;
        const edits = listChanges(points.map((point) => point.range), range, values.map((value, at) => `${Number(value)}${points[at] ? textOf(code, points[at].range).slice(points[at].value.length) : ""}`));
        return edits ? { code: splice(code, edits) } : null;
      } });
      points.forEach((point, at) => {
        own.push({ id: `value-${at}`, label: decode(x?.categories?.[at]?.text ?? `値${at + 1}`), type: "number", value: String(Number(point.value)), set(value) {
          if (!numeric(value)) return null;
          const raw = textOf(code, point.range), number = /^[+\-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+\-]?\d+)?/.exec(raw);
          return number ? { code: put(code, { start: point.range.start, end: point.range.start + number[0].length }, String(Number(value))) } : null;
        } });
        if (node.kind === "line") own.push({ id: `label-${at}`, label: `${at + 1}番の注記`, type: "text", value: decode(point.label ?? ""), set(value) {
          if (!textOK(value)) return null;
          const raw = textOf(code, point.range), number = /^[+\-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+\-]?\d+)?/.exec(raw);
          return number ? { code: put(code, { start: point.range.start + number[0].length, end: point.range.end }, value ? ` ${quote(value)}` : "") } : null;
        } });
      });
      items.push({ id: node.id, ...(data ? {} : { marks: [] }), kind: "系列", label: decode(node.name?.text ?? "") || (node.kind === "bar" ? "棒" : "折れ線"), shape: "box", main: "name", fields: own,
        remove: () => plots.length > 1 ? { code: cut(code, node.range) } : null,
        ...(index > 0 && textOf(code, node.range) !== textOf(code, plots[index - 1].range) ? { up: () => ({ code: swap(code, plots[index - 1].range, node.range), select: `plot:${index}` }) } : {}),
        ...(index < plots.length - 1 && textOf(code, node.range) !== textOf(code, plots[index + 1].range) ? { down: () => ({ code: swap(code, node.range, plots[index + 1].range), select: `plot:${index + 2}` }) } : {}),
      });
    });
    return { items, fields, adds: [
      ...["bar", "line"].map((kind) => ({ id: kind, label: kind === "bar" ? "棒の系列" : "折れ線の系列", run() { const name = freeName(plots.map((node) => decode(node.name?.text ?? "")), "系列"), count = x?.categories?.length ?? plots[0]?.points.length ?? 3; return { code: addLineAtEnd(code, `${kind} ${quote(name)} [${Array.from({ length: count }, () => "0").join(", ")}]`), select: `plot:${plots.length + 1}`, write: true }; } })),
      ...["x", "y"].filter((axis) => !axes.some((node) => node.axis === axis)).map((axis) => ({ id: `${axis}-axis`, label: axis === "x" ? "横軸" : "縦軸", run: () => ({ code: addLineAtEnd(code, `${axis}-axis "${axis === "x" ? "項目" : "値"}" 0 --> ${Math.max(10, plots[0]?.points.length ?? 0)}`), select: `${axis}-axis`, write: true }) })),
    ] };
  },
};
