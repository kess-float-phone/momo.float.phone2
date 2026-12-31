// lib/group-now.ts
// 群聊的「此刻」：每位成員照自己的作息現在在做什麼（睡覺、忙、空閒），以及距離群裡上一則隔了多久。
// 私聊最新訊息旁有「此刻」，群聊以前沒有：成員半夜在睡也照樣秒回、上班中也聊得飛快。
// 只讀本機設定與已載入的歷史，不增加請求；只給狀態與事實，怎麼反應由各成員照人設決定。

import { getRoutineState, loadCharRoutine, loadScheduleHints, ongoingPlanText, type CharRoutine, type ScheduleHints } from "./char-routine";
import { describeGapPlain } from "./chat-alive";
import { toGroupVisibleItem } from "./schedule-relations";
import { GOAL_TERM_LABEL, GOAL_TERMS, loadCharGoals } from "./char-goals";
import { buildMoodPromptLine, getMoodState, moodBaselineLabel } from "./mood-tracker";
import type { ChatMessage } from "./chat-storage";

const MIN = 60_000;
/** 成員在群裡說過話後這麼久之內算醒著（和私聊「剛還在聊不會聊到一半睡著」同一個寬限） */
const AWAKE_AFTER_SPEAKING_MS = 90 * MIN;

export type GroupNowMember = {
    id: string;
    name: string;
    /** 成員自己的時區；沒設用使用者時區 */
    timeZone: string;
    routine: CharRoutine | null;
    hints?: ScheduleHints | null;
    /** 本體（AI 本人）不套作息 */
    aiSelf?: boolean;
};

function clock(date: Date, timeZone: string): string {
    try {
        return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
    } catch {
        return "";
    }
}

/** 群聊尾端連續的使用者訊息，與其前一則（任何人）的時間差；尾端不是使用者或沒有前一則回 null。 */
export function groupGapBeforeLatestUserTurn(history: Array<Pick<ChatMessage, "role" | "createdAt">>): number | null {
    const turns = history.filter(m => (m.role === "user" || m.role === "assistant") && m.createdAt);
    if (!turns.length || turns[turns.length - 1].role !== "user") return null;
    let start = turns.length - 1;
    while (start > 0 && turns[start - 1].role === "user") start -= 1;
    if (start === 0) return null;
    const gap = new Date(turns[start].createdAt).getTime() - new Date(turns[start - 1].createdAt).getTime();
    return Number.isFinite(gap) && gap > 0 ? gap : null;
}

/** 每位成員最後一次在群裡說話的時間（毫秒）；比 now 還晚的不算。 */
export function lastSpokeAt(history: Array<Pick<ChatMessage, "role" | "createdAt" | "senderCharacterId">>, now = Infinity): Map<string, number> {
    const out = new Map<string, number>();
    for (const m of history) {
        if (m.role !== "assistant" || !m.senderCharacterId) continue;
        const at = new Date(m.createdAt).getTime();
        if (Number.isFinite(at) && at <= now && at > (out.get(m.senderCharacterId) ?? 0)) out.set(m.senderCharacterId, at);
    }
    return out;
}

/** 一位成員此刻的狀態；沒設作息回空字串。 */
export function describeMemberNow(member: GroupNowMember, now: Date, spokeAt?: number): string {
    if (member.aiSelf || !member.routine) return "";
    const state = getRoutineState(member.routine, now, member.timeZone, null, member.hints ?? null);
    const until = (d?: Date) => {
        const t = d ? clock(d, member.timeZone) : "";
        return t ? `，到約 ${t}` : "";
    };
    if (state.kind === "sleep") {
        // 剛在群裡說過話：還醒著，不會聊到一半睡著
        if (spokeAt && spokeAt <= now.getTime() && now.getTime() - spokeAt <= AWAKE_AFTER_SPEAKING_MS) return "已經過了平常睡覺的時間，但剛還在群裡聊，還醒著";
        return `照作息在睡覺${until(state.endsAt)}；睡著的人通常不會出聲，被吵醒才可能冒一句`;
    }
    if (state.kind === "busy") return `正在忙（${state.label}${until(state.endsAt)}），${state.dnd ? "沒辦法看手機" : "只能抽空看手機"}`;
    if (state.rest) return `休息中（${state.label}${until(state.endsAt)}）`;
    const doing = ongoingPlanText(member.hints, now, member.timeZone);
    return doing ? `${doing}，看得到訊息` : "空閒";
}

/** 「### 此刻（群成員）」段；沒有任何可說的（沒人設作息、間隔不到一小時）回空字串。 */
export function buildGroupNowBlock(input: {
    now: Date;
    members: GroupNowMember[];
    history: Array<Pick<ChatMessage, "role" | "createdAt" | "senderCharacterId">>;
}): string {
    const lines: string[] = [];
    const gap = groupGapBeforeLatestUserTurn(input.history);
    const plain = gap ? describeGapPlain(gap) : "";
    if (plain) lines.push(`距離群裡上一則訊息隔了${plain}；自然接上，不必特別提。`);
    const spoke = lastSpokeAt(input.history, input.now.getTime());
    const states = input.members
        .map(m => ({ name: m.name, text: describeMemberNow(m, input.now, spoke.get(m.id)) }))
        .filter(item => item.text);
    for (const item of states) lines.push(`${item.name}：${item.text}`);
    if (!lines.length) return "";
    if (states.length) lines.push("這是各成員照自己的作息大概在做什麼；誰會出現、回得快慢和長短、語氣受不受影響，照各自人設決定。沒列到的成員照人設自己判斷。");
    lines.push("時間只是背景，不用每次都提。");
    return `### 此刻（群成員）\n${lines.map(l => `- ${l}`).join("\n")}`;
}

/** 從存檔讀每位成員的作息與今天日程裡的睡覺／最早一項。 */
export function loadGroupNowMembers(
    members: Array<{ id: string; name: string; timeZone?: string; aiSelf?: boolean }>,
    userTimeZone: string,
    now: Date,
    userName?: string,
): GroupNowMember[] {
    return members.map(m => {
        if (m.aiSelf) return { id: m.id, name: m.name, timeZone: userTimeZone, routine: null, aiSelf: true };
        let routine: CharRoutine | null = null;
        let hints: ScheduleHints | null = null;
        try {
            routine = loadCharRoutine(m.id);
            // 這段全群共用：跟使用者約的事只寫「有私人安排」
            hints = routine ? loadScheduleHints(m.id, now, undefined, item => toGroupVisibleItem(item, m.id, userName)) : null;
        } catch { /* 讀不到就當沒設 */ }
        return { id: m.id, name: m.name, timeZone: m.timeZone || userTimeZone, routine, hints };
    });
}

/**
 * 一位成員自己的目標與心情基調，壓成一行（私聊、朋友圈有，群聊以前沒有）。
 * 放在這位成員自己的 <member> 區塊裡（和他的行程同一段），別的成員看不到。都沒有回空字串。
 */
export function buildMemberDriveLine(characterId: string, now: number = Date.now()): string {
    const parts: string[] = [];
    try {
        const { goals } = loadCharGoals(characterId);
        const byTerm = GOAL_TERMS
            .map(t => {
                const items = goals.filter(g => g.term === t).map(g => g.text);
                return items.length ? `${GOAL_TERM_LABEL[t]}：${items.join("、")}` : "";
            })
            .filter(Boolean);
        if (byTerm.length) parts.push(`自己的目標（${byTerm.join("；")}）`);
    } catch { /* 讀不到就不說 */ }
    try {
        // 心情沒開或太久沒更新時 buildMoodPromptLine 回空字串，照同一個判斷
        if (buildMoodPromptLine(characterId, now)) {
            const s = getMoodState(characterId);
            parts.push(`這陣子的心情基調：${moodBaselineLabel(s.baseline)}${s.cooling ? "，覺得對方最近有點冷淡" : ""}`);
        }
    } catch { /* 讀不到就不說 */ }
    if (!parts.length) return "";
    return `【目標與心情】${parts.join("；")}。聊得順時可以主動提目標的進度和想法，說過的有新進展才再提；心情照人設決定要不要表現出來，禁止報告。`;
}
