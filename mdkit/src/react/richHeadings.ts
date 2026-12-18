import rehypeSlug from "rehype-slug";
import type { Element, Root } from "hast";
import { Plugin } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import type { Node } from "@milkdown/kit/prose/model";

/** 表示と同じ slug と重複番号にする。名前は必ず文書用の接頭辞で閉じる。 */
export function richHeadings(): Plugin {
  let previous: Node | null = null;
  let decorations = DecorationSet.empty;
  return new Plugin({ props: { decorations(state) {
    if (previous === state.doc) return decorations;
    previous = state.doc;
    const headings: { node: Node; pos: number }[] = [];
    state.doc.descendants((node, pos) => { if (node.type.name === "heading") headings.push({ node, pos }); });
    const tree: Root = { type: "root", children: headings.map(({ node }): Element => ({
      type: "element", tagName: `h${node.attrs.level}`, properties: {}, children: [{ type: "text", value: node.textContent }],
    })) };
    rehypeSlug()(tree);
    decorations = DecorationSet.create(state.doc, tree.children.flatMap((node, index) => node.type === "element"
      ? [Decoration.node(headings[index].pos, headings[index].pos + headings[index].node.nodeSize, { id: `user-content-${node.properties.id}` })] : []));
    return decorations;
  } } });
}
