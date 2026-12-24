import test from "node:test";
import assert from "node:assert/strict";
import { c4 } from "../../src/core/diagrams/c4.ts";
import { documented, exercise, get, parse, setField } from "./harness.mjs";

const SAMPLES = [c4.template, `C4Dynamic
  %% 記録
  title 申込み の流れ
  Person_Ext("外の 人", "外の 利用者", $descr="説明, 文")
  Deployment_Node(host, "配置 先", "実行環境", "説明") {
    Container_Boundary(area, "囲み") {
      ContainerDb(db, "保存先", "保存の技術", "説明")
      ComponentQueue_Ext(queue, "受信箱", "通信", "引用 #quot;文字#quot;, コンマ")
    }
    Container_Ext(app, "受付", $techn="実行方式", $descr="日本語 の説明")
  }
  RelIndex(9, "外の 人", app, "申込み; 入力", "通信方式")
  Rel_Back(app, db, "読む", "通信")
  BiRel(app, queue, "送受信")
  Rel(app, queue, "追加の線")
  UpdateElementStyle(app, $bgColor="white")
  UpdateRelStyle(app, queue, $textColor="black")
`, `C4Component
  Person(p, "人")
${["System", "Container", "Component"].flatMap((name) => [name, `${name}Db`, `${name}Queue`, `${name}_Ext`, `${name}Db_Ext`, `${name}Queue_Ext`]).map((name, at) => `  ${name}(item${at}, "項目 ${at}", "技術 または説明")`).join("\n")}
  Boundary(b, "境界", "区分") {
    Enterprise_Boundary(e, "組織") {
      System_Boundary(s, "システム") {
        Node_L(nl, "左の配置先") {
          System(left, "左の項目")
        }
        Node_R(nr, "右の配置先") {
          System(right, "右の項目")
        }
        Node(n, "配置先") {
          System(center, "中央の項目")
        }
      }
    }
  }
${["Rel_U", "Rel_Up", "Rel_D", "Rel_Down", "Rel_L", "Rel_Left", "Rel_R", "Rel_Right"].map((name, at) => `  ${name}(p, item${at}, "関係 ${at}")`).join("\n")}
`];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(c4, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("c4")) await exercise(c4, code); });
test("引数だけを直し、コンマ・名前付き引数・見た目の指定を保つ", async () => {
  const code = 'C4Container\n  title 全体\n  %% 記録\n  Container(a, "受付, 窓口", $techn="実行方式", $descr="説明, 文") %% 残す\n  System(b, "保存")\n  Rel(a, b, "使う", "通信")\n  UpdateElementStyle(a, $bgColor="white")\n';
  assert.equal(await setField(c4, code, "element:a", "label", '新しい "名前", 窓口'), code.replace('"受付, 窓口"', '"新しい #34;名前#34;, 窓口"'));
  assert.equal(await setField(c4, code, "element:a", "descr", "別の 説明"), code.replace('$descr="説明, 文"', '$descr="別の 説明"'));
  assert.equal(await setField(c4, code, "element:a", "alias", "new_id"), code.replace("Container(a,", "Container(new_id,").replace("Rel(a,", "Rel(new_id,").replace("UpdateElementStyle(a,", "UpdateElementStyle(new_id,"));
  const sheet = c4.read(await parse(code));
  assert.equal(get(sheet, "rel:a->b").reverse().code, code.replace('Rel(a, b,', 'Rel("b", "a",'));
});
test("空になる境界、題のコメント、文字の空白を扱う", async () => {
  const code = 'C4Context\n  title 題 %% 残す\n  Person(a,"A")\n  System(b,"B")\n  Boundary(g,"囲み") {\n    %% 内側も残す\n    Rel(a,b,"使う")\n  }\n';
  await exercise(c4, code);
  assert.equal(await setField(c4, code, null, "title", "別の題"), code.replace("title 題", "title 別の題"));
  const value = '  引用 "文字", &quot; #35;  ';
  const changed = await setField(c4, code, "element:a", "label", value);
  assert.equal(get(c4.read(await parse(changed)), "element:a").fields.find((field) => field.id === "label").value, value);
  const renamed = get(c4.read(await parse(code)), "element:a").fields.find((field) => field.id === "alias").set('引用 "名前", #1');
  assert.equal(get(c4.read(await parse(renamed.code)), renamed.select).fields.find((field) => field.id === "alias").value, '引用 "名前", #1');
  await exercise(c4, renamed.code);
  const removed = get(c4.read(await parse(code)), "rel:a->b").remove();
  assert.equal(removed.code, code.replace('Boundary(g,"囲み") {', "").replace('Rel(a,b,"使う")', "").replace("}", ""));
  await exercise(c4, 'C4Context\nPerson($alias="a", $label="人", $descr="説明")\n');
});
