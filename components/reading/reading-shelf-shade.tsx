"use client";

import { useLayoutEffect, useRef } from "react";
import { prefersStill } from "./reading-book-flight";
import styles from "./reading-book.module.css";

export type ShadeBlock = { id: string; left: number; width: number; height: number; away: boolean; /** 書擋：右上是四分之一圓 */ round?: boolean };

/** 影子離書右緣多遠時有多深：照設計圖量的（橫向距離是圖寬 1203 的 px） */
const DEPTH: Array<[number, number]> = [[0, 0.76], [7, 0.71], [17, 0.68], [32, 0.62], [47, 0.56], [62, 0.52], [77, 0.45], [92, 0.38], [107, 0.32], [122, 0.25], [137, 0.2], [152, 0.15], [175, 0.07], [205, 0]];
const REACH = 205;
/** 上面那張表量的是這麼高的書；越高的影子拉得越遠 */
const MEASURED = 640;
/** 夜晚壁燈在右上，影子往左邊拖、拉得比較長。照深色設計圖量的，量的那本高 875 */
const NIGHT_DEPTH: Array<[number, number]> = [[0, 0.76], [15, 0.72], [30, 0.67], [50, 0.59], [75, 0.52], [100, 0.45], [130, 0.37], [160, 0.3], [190, 0.24], [220, 0.19], [260, 0.1], [310, 0]];
/** 木板上的接觸陰影畫到板子上緣以下 */
const BELOW = 6;

function depthAt(distance: number, table: typeof DEPTH) {
    for (let i = 1; i < table.length; i++) {
        const [x1, a1] = table[i];
        if (distance <= x1) { const [x0, a0] = table[i - 1]; return a0 + (a1 - a0) * (distance - x0) / (x1 - x0); }
    }
    return 0;
}
const smooth = (from: number, to: number, value: number) => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t); };

type Placed = ShadeBlock & { /** 0～1，拿走、放進來時淡出淡入 */ weight: number };

/** 每本書往右下投在牆上的影子。重疊的地方取最深的一道，不會越疊越黑。
 *  夜晚是往左下：外面先把左右對調再進來，畫的時候翻回去。 */
function castShade(blocks: Placed[], width: number, height: number, night: boolean) {
    const unit = 1203 / width;
    const alpha = new Float32Array(width * (height + BELOW));
    const cast = (right: number, blockWidth: number, blockHeight: number, weight = 1, reachHeight = blockHeight) => {
        const tall = blockHeight * unit;
        const top = height - blockHeight;
        const stretch = (night ? 875 : MEASURED) / (reachHeight * unit);
        const end = Math.min(width, Math.ceil(right + (night ? 310 : REACH) / stretch / unit));
        // 影子上緣是一道往右下的斜線：高的、細的比較陡，也比較柔
        const slope = Math.max(0.5, Math.min(1.16, 0.66 + (tall - 644) * 0.0021)) + (blockWidth * unit < 70 ? 0.35 : 0);
        for (let x = Math.max(0, Math.floor(right - 3)); x < end; x++) {
            const distance = Math.max(0, (x + 0.5 - right) * unit);
            const depth = depthAt(distance * stretch, night ? NIGHT_DEPTH : DEPTH) * weight;
            const edge = night ? 30 + distance * (0.55 + distance * 0.0008) : 21 + distance * slope, soft = 8 + distance * (night ? 0.16 : Math.max(0.05, slope - 0.5));
            const slow = 0.2 * Math.min(1, distance / 60);
            for (let y = Math.max(0, Math.floor(top)); y < height; y++) {
                const down = (y + 0.5 - top) * unit;
                const value = depth * ((1 - slow) * smooth(edge - soft, edge + soft, down) + slow * smooth(edge, edge + 100, down));
                const i = y * width + x;
                if (value > alpha[i]) alpha[i] = value;
            }
        }
    };
    for (const block of blocks) {
        if (block.weight <= 0) continue;
        const right = block.left + block.width;
        if (block.round) {
            // 圓弧上每一段各投各的影子
            for (let k = 1; k <= 30; k++) cast(block.left + block.width * k / 30, 100, Math.max(4, block.height * Math.sqrt(1 - (k / 30.4) ** 2)), block.weight, block.height * 1.5);
        } else cast(right, block.width, block.height, block.weight);
        // 兩本之間的縫是黑的，不透出牆
        const next = blocks.find(other => other.weight >= 1 && Math.abs(other.left - right) < 1);
        if (next && block.weight >= 1) {
            for (let y = Math.max(0, Math.ceil(height - Math.min(block.height, next.height) + 5)); y < height; y++) {
                for (let x = Math.max(0, Math.floor(right - 2)); x < Math.min(width, right + 2); x++) alpha[y * width + x] = 1;
            }
        }
        // 書底貼著木板的那一線
        for (let y = height - 3; y < height + BELOW; y++) {
            const down = Math.max(0, y + 0.5 - height);
            for (let x = Math.max(0, Math.floor(block.left - 2)); x < Math.min(width, right + 5); x++) {
                const side = Math.min(smooth(block.left - 2, block.left + 2, x + 0.5), 1 - smooth(right, right + 5, x + 0.5));
                const value = 0.86 * block.weight * side * Math.pow(Math.max(0, 1 - down / 3.4), 1.6);
                const i = y * width + x;
                if (value > alpha[i]) alpha[i] = value;
            }
        }
    }
    return alpha;
}

/** 跟書讓位、放下來的動畫同一個節奏（reading-shelf.tsx） */
const MOVE_MS = 340;
const DROP_DELAY = 140;
const DROP_MS = 460;
const settle = (ratio: number) => 1 - (1 - Math.max(0, Math.min(1, ratio))) ** 3;

export function ShelfShade({ blocks, width, height, night }: { blocks: ShadeBlock[]; width: number; height: number; night: boolean }) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const shownRef = useRef<{ size: string; blocks: Placed[] } | null>(null);
    const w = Math.round(width), h = Math.round(height);
    const key = blocks.map(block => [block.id, block.left, block.width, block.height, block.away ? 0 : 1].join()).join("|");
    // 要跟書在同一格開始動，影子才不會先跑或落後
    useLayoutEffect(() => {
        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d");
        if (!canvas || !context || w < 1 || h < 1) return;
        const size = `${w}x${h}${night ? "n" : ""}`;
        const paint = (placed: Placed[]) => {
            const alpha = castShade(night ? placed.map(block => ({ ...block, left: w - block.left - block.width })) : placed, w, h, night);
            const [red, green, blue] = night ? [6, 4, 3] : [50, 40, 25];
            const image = context.createImageData(w, h + BELOW);
            for (let i = 0; i < alpha.length; i++) {
                image.data[i * 4] = red; image.data[i * 4 + 1] = green; image.data[i * 4 + 2] = blue; image.data[i * 4 + 3] = alpha[night ? i - i % w + w - 1 - i % w : i] * 255;
            }
            context.putImageData(image, 0, 0);
            shownRef.current = { size, blocks: placed };
        };
        const target: Placed[] = blocks.map(block => ({ ...block, weight: block.away ? 0 : 1 }));
        const before = shownRef.current?.size === size ? shownRef.current.blocks : null;
        if (!before || prefersStill(canvas)) { paint(target); return; }
        const started = performance.now();
        const at = (now: number) => target.map(block => {
            const was = before.find(item => item.id === block.id);
            const elapsed = now - started;
            if (!was) return { ...block, weight: settle((elapsed - DROP_DELAY) / DROP_MS) };
            return { ...block, left: was.left + (block.left - was.left) * settle(elapsed / MOVE_MS), weight: was.weight + (block.weight - was.weight) * settle(elapsed / 240) };
        });
        const total = target.some(block => !before.some(item => item.id === block.id)) ? DROP_DELAY + DROP_MS : MOVE_MS;
        paint(at(started));
        let frame = requestAnimationFrame(function step(now) {
            if (now - started >= total) { paint(target); return; }
            paint(at(now));
            frame = requestAnimationFrame(step);
        });
        return () => cancelAnimationFrame(frame);
    // key 已經包含每一塊的位置和大小
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, w, h, night]);
    return <canvas ref={canvasRef} width={w || 1} height={h + BELOW} className={styles.shade} aria-hidden="true" />;
}
