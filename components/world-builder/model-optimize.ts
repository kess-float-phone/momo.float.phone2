// 築境 — 瀏覽器端模型最佳化（接替原服務端 npx gltf-transform 管線）。
// serverless 磁碟只讀且響應上限 6MB，減面/縮貼圖改在使用者瀏覽器完成：
// 質量旋鈕與原管線一致（同一個 meshoptimizer），且不消耗 Netlify 額度。

import { WebIO, type Document } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { weld, simplify } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";

export type OptimizeOptions = {
  /** 重拓撲保留比例 0~1（與 UI 滑塊一致）；0/1 或 undefined = 跳過減面 */
  ratio?: number;
  /** 貼圖最長邊，預設 512；0 = 不縮 */
  textureSize?: number;
  /** 含骨骼動畫的模型：跳過幾何操作（減面/焊接會破壞蒙皮），只縮貼圖 */
  hasAnimation?: boolean;
  onProgress?: (label: string) => void;
};

async function resizeTextures(doc: Document, maxSize: number): Promise<void> {
  for (const texture of doc.getRoot().listTextures()) {
    const image = texture.getImage();
    const mime = texture.getMimeType();
    if (!image || !/^image\/(png|jpe?g|webp)$/.test(mime)) continue;
    try {
      const bitmap = await createImageBitmap(new Blob([image.slice().buffer], { type: mime }));
      const { width, height } = bitmap;
      if (Math.max(width, height) <= maxSize) { bitmap.close(); continue; }
      const scale = maxSize / Math.max(width, height);
      const w = Math.max(1, Math.round(width * scale));
      const h = Math.max(1, Math.round(height * scale));
      const canvas = document_createCanvas(w, h);
      const ctx = canvas.getContext("2d");
      if (!ctx) { bitmap.close(); continue; }
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      const outBlob = await canvasToBlob(canvas, mime === "image/png" ? "image/png" : "image/jpeg", 0.9);
      if (!outBlob) continue;
      texture.setImage(new Uint8Array(await outBlob.arrayBuffer()));
      texture.setMimeType(outBlob.type);
    } catch {
      // 單張貼圖失敗不影響整體
    }
  }
}

function document_createCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function canvasToBlob(canvas: HTMLCanvasElement | OffscreenCanvas, type: string, quality: number): Promise<Blob | null> {
  if (canvas instanceof OffscreenCanvas) {
    return canvas.convertToBlob({ type, quality }).catch(() => null);
  }
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/** 最佳化 GLB blob：減面（動畫模型跳過）+ 貼圖縮到 maxSize。失敗時返回原 blob，不阻斷流程。 */
export async function optimizeModelBlob(blob: Blob, options: OptimizeOptions = {}): Promise<Blob> {
  const { ratio, textureSize = 512, hasAnimation = false, onProgress } = options;
  try {
    onProgress?.("解析模型…");
    const io = new WebIO().registerExtensions(ALL_EXTENSIONS);
    const doc = await io.readBinary(new Uint8Array(await blob.arrayBuffer()));

    if (!hasAnimation && ratio && ratio > 0 && ratio < 1) {
      onProgress?.("減面中…");
      await MeshoptSimplifier.ready;
      await doc.transform(
        weld(),
        simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.01 }),
      );
    }

    if (textureSize > 0) {
      onProgress?.("壓縮貼圖…");
      await resizeTextures(doc, textureSize);
    }

    onProgress?.("打包…");
    const out = await io.writeBinary(doc);
    // ArrayBuffer 複製，避免 SharedArrayBuffer 型別邊界問題
    return new Blob([out.slice().buffer], { type: "model/gltf-binary" });
  } catch (err) {
    console.warn("[WorldBuilder] 瀏覽器端模型最佳化失敗，使用原始模型:", err);
    return blob;
  }
}
