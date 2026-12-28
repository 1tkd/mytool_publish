import { Fragment, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, GripVertical } from "lucide-react";
import { useTextPref, writePref } from "../src/react/prefs.ts";
import { labels, movePanel, readLayout, sides, type Panel, type Side } from "./drawers.ts";

const names = { left: "左", right: "右" };
const keys = { left: "sidebar", right: "rightSidebar" };
export function useDrawers() {
  const layout = readLayout(useTextPref("drawers"));
  const shown = { left: useTextPref(keys.left) !== "hidden", right: useTextPref(keys.right) !== "hidden" };
  const enabled = sides.filter((side) => layout[side].length);
  const toggle = (side: Side) => writePref(keys[side], shown[side] ? "hidden" : "shown");
  return {
    layout, shown, toggle,
    visible: (id: Panel) => enabled.some((side) => shown[side] && layout[side].includes(id)),
    menu: enabled.map((side) => ({ label: names[side] + "ドロワー", checked: shown[side], run: () => toggle(side) })),
    move(id: Panel, side: Side, before?: Panel) {
      writePref("drawers", JSON.stringify(movePanel(layout, id, side, before)));
      writePref(keys[side], "shown");
    },
  };
}

type Drop = { side: Side; before?: Panel };
type Drag = { id: Panel; x: number; y: number; drop?: Drop };
type Props = { drawers: ReturnType<typeof useDrawers>; panels: Record<Panel, ReactNode>; actions: Partial<Record<Panel, ReactNode>>; children: ReactNode };
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

export function Drawers({ drawers, panels, actions, children }: Props) {
  const { shown, layout, move, toggle } = drawers;
  const body = useRef<HTMLDivElement>(null);
  const start = useRef<{ id: Panel; x: number; y: number; pointer: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [width, setWidth] = useState({ left: 250, right: 250 });
  const [weights, setWeights] = useState({ files: 38, outline: 26, view: 36 });
  const [edge, setEdge] = useState<Side | null>(null);
  const cancel = () => { start.current = null; setDrag(null); };
  useEffect(() => {
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") cancel(); };
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", cancel);
    return () => { window.removeEventListener("keydown", escape); window.removeEventListener("blur", cancel); };
  }, []);
  function destination(id: Panel, x: number, y: number): Drop | undefined {
    const root = body.current!;
    for (const side of sides) {
      const column = root.querySelector<HTMLElement>(`[data-drawer="${side}"]`);
      const box = column?.getBoundingClientRect();
      if (side === "left" ? x > (box?.right ?? 48) : x < (box?.left ?? innerWidth - 48)) continue;
      const before = layout[side].find((other) => {
        const rect = column?.querySelector(`[data-panel="${other}"]`)?.getBoundingClientRect();
        return id !== other && rect && y < rect.top + rect.height / 2;
      });
      return { side, before };
    }
  }
  function tracking(e: PointerEvent) {
    const { clientX: x, clientY: y } = e;
    const from = start.current;
    if (!from || from.pointer !== e.pointerId) return;
    if (!drag && Math.hypot(x - from.x, y - from.y) < 5) return;
    setDrag({ id: from.id, x, y, drop: destination(from.id, x, y) });
  }
  function drawer(side: Side) {
    const left = side === "left", ids = layout[side];
    const open = !!ids.length && shown[side];
    const target = drag?.drop?.side === side;
    const Arrow = left === open ? ChevronLeft : ChevronRight;
    const action = names[side] + "ドロワーを" + (open ? "閉じる" : "開く");
    const resize = (px: number) => setWidth({ ...width, [side]: clamp(px, 180, 520) });
    return <>
      {!!ids.length && !drag && <button type="button" className={`mdk-edge ${side}${edge === side ? " active" : ""}`} title={action} aria-label={action} aria-expanded={open}
        onClick={() => toggle(side)}><Arrow size={20} /></button>}
      {(open || target) && <aside data-drawer={side} aria-label={names[side] + "ドロワー"} className={`mdk-drawer${target ? " dropping" : ""}${open ? "" : " preview"}`} style={{ width: width[side] }}>
        {ids.map((id, i) => {
          const prev = ids[i - 1];
          function split(handle: HTMLElement, delta: number) {
            const above = handle.previousElementSibling!.getBoundingClientRect().height;
            const total = above + handle.nextElementSibling!.getBoundingClientRect().height;
            const sum = weights[prev] + weights[id];
            const top = sum * clamp((above + delta) / total, .12, .88);
            setWeights({ ...weights, [prev]: top, [id]: sum - top });
          }
          return <Fragment key={id}>
            {prev && <div className="mdk-divider mdk-divider-row" role="separator" aria-label={labels[prev] + "と" + labels[id] + "の高さ"} tabIndex={0}
              onKeyDown={(e) => { if (["ArrowUp", "ArrowDown"].includes(e.key)) { e.preventDefault(); split(e.currentTarget, e.key === "ArrowUp" ? -20 : 20); } }}
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }}
              onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) split(e.currentTarget, e.clientY - e.currentTarget.getBoundingClientRect().top - 3); }} />}
            <section data-panel={id} style={{ flexGrow: weights[id] }} className={target && drag?.drop?.before === id ? "before" : ""}>
              <header className="mdk-tree-tools">
                <button type="button" className="mdk-grip" title="ドラッグで移動・Enter で反対側へ" aria-label={labels[id] + "を移動"}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    start.current = { id, x: e.clientX, y: e.clientY, pointer: e.pointerId };
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={tracking} onPointerCancel={cancel} onLostPointerCapture={cancel}
                  onPointerUp={(e) => {
                    if (start.current?.pointer !== e.pointerId) return;
                    if (drag) {
                      const drop = destination(id, e.clientX, e.clientY);
                      if (drop) move(id, drop.side, drop.before);
                    }
                    cancel();
                  }}
                  onClick={(e) => { if (!e.detail) move(id, left ? "right" : "left"); }}>
                  <GripVertical size={15} aria-hidden />{labels[id]}</button>
                {actions[id]}
              </header>
              <div className="mdk-panel-content">{panels[id]}</div>
            </section>
          </Fragment>;
        })}
        {!ids.length && <p>ここにドロップ</p>}
        {target && !drag?.drop?.before && <div className="mdk-drop-end" />}
        {open && <div className="mdk-divider mdk-drawer-resize" role="separator" aria-label={names[side] + "ドロワーの幅"} aria-orientation="vertical" tabIndex={0}
          onKeyDown={(e) => { if (["ArrowLeft", "ArrowRight"].includes(e.key)) { e.preventDefault(); resize(width[side] + (left === (e.key === "ArrowLeft") ? -20 : 20)); } }}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }}
          onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(left ? e.clientX : innerWidth - e.clientX); }} />}
      </aside>}
    </>;
  }
  return <div className="mdk-app-body" ref={body} onPointerLeave={() => setEdge(null)}
    onPointerMove={(e) => setEdge(e.clientX <= 26 ? "left" : e.clientX >= innerWidth - 26 ? "right" : null)}>
    {drawer("left")}{children}{drawer("right")}
    {drag && <div className="mdk-drag-label" style={{ left: clamp(drag.x + 12, 0, innerWidth - 130), top: drag.y + 12 }}>{labels[drag.id]}</div>}
  </div>;
}
