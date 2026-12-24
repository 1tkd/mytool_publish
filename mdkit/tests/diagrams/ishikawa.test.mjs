import test from "node:test";
import assert from "node:assert/strict";
import { ishikawa } from "../../src/core/diagrams/ishikawa.ts";
import { documented, exercise, parse, setField } from "./harness.mjs";

const SAMPLES = [ishikawa.template, 'ishikawa-beta\n  日本 語の問題\n  作業 手順\n    確認; 連絡\n      詳細 要因\n    %% 残すメモ\n    承認待ち\n  人と 道具\n    担当 不在\n  環境\n    雨\n', 'ishikawa\n  結果\n  A\n    子\nB\n    別の子\n'];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(ishikawa, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("ishikawa")) await exercise(ishikawa, code); });
test("文字だけを替え、要因を枝ごと並べ替える", async () => {
  const code = 'ishikawa\n  結果\n  要因 A\n    子\n  %% 残す\n  要因 B\n    別の子\n';
  assert.equal(await setField(ishikawa, code, "cause:1", "text", "新しい 要因"), code.replace('要因 A', '新しい 要因'));
  const sheet = ishikawa.read(await parse(code));
  assert.equal(sheet.items.find((item) => item.id === "cause:1").down().code, 'ishikawa\n  結果\n  要因 B\n    別の子\n  %% 残す\n  要因 A\n    子\n');
});
