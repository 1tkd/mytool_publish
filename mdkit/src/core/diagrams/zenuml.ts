import { addLineAtEnd, all, astName, cutAll, freeName, indentAt, oneLine, put, rename, splice, swap, walk } from "./text.ts";
import type { Add, Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

const choices = (rows: string[][]): Choice[] => rows.map(([value, label]) => ({ value, label }));
const kinds = choices([["", "四角"], ["Actor", "人"], ["Boundary", "窓口"], ["Control", "制御"], ["Entity", "情報"], ["Database", "データベース"], ["Collections", "集まり"], ["Queue", "待ち行列"], ["Cloud", "クラウド"]]);
const links = choices([["async", "通知"], ["sync", "呼び出し"], ["create", "生成"], ["return", "返信"]]);
const loops = choices([["while", "条件で繰り返す"], ["for", "回数で繰り返す"], ["forEach", "各項目で繰り返す"], ["foreach", "各項目で繰り返す"], ["loop", "繰り返し"]]);
const quote = (value: string): string => JSON.stringify(value);
const nameText = (value: string): string | null => value && value === oneLine(value) ? quote(value) : null;
const decode = (value: string): string => value.replace(/<br\s*\/?>/gi, "\n");
const labelText = (value: string): string | null => value.trim() === value && !/[{}\r]/.test(value) && !/\/\/|%%/.test(value) ? value.replace(/\n/g, "<br/>") : null;

interface Token extends Span { text: string; comment?: boolean }
function tokens(code: string, span: Span): Token[] {
  const out: Token[] = [];
  for (let at = span.start; at < span.end;) {
    if (/\s/.test(code[at])) { at++; continue; }
    const start = at;
    if (code.startsWith("//", at) || code.startsWith("%%", at)) { while (at < span.end && !/[\r\n]/.test(code[at])) at++; out.push({ start, end: at, text: code.slice(start, at), comment: true }); continue; }
    if (code[at] === '"') {
      at++;
      while (at < span.end) { if (code[at] === "\\") at += 2; else if (code[at++] === '"') { if (code[at] === '"') at++; else break; } }
    } else if (code.startsWith("-->", at)) at += 3;
    else if (code.startsWith("->", at)) at += 2;
    else if (/[\p{L}\p{N}_@$]/u.test(code[at])) { at++; while (at < span.end && /[\p{L}\p{N}_@$]/u.test(code[at])) at++; }
    else at++;
    out.push({ start, end: at, text: code.slice(start, at) });
  }
  return out;
}
const matching = (list: Token[], at: number): number => { let depth = 0; for (let i = at; i < list.length; i++) { if (list[i].text === "(") depth++; if (list[i].text === ")" && --depth === 0) return i; } return -1; };
const expression = (value: string): boolean => {
  if (value.trim() !== value || /[{}\r\n]|\/\/|%%/.test(value)) return false;
  const list = tokens(value, { start: 0, end: value.length }), stack: string[] = [];
  for (const token of list) { if (["(", "["].includes(token.text)) stack.push(token.text); if ([")", "]"].includes(token.text) && stack.pop() !== (token.text === ")" ? "(" : "[")) return false; if (token.text.startsWith('"') && !token.text.endsWith('"')) return false; }
  return !stack.length;
};
const insertAfter = (code: string, at: number, text: string): string => put(code, { start: at, end: at }, `\n${indentAt(code, at) || "  "}${text.split("\n").join("\n" + (indentAt(code, at) || "  "))}\n${indentAt(code, at)}`);
const cleanSpans = (spans: Span[]): Span[] => spans.filter((span, index) => !spans.some((other, at) => at !== index && other.start <= span.start && other.end >= span.end && (other.start !== span.start || other.end !== span.end || at < index)));
const movedPosition = (at: number, left: Span, right: Span): number => { const [a, b] = left.start < right.start ? [left, right] : [right, left], delta = b.end - b.start - (a.end - a.start); return at >= a.start && at < a.end ? b.start + delta + at - a.start : at >= b.start && at < b.end ? a.start + at - b.start : at >= a.end && at < b.start ? at + delta : at; };
const remove = (code: string, spans: Span[]): string => cleanSpans(spans).sort((a, b) => b.start - a.start).reduce((next, span) => { const comments = tokens(code, span).filter((t) => t.comment).map((t) => t.text); return comments.length ? put(next, span, `\n${indentAt(code, span.start)}${comments.join("\n" + indentAt(code, span.start))}\n${indentAt(code, span.start)}`) : cutAll(next, [span]); }, code);
interface Participant { id: string; ast: string; label: string; kind: string; annotator?: string; explicit?: boolean; groupId?: string; isStarter?: boolean }

export const zenuml: Driver = {
  id: "zenuml", label: "シーケンス図（ZenUML）", words: /^zenuml\b/, template: 'zenuml\n  title 申し込み\n  @Actor 利用者\n  受付\n  利用者->受付: 申し込む\n  受付.確認() {\n    return "受け付けました"\n  }',
  read(reading) {
    const { code, ast, model } = reading, header = all(ast, "ZenumlHeader")[0];
    if (!header || !Array.isArray(model.participants)) return null;
    const participants: Participant[] = model.participants, declarations = all(ast, "ZenumlParticipant"), messages = all(ast, "ZenumlAsync", "ZenumlSync", "ZenumlCreate", "ZenumlReturn"), used = participants.map((p) => p.id);
    const parents = new Map<string, Ast>(), items: Item[] = [];
    walk(ast, (node, chain) => { const parent = chain.at(-1); if (parent) parents.set(node.id, parent); });
    const idOf = (name: string) => participants.find((p) => p.id === name)?.ast, nameOf = (id: string) => participants.find((p) => p.ast === id)?.id;
    const messageId = (from: string, to: string, at: number, except?: Ast) => { const n = messages.filter((m) => m !== except && m.from === from && m.to === to && m.range.start < at).length; return `m:${astName(from)}>${astName(to)}${n ? `#${n + 1}` : ""}`; };
    const parentId = (node: Ast): string | undefined => { const parent = parents.get(node.id); if (!parent || parent === ast) return undefined; return parent.type === "ZenumlFragmentSection" && parents.get(parent.id)?.children?.[0] === parent ? parents.get(parent.id)!.id : parent.id; };
    const preserve = (next: string, changed: Ast[]) => {
      for (const p of participants) { const mentions = reading.symbols.filter((s) => s.name === p.id && s.kind === "participant"); if (mentions.length && mentions.every((s) => changed.some((n) => n.range.start <= s.range.start && s.range.end <= n.range.end))) next = insertAfter(next, header.range.end, `${quote(p.id)}${p.label !== p.id ? ` as ${quote(p.label)}` : ""}`); }
      return next;
    };
    const moves = (node: Ast): Pick<Item, "up" | "down"> => {
      const siblings = (parents.get(node.id)?.children ?? []).filter((n) => /^Zenuml(?:Async|Sync|Create|Return|Fragment|Divider)$/.test(n.type)), at = siblings.indexOf(node);
      const move = (other: Ast): Result => {
        const before = (n: Ast) => n !== node && movedPosition(n.range.start, node.range, other.range) < movedPosition(node.range.start, node.range, other.range), n = messages.filter((m) => m.from === node.from && m.to === node.to && before(m)).length;
        const select = messages.includes(node) ? `m:${astName(node.from)}>${astName(node.to)}${n ? `#${n + 1}` : ""}` : node.type === "ZenumlFragment" ? `f:${node.fragment}#${all(ast, "ZenumlFragment").filter((f) => f.fragment === node.fragment && before(f)).length + 1}` : node.id;
        return { code: swap(code, node.range, other.range), select };
      };
      return { ...(at > 0 ? { up: () => move(siblings[at - 1]) } : {}), ...(at >= 0 && at < siblings.length - 1 ? { down: () => move(siblings[at + 1]) } : {}) };
    };
    const appendMessage = (from: string, to: string, link: string, at = code.trimEnd().length): Result => {
      if (!nameText(from) || !nameText(to) || !links.some((l) => l.value === link)) return null;
      const text = link === "sync" ? `${quote(from)}->${quote(to)}.${quote("処理")}()` : link === "create" ? `${quote(from)}->new ${quote(to)}()` : `${quote(from)}${link === "return" ? "-->" : "->"}${quote(to)}: メッセージ`;
      return { code: insertAfter(code, at, text), select: messageId(from, to, at), ...(link === "create" ? {} : { write: true }) };
    };
    const nearby = (node: Ast, from = used[0], to = used[1] ?? from): Add[] => from && to ? links.map((link) => ({ id: link.value, label: `この後に${link.label}`, run: () => appendMessage(from, to, link.value, node.range.end) })) : [];
    const addParticipant = (kind = "", group?: Ast): Result => { const name = freeName(used, "参加者"), list = group ? tokens(code, group.range).filter((t) => !t.comment) : [], at = group ? list.find((t) => t.text === "{")?.end : header.range.end; return at === undefined ? null : { code: insertAfter(code, at, `${kind ? `@${kind} ` : ""}${quote(name)}`), select: `p:${astName(name)}`, write: true }; };
    for (const p of participants) {
      const own = declarations.filter((n) => n.name === p.id), declaration = own.at(-1), list = declaration ? tokens(code, declaration.range).filter((t) => !t.comment) : [], alias = list.findIndex((t) => t.text === "as"), annotation = list.find((t) => t.text.startsWith("@"));
      const order = declarations.filter((n) => parents.get(n.id) === (declaration && parents.get(declaration.id))), at = declaration ? order.indexOf(declaration) : -1;
      const kind = p.annotator ?? "", kindChoices = kinds.some((k) => k.value === kind) ? kinds : [{ value: kind, label: "現在の形" }, ...kinds];
      items.push({ id: p.ast, kind: "参加者", label: decode(p.label), shape: "box", parent: p.groupId, main: "label", connects: true, fields: [
        { id: "name", label: "名前", type: "text", value: p.id, set(value) { const text = nameText(value); return text && (value === p.id || !used.includes(value)) ? { code: rename(reading, ["participant"], p.id, () => text), select: `p:${astName(value)}` } : null; } },
        { id: "label", label: "表示名", type: "lines", value: decode(p.label), set(value) { if (!value || value.trim() !== value || /\r/.test(value)) return null; const text = quote(value.replace(/\n/g, "<br/>")); return { code: declaration ? alias >= 0 && list[alias + 1] ? put(code, list[alias + 1], text) : put(code, { start: declaration.range.end, end: declaration.range.end }, ` as ${text}`) : insertAfter(code, header.range.end, `${quote(p.id)} as ${text}`) }; } },
        { id: "kind", label: "形", type: "select", value: kind, choices: kindChoices, set(value) { if (!kindChoices.some((k) => k.value === value)) return null; return { code: declaration ? annotation ? put(code, annotation, value ? `@${value}` : "") : put(code, { start: declaration.range.start, end: declaration.range.start }, value ? `@${value} ` : "") : insertAfter(code, header.range.end, `${value ? `@${value} ` : ""}${quote(p.id)}`) }; } },
      ], adds: links.map((link) => ({ id: link.value, label: link.label, run: () => appendMessage(p.id, used.find((name) => name !== p.id) ?? p.id, link.value) })),
      remove: () => ({ code: remove(code, [...own.map((n) => n.range), ...messages.filter((n) => n.from === p.id || n.to === p.id).map((n) => n.range)]) }),
      ...(at > 0 ? { up: () => ({ code: swap(code, order[at - 1].range, declaration!.range) }) } : {}), ...(at >= 0 && at < order.length - 1 ? { down: () => ({ code: swap(code, declaration!.range, order[at + 1].range) }) } : {}),
      });
    }
    for (const node of messages) {
      const firstChild = (node.children ?? [])[0], limit = firstChild ? firstChild.range.start : node.range.end, list = tokens(code, { start: node.range.start, end: limit }).filter((t) => !t.comment), colon = list.find((t) => t.text === ":"), arrow = list.find((t) => t.text === "->" || t.text === "-->"), dot = list.find((t) => t.text === "."), open = list.findIndex((t) => t.text === "("), close = open >= 0 ? matching(list, open) : -1;
      const ownSymbols = reading.symbols.filter((s) => s.kind === "participant" && node.range.start <= s.range.start && s.range.end <= limit), target = ownSymbols.find((s) => s.name === node.to && (!arrow || s.range.start >= arrow.end)), sender = arrow && ownSymbols.find((s) => s.name === node.from && s.range.end <= arrow.start);
      const fields: Field[] = [];
      if (node.type === "ZenumlAsync" || node.type === "ZenumlReturn") {
        const start = colon ? colon.end : list[0]?.text === "return" ? list[0].end : undefined;
        if (start !== undefined) {
          const labelRange = { start: start + (code.slice(start, node.range.end).match(/^[ \t]*/)?.[0].length ?? 0), end: node.range.end };
          fields.push({ id: "text", label: "文字", type: "lines", value: decode(node.label ?? ""), set(value) { const text = arrow ? labelText(value) : value.trim() === value ? quote(value.replace(/\n/g, "<br/>")) : null; return text === null ? null : { code: put(code, labelRange, text) }; } });
        }
      } else {
        const methodToken = dot && list[list.indexOf(dot) + 1], simple = methodToken && (list[list.indexOf(methodToken) + 1]?.text === "(" || ["{", undefined].includes(list[list.indexOf(methodToken) + 1]?.text));
        if (node.type === "ZenumlSync" && simple) fields.push({ id: "method", label: "処理名", type: "text", value: node.method, set(value) { const text = nameText(value); return text ? { code: put(code, methodToken, text) } : null; } });
        if (open >= 0 && close >= 0) fields.push({ id: "args", label: "引数", type: "text", value: node.args ?? "", set: (value) => expression(value) ? { code: put(code, { start: list[open].end, end: list[close].start }, value) } : null });
        else if (node.type === "ZenumlCreate" || simple) {
          const token = node.type === "ZenumlCreate" ? target?.range : methodToken;
          if (token) fields.push({ id: "args", label: "引数", type: "text", value: "", set: (value) => expression(value) ? { code: put(code, { start: token.end, end: token.end }, `(${value})`) } : null });
        }
        const equal = list.findIndex((t) => t.text === "=");
        if (equal > 0 && node.assignee) {
          const token = list[equal - 1];
          fields.push({ id: "assignee", label: "結果を入れる名前", type: "text", value: node.assignee, set: (value) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(value) ? { code: put(code, token, value) } : value === node.assignee ? { code } : null });
          if (node.assigneeType && equal === 2) fields.push({ id: "assigneeType", label: "結果の型", type: "text", value: node.assigneeType, set: (value) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(value) ? { code: put(code, list[0], value) } : value === node.assigneeType ? { code } : null });
        }
      }
      const endpoints = (from: string, to: string): Result => {
        if (from === node.from && to === node.to) return { code };
        if (node.children?.length || !target || from !== node.from && !sender) return null;
        const a = nameText(from), b = nameText(to); if (!a || !b) return null;
        return { code: preserve(splice(code, [{ ...target.range, text: b }, ...(sender ? [{ ...sender.range, text: a }] : [])]), [node]), select: messageId(from, to, node.range.start, node) };
      };
      const kind = node.type === "ZenumlSync" ? "呼び出し" : node.type === "ZenumlCreate" ? "生成" : node.type === "ZenumlReturn" ? "返信" : "通知";
      const adds = nearby(node, idOf(node.from) ? node.from : used[0], node.to);
      if (["ZenumlSync", "ZenumlCreate"].includes(node.type)) adds.push({ id: "nested", label: "中に呼び出し", run: () => {
        const brace = list.find((t) => t.text === "{"), to = used.find((name) => name !== node.to) ?? node.to, at = brace?.end ?? node.range.end;
        const text = `${quote(to)}.${quote("処理")}()`;
        return { code: brace ? insertAfter(code, at, text) : put(code, { start: at, end: at }, ` {\n${indentAt(code, at)}  ${text}\n${indentAt(code, at)}}`), select: messageId(node.to, to, at), write: true };
      } });
      items.push({ id: node.id, kind, label: decode(node.method ?? node.label ?? node.to), shape: "line", parent: parentId(node), from: idOf(node.from), to: idOf(node.to), main: fields.find((f) => f.id === "text" || f.id === "method")?.id, fields, adds,
        remove: () => ({ code: remove(code, [node.range]) }), ...moves(node),
        reverse: sender && target && node.from !== node.to ? () => endpoints(node.to, node.from) : undefined,
        attach(end, id) { const name = nameOf(id); return name ? endpoints(end === "from" ? name : node.from, end === "to" ? name : node.to) : null; },
      });
    }
    for (const node of all(ast, "ZenumlFragment", "ZenumlFragmentSection", "ZenumlGroup")) {
      const section = node.type === "ZenumlFragmentSection", group = node.type === "ZenumlGroup", parent = parents.get(node.id), first = section && parent?.children?.[0] === node;
      if (first) continue;
      const list = tokens(code, { start: node.range.start, end: (section || group ? node.children?.[0] : node.children?.[0]?.children?.[0])?.range.start ?? node.range.end }).filter((t) => !t.comment), brace = list.find((t) => t.text === "{"), open = list.findIndex((t) => t.text === "("), close = open >= 0 ? matching(list, open) : -1;
      const fields: Field[] = [];
      if (group && brace) {
        const head = code.slice(list[0].end, brace.start), color = /#[\da-fA-F]+/.exec(head), labelRange = { start: list[0].end, end: brace.start };
        fields.push({ id: "label", label: "名前", type: "text", value: node.label ?? "", set(value) { const text = nameText(value); return text ? { code: put(code, labelRange, ` ${text}${color ? ` ${color[0]}` : ""} `) } : null; } });
      } else if (open >= 0 && close >= 0) fields.push({ id: "label", label: "条件", type: "text", value: node.label ?? "", set: (value) => expression(value) ? { code: put(code, { start: list[open].end, end: list[close].start }, value) } : null });
      if (!section && node.fragment === "loop") fields.push({ id: "kind", label: "繰り返し方", type: "select", value: node.children?.[0]?.kind ?? list[0].text, choices: loops, set: (value) => loops.some((loop) => loop.value === value) ? { code: put(code, list[0], value) } : null });
      const kind = group ? "参加者の囲み" : section ? node.kind === "else" ? "それ以外" : node.kind === "catch" ? "例外の処理" : node.kind === "finally" ? "最後の処理" : "別の条件" : ({ loop: "繰り返し", alt: "分岐", opt: "条件付き", par: "並行", try: "例外処理" } as Record<string, string>)[node.fragment] ?? "囲み";
      const adds: Add[] = group ? [{ id: "participant", label: "参加者", run: () => addParticipant("", node) }] : brace ? nearby({ ...node, range: { start: node.range.start, end: brace.end } }) : [];
      if (!section && !group && ["alt", "try"].includes(node.fragment) && used.length) {
        const last = node.children?.at(-1), lastKind = last?.kind;
        const addSection = (name: string, at: number): Result => ({ code: insertAfter(code, at, `${name} {\n  ${quote(used[0])}->${quote(used[1] ?? used[0])}: メッセージ\n}`), select: messageId(used[0], used[1] ?? used[0], at), write: true });
        if (last && node.fragment === "alt") {
          adds.push({ id: "elseIf", label: "別の条件", run: () => addSection("else if (別の条件)", lastKind === "else" ? last.range.start : node.range.end) });
          if (lastKind !== "else") adds.push({ id: "else", label: "それ以外", run: () => addSection("else", node.range.end) });
        }
        if (last && node.fragment === "try") {
          if (!node.children?.some((n) => n.kind === "catch")) adds.push({ id: "catch", label: "例外の処理", run: () => addSection("catch", lastKind === "finally" ? last.range.start : node.range.end) });
          if (lastKind !== "finally") adds.push({ id: "finally", label: "最後の処理", run: () => addSection("finally", node.range.end) });
        }
      }
      items.push({ id: node.id, kind, label: node.label ?? "", shape: "box", parent: group ? undefined : parentId(node), main: fields.some((f) => f.id === "label") ? "label" : undefined, fields, adds,
        remove: () => {
          if (section) {
            const comments = tokens(code, node.range).filter((t) => t.comment), previous = parent?.children?.[(parent.children ?? []).indexOf(node) - 1];
            if (!comments.length || !previous) return { code: remove(code, [node.range]) };
            // 枝の間のコメントは次の else/catch を切り離すので、残る枝の内側へ置く。
            return { code: splice(code, [{ ...node.range, text: "" }, { start: previous.range.end - 1, end: previous.range.end - 1, text: `\n${indentAt(code, node.range.start)}${comments.map((t) => t.text).join("\n" + indentAt(code, node.range.start))}\n${indentAt(code, node.range.start)}` }]) };
          }
          const sections = group ? [node] : node.children ?? [], spans: Span[] = [];
          for (const s of sections) { const list = tokens(code, s.range).filter((t) => !t.comment), brace = list.find((t) => t.text === "{"); if (!brace || list.at(-1)?.text !== "}") return null; spans.push({ start: s.range.start, end: brace.end }, list.at(-1)!); }
          return { code: splice(code, cleanSpans(spans).map((span) => ({ ...span, text: `\n${indentAt(code, span.start)}` }))) };
        }, ...(!section && !group ? moves(node) : {}),
      });
    }
    for (const node of all(ast, "ZenumlDivider")) items.push({ id: node.id, kind: "区切り", label: node.label, shape: "box", parent: parentId(node), main: "label", fields: [{ id: "label", label: "文字", type: "text", value: node.label, set(value) { return value && value === oneLine(value) && !value.includes("==") ? { code: put(code, node.range, `== ${value} ==`) } : null; } }], remove: () => ({ code: remove(code, [node.range]) }), ...moves(node) });
    const title = all(ast, "ZenumlTitle").at(-1);
    const adds: Add[] = [...kinds.map((kind) => ({ id: kind.value || "participant", label: kind.label, run: () => addParticipant(kind.value) })), { id: "group", label: "参加者の囲み", run: () => { const name = freeName(used, "参加者"); return { code: addLineAtEnd(code, `group "グループ" {\n  ${quote(name)}\n}`), select: `g:${all(ast, "ZenumlGroup").length + 1}`, write: true }; } }];
    if (used.length) {
      adds.push(...links.map((link) => ({ id: link.value, label: link.label, run: () => appendMessage(used[0], used[1] ?? used[0], link.value) })));
      for (const [value, label] of [["while", "繰り返し"], ["if", "分岐"], ["opt", "条件付き"], ["par", "並行"], ["try", "例外処理"]]) adds.push({ id: value, label, run: () => {
        const text = `${quote(used[0])}->${quote(used[1] ?? used[0])}: メッセージ`, fragment = value === "while" ? "loop" : value === "if" ? "alt" : value;
        return { code: addLineAtEnd(code, `${value}${["while", "if"].includes(value) ? "(条件)" : ""} {\n  ${text}\n}${value === "try" ? ` catch {\n  ${text}\n} finally {\n  ${text}\n}` : ""}`), select: `f:${fragment}#${all(ast, "ZenumlFragment").filter((n) => n.fragment === fragment).length + 1}`, ...(["while", "if"].includes(value) ? { write: true } : {}) };
      } });
    }
    return { items, adds, links, connect(from, to, link) { const a = nameOf(from), b = nameOf(to); return a && b ? appendMessage(a, b, link) : null; }, fields: [{ id: "title", label: "題", type: "text", value: model.title ?? "", set(value) { if (value !== oneLine(value)) return null; return { code: title ? value ? put(code, title.range, `title ${value}`) : remove(code, [title.range]) : value ? insertAfter(code, header.range.end, `title ${value}`) : code }; } }] };
  },
};
