import { addLineAtEnd, all, astName, cutAll, freeName, indentAt, lineStart, put, quoted, rename, splice, swap, textOf, walk } from "./text.ts";
import type { Add, Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

const directions: Choice[] = [["LR", "左から右"], ["RL", "右から左"], ["TB", "上から下"], ["TD", "上から下"], ["BT", "下から上"]].map(([value, label]) => ({ value, label }));
const links: Choice[] = [["point", "矢印"], ["reversedPoint", "逆の矢印"], ["line", "線"], ["circle", "丸"], ["reversedCircle", "逆の丸"], ["cross", "ばつ"], ["reversedCross", "逆のばつ"], ["include", "含む"], ["extend", "拡張する"], ["generalization", "継承する"]].map(([value, label]) => ({ value, label }));
const operators: Record<string, string> = { point: "-->", reversedPoint: "<--", line: "--", circle: "--o", reversedCircle: "o--", cross: "--x", reversedCross: "x--", include: "..> : include", extend: "..> : extend", generalization: "--|>" };
const variants: Choice[] = [["normal", "人"], ["hollow", "輪郭の人"], ["awesome", "塗りつぶした人"], ["icon", "記号"]].map(([value, label]) => ({ value, label }));
const escape = (value: string): string => value.replace(/[&#"`<>]/g, (char) => `#${char.charCodeAt(0)};`);
const labelText = (value: string, markdown = false): string | null => /\r|\u0000/.test(value) ? null : markdown || value.includes("\n") ? `"\`${escape(value)}\`"` : `"${escape(value)}"`;
const identifier = (value: string): boolean => /^[A-Za-z0-9_]+$/.test(value) && !/^(actor|usecase|systemBoundary|end|direction|note|for|json|class|classDef|style|accTitle|accDescr)$/i.test(value);
interface Node { id: string; astId: string; label: string; labelType?: string; parentId?: string; type?: string; shape?: string; business?: boolean; icon?: string; stereotype?: string; value?: Record<string, unknown> }
interface Relation { id: string; astId: string; explicitId: boolean; source: string; target: string; type: string; arrowType: string; minlen: number; label?: string; labelType?: string }
interface Note { id: string; astId: string; target: string; label: string; labelType?: string }

const literalSpan = (code: string, span: Span): Span => code.slice(span.start - 2, span.start) === '"`' && code.slice(span.end, span.end + 2) === '`"' ? { start: span.start - 2, end: span.end + 2 } : quoted(code, span);
function stringAt(code: string, start: number, end: number): Span | undefined {
  if (code[start] !== '"') return;
  const close = code[start + 1] === "`" ? code.indexOf('`"', start + 2) : code.indexOf('"', start + 1);
  const stop = close + (code[start + 1] === "`" ? 2 : 1);
  return close >= 0 && stop <= end ? { start, end: stop } : undefined;
}

export const usecase: Driver = {
  id: "usecase", label: "ユースケース図", words: /^usecase(?:-beta)?\b/,
  template: 'usecase\n  direction LR\n  actor User("利用者")\n  systemBoundary App["注文システム"]\n    Order("注文する")\n    Pay("支払う")\n  end\n  User --> Order\n  Order ..> : include Pay',
  read(reading) {
    const { code, ast, model } = reading, header = all(ast, "Header")[0];
    if (!header) return null;
    const actors: Node[] = model.actors, cases: Node[] = model.useCases, boundaries: Node[] = model.boundaries, tables: Node[] = model.jsonTables;
    const relations: Relation[] = model.relationships, notes: Note[] = model.notes;
    const nodes = [...actors, ...cases, ...boundaries, ...tables], elements = all(ast, "Element"), groups = all(ast, "Boundary"), json = all(ast, "Json"), edges = all(ast, "Relation"), noteNodes = all(ast, "Note");
    const used = [...nodes.map((node) => node.id), ...relations.filter((edge) => edge.explicitId).map((edge) => edge.id)];
    const byId = (id: string) => nodes.find((node) => node.astId === id);
    const astOf = (name: string) => nodes.find((node) => node.id === name)?.astId;
    const declarations = (node: Node) => elements.filter((part) => part.name === node.id && part.declares);
    const implicit = (node: Ast) => code[node.range.start] === '"' || node.type === "Boundary" && code.slice(node.range.start, node.nameRange.start).trimEnd().endsWith('"');
    const spanOf = (node: Ast): Span => node.type === "Element" && node.kind === "actor" && node.declares ? { start: node.range.start - (/actor[ \t]+$/.exec(code.slice(lineStart(code, node.range.start), node.range.start))?.[0].length ?? 0), end: node.range.end } : node.range;
    const parent = new Map<string, string>();
    walk(ast, (node, parents) => { if (node.type === "Element" && node.declares) { const group = parents.find((ancestor) => ancestor.type === "Boundary"); if (group) parent.set(node.name, group.id); } });
    const declarationLiteral = (node: Ast): Span | undefined => {
      if (implicit(node)) return literalSpan(code, node.nameRange);
      if (node.labelRange) return literalSpan(code, node.labelRange);
      if (node.type !== "Boundary") return;
      const at = node.nameRange.end + /^[ \t]*/.exec(code.slice(node.nameRange.end))![0].length;
      if (code[at] !== "[" && code[at] !== "(") return;
      const start = at + 1 + /^[ \t]*/.exec(code.slice(at + 1))![0].length, literal = stringAt(code, start, node.endRange.start);
      if (literal) return literal;
      const end = code.indexOf(code[at] === "[" ? "]" : ")", start);
      return end < 0 || end > node.endRange.start ? undefined : { start, end };
    };
    const suffix = (node: Ast): { stereotype?: Span; classes: number } => {
      let at = declarationLiteral(node)?.end ?? node.nameRange.end, braces = 0;
      while (at < node.range.end) {
        const literal = stringAt(code, at, node.range.end);
        if (literal) { at = literal.end; continue; }
        if (code[at] === "{") braces++;
        if (code[at] === "}") braces--;
        if (!braces && code.slice(at, at + 2) === "<<") { const end = code.indexOf(">>", at + 2); if (end >= 0 && end < node.range.end) return { stereotype: { start: at, end: end + 2 }, classes: node.range.end }; }
        if (!braces && code.slice(at, at + 3) === ":::") return { classes: at };
        at++;
      }
      return { classes: node.range.end };
    };
    const bodyHeader = (node: Ast): Span => {
      let at = node.range.start, braces = 0;
      while (at < node.range.end) {
        const literal = stringAt(code, at, node.range.end);
        if (literal) { at = literal.end; continue; }
        if (code[at] === "{") braces++;
        if (code[at] === "}") braces--;
        if (code[at] === "\n" && !braces) break;
        at++;
      }
      return { start: node.range.start, end: at };
    };
    const metadata = (node: Node, values: Record<string, string | boolean>): Result => ({ code: addLineAtEnd(code, `${node.id}@{ ${Object.entries(values).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join(", ")} }`) });
    const commentsIn = (span: Span): string => {
      const comments: string[] = [];
      let at = span.start;
      while (at < span.end) {
        const literal = stringAt(code, at, span.end);
        if (literal) { at = literal.end; continue; }
        if (code.slice(at, at + 2) === "%%" && !code.slice(lineStart(code, at), at).trim()) { const end = code.indexOf("\n", at), stop = end < 0 ? span.end : Math.min(end, span.end); comments.push(code.slice(lineStart(code, at), stop)); at = stop; }
        at++;
      }
      return comments.join("\n");
    };
    const prune = (deleted: Set<string>, spans: Span[]): string => {
      const changes = spans.map((span) => ({ ...span, text: commentsIn(span) }));
      for (const node of all(ast, "Class", "Style", "Metadata")) {
        if (spans.some((span) => span.start <= node.range.start && span.end >= node.range.end) || !node.refs.some((name: string) => deleted.has(name))) continue;
        const kept: string[] = node.refs.filter((name: string) => !deleted.has(name));
        if (!kept.length) changes.push({ ...node.range, text: "" });
        else {
          const refs = reading.symbols.filter((symbol) => deleted.has(symbol.name) || kept.includes(symbol.name)).filter((symbol) => symbol.range.start >= node.range.start && symbol.range.end <= node.range.end);
          if (refs.length) changes.push({ start: refs[0].range.start, end: refs.at(-1)!.range.end, text: kept.join(",") });
        }
      }
      return splice(code, changes);
    };
    const removeRelation = (edge: Relation): Result => {
      const node = edges.find((part) => part.id === edge.astId)!;
      let next = prune(new Set(edge.explicitId ? [edge.id] : []), [node.range]);
      for (const name of new Set([edge.source, edge.target])) { const data = cases.find((part) => part.id === name); if (data && !declarations(data).length) next = addLineAtEnd(next, `${name}(${labelText(data.label, data.labelType === "markdown")})`); }
      return { code: next };
    };
    const renameNode = (node: Node, value: string): Result => {
      if (!identifier(value) || used.includes(value) && value !== node.id) return null;
      const kind = actors.includes(node) ? "actor" : cases.includes(node) ? "usecase" : boundaries.includes(node) ? "boundary" : "json";
      const own = [...declarations(node), ...groups.filter((part) => part.name === node.id)];
      const anonymous = own.find(implicit);
      if (!anonymous) return { code: rename(reading, [kind], node.id, () => value), select: `${kind}:${astName(value)}` };
      const span = literalSpan(code, anonymous.nameRange), label = labelText(node.label, node.labelType === "markdown");
      const symbols = reading.symbols.filter((symbol) => symbol.kind === kind && symbol.name === node.id && !(symbol.range.start >= span.start && symbol.range.end <= span.end));
      return { code: splice(code, [{ ...span, text: `${value}${kind === "boundary" ? `[${label}]` : `(${label})`}` }, ...symbols.map((symbol) => ({ ...symbol.range, text: value }))]), select: `${kind}:${astName(value)}` };
    };
    const setLabel = (node: Node, value: string): Result => {
      const text = labelText(value, node.labelType === "markdown");
      if (!text) return null;
      const own = boundaries.includes(node) ? groups.filter((part) => part.name === node.id) : declarations(node);
      if (!own.length) return { code: addLineAtEnd(code, `${node.id}(${text})`, "") };
      return { code: splice(code, own.map((part) => {
        const span = declarationLiteral(part);
        return span ? { ...span, text: implicit(part) ? `${node.id}${boundaries.includes(node) ? `[${text}]` : `(${text})`}` : text } : { start: part.nameRange.end, end: part.nameRange.end, text: boundaries.includes(node) ? `[${text}]` : `(${text})` };
      })) };
    };
    const addNode = (kind: string, group?: Ast): Result => {
      const name = freeName(used, kind === "actor" ? "Actor" : kind === "boundary" ? "System" : kind === "json" ? "Data" : "Usecase");
      const line = kind === "actor" ? `actor ${name}("利用者")` : kind === "boundary" ? `systemBoundary ${name}["システム"]\nend` : kind === "json" ? `json ${name}@{ "項目": "値" }` : `${name}${kind === "rect" ? '["処理"]' : '("操作")'}`;
      return { code: group ? put(code, { start: group.endRange.start, end: group.endRange.start }, `${indentAt(code, group.range.start)}  ${line}\n${indentAt(code, group.range.start)}`) : addLineAtEnd(code, line), select: `${kind === "rect" ? "usecase" : kind}:${astName(name)}`, write: true };
    };
    const nodeAdds = (group?: Ast): Add[] => [{ id: "actor", label: "アクター", run: () => addNode("actor", group) }, { id: "usecase", label: "ユースケース", run: () => addNode("usecase", group) }, { id: "rect", label: "四角い処理", run: () => addNode("rect", group) }];
    const noteAdd = (node: Node): Add => ({ id: "note", label: "ノート", run: () => ({ code: addLineAtEnd(code, `note for ${node.id} "メモ"`), select: `note:${notes.length + 1}`, write: true }) });
    const items: Item[] = [];
    for (const node of [...actors, ...cases]) {
      const own = declarations(node), first = own[0];
      const fields: Field[] = [
        { id: "label", label: "文字", type: "lines", value: node.label, set: (value) => setLabel(node, value) },
        { id: "name", label: "識別名", type: "text", value: node.id, set: (value) => renameNode(node, value) },
      ];
      if (actors.includes(node)) {
        fields.push({ id: "type", label: "姿", type: "select", choices: variants, value: node.icon ? "icon" : node.type ?? "normal", set(value) { return variants.some((choice) => choice.value === value) ? metadata(node, value === "icon" ? { type: "normal", business: false, icon: node.icon || "person" } : { type: value, icon: "", ...(value === "awesome" ? { business: false } : {}) }) : null; } },
          { id: "icon", label: "記号名", type: "text", value: node.icon ?? "", set(value) { return /["\\\r\n]|#\w+;/.test(value) ? null : metadata(node, { icon: value, ...(value ? { type: "normal", business: false } : {}) }); } });
      } else fields.push({ id: "shape", label: "形", type: "select", choices: [{ value: "ellipse", label: "楕円" }, { value: "rect", label: "四角" }], value: node.shape ?? "ellipse", set(value) {
        if (!["ellipse", "rect"].includes(value) || value === "rect" && node.business) return null;
        if (!own.length) return { code: addLineAtEnd(code, `${node.id}${value === "rect" ? `[${labelText(node.label)}]` : `(${labelText(node.label)})`}`) };
        const changes = own.map((part) => { const span = declarationLiteral(part); if (!span || implicit(part)) return { ...part.range, text: `${node.id}${value === "rect" ? `[${labelText(node.label, node.labelType === "markdown")}]` : `(${labelText(node.label, node.labelType === "markdown")})`}${textOf(code, part.range).slice(implicit(part) ? literalSpan(code, part.nameRange).end - part.range.start : part.nameRange.end - part.range.start)}` }; return { start: span.start - 1, end: span.end + 1, text: value === "rect" ? `[${textOf(code, span)}]` : `(${textOf(code, span)})` }; });
        return { code: splice(code, changes) };
      } });
      fields.push({ id: "business", label: "業務用", type: "check", value: node.business ? "true" : "", set(value) { return value && (node.icon || node.type === "awesome" || node.shape === "rect") ? null : metadata(node, { business: !!value }); } });
      fields.push({ id: "stereotype", label: "役割", type: "text", value: node.stereotype ?? "", set(value) {
        if (/[\r\n]/.test(value)) return null;
        if (!first) return { code: addLineAtEnd(code, `${node.id}(${labelText(node.label)})${value ? ` <<${escape(value)}>>` : ""}`) };
        const changes = own.map((part) => {
          const found = suffix(part);
          if (found.stereotype) return { ...found.stereotype, text: value ? `<<${escape(value)}>>` : "" };
          const at = found.classes;
          return { start: at, end: at, text: value ? ` <<${escape(value)}>>` : "" };
        });
        return { code: splice(code, changes) };
      } });
      const siblings = elements.filter((part) => part.declares && parent.get(part.name) === parent.get(node.id)), at = first ? siblings.indexOf(first) : -1;
      items.push({ id: node.astId, kind: actors.includes(node) ? "アクター" : "ユースケース", label: node.label, shape: "box", parent: node.parentId ? astOf(node.parentId) : undefined, main: "label", connects: true, fields, adds: [noteAdd(node)],
        remove() { const removed = relations.filter((edge) => edge.source === node.id || edge.target === node.id); const spans = [...own.map(spanOf), ...edges.filter((edge) => removed.some((data) => data.astId === edge.id)).map((edge) => edge.range), ...noteNodes.filter((note) => note.target === node.id).map((note) => note.range)]; let next = prune(new Set([node.id, ...removed.filter((edge) => edge.explicitId).map((edge) => edge.id)]), spans); for (const other of cases.filter((data) => data !== node && !declarations(data).length && removed.some((edge) => edge.source === data.id || edge.target === data.id))) next = addLineAtEnd(next, `${other.id}(${labelText(other.label)})`); return { code: next }; },
        ...(own.length === 1 && at > 0 ? { up: () => ({ code: swap(code, spanOf(siblings[at - 1]), spanOf(first)) }) } : {}),
        ...(own.length === 1 && at >= 0 && at < siblings.length - 1 ? { down: () => ({ code: swap(code, spanOf(first), spanOf(siblings[at + 1])) }) } : {}),
      });
    }
    for (const node of boundaries) {
      const part = groups.find((group) => group.name === node.id)!;
      const index = groups.indexOf(part);
      items.push({ id: node.astId, kind: "システムの境界", label: node.label, shape: "box", main: "label", fields: [
        { id: "label", label: "題", type: "lines", value: node.label, set: (value) => setLabel(node, value) }, { id: "name", label: "識別名", type: "text", value: node.id, set: (value) => renameNode(node, value) },
        { id: "type", label: "形", type: "select", value: node.type ?? "rect", choices: [{ value: "rect", label: "四角" }, { value: "package", label: "見出し付き" }], set: (value) => ["rect", "package"].includes(value) ? metadata(node, { type: value }) : null },
      ], adds: nodeAdds(part), remove: () => ({ code: prune(new Set([node.id]), [bodyHeader(part), part.endRange]) }),
        ...(index > 0 ? { up: () => ({ code: swap(code, groups[index - 1].range, part.range) }) } : {}),
        ...(index < groups.length - 1 ? { down: () => ({ code: swap(code, part.range, groups[index + 1].range) }) } : {}),
      });
    }
    for (const table of tables) {
      const part = json.find((node) => node.name === table.id)!;
      items.push({ id: table.astId, kind: "データ表", label: table.id, shape: "box", main: "name", connects: true, fields: [
        { id: "name", label: "識別名", type: "text", value: table.id, set: (value) => renameNode(table, value) },
        { id: "data", label: "データ", type: "lines", value: textOf(code, part.bodyRange), set(value) { try { const parsed: unknown = JSON.parse(value); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? { code: put(code, part.bodyRange, value) } : null; } catch { return null; } } },
      ], remove() { const removed = relations.filter((edge) => edge.source === table.id || edge.target === table.id); let next = prune(new Set([table.id, ...removed.filter((edge) => edge.explicitId).map((edge) => edge.id)]), [part.range, ...edges.filter((edge) => removed.some((data) => data.astId === edge.id)).map((edge) => edge.range)]); for (const other of cases.filter((node) => !declarations(node).length && removed.some((edge) => edge.source === node.id || edge.target === node.id))) next = addLineAtEnd(next, `${other.id}(${labelText(other.label)})`, ""); return { code: next }; } });
    }
    for (const note of notes) {
      const part = noteNodes.find((node) => node.id === note.astId)!;
      const at = part.targetRange.end + /^\s*/.exec(code.slice(part.targetRange.end, part.range.end))![0].length, span = stringAt(code, at, part.range.end);
      items.push({ id: note.astId, kind: "ノート", label: note.label, shape: "box", main: span ? "label" : undefined, fields: [
        ...(span ? [{ id: "label", label: "文", type: "lines" as const, value: note.label, set(value: string) { const text = labelText(value, note.labelType === "markdown"); return text ? { code: put(code, span, text) } : null; } }] : []),
        { id: "target", label: "付ける先", type: "select", value: astOf(note.target)!, choices: [...actors, ...cases].map((node) => ({ value: node.astId, label: node.label })), set(value) { const target = byId(value); return target && [...actors, ...cases].includes(target) ? { code: put(code, part.targetRange, target.id) } : null; } },
      ], remove: () => ({ code: cutAll(code, [part.range]) }) });
    }
    const permitted = (from: string, to: string, kind: string): boolean => {
      const a = nodes.find((node) => node.id === from), b = nodes.find((node) => node.id === to);
      if (!a || !b || boundaries.includes(a) || boundaries.includes(b)) return false;
      if (["include", "extend"].includes(kind)) return cases.includes(a) && cases.includes(b);
      if (kind === "generalization") return actors.includes(a) && actors.includes(b) || cases.includes(a) && cases.includes(b);
      return !!operators[kind] && (!(tables.includes(a) || tables.includes(b)) || ["point", "reversedPoint", "line"].includes(kind));
    };
    const relationId = (from: string, to: string, before = Infinity, except?: Relation): string => {
      const n = relations.filter((edge) => edge !== except && !edge.explicitId && edge.source === from && edge.target === to && edges.find((part) => part.id === edge.astId)!.range.start < before).length;
      return `rel:${astName(from)}->${astName(to)}${n ? `@${n + 1}` : ""}`;
    };
    const operator = (kind: string, label: string | undefined, markdown: boolean, minlen: number): string => {
      if (["include", "extend", "generalization"].includes(kind)) return operators[kind];
      const dashes = "-".repeat(Math.max(2, minlen + 1));
      const raw = kind === "point" ? `${dashes}>` : kind === "reversedPoint" ? `<${dashes}` : kind === "line" ? dashes : operators[kind];
      if (label === undefined || !label) return raw;
      return `${["reversedPoint", "reversedCircle", "reversedCross"].includes(kind) ? operators[kind] : "--"} ${labelText(label, markdown)} ${["reversedPoint", "reversedCircle", "reversedCross"].includes(kind) ? dashes : raw}`;
    };
    for (const edge of relations) {
      const part = edges.find((node) => node.id === edge.astId)!, kind = edge.type === "association" ? edge.arrowType : edge.type;
      const change = (next: { kind?: string; label?: string; minlen?: number; source?: string; target?: string }): Result => {
        const from = next.source ?? edge.source, to = next.target ?? edge.target, type = next.kind ?? kind;
        if (!permitted(from, to, type) || next.label !== undefined && !labelText(next.label)) return null;
        const length = ["point", "reversedPoint", "line"].includes(type) ? next.minlen ?? edge.minlen : 1;
        const changes = [{ ...part.arrowRange, text: operator(type, next.label ?? (edge.type === "association" ? edge.label : undefined), edge.labelType === "markdown", length) }];
        const [a, b] = part.children!;
        if (from !== edge.source) changes.push({ ...a.range, text: from });
        if (to !== edge.target) changes.push({ ...b.range, text: to });
        let result = splice(code, changes);
        for (const name of new Set([edge.source, edge.target])) { const node = cases.find((item) => item.id === name); if (node && !declarations(node).length && name !== from && name !== to) result = addLineAtEnd(result, `${name}(${labelText(node.label)})`); }
        return { code: result, select: edge.explicitId ? edge.astId : relationId(from, to, part.range.start, edge) };
      };
      const fields: Field[] = [{ id: "kind", label: "関係の種類", type: "select", value: kind, choices: links.filter((link) => permitted(edge.source, edge.target, link.value)), set: (value) => change({ kind: value }) }];
      if (edge.type === "association") fields.push({ id: "label", label: "文字", type: "lines", value: edge.label ?? "", set: (value) => change({ label: value }) });
      if (["point", "reversedPoint", "line"].includes(kind)) fields.push({ id: "length", label: "長さ", type: "number", value: String(edge.minlen), min: 1, step: 1, set: (value) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 100 ? change({ minlen: Number(value) }) : null });
      items.push({ id: edge.astId, kind: "関係", label: edge.type === "association" ? edge.label || `${edge.source} → ${edge.target}` : links.find((link) => link.value === kind)!.label, shape: "line", from: astOf(edge.source), to: astOf(edge.target), main: edge.type === "association" ? "label" : undefined, fields, remove: () => removeRelation(edge), reverse: () => edge.source === edge.target ? null : change({ source: edge.target, target: edge.source }), attach(end, target) { const node = byId(target); return node ? change({ [end === "from" ? "source" : "target"]: node.id }) : null; } });
    }
    const direction = all(ast, "Direction").at(-1);
    return { items, fields: [{ id: "direction", label: "向き", type: "select", choices: directions, value: direction ? textOf(code, direction.range).trim().split(/\s+/)[1] : model.direction, set(value) { return !directions.some((choice) => choice.value === value) ? null : { code: direction ? put(code, direction.range, `direction ${value}`) : put(code, { start: header.range.end, end: header.range.end }, `\n  direction ${value}`) }; } }, titleField(code)],
      adds: [...nodeAdds(), { id: "boundary", label: "システムの境界", run: () => addNode("boundary") }, { id: "json", label: "データ表", run: () => addNode("json") }], links,
      connect(from, to, kind) { const a = byId(from), b = byId(to); return a && b && permitted(a.id, b.id, kind) ? { code: addLineAtEnd(code, `${a.id} ${operators[kind]} ${b.id}`), select: relationId(a.id, b.id) } : null; },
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
