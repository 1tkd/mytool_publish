import assert from "node:assert/strict";
import test from "node:test";
import { flow } from "../../src/core/diagrams/flow.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [flow.template, "flowchart LR;\n  %% 覚え書き\n  subgraph one\n    A[\"日本 語\"] -->|\"引き渡す\"| B@{ shape: doc, label: \"文書\" }\n    subgraph inner [\"内 側\"]\n      C((接点))\n    end\n  end\n  subgraph 題 の文\n    D([終了])\n  end\n  A & C --> D; C -.-> B\n  classDef custom fill:#f00\n  class A custom\n"];
SAMPLES.push('flowchart TB\n  A@{ icon: "symbol:star", form: "square", label: "記号" }\n  B@{ img: "data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'/%3E", label: "画像", w: 80, h: 60 }\n  A --> B');
SAMPLES.push('flowchart-elk LR\n  A -->\n  %% 線の途中でも残す\n  B["日本 語"]');
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(flow, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("flowchart")) await exercise(flow, code); });
test("文字と囲みの題は、頼んだ範囲だけ変える", async () => {
  const code = 'flowchart LR\n  %% 残す\n  subgraph one\n    A["前 の文字"] --> B\n  end\n  style A fill:red\n';
  assert.equal(await setField(flow, code, "n:A", "text", "新しい文字"), code.replace('"前 の文字"', '"新しい文字"'));
  const title = await setField(flow, code, "s:one", "title", "新しい題");
  assert.equal(title, code.replace('subgraph one', 'subgraph one ["新しい題"]'));
  const sheet = flow.read(await parse(title));
  assert.equal(get(sheet, "s:one").label, "新しい題");
});

test("名前付き図形を楕円へ替えても、文字と未知の属性を残す", async () => {
  const code = 'flowchart TB\n  A@{ shape: rect, label: "元 の文字", custom: "残す" } --> B\n  %% 覚え書き\n';
  assert.equal(await setField(flow, code, "n:A", "shape", "ellipse"), code.replace('A@{ shape: rect,', 'A(-"元 の文字"-)@{'));
  const next = await setField(flow, code, "n:A", "shape", "ellipse");
  assert.equal(get(flow.read(await parse(next)), "n:A").fields.find((field) => field.id === "shape").value, "ellipse");
});

test("囲みで包む・外す・中へ足す操作が、中身と線を保つ", async () => {
  const code = 'flowchart LR; A["日本 語"] --> B; C[別]\n%% 残す\nclassDef custom fill:red\nclass A custom\n';
  const initial = flow.read(await parse(code));
  const wrapped = get(initial, "n:A").adds.find((add) => add.id === "group").run();
  const sheet = flow.read(await parse(wrapped.code)), group = get(sheet, wrapped.select);
  assert.equal(get(sheet, "n:A").parent, group.id);
  assert.equal(get(sheet, "n:B").parent, undefined);
  assert.equal(sheet.items.filter((item) => item.shape === "line").length, 1);
  const added = group.adds.find((add) => add.id === "rect").run();
  assert.equal(get(flow.read(await parse(added.code)), added.select).parent, group.id);
  const unwrapped = group.remove();
  assert.equal(get(flow.read(await parse(unwrapped.code)), "n:A").parent, undefined);
  assert.ok(unwrapped.code.includes('A["日本 語"] --> B'));
  assert.ok(unwrapped.code.includes("class A custom"));
});

test("自動で名の付く囲みの題を替えても、元のIDを選べる", async () => {
  const code = 'flowchart TD\n  subgraph 題 の文\n    A\n  end\n';
  assert.equal(await setField(flow, code, "s:subGraph0", "title", "新しい題"), code.replace("subgraph 題 の文", 'subgraph subGraph0 ["新しい題"]'));
});

test("文字として入力した実体参照と引用符を、そのまま読み戻す", async () => {
  for (const before of ['A[前]', 'A@{ label: "前" }']) for (const value of ['#quot; &quot; &amp; <br>', '"引用" #35; 日本 語']) {
    const code = await setField(flow, `flowchart TD\n  ${before}`, "n:A", "text", value);
    assert.equal(get(flow.read(await parse(code)), "n:A").fields.find((field) => field.id === "text").value, value);
  }
});
