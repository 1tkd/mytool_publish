import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkFrontmatter from "remark-frontmatter";
import remarkStringify from "remark-stringify";
import type { PhrasingContent, Root, RootContent } from "mdast";

/** 等幅で読む表の桁数。結合文字は幅を持たず、東アジアの全角は 2 桁とする。 */
export function stringLength(value: string): number {
  let width = 0;
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (/\p{Mark}/u.test(char) || code === 0x200d || code === 0xfe0f) continue;
    width += code >= 0x1100 && (code <= 0x115f || code === 0x2329 || code === 0x232a
      || (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f)
      || (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff)
      || (code >= 0xfe10 && code <= 0xfe19) || (code >= 0xfe30 && code <= 0xfe6f)
      || (code >= 0xff01 && code <= 0xff60) || (code >= 0xffe0 && code <= 0xffe6)
      || (code >= 0x1f300 && code <= 0x1faff) || (code >= 0x20000 && code <= 0x3fffd)) ? 2 : 1;
  }
  return width;
}

declare module "mdast" {
  interface RootContentMap { toml: { type: "toml"; value: string; position?: Root["position"] } }
}

/** 表のセルの直下の文字を差し替える。 */
export function visitCells(tree: Root, change: (node: PhrasingContent) => PhrasingContent): void {
  const visit = (node: Root | RootContent) => {
    if (node.type === "tableCell") node.children = node.children.map(change);
    else if ("children" in node) node.children.forEach(visit);
  };
  visit(tree);
}

// 表示用の CJK 変換を掛けない。編集で日本語の元の改行を失わないため。
export const markdown = unified()
  .use(remarkParse)
  .use(remarkGfm, { singleTilde: false, stringLength })
  .use(remarkFrontmatter, ["yaml", "toml"])
  .use(remarkStringify, {
    bullet: "-", emphasis: "*", strong: "*", fence: "`", fences: true,
    rule: "-", listItemIndent: "one",
  });

export function parse(text: string): Root { return markdown.parse(text); }
export function stringify(tree: Root): string { return markdown.stringify(tree); }
