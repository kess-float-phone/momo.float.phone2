"use client";

import { useEffect, useRef } from "react";
import { prefersStill } from "./reading-book-flight";
import styles from "./reading-book.module.css";

export type ShadeBlock = { left: number; width: number; height: number; away: boolean };

/** 影子離書右緣多遠時有多深：照設計圖量的（橫向距離是圖寬 1203 的 px） */
const DEPTH: Array<[number, number]> = [[0, 0.78], [7, 0.73], [17, 0.7], [32, 0.61], [47, 0.53], [62, 0.47], [77, 0.4], [92, 0.34], [107, 0.28], [122, 0.23], [137, 0.18], [152, 0.13], [172, 0.07], [195, 0]];
const REACH = 195;
/** 木板上的接觸陰影畫到板子上緣以下 */
const BELOW = 6;

function depthAt(distance: number) {
    for (let i = 1; i < DEPTH.length; i++) {
        const [x1, a1] = DEPTH[i];
        if (distance <= x1) { const [x0, a0] = DEPTH[i - 1]; return a0 + (a1 - a0) * (distance - x0) / (x1 - x0); }
    }
    return 0;
}
const smooth = (from: number, to: number, value: number) => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t); };

/** 每本書往右下投在牆上的影子。重疊的地方取最深的一道，不會越疊越黑。 */
function castShade(blocks: ShadeBlock[], width: number, height: number) {
    const unit = 1203 / width;
    const alpha = new Float32Array(width * (height + BELOW));
    for (const block of blocks) {
        if (block.away) continue;
        const right = block.left + block.width;
        const top = height - block.height;
        const end = Math.min(width, Math.ceil(right + REACH / unit));
        for (let x = Math.max(0, Math.floor(right - 3)); x < end; x++) {
            const distance = Math.max(0, (x + 0.5 - right) * unit);
            const depth = depthAt(distance);
            // 影子的上緣往右下斜，離書越遠越柔
            const edge = 30 + distance * 0.7, soft = 10 + distance * 0.2;
            const slow = 0.34 * Math.min(1, distance / 80);
            for (let y = Math.max(0, Math.floor(top)); y < height; y++) {
                const down = (y + 0.5 - top) * unit;
                // 先有一道邊，再往下慢慢沉到最深
                const value = depth * ((1 - slow) * smooth(edge - soft, edge + soft, down) + slow * smooth(edge, edge + 120, down));
                const i = y * width + x;
                if (value > alpha[i]) alpha[i] = value;
            }
        }
        // 兩本之間的縫是黑的，不透出牆
        const next = blocks.find(other => !other.away && Math.abs(other.left - right) < 1);
        if (next) {
            for (let y = Math.max(0, Math.ceil(height - Math.min(block.height, next.height) + 5)); y < height; y++) {
                for (let x = Math.max(0, Math.floor(right - 2)); x < Math.min(width, right + 2); x++) alpha[y * width + x] = 1;
            }
        }
        // 書底貼著木板的那一線
        for (let y = height - 3; y < height + BELOW; y++) {
            const down = Math.max(0, y + 0.5 - height);
            for (let x = Math.max(0, Math.floor(block.left - 2)); x < Math.min(width, right + 5); x++) {
                const side = Math.min(smooth(block.left - 2, block.left + 2, x + 0.5), 1 - smooth(right, right + 5, x + 0.5));
                const value = 0.86 * side * Math.pow(Math.max(0, 1 - down / 3.4), 1.6);
                const i = y * width + x;
                if (value > alpha[i]) alpha[i] = value;
            }
        }
    }
    return alpha;
}

export function ShelfShade({ blocks, width, height }: { blocks: ShadeBlock[]; width: number; height: number }) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const shownRef = useRef<Float32Array | null>(null);
    const w = Math.round(width), h = Math.round(height);
    const key = blocks.map(block => [block.left, block.width, block.height, block.away ? 0 : 1].join()).join("|");
    useEffect(() => {
        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d");
        if (!canvas || !context || w < 1 || h < 1) return;
        const next = castShade(blocks, w, h);
        const image = context.createImageData(w, h + BELOW);
        const paint = (from: Float32Array | null, ratio: number) => {
            const mixed = from ? new Float32Array(next.length) : next;
            for (let i = 0; i < next.length; i++) {
                const value = from ? from[i] + (next[i] - from[i]) * ratio : next[i];
                if (from) mixed[i] = value;
                image.data[i * 4] = 50; image.data[i * 4 + 1] = 40; image.data[i * 4 + 2] = 25; image.data[i * 4 + 3] = value * 255;
            }
            context.putImageData(image, 0, 0);
            shownRef.current = mixed;
        };
        const from = shownRef.current?.length === next.length ? shownRef.current : null;
        if (!from || prefersStill(canvas)) { paint(null, 1); return; }
        // 書被拿走、放回、讓位時，影子跟著淡過去
        const started = performance.now();
        let frame = requestAnimationFrame(function step(now) {
            const ratio = Math.min(1, (now - started) / 240);
            paint(from, ratio);
            if (ratio < 1) frame = requestAnimationFrame(step);
        });
        return () => cancelAnimationFrame(frame);
    // key 已經包含每一塊的位置和大小
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, w, h]);
    return <canvas ref={canvasRef} width={w || 1} height={h + BELOW} className={styles.shade} aria-hidden="true" />;
}
