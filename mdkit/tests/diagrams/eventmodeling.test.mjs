import test from "node:test";
import assert from "node:assert/strict";
import { eventmodeling } from "../../src/core/diagrams/eventmodeling.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [eventmodeling.template, `eventmodeling
%% 記録
timeframe 01 ui Cart.Screen { 画面: 申込み; 表示名: "空白 のある名前" }
timeframe 02 command Cart.Submit [[Details]]
resetframe 03 event Cart.Submitted ->> 02
tf 04 readmodel Cart.View ->> 03 [[Details]]
tf 05 processor Cart.Automate ->> 04 \`text\`{ 自動処理 のデータ }
tf 06 cmd Cart.Submit ->> 05
tf 07 evt Cart.Submitted ->> 06
rf 08 rmo Cart.View ->> 03 ->> 07
data Details \`json\`{
  "name": "日本語 の名前",
  "nested": { "value": 1 }
}
`, `eventmodeling
tf 01 evt Added
tf 02 rmo View ->> 01 ->> 01
tf 03 ui Screen ->> 02
rf 04 evt External.Changed
rf 05 rmo Other.View ->> 04
data Unused {
内容: 未使用のデータ
}
note 03 {
覚え書き の文字
}
`];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(eventmodeling, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("eventmodeling")) await exercise(eventmodeling, code); });
test("番号の参照とデータだけを差し替え、周囲の文字を保つ", async () => {
  const code = 'eventmodeling\n%% 記録\ntf 01 evt Cart.Added\ntf 02 rmo Cart.View ->> 01 [[Details]]\ndata Details {\n内容: そのまま\n}\n';
  assert.equal(await setField(eventmodeling, code, "frame:01", "number", "7"), code.replace("tf 01", "tf 7").replace("->> 01", "->> 7"));
  assert.equal(await setField(eventmodeling, code, "frame:02", "reset", "true"), code.replace("tf 02", "rf 02"));
  assert.equal(await setField(eventmodeling, code, "data:Details", "data", "新しい データ\n次の行"), code.replace("内容: そのまま", "新しい データ\n次の行"));
  const sheet = eventmodeling.read(await parse(code));
  assert.equal(get(sheet, "relation:01->02").remove().code, code.replace("->> 01", ""));
});
test("追加は行末コメントを保ち、関係の付け替えでは追加した先頭を選ぶ", async () => {
  const code = 'eventmodeling title 題\ntf 01 evt Added %% その場のコメント\ntf 02 evt Changed\ntf 03 rmo First ->> 01\ntf 04 rmo Second ->> 01\n';
  const sheet = eventmodeling.read(await parse(code));
  const added = get(sheet, "frame:01").adds.find((add) => add.id === "cmd").run();
  assert.ok(added.code.includes('tf 01 evt Added %% その場のコメント\n'));
  const moved = get(sheet, "relation:01->03").attach("to", "frame:04");
  assert.equal(moved.select, "relation:01->04");
  const next = eventmodeling.read(await parse(moved.code));
  assert.equal(get(next, moved.select).to, "frame:04");
  await exercise(eventmodeling, moved.code);
});
