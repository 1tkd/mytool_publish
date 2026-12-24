import { addLineAfter, addLineAtEnd, all, astName, cutAll, freeName, indentAt, put, rename, splice, swap } from "./text.ts";
import type { Add, Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

const kinds: Choice[] = [["ui", "画面"], ["pcr", "自動処理"], ["cmd", "指示"], ["rmo", "参照用データ"], ["evt", "出来事"]].map(([value, label]) => ({ value, label }));
const aliases: Record<string, string> = { processor: "pcr", command: "cmd", readmodel: "rmo", event: "evt" };
const formats: Choice[] = [["", "指定なし"], ["json", "JSON"], ["jsobj", "オブジェクト"], ["figma", "画面の参照"], ["salt", "画面の構成"], ["uri", "リンク"], ["md", "Markdown"], ["html", "HTML"], ["text", "文字"]].map(([value, label]) => ({ value, label }));
const reserved = /^(?:eventmodeling|resetframe|readmodel|processor|timeframe|command|entity|event|jsobj|figma|given|json|salt|html|text|data|note|when|then|rmo|cmd|evt|pcr|uri|gwt|ui|md|tf|rf|title|accTitle|accDescr)$/;
const validName = (value: string, qualified = false): boolean => (qualified ? value.split(".") : [value]).every((part) => /^[_a-zA-Z]\w*$/.test(part) && !reserved.test(part) && !/^(title|accTitle|accDescr)/.test(part));
const at = (start: number): Span => ({ start, end: start });

export const eventmodeling: Driver = {
  id: "eventmodeling", label: "イベントモデリング", words: /^eventmodeling\b/,
  template: "eventmodeling\n  %% 申込みの流れ\n  tf 01 ui Form { 画面: 申込み }\n  tf 02 cmd Submit { 指示: 申し込む }\n  tf 03 evt Submitted { 出来事: 受付済み }",
  read(reading) {
    const { code, ast, model } = reading;
    const header = all(ast, "Header")[0];
    if (!header) return null;
    const frames = all(ast, "Frame"), blocks = all(ast, "Data"), notes = all(ast, "Note"), entities = all(ast, "Entity");
    const frameById = (id: string) => frames.find((frame) => frame.id === id);
    const frameByName = (name: string) => frames.find((frame) => frame.frame.value === name);
    const kindOf = (frame: Ast) => aliases[frame.kind.value] ?? frame.kind.value;
    const allowed = (from: Ast, to: Ast) => ({ cmd: ["ui", "pcr"], evt: ["cmd"], rmo: ["evt"], pcr: ["rmo"], ui: ["rmo"] }[kindOf(to)] as string[] | undefined)?.includes(kindOf(from)) ?? false;
    const sourceId = (source: string, frame: Ast, before = Infinity) => {
      const count = (frame.children ?? []).filter((child) => child.frame.value === source && child.range.start < before).length;
      return `relation:${astName(source)}->${astName(frame.frame.value)}${count ? `@${count + 1}` : ""}`;
    };
    const dataFields = (node: Ast, block: boolean): Field[] => {
      const data = node.data;
      const full = data ? { start: data.type ? data.type.range.start - 1 : data.range.start, end: block ? code.lastIndexOf("}", data.range.end - 1) + 1 : data.range.end } : at(node.range.end);
      const write = (value: string, format = data?.type?.value ?? ""): Result => {
        if (value !== value.trim() || !block && /[\r\n]/.test(value) || block && /^}/m.test(value)) return null;
        const prefix = format ? `\`${format}\`` : "";
        const body = block ? `{\n${value}\n}` : `{ ${value} }`;
        return { code: put(code, full, `${!data ? " " : ""}${prefix}${body}`) };
      };
      return [{ id: "data", label: "データ", type: block ? "lines" : "text", value: data?.text ?? "", set: (value) => write(value) }, { id: "format", label: "データの形式", type: "select", choices: formats, value: data?.type?.value ?? "", set(value) {
        if (!formats.some((choice) => choice.value === value)) return null;
        const type = data?.type;
        return data ? { code: put(code, type ? { start: type.range.start - 1, end: type.range.end + 1 } : at(data.range.start), value ? `\`${value}\`` : "") } : write("", value);
      } }];
    };
    const nextNumber = () => { const used = new Set(frames.map((frame) => frame.frame.value)); for (let n = 1; n <= 999; n++) { const name = String(n).padStart(2, "0"); if (!used.has(name)) return name; } return undefined; };
    const addFrame = (kind: string, after?: Ast): Result => {
      const number = nextNumber(); if (!number) return null;
      const name = freeName(frames.map((frame) => frame.name.value), kind === "ui" ? "Screen" : kind === "cmd" ? "Command" : kind === "evt" ? "Event" : kind === "rmo" ? "ReadModel" : "Processor");
      const text = `tf ${number} ${kind} ${name} { ${kinds.find((choice) => choice.value === kind)?.label}: 新しい項目 }`;
      return { code: after ? addLineAfter(code, after.range.end, text, indentAt(code, after.range.start)) : addLineAtEnd(code, text), select: `frame:${number}`, write: true };
    };
    const frameAdds = (after?: Ast): Add[] => kinds.map((choice) => ({ id: choice.value, label: choice.label, run: () => addFrame(choice.value, after) }));
    const addBlock = (frame?: Ast): Result => {
      const name = freeName(blocks.map((block) => block.name.value), "Data");
      let next = code;
      if (frame) next = put(next, frame.dataRef ? { start: frame.dataRef.range.start - 2, end: frame.dataRef.range.end + 2 } : at(frame.data ? frame.data.type ? frame.data.type.range.start - 1 : frame.data.range.start : frame.range.end), ` [[${name}]] `);
      // データブロックの閉じ括弧は行頭でなければ読み取られない。
      return { code: addLineAtEnd(next, `data ${name} {\n内容: 新しいデータ\n}`, ""), select: `data:${name}`, write: true };
    };
    const items: Item[] = [];
    frames.forEach((frame, index) => {
      const kind = kindOf(frame), number = frame.frame.value;
      const fields: Field[] = [{ id: "name", label: "名前", type: "text", value: frame.name.value, set(value) {
        if (!validName(value, true)) return null;
        // 同名の登場箇所をまとめて直す。名前は symbol に含まれないため範囲を拾う。
        const refs = [...frames, ...entities].filter((node) => node.name.value === frame.name.value).map((node) => node.name.range as Span);
        for (const gwt of all(ast, "Gwt")) for (const step of [...gwt.given, ...gwt.when, ...gwt.then]) if (step.name.value === frame.name.value) refs.push(step.name.range);
        return { code: splice(code, refs.map((span) => ({ ...span, text: value }))) };
      } }, { id: "number", label: "番号", type: "number", min: 0, max: 999, step: 1, value: number, set(value) {
        return /^\d{1,3}$/.test(value) && !frames.some((other) => other !== frame && other.frame.value === value) ? { code: rename(reading, ["frame"], number, () => value), select: `frame:${value}` } : null;
      } }, { id: "kind", label: "種類", type: "select", value: kind, choices: kinds, set(value) { return kinds.some((choice) => choice.value === value) ? { code: put(code, frame.kind.range, value) } : null; } }, { id: "reset", label: "前の流れを切る", type: "check", value: frame.reset ? "true" : "", set: (value) => ({ code: put(code, frame.keyword.range, value ? "rf" : "tf") }) }, { id: "dataRef", label: "共有データ", type: "text", value: frame.dataRef?.value ?? "", set(value) {
        if (value && !validName(value)) return null;
        const span = frame.dataRef ? { start: frame.dataRef.range.start - 2, end: frame.dataRef.range.end + 2 } : at(frame.data ? frame.data.type ? frame.data.type.range.start - 1 : frame.data.range.start : frame.range.end);
        return { code: put(code, span, value ? ` [[${value}]] ` : "") };
      } }, ...dataFields(frame, false)];
      items.push({ id: frame.id, kind: kinds.find((choice) => choice.value === kind)?.label ?? "項目", label: frame.name.value, shape: "box", main: "name", fields, connects: true, adds: [...frameAdds(frame), { id: "data", label: "共有データ", run: () => addBlock(frame) }],
        remove: () => ({ code: cutAll(code, [frame.range, ...frames.flatMap((other) => (other.children ?? []).filter((source) => source.frame.value === number).map((source) => source.range)), ...all(ast, "Note", "Gwt").filter((node) => node.frame.value === number).map((node) => node.range)].filter((span, at, spans) => !spans.some((outer, n) => n !== at && outer.start <= span.start && outer.end >= span.end))) }),
        ...(index > 0 ? { up: () => ({ code: swap(code, frames[index - 1].range, frame.range) }) } : {}),
        ...(index < frames.length - 1 ? { down: () => ({ code: swap(code, frame.range, frames[index + 1].range) }) } : {}),
      });
      for (const source of frame.children ?? []) {
        const from = frameByName(source.frame.value), earlier = from && from.range.start <= frame.range.start;
        const first = (frame.children ?? []).find((other) => other.frame.value === source.frame.value) === source;
        const move = (end: "from" | "to", target: Ast): Result => {
          if (end === "from") return { code: put(code, source.frame.range, target.frame.value), select: sourceId(target.frame.value, frame, source.range.start) };
          const select = sourceId(source.frame.value, target, target.name.range.end);
          return { code: splice(code, [{ ...source.range, text: "" }, { ...at(target.name.range.end), text: ` ->> ${source.frame.value}` }]), select };
        };
        items.push({ id: source.id, ...!earlier || !first ? { marks: [] } : {}, kind: "関係", label: `${source.frame.value} → ${number}`, shape: "line", from: from?.id, to: frame.id, fields: [], remove: () => ({ code: put(code, source.range, "") }), attach(end, target) {
          const point = frameById(target);
          if (!point) return null;
          if (end === "from" && (!allowed(point, frame) || point.range.start > frame.range.start)) return null;
          if (end === "to" && (!from || !allowed(from, point) || from.range.start > point.range.start)) return null;
          return move(end, point);
        }, reverse: () => !from || !allowed(frame, from) ? null : ({ code: splice(code, [{ ...source.range, text: "" }, { ...at(from.name.range.end), text: ` ->> ${number}` }]), select: sourceId(number, from, from.name.range.end) }) });
      }
    });
    for (const block of blocks) {
      const same = blocks.filter((other) => other.range.start < block.range.start && other.name.value === block.name.value).length;
      items.push({ id: block.id, marks: [], kind: "共有データ", label: block.name.value, shape: "box", main: "data", fields: [{ id: "name", label: "識別名", type: "text", value: block.name.value, set(value) {
        return validName(value) && !blocks.some((other) => other.name.value === value && value !== block.name.value) ? { code: rename(reading, ["data"], block.name.value, () => value), select: `data:${astName(value)}${same ? `@${same + 1}` : ""}` } : null;
      } }, ...dataFields(block, true)], remove: () => ({ code: cutAll(code, [block.range, ...frames.filter((frame) => frame.dataRef?.value === block.name.value).map((frame) => ({ start: frame.dataRef.range.start - 2, end: frame.dataRef.range.end + 2 }))]) }) });
    }
    for (const note of notes) items.push({ id: note.id, marks: [], kind: "メモ", label: note.data.text, shape: "box", parent: frameByName(note.frame.value)?.id, main: "data", fields: dataFields(note, true), remove: () => ({ code: cutAll(code, [note.range]) }) });
    const title = all(ast, "Title").at(-1);
    return { items, fields: [{ id: "title", label: "題", type: "text", value: model.title ?? "", set(value) {
      if (/[\r\n]/.test(value)) return null;
      // title は直前のトークンとの空白を必要とする。
      return { code: title ? put(code, title.range, `title ${value}`) : put(code, at(header.range.end), ` title ${value}`) };
    } }], adds: [...frameAdds(), { id: "data", label: "共有データ", run: () => addBlock() }], links: [{ value: "source", label: "入力元" }], connect(from, to) {
      const a = frameById(from), b = frameById(to);
      if (!a || !b || !allowed(a, b) || a.range.start >= b.range.start) return null;
      return { code: put(code, at(b.name.range.end), ` ->> ${a.frame.value}`), select: sourceId(a.frame.value, b, b.name.range.end) };
    } };
  },
};
