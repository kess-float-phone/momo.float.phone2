// lib/push-idle-chain.ts — 雲端冷場連發的下一發：App 關著時由個人雲（push-generate）續排。
// 雲端不跑提示詞邏輯，所以手機掛單時先用和私聊同一套函式，把之後每 5 分鐘一格的
// 「他是不是在睡覺／繁忙」和「此刻」段算好帶上去；雲端到點挑那一格（認得 nowSlots 的新版函式）。
// 舊版函式不認得 nowSlots，只看安靜時段：把他的睡覺時間併進安靜時段，舊版也會等他醒來。
import { renderPrivateChatTailSection, type PrivateChatTailContext } from "./chat-engine";
import { getSystemTimeZone, hasTimeZoneDifference, normalizeTimeZone } from "./character-time";
import { loadRealWorldSettings } from "./real-world/types";
import {
    mergeSleepIntoQuietWindow,
    nextSleepWindow,
    restingMask,
    timeZoneOffsetMinutes,
    type QuietWindowMeta,
} from "./proactive-timing";

export const IDLE_NOW_SLOT_STEP_MS = 5 * 60_000;
/** 最多預先算幾小時（超過的下一發照舊：只換時間那一行、只避開安靜時段） */
const IDLE_NOW_SLOT_MAX_HOURS = 48;
/** 每一發最多被往後挪多久（和 nextAwakeAt 往後看的範圍一樣） */
const POSTPONE_ALLOWANCE_MS = 16 * 3_600_000;

/** 和 supabase/functions/push-generate 的 IdleNowSlots 同一格式，改一處要一起改。 */
export type IdleNowSlots = {
    v: 1;
    startMs: number;
    stepMs: number;
    /** 每格一字："1" 他在睡覺或繁忙行程、"0" 醒著 */
    resting: string;
    /** 此刻段以「行」去重 */
    lines?: string[];
    /** 每格此刻段的行號；null＝這格沒有（雲端照舊只換時間那一行） */
    slots?: Array<number[] | null>;
};

export type IdleChainMeta = {
    intervalMs: number;
    remaining: number;
    quietWin: QuietWindowMeta | null;
    tzOffsetMin: number;
    nowSlots?: IdleNowSlots;
};

/** 此刻段每一行都要是「- 」開頭，雲端下一次續排才換得乾淨。 */
function isReplaceableNowSection(text: string): boolean {
    const [heading, ...rest] = text.split("\n");
    return heading === "### 此刻" && rest.length > 0 && rest.every(line => line.startsWith("- "));
}

/** 「此刻」寫時間用的那一邊：和 buildNowBlock 一樣，有時差時照他那邊。 */
function referenceTimeZone(ctx: PrivateChatTailContext | undefined, atMs: number): string {
    const userTz = normalizeTimeZone(loadRealWorldSettings().user.timeZone) || getSystemTimeZone();
    const charTz = ctx && !ctx.aiSelf ? normalizeTimeZone(ctx.character.timeZone) : undefined;
    return charTz && hasTimeZoneDifference(new Date(atMs), charTz, userTz) ? charTz : userTz;
}

export async function buildIdleChainMeta(input: {
    characterId: string;
    /** 這一發（第一發）的時刻 */
    fireAt: number;
    intervalMs: number;
    remaining: number;
    /** 使用者設的推送安靜時段（沒設為 null） */
    quietWin: QuietWindowMeta | null;
    /** 組這一發時的私聊後段材料；沒有就只帶作息 */
    ctx?: PrivateChatTailContext;
    /** 這一發的請求裡有沒有「### 此刻」段（沒有就不用算此刻） */
    hasNowSection: boolean;
}): Promise<IdleChainMeta> {
    const deviceOffset = -new Date(input.fireAt).getTimezoneOffset();
    const quietWin = mergeSleepIntoQuietWindow(input.quietWin, nextSleepWindow(input.characterId, input.fireAt), deviceOffset);
    const tzOffsetMin = timeZoneOffsetMinutes(referenceTimeZone(input.ctx, input.fireAt), input.fireAt) ?? deviceOffset;
    const meta: IdleChainMeta = { intervalMs: input.intervalMs, remaining: input.remaining, quietWin, tzOffsetMin };

    const step = IDLE_NOW_SLOT_STEP_MS;
    const startMs = Math.floor((input.fireAt + input.intervalMs) / step) * step;
    const horizon = Math.min(
        IDLE_NOW_SLOT_MAX_HOURS * 3_600_000,
        input.remaining * (input.intervalMs + POSTPONE_ALLOWANCE_MS) + 3_600_000,
    );
    const count = Math.ceil(horizon / step);
    if (count <= 0) return meta;
    const nowSlots: IdleNowSlots = { v: 1, startMs, stepMs: step, resting: restingMask(input.characterId, startMs, step, count) };

    if (input.ctx && input.hasNowSection) {
        const lines: string[] = [];
        const lineIndex = new Map<string, number>();
        const slots: Array<number[] | null> = [];
        let sliceStartedAt = Date.now();
        for (let index = 0; index < count; index += 1) {
            // 掛單在背景跑：每算一小段就讓出主執行緒，不卡畫面
            if (Date.now() - sliceStartedAt > 30) {
                await new Promise(resolve => setTimeout(resolve, 0));
                sliceStartedAt = Date.now();
            }
            const at = startMs + index * step;
            let text = "";
            try {
                text = renderPrivateChatTailSection("now", { ...input.ctx, now: new Date(at) })[0] ?? "";
            } catch { /* 這格算不出來就照舊 */ }
            if (!isReplaceableNowSection(text)) {
                slots.push(null);
                continue;
            }
            slots.push(text.split("\n").map(line => {
                let known = lineIndex.get(line);
                if (known === undefined) {
                    known = lines.length;
                    lines.push(line);
                    lineIndex.set(line, known);
                }
                return known;
            }));
        }
        if (slots.some(Boolean)) {
            nowSlots.lines = lines;
            nowSlots.slots = slots;
        }
    }
    meta.nowSlots = nowSlots;
    return meta;
}
