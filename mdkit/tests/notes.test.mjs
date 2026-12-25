/** スイムレーンのメモの吹き出し。本物の Mermaid に描かせて、重なりと、残るべき物を確かめる。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import mermaid from "mermaid";
import { bubble, contrast, drawWithNotes, notesOf, paintOf, readScene, roughMeasure, wrap } from "../src/core/diagrams/noteDraw.ts";
import { placeNotes, TAIL } from "../src/core/diagrams/noteLayout.ts";
import { attr, hasClass, kids, parseSvg, writeSvg } from "../src/core/svgTree.ts";

mermaid.initialize({ startOnLoad: false, securityLevel: "strict", output: { cssVariables: false } });
const modelOf = async (code) => (await mermaid.prepare(code)).parse.model;
const all = (node) => [node, ...kids(node).flatMap(all)];
const box = (node) => { const [, x, y] = /translate\((-?[\d.]+),(-?[\d.]+)\)/.exec(attr(node, "transform")).map(Number); const rect = kids(node).find((c) => c.name === "rect"); return { x: x + Number(attr(rect, "x")), y: y + Number(attr(rect, "y")), w: Number(attr(rect, "width")), h: Number(attr(rect, "height")) }; };
const over = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** 描いた図を読み直して、吹き出しが図形・線・文字・ほかの吹き出し・レーンの境に掛かっていないかを見る。 */
async function check(code, dark = true) {
  const model = await modelOf(code), svg = await drawWithNotes(mermaid, "t", code, dark);
  const root = parseSvg(svg), layer = kids(root).find((c) => hasClass(c, "mdk-notes"));
  assert.ok(layer, "吹き出しの層が無い");
  const notes = all(layer).filter((c) => hasClass(c, "mdk-note"));
  root.children = root.children.filter((c) => c !== layer);
  const { scene } = readScene(root, model);
  for (const note of notes) {
    const own = box(note), id = attr(note, "data-id");
    for (const [name, node] of scene.nodes) assert.ok(!over(own, node.box), `${id} が ${name} に重なる`);
    for (const { a, b } of scene.lines) assert.ok(!over(own, { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }), `${id} が流れの線に重なる`);
    for (const other of scene.blocks) assert.ok(!over(own, other), `${id} が文字か矢じりに重なる`);
    for (const other of notes) if (other !== note) assert.ok(!over(own, box(other)), `${id} がほかのメモに重なる`);
    assert.ok(own.x >= scene.view.x && own.y >= scene.view.y && own.x + own.w <= scene.view.x + scene.view.w && own.y + own.h <= scene.view.y + scene.view.h, `${id} が図からはみ出す`);
  }
  return { svg, root, layer, notes, scene, model };
}
const laneOf = (scene, own) => scene.lanes.findIndex((lane) => own.x >= lane.x && own.x + own.w <= lane.x + lane.w && own.y >= lane.y && own.y + own.h <= lane.y + lane.h);

const MEMO = ["入力した番号の桁数と、使える文字だけでできているかを確かめる", "上限額を超えたら担当者へ知らせる", "再送は 3 回まで", "受け付けた番号を控えに残す。\n控えは 90 日後に消える", "外の会社の応答を最大 30 秒待つ"];
function sample(direction, count, every) {
  const out = [`swimlane ${direction}`];
  for (let lane = 0; lane < 4; lane++) {
    out.push(`  subgraph L${lane} ["レーン ${lane}"]`);
    for (let i = lane; i < count; i += 4) { out.push(i % 5 === 3 ? `    P${i}{"良いか"}` : `    P${i}["手順 ${i}"]`); if (i % every === 0) out.push(`    M${i}@{ shape: ${i % 3 ? "brace" : "braces"}, label: "${MEMO[i % 5].replace("\n", "<br/>")}" }`); }
    out.push("  end");
  }
  for (let i = 0; i < count - 1; i++) out.push(`  P${i} -->${i % 5 === 3 ? "|はい|" : ""} P${i + 1}`);
  for (let i = 3; i < count; i += 5) out.push(`  P${i} -->|いいえ| P${i - 3}`);
  for (let i = 0; i < count; i += every) out.push(`  P${i} -.- M${i}`);
  return out.join("\n");
}

for (const direction of ["TB", "LR"]) for (const [count, every] of [[8, 1], [12, 2], [24, 3]]) test(`${direction} の ${count} 手順: 吹き出しは何にも重ならない`, async () => {
  const { notes, layer, scene, model } = await check(sample(direction, count, every));
  assert.equal(notes.length, Math.ceil(count / every));
  for (const note of notes) assert.notEqual(laneOf(scene, box(note)), -1, "図の中に収まる");
  // 図の上で選べるように、図形と線の印が全部残る。
  const marks = new Set(all(layer).map((c) => attr(c, "data-ast")).filter(Boolean));
  for (const { vertex, edges } of notesOf(model)) for (const ast of [vertex.ast, ...edges.map((edge) => edge.ast)]) assert.ok(marks.has(ast), ast);
});

test("離れた相手への線は、流れの線と同じ縦横にしない", async () => {
  const { layer } = await check(`swimlane LR\n  subgraph a ["あ"]\n    A --> B\n  end\n  subgraph b ["い"]\n    C --> D\n  end\n  B --> C\n  N@{ shape: comment, label: "2 か所を指すメモ" }\n  N -.- A & D`);
  const lines = kids(layer).filter((c) => hasClass(c, "mdk-note-line"));
  assert.equal(lines.length, 2);
  for (const line of lines) {
    const [x1, y1, x2, y2] = attr(kids(line)[0], "d").match(/-?[\d.]+/g).map(Number);
    if (Math.hypot(x2 - x1, y2 - y1) > TAIL) assert.ok(Math.min(Math.abs(x2 - x1), Math.abs(y2 - y1)) > 3, "斜めの線");
  }
});

test("入らないときは図を広げ、図形の大きさは変えない", async () => {
  const code = `swimlane TB\n  subgraph a ["あ"]\n    A --> B --> C\n    N@{ shape: comment, label: "${"とても長いメモ。".repeat(12)}" }\n  end\n  B -.- N`;
  const { scene, root } = await check(code);
  const bare = parseSvg((await mermaid.render("t", code.replace(/\n\s+N@.*/, "").replace(/\n\s+B -\.- N/, ""))).svg), before = readScene(bare, await modelOf(code)).scene;
  assert.ok(scene.view.w * scene.view.h > before.view.w * before.view.h);
  for (const [id, node] of before.nodes) for (const side of ["w", "h"]) assert.equal(Math.round(scene.nodes.get(id).box[side]), Math.round(node.box[side]));
  assert.match(attr(root, "viewBox"), /^0 0 /);
});

test("切り開ける所が無ければ、図の右の外に置く", () => {
  const scene = { view: { x: 0, y: 0, w: 100, h: 100 }, lanes: [{ x: 0, y: 0, w: 100, h: 100 }], groups: [], nodes: new Map([["A", { box: { x: 0, y: 0, w: 100, h: 100 }, outline: "rect" }]]), blocks: [], lines: [], fences: [], joints: [] };
  const { placed, scene: done, stretches } = placeNotes(scene, [{ id: "N", targets: ["A"], sizes: [{ w: 80, h: 30, lines: ["x"] }] }, { id: "M", targets: ["A"], sizes: [{ w: 80, h: 30, lines: ["y"] }] }]);
  assert.equal(stretches.length, 0);
  assert.ok(placed.every((item) => item.box.x > 100 && item.leaders.length === 1) && !over(placed[0].box, placed[1].box));
  assert.ok(done.view.w >= placed[0].box.x + 80);
});

test("つなぎの無いメモは、書いてあるレーンに置く", async () => {
  const { notes, scene } = await check(`swimlane TB\n  subgraph a ["あ"]\n    A --> B\n  end\n  subgraph b ["い"]\n    C --> D\n    N@{ shape: comment, label: "つないでいないメモ" }\n  end\n  B --> C`);
  assert.equal(laneOf(scene, box(notes[0])), 1);
});

test("矢印でつないだメモは流れに残し、読める色の箱にする", async () => {
  const code = `swimlane TB\n  subgraph a ["あ"]\n    A --> N\n    N@{ shape: brace, label: "結果" }\n  end\n  classDef memo color:#333\n  class N memo`;
  assert.deepEqual(notesOf(await modelOf(code)), []);
  const node = all(parseSvg(await drawWithNotes(mermaid, "t", code, true))).find((c) => attr(c, "data-ast") === "n:N");
  assert.ok(contrast(attr(kids(node).find((c) => c.name === "rect"), "fill"), attr(kids(node).find((c) => c.name === "text"), "fill")) >= 4.5);
});

test("指定した色は使い、読めない組み合わせだけ直す", () => {
  const vertex = { id: "N", ast: "n:N", text: "x", classes: ["memo"] }, paint = (styles, dark) => paintOf({ vertices: [], edges: [], classes: [{ id: "memo", styles }] }, vertex, dark);
  assert.deepEqual(paint(["fill:#fffde7", "stroke:#b58900", "color:#333"], true), { fill: "#fffde7", stroke: "#b58900", ink: "#333" });
  for (const dark of [true, false]) for (const styles of [[], ["color:#333"], ["color:#eee"], ["fill:#123456", "color:#222"], ["fill:red"]]) { const { fill, ink } = paint(styles, dark); assert.ok(contrast(fill, ink) >= 4.5, `${styles} ${dark}`); }
});

test("Windows の改行も同じに描き、縦のスイムレーンはメモがなくても経路を整える", async () => {
  const code = sample("TB", 8, 2);
  assert.equal(await drawWithNotes(mermaid, "t", code.replace(/\n/g, "\r\n"), false), await drawWithNotes(mermaid, "t", code, false));
  assert.match(await drawWithNotes(mermaid, "t", 'swimlane TB\n  subgraph a ["あ"]\n    A --> B\n  end', false), /edgePaths/);
  assert.equal(await drawWithNotes(mermaid, "t", 'flowchart TB\n  A --> B', false), null);
  assert.equal(await drawWithNotes(mermaid, "t", 'sequenceDiagram\n  A->>B: comment', false), null);
});

test("文字は語の途中で折り返さず、行の頭に句点を置かない", () => {
  const width = (text) => roughMeasure(text, 1);
  assert.deepEqual(wrap("払い出しアクセスポイントに", 9, width), ["払い出し", "アクセスポイントに"]);
  assert.deepEqual(wrap("あいうえお。かき", 5, width), ["あいうえお。", "かき"]);
  assert.deepEqual(wrap("一\n二", 9, width), ["一", "二"]);
  assert.equal(wrap("abcdefghij", 2, width).join(""), "abcdefghij");
});

test("SVG は読んで書いても変わらず、文字の記号も安全なまま", async () => {
  const code = 'swimlane TB\n  subgraph a ["あ"]\n    A["x"]\n    N@{ shape: comment, label: "a < b & c > d" }\n  end\n  A -.- N';
  const { svg } = await mermaid.render("t", code);
  assert.equal(writeSvg(parseSvg(svg)), writeSvg(parseSvg(writeSvg(parseSvg(svg)))));
  const drawn = await drawWithNotes(mermaid, "t", code, false);
  assert.match(drawn, /a &lt; b &amp; c &gt; d/);
  assert.match(bubble({ x: 0, y: 0, w: 80, h: 30 }, [{ target: "A", side: "top", from: { x: 16, y: 0 }, to: { x: 20, y: -20 } }]), /^M6,0.*L20,-20L.*Z$/);
});

const REGION = `swimlane TB
  subgraph user ["利用者"]
    A["注文する"]
    subgraph area1 ["決済の範囲"]
      R["決済画面"]
    end
    %% mdkit_extension group: 決済
    Z["完了画面"]
  end
  subgraph tc ["システム"]
    B["在庫を見る"]
    subgraph area2 ["決済の範囲"]
      C["決済処理"]
      D["控えを残す"]
    end
    %% mdkit_extension group: 決済
  end
  A --> B --> R --> C --> D --> Z
  N@{ shape: brace, label: "${"長い説明。".repeat(8)}" } -.- C
  style area1 fill:none,stroke:#3b82f6,stroke-dasharray:5 5
  style area2 fill:none,stroke:#3b82f6,stroke-dasharray:5 5`;
/** 点が輪郭の中にあるか。 */
const insideOf = (d, p) => { const points = d.slice(1, -1).split("L").map((v) => v.split(",").map(Number)); let on = false; points.forEach(([x1, y1], k) => { const [x2, y2] = points.at(k - 1); if (y1 > p.y !== y2 > p.y && p.x < (x2 - x1) * (p.y - y1) / (y2 - y1) + x1) on = !on; }); return on; };
for (const code of [REGION, REGION.replace("swimlane TB", "swimlane LR"), REGION.replace(/\n  N@.*/, "")]) test(`レーンをまたぐ囲みは 1 つの枠になり、囲まない物は入らない（${code.length}）`, async () => {
  const model = await modelOf(code), root = parseSvg(await drawWithNotes(mermaid, "t", code, true)), regions = all(root).filter((c) => hasClass(c, "mdk-region"));
  assert.equal(regions.length, 1);
  assert.equal(all(root).filter((c) => c.name === "text" && c.children[0] === "決済の範囲").length, 1);
  assert.ok(!all(root).some((c) => attr(c, "data-id") === "area2"));
  const path = kids(regions[0])[0], d = attr(path, "d");
  assert.equal(attr(path, "stroke-dasharray"), "5 5");
  assert.equal(d.match(/M/g).length, 1);
  root.children = root.children.filter((c) => typeof c === "string" || !hasClass(c, "mdk-notes"));
  const { scene } = readScene(root, model);
  for (const [id, { box: b }] of scene.nodes) assert.equal(insideOf(d, { x: b.x + b.w / 2, y: b.y + b.h / 2 }), ["R", "C", "D"].includes(id), id);
});
test("レーン内の空白が前のグループまで伸びても、二つの枠と題が重ならない", async () => {
  const code = `swimlane TB
  subgraph left ["左"]
    subgraph a1 ["前半"]
      A["入力"]
      B["確認"]
      C["完了"]
    end
    %% mdkit_extension group: 1
    subgraph a2 ["後半"]
      D["開始"]
      E["完了"]
    end
    %% mdkit_extension group: 2
  end
  subgraph right ["右"]
    X{"分岐"}
    subgraph b1 ["前半"]
      F["受付"]
      G["登録"]
    end
    %% mdkit_extension group: 1
    subgraph b2 ["後半"]
      H["更新"]
    end
    %% mdkit_extension group: 2
  end
  X -->|通常| F --> A --> B --> G --> C
  C --> D --> H --> E`;
  const renderer = {
    prepare: (source) => mermaid.prepare(source),
    async render(...args) {
      const root = parseSvg((await mermaid.render(...args)).svg);
      // 分岐の配置次第で Mermaid が返す、所属する図形より大幅に上から始まる枠を再現する。
      const [rect, label] = kids(all(root).find((node) => attr(node, "data-id") === "a2"));
      rect.attrs.set("height", String(Number(attr(rect, "height")) + 300));
      for (const item of [rect, label]) item.attrs.set("y", String(Number(attr(item, "y")) - 300));
      return { svg: writeSvg(root) };
    },
  };
  const root = parseSvg(await drawWithNotes(renderer, "t", code, false));
  const bounds = all(root).filter((c) => hasClass(c, "mdk-region")).map((node) => {
    const [path, title] = kids(node);
    const ys = attr(path, "d").slice(1, -1).split("L").map((pair) => Number(pair.split(",")[1]));
    assert.equal(ys.length, 4);
    assert.ok(Math.min(...ys) < Number(attr(title, "y")) && Number(attr(title, "y")) < Math.max(...ys));
    return [Math.min(...ys), Math.max(...ys)];
  });
  assert.equal(bounds.length, 2);
  assert.ok(bounds[1][0] - bounds[0][1] >= 39.99);
});
test("フロー図のメモも吹き出しになる", async () => {
  const { notes } = await check('flowchart TB\n  A["受付"] -->|はい| B{"良いか"}\n  B --> C\n  B --> D\n  subgraph g ["組"]\n    D --> E\n  end\n  N@{ shape: brace, label: "番号の桁数を確かめる" } -.- B\n  M@{ shape: brace, label: "控えを残す" } -.- E');
  assert.equal(notes.length, 2);
});
