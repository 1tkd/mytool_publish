import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ArrowDown, ArrowLeftRight, ArrowUp, ChevronDown, Download, Maximize2, Plus, Redo2, SlidersHorizontal, Spline, SquareCode, TextCursorInput, Trash2, Undo2 } from "lucide-react";
import type { Add, Choice, Driver, Field, Item, Result, Sheet } from "../core/diagrams/types.ts";
import { diagramKinds, isTemplate, kindOf, MAIN } from "../core/diagramKinds.ts";
import { ContextMenu, type MenuItem, type MenuState } from "./ContextMenu.tsx";
import type { SaveFile } from "./diagramExport.ts";
import { DiagramMarks, NoteLine, useDiagramChanges } from "./DiagramMarks.tsx";
import { areaOf, centerOf, inside, type Box, type Place, type Point } from "./diagramFigure.ts";
import { iconOf } from "./diagramIcons.tsx";
import { readSheet, useSheet } from "./diagramSheet.ts";
import { DiagramPicture, useDiagram, useExport } from "./mermaid.tsx";

/** 引いている途中の線。`edge` があれば、その線の端を別の項目へ付け替えている。 */
interface Pull { from: string; start: Point; now: Point; edge?: { id: string; end: "from" | "to" }; /** 押して離しただけ。次に押した所へつなぐ */ sticky: boolean }
interface Props {
  code: string;
  before: string | null;
  open: boolean;
  onOpen(open: boolean): void;
  onChange(code: string): void;
  onHistory(redo: boolean): void;
  onZoom(url: string): void;
  save?: SaveFile | null;
}

const SHOWN_ADDS = 6;
const SHOWN_LINKS = 4;
const REFUSED = "この図の書き方では、そのようには直せません。";
const get = (sheet: Sheet | null | undefined, id: string | null) => id === null ? undefined : sheet?.items.find((item) => item.id === id);

/**
 * 直接編集の中の図。上に道具と選んだ物の設定、図の上でつかむ操作、選んだときだけ下にソース。
 * ソースの文字だけが正で、図はそこから描き直す。種類ごとの違いは `core/diagrams/` の部品が持ち、ここは図の種類を知らない。
 */
export function DiagramEditor({ code, before, open, onOpen, onChange, onHistory, onZoom, save }: Props) {
  const { drawn, error } = useDiagram(code, true);
  const reading = useSheet(code);
  const sheet = reading?.sheet ?? null;
  const kind = kindOf(code);
  const { note, changes } = useDiagramChanges(before, code, reading);
  const output = useExport(code, save);
  const [pick, setPick] = useState<string | null>(null);
  const [writing, setWriting] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [pull, setPull] = useState<Pull | null>(null);
  const [link, setLink] = useState("");
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [replacing, setReplacing] = useState<Driver | null>(null);
  const [refused, setRefused] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const layer = useRef<SVGSVGElement>(null);
  const pressed = useRef<Point | null>(null);
  // 足した物の場所は描き直すまで分からない。待たせると先に打った文字を取りこぼすので、元の物の近くに欄を開く。
  const spot = useRef<Point | null>(null);
  const [scale, setScale] = useState(1);
  const figure = drawn?.figure ?? null;
  const view = figure?.view ?? { x: 0, y: 0, width: 1, height: 1 };

  useLayoutEffect(() => {
    const element = layer.current;
    if (!element) return;
    const measure = () => setScale(element.clientWidth ? view.width / element.clientWidth : 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [view.width, !drawn, !sheet]);

  // 図の描き直しは少し遅れる。つかむ所は、図の中に今もある物だけに出す。
  const placeOf = (item: Item): Place | null => figure?.places.get((item.marks ?? [item.id])[0]) ?? null;
  // ソースの編集や「元に戻す」で消えた物は、選んだままにしない。読み直しを待つ間は選んだままにする。
  const chosen = get(sheet, pick);
  const links = sheet?.links;
  const nowLink = links?.some((item) => item.value === link) ? link : links?.[0]?.value ?? "";
  /** 選んだ線の種類の欄。道具の「線の種類」で替えられる。 */
  const linkField = chosen?.shape === "line" ? chosen.fields.find((field) => links?.every((item) => field.choices?.some((choice) => choice.value === item.value))) : undefined;
  const focus = () => stage.current?.focus({ preventScroll: true });

  // 操作は 1 つずつ、前の操作の結果に対して行う。文字の欄を閉じてすぐ道具を押したとき、先の直しを古いソースで上書きしないため。
  const latest = useRef(code);
  latest.current = code;
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const act = (run: (sheet: Sheet) => Result | undefined, select?: string | null) => {
    setRefused(false); setPull(null); setMenu(null);
    line.current = line.current.then(async () => {
      const now = await readSheet(latest.current);
      if (!alive.current || !now.sheet) return;
      const edit = run(now.sheet);
      if (edit === undefined) return;
      const next = edit && edit.code !== now.code ? await readSheet(edit.code) : null;
      if (!alive.current) return;
      // 書き換えた結果が図として読めないなら、書かない。
      if (!edit || next && !next.sheet) { setRefused(true); setWriting(null); return; }
      if (latest.current !== now.code) return;
      const target = edit.select ?? (select === undefined ? undefined : select);
      if (target !== undefined) setPick(target);
      setWriting(edit.write && target ? target : null);
      if (next) { latest.current = edit.code; onChange(edit.code); }
      if (!edit.write) focus();
    }).catch(() => { if (alive.current) setRefused(true); });
  };

  const near = (item: Item | undefined) => {
    const place = item && placeOf(item);
    spot.current = !place ? null : item.shape === "line" ? place.middle : { x: centerOf(place.boxes[0]).x, y: place.boxes[0].y + place.boxes[0].height + 40 * scale };
  };
  const add = (id: string, owner: string | null) => { near(get(sheet, owner)); act((now) => (owner === null ? now.adds : get(now, owner)?.adds)?.find((item) => item.id === id)?.run()); };
  const change = (owner: string | null, field: string, value: string) => act((now) => (owner === null ? now.fields : get(now, owner)?.fields)?.find((item) => item.id === field)?.set(value), owner);
  const connect = (from: string, to: string) => act((now) => now.connect?.(from, to, nowLink));
  const doing = (id: string, what: "up" | "down" | "reverse" | "remove") => act((now) => get(now, id)?.[what]?.(), what === "remove" ? null : id);
  const write = (id: string, text: string) => {
    setWriting(null);
    focus();
    const item = get(sheet, id), field = item?.fields.find((other) => other.id === item.main);
    // 足した直後の、まだ描き直していない物は、値を比べずに書く。
    if (field ? field.value !== text : true) act((now) => { const found = get(now, id), main = found?.fields.find((other) => other.id === found.main); return !main || main.value === text ? undefined : main.set(text); }, id);
  };
  const choose = (id: string) => {
    const next = diagramKinds.find((item) => item.id === id);
    if (!next || next === kind) return;
    setPick(null);
    if (isTemplate(code)) { onChange(next.template); focus(); } else setReplacing(next);
  };
  const restyle = (value: string) => { setLink(value); if (linkField) change(chosen!.id, linkField.id, value); else focus(); };

  const pointOf = (event: { clientX: number; clientY: number }): Point => {
    const box = layer.current!.getBoundingClientRect();
    return { x: view.x + (event.clientX - box.left) / box.width * view.width, y: view.y + (event.clientY - box.top) / box.height * view.height };
  };
  // 入れ子になっていれば、内側（小さい方）を取る。
  const itemAt = (point: Point) => (sheet?.items ?? []).flatMap((item) => item.connects ? placeOf(item)?.boxes.filter((box) => inside(box, point)).map((box) => ({ id: item.id, area: areaOf(box) })) ?? [] : []).sort((a, b) => a.area - b.area)[0]?.id ?? null;
  const finish = (event: PointerEvent) => {
    if (!pull) return;
    const target = itemAt(pointOf(event));
    const { edge, from } = pull;
    setPull(null);
    if (edge) { const old = get(sheet, edge.id); if (target && target !== old?.[edge.end]) act((now) => get(now, edge.id)?.attach?.(edge.end, target), null); }
    else if (target) { if (target !== from) connect(from, target); }
    else {
      // 何も無い所で離したら、続けて新しい物を作る。
      const next = get(sheet, from)?.adds;
      if (next?.length) setMenu({ x: event.clientX, y: event.clientY, sections: [{ title: "ここに足す物", showTitle: true, items: addItems(next, from) }] });
    }
  };
  const begin = (event: PointerEvent, next: Omit<Pull, "now" | "sticky">) => {
    if (event.button !== 0 || pull) return;
    event.stopPropagation();
    pressed.current = { x: event.clientX, y: event.clientY };
    layer.current!.setPointerCapture(event.pointerId);
    setPull({ ...next, now: next.start, sticky: false });
    focus();
  };

  const addItems = (list: Add[], owner: string | null): MenuItem[] => list.map((item) => ({ label: item.label, icon: iconOf(item.icon), run: () => add(item.id, owner) }));
  const choiceItems = (choices: Choice[], value: string, run: (value: string) => void): MenuItem[] => choices.map((item) => ({ label: item.label, icon: iconOf(item.icon), checked: item.value === value, run: () => run(item.value) }));
  const fieldItems = (fields: Field[], owner: string | null): MenuItem[] => fields.flatMap((field): MenuItem[] => field.type === "select" ? [{ label: field.label, icon: iconOf(field.choices!.find((item) => item.value === field.value)?.icon) ?? SlidersHorizontal, items: choiceItems(field.choices!, field.value, (value) => change(owner, field.id, value)) }]
    : field.type === "check" ? [{ label: field.label, checked: !!field.value, run: () => change(owner, field.id, field.value ? "" : "true") }] : []);
  const openMenu = (x: number, y: number, item: Item | undefined) => {
    if (!sheet) return;
    setPick(item?.id ?? null); setPull(null); setWriting(null);
    const sections: MenuState["sections"] = [];
    const sub = (label: string, list: Add[], owner: string | null): MenuItem[] => !list.length ? [] : list.length === 1 ? [{ label: `${list[0].label}を追加`, icon: Plus, run: () => add(list[0].id, owner) }] : [{ label, icon: Plus, items: addItems(list, owner) }];
    if (item) {
      const place = placeOf(item);
      sections.push({ items: [
        ...(item.main ? [{ label: "文字を編集", icon: TextCursorInput, hint: "F2", run: () => setWriting(item.id) }] : []),
        ...fieldItems(item.fields, item.id),
        ...sub(item.shape === "line" ? "途中に入れる" : "次に追加", item.adds ?? [], item.id),
        ...(item.connects && sheet.connect && place ? [{ label: "ほかへつなぐ", icon: Spline, title: "この後、つなぐ先をクリックする", run: () => { const at = centerOf(place.boxes[0]); setPull({ from: item.id, start: at, now: at, sticky: true }); } }] : []),
        ...(item.reverse ? [{ label: "向きを逆にする", icon: ArrowLeftRight, run: () => doing(item.id, "reverse") }] : []),
        ...(item.up ? [{ label: "前へ移す", icon: ArrowUp, run: () => doing(item.id, "up") }] : []),
        ...(item.down ? [{ label: "後ろへ移す", icon: ArrowDown, run: () => doing(item.id, "down") }] : []),
      ] });
      if (item.remove) sections.push({ items: [{ label: `${item.kind}を削除`, icon: Trash2, hint: "Del", danger: true, run: () => doing(item.id, "remove") }] });
    } else sections.push({ items: [...sub("追加", sheet.adds, null), ...fieldItems(sheet.fields, null)] });
    sections.push({ items: [
      { label: "元に戻す", icon: Undo2, hint: "Ctrl+Z", run: () => onHistory(false) }, { label: "やり直す", icon: Redo2, hint: "Ctrl+Y", run: () => onHistory(true) },
      ...(output.can ? [{ label: "図を書き出す", icon: Download, items: output.items }] : []),
      { label: open ? "ソースを隠す" : "ソースを下に表示", icon: SquareCode, run: () => onOpen(!open) },
    ] });
    setMenu({ x, y, sections: sections.filter((section) => section.items.length) });
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    let used = true;
    if (mod && (key === "z" || key === "y")) onHistory(key === "y" || event.shiftKey);
    else if (mod) used = false;
    else if (event.altKey && chosen && (event.key === "ArrowUp" || event.key === "ArrowDown")) doing(chosen.id, event.key === "ArrowUp" ? "up" : "down");
    else if (event.altKey) used = false;
    else if (event.key === "Escape" && (pull || pick)) { setPull(null); if (!pull) setPick(null); }
    else if (chosen?.remove && (event.key === "Delete" || event.key === "Backspace")) doing(chosen.id, "remove");
    else if (chosen?.main && (event.key === "F2" || event.key === "Enter")) setWriting(chosen.id);
    else if (event.key === "ContextMenu") { const box = stage.current!.getBoundingClientRect(); openMenu(box.left + 24, box.top + 24, chosen); }
    // 図を指しているだけのときの Backspace が、履歴の「戻る」などへ流れないように。
    else used = event.key === "Delete" || event.key === "Backspace";
    if (used) { event.preventDefault(); event.stopPropagation(); }
  };
  const drop = (event: { currentTarget: Element }, title: string, items: MenuItem[]) => {
    const box = event.currentTarget.getBoundingClientRect();
    setMenu(menu?.anchor === event.currentTarget ? null : { x: box.left, y: box.bottom + 2, anchor: event.currentTarget, sections: [{ title, items }] });
  };
  const button = (title: string, icon: typeof Undo2 | ReturnType<typeof iconOf>, run: (event: { currentTarget: Element }) => void, more: { pressed?: boolean; disabled?: boolean; menu?: boolean; text?: string } = {}) => {
    const Icon = icon ?? Plus;
    return <button key={title} type="button" className={more.text ? "mdk-tool mdk-tool-text" : "mdk-tool"} title={title} aria-label={title} aria-pressed={more.pressed} aria-haspopup={more.menu && "menu"} disabled={more.disabled} onMouseDown={(e) => e.preventDefault()} onClick={run}><Icon aria-hidden />{more.text}</button>;
  };
  /** 「足す」の並び。多ければ残りをメニューに入れる。 */
  const addButtons = (list: Add[], run: (item: Add) => void, title: (item: Add) => string) => <>
    {list.slice(0, SHOWN_ADDS).map((item) => button(title(item), iconOf(item.icon), () => run(item), { text: item.icon ? undefined : item.label }))}
    {list.length > SHOWN_ADDS && button("ほかの物を追加", ChevronDown, (e) => drop(e, "追加", list.map((item) => ({ label: item.label, icon: iconOf(item.icon), run: () => run(item) }))), { menu: true })}
  </>;

  const target = pull ? itemAt(pull.now) : null;
  const written = get(sheet, writing);
  const place = written && (placeOf(written)?.middle ?? spot.current ?? { x: view.x + view.width / 2, y: view.y + view.height / 2 });
  const hint = pull ? pull.edge ? "付け替える先を選ぶ（Esc でやめる）" : "つなぐ先を選ぶ。何も無い所なら、新しく作る（Esc でやめる）" : null;
  // 中に物が入っている大きな物を下、線をその上、残りを一番上に置く。逆だと、囲みに隠れて中の物を押せない。
  const placed = useMemo(() => {
    const holders = new Set(sheet?.items.map((item) => item.parent));
    const rank = (item: Item) => holders.has(item.id) ? 0 : item.shape === "line" ? 1 : 2;
    return (sheet?.items ?? []).flatMap((item) => { const at = figure?.places.get((item.marks ?? [item.id])[0]); return at ? [{ item, at, rank: rank(item) }] : []; })
      .sort((a, b) => a.rank - b.rank || (a.rank === 1 ? 0 : areaOf(b.at.boxes[0]) - areaOf(a.at.boxes[0])));
  }, [sheet, figure]);
  const portsOf = (box: Box): Point[] => { const c = centerOf(box); return [{ x: c.x, y: box.y }, { x: box.x + box.width, y: c.y }, { x: c.x, y: box.y + box.height }, { x: box.x, y: c.y }]; };
  const port = 5.5 * scale;
  // 選んだ物の道具に無い「足す」は、設定の並びに出す。
  const ownAdds = chosen?.adds?.filter((item) => !sheet!.adds.some((other) => other.id === item.id)) ?? [];
  const depthOf = (item: Item, seen = 0): number => item.parent && seen < 9 ? depthOf(get(sheet, item.parent) ?? { ...item, parent: undefined }, seen + 1) + 1 : 0;
  const options = (list: Driver[]) => list.map((item) => <option key={item.id} value={item.id}>{item.label}</option>);
  const shown = chosen ? chosen.fields : sheet?.fields ?? [];

  return <div className="mdk-diagram">
    <div className="mdk-diagram-bar" role="toolbar" aria-label="図の編集">
      <select aria-label="図の種類" title="図の種類" value={kind?.id ?? ""} onChange={(e) => choose(e.target.value)}>
        {!kind && <option value="">図の種類…</option>}
        <optgroup label="よく使う図">{options(diagramKinds.slice(0, MAIN))}</optgroup>
        {diagramKinds.length > MAIN && <optgroup label="そのほか">{options(diagramKinds.slice(MAIN))}</optgroup>}
      </select>
      {sheet && <>
        <div className="mdk-tools" role="group" aria-label="追加">
          {addButtons(sheet.adds, (item) => add(item.id, chosen?.adds?.some((other) => other.id === item.id) ? chosen.id : null), (item) => `${item.label}を追加${chosen?.adds?.some((other) => other.id === item.id) ? chosen.shape === "line" ? "（選んだ線の途中）" : "（選んだ物の次）" : ""}`)}
        </div>
        {!!links?.length && (links[0].icon ? <div className="mdk-tools" role="group" aria-label={linkField ? "選んだ線を替える" : "次に引く線"}>
          {links.slice(0, SHOWN_LINKS).map((item) => button(item.label, iconOf(item.icon), () => restyle(item.value), { pressed: item.value === (linkField?.value ?? nowLink) }))}
          {links.length > SHOWN_LINKS && button("ほかの線", ChevronDown, (e) => drop(e, "線", choiceItems(links, linkField?.value ?? nowLink, restyle)), { menu: true, pressed: links.findIndex((item) => item.value === (linkField?.value ?? nowLink)) >= SHOWN_LINKS })}
        </div> : <label className="mdk-diagram-field">次に引く線 <select value={nowLink} onChange={(e) => { setLink(e.target.value); focus(); }}>{links.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>)}
        <div className="mdk-tools" role="group" aria-label="選んだ物">
          {button("文字を編集（F2）", TextCursorInput, () => setWriting(chosen!.id), { disabled: !chosen?.main })}
          {button("線の向きを逆にする", ArrowLeftRight, () => doing(chosen!.id, "reverse"), { disabled: !chosen?.reverse })}
          {button("前へ移す（Alt+↑）", ArrowUp, () => doing(chosen!.id, "up"), { disabled: !chosen?.up })}
          {button("後ろへ移す（Alt+↓）", ArrowDown, () => doing(chosen!.id, "down"), { disabled: !chosen?.down })}
          {button("削除（Del）", Trash2, () => doing(chosen!.id, "remove"), { disabled: !chosen?.remove })}
        </div>
      </>}
      <div className="mdk-tools mdk-diagram-end">
        {output.can && button("図を書き出す（PNG・SVG）", Download, output.open, { disabled: !drawn || error !== null, menu: true })}
        {button("大きく表示", Maximize2, () => { if (drawn) onZoom(drawn.url); }, { disabled: !drawn })}
        {button(open ? "ソースを隠す" : "ソースを下に表示", SquareCode, () => onOpen(!open), { pressed: open })}
      </div>
    </div>
    {sheet && <div className="mdk-diagram-bar mdk-diagram-fields" role="group" aria-label="選んだ物の設定">
      <select aria-label="編集する物" title="編集する物（図の上で押しても選べる）" value={chosen?.id ?? ""} onChange={(e) => { setPick(e.target.value || null); setWriting(null); }}>
        <option value="">図の全体</option>{sheet.items.map((item) => <option key={item.id} value={item.id}>{"\u2003".repeat(depthOf(item))}{item.kind}: {item.label.replace(/\s+/g, " ").slice(0, 40)}</option>)}
      </select>
      {shown.map((field) => <FieldInput key={`${chosen?.id ?? ""}\0${field.id}\0${field.value}`} field={field} onChange={(value) => change(chosen?.id ?? null, field.id, value)} />)}
      {!!ownAdds.length && <div className="mdk-tools">{addButtons(ownAdds, (item) => add(item.id, chosen!.id), (item) => `${item.label}を追加`)}</div>}
      {!chosen && !shown.length && <span className="mdk-diagram-quiet">図の上の物を押すと、ここで設定を変えられます。</span>}
    </div>}
    {replacing && <p className="mdk-diagram-ask" role="alertdialog" aria-label="図の種類を変える">今の図を消して「{replacing.label}」のひな形に替えます。（「元に戻す」で戻せます）
      <button type="button" onClick={() => { setReplacing(null); setPick(null); onChange(replacing.template); focus(); }}>替える</button><button type="button" onClick={() => setReplacing(null)}>やめる</button></p>}
    {refused && <p className="mdk-diagram-note" role="alert">{REFUSED}<button type="button" onClick={() => setRefused(false)}>閉じる</button></p>}
    {output.view}
    {note && <NoteLine note={note} />}
    {error !== null && <p className="mdk-diagram-note" role="status">{code.trim() ? `今のソースは図にできません。${error}` : "図の種類を選ぶと、ひな形が入ります。"}</p>}
    {reading?.code === code && reading.ok && !sheet && error === null && <p className="mdk-diagram-note">この図には、図の上では編集できない書き方があります。{!open && <button type="button" onClick={() => onOpen(true)}>ソースを表示</button>}</p>}
    <div ref={stage} className="mdk-diagram-stage" tabIndex={0} role="group" aria-label="図" onKeyDown={keydown}
      onContextMenu={(event) => { if (event.target instanceof Element && event.target.closest("textarea")) return; event.preventDefault(); event.stopPropagation(); openMenu(event.clientX, event.clientY, undefined); }}
      onPointerDown={(event) => { if (event.target === stage.current) { setPick(null); setPull(null); } }}>
      {drawn ? <DiagramPicture drawn={drawn} stale={error !== null}>
        {changes && sheet && drawn.code === code && <DiagramMarks figure={drawn.figure} sheet={sheet} changed={changes.items} />}
        {sheet && <svg ref={layer} className="mdk-diagram-layer" viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`} data-pulling={pull ? true : undefined}
          onPointerMove={(event) => { if (pull) setPull({ ...pull, now: pointOf(event) }); }}
          onPointerDownCapture={(event) => { if (pull?.sticky && event.button === 0) { event.stopPropagation(); event.preventDefault(); finish(event); } }}
          onPointerDown={(event) => { if (event.target === layer.current && event.button === 0) { setPick(null); focus(); } }}
          onPointerUp={(event) => {
            if (!pull || pull.sticky) return;
            const start = pressed.current!;
            if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) finish(event); else setPull({ ...pull, sticky: true });
          }}
          onPointerCancel={() => setPull(null)}>
          {placed.map(({ item, at }) => {
            const on = chosen?.id === item.id;
            const events = {
              onPointerDown: (event: PointerEvent) => { if (event.button === 0) { event.stopPropagation(); setPick(item.id); focus(); } },
              onDoubleClick: () => { if (item.main) setWriting(item.id); },
              onContextMenu: (event: React.MouseEvent) => { event.preventDefault(); event.stopPropagation(); openMenu(event.clientX, event.clientY, item); },
            };
            if (item.shape === "line" && at.line) return <g key={item.id} className="mdk-diagram-edge" data-item={item.id} data-on={on || undefined}>
              <path d={at.line.d} strokeWidth={14 * scale} {...events} />
              <circle className="mdk-diagram-grip" cx={at.middle.x} cy={at.middle.y} r={9 * scale} {...events} />
            </g>;
            return <g key={item.id} className="mdk-diagram-node" data-item={item.id} data-on={on || undefined} data-target={target === item.id && target !== pull?.from || undefined} onPointerEnter={() => setHover(item.id)} onPointerLeave={() => setHover((old) => old === item.id ? null : old)}>
              {at.boxes.map((box, index) => <rect key={index} x={box.x - (box.width < 8 ? 4 : 0)} y={box.y - (box.height < 8 ? 4 : 0)} width={Math.max(8, box.width)} height={Math.max(8, box.height)} rx={4} {...events} />)}
              {at.areas.map((area, index) => <path key={index} d={area.d} transform={area.transform} {...events} />)}
            </g>;
          })}
          {/* 接続点は、隣の物の下に隠れないように最後に描く。 */}
          {!pull && sheet.connect && placed.filter(({ item }) => item.connects && (hover === item.id || chosen?.id === item.id)).map(({ item, at }) => <g key={item.id} onPointerEnter={() => setHover(item.id)} onPointerLeave={() => setHover((old) => old === item.id ? null : old)}>
            {portsOf(at.boxes[0]).map((point, index) => <circle key={index} className="mdk-diagram-port" cx={point.x} cy={point.y} r={port} onPointerDown={(event) => begin(event, { from: item.id, start: point })}><title>押すか引いて、ほかへつなぐ</title></circle>)}
          </g>)}
          {!pull && chosen?.attach && chosen.from && chosen.to && placed.filter(({ item, at }) => item === chosen && at.line).flatMap(({ at }) => (["from", "to"] as const).map((end) => {
            const here = at.line![end === "from" ? "start" : "end"], other = at.line![end === "from" ? "end" : "start"];
            return <circle key={end} className="mdk-diagram-port" cx={here.x} cy={here.y} r={port} onPointerDown={(event) => begin(event, { from: chosen[end === "from" ? "to" : "from"]!, start: other, edge: { id: chosen.id, end } })}><title>別の物へ付け替える</title></circle>;
          }))}
          {pull && <path className="mdk-diagram-pull" d={`M${pull.start.x} ${pull.start.y}L${pull.now.x} ${pull.now.y}`} strokeWidth={2 * scale} />}
        </svg>}
        {written && place && <Writer key={written.id} label={`${written.kind}の文字`} text={written.fields.find((field) => field.id === written.main)?.value ?? ""} lines={written.fields.find((field) => field.id === written.main)?.type === "lines"}
          left={(place.x - view.x) / view.width * 100} top={(place.y - view.y) / view.height * 100} onDone={(text) => write(written.id, text)} onCancel={() => { setWriting(null); focus(); }} />}
      </DiagramPicture> : error === null && <span className="mdk-mermaid-wait" aria-label="図を描いています" />}
      {hint ? <p className="mdk-diagram-hint" role="status">{hint}</p> : sheet && !sheet.items.length && <p className="mdk-diagram-hint">上の道具か右クリックで追加できます。</p>}
    </div>
    {menu && <ContextMenu menu={menu} onClose={(restore) => { setMenu(null); if (restore) focus(); }} />}
  </div>;
}

/** 設定の 1 つ。文字は打ち終わってから（Enter か、欄を出たとき）書く。1 文字ごとに図を描き直すと、途中の形で断られるため。 */
function FieldInput({ field, onChange }: { field: Field; onChange(value: string): void }) {
  const [value, setValue] = useState(field.value);
  const sent = useRef(field.value);
  const send = (next: string) => { if (next !== sent.current) { sent.current = next; onChange(next); } };
  const keys = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); send(value); }
    else if (event.key === "Escape") { event.preventDefault(); setValue(field.value); }
  };
  if (field.type === "check") return <label className="mdk-diagram-field"><input type="checkbox" checked={!!value} onChange={(e) => { const next = e.target.checked ? "true" : ""; setValue(next); send(next); }} />{field.label}</label>;
  return <label className="mdk-diagram-field">{field.label}
    {field.type === "select" ? <select value={value} onChange={(e) => { setValue(e.target.value); send(e.target.value); }}>{field.choices!.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
      : field.type === "lines" ? <textarea rows={Math.min(4, value.split("\n").length)} value={value} title="Enter で決定、Shift+Enter で改行" onChange={(e) => setValue(e.target.value)} onBlur={() => send(value)} onKeyDown={keys} />
        : <input type={field.type} min={field.min} max={field.max} step={field.step ?? (field.type === "number" ? "any" : undefined)} value={value} onChange={(e) => setValue(e.target.value)} onBlur={() => send(value)} onKeyDown={keys} />}
  </label>;
}

/** 図の上でそのまま文字を打つ欄。 */
function Writer({ label, text, lines: many, left, top, onDone, onCancel }: { label: string; text: string; lines: boolean; left: number; top: number; onDone(text: string): void; onCancel(): void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(text);
  const closed = useRef(false);
  const close = (run: () => void) => { if (!closed.current) { closed.current = true; run(); } };
  useEffect(() => { field.current!.focus({ preventScroll: true }); field.current!.select(); }, []);
  const lines = value.split("\n");
  // 全角は半角の約 2 倍の幅を取る。
  const width = Math.max(8, ...lines.map((line) => [...line].reduce((sum, char) => sum + (char > "\u02ff" ? 2 : 1), 0))) + 3;
  return <textarea ref={field} className="mdk-diagram-writer" aria-label={label} title={many ? "Enter で決定、Shift+Enter で改行、Esc でやめる" : "Enter で決定、Esc でやめる"} rows={lines.length} style={{ left: `${left}%`, top: `${top}%`, width: `${width}ch` }} value={value} onChange={(e) => setValue(e.target.value)}
    onBlur={() => close(() => onDone(value))}
    onKeyDown={(event) => {
      event.stopPropagation();
      // 変換の確定の Enter では閉じない。
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter" && !(many && event.shiftKey)) { event.preventDefault(); close(() => onDone(value)); }
      else if (event.key === "Escape") { event.preventDefault(); close(onCancel); }
    }} />;
}
