// lib/memory-said.ts — 一條記憶是從哪幾句話來的、每句是誰說的：給共用檢查（memory-gate）比對用。
// 誰說的照訊息本身判斷，不是模型填的。只看聊天；線下、信、便籤牆照原始資料的作者。
import { chatMessageLines, loadChatMessages, loadChatSessions } from "./chat-storage";
import { jokedLines, splitJoke } from "./her-corrections";
import type { SaidLine } from "./memory-gate";
import type { MemoryEntry } from "./memory-types";
import type { NativeTimelineEntry } from "./short-term-assembler";
import { spoken } from "./memory-revise";
import { withoutQuoteHead } from "./chat-line-notes";

const MAX_LINES = 8, MAX_CHARS = 160;
/** 短答要連前一句問的、提問要連後一句答的一起看 */
const AROUND = 2;
export type Speaker = { id: string; name: string };

/** 群聊那則前面有人名：拿掉；看編號認人，不看名字 */
const isTalk = (entry: NativeTimelineEntry) => entry.sourceApp === "chat" && (entry.sourceDetail === "direct" || entry.sourceDetail === "group") && !entry.reading;
/** 跟他的私聊是哪一個聊天室 */
const directRoom = (characterId: string) => loadChatSessions().find(session => !session.isGroup && session.contactId === characterId)?.id;
/** 她在私聊裡說過的話和時間（到 until 為止最近的幾百句）：看說「明天」之前有沒有睡過 */
export function herDirectLines(characterId: string, until: string): Array<{ at: string; text: string }> {
  const room = directRoom(characterId);
  return room ? loadChatMessages(room).filter(message => message.role === "user" && !message.isRetracted && message.createdAt <= until).slice(-400).map(message => ({ at: message.createdAt, text: message.content ?? "" })) : [];
}
const roomOf = (entry: NativeTimelineEntry) => entry.sourceDetail === "group" ? `g:${entry.groupSessionId ?? ""}` : "direct";

function lineOf(entry: NativeTimelineEntry, me: Speaker): SaidLine | null {
  if (entry.herWords) return entry.herWords.length ? { by: "user", text: entry.herWords.join("。").slice(0, MAX_CHARS * 3) } : null;
  if (!isTalk(entry)) return null;
  const text = withoutQuoteHead(spoken(entry.content)).trim().slice(0, MAX_CHARS);
  if (!text) return null;
  const him = entry.sourceDetail === "direct" ? entry.authorType === "character" : entry.authorId === me.id;
  return { by: entry.byUser ? "user" : him ? "me" : "other", text, id: entry.id };
}

/** 這幾則和同一個聊天室裡的前後兩句；分不出是誰說的紀錄不列。joked：她後來說是騙人的那幾則 */
export function saidAround(ids: readonly string[], events: readonly NativeTimelineEntry[], me: Speaker, joked: { has(id: string): boolean } = new Set<string>()): SaidLine[] {
  const rooms = new Map<string, number[]>(), own: number[] = [];
  events.forEach((entry, at) => { if (!lineOf(entry, me)) return; if (!isTalk(entry)) { if (ids.includes(entry.id)) own.push(at); return; } const room = roomOf(entry), list = rooms.get(room); if (list) list.push(at); else rooms.set(room, [at]); });
  const wanted = new Set(own);
  for (const list of rooms.values()) list.forEach((at, i) => { if (ids.includes(events[at].id)) for (const near of list.slice(Math.max(0, i - AROUND), i + AROUND + 1)) wanted.add(near); });
  const all = [...wanted].sort((a, b) => a - b);
  // 太多就先留真的對得上的那幾則
  const picked = all.length <= MAX_LINES ? all : [...all.filter(at => ids.includes(events[at].id)), ...all.filter(at => !ids.includes(events[at].id))].slice(0, MAX_LINES).sort((a, b) => a - b);
  return picked.flatMap(at => {
    const line = lineOf(events[at], me)!;
    if (line.by !== "user" || !line.id) return [line];
    return joked.has(line.id) ? [{ ...line, joke: true as const }] : splitJoke(line.text).map(({ text, joke }) => ({ ...line, text, ...(joke ? { joke: true as const } : {}) }));
  });
}

/** 這批聊天裡她後來說是騙人的那幾則（往前多看一小段，前面那句可能上次就整理過了）→ 是哪一則說破的 */
export function jokedIn(events: readonly NativeTimelineEntry[], me: Speaker): ReturnType<typeof jokedLines> {
  const out: ReturnType<typeof jokedLines> = new Map();
  const first = new Map<string, string>(), direct = directRoom(me.id);
  for (const entry of events) { const session = isTalk(entry) ? entry.sourceDetail === "group" ? entry.groupSessionId : direct : undefined; if (session && !first.has(session)) first.set(session, entry.id); }
  for (const [session, id] of first) {
    const messages = loadChatMessages(session), at = messages.findIndex(message => message.id === id);
    const lines = messages.slice(Math.max(0, at - 14)).filter(message => !message.isRetracted && (message.role === "user" || message.role === "assistant") && message.content?.trim())
      .map(message => ({ id: message.id, by: message.role === "user" ? "user" as const : !message.senderCharacterId || message.senderCharacterId === me.id ? "me" as const : "other" as const, text: message.content }));
    for (const [joked, by] of jokedLines(lines)) out.set(joked, by);
  }
  return out;
}

const flat = (text: string) => text.replace(/\s+/g, "");
/** 存著的原話照聊天現在的樣子：收回、刪掉的不用，改過的用新的。以前沒記原話的，照出處的編號查。只查這幾條，不讀全部聊天 */
export function withSaid(entries: readonly MemoryEntry[]): MemoryEntry[] {
  const refs = (entry: MemoryEntry) => entry.metadata?.said || !Array.isArray(entry.metadata?.proof) ? [] : (entry.metadata.proof as Array<{ id?: unknown; quote?: unknown }>).filter(ref => typeof ref?.id === "string" && typeof ref.quote === "string") as Array<{ id: string; quote: string }>;
  const kept = (entry: MemoryEntry) => Array.isArray(entry.metadata?.said) ? (entry.metadata.said as SaidLine[]).filter(line => line && typeof line.text === "string") : [];
  const lines = chatMessageLines(entries.flatMap(entry => [...refs(entry).map(ref => ref.id), ...kept(entry).flatMap(line => line.id ?? [])]));
  return entries.map(entry => {
    if (Array.isArray(entry.metadata?.said)) {
      const old = kept(entry), said = old.flatMap((line): SaidLine[] => {
        if (!line.id) return [line];
        const now = lines.get(line.id);
        return !now ? [] : flat(now.text).includes(flat(line.text)) ? [line] : [{ by: line.by, text: now.text.trim().slice(0, MAX_CHARS), id: line.id }];
      });
      return said.length === old.length && said.every((line, i) => line === old[i]) ? entry : { ...entry, metadata: { ...entry.metadata, said } };
    }
    const said = refs(entry).flatMap(({ id, quote }): SaidLine[] => { const line = lines.get(id); return line && line.by !== "other" ? [{ by: line.by, text: line.text.slice(0, MAX_CHARS) || quote, id }] : []; });
    return said.length ? { ...entry, metadata: { ...entry.metadata, said } } : entry;
  });
}

/** 收回、改過字的那幾則：記憶跟著改寫時，出處和原話一起更新 */
export function reworded(metadata: MemoryEntry["metadata"], changes: ReadonlyArray<{ id: string; after: string | null }>): Record<string, unknown> {
  const next = new Map(changes.map(change => [change.id, change.after]));
  const out: Record<string, unknown> = {};
  if (Array.isArray(metadata?.proof)) out.proof = (metadata.proof as Array<{ id: string; quote: string }>).flatMap(ref => { const after = next.get(ref.id); return after === undefined ? [ref] : after === null ? [] : [{ ...ref, quote: after.includes(ref.quote) ? ref.quote : after.trim().slice(0, 60) }]; });
  if (Array.isArray(metadata?.said)) out.said = (metadata.said as SaidLine[]).flatMap(line => { const after = line.id ? next.get(line.id) : undefined; return after === undefined ? [line] : after === null ? [] : [{ ...line, text: after.trim().slice(0, MAX_CHARS) }]; });
  return out;
}
