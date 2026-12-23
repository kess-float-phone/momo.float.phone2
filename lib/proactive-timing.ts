// lib/proactive-timing.ts — 主動訊息挑時間：他在睡覺或日程標「繁忙」（沒辦法看手機）時不主動找人，等他醒來或忙完。
// 和追問、延後回覆、此刻面板同一套判斷（char-presence）。只讀本機設定，不增加請求。
import { getPresence } from "./char-presence";

const STEP_MS = 15 * 60_000;
const MAX_LOOKAHEAD_MS = 16 * 3_600_000;

/** 這個時刻他是不是在睡覺或繁忙行程中（本體、沒設作息也沒日程的角色一律不算）。 */
export function characterRestingAt(characterId: string, atMs: number): boolean {
    try {
        const p = getPresence(characterId, new Date(atMs));
        return !!p && (p.status === "sleep" || p.status === "dnd");
    } catch {
        return false;
    }
}

/** 從 atMs 起他第一個醒著、不在繁忙行程的時刻（每 15 分鐘看一次，最多往後看 16 小時；找不到就照原時間）。 */
export function nextAwakeAt(characterId: string, atMs: number): number {
    for (let t = atMs; t - atMs <= MAX_LOOKAHEAD_MS; t += STEP_MS) {
        if (!characterRestingAt(characterId, t)) return t;
    }
    return atMs;
}
