import { createRoot } from "react-dom/client";
import { StrictMode } from "react";
import { App } from "./App.tsx";
import { applyTheme } from "./themes.ts";

// 最初の描画で別の色がちらつかないように、画面を作る前に入れる。
applyTheme();

// Editor 自身が StrictMode の再作成にも対応する。初回のファイル引数は 1 度だけ受け取る。
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
