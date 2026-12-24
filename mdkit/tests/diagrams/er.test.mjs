import test from "node:test";
import { er } from "../../src/core/diagrams/er.ts";
import { documented, exercise } from "./harness.mjs";

const SAMPLES = [er.template, "erDiagram\n  %% 覚え書き\n  direction LR\n  \"顧 客\" ||--o{ ORDER : 出す\n  ORDER {\n    int id PK, FK \"番号\"\n    %% 中の覚え書き\n    string[] parts\n  }\n  p[人]\n  p }|..|| ORDER : \"持つ 物\"\n  LONE\n  subgraph g1 [組]\n    X ||--|| Y : a\n  end\n  style LONE fill:#f00\n"];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(er, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("entityRelationshipDiagram")) await exercise(er, code); });
