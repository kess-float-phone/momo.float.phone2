// 共創底圖切片：把 manuscript.webp 拆成「牆面」和「稿紙（去背）」，稿紙才能跟著畫面高度拉長。
// 用法：node scripts/cocreate-paper-slices.mjs
// 白天用 manuscript.webp 產出 wall.webp、paper.webp；
// 夜晚用另一張 manuscript-dark.webp 產出 wall-dark.webp、paper-dark.webp。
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

async function slice(source, suffix) {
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
  await sharp(wall, { raw: { width: W, height: H, channels: 3 } }).resize(OUT).webp({ quality: 92 }).toFile(`${DIR}wall${suffix}.webp`);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><g fill="#fff" transform="scale(${K})">${PAPERS.map((p) => `<polygon points="${p.join(" ")}"/>`).join("")}</g></svg>`;
  const mask = await sharp(Buffer.from(svg)).ensureAlpha().extractChannel(3).raw().toBuffer();
  const top = px(280), h = px(1115) - top;
  const out = Buffer.alloc(W * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) {
    const j = (y + top) * W + x, i = j * 3, q = (y * W + x) * 4, m = mask[j] / 255;
    // 紙以外只留陰影：比牆暗多少，就蓋多少
    const lum = (r[i] + r[i + 1] + r[i + 2]) / (behind[i] + behind[i + 1] + behind[i + 2]);
    const edge = Math.min(1, y / 20, (h - 1 - y) / 20);
    const shadow = Math.min(0.55, Math.max(0, 1 - lum - 0.008) * edge);
    const alpha = m + (1 - m) * shadow;
    for (let c = 0; c < 3; c++) {
      out[q + c] = alpha ? Math.round((r[i + c] * m + [52, 72, 62][c] * (1 - m) * shadow) / alpha) : 0;
    }
    out[q + 3] = Math.round(alpha * 255);
  }
  await sharp(out, { raw: { width: W, height: h, channels: 4 } }).resize(OUT).webp({ quality: 82, alphaQuality: 90 }).toFile(`${DIR}paper${suffix}.webp`);
}

// 夜晚版：紙疊的形狀不一樣，輪廓直接從圖裡描（右邊、下面的牆很暗，一眼分得開；左上有光照到牆，用量好的邊）
async function sliceNight(source) {
  const r = await load(source);
  const lum = (x, y) => { const i = (y * W + x) * 3; return 0.3 * r[i] + 0.59 * r[i + 1] + 0.11 * r[i + 2]; };
  const y0 = px(289), y1 = px(1108), LIT = 1100;
  const hit = new Uint8Array(W * H);
  const cornerTop = (x) => (x < 34 ? Infinity : x < 63 ? 686 : x < 74 ? 656 : 644 + (x - 74) * 0.017);
  for (let y = 630; y < 2340; y++) for (let x = 0; x < W; x++) {
    hit[y * W + x] = y < LIT && x < 500 ? (y >= cornerTop(x) && x >= 34 + (y - 686) * 0.005 ? 1 : 0) : (lum(x, y) > 80 ? 1 : 0);
  }
  // 紙與紙之間的暗縫不能破洞：左右、上下都夾在紙裡的才算紙
  const rows = new Uint8Array(W * H), solid = Buffer.alloc(W * H);
  for (let y = 0; y < H; y++) {
    let a = -1, b = -1;
    for (let x = 0; x < W; x++) if (hit[y * W + x]) { if (a < 0) a = x; b = x; }
    if (a >= 0) rows.fill(1, y * W + a, y * W + b + 1);
  }
  for (let x = 0; x < W; x++) {
    let a = -1, b = -1;
    for (let y = 0; y < H; y++) if (hit[y * W + x]) { if (a < 0) a = y; b = y; }
    if (a >= 0) for (let y = a; y <= b; y++) if (rows[y * W + x]) solid[y * W + x] = 255;
  }
  const mask = await sharp(solid, { raw: { width: W, height: H, channels: 1 } }).blur(0.7).extractChannel(0).raw().toBuffer();

  // 底圖的紙比選定的整頁圖暗一階、牆亮一階，各自調回來（量過 21 個點，比例一致）
  // 亮過頭的地方整體收，不逐色收，紙才不會變灰
  const GAIN = [1.29, 1.32, 1.38];
  const softness = (i) => { const l = 0.3 * r[i] * GAIN[0] + 0.59 * r[i + 1] * GAIN[1] + 0.11 * r[i + 2] * GAIN[2]; return l > 195 ? (195 + (l - 195) * 0.56) / l : 1; };
  const wallTone = (v) => Math.max(0, v - 7 * Math.max(0, 1 - v / 140));

  const edgeRow = (from, to) => {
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
  const above = edgeRow(y0 - 14, y0), below = edgeRow(y1, y1 + 14);
  // 畫面很矮（鍵盤打開）時這一段會露出來：往下很快化開，不留一條一條的光
  const soft = new Float32Array(W * 3);
  for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
    let sum = 0, n = 0;
    for (let d = -220; d <= 220; d += 5) { sum += above[Math.min(W - 1, Math.max(0, x + d)) * 3 + c]; n++; }
    soft[x * 3 + c] = sum / n;
  }
  const wall = Buffer.alloc(r.length), behind = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
    const i = (y * W + x) * 3 + c, t = Math.min(1, Math.max(0, (y - y0) / 700)); // 光在紙的上半就收掉
    const blend = Math.min(1, Math.max(0, (y - y0) / 170));
    behind[i] = (above[x * 3 + c] * (1 - blend) + soft[x * 3 + c] * blend) * (1 - t) + below[x * 3 + c] * t;
    const m = y < y0 - 14 || y > y1 + 14 ? 0 : y < y0 ? (y - y0 + 14) / 14 : y > y1 ? 1 - (y - y1) / 14 : 1;
    wall[i] = Math.round(wallTone(r[i] * (1 - m) + (behind[i] + (Math.random() - 0.5) * 2) * m));
  }
  await sharp(wall, { raw: { width: W, height: H, channels: 3 } }).resize(OUT).webp({ quality: 92 }).toFile(`${DIR}wall-dark.webp`);

  const top = px(285), h = px(1110) - top, out = Buffer.alloc(W * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < W; x++) {
    const i = ((y + top) * W + x) * 3, q = (y * W + x) * 4, m = mask[(y + top) * W + x] / 255;
    const ratio = (r[i] + r[i + 1] + r[i + 2]) / (behind[i] + behind[i + 1] + behind[i + 2]);
    const edge = Math.min(1, y / 20, (h - 1 - y) / 40);
    const shadow = Math.min(0.75, Math.max(0, 1 - ratio - 0.06) * edge);
    const alpha = m + (1 - m) * shadow, k = softness(i);
    for (let c = 0; c < 3; c++) out[q + c] = alpha ? Math.min(255, Math.round((r[i + c] * GAIN[c] * k * m + [8, 12, 9][c] * (1 - m) * shadow) / alpha)) : 0;
    out[q + 3] = Math.round(alpha * 255);
  }
  await sharp(out, { raw: { width: W, height: h, channels: 4 } }).resize(OUT).webp({ quality: 88, alphaQuality: 90 }).toFile(`${DIR}paper-dark.webp`);
}

// 不指定就兩套都做：node scripts/cocreate-paper-slices.mjs [day|night]
if (process.argv[2] !== "night") await slice(`${DIR}manuscript.webp`, "");
if (process.argv[2] !== "day") await sliceNight(`${DIR}manuscript-dark.webp`);
