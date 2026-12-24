import { addLineAfter, addLineAtEnd, all, astName, cutAll, freeName, indentAt, put, rename, swap, textOf } from "./text.ts";
import type { Add, Ast, Driver, Field, Item, Result, Span } from "./types.ts";

interface Subset { ast: string; sets: string[]; size: number; label?: string }
interface TextNode { ast: string; id: string; sets: string[]; label?: string }
interface Member { name: string; range: Span }
const decode = (s: string): string => s.replace(/&(?:quot|amp|lt|gt|percnt|num|semi|#(\d+));/g, (s, n) => n ? String.fromCodePoint(Number(n)) : ({ "&quot;": '\"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&percnt;": "%", "&num;": "#", "&semi;": ";" }[s]!));
const encode = (s: string): string => s.replace(/[&"<>%#;]/g, (char) => ({ "&": "#amp;", '\"': "#quot;", "<": "#lt;", ">": "#gt;", "%": "#percnt;", "#": "#num;", ";": "#semi;" }[char]!));
const quote = (s: string) => `"${encode(s)}"`;
const valid = (s: string) => !!s && s === s.trim() && !/[\r\n]/.test(s);
const key = (names: string[]) => [...names].sort().join("\u0000");
const unionId = (names: string[]) => `union:${[...names].sort().map(astName).join("+")}`;

export const venn: Driver = {
  id: "venn", label: "ベン図", words: /^venn(?:-beta)?\b/, template: 'venn\n  title "チームの共通点"\n  set A["企画"]:12\n    text a["調査"]\n  set B["開発"]:10\n    text b["実装"]\n  union A,B["協力"]:3\n    text ab["設計"]',
  read(reading) {
    const { code, ast, model } = reading;
    if (!Array.isArray(model.subsets)) return null;
    const regions = all(ast, "Set", "Union"), sets = all(ast, "Set"), texts = all(ast, "Text"), title = all(ast, "Title").at(-1);
    const uniqueSets = sets.filter((set, index) => sets.findIndex((other) => other.name.name === set.name.name) === index);
    const subsets: Subset[] = model.subsets, textNodes: TextNode[] = model.textNodes;
    const dataOf = (node: Ast) => subsets.find((subset) => subset.ast === node.id)!;
    const reference = (name: string) => textOf(code, sets.find((set) => set.name.name === name)!.name.range);
    const parentOf = (node: Ast): Ast | undefined => {
      const data = textNodes.find((text) => text.ast === node.id);
      return data ? regions.filter((region) => region.range.start < node.range.start && key(dataOf(region).sets) === key(data.sets)).at(-1) : undefined;
    };
    const children = (region: Ast) => texts.filter((text) => parentOf(text) === region);
    const block = (node: Ast): Span => ({ start: node.range.start, end: children(node).filter((text) => text.indented && !regions.some((region) => region.range.start > node.range.start && region.range.start < text.range.start)).at(-1)?.range.end ?? node.range.end });
    const used = [...sets.map((node) => decode(node.name.name)), ...texts.map((node) => decode(node.name.name))];
    const items: Item[] = [];
    const labelField = (node: Ast, fallback: string): Field | null => {
      const start = node.name?.range.end ?? (node.members as Member[]).at(-1)!.range.end;
      const suffix = code.slice(start, node.range.end), found = /^\s*(\[(?:"[^"]*"|[^\]]*)\])?(?:\s*:\s*[+\-]?(?:\d+(?:\.\d+)?|\.\d+))?\s*$/.exec(suffix);
      if (!found) return null;
      const at = start + (found[1] ? suffix.indexOf(found[1]) : 0);
      return { id: "label", label: "表示名", type: "text", value: decode(node.label ?? fallback), set(value) {
        if (!valid(value)) return null;
        return { code: put(code, { start: at, end: at + (found[1]?.length ?? 0) }, `[${quote(value)}]`) };
      } };
    };
    const nameField = (node: Ast, kind: "set" | "text"): Field => ({ id: "name", label: "識別名", type: "text", value: decode(node.name.name), set(value) {
      const name = encode(value).replace(/#(\w+);/g, "&$1;");
      if (!valid(value) || [...sets, ...texts].some((other) => other.name.name === name && other.name.name !== node.name.name)) return null;
      const siblings = kind === "set" ? sets : texts, nth = siblings.slice(0, siblings.indexOf(node)).filter((other) => other.name.name === node.name.name).length;
      return { code: rename(reading, [kind], node.name.name, () => quote(value)), select: `${kind}:${astName(name)}${nth ? `@${nth + 1}` : ""}` };
    } });
    const addText = (region: Ast): Result => {
      const name = freeName(used, "text"), own = children(region), last = own.filter((text) => text.indented && text.range.start <= block(region).end).at(-1) ?? region;
      return { code: addLineAfter(code, last.range.end, `text ${quote(name)}["文字"]`, `${indentAt(code, region.range.start)}  `), select: `text:${name}`, write: true };
    };
    const addUnion = (names: string[]): Result => subsets.some((subset) => key(subset.sets) === key(names)) ? null : { code: addLineAtEnd(code, `union ${names.map(reference).join(",")}["共通部分"]`), select: unionId(names), write: true };
    const moveRegion = (node: Ast, other: Ast): Result => {
      const order = [...regions], a = order.indexOf(node), b = order.indexOf(other); [order[a], order[b]] = [order[b], order[a]];
      const defined = new Set<string>();
      for (const region of order) { if (region.type === "Set") defined.add(region.name.name); else if ((region.members as Member[]).some((member) => !defined.has(member.name))) return null; }
      const next = swap(code, block(node), block(other));
      const nth = order.slice(0, b).filter((other) => other.type === node.type && key(dataOf(other).sets) === key(dataOf(node).sets)).length;
      const base = node.type === "Set" ? `set:${astName(node.name.name)}` : unionId(dataOf(node).sets);
      return next !== code ? { code: next, select: `${base}${nth ? `@${nth + 1}` : ""}` } : null;
    };
    regions.forEach((node, index) => {
      const data = dataOf(node), isSet = node.type === "Set", display = decode(data.label ?? data.sets.join(" ∩ "));
      const label = labelField(node, isSet ? node.name.name : ""), fields: Field[] = label ? [label] : [];
      if (isSet) fields.push(nameField(node, "set"));
      const tail = textOf(code, node.range), size = /:\s*([+\-]?(?:\d+(?:\.\d+)?|\.\d+))\s*$/.exec(tail);
      fields.push({ id: "size", label: "大きさ", type: "number", min: 0, value: String(data.size), set(value) {
        if (!value.trim() || !Number.isFinite(Number(value)) || Number(value) < 0) return null;
        if (size) { const start = node.range.start + size.index + size[0].indexOf(size[1]); return { code: put(code, { start, end: start + size[1].length }, String(Number(value))) }; }
        return { code: put(code, { start: node.range.end, end: node.range.end }, `:${Number(value)}`) };
      } });
      if (!isSet) (node.members as Member[]).forEach((member, at) => fields.push({ id: `member-${at}`, label: `${at + 1}番の集合`, type: "select", value: member.name, choices: sets.filter((set) => set.range.start < node.range.start).filter((set, index, all) => all.findIndex((other) => other.name.name === set.name.name) === index).map((set) => ({ value: set.name.name, label: decode(set.label ?? set.name.name) })), set(value) {
        if (value === member.name) return { code };
        const names = (node.members as Member[]).map((entry, index) => index === at ? value : entry.name);
        if (new Set(names).size !== names.length || !sets.some((set) => set.name.name === value && set.range.start < node.range.start) || regions.some((region) => region !== node && key(dataOf(region).sets) === key(names))) return null;
        return { code: put(code, member.range, reference(value)), select: unionId(names) };
      } }));
      if (!isSet) fields.push({ id: "members", label: "構成する集合（1行に1つ）", type: "lines", value: (node.members as Member[]).map((member) => decode(member.name)).join("\n"), set(value) {
        const members = value.split(/\r?\n/).map((name) => uniqueSets.find((set) => decode(set.name.name) === name && set.range.start < node.range.start));
        if (members.length < 2 || members.some((member) => !member)) return null;
        const names = members.map((member) => member!.name.name);
        if (new Set(names).size !== names.length || regions.some((region) => region !== node && key(dataOf(region).sets) === key(names))) return key(names) === key(data.sets) ? { code } : null;
        const own = node.members as Member[];
        return { code: put(code, { start: own[0].range.start, end: own.at(-1)!.range.end }, names.map(reference).join(",")), select: unionId(names) };
      } });
      const adds: Add[] = [{ id: "text", label: "文字", run: () => addText(node) }];
      if (isSet) for (const other of uniqueSets) if (other.name.name !== node.name.name && !subsets.some((subset) => key(subset.sets) === key([node.name.name, other.name.name]))) adds.push({ id: `union-${other.id}`, label: `${decode(other.label ?? other.name.name)}との共通部分`, run: () => addUnion([node.name.name, other.name.name]) });
      items.push({ id: node.id, kind: isSet ? "集合" : "共通部分", label: display, shape: "box", main: label ? "label" : isSet ? "name" : undefined, fields, adds,
        remove() {
          const removed = isSet ? regions.filter((region) => dataOf(region).sets.includes(node.name.name)) : [node];
          const removedTexts = texts.filter((text) => removed.includes(parentOf(text)!) || isSet && textNodes.find((entry) => entry.ast === text.id)?.sets.includes(node.name.name));
          return { code: cutAll(code, [...removed, ...removedTexts].map((entry) => entry.range)) };
        },
        ...(index > 0 ? { up: () => moveRegion(node, regions[index - 1]) } : {}), ...(index < regions.length - 1 ? { down: () => moveRegion(node, regions[index + 1]) } : {}),
      });
    });
    for (const node of texts) {
      const data = textNodes.find((text) => text.ast === node.id), parent = parentOf(node), own = parent ? children(parent) : [], index = own.indexOf(node), label = labelField(node, node.name.name);
      const fields: Field[] = [...(label ? [label] : []), nameField(node, "text")];
      if (parent) fields.push({ id: "area", label: "置く場所", type: "select", value: parent.id, choices: regions.filter((region) => region.range.start < node.range.start).map((region) => ({ value: region.id, label: decode(dataOf(region).label ?? dataOf(region).sets.join(" ∩ ")) })), set(value) {
        const region = regions.find((region) => region.id === value && region.range.start < node.range.start);
        if (!region) return null;
        if (region === parent) return { code };
        const at = block(region).end;
        if (at >= node.range.start) return null;
        const source = cutAll(code, [node.range]);
        const nth = texts.filter((other) => other !== node && other.name.name === node.name.name && other.range.start <= at).length;
        return { code: addLineAfter(source, at, `text ${code.slice(node.name.range.start, node.range.end)}`, `${indentAt(code, region.range.start)}  `), select: `text:${astName(node.name.name)}${nth ? `@${nth + 1}` : ""}` };
      } });
      const moveText = (other: Ast): Result => {
        if (node.indented !== other.indented || node.indented && regions.some((region) => region.range.start > Math.min(node.range.start, other.range.start) && region.range.start < Math.max(node.range.start, other.range.start))) return null;
        const order = [...texts], a = order.indexOf(node), b = order.indexOf(other); [order[a], order[b]] = [order[b], order[a]];
        const nth = order.slice(0, b).filter((entry) => entry.name.name === node.name.name).length;
        return { code: swap(code, node.range, other.range), select: `text:${astName(node.name.name)}${nth ? `@${nth + 1}` : ""}` };
      };
      items.push({ id: node.id, ...(data ? {} : { marks: [] }), kind: "文字", label: decode(node.label ?? node.name.name), shape: "box", parent: parent?.id, main: label ? "label" : "name", fields, remove: () => ({ code: cutAll(code, [node.range]) }),
        ...(index > 0 && textOf(code, node.range) !== textOf(code, own[index - 1].range) ? { up: () => moveText(own[index - 1]) } : {}),
        ...(index >= 0 && index < own.length - 1 && textOf(code, node.range) !== textOf(code, own[index + 1].range) ? { down: () => moveText(own[index + 1]) } : {}),
      });
    }
    const front = /^\s*---[^\n]*\n([\s\S]*?)\n---/.exec(code), frontTitle = front && /^title:[ \t]*(.*)$/m.exec(front[1]);
    const frontSpan = front && frontTitle ? { start: front[0].indexOf(front[1]) + frontTitle.index, end: front[0].indexOf(front[1]) + frontTitle.index + frontTitle[0].length } : null;
    return { items, fields: [{ id: "title", label: "題", type: "text", value: decode(model.title ?? ""), set(value) {
      if (value !== value.trim() || /[\r\n]/.test(value)) return null;
      if (!value) { const next = cutAll(code, all(ast, "Title").map((node) => node.range)); return { code: frontSpan ? put(next, frontSpan, 'title: ""') : next }; }
      if (!title && frontSpan) return { code: put(code, frontSpan, `title: ${JSON.stringify(value)}`) };
      return { code: title ? put(code, title.range, value ? `title ${quote(value)}` : "") : value ? addLineAtEnd(code, `title ${quote(value)}`) : code };
    } }], adds: [
      { id: "set", label: "集合", run() { const name = freeName(used, "集合"); return { code: addLineAtEnd(code, `set ${quote(name)}["集合"]:10`), select: `set:${name}`, write: true }; } },
      ...[...new Set([2, 3, uniqueSets.length])].filter((count) => count >= 2 && uniqueSets.length >= count).filter((count) => !subsets.some((subset) => key(subset.sets) === key(uniqueSets.slice(0, count).map((node) => node.name.name)))).map((count) => ({ id: `union-${count}`, label: count === 2 ? "共通部分" : `${count}集合の共通部分`, run: () => addUnion(uniqueSets.slice(0, count).map((node) => node.name.name)) })),
    ] };
  },
};
