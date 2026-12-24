import { useEffect, useState, useSyncExternalStore } from "react";
import { Maximize2 } from "lucide-react";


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

// 図は 1 つずつ順に描く（Mermaid は描く間、画面の DOM と自分の設定を共有する）。
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => {});
  return next;
}

let seq = 0;

/** `<img>` で出すために、大きさを属性で持たせる（Mermaid の SVG は `width="100%"` と style の max-width で大きさを決めている）。 */
function fitSvg(svg: string): string {
  // DOMParser の文書はスクリプトを動かさない（画面とは別の、表示されない文書）。
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (root.nodeName !== "svg") throw new Error("図を SVG として読めません");
  const box = (root.getAttribute("viewBox") ?? "").trim().split(/[\s,]+/).map(Number);
  if (box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0) {
    root.setAttribute("width", String(Math.ceil(box[2])));
    root.setAttribute("height", String(Math.ceil(box[3])));
  }
  root.removeAttribute("style");
  if (!root.getAttribute("xmlns")) root.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  return new XMLSerializer().serializeToString(root);
}

async function renderDiagram(code: string, dark: boolean): Promise<string> {
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({
    startOnLoad: false,
    // クリックの動作と、ラベルの HTML を制限する（既定）。
    securityLevel: "strict",
    // ラベルを HTML（foreignObject）ではなく SVG の文字で作る: 消毒に頼る所が減り、`<img>` の中でも同じに描ける。
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    // 構文の誤りの図（爆弾の絵）を画面に残さない。誤りはこちらで文として出す。
    suppressErrorRendering: true,
    theme: dark ? "dark" : "default",
  });
  const id = `mdkit-mermaid-${++seq}`;
  try {
    const { svg } = await mermaid.render(id, code);
    return fitSvg(svg);
  } finally {
    // 描くために画面へ一時的に置いた物が残っていれば片付ける。
    document.getElementById(id)?.remove();
    document.getElementById(`d${id}`)?.remove();
  }
}

const isDark = () => document.documentElement.classList.contains("dark");
function watchDark(run: () => void): () => void {
  const observer = new MutationObserver(run);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

type Drawn = { code: string; dark: boolean; url: string } | { code: string; dark: boolean; error: string };

export function MermaidBlock({ code, onZoom, allowed }: { code: string; onZoom: (url: string) => void; allowed: boolean }) {
  // テーマを替えたら図も描き直す。直接編集の中の図は別の React の根なので、上から渡さず自分で見る。
  const dark = useSyncExternalStore(watchDark, isDark, () => false);
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  useEffect(() => {
    if (!allowed) return;
    let active = true;
    let url: string | null = null;
    enqueue(() => renderDiagram(code, dark)).then(
      (svg) => {
        if (!active) return;
        url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        setDrawn({ code, dark, url });
      },
      (e) => active && setDrawn({ code, dark, error: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [allowed, code, dark]);

  const source = (
    <pre>
      <code>{code}</code>
    </pre>
  );
  if (!allowed) {
    return (
      <div className="mdk-mermaid">
        <p className="mdk-mermaid-note">図は、画面のスクリプトを止める設定（CSP）が効いている所でだけ描きます。この画面ではコードのまま出します。</p>
        {source}
      </div>
    );
  }
  const current = drawn && drawn.code === code && drawn.dark === dark ? drawn : null;
  if (!current) return <div className="mdk-mermaid mdk-mermaid-wait" aria-label="図を描いています" />;
  if ("error" in current) {
    return (
      <div className="mdk-mermaid">
        <p className="mdk-mermaid-note">図にできません: {current.error}</p>
        {source}
      </div>
    );
  }
  return (
    <div className="mdk-mermaid">
      <button type="button" className="mdk-mermaid-figure" title="大きく表示" onClick={() => onZoom(current.url)}>
        <img src={current.url} alt="Mermaid の図" draggable={false} />
        <Maximize2 className="mdk-mermaid-zoom" aria-hidden />
      </button>
    </div>
  );
}
