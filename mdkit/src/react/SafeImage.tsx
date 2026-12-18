import { useEffect, useMemo, useState, type ComponentProps } from "react";
import { ImageOff } from "lucide-react";
import type { MdHost, MdTarget } from "../host.ts";
import { classifyUrl } from "../core/url.ts";

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function ImagePlaceholder({ alt, reason, title }: { alt: string; reason: string; title: string }) {
  return (
    <span className="mdk-img-placeholder" title={title}>
      <ImageOff aria-hidden />
      {alt !== "" && <span>{alt}</span>}
      <span>{reason}</span>
    </span>
  );
}

export function SafeImage({ src, alt, title, width, height, host, external, showExternal }: ComponentProps<"img"> & { host: MdHost; external: boolean; showExternal(): void }) {
  const resolve = host.resolve;
  const raw = typeof src === "string" ? src : "";
  const kind = useMemo(() => classifyUrl(raw), [raw]);
  const [found, setFound] = useState<{ raw: string; target: (MdTarget & { type: "file" }) | null } | null>(null);
  useEffect(() => {
    if (kind.type !== "relative" || !resolve) return;
    let active = true;
    resolve(kind.path).then(
      (target) => active && setFound({ raw, target: target?.type === "file" ? target : null }),
      () => active && setFound({ raw, target: null }),
    );
    return () => {
      active = false;
    };
  }, [kind, resolve, raw]);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const label = alt ?? "";

  let url: string | null = null;
  let reason = "";
  if (raw === "") {
    reason = "読み込めない場所の画像";
  } else if (/^data:image\//i.test(raw)) {
    url = raw;
  } else if (kind.type === "web") {
    if (!external) {
      return (
        <button
          type="button"
          className="mdk-img-placeholder"
          title={raw}
          onClick={(e) => {
            // 画像のリンク（`[![…](画像)](URL)`）の中でも、押したのは「表示」で、リンクではない。
            e.preventDefault();
            e.stopPropagation();
            showExternal();
          }}
        >
          <ImageOff aria-hidden />
          {label !== "" && <span>{label}</span>}
          <span>外部の画像（{hostOf(raw)}）</span>
          <span className="mdk-img-action">表示</span>
        </button>
      );
    }
    url = raw;
  } else if (kind.type === "relative") {
    if (!resolve) reason = "この一覧からは相対パスをたどれません";
    else if (!found || found.raw !== raw) return <span className="mdk-img-wait" aria-hidden />;
    else if (found.target === null) reason = `見つかりません: ${kind.path}`;
    else url = host.imageUrl(found.target);
  } else {
    reason = "この場所の画像は出しません";
  }
  if (url !== null && failedUrl === url) {
    reason = "画像を表示できません";
    url = null;
  }
  if (url === null) return <ImagePlaceholder alt={label} reason={reason} title={raw} />;
  return (
    <img
      src={url}
      alt={label}
      title={title}
      width={width}
      height={height}
      loading="lazy"
      draggable={false}
      // 外の画像を出すときも、どの文書から読んだかは伝えない。
      referrerPolicy="no-referrer"
      onError={() => setFailedUrl(url)}
    />
  );
}

