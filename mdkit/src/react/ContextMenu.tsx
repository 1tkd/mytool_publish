import { useEffect, useLayoutEffect, useRef, type ComponentType, type KeyboardEvent, type SVGProps } from "react";
import { createPortal } from "react-dom";

export interface MenuItem {
  label: string;
  icon?: ComponentType<SVGProps<SVGSVGElement>>;
  hint?: string;
  danger?: boolean;
  run(): void;
  /** 指している間だけ真で呼ぶ。押す前の見本に使う。 */
  preview?(on: boolean): void;
}
export interface MenuState { x: number; y: number; sections: { title?: string; items: MenuItem[] }[] }

export function ContextMenu({ menu, onClose }: { menu: MenuState; onClose(restore: boolean): void }) {
  const root = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const element = root.current!;
    // 窓からはみ出す分は内側へ寄せる。
    const { width, height } = element.getBoundingClientRect();
    element.style.left = `${Math.max(4, Math.min(menu.x, window.innerWidth - width - 4))}px`;
    element.style.top = `${Math.max(4, Math.min(menu.y, window.innerHeight - height - 4))}px`;
    element.focus({ preventScroll: true });
  }, [menu]);
  useEffect(() => {
    const outside = (event: Event) => { if (!(event.target instanceof Node) || !root.current?.contains(event.target)) close.current(false); };
    const blur = () => close.current(false);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("wheel", outside, true);
    window.addEventListener("resize", blur);
    window.addEventListener("blur", blur);
    return () => {
      document.removeEventListener("pointerdown", outside, true); document.removeEventListener("wheel", outside, true);
      window.removeEventListener("resize", blur); window.removeEventListener("blur", blur);
    };
  }, []);
  const keydown = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); onClose(true); return; }
    const buttons = [...root.current!.querySelectorAll<HTMLButtonElement>("button")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown" ? (at + 1) % buttons.length : event.key === "ArrowUp" ? (at <= 0 ? buttons.length : at) - 1 : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : null;
    if (next !== null) { event.preventDefault(); buttons[next]?.focus(); }
  };
  // 親の overflow と transform に切られないよう body に出す。
  return createPortal(<div ref={root} className="mdk-menu" role="menu" tabIndex={-1} onKeyDown={keydown} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}>
    {menu.sections.filter((section) => section.items.length).map((section, index) => <div key={index} role="group" aria-label={section.title} className="mdk-menu-section">
      {section.items.map((item) => <button key={item.label} type="button" role="menuitem" className={item.danger ? "mdk-menu-danger" : undefined}
        onPointerEnter={(event) => event.currentTarget.focus({ preventScroll: true })} onFocus={() => item.preview?.(true)} onBlur={() => item.preview?.(false)}
        onClick={() => { onClose(true); item.run(); }}>
        <span className="mdk-menu-icon">{item.icon && <item.icon aria-hidden />}</span><span>{item.label}</span>{item.hint && <kbd>{item.hint}</kbd>}</button>)}
    </div>)}
  </div>, document.body);
}
