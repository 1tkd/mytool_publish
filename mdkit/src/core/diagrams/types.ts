/**
 * 図を直接編集するための、種類ごとの部品の決まり。
 * 正はソースの文字だけ。部品は Mermaid の解析結果（`ast` と、文字の範囲）を読み、画面に出す項目と「こう直す」という操作を返す。
 * 操作は新しいソースを返すだけで、画面にも DOM にも触れない。頼まれた所だけを差し替え、コメント・字下げ・知らない書き方は元の文字のまま残す。
 */
export interface Span { start: number; end: number }
/** Mermaid の構文木。`id` は描いた SVG の `data-ast` と同じ。種類ごとの値（`nameRange` など）は `any` で読む。 */
export interface Ast { id: string; type: string; range: Span; children?: Ast[]; [key: string]: any }
export interface Reading {
  code: string;
  ast: Ast;
  model: any;
  /** 利用者が付けた名前の、出てくる所すべて。名前の変更に使う。 */
  symbols: { name: string; kind: string; range: Span; role: "def" | "ref" }[];
}

export interface Edit {
  code: string;
  /** 直した後で選んでおく項目の `id`（名前が変わって `id` も変わるとき、足したとき）。省けば今のまま。 */
  select?: string;
  /** 足した直後に、その項目の主な文字をすぐ打てるようにする。 */
  write?: boolean;
}
/** その図では表せない・できないなら null（黙って違う物を書かない）。 */
export type Result = Edit | null;

export interface Choice { value: string; label: string; /** `diagramIcons.tsx` の名前 */ icon?: string }
export interface Field {
  id: string;
  label: string;
  /** `lines` は改行を持てる文字、`check` の値は "true" / ""。 */
  type: "text" | "lines" | "number" | "select" | "check" | "date";
  value: string;
  choices?: Choice[];
  min?: number;
  max?: number;
  step?: number;
  set(value: string): Result;
}
/** 押すと足す物。 */
export interface Add { id: string; label: string; icon?: string; /** 置く場所を選ばない物（レーンなど）。道具から直に足す */ whole?: boolean; /** `within` は、押した所を含む入れ物の `id`（内側から順） */ run(within?: string[]): Result }

export interface Item {
  /** `data-ast` と同じ `id`。同じ物が 2 回以上出てくるときは最初の物。 */
  id: string;
  /** 図の中でこの項目を表す `data-ast`。省けば `[id]`。図に出ない物は空にする。 */
  marks?: string[];
  /** 種類の名前（「エンティティ」「関係」など）。 */
  kind: string;
  /** 一覧と差分に出す短い文字。 */
  label: string;
  /** `box` は面で、`line` は線でつかむ。 */
  shape: "box" | "line";
  /** 入れ物の項目の `id`。 */
  parent?: string;
  /** 線の両端の項目の `id`。 */
  from?: string;
  to?: string;
  /** ダブルクリックと F2 で直す `fields` の `id`。 */
  main?: string;
  fields: Field[];
  /** この項目の中・隣に足せる物。 */
  adds?: Add[];
  remove?(): Result;
  /** 並びを 1 つ前・後ろへ。端では付けない。 */
  up?(): Result;
  down?(): Result;
  /** 線の向きを逆にする。 */
  reverse?(): Result;
  /** 線の端を別の項目へ付け替える。 */
  attach?(end: "from" | "to", target: string): Result;
  /** この項目から線を引ける（`Sheet.connect` を使う）。 */
  connects?: boolean;
  /** 中に物を置ける入れ物。空でも、押した所に物を足せる。 */
  holds?: boolean;
}
export interface Sheet {
  items: Item[];
  /** 図全体の設定（題・向きなど）。 */
  fields: Field[];
  adds: Add[];
  /** 引く線の種類。先頭が既定。 */
  links?: Choice[];
  connect?(from: string, to: string, link: string): Result;
  /** `ids` の物に付けたメモを足す。`ids` が空なら、`within`（`Add.run` と同じ）の中に置くだけ。 */
  memo?(ids: string[], within?: string[]): Result;
  /** `ids` の物を 1 つの枠で囲む。 */
  enclose?(ids: string[]): Result;
}
export interface Driver {
  id: string;
  label: string;
  words: RegExp;
  /** 選んだときに入れるひな形。 */
  template: string;
  read(reading: Reading): Sheet | null;
}
