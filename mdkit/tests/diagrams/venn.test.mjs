import test from "node:test";
import assert from "node:assert/strict";
import { venn } from "../../src/core/diagrams/venn.ts";
import { documented, exercise, parse, setField } from "./harness.mjs";

const SAMPLES = [venn.template, 'venn-beta\n  %% 集合の覚え書き\n  set "A A"["集 合 A"]:20\n    text t1["最初"]\n    %% 中の注記\n    text t2["次"]\n  set B["集合 B"]:12\n  set C["集合 C"]:15\n  union "A A",B["二つ"]:3\n    text t3["共通の文字"]\n  union C,B,"A A"["三つ"]:1\n  style "A A" fill:#ff6b6b\n  style t1 color:red\n'];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(venn, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("venn")) await exercise(venn, code); });
test("識別名を共通部分とスタイルでも替え、表示名だけを替える", async () => {
  const code = SAMPLES[1];
  assert.equal(await setField(venn, code, "set:A A", "name", "新しい名前"), code.replaceAll('"A A"', '"新しい名前"'));
  assert.equal(await setField(venn, code, "text:t1", "label", "新しい文字"), code.replace('["最初"]', '["新しい文字"]'));
  const sheet = venn.read(await parse(code));
  assert.equal(sheet.items.find((item) => item.id === "set:A A").remove().code, 'venn-beta\n  %% 集合の覚え書き\n    %% 中の注記\n  set B["集合 B"]:12\n  set C["集合 C"]:15\n  style "A A" fill:#ff6b6b\n  style t1 color:red\n');
});
test("明示した所属先の文字と入れ子の文字を混ぜても読める", async () => {
  await exercise(venn, 'venn\nset A\n  text a["一"]\nset B\ntext A b["二"]');
});
test("集合の参照を元の表記で足し、共通部分の集合数を替えられる", async () => {
  const code = 'venn\n  set "A&B"\n  set C\n  set D\n  union "A&B",C["二つ"]';
  assert.equal(await setField(venn, code, "union:A&B+C", "members", "A&B\nC\nD"), code.replace('union "A&B",C', 'union "A&B",C,D'));
  await exercise(venn, code);
});
