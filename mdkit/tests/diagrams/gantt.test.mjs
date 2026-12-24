import assert from "node:assert/strict";
import test from "node:test";
import mermaid from "mermaid";
import { gantt } from "../../src/core/diagrams/gantt.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [gantt.template,
  "gantt\n  %% 日程の覚え書き\n  title 作業の 計画\n  dateFormat YYYY-MM-DD\n  axisFormat %m/%d\n  excludes weekends\n  %% 休業日の追加\n  excludes 2026-01-12\n  includes 2026-01-10\n  tickInterval 1week\n  weekday monday\n  weekend friday\n  inclusiveEndDates\n  topAxis\n  todayMarker off\n  section 準 備\n    調査する :done, crit, a, 2026-01-05, 2d\n    案を作る :active, b, after a, until c\n    公開する :milestone, c, 2026-01-15, 0d\n  section 制 作\n    試す 🌸 :2026-01-05, 1.5d\n    仕上げる :2d\n    期限 :vert, deadline, 2026-01-19, 0d\n  click a href \"https://example.invalid/task\"\n",
  "gantt\r\n  dateFormat HH:mm\r\n  axisFormat %H:%M\r\n  section 同じ\r\n    開始 :done, done, first, 09:00, 2m\r\n    試験 :3m\r\n    %% 間のコメント\r\n    確認 :after first task1, 1h\r\n  section 同じ\r\n    終了 :milestone, finish, 11:00, 0d\r\n    目印 :vert, line, 10:00, 0d\r\n",
];

test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(gantt, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("gantt")) await exercise(gantt, code); });
test("作業名・開始日・期間は頼まれた値だけを替える", async () => {
  const code = "gantt\r\n  dateFormat YYYY-MM-DD\r\n  %% 保持\r\n  section 準備\r\n    元の作業  :  active, a,  2026-01-05 ,  3d\r\n";
  assert.equal(await setField(gantt, code, "t:a", "text", "新しい作業"), code.replace("元の作業", "新しい作業"));
  assert.equal(await setField(gantt, code, "t:a", "start", "2026-02-03"), code.replace("2026-01-05", "2026-02-03"));
  assert.equal(await setField(gantt, code, "t:a", "end", "7d"), code.replace("3d", "7d"));
});
test("識別名の変更は after・until・クリック先をすべて替える", async () => {
  const code = "gantt\n  A :a, 2026-01-05, 1d\n  B :b, after a, 2d\n  C :c, 2026-01-01, until a\n  %% a を参照\n  click a href \"https://example.invalid\"\n";
  assert.equal(await setField(gantt, code, "t:a", "id", "plan"), "gantt\n  A :plan, 2026-01-05, 1d\n  B :b, after plan, 2d\n  C :c, 2026-01-01, until plan\n  %% a を参照\n  click plan href \"https://example.invalid\"\n");
});
test("自動番号を改名しても、後ろの自動番号の依存先を保つ", async () => {
  const code = "gantt\n  A :2026-01-05, 1d\n  B :2d\n  C :c, after task2, 3d\n";
  const next = await setField(gantt, code, "t:task1", "id", "first");
  assert.equal(next, "gantt\n  A :first, 2026-01-05, 1d\n  B :task2, after first, 2d\n  C :c, after task2, 3d\n");
  assert.ok(get(gantt.read(await parse(next)), "t:task2"));
  assert.ok((await mermaid.render("renamed", next)).svg);
  const moved = get(gantt.read(await parse(code)), "t:task1").down();
  assert.equal(moved.select, "t:task1");
  assert.ok((await mermaid.render("moved", moved.code)).svg);
});
test("印の切替は日程と未知の文を残す", async () => {
  const code = "gantt\n  accTitle: 保持する説明\n  A :done, a, 2026-01-05, 3d\n  %% 保持\n";
  assert.equal(await setField(gantt, code, "t:a", "crit", "true"), code.replace(":done", ":crit, done"));
  assert.equal(await setField(gantt, code, "t:a", "done", ""), code.replace(":done,", ":"));
});
