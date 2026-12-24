import assert from "node:assert/strict";
import test from "node:test";
import { railroad } from "../../src/core/diagrams/railroad.ts";
import { documented, exercise, parse, setField } from "./harness.mjs";

const SAMPLES = [railroad.template, 'railroad-ebnf\n  %% 規則の覚え書き\n  digit = "0" | "1" ; word ::= [ "日本 語" ] { digit } ;\n  nested = ( word | "終わり" )+ ;\n', 'railroad-abnf-beta\n  title "構文"\n  digit = %x30-39 ;\n  number = [ "+" ] 1*digit ;\n', 'railroad-peg-beta\n  %% 語の選択\n  Word <- !Keyword ("日 本" / "a")+ ;\n  Keyword <- "if" / "else" ;\n', 'railroad-beta\n  %% 入れ子の規則\n  word = sequence(terminal("日本 語"), optional(nonterminal("digit"))) ;\n  digit = choice(terminal("0"), terminal("1")) ;\n'];
SAMPLES.push('railroad-ebnf-beta\n  word = "日 本"\n    %% 規則内のコメント\n    [ "語" ] ;\n  other = word ;');
SAMPLES.push('railroad-ebnf-beta\n  word = "日" /* 保持 */\n    (* 別のコメント *)\n    "本" ;\n  other = word ;', 'railroad-peg-beta\n  Word <- "a" # 保持\n    "b" ;', 'railroad-abnf-beta\n  word = "a" ; 保持\n    "b"\n  ;\n');
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(railroad, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("railroad")) await exercise(railroad, code); });
test("規則名の参照と右辺だけを差し替える", async () => {
  const code = 'railroad-ebnf-beta\n  digit = "0" ; %% 保持\n  number ::= digit+ ;\n';
  assert.equal(await setField(railroad, code, "rule:digit", "name", "numeral"), 'railroad-ebnf-beta\n  numeral = "0" ; %% 保持\n  number ::= numeral+ ;\n');
  assert.equal(await setField(railroad, code, "rule:number", "definition", '[ digit ] "日本 語"'), 'railroad-ebnf-beta\n  digit = "0" ; %% 保持\n  number ::= [ digit ] "日本 語" ;\n');
  const sheet = railroad.read(await parse(code));
  assert.equal(sheet.adds[0].run().code, code.trimEnd() + '\n  rule = "文字" ;\n');
  assert.equal(sheet.items[1].remove().code, 'railroad-ebnf-beta\n  digit = "0" ; %% 保持\n');
});
test("右辺の内側にあるコメントも変更・削除で残す", async () => {
  const code = 'railroad-ebnf\n  word = "日"\n    %% 保持\n    "本" ;\n';
  assert.equal(await setField(railroad, code, "rule:word", "definition", '"語"'), 'railroad-ebnf\n  word = %% 保持\n  "語" ;\n');
  const sheet = railroad.read(await parse(code));
  assert.equal(sheet.items[0].remove().code, 'railroad-ebnf\n  %% 保持\n');
  assert.equal(await setField(railroad, 'railroad-ebnf\n  word = "日" /* 保持 */ "本" ;\n', "rule:word", "definition", '"語"'), 'railroad-ebnf\n  word = /* 保持 */\n  "語" ;\n');
});
