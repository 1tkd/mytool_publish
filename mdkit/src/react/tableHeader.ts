/** 横スクロール用の枠があるので、本文のスクロールに合わせて実際のヘッダーを動かす。 */
function headerOf(table: HTMLTableElement): HTMLElement | null {
  // 表示は thead、直接編集は table 直下の見出し行。
  return table.tHead ?? table.querySelector(":scope > tr[data-is-header]");
}

export function headerOffset(top: number, height: number, headerHeight: number): number {
  return Math.max(0, Math.min(-top, height - headerHeight));
}

export function pinTableHeaders(box: HTMLElement) {
  const tables = box.getElementsByClassName("mdk-table");
  let pinned: HTMLElement | null = null;
  let frame = 0;
  function update() {
    frame = 0;
    const start = box.getBoundingClientRect().top + box.clientTop;
    let next: HTMLElement | null = null;
    let offset = 0;
    for (const wrapper of tables) {
      const table = wrapper.querySelector<HTMLTableElement>(":scope > table");
      if (!table) continue;
      const rect = table.getBoundingClientRect();
      if (rect.top >= start || rect.bottom <= start) continue;
      const head = headerOf(table);
      if (!head) continue;
      offset = headerOffset(rect.top - start, rect.height, head.getBoundingClientRect().height);
      if (offset > 0) { next = table.parentElement; break; }
    }
    // ProseMirror が管理するセルや行には属性を付けない。
    if (pinned !== next) pinned?.style.removeProperty("--mdk-header-offset");
    pinned = next;
    pinned?.style.setProperty("--mdk-header-offset", offset + "px");
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  const resize = new ResizeObserver(schedule);
  resize.observe(box);
  if (box.firstElementChild) resize.observe(box.firstElementChild);
  const changes = new MutationObserver(schedule);
  changes.observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "hidden"] });
  box.addEventListener("scroll", schedule, { passive: true });
  update();
  return () => {
    box.removeEventListener("scroll", schedule);
    changes.disconnect(); resize.disconnect(); cancelAnimationFrame(frame);
    pinned?.style.removeProperty("--mdk-header-offset");
  };
}

/** 表内への移動ではヘッダーの下に目的の行を出す。見出し自体の座標は固定中も表の先頭を使う。 */
export function scrollToAnchor(box: HTMLElement, element: HTMLElement) {
  const table = element.closest("table");
  const head = table && headerOf(table);
  const target = head?.contains(element) ? table! : element;
  const clearance = head && target !== table ? head.getBoundingClientRect().height : 0;
  box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top - (clearance || 8);
}
