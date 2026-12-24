import { readPref, writePref } from "../src/react/prefs.ts";

export interface Recent { kind: "file" | "folder"; path: string }
const LIMIT = 10;
const NAME = "recent";

/** 覚えた値が壊れていても、一覧が空になるだけにする。 */
export function parseRecent(raw: string | null): Recent[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(list) ? list.filter((item): item is Recent => !!item && typeof item.path === "string" && (item.kind === "file" || item.kind === "folder")) : [];
  } catch { return []; }
}
/** 新しい物を先頭に。Windows のパスは大文字小文字を区別しないので、同じ物を 2 度並べない。 */
export function withRecent(list: Recent[], item: Recent): Recent[] {
  const next = [item, ...withoutRecent(list, item)];
  return (["file", "folder"] as const).flatMap((kind) => next.filter((entry) => entry.kind === kind).slice(0, LIMIT));
}
export const withoutRecent = (list: Recent[], item: Recent) => list.filter((entry) => entry.kind !== item.kind || entry.path.toLowerCase() !== item.path.toLowerCase());
export const readRecent = () => parseRecent(readPref(NAME));
export const addRecent = (item: Recent) => writePref(NAME, JSON.stringify(withRecent(readRecent(), item)));
export const dropRecent = (item: Recent) => writePref(NAME, JSON.stringify(withoutRecent(readRecent(), item)));
export const clearRecent = () => writePref(NAME, "[]");
