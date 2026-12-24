import assert from "node:assert/strict";
import test from "node:test";
import { zenuml } from "../../src/core/diagrams/zenuml.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [zenuml.template, "zenuml", "zenuml\n if(条件) {} else {}\n try {} finally {}", `zenuml
  title 注文の処理
  %% 覚え書き
  group "担当 者" #ddeeff {
    @Actor A as "利用 者"
    @Boundary B as "受付 窓口"
  }
  @Database "保管 庫"
  @Control C
  // **表示する説明**
  A->B: 申し込み; 内容
  result = B.確認(番号, "氏 名") {
    "保管 庫".検索() {
      if(見つかった) {
        return "結果"
      } else if(処理中) {
        return "待つ"
      } else {
        return "なし"
      }
    }
    new D("初期 値") {
      C.記録()
    }
    return 完了
  }
  SomeType value = C.取得()
  @reply
  B->A: 返信
  while(継続) {
    for(回数) {
      forEach(一覧) {
        foreach(項目) {
          loop(条件) { A->B: 通知 }
        }
      }
    }
  }
  opt { A->B: 任意 }
  par {
    A->B: 一方
    A->C: 他方
  }
  try {
    A->B: 試す
  } catch {
    // 復旧の説明
    B->A: 復旧
  } finally {
    B->C: 片付け
  }
`, `zenuml
  "顧 客"; B; C
  "顧 客"->B: a "b" (c) [d]
  B.処理
  new "新しい 人"
  if(条件) { B->C: 成功 } else { C->B: 再試行 }
  // 末尾の覚え書き
`, `zenuml
  A; B
  if(条件) { A->B: 一方 }
  try { A->B: 実行 }
  try { A->B: 実行 } finally { B->A: 終了 }
`];

test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(zenuml, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("zenuml")) await exercise(zenuml, code); });
test("文字・名前・引数・順序の編集は指定した範囲だけを変える", async () => {
  const code = 'zenuml\n  // 記録\n  @Actor A as "利用 者"\n  B\n  A->B: 前\n  B.確認(番号)\n  B-->A: 後\n';
  assert.equal(await setField(zenuml, code, "m:A>B", "text", 'x: y; z, 50% #1 "名"\n続き'), code.replace("前", 'x: y; z, 50% #1 "名"<br/>続き'));
  assert.equal(await setField(zenuml, code, "p:A", "name", "顧 客"), code.replace("@Actor A", '@Actor "顧 客"').replace("A->B:", '"顧 客"->B:').replace("B-->A:", 'B-->"顧 客":'));
  assert.equal(await setField(zenuml, code, "m:_STARTER_>B", "args", '新しい値, "項 目"'), code.replace("確認(番号)", '確認(新しい値, "項 目")'));
  const sheet = zenuml.read(await parse(code));
  assert.equal(get(sheet, "m:A>B").down().code, code.replace("A->B: 前\n  B.確認(番号)", "B.確認(番号)\n  A->B: 前"));
});
test("同じ参加者間の順序を替えた後も移動したメッセージを選ぶ", async () => {
  const code = "zenuml\n A->B: 一\n A->B: 二", sheet = zenuml.read(await parse(code)), edit = get(sheet, "m:A>B").down();
  assert.equal(edit.select, "m:A>B#2");
  assert.equal(get(zenuml.read(await parse(edit.code)), edit.select).label, "一");
});
test("入れ子や枝を消しても表示用のコメントを残す", async () => {
  const code = "zenuml\n A; B\n try { A->B: 開始 } catch {\n // 復旧の説明\n B->A: 復旧\n } finally { B->A: 完了 }\n";
  const sheet = zenuml.read(await parse(code)), branch = sheet.items.find((item) => item.kind === "例外の処理");
  const removed = branch.remove();
  assert.ok(removed.code.includes("// 復旧の説明"));
  const next = zenuml.read(await parse(removed.code));
  assert.ok(next.items.some((item) => item.label === "完了"));
  assert.ok(!next.items.some((item) => item.label === "復旧"));
});
