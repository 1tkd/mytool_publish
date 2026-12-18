/** リンク・画像の URL の読み分け。`relative` の `path` は `#` と `?` を外したもの。 */
export type LinkKind =
  | { type: "fragment"; hash: string }
  | { type: "web"; url: string }
  | { type: "relative"; path: string; hash: string | null }
  | { type: "other"; url: string };

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function classifyUrl(raw: string): LinkKind {
  const url = raw.trim();
  if (url.startsWith("#")) return { type: "fragment", hash: decode(url.slice(1)) };
  if (/^https?:\/\//i.test(url)) return { type: "web", url };
  // スキーム付き（`mailto:`、`file:`、ドライブ名の `C:` も当たる）、`//ホスト`、根からの `/…`、`\` の UNC は解かない。
  // 根がどこか（リポジトリの根か、ドライブの根か）を UI は知らない。
  if (SCHEME.test(url) || url.startsWith("/") || url.startsWith("\\")) return { type: "other", url };
  const hashAt = url.indexOf("#");
  const hash = hashAt >= 0 ? decode(url.slice(hashAt + 1)) : null;
  const withoutHash = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const queryAt = withoutHash.indexOf("?");
  const path = queryAt >= 0 ? withoutHash.slice(0, queryAt) : withoutHash;
  if (path === "") return hash !== null ? { type: "fragment", hash } : { type: "other", url };
  return { type: "relative", path, hash };
}

