import type { Root, RootContent } from "mdast";
import type { OutlineTarget } from "../src/react/position.ts";
import { parse } from "../src/core/markdown.ts";

export const labels = { files: "ファイル", outline: "アウトライン", view: "表示" };
export type Panel = keyof typeof labels;
export const sides = ["left", "right"] as const;
export type Side = typeof sides[number];
export type Layout = Record<Side, Panel[]>;

export function readLayout(raw: string | null): Layout {
  const panels = Object.keys(labels) as Panel[];
  try {
    const layout = JSON.parse(raw ?? "null");
    if (Array.isArray(layout?.left) && Array.isArray(layout?.right)) {
      const all = [...layout.left, ...layout.right];
      if (all.length === panels.length && panels.every((id) => all.includes(id))) return layout;
    }
  } catch { /* 古い設定や破損した設定は初期配置に戻す */ }
  return { left: panels, right: [] };
}

export function movePanel(layout: Layout, panel: Panel, side: Side, before?: Panel): Layout {
  const next = { left: layout.left.filter((id) => id !== panel), right: layout.right.filter((id) => id !== panel) };
  const index = before ? next[side].indexOf(before) : -1;
  next[side].splice(index < 0 ? next[side].length : index, 0, panel);
  return next;
}

export interface OutlineEntry { depth: number; line: number; title: string; target?: OutlineTarget }

function plain(node: RootContent): string {
  if ("children" in node) return node.children.map(plain).join("");
  if ("alt" in node) return node.alt ?? "";
  if (node.type === "break" || (node.type === "html" && /^<br\s*\/?>$/i.test(node.value))) return " ";
  return node.type === "text" || node.type === "inlineCode" || node.type === "code" ? node.value : "";
}
function label(node?: RootContent) {
  return node ? plain(node).replace(/\s+/g, " ").trim() : "";
}
export function outline(text: string, detailed = false): OutlineEntry[] {
  const result: OutlineEntry[] = [];
  let heading = 0, rowIndex = 0, itemIndex = 0;
  function visit(node: Root | RootContent, nesting = 0) {
    if (node.type === "heading" && node.position) {
      heading = node.depth;
      result.push({ depth: heading, line: node.position.start.line, title: label(node) || "（見出し）" });
      return;
    }
    if (node.type === "table") {
      if (detailed) node.children.forEach((row, i) => {
        const target: OutlineTarget = { kind: i === 0 ? "table" : "row", index: rowIndex++ };
        const title = label(row.children[0]) || (i === 0 ? "（表）" : "（空欄）");
        result.push({ target, depth: heading + nesting + (i === 0 ? 1 : 2), line: row.position!.start.line, title });
      });
      return;
    }
    if (detailed && node.type === "listItem" && node.position) {
      const first = node.children[0];
      const title = first?.type === "list" || first?.type === "table" ? "" : label(first);
      const target: OutlineTarget = { kind: "item", index: itemIndex++ };
      result.push({ target, depth: heading + nesting + 1, line: node.position.start.line, title: title || "（項目）" });
      nesting++;
    }
    if ("children" in node) node.children.forEach((child) => visit(child, nesting));
  }
  visit(parse(text));
  return result;
}
