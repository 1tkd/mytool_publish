import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { EditorProps, EditorView, NodeView } from "@milkdown/kit/prose/view";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { MdHost } from "../host.ts";
import { SafeImage } from "./SafeImage.tsx";
import { destinationOf, followLink } from "./links.ts";
import { MermaidBlock } from "./mermaid.tsx";

function RichImage({ node, host }: { node: ProseNode; host: MdHost }) {
  const [external, showExternal] = useState(false);
  return <SafeImage src={node.attrs.src} alt={node.attrs.alt ?? ""} title={node.attrs.title ?? undefined}
    host={host} external={external} showExternal={() => showExternal(true)} />;
}

/** node view は表示だけを置き換える。保存される属性とコードの文字は元の node に残す。 */
export function richViews(getHost: () => MdHost, onHash: (hash: string) => boolean, onZoom: (url: string) => void) {
  const refreshers = new Set<() => void>();
  let disposed = false;
  const props: EditorProps = {
    nodeViews: {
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
      code_block(node, view, getPos) {
        const dom = document.createElement("div");
        dom.className = "mdk-code-block";
        const pre = document.createElement("pre");
        const contentDOM = document.createElement("code");
        pre.append(contentDOM);
        const preview = document.createElement("div");
        preview.contentEditable = "false";
        dom.append(pre, preview);
        const root = createRoot(preview);
        let current = node;
        let previous = "";
        let alive = true;
        const render = () => {
          if (disposed || !alive || view.isDestroyed) return;
          const pos = getPos();
          const { from, to } = view.state.selection;
          const inside = pos !== undefined && from < pos + current.nodeSize && to > pos;
          const show = current.attrs.language === "mermaid" && !inside && getHost().diagrams;
          const key = `${show}:${current.textContent}`;
          if (key === previous) return;
          previous = key;
          root.render(show ? <MermaidBlock code={current.textContent} allowed={true} onZoom={onZoom} /> : null);
        };
        refreshers.add(render);
        render();
        const result: NodeView = {
          dom, contentDOM,
          update(next) { if (next.type !== current.type) return false; current = next; render(); return true; },
          ignoreMutation: (mutation) => preview.contains(mutation.target),
          stopEvent: (event) => event.target instanceof Node && preview.contains(event.target),
          destroy() { alive = false; refreshers.delete(render); queueMicrotask(() => root.unmount()); },
        };
        return result;
      },
      table() {
        const dom = document.createElement("div");
        dom.className = "mdk-table";
        const contentDOM = document.createElement("table");
        dom.append(contentDOM);
        return { dom, contentDOM };
      },
    },
    markViews: {
      link(mark) {
        const dom = document.createElement("a");
        // href を持たせない。普通のクリックは文字の選択に使う。
        dom.title = `${destinationOf(mark.attrs.href)}\nCtrl+クリック（Mac は Cmd）で開く`;
        dom.dataset.mdkHref = mark.attrs.href;
        return { dom, contentDOM: dom };
      },
    },
    handleClick(_view: EditorView, _pos: number, event: MouseEvent) {
      const link = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-mdk-href]") : null;
      if (!link) return false;
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) followLink(link.dataset.mdkHref ?? "", getHost(), onHash);
      return false;
    },
  };
  return { props, refresh: () => { if (!disposed) refreshers.forEach((render) => render()); }, dispose: () => { disposed = true; refreshers.clear(); } };
}
