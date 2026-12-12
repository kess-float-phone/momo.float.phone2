// lib/chat-session-remove.ts
// 「刪除會話」的一站式清理：除了會話本體和線上訊息（deleteChatSession），
// 還要把按 sessionId 散落在各處的狀態一併收走，避免留下殭屍資料。
// 單獨成檔案是因為 chat-storage 不能反向依賴 chat-offline-storage / follow-up-service。

import { deleteChatSession } from "./chat-storage";
import { clearChatOfflineTurns } from "./chat-offline-storage";
import { cancelBackgroundGeneration, cancelFollowUp } from "./follow-up-service";
import { clearTimedWakeSchedule } from "./timed-wake-storage";
import { saveStatusRegionConfig } from "./chat-status-region";
import { setSessionKeyboardAutoSendDebounce, setSessionKeyboardAutoSendEnabled } from "./keyboard-auto-send-config";
import { PENDING_REPLY_PREFIX } from "./friend-request-engine";
import { kvRemove } from "./kv-db";

// 與 chat-room.tsx 裡的同名常量保持一致（備份模組 data-management/modules.ts 也在用同樣的字面量）
const GENERATING_PREFIX = "chat-generating:";
const CHAT_OFFLINE_MODE_PREFIX = "chat-offline-mode:";
const CHAT_THEATER_MODE_PREFIX = "chat-theater-mode:";

export function removeChatSessionCompletely(sessionId: string): void {
    // 先掐掉可能還在往會話裡寫訊息的後臺任務
    cancelBackgroundGeneration(sessionId);
    cancelFollowUp(sessionId);
    clearTimedWakeSchedule(sessionId);

    // 會話本體 + 線上訊息 + 線下記錄
    deleteChatSession(sessionId);
    clearChatOfflineTurns(sessionId);

    // 按 sessionId 存的零散開關
    kvRemove(GENERATING_PREFIX + sessionId);
    kvRemove(CHAT_OFFLINE_MODE_PREFIX + sessionId);
    kvRemove(CHAT_THEATER_MODE_PREFIX + sessionId);
    kvRemove(PENDING_REPLY_PREFIX + sessionId);

    // 自定義狀態列：寫回預設值即等於刪掉該會話的條目
    saveStatusRegionConfig(sessionId, { mode: "native", contract: "", renderHtml: "", previewRaw: "" });
    // 鍵盤自動傳送的按會話配置
    setSessionKeyboardAutoSendEnabled(sessionId, false);
    setSessionKeyboardAutoSendDebounce(sessionId, null);
}
