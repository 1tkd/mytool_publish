import assert from "node:assert/strict";
import test from "node:test";
import { compareSheets } from "../../src/core/diagrams/compare.ts";

const box = (id, more = {}) => ({ id: `n:${id}`, kind: "箱", label: id, shape: "box", main: "name", fields: [{ id: "name", label: "名前", type: "text", value: id }, { id: "size", label: "大きさ", type: "number", value: "1" }], ...more });
const line = (from, to, text = "") => ({ id: `e:${from}>${to}`, kind: "線", label: text, shape: "line", from: `n:${from}`, to: `n:${to}`, fields: [{ id: "text", label: "文字", type: "text", value: text }] });
const sheet = (items, title = "") => ({ items, fields: [{ id: "title", label: "題", type: "text", value: title }], adds: [] });
const marks = (changes) => Object.fromEntries(changes.items);

test("足した物・変えた物・消えた物を、項目ごとに出す", () => {
  const big = box("B"); big.fields[1].value = "9";
  const changes = compareSheets(sheet([box("A"), box("B"), line("A", "B"), box("X"), line("A", "X")]), sheet([box("A"), big, line("A", "B", "次"), line("B", "A")]));
  assert.deepEqual(marks(changes), { "n:B": "change", "e:A>B": "change", "e:B>A": "add" });
  assert.deepEqual(changes.removed.map((item) => item.label), ["X", ""]);
});
test("並びだけの違いは数えず、題の違いは図全体の違いにする", () => {
  const changes = compareSheets(sheet([box("A"), box("B")]), sheet([box("B"), box("A")], "題"));
  assert.equal(changes.items.size + changes.removed.length, 0);
  assert.equal(changes.whole, true);
});
test("名前だけを替えた物は、消えて増えたのではなく「変更」にする", () => {
  const old = box("A"); old.fields[1].value = "5";
  const now = box("新しい名前"); now.fields[1].value = "5";
  const changes = compareSheets(sheet([old, box("B")]), sheet([now, box("B")]));
  assert.deepEqual(marks(changes), { "n:新しい名前": "change" });
  assert.equal(changes.removed.length, 0);
});
