// 本文だけを拡大する。帯やボタンを画面の外へ追い出さないため。
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

export interface Zoom {
  scale: number;
  /** 中身の中心の、枠の中心からのずれ（CSS のピクセル）。 */
  x: number;
  y: number;
}

const NONE: Zoom = { scale: 1, x: 0, y: 0 };
const MAX_SCALE = 6;
/** タップとみなす動きと長さの上限。 */
const TAP_SLOP = 10;
const TAP_MS = 400;

function clamp(zoom: Zoom, width: number, height: number): Zoom {
  const scale = Math.min(MAX_SCALE, Math.max(1, zoom.scale));
  // 拡大した中身の端が、枠の内側へ入らない範囲で動かす。
  const limitX = ((scale - 1) * width) / 2;
  const limitY = ((scale - 1) * height) / 2;
  return { scale, x: Math.min(limitX, Math.max(-limitX, zoom.x)), y: Math.min(limitY, Math.max(-limitY, zoom.y)) };
}

/**
 * `resetKey` が替わったら（別の項目になったら）等倍へ戻す。`onTap` は、指 1 本の短いタップのたびに呼ぶ（ダブルタップの判定は
 * 呼ばれた側）。返す `handlers` を、中身を出している枠に付ける
 * （枠には `touch-action: none` が要る）。
 */
export function usePinchZoom(resetKey: string, onTap?: (e: ReactPointerEvent<HTMLElement>) => void) {
  const [zoom, setZoom] = useState<Zoom>(NONE);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  // いまの 1 回の操作（最初の指が触れてから、全部の指が離れるまで）。指 1 本で、ほとんど動かさず、すぐ離したら「タップ」。
  // ピンチの終わり（2 本の指が続けて離れる）を、ダブルタップと取り違えないために見分ける。
  const gesture = useRef({ multi: false, moved: false, x: 0, y: 0, at: 0 });
  const tapRef = useRef(onTap);
  tapRef.current = onTap;
  useEffect(() => {
    setZoom(NONE);
    pointers.current.clear();
  }, [resetKey]);

  const onPointerDown = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType !== "touch") return;
    if (pointers.current.size === 0) gesture.current = { multi: false, moved: false, x: e.clientX, y: e.clientY, at: performance.now() };
    else gesture.current.multi = true;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }, []);

  const onPointerMove = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const held = pointers.current;
    const before = held.get(e.pointerId);
    if (!before) return;
    if (Math.hypot(e.clientX - gesture.current.x, e.clientY - gesture.current.y) > TAP_SLOP) gesture.current.moved = true;
    const box = e.currentTarget.getBoundingClientRect();
    const others = [...held.entries()].filter(([id]) => id !== e.pointerId).map(([, p]) => p);
    held.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (others.length >= 1) {
      // 2 本指: 指の間の長さの比で倍率を、動いた分の半分（2 本の中点の動き）で位置を変える。
      const other = others[0];
      const was = Math.hypot(before.x - other.x, before.y - other.y);
      const now = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      if (was < 1) return;
      const ratio = now / was;
      setZoom((z) => clamp({ scale: z.scale * ratio, x: z.x * ratio + (e.clientX - before.x) / 2, y: z.y * ratio + (e.clientY - before.y) / 2 }, box.width, box.height));
    } else {
      // 1 本指: 拡大している間だけ動かす（等倍では、横スワイプやダブルタップに任せる）。
      setZoom((z) => (z.scale > 1 ? clamp({ scale: z.scale, x: z.x + e.clientX - before.x, y: z.y + e.clientY - before.y }, box.width, box.height) : z));
    }
  }, []);

  const release = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    if (e.type === "pointerup" && pointers.current.size === 0 && !g.multi && !g.moved && performance.now() - g.at < TAP_MS) {
      tapRef.current?.(e);
    }
    // ほぼ等倍まで戻したら、ぴったり等倍にする（少しだけ拡大されたまま、横スワイプが効かなくなるのを防ぐ）。
    setZoom((z) => (z.scale < 1.05 ? NONE : z));
  }, []);

  const reset = useCallback(() => setZoom(NONE), []);
  const toggle = useCallback(() => setZoom((z) => (z.scale > 1 ? NONE : { scale: 2.5, x: 0, y: 0 })), []);

  return {
    zoom,
    zoomed: zoom.scale > 1,
    reset,
    /** 等倍と 2.5 倍を行き来する（画像のダブルタップ）。 */
    toggle,
    handlers: { onPointerDown, onPointerMove, onPointerUp: release, onPointerCancel: release },
  };
}
