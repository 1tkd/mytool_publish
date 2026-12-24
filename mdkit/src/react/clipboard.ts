/**
 * 利用者が押したコピー。新しい口（navigator.clipboard）は、file: のブラウザと権限を閉じた殻では使えないので、
 * どこでも動く方を先に試す。`html` は、表計算などが見た目ごと受け取るための形。
 */
export async function copyText(text: string, html?: string): Promise<void> {
  const previous = document.activeElement;
  const input = document.createElement("textarea");
  input.value = text || " ";
  input.style.cssText = "position:fixed;left:-10000px;top:0";
  // modal の外へ focus を動かさない。
  (document.querySelector("dialog[open]") ?? document.body).append(input);
  input.select();
  const put = (event: ClipboardEvent) => {
    event.preventDefault(); event.stopImmediatePropagation();
    event.clipboardData?.setData("text/plain", text);
    if (html) event.clipboardData?.setData("text/html", html);
  };
  document.addEventListener("copy", put, true);
  const copied = document.execCommand("copy");
  document.removeEventListener("copy", put, true);
  input.remove();
  if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
  if (copied) return;
  try { await navigator.clipboard.writeText(text); } catch { throw new Error("コピーできませんでした。結果の欄を選択してコピーしてください"); }
}
