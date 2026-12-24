import { addLineAtEnd, all, astName, cutAll, freeName, put, rename, splice, swap, textOf } from "./text.ts";
import type { Add, Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

const sides: Choice[] = [["L", "左"], ["R", "右"], ["T", "上"], ["B", "下"]].map(([value, label]) => ({ value, label }));
const arrows: Choice[] = [["--", "線"], ["-->", "右へ矢印"], ["<--", "左へ矢印"], ["<-->", "両端に矢印"]].map(([value, label]) => ({ value, label }));
const decode = (value: string): string => value.replace(/&(?:#(\d+)|quot|amp|lt|gt|apos);/g, (text, number: string) => number ? String.fromCodePoint(Number(number)) : ({ "&quot;": '"', "&amp;": "&", "&lt;": "<", "&gt;": ">", "&apos;": "'" }[text] ?? text));
const encode = (value: string): string => value.replace(/[&#"\[\]]|^\s+|\s+$/g, (text) => [...text].map((char) => `#${char.codePointAt(0)};`).join(""));
const labelText = (value: string): string | null => /[\r\n]/.test(value) ? null : `["${encode(value)}"]`;
const validName = (value: string): boolean => /^[\w](?:[\w-]*\w)?$/.test(value) && !/^[LRTB]|^title|^(?:architecture-beta|junction|service|column|group|align|row|in|accTitle|accDescr)$/.test(value);
const at = (start: number): Span => ({ start, end: start });

export const architecture: Driver = {
  id: "architecture", label: "アーキテクチャ図", words: /^architecture(?:-beta)?\b/,
  template: "architecture\n  group system(cloud)[システム]\n  service app(server)[処理] in system\n  service db(database)[保存先] in system\n  app:R -[保存]-> L:db",
  read(reading) {
    const { code, ast, model } = reading;
    const header = all(ast, "Header")[0];
    if (!header) return null;
    const nodes = all(ast, "Group", "Service", "Junction"), edges = all(ast, "Edge"), alignments = all(ast, "Alignment");
    const groups = nodes.filter((node) => node.type === "Group"), points = nodes.filter((node) => node.type !== "Group");
    const used = nodes.map((node) => node.name.value as string);
    const byId = (id: string) => points.find((node) => node.id === id);
    const idOf = (name: string) => nodes.find((node) => node.name.value === name)?.id;
    const edgeId = (from: string, to: string, before = Infinity) => {
      const count = edges.filter((edge) => edge.range.start < before && edge.lhs.name.value === from && edge.rhs.name.value === to).length;
      return `edge:${astName(from)}->${astName(to)}${count ? `@${count + 1}` : ""}`;
    };
    const parentSpan = (node: Ast): Span | undefined => {
      if (!node.parent) return;
      const before = code.slice(node.name.range.end, node.parent.range.start), match = /\s+in\s+$/.exec(before);
      return match ? { start: node.name.range.end + match.index, end: node.parent.range.end } : undefined;
    };
    const addNode = (type: string, parent?: Ast): Result => {
      const name = freeName(used, type === "Group" ? "group1" : type === "Junction" ? "junction1" : "service1");
      const statement = type === "Junction" ? `junction ${name}` : `${type.toLowerCase()} ${name}(${type === "Group" ? "cloud" : "server"})[${type === "Group" ? "囲み" : "サービス"}]`;
      return { code: addLineAtEnd(code, statement + (parent ? ` in ${parent.name.value}` : "")), select: `${type.toLowerCase()}:${name}`, write: type !== "Junction" };
    };
    const adds = (parent?: Ast): Add[] => [["Service", "サービス"], ["Group", "囲み"], ["Junction", "分岐点"]].map(([type, label]) => ({ id: type.toLowerCase(), label, run: () => addNode(type, parent) }));
    const items: Item[] = [];
    for (const node of nodes) {
      const name: string = node.name.value, group = node.type === "Group", junction = node.type === "Junction";
      const entries: { astId: string; title?: string }[] = [...model.groups, ...model.services, ...model.junctions];
      const data = entries.find((entry) => entry.astId === node.id);
      const fields: Field[] = [{ id: "name", label: "識別名", type: "text", value: name, set(value) {
        return validName(value) && (value === name || !used.includes(value)) ? { code: rename(reading, ["group", "service", "junction"], name, () => value), select: `${node.type.toLowerCase()}:${astName(value)}` } : null;
      } }];
      if (!junction) {
        fields.unshift({ id: "label", label: "文字", type: "text", value: decode(data?.title ?? node.label?.value ?? ""), set(value) {
          const text = labelText(value);
          return text === null ? null : { code: put(code, node.label?.range ?? at(node.iconText?.range.end ?? node.icon?.range.end ?? node.name.range.end), text) };
        } });
        const icons: Choice[] = [["", "なし"], ["cloud", "クラウド"], ["database", "データベース"], ["disk", "保存装置"], ["internet", "ネットワーク"], ["server", "サーバー"]].map(([value, label]) => ({ value, label }));
        const current: string = node.icon?.value ?? "";
        if (!icons.some((choice) => choice.value === current)) icons.push({ value: current, label: current });
        fields.push({ id: "icon", label: "記号", type: "select", choices: icons, value: current, set(value) {
          if (value && !/^[\w:-]+$/.test(value)) return null;
          if (!value && !node.icon) return { code };
          return { code: put(code, node.icon?.range ?? node.iconText?.range ?? at(node.name.range.end), value ? `(${value})` : "") };
        } });
        fields.push({ id: "iconName", label: "記号の識別名", type: "text", value: current, set(value) {
          return value && /^[\w:-]+$/.test(value) ? { code: put(code, node.icon?.range ?? node.iconText?.range ?? at(node.name.range.end), `(${value})`) } : !value && !node.icon ? { code } : !value ? { code: put(code, node.icon.range, "") } : null;
        } });
        if (!group) fields.push({ id: "iconText", label: "記号の文字", type: "text", value: decode(node.iconText?.value ?? ""), set(value) {
          if (/[\r\n]/.test(value)) return null;
          if (!value && !node.iconText) return { code };
          return { code: put(code, node.iconText?.range ?? node.icon?.range ?? at(node.name.range.end), value ? ` "${encode(value)}"` : "") };
        } });
      }
      const parents = groups.filter((other) => other !== node && (!group || other.range.start < node.range.start));
      fields.push({ id: "parent", label: "囲み", type: "select", value: node.parent?.value ?? "", choices: [{ value: "", label: "外側" }, ...parents.map((other) => ({ value: other.name.value, label: decode(other.label?.value ?? other.name.value) }))], set(value) {
        if (value && !parents.some((other) => other.name.value === value)) return null;
        const span = parentSpan(node);
        if (node.parent && !span) return null;
        const changes = [{ ...(span ?? at(node.range.end)), text: value ? ` in ${value}` : "" }];
        for (const edge of edges) {
          const sameGroup = value && [edge.lhs, edge.rhs].some((end) => end.name.value === name) && [edge.lhs, edge.rhs].some((end) => end.name.value !== name && points.find((point) => point.name.value === end.name.value)?.parent?.value === value);
          for (const end of [edge.lhs, edge.rhs]) if (end.group && (sameGroup || !value && end.name.value === name)) changes.push({ ...end.group, text: "" });
        }
        return { code: splice(code, changes) };
      } });
      const siblings = points.filter((other) => other.parent?.value === node.parent?.value), index = siblings.indexOf(node);
      items.push({ id: node.id, ...(junction ? { marks: [] } : {}), kind: group ? "囲み" : junction ? "分岐点" : "サービス", label: decode(data?.title ?? name), shape: "box", parent: node.parent && idOf(node.parent.value), connects: !group, main: junction ? "name" : "label", fields, adds: group ? adds(node) : undefined,
        remove() {
          const removed = [node.range], changes: { start: number; end: number; text: string }[] = [];
          if (group) {
            const children = nodes.filter((other) => other.parent?.value === name);
            for (const child of children) { const span = parentSpan(child); if (!span) return null; changes.push({ ...span, text: "" }); }
            for (const edge of edges) for (const end of [edge.lhs, edge.rhs]) if (children.some((child) => child.name.value === end.name.value) && end.group) changes.push({ ...end.group, text: "" });
          } else {
            removed.push(...edges.filter((edge) => edge.lhs.name.value === name || edge.rhs.name.value === name).map((edge) => edge.range));
            for (const alignment of alignments) {
              const rest = alignment.members.filter((member: { value: string }) => member.value !== name);
              if (rest.length === alignment.members.length) continue;
              if (rest.length < 2) removed.push(alignment.range);
              else changes.push({ ...alignment.range, text: `align ${alignment.direction} ${rest.map((member: { value: string }) => member.value).join(" ")}` });
            }
          }
          const edits = [...changes, ...removed.map((span) => ({ ...span, text: "" }))];
          return { code: splice(code, edits) };
        },
        ...(index > 0 ? { up: () => ({ code: swap(code, siblings[index - 1].range, node.range) }) } : {}),
        ...(index >= 0 && index < siblings.length - 1 ? { down: () => ({ code: swap(code, node.range, siblings[index + 1].range) }) } : {}),
      });
    }
    for (const edge of edges) {
      const a = edge.lhs, b = edge.rhs;
      const arrow = `${a.into ? "<" : ""}--${b.into ? ">" : ""}`;
      const linkRange = { start: a.sideRange.end, end: b.sideRange.start };
      const link = (value: string, label = decode(edge.label?.value ?? "")): Result => {
        const text = label ? labelText(label) : "";
        return text === null || !arrows.some((choice) => choice.value === value) ? null : { code: put(code, linkRange, ` ${value.startsWith("<") ? "<" : ""}${label ? `-${text}-` : "--"}${value.endsWith(">") ? ">" : ""} `) };
      };
      const side = (id: string, label: string, end: typeof a): Field => ({ id, label, type: "select", choices: sides, value: end.side, set: (value) => sides.some((choice) => choice.value === value) ? { code: put(code, end.sideRange, value) } : null });
      const border = (id: string, label: string, end: typeof a): Field => ({ id, label, type: "check", value: end.group ? "true" : "", set(value) {
        const parent = points.find((node) => node.name.value === end.name.value)?.parent?.value;
        const otherParent = points.find((node) => node.name.value === (end === a ? b : a).name.value)?.parent?.value;
        if (value && (!parent || parent === otherParent)) return null;
        return { code: put(code, end.group ?? at(end.name.range.end), value ? "{group}" : "") };
      } });
      items.push({ id: edge.id, kind: "線", label: decode(edge.label?.value ?? "") || `${a.name.value} → ${b.name.value}`, shape: "line", from: idOf(a.name.value), to: idOf(b.name.value), main: "label",
        fields: [{ id: "label", label: "文字", type: "text", value: decode(edge.label?.value ?? ""), set: (value) => link(arrow, value) }, side("fromSide", "始点の辺", a), side("toSide", "終点の辺", b), { id: "arrow", label: "矢印", type: "select", choices: arrows, value: arrow, set: (value) => link(value) }, border("fromGroup", "始点の囲みへ", a), border("toGroup", "終点の囲みへ", b)],
        remove: () => ({ code: cutAll(code, [edge.range]) }),
        reverse: () => a.name.value === b.name.value && a.side === b.side && a.into === b.into ? null : ({ code: splice(code, [{ start: edge.range.start, end: a.sideRange.end, text: `${b.name.value}${b.group ? "{group}" : ""}:${b.side}` }, { start: b.sideRange.start, end: edge.range.end, text: `${a.side}:${a.name.value}${a.group ? "{group}" : ""}` }, ...a.into === b.into ? [] : [{ ...linkRange, text: ` ${b.into ? "<" : ""}${edge.label ? `-${textOf(code, edge.label.range)}-` : "--"}${a.into ? ">" : ""} ` }]]), select: edgeId(b.name.value, a.name.value, edge.range.start) }),
        attach(end, target) {
          const node = byId(target), old = end === "from" ? a : b;
          if (!node) return null;
          const other = end === "from" ? b : a, sameGroup = node.parent && node.parent.value === points.find((point) => point.name.value === other.name.value)?.parent?.value;
          return { code: splice(code, [{ ...old.name.range, text: node.name.value }, ...[a, b].filter((point) => point.group && (sameGroup || point === old && !node.parent)).map((point) => ({ ...point.group, text: "" }))]), select: edgeId(end === "from" ? node.name.value : a.name.value, end === "to" ? node.name.value : b.name.value, edge.range.start) };
        },
      });
    }
    for (const alignment of alignments) items.push({ id: alignment.id, marks: [], kind: "整列", label: alignment.direction === "row" ? "横一列" : "縦一列", shape: "box", fields: [{ id: "direction", label: "並べ方", type: "select", choices: [{ value: "row", label: "横一列" }, { value: "column", label: "縦一列" }], value: alignment.direction, set(value) {
      const raw = textOf(code, alignment.range), match = /^align\s+(row|column)\b/.exec(raw);
      return match && /^(row|column)$/.test(value) ? { code: put(code, { start: alignment.range.start + match[0].length - match[1].length, end: alignment.range.start + match[0].length }, value) } : null;
    } }, { id: "members", label: "並べる項目", type: "text", value: alignment.members.map((member: { value: string }) => member.value).join(" "), set(value) {
      const names = value.split(" ");
      if (names.length < 2 || new Set(names).size !== names.length || names.some((name) => !points.some((point) => point.name.value === name))) return null;
      return { code: put(code, { start: alignment.members[0].range.start, end: alignment.members.at(-1).range.end }, value) };
    } }], remove: () => ({ code: cutAll(code, [alignment.range]) }) });
    const title = all(ast, "Title").at(-1);
    const sheetAdds = adds();
    if (points.length >= 2) for (const [direction, label] of [["row", "横一列に並べる"], ["column", "縦一列に並べる"]]) sheetAdds.push({ id: direction, label, run: () => ({ code: addLineAtEnd(code, `align ${direction} ${points.slice(0, 2).map((point) => point.name.value).join(" ")}`), select: `align:${alignments.length + 1}` }) });
    return { items, fields: [{ id: "title", label: "題", type: "text", value: model.title ?? "", set: (value) => /[\r\n]/.test(value) ? null : ({ code: title ? put(code, title.range, `title ${value}`) : addLineAtEnd(code, `title ${value}`) }) }], adds: sheetAdds, links: arrows, connect(from, to, link) {
      const a = byId(from), b = byId(to);
      return a && b && arrows.some((choice) => choice.value === link) ? { code: addLineAtEnd(code, `${a.name.value}:R ${link} L:${b.name.value}`), select: edgeId(a.name.value, b.name.value) } : null;
    } };
  },
};
