// components/strategy/strategy-cutout.ts — 把頭像融進攻略本的底圖（純像素計算，不碰畫面）。
// 背景單純的照片：推估原本背景每一處的顏色，整張照比例調成底圖那個位置的顏色。背景跟底圖同色看不出邊，
//   衣服和皮膚的深淺都還在；確定是背景的地方才變透明（往下捲時才不會跟底圖錯開）。
// 背景複雜或很暗的照片：越靠外圍越只留細節、明暗交給底圖，像印在霧面紙上，沒有框。
// 照片到底了，衣服往下延伸一段再淡掉，不會像被切斷。

export type Rgb = [number, number, number];

/** 跟背景差多少（比例）以內算背景 */
const SOLID = 0.07;
/** 背景裡差一點點的（原本就有的淡影子）慢慢變不透明，不會冒出一塊邊 */
const veil = (differs: number) => smooth(0.002, 0.036, differs);

export const smooth = (from: number, to: number, value: number) => {
    const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
    return t * t * (3 - 2 * t);
};

/** 每做完一段讓畫面喘口氣，動畫和點按才不會卡住 */
const rest = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/** 用四周的背景推估每一處的底色（平面）：回傳每個顏色的 [常數, 往右, 往下] */
function fitGround(data: Uint8ClampedArray, w: number, h: number, base: Rgb): number[][] {
    const inset = Math.round(Math.min(w, h) * 0.02);
    let points: [number, number, number][] = [];
    const add = (x: number, y: number) => {
        const p = (y * w + x) * 4;
        if (Math.hypot(data[p] - base[0], data[p + 1] - base[1], data[p + 2] - base[2]) < 42) points.push([x / w, y / h, p]);
    };
    for (let k = 0; k <= 80; k += 1) {
        add(Math.round(inset + (w - 1 - inset * 2) * k / 80), inset);
        const y = Math.round(inset + (h - 1 - inset * 2) * k / 80);
        add(inset, y);
        add(w - 1 - inset, y);
    }
    let planes = base.map(v => [v, 0, 0]);
    for (let round = 0; round < 4 && points.length >= 30; round += 1) {
        // 最小平方：解 3×3
        const s = [0, 0, 0, 0, 0, 0];
        for (const [x, y] of points) { s[0] += 1; s[1] += x; s[2] += y; s[3] += x * x; s[4] += x * y; s[5] += y * y; }
        // 只有一條邊的時候會解不穩，補一點往平的方向拉
        s[3] += 0.6; s[5] += 0.6;
        const det = s[0] * (s[3] * s[5] - s[4] * s[4]) - s[1] * (s[1] * s[5] - s[4] * s[2]) + s[2] * (s[1] * s[4] - s[3] * s[2]);
        if (Math.abs(det) < 1e-6) break;
        planes = [0, 1, 2].map(c => {
            let a = 0, b = 0, d = 0;
            for (const [x, y, p] of points) { a += data[p + c]; b += data[p + c] * x; d += data[p + c] * y; }
            return [
                (a * (s[3] * s[5] - s[4] * s[4]) - s[1] * (b * s[5] - s[4] * d) + s[2] * (b * s[4] - s[3] * d)) / det,
                (s[0] * (b * s[5] - s[4] * d) - a * (s[1] * s[5] - s[4] * s[2]) + s[2] * (s[1] * d - b * s[2])) / det,
                (s[0] * (s[3] * d - b * s[4]) - s[1] * (s[1] * d - b * s[2]) + a * (s[1] * s[4] - s[3] * s[2])) / det,
            ];
        });
        const kept = points.filter(([x, y, p]) => [0, 1, 2].every(c => Math.abs(data[p + c] - planes[c][0] - planes[c][1] * x - planes[c][2] * y) < 24 - round * 4));
        if (kept.length < 30) break;
        points = kept;
    }
    return planes;
}

/** 橫直各跑一次的平均：壓掉照片的雜點和壓縮格子，判斷是不是背景才不會一塊一塊 */
function boxBlur(values: Float32Array, w: number, h: number, r: number): Float32Array {
    const mid = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) {
        let sum = 0;
        for (let i = -r; i <= r; i += 1) sum += values[y * w + Math.max(0, Math.min(w - 1, i))];
        for (let x = 0; x < w; x += 1) {
            mid[y * w + x] = sum / (r * 2 + 1);
            sum += values[y * w + Math.min(w - 1, x + r + 1)] - values[y * w + Math.max(0, x - r)];
        }
    }
    for (let x = 0; x < w; x += 1) {
        let sum = 0;
        for (let i = -r; i <= r; i += 1) sum += mid[Math.max(0, Math.min(h - 1, i)) * w + x];
        for (let y = 0; y < h; y += 1) {
            out[y * w + x] = sum / (r * 2 + 1);
            sum += mid[Math.min(h - 1, y + r + 1) * w + x] - mid[Math.max(0, y - r) * w + x];
        }
    }
    return out;
}

export type Figure = {
    /** 照片，已縮放到要擺的大小 */
    data: Uint8ClampedArray;
    w: number;
    h: number;
    /** 底圖在那個位置的顏色，高度是 h + tail */
    scene: Uint8ClampedArray;
    /** 照片到底之後往下延伸幾行 */
    tail: number;
    faceX: number;
    faceY: number;
};

/** 照片到底之後的那幾行：拿最底下幾行往下帶，越往下越糊，看起來是衣服順著淡出去 */
function drag(values: Float32Array, w: number, h: number, tail: number): Float32Array {
    const out = new Float32Array(w * tail);
    const sums = new Float64Array(w + 1);
    const depth = Math.min(6, h);
    for (let x = 0; x < w; x += 1) {
        let v = 0;
        for (let k = 1; k <= depth; k += 1) v += values[(h - k) * w + x];
        sums[x + 1] = sums[x] + v / depth;
    }
    for (let y = 0; y < tail; y += 1) {
        const r = Math.round(1 + y * 0.25);
        const left = 1 - 0.85 * smooth(0, tail * 0.6, y);
        for (let x = 0; x < w; x += 1) {
            const a = Math.max(0, x - r);
            const b = Math.min(w, x + r + 1);
            out[y * w + x] = (sums[b] - sums[a]) / (b - a) * left;
        }
    }
    return out;
}

/** 背景單純的照片 */
export async function blendPlain({ data, w, h, scene, tail, faceY }: Figure, base: Rgb): Promise<Uint8ClampedArray> {
    const rows = h + tail;
    const out = new Uint8ClampedArray(w * rows * 4);
    const planes = fitGround(data, w, h, base);
    const off = new Float32Array(w * h);
    const signed = [0, 1, 2].map(() => new Float32Array(w * h));
    for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
            const p = y * w + x;
            for (let c = 0; c < 3; c += 1) {
                const ground = Math.max(base[c] - 34, Math.min(255, Math.min(base[c] + 34, planes[c][0] + planes[c][1] * x / w + planes[c][2] * y / h)));
                signed[c][p] = data[p * 4 + c] / Math.max(1, ground) - 1;
            }
            off[p] = Math.max(Math.abs(signed[0][p]), Math.abs(signed[1][p]), Math.abs(signed[2][p]));
        }
    }
    await rest();
    // 差很多的（髮絲）照原樣；差一點點的只看附近同類的平均，照片的雜點和壓縮格子就不會一塊一塊浮出來
    const near = off.map(v => v > SOLID * 1.4 ? 0 : 1);
    const weight = boxBlur(near, w, h, 9);
    const calm: Float32Array[] = [];
    for (const s of signed) {
        calm.push(boxBlur(s.map((v, p) => v * near[p]), w, h, 9).map((v, p) => v / Math.max(0.001, weight[p])));
        await rest();
    }
    const apart = off.map((v, p) => near[p] ? Math.max(Math.abs(calm[0][p]), Math.abs(calm[1][p]), Math.abs(calm[2][p])) : v);

    // 從上緣和臉以上的兩側往內找背景
    const chin = Math.min(0.9, faceY + 0.24 * Math.min(w, h) / h);
    const outside = new Uint8Array(w * h);
    const queue: number[] = [];
    const visit = (p: number) => { if (!outside[p] && apart[p] < SOLID) { outside[p] = 1; queue.push(p); } };
    for (let x = 0; x < w; x += 1) visit(x);
    for (let y = 0; y < h * chin; y += 1) { visit(y * w); visit(y * w + w - 1); }
    while (queue.length > 0) {
        const p = queue.pop()!;
        const x = p % w;
        if (x > 0) visit(p - 1);
        if (x < w - 1) visit(p + 1);
        if (p >= w) visit(p - w);
        if (p < (h - 1) * w) visit(p + w);
    }
    await rest();
    // 背景用平均過的顏色，人物留著原本的細節
    for (let p = 0; p < w * h; p += 1) {
        if (!outside[p]) continue;
        const own = smooth(SOLID * 0.7, SOLID * 1.4, off[p]);
        for (const [c, s] of signed.entries()) s[p] = s[p] * own + calm[c][p] * (1 - own);
    }
    await rest();
    const below = signed.map(s => drag(s, w, h, tail));
    for (let y = 0; y < rows; y += 1) {
        const past = y >= h;
        const from = past ? below : signed;
        for (let x = 0; x < w; x += 1) {
            const p = (past ? y - h : y) * w + x;
            const q = (y * w + x) * 4;
            const differs = past ? Math.max(Math.abs(from[0][p]), Math.abs(from[1][p]), Math.abs(from[2][p])) : off[p];
            const alpha = past ? veil(differs) : outside[p] ? veil(apart[p]) : 1;
            if (alpha < 0.01) continue;
            const r = (1 + from[0][p]) * scene[q];
            const g = (1 + from[1][p]) * scene[q + 1];
            const b = (1 + from[2][p]) * scene[q + 2];
            // 太鮮豔的收一點，跟霧面底接得起來
            const grey = r * 0.3 + g * 0.59 + b * 0.11;
            const fade = 0.08 * Math.min(1, differs / 0.2);
            // 半透明的地方先扣掉底色，疊回底圖時剛好是原本的顏色
            out[q] = (r + (grey - r) * fade - scene[q] * (1 - alpha)) / alpha;
            out[q + 1] = (g + (grey - g) * fade - scene[q + 1] * (1 - alpha)) / alpha;
            out[q + 2] = (b + (grey - b) * fade - scene[q + 2] * (1 - alpha)) / alpha;
            out[q + 3] = alpha * 255;
        }
    }
    return out;
}

/** 背景複雜或整張偏暗的照片 */
export async function blendBusy({ data, w, h, scene, tail, faceX, faceY }: Figure): Promise<Uint8ClampedArray> {
    const out = new Uint8ClampedArray(w * (h + tail) * 4);
    const light = new Float32Array(w * h);
    for (let p = 0; p < w * h; p += 1) light[p] = (data[p * 4] * 0.3 + data[p * 4 + 1] * 0.59 + data[p * 4 + 2] * 0.11 + 10) / 265;
    const reach = Math.min(w, h);
    const r = Math.round(reach * 0.13);
    const around = boxBlur(boxBlur(light, w, h, r), w, h, r);
    await rest();
    for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
            const p = y * w + x;
            const q = p * 4;
            const far = Math.hypot((x - faceX * w) / (reach * 0.62), (y - faceY * h) / (reach * 0.78));
            // 臉附近保留多一點原本的明暗，往外只剩細節
            const own = 0.62 * (1 - smooth(0.25, 1, far));
            const sharp = Math.min(1.12, light[p] / (Math.pow(around[p], 1 - own) * Math.pow(0.86, own)));
            const tone = 1 + (sharp - 1) * (1 - 0.55 * smooth(0.35, 0.95, far));
            const grey = light[p] * 265 - 10;
            for (let c = 0; c < 3; c += 1) {
                // 顏色只留一點，跟著底圖走
                const tint = 1 + (data[p * 4 + c] - grey) / Math.max(70, grey + 40) * (0.2 + own * 0.5);
                out[q + c] = scene[q + c] * (0.28 + 0.72 * tone) * tint;
            }
            // 照片的四邊都要化掉，臉貼著邊也看不到切線
            const edge = smooth(0, 0.24, y / h) * smooth(0, 0.3, 1 - y / h) * smooth(0, 0.26, x / w) * smooth(0, 0.26, 1 - x / w);
            out[q + 3] = 255 * edge * (1 - smooth(0.6, 1.15, far));
        }
    }
    return out;
}
