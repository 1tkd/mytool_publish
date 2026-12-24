import test from "node:test";
import assert from "node:assert/strict";
import { mindmap } from "../../src/core/diagrams/mindmap.ts";
import { documented, exercise, parse, setField } from "./harness.mjs";

const SAMPLES = [mindmap.template, 'mindmap\n  根((中心))\n    a[日本 語]\n    :::urgent large\n    ::icon(fa fa-book)\n      子\n    %% 残すメモ\n    b(丸い 項目)\n    c))強調((\n    d)雲(\n    e{{六角}}\n    f["`太字と\n二行目`"]\n', 'mindmap\nRoot\n    A\n        B\n      C\n'];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(mindmap, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("mindmap")) await exercise(mindmap, code); });
test("文字だけを替え、装飾と字下げを保つ", async () => {
  const code = 'mindmap\n  root((中心))\n    a[名前]\n    :::urgent\n    %% 覚え書き\n    b[別]\n';
  assert.equal(await setField(mindmap, code, "n:a", "label", "新しい 名前"), code.replace('a[名前]', 'a["新しい 名前"]'));
  const sheet = mindmap.read(await parse(code));
  assert.equal(sheet.items.find((item) => item.id === "n:a").down().code, 'mindmap\n  root((中心))\n    b[別]\n    %% 覚え書き\n    a[名前]\n    :::urgent\n');
});
test("親を替えても、既存の子を巻き込まない", async () => {
  const code = 'mindmap\n  根\n    移す枝\n      その子\n    移動先\n        既存の子\n';
  const sheet = mindmap.read(await parse(code));
  const edit = sheet.items.find((item) => item.id === "n:移す枝").fields.find((field) => field.id === "parent").set("n:移動先");
  const next = mindmap.read(await parse(edit.code));
  assert.equal(next.items.find((item) => item.id === "n:既存の子").parent, "n:移動先");
  assert.equal(next.items.find((item) => item.id === "n:その子").parent, edit.select);
  assert.equal(next.items.find((item) => item.id === edit.select).parent, "n:移動先");
});
