import assert from "node:assert/strict";
import test from "node:test";
import { Editor, defaultValueCtx, editorStateCtx, serializerCtx, parserCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { history } from "@milkdown/kit/plugin/history";
import { undo } from "@milkdown/kit/prose/history";
import { TextSelection } from "@milkdown/kit/prose/state";
import { CellSelection } from "@milkdown/kit/prose/tables";
import { $prose } from "@milkdown/kit/utils";
import { configureRichMarkdown, matterNodes, tableWithRules } from "../src/react/richMarkdown.ts";
import { cellStruck, cellText, cellsOf, clearCells, insertTable, pasteCells, rowTexts, selectedCells, setCellText, sortRows } from "../src/react/tableCells.ts";
import { hiddenHere, richTables, tableInfos } from "../src/react/richTables.ts";
import { pasteAs, pasteTable } from "../src/react/richPaste.ts";
import { replaceMatches, richMatches } from "../src/react/richFind.ts";
import { styleOfKey, stylesOf, toggleStyle } from "../src/react/textStyles.ts";
import { editTable } from "../src/react/tableCommands.ts";
import { TableFilters, compareValues, noFilter } from "../src/core/tableFilter.ts";
import { formatExtension, withRule } from "../src/core/tableExtension.ts";
import { pattern } from "../src/core/find.ts";
import { toTsv } from "../src/core/tableText.ts";

const RULES = "<!-- mdkit_extension\ncoldef 状況 select(fix, 未着手)\ncoldef 確認 checkbox(済, 未)\n-->";
const DOC = `前\n\n| 状況   | 確認 | 数 |\n| ------ | ---- | -- |\n| fix    | 済   | 10 |\n| 未着手 | 未   | 9  |\n| fix    | 未   | 2  |\n${RULES}\n\n後\n`;
async function fixture(text) {
  const filters = new TableFilters();
  const editor = await Editor.make().enableView(false).config((ctx) => { ctx.set(defaultValueCtx, text); configureRichMarkdown(ctx); })
    .use(commonmark).use(gfm).use(tableWithRules).use(matterNodes).use(history).use($prose(() => richTables(filters, {}))).create();
  const f = { filters, state: editor.ctx.get(editorStateCtx), parse: editor.ctx.get(parserCtx), text: () => editor.ctx.get(serializerCtx)(f.state.doc),
    run(tr) { f.state = f.state.applyTransaction(tr).state; },
    cell(row, col) { const info = tableInfos(f.state)[0]; let pos = info.pos + 1; for (let y = 0; y < row; y++) pos += info.node.child(y).nodeSize; pos++; for (let x = 0; x < col; x++) pos += info.node.child(row).child(x).nodeSize; return pos; },
    caret(row, col) { f.run(f.state.tr.setSelection(TextSelection.near(f.state.doc.resolve(f.cell(row, col) + 2)))); },
    select(a, b) { f.run(f.state.tr.setSelection(CellSelection.create(f.state.doc, f.cell(...a), f.cell(...b)))); },
    rows: () => rowTexts(tableInfos(f.state)[0].node), end: () => editor.destroy() };
  return f;
}
const run = (name, text, body) => test(name, async () => { const f = await fixture(text); try { await body(f); } finally { await f.end(); } });

run("列の決まりは表に付き、同じ文字で書き戻る", DOC, (f) => {
  assert.equal(f.text(), DOC);
  assert.deepEqual(tableInfos(f.state)[0].rules.map((rule) => rule?.kind), ["select", "checkbox", undefined]);
  assert.equal(f.state.doc.childCount, 3);
});
run("見出しを直すと決まりも付いて行き、1 回で元に戻る", DOC, (f) => {
  f.run(setCellText(f.state, f.cell(0, 1), "確認済み"));
  assert.match(f.text(), /coldef 確認済み checkbox/);
  undo(f.state, (tr) => f.run(tr));
  assert.equal(f.text(), DOC);
  f.caret(1, 0); f.run(editTable(f.state, "delete-col"));
  assert.doesNotMatch(f.text(), /coldef 状況/); assert.match(f.text(), /coldef 確認/);
});
run("決まりを外すとコメントごと消える", DOC, (f) => {
  const info = tableInfos(f.state)[0];
  const next = withRule(withRule(info.extension, info.headers, 0, null), info.headers, 1, null);
  f.run(f.state.tr.setNodeAttribute(info.pos, "extension", formatExtension(next)));
  assert.doesNotMatch(f.text(), /mdkit_extension/);
});
run("貼り付けは左上から埋め、足りない行と列を足す", DOC, (f) => {
  f.caret(3, 2);
  f.run(pasteTable(f.state, { text: 'a\tb\r\n"1\n2"\tc\r\n', html: "" }));
  assert.deepEqual(f.rows()[3], ["fix", "未", "a", "b"]); assert.deepEqual(f.rows()[4], ["", "", "1\n2", "c"]);
  assert.match(f.text(), /1<br>2/);
  assert.equal(toTsv(selectedCells(f.state, []).map((row) => row.map(cellText))), 'a\tb\r\n"1\n2"\tc');
});
run("1 つのセルは選んだ範囲の全部に入り、整数倍なら繰り返す", DOC, (f) => {
  f.select([1, 0], [2, 1]); f.run(pasteTable(f.state, { text: "x", html: "" }));
  assert.deepEqual(f.rows().slice(1, 3).map((row) => row.slice(0, 2)), [["x", "x"], ["x", "x"]]);
  f.select([0, 0], [3, 0]); f.run(pasteTable(f.state, { text: "1\r\n2\r\n", html: "" }));
  assert.deepEqual(f.rows().map((row) => row[0]), ["1", "2", "1", "2"]);
});
run("何行もの文字は、表を割らずにセルの中の改行にする", DOC, (f) => {
  f.caret(1, 2); f.run(pasteTable(f.state, { text: "a\n\n- b", html: "" }));
  assert.equal(f.state.doc.childCount, 3); assert.match(f.rows()[1][2], /a\n\n- b/);
  assert.equal(pasteTable(f.state, { text: "**一行**", html: "" }), null);
});
run("絞り込み中は、見えている行だけを写し、書き、消す", DOC, (f) => {
  const info = tableInfos(f.state)[0];
  f.filters.set(info.key, info.headers, 0, { ...noFilter, values: ["fix"] });
  f.run(f.state.tr.setMeta("mdkit-tables$", true));
  assert.deepEqual(hiddenHere(f.state), []);
  f.caret(1, 0);
  assert.deepEqual(hiddenHere(f.state), [false, false, true, false]);
  f.select([1, 2], [3, 2]);
  assert.deepEqual(selectedCells(f.state, hiddenHere(f.state)).map((row) => cellText(row[0])), ["10", "2"]);
  f.run(pasteCells(f.state, cellsOf(f.state.schema, [["あ"], ["い"]]), hiddenHere(f.state)));
  assert.deepEqual(f.rows().map((row) => row[2]), ["数", "あ", "9", "い"]);
  f.select([1, 2], [3, 2]); f.run(clearCells(f.state, hiddenHere(f.state)));
  assert.deepEqual(f.rows().map((row) => row[2]), ["数", "", "9", ""]);
  // 値を変えても、足しても、目の前の行は消えない。
  f.run(setCellText(f.state, f.cell(1, 0), "未着手")); f.caret(1, 0); f.run(editTable(f.state, "row-below"));
  assert.deepEqual(hiddenHere(f.state), [false, false, false, true, false]);
  // カーソルは隠れた行を飛び越す。
  f.caret(2, 0); f.run(f.state.tr.setSelection(TextSelection.near(f.state.doc.resolve(f.cell(3, 0) + 2))));
  assert.equal(f.state.selection.$from.index(f.state.selection.$from.depth - 3), 4);
});
run("並べ替えは数の順で、同じ値と空のセルの順を保つ", DOC, (f) => {
  f.run(sortRows(f.state, tableInfos(f.state)[0].pos, 2, compareValues, 1));
  assert.deepEqual(f.rows().map((row) => row[2]), ["数", "2", "9", "10"]);
});
run("形式を選んだ貼り付け", "本文\n", (f) => {
  f.run(f.state.tr.setSelection(TextSelection.create(f.state.doc, 3)));
  const at = (mode, text) => { const tr = pasteAs(f.state, { text, html: "" }, mode, f.parse); const before = f.state; f.run(tr); const out = f.text(); f.state = before; return out; };
  assert.match(at("table", "a,b\nc,d"), /本文\n\n\| a +\| b +\|/);
  assert.equal(at("plain", "**x**"), "本文\\*\\*x\\*\\*\n");
  assert.equal(at("markdown", "**x**"), "本文**x**\n");
  assert.match(at("code", "a\nb"), /```\na\nb\n```/);
  assert.match(at("quote", "a"), /> a/);
  f.run(insertTable(f.state, cellsOf(f.state.schema, [["h"]])));
  assert.deepEqual(f.rows(), [["h"], [""]]);
});
run("検索は段落の中で装飾をまたぎ、画像はまたがない。置換は装飾を保つ", "あ**い**う ![x](y.png)え\n\n| a |\n| - |\n| いう |\n\n```\nい\n```\n", (f) => {
  const query = { text: "いう", matchCase: false, word: false, regex: false }, found = richMatches(f.state.doc, pattern(query));
  assert.equal(found.length, 2);
  f.run(replaceMatches(f.state, query, found, "か"));
  assert.match(f.text(), /あ\*\*か\*\* !/); assert.match(f.text(), /\| か/);
  assert.equal(richMatches(f.state.doc, pattern({ ...query, text: " .え", regex: true })).length, 0);
});
const STYLED = "| 状況 |\n| --- |\n| ~~fix~~ |\n| <u>fix</u> |\n| **[fix](https://a.example)** |\n| fi**x** |\n| ~~fix~~<!-- @_[me](2026-12-24 10:00)<br>メモ --> |\n| a<u>b</u> |\n<!-- mdkit_extension\ncoldef 状況 select(fix, 済)\ncolordef 状況 equals(fix) green\n-->\n";
run("書式と HTML のタグは値に数えず、選び直しても残す", STYLED, (f) => {
  assert.deepEqual(f.rows().slice(1).map((row) => row[0]), ["fix", "fix", "fix", "fix", "fix", "ab"]);
  for (let row = 1; row <= 6; row++) f.run(setCellText(f.state, f.cell(row, 0), "済"));
  const lines = f.text().split("\n").slice(2, 8).map((line) => line.replace(/^\| | *\|$/g, ""));
  assert.deepEqual(lines, ["~~済~~", "<u>済</u>", "**[済](https://a.example)**", "済", "~~済~~<!-- @_[me](2026-12-24 10:00)<br>メモ -->", "済"]);
  f.run(setCellText(f.state, f.cell(5, 0), ""));
  assert.match(f.text(), /\| <!-- @_\[me\]/);
  assert.match(f.text(), /colordef 状況 equals\(fix\) green/);
});

run("値の全部を取り消したセルだけを見分ける", "| a |\n| - |\n| ~~fix~~ |\n| ~~fi~~x |\n| <del>fix</del> |\n| <s>a</s> ~~b~~ |\n| ~~**fix**~~<!-- @_[me](2026-12-24 10:00)<br>メモ --> |\n|  |\n| <u>fix</u> |\n", (f) => {
  const table = tableInfos(f.state)[0].node;
  assert.deepEqual(Array.from({ length: 8 }, (_, row) => cellStruck(table.child(row).child(0))), [false, true, false, true, true, true, false, false]);
});
run("選んだ文字の装飾を、見えているとおりに切り替える", "**ab** **c**d `e`\n", (f) => {
  const pick = (from, to) => f.run(f.state.tr.setSelection(TextSelection.create(f.state.doc, from, to)));
  const press = (name) => toggleStyle(f.state, name, (tr) => f.run(tr));
  pick(1, 3); assert.deepEqual(stylesOf(f.state), ["strong"]);
  pick(1, 5); assert.deepEqual(stylesOf(f.state), ["strong"], "間の空白は数えない");
  pick(1, 6); assert.deepEqual(stylesOf(f.state), []);
  press("strong"); assert.deepEqual(stylesOf(f.state), ["strong"], "一部だけなら全部に付く");
  press("strong"); assert.equal(f.text(), "ab cd `e`\n");
  press("strike_through"); assert.equal(f.text(), "~~ab cd~~ `e`\n");
  press("inlineCode"); assert.deepEqual(stylesOf(f.state), ["inlineCode"]);
  pick(7, 8); assert.deepEqual(stylesOf(f.state), ["inlineCode"]);
  press("inlineCode"); assert.deepEqual(stylesOf(f.state), []);
  pick(2, 2); press("emphasis"); assert.ok(stylesOf(f.state).includes("emphasis"), "次に打つ文字");
});
test("装飾のキー", () => {
  const key = (name, extra = {}) => styleOfKey({ key: name, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, isComposing: false, ...extra });
  assert.deepEqual([key("b"), key("i"), key("e"), key("X", { shiftKey: true }), key("x"), key("b", { shiftKey: true }), key("b", { isComposing: true })], ["strong", "emphasis", "inlineCode", "strike_through", null, null, null]);
});
