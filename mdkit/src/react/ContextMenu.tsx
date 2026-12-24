import { useEffect, useLayoutEffect, useRef, type ComponentType, type KeyboardEvent, type SVGProps } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";

export interface MenuItem {
  label: string;
  icon?: ComponentType<SVGProps<SVGSVGElement>>;
  hint?: string;
  title?: string;
  danger?: boolean;
  disabled?: boolean;
  /** 選択肢のときだけ持つ。真ならチェックを付ける。 */
  checked?: boolean;
  run(): void;
  /** 指している間だけ真で呼ぶ。押す前の見本に使う。 */
  preview?(on: boolean): void;
}
export interface MenuState {
  x: number; y: number;
  /** メニューを開いた物。ここを押しても「外を押した」と数えない（閉じた直後に開き直してしまうため）。 */
  anchor?: Element;
  sections: { title?: string; showTitle?: boolean; items: MenuItem[] }[];
}

export function ContextMenu({ menu, onClose, onSide }: { menu: MenuState; onClose(restore: boolean): void; onSide?(step: 1 | -1): void }) {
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
    const outside = (event: Event) => { if (!(event.target instanceof Node) || !root.current?.contains(event.target) && !menu.anchor?.contains(event.target)) close.current(false); };
    const blur = () => close.current(false);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("wheel", outside, true);
    window.addEventListener("resize", blur);
    window.addEventListener("blur", blur);
    return () => {
      document.removeEventListener("pointerdown", outside, true); document.removeEventListener("wheel", outside, true);
      window.removeEventListener("resize", blur); window.removeEventListener("blur", blur);
    };
  }, [menu.anchor]);
  const keydown = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); onClose(true); return; }
    if (onSide && (event.key === "ArrowLeft" || event.key === "ArrowRight")) { event.preventDefault(); onSide(event.key === "ArrowLeft" ? -1 : 1); return; }
    const buttons = [...root.current!.querySelectorAll<HTMLButtonElement>("button:enabled")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown" ? (at + 1) % buttons.length : event.key === "ArrowUp" ? (at <= 0 ? buttons.length : at) - 1 : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : null;
    if (next !== null) { event.preventDefault(); buttons[next]?.focus(); }
  };
  // 親の overflow と transform に切られないよう body に出す。
  return createPortal(<div ref={root} className="mdk-menu" role="menu" tabIndex={-1} onKeyDown={keydown} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}>
    {menu.sections.filter((section) => section.items.length).map((section, index) => <div key={index} role="group" aria-label={section.title} className="mdk-menu-section">
      {section.showTitle && <div className="mdk-menu-title">{section.title}</div>}
      {section.items.map((item, at) => <button key={at} title={item.title} type="button" role={item.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={item.checked} disabled={item.disabled} className={item.danger ? "mdk-menu-danger" : undefined}
        onPointerEnter={(event) => event.currentTarget.focus({ preventScroll: true })} onFocus={() => item.preview?.(true)} onBlur={() => item.preview?.(false)}
        onClick={() => { onClose(true); item.run(); }}>
        <span className="mdk-menu-icon">{item.checked ? <Check aria-hidden /> : item.icon && <item.icon aria-hidden />}</span><span>{item.label}</span>{item.hint && <kbd>{item.hint}</kbd>}</button>)}
    </div>)}
  </div>, document.body);
}
