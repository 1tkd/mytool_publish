export interface MdkitNative {
  openFileDialog(): Promise<string | null>;
  saveCopy(path: string, bytes: Uint8Array): Promise<boolean>;
  openFolderDialog(): Promise<string | null>;
  listDir(path: string): Promise<{ name: string; kind: "file" | "folder" }[]>;
  readFile(path: string): Promise<Uint8Array>;
  writeText(path: string, bytes: Uint8Array, expectedSha256: string): Promise<{ ok: boolean; conflict?: boolean }>;
  createFile(folder: string, name: string, bytes: Uint8Array): Promise<string>;
  openExternal(url: string): Promise<void>;
  /** 画面全体の倍率（1 = 100%）。 */
  setZoom(factor: number): void;
  /** 窓の枠とメニューの明暗。 */
  setTheme(source: "system" | "light" | "dark"): Promise<void>;
  /** 今の編集欄へ貼り付ける。画面にクリップボードの中身を読む許可は渡さない。 */
  paste(): Promise<void>;
  /** 開いているファイルを見張る。窓ごとに 1 つ。null でやめる。 */
  watchFile(path: string | null): Promise<void>;
  onFileChanged(cb: (path: string) => void): () => void;
  openWindow(path: string | null, hash?: string | null): Promise<void>;
  revealFile(path: string): Promise<void>;
  trashFile(path: string): Promise<"cancel" | "busy" | "trashed">;
  rememberLocation(folder: string, file: string | null): Promise<void>;
  initialFile(): Promise<string | { file: string; hash: string } | { folder: string; file: string | null } | null>;
  onOpenFile(cb: (path: string) => void): () => void;
  /** null は文書を替えたときに画像の許可を捨てる。URL は主プロセスが発行する。 */
  allowImage(path: string | null): Promise<string>;
}
declare global { interface Window { mdkitNative?: MdkitNative } }
