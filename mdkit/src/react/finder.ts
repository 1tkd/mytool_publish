import type { Query } from "../core/find.ts";

/** `index` は 0 から。どれも指していなければ -1。 */
export interface FindResult { count: number; index: number; invalid: boolean }
export const noResult: FindResult = { count: 0, index: -1, invalid: false };
/** 画面（表示・直接編集・ソース）ごとの探し方。帯は 1 つで、どの画面でも同じに動く。 */
export interface Finder {
  /** null で終わる。最後に指していた所を選んだ状態にする。 */
  find(query: Query | null): void;
  step(direction: 1 | -1): void;
  /** 置き換えた数。表示だけの画面には無い。 */
  replace?(template: string, all: boolean): number;
}
/** 色を付ける数の上限。1 文字で探した大きな文書でも、画面を固めない。 */
export const PAINT = 2000;
