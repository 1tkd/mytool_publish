import assert from "node:assert/strict";
import test from "node:test";
import { kanban } from "../../src/core/diagrams/kanban.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [kanban.template,
  "kanban\n  %% 作業を整理\n  todo[未 着手]\n    a[仕様を 決める]@{ assigned: '担当 者', ticket: 'ISSUE-1', priority: 'Very High', custom: ['残す, 値', [one, two]] }\n    :::important\n    [名前だけのカード]\n      deep[深い字下げもカード]\n  [作 業 中]\n    a[同じ識別名の別カード]@{ priority: 'Low' }\n  done[完了]\n    last[振り返る]@{ priority: 'Very Low' }\n",
  "kanban\r\n  todo[準 備]\r\n    a[試す 🌸]@{\r\n      assigned: '担 当'\r\n      ticket: '試験 1'\r\n      priority: 'Medium'\r\n      custom: [one, two]\r\n    }\r\n    %% 次のカード\r\n    b[\"[角かっこ]を含む名前\"]\r\n  done[終 了]\r\n",
  "kanban\n  todo[最初]\n    a[カード]\n  done[次]\n    b[カード2]\n  todo[再開]\n    c[カード3]\n",
];

test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(kanban, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("kanban")) await exercise(kanban, code); });
test("カード名・担当者・優先度は未知のメタデータとコメントを残す", async () => {
  const code = "kanban\n  todo[準備]\n    a[元の名前]@{ assigned: '元の担当', custom: ['残す', [one, two]], priority: 'Low' }\n    %% 保持\n";
  assert.equal(await setField(kanban, code, "n:a", "label", "新しい名前"), code.replace("[元の名前]", '["新しい名前"]'));
  assert.equal(await setField(kanban, code, "n:a", "assigned", 'a "b" (c) [d]'), code.replace("'元の担当'", '"a \\"b\\" (c) [d]"'));
  assert.equal(await setField(kanban, code, "n:a", "priority", "High"), code.replace("'Low'", '"High"'));
});
test("列の選択でカード・メタデータ・飾りを一緒に移す", async () => {
  const code = "kanban\n  todo[準備]\n    a[作業]@{ ticket: 'T-1' }\n    :::important\n    %% 境目\n  done[完了]\n    b[済んだ作業]\n";
  const next = await setField(kanban, code, "n:a", "column", "n:done");
  assert.equal(next, "kanban\n  todo[準備]\n    %% 境目\n  done[完了]\n    b[済んだ作業]\n    a[作業]@{ ticket: 'T-1' }\n    :::important\n");
  assert.equal(get(kanban.read(await parse(next)), "n:a").parent, "n:done");
});
test("識別名の省略されたカードも、表示名と識別名を別々に編集できる", async () => {
  const code = "kanban\n  todo[準備]\n    [空白 の 名前]\n";
  assert.equal(await setField(kanban, code, "n:空白 の 名前", "id", "new card"), code.replace("[空白 の 名前]", "new card[空白 の 名前]"));
  const next = await setField(kanban, code, "n:空白 の 名前", "label", 'a "b" (c) [d]');
  assert.equal(get(kanban.read(await parse(next)), "n:空白 の 名前").label, 'a "b" (c) [d]');
});
