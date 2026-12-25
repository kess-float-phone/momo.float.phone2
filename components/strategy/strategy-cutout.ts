// components/strategy/strategy-cutout.ts — 把頭像融進攻略本的底圖（純像素計算，不碰畫面）。
// 背景單純的照片：推估原本背景每一處的顏色，整張照比例調成底圖那個位置的顏色。背景跟底圖同色看不出邊，
//   衣服和皮膚的深淺都還在；確定是背景的地方才變透明（往下捲時才不會跟底圖錯開）。
// 背景複雜或很暗的照片：越靠外圍越只留細節、明暗交給底圖，像印在霧面紙上，沒有框。
// 照片到哪裡，就在那之前用不規則的柔邊淡出；不往下補畫。

export type Rgb = [number, number, number];

/** 跟背景差多少（比例）以內算背景 */
const SOLID = 0.07;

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
    /** 底圖在那個位置的顏色 */
    scene: Uint8ClampedArray;
    faceX: number;
    faceY: number;
};

/** 純色插畫的髮絲與臉頰之間也可能露出背景。只消去從外側連通的同色區域。 */
function flatBackdrop(data: Uint8ClampedArray, w: number, h: number, base: Rgb): Uint8Array | null {
    const distance = (p: number) => Math.max(
        Math.abs(data[p * 4] - base[0]), Math.abs(data[p * 4 + 1] - base[1]), Math.abs(data[p * 4 + 2] - base[2]),
    );
    let hits = 0;
    const pad = Math.floor(w * 0.035);
    for (let i = 0; i < 40; i++) {
        const row = Math.floor(h * i / 100) * w;
        if (distance(row + pad) < 5) hits++;
        if (distance(row + w - 1 - pad) < 5) hits++;
    }
    if (hits < 62) return null;
    const bg = new Uint8Array(w * h);
    const todo = new Int32Array(w * h);
    let next = 0;
    const visit = (p: number) => {
        if (bg[p] || distance(p) > 15) return;
        bg[p] = 1;
        todo[next++] = p;
    };
    for (let y = 0; y < h; y++) {
        visit(y * w + pad);
        visit(y * w + w - 1 - pad);
    }
    for (let i = 0; i < next; i++) {
        const p = todo[i];
        if (p % w) visit(p - 1);
        if ((p + 1) % w) visit(p + 1);
        if (p >= w) visit(p - w);
        if (p + w < bg.length) visit(p + w);
    }
    return bg;
}

function photoSilhouette(off: Float32Array, w: number, h: number, chin: number) {
    const silhouette = new Float32Array(w * h);
    // 縮放後最外一列偶爾帶著白邊，不能把這條線當成人物的外緣。
    const inset = Math.max(1, Math.round(w * 0.01));
    const boundary = boxBlur(off, w, h, 2).map(v => smooth(0.063, 0.138, v));
    for (let y = 0; y < h; y += 1) {
        let left = 0, right = 0;
        for (let x = 0; x < w; x += 1) {
            const p = y * w + x;
            if (x >= inset) left = Math.max(left, boundary[p]);
            silhouette[p] = left;
        }
        for (let x = w - 1; x >= 0; x -= 1) {
            const p = y * w + x;
            if (x < w - inset) right = Math.max(right, boundary[p]);
            silhouette[p] = Math.min(silhouette[p], right);
        }
    }
    // 頸部下方輪廓向外延伸時才沿用上一行，避免淺色衣料被誤認為背景。
    const start = Math.floor(h * Math.max(0.47, chin - 0.09));
    const gap = Math.max(1, Math.round(h * 0.035));
    for (let x = 0; x < w; x += 1) {
        let edge = 0;
        for (let y = start; y < h; y += 1) {
            const p = y * w + x;
            if (silhouette[p - gap * w] < 0.25 && (y > h * 0.62 || x < w * 0.17 || x > w * 0.82)) edge = Math.max(edge, silhouette[p]);
            silhouette[p] = Math.max(silhouette[p], edge);
        }
    }
    // 沿領口延伸到肩膀時，內部的同色摺痕不該露出後面的景物。
    for (let y = start; y < h; y += 1) {
        const row = y * w;
        let left = 0, right = w - 1;
        while (left < w && silhouette[row + left] < 0.7) left += 1;
        while (right >= left && silhouette[row + right] < 0.7) right -= 1;
        if (right < left) continue;
        if (right > w * 0.90) right = w - 1;
        if (left < w * 0.04) left = 0;
        silhouette.fill(1, row + left, row + right + 1);
    }
    return silhouette;
}

/** 背景單純的照片 */
export async function blendPlain({ data, w, h, scene, faceY }: Figure, base: Rgb): Promise<Uint8ClampedArray> {
    const out = new Uint8ClampedArray(w * h * 4);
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

    // 由左右兩側往內找輪廓。髮絲和亮色衣服包住的部分，不因接近底色而變透明。
    const chin = Math.min(0.9, faceY + 0.24 * Math.min(w, h) / h);
    const backdrop = flatBackdrop(data, w, h, base);
    const silhouette = backdrop ? Float32Array.from(backdrop, v => 1 - v) : photoSilhouette(off, w, h, chin);
    const reach = Math.max(1, Math.round(Math.min(w, h) * 0.045));
    const fabric = backdrop ? null : boxBlur(silhouette, w, h, reach);
    const matte = boxBlur(silhouette, w, h, Math.max(1, Math.round(w / 100)));
    await rest();
    // 背景用平均過的明暗，不帶照片原本的偏色（不然會比底圖粉）；人物留著原本的細節
    for (let p = 0; p < w * h; p += 1) {
        if (matte[p] >= 0.99) continue;
        // 下巴以下多半是淺色衣服，摺痕照原樣
        const own = Math.max(smooth(SOLID * 0.7, SOLID * 1.4, off[p]), smooth(chin - 0.02, chin + 0.05, Math.floor(p / w) / h));
        const shade = calm[0][p] * 0.3 + calm[1][p] * 0.59 + calm[2][p] * 0.11;
        for (const s of signed) s[p] = s[p] * own + shade * (1 - own);
    }
    await rest();
    for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
            const p = y * w + x;
            const q = p * 4;
            const alpha = fabric
                ? Math.max(smooth(0.38, 0.76, fabric[p]), silhouette[p] * 0.86, smooth(0.27, 0.87, matte[p]))
                : 0.68 * silhouette[p] + 0.32 * matte[p];
            if (alpha < 0.01) continue;
            const r = (1 + signed[0][p]) * scene[q];
            const g = (1 + signed[1][p]) * scene[q + 1];
            const b = (1 + signed[2][p]) * scene[q + 2];
            // 太鮮豔的收一點，跟霧面底接得起來
            const grey = r * 0.3 + g * 0.59 + b * 0.11;
            const fade = 0.08 * Math.min(1, off[p] / 0.2);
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
export async function blendBusy({ data, w, h, scene, faceX, faceY }: Figure): Promise<Uint8ClampedArray> {
    const out = new Uint8ClampedArray(w * h * 4);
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

/** 頭（含頭髮）在照片裡的位置，都是比例 */
export type Head = { top: number; left: number; right: number };

/** 背景單純的照片量得出頭有多大：擺的時候才能縮到跟設計圖一樣 */
export function findHead(data: Uint8ClampedArray, w: number, h: number, base: Rgb, chin: number): Head | null {
    const step = Math.max(1, Math.round(w / 160));
    const cols = Math.ceil(w / step);
    const hits = new Float32Array(cols);
    let top = -1;
    let rows = 0;
    for (let y = Math.round(h * 0.01); y < h * chin; y += step) {
        let count = 0;
        const row: number[] = [];
        for (let i = 0; i < cols; i += 1) {
            const p = (y * w + Math.min(w - 1, i * step)) * 4;
            if (Math.hypot(data[p] - base[0], data[p + 1] - base[1], data[p + 2] - base[2]) > 60) { count += 1; row.push(i); }
        }
        if (top < 0 && count > cols * 0.05) top = y / h;
        if (top < 0) continue;
        rows += 1;
        for (const i of row) hits[i] += 1;
    }
    if (top < 0 || rows < 8) return null;
    const solid = Array.from(hits, (v, i) => v > rows * 0.12 ? i : -1).filter(i => i >= 0);
    if (solid.length < cols * 0.15) return null;
    return { top, left: solid[0] / cols, right: (solid[solid.length - 1] + 1) / cols };
}

export type Place = { left: number; top: number; width: number; height: number; position: string; full: { left: number; top: number; width: number; height: number } };

/** 設計圖上頭的寬度、頭頂的高度（從標題列下緣算）、頭的中心，前後兩個是畫面寬的比例 */
const HEAD_WIDTH = 0.538;
const HEAD_TOP = 0.0775;
const HEAD_CENTER = 0.566;

/** 讓臉落在框裡 target 的位置，圖的邊緣不會露出來。回傳 object-position 的百分比 */
function position(face: number, target: number, shown: number, frame: number): number {
    if (shown - frame < 1) return 50;
    return Math.max(0, Math.min(100, ((face * shown - target * frame) / (shown - frame)) * 100));
}

/** 圖要放多大、放哪裡：量得到頭的，頭的大小和位置對到設計圖；其他的填滿寬度、照臉的位置裁 */
export function placeFigure(p: { ratio: number; faceX: number; faceY: number; plain: boolean; head?: Head | null }, frame: { w: number; h: number }): Place {
    // 上半頁比較矮的幾頁（出題、開新的一局、長文）整個縮小
    const fit = Math.min(1, frame.h / 420);
    if (p.plain) {
        const head = p.head ?? { top: 0.05, left: 0.2, right: 0.8 };
        const width = Math.max(0.7, Math.min(0.96, HEAD_WIDTH / (head.right - head.left))) * frame.w * fit;
        const height = width / p.ratio;
        const center = (head.left + head.right) / 2 * width;
        const wish = frame.w * (HEAD_CENTER + (1 - fit) * 0.1) - center;
        // 照片右邊離畫面邊緣不遠就靠過去，肩膀從畫面右邊出去，不會有一道切口
        const flush = frame.w - width;
        const left = Math.abs(flush - wish) < frame.w * 0.12 ? flush : wish;
        const top = Math.max(-height * 0.02, frame.w * HEAD_TOP * (0.4 + 0.6 * fit) - head.top * height);
        return { left, top, width, height, position: "50% 50%", full: { left: 0, top: 0, width, height } };
    }
    const width = frame.w;
    const height = Math.min(frame.h, Math.max(width * 0.98, Math.min(width / p.ratio, width * 1.18)));
    const shown = Math.max(width / p.ratio, height);
    const x = position(p.faceX, 0.52, shown * p.ratio, width);
    const y = position(p.faceY, 0.44, shown, height);
    return { left: 0, top: 0, width, height, position: `${x}% ${y}%`, full: { left: (width - shown * p.ratio) * x / 100, top: (height - shown) * y / 100, width: shown * p.ratio, height: shown } };
}

/** 四邊淡出。bottom 是最晚要淡完的高度；chin 以下才開始淡，臉不會被吃掉 */
export function fadeFigure(out: Uint8ClampedArray, w: number, h: number, opts: { chin: number; bottom: number; left: boolean; right: boolean }): void {
    const end = Math.min(h - 1, opts.bottom);
    // 整個人都在照片裡（沒有碰到底）就不用淡，腳才不會不見
    let touching = 0;
    for (let x = 0; x < w; x += 1) if (out[((h - 2) * w + x) * 4 + 3] > 128) touching += 1;
    const whole = touching < w * 0.05 && end >= h - 1;
    const span = whole ? h * 0.03 : Math.max(end * 0.2, Math.min(end * 0.27, (end - opts.chin * h) * 0.92));
    // 頭髮貼到原圖頂邊時，沿髮際兩側多柔化一些，避免水平切口。
    let crown = 0;
    for (let x = 0; x < w; x += 1) if (out[x * 4 + 3] > 128) crown += 1;
    const clipped = crown > w * 0.08;
    for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
            const u = x / w;
            const upper = smooth(0, h * (clipped ? 0.066 + 1.35 * (u - 0.49) ** 2 : 0.035), y);
            // 幾道慢慢起伏的波疊在一起，淡出的邊不是一條直線；兩側比中間早一點淡
            const drift = 0.13 * Math.sin(u * 5.1 + 0.6) + 0.08 * Math.sin(u * 11.7 + y / h * 6 + 2.1) + 0.05 * Math.sin(u * 23 - y / h * 9);
            const t = (y - (end - span)) / span;
            const lower = 1 - smooth(0, 1, t + (drift + 0.1 * Math.abs(u - 0.5) * 2) * smooth(-0.3, 0.3, t));
            const sides = (opts.left ? smooth(0, 0.08, u) : 1) * (opts.right ? smooth(0, 0.14, 1 - u) : 1);
            out[(y * w + x) * 4 + 3] *= upper * lower * smooth(0, span * 0.12, end - y) * sides;
        }
    }
}
