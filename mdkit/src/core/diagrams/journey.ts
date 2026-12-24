import { addLineAtEnd, all, astName, cutAll, freeName, indentAt, oneLine, put, rename, splice, swap, textOf } from "./text.ts";
import type { Ast, Choice, Driver, Item, Result, Span } from "./types.ts";

const plain = (value: string) => !!value && value === oneLine(value) && !/[\r\n:;]/.test(value) && !value.includes("%%");
const trimmed = (code: string, span: Span): Span => { const raw = textOf(code, span); return { start: span.start + raw.length - raw.trimStart().length, end: span.end - raw.length + raw.trimEnd().length }; };

export const journey: Driver = {
  id: "journey", label: "ユーザージャーニー", words: /^journey\b/i,
  template: "journey\n  title 買い物の体験\n  section 来店\n    商品を探す: 3: 利用者\n    説明を聞く: 5: 利用者, 店員\n  section 購入\n    会計する: 4: 利用者, 店員",
  read(reading) {
    const { code, ast, model } = reading;
    const header = all(ast, "Header")[0], title = all(ast, "Title").at(-1);
    if (!header) return null;
    const sections = all(ast, "Section"), tasks = all(ast, "Task"), actors = all(ast, "Actor");
    const names: string[] = model.actors.filter((name: string) => name !== "");
    const dataOf = (task: Ast): { sectionIndex?: number } | undefined => model.tasks.find((data: { ast: string }) => data.ast === task.id);
    const members = (section: Ast) => tasks.filter((task) => dataOf(task)?.sectionIndex === sections.indexOf(section));
    const block = (section: Ast): Span => ({ start: section.range.start, end: members(section).at(-1)?.range.end ?? section.range.end });
    const moveSection = (section: Ast, other: Ast): Result => {
      const order = sections.map((node) => node === section ? other : node === other ? section : node);
      const before = order.slice(0, order.indexOf(section)).filter((node) => node.name === section.name).length;
      return { code: swap(code, block(section), block(other)), select: `s:${astName(section.name)}${before ? `@${before + 1}` : ""}` };
    };
    const insert = (at: number, text: string, indent: string) => put(code, { start: at, end: at }, `\n${text.split("\n").map((line) => indent + line).join("\n")}`);
    const actorRange = (task: Ast): Span | undefined => {
      const raw = textOf(code, task.range), first = raw.indexOf(":"), second = raw.indexOf(":", first + 1);
      return second < 0 ? undefined : { start: task.range.start + second + 1, end: task.range.end };
    };
    const writePeople = (task: Ast, people: string[]): { start: number; end: number; text: string } => {
      const range = actorRange(task);
      return range ? { ...range, text: people.length ? ` ${people.join(", ")}` : "" } : { start: task.range.end, end: task.range.end, text: people.length ? `: ${people.join(", ")}` : "" };
    };
    const addTask = (section?: Ast): Result => {
      const at = section ? members(section).at(-1)?.range.end ?? section.range.end : undefined;
      const line = `新しい行動: 3: ${names[0] ?? "利用者"}`;
      return { code: at === undefined ? addLineAtEnd(code, line) : insert(at, line, indentAt(code, section!.range.start) + "  "), select: `t:${at === undefined ? tasks.length + 1 : tasks.filter((task) => task.range.start < at).length + 1}`, write: true };
    };
    const addActor = (task = tasks[0]): Result => {
      const name = freeName(names, "参加者");
      return task ? { code: splice(code, [writePeople(task, [...task.people.filter(Boolean), name])]), select: `a:${astName(name)}`, write: true } : { code: addLineAtEnd(code, `新しい行動: 3: ${name}`), select: `a:${astName(name)}`, write: true };
    };
    const items: Item[] = [];
    sections.forEach((section, index) => items.push({
      id: section.id, kind: "区分", label: section.name.trim(), shape: "box", main: "name",
      fields: [{ id: "name", label: "名前", type: "text", value: section.name.trim(), set(value) {
        if (!plain(value)) return null;
        const name = section.name.slice(0, section.name.length - section.name.trimStart().length) + value + section.name.slice(section.name.trimEnd().length);
        const previous = sections.slice(0, index).filter((other) => other.name === name).length;
        return { code: put(code, trimmed(code, { start: section.range.start + /^section\s+/i.exec(textOf(code, section.range))![0].length, end: section.range.end }), value), select: `s:${astName(name)}${previous ? `@${previous + 1}` : ""}` };
      } }],
      adds: [{ id: "task", label: "行動", run: () => addTask(section) }],
      remove: () => ({ code: cutAll(code, [section, ...members(section)].map((node) => node.range)) }),
      ...(index ? { up: () => moveSection(section, sections[index - 1]) } : {}),
      ...(index + 1 < sections.length ? { down: () => moveSection(section, sections[index + 1]) } : {}),
    }));
    tasks.forEach((task) => {
      const raw = textOf(code, task.range), colon = raw.indexOf(":"), next = raw.indexOf(":", colon + 1);
      if (colon < 0) return;
      const nameRange = trimmed(code, { start: task.range.start, end: task.range.start + colon });
      const scoreRange = trimmed(code, { start: task.range.start + colon + 1, end: next < 0 ? task.range.end : task.range.start + next });
      const section = dataOf(task)?.sectionIndex, siblings = tasks.filter((other) => dataOf(other)?.sectionIndex === section), index = siblings.indexOf(task);
      items.push({
        id: task.id, kind: "行動", label: task.name.trim(), shape: "box", parent: section === undefined ? undefined : sections[section]?.id, main: "name",
        fields: [
          { id: "name", label: "行動", type: "text", value: task.name.trim(), set: (value) => plain(value) && !/^(journey|section|title|accTitle|accDescr)\b/i.test(value) ? { code: put(code, nameRange, value) } : null },
          { id: "score", label: "満足度", type: "number", min: 0, max: 5, step: 1, value: String(task.score), set: (value) => /^\d$/.test(value) && Number(value) <= 5 ? { code: put(code, scoreRange, value) } : null },
        ],
        adds: [{ id: "actor", label: "参加者", run: () => addActor(task) }],
        remove: () => ({ code: cutAll(code, [task.range]) }),
        ...(index ? { up: () => ({ code: swap(code, siblings[index - 1].range, task.range), select: siblings[index - 1].id }) } : {}),
        ...(index + 1 < siblings.length ? { down: () => ({ code: swap(code, task.range, siblings[index + 1].range), select: siblings[index + 1].id }) } : {}),
      });
    });
    for (const name of names) {
      const first = actors.find((actor) => actor.name === name);
      if (!first) continue;
      const participating = tasks.filter((task) => task.people.includes(name));
      const valueOf = (chosen: Ast[]) => tasks.filter((task) => chosen.includes(task)).map((task) => task.id).join(",");
      const value = valueOf(participating), choices: Choice[] = [];
      const choice = (chosen: Ast[]) => { const value = valueOf(chosen); if (value && !choices.some((other) => other.value === value)) choices.push({ value, label: tasks.filter((task) => chosen.includes(task)).map((task) => task.name.trim()).join("、") }); };
      choice(participating);
      for (const task of tasks) { choice([task]); choice(participating.includes(task) ? participating.filter((other) => other !== task) : [...participating, task]); }
      choice(tasks);
      items.push({
        id: first.id, kind: "参加者", label: name, shape: "box", main: "name",
        fields: [
          { id: "name", label: "名前", type: "text", value: name, set(value) {
            if (!plain(value) || value.includes(",") || value !== name && names.includes(value)) return null;
            return { code: rename(reading, ["actor"], name, () => value), select: `a:${astName(value)}` };
          } },
          { id: "tasks", label: "参加する行動", type: "select", value, choices, set(value) {
            if (!choices.some((choice) => choice.value === value)) return null;
            const chosen = value.split(",");
            return { code: splice(code, tasks.filter((task) => task.people.includes(name) !== chosen.includes(task.id)).map((task) => writePeople(task, chosen.includes(task.id) ? [...task.people.filter(Boolean), name] : task.people.filter((person: string) => person && person !== name)))), select: `a:${astName(name)}` };
          } },
        ],
        remove: () => ({ code: splice(code, participating.map((task) => writePeople(task, task.people.filter((person: string) => person && person !== name)))) }),
      });
    }
    return { items, fields: [{ id: "title", label: "題", type: "text", value: title?.text.trim() ?? model.title ?? "", set(value) {
      if (value !== oneLine(value) || /[;\r\n]/.test(value) || value.includes("%%")) return null;
      return { code: title ? value ? put(code, trimmed(code, { start: title.range.start + /^title\s+/i.exec(textOf(code, title.range))![0].length, end: title.range.end }), value) : cutAll(code, [title.range]) : value ? insert(header.range.end, `title ${value}`, "  ") : code };
    } }], adds: [
      { id: "task", label: "行動", run: () => addTask() },
      { id: "actor", label: "参加者", run: () => addActor() },
      { id: "section", label: "区分", run: () => { const name = freeName(sections.map((section) => section.name), "新しい区分"); return { code: addLineAtEnd(code, `section ${name}\n  新しい行動: 3: ${names[0] ?? "利用者"}`), select: `s:${astName(name)}`, write: true }; } },
    ] };
  },
};
