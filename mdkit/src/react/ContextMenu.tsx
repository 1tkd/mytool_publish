import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type KeyboardEvent, type SVGProps } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronRight } from "lucide-react";

export interface MenuItem {
  label: string;
  icon?: ComponentType<SVGProps<SVGSVGElement>>;
  hint?: string;
  title?: string;
  danger?: boolean;
  disabled?: boolean;
  /** 選択肢のときだけ持つ。真ならチェックを付ける。 */
  checked?: boolean;
  /** 持っていれば、押す・乗せる・右のキーで横に開く。 */
  items?: MenuItem[];
  run?(): void;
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
  // 横に開くメニュー。鍵は「区切りの番号-項目の番号」。
  const [sub, setSub] = useState<string | null>(null);
  const subRoot = useRef<HTMLDivElement>(null);
  const intoSub = useRef(false);
  const timer = useRef(0);
  // すぐ切り替えると、横のメニューへ斜めに動かす途中で通った項目に替わってしまう。
  const later = (key: string | null) => { clearTimeout(timer.current); timer.current = window.setTimeout(() => setSub(key), 200); };
  const now = (key: string | null, enter = false) => { clearTimeout(timer.current); intoSub.current = enter; setSub(key); if (enter && key === sub) enterSub(); };
  const enterSub = () => { intoSub.current = false; subRoot.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true }); };
  useEffect(() => () => clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    const element = subRoot.current;
    if (!element) return;
    const owner = element.previousElementSibling!.getBoundingClientRect();
    const { width, height } = element.getBoundingClientRect();
    const right = owner.right + 2;
    element.style.left = `${right + width <= window.innerWidth - 4 ? right : Math.max(4, owner.left - width - 2)}px`;
    element.style.top = `${Math.max(4, Math.min(owner.top - 5, window.innerHeight - height - 4))}px`;
    if (intoSub.current) enterSub();
  }, [sub]);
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
    const inSub = subRoot.current?.contains(event.target as Element) ?? false;
    const owner = (event.target as Element).closest<HTMLElement>("[data-sub]");
    if (inSub && event.key === "ArrowLeft") { event.preventDefault(); (subRoot.current!.previousElementSibling as HTMLElement).focus(); now(null); return; }
    if (!inSub && owner && event.key === "ArrowRight") { event.preventDefault(); now(owner.dataset.sub!, true); return; }
    if (onSide && (event.key === "ArrowLeft" || event.key === "ArrowRight")) { event.preventDefault(); onSide(event.key === "ArrowLeft" ? -1 : 1); return; }
    const buttons = [...(inSub ? subRoot : root).current!.querySelectorAll<HTMLButtonElement>("button:enabled")].filter((button) => inSub || !subRoot.current?.contains(button));
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown" ? (at + 1) % buttons.length : event.key === "ArrowUp" ? (at <= 0 ? buttons.length : at) - 1 : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : null;
    if (next !== null) { event.preventDefault(); buttons[next]?.focus(); }
  };
  const row = (item: MenuItem, key: string, nested: boolean) => <button key={key} title={item.title} type="button" role={item.checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={item.checked} disabled={item.disabled} className={item.danger ? "mdk-menu-danger" : undefined}
    data-sub={item.items && key} aria-haspopup={item.items && "menu"} aria-expanded={item.items && sub === key}
    onPointerEnter={(event) => { event.currentTarget.focus({ preventScroll: true }); if (nested) clearTimeout(timer.current); else later(item.items ? key : null); }}
    onFocus={() => item.preview?.(true)} onBlur={() => item.preview?.(false)}
    // キーで押したとき（detail が 0）は、続けてキーで選べるよう中へ移る。
    onClick={(event) => { if (item.items) { now(key, event.detail === 0); return; } onClose(true); item.run?.(); }}>
    <span className="mdk-menu-icon">{item.checked ? <Check aria-hidden /> : item.icon && <item.icon aria-hidden />}</span><span>{item.label}</span>{item.items ? <ChevronRight className="mdk-menu-more" aria-hidden /> : item.hint && <kbd>{item.hint}</kbd>}</button>;
  // 親の overflow と transform に切られないよう body に出す。
  return createPortal(<div ref={root} className="mdk-menu" role="menu" tabIndex={-1} onKeyDown={keydown} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}>
    {menu.sections.filter((section) => section.items.length).map((section, index) => <div key={index} role="group" aria-label={section.title} className="mdk-menu-section">
      {section.showTitle && <div className="mdk-menu-title">{section.title}</div>}
      {section.items.map((item, at) => {
        const key = `${index}-${at}`;
        return <Fragment key={at}>{row(item, key, false)}
          {item.items && sub === key && <div ref={subRoot} className="mdk-menu" role="menu" aria-label={item.label} onPointerEnter={() => clearTimeout(timer.current)}>{item.items.map((child, n) => row(child, `${key}-${n}`, true))}</div>}</Fragment>;
      })}
    </div>)}
  </div>, document.body);
}
