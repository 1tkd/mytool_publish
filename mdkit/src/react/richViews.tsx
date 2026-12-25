import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { EditorProps, EditorView, NodeView } from "@milkdown/kit/prose/view";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { MdHost } from "../host.ts";
import { SafeImage } from "./SafeImage.tsx";
import { destinationOf, followLink } from "./links.ts";
import { MermaidBlock, type ZoomTarget } from "./mermaid.tsx";
import { DiagramEditor } from "./DiagramEditor.tsx";
import { isDiagram, SOURCE_OPEN } from "./diagramCaret.ts";
import { closeHistory, redo, undo } from "@milkdown/kit/prose/history";
import { commentText } from "../core/comments.ts";

/** 吹き出しの部品は DOM の印しか知らない。文書の位置はここから引く。 */
export const commentPositions = new WeakMap<Element, () => number | undefined>();

function RichImage({ node, host }: { node: ProseNode; host: MdHost }) {
  const [external, showExternal] = useState(false);
  return <SafeImage src={node.attrs.src} alt={node.attrs.alt ?? ""} title={node.attrs.title ?? undefined}
    host={host} external={external} showExternal={() => showExternal(true)} />;
}

const linkAt = (event: MouseEvent) => event.target instanceof Element ? event.target.closest<HTMLElement>("[data-mdk-href]") : null;

/** node view は表示だけを置き換える。保存される属性とコードの文字は元の node に残す。 */
export function richViews(getHost: () => MdHost, onHash: (hash: string) => boolean, onZoom: (target: ZoomTarget) => void, onClearFilter: (pos: number) => void) {
  const refreshers = new Set<() => void>();
  let disposed = false;
  const props: EditorProps = {
    nodeViews: {
      html(node, _view, getPos) {
        const dom = document.createElement("span");
        dom.contentEditable = "false";
        const comment = commentText(node.attrs.value) !== null;
        const draw = (value: string) => {
          const text = commentText(value);
          if ((text !== null) !== comment) return false;
          if (text === null) { dom.dataset.type = "html"; dom.dataset.value = value; dom.textContent = value; return true; }
          dom.className = "mdk-comment"; dom.dataset.mdkComment = text;
          dom.setAttribute("role", "note"); dom.setAttribute("aria-label", `コメント: ${text}`);
          return true;
        };
        draw(node.attrs.value);
        if (comment) commentPositions.set(dom, getPos);
        return {
          dom,
          update: (next) => next.type === node.type && draw(next.attrs.value),
          // class は吹き出しの側が付け外しする。編集として読ませない。
          ignoreMutation: () => true,
          stopEvent: (event) => comment && /^(mouse|pointer|click)/.test(event.type),
        };
      },
      image(node) {
        const dom = document.createElement("span");
        dom.className = "mdk-rich-image";
        dom.contentEditable = "false";
        const root = createRoot(dom);
        let current = node;
        let alive = true;
        const render = () => { if (!disposed && alive) root.render(<RichImage node={current} host={getHost()} />); };
        refreshers.add(render);
        render();
        return {
          dom,
          update(next) { if (next.type !== current.type) return false; current = next; render(); return true; },
          stopEvent: (event) => event.target instanceof Element && !!event.target.closest("button"),
          ignoreMutation: () => true,
          destroy() { alive = false; refreshers.delete(render); queueMicrotask(() => root.unmount()); },
        };
      },
      code_block(node, view, getPos, decorations) {
        const dom = document.createElement("div");
        dom.className = "mdk-code-block";
        const pre = document.createElement("pre");
        const contentDOM = document.createElement("code");
        pre.append(contentDOM);
        const preview = document.createElement("div");
        preview.contentEditable = "false";
        dom.append(preview, pre);
        const root = createRoot(preview);
        let current = node;
        let marks = decorations;
        let previous = "";
        let alive = true;
        // 空の図（``` で作った直後など）は、選べる物が無いのでソースも出しておく。
        let open = !node.textContent.trim();
        const change = (code: string) => {
          const pos = getPos();
          if (pos === undefined || !view.editable) return;
          const tr = view.state.tr.replaceWith(pos + 1, pos + 1 + current.content.size, code ? view.state.schema.text(code) : []);
          // 続けて図をいじっても、「元に戻す」は 1 手ずつ戻す。
          view.dispatch(closeHistory(tr));
        };
        const render = () => {
          if (disposed || !alive || view.isDestroyed) return;
          if (marks.some((mark) => (mark.spec as { mdkFound?: boolean }).mdkFound)) open = true;
          const show = isDiagram(current) && getHost().diagrams;
          if (show && !open) delete dom.dataset[SOURCE_OPEN]; else dom.dataset[SOURCE_OPEN] = "";
          const code = current.textContent;
          const spec = marks.map((mark) => mark.spec as { diagram?: string }).find((item) => item.diagram !== undefined);
          const before = spec?.diagram ?? null;
          const key = JSON.stringify([show, open, view.editable, code, before]);
          if (key === previous) return;
          previous = key;
          root.render(!show ? null : view.editable ? <DiagramEditor code={code} before={before} open={open} onChange={change} onZoom={onZoom} save={getHost().saveFile}
            onOpen={(next) => { open = next; render(); view.dispatch(view.state.tr.setMeta("addToHistory", false)); }}
            onHistory={(redone) => { (redone ? redo : undo)(view.state, view.dispatch); }} /> : <MermaidBlock code={code} allowed={true} save={getHost().saveFile} before={before} onZoom={onZoom} />);
        };
        refreshers.add(render);
        render();
        const result: NodeView = {
          dom, contentDOM,
          update(next, nextMarks) { if (next.type !== current.type) return false; current = next; marks = nextMarks; render(); return true; },
          ignoreMutation: (mutation) => mutation.type !== "selection" && (preview.contains(mutation.target) || mutation.target === dom),
          stopEvent: (event) => event.target instanceof Node && preview.contains(event.target),
          destroy() { alive = false; refreshers.delete(render); queueMicrotask(() => root.unmount()); },
        };
        return result;
      },
      table(node, _view, getPos, decorations) {
        const dom = document.createElement("div");
        dom.className = "mdk-table";
        const contentDOM = document.createElement("table");
        const bar = document.createElement("div");
        bar.className = "mdk-filter-bar"; bar.contentEditable = "false";
        const count = document.createElement("span"), clear = document.createElement("button");
        clear.type = "button"; clear.textContent = "絞り込みを解除";
        clear.addEventListener("mousedown", (event) => { event.preventDefault(); });
        clear.addEventListener("click", () => { const pos = getPos(); if (pos !== undefined) onClearFilter(pos); });
        bar.append(count, clear);
        dom.append(bar, contentDOM);
        const draw = (marks: typeof decorations) => {
          const rows = marks.map((mark) => (mark.spec as { mdkRows?: string }).mdkRows).find(Boolean);
          bar.hidden = !rows; count.textContent = rows ? `絞り込み中 ${rows}` : "";
        };
        draw(decorations);
        // 列の決まり（属性）が変わっても作り直さない。見出しを打っている途中の変換が切れるため。
        return { dom, contentDOM, update: (next, marks) => { if (next.type !== node.type) return false; draw(marks); return true; },
          ignoreMutation: (mutation) => mutation.type !== "selection" && !contentDOM.contains(mutation.target), stopEvent: (event) => event.target instanceof Node && bar.contains(event.target) };
      },
    },
    markViews: {
      link(mark) {
        const dom = document.createElement("a");
        // href を持たせない。普通のクリックは文字の選択に使う。
        dom.title = `${destinationOf(mark.attrs.href)}\nホイールクリックか Ctrl+クリック（Mac は Cmd）で開く`;
        dom.dataset.mdkHref = mark.attrs.href;
        return { dom, contentDOM: dom };
      },
    },
    handleDOMEvents: {
      // 押した時点で止めないと、ブラウザの自動スクロールが始まる。
      mousedown(_view, event) { if (event.button !== 1 || !linkAt(event)) return false; event.preventDefault(); return true; },
      auxclick(_view, event) {
        const link = event.button === 1 ? linkAt(event) : null;
        if (!link) return false;
        event.preventDefault();
        followLink(link.dataset.mdkHref ?? "", getHost(), onHash);
        return true;
      },
    },
    handleClick(_view: EditorView, _pos: number, event: MouseEvent) {
      const link = linkAt(event);
      if (!link) return false;
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) followLink(link.dataset.mdkHref ?? "", getHost(), onHash);
      return false;
    },
  };
  return { props, refresh: () => { if (!disposed) refreshers.forEach((render) => render()); }, dispose: () => { disposed = true; refreshers.clear(); } };
}
