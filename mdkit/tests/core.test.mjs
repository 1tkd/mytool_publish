import assert from "node:assert/strict";
import test from "node:test";
import { classifyUrl } from "../src/core/url.ts";
import { remarkCjkJoin, remarkDropFrontmatter } from "../src/core/cjk.ts";
import { parse, stringify, stringLength } from "../src/core/markdown.ts";
import { detectCrlf, normalizeLf, sha256 } from "../src/core/text.ts";
import { preserveUnchanged } from "../src/core/preserve.ts";

test("URL は文書内・相対・外部・開かない物を読み分ける", () => {
  assert.deepEqual(classifyUrl("#%E8%A6%8B%E5%87%BA%E3%81%97"), { type: "fragment", hash: "見出し" });
  assert.deepEqual(classifyUrl("../図/a%20b.md?q=x#題"), { type: "relative", path: "../図/a%20b.md", hash: "題" });
  assert.deepEqual(classifyUrl(" https://example.test/x "), { type: "web", url: "https://example.test/x" });
  for (const url of ["javascript:alert(1)", "file:///a", "C:\\a", "\\\\host\\a", "/a", "//host/a", "mailto:a@b", ""]) assert.equal(classifyUrl(url).type, "other", url);
  assert.deepEqual(classifyUrl("a.md#%zz"), { type: "relative", path: "a.md", hash: "%zz" });
});
test("CJK の折り返しは表示だけで詰め、強調の境界と拡張漢字にも対応する", () => {
  const tree = parse("日本\n語**太字**\n続き\n\nEnglish\ntext\n\n한글\n문장\n\n𠀀\n𠀁\n\n`日本`\n語\n\n```\n日本\n語\n```\n");
  remarkCjkJoin()(tree);
  const result = stringify(tree);
  assert.match(result, /日本語\*\*太字\*\*続き/); assert.match(result, /English\ntext/);
  assert.match(result, /한글\n문장/); assert.match(result, /𠀀𠀁/); assert.match(result, /```\n日本\n語\n```/);
});
test("front matter は表示でだけ落とす", () => {
  const tree = parse("---\ntitle: 文書\n---\n\n本文\n");
  assert.equal(tree.children[0].type, "yaml"); remarkDropFrontmatter()(tree);
  assert.equal(stringify(tree), "本文\n");
});
test("改行は多数決で判定し、同数は CRLF、本文は LF に正規化する", () => {
  for (const [text, expected] of [["a\r\n", true], ["a\n", false], ["a\r\nb\n", true], ["a\r\nb\nc\n", false], ["", false]]) assert.equal(detectCrlf(text), expected);
  assert.equal(normalizeLf("a\r\nb\rc\n"), "a\nb\nc\n");
});
test("hash は UTF-8 の SHA-256 で改行の正規化前に計算する", async () => {
  assert.equal(await sha256("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  const { createHash } = await import("node:crypto");
  assert.equal(await sha256("日本語\r\n"), createHash("sha256").update("日本語\r\n").digest("hex"));
  assert.notEqual(await sha256("a\r\n"), await sha256("a\n"));
});
const samples = [
  ["元の日本語の表", "| 項目   | 値 |\n| --- | --- |\n| 資料 | 二 |\n"],
  ["段落と元の空行", "# 題\n\n\n日本語の\n折り返し\n\n末尾\n"],
  ["桁を揃えた表", "| A   | B |\n| --- | -: |\n| x   | 2 |\n"],
  ["入れ子の箇条書き", "* 一つ\n  * 二つ\n    1. 三つ\n\n後ろ\n"],
  ["front matter", "---\ntitle: 文書\n---\n\n本文\n"],
  ["TOML", "+++\ntitle = '文書'\n+++\n\n本文\n"],
  ["CRLF", "# 題\r\n\r\n本文\r\n\r\n* 一つ\r\n"],
  ["末尾改行なし", "# 題\n\n本文"],
];
test("日本語の表は全角 2 桁で揃え、正規形でも未変更の表を残す", () => {
  assert.equal(stringLength("日本abｶﾅ"), 8);
  const source = "| 項目 | 値 |\n| --- | --- |\n| abc | 長い値 |\n";
  const formatted = stringify(parse(source));
  const widths = formatted.trimEnd().split("\n").map((row) => row.split("|").map(stringLength));
  assert.deepEqual(widths[0], widths[1]); assert.deepEqual(widths[1], widths[2]);
  assert.equal(preserveUnchanged(source, formatted), source);
});
for (const [name, original] of samples) {
  test(`未変更を保存すると同一バイトに戻る: ${name}`, () => assert.equal(preserveUnchanged(original, stringify(parse(original))), original));
  test(`一段落だけ変えるとその段落だけ違う: ${name}`, () => {
    const source = `${original.replace(/(?:\r?\n)+$/, "")}\n\n変更前\n\n末尾`;
    const edited = stringify(parse(source)).replace("変更前", "変更後");
    assert.equal(preserveUnchanged(source, edited), source.replace("変更前", "変更後"));
  });
}
test("挿入・削除・重複したブロックも LCS で照合する", () => {
  assert.equal(preserveUnchanged("A\n\n\nB\n\n\nC\n", "A\n\n追加\n\nB\n\nC\n"), "A\n\n追加\n\nB\n\n\nC\n");
  assert.equal(preserveUnchanged("A\n\n\nB\n\nC", "A\n\nC\n"), "A\n\nC");
  assert.equal(preserveUnchanged("A\n\nA\n\nB", "A\n\nB"), "A\n\nB");
});
