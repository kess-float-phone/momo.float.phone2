// 把 drawInkScene 算好的墨線和圖章畫到畫布上。
import { INK_STAMPS } from "./map-ink-stamps";
import type { InkScene, InkTone } from "./map-ink";

/** 墨的顏色，跟圖章同一支筆；land 是陸地比海深的那一點點 */
const INK: Record<InkTone, string> = {
  land: "rgba(104,72,38,.055)", ink: "rgba(48,37,26,.86)", hatch: "rgba(60,46,32,.6)", faint: "rgba(72,56,41,.55)", paper: "#c9ae86",
};

export function paintInkScene(ctx: CanvasRenderingContext2D, scene: InkScene, stamps: CanvasImageSource) {
  for (const layer of scene.layers) {
    ctx.fillStyle = INK[layer.tone];
    const path = new Path2D(layer.d);
    ctx.fill(path);
    if (layer.tone === "land") {
      // 岸邊往內慢慢淡掉的褐色
      ctx.save();
      ctx.clip(path);
      ctx.lineJoin = "round";
      ctx.strokeStyle = "rgba(96,62,28,.022)";
      for (const width of [44, 30, 18, 9]) { ctx.lineWidth = width; ctx.stroke(path); }
      ctx.restore();
    }
  }
  for (const spot of scene.stamps) {
    const { at: [sx, sy, w, h], shape, kind } = INK_STAMPS[spot.name];
    ctx.save();
    ctx.translate(spot.x, spot.y);
    ctx.scale(spot.scale, spot.scale);
    ctx.translate(-w / 2, -h);
    if (shape.length) {
      // 先擦掉後面的墨，再補回陸地的底色，然後蓋章
      const body = new Path2D(`M${shape.reduce((d, v, i) => d + (i ? (i % 2 ? " " : "L") : "") + v, "")}Z`);
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = "#000";
      ctx.fill(body);
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = INK.land;
      ctx.fill(body);
    }
    if (kind === "isle") ctx.globalAlpha = 0.96;
    ctx.drawImage(stamps, sx, sy, w, h, 0, 0, w, h);
    ctx.restore();
  }
}
