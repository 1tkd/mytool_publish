import { commentText } from "../comments.ts";
import type { Nodes, Root } from "mdast";

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 記法になる開始記号だけを実体参照にする。日付や単独の記号は読みやすく残す。 */
function literal(text: string): string {
  const escaped = new Set<number>();
  const mark = (pattern: RegExp, offset = (match: RegExpExecArray) => match.index) => {
    for (const match of text.matchAll(pattern)) escaped.add(offset(match));
  };
  // Redmine は前後が英数字でなければ句として読む。日本語の隣も境界に含める。
  mark(/(^|[^A-Za-z0-9])(\*\*|__|\?\?|[*_+\-^~@%])(?=\S)([^\n]*?\S)\2(?=$|[^A-Za-z0-9])/g, (m) => m.index + m[1].length);
  mark(/!\S[^!\n]*!/g);
  mark(/==[^\n]*?==/g);
  mark(/\[(?:\d+!?|\[[^\]\n]+\]|"[^\n]+?":[^\]\n]+|![^\n]+!)\]/g);
  mark(/\{\{[^\n]*?\}\}/g);
  mark(/^(?:h[1-6]|bc|bq|p|fn\d+)\.(?=\s)/gm, (m) => m.index + m[0].length - 1);
  mark(/^\s*[*#]+(?=\s)/gm, (m) => m.index + m[0].search(/[*#]/));
  mark(/^\s*\|/gm, (m) => m.index + m[0].length - 1);
  return text.split("").map((char, index) => escaped.has(index) ? `&#${char.charCodeAt(0)};` : escapeHtml(char)).join("");
}

export function textileOut(tree: Root, redmine: boolean, warnings: string[]): string {
  const warn = (text: string) => { if (!warnings.includes(text)) warnings.push(text); };
  const definitions = new Map(tree.children.filter((n) => n.type === "definition").map((n) => [n.identifier, n]));
  const children = (node: Nodes): string => "children" in node ? node.children.map((child, index, siblings) => inline(child, siblings[index - 1], siblings[index + 1])).join("") : "";
  const touching = (node: Nodes | undefined, end: boolean): boolean => {
    if (!node) return false;
    if (node.type !== "text") return true;
    const char = end ? Array.from(node.value).at(-1) : Array.from(node.value)[0];
    return !!char && !/[\s\p{P}]/u.test(char);
  };
  const phrase = (node: Nodes, marker: string, previous?: Nodes, next?: Nodes) => {
    const value = `${marker}${children(node)}${marker}`;
    return touching(previous, true) || touching(next, false) ? `[${value}]` : value;
  };
  function inline(node: Nodes, previous?: Nodes, next?: Nodes): string {
    switch (node.type) {
      case "text": return literal(node.value.replace(/\r?\n/g, " "));
      case "strong": return phrase(node, "*", previous, next);
      case "emphasis": return phrase(node, "_", previous, next);
      case "delete": return phrase(node, "-", previous, next);
      case "inlineCode": return node.value.includes("@") ? `<code>${escapeHtml(node.value)}</code>` : `@${escapeHtml(node.value)}@`;
      case "break": return "\n";
      case "link": {
        if (node.title) warn("リンクの題は変換先に残せない");
        if (node.children.length === 1 && node.children[0].type === "image") return `${inline(node.children[0])}:${node.url}`;
        return `"${children(node)}":${node.url}`;
      }
      case "image": {
        if (node.title && node.title !== node.alt) warn("画像の題は代替文字と共通にする");
        const alt = escapeHtml(node.alt ?? "").replace(/\(/g, "&#40;").replace(/\)/g, "&#41;");
        return `!${node.url}(${alt})!`;
      }
      case "linkReference": {
        const def = definitions.get(node.identifier);
        return def ? `"${children(node)}":${def.url}` : children(node);
      }
      case "imageReference": {
        const def = definitions.get(node.identifier);
        return def ? `!${def.url}(${escapeHtml(node.alt ?? "")})!` : literal(node.alt ?? "");
      }
      case "footnoteReference": warn("脚注は本文の後ろの注に変換する"); return `[${node.identifier}]`;
      case "html":
        // 相談用のメモが、貼り付けた先で人目に触れないようにする。
        if (commentText(node.value) !== null) { warn("コメントは変換先に含めない"); return ""; }
        warn("生の HTML は変換先でも HTML として残す"); return node.value;
      default: return children(node);
    }
  }
  function list(node: Extract<Nodes, { type: "list" }>, prefix = ""): string {
    if (node.start && node.start !== 1) warn("番号付きリストの開始番号は 1 にする");
    const mark = prefix + (node.ordered ? "#" : "*");
    return node.children.map((item) => {
      if (item.checked !== null && item.checked !== undefined) warn("タスクリストはチェック状態を文字で残す");
      const task = item.checked === null || item.checked === undefined ? "" : item.checked ? "[x] " : "[ ] ";
      let first = true;
      return item.children.map((child) => {
        if (child.type === "list") return list(child, mark);
        const value = child.type === "paragraph" ? children(child) : block(child);
        if (!first) warn("リスト項目内の複数ブロックは続きの行にする");
        const result = first ? `${mark} ${task}${value}` : value;
        first = false;
        return result;
      }).join("\n");
    }).join("\n");
  }
  function block(node: Nodes): string {
    switch (node.type) {
      case "paragraph": return children(node);
      case "heading": return `h${node.depth}. ${children(node)}`;
      case "list": return list(node);
      case "code": {
        if (node.lang === "mermaid") warn("Mermaid は図にせずコードとして残す");
        if (redmine) return `<pre><code${node.lang ? ` class="${escapeHtml(node.lang)}"` : ""}>${escapeHtml(node.value)}</code></pre>`;
        if (node.lang) warn("Textile のコードブロックには言語を残せない");
        // bc. は空行で終わる。空行を含むコードは pre にして本文への流出を防ぐ。
        return node.value.includes("\n\n") ? `<pre>${escapeHtml(node.value)}</pre>` : `bc. ${node.value}`;
      }
      case "blockquote": {
        const value = node.children.map(block).join("\n\n");
        return redmine ? value.split("\n").map((line) => `> ${line}`).join("\n") : `bq. ${value}`;
      }
      case "table": return node.children.map((row, r) => "|" + row.children.map((cell, col) => {
        const alignment = node.align?.[col];
        const align = alignment ? { left: "<.", center: "=.", right: ">." }[alignment] : r === 0 ? "." : "";
        if (cell.children.some((n) => n.type === "break" || n.type === "html" && /<br\b/i.test(n.value))) warn("表の中の改行は br に変換する");
        const value = children(cell).replace(/\|/g, "&#124;").replace(/\n/g, () => { warn("表の中の改行は br に変換する"); return "<br />"; });
        return `${r === 0 ? "_" : ""}${align} ${value}`;
      }).join("|") + "|").join("\n");
      case "thematicBreak": return "<hr />";
      case "definition": return "";
      case "footnoteDefinition": warn("脚注は本文の後ろの注に変換する"); return `注 [${node.identifier}]: ${node.children.map(block).join("\n\n")}`;
      case "yaml": case "toml": warn("front matter はコードとして残す"); return `<pre>${escapeHtml(node.value)}</pre>`;
      case "html": return inline(node);
      default: warn(`記法「${node.type}」は文字として残す`); return children(node);
    }
  }
  const ordered = [...tree.children.filter((n) => n.type !== "footnoteDefinition"), ...tree.children.filter((n) => n.type === "footnoteDefinition")];
  return ordered.map(block).filter(Boolean).join("\n\n") + "\n";
}
