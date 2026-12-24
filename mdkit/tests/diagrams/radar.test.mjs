import test from "node:test";
import assert from "node:assert/strict";
import { radar } from "../../src/core/diagrams/radar.ts";
import { documented, exercise, parse, setField } from "./harness.mjs";

const SAMPLES = [radar.template, 'radar-beta:\n  %% 比較の覚え書き\n  axis a["国 語"], b, c["算数"]\n  axis d["理科"]\n  curve r["一 組"]{1, 2, 3, 4}, s["二 組"]{d:4, a:2, b:3, c:1}\n  showLegend false\n  graticule polygon\n  ticks 3\n'];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(radar, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("radar")) await exercise(radar, code); });
test("値の編集と軸追加で、関係する数値だけを替える", async () => {
  const code = SAMPLES[1];
  assert.equal(await setField(radar, code, "curve:s", "value-0", "7"), code.replace("{d:4,", "{d:7,"));
  const sheet = radar.read(await parse(code));
  assert.equal(sheet.adds[0].run().code, code.trimEnd().replace("1, 2, 3, 4}", "1, 2, 3, 4, 0}").replace("b:3, c:1}", "b:3, c:1, item: 0}") + '\n  axis item["項目"]\n');
});
test("軸の並べ替えでは位置指定の値を動かし、名前指定の値を残す", async () => {
  const code = SAMPLES[1], sheet = radar.read(await parse(code));
  assert.equal(sheet.items.find((item) => item.id === "axis:b").up().code, code.replace('a["国 語"], b', 'b, a["国 語"]').replace('{1, 2, 3, 4}', '{2, 1, 3, 4}'));
});
