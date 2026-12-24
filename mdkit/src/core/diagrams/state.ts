import { addLineAtEnd, all, astName, cut, freeName, indentAt, oneLine, put, rename, splice, swap, textOf, walk } from "./text.ts";
import type { Add, Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

const directions: Choice[] = [["TB", "上から下"], ["LR", "左から右"], ["BT", "下から上"], ["RL", "右から左"]].map(([value, label]) => ({ value, label }));
const kinds: Choice[] = [["plain", "状態"], ["choice", "条件分岐"], ["fork", "分岐"], ["join", "合流"]].map(([value, label]) => ({ value, label }));
const encode = (value: string) => value.replace(/[&#%:;"<>\[\]{}]/g, (c) => `#${c.charCodeAt(0)};`).replace(/\r?\n/g, "<br/>");
const decode = (value: string) => value.replace(/<br\s*\/?\s*>/gi, "\n").replace(/&?#(\d+);|&?(?:quot|amp|lt|gt);/g, (s, n: string) => n ? String.fromCharCode(Number(n)) : ({ quot: '"', amp: "&", lt: "<", gt: ">" }[s.replace(/[&;]/g, "")] ?? s));
const validName = (value: string) => /^[\p{L}\p{N}_]+$/u.test(value) && !/^(state|direction|note|class|classDef|style|end|as|click|scale|hide)$/i.test(value);
const withoutComment = (value: string) => value.split("%%")[0].trimEnd();
interface State { id: string; ast: string; kind: string; descriptions: string[]; parent?: string; dir?: string }
interface Region { id: string; ast: string; parent: string }
interface Transition { ast: string; from: string; to: string; label: string }

export const state: Driver = {
  id: "state", label: "状態遷移図", words: /^stateDiagram(?:-v2)?\b/, template: 'stateDiagram-v2\n  [*] --> 待機\n  待機 --> 処理中 : 開始する\n  処理中 --> 待機 : 戻る\n  処理中 --> [*] : 終了する',
  read(reading) {
    const { code, ast, model } = reading;
    const header = all(ast, "Header")[0];
    if (!header) return null;
    const states: State[] = model.states, regions: Region[] = model.regions, transitions: Transition[] = model.transitions;
    const nodes = new Map<string, Ast>(), paths = new Map<Ast, Ast[]>();
    walk(ast, (node, parents) => { if (!nodes.has(node.id)) nodes.set(node.id, node); paths.set(node, parents); });
    const mentions = all(ast, "State", "Composite"), edges = all(ast, "Transition"), notes = all(ast, "Note");
    const unique = states.filter((data, index) => states.findIndex((other) => other.ast === data.ast) === index);
    const items: Item[] = [];
    const dataOf = (id: string) => states.find((data) => data.id === id);
    const parentId = (id?: string) => regions.find((data) => data.id === id)?.ast ?? states.find((data) => data.id === id)?.ast;
    const context = (node: Ast): string | undefined => {
      const parent = paths.get(node)?.filter((entry) => entry.type === "Composite" || entry.type === "Region").at(-1);
      return regions.find((data) => data.ast === parent?.id)?.id ?? states.find((data) => data.ast === parent?.id)?.id;
    };
    const insert = (text: string, parent?: string): string => {
      const id = parentId(parent), node = id && nodes.get(id);
      if (!node) return addLineAtEnd(code, text);
      const divider = node.children?.find((child) => child.type === "Divider"), at = divider?.range.start ?? (node.type === "Composite" ? node.range.end - 1 : node.range.end);
      const indent = indentAt(code, node.range.start) + (node.type === "Composite" ? "  " : "");
      return put(code, { start: at, end: at }, `\n${indent}${text.replace(/\n/g, `\n${indent}`)}\n${indentAt(code, node.range.start)}`);
    };
    const erase = (spans: Span[]): string => {
      const outer = spans.filter((span, index) => !spans.some((other, at) => index !== at && other.start <= span.start && other.end >= span.end && (other.start !== span.start || other.end !== span.end || at < index)));
      return outer.sort((a, b) => b.start - a.start).reduce((text, span) => {
        const comments = textOf(code, span).split(/\r?\n/).filter((line) => line.includes("%%")).map((line) => /^[ \t]*/.exec(line)![0] + line.slice(line.indexOf("%%"))).join("\n");
        return comments ? put(text, span, comments) : cut(text, span);
      }, code);
    };
    const addState = (kind = "plain", parent?: string): Result => {
      const name = freeName(states.map((data) => data.id), kind === "composite" ? "まとまり" : kind === "plain" ? "状態" : kinds.find((choice) => choice.value === kind)!.label);
      return { code: insert(kind === "composite" ? `state ${name} {\n}` : kind === "plain" ? `${name}: ${name}` : `state ${name} <<${kind}>>`, parent), select: `${kind === "composite" ? "s" : "n"}:${astName(name)}`, write: true };
    };
    const additions = (parent?: string): Add[] => [...kinds.map((choice) => ({ id: choice.value, label: choice.label, run: () => addState(choice.value, parent) })), { id: "composite", label: "入れ子の状態", run: () => addState("composite", parent) }];
    const edgeKey = (from: State, to: State) => `e:${from.ast.slice(2)}>${to.ast.slice(2)}`;
    const newEdgeId = (from: State, to: State) => { const key = edgeKey(from, to), count = edges.filter((node) => node.id === key || node.id.startsWith(`${key}#`)).length; return key + (count ? `#${count + 1}` : ""); };
    const selectedEdge = (edge: Ast, from: State, to: State) => { const key = edgeKey(from, to), before = edges.filter((node) => node.range.start < edge.range.start && (node.id === key || node.id.startsWith(`${key}#`))).length; return key + (before ? `#${before + 1}` : ""); };
    const endpointText = (data: State) => data.kind === "start" || data.kind === "end" ? "[*]" : data.id;
    const mentionsOf = (data: State) => mentions.filter((node) => data.kind === "start" || data.kind === "end" ? node.id === data.ast : node.name === data.id);
    const keepEnds = (edge: Ast, removed: Ast[] = [edge]): string[] => {
      const data = transitions.find((entry) => entry.ast === edge.id);
      if (!data) return [];
      return [...new Set([data.from, data.to])].flatMap((id) => {
        const state = dataOf(id)!;
        if (state.kind === "start" || state.kind === "end") return [];
        return mentionsOf(state).some((node) => !removed.some((entry) => node.range.start >= entry.range.start && node.range.end <= entry.range.end)) ? [] : [state.id];
      });
    };
    const editEdge = (edge: Ast, changes: { span: Span; text: string }[], preserve: string[] = []): Result => {
      const made = splice(code, changes.map(({ span, text }) => ({ ...span, text })));
      const names = keepEnds(edge).filter((name) => preserve.includes(name));
      return { code: names.length ? put(made, { start: edge.range.start, end: edge.range.start }, names.map((name) => `${name}\n${indentAt(code, edge.range.start)}`).join("")) : made };
    };
    const directionField = (parent?: State): Field => {
      const group = parent && nodes.get(parent.ast), list = group?.children ?? ast.children ?? [];
      const node = list.flatMap((node) => node.type === "Region" ? node.children ?? [] : [node]).filter((node) => node.type === "Direction").at(-1);
      return { id: "direction", label: "向き", type: "select", choices: directions, value: node ? textOf(code, node.range).trim().split(/\s+/)[1] : parent?.dir ?? (parent ? "TB" : model.direction), set(value) {
        if (!directions.some((choice) => choice.value === value)) return null;
        if (node) return { code: put(code, node.range, `direction ${value}`) };
        const at = group ? code.indexOf("{", group.nameRange.end) + 1 : header.range.end;
        return { code: put(code, { start: at, end: at }, `\n${group ? indentAt(code, group.range.start) + "  " : "  "}direction ${value}\n`) };
      } };
    };

    for (const data of unique) {
      const own = mentionsOf(data), block = own.find((node) => node.type === "Composite"), special = data.kind === "start" || data.kind === "end";
      const descriptions = own.filter((node) => node.description !== undefined);
      const description = data.descriptions.map((value) => decode(descriptions.some((node) => node.description === value && /^state\s+"/.test(textOf(code, node.range))) ? value : withoutComment(value))).join("\n");
      const fields: Field[] = special ? [] : [
        { id: "name", label: "識別名", type: "text", value: data.id, set(value) { const styled = all(ast, "Class", "Style").some((node) => node.refs?.includes(data.id)); return validName(value) && (!styled || /^\w+$/.test(value)) && (value === data.id || !states.some((entry) => entry.id === value)) ? { code: rename(reading, ["state"], data.id, () => value), select: `${block ? "s" : "n"}:${astName(value)}` } : null; } },
        { id: "description", label: "説明", type: "lines", value: description, set(value) {
          const first = descriptions[0], changes: { start: number; end: number; text: string }[] = [];
          for (const node of descriptions) {
            if (node.type === "Composite") {
              const head = code.slice(node.range.start, node.nameRange.start), quote = /^state\s+"([\s\S]*)"\s+as\s*$/.exec(head);
              if (!quote) return null;
              const start = node.range.start + head.indexOf('"');
              changes.push({ start, end: node.range.start + head.lastIndexOf('"') + 1, text: `"${encode(node === first ? value : "")}"` });
            } else {
              const raw = textOf(code, node.range), content = withoutComment(raw), comment = raw.includes("%%");
              changes.push({ start: node.range.start, end: node.range.start + content.length, text: (node === first && value ? `${data.id}: ${encode(value)}` : data.id) + (comment ? `\n${indentAt(code, node.range.start)}` : "") });
            }
          }
          if (first) return { code: splice(code, changes) };
          if (!value) return { code };
          // 説明は通常の状態として扱われるため、分岐の形には付けられない。
          if (data.kind !== "plain" && data.kind !== "composite") return null;
          return { code: insert(`${data.id}: ${encode(value)}`, data.parent) };
        } },
        ...(block ? [directionField(data)] : [{ id: "kind", label: "形", type: "select" as const, choices: kinds, value: data.kind, set(value: string): Result {
          if (!kinds.some((choice) => choice.value === value)) return null;
          if (value === data.kind) return { code };
          if (descriptions.length) return null;
          const pseudos = own.filter((node) => node.pseudo), first = own[0];
          const changes = pseudos.map((node) => ({ ...node.range, text: data.id }));
          const statement = paths.get(first)?.filter((node) => node.type === "Transition" || node.type === "Note").at(-1) ?? first;
          if (value !== "plain") changes.push({ start: statement.range.start, end: statement.range.start, text: `state ${data.id} <<${value}>>\n${indentAt(code, statement.range.start)}` });
          return { code: splice(code, changes) };
        } }]),
      ];
      const adds: Add[] = special ? [] : [
        { id: "next", label: "次の状態", run: () => {
          const name = freeName(states.map((entry) => entry.id), "状態");
          return { code: insert(`${data.id} --> ${name}\n${name}: ${name}`, data.parent), select: `n:${astName(name)}`, write: true };
        } },
        { id: "note", label: "ノート", run: () => ({ code: insert(`note right of ${data.id} : メモ`, data.parent), select: `note:${notes.length + 1}`, write: true }) },
        ...(["start", "end"] as const).map((kind): Add => ({ id: kind, label: kind === "start" ? "開始" : "終了", run: () => {
          const parent = data.parent, existing = states.find((entry) => entry.kind === kind && entry.parent === parent);
          return { code: insert(kind === "start" ? `[*] --> ${data.id}` : `${data.id} --> [*]`, parent), ...(existing ? {} : { select: `n:${parent ? astName(regions.find((region) => region.id === parent)?.parent ?? parent) + "/" : ""}[*]${kind}` }) };
        } })),
        ...(block ? [...additions(data.id), { id: "region", label: "並行の領域", run: (): Result => {
          const name = freeName(states.map((entry) => entry.id), "状態"), count = regions.filter((region) => region.parent === data.id).length;
          return { code: insert(`--\n${name}: ${name}`, data.id), select: `r:${astName(data.id)}#${count ? count + 1 : 2}` };
        } }] : []),
      ];
      const label = special ? data.kind === "start" ? "開始" : "終了" : description || data.id, pseudo = ["choice", "fork", "join"].includes(data.kind);
      items.push({ id: data.ast, kind: special ? label : block ? "入れ子の状態" : kinds.find((choice) => choice.value === data.kind)?.label ?? "状態", label, shape: "box", parent: parentId(data.parent), connects: true, main: special ? undefined : pseudo ? "name" : "description", fields: pseudo ? fields.filter((field) => field.id !== "description") : fields, adds,
        remove: () => {
          const descendants = new Set<string>([data.id]);
          for (const node of block ? all(block, "State", "Composite") : []) if (node.name !== "[*]") descendants.add(node.name);
          const removed = edges.filter((edge) => { const entry = transitions.find((entry) => entry.ast === edge.id); return entry && [entry.from, entry.to].some((name) => descendants.has(name) || special && dataOf(name)?.ast === data.ast); });
          const retained = [...new Set(removed.flatMap((edge) => keepEnds(edge, [...removed, ...own])))].filter((name) => !descendants.has(name));
          const spans = [...own.filter((node) => !paths.get(node)?.some((parent) => parent.type === "Transition" || parent.type === "Note")).map((node) => node.range), ...removed.map((node) => node.range), ...notes.filter((node) => descendants.has(node.target)).map((node) => node.range)];
          let next = erase(spans);
          if (retained.length) next = addLineAtEnd(next, retained.join("\n"));
          return { code: next };
        },
      });
    }
    for (const data of regions) {
      const node = nodes.get(data.ast);
      if (!node) continue;
      const siblings = regions.filter((other) => other.parent === data.parent), at = siblings.indexOf(data);
      items.push({ id: data.ast, kind: "並行の領域", label: `領域 ${at + 1}`, shape: "box", parent: parentId(data.parent), fields: [], adds: additions(data.id), remove: () => {
        // 境界を消すと別の領域の表示名も変わるので、領域の中身を消す。
        const children = node.children?.filter((child) => child.type !== "Divider") ?? [];
        const before = at > 0 ? nodes.get(siblings[at - 1].ast)?.children?.find((child) => child.type === "Divider") : undefined;
        const divider = node.children?.find((child) => child.type === "Divider") ?? before;
        return divider ? { code: erase([...children.map((child) => child.range), divider.range]) } : null;
      }, ...(at > 0 ? { up: () => {
        const previous = nodes.get(siblings[at - 1].ast)!, a = previous.children?.filter((child) => child.type !== "Divider"), b = node.children?.filter((child) => child.type !== "Divider");
        return a?.length && b?.length ? { code: swap(code, { start: a[0].range.start, end: a.at(-1)!.range.end }, { start: b[0].range.start, end: b.at(-1)!.range.end }) } : null;
      } } : {}), ...(at < siblings.length - 1 ? { down: () => {
        const following = nodes.get(siblings[at + 1].ast)!, a = node.children?.filter((child) => child.type !== "Divider"), b = following.children?.filter((child) => child.type !== "Divider");
        return a?.length && b?.length ? { code: swap(code, { start: a[0].range.start, end: a.at(-1)!.range.end }, { start: b[0].range.start, end: b.at(-1)!.range.end }) } : null;
      } } : {}) });
    }
    for (const edge of edges) {
      const data = transitions.find((entry) => entry.ast === edge.id);
      if (!data || edge.children?.length !== 2) continue;
      const from = dataOf(data.from)!, to = dataOf(data.to)!, [left, right] = edge.children;
      const tail = code.slice(right.range.end, edge.range.end), label = /^\s*:\s*([\s\S]*)$/.exec(tail), content = withoutComment(tail);
      items.push({ id: edge.id, kind: "遷移", label: decode(withoutComment(data.label)) || `${endpointText(from)} → ${endpointText(to)}`, shape: "line", from: from.ast, to: to.ast, main: "label", fields: [{ id: "label", label: "文字", type: "lines", value: decode(withoutComment(data.label)), set(value) {
        if (tail.trim() && !label) return null;
        const comment = tail.includes("%%") || value && /^[ \t]*%%/.test(code.slice(edge.range.end, code.indexOf("\n", edge.range.end) < 0 ? code.length : code.indexOf("\n", edge.range.end)));
        return { code: put(code, { start: right.range.end, end: right.range.end + content.length }, (value ? ` : ${encode(value)}` : "") + (comment ? `\n${indentAt(code, edge.range.start)}` : "")) };
      } }], remove: () => {
        const keep = keepEnds(edge), text = keep.join("\n" + indentAt(code, edge.range.start));
        const comment = /%%[^\r\n]*/.exec(textOf(code, edge.range))?.[0];
        return { code: text ? put(code, edge.range, text + (comment ? `\n${indentAt(code, edge.range.start)}${comment}` : "")) : erase([edge.range]) };
      }, reverse: () => {
        if (from.kind === "start" || to.kind === "end" || from.id === to.id) return null;
        const edit = editEdge(edge, [{ span: left.range, text: textOf(code, right.range) }, { span: right.range, text: textOf(code, left.range) }]);
        return edit && { ...edit, select: selectedEdge(edge, to, from) };
      }, attach(end, target) {
        const next = unique.find((entry) => entry.ast === target), old = end === "from" ? from : to, other = end === "from" ? to : from;
        if (!next || next.kind === (end === "from" ? "end" : "start") || next.parent !== old.parent || old.kind === "start" || old.kind === "end" || other.parent !== next.parent) return null;
        const edit = editEdge(edge, [{ span: end === "from" ? left.nameRange : right.nameRange, text: endpointText(next) }], [old.id]);
        return edit && { ...edit, select: selectedEdge(edge, end === "from" ? next : from, end === "to" ? next : to) };
      } });
    }
    for (const note of notes) {
      const child = note.children?.[0], body = textOf(code, note.range), single = /^[ \t]*:\s*([\s\S]*)$/.exec(body.slice((child?.range.end ?? note.range.start) - note.range.start));
      const begin = single && child ? child.range.end + single.index : code.indexOf("\n", child?.range.end ?? note.range.start), end = /\bend\s+note\s*$/.exec(body);
      const textSpan = single && child ? { start: begin! + single![0].indexOf(":") + 1, end: note.range.end } : end && begin >= 0 ? { start: begin + 1, end: note.range.start + end.index } : undefined;
      const value = decode(note.text ?? "");
      items.push({ id: note.id, kind: "ノート", label: value, shape: "box", parent: parentId(context(note)), main: textSpan ? "text" : undefined, fields: [
        ...(textSpan ? [{ id: "text", label: "文字", type: "lines" as const, value, set(text: string): Result { return { code: put(code, textSpan, single ? ` ${encode(text)}` : `${encode(text)}\n${indentAt(code, note.range.start)}`) }; } }] : []),
        ...(child ? [{ id: "side", label: "位置", type: "select" as const, value: note.side, choices: [{ value: "left", label: "左" }, { value: "right", label: "右" }], set(side: string): Result { const match = /^note\s+(left|right)\s+of\s+/.exec(body); return match && (side === "left" || side === "right") ? { code: put(code, { start: note.range.start + match[0].indexOf(match[1]), end: note.range.start + match[0].indexOf(match[1]) + match[1].length }, side) } : null; } }] : []),
      ], remove: () => {
        const target = dataOf(note.target), alone = target && !mentionsOf(target).some((node) => node.range.start < note.range.start || node.range.end > note.range.end);
        return { code: alone ? put(code, note.range, target.id) : cut(code, note.range) };
      } });
    }
    const title = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(code), titleLine = title && /^title:[^\r\n]*$/m.exec(title[0]);
    return { items, fields: [directionField(), { id: "title", label: "題", type: "text", value: model.title ?? "", set(value) {
      if (value !== oneLine(value)) return null;
      const text = `title: ${JSON.stringify(value)}`;
      return { code: titleLine ? put(code, { start: titleLine.index, end: titleLine.index + titleLine[0].length }, text) : title ? put(code, { start: title[0].indexOf("\n") + 1, end: title[0].indexOf("\n") + 1 }, `${text}\n`) : put(code, { start: 0, end: 0 }, `---\n${text}\n---\n`) };
    } }], adds: additions(), links: [{ value: "transition", label: "遷移" }], connect(from, to) {
      const a = unique.find((data) => data.ast === from), b = unique.find((data) => data.ast === to);
      if (!a || !b || a.kind === "end" || b.kind === "start" || a.parent !== b.parent) return null;
      return { code: insert(`${endpointText(a)} --> ${endpointText(b)}`, a.parent), select: newEdgeId(a, b) };
    } };
  },
};
