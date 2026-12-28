import type { MdHost } from "../host.ts";
import { classifyUrl } from "../core/url.ts";
import type { MenuItem } from "./ContextMenu.tsx";

export function documentActions(host: MdHost, element: EventTarget | null): MenuItem[] {
  const href = element instanceof Element ? element.closest<HTMLElement>("[data-mdk-href]")?.dataset.mdkHref : null;
  const items: MenuItem[] = [];
  if (href) {
    const link = classifyUrl(href);
    if (link.type === "web") {
      items.push({ label: "ブラウザーで開く", title: link.url, run: () => followLink(href, host, () => false) });
    } else if (host.openLinkedWindow && (link.type === "relative" || link.type === "fragment")) {
      items.push({ label: "別のウィンドウで開く", title: destinationOf(href), run: () => {
        void host.openLinkedWindow?.(link.type === "relative" ? link.path : null, link.hash)
          .catch(() => host.notify("リンク先の文書を開けませんでした", href));
      } });
    }
  }
  if (host.revealDocument) items.push({ label: "エクスプローラーで表示", run: () => {
    void host.revealDocument?.().catch(() => host.notify("ファイルの場所を表示できませんでした"));
  } });
  return items;
}

/** 押す前に見せる行き先（リンクの文字と行き先が違う文書への用心）。 */
export function destinationOf(href: string): string {
  const kind = classifyUrl(href);
  switch (kind.type) {
    case "fragment":
      return `この文書の「${kind.hash}」へ`;
    case "web":
      return kind.url;
    case "relative":
      return kind.hash !== null ? `${kind.path}#${kind.hash}` : kind.path;
    case "other":
      return `${kind.url}（開きません）`;
  }
}

/** 表示と編集で行き先の規則を揃える。DOM の href には渡さない。 */
export function followLink(href: string, host: MdHost, onHash: (hash: string) => boolean): void {
  const kind = classifyUrl(href);
  if (kind.type === "fragment") {
    if (!onHash(kind.hash)) host.notify(`この文書に「${kind.hash}」は見つかりません`);
  } else if (kind.type === "web") {
    void host.openExternal(kind.url).catch((error: unknown) => host.notify(error instanceof Error ? error.message : "ここからはブラウザを開けません。URL をコピーして開いてください", kind.url));
  } else if (kind.type === "other") {
    host.notify(kind.url.startsWith("/")
      ? "「/」で始まるパスは、根がどこか（リポジトリかドライブか）分からないのでたどれません"
      : "このリンクは開きません（開くのは http / https と、この文書からの相対パスだけ）", kind.url);
  } else {
    void host.resolve(kind.path).then((target) => {
      if (target) host.open(target, kind.hash);
      else host.notify(`見つかりません: ${kind.path}`);
    }, (error: unknown) => host.notify(error instanceof Error ? error.message : `リンク先を探せません: ${kind.path}`));
  }
}
