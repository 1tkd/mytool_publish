import assert from "node:assert/strict";
import test from "node:test";
import { swimlane } from "../../src/core/diagrams/swimlane.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [swimlane.template, "swimlane-beta LR;\n  %% 覚え書き\n  subgraph first [\"受付 担当\"]\n    A([開始]) --> B[申請]\n    subgraph inner [\"内 側\"]\n      C{確認}\n    end\n  end\n  subgraph second\n    D((完了))\n  end\n  B -->|\"回す\"| C; C --> D\n  classDef custom fill:#f00\n  class B custom\n"];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(swimlane, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("swimlanes")) await exercise(swimlane, code); });
test("文字と囲みの題は、頼んだ範囲だけ変える", async () => {
  const code = 'swimlane LR\n  %% 残す\n  subgraph one\n    A["前 の文字"] --> B\n  end\n  style A fill:red\n';
  assert.equal(await setField(swimlane, code, "n:A", "text", "新しい文字"), code.replace('"前 の文字"', '"新しい文字"'));
  const title = await setField(swimlane, code, "s:one", "title", "新しい題");
  assert.equal(title, code.replace('subgraph one', 'subgraph one ["新しい題"]'));
  const sheet = swimlane.read(await parse(title));
  assert.equal(get(sheet, "s:one").label, "新しい題");
});

test("レーンを移すとき、ほかの所属と線のスタイルを保つ", async () => {
  const code = 'swimlane LR\n  subgraph one [受付]\n    A["処理"] --> B[後]\n  end\n  subgraph two [審査]\n    C --> D\n  end\n  %% 色も残す\n  linkStyle 0 stroke:red\n';
  const edited = await setField(swimlane, code, "n:A", "parent", "s:two");
  const reading = await parse(edited), sheet = swimlane.read(reading);
  assert.equal(get(sheet, "n:A").parent, "s:two");
  assert.equal(get(sheet, "n:B").parent, "s:one");
  assert.equal(get(sheet, "n:C").parent, "s:two");
  assert.deepEqual(reading.model.edges.find((edge) => edge.start === "A").style, ["stroke:red", "fill:none"]);
  assert.deepEqual(reading.model.edges.find((edge) => edge.start === "C").style, undefined);
  assert.ok(edited.includes("%% 色も残す"));
  const outside = await setField(swimlane, edited, "n:A", "parent", "");
  assert.equal(get(swimlane.read(await parse(outside)), "n:A").parent, undefined);
});

test("旧名も読み、空のレーンにも題と図形を足せる", async () => {
  const code = 'swimlane-beta TB; subgraph one; end';
  const sheet = swimlane.read(await parse(code));
  const added = get(sheet, "s:one").adds.find((add) => add.id === "rect").run();
  assert.equal(get(swimlane.read(await parse(added.code)), added.select).parent, "s:one");
  assert.ok(swimlane.words.test("swimlane-beta LR"));
});

test("移した線の先で、後から指定された文字を上書きしない", async () => {
  const code = 'swimlane LR\n  subgraph one\n    A[前] --> B[前]\n    B[後]\n  end\n  subgraph two\n    C\n  end\n  A[最後]\n';
  const edited = await setField(swimlane, code, "n:A", "parent", "s:two");
  const sheet = swimlane.read(await parse(edited));
  assert.equal(get(sheet, "n:A").label, "最後");
  assert.equal(get(sheet, "n:B").label, "後");
});
