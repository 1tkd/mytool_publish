/** Mermaid が書く整った SVG だけを読む、小さな読み書き。画面の無い所（試験）でも同じ物を動かせるように DOM を使わない。文字と属性は元の書き方のまま持つ。 */
export interface El { name: string; attrs: Map<string, string>; children: (El | string)[] }

export const el = (name: string, attrs: Record<string, string | number> = {}, children: (El | string)[] = []): El => ({ name, attrs: new Map(Object.entries(attrs).map(([key, value]) => [key, escapeXml(String(value))])), children });
export const escapeXml = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const plain = (text: string): string => text.replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[name]!);
export const attr = (node: El, name: string): string | null => { const value = node.attrs.get(name); return value === undefined ? null : plain(value); };
export const num = (node: El, name: string): number => Number(node.attrs.get(name) ?? 0);
export const kids = (node: El): El[] => node.children.filter((child): child is El => typeof child !== "string");
export const hasClass = (node: El, name: string): boolean => (node.attrs.get("class") ?? "").split(/\s+/).includes(name);

export function parseSvg(source: string): El {
  const top: El = { name: "", attrs: new Map(), children: [] }, stack = [top];
  const token = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/([\w:-]+)\s*>|<([\w:-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|[^<]+/g;
  let end = 0;
  for (let found = token.exec(source); found; found = token.exec(source)) {
    if (found.index !== end) break;
    end = token.lastIndex;
    const now = stack.at(-1)!;
    if (found[1]) { if (stack.length < 2 || stack.pop()!.name !== found[1]) throw new Error("SVG の入れ子が合いません"); }
    else if (found[2]) {
      const attrs = new Map<string, string>();
      for (const [, name, a, b] of found[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs.set(name, a ?? b.replace(/"/g, "&quot;"));
      const made: El = { name: found[2], attrs, children: [] };
      now.children.push(made);
      if (!found[4]) stack.push(made);
    } else now.children.push(found[0]);
  }
  const root = kids(top)[0];
  if (end !== source.length || stack.length !== 1 || root?.name !== "svg") throw new Error("SVG として読めません");
  return root;
}
export function writeSvg(node: El): string {
  const attrs = [...node.attrs].map(([name, value]) => ` ${name}="${value}"`).join("");
  return node.children.length ? `<${node.name}${attrs}>${node.children.map((child) => typeof child === "string" ? child : writeSvg(child)).join("")}</${node.name}>` : `<${node.name}${attrs}/>`;
}
