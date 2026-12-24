import assert from "node:assert/strict";
import test from "node:test";
import { requirement } from "../../src/core/diagrams/requirement.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [requirement.template, `requirementDiagram
  %% 全体の覚え書き
  direction RL
  requirement "注文 要件" {
    id: "R 1"
    %% 要件の覚え書き
    text: "注文を保存する; 後で読む"
    risk: high
    verifymethod: test
  }
  functionalRequirement F {
    id: 2
    text: "**機能**"
    risk: low
    verifymethod: inspection
  }
  interfaceRequirement I {
    risk: medium
    verifymethod: analysis
  }
  performanceRequirement P {
    verifymethod: demonstration
  }
  physicalRequirement H {
  }
  designConstraint D {
    text: "制約"
  }
  element "保存 処理" {
    type: "処理の種類"
    docRef: "資料: 1; 節"
  }
  "保存 処理" - satisfies -> "注文 要件"
  "注文 要件" - contains -> F
  F - copies -> I
  I - derives -> P
  P - verifies -> H
  H - refines -> D
  D <- traces - "注文 要件"
  classDef main fill:#eee
  class F,I main
  style F,I stroke:#333
`, `requirementDiagram
  requirement R:::main {
    id: "先の番号"
    id: "残す番号"
    text: "a #quot;b#quot; #35;1"
  }
  %% 空の要素
  element E {
  }
  R <- copies - E
  E - traces -> R
  E - verifies -> R
  R - contains -> R
  classDef main fill:#fef;
  style R fill:#eee
`];

test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(requirement, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("requirementDiagram")) await exercise(requirement, code); });
test("名前・本文・逆向きの関係は必要な範囲だけを書き換える", async () => {
  const code = 'requirementDiagram\n  %% 残す\n  requirement R {\n    id: 1\n    text: old\n    %% 中のコメント\n  }\n  element E {\n    type: code\n  }\n  R <- copies - E\n  classDef main fill:#eee;\n  style R fill:#fff\n';
  assert.equal(await setField(requirement, code, "requirement:R", "text", '新しい "文"'), code.replace("text: old", 'text: "新しい #quot;文#quot;"'));
  assert.equal(await setField(requirement, code, "requirement:R", "name", "要件 名"), code.replaceAll("requirement R", 'requirement "要件 名"').replace("  R <-", '  "要件 名" <-').replace("style R ", 'style "要件 名" '));
  const sheet = requirement.read(await parse(code));
  assert.equal(get(sheet, "relation:E->R").reverse().code, code.replace("R <- copies - E", "E <- copies - R"));
  const removed = get(sheet, "requirement:R").remove();
  assert.ok(removed.code.includes("%% 中のコメント"));
  assert.ok(requirement.read(await parse(removed.code)));
});
test("値の中の %% と、引用した値の後ろのコメントを区別する", async () => {
  const code = 'requirementDiagram\nrequirement R {\nid: 1 %% 番号の一部\ntext: "説明" %% 残すコメント\n}\n';
  const sheet = requirement.read(await parse(code));
  assert.equal(get(sheet, "requirement:R").fields.find((field) => field.id === "id").value, "1 %% 番号の一部");
  assert.equal(await setField(requirement, code, "requirement:R", "id", "番号2"), code.replace("1 %% 番号の一部", '"番号2"'));
  const removed = get(sheet, "requirement:R").remove();
  assert.ok(removed.code.includes("%% 残すコメント"));
  assert.ok(!removed.code.includes("%% 番号の一部"));
  assert.ok(requirement.read(await parse(removed.code)));
});
