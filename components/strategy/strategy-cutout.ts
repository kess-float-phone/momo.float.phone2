// components/strategy/strategy-cutout.ts — 把頭像的單純背景換成底圖的顏色（純像素計算，不碰畫面）。
// 不是把淺色都挖掉：先推估原本背景每一處的顏色，整張照比例調成底圖那個位置的顏色，
// 背景就跟底圖同色、看不出邊，衣服和皮膚的深淺都還在。臉以下全部留著，淺色衣服不會缺一塊；
// 臉以上確定是背景的才變透明（往下捲時才不會跟底圖錯開）。

type Rgb = [number, number, number];

/** 跟背景差這麼少（比例）就算背景；到 SOLID 就完全不透明 */
const CLEAR = 0.012;
const SOLID = 0.07;

const smooth = (from: number, to: number, value: number) => {
    const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
    return t * t * (3 - 2 * t);
};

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

/** 直接改 data。scene 是同樣大小、底圖在那個位置的顏色；chin 是下巴的高度（0～1） */
export function blendIntoScene(data: Uint8ClampedArray, scene: Uint8ClampedArray, w: number, h: number, base: Rgb, chin: number): void {
    const planes = fitGround(data, w, h, base);
    const off = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
            const p = y * w + x;
            const ratio = [0, 1, 2].map(c => {
                const ground = Math.max(base[c] - 34, Math.min(255, Math.min(base[c] + 34, planes[c][0] + planes[c][1] * x / w + planes[c][2] * y / h)));
                return data[p * 4 + c] / Math.max(1, ground);
            });
            off[p] = Math.max(Math.abs(ratio[0] - 1), Math.abs(ratio[1] - 1), Math.abs(ratio[2] - 1));
            const lit = ratio.map((r, c) => r * scene[p * 4 + c]);
            // 太鮮豔的收一點點，跟霧面底接得起來；背景本身不動
            const grey = lit[0] * 0.3 + lit[1] * 0.59 + lit[2] * 0.11;
            const fade = 0.08 * Math.min(1, off[p] / 0.2);
            for (let c = 0; c < 3; c += 1) data[p * 4 + c] = lit[c] + (grey - lit[c]) * fade;
        }
    }
    // 從上緣和臉以上的兩側往內找背景
    const outside = new Uint8Array(w * h);
    const queue: number[] = [];
    const visit = (p: number) => { if (!outside[p] && off[p] < SOLID) { outside[p] = 1; queue.push(p); } };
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
    for (let p = 0; p < w * h; p += 1) {
        if (!outside[p]) { data[p * 4 + 3] = 255; continue; }
        const alpha = Math.max(smooth(CLEAR, SOLID, off[p]), smooth(chin, chin + 0.12, Math.floor(p / w) / h));
        // 半透明的地方先扣掉底色，疊回底圖時剛好是原本的顏色
        if (alpha > 0.02) for (let c = 0; c < 3; c += 1) data[p * 4 + c] = (data[p * 4 + c] - scene[p * 4 + c] * (1 - alpha)) / alpha;
        data[p * 4 + 3] = alpha * 255;
    }
}
