import { addLineAtEnd, all, astName, cutAll, freeName, indentAt, oneLine, put, rename, splice, swap, textOf, walk } from "./text.ts";
import type { Add, Ast, Choice, Driver, Field, Item, Result, Span } from "./types.ts";

const choices = (rows: string[][]): Choice[] => rows.map(([value, label]) => ({ value, label }));
const kinds = choices([["participant", "四角"], ["actor", "人"], ["boundary", "窓口"], ["control", "制御"], ["entity", "情報"], ["database", "データベース"], ["collections", "集まり"], ["queue", "待ち行列"]]);
const links = choices([["->>", "矢印"], ["-->>", "破線の矢印"], ["->", "実線"], ["-->", "破線"], ["<<->>", "両向きの矢印"], ["<<-->>", "破線の両矢印"], ["-x", "先が×"], ["--x", "破線で先が×"], ["-)", "非同期"], ["--)", "破線の非同期"], ["-|\\", "上半分の矢印"], ["--|\\", "破線の上半分"], ["-|/", "下半分の矢印"], ["--|/", "破線の下半分"], ["/|-", "逆向きの上半分"], ["/|--", "破線で逆の上半分"], ["\\|-", "逆向きの下半分"], ["\\|--", "破線で逆の下半分"], ["-\\\\", "上半分の開いた矢印"], ["--\\\\", "破線で上半分が開く"], ["-//", "下半分の開いた矢印"], ["--//", "破線で下半分が開く"], ["//-", "逆向きで上半分が開く"], ["//--", "破線で逆の上半分が開く"], ["\\\\-", "逆向きで下半分が開く"], ["\\\\--", "破線で逆の下半分が開く"]]);
const fragments = choices([["loop", "繰り返し"], ["alt", "分岐"], ["opt", "条件付き"], ["par", "並行"], ["par_over", "重なる並行"], ["critical", "排他処理"], ["break", "中断"]]);
const entities: Record<string, string> = { quot: '"', apos: "'", amp: "&", lt: "<", gt: ">", nbsp: " ", infin: "∞" };
const decode = (value: string): string => value.replace(/<br\s*\/?>/gi, "\n").replace(/&?#(\d+);|&?(quot|apos|amp|lt|gt|nbsp|infin);/g, (whole, number: string, name: string) => number && Number(number) <= 0x10ffff ? String.fromCodePoint(Number(number)) : entities[name] ?? whole);
const encode = (value: string): string | null => value.trim() !== value || /\r/.test(value) ? null : value.replace(/[&#;%<>"()\n]/g, (char) => char === "\n" ? "<br/>" : `#${char.codePointAt(0)};`);
const nameText = (value: string): string | null => {
  if (!value || value !== oneLine(value)) return null;
  let text = value.replace(/[^\p{L}\p{N}_.]/gu, (char) => `#${char.codePointAt(0)};`);
  if (/^(participant|actor|create|destroy|box|end|loop|alt|else|opt|par|par_over|and|critical|option|break|rect|note|activate|deactivate|autonumber|title|accTitle|accDescr|link|links|properties|details)(?:\W|$)/i.test(text)) text = `#${text.codePointAt(0)};${text.slice(1)}`;
  return text;
};
const parsedName = (text: string): string => text.replace(/#(\d+);/g, "&#$1;");
const arrowParts = (raw: string) => { const left = raw.startsWith("()"), body = left ? raw.slice(2) : raw, arrow = [...links].sort((a, b) => b.value.length - a.value.length).find((link) => body.startsWith(link.value))?.value ?? body, tail = body.slice(arrow.length); return { arrow, activation: /[+-]$/.exec(tail)?.[0] ?? "", left, right: tail.startsWith("()") }; };
const headEnd = (code: string, node: Ast): number => { const raw = textOf(code, node.range), at = raw.search(/[;\r\n]/); return at < 0 ? node.range.end : node.range.start + at; };
const after = (code: string, at: number, text: string): string => put(code, { start: at, end: at }, `\n${indentAt(code, at) || "  "}${text.split("\n").join("\n" + (indentAt(code, at) || "  "))}\n${indentAt(code, at)}`);
const without = (code: string, spans: Span[]): string => cutAll(code, spans.filter((span, at) => !spans.some((other, index) => index !== at && other.start <= span.start && other.end >= span.end && (other.start !== span.start || other.end !== span.end || index < at))));
const movedPosition = (at: number, left: Span, right: Span): number => { const [a, b] = left.start < right.start ? [left, right] : [right, left], delta = b.end - b.start - (a.end - a.start); return at >= a.start && at < a.end ? b.start + delta + at - a.start : at >= b.start && at < b.end ? a.start + at - b.start : at >= a.end && at < b.start ? at + delta : at; };

interface Participant { id: string; ast: string; label: string; kind: string; box?: number; createAst?: string; createdBy?: string; destroyAst?: string; destroyedBy?: string }

export const sequence: Driver = {
  id: "sequence", label: "シーケンス図", words: /^sequenceDiagram\b/, template: "sequenceDiagram\n  actor 利用者\n  participant 受付\n  利用者->>受付: 申し込む\n  受付-->>利用者: 受け付けました",
  read(reading) {
    const { code, ast, model } = reading, header = all(ast, "Header")[0];
    if (!header || !Array.isArray(model.participants)) return null;
    const participants: Participant[] = model.participants, messages = all(ast, "Message"), declarations = all(ast, "Participant").filter((node) => node.keyword !== "destroy"), notes = all(ast, "Note");
    const nodes = new Map<string, Ast>(), parents = new Map<string, Ast>();
    walk(ast, (node, chain) => { nodes.set(node.id, node); const parent = chain.at(-1); if (parent) parents.set(node.id, parent); });
    const items: Item[] = [], used = participants.map((p) => p.id), nameOf = (id: string) => participants.find((p) => p.ast === id)?.id, idOf = (name: string) => participants.find((p) => p.id === name)?.ast;
    const sourceName = (name: string): string => { const symbol = reading.symbols.find((s) => s.name === name && s.kind === "participant"); return symbol ? textOf(code, symbol.range) : nameText(decode(name)) ?? name; };
    const participantChoices = participants.map((p) => ({ value: p.id, label: decode(p.label) }));
    const messageId = (from: string, to: string, at: number, except?: Ast) => { const n = messages.filter((m) => m !== except && m.from === from && m.to === to && m.range.start < at).length; return `m:${astName(from)}>${astName(to)}${n ? `#${n + 1}` : ""}`; };
    const available = (name: string, at: number) => { const p = participants.find((p) => p.id === name), created = p?.createdBy && nodes.get(p.createdBy), destroyed = p?.destroyedBy && nodes.get(p.destroyedBy); return (!created || created.range.start <= at) && (!destroyed || destroyed.range.start >= at); };
    const keepParticipants = (next: string, removed: Ast[]): string => {
      for (const p of participants) {
        const mentions = reading.symbols.filter((s) => s.kind === "participant" && s.name === p.id);
        if (mentions.length && mentions.every((s) => removed.some((n) => n.range.start <= s.range.start && n.range.end >= s.range.end))) next = after(next, header.range.end, `participant ${sourceName(p.id)}${p.label !== p.id ? ` as ${encode(decode(p.label))}` : ""}`);
      }
      return next;
    };
    const parentId = (node: Ast): string | undefined => { const p = parents.get(node.id); return p && ["Fragment", "Section", "Rect", "Box"].includes(p.type) ? p.id : undefined; };
    const events = [...messages, ...all(ast, "Activation")].sort((a, b) => a.range.start - b.range.start);
    const partner = new Map<Ast, Ast>(), active = new Map<string, Ast[]>();
    for (const node of events) {
      const act = node.arrowRange ? arrowParts(textOf(code, node.arrowRange)).activation : "", up = node.type === "Activation" ? node.active : act === "+", down = node.type === "Activation" ? !node.active : act === "-";
      const name = node.type === "Activation" ? node.participant : up ? node.to : node.from;
      if (up) { const list = active.get(name) ?? []; list.push(node); active.set(name, list); }
      if (down) { const start = active.get(name)?.pop(); if (start) { partner.set(start, node); partner.set(node, start); } }
    }
    const clearActivation = (node: Ast): Span[] => node.type === "Activation" ? [node.range] : [];
    const activationSafe = (changed: Ast, activation: string): boolean => {
      const depths = new Map<string, number>();
      for (const node of events) {
        const act = node === changed ? activation : node.type === "Activation" ? node.active ? "+" : "-" : arrowParts(textOf(code, node.arrowRange)).activation;
        if (!act) continue;
        const name = node.type === "Activation" ? node.participant : act === "+" ? node.to : node.from, depth = (depths.get(name) ?? 0) + (act === "+" ? 1 : -1);
        if (depth < 0) return false;
        depths.set(name, depth);
      }
      return true;
    };
    const removeStatements = (removed: Ast[], preserve = true): Result => {
      const spans: Span[] = removed.map((n) => n.range), changes: { start: number; end: number; text: string }[] = [];
      for (const node of removed) {
        const paired = partner.get(node);
        if (paired && !removed.includes(paired)) {
          spans.push(...clearActivation(paired));
          if (paired.arrowRange) changes.push({ ...paired.arrowRange, text: textOf(code, paired.arrowRange).replace(/[+-]$/, "") });
        }
        for (const p of participants) {
          if (p.createdBy === node.id) { const declaration = declarations.find((n) => n.id === p.createAst); if (declaration && !removed.includes(declaration)) changes.push({ start: declaration.range.start, end: declaration.range.start + 7, text: "" }); }
          if (p.destroyedBy === node.id) { const destroy = nodes.get(p.destroyAst!); if (destroy) spans.push(destroy.range); }
        }
      }
      const retained = changes.filter((change) => !spans.some((span) => span.start <= change.start && span.end >= change.end));
      // 消す範囲より後ろの差し替えを先に行うと、元の UTF-16 位置をそのまま使える。
      let next = code;
      const edits = [...retained, ...spans.filter((span, index) => !spans.some((other, at) => at !== index && other.start <= span.start && other.end >= span.end && (other.start !== span.start || other.end !== span.end || at < index))).map((span) => ({ ...span, text: "" }))].sort((a, b) => b.start - a.start);
      for (const edit of edits) next = edit.text === "" && spans.some((s) => s.start === edit.start && s.end === edit.end) ? without(next, [edit]) : put(next, edit, edit.text);
      return { code: preserve ? keepParticipants(next, removed) : next };
    };
    const movable = (node: Ast): Span => {
      const before = (parents.get(node.id)?.children ?? []).filter((n) => n.range.end <= node.range.start).at(-1);
      return before?.type === "Participant" && (before.create || before.keyword === "destroy") ? { start: before.range.start, end: node.range.end } : node.range;
    };
    const moves = (node: Ast): Pick<Item, "up" | "down"> => {
      const siblings = (parents.get(node.id)?.children ?? []).filter((n) => ["Message", "Note", "Fragment", "Rect", "Activation"].includes(n.type));
      const at = siblings.indexOf(node), span = movable(node);
      const safe = (other: Ast) => {
        const region = [node, other];
        if (events.some((event) => region.some((n) => n.range.start <= event.range.start && event.range.end <= n.range.end && partner.has(event) && !(n.range.start <= partner.get(event)!.range.start && partner.get(event)!.range.end <= n.range.end)))) return false;
        const position = (at: number) => movedPosition(at, span, movable(other));
        return participants.every((p) => { const created = p.createAst && nodes.get(p.createAst); return !created || reading.symbols.filter((s) => s.name === p.id && !(created.range.start <= s.range.start && s.range.end <= created.range.end)).every((s) => position(s.range.start) > position(created.range.start)); });
      };
      const move = (other: Ast): Result => {
        const otherSpan = movable(other), position = (n: Ast) => movedPosition(n.range.start, span, otherSpan), before = (n: Ast) => n !== node && position(n) < position(node);
        const n = node.type === "Message" ? messages.filter((m) => m.from === node.from && m.to === node.to && before(m)).length : 0;
        const select = node.type === "Message" ? `m:${astName(node.from)}>${astName(node.to)}${n ? `#${n + 1}` : ""}` : node.type === "Note" ? `note:${notes.filter(before).length + 1}` : node.type === "Fragment" ? `f:${node.fragment}#${all(ast, "Fragment").filter((f) => f.fragment === node.fragment && before(f)).length + 1}` : /^st:/.test(node.id) ? `st:${[...nodes.values()].filter((n) => /^st:/.test(n.id) && before(n)).length + 1}` : node.id;
        return { code: swap(code, span, otherSpan), select };
      };
      return { ...(at > 0 && safe(siblings[at - 1]) ? { up: () => move(siblings[at - 1]) } : {}), ...(at >= 0 && at < siblings.length - 1 && safe(siblings[at + 1]) ? { down: () => move(siblings[at + 1]) } : {}) };
    };
    const addMessage = (from: string, to: string, at = code.trimEnd().length, arrow = "->>"): Result => !used.includes(from) || !used.includes(to) || !available(from, at) || !available(to, at) || !links.some((link) => link.value === arrow) ? null : ({ code: after(code, at, `${sourceName(from)}${arrow}${sourceName(to)}: メッセージ`), select: messageId(from, to, at), write: true });
    const addNote = (name: string, at = code.trimEnd().length): Result => ({ code: after(code, at, `Note over ${sourceName(name)}: メモ`), select: `note:${notes.filter((n) => n.range.start < at).length + 1}`, write: true });
    const nearby = (node: Ast, from = used[0], to = used[1] ?? from): Add[] => from ? [{ id: "message", label: "この後にメッセージ", run: () => addMessage(from, to, node.range.end) }, { id: "note", label: "この後にノート", run: () => addNote(from, node.range.end) }] : [];
    const addParticipant = (kind = "participant", box?: Ast): Result => {
      const name = freeName(used, "参加者"), line = `${kind === "actor" ? "actor" : "participant"} ${name}${!["participant", "actor"].includes(kind) ? `@{ "type": "${kind}" }` : ""}`;
      const at = box ? headEnd(code, box) : header.range.end;
      return { code: after(code, at, line), select: `p:${astName(name)}`, write: true };
    };
    for (const p of participants) {
      const own = declarations.filter((n) => n.name === p.id), declaration = own.at(-1), box = p.box === undefined ? undefined : model.boxes[p.box];
      const label: Field = { id: "label", label: "表示名", type: "lines", value: decode(p.label), set(value) {
        const text = encode(value); if (!text) return null;
        if (value === decode(p.label)) return { code };
        if (/\s/.test(p.id)) {
          const name = freeName(used, "参加者"), next = rename(reading, ["participant"], p.id, () => name), at = declaration && declaration.range.end + reading.symbols.filter((s) => s.kind === "participant" && s.name === p.id && s.range.start < declaration.range.end).reduce((delta, s) => delta + name.length - (s.range.end - s.range.start), 0);
          return { code: at === undefined ? after(next, header.range.end, `participant ${name} as ${text}`) : put(next, { start: at, end: at }, ` as ${text}`), select: `p:${astName(name)}` };
        }
        if (declaration?.alias) return { code: put(code, declaration.alias.range, text) };
        return { code: declaration ? put(code, { start: declaration.range.end, end: declaration.range.end }, ` as ${text}`) : after(code, header.range.end, `participant ${sourceName(p.id)} as ${text}`) };
      } };
      const setKind = (value: string): Result => {
        if (!kinds.some((kind) => kind.value === value)) return null;
        if (value === p.kind) return { code };
        if (/\s/.test(p.id) && !["participant", "actor"].includes(value)) {
          const name = freeName(used, "参加者"), next = rename(reading, ["participant"], p.id, () => name), at = declaration && declaration.range.end + reading.symbols.filter((s) => s.kind === "participant" && s.name === p.id && s.range.start < declaration.range.end).reduce((delta, s) => delta + name.length - (s.range.end - s.range.start), 0), suffix = `@{ "type": "${value}" } as ${encode(decode(p.label))}`;
          return { code: at === undefined ? after(next, header.range.end, `participant ${name}${suffix}`) : put(next, { start: at, end: at }, suffix), select: `p:${astName(name)}` };
        }
        if (!declaration) return { code: after(code, header.range.end, `${value === "actor" ? "actor" : "participant"} ${sourceName(p.id)}${!["actor", "participant"].includes(value) ? `@{ "type": "${value}" }` : ""}${p.label !== p.id ? ` as ${encode(decode(p.label))}` : ""}`) };
        const raw = textOf(code, declaration.range), keyword = /\b(?:participant|actor)\b/.exec(raw)!;
        const changes = [{ start: declaration.range.start + keyword.index, end: declaration.range.start + keyword.index + keyword[0].length, text: value === "actor" ? "actor" : "participant" }];
        if (declaration.dataRange) {
          const data = textOf(code, declaration.dataRange), property = /("type"\s*:\s*)"(?:\\.|[^"\\])*"/.exec(data);
          if (property) changes.push({ start: declaration.dataRange.start + property.index + property[1].length, end: declaration.dataRange.start + property.index + property[0].length, text: JSON.stringify(value) });
          else { const end = declaration.dataRange.end - 1; changes.push({ start: end, end, text: `${data.slice(2, -1).trim() ? ", " : ""}"type": ${JSON.stringify(value)}` }); }
        } else if (!["participant", "actor"].includes(value)) changes.push({ start: declaration.nameRange.end, end: declaration.nameRange.end, text: `@{ "type": "${value}" }` });
        return { code: splice(code, changes) };
      };
      const fields: Field[] = [
        { id: "name", label: "名前", type: "text", value: decode(p.id), set(value) { const text = nameText(value); return value === decode(p.id) ? { code } : text && !participants.some((other) => decode(other.id) === value) ? { code: rename(reading, ["participant"], p.id, () => text), select: `p:${astName(parsedName(text))}` } : null; } }, label,
        { id: "kind", label: "形", type: "select", value: p.kind, choices: kinds, set: setKind },
        { id: "create", label: "途中で登場", type: "check", value: p.createAst ? "true" : "", set(value) {
          if (!!value === !!p.createAst) return { code };
          if (p.createAst && declaration) return { code: put(code, { start: declaration.range.start, end: declaration.range.start + 7 }, "") };
          const first = messages.find((m) => m.from === p.id || m.to === p.id);
          // 作成は最初に受け取るメッセージの直前でだけ指定できる。
          if (!first || first.to !== p.id || own.length > 1 || box || reading.symbols.some((s) => s.name === p.id && s.range.start < first.range.start && !own.some((n) => n.range.start <= s.range.start && s.range.end <= n.range.end))) return null;
          const line = declaration ? textOf(code, declaration.range) : `participant ${sourceName(p.id)}`;
          const next = put(code, { start: first.range.start, end: first.range.start }, `create ${line}\n${indentAt(code, first.range.start)}`);
          return { code: declaration ? without(next, [declaration.range]) : next };
        } },
      ];
      const order = declarations.filter((n) => !n.create && parents.get(n.id) === (declaration && parents.get(declaration.id))), at = declaration ? order.indexOf(declaration) : -1;
      items.push({ id: p.ast, kind: "参加者", label: decode(p.label), shape: "box", parent: box?.ast, main: "label", fields, connects: true,
        adds: [{ id: "message", label: "メッセージ", run: () => addMessage(p.id, used.find((name) => name !== p.id) ?? p.id) }, { id: "note", label: "ノート", run: () => addNote(p.id) }, { id: "activation", label: "処理中の区間", run: () => ({ code: addLineAtEnd(code, `activate ${sourceName(p.id)}\n${sourceName(p.id)}->>${sourceName(p.id)}: 処理\ndeactivate ${sourceName(p.id)}`), select: messageId(p.id, p.id, code.length), write: true }) },
          { id: "create", label: "新しい参加者を作る", run: () => { const name = freeName(used, "参加者"); return { code: addLineAtEnd(code, `create participant ${name}\n${sourceName(p.id)}->>${name}: 作成`), select: `p:${astName(name)}`, write: true }; } },
          ...(!p.destroyAst ? [{ id: "destroy", label: "途中で終了", run: (): Result => ({ code: addLineAtEnd(code, `destroy ${sourceName(p.id)}\n${sourceName(p.id)}-x${sourceName(p.id)}: 終了`), select: messageId(p.id, p.id, code.length), write: true }) }] : [])],
        remove() { const removed = [...own, ...all(ast, "Participant").filter((n) => n.keyword === "destroy" && n.name === p.id), ...messages.filter((n) => n.from === p.id || n.to === p.id), ...notes.filter((n) => n.children?.some((ref) => ref.name === p.id)), ...all(ast, "Activation", "Link", "Links", "Properties", "Details").filter((n) => n.participant === p.id || n.name === p.id)]; return removeStatements(removed, false); },
        ...(at > 0 ? { up: () => ({ code: swap(code, order[at - 1].range, declaration!.range) }) } : {}), ...(at >= 0 && at < order.length - 1 ? { down: () => ({ code: swap(code, declaration!.range, order[at + 1].range) }) } : {}),
      });
    }
    for (const node of messages) {
      const [from, to] = node.children!, raw = textOf(code, node.arrowRange), parts = arrowParts(raw);
      const { arrow, activation, left: centralFrom, right: centralTo } = parts;
      const writeArrow = (value: string, act = activation, left = centralFrom, right = centralTo): Result => {
        if (!links.some((link) => link.value === value)) return null;
        if (act && (left || right)) return null;
        if (act !== activation && !activationSafe(node, act)) return null;
        return { code: put(code, node.arrowRange, `${left ? "()" : ""}${value}${right ? "()" : ""}${act && value.endsWith("-") ? " " : ""}${act}`) };
      };
      const colon = code.indexOf(":", to.range.end), textRange = { start: colon + 1 + (code.slice(colon + 1, node.range.end).match(/^[ \t]*/)?.[0].length ?? 0), end: node.range.end };
      const endpoints = (a: string, b: string): Result => {
        if (!used.includes(a) || !used.includes(b)) return null;
        if (a === node.from && b === node.to) return { code };
        if (activation || !available(a, node.range.start) || !available(b, node.range.start) || participants.some((p) => p.createdBy === node.id || p.destroyedBy === node.id)) return null;
        return { code: keepParticipants(splice(code, [{ ...from.range, text: sourceName(a) }, { ...to.range, text: sourceName(b) }]), [node]), select: messageId(a, b, node.range.start, node) };
      };
      items.push({ id: node.id, kind: "メッセージ", label: decode(node.text), shape: "line", parent: parentId(node), from: idOf(node.from), to: idOf(node.to), main: "text",
        fields: [{ id: "text", label: "文字", type: "lines", value: decode(node.text), set(value) { const text = encode(value); return text === null ? null : { code: put(code, textRange, text) }; } },
          { id: "arrow", label: "線", type: "select", value: arrow, choices: links, set: (value) => writeArrow(value) },
          { id: "activation", label: "処理中", type: "select", value: activation, choices: choices([["", "変更なし"], ["+", "受け手を開始"], ["-", "送り手を終了"]]), set: (value) => ["", "+", "-"].includes(value) ? writeArrow(arrow, value) : null },
          { id: "centralFrom", label: "始点を中央へ", type: "check", value: centralFrom ? "true" : "", set: (value) => writeArrow(arrow, activation, !!value) },
          { id: "centralTo", label: "終点を中央へ", type: "check", value: centralTo ? "true" : "", set: (value) => writeArrow(arrow, activation, centralFrom, !!value) }],
        adds: nearby(node, node.from, node.to), remove: () => removeStatements([node]), ...moves(node), reverse: node.from !== node.to ? () => endpoints(node.to, node.from) : undefined,
        attach(end, target) { const name = nameOf(target); return name ? endpoints(end === "from" ? name : node.from, end === "to" ? name : node.to) : null; },
      });
    }
    for (const node of notes) {
      const refs = node.children ?? [], colon = code.indexOf(":", refs.at(-1)?.range.end ?? node.range.start), range = { start: colon + 1 + (code.slice(colon + 1, node.range.end).match(/^[ \t]*/)?.[0].length ?? 0), end: node.range.end };
      const changePlacement = (value: string): Result => {
        if (!["left", "right", "over"].includes(value) || refs.length > 1 && value !== "over") return null;
        return { code: put(code, { start: node.range.start, end: refs[0].range.start }, `Note ${value === "over" ? value : `${value} of`} `) };
      };
      items.push({ id: node.id, kind: "ノート", label: decode(node.text), shape: "box", parent: parentId(node), main: "text", fields: [
        { id: "text", label: "文字", type: "lines", value: decode(node.text), set(value) { const text = encode(value); return text === null ? null : { code: put(code, range, text) }; } },
        { id: "placement", label: "位置", type: "select", value: node.placement, choices: choices([["left", "左"], ["right", "右"], ["over", "上"]]), set: changePlacement },
        ...refs.map((ref, index): Field => ({ id: `participant${index}`, label: index ? "右の参加者" : "参加者", type: "select", value: ref.name, choices: participantChoices, set: (value) => used.includes(value) && available(value, node.range.start) ? { code: keepParticipants(put(code, ref.range, sourceName(value)), [node]) } : null })),
      ], adds: nearby(node, refs[0]?.name), remove: () => removeStatements([node]), ...moves(node) });
    }
    for (const node of all(ast, "Fragment", "Rect", "Section", "Box")) {
      const end = headEnd(code, node), raw = code.slice(node.range.start, end), keyword = /^\S+/.exec(raw)![0], labelAt = node.range.start + keyword.length + (raw.slice(keyword.length).match(/^[ \t]*/)?.[0].length ?? 0);
      const isBox = node.type === "Box", isRect = node.type === "Rect", isSection = node.type === "Section";
      const color = isBox ? node.color ?? /^transparent\b\s*/.exec(code.slice(labelAt, end))?.[0] ?? "" : "";
      const labelRange = { start: color ? labelAt + color.length + (code.slice(labelAt + color.length, end).match(/^[ \t]*/)?.[0].length ?? 0) : labelAt, end };
      const fields: Field[] = !isRect ? [{ id: "label", label: isBox ? "名前" : "条件・説明", type: "lines", value: decode(node.label ?? ""), set(value) { const text = encode(value); if (text === null) return null; return { code: put(code, labelRange, `${labelRange.start === node.range.start + keyword.length ? " " : ""}${isBox && !color ? "transparent " : ""}${text}`) }; } }] : [];
      if (node.type === "Fragment") fields.push({ id: "kind", label: "種類", type: "select", value: node.fragment, choices: fragments, set(value) {
        if (!fragments.some((f) => f.value === value)) return null;
        const branch = value === "alt" ? "else" : value === "par" || value === "par_over" ? "and" : value === "critical" ? "option" : undefined;
        const sections = (node.children ?? []).filter((n) => n.type === "Section"); if (sections.length && !branch) return null;
        return { code: splice(code, [{ start: node.range.start, end: node.range.start + keyword.length, text: value }, ...sections.map((s) => ({ start: s.range.start, end: s.range.start + /^\S+/.exec(textOf(code, s.range))![0].length, text: branch! }))]), select: `f:${value}#${all(ast, "Fragment").filter((n) => n.fragment === value && n.range.start < node.range.start).length + 1}` };
      } });
      const adds: Add[] = isBox ? kinds.map((kind) => ({ id: kind.value, label: kind.label, run: () => addParticipant(kind.value, node) })) : nearby({ ...node, range: { start: node.range.start, end } });
      if (node.type === "Fragment" && used.length && ["alt", "par", "par_over", "critical"].includes(node.fragment)) adds.push({ id: "section", label: node.fragment === "alt" ? "別の条件" : node.fragment === "critical" ? "例外の条件" : "並行する処理", run: () => {
        const at = node.range.end - 3, branch = node.fragment === "alt" ? "else" : node.fragment === "critical" ? "option" : "and";
        return { code: put(code, { start: at, end: at }, `${branch} 別の条件\n${indentAt(code, at)}  ${sourceName(used[0])}->>${sourceName(used[1] ?? used[0])}: メッセージ\n${indentAt(code, at)}`), select: messageId(used[0], used[1] ?? used[0], at), write: true };
      } });
      items.push({ id: node.id, kind: isBox ? "参加者の囲み" : isRect ? "背景の囲み" : isSection ? "分岐の区間" : fragments.find((f) => f.value === node.fragment)?.label ?? "囲み", label: decode(node.label ?? node.color ?? ""), shape: "box", parent: parentId(node), main: fields.length ? "label" : undefined, fields, adds,
        remove: () => ({ code: without(code, isSection ? [{ start: node.range.start, end }] : [{ start: node.range.start, end }, { start: node.range.end - 3, end: node.range.end }, ...(node.children ?? []).filter((n) => n.type === "Section").map((s) => ({ start: s.range.start, end: headEnd(code, s) }))]) }),
        ...(!isBox && !isSection ? moves(node) : {}),
      });
    }
    for (const node of all(ast, "Activation")) {
      const paired = partner.get(node);
      items.push({ id: node.id, marks: node.active ? undefined : [], kind: node.active ? "処理開始" : "処理終了", label: node.participant, shape: "box", parent: parentId(node), fields: [{ id: "participant", label: "参加者", type: "select", value: node.participant, choices: participantChoices, set(value) {
        if (value === node.participant) return { code };
        if (!used.includes(value) || paired?.type !== "Activation" || !available(value, Math.min(node.range.start, paired.range.start))) return null;
        return { code: splice(code, [{ ...node.nameRange, text: sourceName(value) }, { ...paired.nameRange, text: sourceName(value) }]) };
      } }], remove: () => removeStatements([node, ...(paired?.type === "Activation" ? [paired] : [])]) });
    }
    for (const node of all(ast, "Participant").filter((n) => n.keyword === "destroy")) items.push({ id: node.id, marks: [], kind: "参加者の終了", label: node.name, shape: "box", parent: parentId(node), fields: [], remove: () => ({ code: without(code, [node.range]) }) });
    const title = all(ast, "Title").at(-1), autonumber = all(ast, "Autonumber")[0];
    const number = (visible: boolean, start = autonumber?.start ?? 1, step = autonumber?.step ?? 1): Result => {
      const line = visible ? `autonumber ${start} ${step}` : "autonumber off";
      return { code: autonumber ? put(code, autonumber.range, line) : after(code, header.range.end, line) };
    };
    const adds: Add[] = [...kinds.map((kind) => ({ id: kind.value, label: kind.label, run: () => addParticipant(kind.value) })), { id: "box", label: "参加者の囲み", run: () => { const name = freeName(used, "参加者"); return { code: addLineAtEnd(code, `box transparent グループ\n  participant ${name}\nend`), select: `box:${all(ast, "Box").length + 1}`, write: true }; } }];
    if (used.length) adds.push({ id: "message", label: "メッセージ", run: () => addMessage(used[0], used[1] ?? used[0]) }, { id: "note", label: "ノート", run: () => addNote(used[0]) }, ...fragments.map((fragment): Add => ({ id: fragment.value, label: fragment.label, run: () => ({ code: addLineAtEnd(code, `${fragment.value} 条件\n  ${sourceName(used[0])}->>${sourceName(used[1] ?? used[0])}: メッセージ\nend`), select: `f:${fragment.value}#${all(ast, "Fragment").filter((n) => n.fragment === fragment.value).length + 1}`, write: true }) })), { id: "rect", label: "背景の囲み", run: () => ({ code: addLineAtEnd(code, `rect rgba(200, 220, 255, 0.2)\n  ${sourceName(used[0])}->>${sourceName(used[1] ?? used[0])}: メッセージ\nend`), select: `st:${Math.max(0, ...[...nodes.keys()].filter((id) => /^st:\d+$/.test(id)).map((id) => Number(id.slice(3)))) + 1}` }) });
    return { items, adds, links, connect(from, to, link) { const a = nameOf(from), b = nameOf(to); return a && b ? addMessage(a, b, code.trimEnd().length, link) : null; }, fields: [
      { id: "title", label: "題", type: "text", value: decode(model.title ?? ""), set(value) { const text = encode(value); return text === null || value.includes("\n") ? null : { code: title ? text ? put(code, title.range, `title: ${text}`) : without(code, [title.range]) : text ? after(code, header.range.end, `title: ${text}`) : code }; } },
      { id: "autonumber", label: "連番", type: "check", value: autonumber?.visible ? "true" : "", set: (value) => number(!!value) },
      { id: "start", label: "開始番号", type: "number", min: 0, step: 0.01, value: String(autonumber?.start ?? 1), set: (value) => /^\d+(?:\.\d{1,2})?$/.test(value) && String(Number(value)) === value ? number(true, Number(value)) : null },
      { id: "step", label: "番号の間隔", type: "number", min: 0.01, step: 0.01, value: String(autonumber?.step ?? 1), set: (value) => /^\d+(?:\.\d{1,2})?$/.test(value) && Number(value) > 0 && String(Number(value)) === value ? number(true, autonumber?.start ?? 1, Number(value)) : null },
    ] };
  },
};
