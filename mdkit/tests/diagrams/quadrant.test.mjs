import test from "node:test";
import assert from "node:assert/strict";
import { quadrant } from "../../src/core/diagrams/quadrant.ts";
import { documented, exercise, setField } from "./harness.mjs";

const SAMPLES = [quadrant.template, 'quadrantChart\n  %% 覚え書き\n  x-axis "小 さい"\n  y-axis 下 --> 上\n  quadrant-2 "左 上"\n  "点 A":::c: [0.20, 0.70] radius: 12 %% 点の注記\n  "点 A": [0.8, 0.1]\n  classDef c color: #109060\n'];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(quadrant, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("quadrantChart")) await exercise(quadrant, code); });
test("点の座標だけを替え、スタイルとコメントを残す", async () => {
  const code = SAMPLES[1];
  assert.equal(await setField(quadrant, code, "pt:点 A", "x", "0.4"), code.replace("[0.20, 0.70]", "[0.4, 0.70]"));
});
test("名前の中の座標を編集位置と取り違えない", async () => {
  const code = 'quadrantChart\n  "a: [0.1, 0.2]": [0.3, 0.4]';
  assert.equal(await setField(quadrant, code, "pt:a: [0.1, 0.2]", "x", "0.7"), code.replace('": [0.3,', '": [0.7,'));
  await exercise(quadrant, 'quadrantChart\n  quadrant-1 旧\n  quadrant-1 新\n  x-axis 古い --> 端\n  x-axis 新しい --> 端');
});
test("フロントマターの題をその場所で直せる", async () => {
  const code = '---\ntitle: "古い題"\n---\nquadrantChart\n  点: [0.3, 0.4]';
  assert.equal(await setField(quadrant, code, null, "title", "新しい題"), code.replace('title: "古い題"', 'title: "新しい題"'));
  assert.equal(await setField(quadrant, code, null, "title", ""), code.replace('title: "古い題"', 'title: ""'));
});
