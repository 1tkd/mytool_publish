import test from "node:test";
import assert from "node:assert/strict";
import { xychart } from "../../src/core/diagrams/xychart.ts";
import { documented, exercise, setField } from "./harness.mjs";

const SAMPLES = [xychart.template, 'xychart-beta horizontal; x-axis "月 名" ["一 月", feb, mar]; y-axis "件数" -5 --> 20\n  %% 計画と実績\n  line "実 績" [1 "開始", 2, 3 "完了"] %% 注記\n  bar "計画" [4, 5, 6]\n', 'xychart\n  line [+1.3, .6, 2.4, -.34]\n'];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(xychart, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("xyChart")) await exercise(xychart, code); });
test("軸の項目追加を全系列へ反映し、注記とコメントを残す", async () => {
  const code = SAMPLES[1];
  assert.equal(await setField(xychart, code, "x-axis", "categories", "一 月\nfeb\nmar\n四月"), code.replace('["一 月", feb, mar]', '["一 月", feb, mar, "四月"]').replace('[1 "開始", 2, 3 "完了"]', '[1 "開始", 2, 3 "完了", 0]').replace('[4, 5, 6]', '[4, 5, 6, 0]'));
  assert.equal(await setField(xychart, code, "plot:1", "value-0", "7"), code.replace('[1 "開始"', '[7 "開始"'));
});
test("軸の削除と並べ替えも全系列へ反映する", async () => {
  const code = 'xychart\n  x-axis [a, b, c]\n  bar [1, 2, 3]\n  line [4 "注記", 5, 6]';
  assert.equal(await setField(xychart, code, "x-axis", "categories", "a\nc"), code.replace('[a, b, c]', '[a, c]').replace('[1, 2, 3]', '[1, 3]').replace('[4 "注記", 5, 6]', '[4 "注記", 6]'));
  assert.equal(await setField(xychart, code, "x-axis", "categories", "c\na\nb"), code.replace('[a, b, c]', '[c, a, b]').replace('[1, 2, 3]', '[3, 1, 2]').replace('[4 "注記", 5, 6]', '[6, 4 "注記", 5]'));
});
test("数値軸でも値の追加・削除ができる", async () => {
  const code = 'xychart\n  x-axis 1 --> 10\n  line [1  "開始", 2, 3]';
  assert.equal(await setField(xychart, code, "plot:1", "values", "1\n2\n3\n4"), code.replace('[1  "開始", 2, 3]', '[1  "開始", 2, 3, 4]'));
  assert.equal(await setField(xychart, code, "plot:1", "values", "1\n7"), code.replace('[1  "開始", 2, 3]', '[1  "開始", 7]'));
});
