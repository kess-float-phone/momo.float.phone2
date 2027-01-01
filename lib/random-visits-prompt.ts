// lib/random-visits-prompt.ts — 「隨機找你」到了時間給模型看的那一段。開口、限制沿用主動訊息原有的規則，這裡只多說由頭從哪來。
import { PREV_PROACTIVE_CONTENT_LINES, PROACTIVE_LIMITS, PROACTIVE_OPEN_RULE } from "./chat-alive";
import { explainImageGenerationGap } from "./image-generation-service";
import { reword } from "./prompt-wording";
import { loadChatMessages } from "./chat-storage";
import { resolveUserIdentity } from "./settings-storage";
import type { TimedWakeSchedule } from "./timed-wake-storage";

export const RANDOM_VISIT_REASON = "由頭從你自己這邊來：你此刻的行程、剛發生的事，或剛看到、聽到的東西，挑一件具體的。要跟「當前正在進行的日程」和「此刻」對得上。";

/** 這次收得到什麼：別的會被丟掉（見 reply-limit），要先講，不然他會說傳了、她卻沒收到 */
export const randomVisitMedia = (canPhoto: boolean, userName: string): string => [
  canPhoto
    ? `這次只收得到打字、表情包、引用和照片。真的有東西想給${userName}看，才照原本的照片格式傳一張，最多一張；沒有就不傳。禁止說傳了、拍給${userName}看了，卻沒有輸出照片那一行。`
    : `這次只收得到打字、表情包和引用。禁止傳照片，也禁止說自己傳了照片、拍給${userName}看了。`,
  "禁止語音條、打電話、拍一拍，禁止傳或收紅包、轉帳、代付，禁止傳禮物、位置、名片、音樂，也禁止說自己傳了或收了。",
].join("");

export function buildRandomVisitPrompt(wake: Pick<TimedWakeSchedule, "characterId" | "sessionId">): string {
  const userName = resolveUserIdentity(wake.characterId, "chat")?.name?.trim() || "對方";
  const last = loadChatMessages(wake.sessionId, 60).filter(item => (item.role === "user" || item.role === "assistant") && !item.isRetracted).pop();
  return [
    "<random_visit_instruction>",
    `現在你想起${userName}，主動傳訊息過去。這次要傳。`,
    RANDOM_VISIT_REASON,
    ...(last?.role === "user" ? [`${userName}上次傳的你還沒回，先接著回，再說你的事。`] : []),
    reword(PROACTIVE_OPEN_RULE).replaceAll("{{user}}", userName),
    `${PREV_PROACTIVE_CONTENT_LINES[0]}${PROACTIVE_LIMITS}`.replaceAll("{{user}}", userName),
    randomVisitMedia(explainImageGenerationGap(wake.characterId, "chat") === null, userName),
    "</random_visit_instruction>",
  ].join("\n");
}
