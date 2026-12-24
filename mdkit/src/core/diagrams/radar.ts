import { addLineAfter, addLineAtEnd, all, astName, cut, cutAll, freeName, lineStart, put, rename, splice, swap, textOf } from "./text.ts";
import type { Ast, Driver, Field, Item, Result, Span } from "./types.ts";

const decode = (s: string): string => s.replace(/&(?:quot|amp|lt|gt|percnt|num|semi|#(\d+));/g, (s, n) => n ? String.fromCodePoint(Number(n)) : ({ "&quot;": '\"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&percnt;": "%", "&num;": "#", "&semi;": ";" }[s]!));
const encode = (s: string): string => s.replace(/[&"<>%#;]/g, (char) => ({ "&": "#amp;", '\"': "#quot;", "<": "#lt;", ">": "#gt;", "%": "#percnt;", "#": "#num;", ";": "#semi;" }[char]!));
const quote = (s: string): string => JSON.stringify(encode(s));
const numeric = (s: string) => s.trim() !== "" && Number.isFinite(Number(s));
const nameOK = (s: string) => /^[A-Za-z_](?:[\w-]*[\w])?$/.test(s) && !/^(axis|curve|title|accTitle|accDescr|showLegend|ticks|max|min|graticule|circle|polygon|true|false|radar-beta)/.test(s);

export const radar: Driver = {
  id: "radar", label: "レーダーチャート", words: /^radar(?:-beta)?\b/, template: 'radar\n  title 能力の比較\n  axis a["知識"], b["技術"], c["経験"]\n  curve first["計画 A"]{3, 4, 2}\n  curve second["計画 B"]{4, 2, 3}\n  max 5\n  min 0',
  read(reading) {
    const { code, ast, model } = reading, header = all(ast, "Header")[0];
    if (!header) return null;
    const axes = all(ast, "Axis"), curves = all(ast, "Curve"), options = all(ast, "Option"), title = all(ast, "Title").at(-1);
    const items: Item[] = [];
    const listSpan = (node: Ast, siblings: Ast[]): Span | null => {
      const index = siblings.indexOf(node), previous = siblings[index - 1], next = siblings[index + 1];
      if (next && /^\s*,\s*$/.test(code.slice(node.range.end, next.range.start))) return { start: node.range.start, end: next.range.start };
      if (previous && /^\s*,\s*$/.test(code.slice(previous.range.end, node.range.start))) return { start: previous.range.end, end: node.range.end };
      const start = lineStart(code, node.range.start), prefix = code.slice(start, node.range.start);
      const match = /^[ \t]*(axis|curve)[ \t]+$/.exec(prefix);
      return match ? { start: start + prefix.indexOf(match[1]), end: node.range.end } : null;
    };
    const entryFor = (curve: Ast, index: number) => (curve.children ?? []).find((node, at) => node.axis === undefined ? at === index : node.axis === axes[index].name);
    const complete = curves.every((curve) => curve.children?.length === axes.length && axes.every((_, index) => entryFor(curve, index)));
    const labelField = (node: Ast): Field => ({ id: "label", label: "名前", type: "text", value: decode(node.label ?? node.name), set(value) {
      if (!value || value !== value.trim() || /[\r\n]/.test(value)) return null;
      const end = node.type === "Curve" ? code.indexOf("{", node.nameRange.end) : node.range.end;
      if (end < node.nameRange.end || !/^\s*(?:\[(?:"(?:[^"\\]|\\.)*"|[^\]]*)\])?\s*$/.test(code.slice(node.nameRange.end, end))) return null;
      return { code: put(code, { start: node.nameRange.end, end }, `[${quote(value)}]`) };
    } });
    const nameField = (node: Ast, siblings: Ast[], kind: string): Field => ({ id: "name", label: "識別名", type: "text", value: node.name, set(value) {
      if (!nameOK(value) || siblings.some((other) => other.name === value && other.name !== node.name)) return null;
      const nth = siblings.slice(0, siblings.indexOf(node)).filter((other) => other.name === node.name).length;
      return { code: rename(reading, [kind], node.name, () => value), select: `${kind}:${astName(value)}${nth ? `@${nth + 1}` : ""}` };
    } });
    const addAxis = (): Result => {
      if (!complete) return null;
      const name = freeName(axes.map((node) => node.name), "item");
      const changes = curves.map((curve) => ({ start: curve.range.end - 1, end: curve.range.end - 1, text: `${curve.children?.length ? ", " : ""}${curve.children?.[0]?.axis !== undefined ? `${name}: ` : ""}0` }));
      return { code: addLineAtEnd(splice(code, changes), `axis ${name}["項目"]`), select: `axis:${name}`, write: true };
    };
    axes.forEach((node, index) => {
      const move = (otherIndex: number): Result => {
        if (!complete) return null;
        const other = axes[otherIndex], changes = [{ ...node.range, text: textOf(code, other.range) }, { ...other.range, text: textOf(code, node.range) }];
        for (const curve of curves) if (curve.children?.[0]?.axis === undefined) { const a = entryFor(curve, index)!, b = entryFor(curve, otherIndex)!; changes.push({ ...a.range, text: textOf(code, b.range) }, { ...b.range, text: textOf(code, a.range) }); }
        const next = splice(code, changes);
        const order = [...axes]; [order[index], order[otherIndex]] = [order[otherIndex], order[index]];
        const nth = order.slice(0, otherIndex).filter((other) => other.name === node.name).length;
        return next !== code ? { code: next, select: `axis:${astName(node.name)}${nth ? `@${nth + 1}` : ""}` } : null;
      };
      items.push({ id: node.id, kind: "軸", label: decode(node.label ?? node.name), shape: "box", main: "label", fields: [labelField(node), nameField(node, axes, "axis")],
        remove(): Result {
          if (!complete || axes.length < 2) return null;
          const span = listSpan(node, axes);
          if (!span) return null;
          const changes = curves.map((curve) => { const entry = entryFor(curve, index)!, entries = curve.children!, at = entries.indexOf(entry), previous = entries[at - 1], next = entries[at + 1]; return { start: next ? entry.range.start : previous ? previous.range.end : entry.range.start, end: next ? next.range.start : entry.range.end, text: "" }; });
          const next = splice(code, [...changes, { ...span, text: "" }]);
          return { code: next };
        },
        ...(index > 0 ? { up: () => move(index - 1) } : {}), ...(index < axes.length - 1 ? { down: () => move(index + 1) } : {}),
      });
    });
    curves.forEach((node, index) => {
      const data = model.curves.find((curve: { astId: string }) => curve.astId === node.id);
      const entries = node.children ?? [];
      const valueFields: Field[] = entries.map((entry, at) => ({ id: `value-${at}`, label: decode(axes[entry.axis === undefined ? at : axes.findIndex((axis) => axis.name === entry.axis)]?.label ?? entry.axis ?? axes[at]?.name ?? `値${at + 1}`), type: "number", value: String(entry.value), set: (value) => numeric(value) ? { code: put(code, entry.valueRange, String(Number(value))) } : null }));
      const drawn = data && data.entries.length === axes.length;
      const move = (at: number): Result => { const order = [...curves]; [order[index], order[at]] = [order[at], order[index]]; const nth = order.slice(0, at).filter((other) => other.name === node.name).length; return { code: swap(code, node.range, curves[at].range), select: `curve:${astName(node.name)}${nth ? `@${nth + 1}` : ""}` }; };
      items.push({ id: node.id, ...(drawn ? {} : { marks: [] }), kind: "系列", label: decode(node.label ?? node.name), shape: "box", main: "label", fields: [labelField(node), nameField(node, curves, "curve"), ...valueFields],
        remove: () => { const span = listSpan(node, curves); return span ? { code: cut(code, span) } : null; },
        ...(index > 0 && textOf(code, node.range) !== textOf(code, curves[index - 1].range) ? { up: () => move(index - 1) } : {}),
        ...(index < curves.length - 1 && textOf(code, node.range) !== textOf(code, curves[index + 1].range) ? { down: () => move(index + 1) } : {}),
      });
    });
    const front = /^\s*---[^\n]*\n([\s\S]*?)\n---/.exec(code), frontTitle = front && /^title:[ \t]*(.*)$/m.exec(front[1]);
    const fields: Field[] = [{ id: "title", label: "題", type: "text", value: decode(model.title ?? ""), set(value) {
      if (/[\r\n]/.test(value) || value !== value.trim()) return null;
      if (!value) { const next = cutAll(code, all(ast, "Title").map((node) => node.range)); if (!front || !frontTitle) return { code: next }; const start = front[0].indexOf(front[1]) + frontTitle.index; return { code: put(next, { start, end: start + frontTitle[0].length }, 'title: ""') }; }
      if (title) return { code: put(code, title.range, value ? `title ${encode(value)}` : "") };
      if (front && frontTitle) { const start = front[0].indexOf(front[1]) + frontTitle.index; return { code: put(code, { start, end: start + frontTitle[0].length }, `title: ${JSON.stringify(value)}`) }; }
      return { code: value ? addLineAfter(code, header.range.end, `title ${encode(value)}`, "  ") : code };
    } }];
    const option = (name: string, value: string): Result => { const node = options.filter((node) => node.name === name).at(-1); return { code: node ? put(code, node.valueRange, value) : addLineAtEnd(code, `${name} ${value}`) }; };
    for (const [id, label] of [["min", "最小値"], ["max", "最大値"], ["ticks", "目盛りの数"]]) fields.push({ id, label, type: "number", ...(id === "ticks" ? { min: 1, max: 32, step: 1 } : {}), value: model.options[id] === null ? "" : String(model.options[id]), set(value) {
      if (id === "max" && value === "") { const nodes = options.filter((node) => node.name === id); return { code: nodes.sort((a, b) => b.range.start - a.range.start).reduce((source, node) => cut(source, node.range), code) }; }
      return numeric(value) && (id !== "ticks" || Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 32) ? option(id, String(Number(value))) : null;
    } });
    fields.push({ id: "showLegend", label: "凡例", type: "check", value: model.options.showLegend ? "true" : "", set: (value) => option("showLegend", value ? "true" : "false") }, { id: "graticule", label: "目盛りの形", type: "select", choices: [{ value: "circle", label: "円" }, { value: "polygon", label: "多角形" }], value: model.options.graticule, set: (value) => ["circle", "polygon"].includes(value) ? option("graticule", value) : null });
    return { items, fields, adds: [{ id: "axis", label: "軸", run: addAxis }, { id: "curve", label: "系列", run() { if (!axes.length) return null; const name = freeName(curves.map((node) => node.name), "series"); return { code: addLineAtEnd(code, `curve ${name}["系列"]{${axes.map(() => "0").join(", ")}}`), select: `curve:${name}`, write: true }; } }] };
  },
};
