import type { Root } from "mdast";

/**
 * 全角の文字: 漢字・かな（長音を含む）・CJK の句読点と記号・全角の英数字と記号。ハングルは入れない（語の間を空白で
 * 区切る言語なので、改行を空白として読むのが正しい）。
 */
const WIDE = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}　-〿！-｠￠-￦]/u;
const SOFT_BREAK = /[ \t]*\r?\n[ \t]*/g;

interface Node {
  type: string;
  value?: unknown;
  children?: Node[];
}

function firstChar(text: string): string {
  const cp = text.codePointAt(0);
  return cp === undefined ? "" : String.fromCodePoint(cp);
}

function lastChar(text: string): string {
  if (text === "") return "";
  let cp = text.codePointAt(text.length - 1) as number;
  // 末尾がサロゲートの後半なら、前半から読む（漢字の拡張領域は 2 単位）。
  if (cp >= 0xdc00 && cp <= 0xdfff && text.length >= 2) cp = text.codePointAt(text.length - 2) as number;
  return String.fromCodePoint(cp);
}

/** 行内の要素の端の 1 文字（`**強調**` の中の文字まで見る）。文字の無い物（画像・改行）は空。 */
function edge(node: Node | undefined, side: "first" | "last"): string {
  if (!node) return "";
  if (node.type === "text" || node.type === "inlineCode") {
    const value = typeof node.value === "string" ? node.value : "";
    return side === "first" ? firstChar(value) : lastChar(value);
  }
  const children = node.children;
  if (!children || children.length === 0) return "";
  return edge(side === "first" ? children[0] : children[children.length - 1], side);
}

function joinIn(parent: Node): void {
  const children = parent.children;
  if (!children) return;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.type === "text" && typeof child.value === "string" && child.value.includes("\n")) {
      const whole = child.value;
      child.value = whole.replace(SOFT_BREAK, (match: string, offset: number) => {
        const before = offset > 0 ? lastChar(whole.slice(0, offset)) : edge(children[i - 1], "last");
        const end = offset + match.length;
        const after = end < whole.length ? firstChar(whole.slice(end)) : edge(children[i + 1], "first");
        return WIDE.test(before) && WIDE.test(after) ? "" : match;
      });
    } else if (child.children) {
      joinIn(child);
    }
  }
}

/**
 * 段落の中の改行のうち、全角の文字どうしの間の物を詰める。CommonMark は段落の中の改行を空白として描くので、行の途中で
 * 折り返して書いた日本語（設計資料 がそう）に空白が挟まる。改行を改行として描く（`breaks`）のは、折り返しの
 * 位置で文が切れるので採らない。コードの中（`code` / `inlineCode` の値）は触らない。
 */
export function remarkCjkJoin() {
  return (tree: Root) => joinIn(tree as unknown as Node);
}

/** 先頭の front matter（`---` の YAML / `+++` の TOML）を本文に出さない（ソースの表示では見える）。 */
export function remarkDropFrontmatter() {
  return (tree: Root) => {
    const root = tree as unknown as Node;
    if (root.children) root.children = root.children.filter((n) => n.type !== "yaml" && n.type !== "toml");
  };
}
