import assert from "node:assert/strict";
import test from "node:test";
import { Editor, defaultValueCtx, editorStateCtx, editorViewCtx, serializerCtx } from "@milkdown/kit/core";
import { commonmark, toggleStrongCommand, setLinkCommand, insertImageCommand, wrapInHeadingCommand, createCodeBlockCommand } from "@milkdown/kit/preset/commonmark";
import { gfm, insertTableCommand, addRowBeforeCommand, addRowAfterCommand, addColBeforeCommand, addColAfterCommand, selectRowCommand, selectColCommand, selectTableCommand, deleteSelectedCellsCommand, toggleTaskListCommand } from "@milkdown/kit/preset/gfm";
import { history, undoCommand, redoCommand } from "@milkdown/kit/plugin/history";
import { callCommand } from "@milkdown/kit/utils";
import { TextSelection } from "@milkdown/kit/prose/state";
import { selectedRect } from "@milkdown/kit/prose/tables";
import { addRowAbove, deleteTablePart } from "../src/react/tableCommands.ts";
import { configureRichMarkdown, matterNodes } from "../src/react/richMarkdown.ts";
import { clearDraft, draftCount, draftSaveText, getDraft, resumeDraft, setDraft } from "../src/react/drafts.ts";
import { sha256 } from "../src/core/text.ts";
import { preserveUnchanged } from "../src/core/preserve.ts";
import { destinationOf, followLink } from "../src/react/links.ts";
import { richHeadings } from "../src/react/richHeadings.ts";
import { stringLength } from "../src/core/markdown.ts";

async function fixture(text) {
  const editor = await Editor.make().enableView(false).config((ctx) => { ctx.set(defaultValueCtx, text); configureRichMarkdown(ctx); })
    .use(commonmark).use(gfm).use(matterNodes).use(history).create();
  const ctx = editor.ctx;
  const view = {
    state: ctx.get(editorStateCtx),
    dispatch(tr) { view.state = view.state.applyTransaction(tr).state; ctx.set(editorStateCtx, view.state); },
    focus() {},
  };
  ctx.inject(editorViewCtx, view);
  return { editor, view, ctx, run: (command, payload) => editor.action(callCommand(command.key, payload)),
    text: () => ctx.get(serializerCtx)(view.state.doc) };
}

test("見出し ID は DOM を触らない装飾で更新し、重複番号も表示と合わせる", async () => {
  const f = await fixture("# 同じ見出し\n\n## 同じ見出し\n");
  try {
    const plugin = richHeadings();
    const read = () => plugin.props.decorations(f.view.state).find().map((decoration) => decoration.type.attrs.id);
    assert.deepEqual(read(), ["user-content-同じ見出し", "user-content-同じ見出し-1"]);
    f.view.dispatch(f.view.state.tr.insertText("変更", 1));
    assert.deepEqual(read(), ["user-content-変更同じ見出し", "user-content-同じ見出し"]);
  } finally { await f.editor.destroy(); }
});

test("Milkdown の表も core と同じ全角 2 桁で書き出す", async () => {
  const f = await fixture("| 項目 | 値 |\n| --- | --- |\n| abc | 長い値 |\n");
  try {
    const widths = f.text().trimEnd().split("\n").map((row) => row.split("|").map(stringLength));
    assert.deepEqual(widths[0], widths[1]); assert.deepEqual(widths[1], widths[2]);
  } finally { await f.editor.destroy(); }
});

test("Milkdown の木に front matter・日本語の改行・HTML の文字を残す", async () => {
  const source = '---\ntitle: 資料\n---\n\n日本\n語\n\n<script onload="bad()">bad()</script>\n\n* 残す\n* 書式\n';
  const f = await fixture(source);
  try {
    const out = f.text();
    assert.match(out, /title: 資料/); assert.match(out, /日本\n語/); assert.match(out, /<script onload="bad\(\)">bad\(\)<\/script>/);
    assert.equal(preserveUnchanged(source, out), source);
    const html = [];
    f.view.state.doc.descendants((node) => { if (node.type.name === "html") html.push(node); });
    assert.ok(html.length > 0);
    globalThis.document = { createElement: () => ({ textContent: "" }) };
    for (const node of html) {
      const dom = node.type.spec.toDOM(node);
      assert.equal(dom[0], "span"); assert.equal(dom[2], node.attrs.value);
    }
    delete globalThis.document;
  } finally { await f.editor.destroy(); }
});

test("7.25 の表コマンドで 3×3・上下左右への追加・行列と表の削除", async () => {
  const f = await fixture("本文");
  const table = () => { let result; f.view.state.doc.descendants((node) => { if (node.type.name === "table") result = node; }); return result; };
  try {
    assert.equal(f.run(insertTableCommand, { row: 3, col: 3 }), true);
    assert.equal(table().childCount, 3); assert.equal(table().firstChild.childCount, 3);
    f.editor.action(addRowAbove);
    assert.equal(f.run(addRowAfterCommand), true);
    for (const cmd of [addColBeforeCommand, addColAfterCommand]) assert.equal(f.run(cmd), true);
    assert.equal(table().childCount, 5); assert.equal(table().firstChild.childCount, 5);
    f.editor.action((ctx) => deleteTablePart(ctx, "row"));
    assert.equal(table().childCount, 4);
    f.run(selectColCommand, { index: selectedRect(f.view.state).left }); f.run(deleteSelectedCellsCommand);
    assert.equal(table().firstChild.childCount, 4);
    f.run(selectTableCommand); f.run(deleteSelectedCellsCommand);
    assert.equal(table(), undefined);
  } finally { await f.editor.destroy(); }
});

test("Milkdown の見出し・強調・リンク・画像・タスク・コードと履歴", async () => {
  const f = await fixture("本文");
  try {
    f.view.dispatch(f.view.state.tr.setSelection(TextSelection.create(f.view.state.doc, 1, 3)));
    f.run(toggleStrongCommand); assert.match(f.text(), /\*\*本文\*\*/);
    f.run(undoCommand); assert.ok(!f.text().includes("**"));
    f.run(redoCommand); assert.match(f.text(), /\*\*本文\*\*/);
    f.run(setLinkCommand, { href: "https://example.test" }); assert.match(f.text(), /https:\/\/example.test/);
    f.run(wrapInHeadingCommand, 3); assert.match(f.text(), /^### /);
    f.run(createCodeBlockCommand); assert.match(f.text(), /```/);
    f.view.dispatch(f.view.state.tr.setSelection(TextSelection.atEnd(f.view.state.doc)));
    f.run(insertImageCommand, { src: "image.png", alt: "図" }); assert.match(f.text(), /image.png/);
  } finally { await f.editor.destroy(); }
  const task = await fixture("作業");
  try { task.run(toggleTaskListCommand); assert.match(task.text(), /- \[ \] 作業/); }
  finally { await task.editor.destroy(); }
});

test("見出し行の上への追加と見出し行の削除で、元のセルの文字を失わない", async () => {
  const f = await fixture("| 題A | 題B |\n| --- | --- |\n| 本文A | 本文B |\n| 続きA | 続きB |\n");
  const rows = () => f.view.state.doc.firstChild;
  try {
    f.view.dispatch(f.view.state.tr.setSelection(TextSelection.create(f.view.state.doc, 4)));
    f.editor.action(addRowAbove);
    assert.equal(rows().childCount, 4);
    assert.equal(rows().child(0).textContent, "");
    assert.equal(rows().child(1).textContent, "題A題B");
    f.run(selectRowCommand, { index: 0 });
    f.editor.action((ctx) => deleteTablePart(ctx, "row"));
    assert.equal(rows().childCount, 3);
    assert.equal(rows().child(0).textContent, "題A題B");
    assert.equal(rows().child(1).textContent, "本文A本文B");
  } finally { await f.editor.destroy(); }
});

test("下書きは ID ごとに戻り、外の変更を競合にして元の本文を保つ", async () => {
  const base = { sha256: await sha256("元\r\n"), encoding: "Shift_JIS", bom: false, crlf: true };
  const count = draftCount();
  const draft = resumeDraft("文書A", "元\r\n", base);
  assert.equal(draft.text, "元\n");
  setDraft("文書A", { ...draft, text: "編集中\n" });
  assert.equal(draftCount(), count + 1);
  assert.equal(resumeDraft("文書A", "元\r\n", base).text, "編集中\n");
  assert.equal(getDraft("文書B"), undefined);
  const resumed = resumeDraft("文書A", "外で変更", { ...base, sha256: await sha256("外で変更") });
  assert.equal(resumed.conflict, true); assert.equal(resumed.original, "元\r\n"); assert.equal(resumed.base.sha256, base.sha256);
  clearDraft("文書A"); assert.equal(draftCount(), count);
});

test("直接編集にだけ preserve を掛け、後からのソース編集をそのまま保存する", async () => {
  const source = "* 元の箇条書き\n\n旧段落\n";
  const base = { sha256: await sha256(source), encoding: "UTF-8", bom: false, crlf: false };
  const draft = { ...resumeDraft("保存", source, base), text: "- 元の箇条書き\n\n新段落\n", origin: "rich" };
  assert.equal(draftSaveText(draft), "* 元の箇条書き\n\n新段落\n");
  assert.equal(draftSaveText({ ...draft, origin: "source" }), draft.text);
});

test("表示と直接編集で共有するリンクが fragment・web・relative・other に分かれる", async () => {
  const opened = [], notices = [], fragments = [];
  const host = { resolve: async (path) => ({ type: "file", id: path, name: "資料", markdown: true }),
    open: (target, hash) => opened.push([target.id, hash]), openExternal: async () => { throw new Error("外では開けない"); },
    notify: (...args) => notices.push(args) };
  followLink("#節", host, (hash) => { fragments.push(hash); return true; });
  followLink("../資料.md#節", host, () => false);
  followLink("https://example.test/", host, () => false);
  followLink("javascript:bad()", host, () => false);
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(fragments, ["節"]); assert.deepEqual(opened, [["../資料.md", "節"]]);
  assert.ok(notices.some((n) => n[1] === "https://example.test/"));
  assert.ok(notices.some((n) => n[1] === "javascript:bad()"));
  assert.match(destinationOf("file:///秘密"), /開きません/);
});
