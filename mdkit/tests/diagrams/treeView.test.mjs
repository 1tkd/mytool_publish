import test from "node:test";
import assert from "node:assert/strict";
import { treeView } from "../../src/core/diagrams/treeView.ts";
import { documented, exercise, parse, setField } from "./harness.mjs";

const SAMPLES = [treeView.template, 'treeView-beta\ntitle 資料 一覧\n  "作業 場/"\n    "日本 語.txt" :::highlight icon(folder) ## 説明 文\n    %% 覚え書き\n    "子の組/"\n      "メモ;名前"\n  "別の資料"\n', 'treeView\n├── 資料/\n│   ├── 原稿.txt ## 初稿\n│   └── 写真/\n│       └── 海.jpg\n└── メモ.txt\n'];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(treeView, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("treeView")) await exercise(treeView, code); });
test("名前と説明の範囲だけを替え、枝をまとめて削除する", async () => {
  const code = 'treeView\n  "資料/"\n    "原稿" :::highlight ## 説明\n    %% 残す\n    "写真/"\n      "海.jpg"\n  "別"\n';
  assert.equal(await setField(treeView, code, "node:資料/原稿", "name", "新しい 名前"), code.replace('"原稿"', '"新しい 名前"'));
  assert.equal(await setField(treeView, code, "node:資料/原稿", "description", "新しい説明"), code.replace('## 説明', '## 新しい説明'));
  const sheet = treeView.read(await parse(code));
  assert.equal(sheet.items.find((item) => item.id === "node:資料/写真").remove().code, code.replace('    "写真/"\n      "海.jpg"\n', ''));
});
test("親を替えても、既存の子を巻き込まない", async () => {
  const code = 'treeView\n  元/\n    移す枝/\n      その子\n  先/\n      既存の子\n';
  const sheet = treeView.read(await parse(code));
  const edit = sheet.items.find((item) => item.id === "node:元/移す枝").fields.find((field) => field.id === "parent").set("node:先");
  const next = treeView.read(await parse(edit.code));
  assert.equal(next.items.find((item) => item.label === "既存の子").parent, "node:先");
  assert.equal(next.items.find((item) => item.label === "その子").parent, edit.select);
});
