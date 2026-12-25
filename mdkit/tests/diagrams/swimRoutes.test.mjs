import assert from "node:assert/strict";
import test from "node:test";
import { arrow, needsRoute, segments, shortRoute } from "../../src/core/diagrams/swimRoutes.ts";
import { cuts } from "../../src/core/diagrams/noteLayout.ts";

const view = { x: 0, y: 0, w: 1000, h: 600 };
const from = { x: 800, y: 160, w: 140, h: 40 };
const crossing = [{ a: { x: 450, y: 0 }, b: { x: 450, y: 580 } }];
test("遠回りをやめ、途中の箱やラベルを避けて別の線を飛び越す", () => {
  const to = { x: 60, y: 460, w: 140, h: 40 }, blocks = [{ x: 520, y: 160, w: 140, h: 80 }];
  const wire = { points: [{ x: 940, y: 180 }, { x: 980, y: 180 }, { x: 980, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 480 }, { x: 60, y: 480 }] };
  assert.ok(needsRoute(wire, [], []));
  const route = shortRoute(from, to, { x: 0, y: 0, w: 100, h: 30 }, view, blocks, crossing, []);
  assert.ok(route.label);
  assert.ok(route.points.every((p) => p.y >= 160 && p.y <= 500));
  assert.ok(segments(route.points).every(({ a, b }) => !cuts(a, b, blocks[0], 4)));
  assert.match(arrow(route.points, crossing).d, /A5 5/);
});
test("横並びの箱の間に障害物があっても、上から出ず下から入らない", () => {
  const to = { ...from, x: 40 }, obstacle = { ...from, x: 430 };
  const route = shortRoute(from, to, undefined, view, [obstacle], [], []);
  const p = route.points;
  assert.ok(p[0].y <= p[1].y && p.at(-1).y >= p.at(-2).y);
  assert.ok(segments(p).every(({ a, b }) => !cuts(a, b, obstacle, 5)));
});
