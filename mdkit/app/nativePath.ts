/** OS のパスを使う殻だけの処理。ドライブと UNC の共有の根は残す。 */
export function pathParts(path: string): { root: string; parts: string[]; sep: string } {
  if (path.startsWith("\\\\")) {
    const [server, share, ...parts] = path.slice(2).split(/[/\\]+/);
    return { root: `\\\\${server}\\${share}\\`, parts: parts.filter(Boolean), sep: "\\" };
  }
  if (/^[a-z]:[/\\]/i.test(path)) return { root: path.slice(0, 2) + "\\", parts: path.slice(3).split(/[/\\]+/).filter(Boolean), sep: "\\" };
  return { root: "/", parts: path.split("/").filter(Boolean), sep: "/" };
}
export function parentPath(path: string): string {
  const { root, parts, sep } = pathParts(path); parts.pop(); return root + parts.join(sep);
}
export function joinPath(folder: string, name: string): string {
  const { root, parts, sep } = pathParts(folder); return root + [...parts, name].join(sep);
}
export function relativePath(folder: string, rel: string): string | null {
  if (/^[\\/]|^[a-z][\w+.-]*:/i.test(rel)) return null;
  const { root, parts, sep } = pathParts(folder);
  for (const raw of rel.split("/")) {
    let part: string;
    try { part = decodeURIComponent(raw); } catch { return null; }
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else { if (/[\\/:\u0000]/.test(part)) return null; parts.push(part); }
  }
  return root + parts.join(sep);
}
