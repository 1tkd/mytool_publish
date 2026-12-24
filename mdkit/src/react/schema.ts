import { defaultSchema, type Options as Schema } from "rehype-sanitize";

const base = defaultSchema;

export const sanitizeSchema: Schema = {
  ...base,
  // コメントは消毒の後で吹き出しの印に替える（comments.ts）。文字として出すだけで、HTML としては描かない。
  allowComments: true,
  // `<source srcset>` は既定で通るが、画像を勝手に外から読ませる（`srcset` は通信先の検査を受けない）。画像は `<img>` だけにして、
  // 外の画像を読むかは md の本体が決める。`<picture>` は外れて、中の `<img>` だけが残る。
  tagNames: (base.tagNames ?? []).filter((name) => name !== "source" && name !== "picture"),
  attributes: {
    ...base.attributes,
    // `accesskey` は文書がアプリのキー操作（Alt + 文字）を横取りできる。
    "*": (base.attributes?.["*"] ?? []).filter((attr) => attr !== "accessKey"),
  },
  // `<style>` の中身は、文字として本文に残さず要素ごと捨てる（`script` と同じ扱い）。
  strip: [...(base.strip ?? []), "style"],
  // `data:` の画像を描く（`<img>` の中の SVG はスクリプトが動かない）。描くのは `data:image/…` だけで、本体の `img` が絞る。
  protocols: { ...base.protocols, src: [...(base.protocols?.src ?? []), "data"] },
};
