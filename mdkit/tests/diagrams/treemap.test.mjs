import test from "node:test";
import assert from "node:assert/strict";
import { treemap } from "../../src/core/diagrams/treemap.ts";
import { documented, exercise, parse, setField } from "./harness.mjs";

const SAMPLES = [treemap.template, 'treemap-beta\ntitle 売上 一覧\n"大きい 分類":::blue\n  "日本 語": 10:::blue\n  %% 覚え書き\n  "入れ子"\n    "メモ;名前": 12.5\n"別の 分類"\n  "品物": 1,200\nclassDef blue fill:#991b1b,color:#ffffff;\n'];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(treemap, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("treemap")) await exercise(treemap, code); });
test("値と名前だけを替え、分類を枝ごと並べ替える", async () => {
  const code = 'treemap\n"分類"\n  "品物": 10:::blue\n  %% 残す\n  "入れ子"\n    "子": 5\nclassDef blue fill:#f00;\n';
  assert.equal(await setField(treemap, code, "node:分類/品物", "value", "7"), code.replace('10:::blue', '7:::blue'));
  assert.equal(await setField(treemap, code, "node:分類", "name", "新しい 分類"), code.replace('"分類"', '"新しい 分類"'));
  const sheet = treemap.read(await parse(code));
  assert.equal(sheet.items.find((item) => item.id === "node:分類/品物").down().code, 'treemap\n"分類"\n  "入れ子"\n    "子": 5\n  %% 残す\n  "品物": 10:::blue\nclassDef blue fill:#f00;\n');
});
test("重複名の枝を移し、移動後の ID を選ぶ", async () => {
  const code = 'treemap\n"同じ"\n  "同じ": 1\n"同じ"\n  "同じ": 2\n';
  const sheet = treemap.read(await parse(code));
  const edit = sheet.items[0].fields.find((field) => field.id === "parent").set("node:同じ@2");
  assert.equal(edit.code, 'treemap\n"同じ"\n  "同じ"\n    "同じ": 1\n  "同じ": 2\n');
  const next = treemap.read(await parse(edit.code));
  const moved = next.items.find((item) => item.id === edit.select);
  assert.equal(moved.parent, "node:同じ");
  assert.equal(moved.id, "node:同じ/同じ");
});
test("親を替えても、既存の子を巻き込まない", async () => {
  const code = 'treemap\n"元"\n  "移す枝"\n    "その子": 1\n"先"\n    "既存の子": 2\n';
  const sheet = treemap.read(await parse(code));
  const edit = sheet.items.find((item) => item.id === "node:元/移す枝").fields.find((field) => field.id === "parent").set("node:先");
  const next = treemap.read(await parse(edit.code));
  assert.equal(next.items.find((item) => item.label === "既存の子").parent, "node:先");
  assert.equal(next.items.find((item) => item.label === "その子").parent, edit.select);
});
