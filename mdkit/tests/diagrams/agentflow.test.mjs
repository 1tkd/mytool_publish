import assert from "node:assert/strict";
import test from "node:test";
import { agentflow } from "../../src/core/diagrams/agentflow.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [agentflow.template, "agentflow-beta LR;\n  %% 覚え書き\n  global\n    G[\"共有 資料\"]@{ shape: refdoc }\n  end\n  connector service[\"接続 先\"]\n  service@{ protocol: \"http\", endpoint: \"https://example.com\" }\n  flow team[\"担当 チーム\"]\n    A[\"依頼\"]@{ shape: input, value: \"東京\" }\n    flow worker[\"担当者\"]\n      B[\"処理\"]@{ shape: task, instruction: \"調査する\" }\n      C[\"検索\"]@{ shape: tool, connectorRef: \"service.search\", params: \"query :: String\", returns: \"資料\", retry: 2 }\n      D[\"確認\"]@{ shape: decision }\n      E[\"保存\"]@{ shape: action }\n      A --> B --> C --> D; D --> E\n      B -.- G\n      D --x B\n    end\n  end\n  team@{ model: \"モデル\", instruction: \"進める\", extra: \"残す\" }\n"];
SAMPLES.push('agentflow TB\n  global\n    R["共有 資料"]@{ shape: refdoc }\n  end\n  flow one[担当]\n    A[作業]@{\n      shape: task\n      description: "説明"\n      custom: "残す"\n    }\n    A e1@--> R\n  end\n  e1@{ description: "線の説明" }');
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(agentflow, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("agentflow")) await exercise(agentflow, code); });
test("文字と囲みの題は、頼んだ範囲だけ変える", async () => {
  const code = 'agentflow LR\n  %% 残す\n  flow one\n    A["前 の文字"] --> B\n  end\n  style A fill:red\n';
  assert.equal(await setField(agentflow, code, "n:A", "text", "新しい文字"), code.replace('"前 の文字"', '"新しい文字"'));
  const title = await setField(agentflow, code, "s:one", "title", "新しい題");
  assert.equal(title, code.replace('flow one', 'flow one ["新しい題"]'));
  const sheet = agentflow.read(await parse(title));
  assert.equal(get(sheet, "s:one").label, "新しい題");
});

test("属性の1値だけを替え、別の属性とコメントを残す", async () => {
  const code = 'agentflow LR\n  %% 残す\n  A[検索]@{ shape: tool, params: "query :: String", returns: "資料", custom: "保持" }\n';
  assert.equal(await setField(agentflow, code, "n:A", "params", "新しい型"), code.replace('params: "query :: String"', 'params: "新しい型"'));
  assert.equal(await setField(agentflow, code, "n:A", "connectorRef", "service.search"), code.replace('custom: "保持" }', 'custom: "保持" , connectorRef: "service.search" }'));
});

test("共有へ移すとき、同じ線とほかの担当を保つ", async () => {
  const code = 'agentflow TB\n  flow one[担当]\n    A[作業]@{ shape: task } --> B[後]\n  end\n';
  const edited = await setField(agentflow, code, "n:A", "parent", "");
  const reading = await parse(edited), sheet = agentflow.read(reading);
  assert.ok(reading.model.globals.includes("A"));
  assert.equal(get(sheet, "n:A").parent, undefined);
  assert.equal(get(sheet, "n:B").parent, "s:one");
  assert.equal(get(sheet, "e:A>B").from, "n:A");
});

test("折りたたんだ中の項目は、描かれない印を持つ", async () => {
  const code = 'agentflow TB\n  flow one[担当]\n    A[作業] --> B[後]\n  end\n  one@{ view: "collapsed" }\n';
  const sheet = agentflow.read(await parse(code));
  assert.deepEqual(get(sheet, "n:A").marks, []);
  assert.deepEqual(get(sheet, "e:A>B").marks, []);
  const edited = get(sheet, "s:one").fields.find((field) => field.id === "collapsed").set("");
  assert.equal(get(agentflow.read(await parse(edited.code)), "n:A").marks, undefined);
});
