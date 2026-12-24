import assert from "node:assert/strict";
import test from "node:test";
import { gridHtml, guessFormat, looksTabular, parseSeparated, readGrid, writeGrid, parseTsv, toCsv, toJson, toMarkdownTable, toTsv, transpose } from "../src/core/tableText.ts";
import { colorOf, colorsOf, withColors, columnName, fits, followHeaders, formatExtension, isExtension, parseExtension, rulesOf, withRule } from "../src/core/tableExtension.ts";
import { columnValues, compareValues, hiddenRows, noFilter, numberOf, passes, tableKeys, TableFilters } from "../src/core/tableFilter.ts";
import { findAll, nextIndex, pattern, replacement } from "../src/core/find.ts";
import { commentText } from "../src/core/comments.ts";
import { preserveUnchanged } from "../src/core/preserve.ts";
import { convert } from "../src/core/formats/index.ts";

test("タブ区切りは Excel と同じく、改行のあるセルだけを引用符で囲む", () => {
  const grid = [["a", 'x"y'], ['1 行\n"2" 行', "b"]];
  assert.equal(toTsv(grid), 'a\tx"y\r\n"1 行\n""2"" 行"\tb');
  assert.deepEqual(parseTsv(toTsv(grid) + "\r\n"), grid);
});
test("区切り文字の表の読み取り", () => {
  assert.deepEqual(parseTsv('"閉じない\tb'), [['"閉じない', "b"]]);
  assert.deepEqual(parseTsv("a\t\n\tb"), [["a", ""], ["", "b"]]);
  const grid = [["a,b", '"q"', " 空 "], ["改\n行", "", "z"]];
  assert.deepEqual(parseSeparated(toCsv(grid), ","), grid);
  assert.equal(looksTabular("a\tb\nc\td"), true);
  assert.equal(looksTabular("\tif x\n\t\ty"), false);
  assert.equal(looksTabular("a\tb\nただの文"), false);
});
test("ほかの形", () => {
  assert.deepEqual(transpose([["a", "b"], ["c"]], ""), [["a", "c"], ["b", ""]]);
  assert.equal(toMarkdownTable([["a|b", "c"], ["1\n2", "\\"]]), "| a\\|b | c |\n| --- | --- |\n| 1<br>2 | \\\\ |");
  assert.deepEqual(JSON.parse(toJson([["a", "a", ""], ["1", "2", "3"]])), [{ a: "1", a_2: "2", "列3": "3" }]);
  assert.match(gridHtml([["x<br>y"]]), /mso-data-placement:same-cell/);
});

const SOURCE = "<!-- mdkit_extension\ncoldef 本人の状況 select(fix, 調整残, 未着手)\ncoldef 確認 checkbox(済, 未)\n-->";
test("列の決まりを読んで、同じ形に書き戻す", () => {
  const found = parseExtension(SOURCE);
  assert.deepEqual(found.defs, [{ name: "本人の状況", kind: "select", choices: ["fix", "調整残", "未着手"] }, { name: "確認", kind: "checkbox", on: "済", off: "未" }]);
  assert.equal(formatExtension(found), SOURCE);
  assert.equal(isExtension(SOURCE), true);
  assert.equal(commentText(SOURCE), null);
  assert.equal(parseExtension("<!-- ふつうのコメント mdkit_extension -->"), null);
  assert.equal(commentText("<!-- ふつう -->"), "ふつう");
});
test("区切りや括弧を含む名前と値、知らない行を失わない", () => {
  const defs = [{ name: '列 "A" (select)', kind: "select", choices: ["a, b", "(c)", 'q"q', "d e"] }, { name: "空", kind: "checkbox", on: "x", off: "" }];
  const text = formatExtension({ defs, colors: [], rest: ["widths 1 2"] });
  assert.deepEqual(parseExtension(text), { defs, colors: [], rest: ["widths 1 2"] });
  assert.equal(formatExtension(withRule(null, ["x"], 0, { kind: "select", choices: ["a-->b"] })).match(/-->/g).length, 1);
});
test("引用符で囲んだ書き方も読む", () => assert.equal(parseExtension("<!--\n'''mdkit_extension\ncoldef a select(x, y)\n'''\n-->").defs[0].choices.length, 2));
test("見出しを替えると決まりも付いて行き、列を消すと外れる", () => {
  const found = parseExtension(SOURCE);
  assert.equal(followHeaders(found, ["本人の状況", "確認"], ["状況", "確認"]).defs[0].name, "状況");
  assert.deepEqual(followHeaders(found, ["本人の状況", "確認"], ["確認"]).defs.map((def) => def.name), ["確認"]);
  assert.equal(followHeaders(found, ["本人の状況", "確認"], ["x", "本人の状況", "確認"]), found);
  assert.equal(rulesOf(found, ["x", " 確認 "])[1].kind, "checkbox");
  const twice = withRule(withRule(null, ["a", "a"], 0, { kind: "checkbox", on: "1", off: "0" }), ["a", "a"], 1, { kind: "select", choices: ["z"] });
  assert.deepEqual(followHeaders(twice, ["a", "a"], ["a", "ab"]).defs.map((def) => def.name), ["a", "ab"]);
  assert.deepEqual(rulesOf(twice, ["a", "a"]).map((rule) => rule.kind), ["checkbox", "select"]);
  assert.equal(columnName("a\n b"), "a b");
  assert.equal(fits(found.defs[0], "違う"), false); assert.equal(fits(found.defs[0], ""), true);
});
test("列の決まりは表のすぐ後ろに付いたまま保存し、変換先には出さない", () => {
  const table = "| a |\n| - |\n| 1 |\n";
  assert.equal(preserveUnchanged(`${table}${SOURCE}\n\n後\n`, `| a |\n| - |\n| 2 |\n${SOURCE}\n\n後\n`).includes(`| 2 |\n${SOURCE}\n\n後\n`), true);
  assert.equal(convert(table + SOURCE, "markdown", "redmine").text.includes("mdkit_extension"), false);
});

const rows = [["りんご", "1,200"], ["みかん", "80"], ["", "900"], ["りんご", "¥50"]];
test("値の一覧と条件で絞り込む", () => {
  const apple = { ...noFilter, values: ["りんご"] }, big = { ...noFilter, conditions: [{ op: "ge", value: "100" }] };
  assert.deepEqual(hiddenRows(rows, [apple, undefined]), [false, true, true, false]);
  assert.deepEqual(hiddenRows(rows, [apple, big]), [false, true, true, true]);
  assert.deepEqual(columnValues(rows, [undefined, big], 0), [{ value: "りんご", count: 1 }, { value: "", count: 1 }]);
  assert.equal(passes({ values: null, join: "or", conditions: [{ op: "starts", value: "み" }, { op: "ends", value: "ご" }] }, "りんご"), true);
  assert.equal(passes({ ...noFilter, conditions: [{ op: "not-contains", value: "A" }] }, "xay"), false);
  assert.equal(passes({ ...noFilter, conditions: [{ op: "lt", value: "10" }] }, "文字"), false);
});
test("数は数の順、文字は文字の順", () => {
  assert.equal(numberOf("1,234.5"), 1234.5); assert.equal(numberOf("12%"), 12); assert.equal(numberOf("1,2"), null); assert.equal(numberOf("2026-01"), null);
  assert.deepEqual(["10", "9", "あ", "2月", "10月"].sort(compareValues), ["9", "10", "2月", "10月", "あ"]);
});
test("見出しや列が変わっても絞り込みを保つ", () => {
  const store = new TableFilters(), [a] = tableKeys([["x", "y"]]), [b] = tableKeys([["x", "z"]]);
  store.set(a, ["x", "y"], 1, { ...noFilter, values: ["1"] });
  store.move(a, b, ["x", "y"], ["x", "z"]);
  assert.deepEqual(store.of(b, ["x", "z"])[1].values, ["1"]);
  store.set(b, ["x", "z"], 1, noFilter);
  assert.equal(store.tables.size, 0);
  assert.equal(new Set(tableKeys([["x"], ["x"]])).size, 2);
});

const query = (text, more = {}) => ({ text, matchCase: false, word: false, regex: false, ...more });
test("検索の条件", () => {
  const count = (text, q) => findAll(text, pattern(q)).length;
  assert.equal(count("Abc abc a.c", query("abc")), 2);
  assert.equal(count("Abc abc a.c", query("abc", { matchCase: true })), 1);
  assert.equal(count("Abc abc a.c", query("a.c")), 1);
  assert.equal(count("Abc abc a.c", query("a.c", { regex: true })), 3);
  assert.equal(count("cat concat cat_x", query("cat", { word: true })), 1);
  assert.equal(pattern(query("(", { regex: true })), null);
  assert.equal(count("baaac😀", query("a*", { regex: true })), 1);
  assert.equal(count("a-b [x]/{y}", query("a-b [x]/{y}")), 1);
});
test("置換の文字と、次の一致", () => {
  const q = query("(\\w+)-(\\w+)", { regex: true }), [match] = findAll("ab-cd", pattern(q));
  assert.equal(replacement(q, "$2_$1$$\\n$3", match.groups), "cd_ab$\n$3");
  assert.equal(replacement(query("a"), "$1\\n", match.groups), "$1\\n");
  const found = [{ from: 0, to: 2 }, { from: 5, to: 7 }];
  assert.deepEqual([nextIndex(found, 0, 0, 1), nextIndex(found, 0, 2, 1), nextIndex(found, 5, 7, 1), nextIndex(found, 0, 2, -1), nextIndex([], 0, 0, 1)], [0, 1, 0, 1, -1]);
});
test("形式を選んだ書き出しと読み取り", () => {
  const grid = [["名前", "数"], ["り,ん", "1\n2"]], base = { breaks: "keep", transpose: false }, read = { format: "auto", transpose: false, trim: true };
  for (const format of ["tsv", "csv", "markdown", "json"]) assert.deepEqual(readGrid(writeGrid(grid, { ...base, format }), read), grid, format);
  assert.equal(writeGrid(grid, { format: "aligned", breaks: "keep", transpose: false }), "名前   数\nり,ん  1 2");
  assert.equal(writeGrid(grid, { format: "tsv", breaks: "space", transpose: true }), "名前\tり,ん\r\n数\t1 2");
  assert.deepEqual(readGrid("a   b\nc   d", read), [["a", "b"], ["c", "d"]]);
  assert.deepEqual(readGrid("a\nb\n", read), [["a"], ["b"]]);
  assert.equal(guessFormat("こんにちは、世界"), "lines");
  assert.equal(readGrid("{", { ...read, format: "json" }), null);
});

test("色の条件を読み書きし、上から最初に合った色にする", () => {
  const source = "<!-- mdkit_extension\ncolordef 件数 number(> 100) red\ncolordef 件数 number(= 10) #ffd0d0\ncolordef 件数 number(< -1.5) blue\ncolordef 状況 equals(fix) green\ncolordef 状況 contains(\"調(整)\") yellow\ncolordef 状況 equals(\"\") gray\n-->";
  const found = parseExtension(source), [count, state] = colorsOf(found, ["件数", "状況"]);
  assert.equal(formatExtension(found), source); assert.deepEqual(found.rest, []);
  assert.deepEqual(["1,200", "101", "100", "10.0", "¥10", "-2", "abc", ""].map((text) => colorOf(count, text)), ["red", "red", null, "#ffd0d0", "#ffd0d0", "blue", null, null]);
  assert.deepEqual(["fix", "FIX", "fix済", "再調(整)中", "", "ほか"].map((text) => colorOf(state, text)), ["green", "green", null, "yellow", "gray", null]);
  assert.deepEqual(withColors(found, ["件数", "状況"], 0, []).colors.length, 3);
  assert.deepEqual(followHeaders(found, ["件数", "状況"], ["数", "状況"]).colors.map((mark) => mark.name), ["数", "数", "数", "状況", "状況", "状況"]);
  assert.equal(followHeaders(found, ["件数", "状況"], ["状況"]).colors.length, 3);
});
test("読めない色の行は残し、色として当てない", () => {
  const bad = ["colordef a equals(x) url(x)", "colordef a equals(x) constructor", "colordef a number(> x) red", "colordef a contains() red", "colordef a equals(x) #12"];
  const found = parseExtension(`<!-- mdkit_extension\n${bad.join("\n")}\n-->`);
  assert.deepEqual(found, { defs: [], colors: [], rest: bad });
});
test("打っている途中で隣と同じ見出しになっても、決まりは自分の列に残る", () => {
  let found = withColors(withRule(null, ["状", "状況"], 0, { kind: "select", choices: ["x"] }), ["状", "状況"], 1, [{ op: "equals", value: "y", color: "red" }]);
  for (const [a, b] of [[["状", "状況"], ["状況", "状況"]], [["状況", "状況"], ["状況x", "状況"]]]) found = parseExtension(formatExtension(followHeaders(found, a, b)));
  assert.deepEqual(rulesOf(found, ["状況x", "状況"]).map((rule) => rule?.kind), ["select", undefined]);
  assert.deepEqual(colorsOf(found, ["状況x", "状況"]).map((marks) => marks.length), [0, 1]);
  assert.deepEqual(colorsOf(withColors(null, ["a", "a"], 1, [{ op: "contains", value: "x", color: "red" }]), ["a", "a"]).map((marks) => marks.length), [0, 1]);
});
