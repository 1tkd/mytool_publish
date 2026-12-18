import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const local = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
export default defineConfig(({ command }) => ({
  root: local("./app/"),
  base: "./",
  publicDir: false,
  // lib 形式のビルドは `process.env.NODE_ENV` を置き換えない（ライブラリ向けの既定）。単体版は画面だけで動く
  // アプリなので、置き換えないと React などの `process` 参照で起動直後に落ちる（Electron で真っ白になった）。
  define: command === "build" ? { "process.env.NODE_ENV": JSON.stringify("production") } : {},
  plugins: [react(), {
    name: "mdkit-html",
    // 開発時の React refresh はインラインの preamble を持つ。配布物の CSP は外さない。
    transformIndexHtml: { order: "pre", handler: (html) => command === "serve" ? html.replace(/\s*<meta http-equiv="Content-Security-Policy"[^>]*>/, "") : html },
    generateBundle() {
      const html = readFileSync(local("./app/index.html"), "utf8")
        .replace('<script type="module" src="./main.tsx"></script>', '<link rel="stylesheet" href="./mdkit.css">\n  <script src="./mdkit.js" defer></script>');
      this.emitFile({ type: "asset", fileName: "index.html", source: html });
    },
  }],
  build: {
    outDir: local("./dist/"), emptyOutDir: true, modulePreload: false,
    lib: { entry: local("./app/main.tsx"), name: "Mdkit", formats: ["iife"], fileName: () => "mdkit.js", cssFileName: "mdkit" },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
}));
