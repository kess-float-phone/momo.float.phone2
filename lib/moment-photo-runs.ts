// 同一則朋友圈的圖可能同時在做兩張（第一次生圖還沒回來，她又按了重畫）：只認最後開始的那一次。
const latest = new Map<string, number>();
let count = 0;

/** 開始做一張；回傳的函式說這次還算不算數 */
export function beginMomentPhotoRun(postId: string): () => boolean {
    const run = ++count;
    latest.set(postId, run);
    return () => latest.get(postId) === run;
}
