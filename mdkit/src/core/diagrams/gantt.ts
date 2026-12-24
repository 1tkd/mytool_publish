import { addLineAtEnd, all, astName, cutAll, freeName, indentAt, oneLine, put, rename, splice, textOf } from "./text.ts";
import type { Change } from "./text.ts";
import type { Ast, Choice, Driver, Field, Item, Reading, Result, Span } from "./types.ts";

interface Task { ast: string; id: string; text: string; tags: string[]; fields: string[]; start?: string; end: string; section?: number; dataRange: Span }
interface Token extends Span { text: string }
const tags = [["done", "完了"], ["active", "進行中"], ["crit", "重要"], ["milestone", "節目"], ["vert", "縦の目印"]];
const trimmed = (code: string, span: Span): Span => { const raw = textOf(code, span); return { start: span.start + raw.length - raw.trimStart().length, end: span.end - raw.length + raw.trimEnd().length }; };
const plain = (value: string) => value === oneLine(value) && !/[\r\n]/.test(value) && !value.includes("%%");
const tokensOf = (code: string, range: Span): Token[] => {
  let start = range.start + 1;
  return code.slice(start, range.end).split(",").map((text) => { const range = trimmed(code, { start, end: start + text.length }); start += text.length + 1; return { ...range, text: text.trim() }; });
};
const datePattern = (format: string): RegExp => {
  const token = /\[[^\]]*\]|YYYY|MMMM|DDDD|DDD|MMM|Do|YY|MM|DD|HH|hh|mm|ss|SSS|SS|ZZ|[YQMDHhmsSaAXxZ]|./g;
  const number: Record<string, string> = { YYYY: "\\d{4}", YY: "\\d{2}", MMM: "[A-Za-z]+", MMMM: "[A-Za-z]+", DDD: "\\d{1,3}", DDDD: "\\d{3}", Do: "\\d{1,2}(?:st|nd|rd|th)", Q: "[1-4]", S: "\\d", X: "-?\\d+(?:\\.\\d+)?", x: "-?\\d+", Z: "(?:Z|[+-]\\d{2}:?\\d{2})", ZZ: "(?:Z|[+-]\\d{4})", A: "(?:AM|PM)", a: "(?:am|pm)" };
  return new RegExp("^" + [...format.matchAll(token)].map(([part]) => number[part] ?? (/^[QMDHhmsS]+$/.test(part) ? part.length === 1 ? "\\d{1,2}" : `\\d{${part.length}}` : part.replace(/^\[|\]$/g, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("") + "$");
};
const sampleDate = (format: string): string => {
  const values: Record<string, string> = { YYYY: "2026", YY: "26", MMMM: "January", MMM: "Jan", MM: "01", M: "1", DDDD: "001", DDD: "1", Do: "1st", DD: "01", D: "1", HH: "09", H: "9", hh: "09", h: "9", mm: "00", m: "0", ss: "00", s: "0", SSS: "000", SS: "00", S: "0", A: "AM", a: "am", X: "1767225600", x: "1767225600000", ZZ: "+0000", Z: "+00:00", Q: "1" };
  return format.replace(/\[[^\]]*\]|YYYY|MMMM|DDDD|DDD|MMM|Do|YY|MM|DD|HH|hh|mm|ss|SSS|SS|ZZ|[QMDHhmsSaAXxZ]/g, (token) => token.startsWith("[") ? token.slice(1, -1) : values[token] ?? token);
};

export const gantt: Driver = {
  id: "gantt", label: "ガントチャート", words: /^gantt\b/,
  template: "gantt\n  title 制作の計画\n  dateFormat YYYY-MM-DD\n  excludes weekends\n  section 準備\n    計画を立てる :done, plan, 2026-01-05, 2d\n    資料を集める :active, material, after plan, 3d\n  section 制作\n    試作品を作る :crit, work, after material, 5d\n    発表 :milestone, release, after work, 0d",
  read(reading) {
    const { code, ast, model } = reading;
    const header = all(ast, "Header")[0], title = all(ast, "Title").at(-1);
    if (!header) return null;
    const sections = all(ast, "Section"), nodes = all(ast, "Task"), settings = all(ast, "Setting"), tasks: Task[] = model.tasks;
    const nodeOf = (task: Task) => nodes.find((node) => node.id === task.ast)!;
    const members = (section: Ast) => tasks.filter((task) => task.section === sections.indexOf(section)).map(nodeOf);
    const sectionBlock = (section: Ast): Span => ({ start: section.range.start, end: members(section).at(-1)?.range.end ?? section.range.end });
    const meta = (task: Task) => { const tokens = tokensOf(code, task.dataRange); let count = 0; while (count < tokens.length && tags.some(([tag]) => tag === tokens[count].text)) count++; return { tags: tokens.slice(0, count), fields: tokens.slice(count) }; };
    const pin = (task: Task, name = task.id, order = tasks, renamed?: { from: string; to: string }): Change | null | undefined => {
      const fields = meta(task).fields;
      if (fields.length >= 3) return undefined;
      const previous = order[order.indexOf(task) - 1];
      const previousId = renamed && previous?.id === renamed.from ? renamed.to : previous?.id;
      if (fields.length === 1 && (!previousId || !/^[\d\w-]+$/.test(previousId))) return null;
      return { start: fields[0].start, end: fields[0].start, text: `${name}, ${fields.length === 1 ? `after ${previousId}, ` : ""}` };
    };
    const pins = (except: Task[] = [], order = tasks, renamed?: { from: string; to: string }, from = 0): Change[] | null => {
      const changes: Change[] = [];
      for (const task of tasks.filter((task) => !except.includes(task) && nodeOf(task).range.start >= from)) { const change = pin(task, task.id, order, renamed); if (change === null) return null; if (change) changes.push(change); }
      return changes;
    };
    // 自動の番号を明記してから動かすと、依存先が別の作業に変わらない。
    const move = (a: Span, b: Span, selected?: Task): Result => {
      const implicit = tasks.some((task) => meta(task).fields.length < 3 && [a, b].some((span) => span.start <= nodeOf(task).range.start && nodeOf(task).range.start < span.end));
      const changes = implicit ? pins([], tasks, undefined, Math.min(a.start, b.start)) : [];
      if (!changes) return null;
      const body = (span: Span) => splice(textOf(code, span), changes.filter((change) => span.start <= change.start && change.start < span.end).map((change) => ({ start: change.start - span.start, end: change.end - span.start, text: change.text })));
      const [first, second] = a.start < b.start ? [a, b] : [b, a];
      const within = (task: Task, span: Span) => span.start <= nodeOf(task).range.start && nodeOf(task).range.start < span.end;
      const order = [...tasks.filter((task) => nodeOf(task).range.start < first.start), ...tasks.filter((task) => within(task, second)), ...tasks.filter((task) => first.end <= nodeOf(task).range.start && nodeOf(task).range.start < second.start), ...tasks.filter((task) => within(task, first)), ...tasks.filter((task) => nodeOf(task).range.start >= second.end)];
      const before = selected ? order.slice(0, order.indexOf(selected)).filter((task) => task.id === selected.id).length : 0;
      return { code: splice(code, [{ ...a, text: body(b) }, { ...b, text: body(a) }, ...changes.filter((change) => ![a, b].some((span) => span.start <= change.start && change.start < span.end))]), ...(selected ? { select: `t:${astName(selected.id)}${before ? `@${before + 1}` : ""}` } : {}) };
    };
    const moveSection = (section: Ast, other: Ast): Result => {
      const edit = move(sectionBlock(section), sectionBlock(other));
      if (!edit) return null;
      const order = sections.map((node) => node === section ? other : node === other ? section : node);
      const before = order.slice(0, order.indexOf(section)).filter((node) => node.text.trim() === section.text.trim()).length;
      return { ...edit, select: `s:${astName(section.text.trim())}${before ? `@${before + 1}` : ""}` };
    };
    const remove = (removed: Task[], ranges: Span[]): Result => {
      const survivors = tasks.filter((task) => !removed.includes(task));
      if (survivors.length && survivors[0].start === undefined) return null;
      const from = Math.min(...removed.filter((task) => meta(task).fields.length < 3).map((task) => nodeOf(task).range.start));
      const changes = pins(removed, survivors, undefined, from);
      if (!changes) return null;
      const at = (offset: number) => offset + changes.filter((change) => change.start <= offset).reduce((sum, change) => sum + change.text.length, 0);
      return { code: cutAll(splice(code, changes), ranges.map((range) => ({ start: at(range.start), end: at(range.end) }))) };
    };
    const format = String(model.dateFormat).trim() || "YYYY-MM-DD", date = datePattern(format);
    const references = (value: string) => /^(?:after|until)\s+([\d\w- ]+)$/.exec(value)?.[1].split(/\s+/).filter(Boolean) ?? [];
    const symbols: Reading["symbols"] = [...reading.symbols];
    const symbol = (name: string, range: Span, role: "def" | "ref") => { if (!symbols.some((symbol) => symbol.range.start === range.start && symbol.range.end === range.end)) symbols.push({ name, kind: "task", range, role }); };
    for (const task of tasks) {
      const { fields } = meta(task);
      if (fields.length === 3 && fields[0].text) symbol(fields[0].text, fields[0], "def");
      for (const token of fields.slice(fields.length === 3 ? 1 : 0)) {
        const match = /^(after|until)\s+([\d\w- ]+)$/.exec(token.text);
        if (!match) continue;
        const start = token.start + match[0].length - match[2].length;
        for (const name of match[2].matchAll(/[\d\w-]+/g)) symbol(name[0], { start: start + name.index, end: start + name.index + name[0].length }, "ref");
      }
    }
    for (const click of all(ast, "Click")) {
      const raw = textOf(code, click.range), match = /^click\s+([^\s]+)/i.exec(raw);
      if (!match) continue;
      let at = click.range.start + match[0].length - match[1].length;
      for (const name of match[1].split(",")) { symbol(name, { start: at, end: at + name.length }, "ref"); at += name.length + 1; }
    }
    const known = (value: string, task: Task) => references(value).length > 0 && references(value).every((name) => name !== task.id && tasks.some((other) => other.id === name));
    const insert = (at: number, text: string, indent: string) => put(code, { start: at, end: at }, `\n${text.split("\n").map((line) => indent + line).join("\n")}`);
    const addTask = (section?: Ast, tag = ""): Result => {
      const name = freeName(tasks.map((task) => task.id), "task"), at = section ? members(section).at(-1)?.range.end ?? section.range.end : undefined;
      const previous = tasks.filter((task) => at === undefined || nodeOf(task).range.start < at).at(-1);
      const start = previous && /^[\d\w-]+$/.test(previous.id) ? `after ${previous.id}` : sampleDate(format);
      const line = `新しい${tag === "milestone" ? "節目" : tag === "vert" ? "目印" : "作業"} :${tag ? tag + ", " : ""}${name}, ${start}, ${tag === "milestone" || tag === "vert" ? "0d" : "1d"}`;
      return { code: at === undefined ? addLineAtEnd(code, line) : insert(at, line, indentAt(code, section!.range.start) + "  "), select: `t:${astName(name)}`, write: true };
    };
    const removable = (removed: Task[]) => !tasks.filter((task) => !removed.includes(task)).some((task) => [...references(task.start ?? ""), ...references(task.end)].some((name) => removed.some((other) => other.id === name)));
    const items: Item[] = [];
    sections.forEach((section, index) => items.push({
      id: section.id, kind: "区分", label: section.text.trim(), shape: "box", main: "text",
      fields: [{ id: "text", label: "名前", type: "text", value: section.text.trim(), set(value) {
        if (!plain(value) || !value) return null;
        const previous = sections.slice(0, index).filter((other) => other.text.trim() === value).length;
        const range = trimmed(code, { start: section.range.start + /^section\s+/i.exec(textOf(code, section.range))![0].length, end: section.range.end });
        return { code: put(code, range, value), select: `s:${astName(value)}${previous ? `@${previous + 1}` : ""}` };
      } }],
      adds: [["task", "作業", ""], ["milestone", "節目", "milestone"], ["vert", "縦の目印", "vert"]].map(([id, label, tag]) => ({ id, label, run: () => addTask(section, tag) })),
      remove: () => removable(tasks.filter((task) => task.section === index)) ? remove(tasks.filter((task) => task.section === index), [section, ...members(section)].map((node) => node.range)) : null,
      ...(index ? { up: () => moveSection(section, sections[index - 1]) } : {}),
      ...(index + 1 < sections.length ? { down: () => moveSection(section, sections[index + 1]) } : {}),
    }));
    for (const task of tasks) {
      const node = nodeOf(task);
      if (!node) continue;
      const tokens = meta(task), fields: Field[] = [{ id: "text", label: "作業名", type: "text", value: task.text.trim(), set(value) {
        return plain(value) && value && !value.includes(":") && !/^(?:gantt|section|title|dateFormat|axisFormat|tickInterval|includes|excludes|todayMarker|weekday|weekend|topAxis|inclusiveEndDates|click|call|href|accTitle|accDescr)\b|^\d{4}-\d{2}-\d{2}|^%/i.test(value) ? { code: put(code, trimmed(code, { start: node.range.start, end: task.dataRange.start }), value) } : null;
      } }];
      if (tokens.fields.length <= 3) {
        const explicit = tokens.fields.length === 3, first = tokens.fields[0], end = tokens.fields.at(-1)!;
        const replaceMeta = (next: { start?: string; end?: string }): Result => {
          const start = next.start ?? task.start ?? "", finish = next.end ?? task.end;
          if (next.start === "" && (explicit || tasks[0] === task) && task.start) return null;
          if (start !== (task.start ?? "") && start && !(date.test(start) || /^after\s/.test(start) && known(start, task))) return null;
          if (finish !== task.end && !(/^\d+(?:\.\d+)?(?:ms|s|m|h|d|w|M|y)$/.test(finish) || date.test(finish) || /^until\s/.test(finish) && known(finish, task))) return null;
          if (!plain(start) || !plain(finish) || /[,;#]/.test(start + finish) || !finish) return null;
          if (next.end !== undefined) return { code: put(code, end, finish) };
          if (explicit || tokens.fields.length === 2) return { code: start || explicit ? put(code, tokens.fields[explicit ? 1 : 0], start) : put(code, { start: first.start, end: end.start }, "") };
          return { code: start ? put(code, { start: first.start, end: first.start }, `${start}, `) : code };
        };
        fields.push(
          { id: "id", label: "識別名", type: "text", value: task.id, set(value) {
            if (value === task.id) return { code };
            if (!value || !plain(value) || /[\s,;#]/.test(value) || tags.some(([tag]) => tag === value) || value === "__proto__" || tasks.some((other) => other.id === value)) return null;
            if (!/^[\d\w-]+$/.test(value) && symbols.some((symbol) => symbol.kind === "task" && symbol.name === task.id && symbol.role === "ref")) return null;
            const updated = { ...reading, symbols };
            const previous = tasks.filter((other) => other.id === task.id && nodeOf(other).range.start < node.range.start).length;
            if (explicit) return { code: rename(updated, ["task"], task.id, () => value), select: `t:${astName(value)}${previous ? `@${previous + 1}` : ""}` };
            const pinned = pins([task], tasks, { from: task.id, to: value }, node.range.start), own = pin(task, value);
            if (!pinned || !own) return null;
            const changes = symbols.filter((symbol) => symbol.name === task.id && symbol.kind === "task").map((symbol) => ({ ...symbol.range, text: value }));
            changes.push(own, ...pinned);
            return { code: splice(code, changes), select: `t:${astName(value)}` };
          } },
          { id: "start", label: "開始日・依存先", type: "text", value: task.start ?? "", set: (value) => replaceMeta({ start: value }) },
          { id: "end", label: "期間・終了日", type: "text", value: task.end, set: (value) => replaceMeta({ end: value }) },
        );
        for (const [tag, label] of tags) fields.push({ id: tag, label, type: "check", value: task.tags.includes(tag) ? "true" : "", set(value) {
          const token = tokens.tags.find((token) => token.text === tag);
          if (value) return { code: token ? code : put(code, { start: task.dataRange.start + 1, end: task.dataRange.start + 1 }, `${tag}, `) };
          const removed = tokens.tags.filter((token) => token.text === tag).map((token) => ({ start: token.start, end: code.indexOf(",", token.end) + 1, text: "" }));
          return { code: removed.length ? splice(code, removed) : code };
        } });
      }
      const siblings = tasks.filter((other) => other.section === task.section), index = siblings.indexOf(task);
      items.push({
        id: node.id, kind: "作業", label: task.text.trim(), shape: task.tags.includes("vert") ? "line" : "box", parent: task.section === undefined ? undefined : sections[task.section]?.id, main: "text", fields,
        adds: [{ id: "task", label: "作業", run: () => addTask(task.section === undefined ? undefined : sections[task.section]) }],
        remove: () => removable([task]) ? remove([task], [node.range, ...all(ast, "Click").filter((click) => click.ids.every((id: string) => id === task.id)).map((click) => click.range)]) : null,
        ...(index ? { up: () => move(nodeOf(siblings[index - 1]).range, node.range, task) } : {}),
        ...(index + 1 < siblings.length ? { down: () => move(node.range, nodeOf(siblings[index + 1]).range, task) } : {}),
      });
    }
    const settingField = (name: string, label: string, choices?: Choice[], check = false): Field => {
      const own = settings.filter((node) => node.setting === name), last = own.at(-1);
      const multiple = name === "excludes" || name === "includes";
      const value = check ? own.length ? "true" : "" : multiple ? own.map((node) => node.value.trim()).join(" ") : last?.value.trim() ?? "";
      if (choices && !choices.some((choice) => choice.value === value)) choices = [{ value, label: value || "既定" }, ...choices];
      return { id: name, label, type: check ? "check" : choices ? "select" : "text", value, ...(choices ? { choices } : {}), set(value) {
        if (value === (check ? own.length ? "true" : "" : multiple ? own.map((node) => node.value.trim()).join(" ") : last?.value.trim() ?? "")) return { code };
        if (!plain(value) || /[;#]/.test(value) || name !== "todayMarker" && value.includes("%") && name !== "axisFormat") return null;
        if (choices && !choices.some((choice) => choice.value === value)) return null;
        if (value && name === "dateFormat" && (!/[YMDHhmsAXx]/.test(value.replace(/\[[^\]]*\]/g, "")) || /[A-Za-z]/.test(value.replace(/\[[^\]]*\]|YYYY|MMMM|DDDD|DDD|MMM|Do|YY|MM|DD|HH|hh|mm|ss|SSS|SS|ZZ|[YQMDHhmsSaAXxZ]/g, "")))) return null;
        if (value && name === "tickInterval" && !/^[1-9]\d*(?:millisecond|second|minute|hour|day|week|month)$/.test(value)) return null;
        if (value && multiple && !value.split(/[\s,]+/).every((token) => /^(weekends|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i.test(token) || date.test(token) || /^\d{4}-\d{2}-\d{2}$/.test(token))) return null;
        if (!value) return { code: cutAll(code, own.map((node) => node.range)) };
        if (!last) return { code: insert(header.range.end, check ? name : `${name} ${value}`, "  ") };
        if (check) return { code };
        const range = trimmed(code, { start: last.range.start + name.length, end: last.range.end });
        return { code: splice(code, [{ ...range, text: value }, ...(multiple ? own.slice(0, -1).map((node) => ({ ...node.range, text: "" })) : [])]) };
      } };
    };
    const weekdays = [["", "既定"], ["monday", "月曜日"], ["tuesday", "火曜日"], ["wednesday", "水曜日"], ["thursday", "木曜日"], ["friday", "金曜日"], ["saturday", "土曜日"], ["sunday", "日曜日"]].map(([value, label]) => ({ value, label }));
    return { items, fields: [
      { id: "title", label: "題", type: "text", value: title?.text.trim() ?? model.title ?? "", set(value) {
        if (!plain(value)) return null;
        return { code: title ? value ? put(code, trimmed(code, { start: title.range.start + /^title\s+/i.exec(textOf(code, title.range))![0].length, end: title.range.end }), value) : cutAll(code, [title.range]) : value ? insert(header.range.end, `title ${value}`, "  ") : code };
      } },
      settingField("dateFormat", "日付の書式"), settingField("axisFormat", "目盛りの書式"), settingField("excludes", "休業日"), settingField("includes", "稼働日の例外"),
      settingField("tickInterval", "目盛りの間隔"), settingField("weekday", "週の開始曜日", weekdays), settingField("weekend", "週末の開始曜日", [{ value: "", label: "既定" }, { value: "friday", label: "金曜日" }, { value: "saturday", label: "土曜日" }]),
      settingField("todayMarker", "今日の線", [{ value: "", label: "表示" }, { value: "off", label: "非表示" }]),
      settingField("inclusiveEndDates", "終了日を含める", undefined, true), settingField("topAxis", "上にも目盛り", undefined, true),
    ], adds: [
      ...[["task", "作業", ""], ["milestone", "節目", "milestone"], ["vert", "縦の目印", "vert"]].map(([id, label, tag]) => ({ id, label, run: () => addTask(undefined, tag) })),
      { id: "section", label: "区分", run: () => { const name = freeName(sections.map((section) => section.text.trim()), "新しい区分"); return { code: addLineAtEnd(code, `section ${name}`), select: `s:${astName(name)}`, write: true }; } },
    ] };
  },
};
