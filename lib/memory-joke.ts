// lib/memory-joke.ts — 她說「騙你的啦」：前面那句已經存成事實的，照取消處理：標成過去，字不改、不刪；另外由呼叫端留底。
// 一條裡還有別的事的，只拿掉那一句。她自己寫的、改過的不動。
import { chatMessageLines } from "./chat-storage";
import type { PastMark } from "./her-corrections";
import { TEASING } from "./memory-gate";
import { currentContent } from "./memory-how-known";
import { isUserMemory } from "./memory-patch";
import { dropClauses, sourceIds } from "./memory-revise";
import { canon, sharesMatter } from "./memory-stance";
import type { MemoryEntry } from "./memory-types";

export type TakenBack = { entry: MemoryEntry; /** 改成什麼；整條標成過去的就是原文 */ content: string; change: (current: MemoryEntry) => MemoryEntry | null };

/** joked：她後來說是騙人的那則 → 是哪一則說破的 */
export function tookBack(joked: ReadonlyMap<string, { id: string; text: string }>, entries: readonly MemoryEntry[], now: string): TakenBack[] {
  if (!joked.size) return [];
  const lines = chatMessageLines(joked.keys());
  return entries.flatMap((entry): TakenBack[] => {
    const content = currentContent(entry);
    if (isUserMemory(entry) || entry.metadata?.past || entry.metadata?.fiction || TEASING.test(content)) return [];
    const id = sourceIds(entry).find(id => { const said = lines.get(id); return joked.has(id) && said && sharesMatter(canon(content), canon(said.text)); });
    if (!id) return [];
    const by = joked.get(id)!, said = by.text.replace(/\s+/g, " ").replace(/；/g, "，").trim().slice(0, 60);
    const rest = /[，。；！？\n]./.test(content) ? dropClauses(content, lines.get(id)!.text) : "", left = rest && rest !== content ? rest : content;
    return [{ entry, content: left, change: current => {
      if (current.content !== entry.content) return null;
      if (left !== content) {
        const { embedding: _embedding, ...plain } = current;
        return { ...plain, content: left, updatedAt: now, metadata: { ...current.metadata, correctedFrom: content, contentEditedAt: now, corrections: [...(Array.isArray(current.metadata?.corrections) ? current.metadata.corrections as unknown[] : []), { at: now, text: left, was: content, day: now.slice(0, 10) }] } };
      }
      const unpin = Boolean(current.metadata?.pinnedUntil) && !current.metadata?.pinDone;
      const past: PastMark = { id: by.id, at: now, kind: "change", scope: "now", said, joke: true, ...(unpin ? { unpinned: true } : {}) };
      return { ...current, updatedAt: now, metadata: { ...current.metadata, past, ...(unpin ? { pinDone: true } : {}) } };
    } }];
  });
}
