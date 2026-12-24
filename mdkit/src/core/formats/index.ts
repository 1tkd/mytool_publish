import textile from "textile-js";
import { unified } from "unified";
import rehypeParse from "rehype-parse";
import rehypeRemark from "rehype-remark";
import type { Element, Root as HastRoot } from "hast";
import type { Root } from "mdast";
import { parse, stringify } from "../markdown.ts";
import { escapeHtml } from "../text.ts";
import { textileOut } from "./textile-out.ts";

export type Format = "markdown" | "textile" | "redmine";

export function detectFormat(name?: string, text = ""): Format {
  if (/\.(?:md|markdown)$/i.test(name ?? "")) return "markdown";
  if (/\.textile$/i.test(name ?? "")) return "textile";
  if (/\{\{(?:toc|collapse\b)|\[\[[^\]]+\]\]|<pre>\s*<code\s+class=/i.test(text)) return "redmine";
  if (/^h[1-6]\.\s|\|_\.|^bc\.\s|@[^@\n]+@/m.test(text)) return "textile";
  return "markdown";
}

function prepare(text: string, warnings: string[], blocks: Map<string, string>): string {
  const protectedCode: string[] = [];
  let prefix = "MDKITCODE";
  while (text.includes(prefix)) prefix += "X";
  // コード内のリンク風の文字やマクロは記法として変換しない。
  const source = text.replace(/<pre\b[^>]*>[\s\S]*?<\/pre>|^bc\. [^\n]*(?:\n(?!\s*\n)[^\n]+)*|@[^@\n]+@/gm, (code) => {
    const index = protectedCode.push(code.replace(/<code\s+class=["'](?:language-)?([^"']+)["']>/i, '<code class="language-$1">')) - 1;
    return `${prefix}${index}TOKEN`;
  }).replace(/(^|[^A-Za-z0-9\[\]])(\*\*|__|\?\?|[*_+\-^~%])([^\s\[\]](?:[^\n\[\]]*?[^\s\[\]])?)\2(?=$|[^A-Za-z0-9\[\]])/g,
    // textile-js の境界は欧文の句読点だけ。Redmine が認める日本語の境界も同じ句として渡す。
    (all: string, before: string, marker: string, body: string, offset: number, input: string) => {
      if (body.startsWith(marker[0]) || !/[^\x00-\x7f]/.test(before.slice(-1) + (input[offset + all.length] ?? ""))) return all;
      return `${before}[${marker}${body}${marker}]`;
    });
  const restore = (value: string) => value.replace(new RegExp(`${prefix}(\\d+)TOKEN`, "g"), (_, index: string) => protectedCode[Number(index)]);
  let listPrefix = "MDKITLIST";
  while (text.includes(listPrefix)) listPrefix += "X";
  const lift = (html: string) => {
    const token = `${listPrefix}${blocks.size}TOKEN`;
    blocks.set(token, restore(html));
    return token + "\n";
  };
  const prepared = source
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, page: string, label?: string) => `"${label ?? page}":${page.replace(/ /g, "%20")}`)
    .replace(/\{\{toc\}\}/gi, () => { warnings.push("目次 {{toc}} は表示先で作るため取り除く"); return ""; })
    .replace(/\{\{collapse\(([^)]+)\)\s*\n?([\s\S]*?)\}\}/gi, (_, title: string, body: string) => lift(`<div data-mdk-details="${escapeHtml(title)}">\n\n${textileHtml(body.trim(), warnings)}\n\n</div>`))
    // Redmine の引用は Textile の bq. に相当する。空行を含む引用も 1 つにする。
    .replace(/(?:^>[^\n]*(?:\n|$))+/gm, (quote) => lift(`<blockquote>${textileHtml(quote.replace(/^> ?/gm, "").trim(), warnings)}</blockquote>`))
    .replace(/(?:^[*#]+ [^\n]*(?:\n|$))+/gm, (list) => lift(listHtml(list)));
  return restore(prepared);
}

function textileHtml(text: string, warnings: string[]): string {
  const blocks = new Map<string, string>();
  const source = prepare(text, warnings, blocks);
  let html = textile(source);
  // 枠を二度 Textile に通すと入れ子の HTML が文字になる。項目の行内記法だけ textile-js へ通す。
  for (const [token, value] of blocks) html = html.replace(`<p>${token}</p>`, value).replaceAll(token, value);
  return html;
}

/** textile-js は混在する入れ子の種類を深さだけで決めるため、リストの枠だけ記号列から補う。 */
function listHtml(source: string): string {
  const rows = source.trimEnd().split(/\r?\n/).map((line) => /^([*#]+) (.*)$/.exec(line)!);
  let index = 0;
  function render(depth: number, marker: string): string {
    const tag = marker === "#" ? "ol" : "ul";
    let html = `<${tag}>`;
    while (index < rows.length && rows[index][1].length >= depth && rows[index][1][depth - 1] === marker) {
      const row = rows[index++];
      html += `<li>${textile(row[2]).replace(/^<p>|<\/p>$/g, "")}`;
      while (index < rows.length && rows[index][1].length > depth) html += render(depth + 1, rows[index][1][depth]);
      html += "</li>";
    }
    return html + `</${tag}>`;
  }
  let html = "";
  while (index < rows.length) html += render(1, rows[index][1][0]);
  return html + "\n";
}

/** 表の揃えを、rehype-remark が読む align 属性へ写す。 */
function tableAlignment(tree: HastRoot): void {
  function visit(parent: HastRoot | Element) {
    for (const child of parent.children) {
      if (child.type !== "element") continue;
      if (child.tagName === "th" || child.tagName === "td") {
        const align = /text-align:\s*(left|center|right)/.exec(String(child.properties.style ?? ""))?.[1];
        if (align) child.properties.align = align;
      }
      visit(child);
    }
  }
  visit(tree);
}

/** HTML は構文木にするだけに留め、DOM へ入れない。 */
export function convert(text: string, from: Format, to: Format): { text: string; warnings: string[] } {
  if (from === to) return { text, warnings: [] };
  const warnings: string[] = [];
  let md = text;
  if (from !== "markdown") {
    const processor = unified().use(rehypeParse, { fragment: true }).use(rehypeRemark, {
      handlers: {
        // details は mdast の標準 node に無い。周りの内容を落とさず HTML のブロックとして残す。
        div(state, node) {
          const title = node.properties.dataMdkDetails;
          if (title === undefined) return state.all(node);
          warnings.push("折りたたみは details の HTML として残す");
          const body = state.all(node);
          return { type: "html", value: `<details><summary>${escapeHtml(String(title))}</summary>\n\n${stringify({ type: "root", children: body as Root["children"] })}\n</details>` };
        },
      },
    });
    const html = textileHtml(text, warnings);
    if (/<(?:script|style|iframe|object)\b/i.test(html)) warnings.push("危険な HTML は表示時の許可リストで除く");
    const hast = processor.parse(html);
    tableAlignment(hast);
    md = stringify(processor.runSync(hast) as Root);
  }
  return { text: to === "markdown" ? md : textileOut(parse(md), to === "redmine", warnings), warnings: [...new Set(warnings)] };
}
