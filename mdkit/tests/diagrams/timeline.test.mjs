import assert from "node:assert/strict";
import test from "node:test";
import { timeline } from "../../src/core/diagrams/timeline.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [timeline.template,
  "timeline TD\n  %% 全体の覚え書き\n  title 地域の 歩み\n  accTitle: 地域の記録\n  section 準 備\n    春 : 相談する : 調査; 計画する\n      %% 続きの出来事\n      : 仲間を集める\n    夏 : 活動を始める<br>次の段階\n  section 成 長\n    翌年 : 成果を発表する\n",
  "timeline LR\r\n  %% 日本語と空白・絵文字\r\n  section 同じ\r\n    時 期 🌸 : a \"b\" (c) [d]\r\n    出来事のない時期\r\n  section 同じ\r\n    次 : 終わり\r\n",
];

test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(timeline, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("timeline")) await exercise(timeline, code); });
test("時期・出来事・題の変更は、その文字だけを替える", async () => {
  const code = "timeline TD\r\n  title  元の題\r\n  %% 保持\r\n  section 区 分\r\n    春   :  準備   : 開始\r\n    : 公開\r\n";
  assert.equal(await setField(timeline, code, "per:1", "text", "新しい時期"), code.replace("春   :", "新しい時期   :"));
  assert.equal(await setField(timeline, code, "ev:1.1", "text", "新しい出来事"), code.replace("準備", "新しい出来事"));
  assert.equal(await setField(timeline, code, "ev:1.1", "text", "準備\n開始"), code.replace("準備", "準備<br>開始"));
  assert.equal(await setField(timeline, code, null, "title", "新しい題"), code.replace("元の題", "新しい題"));
});
test("同じ行の出来事を消しても、残りの出来事とコメントは残る", async () => {
  const code = "timeline\n  春 : 準備 : 開始\n  %% 続き\n    : 公開\n";
  assert.equal(get(timeline.read(await parse(code)), "ev:1.1").remove().code, "timeline\n  春 : 開始\n  %% 続き\n    : 公開\n");
});
test("区分の中に足した時期と出来事を選べる", async () => {
  const code = "timeline\n  section 前\n    春 : 準備\n  section 後\n    夏 : 開始\n";
  const sheet = timeline.read(await parse(code)), edit = get(sheet, "sec:1").adds[0].run();
  assert.equal(edit.select, "per:2");
  assert.equal(get(timeline.read(await parse(edit.code)), edit.select).parent, "sec:1");
});
