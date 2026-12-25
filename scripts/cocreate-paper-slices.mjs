// 共創底圖切片：把 manuscript.webp 拆成「牆面」和「稿紙（去背）」，稿紙才能跟著畫面高度拉長。
// 用法：node scripts/cocreate-paper-slices.mjs
//   manuscript.webp      -> wall.webp、paper.webp
//   manuscript-dark.webp -> wall-dark.webp、paper-dark.webp（還沒有這張時，先把白天那張壓暗頂著）
// 夜晚圖的稿紙位置要跟白天那張一樣；補進檔案後重跑一次就換好，不用改程式。
import fs from "node:fs";
import sharp from "sharp";

const DIR = "public/art/cocreate/";
const W = 1290, H = 2795, K = W / 600; // 座標都用寬 600 的單位
const px = (v) => Math.round(v * K);
const OUT = { width: 1206 };

async function load(file) {
  return sharp(file).resize(W, H, { fit: "cover" }).removeAlpha().raw().toBuffer();
}

const PAPERS = [
  [[15, 311.6], [585.8, 310.9], [587.6, 1084.3], [17, 1084.8]],
  [[24.6, 293.4], [282, 307], [568.3, 288], [571, 320], [24.4, 320]],
  [[4.6, 324.4], [40, 324], [40, 1070.4], [3.8, 1070.6], [12, 700]],
  [[560, 329], [599.3, 329.4], [589.6, 640], [600, 1062], [560, 1068]],
];

async function slice(source, suffix, dim) {
  const r = await load(source);
  const y0 = px(278), y1 = px(1122), fade = 14;
  const rowAverage = (from, to) => {
    const out = new Float32Array(W * 3);
    for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
      let sum = 0, n = 0;
      for (let y = from; y < to; y++) for (let d = -12; d <= 12; d += 3) {
        sum += r[(y * W + Math.min(W - 1, Math.max(0, x + d))) * 3 + c];
        n++;
      }
      out[x * 3 + c] = sum / n;
    }
    return out;
  };
  const above = rowAverage(y0 - fade, y0), below = rowAverage(y1, y1 + fade);

  // 稿紙那一段的牆，用上下兩排的顏色補起來
  const wall = Buffer.from(r), behind = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
    const i = (y * W + x) * 3 + c, t = Math.min(1, Math.max(0, (y - y0) / (y1 - y0)));
    behind[i] = above[x * 3 + c] * (1 - t) + below[x * 3 + c] * t;
    if (y < y0 - fade || y > y1 + fade) continue;
    const m = y < y0 ? (y - y0 + fade) / fade : y > y1 ? 1 - (y - y1) / fade : 1;
    wall[i] = Math.round(r[i] * (1 - m) + (behind[i] + (Math.random() - 0.5) * 1.6) * m);
  }
  if (dim) for (let i = 0; i < wall.length; i++) wall[i] = Math.round(wall[i] * 0.14 + [9, 18, 37][i % 3] * 0.86);
  await sharp(wall, { raw: { width: W, height: H, channels: 3 } }).resize(OUT).webp({ quality: 92 }).toFile(`${DIR}wall${suffix}.webp`);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><g fill="#fff" transform="scale(${K})">${PAPERS.map((p) => `<polygon points="${p.join(" ")}"/>`).join("")}</g></svg>`;
  const mask = await sharp(Buffer.from(svg)).ensureAlpha().extractChannel(3).raw().toBuffer();
  const top = px(280), h = px(1115) - top, dark = suffix !== "";
  const out = Buffer.alloc(W * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) {
    const j = (y + top) * W + x, i = j * 3, q = (y * W + x) * 4, m = mask[j] / 255;
    // 紙以外只留陰影：比牆暗多少，就蓋多少
    const lum = (r[i] + r[i + 1] + r[i + 2]) / (behind[i] + behind[i + 1] + behind[i + 2]);
    const edge = Math.min(1, y / 20, (h - 1 - y) / 20);
    const shadow = Math.min(dim ? 0.7 : 0.55, Math.max(0, 1 - lum - 0.008) * edge * (dim ? 1.8 : 1));
    const alpha = m + (1 - m) * shadow;
    for (let c = 0; c < 3; c++) {
      const paper = dim ? r[i + c] * 0.18 + [18, 31, 56][c] * 0.82 : r[i + c];
      const shade = (dark ? [3, 8, 18] : [52, 72, 62])[c];
      out[q + c] = alpha ? Math.round((paper * m + shade * (1 - m) * shadow) / alpha) : 0;
    }
    out[q + 3] = Math.round(alpha * 255);
  }
  await sharp(out, { raw: { width: W, height: h, channels: 4 } }).resize(OUT).webp({ quality: dark ? 92 : 82, alphaQuality: 90 }).toFile(`${DIR}paper${suffix}.webp`);
}

const night = `${DIR}manuscript-dark.webp`;
await slice(`${DIR}manuscript.webp`, "", false);
if (fs.existsSync(night)) await slice(night, "-dark", false);
else await slice(`${DIR}manuscript.webp`, "-dark", true);
