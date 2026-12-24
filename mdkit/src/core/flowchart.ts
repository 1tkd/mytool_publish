/**
 * Mermaid のフロー図のソースを読み、一部だけを書き換える。
 * 同期で動く既存 API は構文木を受け取らないため、自前で範囲を読む。触らない行・コメント・見た目の指定は元の文字のまま残す。
 * 読めない書き方が 1 つでもあれば null を返す（見落としたまま消すと、残りの文の意味が変わるため）。
 */
export type NamedShapeKind = "text" | "notch-rect" | "lin-rect" | "sm-circ" | "fr-circ" | "fork" | "hourglass" | "brace" | "brace-r" | "braces" | "bolt" | "doc" | "delay" | "h-cyl" | "lin-cyl" | "curv-trap" | "div-rect" | "tri" | "win-pane" | "f-circ" | "lin-doc" | "notch-pent" | "flip-tri" | "sl-rect" | "docs" | "st-rect" | "paper-tape" | "bow-rect" | "cross-circ" | "tag-doc" | "tag-rect" | "datastore" | "rect" | "round" | "stadium" | "subroutine" | "cylinder" | "circle" | "doublecircle" | "ellipse" | "diamond" | "hexagon" | "lean-right" | "lean-left" | "trapezoid" | "trapezoid-alt" | "flag" | "other";
export type ShapeKind = "rect" | "round" | "stadium" | "subroutine" | "cylinder" | "circle" | "doublecircle" | "ellipse" | "diamond" | "hexagon" | "lean-right" | "lean-left" | "trapezoid" | "trapezoid-alt" | "flag" | "other";
export type Direction = "TD" | "BT" | "LR" | "RL";
export type Stroke = "normal" | "dotted" | "thick" | "invisible";
export type Head = "arrow" | "circle" | "cross" | "none";
export interface LinkLook { stroke: Stroke; head: Head; /** 両端に付ける */ both: boolean }

interface Shape { specified?: boolean; hasLabel?: boolean; from: number; to: number; kind: NamedShapeKind; text: string; quoted: boolean; open: string; close: string }
interface NodeRef { id: string; from: number; to: number; idTo: number; shape: Shape | null; data?: Shape; tail: string }
interface Link extends LinkLook { from: number; to: number; text: string; length: number; name: string }
type Kind = "chain" | "group" | "end" | "direction" | "style" | "linkStyle" | "class" | "click" | "props" | "other";
interface Statement { kind: Kind; group?: string; comments: { from: number; to: number }[]; from: number; to: number; /** 外側から順の、入っている囲み */ groups: string[]; parts: NodeRef[][]; links: Link[] }

export interface FlowNode { id: string; kind: NamedShapeKind; text: string }
export interface FlowEdge extends LinkLook { index: number; from: string; to: string; /** 同じ 2 つを結ぶ中で何本目か */ nth: number; text: string; /** `e1@-->` の e1 */ name: string }
export interface FlowGroup { id: string; title: string }
interface Edge extends FlowEdge { statement: Statement; link: Link; single: boolean }
export interface Flow {
  code: string;
  direction: Direction;
  nodes: Map<string, FlowNode>;
  edges: FlowEdge[];
  groups: Map<string, FlowGroup>;
}
interface Parsed extends Flow { edges: Edge[]; statements: Statement[]; header: { from: number; to: number; word: number } }

// 長い記号から順に試す。
const SHAPES: [string, string, ShapeKind][] = [
  ["(((", ")))", "doublecircle"], ["((", "))", "circle"], ["([", "])", "stadium"], ["(-", "-)", "ellipse"], ["(", ")", "round"],
  ["[[", "]]", "subroutine"], ["[(", ")]", "cylinder"], ["[/", "/]", "lean-right"], ["[/", "\\]", "trapezoid"], ["[\\", "\\]", "lean-left"], ["[\\", "/]", "trapezoid-alt"], ["[", "]", "rect"],
  ["{{", "}}", "hexagon"], ["{", "}", "diamond"], [">", "]", "flag"],
];
/** `A@{ shape: … }` の名前。別名のうち、上の形と同じ物だけ。 */
const NAMES: Record<string, NamedShapeKind> = {
  ellipse: "ellipse", oval: "ellipse", task: "round", tool: "subroutine", input: "lean-right", action: "hexagon", refdoc: "lin-doc", roundedRect: "round",
  rect: "rect", rectangle: "rect", proc: "rect", process: "rect", rounded: "round", event: "round", stadium: "stadium", pill: "stadium", terminal: "stadium",
  subproc: "subroutine", subprocess: "subroutine", subroutine: "subroutine", "fr-rect": "subroutine", "framed-rectangle": "subroutine",
  cyl: "cylinder", cylinder: "cylinder", database: "cylinder", db: "cylinder", circle: "circle", circ: "circle", "dbl-circ": "doublecircle", "double-circle": "doublecircle",
  diam: "diamond", diamond: "diamond", decision: "diamond", question: "diamond", hex: "hexagon", hexagon: "hexagon", prepare: "hexagon",
  "lean-r": "lean-right", "lean-right": "lean-right", "in-out": "lean-right", "lean-l": "lean-left", "lean-left": "lean-left", "out-in": "lean-left",
  "trap-b": "trapezoid", trapezoid: "trapezoid", priority: "trapezoid", "trap-t": "trapezoid-alt", "inv-trapezoid": "trapezoid-alt", manual: "trapezoid-alt", odd: "flag",
};

const EXTRA: [NamedShapeKind, string[]][] = [
  ["text", []], ["notch-rect", ["card", "notched-rectangle"]], ["lin-rect", ["lin-proc", "lined-rectangle", "shaded-process"]],
  ["sm-circ", ["small-circle", "start"]], ["fr-circ", ["framed-circle", "stop"]], ["fork", ["join", "fork-join"]], ["hourglass", ["collate"]],
  ["brace", ["brace-l", "comment"]], ["brace-r", []], ["braces", []], ["bolt", ["com-link", "lightning-bolt"]], ["doc", ["document"]],
  ["delay", ["half-rounded-rectangle"]], ["h-cyl", ["das", "horizontal-cylinder"]], ["lin-cyl", ["disk", "lined-cylinder"]],
  ["curv-trap", ["display", "curved-trapezoid"]], ["div-rect", ["div-proc", "divided-rectangle", "divided-process"]], ["tri", ["extract", "triangle"]],
  ["win-pane", ["internal-storage", "window-pane"]], ["f-circ", ["junction", "filled-circle"]], ["lin-doc", ["lined-document"]],
  ["notch-pent", ["loop-limit", "notched-pentagon"]], ["flip-tri", ["manual-file", "flipped-triangle"]], ["sl-rect", ["manual-input", "sloped-rectangle"]],
  ["docs", ["documents", "stacked-document"]], ["st-rect", ["procs", "processes", "stacked-rectangle"]], ["paper-tape", []],
  ["bow-rect", ["stored-data", "bow-tie-rectangle"]], ["cross-circ", ["summary", "crossed-circle"]], ["tag-doc", ["tagged-document"]],
  ["tag-rect", ["tag-proc", "tagged-rectangle", "tagged-process"]], ["datastore", ["store", "data-store"]],
];
for (const [kind, aliases] of EXTRA) for (const name of [kind, ...aliases]) NAMES[name] = kind;
export const shapeKind = (name: string): NamedShapeKind => NAMES[name] ?? "other";

const decode = (text: string) => text.replace(/^`([\s\S]*)`$/, "$1").replace(/<br\s*\/?>/gi, "\n").replace(/#quot;/g, '"').replace(/#lt;/g, "<").replace(/#gt;/g, ">").replace(/#(\d+);/g, (_, value: string) => String.fromCodePoint(Number(value))).trim();
/** 記号の混じる文字は引用符で囲む。囲まないと、形や矢印の記号として読まれる。 */
function encode(text: string, quoted: boolean): string {
  const plain = text.replace(/\r/g, "").trim();
  if (!plain) return '" "';
  if (!quoted && /^[\p{L}\p{N} ]+$/u.test(plain) && !/\b(end|graph|flowchart|subgraph|style|class|click|default|href|call|interpolate|linkStyle|classDef|direction)\b/i.test(plain) && !/^[ox]\b/.test(plain)) return plain;
  return `"${plain.replace(/#/g, "#35;").replace(/&/g, "#38;").replace(/"/g, "#quot;").replace(/<(?![a-zA-Z/])/g, "#lt;").replace(/\n/g, "<br/>")}"`;
}

const ID = /(?:[\p{L}\p{N}_.]|-(?=[\p{L}\p{N}_]))+/uy;
const PLAIN_LINK = /([xo<])?(--+[-xo>]|==+[=xo>]|-\.+-[xo>]?|~~~+)/y;
const TEXT_LINK = /([xo<])?(--|==|-\.)[ \t]*("[^"\n]*"|[^"|\n]*?)[ \t]*(--+[-xo>]|==+[=xo>]|\.+-[xo>]?)/y;
const PIPE = /[ \t]*\|[ \t]*("[^"\n]*"|[^"|\n]*?)[ \t]*\|/y;
const HEADS: Record<string, Head> = { ">": "arrow", o: "circle", x: "cross" };

function linkOf(start: string | undefined, end: string): Pick<Link, "stroke" | "head" | "both" | "length"> {
  const head = HEADS[end.at(-1)!] ?? "none";
  const both = head !== "none" && !!start && (start === "<" ? "arrow" : HEADS[start]) === head;
  if (end.startsWith("~")) return { stroke: "invisible", head: "none", both: false, length: end.length - 2 };
  if (end.includes(".")) return { stroke: "dotted", head, both, length: end.split(".").length - 1 };
  return { stroke: end.startsWith("=") ? "thick" : "normal", head, both, length: end.length - 2 };
}
export function writeLink(look: LinkLook, text = "", length = 1, quoted = false): string {
  const mark = { arrow: ">", circle: "o", cross: "x", none: "" }[look.head];
  const start = look.both && mark ? (mark === ">" ? "<" : mark) : "";
  const body = look.stroke === "invisible" ? "~".repeat(length + 2)
    : look.stroke === "dotted" ? `-${".".repeat(length)}-${mark}`
      : (look.stroke === "thick" ? "=" : "-").repeat(length + 1) + (mark || (look.stroke === "thick" ? "=" : "-"));
  return start + body + (text.trim() && look.stroke !== "invisible" ? `|${encode(text, quoted)}|` : "");
}
export const writeShape = (kind: NamedShapeKind, text: string, quoted = false): string => {
  const pair = SHAPES.find((shape) => shape[2] === kind);
  return pair ? pair[0] + encode(text, quoted) + pair[1] : `@{ shape: ${kind === "other" ? "rect" : kind}, label: ${encode(text, true)} }`;
};

function read(code: string): Parsed | null {
  let pos = 0;
  const match = (pattern: RegExp) => { pattern.lastIndex = pos; const found = pattern.exec(code); if (found) pos = pattern.lastIndex; return found; };
  const front = /^\s*---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/.exec(code);
  if (front) pos = front[0].length;
  const comments: { from: number; to: number }[] = [];
  const comment = () => {
    if (!code.startsWith("%%", pos)) return false;
    const from = pos;
    match(code.startsWith("%%{", pos) ? /%%\{[\s\S]*?\}%%/y : /%%[^\n]*/y) ?? match(/%%[^\n]*/y);
    comments.push({ from, to: pos });
    return true;
  };
  const skip = () => {
    for (;;) {
      match(/[\s;]*/y);
      if (!comment()) return;
    }
  };
  skip();
  const headerAt = pos;
  const header = match(/(graph|flowchart(?:-elk)?|swimlane(?:-beta)?|agentflow(?:-beta)?)(?:[ \t]+(TB|TD|BT|LR|RL))?[ \t]*(?=[;\n]|$)/y);
  if (!header) return null;
  const direction = (header[2] === "TB" || !header[2] ? "TD" : header[2]) as Direction;

  const agent = header[1].startsWith("agentflow");
  const statements: Statement[] = [];
  const groups = new Map<string, FlowGroup>();
  const stack: string[] = [];
  let unnamed = 0;

  const data = (): Shape | null => {
    if (!code.startsWith("@{", pos)) return null;
    const at = pos;
    let depth = 1, quote = "";
    pos += 2;
    for (; pos < code.length && depth; pos++) {
      const c = code[pos];
      if (quote) { if (c === "\\" && quote === '"') pos++; else if (c === quote) { if (quote === "'" && code[pos + 1] === "'") pos++; else quote = ""; } }
      else if (c === '"' || c === "'") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
    }
    if (depth || quote) return null;
    const body = code.slice(at + 2, pos - 1);
    const name = /(?:^|[,\s])shape\s*:\s*["']?([\w-]+)/.exec(body)?.[1];
    const label = /(?:^|[,\s])label\s*:\s*(?:"([^"]*)"|'([^']*)'|([^,}\n]+))/.exec(body);
    return { from: at, to: pos, specified: !!name, hasLabel: !!label, kind: name ? shapeKind(name) : "rect", text: decode(label?.[1] ?? label?.[2] ?? label?.[3] ?? ""), quoted: true, open: "@{", close: "}" };
  };
  const shape = (): Shape | null | undefined => {
    const from = pos;
    for (const [open, close, kind] of SHAPES) {
      if (!code.startsWith(open, from)) continue;
      const rest = code.slice(from + open.length);
      const found = /^\s*"([^"]*)"\s*/.exec(rest) ?? /^[^"()[\]{}|\n]*?(?=[\\/]?[)\]}]|-\))/.exec(rest);
      if (!found || !rest.startsWith(close, found[0].length)) continue;
      const quoted = found[1] !== undefined;
      pos = from + open.length + found[0].length + close.length;
      return { from, to: pos, kind, text: decode(found[1] ?? found[0]), quoted, open, close };
    }
    // 形の記号で始まるのに読めない物は、読み飛ばさない。
    return /[[({>]/.test(code[from] ?? "") ? undefined : null;
  };
  const node = (): NodeRef | null => {
    const from = pos;
    const id = match(ID)?.[0];
    if (!id) return null;
    const idTo = pos;
    let found = shape();
    if (found === undefined) return null;
    let metadata: Shape | null = null;
    if (code.startsWith("@{", pos)) {
      metadata = data();
      if (!metadata) return null;
      if (!metadata.text) metadata.text = found?.text ?? id;
      if (!found) found = metadata;
    }
    const tail = match(/:::[\w-]+/y)?.[0] ?? "";
    return { id, from, to: pos, idTo, shape: found, data: metadata ?? undefined, tail };
  };
  const link = (): Link | null => {
    const from = pos;
    const name = match(/[\w-]+@(?=[<ox]?[-=~])/y)?.[0] ?? "";
    const plain = match(PLAIN_LINK);
    if (plain) {
      const text = plain[2].startsWith("~") ? null : match(PIPE);
      return { from, to: pos, name, ...linkOf(plain[1], plain[2]), text: decode(text?.[1].replace(/^"|"$/g, "") ?? "") };
    }
    const wrapped = match(TEXT_LINK);
    if (!wrapped || (wrapped[2] === "-.") !== wrapped[4].startsWith(".") || (wrapped[2] === "==") !== wrapped[4].startsWith("=")) { pos = from; return null; }
    return { from, to: pos, name, ...linkOf(wrapped[1], wrapped[4]), text: decode(wrapped[3].replace(/^"|"$/g, "")) };
  };

  for (;;) {
    skip();
    if (pos >= code.length) break;
    const from = pos;
    const put = (kind: Kind, parts: NodeRef[][] = [], links: Link[] = []) => { statements.push({ kind, from, to: pos, comments: comments.filter((comment) => comment.from >= from && comment.to <= pos), groups: [...stack], parts, links }); };
    const global = agent && match(/global(?=[\s;]|$)/y);
    if (global) { const name = `__global${unnamed++}`; put("group"); statements.at(-1)!.group = name; stack.push(name); continue; }
    const connector = agent && match(/connector[ \t]+/y);
    const group = !connector && match(agent ? /flow(?=[\s;]|$)[ \t]*([^\n;]*)/y : /subgraph(?=[\s;]|$)[ \t]*([^\n;]*)/y);
    if (group) {
      const text = group[1].trim();
      const named = /^([^\s["]+)\s*\[\s*"?(.*?)"?\s*\]$/.exec(text);
      const bare = decode(text.replace(/^"|"$/g, ""));
      // 空白のある題だけの囲みは、Mermaid が番号の名前を付ける。
      const id = named?.[1] ?? (/\s/.test(bare) || !bare ? `subGraph${unnamed}` : bare);
      unnamed++;
      put("group");
      statements.at(-1)!.group = id;
      groups.set(id, { id, title: decode(named?.[2] ?? bare) });
      stack.push(id);
      continue;
    }
    if (match(/end(?=[\s;]|$)/y)) { if (!stack.length) return null; stack.pop(); put("end"); continue; }
    if (match(/direction[ \t]+(TB|TD|BT|LR|RL)[ \t]*(?=[;\n]|$)/y)) { put("direction"); continue; }
    const word = match(/(style|linkStyle|classDef|class|click|accTitle|accDescr)(?=[ \t:])[^\n;]*/y);
    if (word) {
      if (/^accDescr\s*\{/.test(word[0])) {
        const close = code.indexOf("}", pos);
        if (close < 0) return null;
        pos = close + 1;
      }
      put(word[1] === "style" || word[1] === "linkStyle" || word[1] === "class" || word[1] === "click" ? word[1] : "other");
      continue;
    }
    const parts: NodeRef[][] = [];
    const links: Link[] = [];
    for (;;) {
      const list: NodeRef[] = [];
      for (;;) {
        const found = node();
        if (!found) return null;
        list.push(found);
        const back = pos;
        // `&` の前後には空白が要る。
        if (!match(/\s+&\s+/y)) { pos = back; break; }
      }
      parts.push(list);
      const back = pos;
      match(/[ \t]*/y);
      const next = link();
      if (!next) { pos = back; break; }
      links.push(next);
      do { match(/\s*/y); } while (comment());
    }
    const to = pos;
    if (!match(/[ \t]*(?=[;\n]|%%|$)/y)) return null;
    pos = to;
    const only = !links.length && parts[0].length === 1 ? parts[0][0] : null;
    put(only?.shape?.open === "@{" && !/\b(shape|label|icon|img|form|pos)\s*:/.test(code.slice(only.shape.from, only.shape.to)) ? "props" : "chain", parts, links);
  }
  if (stack.length) return null;

  const nodes = new Map<string, FlowNode>();
  const edges: Edge[] = [];
  const seen = new Map<string, number>();
  for (const statement of statements) {
    if (statement.kind !== "chain") continue;
    for (const ref of statement.parts.flat()) {
      const old = nodes.get(ref.id);
      if (ref.shape) {
        const symbolic = ref.shape !== ref.data ? ref.shape : null;
        nodes.set(ref.id, { id: ref.id, kind: ref.data?.specified ? ref.data.kind : symbolic?.kind ?? old?.kind ?? "rect", text: ref.data?.hasLabel ? ref.data.text : symbolic?.text ?? old?.text ?? ref.id });
      }
      else if (!old) nodes.set(ref.id, { id: ref.id, kind: "rect", text: ref.id });
    }
    statement.links.forEach((item, at) => {
      const [a, b] = [statement.parts[at], statement.parts[at + 1]];
      for (const start of a) for (const end of b) {
        const pair = `${start.id}\0${end.id}`;
        const nth = seen.get(pair) ?? 0;
        seen.set(pair, nth + 1);
        edges.push({ index: edges.length, from: start.id, to: end.id, nth, text: item.text, name: a.length === 1 && b.length === 1 ? item.name.slice(0, -1) : "", stroke: item.stroke, head: item.head, both: item.both, statement, link: item, single: a.length === 1 && b.length === 1 });
      }
    });
  }
  // 囲みそのものへ矢印を引ける。図形としては数えない。
  for (const id of groups.keys()) nodes.delete(id);
  return { code, direction, nodes, edges, groups, statements, header: { from: headerAt, to: headerAt + header[0].trimEnd().length, word: header[1].length } };
}

const cache = new Map<string, Parsed | null>();
const parsed = (code: string): Parsed | null => {
  if (!cache.has(code)) { if (cache.size > 40) cache.clear(); cache.set(code, read(code)); }
  return cache.get(code)!;
};
export const readFlow = (code: string): Flow | null => {
  const flow = parsed(code);
  return flow && /^(graph|flowchart)\b/.test(code.slice(flow.header.from)) ? flow : null;
};
/** フロー図と文法を共有する種類用。従来の readFlow の判定は変えない。 */
export const readFlowSource = (code: string): Flow | null => parsed(code);

interface Edit { from: number; to: number; text: string }
function apply(code: string, edits: Edit[]): string {
  let out = code;
  for (const edit of [...edits].sort((a, b) => b.from - a.from)) out = out.slice(0, edit.from) + edit.text + out.slice(edit.to);
  return out;
}
const indentAt = (code: string, pos: number) => /^[ \t]*/.exec(code.slice(code.lastIndexOf("\n", pos - 1) + 1))![0];
/** 文を消す。行に何も残らなければ行ごと。 */
function erase(code: string, { from, to }: { from: number; to: number }): Edit {
  const start = code.lastIndexOf("\n", from - 1) + 1;
  const next = code.indexOf("\n", to);
  const end = next < 0 ? code.length : next;
  if (code.slice(start, from).trim() || code.slice(to, end).replace(/;/g, "").trim()) return { from, to, text: "" };
  // 最後の行なら、前の改行の方を消す。
  return next < 0 ? { from: Math.max(0, start - 1), to: end, text: "" } : { from: start, to: end + 1, text: "" };
}
/** 矢印の番号で書かれた見た目の指定を、増減した後の番号に直す。 */
function renumber(flow: Parsed, to: (index: number) => number[]): Edit[] {
  return flow.statements.filter((statement) => statement.kind === "linkStyle").flatMap((statement) => {
    const found = /^(linkStyle\s+)([\d,\s]+?)(?=\s+\D)/.exec(flow.code.slice(statement.from, statement.to));
    if (!found) return [];
    const next = found[2].split(",").flatMap((value) => to(Number(value)));
    if (!next.length) return [erase(flow.code, statement)];
    const at = statement.from + found[1].length;
    return [{ from: at, to: at + found[2].length, text: next.join(",") }];
  });
}

interface Change { from?: string; to?: string; link?: string; via?: { id: string; def: string; link: string } }
/** 文を矢印 1 本ずつに分けてから組み直す。`&` でまとめた矢印の 1 本だけを変えられるように。 */
function rebuild(flow: Parsed, change: (edge: Edge) => Change | null | undefined, drop?: string): Edit[] {
  const edits: Edit[] = [];
  const numbers = new Map<number, number[]>();
  let next = 0;
  for (const statement of flow.statements) {
    if (statement.kind !== "chain") continue;
    const refs = statement.parts.flat();
    const own = flow.edges.filter((edge) => edge.statement === statement);
    const wanted = own.map((edge) => ({ edge, change: drop !== undefined && (edge.from === drop || edge.to === drop) ? null : change(edge) }));
    for (const { edge, change: made } of wanted) numbers.set(edge.index, made === null ? [] : made?.via ? [next++, next++] : [next++]);
    if (wanted.every((item) => item.change === undefined) && !refs.some((ref) => ref.id === drop)) continue;

    const defs = new Map<string, string>();
    for (const ref of refs) if (ref.id !== drop && (!defs.has(ref.id) || ref.shape || ref.tail)) defs.set(ref.id, flow.code.slice(ref.from, ref.to));
    const lines: { text: string; last: string }[] = [];
    const written = new Set<string>();
    const name = (id: string) => { if (written.has(id)) return id; written.add(id); return defs.get(id) ?? id; };
    const join = (from: string, link: string, to: string) => {
      const line = lines.at(-1);
      if (line?.last === from) { line.text += ` ${link} ${name(to)}`; line.last = to; } else lines.push({ text: `${name(from)} ${link} ${name(to)}`, last: to });
    };
    for (const { edge, change: made } of wanted) {
      if (made === null) continue;
      const link = edge.link.name && !edge.single ? flow.code.slice(edge.link.from + edge.link.name.length, edge.link.to) : flow.code.slice(edge.link.from, edge.link.to);
      const [from, to] = [made?.from ?? edge.from, made?.to ?? edge.to];
      if (made?.via) { defs.set(made.via.id, made.via.def); join(from, made.link ?? link, made.via.id); join(made.via.id, made.via.link, to); }
      else join(from, made?.link ?? link, to);
    }
    for (const id of defs.keys()) {
      if (written.has(id)) continue;
      const elsewhere = flow.statements.some((other) => other !== statement && other.kind === "chain" && other.parts.flat().some((ref) => ref.id === id));
      // 囲みの中の名前だけの行は、囲みに入れる印でもある。
      if (defs.get(id) !== id || statement.groups.length || !elsewhere) lines.push({ text: name(id), last: "" });
    }
    const pad = `\n${indentAt(flow.code, statement.from)}`;
    const text = lines.map((line) => line.text).join(pad);
    const notes = statement.comments.map((note) => indentAt(flow.code, note.from) + flow.code.slice(note.from, note.to)).join("\n");
    edits.push(notes ? { from: statement.from, to: statement.to, text: `\n${notes}${text ? pad + text : ""}` } : lines.length ? { from: statement.from, to: statement.to, text } : erase(flow.code, statement));
  }
  return [...edits, ...renumber(flow, (index) => numbers.get(index) ?? [index])];
}

/** 新しい文を足す所。`near` が囲みの中なら、その囲みの終わりの前。 */
function append(flow: Parsed, line: string, near?: string): Edit[] {
  const home = near && flow.statements.find((statement) => statement.kind === "chain" && statement.groups.length && statement.parts.flat().some((ref) => ref.id === near))?.groups;
  const end = home && flow.statements.find((statement, at) => statement.kind === "end" && statement.groups.length === home.length - 1
    && flow.statements.slice(0, at).filter((other) => other.kind === "group").length > 0 && lastInside(flow, at) === home.join("\0"));
  if (home && end) {
    const before = flow.edges.filter((edge) => edge.statement.from < end.from).length;
    const pad = indentAt(flow.code, end.from);
    return [{ from: end.from, to: end.from, text: `  ${line}\n${pad}` }, ...renumber(flow, (index) => [index < before ? index : index + 1])];
  }
  const last = flow.statements.filter((statement) => !statement.groups.length && (statement.kind === "chain" || statement.kind === "end")).at(-1);
  const at = last?.to ?? flow.header.to;
  const pad = last ? indentAt(flow.code, last.from) || (last.kind === "end" ? "" : "  ") : "  ";
  // 元の行の終わりの「;」の後ろへ足す。
  const tail = /^[ \t]*;/.exec(flow.code.slice(at))?.[0].length ?? 0;
  return [{ from: at + tail, to: at + tail, text: `\n${pad}${line}` }];
}
/** `at` 番目の「end」が閉じる囲み。 */
function lastInside(flow: Parsed, at: number): string {
  const stack: string[] = [];
  for (let i = 0; i <= at; i++) {
    const { kind } = flow.statements[i];
    if (kind === "group") stack.push(flow.statements[i].group!);
    if (i === at) break;
    if (kind === "end") stack.pop();
  }
  return stack.join("\0");
}

const same = (edge: FlowEdge, key: EdgeKey) => edge.from === key.from && edge.to === key.to && edge.nth === key.nth;
export type EdgeKey = Pick<FlowEdge, "from" | "to" | "nth">;
export const findEdge = (flow: Flow, key: EdgeKey): FlowEdge | undefined => flow.edges.find((edge) => same(edge, key));

/** まだ使っていない短い名前。 */
export function freeId(flow: Flow): string {
  const used = (id: string) => flow.nodes.has(id) || flow.groups.has(id) || flow.edges.some((edge) => edge.name === id);
  for (let i = 0; i < 26; i++) { const id = String.fromCharCode(65 + i); if (!used(id)) return id; }
  for (let i = 1; ; i++) if (!used(`N${i}`)) return `N${i}`;
}

export function setDirection(code: string, direction: Direction): string {
  const flow = parsed(code)!;
  const { from, to, word } = flow.header;
  return apply(code, [{ from: from + word, to, text: ` ${direction}` }]);
}
/** 図形を足す。`from` を渡せば、そこから矢印でつなぐ。 */
export function addNode(code: string, kind: NamedShapeKind, text: string, from?: { id: string; look: LinkLook }): { code: string; id: string } {
  const flow = parsed(code)!;
  const id = freeId(flow);
  const def = id + writeShape(kind, text);
  return { id, code: apply(code, append(flow, from ? `${from.id} ${writeLink(from.look)} ${def}` : def, from?.id)) };
}
export const connect = (code: string, from: string, to: string, look: LinkLook): string => apply(code, append(parsed(code)!, `${from} ${writeLink(look)} ${to}`));

/** 図形の形か文字を替える。後に書かれた方が効くので、最後の定義を直す。 */
export function setNode(code: string, id: string, next: { kind?: NamedShapeKind; text?: string }): string {
  const flow = parsed(code)!;
  const refs = flow.statements.filter((statement) => statement.kind === "chain").flatMap((statement) => statement.parts.flat()).filter((ref) => ref.id === id);
  const ref = refs.filter((item) => item.shape).at(-1) ?? refs[0];
  const shape = ref.data ?? ref.shape;
  if (!shape) return apply(code, [{ from: ref.idTo, to: ref.idTo, text: writeShape(next.kind ?? "rect", next.text ?? id) }]);
  if (shape.open !== "@{") {
    if (next.kind && !SHAPES.some((item) => item[2] === next.kind)) return apply(code, [{ from: shape.from, to: shape.to, text: writeShape(next.kind, next.text ?? shape.text, true) }]);
    if (next.text === undefined) {
      // 文字は元の書き方のまま、外の記号だけを替える。
      const body = code.slice(shape.from + shape.open.length, shape.to - shape.close.length);
      const [open, close] = SHAPES.find((item) => item[2] === next.kind)!;
      return apply(code, [{ from: shape.from, to: shape.to, text: open + (shape.quoted ? body.trim() : encode(shape.text, false)) + close }]);
    }
    const [open, close] = next.kind ? SHAPES.find((item) => item[2] === next.kind)! : [shape.open, shape.close];
    return apply(code, [{ from: shape.from, to: shape.to, text: open + encode(next.text, shape.quoted) + close }]);
  }
  let body = code.slice(shape.from + 2, shape.to - 1);
  if (next.kind === "ellipse") {
    body = body.replace(/(^|[,\s])shape\s*:\s*(?:"[^"]*"|'[^']*'|[^,}\n]+)[ \t]*,?/, "$1");
    const old = ref.shape !== shape ? ref.shape : null;
    return apply(code, [{ from: shape.from, to: shape.to, text: `@{${body}}` }, { from: old?.from ?? ref.idTo, to: old?.to ?? ref.idTo, text: writeShape("ellipse", next.text ?? shape.text, true) }]);
  }
  const put = (name: string, value: string) => {
    const found = new RegExp(`(^|[,\\s])(${name}\\s*:\\s*)("[^"]*"|[^,}\\n]+)`).exec(body);
    if (found) { const at = found.index + found[1].length + found[2].length; body = body.slice(0, at) + value + body.slice(at + found[3].length); } else body = `${body.trimEnd()}${body.trim() ? "," : ""} ${name}: ${value} `;
  };
  if (next.kind) put("shape", Object.keys(NAMES).find((name) => NAMES[name] === next.kind)!);
  if (next.text !== undefined) put("label", encode(next.text, true));
  return apply(code, [{ from: shape.from, to: shape.to, text: `@{${body}}` }]);
}
export function removeNode(code: string, id: string): string {
  const flow = parsed(code)!;
  const edits = rebuild(flow, () => undefined, id);
  const removedEdges = new Set(flow.edges.filter((edge) => edge.from === id || edge.to === id).map((edge) => edge.name).filter(Boolean));
  for (const statement of flow.statements) {
    if (statement.kind === "props" && (statement.parts[0][0].id === id || removedEdges.has(statement.parts[0][0].id))) { edits.push(erase(code, statement)); continue; }
    const text = code.slice(statement.from, statement.to);
    // 名前だけ残すと、見た目の指定が消した図形を作り直してしまう。
    const found = statement.kind === "style" || statement.kind === "class" || statement.kind === "click" ? /^(\w+\s+)([^\s]+)/.exec(text) : null;
    if (!found || !found[2].split(",").includes(id)) continue;
    const rest = found[2].split(",").filter((name) => name !== id);
    edits.push(rest.length ? { from: statement.from + found[1].length, to: statement.from + found[0].length, text: rest.join(",") } : erase(code, statement));
  }
  return apply(code, edits);
}
/** 矢印の見た目・文字・つなぐ先を替える。 */
export function setEdge(code: string, key: EdgeKey, next: Partial<LinkLook> & { text?: string; from?: string; to?: string }): string {
  const flow = parsed(code)!;
  const target = flow.edges.find((edge) => same(edge, key))!;
  const { link } = target;
  const restyled = next.stroke !== undefined || next.head !== undefined || next.both !== undefined || next.text !== undefined;
  const text = restyled ? writeLink({ stroke: next.stroke ?? link.stroke, head: next.head ?? link.head, both: next.both ?? link.both }, next.text ?? link.text, link.length, code.slice(link.from, link.to).includes('"')) : undefined;
  if (target.single && !target.statement.comments.length && next.from === undefined && next.to === undefined) {
    const value = link.name + text!;
    const gap = /^[ox]/.test(value) && /[\p{L}\p{N}_.-]/u.test(code[link.from - 1] ?? "") ? " " : "";
    return apply(code, [{ from: link.from, to: link.to, text: gap + value }]);
  }
  return apply(code, rebuild(flow, (edge) => edge === target ? { from: next.from, to: next.to, link: text === undefined ? undefined : (target.single ? link.name : "") + text } : undefined));
}
export const reverseEdge = (code: string, key: EdgeKey): string => setEdge(code, key, { from: key.to, to: key.from });
export function removeEdge(code: string, key: EdgeKey): string {
  const flow = parsed(code)!;
  const target = flow.edges.find((edge) => same(edge, key))!;
  const props = target.single && target.link.name ? flow.statements.filter((statement) => statement.kind === "props" && `${statement.parts[0][0].id}@` === target.link.name) : [];
  return apply(code, [...rebuild(flow, (edge) => edge === target ? null : undefined), ...props.map((statement) => erase(code, statement))]);
}
/** 矢印の途中に図形を入れる。元の矢印の文字は手前に残す。 */
export function insertNode(code: string, key: EdgeKey, kind: NamedShapeKind, text: string): { code: string; id: string } {
  const flow = parsed(code)!;
  const target = flow.edges.find((edge) => same(edge, key))!;
  const id = freeId(flow);
  return { id, code: apply(code, rebuild(flow, (edge) => edge === target ? { via: { id, def: id + writeShape(kind, text), link: writeLink(target) } } : undefined)) };
}

export type Mark = "add" | "change";
export interface FlowChanges { nodes: Map<string, Mark>; edges: Map<FlowEdge, Mark>; removedNodes: string[]; removedEdges: number }
/** 図形は名前、矢印は両端で組にして比べる。並びや書き方の違いは数えない。 */
export function compareFlows(before: Flow, now: Flow): FlowChanges {
  const nodes = new Map<string, Mark>();
  for (const [id, node] of now.nodes) {
    const old = before.nodes.get(id);
    if (!old) nodes.set(id, "add");
    else if (old.text !== node.text || old.kind !== node.kind) nodes.set(id, "change");
  }
  const edges = new Map<FlowEdge, Mark>();
  for (const edge of now.edges) {
    const old = findEdge(before, edge);
    if (!old) edges.set(edge, "add");
    else if (old.text !== edge.text || old.stroke !== edge.stroke || old.head !== edge.head || old.both !== edge.both) edges.set(edge, "change");
  }
  return { nodes, edges, removedNodes: [...before.nodes.values()].filter((node) => !now.nodes.has(node.id)).map((node) => node.text), removedEdges: before.edges.filter((edge) => !findEdge(now, edge)).length };
}
