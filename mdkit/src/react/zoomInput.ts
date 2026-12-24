import { useEffect, type RefObject } from "react";
import { stepPref, type NumberPref } from "./prefs.ts";

/** Ctrl+ホイールと Ctrl+「+」「-」「0」で大きさを変える。 */
export function useZoomInput(target: RefObject<HTMLElement | null> | null, pref: NumberPref | null): void {
  useEffect(() => {
    const element: HTMLElement | Window | null = target ? target.current : window;
    if (!element || !pref) return;
    let rest = 0;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey || event.deltaY === 0) return;
      event.preventDefault();
      // タッチパッドは細かい量が続けて来る。ホイール 1 目盛り分たまるまで動かさない。
      const amount = event.deltaMode === 0 ? event.deltaY : event.deltaY * 33;
      rest = Math.sign(rest) === Math.sign(amount) ? rest + amount : amount;
      if (Math.abs(rest) < 50) return;
      stepPref(pref, -rest);
      rest = 0;
    };
    const keydown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return;
      const direction = event.key === "+" || event.key === ";" && event.shiftKey || event.key === "=" ? 1 : event.key === "-" ? -1 : event.key === "0" ? 0 : null;
      if (direction === null) return;
      event.preventDefault(); event.stopPropagation();
      stepPref(pref, direction);
    };
    // React の onWheel は passive なので既定の動きを止められない。キーは編集欄が止める前に受ける。
    element.addEventListener("wheel", wheel as EventListener, { passive: false });
    element.addEventListener("keydown", keydown as EventListener, true);
    return () => { element.removeEventListener("wheel", wheel as EventListener); element.removeEventListener("keydown", keydown as EventListener, true); };
  }, [target, pref]);
}
