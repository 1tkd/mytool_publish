/** file: のブラウザでも、利用者が押したコピーを使えるようにする。 */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard) {
    try { await navigator.clipboard.writeText(text); return; } catch { /* 古いコピー口も試す。 */ }
  }
  const previous = document.activeElement;
  const input = document.createElement("textarea");
  input.value = text;
  input.style.cssText = "position:fixed;left:-10000px;top:0";
  // modal の外へ focus を動かさない。
  (document.querySelector("dialog[open]") ?? document.body).append(input);
  input.select();
  const copied = document.execCommand("copy");
  input.remove();
  if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
  if (!copied) throw new Error("コピーできませんでした。結果の欄を選択してコピーしてください");
}
