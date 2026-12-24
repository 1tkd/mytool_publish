import assert from "node:assert/strict";
import test from "node:test";
import { usecase } from "../../src/core/diagrams/usecase.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [usecase.template, `usecase-beta
  %% 全体の覚え書き
  direction TD
  Customer starts@-- "申込む; 確認する" ---> Order
  actor Customer("お 客様")@{type:hollow,business:true} <<利用者>>
  actor Staff("担当者")@{type:awesome}
  actor Symbol("記号の人")@{icon:"person"}
  systemBoundary Orders["注文 システム"]@{type:package}:::main
    %% 境界内の覚え書き
    Order("注文する")@{business:true} <<主要>>
    Pay("支払う")
    Review[確認する]
  end
  "Reset password"
  note for Order "\`注文を\n**確認**する\`"
  Customer <-- Pay
  Customer -- Review
  Customer --o Order
  Order o-- Staff
  Customer --x Pay
  Pay x-- Staff
  Order ..> : include Pay
  Pay ..> : extend Order
  Staff --|> Symbol
  Pay --|> Order
  json Data@{ "状態": "受付", "明細": [{"名前":"本"}], "空":{}, "有効":true }
  Review --> Data
  classDef main stroke:#333
  class starts,Customer main
  style starts stroke:#444
  starts@{animation:fast}
`, `usecase
  %% 後から宣言する
  actor A
  A --> Implicit
  systemBoundary "A system"
    B("\`複数行の\n表示名\`")
    C("a #quot;b#quot; #35;1")
  end
  A_system@{type:package}
  note for Implicit "後から編集"
  A -- "\`開く\n次へ\`" --> B
  B ..> : include C
  classDef shared fill:#eee
  class A,B shared
  style A stroke:#333
  style B stroke:#333
`];

test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(usecase, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("usecase")) await exercise(usecase, code); });
test("表示名・境界・線を直しても、コメント・属性・スタイルを保つ", async () => {
  const code = 'usecase\n  %% 覚え書き\n  actor A("人 名")@{type:hollow} <<職員>>:::main\n  systemBoundary s["注文 システム"]@{type:package}\n    B("注文する")\n  end\n  A e@-- "注文" ---> B\n  classDef main stroke:#333\n  style e stroke:#555\n';
  assert.equal(await setField(usecase, code, "actor:A", "label", '新しい "人"'), code.replace('A("人 名")', 'A("新しい #34;人#34;")'));
  assert.equal(await setField(usecase, code, "boundary:s", "label", "新しい境界"), code.replace('["注文 システム"]', '["新しい境界"]'));
  assert.equal(await setField(usecase, code, "rel:e", "label", "申込み"), code.replace('-- "注文" --->', '-- "申込み" --->'));
  const sheet = usecase.read(await parse(code));
  assert.equal(get(sheet, "rel:e").reverse().code, code.replace('A e@-- "注文" ---> B', 'B e@-- "注文" ---> A'));
});
test("文法にない入れ子・セミコロン区切りを作らない", async () => {
  await assert.rejects(parse("usecase\nactor A; B"));
  await assert.rejects(parse("usecase\nsystemBoundary A\nsystemBoundary B\nC\nend\nend"));
});
test("記号名に含まれる役割やクラスに似た文字列を変更しない", async () => {
  const code = 'usecase\nactor A("人")@{icon:"<<記号>>:::別名"} <<職員>>:::main\nclassDef main stroke:#333\n';
  await exercise(usecase, code);
  assert.equal(await setField(usecase, code, "actor:A", "stereotype", "担当者"), code.replace("<<職員>>", "<<担当者>>"));
});
