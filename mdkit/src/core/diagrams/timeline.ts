import { addLineAtEnd, all, cut, cutAll, indentAt, oneLine, put, swap, textOf } from "./text.ts";
import type { Ast, Driver, Field, Item, Result, Span } from "./types.ts";

const plain = (value: string) => value === oneLine(value) && !!value && !/[\r\n:]/.test(value) && !value.includes("%%");
const display = (value: string) => value.trim().replace(/<br\s*\/?\s*>/gi, "\n");
const labelText = (value: string): string | null => { const text = value.replace(/\n/g, "<br>"); return !/<br\s*\/?\s*>/i.test(value) && plain(text) ? text : null; };
const trimmed = (code: string, span: Span): Span => { const raw = textOf(code, span); return { start: span.start + raw.length - raw.trimStart().length, end: span.end - raw.length + raw.trimEnd().length }; };

export const timeline: Driver = {
  id: "timeline", label: "年表", words: /^timeline\b/i,
  template: "timeline\n  title 活動の歩み\n  section 準備\n    春 : 計画を立てる : 仲間を集める\n    夏 : 活動を始める\n  section 発展\n    秋 : 成果を発表する",
  read({ code, ast, model }) {
    const header = all(ast, "Header")[0], title = all(ast, "Title").at(-1);
    if (!header) return null;
    const sections = all(ast, "Section"), periods = all(ast, "Period"), events = all(ast, "Event");
    const ownEvents = (period: Ast) => events.filter((event) => event.period === periods.indexOf(period));
    const sectionOf = (period: Ast): number | undefined => model.periods.find((data: { ast: string }) => data.ast === period.id)?.section;
    const members = (section: Ast) => periods.filter((period) => sectionOf(period) === sections.indexOf(section)).flatMap((period) => [period, ...ownEvents(period)]);
    const block = (node: Ast, children: Ast[]): Span => ({ start: node.range.start, end: children.at(-1)?.range.end ?? node.range.end });
    const periodBlock = (period: Ast) => block(period, ownEvents(period));
    const sectionBlock = (section: Ast) => block(section, members(section));
    const insert = (at: number, text: string, indent: string) => put(code, { start: at, end: at }, `\n${text.split("\n").map((line) => indent + line).join("\n")}`);
    const addPeriod = (section?: Ast): Result => {
      const children = section ? members(section) : [];
      const at = section ? children.at(-1)?.range.end ?? section.range.end : undefined;
      const before = section ? periods.filter((period) => period.range.start < at!).length : periods.length;
      return { code: at === undefined ? addLineAtEnd(code, "新しい時期 : 出来事") : insert(at, "新しい時期 : 出来事", indentAt(code, section!.range.start) + "  "), select: `per:${before + 1}`, write: true };
    };
    const items: Item[] = [];
    sections.forEach((section, index) => items.push({
      id: section.id, kind: "区分", label: display(section.text), shape: "box", main: "text",
      fields: [{ id: "text", label: "名前", type: "lines", value: display(section.text), set(value) {
        const text = labelText(value);
        if (!text) return null;
        const span = trimmed(code, { start: section.range.start + /^section\s+/i.exec(textOf(code, section.range))![0].length, end: section.range.end });
        return { code: put(code, span, text) };
      } }],
      adds: [{ id: "period", label: "時期", run: () => addPeriod(section) }],
      remove: () => ({ code: cutAll(code, [section, ...members(section)].map((node) => node.range)) }),
      ...(index ? { up: () => ({ code: swap(code, sectionBlock(sections[index - 1]), sectionBlock(section)), select: `sec:${index}` }) } : {}),
      ...(index + 1 < sections.length ? { down: () => ({ code: swap(code, sectionBlock(section), sectionBlock(sections[index + 1])), select: `sec:${index + 2}` }) } : {}),
    }));
    periods.forEach((period, index) => {
      const children = ownEvents(period), section = sectionOf(period);
      const siblings = periods.filter((other) => sectionOf(other) === section), at = siblings.indexOf(period);
      const addEvent = (): Result => ({ code: put(code, { start: (children.at(-1) ?? period).range.end, end: (children.at(-1) ?? period).range.end }, " : 出来事"), select: `ev:${index + 1}.${children.length + 1}`, write: true });
      items.push({
        id: period.id, kind: "時期", label: display(period.text), shape: "box", parent: section === undefined ? undefined : sections[section]?.id, main: "text",
        fields: [{ id: "text", label: "時期", type: "lines", value: display(period.text), set(value) { const text = labelText(value); return text && !/^(timeline|title|section|accTitle|accDescr)\b/i.test(text) ? { code: put(code, trimmed(code, period.range), text) } : null; } }],
        adds: [{ id: "event", label: "出来事", run: addEvent }],
        remove: () => ({ code: cutAll(code, [period, ...children].map((node) => node.range)) }),
        ...(at ? { up: () => ({ code: swap(code, periodBlock(siblings[at - 1]), periodBlock(period)), select: siblings[at - 1].id }) } : {}),
        ...(at + 1 < siblings.length ? { down: () => ({ code: swap(code, periodBlock(period), periodBlock(siblings[at + 1])), select: siblings[at + 1].id }) } : {}),
      });
      children.forEach((event, eventIndex) => items.push({
        id: event.id, kind: "出来事", label: display(event.text), shape: "box", parent: period.id, main: "text",
        fields: [{ id: "text", label: "内容", type: "lines", value: display(event.text), set(value) { const text = labelText(value); return text ? { code: put(code, trimmed(code, { start: event.range.start + 1, end: event.range.end }), text) } : null; } }],
        adds: [{ id: "event", label: "出来事", run: addEvent }],
        remove: () => ({ code: cut(code, event.range) }),
        ...(eventIndex ? { up: () => ({ code: swap(code, children[eventIndex - 1].range, event.range), select: children[eventIndex - 1].id }) } : {}),
        ...(eventIndex + 1 < children.length ? { down: () => ({ code: swap(code, event.range, children[eventIndex + 1].range), select: children[eventIndex + 1].id }) } : {}),
      }));
    });
    const fields: Field[] = [
      { id: "title", label: "題", type: "text", value: title?.text.trim() ?? model.title ?? "", set(value) {
        if (value !== oneLine(value) || value.includes("%%")) return null;
        return { code: title ? value ? put(code, trimmed(code, { start: title.range.start + /^title\s+/i.exec(textOf(code, title.range))![0].length, end: title.range.end }), value) : cut(code, title.range) : value ? insert(header.range.end, `title ${value}`, "  ") : code };
      } },
      { id: "direction", label: "向き", type: "select", value: header.direction ?? "LR", choices: [{ value: "LR", label: "左から右" }, { value: "TD", label: "上から下" }], set: (value) => ["LR", "TD"].includes(value) ? { code: put(code, header.range, `timeline ${value}`) } : null },
    ];
    return { items, fields, adds: [
      { id: "period", label: "時期", run: () => addPeriod() },
      { id: "section", label: "区分", run: () => ({ code: addLineAtEnd(code, "section 新しい区分\n  新しい時期 : 出来事"), select: `sec:${sections.length + 1}`, write: true }) },
    ] };
  },
};
