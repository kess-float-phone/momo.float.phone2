// lib/moments-now.ts
// 朋友圈的「此刻」：發文、留言、回覆前，他照自己的作息現在在做什麼、自己的目標與心情基調。
// 發文提示詞要「從最近真實生活、日程、心情取材」，以前只給了日程表，沒給他此刻的狀態與目標，
// 半夜照樣精神飽滿地發文、留言也和私聊裡的他對不上。只讀本機設定，不增加請求。

import { getRoutineState, loadCharRoutine, loadScheduleHints, type CharRoutine, type ScheduleHints } from "./char-routine";
import { buildGoalsPromptLine } from "./char-goals";
import { describeScheduleNow } from "./schedule-now";
import { buildMoodPromptLine } from "./mood-tracker";

function clock(date: Date, timeZone: string): string {
    try {
        return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
    } catch {
        return "";
    }
}

/** 他此刻照作息在做什麼（朋友圈用：不是被訊息吵醒，是自己在滑手機）；沒設作息回空字串。 */
export function describeMomentsRoutineNow(routine: CharRoutine | null, now: Date, timeZone: string, hints?: ScheduleHints | null): string {
    if (!routine) return "";
    const state = getRoutineState(routine, now, timeZone, null, hints ?? null);
    const until = state.endsAt ? clock(state.endsAt, timeZone) : "";
    if (state.kind === "sleep") return `照作息你這時本來在睡覺${until ? `（平常睡到約 ${until}）` : ""}；這時還在滑手機就是睡不著、剛醒或熬夜，照人設決定`;
    if (state.kind === "busy") return `你正在忙（${state.label}${until ? `，到約 ${until}` : ""}），抽空滑手機`;
    if (state.rest) return `你在休息（${state.label}${until ? `，到約 ${until}` : ""}）`;
    return "你現在空閒";
}

/** 「### 此刻」段（朋友圈）；什麼都沒有回空字串。 */
export function buildMomentsNowBlock(input: { characterId: string; timeZone: string; now?: Date; aiSelf?: boolean; groupNames?: string[] }): string {
    const now = input.now ?? new Date();
    const lines: string[] = [];
    if (input.groupNames) {
        lines.push(input.groupNames.length
            ? `- 你在的群聊：${input.groupNames.map(n => `「${n}」`).join("、")}；發群訊息只能用這幾個群名`
            : "- 你目前不在任何群聊裡，不要發群訊息");
    }
    if (input.aiSelf) return lines.length ? ["### 此刻", ...lines].join("\n") : "";
    try {
        const routine = loadCharRoutine(input.characterId);
        const state = describeMomentsRoutineNow(routine, now, input.timeZone, routine ? loadScheduleHints(input.characterId, now) : null);
        if (state) lines.push(`- ${state}`);
        // 跟私聊、群聊同一句：這時段在哪、在做什麼，發文才不會跟狀態、日曆打架
        const schedule = describeScheduleNow(input.characterId, now);
        if (schedule !== "無") lines.push(`- 你此刻的日程：${schedule}`);
    } catch { /* 沒有作息就不說 */ }
    const goals = buildGoalsPromptLine(input.characterId);
    const mood = buildMoodPromptLine(input.characterId, now.getTime());
    const extra = [goals, mood].filter(Boolean).join("\n");
    if (!lines.length && !extra) return "";
    return ["### 此刻", ...lines, extra].filter(Boolean).join("\n");
}
