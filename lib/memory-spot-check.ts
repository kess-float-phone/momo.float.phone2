// lib/memory-spot-check.ts — 角色當場記住的那條：存之前找出是從最近哪幾則來的，收回、改過時才跟得到。
// 只記出處，不判斷意思對不對；找不到就照舊存。不打 API。
import { loadChatMessages } from "./chat-storage";
import { memoryUserName } from "./memory-people";
import { sourceMessagesOf } from "./memory-revise";

/** 只看最近這幾則：再早的在平常整理時已經有出處 */
const RECENT = 60;

export function toldSources(request: { sessionId: string; characterId: string; content: string }): Record<string, unknown> | undefined {
  const lines = loadChatMessages(request.sessionId, RECENT).filter(message => (message.role === "user" || message.role === "assistant") && !message.isRetracted && !message.mediaType && message.content?.trim());
  const ids = sourceMessagesOf(request.content.split("使用者").join(memoryUserName(request.characterId)), lines.map(message => ({ id: message.id, content: message.content })));
  if (!ids.length) return undefined;
  // 她自己說的那幾句先留
  const found = lines.filter(message => ids.includes(message.id)).sort((a, b) => Number(b.role === "user") - Number(a.role === "user"));
  return { sourceMessageIds: ids, proof: found.slice(0, 4).map(message => ({ id: message.id, quote: message.content.trim().slice(0, 60) })) };
}
