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
import { breakInCell, handleCellEnter, toggleCodeBlock } from "../src/react/blockCommands.ts";
import { addComment, editComment, removeComment } from "../src/react/comments.ts";
import { addReply, authorName, commentHtml, commentText, formatTalk, parseTalk, talkText, timeStamp, writeTurn } from "../src/core/comments.ts";
import { convert } from "../src/core/formats/index.ts";
import { parseRecent, withRecent } from "../app/recent.ts";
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

const at = (f, text, end = true) => { let found; f.view.state.doc.descendants((node, pos) => { if (node.isText && node.text.includes(text)) found = pos + node.text.indexOf(text) + (end ? text.length : 0); }); f.view.dispatch(f.view.state.tr.setSelection(TextSelection.create(f.view.state.doc, found))); };
const memo = (f, text) => { const { tr, at: pos } = addComment(f.view.state); f.view.dispatch(tr); f.view.dispatch(editComment(f.view.state, pos, text)); return pos; };

test("表の中の Enter はセルの改行になり、<br> で保存して読み戻せる", async () => {
  const f = await fixture("| A | B |\n| --- | --- |\n| あい | 2 |\n");
  try {
    at(f, "あ");
    let prevented = false;
    f.view.editable = true;
    const key = (more = {}) => handleCellEnter(f.view, { key: "Enter", keyCode: 13, preventDefault() { prevented = true; }, ...more });
    assert.equal(key({ isComposing: true }), false); assert.equal(key({ keyCode: 229 }), false); assert.equal(key({ ctrlKey: true }), false);
    assert.equal(prevented, false);
    assert.equal(key(), true); assert.equal(prevented, true);
    assert.match(f.text(), /\| あ<br>い \|/);
    const g = await fixture(f.text());
    try { assert.equal(g.text(), f.text()); assert.deepEqual(g.view.state.doc.toJSON(), f.view.state.doc.toJSON()); } finally { await g.editor.destroy(); }
  } finally { await f.editor.destroy(); }
});

test("表の外の Enter は触らず、<br /> と書いた表は触らなければ元の綴りのまま", async () => {
  const source = "前\n\n| A |\n| --- |\n| 1<br />2 |\n";
  const f = await fixture(source);
  try {
    at(f, "前"); assert.equal(breakInCell(f.view.state), null);
    f.view.dispatch(f.view.state.tr.insertText("文"));
    assert.equal(preserveUnchanged(source, f.text()), source.replace("前", "前文"));
  } finally { await f.editor.destroy(); }
});

test("コードブロックは文字に戻せて、並んだ段落は 1 つのコードブロックになる", async () => {
  const f = await fixture("```js\na = 1\nb = 2\n\nc\n```\n");
  try {
    at(f, "b");
    f.view.dispatch(toggleCodeBlock(f.view.state));
    assert.equal(f.text(), "a = 1\\\nb = 2\n\nc\n");
    f.view.dispatch(f.view.state.tr.setSelection(TextSelection.create(f.view.state.doc, 1, f.view.state.doc.content.size - 1)));
    f.view.dispatch(toggleCodeBlock(f.view.state));
    assert.equal(f.text(), "```\na = 1\nb = 2\nc\n```\n");
  } finally { await f.editor.destroy(); }
});

test("コメントは文の途中・行の先頭・表・コードの後ろのどこに足しても、読み直して同じコメントに戻る", async () => {
  const text = "要確認 | 案\n- 項目\n\n# 次 --> 終";
  for (const [source, where, end] of [["前の**太字**後ろ\n", "前の", true], ["先頭の**太字**\n", "先頭", false], ["一行目\n二行目の**太字**\n", "二行目", false],
    ["| A | B |\n| --- | --- |\n| 値 | 2 |\n", "値", true], ["| A |\n| --- |\n| 値 |\n", "値", false], ["- 項目**太字**\n- 次\n", "項目", false], ["# 見出し\n", "見出し", false], ["```\ncode\n```\n\n後\n", "code", true]]) {
    const f = await fixture(source);
    try {
      at(f, where, end); memo(f, text);
      const g = await fixture(f.text());
      try {
        const notes = [];
        g.view.state.doc.descendants((node) => { if (node.type.name === "html") notes.push(commentText(node.attrs.value)); });
        assert.deepEqual(notes, ["要確認 | 案\n- 項目\n# 次 → 終"], `${source} => ${f.text()}`);
        assert.equal(g.text(), f.text());
        for (const mark of ["太字"]) if (source.includes(mark)) assert.ok(JSON.stringify(g.view.state.doc.toJSON()).includes('"strong"'), f.text());
      } finally { await g.editor.destroy(); }
    } finally { await f.editor.destroy(); }
  }
});

test("コメントの前の文字を消して行の先頭に来ても、後ろの文を巻き込まない", async () => {
  const f = await fixture("前<!-- メモ -->後ろの**太字**\n");
  try {
    at(f, "前", false); f.view.dispatch(f.view.state.tr.delete(1, 2));
    assert.equal(f.text(), "後ろの**太字**<!-- メモ -->\n");
  } finally { await f.editor.destroy(); }
});

test("コメントを消すと、コメントだけの行は行ごと消える", async () => {
  const f = await fixture("前\n\n<!-- メモ -->\n\n後<!-- 二つ目 -->\n");
  try {
    const spots = () => { const found = []; f.view.state.doc.descendants((node, pos) => { if (node.type.name === "html") found.push(pos); }); return found; };
    f.view.dispatch(removeComment(f.view.state, spots()[0])); f.view.dispatch(removeComment(f.view.state, spots()[0]));
    assert.equal(f.text(), "前\n\n後\n");
  } finally { await f.editor.destroy(); }
});

test("コメントだけの HTML だけをコメントとして読み、変換先には出さない", () => {
  assert.equal(commentText("<!-- a --> b"), null); assert.equal(commentText("<!-- a --><!-- b -->"), null); assert.equal(commentText("<div>"), null);
  assert.equal(commentText(commentHtml("")), "");
  for (const format of ["redmine", "textile"]) {
    const result = convert("前<!-- 内緒 -->後\n\n<!-- 内緒 -->\n", "markdown", format);
    assert.doesNotMatch(result.text, /内緒|<!--/); assert.ok(result.warnings.some((item) => item.includes("コメント")));
  }
});

test("コメントの名札 @_[名前](時刻) で発言に分かれ、同じ形に書き戻る", () => {
  const source = "@_[山田](2026-12-24 15:00)\nこれって\n二行目\n@_[AI](2026-12-24 15:02)\nそれは\n@_[山田]\nOK";
  const turns = parseTalk(commentText(commentHtml(source)));
  assert.deepEqual(turns, [{ name: "山田", time: "2026-12-24 15:00", text: "これって\n二行目" }, { name: "AI", time: "2026-12-24 15:02", text: "それは" }, { name: "山田", time: "", text: "OK" }]);
  assert.equal(formatTalk(turns), source);
  assert.equal(talkText(source, "山田"), "これって\n二行目\n---- AI ----\nそれは\n---- 自分 ----\nOK");
  assert.equal(talkText("@_[AI]\n指摘", "山田"), "---- AI ----\n指摘");
  // 手で書いた生の改行・字下げ・括弧なしの名前も読める
  assert.deepEqual(parseTalk(commentText("<!--\n  @_[A B](1:00)\n  問い\n\n  @_AI(1:02)\n  答え\n-->")).map((turn) => [turn.name, turn.time, turn.text]), [["A B", "1:00", "問い"], ["AI", "1:02", "答え"]]);
});

test("名札の無いメモと、文の続く名札は発言者にせず、返信したときに会話になる", () => {
  assert.equal(formatTalk(parseTalk("ただのメモ")), "ただのメモ");
  assert.equal(parseTalk("@_[AI] ここを直して")[0].name, null); assert.equal(parseTalk("@_AI")[0].name, null);
  const replied = addReply(parseTalk("ただのメモ"), "山田");
  assert.equal(formatTalk(replied), "@_[山田]\nただのメモ");
  assert.equal(addReply(replied, "山田"), replied);
  replied[1].text = "続き"; assert.equal(formatTalk(replied), "@_[山田]\nただのメモ\n@_[山田]\n続き");
  assert.equal(formatTalk(parseTalk("")), "");
  // 自分で書いた・書き直した物は、先頭でも名札と時刻をソースに残し、見た目には区切りを出さない
  const now = new Date(2026, 0, 2, 3, 4);
  const first = formatTalk(writeTurn(addReply([], "山田"), 0, "最初", "山田", now));
  assert.equal(first, "@_[山田](2026-01-02 03:04)\n最初"); assert.equal(talkText(first, "山田"), "最初"); assert.equal(talkText(first, "鈴木"), "---- 山田 ----\n最初");
  assert.equal(formatTalk(writeTurn(parseTalk("ただのメモ"), 0, "直した", "山田", now)), "@_[山田](2026-01-02 03:04)\n直した");
  assert.equal(formatTalk(writeTurn(parseTalk(first), 0, "直した", "山田")), "@_[山田](2026-01-02 03:04)\n直した");
  assert.equal(authorName(" 山[田](営業)|\n"), "山田営業"); assert.equal(authorName(" "), "me"); assert.equal(authorName(null), "me");
  assert.equal(timeStamp(new Date(2026, 0, 2, 3, 4)), "2026-01-02 03:04");
});

test("最近の一覧は新しい順で、同じ物を重ねず、種類ごとに 10 件まで", () => {
  let list = parseRecent("こわれた");
  assert.deepEqual(list, []);
  for (let i = 0; i < 12; i++) list = withRecent(list, { kind: "file", path: `X:\\a\\${i}.md` });
  list = withRecent(withRecent(list, { kind: "folder", path: "X:\\a" }), { kind: "file", path: "x:\\A\\5.MD" });
  assert.equal(list.length, 11); assert.equal(list[0].path, "x:\\A\\5.MD"); assert.equal(list.filter((item) => /5\.md$/i.test(item.path)).length, 1);
});
