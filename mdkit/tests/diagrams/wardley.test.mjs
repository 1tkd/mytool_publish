import assert from "node:assert/strict";
import test from "node:test";
import { wardley } from "../../src/core/diagrams/wardley.ts";
import { documented, exercise, parse, setField } from "./harness.mjs";

const SAMPLES = [wardley.template, 'wardley-beta\n  %% 地図の覚え書き\n  title 地図\n  size [900, 700]\n  evolution Genesis@0.2 -> Product@0.7 -> Commodity@1.0\n  anchor "利用 者" [0.9, 0.8]\n  component API [0.5, 0.4] label [-30, 10] (buy) (inertia)\n  component "基 盤" [0.2, 0.7] (outsource)\n  "利用 者" +\'利用\'> API\n  API +<> "基 盤"\n  evolve API 0.8\n  pipeline API {\n    %% 候補を比較\n    component "内 製" [0.2]\n    component "既製品" [0.8]\n  }\n  note "日本 語のメモ" [0.3, 0.5]\n  annotations [0.1, 0.1]\n  annotation 1,[0.4, 0.5] "注記"\n  accelerator "促進" [0.7, 0.6]\n  deaccelerator "抑制" [0.3, 0.2]\n', 'wardley\n  evolution Genesis / Concept -> Custom / Emerging -> Product / Accepted\n  component Parent [0.4, 0.4]\n  pipeline Parent {\n    component Child [0.6]\n  }\n  component Other [0.7, 0.7] (market)\n  Parent_Child -.-> Other; つながり\n  evolve Parent_Child 0.8\n'];
SAMPLES.push('wardley\n  component API [0.5, 0.3] inertia\n  component DB [0.4, 0.7]\n  API -> DB\n  note "It\'s a note" [0.1, 0.2]\n  annotation 1,[0.3, 0.4] "Don\'t remove"');
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(wardley, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("wardley")) await exercise(wardley, code); });
test("名前と位置の変更はコメントと装飾と候補への参照を残す", async () => {
  const code = 'wardley\n  component API [0.5, 0.4] (buy) %% 保持\n  component DB [0.2, 0.8]\n  pipeline API {\n    component SQL [0.6]\n  }\n  API_SQL -> DB\n  evolve API 0.9\n';
  assert.equal(await setField(wardley, code, "node:API", "name", "窓 口"), 'wardley\n  component "窓 口" [0.5, 0.4] (buy) %% 保持\n  component DB [0.2, 0.8]\n  pipeline "窓 口" {\n    component SQL [0.6]\n  }\n  "窓 口_SQL" -> DB\n  evolve "窓 口" 0.9\n');
  assert.equal(await setField(wardley, code, "node:API", "visibility", "0.7"), code.replace('[0.5, 0.4]', '[0.7, 0.4]'));
  const sheet = wardley.read(await parse(code));
  assert.equal(sheet.adds.find((add) => add.id === "component").run().code, code.trimEnd() + '\n  component "要素" [0.5, 0.5]\n');
});
test("引用符を持つ候補への参照も親の名前と一緒に変わる", async () => {
  const child = JSON.stringify('a "b"'), ref = JSON.stringify('P_a "b"');
  const code = `wardley\ncomponent P [0.5, 0.4]\ncomponent Q [0.8, 0.7]\npipeline P {\n  component ${child} [0.2]\n}\n${ref} -> Q`;
  assert.equal(await setField(wardley, code, "node:P", "name", "新しい親"), `wardley\ncomponent "新しい親" [0.5, 0.4]\ncomponent Q [0.8, 0.7]\npipeline "新しい親" {\n  component ${child} [0.2]\n}\n${JSON.stringify('新しい親_a "b"')} -> Q`);
});
