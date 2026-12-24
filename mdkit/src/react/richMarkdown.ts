import type { Ctx } from "@milkdown/kit/ctx";
import { remarkPluginsCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import { $node } from "@milkdown/kit/utils";
import remarkFrontmatter from "remark-frontmatter";
import type { Plugin as RemarkPlugin } from "unified";
import type { Root } from "mdast";
import { defaultHandlers } from "mdast-util-to-markdown";
import { remarkGFMPlugin } from "@milkdown/kit/preset/gfm";
import { stringLength, visitCells } from "../core/markdown.ts";
import { commentInCell, commentText, keepCommentsInline } from "../core/comments.ts";

const frontmatter: RemarkPlugin<[Record<string, unknown>], Root> = function () { return remarkFrontmatter.call(this, ["yaml", "toml"]); };
export const matterNodes = ["yaml", "toml"].map((kind) => $node(kind, () => ({
  group: "block", atom: true, attrs: { value: { default: "" } },
  toDOM: (node) => ["pre", { class: "mdk-frontmatter" }, String(node.attrs.value)],
  parseMarkdown: { match: (node) => node.type === kind, runner: (state, node, type) => { state.addNode(type, { value: node.value }); } },
  toMarkdown: { match: (node) => node.type.name === kind, runner: (state, node) => { state.addNode(kind, undefined, node.attrs.value); } },
})));

/** セルの `<br>` を編集できる改行にする。書き出しは下の break が `<br>` に戻す。 */
const cellBreaks: RemarkPlugin<[Record<string, unknown>], Root> = function () {
  return (tree) => visitCells(tree, (node) => node.type === "html" && /^<br\s*\/?>$/i.test(node.value) ? { type: "break" } : node);
};
type Handle = (node: any, parent: any, state: any, info: any) => string;
interface Extension { handlers?: Record<string, Handle>; extensions?: Extension[] }
const findParagraph = (list: Extension[]): Handle | undefined => list.reduce<Handle | undefined>((found, item) => item.handlers?.paragraph ?? findParagraph(item.extensions ?? []) ?? found, undefined);

const inCell = (state: { stack: string[] }) => state.stack.includes("tableCell");
const html = Object.assign(((node, _parent, state) => inCell(state) && commentText(node.value) !== null ? commentInCell(node.value) : node.value) as Handle, { peek: () => "<" });
const hardBreak: Handle = (node, parent, state, info) => inCell(state) ? "<br>" : defaultHandlers.break(node, parent, state, info);

/** 表示だけの CJK 変換を混ぜず、保存される木と書式を決める。 */
export function configureRichMarkdown(ctx: Ctx): void {
  let extensions: Extension[] = [];
  const capture: RemarkPlugin<[Record<string, unknown>], Root> = function () {
    const data = this.data() as { toMarkdownExtensions?: Extension[] };
    extensions = data.toMarkdownExtensions ??= [];
  };
  // Milkdown も段落の書き出しを差し替える。設定の側は必ず勝つので、書くときに向こうの物を探して渡す。
  const paragraph: Handle = (node, parent, state, info) => (findParagraph(extensions) ?? defaultHandlers.paragraph as Handle)(keepCommentsInline(node), parent, state, info);
  ctx.update(remarkGFMPlugin.options.key, (options) => ({ ...options, singleTilde: false, stringLength }));
  ctx.update(remarkStringifyOptionsCtx, (options) => ({ ...options, handlers: { ...options.handlers, html, break: hardBreak, paragraph }, bullet: "-" as const, emphasis: "*" as const, strong: "*" as const, fence: "`" as const, fences: true, listItemIndent: "one" as const }));
  // front matter も文字の node に残す。表示の CJK 変換は編集の木に掛けない。
  ctx.update(remarkPluginsCtx, (plugins) => [...plugins, { plugin: frontmatter, options: {} }, { plugin: cellBreaks, options: {} }, { plugin: capture, options: {} }]);
}
