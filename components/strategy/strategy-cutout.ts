// 僅估計人物的位置，避免以亮度或色差挖除人物本身。
export type Rgb = [number, number, number];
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

export type Place = { left: number; top: number; width: number; height: number; position: string };

/** 設計圖上頭的寬度、頭頂的高度（從標題列下緣算）、頭的中心，前後兩個是畫面寬的比例 */
const HEAD_WIDTH = 0.565;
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
        const width = Math.max(0.77, Math.min(1.02, HEAD_WIDTH / (head.right - head.left))) * frame.w * fit;
        const height = width / p.ratio;
        const center = (head.left + head.right) / 2 * width;
        const wish = frame.w * (HEAD_CENTER + (1 - fit) * 0.1) - center;
        // 照片右邊離畫面邊緣不遠就靠過去，肩膀從畫面右邊出去，不會有一道切口
        const flush = frame.w - width;
        const left = Math.abs(flush - wish) < frame.w * 0.12 ? flush : wish;
        const top = Math.max(-height * 0.02, frame.w * HEAD_TOP * (0.4 + 0.6 * fit) - head.top * height);
        return { left, top, width, height, position: "50% 50%" };
    }
    const width = frame.w;
    const height = Math.min(frame.h, Math.max(width * 0.98, Math.min(width / p.ratio, width * 1.18)));
    const shown = Math.max(width / p.ratio, height);
    const x = position(p.faceX, 0.52, shown * p.ratio, width);
    const y = position(p.faceY, 0.44, shown, height);
    return { left: 0, top: 0, width, height, position: `${x}% ${y}%` };
}
