import { readPref } from "../src/react/prefs.ts";

/** 画面の色。CSS では `--background` のように使う。 */
export interface ThemeColors {
  background: string; foreground: string;
  /** 帯・見出し行・コードの地 */
  muted: string; "muted-foreground": string;
  /** 選択中・指している物の地 */
  accent: string; border: string;
  /** リンクと記法の色 */
  primary: string; ring: string;
  /** 表の追加・削除の見本 */
  "mdk-add": string; "mdk-remove": string;
  /** コメントの印・吹き出し・矢印 */
  "mdk-comment": string;
}
export interface Theme { id: string; name: string; dark: boolean; colors: ThemeColors }

/** テーマを足すときは、ここに 1 件書く。設定画面の一覧にもそのまま出る。 */
export const themes: Theme[] = [
  { id: "light", name: "通常（明るい）", dark: false, colors: {
    background: "#ffffff", foreground: "#1f2328", muted: "#f4f6f8", "muted-foreground": "#59636e", accent: "#e5edf7", border: "#d0d7de",
    primary: "#0969da", ring: "#0969da", "mdk-add": "#0969da", "mdk-remove": "#d1242f", "mdk-comment": "#9a6700" } },
  { id: "dark", name: "ダーク", dark: true, colors: {
    background: "#161b22", foreground: "#e6edf3", muted: "#212830", "muted-foreground": "#a7b0bb", accent: "#293b51", border: "#3d444d",
    primary: "#79c0ff", ring: "#58a6ff", "mdk-add": "#58a6ff", "mdk-remove": "#ff7b72", "mdk-comment": "#d4a72c" } },
];
export const SYSTEM_THEME = "system";

/** 覚えた ID が一覧に無ければ（外したテーマなど）、OS の明暗に合わせる。 */
export function themeOf(id: string | null, systemDark: boolean): Theme {
  return themes.find((theme) => theme.id === id) ?? themes.find((theme) => theme.dark === systemDark)!;
}

export function applyTheme(): void {
  const id = readPref("theme");
  const theme = themeOf(id, matchMedia("(prefers-color-scheme: dark)").matches);
  const root = document.documentElement;
  for (const [name, value] of Object.entries(theme.colors)) root.style.setProperty(`--${name}`, value);
  root.style.colorScheme = theme.dark ? "dark" : "light";
  // Mermaid の図はこの印で明暗を選ぶ。
  root.classList.toggle("dark", theme.dark);
  void window.mdkitNative?.setTheme(themes.some((item) => item.id === id) ? theme.dark ? "dark" : "light" : "system");
}
