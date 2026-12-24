// 按下去先讓畫面更新，再做重工作（組提示詞、整理一大包資料）。
// 沒有畫面（測試、伺服器）或 App 在背景時不等，直接往下做。

/** 等目前的畫面變化畫出來；最多等 80 毫秒，背景分頁不會卡住。 */
export function nextPaint(): Promise<void> {
    if (typeof window === "undefined" || typeof requestAnimationFrame !== "function" || document.visibilityState === "hidden") {
        return Promise.resolve();
    }
    return new Promise(resolve => {
        const timer = setTimeout(resolve, 80);
        requestAnimationFrame(() => setTimeout(() => {
            clearTimeout(timer);
            resolve();
        }, 0));
    });
}
