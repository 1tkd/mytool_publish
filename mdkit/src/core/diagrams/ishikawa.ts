import { all, cutAll, indentAt, lineEnd, lineStart, put, splice, textOf } from "./text.ts";
import type { Driver, Item, Result, Span } from "./types.ts";

interface Cause { ast: string; causes: Cause[] }

export const ishikawa: Driver = {
  id: "ishikawa", label: "特性要因図", words: /^ishikawa(?:-beta)?\b/, template: "ishikawa\n  発送の遅れ\n  人\n    担当が不在\n  手順\n    確認が多い\n  道具\n    機械の故障",
  read({ code, ast, model }) {
    const nodes = all(ast, "Effect", "Cause"), effect = nodes.find((node) => node.type === "Effect");
    if (!effect) return null;
    const parents = new Map<string, string>(), children = new Map<string, string[]>();
    const visit = (causes: Cause[], parent: string) => { children.set(parent, causes.map((cause) => cause.ast)); for (const cause of causes) { parents.set(cause.ast, parent); visit(cause.causes, cause.ast); } };
    visit(model.causes, effect.id);
    const parentKey = (id: string) => { const node = nodes.find((candidate) => candidate.id === id)!; return JSON.stringify([node.text, nodes.slice(0, nodes.indexOf(node)).filter((other) => other.text === node.text).length]); };
    const own = (id: string) => nodes.find((node) => node.id === id)!;
    const descendants = (id: string): string[] => [id, ...(children.get(id) ?? []).flatMap(descendants)];
    const block = (id: string): Span => ({ start: lineStart(code, own(id).range.start), end: lineEnd(code, own(descendants(id).at(-1)!).range.end) });
    const rebased = (id: string, indent: string): string => {
      const span = block(id), delta = indent.length - indentAt(code, own(id).range.start).length;
      return splice(textOf(code, span), descendants(id).map((other) => ({ start: lineStart(code, own(other).range.start) - span.start, end: own(other).range.start - span.start, text: " ".repeat(Math.max(0, indentAt(code, own(other).range.start).length + delta)) })));
    };
    const nextId = (parent: string, nth: number) => parent === effect.id ? `cause:${nth}` : `${parent}.${nth}`;
    const identities = (sequence: string[], changed = "", parent = ""): Map<string, string> => {
      const result = new Map([[effect.id, effect.id]]), counts = new Map<string, number>();
      for (const id of sequence) {
        if (id === effect.id) continue;
        const up = id === changed ? parent : parents.get(id)!, count = (counts.get(up) ?? 0) + 1;
        counts.set(up, count); result.set(id, nextId(result.get(up)!, count));
      }
      return result;
    };
    const add = (parent: string, after?: string): Result => {
      const siblings = children.get(parent) ?? [], last = after ?? siblings.at(-1), at = last ? block(last).end : lineEnd(code, own(parent).range.end);
      const indent = last ? indentAt(code, own(last).range.start) : parent === effect.id ? indentAt(code, effect.range.start) : " ".repeat(Math.max(own(parent).indent, own(model.causes[0]?.ast ?? effect.id).indent) + 2);
      return { code: put(code, { start: at, end: at }, `\n${indent}要因`), select: nextId(parent, after === undefined ? siblings.length + 1 : siblings.indexOf(after) + 2), write: true };
    };
    const items = nodes.map((node): Item => {
      const parent = parents.get(node.id), branch = descendants(node.id), siblings = parent ? children.get(parent)! : [effect.id], position = siblings.indexOf(node.id);
      const reorder = (other: string): Result => {
        const sequence = nodes.map((entry) => entry.id), otherBranch = descendants(other), first = Math.min(sequence.indexOf(node.id), sequence.indexOf(other));
        sequence.splice(first, branch.length + otherBranch.length, ...(block(node.id).start < block(other).start ? [...otherBranch, ...branch] : [...branch, ...otherBranch]));
        const firstIndent = indentAt(code, own(model.causes[0]?.ast ?? effect.id).range.start);
        return { code: splice(code, [{ ...block(node.id), text: rebased(other, parent === effect.id ? firstIndent : indentAt(code, node.range.start)) }, { ...block(other), text: rebased(node.id, parent === effect.id ? firstIndent : indentAt(code, own(other).range.start)) }]), select: identities(sequence).get(node.id) };
      };
      const reparent = (value: string): Result => {
        if (value === parentKey(parent!)) return { code };
        const target = nodes.find((other) => parentKey(other.id) === value && !branch.includes(other.id));
        if (!target) return null;
        // 最初の要因が基準の字下げなので、その枝を深くすると残りの枝の意味まで変わる。
        const baseline = model.causes[0]?.ast;
        if (node.id === baseline && target.id !== effect.id) {
          const remaining = model.causes[1];
          if (remaining && own(remaining.ast).indent !== node.indent) return null;
        }
        const span = block(node.id), at = lineEnd(code, target.range.end);
        const firstChild = children.get(target.id)?.[0];
        const indent = target.id === effect.id ? indentAt(code, own(model.causes[0]?.ast ?? effect.id).range.start) : firstChild ? indentAt(code, own(firstChild).range.start) : " ".repeat(Math.max(target.indent, own(model.causes[0]?.ast ?? effect.id).indent) + 2);
        const sequence = nodes.map((entry) => entry.id).filter((id) => !branch.includes(id));
        sequence.splice(sequence.indexOf(target.id) + 1, 0, ...branch);
        return { code: splice(code, [{ start: span.start, end: span.end < code.length ? span.end + 1 : span.end, text: "" }, { start: at, end: at, text: `\n${rebased(node.id, indent)}` }]), select: identities(sequence, node.id, target.id).get(node.id) };
      };
      return { id: node.id, kind: parent ? "要因" : "結果", label: node.text, shape: "box", parent, main: "text",
        fields: [{ id: "text", label: "文字", type: "text", value: node.text, set(value) { return value && value.trim() === value && !/[\r\n\u2028\u2029]|^ishikawa|^%%|#[\w]+;/.test(value) ? { code: put(code, node.range, value) } : null; } }, ...(parent ? [{ id: "parent", label: "親", type: "select" as const, value: parentKey(parent), choices: nodes.flatMap((other, at) => branch.includes(other.id) ? [] : [{ value: parentKey(other.id), label: `${other.text}${nodes.some((duplicate) => duplicate !== other && duplicate.text === other.text) ? `（${nodes.slice(0, at).filter((duplicate) => duplicate.text === other.text).length + 1}）` : ""}` }]), set: reparent }] : [])],
        adds: [{ id: "child", label: "子の項目", run: () => add(node.id) }, ...(parent ? [{ id: "sibling", label: "隣の項目", run: () => add(parent, node.id) }] : [])],
        ...(parent ? { remove: () => ({ code: cutAll(code, branch.map((id) => own(id).range)) }) } : {}),
        ...(position > 0 ? { up: () => reorder(siblings[position - 1]) } : {}), ...(position < siblings.length - 1 ? { down: () => reorder(siblings[position + 1]) } : {}),
      };
    });
    const preamble = code.slice(0, ast.range.start), title = /^title:[^\r\n]*$/m.exec(preamble);
    return { items, fields: [{ id: "title", label: "題", type: "text", value: model.title ?? "", set(value) {
      if (/[\r\n]/.test(value)) return null;
      if (value === (model.title ?? "")) return { code };
      if (title) {
        const next = preamble.slice(title.index + title[0].length).replace(/^\r?\n/, "");
        if (/^[ \t]+\S/.test(next)) return null;
        return { code: put(code, { start: title.index, end: title.index + title[0].length }, `title: ${JSON.stringify(value)}`) };
      }
      if (!value) return { code };
      const at = preamble.indexOf("\n") + 1;
      return { code: /^---\r?\n/.test(preamble) ? put(code, { start: at, end: at }, `title: ${JSON.stringify(value)}\n`) : `---\ntitle: ${JSON.stringify(value)}\n---\n${code}` };
    } }], adds: [{ id: "cause", label: "要因", run: () => add(effect.id) }] };
  },
};
