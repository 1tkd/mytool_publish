import type { Root, RootContent } from "hast";

/** 消毒の後に位置を付ける。本文の HTML に書かれた data-line は信用しない。 */
export function rehypeSourceLines() {
  return (tree: Root) => {
    const visit = (node: Root | RootContent) => {
      if (node.type === "element" && node.position) node.properties["data-line"] = node.position.start.line;
      if ("children" in node) node.children.forEach(visit);
    };
    visit(tree);
  };
}
