import assert from "node:assert/strict";
import test from "node:test";
import { unified } from "unified";
import rehypeParse from "rehype-parse";
import { Editor, defaultValueCtx, parserCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { EditorState } from "@codemirror/state";
import { rehypeComments } from "../src/react/comments.ts";
import { mergeChanges } from "../src/react/viewChanges.ts";
import { changesOf } from "../src/react/richChanges.ts";
import { configureRichMarkdown, matterNodes } from "../src/react/richMarkdown.ts";
import { changeStarts, compareWith, sourceChanges } from "../src/react/sourceChanges.ts";

const tree = (html) => { const root = unified().use(rehypeParse, { fragment: true }).parse(html); rehypeComments()(root); return root; };
const classes = (node) => node.properties?.className ?? [];
/** 見える文字。`drop` の印の付いた所は飛ばす。 */
const text = (node, drop) => node.type === "text" ? node.value : classes(node).includes(drop) ? "" : (node.children ?? []).map((child) => text(child, drop)).join("");
const flat = (value) => value.replace(/\s+/g, "");
const all = (node, kind) => [...(classes(node).includes(kind) ? [text(node)] : []), ...(node.children ?? []).flatMap((child) => all(child, kind))];
const merge = (a, b) => mergeChanges(tree(a), tree(b));

test("段落の中は変わった言葉だけ、別の段落は丸ごとになる", () => {
  const out = merge("<p>明日は東京へ<strong>必ず</strong>行きます。</p><p>消す段落</p>", "<p>明日は大阪へ<strong>必ず</strong>行きます。</p><h2>新しい見出し</h2>");
  assert.deepEqual(all(out, "mdk-del"), ["東京", "消す段落"]);
  assert.deepEqual(all(out, "mdk-add"), ["大阪", "新しい見出し"]);
  assert.equal(out.children[0].children.filter((node) => node.tagName === "strong").length, 1);
});

test("表は、行・列・セルの単位で印が付き、列がずれない", () => {
  const table = (rows) => `<table><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  const cells = (out) => out.children[0].children[0].children.map((row) => [classes(row)[0] ?? "", ...row.children.map((cell) => classes(cell)[0] ?? "")]);
  assert.deepEqual(cells(merge(table([["りんご", "1"], ["みかん", "2"]]), table([["りんご", "1"], ["ぶどう", "3"], ["みかん", "2"]]))), [["", "", ""], ["mdk-add", "", ""], ["", "", ""]]);
  assert.deepEqual(cells(merge(table([["りんご", "1"], ["みかん", "2"]]), table([["りんご", "赤", "1"], ["みかん", "橙", "2"]]))), [["", "", "mdk-add", ""], ["", "", "mdk-add", ""]]);
  const changed = merge(table([["りんご", "1", "2"]]), table([["りんご", "9", "2"]]));
  assert.equal(changed.children[0].children[0].children[0].children.length, 3);
  assert.deepEqual([all(changed, "mdk-del"), all(changed, "mdk-add")], [["1"], ["9"]]);
});

test("消した見出し・コメントは、飛び先や吹き出しとして働かない", () => {
  const out = merge('<h2 id="a" data-line="3">古い</h2><p>文<!-- 相談 --></p>', '<p>文</p>');
  const json = JSON.stringify(out);
  assert.doesNotMatch(json, /"id"|dataLine|data-line|dataMdkComment/i);
  assert.deepEqual(all(out, "mdk-del"), ["古い", "〔コメント: 相談〕"]);
  const reply = merge("<p>文<!-- 相談 --></p>", "<p>文<!-- 相談<br>返事 --></p>");
  assert.deepEqual(all(reply, "mdk-del"), []);
});

test("Mermaid の図は色を重ねず、前のソースを渡す。消した図は一言だけ残す", () => {
  const figure = (code) => `<pre><code class="language-mermaid">${code}</code></pre>`;
  const changed = merge(figure("graph TD; A-->B"), figure("sequenceDiagram"));
  assert.deepEqual([changed.children.length, changed.children[0].tagName, changed.children[0].properties.dataMdkBefore], [1, "pre", "graph TD; A-->B"]);
  assert.deepEqual([all(changed, "mdk-add"), all(changed, "mdk-del")], [[], []]);
  assert.equal(merge("", figure("a")).children[0].properties.dataMdkBefore, "");
  assert.deepEqual(all(merge(figure("a"), ""), "mdk-del"), ["〔Mermaid の図〕"]);
});

test("消した文字の線は、空白に引かない", () => {
  const out = merge("<p>ab cd　ef　</p>", "");
  assert.deepEqual([all(out, "mdk-cut"), all(out, "mdk-del")], [["ab", "cd", "ef"], ["ab cd　ef　"]]);
});

const random = (() => { let seed = 11; return (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n; })();
const word = () => ["りんご", "みかん", "東京", "大阪", "行く", "見る", "abc", "12"][random(8)];
const line = () => Array.from({ length: 1 + random(5) }, word).join(random(2) ? "と" : " ");
const block = () => [() => line(), () => `# ${line()}`, () => `- ${line()}\n- **${line()}**\n  - ${line()}`, () => `| ${word()} | ${word()} |\n| --- | --- |\n| ${word()} | ${word()} |\n| ${word()} | ${word()} |`, () => `> ${line()}`, () => `\`\`\`\n${line()}\n\n${line()}\n\`\`\``][random(6)]();
const samples = Array.from({ length: 120 }, () => {
  const a = Array.from({ length: 1 + random(6) }, block);
  const b = a.flatMap((item) => [() => [item], () => [], () => [item, block()], () => [block()], () => [item.replace(/りんご|東京/, "変更")]][random(5)]());
  return [a.join("\n\n") + "\n", (b.length ? b : ["空"]).join("\n\n") + "\n"];
});

test("直接編集でも、足した物を除けば前の本文、消した物を除けば今の本文に戻る", async () => {
  const editor = await Editor.make().enableView(false).config((ctx) => { ctx.set(defaultValueCtx, ""); configureRichMarkdown(ctx); }).use(commonmark).use(gfm).use(matterNodes).create();
  try {
    const parse = editor.ctx.get(parserCtx);
    const textOf = (node) => flat(node.isText ? node.text : node.textBetween(0, node.content.size, " "));
    for (const [a, b] of samples) {
      const [old, now] = [parse(a), parse(b)];
      const changes = changesOf(old, now);
      let left = "";
      let at = 0;
      const upTo = (pos) => { if (pos > at) left += now.textBetween(at, pos, " "); at = Math.max(at, pos); };
      for (const change of changes) {
        upTo(change.from);
        if (change.kind === "del") left += change.nodes.map(textOf).join(""); else at = Math.max(at, change.to);
      }
      upTo(now.content.size);
      assert.equal(flat(left), textOf(old), `${a}\n=====\n${b}`);
      if (a === b) assert.equal(changes.length, 0);
    }
    const cell = (n) => parse(`| 品 | 数 |\n| --- | --- |\n| みかん | ${n} |\n`);
    assert.deepEqual(changesOf(cell(2), cell(3)).map((change) => [change.kind, change.inline]), [["del", true], ["add", true]], "セルの中は段落を積まない");
    const same = parse("1. い\n2. ろ\n3. は\n");
    assert.equal(changesOf(same, parse("1. い\n2. は\n")).length, 1, "番号が振り直されただけの項目は変更にしない");
  } finally { await editor.destroy(); }
});

test("表示でも、でたらめな文書で前と今の本文に戻る", async () => {
  const html = (md) => md.split("\n\n").map((part) => part.startsWith("- ") ? `<ul>${part.split("\n").map((item) => `<li>${item.replace(/^\s*- /, "")}</li>`).join("")}</ul>`
    : part.startsWith("|") ? `<table><tbody>${part.split("\n").filter((row) => !row.includes("---")).map((row) => `<tr>${row.split("|").slice(1, -1).map((cell) => `<td>${cell.trim()}</td>`).join("")}</tr>`).join("")}</tbody></table>` : `<p>${part}</p>`).join("\n");
  for (const [a, b] of samples) {
    const out = merge(html(a), html(b));
    assert.equal(flat(text(out, "mdk-add")), flat(text(tree(html(a)))));
    assert.equal(flat(text(out, "mdk-del")), flat(text(tree(html(b)))));
  }
});

test("ソースでは、消した行を元の場所に出し、続いた変更を 1 つと数える", () => {
  const at = (before, now) => { let state = EditorState.create({ doc: now, extensions: sourceChanges }); state = state.update({ effects: compareWith(before) }).state; return state; };
  assert.deepEqual(changeStarts(at("a\nb\nc\nd\n", "a\nB\nc\nd\ne\n")), [2, 8]);
  assert.deepEqual(changeStarts(at("a\nb\n", "a\n")), [2]);
  assert.deepEqual(changeStarts(at("a\nb", "a")), [0]);
  assert.deepEqual(changeStarts(at("a\n", "")), [0]);
  assert.deepEqual(changeStarts(at(null, "a\n")), []);
  const typed = at("a\n", "a\n"); assert.deepEqual(changeStarts(typed.update({ changes: { from: 1, insert: "x" } }).state), [0]);
});
