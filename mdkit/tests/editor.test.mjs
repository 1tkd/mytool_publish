import assert from "node:assert/strict";
import test from "node:test";
import { Editor, defaultValueCtx, editorStateCtx, editorViewCtx, serializerCtx } from "@milkdown/kit/core";
import { commonmark, toggleStrongCommand, setLinkCommand, insertImageCommand, wrapInHeadingCommand, createCodeBlockCommand } from "@milkdown/kit/preset/commonmark";
import { gfm, insertTableCommand, selectRowCommand, toggleTaskListCommand } from "@milkdown/kit/preset/gfm";
import { history, undoCommand, redoCommand } from "@milkdown/kit/plugin/history";
import { callCommand } from "@milkdown/kit/utils";
import { TextSelection } from "@milkdown/kit/prose/state";
import { CellSelection } from "@milkdown/kit/prose/tables";
import { editTable, tablePreviewDecorations } from "../src/react/tableCommands.ts";
import { configureRichMarkdown, matterNodes } from "../src/react/richMarkdown.ts";
import { clearDraft, draftCount, draftSaveText, getDraft, resumeDraft, setDraft } from "../src/react/drafts.ts";
import { sha256 } from "../src/core/text.ts";
import { preserveUnchanged } from "../src/core/preserve.ts";
import { destinationOf, followLink } from "../src/react/links.ts";
import { richHeadings } from "../src/react/richHeadings.ts";
import { stringLength } from "../src/core/markdown.ts";
import { prefOf } from "../src/react/prefs.ts";
import { themeOf, themes } from "../app/themes.ts";
import { closeEmptyGap, gapFrom, gapPositions, openGap, richGaps } from "../src/react/richGaps.ts";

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

const edit = (f, kind) => f.view.dispatch(editTable(f.view.state, kind));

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
    for (const kind of ["row-above", "row-below", "col-left", "col-right"]) edit(f, kind);
    assert.equal(table().childCount, 5); assert.equal(table().firstChild.childCount, 5);
    edit(f, "delete-row");
    assert.equal(table().childCount, 4);
    edit(f, "delete-col");
    assert.equal(table().firstChild.childCount, 4);
    edit(f, "delete-table");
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
    edit(f, "row-above");
    assert.equal(rows().childCount, 4);
    assert.equal(rows().child(0).textContent, "");
    assert.equal(rows().child(1).textContent, "題A題B");
    f.run(selectRowCommand, { index: 0 });
    edit(f, "delete-row");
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

const TABLE = "| A | B |\n| --- | --- |\n| 1 | 2 |\n";
const withGaps = async (text) => {
  const f = await fixture(text);
  f.view.state = f.view.state.reconfigure({ plugins: [...f.view.state.plugins, richGaps()] });
  return f;
};

test("仮の行は、段落の無い端と塊の間にだけ出す", async () => {
  for (const [text, count] of [[TABLE, 2], [`前\n\n${TABLE}`, 1], [`${TABLE}\n## 次\n`, 1], [`${TABLE}\n\`\`\`js\nx\n\`\`\`\n`, 3], ["本文\n", 0], [`---\na: 1\n---\n\n${TABLE}`, 2]]) {
    const f = await withGaps(text);
    try { assert.equal(gapPositions(f.view.state.doc).length, count, text); } finally { await f.editor.destroy(); }
  }
});

test("表の前後の仮の行に書けて、書かずに離れれば元の文書に戻る", async () => {
  const f = await withGaps(TABLE);
  try {
    const original = f.text();
    const end = () => f.view.state.doc.content.size;
    f.view.dispatch(openGap(f.view.state, 0));
    assert.equal(f.view.state.doc.firstChild.type.name, "paragraph");
    // 表の中へ戻る
    f.view.dispatch(f.view.state.tr.setSelection(TextSelection.near(f.view.state.doc.resolve(6))));
    assert.equal(f.text(), original);
    f.view.dispatch(openGap(f.view.state, 0));
    f.view.dispatch(closeEmptyGap(f.view.state));
    assert.equal(f.text(), original);
    f.view.dispatch(openGap(f.view.state, end()));
    f.view.dispatch(f.view.state.tr.insertText("続き"));
    assert.equal(closeEmptyGap(f.view.state), null);
    f.view.dispatch(f.view.state.tr.setSelection(TextSelection.near(f.view.state.doc.resolve(3))));
    assert.equal(f.text(), `${original}\n続き\n`);
  } finally { await f.editor.destroy(); }
});

test("上下キーは、どの列でも端の行からだけ外へ出る", async () => {
  const f = await withGaps(TABLE);
  try {
    const at = (value) => {
      let found; f.view.state.doc.descendants((node, pos) => { if (node.isText && node.text === value) found = pos; });
      f.view.dispatch(f.view.state.tr.setSelection(TextSelection.create(f.view.state.doc, found)));
    };
    at("A"); assert.equal(gapFrom(f.view.state, "up"), 0); assert.equal(gapFrom(f.view.state, "down"), null);
    at("2"); assert.equal(gapFrom(f.view.state, "down"), f.view.state.doc.content.size); assert.equal(gapFrom(f.view.state, "up"), null);
  } finally { await f.editor.destroy(); }
});

test("見た目の好みは、覚えた値が無い・壊れていれば既定、範囲の外は端に寄せる", () => {
  for (const [name, raw, value] of [["pageWidth", null, 100], ["pageWidth", "", 100], ["zoom", "x", 100], ["pageWidth", "65", 65], ["textSize", "5", 10], ["zoom", "900", 300]]) assert.equal(prefOf(name, raw), value);
});

test("テーマはどれも同じ色の名前を持ち、無い ID は OS の明暗に合わせる", () => {
  for (const theme of themes) assert.deepEqual(Object.keys(theme.colors).sort(), Object.keys(themes[0].colors).sort());
  assert.equal(themeOf("dark", false).id, "dark"); assert.equal(themeOf("無い", true).dark, true); assert.equal(themeOf(null, false).dark, false);
});

test("複数の行・列を選んで削除でき、赤い見本は実際に消える所と同じ", async () => {
  const f = await fixture("| A | B | C |\n| --- | :-: | --- |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |\n");
  const cell = (value) => { let found; f.view.state.doc.descendants((node, pos) => { if (/^table_(cell|header)$/.test(node.type.name) && node.textContent === value) found = pos; }); return found; };
  const pick = (from, to) => f.view.dispatch(f.view.state.tr.setSelection(CellSelection.create(f.view.state.doc, cell(from), cell(to))));
  const red = (kind) => tablePreviewDecorations(f.view.state, kind).find().map(({ from }) => f.view.state.doc.nodeAt(from).textContent);
  try {
    pick("4", "7");
    assert.deepEqual(red("delete-row"), ["4", "5", "6", "7", "8", "9"]);
    edit(f, "delete-row");
    assert.deepEqual(f.view.state.doc.textBetween(0, f.view.state.doc.content.size, "|").split("|").filter(Boolean), ["A", "B", "C", "1", "2", "3"]);
    f.run(undoCommand);
    pick("2", "6");
    assert.deepEqual(red("delete-col"), ["B", "C", "2", "3", "5", "6", "8", "9"]);
    edit(f, "delete-col");
    assert.equal(f.view.state.doc.firstChild.firstChild.childCount, 1);
    // 残りが見出しだけになる削除は、表ごと消えることを見本でも見せる。
    pick("1", "7");
    assert.equal(red("delete-row").length, 4);
    edit(f, "delete-row");
    assert.equal(f.view.state.doc.firstChild.type.name, "paragraph");
  } finally { await f.editor.destroy(); }
});

test("行・列の追加は、列の揃えを保ち、足したセルへ入る", async () => {
  const f = await fixture("| A | B |\n| --- | :-: |\n| 1 | 2 |\n");
  try {
    f.view.dispatch(f.view.state.tr.setSelection(TextSelection.create(f.view.state.doc, 4)));
    edit(f, "row-below"); f.view.dispatch(f.view.state.tr.insertText("新"));
    const table = f.view.state.doc.firstChild;
    assert.equal(table.child(1).textContent, "新"); assert.equal(table.child(1).child(1).attrs.alignment, "center");
    edit(f, "col-right"); f.view.dispatch(f.view.state.tr.insertText("列"));
    assert.equal(f.view.state.doc.firstChild.child(1).child(1).textContent, "列");
    assert.match(f.text(), /\n\| -+ \| -+ \| :-+: \|\n/);
  } finally { await f.editor.destroy(); }
});
