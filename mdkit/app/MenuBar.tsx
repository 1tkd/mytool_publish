import { useRef, useState } from "react";
import { ContextMenu, type MenuState } from "../src/react/ContextMenu.tsx";

export interface BarMenu { label: string; sections(): MenuState["sections"] }

/** 開いている間は、隣の名前に乗せるか左右のキーで移れる。 */
export function MenuBar({ menus, onSettings }: { menus: BarMenu[]; onSettings(): void }) {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{ index: number; menu: MenuState } | null>(null);
  const show = (index: number) => {
    const at = (index + menus.length) % menus.length;
    const { left, bottom } = root.current!.children[at].getBoundingClientRect();
    setOpen({ index: at, menu: { x: left, y: bottom + 2, anchor: root.current!, sections: menus[at].sections() } });
  };
  return <><div ref={root} className="mdk-menubar" role="menubar" aria-label="メニュー">
    {menus.map(({ label }, index) => <button key={label} type="button" role="menuitem" aria-haspopup="menu" aria-expanded={open?.index === index}
      onClick={() => { if (open?.index === index) setOpen(null); else show(index); }} onPointerEnter={() => { if (open && open.index !== index) show(index); }}>{label}</button>)}
    <button type="button" role="menuitem" aria-haspopup="dialog" onPointerEnter={() => setOpen(null)} onClick={onSettings}>設定</button>
  </div>
  {open && <ContextMenu key={open.index} menu={open.menu} onSide={(step) => show(open.index + step)}
    onClose={(restore) => { setOpen(null); if (restore) (root.current?.children[open.index] as HTMLElement | undefined)?.focus({ preventScroll: true }); }} />}</>;
}
