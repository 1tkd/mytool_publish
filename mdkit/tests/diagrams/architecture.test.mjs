import test from "node:test";
import assert from "node:assert/strict";
import { architecture } from "../../src/core/diagrams/architecture.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [architecture.template, `architecture-beta
  %% 外側の覚え書き
  group outer(cloud)[外 の囲み]
  group inner[内側] in outer
  service a(server)[受付 サービス] in inner %% 残すコメント
  service b(database)[保存先] in outer
  service c "文字の記号"[もう一つ]
  junction split in inner
  a{group}:B <-[内容; 引用 #quot;文字#quot;]-> T:b{group}
  a:R -- L:split
  split:B --> T:c
  a:R --> L:b
`, `architecture
  service a[A]
  service b[B]
  service c[C]
  a:B --> T:c
  b:B --> T:c
  align row a b
`];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(architecture, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("architecture")) await exercise(architecture, code); });
test("範囲の差し替え・改名・接続辺を直してもコメントを保つ", async () => {
  const code = 'architecture\n  %% 記録\n  group g(cloud)[囲み]\n  service a(server)[受付] in g %% ここも残す\n  service b[保存]\n  a:R -- L:b\n';
  assert.equal(await setField(architecture, code, "service:a", "label", "受付 窓口"), code.replace("[受付]", '["受付 窓口"]'));
  assert.equal(await setField(architecture, code, "service:a", "name", "new_id"), code.replace("service a(", "service new_id(").replace("a:R", "new_id:R"));
  assert.equal(await setField(architecture, code, "edge:a->b", "fromSide", "B"), code.replace("a:R", "a:B"));
  const sheet = architecture.read(await parse(code));
  assert.equal(get(sheet, "edge:a->b").reverse().code, code.replace("a:R -- L:b", "b:L -- R:a"));
  assert.equal(get(sheet, "group:g").remove().code, code.replace("group g(cloud)[囲み]", "").replace(" in g", ""));
});
test("文字の実体参照と空白を往復し、追加後にもすべての操作ができる", async () => {
  const value = '  引用 "文字" [角括弧] &quot; #35;  ';
  const code = await setField(architecture, architecture.template, "service:app", "label", value);
  const sheet = architecture.read(await parse(code));
  assert.equal(get(sheet, "service:app").fields.find((field) => field.id === "label").value, value);
  const added = sheet.adds.find((add) => add.id === "junction").run();
  await exercise(architecture, added.code);
  const named = await setField(architecture, code, "service:app", "iconName", "symbols:box");
  assert.equal(get(architecture.read(await parse(named)), "service:app").fields.find((field) => field.id === "iconName").value, "symbols:box");
});
