import "./markdown.css";
import { Component, createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ErrorInfo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Markdown, { defaultUrlTransform, type Components, type ExtraProps, type Options, type UrlTransform } from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import rehypeSlug from "rehype-slug";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import type { Root } from "hast";
import { X } from "lucide-react";
import type { MdHost } from "../host.ts";
import { destinationOf, followLink } from "./links.ts";
import { SafeImage } from "./SafeImage.tsx";
import { rehypeSourceLines } from "./sourceLines.ts";
import { rehypeComments } from "./comments.ts";
import { rehypeChanges } from "./viewChanges.ts";
import { remarkCjkJoin, remarkDropFrontmatter } from "../core/cjk.ts";
import { DiagramPicture, MermaidBlock, type ZoomTarget } from "./mermaid.tsx";
import { panOffset, zoomScale } from "./diagramInteraction.ts";
import { sanitizeSchema } from "./schema.ts";
import { FiltersContext, MdCell, MdHead, MdRow, MdTable, rehypeTables } from "./viewTables.tsx";
import { TableFilters } from "../core/tableFilter.ts";
import { usePinchZoom } from "./usePinchZoom.ts";

interface MdContextValue {
  host: MdHost;
  external: boolean;
  hasSource: boolean;
  showExternal(): void;
  follow(href: string): void;
  zoom(target: ZoomTarget): void;
}
const MdContext = createContext<MdContextValue | null>(null);
function useMd(): MdContextValue {
  const value = useContext(MdContext);
  if (!value) throw new Error("md の文脈がありません");
  return value;
}
function MdLink({ node: _node, href, title, children, ...rest }: ComponentProps<"a"> & ExtraProps) {
  const { follow } = useMd();
  // 安全でない URL（`javascript:` など）は、消毒と urlTransform が空にしている。
  if (!href) {
    return (
      <span className="mdk-dead-link" title="開けないリンク（安全でない URL を外しました）">
        {children}
      </span>
    );
  }
  const dest = destinationOf(href);
  return (
    <a
      {...rest}
      role="link"
      data-mdk-href={href}
      tabIndex={0}
      title={title ? `${title}\n${dest}` : dest}
      onClick={(e) => {
        e.preventDefault();
        follow(href);
      }}
      // ホイールクリックでも開く。押した時点で止めないと、自動スクロールが始まる。
      onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
      onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); follow(href); } }}
      onKeyDown={(e) => {
        // 殻のキー（Enter で選んだ項目を開く）より先に取る。
        if (e.key === "Enter") {
          e.preventDefault();
          follow(href);
        }
      }}
    >
      {children}
    </a>
  );
}

function MdImage({ node: _node, ...props }: ComponentProps<"img"> & ExtraProps) {
  const { host, external, showExternal } = useMd();
  return <SafeImage {...props} host={host} external={external} showExternal={showExternal} />;
}

// タスクリストの印は表示だけ（押せない。消毒が `disabled` を必須にしている）。readOnly は React の「onChange が無い」警告よけ。
function MdInput({ node: _node, ...props }: ComponentProps<"input"> & ExtraProps) {
  return <input {...props} readOnly />;
}

/** ```mermaid のコードブロックの中身（消毒を通った構文木から読む）。それ以外のコードブロックは null。 */
function mermaidSource(node: ExtraProps["node"]): string | null {
  const code = node?.children[0];
  if (!code || code.type !== "element" || code.tagName !== "code") return null;
  const classes = code.properties.className;
  if (!Array.isArray(classes) || !classes.includes("language-mermaid")) return null;
  return code.children.map((child) => (child.type === "text" ? child.value : "")).join("");
}

function MdPre({ node, ...props }: ComponentProps<"pre"> & ExtraProps) {
  const { zoom, host, hasSource } = useMd();
  const diagram = mermaidSource(node);
  if (diagram !== null) return <div data-line={node?.position?.start.line}><MermaidBlock code={diagram} onZoom={zoom} allowed={host.diagrams} save={host.saveFile} hasSource={hasSource} before={typeof node?.properties.dataMdkBefore === "string" ? node.properties.dataMdkBefore : null} /></div>;
  return <pre {...props} />;
}

const COMPONENTS: Components = { a: MdLink, img: MdImage, table: MdTable, tr: MdRow, th: MdHead, td: MdCell, input: MdInput, pre: MdPre };

/** 図を大きく出す（本文の上に重ねる。スマホの窓の外へは出さない: 画面全体に重ねると Android の下のボタンに掛かる）。 */
export function ZoomView({ target, onClose }: { target: ZoomTarget; onClose: () => void }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [parent, setParent] = useState<Element | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const focus = useRef(target.focus ?? { x: .5, y: .5 });
  const pinch = usePinchZoom(target.drawn.url);
  const { width, height } = target.drawn.figure.view;
  const touch = matchMedia("(pointer: coarse)").matches;
  const scale = touch ? Math.min(3, size.width / width, size.height / height) : zoomScale(width, size.width);
  // 本文がスクロールしていても、閉じるボタンと図は窓の中に置く。
  useLayoutEffect(() => {
    setParent(anchor.current?.closest(".mdk-workspace") ?? anchor.current?.parentElement ?? null);
  }, []);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const previous = document.activeElement;
    element.focus({ preventScroll: true });
    const resize = () => setSize({ width: Math.max(1, element.clientWidth - 24), height: Math.max(1, element.clientHeight - 24) });
    const observer = new ResizeObserver(resize);
    resize(); observer.observe(element);
    return () => { observer.disconnect(); if (previous instanceof HTMLElement) previous.focus({ preventScroll: true }); };
  }, [parent]);
  const pan = (element: HTMLElement) => {
    element.scrollLeft = panOffset(element.scrollWidth, element.clientWidth, focus.current.x);
    element.scrollTop = panOffset(element.scrollHeight, element.clientHeight, focus.current.y);
  };
  useLayoutEffect(() => { if (viewport.current) pan(viewport.current); }, [size, parent]);
  useEffect(() => {
    // capture: 広げた md の画面の Esc より先に取り、図だけを閉じる。
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  if (!parent) return <span hidden ref={anchor} />;
  return createPortal(
    <div role="dialog" aria-label="図を大きく表示" className="mdk-zoom">
      <div className="mdk-zoom-bar">
        <span>{touch ? "ピンチで拡大・縮小" : "マウス移動で表示位置を変更　クリックで戻る"}</span>
        <button type="button" className="mdk-zoom-close" onClick={onClose}>
          <X />
          閉じる
        </button>
      </div>
      <div className="mdk-zoom-scroll" tabIndex={-1} ref={viewport} {...pinch.handlers}
        onClick={onClose}
        onPointerMove={(event) => {
          pinch.handlers.onPointerMove(event);
          if (event.pointerType !== "mouse" || event.buttons) return;
          const el = event.currentTarget, box = el.getBoundingClientRect();
          focus.current = { x: (event.clientX - box.left - 12) / (box.width - 24), y: (event.clientY - box.top - 12) / (box.height - 24) };
          pan(el);
        }}>
        <div className="mdk-zoom-canvas">
          <DiagramPicture drawn={target.drawn} style={{ width: width * scale, maxWidth: "none",
            transform: pinch.zoomed ? `translate(${pinch.zoom.x}px, ${pinch.zoom.y}px) scale(${Math.min(pinch.zoom.scale, 3 / scale)})` : undefined }} />
        </div>
      </div>
    </div>, parent
  );
}

// 画像だけ `data:image/…` を通す（`<img>` の中ではスクリプトが動かない）。ほかは react-markdown の既定（http / https /
// mailto などと相対だけを残し、`javascript:` などを空にする）。
const urlTransform: UrlTransform = (url, key) => (key === "src" && /^data:image\//i.test(url) ? url : defaultUrlTransform(url));

const REMARK: Options["remarkPlugins"] = [
  // `~` 1 つの打ち消し線は切る: 日本語の文書は「10~20」のように範囲に半角の `~` を書くことが多く、2 つあると間が消える。
  [remarkGfm, { singleTilde: false }],
  [remarkFrontmatter, ["yaml", "toml"]],
  remarkDropFrontmatter,
  remarkCjkJoin,
];

// 順序に意味がある: 生の HTML を構文木に直す → 見出しに ID を付ける → 消毒（ID に `user-content-` が付き、画面の変数を
// 上書きする「DOM clobbering」を防ぐ）。
const REHYPE: Options["rehypePlugins"] = [rehypeRaw, rehypeSlug, [rehypeSanitize, sanitizeSchema], rehypeTables, rehypeComments, rehypeSourceLines];

const TO_HAST: Options["remarkRehypeOptions"] = {
  // 脚注の ID の接頭辞は消毒が付ける（ここでも付けると `user-content-` が 2 重になる）。
  clobberPrefix: "",
  footnoteLabel: "脚注",
  footnoteBackLabel: (index: number) => `本文の参照 ${index + 1} へ戻る`,
};

/** 前の本文も、画面に出す物と同じ手順（消毒を含む）で木にする。Markdown は React の状態を持たない関数なので、描かずに呼べる。 */
function treeOf(text: string): Root {
  let found: Root = { type: "root", children: [] };
  Markdown({ children: text, remarkPlugins: REMARK, rehypePlugins: [...REHYPE!, () => (tree: Root) => { found = structuredClone(tree); }], remarkRehypeOptions: TO_HAST });
  return found;
}

/** 文字が同じなら描き直さない（構文木を作るのは重い。外の画像の切り替えなどは部品が文脈から読む）。 */
const RenderedMarkdown = memo(function RenderedMarkdown({ text, before }: { text: string; before: string | null }) {
  const old = useMemo(() => before === null ? null : treeOf(before), [before]);
  const rehype = useMemo<Options["rehypePlugins"]>(() => old ? [...REHYPE!, [rehypeChanges, old]] : REHYPE, [old]);
  return (
    <Markdown remarkPlugins={REMARK} rehypePlugins={rehype} remarkRehypeOptions={TO_HAST} components={COMPONENTS} urlTransform={urlTransform}>
      {text}
    </Markdown>
  );
});

/** 整形で落ちても、殻の画面ごと落とさない（素のテキストへ戻す）。 */
class RenderGuard extends Component<{ fallback: (error: string) => ReactNode; children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    // 中身（md の文字）は書かない。
    console.warn("md の整形に失敗しました", error instanceof Error ? error.name : typeof error, info.componentStack?.split("\n").length);
  }
  render() {
    return this.state.error !== null ? this.props.fallback(this.state.error) : this.props.children;
  }
}


/** 本文の外への操作は MdHost に渡す。見出しのスクロール枠は呼ぶ側が指定する。 */
export function MarkdownView({ text, before = null, host, onHash, hasSource = false, filters }: { /** 表の絞り込み。省くと、この部品の中だけで覚える。 */ filters?: TableFilters; text: string; /** 隣にソースが出ているので、図の下にはソースを出さない。 */ hasSource?: boolean; /** これと比べた変更を重ねて見せる。 */ before?: string | null; host: MdHost; onHash: (hash: string) => boolean }) {
  const [external, setExternal] = useState(false);
  const [zoomed, setZoomed] = useState<ZoomTarget | null>(null);
  const closeZoom = useCallback(() => setZoomed(null), []);
  const follow = useCallback((href: string) => {
    followLink(href, host, onHash);
  }, [host, onHash]);
  const context = useMemo<MdContextValue>(() => ({ host, external, hasSource, showExternal: () => setExternal(true), follow, zoom: setZoomed }), [host, external, hasSource, follow]);
  const [own] = useState(() => new TableFilters());
  return <FiltersContext.Provider value={filters ?? own}><MdContext.Provider value={context}>
    {zoomed !== null && <ZoomView target={zoomed} onClose={closeZoom} />}
    <RenderGuard key={`${before === null}${text}`} fallback={(error) => <><p className="mdk-note">整形できませんでした（{error}）。素のテキストで出します。</p><pre className="mdk-source">{text}</pre></>}>
      <RenderedMarkdown text={text} before={before} />
    </RenderGuard>
  </MdContext.Provider></FiltersContext.Provider>;
}

