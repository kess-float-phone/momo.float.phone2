// lib/float-position.ts — 懸浮小工具留在畫面內的座標計算

export type FloatPoint = { x: number; y: number };
export type FloatSize = { width: number; height: number };

/** 把 size 大小的方塊推回 bounds 裡，貼著邊、不超出。 */
export function clampFloatPos(pos: FloatPoint, size: FloatSize, bounds: FloatSize): FloatPoint {
    return {
        x: Math.max(0, Math.min(pos.x, bounds.width - size.width)),
        y: Math.max(0, Math.min(pos.y, bounds.height - size.height)),
    };
}
