import { addLineAtEnd, all, astName, freeName, indentAt, put, quoted, rename, splice, swap, textOf, walk } from "./text.ts";
import type { Add, Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

interface Argument { value: string; name?: string; range: Span }
interface Entry { ast: string; alias: string; label: string; parent: number; kind?: string; techn?: string; descr?: string; type?: string }
const decode = (value: string): string => value.replace(/&(?:#(\d+)|quot|amp|lt|gt|apos);/g, (text, number: string) => number ? String.fromCodePoint(Number(number)) : ({ "&quot;": '"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&apos;": "'" }[text] ?? text));
const quote = (value: string): string | null => /[\r\n]/.test(value) ? null : `"${value.replace(/[&#"]|^\s+|\s+$/g, (text) => [...text].map((char) => `#${char.codePointAt(0)};`).join(""))}"`;
const elementKinds: Choice[] = [["Person", "人"], ["Person_Ext", "外部の人"], ...[ ["System", "システム"], ["Container", "コンテナ"], ["Component", "コンポーネント"] ].flatMap(([name, label]) => [[name, label], [`${name}Db`, `${label}のデータベース`], [`${name}Queue`, `${label}のキュー`], [`${name}_Ext`, `外部の${label}`], [`${name}Db_Ext`, `外部の${label}のデータベース`], [`${name}Queue_Ext`, `外部の${label}のキュー`]])].map(([value, label]) => ({ value, label }));
const boundaryKinds: Choice[] = [["Boundary", "境界"], ["Enterprise_Boundary", "組織の境界"], ["System_Boundary", "システムの境界"], ["Container_Boundary", "コンテナの境界"], ["Deployment_Node", "配置先"], ["Node", "配置先"], ["Node_L", "左寄せの配置先"], ["Node_R", "右寄せの配置先"]].map(([value, label]) => ({ value, label }));
const relations: Choice[] = [["Rel", "関係"], ["BiRel", "双方向"], ["Rel_Back", "逆向き"], ["Rel_U", "上へ"], ["Rel_Up", "上へ"], ["Rel_D", "下へ"], ["Rel_Down", "下へ"], ["Rel_L", "左へ"], ["Rel_Left", "左へ"], ["Rel_R", "右へ"], ["Rel_Right", "右へ"], ["RelIndex", "順番付き"]].map(([value, label]) => ({ value, label }));
const family = (macro: string): string => /^(?:Container|Component)(?!_Boundary)/i.test(macro) ? "technical" : /^(?:Deployment_Node|Node(?:_[LR])?)$/i.test(macro) ? "deployment" : /^(?:Person|System(?!_Boundary))/i.test(macro) ? "simple" : "boundary";
const schema = (node: Ast): string[] => node.type === "Relation" ? [...node.macro.toLowerCase() === "relindex" ? ["index"] : [], "from", "to", "label", "techn", "descr", "sprite", "tags", "link"] : family(node.macro) === "technical" ? ["alias", "label", "techn", "descr", "sprite", "tags", "link"] : family(node.macro) === "deployment" ? ["alias", "label", "type", "descr", "sprite", "tags", "link"] : node.type === "Element" ? ["alias", "label", "descr", "sprite", "tags", "link"] : node.macro.toLowerCase() === "boundary" ? ["alias", "label", "type", "tags", "link"] : ["alias", "label", "tags", "link"];

export const c4: Driver = {
  id: "c4", label: "C4 図", words: /^C4(?:Context|Container|Component|Dynamic|Deployment)\b/i,
  template: 'C4Context\n  title システムの全体像\n  Person(user, "利用者", "サービスを使う人")\n  System_Boundary(area, "システム") {\n    System(app, "受付", "申込みを受け付ける")\n  }\n  Rel(user, app, "申し込む")',
  read(reading) {
    const { code, ast, model } = reading;
    const nodes = all(ast, "Element", "Boundary"), edges = all(ast, "Relation");
    const data: Entry[] = [...model.elements, ...model.boundaries];
    const used = data.map((entry) => entry.alias), parents = new Map<string, string>();
    walk(ast, (node, ancestors) => { const parent = ancestors.filter((other) => other.type === "Boundary").at(-1); if (parent) parents.set(node.id, parent.id); });
    const argument = (node: Ast, key: string): Argument | undefined => {
      const args: Argument[] = node.args, names = schema(node);
      return [...args].reverse().find((arg) => arg.name?.toLowerCase() === key.toLowerCase()) ?? args.filter((arg) => !arg.name)[names.indexOf(key)];
    };
    const reference = (name: string): string | null => {
      const symbol = reading.symbols.find((symbol) => symbol.role === "def" && symbol.name === name && ["element", "boundary"].includes(symbol.kind));
      if (!symbol) return null;
      const raw = textOf(code, quoted(code, symbol.range));
      return raw.startsWith('"') ? raw : `"${raw}"`;
    };
    const argChange = (node: Ast, key: string, value: string): { start: number; end: number; text: string } | null => {
      const arg = argument(node, key), text = quote(value);
      if (text === null) return null;
      if (arg) return { ...arg.range, text: `${arg.name ? `$${arg.name}=` : ""}${text}` };
      const last: Argument | undefined = node.args.at(-1), start = code.indexOf(")", last?.range.end ?? node.range.start);
      return start < 0 || start >= node.range.end ? null : { start, end: start, text: `, $${key}=${text}` };
    };
    const setArg = (node: Ast, key: string, value: string): Result => {
      const args: Argument[] = node.args, named = args.filter((arg) => arg.name?.toLowerCase() === key.toLowerCase());
      if (!value && named.length) {
        const changes = named.map((arg) => ({ start: args[args.indexOf(arg) - 1]?.range.end ?? arg.range.start, end: arg.range.end, text: "" }));
        const positional = args.filter((arg) => !arg.name)[schema(node).indexOf(key)];
        if (positional) changes.push({ ...positional.range, text: '""' });
        return { code: splice(code, changes) };
      }
      if (!value && !argument(node, key)) return { code };
      const change = argChange(node, key, value);
      return change ? { code: splice(code, [change]) } : null;
    };
    const idOf = (name: string) => data.find((entry) => entry.alias === name)?.ast;
    const nameOf = (node: Ast) => data.find((entry) => entry.ast === node.id)?.alias ?? node.alias;
    const edgeId = (from: string, to: string, before = Infinity) => {
      const count = edges.filter((edge) => edge.range.start < before && edge.from === from && edge.to === to).length;
      return `rel:${astName(from)}->${astName(to)}${count ? `@${count + 1}` : ""}`;
    };
    const append = (text: string, parent?: Ast) => parent ? put(code, { start: parent.range.end - 1, end: parent.range.end - 1 }, `\n${indentAt(code, parent.range.start)}  ${text.replace(/\n/g, `\n${indentAt(code, parent.range.start)}  `)}\n${indentAt(code, parent.range.start)}`) : addLineAtEnd(code, text);
    const remove = (statements: Ast[], unwrap?: Ast): Result => {
      const removed = new Set(statements), changes = statements.map((node) => ({ ...node.range, text: "" }));
      for (const boundary of all(ast, "Boundary").sort((a, b) => b.range.start - a.range.start)) {
        const empty = (boundary.children ?? []).every((child) => removed.has(child));
        if (!empty && boundary !== unwrap) continue;
        const last: Argument | undefined = boundary.args.at(-1), close = code.indexOf(")", last?.range.end ?? boundary.range.start), open = code.indexOf("{", close + 1);
        if (open < 0 || open >= boundary.range.end) return null;
        changes.push({ start: boundary.range.start, end: open + 1, text: "" }, { start: boundary.range.end - 1, end: boundary.range.end, text: "" });
        if (empty) removed.add(boundary);
      }
      // C4 はヘッダーだけの空の図を受け付けない。
      if (!model.title && !model.accTitle && !model.accDescr && all(ast, "Element", "Boundary", "Relation", "Style").every((node) => removed.has(node) || node === unwrap)) return null;
      return { code: splice(code, changes) };
    };
    const adds = (parent?: Ast): Add[] => [...elementKinds, ...boundaryKinds].map((choice) => ({ id: choice.value, label: choice.label, run() {
      const boundary = boundaryKinds.includes(choice), name = freeName(used, boundary ? "area" : "item");
      const extra = family(choice.value) === "technical" || family(choice.value) === "deployment" ? ', ""' : "";
      return { code: append(`${choice.value}(${name}, "${choice.label}"${extra})${boundary ? ` {\n  System(${freeName([...used, name], "item")}, "システム")\n}` : ""}`, parent), select: `${boundary ? "boundary" : "element"}:${name}`, write: true };
    } }));
    const items: Item[] = [];
    for (const node of nodes) {
      const entry = data.find((other) => other.ast === node.id);
      if (!entry) continue;
      const boundary = node.type === "Boundary", ownFamily = family(node.macro);
      const palette = (boundary ? boundaryKinds : elementKinds).filter((choice) => family(choice.value) === ownFamily && (node.macro.toLowerCase() === "boundary") === (choice.value.toLowerCase() === "boundary"));
      const macro: string = (boundary ? boundaryKinds : elementKinds).find((choice) => choice.value.toLowerCase() === node.macro.toLowerCase())?.value ?? node.macro;
      if (!palette.some((choice) => choice.value === macro)) palette.push({ value: macro, label: macro });
      const fields: Field[] = [{ id: "label", label: "名前", type: "text", value: decode(entry.label), set: (value) => setArg(node, "label", value) }, { id: "alias", label: "識別名", type: "text", value: decode(entry.alias), set(value) {
        if (value === decode(entry.alias)) return { code };
        const text = quote(value);
        if (!value || !text || used.some((name) => decode(name) === value && name !== entry.alias)) return null;
        const stored = text.slice(1, -1).replace(/#(\d+);/g, "&#$1;");
        return { code: rename(reading, ["element", "boundary"], entry.alias, (span) => /^[\p{L}\p{N}_.-]+$/u.test(value) && !textOf(code, span).startsWith('"') ? value : text), select: node.alias ? `${boundary ? "boundary" : "element"}:${astName(stored)}` : node.id };
      } }, { id: "kind", label: "種類", type: "select", value: macro, choices: palette, set(value) {
        return palette.some((choice) => choice.value === value) ? { code: put(code, { start: node.range.start, end: node.range.start + node.macro.length }, value) } : null;
      } }];
      if (ownFamily === "technical") fields.push({ id: "techn", label: "技術", type: "text", value: decode(entry.techn ?? ""), set: (value) => setArg(node, "techn", value) });
      if (ownFamily === "deployment" || node.macro.toLowerCase() === "boundary") fields.push({ id: "type", label: "区分", type: "text", value: decode(entry.type ?? ""), set: (value) => setArg(node, "type", value) });
      if (!boundary || ownFamily === "deployment") fields.push({ id: "descr", label: "説明", type: "text", value: decode(entry.descr ?? ""), set: (value) => setArg(node, "descr", value) });
      const siblings = nodes.filter((other) => parents.get(other.id) === parents.get(node.id)), index = siblings.indexOf(node);
      items.push({ id: node.id, kind: (boundary ? boundaryKinds : elementKinds).find((choice) => choice.value === macro)?.label ?? "項目", label: decode(entry.label), shape: "box", parent: parents.get(node.id), main: "label", connects: true, fields, adds: boundary ? adds(node) : undefined,
        remove() {
          return remove([...(boundary ? [] : [node]), ...edges.filter((edge) => edge.from === entry.alias || edge.to === entry.alias)], boundary ? node : undefined);
        },
        ...(index > 0 ? { up: () => ({ code: swap(code, siblings[index - 1].range, node.range) }) } : {}),
        ...(index < siblings.length - 1 ? { down: () => ({ code: swap(code, node.range, siblings[index + 1].range) }) } : {}),
      });
    }
    for (const edge of edges) {
      const fields: Field[] = ["label", "techn", "descr"].map((key) => ({ id: key, label: key === "label" ? "文字" : key === "techn" ? "通信方式" : "説明", type: "text", value: decode(argument(edge, key)?.value ?? ""), set: (value) => setArg(edge, key, value) }));
      const macro = relations.find((choice) => choice.value.toLowerCase() === edge.macro.toLowerCase())?.value ?? edge.macro;
      fields.push({ id: "kind", label: "向き", type: "select", value: macro, choices: relations, set(value) {
        if (!relations.some((choice) => choice.value === value)) return null;
        const changes = [{ start: edge.range.start, end: edge.range.start + edge.macro.length, text: value }];
        const index = argument(edge, "index");
        if (macro === "RelIndex" && value !== "RelIndex") {
          const from = argument(edge, "from"); if (!index || !from) return null;
          changes.push({ start: index.range.start, end: from.range.start, text: "" });
        } else if (macro !== "RelIndex" && value === "RelIndex") { const from = argument(edge, "from"); if (!from) return null; changes.push({ start: from.range.start, end: from.range.start, text: "1, " }); }
        return { code: splice(code, changes) };
      } });
      const replaceEnds = (from: string, to: string): Result => {
        const a = argument(edge, "from"), b = argument(edge, "to"), left = reference(from), right = reference(to);
        return a && b && left && right ? { code: splice(code, [{ ...a.range, text: `${a.name ? `$${a.name}=` : ""}${left}` }, { ...b.range, text: `${b.name ? `$${b.name}=` : ""}${right}` }]), select: edgeId(from, to, edge.range.start) } : null;
      };
      const siblings = edges.filter((other) => parents.get(other.id) === parents.get(edge.id)), index = siblings.indexOf(edge);
      items.push({ id: edge.id, kind: "関係", label: decode(argument(edge, "label")?.value ?? "") || `${edge.from} → ${edge.to}`, shape: "line", from: idOf(edge.from), to: idOf(edge.to), main: "label", fields,
        remove: () => remove([edge]), reverse: () => edge.from === edge.to ? null : replaceEnds(edge.to, edge.from), attach(end, target) { const node = nodes.find((other) => other.id === target); return node ? replaceEnds(end === "from" ? nameOf(node) : edge.from, end === "to" ? nameOf(node) : edge.to) : null; },
        ...(index > 0 ? { up: () => ({ code: swap(code, siblings[index - 1].range, edge.range) }) } : {}),
        ...(index < siblings.length - 1 ? { down: () => ({ code: swap(code, edge.range, siblings[index + 1].range) }) } : {}),
      });
    }
    const titles = [...code.matchAll(/^[ \t]*title[ \t]+[^\r\n]*/gim)].filter((match) => !all(ast, "Element", "Relation", "Style").some((node) => node.range.start <= match.index && node.range.end > match.index));
    const title = titles.at(-1);
    const titleRange = (match: RegExpMatchArray): Span => ({ start: match.index! + match[0].search(/title/i), end: match.index! + match[0].split("%%")[0].trimEnd().length });
    return { items, fields: [{ id: "title", label: "題", type: "text", value: (model.title ?? "").split("%%")[0].trimEnd(), set(value) {
      if (/[\r\n;]/.test(value) || value.includes("%%") || value !== value.trim()) return null;
      if (!value && !nodes.length && !edges.length && !all(ast, "Style").length && !model.accTitle && !model.accDescr) return null;
      return { code: !value ? splice(code, titles.map((match) => ({ ...titleRange(match), text: "" }))) : title ? put(code, titleRange(title), `title ${value}`) : addLineAtEnd(code, `title ${value}`) };
    } }], adds: adds(), links: relations, connect(from, to, kind) {
      const a = nodes.find((node) => node.id === from), b = nodes.find((node) => node.id === to);
      const left = a && reference(nameOf(a)), right = b && reference(nameOf(b));
      return a && b && left && right && relations.some((choice) => choice.value === kind) ? { code: addLineAtEnd(code, `${kind}(${kind === "RelIndex" ? "1, " : ""}${left}, ${right}, "関係")`), select: edgeId(nameOf(a), nameOf(b)), write: true } : null;
    } };
  },
};
