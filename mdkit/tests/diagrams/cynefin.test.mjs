import assert from "node:assert/strict";
import test from "node:test";
import { cynefin } from "../../src/core/diagrams/cynefin.ts";
import { documented, exercise, parse, setField } from "./harness.mjs";

const SAMPLES = [cynefin.template, 'cynefin-beta:\n  %% 分類の覚え書き\n  complex "日本 語" "同じ"\n  complicated\n    "専門家に相談"\n  clear\n    "同じ"\n  chaotic\n    "緊急対応"\n  confusion\n    "不明1" "不明2" "不明3" "不明4"\n  complex --> complicated\n  complex --> complicated : "再検討"\n  clear --> clear : "そのまま"\n', 'cynefin\n complex "前の項目"\n clear "手順"\n complex "後の項目"\n complex --> confusion\n'];
SAMPLES.push('cynefin\n  complex "同じ" "同じ" "a/b"\n  clear "手順"\n  complex --> clear\n');
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(cynefin, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("cynefin")) await exercise(cynefin, code); });
test("文字・領域の変更と追加はコメントと字下げを残す", async () => {
  const code = 'cynefin\n  complex\n    "課題" %% 覚え書き\n  clear\n    "手順"\n';
  assert.equal(await setField(cynefin, code, "i:complex/課題", "label", '新しい "課題"'), code.replace('"課題"', JSON.stringify('新しい "課題"')));
  const sheet = cynefin.read(await parse(code));
  assert.equal(sheet.items.find((item) => item.id === "i:complex/課題").fields.find((field) => field.id === "domain").set("clear").code, 'cynefin\n  complex\n     %% 覚え書き\n  clear\n    "手順"\n    "課題"\n');
});
