import { useCallback, useSyncExternalStore } from "react";

/** 見た目の好み。文書ごとではなく端末ごとに覚える。 */
export const prefRanges = {
  /** 本文の横幅（欄の幅に対する %） */
  pageWidth: { min: 30, max: 100, step: 5, initial: 100 },
  /** 本文の文字の大きさ（px） */
  textSize: { min: 10, max: 32, step: 1, initial: 16 },
  mermaidFont: { min: 10, max: 24, step: 1, initial: 14 },
  mermaidStroke: { min: 1, max: 5, step: .5, initial: 2 },
  mermaidMargin: { min: 50, max: 200, step: 10, initial: 100 },
  /** 吹き出しの列の幅（px） */
  commentWidth: { min: 180, max: 560, step: 20, initial: 280 },
  /** 画面全体の拡大（%）。exe だけが使う。ブラウザは自分のズームを持つ。 */
  zoom: { min: 50, max: 300, step: 10, initial: 100 },
} as const;
export type NumberPref = keyof typeof prefRanges;

/** 読めない値は既定にする。覚えた値が壊れていても本文を読めなくしない。 */
export function prefOf(name: NumberPref, raw: string | null): number {
  const { min, max, initial, step } = prefRanges[name];
  const value = raw === null || raw.trim() === "" ? NaN : Number(raw);
  const precision = Math.min(step, 1);
  return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value / precision) * precision)) : initial;
}

const cache = new Map<string, string | null>();
const listeners = new Set<() => void>();
export function readPref(name: string): string | null {
  if (!cache.has(name)) {
    let raw: string | null = null;
    try { raw = localStorage.getItem(`mdkit.${name}`); } catch { /* file:// などで使えなくても既定で動く */ }
    cache.set(name, raw);
  }
  return cache.get(name)!;
}
export function writePref(name: string, value: string): void {
  if (readPref(name) === value) return;
  cache.set(name, value);
  try { localStorage.setItem(`mdkit.${name}`, value); } catch { /* 覚えられないだけで、開いている間は効く */ }
  for (const run of listeners) run();
}
// ほかの窓で変えた好みも、ここの覚えに入れる。入れないと、次に書くとき古い値（最近の一覧など）で上書きする。
if (typeof window !== "undefined") window.addEventListener("storage", (event) => {
  if (event.key !== null && !event.key.startsWith("mdkit.")) return;
  if (event.key === null) cache.clear(); else cache.set(event.key.slice("mdkit.".length), event.newValue);
  for (const run of listeners) run();
});
const subscribe = (run: () => void) => { listeners.add(run); return () => { listeners.delete(run); }; };

export const useTextPref = (name: string): string | null => useSyncExternalStore(subscribe, () => readPref(name), () => null);
export function usePref(name: NumberPref): [number, (value: number) => void] {
  const value = prefOf(name, useTextPref(name));
  return [value, useCallback((next: number) => writePref(name, String(prefOf(name, String(next)))), [name])];
}
/** ホイールやキーで 1 段だけ動かす。続けて来ても、描き直しを待たずに積み上がるように今の値から数える。 */
export function stepPref(name: NumberPref, direction: number): void {
  const { step, initial } = prefRanges[name];
  writePref(name, String(direction === 0 ? initial : prefOf(name, String(prefOf(name, readPref(name)) + Math.sign(direction) * step))));
}
