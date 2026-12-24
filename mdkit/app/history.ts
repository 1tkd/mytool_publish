/** 行き来する位置。`line` は元の本文の行（小数つき）。 */
export interface Spot { id: string; line: number }
export interface Trail { past: Spot[]; future: Spot[] }
export const noTrail: Trail = { past: [], future: [] };
const LIMIT = 100;

/** 新しい所へ移った。ブラウザと同じく、進む先は捨てる。 */
export const visit = (trail: Trail, from: Spot): Trail => ({ past: [...trail.past, from].slice(-LIMIT), future: [] });
/** 戻る（-1）・進む（1）で移った。`here` は離れた位置。開けずに終わったときは null を渡し、行き先だけを外す。 */
export function step(trail: Trail, direction: -1 | 1, here: Spot | null): Trail {
  const left = here ? [here] : [];
  return direction < 0 ? { past: trail.past.slice(0, -1), future: [...trail.future, ...left] } : { past: [...trail.past, ...left], future: trail.future.slice(0, -1) };
}

type Keys = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "isComposing">;
/** Ctrl+矢印は単語の移動、Backspace は削除なので、文字を書く所では使わない。Alt+矢印はどこでも効く。 */
export function stepOfKey(event: Keys, writing: boolean): -1 | 1 | null {
  if (event.isComposing || event.metaKey || event.shiftKey) return null;
  const arrow = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : null;
  if (arrow && event.altKey && !event.ctrlKey) return arrow;
  if (writing || event.altKey) return null;
  if (arrow && event.ctrlKey) return arrow;
  return event.key === "Backspace" && !event.ctrlKey ? -1 : null;
}
export const stepOfButton = (button: number): -1 | 1 | null => button === 3 ? -1 : button === 4 ? 1 : null;
