import { kindOf } from "../core/diagramKinds.ts";
import { drawSvg } from "./mermaid.tsx";

export type SaveFile = (name: string, data: Blob) => Promise<void>;
/** 画面の「保存」に任せる（ブラウザと exe は、保存先を聞くかダウンロードに置く）。 */
export const browserSave: SaveFile = async (name, data) => {
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.href = url; link.download = name;
  link.click();
  // 書き終わる前に捨てると、空のファイルになる。
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

const SCALE = 2;
/** これより大きい画像は、ブラウザが描けずに真っ白になる。 */
const MAX_SIDE = 16_000, MAX_AREA = 200_000_000;

async function png(svg: string, width: number, height: number): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(SCALE, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_AREA / (width * height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d")!;
    // 透明のままだと、黒い背景に貼ったときに文字が読めない。
    context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("画像にできませんでした")), "image/png"));
  } finally { URL.revokeObjectURL(url); }
}

/** 図を 1 枚のファイルにする。紙や資料に貼る物なので、画面が暗い配色でも明るい配色で書き出す。 */
export async function exportDiagram(code: string, type: "svg" | "png", save: SaveFile = browserSave): Promise<void> {
  const { svg, width, height } = await drawSvg(code, false);
  const name = `${kindOf(code)?.label.replace(/[\\/:*?"<>|]/g, " ") ?? "図"}.${type}`;
  await save(name, type === "png" ? await png(svg, width, height) : new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n', svg], { type: "image/svg+xml" }));
}
