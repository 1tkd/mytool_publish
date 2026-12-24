import test from "node:test";
import assert from "node:assert/strict";
import { packet } from "../../src/core/diagrams/packet.ts";
import { documented, exercise, parse, setField } from "./harness.mjs";

const SAMPLES = [packet.template, 'packet-beta\n  %% 通信の項目\n  +8: "名 前" %% 注記\n  8-15: "次"\n  +1: "印"\n  17-48: "長い 領域"\n'];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(packet, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("packet")) await exercise(packet, code); });
test("幅と削除に合わせて後ろだけをずらす", async () => {
  const code = SAMPLES[1];
  assert.equal(await setField(packet, code, "field:0-7", "bits", "4"), code.replace('+8: "名 前"', '+4: "名 前"').replace('8-15:', '4-11:').replace('17-48:', '13-44:'));
  const sheet = packet.read(await parse(code));
  assert.equal(sheet.items[1].remove().code, code.replace('  8-15: "次"\n', '').replace('17-48:', '9-40:'));
});
test("一つだけの領域も編集・削除できる", async () => {
  await exercise(packet, 'packet\n  +8: "一つ"');
});
