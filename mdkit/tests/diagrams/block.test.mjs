import assert from "node:assert/strict";
import test from "node:test";
import { block } from "../../src/core/diagrams/block.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [block.template, `block-beta
  %% 全体の覚え書き
  columns 4
  A["四角 形"]:2 B("角丸") C(["長円"])
  D[["処理"]] E[("保存先")] F(("円"))
  G((("二重円"))) H>"旗"] I{"判断"} J{{"六角形"}}
  K[/"右に傾く"/] L[\\"左に傾く"\\]
  M[/"台形"\\] N[\\"逆台形"/]
  R<["矢印"]>(x,down):2 space:2
  block:Group["処理の まとまり"]:3
    columns 2
    %% 内側の覚え書き
    P["受付; 確認"] Q["処理"]
    block:Inner
      S["保存"]
    end
  end
  A -- "送る" --> P
  P -. "進む" .-> Q
  Q == "保存する" ==> S
  classDef main stroke:#333;
  class A,B main
  style A,B fill:#eee
`, `block
  columns auto
  block
    %% 無名の入れ物
    X["a #quot;b#quot; #35;1"]
  end
  space a["一"]:2 b["二"] c["三"]
  a --> b --> c
  a -- "線" <--> c
  block:Empty
    columns 1
    lone
  end
  classDef shared fill:#eee;
  style b stroke:#333;
`];

test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(block, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("block")) await exercise(block, code); });
test("幅・形・入れ子・並び替えは指定の範囲だけを書き換える", async () => {
  const code = 'block\n  columns 3\n  %% 覚え書き\n  A["受付"]:2 B["処理"]\n  block:G["まとまり"]:2\n    columns 1\n    C["保存"]\n  end\n  A -- "送る" --> B\n  classDef main fill:#eee;\n  style A fill:#fff\n';
  assert.equal(await setField(block, code, "block:A", "width", "7"), code.replace('A["受付"]:2', 'A["受付"]:7'));
  assert.equal(await setField(block, code, "block:A", "shape", "circle"), code.replace('A["受付"]:2', 'A(("受付")):2'));
  assert.equal(await setField(block, code, "block:G", "label", "処理の組"), code.replace('G["まとまり"]', 'G["処理の組"]'));
  const sheet = block.read(await parse(code));
  assert.equal(get(sheet, "block:A").down().code, code.replace('A["受付"]:2 B["処理"]', 'B["処理"] A["受付"]:2'));
  assert.equal(get(sheet, "edge:A->B").remove().code, code.replace('-- "送る" -->', " "));
});
test("つながった線を付け替えても、隣の線と宣言を保つ", async () => {
  const code = 'block\nA["一"] --> B["二"] --> C["三"]\n%% 残す\n';
  const sheet = block.read(await parse(code)), edit = get(sheet, "edge:A->B").reverse();
  assert.equal(edit.code, 'block\nA["一"]   B["二"] --> C["三"]\n%% 残す\nB --> A\n');
  const next = block.read(await parse(edit.code));
  assert.ok(get(next, "edge:B->C"));
  assert.ok(get(next, edit.select));
  const moved = get(sheet, "block:A").down();
  const reordered = await parse(moved.code);
  assert.deepEqual(reordered.model.blocks.map((node) => node.id), ["B", "A", "C"]);
  assert.deepEqual(reordered.model.edges.map((edge) => [edge.start, edge.end]), [["A", "B"], ["B", "C"]]);
});
test("同じ行の入れ子と、後から付けた表示名・幅を読み分ける", async () => {
  const code = 'block\nblock:G A B\nend\nG["後の題"]\nA:3\n';
  await exercise(block, code);
  assert.equal(await setField(block, code, "block:G", "label", "新しい題"), code.replace('G["後の題"]', 'G["新しい題"]'));
  assert.equal(await setField(block, code, "block:G", "width", "7"), code.replace("block:G A B", "block:G:7 A B"));
  assert.equal(await setField(block, code, "block:A", "width", "7"), code.replace("block:G A B", "block:G A:7 B"));
});
