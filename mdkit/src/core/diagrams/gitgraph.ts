import { addLineAfter, addLineAtEnd, all, astName, cut, freeName, put, rename, splice, swap, textOf } from "./text.ts";
import type { Add, Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

interface Value { value: string; range: Span }
interface Command extends Ast { name?: Value; branch?: Value; commitId?: Value; parent?: Value; tags?: Value[]; message?: Value; commitType?: string; order?: number }
interface Commit { id: string; branch: string; parents: string[]; type: string; astId: string }
const directions: Choice[] = [["LR", "左から右"], ["TB", "上から下"], ["BT", "下から上"]].map(([value, label]) => ({ value, label }));
const types: Choice[] = [["NORMAL", "通常"], ["REVERSE", "取り消し"], ["HIGHLIGHT", "強調"]].map(([value, label]) => ({ value, label }));
const string = (value: string) => /[\r\n\u0000-\u001f]/.test(value) ? null : JSON.stringify(value);

export const gitgraph: Driver = {
  id: "gitgraph", label: "Git グラフ", words: /^gitGraph\b/, template: 'gitGraph LR:\n  commit id:"開始"\n  branch "作業"\n  commit id:"変更"\n  checkout main\n  merge "作業" id:"統合" tag:"初版"',
  read(reading) {
    const { code, ast, model } = reading;
    const header = all(ast, "Header")[0], title = all(ast, "Title").at(-1);
    if (!header) return null;
    const commands: Command[] = all(ast, "Commit", "Branch", "Checkout", "Merge", "CherryPick");
    const data: Commit[] = model.commits;
    const branches: string[] = model.branches.map((branch: { name: string }) => branch.name);
    const own = (node: Command) => data.find((commit) => commit.astId === node.id);
    const idOf = (node: Command, list = commands): string => {
      const before = list.slice(0, list.indexOf(node));
      if (node.type === "Branch") return `b:${astName(node.name!.value)}`;
      if (node.type === "Commit") {
        const given = node.commitId?.value;
        const n = before.filter((other) => other.type === "Commit" && (given ? other.commitId?.value === given : !other.commitId?.value)).length;
        return given ? `c:${astName(given)}${n ? `@${n + 1}` : ""}` : `c#${n + 1}`;
      }
      const prefix = node.type === "Checkout" ? "co" : node.type === "Merge" ? "m" : "cp", name = node.type === "CherryPick" ? node.commitId?.value ?? "" : node.branch!.value;
      const n = before.filter((other) => other.type === node.type && (node.type === "CherryPick" ? other.commitId?.value : other.branch?.value) === name).length;
      return `${prefix}:${astName(name)}#${n + 1}`;
    };
    // 入れ替えや削除は、後続の切り替え・統合・取り込みまで通る場合だけ行う。
    const simulate = (list: Command[]) => {
      const commits = new Map<string, Commit>(), heads = new Map<string, string | undefined>([[model.mainBranch, undefined]]);
      let current: string = model.mainBranch;
      const states: { current: string; heads: Map<string, string | undefined>; commits: Map<string, Commit> }[] = [];
      for (const node of list) {
        states.push({ current, heads: new Map(heads), commits: new Map(commits) });
        if (node.type === "Branch") { const name = node.name!.value; if (heads.has(name)) return null; heads.set(name, heads.get(current)); current = name; continue; }
        if (node.type === "Checkout") { if (!heads.has(node.branch!.value)) return null; current = node.branch!.value; continue; }
        const head = heads.get(current), previous = head ? commits.get(head) : undefined;
        let parents = head ? [head] : [], type = node.type;
        if (node.type === "Merge") {
          const branch = node.branch!.value, otherId = heads.get(branch), other = otherId ? commits.get(otherId) : undefined;
          if (!previous || !other || current === branch || previous.branch === branch || head === otherId || node.commitId?.value && commits.has(node.commitId.value)) return null;
          parents = [head!, otherId!];
        }
        if (node.type === "CherryPick") {
          const source = commits.get(node.commitId?.value ?? ""), parent = node.parent?.value;
          if (!previous || !source || source.branch === current || parent && !source.parents.includes(parent) || source.type === "Merge" && !parent) return null;
          parents = [head!, source.id];
        }
        const id = (node.type !== "CherryPick" && node.commitId?.value) || own(node)?.id || `new:${node.id}`;
        commits.set(id, { id, branch: current, parents, type, astId: node.id }); heads.set(current, id);
      }
      states.push({ current, heads: new Map(heads), commits: new Map(commits) });
      return states;
    };
    const states = simulate(commands);
    const creates = (node: Command) => ["Commit", "Merge", "CherryPick"].includes(node.type);
    const derivedRefs = reading.symbols.some((symbol) => symbol.kind === "commit" && symbol.role === "ref" && data.some((commit) => commit.id === symbol.name && !commands.find((node) => node.id === commit.astId)?.commitId?.value));
    const change = (node: Command, patch: Partial<Command>, nextCode: string): Result => {
      const next = { ...node, ...patch }, list = commands.map((other) => other === node ? next : other);
      return simulate(list) ? { code: nextCode, select: idOf(next, list) } : null;
    };
    const option = (node: Command, key: string, value: string): string => {
      const raw = textOf(code, node.range), tokens = [...raw.matchAll(/(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\b(type|order)\s*:\s*([A-Z]+|\d+)/g)].filter((match) => match[1] === key);
      const token = tokens.at(-1);
      return token ? put(code, { start: node.range.start + token.index! + token[0].lastIndexOf(token[2]), end: node.range.start + token.index! + token[0].length }, value) : put(code, { start: node.range.end, end: node.range.end }, ` ${key}:${value}`);
    };
    const valueOption = (node: Command, key: string, old: Value | undefined, value: string): string | null => {
      const text = string(value);
      return text === null ? null : old ? put(code, old.range, text) : put(code, { start: node.range.end, end: node.range.end }, ` ${key}:${text}`);
    };
    const usedIds = commands.filter((node) => node.type === "Commit" || node.type === "Merge").map((node) => node.commitId?.value ?? "");
    const append = (type: string, text: string, patch: Partial<Command> = {}): Result => {
      const node: Command = { id: "new", type, range: { start: code.length, end: code.length }, ...patch }, list = [...commands, node];
      return simulate(list) ? { code: addLineAtEnd(code, text), select: idOf(node, list), ...(type === "Commit" || type === "Branch" ? { write: true } : {}) } : null;
    };
    const addCommit = () => { const value = freeName(usedIds, "変更"); return append("Commit", `commit id:${string(value)}`, { commitId: { value, range: header.range } }); };
    const addBranch = () => { const value = freeName(branches, "作業"); return append("Branch", `branch ${string(value)}`, { name: { value, range: header.range } }); };
    const adds: Add[] = [{ id: "commit", label: "コミット", run: addCommit }, { id: "branch", label: "ブランチ", run: addBranch }];
    const last = states?.at(-1);
    if (last) {
      for (const branch of branches) {
        adds.push({ id: `checkout:${branch}`, label: `${branch}に切り替え`, run: () => append("Checkout", `checkout ${string(branch)}`, { branch: { value: branch, range: header.range } }) });
        if (branch !== last.current) adds.push({ id: `merge:${branch}`, label: `${branch}を統合`, run: () => append("Merge", `merge ${string(branch)}`, { branch: { value: branch, range: header.range } }) });
      }
      for (const commit of data) if (commit.branch !== last.current) {
        const source = commands.find((node) => node.id === commit.astId);
        if (!source) continue;
        const parent = source.type === "Merge" ? commit.parents[0] : undefined;
        adds.push({ id: `pick:${commit.astId}`, label: `${commit.id}を取り込む`, run: () => append("CherryPick", `cherry-pick id:${string(commit.id)}${parent ? ` parent:${string(parent)}` : ""}`, { commitId: { value: commit.id, range: header.range }, ...(parent ? { parent: { value: parent, range: header.range } } : {}) }) });
      }
    }
    const items: Item[] = commands.map((node, index) => {
      const fields: Field[] = [], commit = own(node);
      if (node.type === "Branch") {
        fields.push({ id: "name", label: "名前", type: "text", value: node.name!.value, set(value) {
          const text = string(value), old = node.name!.value;
          return !value || text === null || branches.includes(value) && value !== old ? null : { code: rename(reading, ["branch"], old, () => text), select: `b:${astName(value)}` };
        } }, { id: "order", label: "表示順", type: "number", min: 0, step: 1, value: String(node.order ?? 0), set: (value) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? { code: option(node, "order", value) } : null });
      }
      if (node.type === "Commit" || node.type === "Merge") {
        fields.push({ id: "id", label: "名前", type: "text", value: node.commitId?.value ?? "", set(value) {
          const text = string(value), old = node.commitId?.value, original = old || commit?.id;
          if (!value || text === null || value !== original && (usedIds.includes(value) || data.some((other) => other.id === value))) return null;
          let next = original ? rename(reading, ["commit"], original, () => text) : code;
          if (!old) next = put(next, node.commitId?.range ?? { start: node.range.end, end: node.range.end }, node.commitId ? text : ` id:${text}`);
          const n = old ? commands.slice(0, index).filter((other) => other.type === "Commit" && other.commitId?.value === old).length : 0;
          return { code: next, select: node.type === "Commit" ? `c:${astName(value)}${n ? `@${n + 1}` : ""}` : node.id };
        } }, { id: "type", label: "種類", type: "select", choices: types, value: node.commitType ?? "NORMAL", set: (value) => types.some((choice) => choice.value === value) ? { code: option(node, "type", value) } : null });
      }
      if (node.type === "Commit") fields.push({ id: "message", label: "説明", type: "text", value: node.message?.value ?? "", set(value) { const next = valueOption(node, "msg", node.message, value); return next === null ? null : { code: next }; } });
      if (node.type === "Commit" || node.type === "Merge" || node.type === "CherryPick") {
        const tags = node.tags ?? [];
        for (let at = 0; at < Math.max(1, tags.length); at++) fields.push({ id: at ? `tag${at + 1}` : "tag", label: at ? `タグ ${at + 1}` : "タグ", type: "text", value: tags[at]?.value ?? "", set(value) { const next = valueOption(node, "tag", tags[at], value); return next === null ? null : { code: next }; } });
      }
      if (node.type === "Checkout" || node.type === "Merge") fields.unshift({ id: "branch", label: node.type === "Merge" ? "取り込むブランチ" : "切り替え先", type: "select", choices: branches.map((value) => ({ value, label: value })), value: node.branch!.value, set(value) {
        return !branches.includes(value) ? null : change(node, { branch: { ...node.branch!, value } }, put(code, node.branch!.range, string(value)!));
      } });
      if (node.type === "CherryPick") {
        const before = states?.[index];
        const choices = data.filter((other) => before?.commits.has(other.id) && other.branch !== before.current).map((other) => ({ value: other.id, label: other.id }));
        fields.unshift({ id: "source", label: "取り込むコミット", type: "select", choices, value: node.commitId!.value, set(value) {
          const source = before?.commits.get(value);
          if (!source || !choices.some((choice) => choice.value === value)) return null;
          const parent = source.type === "Merge" ? source.parents.includes(node.parent?.value ?? "") ? node.parent!.value : source.parents[0] : source.parents.includes(node.parent?.value ?? "") ? node.parent!.value : "";
          const changes = [{ ...node.commitId!.range, text: string(value)! }];
          const patch: Partial<Command> = { commitId: { ...node.commitId!, value } };
          if (parent || node.parent) {
            patch.parent = { value: parent, range: node.parent?.range ?? node.range };
            changes.push(node.parent ? { ...node.parent.range, text: string(parent)! } : { start: node.range.end, end: node.range.end, text: ` parent:${string(parent)}` });
          }
          return change(node, patch, splice(code, changes));
        } });
        const source = before?.commits.get(node.commitId!.value);
        const parents = [{ value: "", label: "指定なし" }, ...(source?.parents ?? []).map((value) => ({ value, label: value }))];
        fields.push({ id: "parent", label: "元の親", type: "select", choices: parents, value: node.parent?.value ?? "", set(value) {
          if (!parents.some((choice) => choice.value === value)) return null;
          const next = valueOption(node, "parent", node.parent, value);
          return next === null ? null : change(node, { parent: { value, range: node.parent?.range ?? node.range } }, next);
        } });
      }
      const move = (offset: number): Result => {
        const list = [...commands], other = list[index + offset];
        if (derivedRefs && creates(node) && creates(other) || textOf(code, node.range) === textOf(code, other.range)) return null;
        [list[index], list[index + offset]] = [other, node];
        return simulate(list) ? { code: swap(code, node.range, other.range), select: idOf(node, list) } : null;
      };
      const hidden = node.type === "Checkout" || node.type === "Branch" && /showBranches\s*["']?\s*:\s*false/.test(code) || ["Commit", "Merge", "CherryPick"].includes(node.type) && !commit;
      return { id: node.id, ...(hidden ? { marks: [] } : {}), kind: ({ Commit: "コミット", Branch: "ブランチ", Checkout: "切り替え", Merge: "マージ", CherryPick: "取り込み" })[node.type] ?? "操作", label: node.type === "Branch" ? node.name!.value : node.type === "Checkout" || node.type === "Merge" ? node.branch!.value : node.commitId?.value || "コミット", shape: "box", main: node.type === "Branch" ? "name" : node.type === "Checkout" ? "branch" : node.type === "CherryPick" ? "source" : "id", fields,
        adds: node.type === "Branch" ? [{ id: "checkout", label: "ここに切り替え", run: () => append("Checkout", `checkout ${string(node.name!.value)}`, { branch: node.name }) }] : undefined,
        remove: () => !(derivedRefs && creates(node)) && simulate(commands.filter((other) => other !== node)) ? { code: cut(code, node.range) } : null,
        ...(index ? { up: () => move(-1) } : {}), ...(index + 1 < commands.length ? { down: () => move(1) } : {}),
      };
    });
    return { items, adds, fields: [{ id: "direction", label: "向き", type: "select", choices: directions, value: model.direction, set(value) {
      const found = /^gitGraph(?:[ \t]+(?:LR|TB|BT)[ \t]*:|[ \t]*:)?/.exec(textOf(code, header.range));
      return found && directions.some((choice) => choice.value === value) ? { code: put(code, { start: header.range.start, end: header.range.start + found[0].length }, `gitGraph ${value}:`) } : null;
    } }, { id: "title", label: "題", type: "text", value: model.title ?? "", set(value) {
      const text = string(value);
      return text === null || value.includes("%%") || value !== value.trim().replace(/\s+/g, " ") ? null : { code: title ? put(code, title.range, `title ${value}`) : addLineAfter(code, header.range.end, `title ${value}`, "  ") };
    } }] };
  },
};
