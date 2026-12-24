import test from "node:test";
import assert from "node:assert/strict";
import { sankey } from "../../src/core/diagrams/sankey.ts";
import { documented, exercise, parse, setField } from "./harness.mjs";

const SAMPLES = [sankey.template, 'sankey-beta\n%% 流れの覚え書き\n"Source A","Process, one",10\n\n"Source A","Process, one",2\n"Process, one","End ""A""",7\n"Process, one",Loss,5\n'];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(sankey, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("sankey")) await exercise(sankey, code); });
test("引用符を含む名前を参照先すべてで替え、値だけを替える", async () => {
  const code = SAMPLES[1];
  assert.equal(await setField(sankey, code, "node:Source A", "name", 'New "source"'), code.replaceAll('"Source A"', '"New ""source"""'));
  assert.equal(await setField(sankey, code, "link:Source A->Process, one", "value", "7"), code.replace('one",10', 'one",7'));
});
test("循環する接続を作らない", async () => { const sheet = sankey.read(await parse(sankey.template)); assert.equal(sheet.connect("node:Output", "node:Source", "flow"), null); });
