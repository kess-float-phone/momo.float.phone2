// lib/memory-closure.ts — 哪幾條還在等、等的日子到了沒有。做完、取消由模型整理時指明，存在 memory-state。
import { safetyItems } from "./core-safety";
import { futureDaysIn } from "./date-anchors";
import { isUserMemory } from "./memory-patch";
import { daysSince } from "./memory-days";
import { isPlan, stateOf } from "./memory-state";
import type { MemoryEntry } from "./memory-types";

const AHEAD = /要(?!求|不是|好)|想|等|打算|準備|期待|盼|約|說好|答應|決定|預定|預計|計畫|下次|下[週周個]|改天|之後|到時|明天|後天|週末|周末|還沒|欠/;
const KEEP = /(?:不要|別|不准|不想|不願意|禁止|不喜歡)[^，。；！？\n]{0,8}(?:提|聊|講|說|問)|過敏|不能[吃喝碰]|不[吃喝]|忌口|禁食/;

/** 一直都算數的約定，做過一次不算結案 */
const STANDING = /每[天日週周月年次晚早個逢]|以後都|從此|永遠|一直|固定|再也|隨時|生日|紀念日/;
const DUE_LOOKBACK_DAYS = 45, UNDATED_DAYS = 14;

const kept = (piece: string, names: readonly string[]) => KEEP.test(piece) || STANDING.test(piece) || safetyItems(piece, names).length > 0;

/** 這條可能還在等某件事發生：整理時拿出來給模型對。多拿了沒關係，改不改由模型說 */
export const isWaiting = (entry: MemoryEntry, now: number): boolean => entry.type === "long_term" && !isClosed(entry) && stateOf(entry) === "open"
    && (isPlan(entry, now) || Boolean(entry.metadata?.pinnedUntil) || AHEAD.test(entry.content));

/** 等的那天已經到了（或沒寫哪天、是最近記的）：整理時一定要拿出來對，不然事情做完了舊的還留著 */
export function isDue(entry: MemoryEntry, oldDay: string, today: string): boolean {
    const age = daysSince(oldDay, today), days = futureDaysIn(entry.content, oldDay).map(item => item.day).sort();
    if (age < 0 || age > DUE_LOOKBACK_DAYS) return false;
    return days.length ? days[0] <= today : age <= UNDATED_DAYS;
}

/** 寫明的日子全都過了。一直都算數的、過敏、不要提的不算過期 */
export function daysPassed(text: string, writtenOn: string | undefined, today: string): boolean {
    const days = writtenOn && !kept(text, []) && !/不要|別再|不准|禁止|不可以/.test(text) ? futureDaysIn(text, writtenOn) : [];
    return days.length > 0 && days.every(item => item.day < today);
}

/** 整條都被別條結案了：字照留在記憶庫，送出時不再帶（她後來改過的照送） */
export const isClosed = (entry: MemoryEntry): boolean => Boolean(entry.metadata?.closedBy) && !isUserMemory(entry);
