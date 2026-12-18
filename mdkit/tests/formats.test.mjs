import assert from "node:assert/strict";
import test from "node:test";
import { convert, detectFormat } from "../src/core/formats/index.ts";
import { parse } from "../src/core/markdown.ts";

function shape(node) {
  const { type, children } = node;
  if (type === "text") return { type, value: node.value.replace(/\s+/g, " ") };
  const result = { type };
  for (const key of ["depth", "ordered", "url", "alt", "value"]) if (node[key] !== undefined) result[key] = node[key];
  if (children) result.children = children.map(shape);
  return result;
}
test("記法は拡張子を先に見て、本文の特徴で補う", () => {
  assert.equal(detectFormat("a.MD", "h1. 題"), "markdown");
  assert.equal(detectFormat("a.markdown"), "markdown");
  assert.equal(detectFormat("a.textile", "{{toc}}"), "textile");
  for (const text of ["h1. 題", "|_. 名前|", "bc. code", "文 @code@ 文"]) assert.equal(detectFormat(undefined, text), "textile");
  for (const text of ["{{toc}}", "[[頁]]", "{{collapse(題)\n本文\n}} "]) assert.equal(detectFormat(undefined, text), "redmine");
});
test("Markdown 同士は整形せず元の本文を返す", () => {
  const text = "* 一つ\r\n\r\n末尾";
  assert.deepEqual(convert(text, "markdown", "markdown"), { text, warnings: [] });
});
const redmine = `h1. 設計資料

h2. 概要

h3. 詳細

|_. 項目|_. 説明|
|名前|資料|

* 親
** 子
*# 手順

<pre><code class="sql">select * from users;
where id = 1;</code></pre>

[[頁|文字]] と [[頁#見出し|節]] と [[頁]] と #123

{{toc}}

"リンク":http://example.test/ と !画像.png! と @code@

*太字* _斜体_ -打消-
`;
test("Redmine の設計資料を見出し・表・コード・リンク・画像へ変換する", () => {
  const result = convert(redmine, "redmine", "markdown");
  const tree = parse(result.text);
  assert.deepEqual(tree.children.filter((n) => n.type === "heading").map((n) => n.depth), [1, 2, 3]);
  assert.ok(tree.children.some((n) => n.type === "table"));
  assert.ok(tree.children.some((n) => n.type === "code" && n.lang === "sql" && n.value.includes("select *")));
  assert.match(result.text, /\[文字\]\(頁\)/); assert.match(result.text, /\[節\]\(頁#見出し\)/);
  assert.match(result.text, /#123/); assert.match(result.text, /!\[.*?\]\(画像.png\)/);
  assert.match(result.text, /`code`/); assert.match(result.text, /\*\*太字\*\*/); assert.match(result.text, /~~打消~~/);
  assert.ok(result.warnings.some((w) => w.includes("目次")));
});
const md = `# 題

## 節

### 項

| 名前 | 数 |
| :--- | ---: |
| 資料 | 2 |

- 親
  - 子
    - 孫
- 別

1. 手順
   1. 次

\`\`\`sql
select * from users;
where id = 1;
\`\`\`

[リンク](https://example.test/) と ![図](画像.png) と \`code\`
`;
for (const format of ["textile", "redmine"]) {
  test(`Markdown → ${format} → Markdown で主要な構造が残る`, () => {
    const out = convert(md, "markdown", format);
    const back = convert(out.text, format, "markdown");
    assert.deepEqual(shape(parse(back.text)), shape(parse(md)));
  });
  test(`${format} の表で見出し・揃え・縦線を残す`, () => {
    const source = "| 左 | 中 | 右 |\n| :-- | :-: | --: |\n| a\\|b | c | d |\n";
    const out = convert(source, "markdown", format);
    assert.match(out.text, /\|_<\. 左\|_=\. 中\|_>\. 右\|/);
    const tree = parse(convert(out.text, format, "markdown").text);
    assert.deepEqual(tree.children[0].align, ["left", "center", "right"]);
    assert.equal(tree.children[0].children[1].children[0].children[0].value, "a|b");
  });
  test(`${format} の文中の強調・特別な文字・改行・画像リンクを残す`, () => {
    const source = "前**太字**後と*斜体*続き。文字\\*星\\*\n\n[![図](a.png)](https://example.test/)\n\n行末  \n次の行\n";
    const back = convert(convert(source, "markdown", format).text, format, "markdown").text;
    assert.deepEqual(shape(parse(back)), shape(parse(source)));
  });
}
test("混在する入れ子の番号と箇条書きの種類を残す", () => {
  for (const source of ["- 親\n  1. 子\n     - 孫\n", "- 親\n  - 子\n  1. 手順\n  - 続き\n- 別\n"]) {
    assert.deepEqual(shape(parse(convert(convert(source, "markdown", "redmine").text, "redmine", "markdown").text)), shape(parse(source)));
  }
});
test("コードに書かれた Redmine の拡張は文字として残す", () => {
  const source = '<pre><code class="sql">[[頁]] {{toc}}\n* 箇条書きではない</code></pre>\n\n@[[頁]]@';
  const result = convert(source, "redmine", "markdown");
  assert.ok(result.warnings.every((w) => !w.includes("目次")));
  assert.match(result.text, /```sql\n\[\[頁\]\] \{\{toc\}\}/);
  assert.match(result.text, /`\[\[頁\]\]`/);
});
test("Textile のブロック記号に見える本文も文字として残す", () => {
  const source = "h1. これは本文\n\nbc. これも本文\n";
  assert.deepEqual(shape(parse(convert(convert(source, "markdown", "textile").text, "textile", "markdown").text)), shape(parse(source)));
});
test("表の行内コードの縦線も列の区切りにしない", () => {
  const source = "| コード |\n| --- |\n| `a\\|b` |\n";
  const back = convert(convert(source, "markdown", "textile").text, "textile", "markdown").text;
  assert.deepEqual(shape(parse(back)), shape(parse(source)));
});
test("Redmine の複数段落とリストを含む引用を保つ", () => {
  const source = "> 引用\n>\n> 次の段落\n>\n> - 項目\n>   1. 手順\n";
  const back = convert(convert(source, "markdown", "redmine").text, "redmine", "markdown").text;
  assert.deepEqual(shape(parse(back)), shape(parse(source)));
});
test("折りたたみの内容と題を落とさず警告を返す", () => {
  const result = convert("{{collapse(詳細)\n*太字* の本文\n}}", "redmine", "markdown");
  assert.match(result.text, /<details><summary>詳細<\/summary>/);
  assert.match(result.text, /太字.*本文/); assert.ok(result.warnings.length > 0);
});
test("表現できないタスク・脚注・Mermaid・表の改行は警告する", () => {
  const result = convert("- [ ] 作業\n\n注[^a]\n\n[^a]: 注の本文\n\n```mermaid\ngraph TD; A-->B\n```\n\n| A |\n| - |\n| a<br />b |\n", "markdown", "textile");
  for (const word of ["タスク", "脚注", "Mermaid", "HTML"]) assert.ok(result.warnings.some((w) => w.includes(word)), word);
  assert.match(result.text, /作業/); assert.match(result.text, /注の本文/); assert.match(result.text, /graph TD/);
});

test("普通の日付・単独の記号・角括弧を no-parse で包まない", () => {
  const text = "2026-12-18 の設計。 #123! [候補] と a-b と C# と 10~20 と x_y と a|b。";
  assert.equal(convert(text, "markdown", "redmine").text, text + "\n");
});

test("Textile として読まれる部分の開始記号だけを無効にする", () => {
  const text = "日付 2026-12-18 と \\*星\\* と -削除- と +追加+ と ^上^ と ~下~ と @符号@ と ??引用?? と %範囲% と !a.png! と 注[1] と [[頁]] と ==そのまま==。";
  const out = convert(text, "markdown", "redmine").text;
  assert.ok(out.startsWith("日付 2026-12-18 と &#42;星*"));
  assert.ok(!out.includes("==日付"));
  assert.deepEqual(shape(parse(convert(out, "redmine", "markdown").text)), shape(parse(text)));
});

test("行頭の Textile 記法だけを無効にし、後ろの普通の本文を残す", () => {
  for (const text of ["h1. 日付 2026-12-18", "bc. 本文", "bq. 本文", "p. 本文", "fn12. 注", "\\* 項目", "# 項目", "| 表ではない"]) {
    const out = convert(text, "markdown", "redmine").text;
    assert.deepEqual(shape(parse(convert(out, "redmine", "markdown").text)), shape(parse(text)), out);
  }
});

test("空白・行端・和文の句読点では強調の角括弧を増やさない", () => {
  for (const text of ["**太字** と *斜体*。", "「**太字**」、*斜体*。", "**太字**", "前**太字**後", "a**太字**b", "~~削除~~。", "😀 \\*星\\* と普通の文"]) {
    const out = convert(text, "markdown", "redmine").text;
    if (text.startsWith("前") || text.startsWith("a")) assert.match(out, /\[\*太字\*\]/);
    else assert.ok(!out.includes("[*"), out);
    assert.deepEqual(shape(parse(convert(out, "redmine", "markdown").text)), shape(parse(text)), out);
  }
});

test("Redmine の句の境界は日本語を含み、英数字の内部では強調しない", () => {
  for (const text of ["日本*強調*文", "「*強調*」。", "文 _斜体_。", "*太字*、次"]) {
    const tree = parse(convert(text, "redmine", "markdown").text);
    assert.ok(tree.children[0].children.some((node) => node.type === "strong" || node.type === "emphasis"), text);
  }
  const tree = parse(convert("a*記号*b", "redmine", "markdown").text);
  assert.ok(tree.children[0].children.every((node) => node.type === "text"));
});
