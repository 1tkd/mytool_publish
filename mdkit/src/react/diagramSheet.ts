import { useEffect, useState } from "react";
import type { Sheet } from "../core/diagrams/types.ts";
import { kindOf } from "../core/diagramKinds.ts";

let loading: Promise<typeof import("mermaid").default> | null = null;
/** 図を使う文書を開いたときだけ読み込む（大きいので）。 */
export function loadMermaid() {
  loading ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      // クリックの動作と、外へのリンクの種類を制限する（既定）。
      securityLevel: "strict",
      // 色を変数や計算式でなく値で書かせる: 書き出した SVG を、Word や Inkscape などでも同じ色で開けるように。
      output: { cssVariables: false },
    });
    return mermaid;
  });
  return loading;
}

/** ソースを読んで、編集できる項目の一覧にする。`ok` は図として正しいか。`sheet` が null なら、図の上では編集できない。 */
export interface SheetReading { code: string; ok: boolean; sheet: Sheet | null }
const cache = new Map<string, Promise<SheetReading>>();
export function readSheet(code: string): Promise<SheetReading> {
  const old = cache.get(code);
  if (old) return old;
  const made = (async (): Promise<SheetReading> => {
    if (!code.trim()) return { code, ok: false, sheet: null };
    const mermaid = await loadMermaid();
    let parse;
    try { ({ parse } = await mermaid.prepare(code)); } catch { return { code, ok: false, sheet: null }; }
    // 部品が思わぬ書き方で失敗しても、図は出し、ソースでは編集できるようにする。
    try { return { code, ok: true, sheet: kindOf(code)?.read({ code, ast: parse.ast, model: parse.model, symbols: parse.symbols ?? [] } as Parameters<NonNullable<ReturnType<typeof kindOf>>["read"]>[0]) ?? null }; } catch { return { code, ok: true, sheet: null }; }
  })();
  cache.set(code, made);
  if (cache.size > 40) cache.delete(cache.keys().next().value!);
  // 読み込み自体の失敗（通信など）は覚えない。
  made.catch(() => cache.delete(code));
  return made;
}

/** 描いている間だけ使う。読み直す間は前の物を返す。 */
export function useSheet(code: string | null): SheetReading | null {
  const [reading, setReading] = useState<SheetReading | null>(null);
  useEffect(() => {
    if (code === null) { setReading(null); return; }
    let active = true;
    readSheet(code).then((next) => { if (active) setReading(next); }, () => {});
    return () => { active = false; };
  }, [code]);
  return reading;
}
