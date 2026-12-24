import type { Html, PhrasingContent, Paragraph } from "mdast";
import { isExtension } from "./tableExtension.ts";

/** 1 つのコメントだけでできた HTML の中身。ほかの HTML が混ざる物と、表の列の決まりはコメントとして扱わない。 */
export function commentText(html: string): string | null {
  if (isExtension(html)) return null;
  const body = /^\s*<!--((?:(?!-->)[\s\S])*)-->\s*$/.exec(html)?.[1];
  return body === undefined ? null : body.replace(/<br\s*\/?>/gi, "\n").replace(/&#124;/g, "|").trim();
}

/**
 * 改行は `<br>` で 1 行に収める。文の途中のコメントに生の改行を書くと、次の行の `- ` や空行で md の段落が切れ、
 * コメントの続きが本文に漏れるため。
 */
export function commentHtml(text: string): string {
  return `<!-- ${text.trim().replace(/\s*\r?\n\s*/g, "<br>").replace(/--+>/g, "→")} -->`;
}

/** 発言 1 つ。`name` が null なのは名札の無い普通のメモで、自分の発言として見せ、書き直すまで名札を足さない。 */
export interface Turn { name: string | null; time: string; text: string }

/** 名前を決めていない間の名札。だれの端末でも自分の発言として読む。 */
export const DEFAULT_NAME = "me";
/** 名札と、名札を入れる HTML コメント・表のセルを壊す文字は名前に使わない。 */
export const authorName = (raw: string | null) => (raw ?? "").replace(/[\[\]()<>|\r\n]/g, "").trim().slice(0, 40) || DEFAULT_NAME;
export const isMine = (turn: Turn, me: string) => turn.name === null || turn.name === me || turn.name === DEFAULT_NAME;

export function timeStamp(now = new Date()): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}:${two(now.getMinutes())}`;
}

/**
 * 名札は `@_[名前](時刻)` だけの行。人や AI が手で書くので、時刻なしと、括弧なしの `@_名前(時刻)` も読む。
 * 後ろに文が続く行は、発言者ではなく呼びかけなので名札にしない。
 */
const TAG = /^\s*@_(?:\[([^[\]]+)\]|([^\s()[\]]+)(?=\s*\())\s*(?:\(([^()]*)\))?\s*$/;

export function parseTalk(text: string): Turn[] {
  const turns: Turn[] = [];
  for (const line of text.split(/\r?\n/)) {
    const tag = TAG.exec(line);
    if (tag) turns.push({ name: (tag[1] ?? tag[2]).trim(), time: (tag[3] ?? "").trim(), text: "" });
    else if (turns.length) { const last = turns[turns.length - 1]; last.text += `${last.text && "\n"}${line}`; }
    else turns.push({ name: null, time: "", text: line });
  }
  return turns.map((turn) => ({ ...turn, text: turn.text.trim() })).filter((turn) => turn.text);
}

/** 空の発言は書かない。返信の欄を開いただけで、文書に名札だけが残らないように。 */
export function formatTalk(turns: Turn[]): string {
  return turns.filter((turn) => turn.text.trim()).map(({ name, time, text }) => `${name === null ? "" : `@_[${name}]${time && `(${time})`}\n`}${text.trim()}`).join("\n");
}

/** 自分の発言を書き換える。後で別の人が開いても誰がいつ書いたか分かるよう、名札の無いメモにも名前と時刻を付ける。 */
export function writeTurn(turns: Turn[], index: number, text: string, me: string, now = new Date()): Turn[] {
  return turns.map((turn, at) => at !== index ? turn : turn.name === null || !turn.time && !turn.text
    ? { name: turn.name ?? me, time: timeStamp(now), text } : { ...turn, text });
}

/** 続きの自分の発言を足す。会話になるので、名札の無かった先頭にも付ける（いつ書いた物かは分からないので時刻は空）。 */
export function addReply(turns: Turn[], me: string): Turn[] {
  const last = turns.at(-1);
  if (last && isMine(last, me) && !last.text.trim()) return turns;
  return [...turns.map((turn) => ({ ...turn, name: turn.name ?? me })), { name: me, time: "", text: "" }];
}

/** 先頭が自分なら区切りは要らない。ほかの人や AI から始まったときだけ、誰の言葉かを先頭に出す。 */
export const showsSpeaker = (turn: Turn, index: number, me: string) => index > 0 || !isMine(turn, me);
export const speakerLabel = (turn: Turn, me: string) => isMine(turn, me) ? "自分" : turn.name!;

/** 吹き出しを使わない所での見え方。 */
export function talkText(text: string, me: string): string {
  return parseTalk(text).map((turn, index) => `${showsSpeaker(turn, index, me) ? `---- ${speakerLabel(turn, me)} ----\n` : ""}${turn.text}`).join("\n");
}

/** 表のセルは 1 行で、縦棒で区切られる。 */
export function commentInCell(html: string): string {
  return html.replace(/\s*\r?\n\s*/g, "<br>").replace(/\|/g, "&#124;");
}

const isComment = (node: PhrasingContent): node is Html => node.type === "html" && commentText(node.value) !== null;

/**
 * 行の先頭のコメントは、その行の終わりへ送る。md では `<!--` で始まる行は行全体が生の HTML になり、
 * 後ろの文の太字やリンクが効かなくなるため。
 */
export function keepCommentsInline(paragraph: Paragraph): Paragraph {
  if (!paragraph.children.some(isComment) || paragraph.children.every(isComment)) return paragraph;
  const out: PhrasingContent[] = [];
  let held: PhrasingContent[] = [];
  let start = true;
  const release = () => { out.push(...held); held = []; };
  for (const node of paragraph.children) {
    if (start && isComment(node)) held.push(node);
    else if (node.type === "break") { release(); out.push(node); start = true; }
    else if (node.type === "text") {
      node.value.split("\n").forEach((line, index) => {
        if (index) { release(); out.push({ type: "text", value: "\n" }); start = true; }
        const value = held.length ? line.trimStart() : line;
        if (!value) return;
        out.push({ type: "text", value });
        start = false;
      });
    } else { out.push(node); start = false; }
  }
  release();
  // 隣り合う文字を 1 つに戻す。分けたままだと、記号の逃がし方が変わる。
  const children = out.reduce<PhrasingContent[]>((all, node) => {
    const last = all.at(-1);
    if (node.type === "text" && last?.type === "text") all[all.length - 1] = { type: "text", value: last.value + node.value };
    else all.push(node);
    return all;
  }, []);
  return { ...paragraph, children };
}
