/** 図の部品（`Driver`）を、本物の Mermaid を相手に総当たりで確かめる。使い方は `er.test.mjs`。 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import mermaid from "mermaid";

mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
export async function parse(code) {
  const { parse: result } = await mermaid.prepare(code);
  return { code, ast: result.ast, model: result.model, symbols: result.symbols ?? [] };
}
const comments = (code) => code.match(/%%(?!\{|\s*mdkit_extension).*/g) ?? [];
export const get = (sheet, id) => sheet.items.find((item) => item.id === id);
const bag = (sheet) => sheet.items.map((item) => `${item.kind} ${item.label}`).sort();
/** `code` の中で `id` の項目に `field` を入れた結果。個々の試験で使う。 */
export async function setField(driver, code, id, field, value) {
  const sheet = driver.read(await parse(code));
  const found = (id === null ? sheet.fields : get(sheet, id).fields).find((item) => item.id === field);
  return found.set(value)?.code ?? null;
}

const TEXTS = ["新しい名前", "New name 2", 'a "b" (c) [d]', "x: y; z, 50% #1", "end"];
/** すべての項目の、すべての操作を 1 回ずつ試す。壊れたソースになる・頼んだ値にならない・よその項目やコメントが消えるなら失敗。 */
export async function exercise(driver, code, { drawn = true } = {}) {
  const sheet = driver.read(await parse(code));
  assert.ok(sheet, `読めない:\n${code}`);
  const ids = sheet.items.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length, `id が重なっている: ${ids.filter((id, at) => ids.indexOf(id) !== at)}\n${code}`);
  for (const item of sheet.items) {
    for (const ref of [item.parent, item.from, item.to]) if (ref !== undefined) assert.ok(ids.includes(ref), `${item.id} が指す ${ref} が無い\n${code}`);
    if (item.main) assert.ok(item.fields.some((field) => field.id === item.main), `${item.id} の main「${item.main}」が fields に無い`);
  }
  if (drawn) {
    const { svg } = await mermaid.render("t", code);
    const marks = new Set([...svg.matchAll(/data-ast="([^"]*)"/g)].map((m) => m[1].replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")));
    for (const item of sheet.items) for (const mark of item.marks ?? [item.id]) assert.ok(marks.has(mark), `図の中に ${mark} が無い（図に出ない物なら marks: []）\n${code}\nある物: ${[...marks].join(" , ")}`);
  }
  const run = async (what, edit) => {
    if (!edit) return null;
    const about = `${what}\n--- 前\n${code}\n--- 後\n${edit.code}`;
    let next;
    try { next = driver.read(await parse(edit.code)); } catch (error) { assert.fail(`${about}\n--- 読めないソースになった: ${error.shortMessage ?? error.message}`); }
    assert.ok(next, `読み直せない: ${about}`);
    for (const comment of comments(code)) assert.ok(edit.code.includes(comment.trimEnd()), `コメントが消えた: ${about}`);
    if (edit.select) assert.ok(get(next, edit.select), `選ぶ項目 ${edit.select} が無い（ある物: ${next.items.map((item) => item.id).join(" , ")}）: ${about}`);
    if (edit.write) assert.ok(get(next, edit.select)?.main, `write なのに直す文字が無い: ${about}`);
    return { next, about };
  };
  const fields = async (owner, id, list) => {
    for (const field of list) {
      const values = field.type === "select" ? field.choices.map((choice) => choice.value) : field.type === "check" ? ["true", ""] : field.type === "number" ? ["1", "7"] : field.type === "date" ? ["2026-02-03"] : field.type === "lines" ? [...TEXTS, "1 行目\n2 行目"] : TEXTS;
      if (field.type === "select") assert.ok(values.includes(field.value), `${owner} の「${field.label}」の今の値 ${JSON.stringify(field.value)} が choices に無い\n${code}`);
      let done = 0;
      for (const value of [...values, field.value]) {
        if (field.type === "number" && (Number(value) < (field.min ?? -Infinity) || Number(value) > (field.max ?? Infinity))) continue;
        const edit = field.set(value);
        const result = await run(`${owner} の「${field.label}」を ${JSON.stringify(value)} に`, edit);
        if (!result) continue;
        done++;
        const again = (id === null ? result.next.fields : get(result.next, edit.select ?? id)?.fields)?.find((item) => item.id === field.id);
        assert.ok(again, `直した項目が見つからない: ${result.about}`);
        assert.equal(again.value, value, `入れた値にならない: ${result.about}`);
        assert.equal(result.next.items.length, sheet.items.length, `ほかの項目が増えた・減った: ${result.about}`);
      }
      assert.ok(done, `${owner} の「${field.label}」は何も入れられない\n${code}`);
    }
  };
  const adds = async (owner, list, line) => {
    for (const add of list ?? []) {
      const result = await run(`${owner} に「${add.label}」を足す`, add.run());
      if (!result) continue;
      assert.ok(result.next.items.length > sheet.items.length, `増えていない: ${result.about}`);
      const after = bag(result.next);
      // 線の途中に足すと、その線は 2 本に分かれる。
      for (const item of bag(line ? { items: sheet.items.filter((other) => other !== line) } : sheet)) { const at = after.indexOf(item); assert.ok(at >= 0, `「${item}」が消えた: ${result.about}`); after.splice(at, 1); }
    }
  };
  await fields("図", null, sheet.fields);
  await adds("図", sheet.adds);
  for (const item of sheet.items) {
    await fields(item.id, item.id, item.fields);
    await adds(item.id, item.adds, item.shape === "line" ? item : null);
    const removed = item.remove && await run(`${item.id} を消す`, item.remove());
    if (removed) {
      assert.ok(removed.next.items.length < sheet.items.length, `減っていない: ${removed.about}`);
      const before = bag(sheet);
      for (const left of bag(removed.next)) { const at = before.indexOf(left); assert.ok(at >= 0, `消したら「${left}」が現れた: ${removed.about}`); before.splice(at, 1); }
    }
    for (const way of ["up", "down", "reverse"]) {
      const moved = item[way] && await run(`${item.id} を ${way}`, item[way]());
      if (moved) { assert.deepEqual(moved.next.items.length, sheet.items.length, `数が変わった: ${moved.about}`); assert.notEqual(moved.about.split("--- 後\n")[1], code, `何も変わらない: ${moved.about}`); }
    }
    if (item.attach) for (const end of ["from", "to"]) for (const target of sheet.items.filter((other) => other.connects && other.id !== item.from && other.id !== item.to).slice(0, 2)) {
      const result = await run(`${item.id} の ${end} を ${target.id} へ`, item.attach(end, target.id));
      if (result) assert.equal(result.next.items.length, sheet.items.length, `数が変わった: ${result.about}`);
    }
  }
  if (sheet.connect) {
    const ends = sheet.items.filter((item) => item.connects).slice(0, 4);
    for (const from of ends) for (const to of ends) for (const link of sheet.links ?? [{ value: "" }]) {
      const result = await run(`${from.id} から ${to.id} へ「${link.value}」`, sheet.connect(from.id, to.id, link.value));
      if (result) assert.equal(result.next.items.length, sheet.items.length + 1, `1 本だけ増えるはず: ${result.about}`);
    }
  }
}
/** 公式の説明にある例（手元にあるときだけ）。`MDKIT_MERMAID_DOCS` に `*.md` のフォルダを指す。 */
export function documented(name) {
  const file = `${process.env.MDKIT_MERMAID_DOCS}/${name}.md`;
  return process.env.MDKIT_MERMAID_DOCS && existsSync(file) ? [...readFileSync(file, "utf8").replace(/\r\n/g, "\n").matchAll(/```mermaid[\w-]*[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1]) : [];
}
