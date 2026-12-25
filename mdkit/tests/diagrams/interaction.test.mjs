import assert from "node:assert/strict";
import test from "node:test";
import { connected, connectionsOf, panOffset, zoomScale } from "../../src/react/diagramInteraction.ts";
import { compactLanes } from "../../src/core/diagrams/noteLayout.ts";

test("図形は直接の接続、線は両端だけを強調する。非表示の線は除く", () => {
  const items = ["A", "B", "C", "D"].map((id) => ({ id, fields: [] }));
  items.push({ id: "ab", from: "A", to: "B" }, { id: "bc", from: "B", to: "C" },
    { id: "cd", from: "C", to: "D" }, { id: "bd", from: "B", to: "D", marks: [] });
  const places = new Map(items.map((item) => [item.id, { line: item.from ? {} : null }]));
  const links = connectionsOf(items, { places });
  assert.deepEqual(connected(links, "B"), new Set(["A", "B", "C", "ab", "bc"]));
  assert.deepEqual(connected(links, "bc"), new Set(["B", "C", "bc"]));
  assert.equal(connected(links, null).size, 0);
});

test("マウスに追従し、枠に収まる向きは動かない。小さな図でも最大3倍", () => {
  assert.deepEqual([-.1, 0, .25, .5, 1, 1.1].map((x) => panOffset(1400, 600, x)), [0, 0, 200, 400, 800, 800]);
  assert.equal(panOffset(500, 800, .9), 0);
  assert.equal(zoomScale(100, 960), 3);
  assert.equal(zoomScale(900, 900), 2);
  assert.equal(zoomScale(2000, 900), 1);
});

test("レーンの横の余白だけを縮め、図形と矢印の説明、見出しの幅を保つ", () => {
  const view = { x: 0, y: 0, w: 1600, h: 200 };
  const scene = { view, lanes: [{ ...view, w: 800 }, { ...view, x: 800, w: 800 }],
    nodes: new Map([["a", { box: { x: 300, y: 80, w: 140, h: 40 } }], ["b", { box: { x: 1200, y: 80, w: 140, h: 40 } }]]),
    lines: [{ a: { x: 440, y: 100 }, b: { x: 1200, y: 100 } }], blocks: [{ x: 600, y: 90, w: 150, h: 20 }], groups: [], fences: [], joints: [] };
  const result = compactLanes({ scene, placed: [], stretches: [] }, [140, 400]).scene;
  const a = result.nodes.get("a").box, b = result.nodes.get("b").box, label = result.blocks[0];
  assert.ok(result.view.w < 1100 && result.lanes[1].w >= 440);
  assert.equal(result.lines[0].a.x, a.x + 140);
  assert.equal(result.lines[0].b.x, b.x);
  assert.equal(label.w, 150);
  assert.ok(label.x - (a.x + a.w) >= 24 && b.x - (label.x + label.w) >= 24);
});
