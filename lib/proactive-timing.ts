// lib/proactive-timing.ts — 主動訊息挑時間：他在睡覺或日程標「繁忙」（沒辦法看手機）時不主動找人，等他醒來或忙完。
// 和追問、延後回覆、此刻面板同一套判斷（char-presence）。只讀本機設定，不增加請求。
// 雲端冷場連發（App 關著時由個人雲續排下一發）也用這裡：手機掛單時先把之後每一格是不是在休息算好帶上去。
import { getPresence } from "./char-presence";

const STEP_MS = 15 * 60_000;
const MAX_LOOKAHEAD_MS = 16 * 3_600_000;

/** 這個時刻他是不是不會主動找人：睡覺、繁忙行程、午休（本體、沒設作息也沒日程的角色一律不算）。 */
export function characterRestingAt(characterId: string, atMs: number): boolean {
    try {
        const p = getPresence(characterId, new Date(atMs));
        return !!p && (p.status === "sleep" || p.status === "dnd" || !!p.replyOnly);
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

/** 從 startMs 起每 stepMs 一格、共 count 格：在休息（睡覺或繁忙）記 "1"，醒著記 "0"。 */
export function restingMask(characterId: string, startMs: number, stepMs: number, count: number): string {
    let mask = "";
    for (let index = 0; index < count; index += 1) mask += characterRestingAt(characterId, startMs + index * stepMs) ? "1" : "0";
    return mask;
}

function sleepingAt(characterId: string, atMs: number): boolean {
    try {
        return getPresence(characterId, new Date(atMs))?.status === "sleep";
    } catch {
        return false;
    }
}

/** atMs 之後 24 小時內他下一段睡覺時間（每 15 分鐘看一次；只看睡覺，不含一次性的繁忙行程）。 */
export function nextSleepWindow(characterId: string, atMs: number): { startMs: number; endMs: number } | null {
    let startMs = -1;
    for (let t = atMs; t - atMs <= 24 * 3_600_000; t += STEP_MS) {
        if (sleepingAt(characterId, t)) { startMs = t; break; }
    }
    if (startMs < 0) return null;
    for (let t = startMs + STEP_MS; t - startMs <= 20 * 3_600_000; t += STEP_MS) {
        if (!sleepingAt(characterId, t)) return { startMs, endMs: t };
    }
    return null; // 睡超過 20 小時：多半是設定特殊，不拿來排
}

/** 某時區在 atMs 那一刻相對 UTC 的分鐘數（無效時區回 null）。 */
export function timeZoneOffsetMinutes(timeZone: string, atMs: number): number | null {
    try {
        const parts = new Intl.DateTimeFormat("en-US", {
            timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
        }).formatToParts(new Date(atMs));
        const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
        const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"));
        const offset = Math.round((asUtc - Math.floor(atMs / 60_000) * 60_000) / 60_000);
        return Number.isFinite(offset) ? offset : null;
    } catch {
        return null;
    }
}

export type QuietWindowMeta = { startMin: number; endMin: number; tzOffsetMin: number };

function markWindow(minutes: Uint8Array, startMin: number, endMin: number): void {
    const length = ((endMin - startMin) % 1440 + 1440) % 1440;
    for (let index = 0; index < length; index += 1) minutes[(startMin + index) % 1440] = 1;
}

/**
 * 舊版個人雲續排下一發只認一段每天的安靜時段：把他的睡覺時間併進去，續排的下一發也會等他醒來。
 * 兩段接得上就合成一段；接不上（一天兩段分開）時保留使用者自己設的安靜時段，不拿掉她的設定。
 */
export function mergeSleepIntoQuietWindow(
    quiet: QuietWindowMeta | null,
    sleep: { startMs: number; endMs: number } | null,
    deviceOffsetMin: number,
): QuietWindowMeta | null {
    if (!sleep) return quiet;
    const offset = quiet ? quiet.tzOffsetMin : deviceOffsetMin;
    const toMin = (ms: number) => ((Math.floor(ms / 60_000) + offset) % 1440 + 1440) % 1440;
    const sleepStart = toMin(sleep.startMs);
    const sleepEnd = toMin(sleep.endMs);
    if (sleepStart === sleepEnd) return quiet;
    if (!quiet) return { startMin: sleepStart, endMin: sleepEnd, tzOffsetMin: offset };
    const minutes = new Uint8Array(1440);
    markWindow(minutes, quiet.startMin, quiet.endMin);
    markWindow(minutes, sleepStart, sleepEnd);
    // 數有幾段連續的時間：只有一段（且不是整天）才能合成
    let runs = 0;
    let runStart = -1;
    for (let index = 0; index < 1440; index += 1) {
        if (minutes[index] && !minutes[(index + 1439) % 1440]) { runs += 1; runStart = index; }
    }
    if (runs !== 1) return quiet;
    let runEnd = runStart;
    while (minutes[runEnd % 1440]) runEnd += 1;
    return { startMin: runStart, endMin: runEnd % 1440, tzOffsetMin: offset };
}
