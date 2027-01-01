// 同一支測試要連考幾次：把上一次的記憶、聊天和設定清掉（正式用時每次都是全新的隱藏頁，不需要這個）
import { deleteChatSession, loadChatSessions } from "../../../lib/chat-storage";
import { kvEntries, kvRemove } from "../../../lib/kv-db";
import { deleteCharacterMemories } from "../../../lib/memory-storage";

export async function clearChatAndMemory(): Promise<void> {
    for (const id of ["exam_char", "exam_friend"]) await deleteCharacterMemories(id);
    for (const session of loadChatSessions()) deleteChatSession(session.id);
    for (const { key } of kvEntries()) kvRemove(key);
}
