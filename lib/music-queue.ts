// lib/music-queue.ts — 從畫面上的歌曲清單組出播放佇列
import type { MusicTrack } from "./music-storage";

export const QUEUE_MAX_SIZE = 200;

/** 以使用者當下看到的清單為佇列（順序不變、重複只留第一筆），點的那首用 track 這份資料。清單超過上限時，保證點的那首在裡面。 */
export function buildPlayQueue(list: MusicTrack[], track: MusicTrack, max = QUEUE_MAX_SIZE): MusicTrack[] {
    const seen = new Set<string>();
    const queue: MusicTrack[] = [];
    for (const item of list) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        queue.push(item.id === track.id ? track : item);
    }
    if (!seen.has(track.id)) queue.unshift(track);
    if (queue.length <= max) return queue;
    const start = Math.min(queue.findIndex(item => item.id === track.id), queue.length - max);
    return queue.slice(start, start + max);
}
