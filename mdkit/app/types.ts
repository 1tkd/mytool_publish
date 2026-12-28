import type { MdHost, MdTarget } from "../src/host.ts";
import type { AppDocument } from "./fileCodec.ts";

export interface TreeEntry { id: string; name: string; kind: "file" | "folder" }
export interface AppEvents {
  open(target: MdTarget, hash: string | null): void;
  notify(text: string, url?: string): void;
  confirmUtf8(): Promise<boolean>;
}
export interface AppHost extends MdHost {
  readonly native: boolean;
  readonly fallback: boolean;
  root: TreeEntry | null;
  creationFolder: string | null;
  openFileDialog(): Promise<AppDocument | null>;
  openFolderDialog(): Promise<boolean>;
  /** 覚えたパスのフォルダを開く。パスを扱える殻だけが用意する。 */
  openFolder?(path: string, current?: () => boolean): Promise<void>;
  list(folder: string): Promise<TreeEntry[]>;
  read(id: string): Promise<AppDocument>;
  /** 開いているファイルが外で書き換えられたら呼ぶ。返した物で止める。 */
  watch(id: string, changed: () => void): () => void;
  /** 別のウィンドウを開く。null は何も開いていない窓。 */
  openWindow?(path: string | null): Promise<void>;
  setDocument(doc: AppDocument): void;
  newDocument(name: string): Promise<AppDocument>;
  dispose(): void;
}
export const documentName = (name: string) => /\.(?:md|markdown|txt|textile|diff|patch)$/i.test(name);
export const diffName = (name: string) => /\.(?:diff|patch)$/i.test(name);
export const imageName = (name: string) => /\.(?:png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(name);
export function target(entry: TreeEntry): MdTarget {
  return entry.kind === "folder" ? { type: "folder", id: entry.id } : { type: "file", id: entry.id, name: entry.name, markdown: documentName(entry.name) };
}
