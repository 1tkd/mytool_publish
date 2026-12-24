import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type Ref } from "react";
import { X } from "lucide-react";
import { addReply, authorName, formatTalk, isMine, parseTalk, showsSpeaker, speakerLabel, talkText, timeStamp, type Turn } from "../core/comments.ts";
import type { CommentMode } from "./comments.ts";
import { prefRanges, stepPref, usePref, useTextPref } from "./prefs.ts";

export interface CommentLayerHandle {
  open(mark: Element, reply?: boolean): void;
  /** 今いるコメントに、自分の発言の欄を足す。 */
  reply(): void;
}
interface Props {
  mode: CommentMode;
  onEdit?(mark: Element, text: string): void;
  onRemove?(mark: Element): void;
  /** コメントに入った・出た。帯の道具の出し入れに使う。 */
  onActive?(active: boolean): void;
  /** 入力を終えて本文へ戻る。 */
  onLeave?(): void;
  ref?: Ref<CommentLayerHandle>;
}
interface Item { id: number; mark: HTMLElement; text: string }

// 並びの番号で見分けると、前にコメントが増えたとき、書いている途中の欄が別の物になる。
const ids = new WeakMap<Element, number>();
let nextId = 0;
const idOf = (mark: Element) => { if (!ids.has(mark)) ids.set(mark, ++nextId); return ids.get(mark)!; };

/** 吹き出しの列を取った残りがこれより狭いと、本文が読めない。 */
const MIN_TEXT = 290;

type Replies = Map<number, () => void>;

function Card({ item, me, props, setActive, replies, place }: { item: Item; me: string; props: Props; setActive(id: number | null): void; replies: Replies; place(): void }) {
  const card = useRef<HTMLDivElement>(null);
  // 空のコメントは、書き始める前の自分の発言として見せる。
  const read = (text: string): Turn[] => { const said = parseTalk(text); return said.length ? said : addReply([], me); };
  const [turns, setTurns] = useState(() => read(item.text));
  const focused = useRef(false);
  const toLast = useRef(false);
  // 書いている間は外の値で上書きしない（変換中の文字と末尾の空白を守る）。
  useEffect(() => { if (!focused.current) setTurns(read(item.text)); }, [item.text, me]);
  const editable = !!props.onEdit;
  const reply = () => { toLast.current = true; setTurns((old) => addReply(old, me)); };
  useLayoutEffect(() => { if (!editable) return; replies.set(item.id, reply); return () => { replies.delete(item.id); }; }, [item.id, editable, me]);
  useLayoutEffect(() => {
    place();
    if (!toLast.current) return;
    toLast.current = false;
    const field = [...card.current!.querySelectorAll("textarea")].at(-1);
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "nearest" });
  }, [turns]);
  const focus = () => { focused.current = true; setActive(item.id); };
  const blur = (event: FocusEvent<HTMLElement>) => {
    if (!document.hasFocus()) return; // 別の窓へ移っただけ
    if (event.relatedTarget instanceof Node && card.current?.contains(event.relatedTarget)) return;
    focused.current = false; setActive(null);
    if (!editable) return;
    const text = formatTalk(turns);
    if (text) setTurns(read(text)); else props.onRemove?.(item.mark);
  };
  const write = (index: number, text: string) => {
    const next = turns.map((turn, i) => i === index ? { ...turn, text, time: turn.name !== null && !turn.time && !turn.text ? timeStamp() : turn.time } : turn);
    setTurns(next); props.onEdit!(item.mark, formatTalk(next));
  };
  const keydown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || !editable) return;
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); (event.target as HTMLElement).blur(); props.onLeave?.(); }
    // 帯のボタンへキーで移るとコメントから離れてしまうので、キーだけの入口も要る。
    else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.stopPropagation(); reply(); }
  };
  return <div ref={card} className="mdk-comment-card" data-id={item.id} onFocus={focus} onBlur={blur} onKeyDown={keydown}>
    <div className="mdk-comment-turns">{turns.map((turn, index) => {
      const name = speakerLabel(turn, me);
      return <div key={index} className="mdk-comment-turn">
        {showsSpeaker(turn, index, me) && <div className="mdk-comment-who">{name}</div>}
        {/* 相手の言葉は読むだけ。続きを書くつもりで、相手の発言の中に書き足さないように。 */}
        {editable && isMine(turn, me) ? <textarea rows={1} aria-label={`コメント（${name}）`} placeholder={index ? "返信を入力" : "コメントを入力"} value={turn.text} onChange={(event) => write(index, event.target.value)} />
          : <div className="mdk-comment-text" tabIndex={0} role="note" aria-label={`コメント（${name}）: ${turn.text}`}>{turn.text || "（空のコメント）"}</div>}
        {turn.time && <div className="mdk-comment-time">{turn.time}</div>}
      </div>;
    })}</div>
    {editable && <button type="button" title="コメントを削除" aria-label="コメントを削除" onMouseDown={(event) => event.preventDefault()} onClick={() => { setActive(null); props.onRemove?.(item.mark); }}><X aria-hidden /></button>}
  </div>;
}

/** 本文のコメントの印を拾い、吹き出しを並べる。表示と直接編集で同じ物を使う。スクロールする欄の直下に置く。 */
export function CommentLayer(props: Props) {
  const root = useRef<HTMLDivElement>(null);
  const line = useRef<SVGPathElement>(null);
  const arrow = useId();
  const [items, setItems] = useState<Item[]>([]);
  const [active, setActive] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [narrow, setNarrow] = useState(false);
  const [width, setWidth] = usePref("commentWidth");
  const me = authorName(useTextPref("author"));
  const wanted = useRef<number | null>(null);
  const wantsReply = useRef(false);
  const replies = useRef<Replies>(new Map()).current;
  const mode = props.mode === "balloon" && narrow ? "inline" : props.mode;
  const pointed = active ?? (mode === "balloon" ? hover : null);

  const scan = useCallback(() => {
    const box = root.current?.parentElement;
    if (!box) return;
    const found = [...box.querySelectorAll<HTMLElement>(".mdk-comment")].map((mark) => ({ id: idOf(mark), mark, text: mark.dataset.mdkComment ?? "" }));
    setItems((old) => old.length === found.length && old.every((item, i) => item.id === found[i].id && item.text === found[i].text) ? old : found);
  }, []);

  const place = useRef<() => void>(() => {});
  place.current = () => {
    const layer = root.current;
    const box = layer?.parentElement;
    if (!layer || !box) return;
    setNarrow(box.clientWidth - width < MIN_TEXT);
    const origin = box.getBoundingClientRect();
    const at = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left - origin.left + box.scrollLeft, right: rect.right - origin.left + box.scrollLeft, top: rect.top - origin.top + box.scrollTop, bottom: rect.bottom - origin.top + box.scrollTop };
    };
    let free = 8;
    let path = "";
    for (const item of items) {
      const card = layer.querySelector<HTMLElement>(`[data-id="${item.id}"]`);
      if (!card) continue;
      const mark = at(item.mark);
      if (mode === "balloon") {
        const top = Math.max(free, mark.top - 4);
        card.style.top = `${top}px`; card.style.left = "";
        free = top + card.offsetHeight + 8;
        if (item.id === pointed) {
          // 行の真ん中を通すと後ろの文字に重なる。行の下の隙間を通し、印を下から指す。
          const from = { x: card.offsetLeft, y: top + 16 }, x = (mark.left + mark.right) / 2, y = mark.bottom + 6;
          const turn = Math.min(x + 14, from.x), bend = (from.x - turn) / 2;
          path = `M${from.x} ${from.y}C${from.x - bend} ${from.y} ${turn + bend} ${y} ${turn} ${y}Q${x} ${y} ${x} ${mark.bottom - 3}`;
        }
      } else {
        card.style.top = `${mark.bottom + 6}px`;
        card.style.left = `${Math.max(8, Math.min(mark.left, box.clientWidth - card.offsetWidth - 8))}px`;
      }
    }
    line.current?.setAttribute("d", path);
    // 幅のつまみを、本文を下まで送ったときも掴めるように中身の終わりまで伸ばす。
    const ends = [...box.children].filter((child) => child !== layer).map((child) => at(child).bottom);
    layer.style.height = `${Math.floor(Math.max(box.clientHeight, free, ...ends))}px`;
  };

  const open = useCallback((mark: Element, reply = false) => { scan(); wantsReply.current = reply; wanted.current = idOf(mark); setActive(wanted.current); }, [scan]);
  useImperativeHandle(props.ref, () => ({ open, reply: () => { if (active !== null) replies.get(active)?.(); } }), [open, active]);
  useEffect(() => { props.onActive?.(active !== null); }, [active !== null]);

  useEffect(() => {
    const layer = root.current!;
    const box = layer.parentElement!;
    let frame = 0;
    const later = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; place.current(); }); };
    const changes = new MutationObserver((records) => {
      if (records.every((record) => layer.contains(record.target))) return;
      scan(); later();
    });
    changes.observe(box, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["data-mdk-comment"] });
    const sizes = new ResizeObserver(later);
    sizes.observe(box);
    for (const child of box.children) if (child !== layer) sizes.observe(child);
    // 横に動く表の中の印にも付いていく。scroll は泡立たないので capture で受ける。
    box.addEventListener("scroll", later, true);
    layer.addEventListener("input", later);
    const click = (event: MouseEvent) => {
      const mark = event.target instanceof Element ? event.target.closest(".mdk-comment") : null;
      if (mark && event.button === 0) open(mark);
    };
    box.addEventListener("click", click);
    scan();
    return () => { cancelAnimationFrame(frame); changes.disconnect(); sizes.disconnect(); box.removeEventListener("scroll", later, true); layer.removeEventListener("input", later); box.removeEventListener("click", click); };
  }, [scan, open]);

  useLayoutEffect(() => {
    const layer = root.current!;
    const box = layer.parentElement!;
    box.dataset.comments = mode;
    box.style.setProperty("--mdk-comment-width", `${width}px`);
    box.classList.toggle("mdk-has-balloons", mode === "balloon" && items.length > 0);
    for (const item of items) {
      item.mark.classList.toggle("mdk-comment-active", item.id === pointed);
      item.mark.dataset.mdkTalk = talkText(item.text, me);
    }
    place.current();
    const id = wanted.current;
    const field = id !== null ? [...layer.querySelectorAll<HTMLElement>(`[data-id="${id}"] :is(textarea, .mdk-comment-text)`)].at(-1) : null;
    if (!field) return;
    wanted.current = null;
    field.focus({ preventScroll: true });
    if (field instanceof HTMLTextAreaElement) field.setSelectionRange(field.value.length, field.value.length);
    field.scrollIntoView({ block: "nearest" });
    if (wantsReply.current) { wantsReply.current = false; replies.get(id!)?.(); }
  });

  const shown = mode === "balloon" ? items : mode === "inline" ? items.filter((item) => item.id === active) : [];
  return <div ref={root} className="mdk-comments" role="group" aria-label="コメント"
    onPointerOver={(event) => setHover(Number((event.target as Element).closest<HTMLElement>("[data-id]")?.dataset.id) || null)} onPointerLeave={() => setHover(null)}>
    <svg aria-hidden><defs><marker id={arrow} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 8 4 0 8z" fill="context-stroke" /></marker></defs>
      <path ref={line} markerEnd={`url(#${arrow})`} /></svg>
    {mode === "balloon" && items.length > 0 && <div className="mdk-comment-resize" role="separator" aria-label="コメントの欄の幅" aria-orientation="vertical" title="ドラッグで幅を変える。ダブルクリックで標準に戻す"
      aria-valuemin={prefRanges.commentWidth.min} aria-valuemax={prefRanges.commentWidth.max} aria-valuenow={width} tabIndex={0}
      onDoubleClick={() => stepPref("commentWidth", 0)}
      onKeyDown={(event) => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); stepPref("commentWidth", event.key === "ArrowLeft" ? 1 : -1); } }}
      onPointerDown={(event) => { if (event.button === 0) { event.currentTarget.setPointerCapture(event.pointerId); event.preventDefault(); } }}
      onPointerMove={(event) => {
        const box = root.current?.parentElement;
        if (!box || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        setWidth(Math.min(box.getBoundingClientRect().left + box.clientWidth - event.clientX, box.clientWidth - MIN_TEXT));
      }}
      onPointerUp={(event) => event.currentTarget.releasePointerCapture(event.pointerId)} />}
    {shown.map((item) => <Card key={item.id} item={item} me={me} props={props} setActive={setActive} replies={replies} place={() => place.current()} />)}
  </div>;
}
