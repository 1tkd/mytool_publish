import type { Ctx } from "@milkdown/kit/ctx";
import { remarkPluginsCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import { $node } from "@milkdown/kit/utils";
import remarkFrontmatter from "remark-frontmatter";
import type { Plugin as RemarkPlugin } from "unified";
import type { Root } from "mdast";
import { remarkGFMPlugin } from "@milkdown/kit/preset/gfm";
import { stringLength } from "../core/markdown.ts";

const frontmatter: RemarkPlugin<[Record<string, unknown>], Root> = function () { return remarkFrontmatter.call(this, ["yaml", "toml"]); };
export const matterNodes = ["yaml", "toml"].map((kind) => $node(kind, () => ({
  group: "block", atom: true, attrs: { value: { default: "" } },
  toDOM: (node) => ["pre", { class: "mdk-frontmatter" }, String(node.attrs.value)],
  parseMarkdown: { match: (node) => node.type === kind, runner: (state, node, type) => { state.addNode(type, { value: node.value }); } },
  toMarkdown: { match: (node) => node.type.name === kind, runner: (state, node) => { state.addNode(kind, undefined, node.attrs.value); } },
})));

/** 表示だけの CJK 変換を混ぜず、保存される木と書式を決める。 */
export function configureRichMarkdown(ctx: Ctx): void {
  ctx.update(remarkGFMPlugin.options.key, (options) => ({ ...options, singleTilde: false, stringLength }));
  ctx.update(remarkStringifyOptionsCtx, (options) => ({ ...options, bullet: "-" as const, emphasis: "*" as const, strong: "*" as const, fence: "`" as const, fences: true, listItemIndent: "one" as const }));
  // front matter も文字の node に残す。表示の CJK 変換は編集の木に掛けない。
  ctx.update(remarkPluginsCtx, (plugins) => [...plugins, { plugin: frontmatter, options: {} }]);
}
