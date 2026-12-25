import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { Connections } from "./Connections.tsx";
import { connectionsOf } from "./diagramInteraction.ts";
import { Download, Maximize2, SquareCode } from "lucide-react";
import { ContextMenu, type MenuState } from "./ContextMenu.tsx";
import { measureFigure, type Figure } from "./diagramFigure.ts";
import { exportDiagram, type SaveFile } from "./diagramExport.ts";
import { DiagramMarks, NoteLine, useDiagramChanges } from "./DiagramMarks.tsx";
import { drawWithNotes, type Measure } from "../core/diagrams/noteDraw.ts";
import { mermaidConfig, type MermaidStyle } from "../core/diagrams/mermaidStyle.ts";
import { styleEdgeLabels } from "../core/diagrams/edgeLabels.ts";
import { readDiagramPrefs, useDiagramPrefs } from "./diagramPrefs.ts";
import { loadMermaid, useSheet } from "./diagramSheet.ts";

let blocked: boolean | null = null;

/**
 * 画面でインラインのスクリプトが止められているか（CSP の `script-src` に `'unsafe-inline'` が無いか）。害の無い確認を 1 度だけする:
 * `onclick` 属性を付けた要素を押して、動かないことを見る。止められていれば、CSP の違反が 1 行だけコンソールに出る。
 * CSP はヘッダで付くので、画面の中から設定を読む方法が無い。
 */
export function inlineScriptsBlocked(): boolean {
  if (blocked !== null) return blocked;
  const flag = "__mdkitCspProbe";
  const slot = window as unknown as Record<string, unknown>;
  const probe = document.createElement("button");
  probe.type = "button";
  probe.hidden = true;
  probe.setAttribute("onclick", `window.${flag}=1`);
  document.body.appendChild(probe);
  try {
    probe.click();
  } finally {
    probe.remove();
  }
  blocked = slot[flag] !== 1;
  delete slot[flag];
  return blocked;
}

// 図は 1 つずつ順に描く（図の多い文書を開いたときに、画面を長く止めないため）。
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => {});
  return next;
}

let seq = 0;

/** `<img>` で出すために、大きさを属性で持たせる（Mermaid の SVG は `width="100%"` と style の max-width で大きさを決めている）。 */
function fitSvg(svg: string, style: MermaidStyle): { svg: string; width: number; height: number } {
  // DOMParser の文書はスクリプトを動かさない（画面とは別の、表示されない文書）。
  const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  if (root.nodeName !== "svg") throw new Error("図を SVG として読めません");
  const box = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  if (style.stroke !== 2) {
    for (const element of root.querySelectorAll("[stroke-width]")) {
      const value = element.getAttribute("stroke-width")!;
      if (!/^\d*\.?\d+(px)?$/.test(value)) continue;
      element.setAttribute("stroke-width", String(parseFloat(value) * style.stroke / 2));
    }
  }
  const good = box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0;
  const [width, height] = good ? [Math.ceil(box[2]), Math.ceil(box[3])] : [300, 150];
  if (good) { root.setAttribute("width", String(width)); root.setAttribute("height", String(height)); }
  root.style.removeProperty("max-width");
  return { svg: new XMLSerializer().serializeToString(root), width, height };
}

let pen: CanvasRenderingContext2D | null = null;
/** 図と同じ書体で測った文字の幅。 */
const measureText: Measure = (text, size) => {
  pen ??= document.createElement("canvas").getContext("2d")!;
  pen.font = `${size}px Arimo, Arial, "Liberation Sans", Helvetica, sans-serif`;
  return pen.measureText(text).width;
};

/** 図を、それだけで開ける 1 つの SVG にする。 */
export const drawSvg = (code: string, dark: boolean, style = readDiagramPrefs()): Promise<{ svg: string; width: number; height: number }> => enqueue(async () => {
  const mermaid = await loadMermaid();
  const id = `mdkit-mermaid-${++seq}`;
  const svg = await drawWithNotes(mermaid, id, code, dark, measureText, style) ??
    (await mermaid.render(id, code, { config: mermaidConfig(dark, style) })).svg;
  return fitSvg(styleEdgeLabels(svg, style), style);
});

const isDark = () => document.documentElement.classList.contains("dark");
function watchDark(run: () => void): () => void {
  const observer = new MutationObserver(run);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

export interface Drawn { code: string; dark: boolean; url: string; figure: Figure }
export interface ZoomTarget { drawn: Drawn; focus?: { x: number; y: number } }

/**
 * ソースを図にする。描き直す間と、書きかけで図にならない間は、前の図を返し続ける（打つたびに消えて下の本文が動かないように）。
 */
export function useDiagram(code: string, allowed: boolean): { drawn: Drawn | null; error: string | null } {
  // テーマを替えたら図も描き直す。直接編集の中の図は別の React の根なので、上から渡さず自分で見る。
  const dark = useSyncExternalStore(watchDark, isDark, () => false);
  const style = useDiagramPrefs();
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [error, setError] = useState<{ code: string; text: string } | null>(null);
  useEffect(() => {
    if (!allowed) return;
    let active = true;
    // 続けて打っている途中の物まで描かない。
    const timer = setTimeout(() => {
      drawSvg(code, dark, style).then(
        ({ svg }) => {
          if (!active) return;
          setDrawn({ code, dark, url: URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })), figure: measureFigure(svg) });
          setError(null);
        },
        // `message` は何行にもなるので、あれば短い方を出す。
        (e) => active && setError({ code, text: e?.shortMessage ? `${e.line ? `${e.line} 行目: ` : ""}${e.shortMessage}` : e instanceof Error ? e.message : String(e) }),
      );
    }, drawn ? 120 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [allowed, code, dark, style]);
  useEffect(() => () => { if (drawn) URL.revokeObjectURL(drawn.url); }, [drawn]);
  return { drawn, error: error?.code === code ? error.text : null };
}

/** 図の絵と、それにぴったり重ねる層。`viewBox` を揃えるので、縮めて出しても位置が合う。 */
export function DiagramPicture({ drawn, stale, children, style }: { drawn: Drawn; stale?: boolean; children?: ReactNode; style?: CSSProperties }) {
  const reading = useSheet(drawn.code);
  const connections = useMemo(() => connectionsOf(reading?.code === drawn.code ? reading.sheet?.items ?? [] : [], drawn.figure), [reading, drawn]);
  const [hover, setHover] = useState<string | null>(null);
  const { width, height } = drawn.figure.view;
  return <span className="mdk-mermaid-picture" data-stale={stale || undefined}
    style={{ aspectRatio: `${width} / ${height}`, width: `min(100%, ${width * 3}px, max(${width}px, ${80 * width / height}vh))`, ...style }}
    onPointerOver={(event) => {
      if (event.pointerType !== "touch" && event.target instanceof Element) setHover(event.target.closest("[data-item]")?.getAttribute("data-item") ?? null);
    }}
    onPointerLeave={() => setHover(null)}>
    <img src={drawn.url} alt="Mermaid の図" draggable={false} />
    {!stale && connections.length > 0 && <Connections view={drawn.figure.view} connections={connections} hover={hover} />}
    {children}
  </span>;
}

/** 「書き出す」のメニュー。 */
export function useExport(code: string, save: SaveFile | null | undefined) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [failed, setFailed] = useState(false);
  const run = (type: "svg" | "png") => { setFailed(false); exportDiagram(code, type, save ?? undefined).catch(() => setFailed(true)); };
  const items = [
    { label: "PNG 画像で保存", title: "資料に貼る画像。背景は白", run: () => run("png") },
    { label: "SVG で保存", title: "拡大しても粗くならない図。背景は透明", run: () => run("svg") },
  ];
  return {
    can: save !== null, items,
    open: (event: { currentTarget: Element }) => { const box = event.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: box.left, y: box.bottom + 2, anchor: event.currentTarget, sections: [{ title: "図を書き出す", showTitle: true, items }] }); },
    view: <>{failed && <p className="mdk-diagram-note" role="alert">図を書き出せませんでした。</p>}{menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}</>,
  };
}

interface BlockProps {
  code: string;
  onZoom: (target: ZoomTarget) => void;
  allowed: boolean;
  /** 前のソース。新しく足した図なら空。変更を見せないなら null。 */
  before?: string | null;
  /** 隣にソースが出ている画面では、下に出す入口を付けない。 */
  hasSource?: boolean;
  /** 図の保存のしかた。null なら、保存できない殻なので入口を出さない。 */
  save?: SaveFile | null;
}
export function MermaidBlock({ code, onZoom, allowed, before = null, hasSource = false, save }: BlockProps) {
  const { drawn, error } = useDiagram(code, allowed);
  const [open, setOpen] = useState(false);
  const now = useSheet(allowed && before !== null ? code : null);
  const { note, changes } = useDiagramChanges(before, code, now);
  const output = useExport(code, save);
  const source = <pre className="mdk-mermaid-source"><code>{code}</code></pre>;
  const mark = note && <NoteLine note={note} />;
  if (!allowed) return <div className="mdk-mermaid">{mark}<p className="mdk-mermaid-note">図は、画面のスクリプトを止める設定（CSP）が効いている所でだけ描きます。この画面ではコードのまま出します。</p>{source}</div>;
  if (error !== null) return <div className="mdk-mermaid">{mark}<p className="mdk-mermaid-note">図にできません: {error}</p>{!hasSource && source}</div>;
  if (!drawn) return <div className="mdk-mermaid mdk-mermaid-wait" aria-label="図を描いています" />;
  return <div className="mdk-mermaid">
    {mark}
    <div className="mdk-mermaid-corner">
      {!hasSource && <button type="button" aria-pressed={open} title={open ? "ソースを隠す" : "ソースを下に表示"} aria-label="ソース" onClick={() => setOpen(!open)}><SquareCode aria-hidden /></button>}
      {output.can && <button type="button" title="PNG・SVG で保存" aria-label="図を書き出す" aria-haspopup="menu" onClick={output.open}><Download aria-hidden /></button>}
      <button type="button" title="大きく表示" aria-label="大きく表示" onClick={() => onZoom({ drawn })}><Maximize2 aria-hidden /></button>
    </div>
    <button type="button" className="mdk-mermaid-figure" title="クリックで拡大" onClick={(event) => {
      const box = event.currentTarget.querySelector("img")?.getBoundingClientRect();
      onZoom({ drawn, focus: event.detail && box?.width && box.height
        ? { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height } : undefined });
    }}>
      <DiagramPicture drawn={drawn}>{changes && now?.sheet && drawn.code === code && <DiagramMarks figure={drawn.figure} sheet={now.sheet} changed={changes.items} />}</DiagramPicture>
    </button>
    {output.view}
    {open && !hasSource && source}
  </div>;
}
