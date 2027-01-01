// lib/memory-said.ts — 一條記憶是從哪句原話來的：照訊息編號查現在的樣子，收回的不用，改過的用新的。不讀全部聊天、不打 API。
import { chatMessageLines, loadChatMessages, loadChatSessions } from "./chat-storage";
import { isUserMemory } from "./memory-patch";
import { stateOf } from "./memory-state";
import { isSafety } from "./memory-proof";
import type { MemoryEntry } from "./memory-types";

/** 附在記憶後面的原話最多幾個字；一條最多幾句 */
const QUOTE_CHARS = 40, QUOTES_EACH = 2;
const flat = (text: string) => text.replace(/\s+/g, "");
const clip = (text: string) => text.length > QUOTE_CHARS ? `${text.slice(0, QUOTE_CHARS - 1)}…` : text;

/** 她在私聊裡說過的話和時間（到 until 為止最近的幾百句）：看說「明天」之前有沒有睡過 */
export function herDirectLines(characterId: string, until: string): Array<{ at: string; text: string }> {
  const room = loadChatSessions().find(session => !session.isGroup && session.contactId === characterId)?.id;
  return room ? loadChatMessages(room).filter(message => message.role === "user" && !message.isRetracted && message.createdAt <= until).slice(-400).map(message => ({ at: message.createdAt, text: message.content ?? "" })) : [];
}

const refsOf = (entry: MemoryEntry) => (Array.isArray(entry.metadata?.proof) ? entry.metadata.proof as Array<{ id?: unknown; quote?: unknown }> : [])
  .filter((ref): ref is { id: string; quote: string } => typeof ref?.id === "string" && typeof ref.quote === "string");

/** 意思寫反了影響最大的幾類：過敏、身體狀況、不要提的、約定、更正過的 */
export const needsQuote = (entry: MemoryEntry, now: number): boolean => entry.type === "long_term" && Boolean(
  entry.metadata?.correctedFrom !== undefined || entry.category === "promise" || (entry.metadata?.room === "hopes" && stateOf(entry) === "open") || (entry.metadata?.pinnedUntil && Date.parse(String(entry.metadata.pinnedUntil)) > now) || isSafety(entry.content, entry.metadata?.keep === true));

/** 這幾條的原話（id → 接在後面的一小段）。人名照訊息是誰發的寫，不看模型寫的 */
export function quoteNotes(entries: readonly MemoryEntry[], names: { user: string; me: string }, limit = Infinity): Map<string, string> {
  const wanted = entries.filter(entry => refsOf(entry).length && !isUserMemory(entry)), out = new Map<string, string>();
  if (!wanted.length) return out;
  const lines = chatMessageLines(wanted.flatMap(entry => refsOf(entry).map(ref => ref.id)));
  let used = 0;
  for (const entry of wanted) {
    const quotes = refsOf(entry).flatMap(({ id, quote }) => {
      const line = lines.get(id);
      // 收回、刪掉的不帶；改過的用新的
      if (!line) return [];
      return [`${line.by === "user" ? names.user : line.by === "me" || line.from === entry.characterId ? names.me : "別人"}說「${clip((flat(line.text).includes(flat(quote)) ? quote : line.text).replace(/\s+/g, " ").trim())}」`];
    });
    // 她說的那句先留
    const picked = [...quotes].sort((a, b) => Number(b.startsWith(names.user)) - Number(a.startsWith(names.user))).slice(0, QUOTES_EACH);
    const note = picked.length ? `（原話：${quotes.filter(quote => picked.includes(quote)).join("，")}）` : "";
    if (!note || used + note.length > limit) continue;
    used += note.length;
    out.set(entry.id, note);
  }
  return out;
}
export const QUOTE_RULE = "（後面附了原話的，以原話的意思為準；記的跟原話相反時，照原話。）";

/** 收回、改過字的那幾則：記憶跟著改寫時，出處一起更新 */
export function reworded(metadata: MemoryEntry["metadata"], changes: ReadonlyArray<{ id: string; after: string | null }>): Record<string, unknown> {
  const next = new Map(changes.map(change => [change.id, change.after])), out: Record<string, unknown> = {};
  if (Array.isArray(metadata?.proof)) out.proof = (metadata.proof as Array<{ id: string; quote: string }>).flatMap(ref => { const after = next.get(ref.id); return after === undefined ? [ref] : after === null ? [] : [{ ...ref, quote: after.includes(ref.quote) ? ref.quote : after.trim().slice(0, 60) }]; });
  // 以前另外存的那份原話：舊版還讀得到，跟著改
  if (Array.isArray(metadata?.said)) out.said = (metadata.said as Array<{ id?: string; text: string }>).flatMap(line => { const after = line.id ? next.get(line.id) : undefined; return after === undefined ? [line] : after === null ? [] : [{ ...line, text: after.trim().slice(0, 160) }]; });
  return out;
}
