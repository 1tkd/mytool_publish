import test from "node:test";
import assert from "node:assert/strict";
import { json } from "../../src/core/diagrams/json.ts";
import { documented, exercise, parse, setField } from "./harness.mjs";

const SAMPLES = [json.template,
  'json-beta\n%% 覚え書き\ndirection TB\nclassDef accent fill:#fef3c7,stroke:#d97706\n{ "名前 空白": "日本 語;", "数": 12.5, "空": null, "真偽": false, "組": {"子": "値"}, "配列": [1, true, null, {}, []] }\nclass ["組"] accent\nstyle ["組"]["子"] fill:#f00\n',
  'yaml-beta\n%% 覚え書き\ndirection LR\n名前: 日本 語 # 残す説明\n空白の 名前: "値; a"\n数: 1.0\n真偽: true\n空:\n説明: |\n  一行目\n  二行目\n組:\n  子: 値\n  別: false\n配列:\n  - 名前: 値\n    数: 2\n  - true\n空の組: {}\n空の配列: []\n',
  'json\n["組"]@{ view: collapsed }\n{"組": {"子": 1}, "配列": ["値", {"子": false}]}',
  'yaml\n{a: 1, b: [one, two], c: {d: true}}\n',
  'json\n["値", 1, false, null, {"名前": "文字"}, []]',
  'yaml\na: &anchor {x: 1}\nb: *anchor\nc: &number 1\nd: *number\n',
  'yaml\none:\n  a: &anchor 1\ntwo:\n  b: *anchor\n',
  '---\nconfig:\n  json:\n    collapseDepth: 1\n---\njson\n{"a":{"b":{"c":1}},"d":[1]}',
];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(json, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("json")) await exercise(json, code); });
test("値とキーだけを替え、参照とコメントと区切りを保つ", async () => {
  const code = 'json\n%% 残す\na@{ view: collapsed }\n{"a": {"b": "元"}, "c": 1}\nclass a accent\nstyle a.b fill:#f00\n';
  assert.equal(await setField(json, code, 'a.b', 'value', 'a "b"\n日本 語'), code.replace('"元"', '"a \\"b\\"\\n日本 語"'));
  assert.equal(await setField(json, code, 'a', 'key', '新しい 名前'), 'json\n%% 残す\n["新しい 名前"]@{ view: collapsed }\n{"新しい 名前": {"b": "元"}, "c": 1}\nclass ["新しい 名前"] accent\nstyle ["新しい 名前"].b fill:#f00\n');
  const sheet = json.read(await parse(code));
  assert.equal(sheet.items.find((item) => item.id === 'c').remove().code, code.replace(', "c": 1', ' '));
});
test("YAML の枝を消しても、中のコメントを残す", async () => {
  const code = 'yaml\nroot:\n  # 組のメモ\n  only:\n    # 子のメモ\n    value: 1 # 行末のメモ\nother: true\n';
  const sheet = json.read(await parse(code));
  for (const item of sheet.items.filter((item) => item.remove)) {
    const edit = item.remove();
    assert.ok(edit);
    await parse(edit.code);
    for (const comment of ['# 組のメモ', '# 子のメモ', '# 行末のメモ']) assert.ok(edit.code.includes(comment));
  }
});
test("YAML の値を替えても行末の説明を保つ", async () => {
  const code = 'yaml\n名前: 元の値 # 残す\n配列:\n  - 一つ\n  - 二つ\n';
  assert.equal(await setField(json, code, '["名前"]', 'value', '新しい 値'), code.replace('元の値', '"新しい 値"'));
  const sheet = json.read(await parse(code));
  assert.equal(sheet.items.find((item) => item.id === '["配列"][0]').remove().code, code.replace('  - 一つ\n', ''));
});
