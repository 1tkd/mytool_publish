import test from "node:test";
import assert from "node:assert/strict";
import mermaid from "mermaid";
import { drawWithNotes } from "../../src/core/diagrams/noteDraw.ts";
import { mermaidConfig, standardStyle } from "../../src/core/diagrams/mermaidStyle.ts";
import { beside, styleEdgeLabels } from "../../src/core/diagrams/edgeLabels.ts";
import { labelStyle } from "../../src/react/diagramPrefs.ts";
import { prefOf } from "../../src/react/prefs.ts";

mermaid.initialize({ startOnLoad: false, securityLevel: "strict", output: { cssVariables: false } });
const example = "swimlane TB\n  subgraph user[利用者]\n    A[注文]\n  end\n  subgraph shop[店]\n    B[受付]\n  end\n  A -->|依頼| B";
test("図の文字・余白は Mermaid の配置に反映し、線の太さは小数を保存できる", async () => {
  assert.equal(prefOf("mermaidStroke", "2.5"), 2.5);
  assert.equal(prefOf("mermaidFont", null), 14);
  assert.equal(labelStyle("unknown"), "band");
  const draw = (margin) => drawWithNotes(mermaid, "fig", example, false, undefined, { ...standardStyle, font: 18, margin });
  const tight = await draw(60), loose = await draw(160);
  assert.match(tight, /font-size="18"/);
  const width = (svg) => Number(/viewBox="0 0 ([\d.]+)/.exec(svg)[1]);
  assert.ok(width(loose) > width(tight));
});
test("横線・縦線の説明を切り替えても、矢印本体と説明文は保つ", async () => {
  for (const direction of ["TB", "LR"]) for (const dark of [true, false]) {
    const { svg } = await mermaid.render("style", "flowchart " + direction + "\n A -->|依頼| B", { config: mermaidConfig(dark, standardStyle) });
    const styled = (labels) => styleEdgeLabels(svg, { ...standardStyle, labels, crowdedOnly: false });
    assert.equal(styled("box"), svg);
    assert.match(styled("band"), /class="mdk-edge-band" d="M[^"]+C/);
    assert.match(styled("dashed"), /stroke-dasharray="4 3"/);
    assert.match(styled("beside"), /mdk-edge-pointer/);
    for (const mode of ["band", "dashed", "beside"]) {
      const part = (s) => s.slice(s.indexOf('class="edgePaths"'), s.indexOf('class="edgeLabels"'));
      assert.equal(part(styled(mode)), part(svg));
      assert.match(styled(mode), /依頼/);
    }
  }
});
test("線のそばの説明は空いた側を選ぶ。混雑時だけの設定では空いていれば三角を省く", () => {
  const view = { x: 0, y: 0, w: 300, h: 200 }, box = { x: 120, y: 90, w: 60, h: 20 };
  const horizontal = [{ a: { x: 20, y: 100 }, b: { x: 280, y: 100 } }];
  const place = (blocks, auto = true) => beside(box, horizontal, blocks, [], view, auto);
  assert.equal(place([]).triangle.length, 0);
  assert.equal(place([], false).triangle.length, 3);
  const above = { x: 0, y: 0, w: 300, h: 96 };
  const result = place([above]);
  assert.ok(result.box.y > 100);
  assert.equal(result.triangle.length, 3);
  assert.equal(place([view]), undefined);
});
