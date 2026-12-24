import { addLineAfter, addLineAtEnd, all, astName, cut, cutAll, freeName, indentAt, put, rename, splice, swap, textOf } from "./text.ts";
import type { Add, Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

interface Value { value: string; range: Span }
interface NumberValue { value: number; range: Span }
interface Node { id: string; label: string; x: number; y: number; astId: string; inPipeline: boolean; isPipelineParent: boolean }
const strategies: Choice[] = [["", "指定なし"], ["build", "作る"], ["buy", "買う"], ["outsource", "外注"], ["market", "市場"]].map(([value, label]) => ({ value, label }));
const lines: Choice[] = [["->", "依存"], ["-->", "依存（長い線）"], ["-.->", "破線"], ["+>", "流れ"], ["+<", "逆向きの流れ"], ["+<>", "双方向の流れ"]].map(([value, label]) => ({ value, label }));
const string = (value: string) => /[\r\n\u0000-\u001f]/.test(value) ? null : JSON.stringify(value);
const decimal = (value: string, max = 100): string | null => {
  const number = Number(value);
  if (!value.trim() || !Number.isFinite(number) || number < 0 || number > max) return null;
  const text = String(number), [coefficient, exponent] = text.split("e");
  if (!exponent) return Number.isInteger(number) ? `${text}.0` : text;
  const digits = coefficient.replace(".", ""), point = (coefficient.includes(".") ? coefficient.indexOf(".") : coefficient.length) + Number(exponent);
  return point <= 0 ? `0.${"0".repeat(-point)}${digits}` : `${digits.slice(0, point)}.${digits.slice(point)}`;
};

export const wardley: Driver = {
  id: "wardley", label: "ウォードリーマップ", words: /^wardley(?:-beta)?\b/, template: 'wardley\n  title 価値のつながり\n  anchor "利用者" [0.9, 0.8]\n  component "サービス" [0.6, 0.5] (build)\n  "利用者" -> "サービス"\n  evolve "サービス" 0.8',
  read(reading) {
    const { code, ast, model } = reading;
    const header = all(ast, "Header")[0], title = all(ast, "Title").at(-1), size = all(ast, "Size").at(-1), evolution = all(ast, "Evolution").at(-1);
    if (!header) return null;
    const nodes: Node[] = model.nodes, mentions = all(ast, "Anchor", "Component", "PipelineComponent"), pipelines = all(ast, "Pipeline"), links = all(ast, "Link"), evolves = all(ast, "Evolve");
    const parentOf = (node: Ast) => pipelines.find((group) => (group.children ?? []).includes(node));
    const nameOf = (node: Ast): string => node.type === "PipelineComponent" ? `${parentOf(node)!.parent.value}_${node.name.value}` : node.name.value;
    const own = (node: Node) => mentions.filter((mention) => nameOf(mention) === node.id);
    const byId = (id: string) => nodes.find((node) => node.astId === id);
    const resolve = (name: string) => nodes.find((node) => node.id === name) ?? nodes.find((node) => node.label === name);
    const used = mentions.map((node) => node.name.value);
    const numberField = (id: string, label: string, value: NumberValue, max = 100): Field => ({ id, label, type: "number", value: String(value.value), min: 0, max, step: 0.01, set(text) {
      const next = decimal(text, max); return next === null ? null : { code: put(code, value.range, next) };
    } });
    const tokens: Value[] = all(ast, "Anchor", "Component", "PipelineComponent", "Evolve", "Accelerator", "Deaccelerator").map((node) => node.name);
    for (const link of links) tokens.push(link.from, link.to);
    for (const pipeline of pipelines) tokens.push(pipeline.parent);
    // パイプラインの参照名は親と子を結んだ一語。部分の名前変更も一語の引用符にまとめる。
    const renameNode = (old: string, value: string): string | null => {
      if (!value || string(value) === null || value !== old && used.includes(value)) return null;
      const symbols = reading.symbols.filter((symbol) => symbol.kind === "node" && symbol.name === old), texts = new Map<number, string>();
      const ids = new Map<string, string>();
      for (const node of nodes) {
        const mention = own(node).at(-1), parent = mention && parentOf(mention);
        if (!mention) continue;
        const name = mention.name.value === old ? value : mention.name.value;
        ids.set(node.id, parent ? `${parent.parent.value === old ? value : parent.parent.value}_${name}` : name);
      }
      if (new Set(ids.values()).size !== ids.size) return null;
      const joined = [];
      for (const token of tokens) {
        const own = symbols.filter((symbol) => symbol.range.start >= token.range.start && symbol.range.end <= token.range.end);
        const named = ids.get(token.value);
        const changedId = named !== undefined && named !== token.value;
        if (!own.length && !changedId) continue;
        let next = changedId ? named : value;
        if (!changedId && !(own.length === 1 && own[0].range.start === token.range.start && own[0].range.end === token.range.end)) {
          const raw = textOf(code, token.range), offset = /^["']/.test(raw) ? 1 : 0;
          if (raw.slice(offset, raw.length - offset) !== token.value) return null;
          next = splice(token.value, own.map((symbol) => ({ start: symbol.range.start - token.range.start - offset, end: symbol.range.end - token.range.start - offset, text: value })));
        }
        texts.set(token.range.start, string(next)!);
        joined.push({ name: old, kind: "node", role: "ref" as const, range: token.range });
      }
      return joined.length ? rename({ ...reading, symbols: joined }, ["node"], old, (span) => texts.get(span.start)!) : null;
    };
    const pipelineParts = (group: Ast): Span[] => {
      const raw = textOf(code, group.range), open = raw.indexOf("{", group.parent.range.end - group.range.start);
      return open < 0 ? [] : [{ start: group.range.start, end: group.range.start + open + 1 }, ...(group.children ?? []).map((node) => node.range), { start: group.range.end - 1, end: group.range.end }];
    };
    const linkId = (from: string, to: string, before = Infinity, omit?: Ast) => { const n = links.filter((link) => link !== omit && link.from.value === from && link.to.value === to && link.range.start < before).length; return `link:${astName(from)}->${astName(to)}${n ? `@${n + 1}` : ""}`; };
    const addChild = (group: Ast): Result => {
      const name = freeName(used, "候補"), at = group.range.end - 1;
      return { code: put(code, { start: at, end: at }, `\n${indentAt(code, group.range.start)}  component ${string(name)} [0.5]\n${indentAt(code, group.range.start)}`), select: `node:${astName(`${group.parent.value}_${name}`)}`, write: true };
    };
    const items: Item[] = [];
    for (const node of nodes) {
      const ownNodes = own(node), first = ownNodes[0], last = ownNodes.at(-1);
      if (!first || !last) continue;
      const parent = parentOf(last);
      const fields: Field[] = [{ id: "name", label: "名前", type: "text", value: last.name.value, set(value) {
        const next = renameNode(last.name.value, value);
        return next === null ? null : { code: next, select: `node:${astName(parent ? `${parent.parent.value === last.name.value ? value : parent.parent.value}_${value}` : value)}` };
      } }, ...(last.visibility ? [numberField("visibility", "見えやすさ", last.visibility)] : []), numberField("evolution", "進化の度合い", last.evolution)];
      if (last.type === "Component") {
        const decorations = (key: string, value: string): Result => {
          const start = last.evolution.range.end, end = last.range.end, raw = code.slice(start, end);
          const pattern = key === "strategy" ? /\((build|buy|outsource|market)\)/g : /\(inertia\)|\binertia\b/g;
          const matches = [...raw.matchAll(pattern)];
          if (key === "strategy" && !strategies.some((choice) => choice.value === value)) return null;
          const text = key === "strategy" ? value && `(${value})` : value ? "(inertia)" : "";
          const inertia = key === "strategy" ? /\(inertia\)|\binertia\b/.exec(raw) : null, at = inertia ? start + inertia.index : end;
          return { code: matches.length ? splice(code, matches.map((match, index) => ({ start: start + match.index!, end: start + match.index! + match[0].length, text: index === matches.length - 1 ? text : "" }))) : put(code, { start: at, end: at }, text ? inertia ? `${text} ` : ` ${text}` : "") };
        };
        fields.push({ id: "strategy", label: "調達", type: "select", choices: strategies, value: last.strategy ?? "", set: (value) => decorations("strategy", value) }, { id: "inertia", label: "変化への抵抗", type: "check", value: last.inertia ? "true" : "", set: (value) => decorations("inertia", value) });
      }
      const adds: Add[] = [];
      if (!parent && !pipelines.some((group) => group.parent.value === node.id)) adds.push({ id: "pipeline", label: "候補の囲み", run: () => ({ code: addLineAtEnd(code, `pipeline ${string(node.id)} {\n  component ${string(freeName(used, "候補"))} [0.5]\n}`), select: `pipeline:${astName(node.id)}` }) });
      if (!evolves.some((other) => other.name.value === node.id)) adds.push({ id: "evolve", label: "進化の矢印", run: () => ({ code: addLineAtEnd(code, `evolve ${string(node.id)} 0.9`), select: `evolve:${astName(node.id)}` }) });
      items.push({ id: node.astId, kind: parent ? "候補" : last.type === "Anchor" ? "利用者" : "構成要素", label: node.label, shape: "box", parent: parent?.id, connects: true, main: "name", fields, adds,
        remove() {
          const groups = pipelines.filter((group) => group.parent.value === node.id), names = new Set([node.id, ...groups.flatMap((group) => (group.children ?? []).map(nameOf))]);
          const ownSpans = parent && parent.children?.length === 1 ? pipelineParts(parent) : ownNodes.map((node) => node.range);
          const removed = [...ownSpans, ...groups.flatMap(pipelineParts), ...links.filter((link) => names.has(resolve(link.from.value)?.id ?? "") || names.has(resolve(link.to.value)?.id ?? "")).map((link) => link.range), ...evolves.filter((other) => names.has(other.name.value)).map((other) => other.range)];
          return { code: cutAll(code, removed) };
        },
      });
    }
    for (const group of pipelines) items.push({ id: group.id, ...(model.pipelines.some((entry: { astId: string }) => entry.astId === group.id) ? {} : { marks: [] }), kind: "候補の囲み", label: group.parent.value, shape: "box", fields: [], adds: [{ id: "component", label: "候補", run: () => addChild(group) }], remove() {
      const names = new Set((group.children ?? []).map(nameOf));
      return { code: cutAll(code, [...pipelineParts(group), ...links.filter((link) => names.has(resolve(link.from.value)?.id ?? "") || names.has(resolve(link.to.value)?.id ?? "")).map((link) => link.range), ...evolves.filter((other) => names.has(other.name.value)).map((other) => other.range)]) };
    } });
    for (const link of links) {
      const data = model.links.find((entry: { astId: string }) => entry.astId === link.id);
      const middle = { start: link.from.range.end, end: link.to.range.start }, raw = textOf(code, middle).trim(), suffix = { start: link.to.range.end, end: link.range.end };
      const simple = /^(?:->|-->|-\.->|\+>|\+<|\+<>|\+'(?:[^'\\]|\\.)*'(?:>|<|<>))$/.test(raw) && /^\s*(?:;.*)?$/.test(textOf(code, suffix));
      const arrow = raw.startsWith("+'") ? raw.endsWith("<>") ? "+<>" : raw.endsWith("<") ? "+<" : "+>" : raw;
      const label = data?.label ?? "";
      const write = (nextArrow: string, nextLabel: string): Result => simple && lines.some((choice) => choice.value === nextArrow) && !/[\r\n]|%%/.test(nextLabel) && nextLabel === nextLabel.trim() ? { code: splice(code, [{ ...middle, text: ` ${nextArrow} ` }, { ...suffix, text: nextLabel ? `; ${nextLabel}` : "" }]) } : null;
      const change = (from: string, to: string): Result => resolve(from) && resolve(to) && from !== to ? { code: splice(code, [{ ...link.from.range, text: string(from)! }, { ...link.to.range, text: string(to)! }]), select: linkId(from, to, link.range.start, link) } : null;
      const source = resolve(link.from.value), target = resolve(link.to.value);
      const hidden = !source || !target || source === target || source.x === target.x && source.y === target.y && !source.isPipelineParent && !target.isPipelineParent;
      items.push({ id: link.id, ...(hidden ? { marks: [] } : {}), kind: "つながり", label: label || `${link.from.value} → ${link.to.value}`, shape: "line", from: source?.astId, to: target?.astId, ...(simple ? { main: "label" } : {}), fields: simple ? [{ id: "label", label: "文字", type: "text", value: label, set: (value) => write(arrow, value) }, { id: "line", label: "線", type: "select", choices: lines, value: arrow, set: (value) => write(value, label) }] : [],
        remove: () => ({ code: cut(code, link.range) }), reverse: () => change(link.to.value, link.from.value), attach: (end, target) => { const node = byId(target); return node ? change(end === "from" ? node.id : link.from.value, end === "to" ? node.id : link.to.value) : null; },
      });
    }
    for (const node of evolves) items.push({ id: node.id, ...(model.trends.some((entry: { astId: string }) => entry.astId === node.id) ? {} : { marks: [] }), kind: "進化の矢印", label: node.name.value, shape: "line", from: resolve(node.name.value)?.astId, fields: [numberField("target", "進化先", node.target)], remove: () => ({ code: cut(code, node.range) }) });
    for (const node of all(ast, "Note", "Annotation", "Annotations", "Accelerator", "Deaccelerator")) {
      const isName = node.type === "Accelerator" || node.type === "Deaccelerator", isText = node.type === "Note" || node.type === "Annotation";
      const fields: Field[] = [];
      if (isName || isText) {
        const raw = textOf(code, node.range), token = isText ? /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/.exec(raw) : null;
        const span = isName ? node.name.range : token ? { start: node.range.start + token.index, end: node.range.start + token.index + token[0].length } : undefined;
        if (span) fields.push({ id: "text", label: "文字", type: "text", value: isName ? node.name.value : node.text, set(value) {
          const text = string(value); if (text === null) return null;
          const type = node.type === "Accelerator" ? "accelerator" : "deaccelerator", same = all(ast, node.type).filter((other) => other.range.start < node.range.start && other.name?.value === value).length;
          return { code: put(code, span, text), ...(isName ? { select: `${type}:${astName(value)}${same ? `@${same + 1}` : ""}` } : {}) };
        } });
      }
      if (node.number) fields.push({ id: "number", label: "番号", type: "number", min: 0, step: 1, value: String(node.number.value), set(value) {
        if (!/^\d+$/.test(value)) return null;
        const n = all(ast, "Annotation").filter((other) => other.range.start < node.range.start && other.number.value === Number(value)).length;
        return { code: put(code, node.number.range, value), select: `annotation:${Number(value)}${n ? `@${n + 1}` : ""}` };
      } });
      fields.push(numberField("visibility", "見えやすさ", node.visibility), numberField("evolution", "進化の度合い", node.evolution));
      const siblings = all(ast, node.type), index = siblings.indexOf(node);
      const move = (offset: number): Result => {
        const other = siblings[index + offset];
        if (textOf(code, node.range) === textOf(code, other.range)) return null;
        const reordered = [...siblings]; [reordered[index], reordered[index + offset]] = [other, node];
        const name = node.number?.value ?? node.name?.value;
        const n = reordered.slice(0, index + offset).filter((entry) => (entry.number?.value ?? entry.name?.value) === name).length;
        const select = node.type === "Note" ? `note:${index + offset + 1}` : node.type === "Annotations" ? `annotations${n ? `@${n + 1}` : ""}` : `${node.type.toLowerCase()}:${astName(String(name))}${n ? `@${n + 1}` : ""}`;
        return { code: swap(code, node.range, other.range), select };
      };
      const hidden = node.type === "Annotations" && all(ast, "Annotations")[0] !== node;
      items.push({ id: node.id, ...(hidden ? { marks: [] } : {}), kind: ({ Note: "メモ", Annotation: "番号付き注記", Annotations: "注記の一覧", Accelerator: "促進要因", Deaccelerator: "抑制要因" })[node.type]!, label: isName ? node.name.value : node.text ?? "注記", shape: "box", main: fields.some((field) => field.id === "text") ? "text" : undefined, fields, remove: () => ({ code: cut(code, node.range) }),
        ...(index ? { up: () => move(-1) } : {}), ...(index + 1 < siblings.length ? { down: () => move(1) } : {}),
      });
    }
    if (evolution) {
      const fields: Field[] = [];
      for (const [index, stage] of evolution.stages.entries()) {
        fields.push({ id: `stage${index}`, label: `段階 ${index + 1}`, type: "text", value: stage.name.value, set(value) { const text = string(value); return text === null ? null : { code: put(code, stage.name.range, text) }; } });
        if (!stage.boundary) fields.push({ id: `second${index}`, label: `段階 ${index + 1}の補足`, type: "text", value: stage.secondName?.value ?? "", set(value) { const text = string(value); return text === null ? null : { code: stage.secondName ? put(code, stage.secondName.range, text) : put(code, { start: stage.name.range.end, end: stage.name.range.end }, ` / ${text}`) }; } });
        if (!stage.secondName) fields.push({ id: `boundary${index}`, label: `段階 ${index + 1}の境界`, type: "number", min: 0, max: 1, step: 0.01, value: String(stage.boundary?.value ?? (index + 1) / evolution.stages.length), set(value) { const text = decimal(value, 1); return text === null ? null : { code: stage.boundary ? put(code, stage.boundary.range, text) : put(code, { start: stage.name.range.end, end: stage.name.range.end }, `@${text}`) }; } });
      }
      items.push({ id: evolution.id, kind: "進化の段階", label: "進化の段階", shape: "box", main: "stage0", fields, remove: () => ({ code: cut(code, evolution.range) }) });
    }
    const adds: Add[] = ["component", "anchor"].map((type) => ({ id: type, label: type === "component" ? "構成要素" : "利用者", run() { const name = freeName(used, type === "component" ? "要素" : "利用者"); return { code: addLineAtEnd(code, `${type} ${string(name)} [0.5, 0.5]`), select: `node:${astName(name)}`, write: true }; } }));
    for (const [type, label] of [["note", "メモ"], ["accelerator", "促進要因"], ["deaccelerator", "抑制要因"]]) adds.push({ id: type, label, run() { const name = freeName(all(ast, type === "note" ? "Note" : type === "accelerator" ? "Accelerator" : "Deaccelerator").map((node) => node.name?.value ?? node.text), label); return { code: addLineAtEnd(code, `${type} ${string(name)} [0.5, 0.5]`), select: type === "note" ? `note:${all(ast, "Note").length + 1}` : `${type}:${astName(name)}`, write: true }; } });
    adds.push({ id: "annotation", label: "番号付き注記", run() { const used = new Set(all(ast, "Annotation").map((node) => node.number.value)); let n = 1; while (used.has(n)) n++; return { code: addLineAtEnd(code, `annotation ${n},[0.5, 0.5] "注記"`), select: `annotation:${n}`, write: true }; } });
    if (!all(ast, "Annotations").length) adds.push({ id: "annotations", label: "注記の一覧", run: () => ({ code: addLineAtEnd(code, "annotations [0.1, 0.1]"), select: "annotations" }) });
    if (!evolution) adds.push({ id: "evolution", label: "進化の段階", run: () => ({ code: addLineAtEnd(code, 'evolution "新規" -> "特注" -> "製品" -> "汎用"'), select: "evolution" }) });
    const fields: Field[] = [{ id: "title", label: "題", type: "text", value: model.title ?? "", set(value) { const text = string(value); return text === null || value.includes("%%") || value !== value.trim().replace(/\s+/g, " ") ? null : { code: title ? put(code, title.range, `title ${value}`) : addLineAfter(code, header.range.end, `title ${value}`, "  ") }; } }];
    for (const [id, label, value] of [["width", "幅", size?.width.value ?? 1100], ["height", "高さ", size?.height.value ?? 600]] as const) fields.push({ id, label, type: "number", min: 1, step: 1, value: String(value), set(value) { if (!/^\d+$/.test(value) || Number(value) < 1) return null; return { code: size ? put(code, size[id].range, value) : addLineAfter(code, header.range.end, `size [${id === "width" ? value : 1100}, ${id === "height" ? value : 600}]`, "  ") }; } });
    return { items, fields, adds, links: lines, connect(from, to, line) { const a = byId(from), b = byId(to); return a && b && a !== b && lines.some((choice) => choice.value === line) ? { code: addLineAtEnd(code, `${string(a.id)} ${line} ${string(b.id)}`), select: linkId(a.id, b.id) } : null; } };
  },
};
