import { useImperativeHandle, useMemo, type CSSProperties, type Ref, type RefObject } from "react";
import { parseUnifiedDiff } from "../src/core/diff.ts";
import { DiffView } from "../src/react/DiffView.tsx";
import type { MdWorkspaceHandle } from "../src/react/MdWorkspace.tsx";
import { usePref } from "../src/react/prefs.ts";

/** `git diff > 変更.diff` のように保存した差分を読む。書き換えはしない。 */
export function DiffFile({ text, scrollerRef, ref }: { text: string; scrollerRef: RefObject<HTMLDivElement | null>; ref?: Ref<MdWorkspaceHandle> }) {
  const files = useMemo(() => parseUnifiedDiff(text), [text]);
  const [textSize] = usePref("textSize");
  useImperativeHandle(ref, () => ({
    copyAs() {}, openConvert() {}, openFind() {}, save() {}, switchTo() {}, whenReady: (run) => run(),
    // 1 つの差分に何本ものファイルが並び、行番号では位置が決まらない。見え方も 1 つなので、高さのまま覚える。
    position: () => scrollerRef.current?.scrollTop ?? 0,
    reveal: (top) => { if (scrollerRef.current) scrollerRef.current.scrollTop = top; },
  }), [scrollerRef]);
  return <div className="mdk-workspace" style={{ "--mdk-text-size": `${textSize}px` } as CSSProperties}>
    <DiffView ref={scrollerRef} files={files} empty="読める差分がありません。git diff の出力を保存したファイルを開いてください" /></div>;
}
