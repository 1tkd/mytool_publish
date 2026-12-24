import type { Ctx } from "@milkdown/kit/ctx";
import { remarkPluginsCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import { $node } from "@milkdown/kit/utils";
import { tableSchema } from "@milkdown/kit/preset/gfm";
import remarkFrontmatter from "remark-frontmatter";
import type { Plugin as RemarkPlugin } from "unified";
import type { Html, Root, RootContent } from "mdast";
import { defaultHandlers } from "mdast-util-to-markdown";
import { remarkGFMPlugin } from "@milkdown/kit/preset/gfm";
import { stringLength, visitCells } from "../core/markdown.ts";
import { isExtension } from "../core/tableExtension.ts";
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

/** 表のすぐ後ろにある列の決まりを、表そのものに持たせる。別の node のままだと、表だけ動かしたときに置いて行かれる。 */
const tableRules: RemarkPlugin<[Record<string, unknown>], Root> = function () {
  const rule = (node: RootContent | undefined): Html | null => {
    // Milkdown は最上位の HTML を段落に包むことがある。
    const html = node?.type === "paragraph" && node.children.length === 1 ? node.children[0] : node;
    return html?.type === "html" && isExtension(html.value) ? html : null;
  };
  return (tree) => {
    const visit = (parent: { children: RootContent[] }) => {
      parent.children = parent.children.filter((node, index, all) => {
        if ("children" in node && node.type !== "table") visit(node as { children: RootContent[] });
        const previous = all[index - 1], found = previous?.type === "table" ? rule(node) : null;
        if (found) (previous as { mdkitExtension?: string }).mdkitExtension = found.value;
        return !found;
      });
    };
    visit(tree);
  };
};
/** gfm の後に使う。列の決まりを属性に持つ表。 */
export const tableWithRules = tableSchema.extendSchema((previous) => (ctx) => {
  const base = previous(ctx);
  return {
    ...base,
    attrs: { ...base.attrs, extension: { default: "" } },
    parseDOM: [{ tag: "table", getAttrs: (dom) => ({ extension: isExtension((dom as HTMLElement).dataset.mdkitExtension ?? "") ? (dom as HTMLElement).dataset.mdkitExtension : "" }) }],
    toDOM: (node) => ["table", node.attrs.extension ? { "data-mdkit-extension": node.attrs.extension } : {}, ["tbody", 0]],
    parseMarkdown: { ...base.parseMarkdown, runner: (state, node, type) => {
      const align = node.align as unknown[];
      state.openNode(type, { extension: node.mdkitExtension ?? "" });
      state.next((node.children as object[]).map((row, index) => ({ ...row, align, isHeader: index === 0 })) as never);
      state.closeNode();
    } },
    toMarkdown: { ...base.toMarkdown, runner: (state, node) => { base.toMarkdown.runner(state, node); if (node.attrs.extension) state.addNode("html", undefined, node.attrs.extension); } },
  };
});
/** 決まりは表の次の行に続ける。空行を挟むと、別のコメントに見える。 */
const joinRules = (left: { type: string }, right: { type: string; value?: string }) => left.type === "table" && right.type === "html" && isExtension(right.value ?? "") ? 0 : undefined;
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
  ctx.update(remarkStringifyOptionsCtx, (options) => ({ ...options, handlers: { ...options.handlers, html, break: hardBreak, paragraph }, bullet: "-" as const, emphasis: "*" as const, strong: "*" as const, fence: "`" as const, fences: true, listItemIndent: "one" as const, join: [...(options.join ?? []), joinRules as never] }));
  // front matter も文字の node に残す。表示の CJK 変換は編集の木に掛けない。
  ctx.update(remarkPluginsCtx, (plugins) => [...plugins, { plugin: frontmatter, options: {} }, { plugin: cellBreaks, options: {} }, { plugin: tableRules, options: {} }, { plugin: capture, options: {} }]);
}
