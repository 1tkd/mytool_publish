import assert from "node:assert/strict";
import test from "node:test";
import { classDiagram } from "../../src/core/diagrams/classDiagram.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [classDiagram.template, `classDiagram
  %% 全体の覚え書き
  direction RL
  namespace 業務["業 務"] {
    namespace 内部 {
      class A["顧 客"] {
        <<interface>>
        %% 属性の覚え書き
        +String 氏名$
        -番号 : int
        #読む(int 番号) String*
        ~保存()$
      }
    }
    class B~T~
  }
  A "1" o..|> "0..*" B : 持つ
  B: +List~int~ 値
  <<service>> B
  note for A "複数<br>行; のメモ"
  note "全体のメモ"
  classDef red fill:#f00
  style A fill:#fff
`, `classDiagram
  class \`空 白\`
  \`空 白\` <|-- B
  B *-- C
  C o-- D
  D --> E
  E -- F
  F ..> G
  G ..|> H
  H .. I
  I <|--|> J
  J --() 窓口
  別窓口 ()-- B
  note for B "日本語のメモ"
`, 'classDiagram\n  A --> B', 'classDiagram\n  class A {\n    int x\n    %% 本文に残す\n    int y\n  }\n  A --> A\n  A --> B\n  A --> B\n  B --> A', 'classDiagram\n  namespace N {\n    note "名前空間のメモ"\n  }\n  class A', 'classDiagram\n  class A\n  <<interface>> A\n  class B', 'classDiagram\n  note "最後のメモ"'];

SAMPLES.push('classDiagram\nclass A {\n +int x %% 属性のコメント\n +go() int %% 操作のコメント\n}\nA --> B : 関係 %% 線のコメント\n');

test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(classDiagram, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("classDiagram")) await exercise(classDiagram, code); });
test("主な操作は関係のない文字をそのまま残す", async () => {
  const code = 'classDiagram\n  %% 残す\n  class A {\n    +String 氏名\n    +読む() int\n  }\n  A "1" --> "*" B : 持つ\n  style A fill:#fff\n';
  assert.equal(await setField(classDiagram, code, "m:A#1", "visibility", "-"), code.replace("+String 氏名", "-String 氏名"));
  assert.equal(await setField(classDiagram, code, "e:A>B", "label", "更新"), code.replace(": 持つ", ": 更新"));
  assert.equal(await setField(classDiagram, code, "n:A", "name", "Customer"), code.replace(/\bA\b/g, "Customer"));
  const sheet = classDiagram.read(await parse(code));
  assert.equal(get(sheet, "m:A#2").remove().code, code.replace("    +読む() int\n", ""));
});
