import { createRoot } from "react-dom/client";
import { StrictMode } from "react";
import { App } from "./App.tsx";

// Editor 自身が StrictMode の再作成にも対応する。初回のファイル引数は 1 度だけ受け取る。
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
