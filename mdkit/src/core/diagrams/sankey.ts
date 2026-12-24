import { addLineAtEnd, all, astName, cutAll, freeName, put, rename, splice, swap, textOf } from "./text.ts";
import type { Ast, Driver, Field, Item, Result } from "./types.ts";

const csv = (value: string) => `"${value.replace(/"/g, '""')}"`;
// この構文の名前は印字可能な ASCII だけで、実体による日本語表記も受け付けない。
const nameOK = (value: string) => !!value && value === value.trim() && /^[\x20-\x7e]+$/.test(value) && !/#[^;\s]*;/.test(value);

export const sankey: Driver = {
  id: "sankey", label: "サンキー図", words: /^sankey(?:-beta)?\b/, template: '---\ntitle: "流れの内訳"\n---\nsankey\nSource,Process,10\nProcess,Output,7\nProcess,Loss,3',
  read(reading) {
    const { code, ast, model } = reading;
    if (!Array.isArray(model.nodes) || !Array.isArray(model.links)) return null;
    const links = all(ast, "Link"), nodes: { id: string; ast: string }[] = model.nodes;
    const items: Item[] = [];
    const names = new Map(nodes.map((node) => [node.ast, node.id]));
    const nodeId = (name: string) => nodes.find((node) => node.id === name)?.ast;
    const acyclic = (edges: [string, string][]) => {
      const active = new Set<string>(), done = new Set<string>();
      const visit = (name: string): boolean => { if (active.has(name)) return false; if (done.has(name)) return true; active.add(name); for (const [from, to] of edges) if (from === name && !visit(to)) return false; active.delete(name); done.add(name); return true; };
      return edges.every(([from]) => visit(from));
    };
    const pairs = (except?: Ast): [string, string][] => links.filter((link) => link !== except).map((link) => [link.source.text, link.target.text]);
    const selected = (from: string, to: string, before: Ast[]) => { const nth = before.filter((link) => link.source.text === from && link.target.text === to).length; return `link:${astName(from)}->${astName(to)}${nth ? `@${nth + 1}` : ""}`; };
    const change = (link: Ast, from: string, to: string): Result => {
      if (!nodes.some((node) => node.id === from) || !nodes.some((node) => node.id === to) || !acyclic([...pairs(link), [from, to]])) return null;
      const remaining = new Set(pairs(link).flat()); remaining.add(from); remaining.add(to);
      if (nodes.some((node) => !remaining.has(node.id))) return null;
      return { code: splice(code, [{ ...link.source.range, text: csv(from) }, { ...link.target.range, text: csv(to) }]), select: selected(from, to, links.slice(0, links.indexOf(link))) };
    };
    const addFrom = (from?: string): Result => {
      const source = from ?? freeName(nodes.map((node) => node.id), "Source"), target = freeName([...nodes.map((node) => node.id), source], "Item");
      return { code: addLineAtEnd(code, `${csv(source)},${csv(target)},1`, ""), select: `node:${astName(target)}`, write: true };
    };
    for (const node of nodes) items.push({ id: node.ast, kind: "場所", label: node.id, shape: "box", main: "name", connects: true, fields: [{ id: "name", label: "名前", type: "text", value: node.id, set(value) {
      if (!nameOK(value) || nodes.some((other) => other !== node && other.id === value)) return null;
      return { code: rename(reading, ["node"], node.id, () => csv(value)), select: `node:${astName(value)}` };
    } }], adds: [{ id: "node", label: "流れ先", run: () => addFrom(node.id) }], remove() { const removed = links.filter((link) => link.source.text === node.id || link.target.text === node.id); return removed.length < links.length ? { code: cutAll(code, removed.map((link) => link.range)) } : null; } });
    links.forEach((link, index) => {
      const from = link.source.text, to = link.target.text;
      const data = model.links.find((entry: { ast: string }) => entry.ast === link.id);
      const choices = nodes.map((node) => ({ value: node.id, label: node.id }));
      const move = (at: number): Result => { const order = [...links]; [order[index], order[at]] = [order[at], order[index]]; return { code: swap(code, link.range, links[at].range), select: selected(from, to, order.slice(0, at)) }; };
      items.push({ id: link.id, kind: "流れ", label: `${from} → ${to}`, shape: "line", from: nodeId(from), to: nodeId(to), main: "value", fields: [
        { id: "value", label: "量", type: "number", min: 0, value: String(data.value), set: (value) => value.trim() && Number.isFinite(Number(value)) && Number(value) >= 0 ? { code: put(code, link.value.range, String(Number(value))) } : null },
        { id: "from", label: "流れ元", type: "select", value: from, choices, set: (value) => change(link, value, to) },
        { id: "to", label: "流れ先", type: "select", value: to, choices, set: (value) => change(link, from, value) },
      ], remove: () => links.length > 1 ? { code: cutAll(code, [link.range]) } : null, reverse: () => change(link, to, from), attach: (end, target) => { const name = names.get(target); return name === undefined ? null : change(link, end === "from" ? name : from, end === "to" ? name : to); },
        ...(index > 0 && textOf(code, link.range) !== textOf(code, links[index - 1].range) ? { up: () => move(index - 1) } : {}),
        ...(index < links.length - 1 && textOf(code, link.range) !== textOf(code, links[index + 1].range) ? { down: () => move(index + 1) } : {}),
      });
    });
    const front = /^\s*---[^\n]*\n([\s\S]*?)\n---/.exec(code), title = front && /^title:[ \t]*(.*)$/m.exec(front[1]);
    const fields: Field[] = [{ id: "title", label: "題", type: "text", value: title ? (() => { try { return JSON.parse(title[1]); } catch { return title[1].replace(/^'(.*)'$/, "$1"); } })() : "", set(value) {
      if (/[\r\n]/.test(value)) return null;
      if (front && title) { const start = front[0].indexOf(front[1]) + title.index; return { code: put(code, { start, end: start + title[0].length }, `title: ${JSON.stringify(value)}`) }; }
      return { code: front ? put(code, { start: front[0].lastIndexOf("\n---"), end: front[0].lastIndexOf("\n---") }, `\ntitle: ${JSON.stringify(value)}`) : `---\ntitle: ${JSON.stringify(value)}\n---\n${code}` };
    } }];
    return { items, fields, adds: [{ id: "node", label: "場所と流れ", run: () => addFrom() }], links: [{ value: "flow", label: "流れ" }], connect(fromId, toId) {
      const from = names.get(fromId), to = names.get(toId);
      return from !== undefined && to !== undefined && acyclic([...pairs(), [from, to]]) ? { code: addLineAtEnd(code, `${csv(from)},${csv(to)},1`, ""), select: selected(from, to, links) } : null;
    } };
  },
};
