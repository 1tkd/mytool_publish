/** 殻だけが ID の意味を知る。履歴と「戻る」も殻で持つ。 */
export type MdTarget =
  | { type: "file"; id: string; name: string; markdown: boolean }
  | { type: "folder"; id: string };

/** hash は改行を正規化する前の、復号した本文の UTF-8 に対して計算する。 */
export interface MdSaveBase { sha256: string; encoding: string; bom: boolean; crlf: boolean }
export type MdSaveResult =
  | { ok: true; base: MdSaveBase; target?: MdTarget }
  | { ok: false; reason: "conflict" | "unrepresentable" | "failed"; message: string };

export interface MdHost {
  resolve(rel: string): Promise<MdTarget | null>;
  imageUrl(target: MdTarget & { type: "file" }): string;
  open(target: MdTarget, hash: string | null): void;
  openLinkedWindow?(path: string | null, hash: string | null): Promise<void>;
  revealDocument?(): Promise<void>;
  openExternal(url: string): Promise<void>;
  notify(text: string, url?: string): void;
  diagrams: boolean;
  save?(text: string, base: MdSaveBase): Promise<MdSaveResult>;
  saveAs?(name: string, text: string): Promise<MdSaveResult>;
  suggestName?(name: string): Promise<string>;
  /** 今の編集欄へ貼り付ける。画面からクリップボードを読めない殻だけが用意する。 */
  paste?(): Promise<void>;
  /** 図を画像などのファイルにする。省けば画面のダウンロードに任せ、null ならできない殻として入口を出さない。 */
  saveFile?: ((name: string, data: Blob) => Promise<void>) | null;
}
