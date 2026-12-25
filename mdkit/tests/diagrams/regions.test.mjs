/** 囲み（レーンをまたぐ物も）とメモを足す操作。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { flow } from "../../src/core/diagrams/flow.ts";
import { swimlane } from "../../src/core/diagrams/swimlane.ts";
import { outline, setStyle, styleOf } from "../../src/core/diagrams/regions.ts";
import { exercise, get, parse, setField } from "./harness.mjs";

const read = async (driver, code) => driver.read(await parse(code));
const LANES = `swimlane TB
  subgraph a ["あ"]
    A["注文"]
    R["画面"] --> Z["完了"]
  end
  subgraph b ["い"]
    B["在庫"]
    C["決済"]
  end
  A --> B --> R
  R --> C
  linkStyle 1 stroke:#f00`;

test("2 つのレーンの物を囲むと、レーンごとに同じ題の枠を書き、1 つの項目になる", async () => {
  const made = (await read(swimlane, LANES)).enclose(["n:R", "n:C", "n:B"]);
  assert.match(made.code, /subgraph area \["囲み"\]\n\s+R\["画面"\]\n\s+end/);
  assert.match(made.code, /subgraph area2 \["囲み"\]\n\s+B\["在庫"\]\n\s+C\["決済"\]\n\s+end/);
  assert.equal(made.code.match(/\n +end\n +%% mdkit_extension group: 1\n/g).length, 2, "枠ごとに、すぐ後ろへ自動の番号を書く");
  assert.equal(styleOf(made.code, "area2").get("stroke-dasharray"), "5 5");
  const sheet = await read(swimlane, made.code);
  assert.deepEqual(sheet.items.filter((item) => item.kind === "囲み").map((item) => item.id), ["s:area"]);
  for (const id of ["n:R", "n:C", "n:B"]) assert.equal(get(sheet, id).parent, "s:area");
  assert.equal(get(sheet, "n:R").fields.find((field) => field.id === "parent").value, "s:a");
  assert.equal(get(sheet, "n:C").fields.find((field) => field.id === "parent").value, "s:b");
  const titled = get(sheet, "s:area").fields.find((field) => field.id === "title").set("決済の範囲").code;
  assert.equal(titled.match(/\["決済の範囲"\]/g).length, 2, "題は全部の枠で同じ");
  const red = get(sheet, "s:area").fields.find((field) => field.id === "color").set("#e5484d").code;
  assert.equal(red.match(/stroke:#e5484d/g).length, 2);
  const gone = get(sheet, "s:area").remove().code;
  assert.doesNotMatch(gone, /area|mdkit_extension/);
  assert.deepEqual((await read(swimlane, gone)).items.map((item) => item.id).sort(), (await read(swimlane, LANES)).items.map((item) => item.id).sort());
});
test("囲みに後から加えると、そのレーンの枠へ入り、無ければ枠を増やして結ぶ", async () => {
  const one = (await read(swimlane, LANES)).enclose(["n:B"]).code;
  assert.doesNotMatch(one, /mdkit_extension/, "1 つのレーンの中なら、独自の書き方は要らない");
  const two = await setField(swimlane, one, "n:A", "region", "s:area");
  assert.equal(two.match(/end\n +%% mdkit_extension group: 1\n/g).length, 2);
  const three = await setField(swimlane, two, "n:C", "region", "s:area");
  assert.equal(three.match(/subgraph area/g).length, 2);
  const sheet = await read(swimlane, three);
  for (const id of ["n:A", "n:B", "n:C"]) assert.equal(get(sheet, id).parent, "s:area");
  const out = await read(swimlane, await setField(swimlane, three, "n:C", "region", ""));
  assert.equal(get(out, "n:C").parent, "s:b");
});
test("レーンを消すと、またいだ囲みは残りのレーンの分だけになる", async () => {
  const code = (await read(swimlane, LANES)).enclose(["n:A", "n:B"]).code;
  const next = get(await read(swimlane, code), "s:a").remove().code;
  assert.equal(next.match(/mdkit_extension/g).length, 1);
  assert.deepEqual((await read(swimlane, next)).items.filter((item) => item.holds).map((item) => `${item.kind} ${item.id}`).sort(), ["レーン s:b", "囲み s:area2"].sort());
  assert.equal(get(await read(swimlane, next), "n:B").parent, "s:area2");
});
test("フロー図でも、外の物と中の物をまとめて囲める", async () => {
  const code = `flowchart TB\n  A --> B\n  subgraph g ["組"]\n    C --> D\n  end\n  B --> C`;
  const made = (await read(flow, code)).enclose(["n:B", "n:C"]);
  const sheet = await read(flow, made.code);
  assert.equal(sheet.items.filter((item) => item.kind === "囲み").length, 2);
  assert.equal(get(sheet, "n:B").parent, get(sheet, "n:C").parent);
});
test("メモは点線でつなぎ、線の番号をずらさない", async () => {
  const made = (await read(swimlane, LANES)).memo(["n:A", "n:C"]);
  const sheet = await read(swimlane, made.code);
  assert.equal(made.select, "n:memo");
  assert.equal(get(sheet, "n:memo").parent, "s:a");
  for (const id of ["e:A>memo", "e:C>memo"]) assert.equal(get(sheet, id).fields.find((field) => field.id === "look").value, "dotted none");
  assert.deepEqual((await parse(made.code)).model.edges.slice(0, 4).map((edge) => edge.ast), (await parse(LANES)).model.edges.map((edge) => edge.ast));
  assert.equal(get(await read(swimlane, (await read(swimlane, LANES)).memo([], ["s:b"]).code), "n:memo").parent, "s:b");
});
test("結んだ囲みのある図でも、すべての操作が効く", async () => {
  await exercise(swimlane, (await read(swimlane, LANES)).enclose(["n:R", "n:C"]).code);
  await exercise(flow, (await read(flow, `flowchart TB\n  A --> B\n  subgraph g ["組"]\n    C\n  end\n  B --> C`)).enclose(["n:B", "n:C"]).code);
});
test("1 つに結んだ囲みの中を押すと、押したレーンの側に足す", async () => {
  const code = (await read(swimlane, LANES)).enclose(["n:R", "n:C"]).code, region = get(await read(swimlane, code), "s:area");
  for (const lane of ["s:a", "s:b"]) {
    const made = region.adds.find((add) => add.id === "rect").run(["s:area", lane]);
    const item = get(await read(swimlane, made.code), made.select);
    assert.equal(item.parent, "s:area");
    assert.equal(item.fields.find((field) => field.id === "parent").value, lane);
  }
});
test("中身が無くなった枠は、結びと見た目の指定ごと片付ける", async () => {
  const code = (await read(swimlane, LANES)).enclose(["n:R", "n:C"]).code;
  const out = await setField(swimlane, code, "n:C", "region", "");
  assert.doesNotMatch(out, /area2/);
  assert.equal(out.match(/mdkit_extension/g).length, 1);
  assert.equal(get(await read(swimlane, out), "n:C").parent, "s:b");
  const one = get(await read(swimlane, code), "n:C").remove().code;
  assert.doesNotMatch(one, /area2/);
  assert.doesNotMatch(get(await read(swimlane, one), "n:R").remove().code, /area|mdkit_extension/);
});
test("別々の囲みを 2 つ作ると、番号が自動で分かれる", async () => {
  const one = (await read(swimlane, LANES)).enclose(["n:A", "n:B"]).code, two = (await read(swimlane, one)).enclose(["n:Z", "n:C"]);
  const sheet = await read(swimlane, two.code);
  assert.deepEqual([...two.code.matchAll(/group: (.*)/g)].map((found) => found[1]).sort(), ["1", "1", "2", "2"]);
  assert.deepEqual(sheet.items.filter((item) => item.kind === "囲み").map((item) => item.id).sort(), ["s:area", "s:area3"]);
  assert.equal(two.select, "s:area3");
  for (const [id, region] of [["n:A", "s:area"], ["n:B", "s:area"], ["n:Z", "s:area3"], ["n:C", "s:area3"], ["n:R", "s:a"]]) assert.equal(get(sheet, id).parent, region);
  assert.equal(get(await read(swimlane, get(sheet, "s:area").remove().code), "n:Z").parent, "s:area3", "片方を外しても、もう片方は残る");
  await exercise(swimlane, two.code);
});
test("手で書いたグループの名前は日本語でもよく、並べ替えても枠に付いて行く", async () => {
  const code = `flowchart TB\n  subgraph x ["一"]\n    A\n  end\n\n  %% ふつうのコメント\n  %% mdkit_extension group: 決済\n  subgraph y ["二"]\n    B\n  end\n  subgraph z ["一"]\n    C\n  end\n  %% mdkit_extension group: 決済\n  subgraph w ["三"]\n    D\n  end`;
  const sheet = await read(flow, code);
  assert.equal(get(sheet, "n:C").parent, "s:x");
  assert.equal(get(sheet, "s:z"), undefined);
  for (const [id, way] of [["s:y", "up"], ["s:y", "down"], ["s:w", "up"]]) assert.equal(get(await read(flow, get(sheet, id)[way]().code), "n:C").parent, "s:x", `${id} ${way}`);
  await exercise(flow, code);
});
test("見た目の指定は、頼んだ分だけを替える", () => {
  const code = "flowchart TB\n  A\n  style A fill:rgb(1, 2, 3),stroke:#111\n  style B fill:red";
  assert.equal(setStyle(code, ["A"], { stroke: "#222" }), code.replace("#111", "#222"));
  assert.equal(setStyle(code, ["A"], { stroke: "" }), code.replace(",stroke:#111", ""));
  assert.match(setStyle(code, ["C"], { stroke: "#222" }), /style C stroke:#222$/);
});
test("囲まない物が入り込む所は欠いた形にする", () => {
  const frame = { x: 0, y: 0, w: 100, h: 100 }, box = (x, y) => ({ x, y, w: 20, h: 20 });
  assert.deepEqual(outline(frame, [box(10, 10), box(70, 70)], []), [[{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]]);
  const [cut, ...more] = outline(frame, [box(10, 10), box(70, 70)], [box(10, 70)]);
  assert.equal(more.length, 0);
  assert.equal(cut.length, 6, "左下の角が欠ける");
  assert.deepEqual(outline(frame, [box(10, 10)], [box(200, 0)])[0].length, 4);
});
