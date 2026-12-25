import type { MdSaveBase } from "../host.ts";
import { preserveUnchanged } from "../core/preserve.ts";
import { normalizeLf } from "../core/text.ts";

export interface MdDraft {
  original: string;
  text: string;
  cleanText: string;
  base: MdSaveBase;
  origin: "source" | "rich";
  noticed: boolean;
  conflict: boolean;
}

// 窓のメモリだけに置く。本文を端末へ勝手に残さないため。
const drafts = new Map<string, MdDraft>();
export function getDraft(id: string): MdDraft | undefined { return drafts.get(id); }
export function setDraft(id: string, draft: MdDraft): void { drafts.set(id, { ...draft }); }
export function clearDraft(id: string): void { drafts.delete(id); }
export function draftCount(): number { return drafts.size; }
export function hasDraftIgnoringCase(id: string): boolean {
  for (const key of drafts.keys()) if (key.toLowerCase() === id.toLowerCase()) return true;
  return false;
}

export function resumeDraft(id: string, original: string, base: MdSaveBase): MdDraft {
  const draft = getDraft(id);
  if (!draft) return { original, text: normalizeLf(original), cleanText: normalizeLf(original), base, origin: "source", noticed: false, conflict: false };
  return { ...draft, conflict: draft.conflict || draft.base.sha256 !== base.sha256 };
}

/** ソースで書いた文字はそのまま保存する。Milkdown の出力だけ元の書き方を戻す。 */
export function draftSaveText(draft: MdDraft): string {
  return normalizeLf(draft.origin === "rich" ? preserveUnchanged(draft.original, draft.text) : draft.text);
}
