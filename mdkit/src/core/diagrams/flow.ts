import { insertNode, readFlowSource, removeEdge, removeNode, setEdge, shapeKind, writeLink, writeShape, type EdgeKey, type LinkLook, type NamedShapeKind } from "../flowchart.ts";
import { addLineAtEnd, all, astName, cutAll, freeName, indentAt, put, splice, swap, textOf } from "./text.ts";
import type { Add, Ast, Choice, Driver, Field, Item, Reading, Result, Sheet, Span } from "./types.ts";

export const shapes: (Choice & { value: Exclude<NamedShapeKind, "other"> })[] = ([
  ["rect", "処理（四角）"], ["diamond", "判断（ひし形）"], ["stadium", "開始・終了"], ["lean-right", "入出力（平行四辺形）"], ["cylinder", "データベース（円柱）"], ["circle", "丸"], ["round", "角の丸い四角"], ["subroutine", "別に定めた処理"],
  ["hexagon", "準備（六角形）"], ["doublecircle", "二重丸"], ["ellipse", "楕円"], ["trapezoid", "台形"], ["trapezoid-alt", "逆さの台形（手作業）"], ["lean-left", "逆の平行四辺形"], ["flag", "旗"],
  ["text", "文字だけ"], ["notch-rect", "カード"], ["lin-rect", "罫線入りの処理"], ["sm-circ", "小さな丸"], ["fr-circ", "枠付きの丸"],
  ["fork", "分岐・合流"], ["hourglass", "照合"], ["brace", "注記（左）"], ["brace-r", "注記（右）"], ["braces", "注記（両側）"], ["bolt", "通信"],
  ["doc", "文書"], ["delay", "待ち時間"], ["h-cyl", "横向きの記憶装置"], ["lin-cyl", "ディスク"], ["curv-trap", "表示装置"], ["div-rect", "区切り付きの処理"],
  ["tri", "抽出"], ["win-pane", "内部記憶"], ["f-circ", "合流点"], ["lin-doc", "罫線入りの文書"], ["notch-pent", "繰り返しの上限"],
  ["flip-tri", "手作業のファイル"], ["sl-rect", "手入力"], ["docs", "複数の文書"], ["st-rect", "複数の処理"], ["paper-tape", "紙テープ"],
  ["bow-rect", "保存したデータ"], ["cross-circ", "集約"], ["tag-doc", "印付きの文書"], ["tag-rect", "印付きの処理"], ["datastore", "データ保管"],
] as const).map(([value, label], index) => ({ value, label, ...(index < 15 ? { icon: `shape:${value}` } : {}) }));
const look = (stroke: LinkLook["stroke"], head: LinkLook["head"], both = false): LinkLook => ({ stroke, head, both });
const looks: [LinkLook, string][] = [
  [look("normal", "arrow"), "矢印"], [look("normal", "none"), "線だけ"], [look("dotted", "arrow"), "点線の矢印"], [look("thick", "arrow"), "太い矢印"], [look("normal", "arrow", true), "両向きの矢印"], [look("dotted", "none"), "点線だけ"],
  [look("thick", "none"), "太い線だけ"], [look("normal", "circle"), "先が丸"], [look("normal", "cross"), "先が×"],
  [look("normal", "circle", true), "両端が丸"], [look("normal", "cross", true), "両端が×"], [look("dotted", "arrow", true), "両向きの点線"], [look("thick", "arrow", true), "両向きの太線"], [look("invisible", "none"), "見えない線"],
];
const lookName = (item: LinkLook) => `${item.stroke} ${item.head}${item.both ? " both" : ""}`;
const lookOf = (name: string): LinkLook => { const [stroke, head, both] = name.split(" "); return { stroke, head, both: !!both } as LinkLook; };
export const links: Choice[] = looks.map(([item, label]) => ({ value: lookName(item), label, icon: `link:${lookName(item)}` }));
export const directions: Choice[] = [["TD", "上から下"], ["LR", "左から右"], ["BT", "下から上"], ["RL", "右から左"]].map(([value, label]) => ({ value, label }));
/** 選択肢に無い今の値も、選べる形で出す。 */
export const withNow = (choices: Choice[], value: string, label = "今のまま"): Choice[] => choices.some((choice) => choice.value === value) ? choices : [{ value, label }, ...choices];

export type FlowFamily = "flow" | "swimlane" | "agentflow";
interface Vertex { id: string; ast: string; text: string; type?: string; kind?: string; connector?: boolean; parent?: string; collapsedInto?: string; metadata?: Record<string, unknown> }
interface Edge { id: string; ast: string; start: string; end: string; text: string; type: string; stroke: LinkLook["stroke"]; length: number; isUserDefinedId?: boolean; metadata?: Record<string, unknown> }
interface Group { id: string; ast: string; title: string; nodes: string[]; dir?: string; parent?: string; collapsed?: boolean; metadata?: Record<string, unknown> }
interface Model { direction: string; vertices: Vertex[]; edges: Edge[]; subgraphs?: Group[]; flows?: Group[]; globals?: string[] }
const agentShapes: Choice[] = [["task", "作業"], ["decision", "判断"], ["input", "入力"], ["tool", "道具"], ["refdoc", "参考資料"], ["action", "実行"]].map(([value, label]) => ({ value, label }));
const agentLinks: Choice[] = [["normal arrow", "順に進む"], ["dotted none", "参照"], ["normal cross", "失敗時"]].map(([value, label]) => ({ value, label }));
const unescape = (text: string): string => text.replace(/<br\s*\/?>/gi, "\n").replace(/&(#\d+|quot|lt|gt|amp);/g, (_, name: string) => name.startsWith("#") ? String.fromCodePoint(Number(name.slice(1))) : ({ quot: '"', lt: "<", gt: ">", amp: "&" }[name]!));
const labelText = (value: string): string => `"${value.replace(/#/g, "#35;").replace(/&/g, "#38;").replace(/"/g, "#quot;").replace(/</g, "#lt;").replace(/>/g, "#gt;")}"`;
const shapeNames: Record<string, string> = { round: "rounded", subroutine: "subproc", cylinder: "cyl", doublecircle: "dbl-circ", "lean-right": "lean-r", "lean-left": "lean-l", trapezoid: "trap-b", "trapezoid-alt": "trap-t", flag: "odd" };
const shapeValue = (value: string) => shapeNames[value] ?? value;
const nodeKind = (node: Vertex): NamedShapeKind => ({ square: "rect", roundedRect: "round" } as Record<string, NamedShapeKind>)[node.type ?? ""] ?? shapeKind(String(node.metadata?.shape ?? node.type ?? "rect"));
const edgeLook = (edge: Edge): LinkLook => ({ stroke: edge.stroke, head: edge.type.includes("circle") ? "circle" : edge.type.includes("cross") ? "cross" : edge.type.includes("point") ? "arrow" : "none", both: edge.type.startsWith("double_") });
const at = (position: number): Span => ({ start: position, end: position });

/** YAML のトップレベルの値だけを切り出す。複雑な値を推測して上書きしない。 */
function dataEntries(code: string, span: Span): Map<string, Span> | null {
  const body = textOf(code, span);
  if (!body.startsWith("@{") || !body.endsWith("}")) return null;
  const entries = new Map<string, Span>();
  let i = 2;
  while (i < body.length - 1) {
    while (/[\s,]/.test(body[i] ?? "")) i++;
    if (i >= body.length - 1) break;
    const key = /^([A-Za-z_][\w-]*)[ \t]*:[ \t]*/.exec(body.slice(i));
    if (!key) return null;
    i += key[0].length;
    const start = i;
    let quote = "", depth = 0;
    for (; i < body.length - 1; i++) {
      const c = body[i];
      if (quote) { if (c === "\\" && quote === '"') i++; else if (c === quote) { if (quote === "'" && body[i + 1] === "'") i++; else quote = ""; } }
      else if (c === '"' || c === "'") quote = c;
      else if (c === "[" || c === "{") depth++;
      else if (c === "]" || c === "}") depth--;
      else if (!depth && (c === "," || c === "\n" || c === "\r")) break;
    }
    if (quote || depth || /^[|>&*!]/.test(body.slice(start, i).trim())) return null;
    entries.set(key[1], { start: span.start + start, end: span.start + i - (body.slice(start, i).match(/\s*$/)?.[0].length ?? 0) });
  }
  return entries;
}

/** フロー図系の部品は同じ構文木を使う。画面用の項目は Mermaid のモデルに合わせる。 */
export function readFlowSheet(reading: Reading, family: FlowFamily): Sheet | null {
  const { code, ast } = reading;
  const model = reading.model as Model;
  const header = all(ast, "Header")[0];
  if (!header || !Array.isArray(model.vertices) || !Array.isArray(model.edges)) return null;
  const agent = family === "agentflow", lane = family === "swimlane";
  const groups = model.flows ?? model.subgraphs ?? [], groupAst = all(ast, "Subgraph", "Flow");
  const refs = all(ast, "Node", "Connector"), chains = all(ast, "Chain");
  const nodes = model.vertices.filter((node) => !groups.some((group) => group.id === node.id));
  const used = [...nodes.map((node) => node.id), ...groups.map((group) => group.id), ...model.edges.map((edge) => edge.id)];
  const names = new Map([...nodes.map((node) => [node.ast, node.id] as const), ...groups.map((group) => [group.ast, group.id] as const)]);
  const idOf = (name: string) => groups.find((group) => group.id === name)?.ast ?? nodes.find((node) => node.id === name)?.ast;
  const own = (name: string) => refs.filter((node) => node.name === name);
  const containerName = lane ? "レーン" : agent ? "フロー" : "囲み";
  const palette = agent ? agentShapes : shapes;
  const linkChoices = agent ? agentLinks : links;
  const parent = new Map<string, string>();
  for (const group of groups) for (const name of group.nodes) if (!parent.has(name)) parent.set(name, group.ast);
  for (const node of nodes) if (node.parent) parent.set(node.id, idOf(node.parent)!);
  for (const group of groups) if (group.parent) parent.set(group.id, idOf(group.parent)!);
  const hidden = (name: string): boolean => {
    const vertex = nodes.find((node) => node.id === name);
    if (vertex?.collapsedInto) return true;
    let id = parent.get(name);
    const seen = new Set<string>();
    while (id && !seen.has(id)) { seen.add(id); const group = groups.find((group) => group.ast === id); if (group?.collapsed || group?.metadata?.view === "collapsed") return true; id = group && parent.get(group.id); }
    return false;
  };
  const opening = (group: Ast): Span => {
    if (group.openerRange) return group.openerRange;
    const title: Span | undefined = group.title?.range;
    if (title) {
      let end = title.end;
      while (/[ \t]/.test(code[end] ?? "")) end++;
      if (code[end] === "]") end++;
      return { start: group.range.start, end };
    }
    const text = /^(?:subgraph|flow)\s+[^;\n]+/.exec(textOf(code, group.range));
    return { start: group.range.start, end: group.range.start + (text?.[0].length ?? 0) };
  };
  const append = (text: string, group?: Ast): string => {
    if (!group) return addLineAtEnd(code, text);
    const end = group.range.end - 3, pad = indentAt(code, group.range.start);
    const line = code.lastIndexOf("\n", end - 1) + 1;
    const position = !code.slice(line, end).trim() ? line : end;
    return put(code, at(position), `${pad}  ${text.replace(/\n/g, `\n${pad}  `)}\n${position === end ? pad : ""}`);
  };
  const data = (name: string, key: string, value: string, declaration?: Ast): Result => {
    const candidates = [...(declaration ? [declaration] : []), ...own(name)].filter((node) => node.dataRange);
    for (const node of [...candidates].reverse()) {
      const entries = dataEntries(code, node.dataRange);
      if (!entries) return null;
      const span = entries.get(key);
      if (span) return { code: put(code, span, value) };
    }
    const target = candidates.at(-1);
    if (target) {
      const end = target.dataRange.end - 1;
      const raw = code.slice(target.dataRange.start + 2, end), body = raw.trimEnd();
      if (/\n/.test(raw)) {
        const pad = /\n([ \t]*)[A-Za-z_]/.exec(raw)?.[1] ?? `${indentAt(code, target.range.start)}  `;
        const line = code.lastIndexOf("\n", end - 1) + 1;
        const start = !code.slice(line, end).trim() ? line : end;
        return { code: put(code, at(start), `${start === end ? "\n" : ""}${pad}${key}: ${value}\n`) };
      }
      return { code: put(code, at(end), `${body && !body.endsWith(",") ? "," : ""} ${key}: ${value} `) };
    }
    const first = declaration ?? own(name)[0];
    if (!first) return null;
    if (first.type === "Subgraph") return { code: append(`${name}@{ ${key}: ${value} }`) };
    const end = first.type === "Flow" || first.type === "Subgraph" ? opening(first).end : first.range.end;
    return { code: put(code, at(end), `@{ ${key}: ${value} }`) };
  };
  const metadataFields = (name: string, values: Record<string, unknown> | undefined, keys: [string, string][], declaration?: Ast): Field[] => keys.flatMap(([id, label]) => {
    if ([...(declaration ? [declaration] : []), ...own(name)].some((node) => node.dataRange && !dataEntries(code, node.dataRange))) return [];
    const value = values?.[id];
    if (value !== undefined && typeof value !== "string" && typeof value !== "number") return [];
    return [{ id, label, type: "text", value: value === undefined ? "" : String(value), set: (value: string) => data(name, id, JSON.stringify(value), declaration) }];
  });
  const addNode = (kind: string, group?: Ast, from?: string): Result => {
    const name = freeName(used), declaration = agent ? `${name}["項目"]@{ shape: ${kind} }` : name + writeShape(kind as NamedShapeKind, "項目");
    return { code: append(from ? `${from} --> ${declaration}` : declaration, group), select: `n:${astName(name)}`, write: true };
  };
  const nodeAdds = (group?: Ast, from?: string): Add[] => palette.map((shape) => ({ id: shape.value, label: shape.label, ...(shape.icon ? { icon: shape.icon } : {}), run: () => addNode(shape.value, group, from) }));
  const groupOf = (name: string) => groupAst.find((group) => group.id === parent.get(name));
  const keyOf = (edge: Edge): EdgeKey => ({ from: edge.start, to: edge.end, nth: model.edges.slice(0, model.edges.indexOf(edge)).filter((other) => other.start === edge.start && other.end === edge.end).length });
  const selectEdge = (edge: Edge, from = edge.start, to = edge.end): string => {
    const nth = model.edges.slice(0, model.edges.indexOf(edge)).filter((other) => other.start === from && other.end === to).length;
    return `e:${astName(from)}>${astName(to)}${nth ? `#${nth + 1}` : ""}`;
  };
  const changeEdge = (edge: Edge, next: Parameters<typeof setEdge>[2]): Result => readFlowSource(code) ? { code: setEdge(code, keyOf(edge), next), select: selectEdge(edge, next.from, next.to) } : null;
  const addGroup = (node?: Vertex, outer?: Ast): Result => {
    const name = freeName(used, agent ? "flow" : lane ? "lane" : "group");
    const title = agent ? "フロー" : lane ? "担当" : "囲み";
    const text = `${agent ? "flow" : "subgraph"} ${name} ["${title}"]\n${node ? `  ${node.id}\n` : ""}end`;
    if (node) {
      // 先に所属した囲みが優先されるので、元の所属の文から対象だけを出す。
      const moved = move(node, "", { name, text, outer });
      return moved && { ...moved, select: `s:${name}`, write: true };
    }
    return { code: append(text, outer), select: `s:${name}`, write: true };
  };
  const move = (node: Vertex, destination: string, wrap?: { name: string; text: string; outer?: Ast }): Result => {
    if (!wrap && destination === (parent.get(node.id) ?? "")) return { code };
    const changes: { start: number; end: number; text: string }[] = [];
    const blocks = all(ast, "Subgraph", "Flow", "Global");
    const relocated = new Map<Ast, { chain: Ast; text: string }[]>();
    const positions = new Map<string, number>();
    const edgeNames = new Map<string, Ast>();
    const relocate = (chain: Ast, block: Ast, text: string) => {
      const list = relocated.get(block) ?? [];
      list.push({ chain, text }); relocated.set(block, list);
    };
    for (const chain of chains) {
      const edges = (chain.children ?? []).filter((child) => child.type === "Edge");
      for (const edge of edges) positions.set(edge.id, chain.range.start);
      if (!(chain.children ?? []).some((ref) => ref.type === "Node" && ref.name === node.id)) continue;
      const block = blocks.find((block) => block.range.start < chain.range.start && block.range.end > chain.range.end);
      if (!block) continue;
      const others = (chain.children ?? []).filter((ref) => ref.type === "Node" && ref.name !== node.id);
      const text = splice(textOf(code, chain.range), others.map((ref) => ({ start: ref.range.start - chain.range.start, end: ref.range.end - chain.range.start, text: ref.name })));
      relocate(chain, block, text);
      for (const edge of edges) { positions.set(edge.id, block.range.end); const modelEdge = model.edges.find((other) => other.ast === edge.id); if (modelEdge?.isUserDefinedId) edgeNames.set(modelEdge.id, block); }
      changes.push({ ...chain.range, text: others.map((ref) => textOf(code, ref.range)).join(`;\n${indentAt(code, chain.range.start)}`) });
    }
    for (const chain of chains) {
      const prop = (chain.children ?? []).find((child) => child.type === "Node" && edgeNames.has(child.name));
      if (!prop || (chain.children ?? []).some((child) => child.type === "Edge")) continue;
      const block = blocks.find((block) => block.range.start < chain.range.start && block.range.end > chain.range.end);
      if (!block) continue;
      relocate(chain, edgeNames.get(prop.name)!, textOf(code, chain.range));
      changes.push({ ...chain.range, text: "" });
    }
    for (const [block, list] of relocated) changes.push({ ...at(block.range.end), text: `\n${list.sort((a, b) => a.chain.range.start - b.chain.range.start).map((entry) => entry.text).join("\n")}\n` });
    const order = [...model.edges].sort((a, b) => (positions.get(a.ast) ?? 0) - (positions.get(b.ast) ?? 0));
    const styles: string[] = [];
    if (edgeNames.size || order.some((edge, index) => edge !== model.edges[index])) for (const style of all(ast, "LinkStyle")) {
      let text = textOf(code, style.range);
      const numbers = /^(linkStyle\s+)([\d,]+)(?=\s)/.exec(text);
      if (numbers) text = put(text, { start: numbers[1].length, end: numbers[1].length + numbers[2].length }, numbers[2].split(",").map((value) => order.indexOf(model.edges[Number(value)])).join(","));
      styles.push(text); changes.push({ ...style.range, text: "" });
    }
    const target = groupAst.find((group) => group.id === destination) ?? wrap?.outer;
    const text = wrap?.text ?? (agent && !destination ? `global\n  ${node.id}\nend` : node.id);
    if (target) changes.push({ ...at(target.range.end - 3), text: `  ${text.replace(/\n/g, `\n${indentAt(code, target.range.start)}  `)}\n${indentAt(code, target.range.start)}` });
    let next = splice(code, changes);
    if (!target) next = addLineAtEnd(next, text);
    if (styles.length) next = addLineAtEnd(next, styles.join("\n"), "");
    return { code: next };
  };
  const items: Item[] = [];
  for (const node of nodes) {
    const mentions = own(node.id), first = mentions[0];
    if (!first) continue;
    const text = unescape(node.text ?? node.id);
    const writableData = mentions.every((ref) => !ref.dataRange || dataEntries(code, ref.dataRange));
    const rawShape = mentions.filter((ref) => ref.dataRange).map((ref) => dataEntries(code, ref.dataRange)?.get("shape")).filter((span): span is Span => !!span).at(-1);
    const sourceShape = rawShape ? textOf(code, rawShape).replace(/^["']|["']$/g, "") : "";
    const kind = agent && !node.connector ? agentShapes.some((choice) => choice.value === sourceShape) ? sourceShape : sourceShape ? shapeKind(sourceShape) : node.type && node.type !== "square" ? nodeKind(node) : node.kind ?? "task" : nodeKind(node);
    const fields: Field[] = [{ id: "text", label: "文字", type: "lines", value: text, set(value) {
      if (!value.trim() || value.includes("\r")) return null;
      if (mentions.some((ref) => ref.dataRange && dataEntries(code, ref.dataRange)?.has("label"))) return data(node.id, "label", labelText(value));
      const label = mentions.filter((ref) => ref.label || ref.title).at(-1);
      if (label) return { code: put(code, (label.label ?? label.title).range, labelText(value)) };
      const end = first.nameRange.end;
      return { code: put(code, at(end), `[${labelText(value)}]`) };
    } }];
    if (writableData && !node.connector && node.metadata?.icon === undefined && node.metadata?.img === undefined) fields.push({ id: "shape", label: "形", type: "select", choices: withNow(agent ? [...agentShapes, ...shapes] : shapes, kind), value: kind, set(value) {
      if (value === kind) return { code };
      if (![...shapes, ...agentShapes].some((choice) => choice.value === value)) return null;
      if (value === "ellipse") {
        const changes: { start: number; end: number; text: string }[] = [];
        for (const ref of mentions) {
          if (!ref.dataRange) continue;
          const entries = dataEntries(code, ref.dataRange);
          if (!entries) return null;
          const span = entries.get("shape");
          if (!span) continue;
          const before = code.slice(ref.dataRange.start + 2, span.start);
          const key = /(?:,[ \t]*|[ \t]*)shape\s*:\s*$/.exec(before);
          if (!key) return null;
          const after = code.slice(span.end, ref.dataRange.end - 1);
          const comma = /^[ \t]*,/.exec(after);
          changes.push({ start: ref.dataRange.start + 2 + key.index, end: span.end + (key[0].trimStart().startsWith(",") ? 0 : comma?.[0].length ?? 0), text: "" });
        }
        const ref = mentions.filter((ref) => ref.label).at(-1) ?? first;
        const end = ref.label ? ref.dataRange?.start ?? ref.range.end - (/:::[\w-]+$/.exec(textOf(code, ref.range))?.[0].length ?? 0) : ref.nameRange.end;
        changes.push({ start: ref.nameRange.end, end, text: writeShape("ellipse", text, true) });
        return { code: splice(code, changes) };
      }
      return data(node.id, "shape", shapeValue(value));
    } });
    fields.push({ id: "parent", label: containerName, type: "select", choices: [{ value: "", label: agent ? "共有" : `${containerName}の外` }, ...groups.map((group) => ({ value: group.ast, label: unescape(group.title || group.id) }))], value: parent.get(node.id) ?? "", set: (value) => value === "" || groups.some((group) => group.ast === value) ? move(node, value) : null });
    if (writableData && (node.metadata?.icon !== undefined || node.type?.startsWith("icon"))) fields.push(...metadataFields(node.id, node.metadata, [["icon", "記号の名前"]]), { id: "form", label: "記号の枠", type: "select", choices: ["", "square", "rounded", "circle"].map((value, index) => ({ value, label: ["なし", "四角", "角丸", "丸"][index] })), value: String(node.metadata?.form ?? ""), set: (value) => data(node.id, "form", JSON.stringify(value)) });
    if (writableData && (node.metadata?.img !== undefined || node.type === "image")) {
      fields.push(...metadataFields(node.id, node.metadata, [["img", "画像の場所"]]));
      for (const [id, label] of [["w", "幅"], ["h", "高さ"]]) fields.push({ id, label, type: "number", min: 1, value: String(node.metadata?.[id] ?? 80), set: (value) => Number.isFinite(Number(value)) && Number(value) > 0 ? data(node.id, id, String(Number(value))) : null });
    }
    if (writableData && (node.metadata?.icon !== undefined || node.metadata?.img !== undefined)) fields.push({ id: "pos", label: "文字の位置", type: "select", choices: [{ value: "", label: "既定" }, { value: "t", label: "上" }, { value: "b", label: "下" }], value: String(node.metadata?.pos ?? ""), set: (value) => data(node.id, "pos", JSON.stringify(value)) });
    if (writableData && agent && (kind === "tool" || node.metadata?.retry !== undefined)) fields.push({ id: "retry", label: "やり直す回数", type: "number", min: 0, step: 1, value: String(node.metadata?.retry ?? 0), set: (value) => /^\d+$/.test(value) ? data(node.id, "retry", value) : null });
    if (agent) fields.push(...metadataFields(node.id, node.metadata, node.connector ? [["description", "説明"], ["protocol", "通信方式"], ["endpoint", "接続先"]] : [["description", "説明"], ["instruction", "指示"], ["model", "モデル"], ["params", "入力の型"], ["returns", "戻り値の型"], ["value", "値"], ["example", "値の例"], ["connectorRef", "使う接続先"]]));
    if (!writableData && node.metadata?.label !== undefined) fields.splice(0, 1);
    items.push({ id: node.ast, ...(hidden(node.id) ? { marks: [] } : {}), kind: node.connector ? "接続先" : agent ? agentShapes.find((choice) => choice.value === kind)?.label ?? "図形" : "図形", label: text, shape: "box", parent: parent.get(node.id), connects: true, main: fields.some((field) => field.id === "text") ? "text" : undefined, fields,
      adds: [...nodeAdds(groupOf(node.id), node.id), { id: "group", label: `${containerName}で囲む`, run: () => addGroup(node, groupOf(node.id)) }],
      remove: () => readFlowSource(code) ? { code: removeNode(code, node.id) } : null,
    });
  }
  for (const edge of model.edges) {
    const text = unescape(edge.text), look = edgeLook(edge), now = lookName(look);
    const fields: Field[] = [];
    if (edge.stroke !== "invisible") fields.push({ id: "text", label: "文字", type: "lines", value: text, set: (value) => changeEdge(edge, { text: value }) });
    fields.push({ id: "look", label: "線", type: "select", choices: withNow(linkChoices, now), value: now, set: (value) => value === now ? { code } : changeEdge(edge, lookOf(value)) });
    if (agent && edge.isUserDefinedId) fields.push(...metadataFields(edge.id, edge.metadata, [["description", "説明"]]));
    const hasHidden = hidden(edge.start) || hidden(edge.end);
    items.push({ id: edge.ast, ...(edge.stroke === "invisible" || hasHidden ? { marks: [] } : {}), kind: "矢印", label: text || `${edge.start} → ${edge.end}`, shape: "line", from: idOf(edge.start), to: idOf(edge.end), main: edge.stroke === "invisible" ? undefined : "text", fields,
      adds: palette.map((shape) => ({ id: shape.value, label: shape.label, ...(shape.icon ? { icon: shape.icon } : {}), run() {
        if (!readFlowSource(code)) return null;
        const made = insertNode(code, keyOf(edge), agent ? "rect" : shape.value as NamedShapeKind, "項目");
        // エージェントの別名は既存パーサーの図形名と独立している。
        return { code: agent ? made.code.replace(`${made.id}[項目]`, `${made.id}[項目]@{ shape: ${shape.value} }`) : made.code, select: `n:${made.id}`, write: true };
      } })),
      remove: () => readFlowSource(code) ? { code: removeEdge(code, keyOf(edge)) } : null,
      reverse: () => edge.start !== edge.end ? changeEdge(edge, { from: edge.end, to: edge.start }) : null,
      attach: (end, target) => { const name = names.get(target); return name ? changeEdge(edge, { [end]: name }) : null; },
    });
  }
  for (const group of groups) {
    const node = groupAst.find((node) => node.name === group.id);
    if (!node) continue;
    const fields: Field[] = [{ id: "title", label: "題", type: "text", value: unescape(group.title), set(value) {
      if (!value.trim() || /[\r\n]/.test(value)) return null;
      const title: Span | undefined = node.title?.range;
      if (title && /\[\s*$/.test(code.slice(node.range.start, title.start))) return { code: put(code, title, labelText(value)) };
      if (title) return { code: put(code, title, `${group.id} [${labelText(value)}]`) };
      return { code: put(code, at(opening(node).end), ` [${labelText(value)}]`) };
    } }];
    const direction = (node.children ?? []).find((node) => node.type === "Direction");
    const directionNow = group.dir ?? "";
    fields.push({ id: "direction", label: "向き", type: "select", choices: [{ value: "", label: "図と同じ" }, ...directions], value: directionNow === "TB" ? "TD" : directionNow, set(value) {
      if (!value) return direction ? { code: cutAll(code, [direction.range]) } : { code };
      return direction ? { code: put(code, direction.range, `direction ${value}`) } : { code: append(`direction ${value}`, node) };
    } });
    if (agent) {
      fields.push(...metadataFields(group.id, group.metadata, [["description", "説明"], ["instruction", "指示"], ["model", "モデル"], ["params", "入力の型"], ["returns", "戻り値の型"]], node));
    }
    if ([node, ...own(group.id)].every((ref) => !ref.dataRange || dataEntries(code, ref.dataRange))) fields.push({ id: "collapsed", label: "折りたたむ", type: "check", value: group.collapsed || group.metadata?.view === "collapsed" ? "true" : "", set: (value) => data(group.id, "view", value ? '"collapsed"' : '"expanded"', node) });
    const siblings = groupAst.filter((other) => parent.get(other.name) === parent.get(group.id));
    const index = siblings.indexOf(node);
    items.push({ id: group.ast, ...(hidden(group.id) ? { marks: [] } : {}), kind: containerName, label: unescape(group.title), shape: "box", parent: parent.get(group.id), connects: true, main: "title", fields,
      adds: [...nodeAdds(node), { id: "group", label: containerName, run: () => addGroup(undefined, node) }],
      remove() {
        const open = opening(node), close = { start: node.range.end - 3, end: node.range.end };
        let next = cutAll(code, [open, close, ...(node.children ?? []).filter((child) => child.type === "Direction").map((child) => child.range)]);
        if (readFlowSource(next)) next = removeNode(next, group.id);
        return { code: next };
      },
      ...(index > 0 ? { up: () => ({ code: swap(code, siblings[index - 1].range, node.range) }) } : {}),
      ...(index < siblings.length - 1 ? { down: () => ({ code: swap(code, node.range, siblings[index + 1].range) }) } : {}),
    });
  }
  const direction = model.direction === "TB" ? "TD" : model.direction;
  const sheetFields: Field[] = [{ id: "direction", label: "向き", type: "select", choices: directions, value: direction, set(value) {
    const raw = textOf(code, header.range), found = /^(graph|flowchart(?:-elk)?|swimlane(?:-beta)?|agentflow(?:-beta)?)(?:[ \t]+(?:TB|TD|BT|LR|RL))?/.exec(raw);
    return found && directions.some((choice) => choice.value === value) ? { code: put(code, { start: header.range.start, end: header.range.start + found[0].length }, `${found[1]} ${value}`) } : null;
  } }];
  const front = /^\s*---[^\n]*\n([\s\S]*?)\n---/.exec(code);
  const title = front && /^title:[ \t]*(.*)$/m.exec(front[1]);
  const titleValue = title ? title[1].startsWith('"') ? (() => { try { return JSON.parse(title[1]); } catch { return title[1]; } })() : title[1].replace(/^'(.*)'$/, "$1") : "";
  sheetFields.push({ id: "title", label: "題", type: "text", value: titleValue, set(value) {
    if (/[\r\n]/.test(value)) return null;
    if (front && title) { const start = front.index + front[0].indexOf(front[1]) + title.index + title[0].indexOf(":") + 1; return { code: put(code, { start, end: start + title[0].length - title[0].indexOf(":") - 1 }, ` ${JSON.stringify(value)}`) }; }
    return { code: front ? put(code, at(front[0].lastIndexOf("\n---")), `\ntitle: ${JSON.stringify(value)}`) : `---\ntitle: ${JSON.stringify(value)}\n---\n${code}` };
  } });
  const adds: Add[] = [...nodeAdds(), { id: "group", label: containerName, run: () => addGroup() }];
  if (!agent) adds.push({ id: "icon", label: "記号", run() { const name = freeName(used); return { code: append(`${name}@{ icon: "symbol:star", form: "square", label: "記号" }`), select: `n:${name}`, write: true }; } }, { id: "image", label: "画像", run() { const name = freeName(used); return { code: append(`${name}@{ img: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='48'%3E%3Crect width='64' height='48' fill='%23ddd'/%3E%3C/svg%3E", label: "画像", w: 80, h: 60 }`), select: `n:${name}`, write: true }; } });
  if (agent) adds.push({ id: "connector", label: "接続先", run() { const name = freeName(used, "connector"); return { code: append(`connector ${name}["接続先"]`), select: `n:${name}`, write: true }; } }, { id: "global", label: "共有の入力", run() { const name = freeName(used); return { code: append(`global\n  ${name}["共有の入力"]@{ shape: input }\nend`), select: `n:${name}`, write: true }; } });
  return { items, fields: sheetFields, adds, links: linkChoices, connect(from, to, link) {
    const [a, b] = [names.get(from), names.get(to)];
    if (!a || !b) return null;
    const nth = model.edges.filter((edge) => edge.start === a && edge.end === b).length;
    return { code: append(`${a} ${writeLink(lookOf(link))} ${b}`), select: `e:${astName(a)}>${astName(b)}${nth ? `#${nth + 1}` : ""}` };
  } };
}

export const flow: Driver = {
  id: "flow", label: "フロー図", words: /^(graph|flowchart(?:-elk)?)\b/, template: "graph TD\n  A([開始]) --> B[処理]\n  B --> C([終了])",
  read: (reading) => readFlowSheet(reading, "flow"),
};
