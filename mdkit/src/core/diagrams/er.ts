import { addLineAtEnd, addLineBefore, all, astName, cutAll, freeName, indentAt, lineStart, oneLine, put, quoted, rename, splice, swap, textOf, walk } from "./text.ts";
import type { Add, Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

const ends: [string, string, string, string][] = [["onlyOne", "ちょうど 1", "||", "||"], ["zeroOrOne", "0 か 1", "|o", "o|"], ["oneOrMore", "1 以上", "}|", "|{"], ["zeroOrMore", "0 以上", "}o", "o{"]];
const counts: Choice[] = ends.map(([value, label]) => ({ value, label }));
const mark = (value: string, side: "left" | "right") => ends.find((end) => end[0] === value)?.[side === "left" ? 2 : 3];
const directions: Choice[] = [["", "既定"], ["TB", "上から下"], ["LR", "左から右"], ["BT", "下から上"], ["RL", "右から左"]].map(([value, label]) => ({ value, label }));
const keyChoices: Choice[] = ["", "PK", "FK", "UK", "PK, FK", "PK, UK", "FK, UK"].map((value) => ({ value, label: value || "なし" }));

/** 名前の書き方。英数字だけならそのまま、ほかは引用符で囲む。引用符の中に書けない文字があれば null。 */
const nameText = (text: string): string | null => { const plain = oneLine(text); return !plain || /["%\\]/.test(plain) ? null : /^[A-Za-z_][\w-]*$/.test(plain) && !/^(style|class|classDef|direction|subgraph|end|title|to|one|many|only|zero|optionally|u|erDiagram)$/i.test(plain) ? plain : `"${plain}"`; };
const labelText = (text: string): string | null => { const plain = oneLine(text); return plain.includes('"') ? null : /^[A-Za-z_][\w-]*$/.test(plain) && nameText(plain) === plain ? plain : `"${plain}"`; };

export const er: Driver = {
  id: "er", label: "ER 図", words: /^erDiagram\b/, template: "erDiagram\n  顧客 ||--o{ 注文 : 出す\n  顧客 {\n    int id PK\n    string name \"氏名\"\n  }\n  注文 {\n    int id PK\n    int customer_id FK\n  }",
  read(reading) {
    const { code, ast, model } = reading;
    const mentions = all(ast, "Entity"), relations = all(ast, "Relationship"), groups = all(ast, "Subgraph");
    const direction = (ast.children ?? []).find((node) => node.type === "Direction");
    const entities: any[] = model.entities instanceof Map ? [...model.entities.values()] : model.entities;
    const links: any[] = model.relationships;
    const nodes = new Map<string, Ast>();
    const parentOf = new Map<string, string>();
    walk(ast, (node, parents) => { nodes.set(node.id, node); const group = parents.filter((parent) => parent.type === "Subgraph").at(-1); if (group && (node.type === "Entity" || node.type === "Subgraph") && !parentOf.has(node.name)) parentOf.set(node.name, group.id); });
    const used = [...entities.map((entity) => entity.name), ...groups.map((group) => group.name)];
    const idOf = (name: string) => entities.find((entity) => entity.name === name)?.id ?? groups.find((group) => group.name === name)?.id;
    const nameOf = (id: string): string | undefined => entities.find((entity) => entity.id === id)?.name ?? groups.find((group) => group.id === id)?.name;
    const items: Item[] = [];

    for (const entity of entities) {
      const own = mentions.filter((node) => node.name === entity.name);
      const first = own[0];
      const aliasRange: Span | undefined = own.find((node) => node.aliasRange)?.aliasRange;
      const block = own.find((node) => node.blockRange);
      const attributes: { data: any; node: Ast }[] = entity.attributes.map((data: any) => ({ data, node: nodes.get(data.id)! }));
      const addAttribute = (): Result => {
        const name = freeName(attributes.map(({ data }) => data.name), "column");
        const line = `string ${name}`, select = `a:${astName(entity.name)}.${name}`;
        if (!block) {
          const at = first.range.end;
          // 関係の行に出てくるだけのエンティティは、行の中に中身を書けない。
          const alone = !relations.some((relation) => relation.range.start <= first.range.start && relation.range.end >= first.range.end);
          return { code: alone ? put(code, { start: at, end: at }, ` {\n${indentAt(code, at)}  ${line}\n${indentAt(code, at)}}`) : addLineAtEnd(code, `${textOf(code, quoted(code, first.nameRange))} {\n  ${line}\n}`), select, write: true };
        }
        const last = attributes.filter(({ node }) => node.range.start > block.blockRange.start && node.range.end < block.blockRange.end).at(-1);
        if (last) { const at = last.node.range.end, sameLine = lineStart(code, at) <= block.blockRange.start; return { code: put(code, { start: at, end: at }, sameLine ? ` ${line}` : `\n${indentAt(code, at)}${line}`), select, write: true }; }
        const at = block.blockRange.start + 1;
        return { code: code.slice(0, at) + `\n${indentAt(code, at)}  ${line}\n${indentAt(code, at)}` + code.slice(at).trimStart(), select, write: true };
      };
      items.push({
        id: entity.id, kind: "エンティティ", label: entity.alias || entity.name, shape: "box", parent: parentOf.get(entity.name), connects: true, main: entity.alias ? "alias" : "name",
        fields: [
          { id: "name", label: "名前", type: "text", value: entity.name, set(value) {
            const text = nameText(value), plain = oneLine(value);
            // `style` と `class` の行には、引用符の要る名前を書けない。
            if (text?.startsWith('"') && plain !== entity.name && all(ast, "Style", "Class").some((node) => node.refs.includes(entity.name))) return null;
            return text && (plain === entity.name || !used.includes(plain)) ? { code: rename(reading, ["entity"], entity.name, () => text), select: `n:${astName(plain)}` } : null;
          } },
          { id: "alias", label: "表示名", type: "text", value: entity.alias, set(value) {
            const plain = oneLine(value), text = plain && nameText(plain);
            if (text === null) return null;
            if (aliasRange) { const span = quoted(code, aliasRange); return { code: text ? put(code, span, text) : put(code, { start: code.lastIndexOf("[", span.start), end: code.indexOf("]", span.end) + 1 }, "") }; }
            if (!text) return { code };
            // 関係の行の中には表示名を書けないので、自分の行が無ければ足す。
            const alone = own.find((node) => !relations.some((relation) => relation.range.start <= node.range.start && relation.range.end >= node.range.end));
            if (!alone) return { code: addLineAtEnd(code, `${textOf(code, quoted(code, first.nameRange))}[${text}]`) };
            const at = quoted(code, alone.nameRange).end;
            return { code: put(code, { start: at, end: at }, `[${text}]`) };
          } },
        ],
        adds: [{ id: "attribute", label: "列", run: addAttribute }],
        remove: () => ({ code: cutKeeping([
          ...relations.filter((relation) => relation.from === entity.name || relation.to === entity.name).map((relation) => relation.range),
          ...own.filter((node) => !relations.some((relation) => relation.range.start <= node.range.start && relation.range.end >= node.range.end)).map((node) => node.range),
          ...only(entity.name),
        ]) }),
      });
      attributes.forEach(({ data, node }, index) => {
        const write = (next: { type?: string; name?: string; keys?: string; comment?: string }): Result => {
          const type = oneLine(next.type ?? data.type), name = oneLine(next.name ?? data.name), keys = next.keys ?? data.keys.join(", "), comment = oneLine(next.comment ?? data.comment);
          if (!/^[\p{L}_][\p{L}\p{N}_\-()[\]~<>,.]*\??$/u.test(type) || !/^\*?[\p{L}_][\p{L}\p{N}_\-()[\].]*$/u.test(name) || comment.includes('"')) return null;
          const same = attributes.filter((other) => other.node !== node && other.data.name === name);
          const before = same.filter((other) => other.node.range.start < node.range.start).length;
          return { code: put(code, node.range, `${type} ${name}${keys && ` ${keys}`}${comment && ` "${comment}"`}`), select: name === data.name ? data.id : `a:${astName(entity.name)}.${name.replace(/\./g, "%2E")}${before ? `#${before + 1}` : ""}` };
        };
        const near = (at: number) => { const other = attributes[at]?.node; return other && code.slice(Math.min(other.range.end, node.range.end), Math.max(other.range.start, node.range.start)).includes("}") ? undefined : other; };
        const [previous, next] = [near(index - 1), near(index + 1)];
        items.push({
          id: data.id, kind: "列", label: `${entity.name}.${data.name}`, shape: "box", parent: entity.id, main: "name",
          fields: [
            { id: "type", label: "型", type: "text", value: data.type, set: (value) => write({ type: value }) },
            { id: "name", label: "列名", type: "text", value: data.name, set: (value) => write({ name: value }) },
            { id: "keys", label: "キー", type: "select", choices: keyChoices, value: data.keys.join(", ").toUpperCase(), set: (value) => write({ keys: value }) },
            { id: "comment", label: "説明", type: "text", value: data.comment, set: (value) => write({ comment: value }) },
          ],
          adds: [{ id: "attribute", label: "列", run: addAttribute }],
          remove: () => ({ code: cutAll(code, [node.range]) }),
          ...(previous ? { up: () => ({ code: swap(code, previous.range, node.range) }) } : {}),
          ...(next ? { down: () => ({ code: swap(code, node.range, next.range) }) } : {}),
        });
      });
    }
    /** 文を消す。中に書かれたコメントは、その場所に残す。 */
    function cutKeeping(spans: Span[]): string {
      return [...spans].sort((a, b) => b.start - a.start).reduce((now, span) => {
        // 説明の文字（引用符の中）の %% はコメントではない。
        const notes = textOf(code, span).split(/\r?\n/).flatMap((line) => line.replace(/"[^"]*"/g, (text) => " ".repeat(text.length)).includes("%%") ? [line.slice(line.replace(/"[^"]*"/g, (text) => " ".repeat(text.length)).indexOf("%%"))] : []);
        return notes.length ? put(now, span, notes.join("\n" + indentAt(code, span.start))) : cutAll(now, [span]);
      }, code);
    }
    /** `style` や `class` だけに残る名前を消す（残すとエンティティが作り直される）。 */
    function only(name: string): Span[] {
      return all(ast, "Style", "Class").filter((node) => node.refs.length === 1 && node.refs[0] === name || node.type === "Class" && node.refs[0] === name && node.refs.filter((ref: string) => used.includes(ref)).length === 1).map((node) => node.range);
    }
    for (const relation of relations) {
      const link = links.find((item) => item.id === relation.id);
      if (!link) continue;
      const [left, right] = relation.children!;
      const shape = (from: string, to: string, solid: boolean): Result => { const [a, b] = [mark(from, "left"), mark(to, "right")]; return a && b ? { code: put(code, relation.relRange, `${a}${solid ? "--" : ".."}${b}`) } : null; };
      const [from, to, solid] = [link.from.cardinality, link.to.cardinality, link.identifying];
      const count = (id: string, label: string, value: string, set: (value: string) => Result): Field => ({ id, label, type: "select", choices: counts, value, set });
      items.push({
        id: relation.id, kind: "関係", label: relation.label || `${relation.from} – ${relation.to}`, shape: "line", from: idOf(relation.from), to: idOf(relation.to), main: "label",
        fields: [
          { id: "label", label: "文字", type: "text", value: relation.label, set(value) { const text = labelText(value); return text === null ? null : { code: put(code, quoted(code, relation.labelRange), text) }; } },
          count("from", `${relation.from} の数`, from, (value) => shape(value, to, solid)),
          count("to", `${relation.to} の数`, to, (value) => shape(from, value, solid)),
          { id: "solid", label: "線", type: "select", value: solid ? "solid" : "dashed", choices: [{ value: "solid", label: "実線（依存する）" }, { value: "dashed", label: "破線（依存しない）" }], set: (value) => shape(from, to, value === "solid") },
        ],
        remove: () => {
          // この行にしか出てこないエンティティは、名前だけの行にして残す。
          const kept = [left, right].filter((end, index, both) => (index === 0 || both[0].name !== end.name) && !mentions.some((node) => node !== left && node !== right && node.name === end.name) && !groups.some((group) => group.name === end.name)).map((end) => textOf(code, end.range));
          return { code: kept.length ? put(code, relation.range, kept.join("\n" + indentAt(code, relation.range.start))) : cutAll(code, [relation.range]) };
        },
        reverse: () => { const [a, b] = [mark(to, "left"), mark(from, "right")]; return a && b ? { code: splice(code, [{ ...left.range, text: textOf(code, right.range) }, { ...relation.relRange, text: `${a}${solid ? "--" : ".."}${b}` }, { ...right.range, text: textOf(code, left.range) }]) } : null; },
        attach(end, target) {
          const name = nameOf(target), old = end === "from" ? left : right;
          const text = name && nameText(name);
          if (!text) return null;
          const alone = !mentions.some((node) => node !== left && node !== right && node.name === old.name) && !groups.some((group) => group.name === old.name) && old.name !== (end === "from" ? right : left).name;
          const next = put(code, old.range, text);
          return { code: alone ? addLineBefore(next, relation.range.start, textOf(code, old.range)) : next };
        },
      });
    }
    for (const group of groups) {
      const data = model.subgraphs?.find((item: any) => item.id === group.id);
      items.push({
        id: group.id, kind: "囲み", label: data?.title ?? group.name, shape: "box", parent: parentOf.get(group.name), connects: true, main: "title",
        fields: [{ id: "title", label: "題", type: "text", value: data?.title ?? group.name, set(value) {
          const plain = oneLine(value), head = quoted(code, group.nameRange), end = Math.min(lineStart(code, head.end + 1) > head.end ? head.end : code.indexOf("\n", head.end), code.length);
          return plain && !/["%\\\]]/.test(plain) ? { code: put(code, { start: head.end, end: end < 0 ? code.length : end }, ` ["${plain}"]`) } : null;
        } }],
        adds: [{ id: "entity", label: "エンティティ", run: () => addEntity(group) }],
        remove: () => {
          // 囲みだけを外し、中身は残す。
          const body = textOf(code, group.range), first = body.indexOf("\n"), last = body.lastIndexOf("\n");
          return relations.some((relation) => relation.from === group.name || relation.to === group.name) || first === last ? null : { code: put(code, group.range, body.slice(first + 1, last).replace(/^[ \t]+/, "")) };
        },
      });
    }
    const addEntity = (group?: Ast): Result => {
      const name = freeName(used, "ENTITY");
      return { code: group ? addLineBefore(code, group.range.end, name, indentAt(code, group.range.end) + "  ") : addLineAtEnd(code, name), select: `n:${name}`, write: true };
    };
    const adds: Add[] = [{ id: "entity", label: "エンティティ", run: () => addEntity() }];
    return {
      items, adds,
      fields: [{ id: "direction", label: "向き", type: "select", choices: directions, value: direction ? textOf(code, direction.range).trim().split(/\s+/)[1] ?? "" : "", set(value) {
        if (direction) return { code: value ? put(code, direction.range, `direction ${value}`) : cutAll(code, [direction.range]) };
        const header = all(ast, "Header")[0];
        return { code: value ? splice(code, [{ start: header.range.end, end: header.range.end, text: `\n  direction ${value}` }]) : code };
      } }],
      links: [{ value: "onlyOne -- zeroOrMore", label: "1 対 0 以上" }, { value: "onlyOne -- oneOrMore", label: "1 対 1 以上" }, { value: "onlyOne -- onlyOne", label: "1 対 1" }, { value: "zeroOrMore -- zeroOrMore", label: "多対多" }, { value: "zeroOrOne .. zeroOrMore", label: "0 か 1 対 0 以上（破線）" }],
      connect(from, to, link) {
        const [a, line, b] = link.split(" "), names = [nameOf(from), nameOf(to)].map((name) => name && nameText(name));
        if (!names[0] || !names[1]) return null;
        const nth = relations.filter((relation) => relation.from === nameOf(from) && relation.to === nameOf(to)).length;
        return { code: addLineAtEnd(code, `${names[0]} ${mark(a, "left")}${line}${mark(b, "right")} ${names[1]} : "関係"`), select: `e:${astName(nameOf(from)!)}>${astName(nameOf(to)!)}${nth ? `#${nth + 1}` : ""}`, write: true };
      },
    };
  },
};
