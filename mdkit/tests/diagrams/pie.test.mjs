import test from "node:test";
import { pie } from "../../src/core/diagrams/pie.ts";
import { documented, exercise } from "./harness.mjs";

const SAMPLES = [pie.template, "pie showData\n  %% 覚え書き\n  title 題\n  \"犬\" : 3.5\n  %% 猫\n  \"猫\" : 2\n"];
test("すべての操作が、読めるソースと頼んだ結果になる", async () => { for (const code of SAMPLES) await exercise(pie, code); });
test("公式の説明にある例でも同じ", async () => { for (const code of documented("pie")) await exercise(pie, code); });
