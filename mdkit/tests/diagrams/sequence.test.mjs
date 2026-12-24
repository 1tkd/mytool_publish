import assert from "node:assert/strict";
import test from "node:test";
import { sequence } from "../../src/core/diagrams/sequence.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [sequence.template, "sequenceDiagram", "sequenceDiagram\n alt 条件\n else 別\n end\n rect rgb(220, 230, 240)\n end", `sequenceDiagram
  %% 前の覚え書き
  title: 受付の流れ
  autonumber 2 0.5
  box rgba(200, 210, 220, .2) 担当 者
    actor A as 利用 者
    participant B@{ "type": "boundary", "alias": "受付 窓口", "other": "保持" }
  end
  participant C@{ "type": "database" }
  A->>+B: 依頼<br/>続き
  Note over A,B: 記録#59; 大切
  B-->>-A: 返信
  activate C
  C->>C: 検索
  deactivate C
  loop 繰り返し
    alt 成功
      A()->>()B: 確認
    else 失敗
      %% 中の覚え書き
      B--xA: 連絡
    end
  end
  par 一方
    A-)B: 通知
  and 他方
    B--)C: 通知
  end
  critical 接続
    B->C: 読む
  option 例外
    C-->B: 返す
  end
  opt 条件
    B->>C: 任意
  end
  break 中断
    C->>A: 終了
  end
  rect rgba(220, 240, 250, .3)
    A->>B: 背景
  end
  create actor D as 新しい 人
  B->>D: 作成
  destroy D
  D-xB: 終了
`, `sequenceDiagram; participant 顧 客; participant B; 顧 客->>B: 一; Note left of 顧 客: メモ; loop 条件; B->>顧 客: 二; end
  %% 末尾の覚え書き
`, `sequenceDiagram
  participant 顧#32;客@{ "type": "boundary", "extra": "残す" } as 利用 者
  participant #101;nd
  顧#32;客->>+#101;nd: 開始
  #101;nd/|- -顧#32;客: 終了
  Note over 顧#32;客,#101;nd: 記録
  loop 継続
    顧#32;客->>#101;nd: 通知
  end
`];

test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(sequence, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("sequenceDiagram")) await exercise(sequence, code); });
test("文字だけの差し替え、参照の改名、順序の交換で周囲を残す", async () => {
  const code = "sequenceDiagram\n  %% 記録\n  participant A as 利用者\n  participant B\n  A ->> B: 前\n  Note over A: メモ\n  B-->>A: 後\n";
  assert.equal(await setField(sequence, code, "m:A>B", "text", 'x: y; z, 50% #1 "名"\n続き'), code.replace("前", "x: y#59; z, 50#37; #35;1 #34;名#34;<br/>続き"));
  assert.equal(await setField(sequence, code, "p:A", "name", "顧客"), code.replace("participant A", "participant 顧客").replace("A ->>", "顧客 ->>").replace("over A:", "over 顧客:").replace("-->>A:", "-->>顧客:"));
  const sheet = sequence.read(await parse(code));
  assert.equal(get(sheet, "m:A>B").down().code, code.replace("A ->> B: 前\n  Note over A: メモ", "Note over A: メモ\n  A ->> B: 前"));
});
test("同じ参加者間の順序を替えた後も移動したメッセージを選ぶ", async () => {
  const code = "sequenceDiagram\n A->>B: 一\n A->>B: 二", sheet = sequence.read(await parse(code)), edit = get(sheet, "m:A>B").down();
  assert.equal(edit.select, "m:A>B#2");
  assert.equal(get(sequence.read(await parse(edit.code)), edit.select).label, "一");
});
