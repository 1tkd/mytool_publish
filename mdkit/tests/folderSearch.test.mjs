import assert from "node:assert/strict";
import test from "node:test";
import { searchFolder } from "../app/folderSearch.ts";

const folder = (id) => ({ id, name: id, kind: "folder" });
const file = (id) => ({ id, name: id.split("/").at(-1), kind: "file" });
const host = {
  async list(id) {
    if (id === "非公開") throw Error();
    if (id === "設計") return [file("設計/A.md"), file("設計/別.patch")];
    return [folder("非公開"), file("A.md"), file("画像.png"), folder("設計"), file("B.textile")];
  },
  async read(id) {
    if (id === "A.md") return { text: "先頭\r\n[A.]と[a.]\r末尾[a.]" };
    if (id === "設計/別.patch") return { text: "abc" };
    throw Error();
  },
};
const draft = (id) => id === "設計/A.md" ? "編集中の[a.]" : undefined;

test("全文検索は記号を文字として扱い、同名ファイルと同じ行のヒットを区別する", async () => {
  const result = await searchFolder(host, "", "[a.]", new AbortController().signal, draft);
  assert.equal(result.count, 4);
  assert.equal(result.skipped, 2);
  assert.equal(result.limited, false);
  assert.deepEqual(result.files.map((f) => f.path), ["A.md", "設計/A.md"]);
  assert.deepEqual(result.files[0].hits.map((h) => [h.line, h.column, h.match]), [[2, 1, "[A.]"], [2, 6, "[a.]"], [3, 3, "[a.]"]]);
  assert.equal(result.files[1].hits[0].before, "編集中の");
});
test("指定したフォルダの中だけを探し、上限とキャンセルを守る", async () => {
  const controller = new AbortController();
  const found = await searchFolder(host, "設計", "a", controller.signal, draft);
  assert.equal(found.count, 2); assert.equal(found.skipped, 0);
  const limited = await searchFolder(host, "", "a", controller.signal, draft, 2);
  assert.equal(limited.limited, true); assert.equal(limited.count, 2);
  controller.abort();
  await assert.rejects(searchFolder(host, "", "a", controller.signal, draft), { name: "AbortError" });
});
