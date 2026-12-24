# mdkit

Markdown の表示と編集のための部品集。CommonMark と GFM の表、タスクリスト、脚注に対応する。日本語の表示では全角文字の間の折り返しを詰める。編集用の構文木にはこの変換を掛けず、元の改行を守る。

`src/react/MarkdownView.tsx` が表示を受け持つ。生の HTML は構文木と許可リストを経由する。外部の画像は利用者が「表示」を押すまで読まない。Mermaid は殻が許可した場合だけ描き、生成した SVG は画像として出す。テーマの CSS 変数が無い環境でも既定の色で読める。

`src/host.ts` の `MdHost` でファイルやブラウザの操作を渡す。相対パスの解決、画像 URL、移動、外部リンク、通知、任意の保存口を持つ。行き先の ID は不透明とし、履歴と「戻る」は殻で持つ。外部リンクを開けなければ URL を添えて通知する。殻はその URL を選択・コピーできる通知を用意する。本文は `.md-body` の要素で囲む。見出しへのスクロールは `MarkdownView` の `onHash` で殻のスクロール枠へ委ねる。

保存時は、復号した本文を改行の正規化前に SHA-256 で記録する。保存口が無い殻は読むだけとする。未変更ブロックの元の文字と区切りは `preserveUnchanged` で残せる。

`src/core/formats/index.ts` は Markdown / Textile / Redmine を判別し、相互に変換する。Textile は HTML の文字列から構文木へ変換するだけで DOM に入れない。表せない記法は警告を返す。Markdown 同士の変換は元の本文をそのまま返す。

Node.js 22 の型除去に対応した環境で `npm test` を実行する。core は React と DOM に依存しない。各依存は上位の `node_modules`、またはこのフォルダで準備する。

`MdWorkspace` は文書の ID・本文・保存元・MdHost と `view` / `split` / `rich` / `source` を受ける。ソースは CodeMirror、直接編集は Milkdown。並べては源の行から表示へ同期する。未保存の本文は ID ごとのメモリの下書きに置く。保存の競合では上書きせず、読み直しか本文のコピーを選べる。直接編集の保存には未変更ブロックの保持を掛ける。保存できた本文をエディタへ入れ直さず、選択とスクロールを保つため。

## 単体版を使う

主に配るのは Electron の exe 版。zip を共有フォルダに置き、使う PC で展開して `mdkit-win32-x64/mdkit.exe` を開く。
フォルダを開くと、左に md / markdown / textile の木が出る。フォルダを開閉でき、境を引っ張ると幅が変わる。
md は「表示 / 並べて / 直接編集 / ソース」で使う。Textile は Markdown に変換した表示だけにし、警告と「md として別名で保存」を出す。
別名保存の候補は `資料.md`、同名があれば `資料 (2).md` のように提案する。名前は入力欄で変えられ、既存のファイルは置き換えない。
帯の「変換…」で貼り付けた本文の記法を変えられる。「Redmine 記法でコピー」「Textile でコピー」も使える。

exe へ md / textile をドラッグして起動することもできる。Windows の「プログラムから開く」で mdkit.exe を選ぶ関連付けは任意。
別の起動から渡した文書は同じ窓で開く。ファイルを直接開いたときは、その親フォルダが木の根になる。
文書の相対リンク・画像は、その文書のフォルダを起点に `..` もたどる。文書リンクの「戻る」は元の読んでいた位置へ戻す。
外部リンクは http / https だけを既定のブラウザで開く。画像を開く専用の口は、現在の文書から解いた画像だけを許可する。

保存の直前にファイルを読み直し、読んだときの本文の SHA-256 と違えば保存を止める。同じフォルダの一時ファイルへ書いてから置き換える。
UTF-8 の BOM と CRLF は保つ。UTF-16 / Shift_JIS も読めるが、変更して保存するときは「UTF-8 で保存し直す」の確認が必要。
新しいファイルは排他的に作り、同じ名前があれば断る。未保存の下書きは窓のメモリだけに置き、閉じる前には確認する。
本文の読み書きは 16 MiB まで。明暗は OS の配色に合わせる。

## 予備のブラウザ版

`dist/index.html` を Edge で開く（exe は今後の追加ではなく、上の配布物が主）。サーバは要らない。
「フォルダを開く」で許可したフォルダを根とし、相対のリンクと画像をたどる。根の外へは出ない。
「ファイルを開く」で 1 つだけ開いた場合は、相対のリンクと画像を解けないので、フォルダを開き直す。
File System Access API が使える場合は `createWritable` で保存し、直前に同じ本文の hash を照合する。
新規は `getFileHandle` で既存を確認してから作る。この API には排他的作成が無いため、別のアプリとの同時作成を厳密には防げない。
厳密に上書きを断る必要がある場合は exe 版を使う。

Firefox や会社のポリシーなどで API が無い・止められる場合は、ファイル入力（フォルダは `webkitdirectory`）で読み込む。
帯にその旨を出し、元のファイルは読むだけ。保存は同じ名前の Blob のダウンロードになる。ダウンロードした物を利用者が保管する。
UTF-8 以外の保存前の確認と CRLF の扱いは exe 版と同じ。

配布物は `index.html`、`mdkit.js`、`mdkit.css`。Mermaid の図の種類ごとのコードも JS 1 本にまとめた IIFE で、HTML の script に `type=module` は付けない。
CSP はインラインのスクリプトと eval を許可しない。ブラウザ版の自己読み込み用に script / style に `file:`、exe の画像に `mdkit-file:` を許可する。
Mermaid は実際にインラインスクリプトが止まるかを調べてから描く。`file://` と会社の Edge、exe の実画面は配る前に各環境で確認する。

## 公開用リポジトリでビルドする

Node.js 22 以降と npm を準備し、このフォルダの中身をリポジトリの根に置く。

```powershell
npm install
npm run build
npm test
```

`build` は `tsc --noEmit && vite build`。`dist/index.html` がブラウザ版。開発は `npm run dev`。
exe を作るときは、画面をビルドした後で次を実行する。

```powershell
cd electron
npm install
npm run package
pwsh -File ./make-zip.ps1
```

Electron は 45.8.2、packager は 20.3.1。`npm run package` が `../dist` を `electron/app` に写し、asar に入れて `electron/out/mdkit-win32-x64/` を作る。
`make-zip.ps1` はそのフォルダを `out/mdkit-win32-x64.zip` にまとめる。同名の zip は上書きしないので、必要なら `-Dest` で別名を指定する。
オフラインの package は `%LOCALAPPDATA%/electron/Cache` の同じ版の zip を探して使い、無ければ手順を出して止める。
開発起動は画面のビルド後に `electron` で `npm start`。画面は `mdkit://app/` から配り、dist の外へは出さない。
contextIsolation / sandbox / webSecurity は有効、Node は画面に渡さず、権限要求・画面遷移・webview を断る。開発者ツールのメニューは開発時だけ出す。

ライセンスは MIT（このフォルダの `LICENSE`）。使っている部品（React、Mermaid、Milkdown、CodeMirror、Electron など）も MIT か同等の緩いライセンス。個人のパス・鍵・設定や、開発用の node_modules / dist / electron/app / electron/out は写さない。

## テーマを足す

`app/themes.ts` の `themes` に 1 件足す。`id`・`name`・`dark`（明暗）・`colors` を書けば、設定画面の一覧に出る。
