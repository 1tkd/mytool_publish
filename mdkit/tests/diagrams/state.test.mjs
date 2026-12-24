import assert from "node:assert/strict";
import test from "node:test";
import { state } from "../../src/core/diagrams/state.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [state.template, `stateDiagram
  %% 全体の覚え書き
  direction LR
  state "処 理 中" as A {
    direction TB
    state 条件 <<choice>>
    [*] --> 条件
    条件 --> B : はい
    B: 待 機
    state 入れ子 {
      C --> D
      D --> [*]
    }
    --
    state 分岐 <<fork>>
    state 合流 <<join>>
    分岐 --> 合流
    note right of 分岐 : 覚え書き#59; 続き
    %% 内側の覚え書き
  }
  [*] --> A
  A --> Z : 終わる
  Z: 完了
  note left of Z
    複数行の
    日本語メモ
  end note
  classDef red fill:#f00
  class Z red
`, `stateDiagram-v2
  %% 説明と見た目を残す
  A: 空 白
  A: 二行目
  A:::red --> B : 進む
  B --> C
  C --> A
  note right of A : メモ
  classDef red fill:#f00
  class B,C red
`, 'stateDiagram\n  A --> B', 'stateDiagram\n  state A {\n    [*] --> B\n    B --> [*] %% 終了の覚え書き\n  }\n  A --> A\n  A --> Z\n  A --> Z\n  Z --> A', 'stateDiagram\n  state "外側" as A {\n    state "内側" as B {\n      [*] --> C\n      C --> [*]\n    }\n  }\n  note right of A\n本文に: コロン; 区切り\n  end note'];

SAMPLES.push('stateDiagram\nA --> B : 進む %% 線のコメント\nB: 待機 %% 状態のコメント\n');

test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(state, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("stateDiagram")) await exercise(state, code); });
test("主な操作はコメント・字下げ・見た目をそのまま残す", async () => {
  const code = 'stateDiagram-v2\n  %% 残す\n  state "待 機" as A\n  A:::red --> B : 進む\n  B --> A\n  note right of A : メモ\n  classDef red fill:#f00\n';
  assert.equal(await setField(state, code, "n:A", "name", "待機"), code.replace(/\bA\b/g, "待機"));
  assert.equal(await setField(state, code, "e:A>B", "label", "更新"), code.replace(": 進む", ": 更新"));
  assert.equal(await setField(state, code, "note:1", "side", "left"), code.replace("note right", "note left"));
  const sheet = state.read(await parse(code));
  assert.equal(get(sheet, "e:B>A").reverse().code, code.replace("  B --> A", "  A --> B"));
});
