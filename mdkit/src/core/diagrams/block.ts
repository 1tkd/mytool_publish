import { addLineAtEnd, all, astName, freeName, indentAt, put, rename, splice, swap, textOf, walk } from "./text.ts";
import type { Add, Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

const shapes = [
  ["square", "四角", "[", "]"], ["round", "角丸", "(", ")"], ["stadium", "長円", "([", "])"], ["subroutine", "二重の四角", "[[", "]]"], ["cylinder", "円柱", "[(", ")]"], ["circle", "円", "((", "))"], ["doublecircle", "二重の円", "(((", ")))"], ["rect_left_inv_arrow", "旗", ">", "]"], ["diamond", "ひし形", "{", "}"], ["hexagon", "六角形", "{{", "}}"], ["lean_right", "右に傾いた四角", "[/", "/]"], ["lean_left", "左に傾いた四角", "[\\", "\\]"], ["trapezoid", "台形", "[/", "\\]"], ["inv_trapezoid", "逆台形", "[\\", "/]"], ["block_arrow", "太い矢印", "<[", "]>"],
];
const shapeChoices: Choice[] = shapes.map(([value, label]) => ({ value, label }));
const links: Choice[] = [["-->", "矢印"], ["---", "線"], ["--o", "丸"], ["--x", "ばつ"], ["<-->", "両向きの矢印"], ["==>", "太い矢印"], ["===", "太い線"], ["<==>", "太い両矢印"], ["-.->", "点線の矢印"], ["-.-", "点線"], ["<-.->", "点線の両矢印"]].map(([value, label]) => ({ value, label }));
const arrowChoices: Choice[] = [["right", "右"], ["left", "左"], ["up", "上"], ["down", "下"], ["x", "左右"], ["y", "上下"], ["up, right", "上と右"], ["right, down", "右と下"], ["down, left", "下と左"], ["left, up", "左と上"], ["x, down", "左右と下"], ["x, up", "左右と上"], ["y, left", "上下と左"], ["y, right", "上下と右"], ["up, right, down, left", "四方向"]].map(([value, label]) => ({ value, label }));
const escape = (value: string): string => value.replace(/[&#"`<>]/g, (char) => char === '"' ? "#quot;" : `#${char.charCodeAt(0)};`);
const unescape = (value: string): string => value.replace(/&(?:quot|amp|lt|gt|apos|nbsp|#\d+);/g, (entity) => ({ "&quot;": '"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&apos;": "'", "&nbsp;": " " })[entity] ?? String.fromCodePoint(Number(entity.slice(2, -1))));
const labelText = (value: string, markdown = false): string | null => /\r|\u0000/.test(value) ? null : markdown ? `"\`${escape(value)}\`"` : `"${escape(value)}"`;
const identifier = (value: string) => /^[\p{L}\p{N}_]+$/u.test(value) && !/^(block|columns|space|end|default|linkStyle|interpolate|classDef|class|style|accTitle|accDescr)$/i.test(value);
interface Block { id: string; ast: string; type: string; label: string; span: number; cells?: number; columns?: number; anonymous?: boolean; markdown?: boolean; directions?: string[]; children: Block[] }
interface Edge { ast: string; start: string; end: string; label: string; arrowTypeStart: string; arrowTypeEnd: string; thickness: string; pattern: string }

export const block: Driver = {
  id: "block", label: "ブロック図", words: /^block(?:-beta)?\b/,
  template: 'block\n  columns 3\n  A["受付"] arrow<["送る"]>(right) B["処理"]\n  space:2 C[("保存先")]\n  B --> C',
  read(reading) {
    const { code, ast, model } = reading, header = /^[ \t]*block(?:-beta)?(?=\s|$)/m.exec(code);
    if (!header) return null;
    const mentions = all(ast, "Block", "Composite", "Space"), groups = all(ast, "Composite"), edges = all(ast, "Edge");
    const data: Block[] = [], parent = new Map<string, Block>();
    const collect = (nodes: Block[], group?: Block) => { for (const node of nodes) { data.push(node); if (group) parent.set(node.id, group); collect(node.children, node); } };
    collect(model.blocks);
    const edgeData: Edge[] = model.edges;
    const byId = (id: string) => data.find((node) => node.ast === id);
    const idOf = (name: string) => data.find((node) => node.id === name)?.ast;
    const astOf = (node: Block) => mentions.find((part) => part.id === node.ast)!;
    const ownOf = (node: Block) => mentions.filter((part) => part.name === node.id || part.id === node.ast);
    const anonymous = mentions.filter((node) => node.type === "Space" || node.type === "Composite" && !node.name);
    const siblings = new Map<Ast, Ast[]>();
    walk(ast, (node) => { for (const child of node.children ?? []) siblings.set(child, node.children!); });
    const attached = (node: Ast): boolean => { const list = siblings.get(node) ?? [], at = list.indexOf(node); return list[at - 1]?.type === "Edge" || list[at + 1]?.type === "Edge"; };
    const opening = (node: Ast): Span => {
      let at = node.range.start;
      const limit = node.children?.[0]?.range.start ?? node.range.end;
      while (at < limit) {
        if (code[at] === '"') { const markdown = code[at + 1] === "`", close = code.indexOf(markdown ? '`"' : '"', at + (markdown ? 2 : 1)); if (close < 0) break; at = close + (markdown ? 2 : 1); continue; }
        if (code[at] === "\n") break;
        at++;
      }
      return { start: node.range.start, end: at };
    };
    const content = (node: Ast): Span | undefined => {
      if (!node.nameRange && node.type !== "Composite") return;
      const end = node.type === "Composite" ? opening(node).end : node.range.end;
      const start = node.nameRange?.end ?? node.range.start + 5, raw = code.slice(start, end).trimEnd(), width = /:\d+$/.exec(raw);
      return { start, end: width ? start + width.index : start + raw.length };
    };
    const shape = (value: string, text: string, dirs: string[], markdown = false): string | null => {
      const found = shapes.find(([kind]) => kind === value), label = labelText(text, markdown);
      return found && label ? `${found[2]}${label}${found[3]}${value === "block_arrow" ? `(${dirs.join(",") || "right"})` : ""}` : null;
    };
    const setLook = (node: Block, next: { type?: string; label?: string; directions?: string[] }): Result => {
      const own = ownOf(node), target = [...own].reverse().find((part) => part.shape) ?? own[0], range = content(target);
      const text = shape(next.type ?? (node.type === "na" ? "square" : node.type), next.label ?? unescape(node.label), next.directions ?? node.directions ?? ["right"], node.markdown);
      return text && range ? { code: put(code, range, text) } : null;
    };
    const setGroupLabel = (node: Block, value: string): Result => {
      const own = ownOf(node), target = [...own].reverse().find((part) => part.shape) ?? astOf(node), range = content(target), text = shape("square", value, [], node.markdown);
      if (!range || !text) return null;
      if (!value) return { code: splice(code, own.filter((part) => part.shape).flatMap((part) => { const range = content(part); return range ? [{ ...range, text: "" }] : []; })) };
      const name = node.anonymous ? freeName(data.map((other) => other.id), "Group") : undefined;
      return { code: put(code, range, `${name ? `:${name}` : ""}${text}`), ...(name ? { select: `block:${name}` } : {}) };
    };
    const width = (node: Block): Field => ({ id: "width", label: node.type === "space" ? "空ける列の数" : "幅（列の数）", type: "number", min: 1, step: 1, value: String(node.type === "space" ? node.cells ?? 1 : node.span), set(value) {
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 1000) return null;
      const target = astOf(node);
      const range = target.type === "Composite" ? opening(target) : target.range, raw = textOf(code, range), found = /:\d+[ \t]*$/.exec(raw);
      const start = found ? range.start + found.index : range.start + raw.trimEnd().length;
      if (node.anonymous) { const name = freeName(data.map((other) => other.id), "Group"); return { code: put(code, { start, end: start }, `:${name}:${Number(value)}`), select: `block:${name}` }; }
      return { code: put(code, { start, end: found ? start + found[0].trimEnd().length : start }, `:${Number(value)}`) };
    } });
    const columns = (group?: Ast): Field => {
      const own = (group?.children ?? ast.children ?? []).filter((node) => node.type === "Columns"), last = own.at(-1), value = last?.columns ?? -1;
      return { id: "columns", label: "列の数（0 で自動）", type: "number", min: 0, step: 1, value: String(value < 0 ? 0 : value), set(next) {
        if (!/^\d+$/.test(next) || Number(next) > 1000) return null;
        const text = `columns ${Number(next) || "auto"}`;
        if (last) return { code: put(code, last.range, text) };
        const at = group ? opening(group).end : header.index + header[0].length;
        return { code: put(code, { start: at, end: at }, `\n${group ? indentAt(code, group.range.start) + "  " : "  "}${text}${code[at] === "\n" || code[at] === "\r" || !group ? "" : `\n${indentAt(code, group.range.start)}  `}`) };
      } };
    };
    const append = (text: string, group?: Ast): string => {
      if (!group) return addLineAtEnd(code, text, "");
      const at = group.range.end - 3;
      return put(code, { start: at, end: at }, `${indentAt(code, group.range.start)}  ${text}\n${indentAt(code, group.range.start)}`);
    };
    const add = (kind: string, group?: Ast): Result => {
      const name = freeName(data.map((node) => node.id), kind === "group" ? "Group" : "Block"), at = group ? group.range.end - 3 : code.trimEnd().length;
      const text = kind === "space" ? "space" : kind === "group" ? `block:${name}["まとまり"]\n  columns auto\nend` : `${name}${shape(kind, kind === "block_arrow" ? "向き" : "項目", ["right"])}`;
      const n = anonymous.filter((node) => node.range.start < at).length + 1;
      return { code: append(text, group), select: kind === "space" ? `block:id-${n}` : `block:${name}`, ...(kind === "space" ? {} : { write: true }) };
    };
    const adds = (group?: Ast): Add[] => [...shapes.map(([value, label]) => ({ id: value, label, run: () => add(value, group) })), { id: "group", label: "まとまり", run: () => add("group", group) }, { id: "space", label: "空き", run: () => add("space", group) }];
    const deleteParts = (parts: Span[], replacement?: { span: Span; text: string }): string => {
      const unique = parts.filter((part, at) => !parts.some((other, index) => index !== at && other.start <= part.start && other.end >= part.end && (other.start < part.start || other.end > part.end || index < at)));
      return splice(code, unique.map((span) => ({ ...span, text: replacement && span.start === replacement.span.start && span.end === replacement.span.end ? replacement.text : " " })));
    };
    const move = (node: Block, other: Block): Result => {
      const a = astOf(node), b = astOf(other);
      if (!attached(a) && !attached(b)) return { code: swap(code, a.range, b.range) };
      if (!a.name || !b.name) return null;
      const first = Math.min(a.range.start, b.range.start), before = a.range.start < b.range.start ? b : a, after = before === a ? b : a, indent = indentAt(code, first);
      return { code: splice(code, [{ start: first, end: first, text: `${textOf(code, before.range)}\n${indent}${textOf(code, after.range)}\n${indent}` }, { ...a.range, text: a.name }, { ...b.range, text: b.name }]) };
    };
    const remove = (node: Block): Result => {
      const own = ownOf(node), group = groups.find((part) => part.id === node.ast), related = edges.filter((edge) => edge.start === node.id || edge.end === node.id);
      if (group) {
        const head = opening(group), close = { start: group.range.end - 3, end: group.range.end };
        return { code: deleteParts([head, close, ...own.filter((part) => part !== group).map((part) => part.range), ...related.map((part) => part.range)]) };
      }
      const container = parent.get(node.id), peer: Block[] = container?.children ?? model.blocks, parentAst = container && astOf(container);
      const hasStatement = (parentAst?.children ?? ast.children ?? []).some((part) => ["Columns", "Class", "ClassDef", "Style"].includes(part.type));
      return { code: deleteParts([...own.map((part) => part.range), ...related.map((part) => part.range)], peer.length === 1 && !hasStatement ? { span: astOf(node).range, text: "columns auto" } : undefined) };
    };
    const items: Item[] = [];
    for (const node of data) {
      const part = astOf(node), composite = part.type === "Composite", container = parent.get(node.id), peers: Block[] = container?.children ?? model.blocks;
      const index = peers.indexOf(node), previous = peers[index - 1], next = peers[index + 1];
      const fields: Field[] = [];
      if (node.type !== "space") {
        fields.push({ id: "label", label: composite ? "題" : "文字", type: "lines", value: unescape(node.label), set: (value) => composite ? setGroupLabel(node, value) : setLook(node, { label: value }) });
        fields.push({ id: "name", label: "識別名", type: "text", value: node.id, set(value) {
          if (value === node.id) return { code };
          if (!identifier(value) || data.some((other) => other !== node && other.id === value)) return null;
          if (!/^\w+$/.test(value) && all(ast, "Style", "Class").some((part) => part.targets?.some((target: { name: string }) => target.name === node.id))) return null;
          return { code: node.anonymous ? put(code, { start: part.range.start + 5, end: part.range.start + 5 }, `:${value}`) : rename(reading, ["block"], node.id, () => value), select: `block:${astName(value)}` };
        } });
        if (!composite) fields.push({ id: "shape", label: "形", type: "select", choices: shapeChoices, value: node.type === "na" ? "square" : node.type, set: (value) => setLook(node, { type: value }) });
        if (node.type === "block_arrow") { const value = (node.directions ?? ["right"]).join(", "); fields.push({ id: "directions", label: "矢印の向き", type: "select", choices: arrowChoices.some((choice) => choice.value === value) ? arrowChoices : [...arrowChoices, { value, label: value }], value, set(next) { const directions = next.split(/,\s*/); return directions.length && directions.every((direction) => /^(right|left|up|down|x|y)$/.test(direction)) ? setLook(node, { directions }) : null; } }); }
      }
      fields.push(width(node));
      if (composite) fields.push(columns(part));
      const itemAdds = composite ? adds(part) : [];
      if (!composite && node.type !== "space" && !attached(part) && ownOf(node).length === 1) itemAdds.push({ id: "wrap", label: "まとまりで囲む", run() {
        const name = freeName(data.map((other) => other.id), "Group"), indent = indentAt(code, part.range.start);
        return { code: put(code, part.range, `block:${name}["まとまり"]\n${indent}  ${textOf(code, part.range)}\n${indent}end`), select: `block:${name}`, write: true };
      } });
      items.push({ id: node.ast, ...(node.type === "space" ? { marks: [] } : {}), kind: node.type === "space" ? "空き" : composite ? "まとまり" : node.type === "block_arrow" ? "太い矢印" : "ブロック", label: node.type === "space" ? "空き" : unescape(node.label), shape: "box", parent: container?.ast, main: node.type === "space" ? undefined : "label", connects: node.type !== "space" && !node.anonymous, fields, adds: itemAdds, remove: () => remove(node),
        ...(previous ? { up: () => move(node, previous) } : {}),
        ...(next ? { down: () => move(node, next) } : {}),
      });
    }
    const edgeId = (from: string, to: string, except?: Ast, before = Infinity) => {
      const n = edges.filter((edge) => edge !== except && edge.start === from && edge.end === to && edge.range.start < before).length;
      return `edge:${astName(from)}->${astName(to)}${n ? `@${n + 1}` : ""}`;
    };
    const linkText = (kind: string, label: string): string | null => {
      if (!label) return kind;
      const text = labelText(label);
      if (!text) return null;
      const prefix = kind.includes("=") ? "==" : kind.includes(".") ? "-." : "--";
      return `${prefix} ${text} ${kind}`;
    };
    for (const part of edges) {
      const edge = edgeData.find((data) => data.ast === part.id);
      if (!edge) continue;
      const normalized = edge.pattern === "dotted" ? edge.arrowTypeStart === "arrow_point" ? "<-.->" : edge.arrowTypeEnd === "arrow_point" ? "-.->" : "-.-" : edge.thickness === "thick" ? edge.arrowTypeStart === "arrow_point" ? "<==>" : edge.arrowTypeEnd === "arrow_point" ? "==>" : "===" : edge.arrowTypeStart === "arrow_point" ? "<-->" : edge.arrowTypeEnd === "arrow_point" ? "-->" : edge.arrowTypeEnd === "arrow_circle" ? "--o" : edge.arrowTypeEnd === "arrow_cross" ? "--x" : "---";
      const known = links.find((link) => link.value === normalized), kind = known?.value ?? part.link;
      const choices = known ? links : [...links, { value: kind, label: "元の線" }];
      const change = (next: { kind?: string; label?: string }): Result => { const text = linkText(next.kind ?? kind, next.label ?? unescape(edge.label)); return text ? { code: put(code, part.range, text) } : null; };
      const changeEnds = (from: string, to: string): Result => {
        if (!data.some((node) => node.id === from) || !data.some((node) => node.id === to)) return null;
        // 共有された端の宣言を動かすと、隣の線まで変わる。
        const text = textOf(code, part.range), next = put(code, part.range, " ");
        return { code: addLineAtEnd(next, `${from} ${text} ${to}`, ""), select: edgeId(from, to, part) };
      };
      items.push({ id: part.id, kind: "線", label: unescape(edge.label) || `${edge.start} → ${edge.end}`, shape: "line", from: idOf(edge.start), to: idOf(edge.end), main: "label", fields: [
        { id: "label", label: "文字", type: "lines", value: unescape(edge.label), set: (value) => change({ label: value }) },
        { id: "kind", label: "線の種類", type: "select", value: kind, choices, set: (value) => choices.some((choice) => choice.value === value) ? change({ kind: value }) : null },
      ], remove: () => ({ code: put(code, part.range, " ") }), reverse: () => edge.start === edge.end ? null : changeEnds(edge.end, edge.start), attach(end, target) { const node = byId(target); return node && node.type !== "space" && !node.anonymous ? changeEnds(end === "from" ? node.id : edge.start, end === "to" ? node.id : edge.end) : null; } });
    }
    return { items, fields: [columns(), titleField(code)], adds: adds(), links,
      connect(from, to, kind) { const a = byId(from), b = byId(to); return a && b && !a.anonymous && !b.anonymous && a.type !== "space" && b.type !== "space" && links.some((link) => link.value === kind) ? { code: append(`${a.id} ${kind} ${b.id}`), select: edgeId(a.id, b.id) } : null; },
    };
  },
};

function titleField(code: string): Field {
  const front = /^\s*---[^\n]*\n([\s\S]*?)\n---/.exec(code), title = front && /^title:[ \t]*(.*)$/m.exec(front[1]);
  let value = title?.[1] ?? "";
  if (value.startsWith('"')) { try { value = JSON.parse(value); } catch { /* 複雑な YAML の値は変更時に引用する。 */ } }
  else if (value.startsWith("'")) value = value.slice(1, -1).replace(/''/g, "'");
  return { id: "title", label: "題", type: "text", value, set(next) {
    if (/[\r\n]/.test(next)) return null;
    if (front && title) { const start = front.index + front[0].indexOf(front[1]) + title.index; return { code: put(code, { start, end: start + title[0].length }, `title: ${JSON.stringify(next)}`) }; }
    return { code: front ? put(code, { start: front[0].lastIndexOf("\n---"), end: front[0].lastIndexOf("\n---") }, `\ntitle: ${JSON.stringify(next)}`) : `---\ntitle: ${JSON.stringify(next)}\n---\n${code}` };
  } };
}
