import assert from "node:assert/strict";
import test from "node:test";
import { journey } from "../../src/core/diagrams/journey.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [journey.template,
  "journey\n  %% 体験の覚え書き\n  title 来店から 購入まで\n  accTitle: 買い物の流れ\n  section 来 店\n    入 る: 1: お 客, 店 員\n    %% 行動の間のコメント\n    相談する: 5: お 客, 店 員\n  section 帰 宅\n    使う: 4: お 客\n    感想を伝える: 3: お 客, 店 員\n",
  "journey\r\n  title 参加者のいない行動も記録\r\n  section 同じ\r\n    考える 🌸: 3\r\n    決める: 2: a \"b\" (c) [d], 担当 者\r\n  %% 区分の境目\r\n  section 同じ\r\n    休む: 5: 担当 者\r\n",
];

test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(journey, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("userJourney")) await exercise(journey, code); });
test("行動名・満足度・区分名は周囲の字下げと区切りを残す", async () => {
  const code = "journey\r\n  %% 保持\r\n  section  来 店\r\n    入 る  :  3 : お 客, 店 員\r\n";
  assert.equal(await setField(journey, code, "t:1", "name", "相談する"), code.replace("入 る", "相談する"));
  assert.equal(await setField(journey, code, "t:1", "score", "5"), code.replace("  3 :", "  5 :"));
  assert.equal(await setField(journey, code, "s: 来 店", "name", "新しい区分"), code.replace("来 店", "新しい区分"));
});
test("参加者の改名は全行動に反映する", async () => {
  const code = "journey\n  A: 3: 客, 店員\n  %% 客を案内\n  B: 5: 店員, 客\n";
  assert.equal(await setField(journey, code, "a:客", "name", "お 客"), "journey\n  A: 3: お 客, 店員\n  %% 客を案内\n  B: 5: 店員, お 客\n");
});
test("参加する行動を変更しても、行動やほかの参加者は消さない", async () => {
  const code = "journey\n  A: 3: 客, 店員\n  B: 4: 客\n";
  const next = await setField(journey, code, "a:客", "tasks", "t:2");
  assert.equal(next, "journey\n  A: 3: 店員\n  B: 4: 客\n");
  assert.ok(get(journey.read(await parse(next)), "a:客"));
});
