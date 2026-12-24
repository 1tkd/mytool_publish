import assert from "node:assert/strict";
import test from "node:test";
import { countChanges, diffTexts, matches, parseUnifiedDiff } from "../src/core/diff.ts";
import { blockLines, lineAt, orderedSpans, yOf } from "../src/react/position.ts";
import { noTrail, step, stepOfButton, stepOfKey, visit } from "../app/history.ts";

const lines = (file) => file.hunks.flatMap((hunk) => hunk.lines);
const side = (file, kind) => lines(file).filter((line) => line.kind !== kind).map((line) => line.text + (line.noEol ? "" : "\n")).join("");

test("差分の前と後をつなぐと、どんな変え方でも元の 2 つの本文に戻る", () => {
  let seed = 7;
  const random = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let round = 0; round < 400; round++) {
    const make = () => Array.from({ length: random(12) }, () => "あいうえ"[random(4)]).join("\n") + (random(2) ? "\n" : "");
    const [a, b] = [make(), make()];
    const file = diffTexts(a, b);
    if (a === b) assert.equal(file.hunks.length, 0);
    else { assert.equal(side(file, "add"), a); assert.equal(side(file, "del"), b); }
  }
});

test("一致は最も長い並びを選ぶ", () => {
  const longest = (a, b) => { const t = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0)); a.forEach((x, i) => b.forEach((y, j) => { t[i + 1][j + 1] = x === y ? t[i][j] + 1 : Math.max(t[i][j + 1], t[i + 1][j]); })); return t[a.length][b.length]; };
  let seed = 3;
  const random = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let round = 0; round < 300; round++) {
    const make = () => Array.from({ length: random(14) }, () => String(random(4)));
    const [a, b] = [make(), make()];
    const found = matches(a, b);
    assert.equal(found.length, longest(a, b));
    found.forEach(([x, y], i) => { assert.equal(a[x], b[y]); if (i) assert.ok(x > found[i - 1][0] && y > found[i - 1][1]); });
  }
});

test("全部違う大きな文書でも、待たせず全体を書き換えと数える", () => {
  const make = (mark) => Array.from({ length: 20000 }, (_, i) => `${mark}${i}`).join("\n") + "\n";
  const start = Date.now();
  assert.deepEqual(countChanges([diffTexts(make("a"), make("b"))]), { added: 20000, removed: 20000 });
  assert.ok(Date.now() - start < 5000);
});

test("似た行は変わった言葉だけに印を付け、別の行には付けない", () => {
  const [del, add] = lines(diffTexts("明日は東京へ行きます。\n", "明日は大阪へ行きます。\n"));
  assert.deepEqual(del.parts.filter((part) => part.changed).map((part) => part.text), ["東京"]);
  assert.deepEqual(add.parts.filter((part) => part.changed).map((part) => part.text), ["大阪"]);
  assert.ok(lines(diffTexts("りんご\n", "まったく別の文\n")).every((line) => !line.parts));
});

test("git の出力を、日本語の名前・新規・削除・名前の変更・改行なしまで読む", () => {
  const files = parseUnifiedDiff(`commit 1234
    説明の中の --- は差分ではない

diff --git "a/\\346\\227\\245.md" "b/\\346\\227\\245.md"
index 1..2 100644
--- "a/\\346\\227\\245.md"
+++ "b/\\346\\227\\245.md"
@@ -1,3 +1,3 @@ 見出し
 同じ
--- 横線を消した
+++ 足した
 終わり
\\ No newline at end of file
diff --git a/new.md b/new.md
new file mode 100644
--- /dev/null
+++ b/new.md
@@ -0,0 +1 @@
+一行
diff --git a/old.md b/old.md
deleted file mode 100644
--- a/old.md
+++ /dev/null
@@ -1 +0,0 @@
-一行
diff --git a/前 の.md b/後.md
similarity index 100%
rename from 前 の.md
rename to 後.md
diff --git a/x.png b/x.png
Binary files a/x.png and b/x.png differ
`.replaceAll("\n", "\r\n"));
  assert.deepEqual(files.map((file) => [file.from, file.to]), [["日.md", "日.md"], [null, "new.md"], ["old.md", null], ["前 の.md", "後.md"], ["x.png", "x.png"]]);
  assert.deepEqual(lines(files[0]).map((line) => [line.kind, line.text, line.old, line.now]), [["same", "同じ", 1, 1], ["del", "-- 横線を消した", 2, null], ["add", "++ 足した", null, 2], ["same", "終わり", 3, 3]]);
  assert.equal(files[0].hunks[0].title, "見出し"); assert.ok(lines(files[0]).at(-1).noEol);
  assert.match(files[3].note, /名前/); assert.match(files[4].note, /文字ではない/);
  assert.deepEqual(parseUnifiedDiff("ただの文章\n"), []);
});

test("git を通さない diff -u も、続けて何本でも読む", () => {
  const files = parseUnifiedDiff("--- a.md\t2026-01-01\n+++ b.md\t2026-01-02\n@@ -1 +1 @@\n-1\n+2\n--- c.md\n+++ c.md\n@@ -1 +1 @@\n-3\n+4\n");
  assert.deepEqual(files.map((file) => [file.from, file.to, lines(file).length]), [["a.md", "b.md", 2], ["c.md", "c.md", 2]]);
});

test("読んでいる位置は、高さの違う画面へ移しても同じ行を指す", () => {
  const blocks = blockLines("# 題\n\n段落\n続き\n\n- a\n- b\n- c\n");
  assert.deepEqual(blocks, [{ line: 1, lines: 1 }, { line: 3, lines: 2 }, { line: 6, lines: 3 }]);
  const place = (heights) => { let top = 0; return blocks.map((block, i) => ({ ...block, top, bottom: (top += heights[i]) })); };
  const [a, b] = [place([40, 60, 90]), place([20, 200, 30])];
  assert.equal(yOf(b, lineAt(a, 130)), 230);
  const gapped = blocks.map((block, i) => ({ ...block, top: i * 100, bottom: i * 100 + 60 }));
  for (const y of [10, 80, 99, 170, 230]) assert.ok(Math.abs(yOf(gapped, lineAt(gapped, y)) - y) < 1);
  for (const y of [0, 25, 70, 150]) assert.ok(Math.abs(yOf(a, lineAt(a, y)) - y) < 1);
  assert.deepEqual(orderedSpans({}, [], []), []);
});

test("戻る・進むは離れた位置を持ち替え、新しく移ると進む先を捨てる", () => {
  const at = (id, line = 1) => ({ id, line });
  let trail = visit(visit(noTrail, at("a", 5)), at("b"));
  trail = step(trail, -1, at("c", 9));
  assert.deepEqual(trail, { past: [at("a", 5)], future: [at("c", 9)] });
  assert.deepEqual(step(trail, 1, at("b")), { past: [at("a", 5), at("b")], future: [] });
  assert.deepEqual(step(trail, 1, null).future, []);
  assert.deepEqual(visit(trail, at("b")).future, []);
});

test("書いている所では、Backspace と Ctrl+矢印を移動に使わない", () => {
  const key = (name, more = {}) => ({ key: name, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, ...more });
  assert.equal(stepOfKey(key("Backspace"), false), -1); assert.equal(stepOfKey(key("Backspace"), true), null);
  assert.equal(stepOfKey(key("ArrowRight", { ctrlKey: true }), false), 1); assert.equal(stepOfKey(key("ArrowRight", { ctrlKey: true }), true), null);
  assert.equal(stepOfKey(key("ArrowLeft", { altKey: true }), true), -1); assert.equal(stepOfKey(key("ArrowLeft"), false), null);
  assert.equal(stepOfKey(key("ArrowLeft", { altKey: true, isComposing: true }), true), null);
  assert.deepEqual([0, 1, 3, 4].map(stepOfButton), [null, null, -1, 1]);
});
