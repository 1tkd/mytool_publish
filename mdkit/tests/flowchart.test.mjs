import assert from "node:assert/strict";
import test from "node:test";
import mermaid from "mermaid";
import { addNode, compareFlows, connect, insertNode, readFlow, removeEdge, removeNode, reverseEdge, setDirection, setEdge, setNode } from "../src/core/flowchart.ts";
import { documented } from "./diagrams/harness.mjs";
import { diagramKinds, isTemplate, kindOf } from "../src/core/diagramKinds.ts";

mermaid.initialize({ startOnLoad: false });

const decode = (text) => text.replace(/<br\s*\/?>/gi, "\n").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, value) => String.fromCodePoint(Number(value))).replace(/&amp;/g, "&");
const HEAD = { arrow_point: "arrow", arrow_circle: "circle", arrow_cross: "cross", arrow_open: "none" };
/** 本物の Mermaid が読んだ図を、こちらの形に揃える。 */
async function oracle(code) {
  const { parse: { model } } = await mermaid.prepare(code);
  const groups = model.subgraphs;
  const own = new Set(groups.map((group) => group.id));
  return {
    nodes: model.vertices.filter((node) => !own.has(node.id)).map((node) => [node.id, decode(node.text ?? node.id).trim()]).sort(),
    edges: model.edges.map((edge) => [edge.start, edge.end, decode(edge.text), edge.stroke, HEAD[edge.type.replace("double_", "")], edge.type.startsWith("double_"), edge.style ?? []]),
    groups: Object.fromEntries(groups.map((group) => [group.id, [...group.nodes].sort()])),
  };
}
const mine = (code) => { const flow = readFlow(code); return { nodes: [...flow.nodes.values()].map((node) => [node.id, node.text]).sort(), edges: flow.edges.map((edge) => [edge.from, edge.to, edge.text, edge.stroke, edge.head, edge.both]) }; };
async function agree(code) {
  const real = await oracle(code);
  assert.deepEqual(mine(code), { nodes: real.nodes, edges: real.edges.map((edge) => edge.slice(0, 6)) }, code);
  return real;
}

const SAMPLES = [
  "graph TD\n  A[家] --> B{行く?}\n  B -->|はい| C((駅))\n  B -. いいえ .-> D[(倉庫)]\n  A & D ==> E([終わり])\n  A --> C\n  A --> C\n  subgraph s1[組]\n    F --> G-x[ハイフン]\n  end\n  G-x --> s1",
  "%% 先頭\nflowchart LR;\n  A[\"a (b) #quot;c#quot;<br/>d\"]:::red --- B>旗];B --o C[/斜め/]; C --x D[\\逆\\]\n  D <--> E[/台形\\] ==太い==> F[\\逆台形/]\n  F --> A --> A\n  classDef red fill:#f00\n  linkStyle 0,2 stroke:#f00\n  style B fill:#0f0",
  "---\ntitle: x\n---\ngraph\n  A -- 文字 --> B{{六角}} -..-> C[[部品]] ~~~ D(((二重)))\n  E@{ shape: diam, label: \"判断\" } --> A\n  F(-楕円-)",
  "graph TD",
  "graph RL\n  A e1@--> B\n  B e2@==>|太い| C\n  e1@{ animate: true }\n  A --> A",
  "graph TD\n  subgraph 外\n    subgraph 中\n      A --> B\n    end\n    C\n  end\n  B --> C\n  class A,B big\n  click A \"https://example.com\"",
];
test("フロー図の図形・矢印・文字を、Mermaid と同じに読む", async () => { for (const code of SAMPLES) await agree(code); });

test("公式例の文字・線・囲みも、Mermaid 13 のモデルと一致する", async () => {
  for (const code of documented("flowchart")) {
    const real = await agree(code);
    assert.deepEqual([...readFlow(code).groups.keys()].sort(), Object.keys(real.groups).sort());
  }
});

test("読めない書き方があれば、図からは編集させない", () => {
  for (const code of ["sequenceDiagram\n A->>B: x", "graph TD\n A[a (b)] --> B", "graph TD\n A --> ", "graph TD\n A[| x |]", "graph TD\n subgraph a\n A", "graph TD\n A ??? B"]) assert.equal(readFlow(code), null, code);
});

const look = { stroke: "normal", head: "arrow", both: false };
test("矢印の途中の 1 本・まとめた矢印の 1 本だけを消し、ほかは残す", () => {
  assert.equal(removeEdge("graph TD\n  A[あ] --> B --> C --> D", { from: "B", to: "C", nth: 0 }), "graph TD\n  A[あ] --> B\n  C --> D");
  assert.equal(removeEdge("graph TD\n  A & B --> C[し]\n  linkStyle 0,1 stroke:red", { from: "A", to: "C", nth: 0 }), "graph TD\n  B --> C[し]\n  A\n  linkStyle 0 stroke:red");
  assert.equal(removeNode("graph TD\n  A --> B[い] --> C\n  %% 覚え書き\n  C --> D\n  style B fill:red\n  class A,B big", "B"), "graph TD\n  A\n  %% 覚え書き\n  C --> D\n  class A big");
});
test("足す・つなぐ・替えるは、頼んだ所だけを書き換える", () => {
  const code = "graph TD\n  A[家] --> B\n  subgraph s\n    C --> D\n  end\n  style A fill:red\n";
  assert.equal(addNode(code, "diamond", "行く?").code, "graph TD\n  A[家] --> B\n  subgraph s\n    C --> D\n  end\n  E{\"行く?\"}\n  style A fill:red\n");
  assert.equal(addNode(code, "rect", "次", { id: "D", look }).code, "graph TD\n  A[家] --> B\n  subgraph s\n    C --> D\n    D --> E[次]\n  end\n  style A fill:red\n");
  assert.equal(connect(code, "A", "D", { stroke: "dotted", head: "arrow", both: false }), code.replace("  end\n", "  end\n  A -.-> D\n"));
  assert.equal(setNode(code, "A", { kind: "cylinder" }), code.replace("A[家]", "A[(家)]"));
  assert.equal(setNode(code, "B", { text: "a [b]\n\"c\"" }), code.replace("--> B", '--> B["a [b]<br/>#quot;c#quot;"]'));
  assert.equal(setEdge(code, { from: "A", to: "B", nth: 0 }, { stroke: "thick", text: "はい" }), code.replace("-->", "==>|はい|"));
  assert.equal(reverseEdge(code, { from: "A", to: "B", nth: 0 }), code.replace("A[家] --> B", "B --> A[家]"));
  assert.equal(insertNode(code, { from: "A", to: "B", nth: 0 }, "rect", "間").code, code.replace("--> B", "--> E[間] --> B"));
  assert.equal(setDirection("graph\n A", "LR"), "graph LR\n A");
});

test("でたらめに続けて編集しても、Mermaid の読みと食い違わず、頼んだ物だけが変わる", async () => {
  let seed = 7;
  const rand = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const pick = (list) => list[rand(list.length)];
  const shapes = ["rect", "round", "stadium", "subroutine", "cylinder", "circle", "doublecircle", "ellipse", "diamond", "hexagon", "lean-right", "lean-left", "trapezoid", "trapezoid-alt", "flag"];
  const texts = ["家", "a (b)", "\"引用\"", "end", "1 < 2", "a\nb", "o k", "x", "#1", "a|b", "--> x", "- a", "50%"];
  const looks = ["normal", "dotted", "thick"].flatMap((stroke) => ["arrow", "circle", "cross", "none"].flatMap((head) => [false, true].map((both) => ({ stroke, head, both: both && head !== "none" }))));
  for (const start of SAMPLES) for (let round = 0; round < 3; round++) {
    let code = start;
    for (let step = 0; step < 14; step++) {
      const before = await agree(code);
      const flow = readFlow(code);
      const edge = flow.edges.length ? pick(flow.edges) : null;
      const node = flow.nodes.size ? pick([...flow.nodes.keys()]) : null;
      const expected = { nodes: new Map(before.nodes), edges: before.edges.map((item) => [...item]) };
      const kind = rand(8);
      if (kind === 0) { const text = pick(texts); const made = addNode(code, pick(shapes), text, node && rand(2) ? { id: node, look } : undefined); expected.nodes.set(made.id, text); code = made.code; expected.count = null; }
      else if (kind === 1 && node) { code = removeNode(code, node); expected.nodes.delete(node); expected.edges = expected.edges.filter((item) => item[0] !== node && item[1] !== node); expected.count = 1; }
      else if (kind === 2 && edge) { code = removeEdge(code, edge); expected.edges.splice(edge.index, 1); expected.count = 1; }
      else if (kind === 3 && edge) { const next = pick(looks); code = setEdge(code, edge, next); Object.assign(expected.edges[edge.index], { 3: next.stroke, 4: next.head, 5: next.both }); expected.count = 1; }
      else if (kind === 4 && edge && edge.stroke !== "invisible") { const text = pick(texts); code = setEdge(code, edge, { text }); expected.edges[edge.index][2] = text; expected.count = 1; }
      else if (kind === 5 && node) { const text = pick(texts); code = setNode(code, node, { text, kind: pick(shapes) }); expected.nodes.set(node, text); expected.count = 1; }
      else if (kind === 6 && edge) { code = reverseEdge(code, edge); Object.assign(expected.edges[edge.index], { 0: edge.to, 1: edge.from }); expected.count = 1; }
      else if (kind === 7 && edge) { const made = insertNode(code, edge, "rect", "間"); code = made.code; expected.nodes.set(made.id, "間"); expected.count = null; }
      const after = await agree(code);
      assert.deepEqual(after.nodes, [...expected.nodes].sort(), code);
      // 見た目の指定（linkStyle）も、同じ矢印に付いたまま。
      if (expected.count) assert.deepEqual(after.edges, expected.edges, code);
      else assert.deepEqual(after.edges.map((item) => JSON.stringify(item[6])).filter((item) => item !== "[]").length >= before.edges.map((item) => JSON.stringify(item[6])).filter((item) => item !== "[]").length, true, code);
      // 囲みに入っていた図形は、入ったまま。
      for (const [id, inside] of Object.entries(before.groups)) for (const name of inside) if (expected.nodes.has(name)) assert.ok(after.groups[id]?.includes(name), `${name} が ${id} から外れた\n${code}`);
    }
  }
});

test("図形と矢印ごとの違いは、書き方や並びの違いを数えない", () => {
  const changes = compareFlows(readFlow("graph TD\n A[家] --> B[駅] --> C\n B --> D"), readFlow("graph TD\n B[空港] ==> C\n A[\"家\"]-->B\n B --> E[店]"));
  assert.deepEqual([...changes.nodes], [["B", "change"], ["E", "add"]]);
  assert.deepEqual([...changes.edges].map(([edge, mark]) => [edge.from, edge.to, mark]), [["B", "C", "change"], ["B", "E", "add"]]);
  assert.deepEqual([changes.removedNodes, changes.removedEdges], [["D"], 1]);
});

test("ひな形は Mermaid が読め、種類を見分けられる", async () => {
  for (const kind of diagramKinds.filter((kind) => kind.id === "flow")) {
    assert.ok(await mermaid.parse(kind.template), kind.label);
    assert.equal(kindOf(`---\ntitle: a\n---\n%% 覚え書き\n${kind.template}`)?.id, kind.id);
    assert.ok(isTemplate(kind.template));
  }
  assert.equal(kindOf("なにか"), null);
});

test("名前付き図形を楕円へ替え、ほかの属性はそのまま残す", async () => {
  const code = 'flowchart LR\n  A@{ shape: rect, label: "日本 語", custom: "保持" } --> B';
  const next = setNode(code, "A", { kind: "ellipse" });
  assert.ok(!next.includes("undefined"));
  assert.ok(next.includes('custom: "保持"'));
  assert.equal(readFlow(next).nodes.get("A").kind, "ellipse");
  await agree(next);
});

test("追加した名前付き図形も、対応する形と文字を読み戻す", async () => {
  for (const kind of ["doc", "lin-doc", "paper-tape", "fork"]) {
    const made = addNode("flowchart TB", kind, "日本 語");
    await agree(made.code);
    assert.equal(readFlow(made.code).nodes.get(made.id).kind, kind);
  }
  assert.equal(readFlow("swimlane LR\n A --> B"), null);
  assert.equal(readFlow("agentflow TB\n A --> B"), null);
});

test("線をまたぐコメントと、別の図形の最終定義を残す", async () => {
  const code = 'flowchart-elk TD\n A -->\n %% 続く\n B[前]\n B[後]';
  await agree(code);
  const next = reverseEdge(code, { from: "A", to: "B", nth: 0 });
  assert.ok(next.includes("%% 続く"));
  assert.equal(readFlow(next).nodes.get("B").text, "後");
  await agree(next);
});
