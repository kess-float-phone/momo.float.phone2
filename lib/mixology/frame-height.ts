// 獨家特調 · 沙盒畫布的自適應高度：識別「越量越高」的迴路。
//
// 畫布（開場畫布 / 小票 / 尾調）都跑在 scrolling="no" 的沙盒 iframe 裡，高度由畫布自己
// 量好上報、宿主照著撐。作者一旦在畫布裡用了視口單位（100vh、100dvh、min-height:100vh
// 這類），內容高度就反過來依賴 iframe 的高度：宿主撐高一點，畫布就跟著高一點，每量一次
// 漲同樣的一截，一路頂到上限。頂到上限之後高度不再變化，使用者看到的就是「滾到某一處再也
// 滾不動了」（上限比內容矮時）或者尾巴上掛著一大片空白（上限比內容高時）。
//
// 迴路的識別特徵：上報的高度總是「當前 iframe 高度 + 同一個常數」。真實的內容變高——圖片
// 載入完、字型回填、點開摺疊塊——不會連著好幾輪都恰好等於這個式子。

/** 連著這麼多輪「比當前高度高出同一個常數」就判定為迴路 */
const LOOP_HITS = 4;
/** 兩輪增量差在這個畫素內算「同一個常數」（亞畫素佈局會有零點幾的抖動） */
const DELTA_EPS = 1;

export type MixFrameHeightTracker = {
    /** 當前已經撐給 iframe 的高度 */
    applied: number;
    /** 上一輪的增量 */
    delta: number;
    /** 已經連著幾輪是同一個增量 */
    hits: number;
};

export function createMixFrameHeightTracker(initial: number): MixFrameHeightTracker {
    return { applied: initial, delta: 0, hits: 0 };
}

/**
 * 收到畫布上報的高度，算出這次該撐成多高。
 * 返回 null = 這一輪判定為迴路，維持原高度不動。
 *
 * 凍結是安全的：判定成立時，當前高度是迴路漲上來的，只會比第一次量到的真實內容高度更高，
 * 不會把內容裁掉。而且只凍這一輪——下一次上報只要不再符合「高度 + 同一個常數」，
 * 立刻恢復正常跟隨，所以圖片載入完之類的真實變高不會被卡住。
 */
export function nextMixFrameHeight(
    tracker: MixFrameHeightTracker,
    reported: number,
    range: { min: number; max: number },
): number | null {
    if (!Number.isFinite(reported)) return null;

    const delta = reported - tracker.applied;
    if (delta > 0 && tracker.hits > 0 && Math.abs(delta - tracker.delta) <= DELTA_EPS) {
        tracker.hits += 1;
    } else {
        tracker.delta = delta;
        tracker.hits = delta > 0 ? 1 : 0;
    }
    if (tracker.hits >= LOOP_HITS) return null;

    const applied = Math.min(Math.max(reported, range.min), range.max);
    tracker.applied = applied;
    return applied;
}
