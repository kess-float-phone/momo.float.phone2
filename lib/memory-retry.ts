// lib/memory-retry.ts — 上次整理時對不上原話、沒存進去的：下次整理附在同一次請求裡，照原話重寫一次。
// 只試一次，不另外呼叫；原話找不到的先放著，她一樣可以按「加回去」。
import { loadChatMessages, loadChatSessions } from "./chat-storage";
import { formatPromptEventLabel } from "./prompt-time";
import { loadUnproven, proofCode, type UnprovenMemory } from "./memory-proof";
import { sourceIds } from "./memory-revise";
import type { MemoryEntry } from "./memory-types";
import type { NativeTimelineEntry } from "./short-term-assembler";

/** 一次最多試幾條，每條最多附幾則原話 */
const MAX_RETRY = 3, MAX_LINES = 6, MAX_CHARS = 200, AROUND = 1;

export type Retries = { items: Array<{ code: string; item: UnprovenMemory; codes: string[] }>; lines: NativeTimelineEntry[]; first: number };

/** first：這批聊天有幾則，原話的代號接在後面 */
export function pickRetries(characterId: string, entries: readonly MemoryEntry[], first: number, { userName, characterName, timeZone }: { userName: string; characterName: string; timeZone: string }): Retries {
  const waiting = loadUnproven(characterId).filter(item => !item.again && sourceIds(item.entry).length > 0).slice(-MAX_RETRY);
  const out: Retries = { items: [], lines: [], first };
  if (!waiting.length) return out;
  const session = loadChatSessions().find(item => !item.isGroup && item.contactId === characterId);
  const messages = session ? loadChatMessages(session.id) : [];
  const known = new Set(entries.map(entry => entry.content));
  for (const item of waiting) {
    if (known.has(item.entry.content)) continue;
    const ids = new Set(sourceIds(item.entry)), at = new Set<number>();
    messages.forEach((message, i) => { if (ids.has(message.id)) for (let j = Math.max(0, i - AROUND); j <= Math.min(messages.length - 1, i + AROUND); j += 1) at.add(j); });
    const lines = [...at].sort((a, b) => a - b).map(i => messages[i]).filter(message => (message.role === "user" || message.role === "assistant") && !message.isRetracted && !message.mediaType && message.content?.trim()).slice(0, MAX_LINES);
    // 她的話都不在了：重寫也沒有根據
    if (!lines.some(message => message.role === "user")) continue;
    const codes = lines.map(message => {
      const same = out.lines.findIndex(line => line.id === message.id);
      if (same >= 0) return proofCode(first + same);
      const mine = message.role === "user";
      out.lines.push({ id: message.id, sourceApp: "chat", sourceDetail: "direct", authorType: mine ? "user" : "character", ...(mine ? { byUser: true as const } : {}), sessionId: message.sessionId, timestamp: message.createdAt, content: `${formatPromptEventLabel("私聊", message.createdAt, true, { timeZone })} ${mine ? userName : characterName}: ${message.content.trim().slice(0, MAX_CHARS)}` });
      return proofCode(first + out.lines.length - 1);
    });
    out.items.push({ code: `R${out.items.length + 1}`, item, codes });
  }
  return out;
}

/** 這條重試附的那幾則，照代號的順序 */
export const retryLinesOf = ({ lines, first }: Pick<Retries, "lines" | "first">, codes: readonly string[]): NativeTimelineEntry[] => codes.map(code => lines[Number(code.slice(1)) - 1 - first]).filter(Boolean);

export function retrySection({ items, lines, first }: Retries): string {
  if (!items.length) return "";
  return `

【上次沒存進去的】
下面 [R] 開頭的幾條，上次寫的跟原話對不上，所以沒有存。照後面的原話各重寫一次，跟其他記憶放在同一個陣列，多附一個欄位 retry 填代號，proof 照樣要填。裡面寫了好幾件不相干的事，就拆成好幾條，都填同一個 retry，禁止漏掉任何一件。原話撐不起來的，就不要寫那一條。
${items.map(({ code, item, codes }) => `[${code}] ${item.entry.content.replace(/\s*\n\s*/g, " ")}（沒存的原因：${item.reason}；看 ${codes.join("、")}）`).join("\n")}
原話：
${lines.map((line, i) => `[${proofCode(first + i)}] ${line.content.replace(/\s*\n\s*/g, " ")}`).join("\n")}`;
}
