import { addLineAtEnd, all, astName, cut, freeName, indentAt, oneLine, put, rename, splice, swap, textOf, walk } from "./text.ts";
import type { Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

const directions: Choice[] = [["TB", "上から下"], ["LR", "左から右"], ["BT", "下から上"], ["RL", "右から左"]].map(([value, label]) => ({ value, label }));
const ends: Choice[] = [["none", "なし"], ["extension", "継承・実現"], ["composition", "合成"], ["aggregation", "集約"], ["dependency", "関連・依存"], ["lollipop", "丸いインターフェース"]].map(([value, label]) => ({ value, label }));
const links: Choice[] = [["<|--", "継承"], ["*--", "合成"], ["o--", "集約"], ["-->", "関連"], ["--", "実線"], ["..>", "依存"], ["..|>", "実現"], ["..", "破線"], ["<|--|>", "双方向の継承"]].map(([value, label]) => ({ value, label }));
const visibility: Choice[] = [["", "指定なし"], ["+", "公開"], ["-", "非公開"], ["#", "保護"], ["~", "内部"]].map(([value, label]) => ({ value, label }));
const encode = (value: string) => value.replace(/[&#%:;"<>\[\]{}]/g, (c) => `#${c.charCodeAt(0)};`).replace(/\r?\n/g, "<br/>");
const decode = (value: string) => value.replace(/<br\s*\/?\s*>/gi, "\n").replace(/&?#(\d+);|&?(?:quot|amp|lt|gt);/g, (s, n: string) => n ? String.fromCharCode(Number(n)) : ({ quot: '"', amp: "&", lt: "<", gt: ">" }[s.replace(/[&;]/g, "")] ?? s));
const nameText = (value: string): string | null => !value || value !== oneLine(value) || /[`~\r\n]/.test(value) ? null : /^[\p{L}\p{N}_-]+$/u.test(value) && !/^(class|namespace|direction|style|classDef|note|end|click|link|callback|cssClass)$/i.test(value) ? value : `\`${value}\``;
const withoutComment = (value: string) => value.split("%%")[0].trimEnd();
const arrow = (start: string, line: string, end: string) => ({ none: "", extension: "<|", composition: "*", aggregation: "o", dependency: "<", lollipop: "()" }[start] ?? "") + (line === "dotted" ? ".." : "--") + ({ none: "", extension: "|>", composition: "*", aggregation: "o", dependency: ">", lollipop: "()" }[end] ?? "");
interface Member { ast: string; kind: string; visibility: string; name: string; parameters: string; returnType: string; classifier: string }
interface Class { id: string; ast: string; label: string; type: string; parent?: string; annotations: string[]; attributes: Member[]; methods: Member[] }
interface Namespace { id: string; ast?: string; label: string; parent?: string; explicit: boolean }

export const classDiagram: Driver = {
  id: "classDiagram", label: "クラス図", words: /^classDiagram\b/, template: 'classDiagram\n  direction LR\n  class 顧客 {\n    +String 氏名\n    +注文する() 注文\n  }\n  class 注文 {\n    +int 数量\n  }\n  顧客 "1" --> "0..*" 注文 : 出す',
  read(reading) {
    const { code, ast, model } = reading;
    const header = all(ast, "Header")[0];
    if (!header) return null;
    const classes: Class[] = model.classes, namespaces: Namespace[] = model.namespaces;
    const nodes = new Map<string, Ast>(), parents = new Map<Ast, Ast[]>();
    walk(ast, (node, path) => { nodes.set(node.id, node); parents.set(node, path); });
    const declarations = all(ast, "Class"), relations = all(ast, "Relation"), notes = all(ast, "Note");
    const refs = all(ast, "Class", "ClassRef");
    const used = classes.map((data) => data.id);
    const items: Item[] = [];
    const insert = (text: string, group?: Ast): string => group ? put(code, { start: group.range.end - 1, end: group.range.end - 1 }, `\n${indentAt(code, group.range.start)}  ${text.replace(/\n/g, `\n${indentAt(code, group.range.start)}  `)}\n${indentAt(code, group.range.start)}`) : addLineAtEnd(code, text);
    const keepComments = (span: Span): string => textOf(code, span).split(/\r?\n/).filter((line) => line.includes("%%")).map((line) => /^[ \t]*/.exec(line)![0] + line.slice(line.indexOf("%%"))).join("\n");
    const erase = (spans: Span[]): string => {
      for (const group of all(ast, "Namespace").reverse()) if (group.children?.every((child) => spans.some((span) => child.range.start >= span.start && child.range.end <= span.end))) spans.push(group.range);
      const outer = spans.filter((span, i) => !spans.some((other, j) => j !== i && other.start <= span.start && other.end >= span.end && (other.start !== span.start || other.end !== span.end || j < i)));
      const next = outer.sort((a, b) => b.start - a.start).reduce((text, span) => keepComments(span) ? put(text, span, keepComments(span)) : cut(text, span), code);
      return (ast.children ?? []).some((node) => node !== header && !outer.some((span) => node.range.start >= span.start && node.range.end <= span.end)) ? next : addLineAtEnd(next, `direction ${model.direction}`);
    };
    const addClass = (group?: Ast): Result => { const name = freeName(used, "クラス"); return { code: insert(`class ${name}`, group), select: `n:${astName(name)}`, write: true }; };
    const addNamespace = (group?: Ast): Result => { const name = freeName(namespaces.map((data) => data.id.split(".").at(-1)!), "名前空間"), parent = group?.name, child = freeName(used, "クラス"); return { code: insert(`namespace ${name} {\n  class ${child}\n}`, group), select: `s:${astName(parent ? `${parent}.${name}` : name)}`, write: true }; };
    const nodeOf = (name: string) => classes.find((data) => data.id === name)?.ast;
    const standalone = (name: string, except: Ast) => refs.some((node) => node.classId === name && !(node.range.start >= except.range.start && node.range.end <= except.range.end));
    const retainEnds = (text: string, relation: Ast, names: string[]) => {
      const needed = [...new Set(names)].filter((name) => used.includes(name) && !standalone(name, relation));
      return needed.length ? addLineAtEnd(text, needed.map((name) => `class ${nameText(name)}`).join("\n")) : text;
    };
    const selectedEdge = (relation: Ast, from: string, to: string) => { const before = relations.filter((node) => node.range.start < relation.range.start && node.children?.[0]?.name === from && node.children?.[1]?.name === to).length; return `e:${astName(from)}>${astName(to)}${before ? `#${before + 1}` : ""}`; };

    for (const data of classes) {
      const own = declarations.filter((node) => node.classId === data.id), block = own.find((node) => node.bodyRange);
      const labelNode = own.filter((node) => node.label).at(-1);
      const members = [...data.attributes, ...data.methods].map((member) => ({ member, node: nodes.get(member.ast)! })).filter(({ node }) => node).sort((a, b) => a.node.range.start - b.node.range.start);
      const annotationSpans = [
        ...own.flatMap((node) => {
          const body = textOf(code, node.range), found: Span[] = [];
          for (const match of body.matchAll(/<<([^>\r\n]+)>>/g)) {
            const at = node.range.start + match.index!, line = code.slice(code.lastIndexOf("\n", at) + 1, at);
            if (line.includes("%%") || node.label && node.label.range.start <= at && node.label.range.end > at || members.some(({ node: member }) => member.range.start <= at && member.range.end > at)) continue;
            found.push({ start: at, end: at + match[0].length });
          }
          return found;
        }),
        ...all(ast, "Annotation").filter((node) => node.children?.some((child) => child.classId === data.id)).map((node) => ({ start: node.range.start, end: code.indexOf(">>", node.range.start) + 2 })),
      ].sort((a, b) => a.start - b.start);
      const addMember = (method: boolean): Result => {
        const name = freeName(members.map(({ member }) => member.name), method ? "操作" : "属性"), text = method ? `+${name}()` : `+String ${name}`;
        let next: string;
        if (block) next = put(code, { start: block.bodyRange.end - 1, end: block.bodyRange.end - 1 }, `\n${indentAt(code, block.range.start)}  ${text}\n${indentAt(code, block.range.start)}`);
        else if (own[0]) { const at = own[0].range.end; next = put(code, { start: at, end: at }, ` {\n${indentAt(code, own[0].range.start)}  ${text}\n${indentAt(code, own[0].range.start)}}`); }
        else next = insert(`${nameText(data.id)} : ${text}`);
        return { code: next, select: `m:${astName(data.id)}#${members.length + 1}`, write: true };
      };
      const addNote = (): Result => ({ code: insert(`note for ${nameText(data.id)} "メモ"`, data.parent ? nodes.get(`s:${astName(data.parent)}`) : undefined), select: `note:${notes.length + 1}`, write: true });
      const fields: Field[] = [
        { id: "name", label: "名前", type: "text", value: data.id, set(value) {
          const text = nameText(value);
          if (!text || value !== data.id && used.includes(value)) return null;
          if (all(ast, "Style", "CssClass", "Click", "Link", "Callback").some((node) => node.refs?.includes(data.id)) && (!/^[A-Za-z_][\w-]*$/.test(value) || text !== value)) return null;
          return { code: rename(reading, ["class"], data.id, (span) => text + (/~[^\r\n]*~$/.exec(textOf(code, span))?.[0] ?? "")), select: `n:${astName(value)}` };
        } },
        { id: "label", label: "表示名", type: "text", value: decode(data.label), set(value) {
          if (value !== oneLine(value) || !value) return null;
          const text = `["${encode(value)}"]`;
          if (labelNode) return { code: put(code, labelNode.label.range, text) };
          const ownNode = own[0];
          return { code: ownNode ? put(code, { start: ownNode.nameRange.end, end: ownNode.nameRange.end }, text) : insert(`class ${nameText(data.id)}${text}`, data.parent ? nodes.get(`s:${astName(data.parent)}`) : undefined) };
        } },
        { id: "generic", label: "型引数", type: "text", value: data.type, set(value) {
          if (value !== oneLine(value) || /[~`{}"<>;,:%]/.test(value)) return null;
          const node = own[0];
          const firstRef = refs.find((node) => node.classId === data.id);
          if (node && firstRef && firstRef.range.start < node.range.start && value) {
            const statement = parents.get(firstRef)?.filter((node) => node.type === "Relation" || node.type === "MemberStatement" || node.type === "Note").at(-1) ?? firstRef;
            return { code: put(code, { start: statement.range.start, end: statement.range.start }, `class ${nameText(data.id)}~${value}~\n${indentAt(code, statement.range.start)}`) };
          }
          if (!node) {
            const first = refs.find((node) => node.classId === data.id), statement = first && (parents.get(first)?.filter((node) => node.type === "Relation" || node.type === "MemberStatement" || node.type === "Note").at(-1) ?? first);
            return value && statement ? { code: put(code, { start: statement.range.start, end: statement.range.start }, `class ${nameText(data.id)}~${value}~\n${indentAt(code, statement.range.start)}`) } : { code };
          }
          const original = textOf(code, node.nameRange), generic = /~[^\r\n]*~$/.exec(original);
          const span = generic ? { start: node.nameRange.start + generic.index, end: node.nameRange.end } : { start: node.nameRange.end, end: node.nameRange.end };
          return { code: put(code, span, value ? `~${value}~` : "") };
        } },
        { id: "annotations", label: "注釈", type: "select", value: data.annotations.join(", "), choices: [["", "なし"], ["interface", "インターフェース"], ["abstract", "抽象クラス"], ["service", "サービス"], ["enumeration", "列挙型"], ...(!["", "interface", "abstract", "service", "enumeration"].includes(data.annotations.join(", ")) ? [[data.annotations.join(", "), "現在の注釈"]] : [])].map(([value, label]) => ({ value, label })), set(value) {
          const values = value ? value.split(/,\s*/) : [];
          if (values.some((part) => !/^[A-Za-z_][\w-]*$/.test(part)) || values.join(", ") !== value) return null;
          const changes = annotationSpans.map((span, index) => ({ ...span, text: values[index] ? `<<${values[index]}>>` : "" }));
          if (values.length < annotationSpans.length && all(ast, "Annotation").some((node) => changes.some((change) => change.start === node.range.start && !change.text))) {
            for (const node of all(ast, "Annotation")) { const change = changes.find((change) => change.start === node.range.start && !change.text); if (change) { change.end = node.range.end; if (!standalone(data.id, node)) change.text = `class ${nameText(data.id)}`; } }
          }
          let next = splice(code, changes);
          if (values.length > annotationSpans.length) next = addLineAtEnd(next, values.slice(annotationSpans.length).map((part) => `<<${part}>> ${nameText(data.id)}`).join("\n"));
          return { code: next };
        } },
      ];
      items.push({ id: data.ast, kind: "クラス", label: decode(data.label), shape: "box", parent: data.parent ? namespaces.find((group) => group.id === data.parent)?.ast : undefined, main: "label", connects: true, fields,
        adds: [{ id: "attribute", label: "属性", run: () => addMember(false) }, { id: "method", label: "メソッド", run: () => addMember(true) }, { id: "note", label: "ノート", run: addNote }, { id: "interface", label: "丸いインターフェース", run: () => { const name = freeName(model.interfaces.map((entry: { label: string }) => entry.label), "インターフェース"); return { code: insert(`${nameText(data.id)} --() ${name}`), select: `i:${astName(name)}`, write: true }; } }],
        remove: () => {
          const affected = all(ast, "MemberStatement", "Annotation", "Note", "Relation").filter((node) => node.children?.some((child) => child.classId === data.id));
          const spans: Span[] = [...own.map((node) => node.range), ...affected.map((node) => node.range)];
          const others = [...new Set(affected.flatMap((node) => node.children?.filter((child) => child.type === "ClassRef" && child.classId !== data.id).map((child) => child.classId as string) ?? []))].filter((name) => !refs.some((node) => node.classId === name && !spans.some((span) => node.range.start >= span.start && node.range.end <= span.end)));
          for (const group of all(ast, "Namespace").reverse()) if (group.children?.every((child) => spans.some((span) => child.range.start >= span.start && child.range.end <= span.end))) spans.push(group.range);
          let next = erase(spans);
          if (others.length) next = addLineAtEnd(next, others.map((name) => `class ${nameText(name)}`).join("\n"));
          return { code: next };
        },
      });
      members.forEach(({ member, node }, index) => {
        const raw = withoutComment(textOf(code, node.range)), end = node.range.start + raw.length, classifier = /[$*]$/.exec(raw)?.[0] ?? "";
        const method = member.kind === "method", plain = decode(withoutComment(member.name).replace(/[$*]$/, "")), colon = !method && /^(.*?)\s+:\s*(.*)$/.exec(plain), prefix = !method && !colon && /^(\S+)\s+(.+)$/.exec(plain);
        const name = method ? plain : colon ? colon[1] : prefix ? prefix[2] : plain, type = method ? decode(withoutComment(member.returnType).replace(/[$*]$/, "")) : colon ? colon[2] : prefix ? prefix[1] : "";
        const write = (next: Partial<{ name: string; type: string; parameters: string; visibility: string; classifier: string }>): Result => {
          const n = next.name ?? name, t = next.type ?? type, parameters = next.parameters ?? member.parameters, visible = next.visibility ?? member.visibility, mark = next.classifier ?? classifier;
          if (!n || [n, t, parameters].some((value) => value !== oneLine(value) || /[{}\r\n%$*]/.test(value)) || /[():;+\-#~]/.test(n) || /[();]/.test(t) || /[()]/.test(parameters)) return null;
          if (next.visibility !== undefined) return { code: put(code, { start: node.range.start, end: node.range.start + member.visibility.length }, visible) };
          if (next.classifier !== undefined) return { code: put(code, { start: end - classifier.length, end }, mark) };
          const body = method ? `${n}(${parameters})${t ? ` ${t}` : ""}` : t ? prefix && !/\s/.test(t) ? `${t} ${n}` : `${n} : ${t}` : /\s/.test(n) ? `${n} :` : n;
          const text = parents.get(node)?.at(-1)?.type === "MemberStatement" ? body.replace(/:/g, "#58;") : body;
          return { code: put(code, { start: node.range.start, end }, `${visible}${text}${mark}`) };
        };
        const container = parents.get(node)?.at(-1), statement = container?.type === "MemberStatement" ? container : node;
        const adjacent = (offset: number) => {
          const other = members[index + offset], otherContainer = other && parents.get(other.node)?.at(-1);
          if (!other || !otherContainer) return undefined;
          if (container === otherContainer) return { span: other.node.range, select: other.node.id };
          return container?.type === "MemberStatement" && otherContainer.type === "MemberStatement" && parents.get(container)?.at(-1) === parents.get(otherContainer)?.at(-1) ? { span: otherContainer.range, select: other.node.id } : undefined;
        };
        const previous = adjacent(-1), next = adjacent(1);
        items.push({ id: node.id, kind: method ? "メソッド" : "属性", label: `${data.id}.${name}`, shape: "box", parent: data.ast, main: "name", fields: [
          { id: "name", label: "名前", type: "text", value: name, set: (value) => write({ name: value }) },
          { id: "type", label: method ? "戻り値の型" : "型", type: "text", value: type, set: (value) => write({ type: value }) },
          ...(method ? [{ id: "parameters", label: "引数", type: "text" as const, value: member.parameters, set: (value: string) => write({ parameters: value }) }] : []),
          { id: "visibility", label: "公開範囲", type: "select", choices: visibility, value: member.visibility, set: (value) => write({ visibility: value }) },
          { id: "classifier", label: "性質", type: "select", choices: [["", "通常"], ["$", "静的"], ...(method ? [["*", "抽象"]] : [])].map(([value, label]) => ({ value, label })), value: classifier, set: (value) => write({ classifier: value }) },
        ], remove: () => ({ code: standalone(data.id, statement) ? erase([statement.range]) : put(code, statement.range, `class ${nameText(data.id)}${keepComments(statement.range) ? `\n${keepComments(statement.range)}` : ""}`) }),
        ...(previous ? { up: () => ({ code: swap(code, previous.span, statement.range), select: previous.select }) } : {}), ...(next ? { down: () => ({ code: swap(code, statement.range, next.span), select: next.select }) } : {}),
        });
      });
    }

    for (const relation of relations) {
      const data = model.relations.find((entry: { ast: string }) => entry.ast === relation.id);
      if (!data || relation.children?.length !== 2) continue;
      const [left, right] = relation.children;
      const endpoint = (node: Ast) => node.type === "InterfaceRef" ? node.id : nodeOf(node.classId);
      const replaceArrow = (start: string, line: string, end: string): Result => {
        // 丸い端を通常のクラスへ替える操作は、別の項目への変更になる。
        if ((start === "lollipop") !== (data.start.type === "lollipop") || (end === "lollipop") !== (data.end.type === "lollipop")) return null;
        return { code: put(code, relation.arrowRange, arrow(start, line, end)) };
      };
      const multiplicity = (side: "start" | "end"): Field => ({ id: side === "start" ? "fromCount" : "toCount", label: side === "start" ? "始点の数" : "終点の数", type: "text", value: decode(data[side].multiplicity ?? ""), set(value) {
        if (value !== oneLine(value)) return null;
        const label = relation[side === "start" ? "startLabel" : "endLabel"], at = side === "start" ? left.range.end : right.range.start;
        return { code: label ? put(code, label.range, value ? `"${encode(value)}"` : "") : put(code, { start: at, end: at }, value ? side === "start" ? ` "${encode(value)}"` : `"${encode(value)}" ` : "") };
      } });
      const labelSpan: Span = relation.label?.range ?? { start: relation.range.end, end: relation.range.end }, labelText = withoutComment(textOf(code, labelSpan)), comment = textOf(code, labelSpan).includes("%%");
      items.push({ id: relation.id, kind: "関係", label: decode(withoutComment(data.label ?? "")) || `${left.name} → ${right.name}`, shape: "line", from: endpoint(left), to: endpoint(right), main: "label", fields: [
        { id: "label", label: "文字", type: "text", value: decode(withoutComment(data.label ?? "")), set(value) { if (value !== oneLine(value)) return null; return { code: put(code, { start: labelSpan.start, end: labelSpan.start + labelText.length }, (value ? `: ${encode(value)}` : "") + (comment ? `\n${indentAt(code, relation.range.start)}` : "")) }; } },
        { id: "fromEnd", label: "始点", type: "select", value: data.start.type, choices: ends.filter((choice) => choice.value === "lollipop" ? data.start.type === "lollipop" : data.start.type !== "lollipop"), set: (value) => replaceArrow(value, data.line, data.end.type) },
        { id: "toEnd", label: "終点", type: "select", value: data.end.type, choices: ends.filter((choice) => choice.value === "lollipop" ? data.end.type === "lollipop" : data.end.type !== "lollipop"), set: (value) => replaceArrow(data.start.type, data.line, value) },
        { id: "line", label: "線", type: "select", value: data.line, choices: [{ value: "solid", label: "実線" }, { value: "dotted", label: "破線" }], set: (value) => replaceArrow(data.start.type, value, data.end.type) }, multiplicity("start"), multiplicity("end"),
      ], remove: () => ({ code: retainEnds(erase([relation.range]), relation, [left.classId, right.classId]) }),
      reverse: () => {
        if (left.name === right.name) return null;
        return { code: splice(code, [{ ...left.range, text: textOf(code, right.range) }, { ...right.range, text: textOf(code, left.range) }, ...(left.type === "InterfaceRef" || right.type === "InterfaceRef" ? [{ ...relation.arrowRange, text: arrow(data.end.type, data.line, data.start.type) }] : [])]), select: selectedEdge(relation, right.name, left.name) };
      }, attach(end, target) {
        const old = end === "from" ? left : right, name = classes.find((entry) => entry.ast === target)?.id;
        if (!name || old.type === "InterfaceRef") return null;
        return { code: retainEnds(put(code, old.range, nameText(name)!), relation, [old.classId]), select: selectedEdge(relation, end === "from" ? name : left.name, end === "to" ? name : right.name) };
      } });
      for (const node of [left, right].filter((node) => node.type === "InterfaceRef")) items.push({ id: node.id, kind: "インターフェース", label: node.name, shape: "box", main: "name", fields: [{ id: "name", label: "名前", type: "text", value: node.name, set(value) { const text = nameText(value); if (!text) return null; const before = all(ast, "InterfaceRef").filter((other) => other.range.start < node.range.start && other.name === value).length; return { code: put(code, node.range, text), select: `i:${astName(value)}${before ? `@${before + 1}` : ""}` }; } }], remove: () => ({ code: retainEnds(cut(code, relation.range), relation, [left.classId, right.classId]) }) });
    }
    for (const group of all(ast, "Namespace")) {
      const data = namespaces.find((entry) => entry.ast === group.id);
      if (!data) continue;
      const symbol = reading.symbols.find((entry) => entry.kind === "namespace" && entry.range.start >= group.range.start && entry.range.end < (group.children?.[0]?.range.start ?? group.range.end));
      const nameRange = symbol?.range;
      items.push({ id: group.id, kind: "名前空間", label: decode(data.label), shape: "box", parent: namespaces.find((entry) => entry.id === data.parent)?.ast, main: "label", fields: [
        ...(nameRange && !data.parent && !data.id.includes(".") ? [{ id: "name", label: "名前", type: "text" as const, value: data.id, set(value: string): Result { const text = nameText(value); return text && !value.includes(".") && !namespaces.some((entry) => entry.id === value && entry !== data) ? { code: rename(reading, ["namespace"], data.id, () => text), select: `s:${astName(value)}` } : null; } }] : []),
        { id: "label", label: "表示名", type: "text", value: decode(data.label), set(value) {
          if (!value || value !== oneLine(value)) return null;
          if (group.label) return { code: put(code, group.label.range, `["${encode(value)}"]`) };
          const head = code.slice(group.range.start, group.children?.[0]?.range.start ?? group.range.end), match = /^namespace\s+(?:`[^`]*`|[^\s{]+)(\s*)\{/.exec(head);
          return match ? { code: put(code, { start: group.range.start + match[0].length - 1, end: group.range.start + match[0].length - 1 }, `["${encode(value)}"] `) } : null;
        } },
      ], adds: [{ id: "class", label: "クラス", run: () => addClass(group) }, { id: "namespace", label: "名前空間", run: () => addNamespace(group) }], remove: () => {
        const opening = code.indexOf("{", group.range.start);
        return opening < 0 ? null : { code: splice(code, [{ start: group.range.start, end: opening + 1, text: "" }, { start: group.range.end - 1, end: group.range.end, text: "" }]) };
      } });
    }
    for (const note of notes) {
      const data = model.notes.find((entry: { ast: string }) => entry.ast === note.id);
      items.push({ id: note.id, kind: "ノート", label: decode(data.text), shape: "box", parent: parents.get(note)?.filter((node) => node.type === "Namespace").at(-1)?.id, main: "text", fields: [{ id: "text", label: "文字", type: "lines", value: decode(data.text), set: (value) => ({ code: put(code, note.text.range, `"${encode(value)}"`) }) }], remove: () => ({ code: retainEnds(erase([note.range]), note, note.children?.map((node) => node.classId) ?? []) }) });
    }
    const direction = (ast.children ?? []).filter((node) => node.type === "Direction").at(-1);
    const title = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(code), titleLine = title && /^[ \t]*title:[^\r\n]*$/m.exec(title[0]);
    return { items, links, fields: [
      { id: "direction", label: "向き", type: "select", choices: directions, value: model.direction, set: (value) => directions.some((choice) => choice.value === value) ? { code: direction ? put(code, direction.range, `direction ${value}`) : put(code, { start: header.range.end, end: header.range.end }, `\n  direction ${value}`) } : null },
      { id: "title", label: "題", type: "text", value: model.title ?? "", set(value) { if (value !== oneLine(value)) return null; const indent = title ? /^[ \t]*/.exec(title[0].slice(title[0].indexOf("\n") + 1))![0] : "", text = `${indent}title: ${JSON.stringify(value)}`; return { code: titleLine ? put(code, { start: titleLine.index, end: titleLine.index + titleLine[0].length }, text) : title ? put(code, { start: title[0].indexOf("\n") + 1, end: title[0].indexOf("\n") + 1 }, `${text}\n`) : put(code, { start: 0, end: 0 }, `---\n${text}\n---\n`) }; } },
    ], adds: [{ id: "class", label: "クラス", run: () => addClass() }, { id: "namespace", label: "名前空間", run: () => addNamespace() }, { id: "note", label: "ノート", run: () => ({ code: insert('note "メモ"'), select: `note:${notes.length + 1}`, write: true }) }],
    connect(from, to, link) { const a = classes.find((data) => data.ast === from), b = classes.find((data) => data.ast === to); if (!a || !b || !links.some((choice) => choice.value === link)) return null; const count = relations.filter((node) => node.children?.[0]?.classId === a.id && node.children?.[1]?.classId === b.id).length; return { code: insert(`${nameText(a.id)} ${link} ${nameText(b.id)}`), select: `e:${astName(a.id)}>${astName(b.id)}${count ? `#${count + 1}` : ""}` }; },
    };
  },
};
