import assert from "node:assert/strict";
import test from "node:test";
import { EditorState } from "@codemirror/state";
import { history, undo, redo } from "@codemirror/commands";
import { joinLines, merge3, mergedEnd, mergeLines } from "../src/core/merge.ts";
import { chooseAll, chooseMerge, mergeDocument, mergeRegions, sideDocument } from "../src/react/mergeState.ts";

const chunksOf = (...texts) => merge3(...texts.map(mergeLines));
const kinds = (...texts) => chunksOf(...texts).map((chunk) => chunk.kind);
const start = (...texts) => {
  const { doc, extension } = mergeDocument(chunksOf(...texts));
  const f = { state: EditorState.create({ doc, extensions: [extension, history()] }), text: () => f.state.doc.toString(),
    run: (spec) => { f.state = f.state.update(spec).state; }, undo: () => undo({ state: f.state, dispatch: (tr) => { f.state = tr.state; } }), redo: () => redo({ state: f.state, dispatch: (tr) => { f.state = tr.state; } }),
    open: () => mergeRegions(f.state).filter((region) => !region.settled).length, region: (at) => { const { from, to } = mergeRegions(f.state)[at]; return f.state.sliceDoc(from, to); } };
  return f;
};

test("離れた変更は両方入り、同じ行の変更だけが重なる", () => {
  assert.deepEqual(kinds("a\nb\nc\nd\ne\n", "A\nb\nc\nd\ne\n", "a\nb\nc\nd\nE\n"), ["mine", "same", "theirs"]);
  assert.equal(start("a\nb\nc\nd\ne\n", "A\nb\nc\nd\ne\n", "a\nb\nc\nd\nE\n").text(), "A\nb\nc\nd\nE\n");
  assert.deepEqual(kinds("a\nb\nc\n", "a\nX\nc\n", "a\nY\nc\n"), ["same", "conflict", "same"]);
  assert.deepEqual(kinds("a\nb\nc\n", "a\nX\nc\n", "a\nX\nc\n"), ["same", "both", "same"]);
  assert.deepEqual(kinds("a\nb\nc\n", "a\nc\n", "a\nB\nc\n"), ["same", "conflict", "same"], "消した所を書き換えたら重なり");
  assert.deepEqual(kinds("a\n", "a\n", "a\n"), ["same"]);
  assert.deepEqual(kinds("", "x\n", ""), ["mine"]);
  assert.deepEqual(kinds("", "x\n", "y\n"), ["conflict"]);
});
test("どの版も、かたまりをつなぐと元の文字に戻る", () => {
  let seed = 7; const random = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const edit = (lines) => lines.flatMap((line) => { const n = random(8); return n === 0 ? [] : n === 1 ? [`${line}x`] : n === 2 ? [line, `n${random(4)}`] : [line]; });
  for (let turn = 0; turn < 300; turn++) {
    const before = Array.from({ length: random(12) }, () => `l${random(5)}`), mine = edit(before), theirs = edit(before), chunks = merge3(before, mine, theirs);
    for (const [name, lines] of [["before", before], ["mine", mine], ["theirs", theirs]]) assert.deepEqual(chunks.flatMap((chunk) => chunk[name]), lines);
    const own = merge3(before, mine, before); assert.ok(own.every((chunk) => chunk.kind === "same" || chunk.kind === "mine"));
    const f = start(...[before, mine, theirs].map(joinLines));
    f.run(chooseAll(f.state, "theirs")); assert.equal(f.text(), joinLines(theirs)); assert.equal(f.open(), 0);
    f.run(chooseAll(f.state, "mine")); assert.equal(f.text(), joinLines(mine));
    f.undo(); assert.equal(f.text(), joinLines(theirs));
    for (const [side, lines] of [["mine", mine], ["theirs", theirs]]) assert.equal(sideDocument(chunks, side).doc, joinLines(lines));
  }
});
test("終わりの改行は、変えた方に合わせる", () => {
  assert.equal(mergedEnd("a\n", "a\n", "a"), false); assert.equal(mergedEnd("a", "a\n", "a"), true); assert.equal(mergedEnd("a\n", "a\n", "b\n"), true);
});
test("重なった所は、選ぶか書き換えるまで決まらない。元に戻すと決める前に戻る", () => {
  const f = start("a\nb\nc\n", "a\nX\nc\n", "a\nY\nZ\nc\n");
  assert.equal(f.text(), "a\nX\nc\n"); assert.equal(f.open(), 1);
  f.run(chooseMerge(f.state, [{ index: 0, choice: "mine" }])); assert.equal(f.open(), 0, "本文が変わらなくても決まる");
  f.undo(); assert.equal(f.open(), 1); f.redo(); assert.equal(f.open(), 0);
  f.run(chooseMerge(f.state, [{ index: 0, choice: "mine+theirs" }])); assert.equal(f.text(), "a\nX\nY\nZ\nc\n"); assert.equal(f.region(0), "X\nY\nZ\n");
  f.run(chooseMerge(f.state, [{ index: 0, choice: "theirs" }])); assert.equal(f.text(), "a\nY\nZ\nc\n");
  f.undo(); f.undo(); f.undo(); assert.equal(f.text(), "a\nX\nc\n"); assert.equal(f.open(), 1);
  f.run({ changes: { from: 0, insert: "前" } }); assert.equal(f.open(), 1, "外を書いても決まらない"); assert.equal(f.region(0), "X\n");
  f.run({ changes: { from: 4, insert: "手" } }); assert.equal(f.open(), 0); assert.equal(f.region(0), "X手\n");
  f.undo(); assert.equal(f.open(), 1);
});
test("かたまりの次の行の頭に打った字は、選び直しても消えない", () => {
  const f = start("a\nb\nc\n", "a\nX\nc\n", "a\nY\nc\n");
  f.run({ changes: { from: 4, insert: "次" } });
  f.run(chooseMerge(f.state, [{ index: 0, choice: "theirs" }])); assert.equal(f.text(), "a\nY\n次c\n");
  const gone = start("a\nb\nc\n", "a\nc\n", "a\nY\nc\n");
  assert.equal(gone.region(0), ""); gone.run(chooseMerge(gone.state, [{ index: 0, choice: "theirs" }])); assert.equal(gone.text(), "a\nY\nc\n");
  gone.undo(); assert.equal(gone.text(), "a\nc\n"); assert.equal(gone.region(0), ""); assert.equal(gone.open(), 1);
});
