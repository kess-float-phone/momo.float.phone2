// lib/group-now.ts — 群聊「此刻」：每位成員那邊幾點、睡著／在忙／空閒，和各自便利貼上的事，貼在最新訊息旁。
// 只讀本機設定與已載入的歷史，不連網、不讀全量。

import type { ChatMessage } from "./chat-storage";
import { computeGapBeforeLatestUserTurn, describeGapPlain, formatPeriodTime } from "./chat-alive";
import { getRoutineState, loadCharRoutine, loadScheduleHints, type CharRoutine, type RoutineState } from "./char-routine";

export type GroupNowMember = {
  id: string;
  name: string;
  /** 成員那邊的時區；本體或沒設時為空（照使用者時區） */
  timeZone?: string;
  aiSelf: boolean;
  /** 便利貼上的事（已從核心記憶拿出來） */
  pins?: string[];
};

export type GroupNowInput = {
  now: Date;
  userTimeZone: string;
  userName: string;
  members: GroupNowMember[];
  history: ChatMessage[];
  /** 測試用：取作息與日程 */
  loadRoutine?: (id: string) => CharRoutine | null;
};

function stateText(state: RoutineState, tz: string): string {
  const until = state.endsAt ? formatPeriodTime(state.endsAt, tz) : "";
  if (state.kind === "sleep") return `在睡覺${until ? `（原本睡到約${until}）` : ""}`;
  if (state.kind === "busy") return `正在忙（${state.label || "有事"}${until ? `，到約${until}` : ""}）`;
  return "空閒";
}

export function buildGroupNowBlock(input: GroupNowInput): string {
  const { now, userTimeZone, userName } = input;
  const userTime = formatPeriodTime(now, userTimeZone);
  if (!userTime) return "";
  const loadRoutine = input.loadRoutine ?? loadCharRoutine;
  const lines: string[] = [`${userName}那邊現在：${userTime}`];
  const gap = computeGapBeforeLatestUserTurn(input.history);
  const plain = gap ? describeGapPlain(gap.gapMs) : "";
  if (plain) lines.push(`${userName}距離上次在群組說話隔了${plain}`);
  let anyAsleep = false;
  let anyPins = false;
  for (const member of input.members) {
    const tz = (!member.aiSelf && member.timeZone) || userTimeZone;
    const parts: string[] = [];
    const time = formatPeriodTime(now, tz);
    if (time && tz !== userTimeZone) parts.push(`那邊${time}`);
    if (!member.aiSelf) {
      try {
        const routine = loadRoutine(member.id);
        if (routine) {
          const state = getRoutineState(routine, now, tz, null, loadScheduleHints(member.id, now));
          if (state.kind === "sleep") anyAsleep = true;
          parts.push(stateText(state, tz));
        }
      } catch { /* 作息讀不到就略過 */ }
    }
    const pins = (member.pins ?? []).map(p => p.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (pins.length) {
      anyPins = true;
      parts.push(`近期要記得：${pins.join("；")}`);
    }
    if (parts.length) lines.push(`${member.name}：${parts.join("；")}`);
  }
  if (anyAsleep) lines.push("在睡覺的成員通常不會出現在這一輪；真的被吵醒才回，語氣帶點睏。正在忙的回得短，或晚點再冒出來。");
  if (anyPins) lines.push("「近期要記得」只屬於那位成員自己；聊到相關時由他自然提起，不用每輪都講。");
  lines.push("時間只是背景，不用每次都提。");
  return `### 此刻（群組）\n${lines.map(l => `- ${l}`).join("\n")}`;
}
