// lib/music-lyrics.ts — LRC 解析、翻譯合併，以及「一起聽」的提示詞區塊與場次旗標
// 熱路徑只讀 music-control-bridge 的快取狀態，不做任何請求。

import { getMusicControlBridge } from "./music-control-bridge";

export type LyricLine = { time: number; text: string; trans?: string };

const TIME_TAG = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;

/** 解析 LRC：同一行可有多個時間戳，支援 [offset:ms]，忽略 [ar:] 之類的資訊標籤。 */
export function parseLrc(lrc: string | undefined | null): LyricLine[] {
    if (!lrc) return [];
    let offset = 0;
    const out: LyricLine[] = [];
    for (const raw of lrc.split(/\r?\n/)) {
        const off = raw.match(/^\s*\[offset:\s*(-?\d+)\s*\]/i);
        if (off) { offset = parseInt(off[1], 10) / 1000; continue; }
        const stamps: number[] = [];
        TIME_TAG.lastIndex = 0;
        let m: RegExpExecArray | null;
        let last = 0;
        while ((m = TIME_TAG.exec(raw)) !== null) {
            stamps.push(parseInt(m[1], 10) * 60 + parseFloat(m[2].replace(":", ".")));
            last = TIME_TAG.lastIndex;
        }
        if (stamps.length === 0) continue;
        const text = raw.slice(last).trim();
        for (const t of stamps) out.push({ time: Math.max(0, t + offset), text });
    }
    out.sort((a, b) => a.time - b.time);
    return out;
}

/** 把翻譯歌詞依時間戳對到原文行（容許 0.5 秒誤差）。 */
export function mergeTranslation(lines: LyricLine[], tlyric: string | undefined | null): LyricLine[] {
    const trans = parseLrc(tlyric).filter((l) => l.text);
    if (lines.length === 0 || trans.length === 0) return lines;
    const map = new Map<number, string>();
    for (const t of trans) map.set(Math.round(t.time * 2), t.text);
    return lines.map((l) => {
        const hit = map.get(Math.round(l.time * 2));
        return hit && l.text ? { ...l, trans: hit } : l;
    });
}

/** 目前時間對應的行索引；尚未到第一句回 -1。二分搜尋。 */
export function findLyricIndex(lines: LyricLine[], time: number): number {
    let lo = 0;
    let hi = lines.length - 1;
    let ans = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (lines[mid].time <= time) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
}

// ── 一起聽 ──

/** 以場次為單位關閉注入；只存在記憶體，重新整理後恢復。 */
const togetherOff = new Set<string>();
const listeners = new Set<() => void>();

export function isListenTogetherOff(sessionId: string): boolean {
    return togetherOff.has(sessionId);
}

export function setListenTogetherOff(sessionId: string, off: boolean): void {
    if (off) togetherOff.add(sessionId); else togetherOff.delete(sessionId);
    listeners.forEach((fn) => fn());
}

export function subscribeListenTogether(fn: () => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
}

function fmtClock(sec: number): string {
    const s = Math.max(0, Math.floor(sec || 0));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

// 單曲歌詞解析快取，避免每次回覆重新解析
let cacheKey = "";
let cacheLines: LyricLine[] = [];

export type ListenTogetherNow = {
    title: string;
    artist: string;
    position: number;
    duration: number;
    line: string;
    trans?: string;
    hasLyrics: boolean;
};

/** 正在播放時回傳目前歌曲與歌詞行；沒在播放回 null。只讀快取。 */
export function getListenTogetherNow(): ListenTogetherNow | null {
    const st = getMusicControlBridge()?.getState();
    if (!st || !st.currentTrack || !st.isPlaying) return null;
    const tr = st.currentTrack;
    const key = `${tr.id}|${tr.lyrics?.length ?? 0}|${tr.tlyric?.length ?? 0}`;
    if (key !== cacheKey) {
        cacheKey = key;
        cacheLines = mergeTranslation(parseLrc(tr.lyrics), tr.tlyric);
    }
    const idx = findLyricIndex(cacheLines, st.currentTime);
    const cur = idx >= 0 ? cacheLines[idx] : undefined;
    return {
        title: tr.title,
        artist: tr.artist,
        position: st.currentTime,
        duration: st.duration || tr.duration || 0,
        line: cur?.text ?? "",
        trans: cur?.trans,
        hasLyrics: cacheLines.length > 0,
    };
}

/** 私聊提示詞區塊；未播放、場次已關閉時回空字串。 */
export function buildListenTogetherBlock(sessionId: string): string {
    if (isListenTogetherOff(sessionId)) return "";
    const now = getListenTogetherNow();
    if (!now) return "";
    const line = now.line.slice(0, 60);
    const lyric = line ? `，這句歌詞：${line}` : "";
    return `正在一起聽：${now.title} — ${now.artist}（${fmtClock(now.position)}/${fmtClock(now.duration)}）${lyric}\n（使用者正在用音樂 App 播放這首歌，可以自然地一起聊，不必每句都提。）`;
}
