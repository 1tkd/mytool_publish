export interface MdkitNative {
  openFileDialog(): Promise<string | null>;
  openFolderDialog(): Promise<string | null>;
  listDir(path: string): Promise<{ name: string; kind: "file" | "folder" }[]>;
  readFile(path: string): Promise<Uint8Array>;
  writeText(path: string, bytes: Uint8Array, expectedSha256: string): Promise<{ ok: boolean; conflict?: boolean }>;
  createFile(folder: string, name: string, bytes: Uint8Array): Promise<string>;
  openExternal(url: string): Promise<void>;
  initialFile(): Promise<string | null>;
  onOpenFile(cb: (path: string) => void): () => void;
  /** null は文書を替えたときに画像の許可を捨てる。URL は主プロセスが発行する。 */
  allowImage(path: string | null): Promise<string>;
}
declare global { interface Window { mdkitNative?: MdkitNative } }
