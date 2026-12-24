import assert from "node:assert/strict";
import test from "node:test";
import { gitgraph } from "../../src/core/diagrams/gitgraph.ts";
import { documented, exercise, parse, setField } from "./harness.mjs";

const SAMPLES = [gitgraph.template, 'gitGraph BT:\n  %% 履歴を残す\n  commit id:"起 点" msg:"説明" tag:"版1" tag:"版2"\n  branch "作 業" order:2\n  commit id:"変更 A" type:REVERSE\n  branch "次の作業"\n  commit id:"変更 B" type:HIGHLIGHT\n  switch main\n  commit id:"本線"\n  merge "作 業" id:"統合" type:HIGHLIGHT tag:"公開"\n  checkout "次の作業"\n  cherry-pick id:"統合" parent:"本線" tag:"取り込み"\n', 'gitGraph:\n  commit\n  commit\n  branch dev\n  commit id:"A"\n  checkout main\n  cherry-pick id:"A"\n'];
SAMPLES.push('gitGraph\n  commit\n  branch dev\n  commit id:"A"\n  checkout main\n  cherry-pick id:"A"\n  branch pick\n  cherry-pick id:"0-9e3779b"');
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(gitgraph, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("gitgraph")) await exercise(gitgraph, code); });
test("名前の参照と属性だけを差し替え、壊れる順序変更を断る", async () => {
  const code = 'gitGraph\n  commit id:"開始" %% 保持\n  branch dev\n  commit id:"A"\n  checkout main\n  merge dev id:"M"\n';
  assert.equal(await setField(gitgraph, code, "b:dev", "name", "作 業"), 'gitGraph\n  commit id:"開始" %% 保持\n  branch "作 業"\n  commit id:"A"\n  checkout main\n  merge "作 業" id:"M"\n');
  assert.equal(await setField(gitgraph, code, "c:A", "type", "REVERSE"), code.replace('commit id:"A"', 'commit id:"A" type:REVERSE'));
  const sheet = gitgraph.read(await parse(code));
  assert.equal(sheet.items.find((item) => item.id === "b:dev").remove(), null);
  assert.equal(sheet.items.find((item) => item.id === "m:dev#1").up(), null);
  assert.equal(sheet.adds.find((add) => add.id === "commit").run().code, code.trimEnd() + '\n  commit id:"変更"\n');
});
test("自動のコミット名を変えると取り込みの参照も変わる", async () => {
  const code = 'gitGraph\n  commit\n  branch dev\n  commit id:"A"\n  cherry-pick id:"0-9e3779b"\n';
  assert.equal(await setField(gitgraph, code, "c#1", "id", "開始"), 'gitGraph\n  commit id:"開始"\n  branch dev\n  commit id:"A"\n  cherry-pick id:"開始"\n');
});
