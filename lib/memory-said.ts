// lib/memory-said.ts — 一條記憶是從哪幾句話來的、每句是誰說的：給共用檢查（memory-gate）比對用。
// 誰說的照訊息本身判斷，不是模型填的。只看聊天；線下、信、便籤牆照原始資料的作者。
import { chatMessageLines } from "./chat-storage";
import type { SaidLine } from "./memory-gate";
import type { MemoryEntry } from "./memory-types";
import type { NativeTimelineEntry } from "./short-term-assembler";
import { spoken } from "./memory-revise";
import { withoutQuoteHead } from "./chat-line-notes";

const MAX_LINES = 8, MAX_CHARS = 160;
/** 短答要連前一句問的、提問要連後一句答的一起看 */
const AROUND = 2;

function lineOf(entry: NativeTimelineEntry, characterName: string): SaidLine | null {
  if (entry.herWords) return entry.herWords.length ? { by: "user", text: entry.herWords.join("。").slice(0, MAX_CHARS * 3) } : null;
  if (entry.sourceApp !== "chat" || (entry.sourceDetail !== "direct" && entry.sourceDetail !== "group") || entry.reading) return null;
  const text = withoutQuoteHead(spoken(entry.content)).trim().slice(0, MAX_CHARS);
  if (!text) return null;
  const him = entry.sourceDetail === "direct" ? entry.authorType === "character" : entry.content.includes(` ${characterName}: `);
  return { by: entry.byUser ? "user" : him ? "me" : "other", text };
}

/** 這幾則和前後兩句；分不出是誰說的紀錄不列 */
export function saidAround(ids: readonly string[], events: readonly NativeTimelineEntry[], characterName: string): SaidLine[] {
  const wanted = new Set<number>();
  events.forEach((entry, at) => { if (ids.includes(entry.id)) for (let i = Math.max(0, at - AROUND); i <= Math.min(events.length - 1, at + AROUND); i += 1) wanted.add(i); });
  const own = [...wanted].sort((a, b) => a - b).filter(at => lineOf(events[at], characterName));
  // 太多就先留真的對得上的那幾則
  const picked = own.length <= MAX_LINES ? own : [...own.filter(at => ids.includes(events[at].id)), ...own.filter(at => !ids.includes(events[at].id))].slice(0, MAX_LINES).sort((a, b) => a - b);
  return picked.map(at => lineOf(events[at], characterName)!);
}

/** 以前存的沒有記是誰說的：照出處的訊息編號查一次（只查這幾條，不讀全部聊天） */
export function withSaid(entries: readonly MemoryEntry[]): MemoryEntry[] {
  const refs = (entry: MemoryEntry) => entry.metadata?.said || !Array.isArray(entry.metadata?.proof) ? [] : (entry.metadata.proof as Array<{ id?: unknown; quote?: unknown }>).filter(ref => typeof ref?.id === "string" && typeof ref.quote === "string") as Array<{ id: string; quote: string }>;
  const lines = chatMessageLines(entries.flatMap(entry => refs(entry).map(ref => ref.id)));
  return entries.map(entry => {
    const said = refs(entry).flatMap(({ id, quote }): SaidLine[] => { const line = lines.get(id); return line ? [{ by: line.by, text: line.text.slice(0, MAX_CHARS) || quote }] : []; });
    return said.length ? { ...entry, metadata: { ...entry.metadata, said } } : entry;
  });
}
