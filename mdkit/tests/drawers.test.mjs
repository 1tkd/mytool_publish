import test from "node:test";
import assert from "node:assert/strict";
import { movePanel, outline, readLayout } from "../app/drawers.ts";
import { headerOffset } from "../src/react/tableHeader.ts";
import { documentFileName, validName } from "../src/core/names.ts";
import { documentName } from "../app/types.ts";
import { pendingDrafts, setDraft, clearDraft } from "../src/react/drafts.ts";

test("両側への移動と並べ替えでパネルは重複せず、空の側も復元できる", () => {
  const initial = readLayout(null);
  const right = movePanel(initial, "outline", "right");
  assert.deepEqual(right, { left: ["files", "view"], right: ["outline"] });
  const end = movePanel(movePanel(right, "files", "right", "outline"), "view", "right");
  assert.deepEqual(end, { left: [], right: ["files", "outline", "view"] });
  assert.deepEqual(readLayout(JSON.stringify(end)), end);
  assert.deepEqual(movePanel(right, "outline", "left", "view"), initial);
  assert.deepEqual(movePanel(initial, "view", "left", "files").left, ["view", "files", "outline"]);
  for (const invalid of ["{", "{}", '{"left":["view","view","files"],"right":[]}']) assert.deepEqual(readLayout(invalid), initial);
});

test("見出しを行番号で区別し、装飾・コードブロック・前付けを処理する", () => {
  assert.deepEqual(outline(["---","title: first","---","表題","===","","## **同じ** [名前](ref.md)","~~~","# code","~~~","## 同じ 名前"].join("\r\n")), [
    { depth: 1, line: 4, title: "表題" }, { depth: 2, line: 7, title: "同じ 名前" }, { depth: 2, line: 11, title: "同じ 名前" },
  ]);
});

test("詳細では入れ子のリストと表の先頭列だけを文書順に並べる", () => {
  const md = ["# 開発", "", "- 親", "  - 子", "    続き", "", "| 名称 | 値 |", "| --- | --- |",
    "| **A**<br>改行 | 123 |", "| | 秘密 |", "| [A](link.md) | 123 |", "", "1. 番号", "",
    "| 名前 | 個数 |", "|---|---|", "| A | 456 |", "", "~~~", "- コード", "~~~"].join("\n");
  assert.equal(outline(md).length, 1);
  assert.deepEqual(outline(md, true).map(({ title, depth, line, target }) => [title, depth, line, target?.kind, target?.index]), [
    ["開発", 1, 1, undefined, undefined],
    ["親", 2, 3, "item", 0], ["子 続き", 3, 4, "item", 1],
    ["名称", 2, 7, "table", 0], ["A 改行", 3, 9, "row", 1], ["（空欄）", 3, 10, "row", 2], ["A", 3, 11, "row", 3],
    ["番号", 2, 13, "item", 2], ["名前", 2, 15, "table", 4], ["A", 3, 17, "row", 5],
  ]);
});

test("表ヘッダーの移動は本文上端から表の下端までに収まる", () => {
  assert.equal(headerOffset(18, 400, 42), 0);
  assert.equal(headerOffset(-67.5, 400, 42), 67.5);
  assert.equal(headerOffset(-380, 400, 42), 358);
  assert.equal(headerOffset(-16, 42, 42), 0);
});

test("拡張子がない場合だけ .md を補い、txt も文書として扱う", () => {
  assert.equal(documentFileName("メモ"), "メモ.md");
  for (const name of ["a.md", "a.MD", "a.b.txt", "a.log"]) assert.equal(documentFileName(name), name);
  for (const invalid of ["", "aux", "bad.", "a/b"]) assert.equal(validName(documentFileName(invalid)), false);
  assert.equal(documentName("a.TXT"), true);
});

test("終了確認は編集中の文書を最後にし、途中で取り消せるよう下書きを保持する", () => {
  setDraft("a", { text: "A" }); setDraft("b", { text: "B" });
  assert.deepEqual(pendingDrafts("a").map(([id]) => id), ["b", "a"]);
  assert.equal(pendingDrafts("b").length, 2);
  clearDraft("a"); clearDraft("b");
});
