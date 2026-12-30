// 新手提示「按星星才會有回覆」：看現有的聊天紀錄判斷是不是新手，收過幾次回覆就記一筆，以後都不再出現。
import { kvGet, kvSet } from "./kv-db";
import { isCallCancelMarker } from "./call-marker";
import { loadChatMessages, loadChatSessions, type ChatMessage } from "./chat-storage";

const STAR_HINT_DONE_KEY = "float_star_hint_done_v1";
/** 傳了訊息、也等到回覆，這樣來回幾次就算會了 */
export const STAR_HINT_ROUNDS = 3;

/** 從別的平台貼進來的對話不算 */
const typed = (message: ChatMessage) => !message.id.startsWith("txtimp_") && message.role !== "system";

/** 記下來：之後清掉聊天紀錄也不再出現 */
export function rememberStarLearned(): void {
  if (kvGet(STAR_HINT_DONE_KEY) !== "1") kvSet(STAR_HINT_DONE_KEY, "1");
}

/** 會按星星了沒有。以前聊過的人第一次問就是 true，不會突然冒出提示 */
export function starHintLearned(): boolean {
  if (kvGet(STAR_HINT_DONE_KEY) === "1") return true;
  let rounds = 0;
  for (const session of loadChatSessions()) {
    let asked = false;
    for (const message of loadChatMessages(session.id)) {
      if (!typed(message)) continue;
      if (message.role === "user") asked = true;
      else if (asked) { asked = false; rounds += 1; }
      if (rounds >= STAR_HINT_ROUNDS) return true;
    }
  }
  return false;
}

/** 停在她傳的那一則就回傳那一則；他回了、收回了都沒有 */
export function waitsForStar(messages: readonly ChatMessage[]): ChatMessage | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === "system") continue; // 擲骰子的結果是系統旁白，跳過
    if (isCallCancelMarker(messages[i].content)) { // 沒接通就取消的那通：連同「發起了」一起跳過，看打之前
      if (/^\[.*發起了群?(?:語音|視訊|影片)通話\]$/.test(messages[i - 1]?.content ?? "")) i -= 1;
      continue;
    }
    return messages[i].role === "user" && !messages[i].isRetracted ? messages[i] : null;
  }
  return null;
}
