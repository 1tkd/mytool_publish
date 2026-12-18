import type { Ctx } from "@milkdown/kit/ctx";
import { editorViewCtx } from "@milkdown/kit/core";
import { Fragment, type Node as ProseNode } from "@milkdown/kit/prose/model";
import { isInTable, selectedRect } from "@milkdown/kit/prose/tables";
import { callCommand } from "@milkdown/kit/utils";
import { addRowBeforeCommand, addRowAfterCommand, selectRowCommand, selectColCommand, selectTableCommand, deleteSelectedCellsCommand } from "@milkdown/kit/preset/gfm";

function exchangeFirstRows(ctx: Ctx) {
  const view = ctx.get(editorViewCtx);
  const { table, tableStart } = selectedRect(view.state);
  const header = table.child(0);
  const next = table.child(1);
  const cells = (target: ProseNode, source: ProseNode) => {
    const result: ProseNode[] = [];
    target.forEach((cell, _offset, index) => result.push(cell.copy(source.child(index).content)));
    return target.copy(Fragment.fromArray(result));
  };
  view.dispatch(view.state.tr.replaceWith(tableStart, tableStart + header.nodeSize + next.nodeSize, [cells(header, next), cells(next, header)]));
}

/** GFM は先頭の見出し行が必須。既定の before は先頭で何もしないので、見出しを次の行へ移す。 */
export function addRowAbove(ctx: Ctx): void {
  const view = ctx.get(editorViewCtx);
  if (!isInTable(view.state)) return;
  if (selectedRect(view.state).top !== 0) { callCommand(addRowBeforeCommand.key)(ctx); return; }
  callCommand(selectRowCommand.key, { index: 0 })(ctx);
  callCommand(addRowAfterCommand.key)(ctx);
  exchangeFirstRows(ctx);
}

export function deleteTablePart(ctx: Ctx, kind: "row" | "col" | "table"): void {
  const view = ctx.get(editorViewCtx);
  if (!isInTable(view.state)) return;
  const rect = selectedRect(view.state);
  if (kind === "row") {
    // 見出しだけの表は保存できない。最後の本文行まで削るときは表を外す。
    if (rect.table.childCount <= 2) callCommand(selectTableCommand.key)(ctx);
    else if (rect.top === 0) { exchangeFirstRows(ctx); callCommand(selectRowCommand.key, { index: 1 })(ctx); }
    else callCommand(selectRowCommand.key, { index: rect.top })(ctx);
  } else if (kind === "col") callCommand(selectColCommand.key, { index: rect.left })(ctx);
  else callCommand(selectTableCommand.key)(ctx);
  callCommand(deleteSelectedCellsCommand.key)(ctx);
}
