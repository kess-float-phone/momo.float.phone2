// lib/memory-proof.ts — 整理記憶時只查事實：引用的那句話真的在聊天裡、真的是那個人說的。
// 意思對不對由模型判斷，程式不比字、不切句、不改寫。查不到的先放著，下次整理照原話重寫；過敏、身體狀況、不要提的一定先存。
// 劇情、線下、日記這類不是一句一句聊天的紀錄：原話片段在那則裡找得到就算。以前存的沒有出處，照常使用。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { normalizeForDedup, type SummaryItem } from "./memory-scoring";
import { spoken } from "./memory-revise";
import { quotedText, withoutQuoteHead } from "./chat-line-notes";
import { safetyItems } from "./core-safety";
import { inStory } from "./memory-same-thing";
import { isReadingTogetherEntry } from "./reading-together";
import type { MemoryEntry } from "./memory-types";
import type { NativeTimelineEntry } from "./short-term-assembler";

type Entry = Pick<NativeTimelineEntry, "id" | "content" | "sourceApp" | "sourceDetail" | "byUser" | "herWords" | "momentsMeta">;

export const proofCode = (index: number) => `T${index + 1}`;

/** 附在整理提示詞後面；自己改過提示詞的也有 */
export function proofSection(user: string): string {
  return `

【核對出處】
事件記錄每則前面的 [T1] 是代號，名字後面是那個人自己說的話。
- proof：這條是從哪幾句來的，寫成 [["T3","原話的一小段"]]，照抄，禁止改字、禁止自己編。寫到${user}的事，一定要附${user}自己說的那句；${user}只回「好」「嗯」這種短句時，連同被回答的那句一起附。後來改口的，附改口的那句。
- 寫之前照原話對一次：誰說的、誰對誰做、是要還是不要、會還是不會，禁止寫反。
- 提問、猜測、玩笑，禁止寫成${user}的打算；只想要一次，禁止寫成喜歡。玩笑、反話的 source 填 joke，content 要寫明是在開玩笑。
- 找不到${user}說的話，就不要寫成${user}的事。
- 寫到信、便利貼、等待，要寫出誰寄給誰、誰在等誰。`;
}

const FICTION = /故事情節，不是真的發生/;
/** 只有這幾種分得出每一句是誰說的 */
const isTalk = (entry: Entry) => entry.sourceApp === "moments" || (entry.sourceApp === "chat" && (entry.sourceDetail === "direct" || entry.sourceDetail === "group"));

/** 這則是一整段寫的，看不出每一句是誰說的 */
const isUnclear = (entry: Entry) => !entry.herWords && entry.sourceApp !== "custom_app" && !isReadingTogetherEntry(entry) && !isTalk(entry);
/** 這則裡使用者自己說的話 */
function ownWords(entry: Entry, user: string): string[] {
  // 知道作者是誰的（信、便籤牆、日記）：只認她親手寫的字
  if (entry.herWords) return entry.herWords;
  // 現實橋、自訂 App 寫進來的提醒和事件不是她開口說的
  if (entry.sourceApp === "custom_app") return [];
  // 共讀紀錄：只有「看了哪本、看到哪」算，底下是他寫的批註
  if (isReadingTogetherEntry(entry)) return [entry.content.split("\n")[0]];
  if (!isTalk(entry)) return [];
  if (entry.sourceApp !== "moments") return entry.byUser ? [withoutQuoteHead(spoken(entry.content))] : [];
  const meta = entry.momentsMeta;
  return meta ? [...(meta.author === user ? [meta.content] : []), ...meta.comments.filter(item => item.author === user).map(item => item.content)] : [];
}

const SHORT = 4;
const ANSWER_WITHIN = 6;
type Same = (text: string) => string;
const holds = (words: readonly string[], quote: string, same: Same) => {
  const wanted = normalizeForDedup(same(quote));
  return !!wanted && words.some(text => { const whole = normalizeForDedup(same(text)); return whole.includes(wanted) && wanted.length >= Math.min(SHORT, whole.length); });
};

/** 過敏、身體狀況、不要提的事：先看模型標的，沒標的靠字認（備援） */
const NOT_TO_MENTION = /(?:不要|別|不准|不想|不願意|禁止)[^，。；！？\n]{0,8}(?:提|聊|講|說|問)/;
export const isSafety = (text: string, keep = false): boolean => keep || NOT_TO_MENTION.test(text) || text.split(/[，。；！？\n]/).some(clause => safetyItems(clause, []).length > 0);
export const saysNotToMention = (text: string): boolean => NOT_TO_MENTION.test(text);

export type Found = { id: string; quote: string; /** 是不是使用者自己說的 */ hers: boolean; /** 事件、訪談這類整段寫的，看不出這句是誰說的 */ unclear?: true };
export type Facts = { proof: Found[]; /** 不能當成使用者的事存的原因；空的就是可以存 */ reason: string };

/** 一條一條查引用的原話。代號寫錯、話是真的：照話去找 */
export function checkFacts(items: ReadonlyArray<Pick<SummaryItem, "proof" | "howKnown">>, events: readonly Entry[], user: string, same: Same = text => text): Facts[] {
  const find = (code: string, quote: string): Found | string => {
    const at = /^T\d+$/.test(code) ? Number(code.slice(1)) - 1 : -1;
    const look = (entry: Entry | undefined): Found | null => {
      if (!entry) return null;
      const hers = holds(ownWords(entry, user), quote, same);
      return hers || holds([spoken(entry.content), entry.content], quote, same) ? { id: entry.id, quote: quote.trim().slice(0, 60), hers, ...(!hers && isUnclear(entry) ? { unclear: true as const } : {}) } : null;
    };
    const here = look(events[at]);
    if (here) return here;
    const other = normalizeForDedup(quote).length >= SHORT ? events.map(look).filter((found): found is Found => Boolean(found)) : [];
    return other.find(found => found.hers) ?? other[0] ?? (events[at] ? "附的那句話在聊天裡找不到" : "附的代號不存在");
  };
  return items.map(item => {
    const refs = (item.proof ?? []).map(ref => find(ref.code, ref.quote)), proof: Found[] = [];
    for (const found of refs) if (typeof found !== "string" && !proof.some(one => one.id === found.id && one.quote === found.quote)) proof.push(found);
    // 「好」「嗯」單獨一句看不出在答什麼：補上他前面問的那句
    for (const found of [...proof]) {
      if (!found.hers || normalizeForDedup(found.quote).length > SHORT || proof.length > 1) continue;
      const at = events.findIndex(entry => entry.id === found.id);
      if (at < 0 || quotedText(spoken(events[at].content))) continue;
      for (let i = at - 1; i >= 0 && at - i <= ANSWER_WITHIN; i -= 1) if (isTalk(events[i]) && !events[i].byUser) { proof.unshift({ id: events[i].id, quote: spoken(events[i].content).slice(0, 60), hers: false }); break; }
    }
    const wrong = refs.find((found): found is string => typeof found === "string");
    // 附了原話、卻一句都找不到的，不管是誰的事都不算
    const reason = refs.length && !proof.length ? wrong! : item.howKnown !== "user" || proof.some(found => found.hers || found.unclear) ? "" : proof.length ? "那句不是你說的" : "沒有附上你說的話";
    return { proof: proof.slice(0, 4), reason };
  });
}

// ── 故事裡的事 ──

const FICTION_ITEM = { test: (text: string) => /冒險|一起寫/.test(text) || inStory(text) };
const STORY_APPS = new Set(["story", "vn", "map", "cocreate"]);
const isFiction = (entry: Entry) => STORY_APPS.has(entry.sourceApp) || FICTION.test(entry.content);
/** 關係變了的說法：故事裡演到的，最容易被記成真的 */
const BOND = /訂婚|求婚|結婚|婚約|未婚[夫妻]|夫妻|交往|男女朋友|情侶|在一起了|分手|離婚|復合|懷孕/g;

/**
 * 這條記憶只有故事當根據嗎。from：對得上的那幾則紀錄。
 * 對得上的全是故事；或是寫到關係變了，這種話只在故事裡出現過，真的聊天裡沒有。
 */
export function onlyFromStory(content: string, from: readonly string[], events: readonly Entry[]): boolean {
  const mine = events.filter(entry => from.includes(entry.id));
  if (mine.length && mine.every(isFiction)) return true;
  if (!events.some(isFiction)) return false;
  const bonds = new Set(content.match(BOND) ?? []);
  if (!bonds.size) return false;
  const real = events.filter(entry => !isFiction(entry)).map(entry => spoken(entry.content)).join("\n");
  return ![...bonds].some(word => real.includes(word));
}
/** 已經寫明是故事的不再加；沒寫的補在最前面 */
export const asStory = (content: string): string => FICTION_ITEM.test(content) ? content : `一起寫的故事裡（不是真的發生）：${content}`;

/** 繁簡不同也要對得上：真的有對不上的才載入轉換 */
export async function sameScript(): Promise<Same> {
  try {
    const OpenCC = (await import("opencc-js/cn2t")).default;
    return OpenCC.Converter({ from: "cn", to: "tw" });
  } catch { return text => text; }
}

// ── 沒存進去的 ──

export const UNPROVEN_KEY = "float_memory_unproven_v1";
registerKvMigration(UNPROVEN_KEY);
const UNPROVEN_KEEP = 30;
export type UnprovenMemory = { id: string; at: string; reason: string; entry: MemoryEntry; /** 自動重試過幾次：只試一次 */ tries?: number; /** 照現在這套檢查試過了；以前那套試過沒過的再給一次機會 */ again?: true; /** 那次先存下的半句是哪條記憶：重試過了就換掉它 */ half?: string };
/** 記下這幾條重試過了，以後不再試 */
export function markRetried(characterId: string, ids: readonly string[]): void {
  if (ids.length) save(characterId, loadUnproven(characterId).map(item => ids.includes(item.id) ? { ...item, tries: (item.tries ?? 0) + 1, again: true } : item));
}

function readAll(): Record<string, UnprovenMemory[]> {
  try { const data: unknown = JSON.parse(kvGet(UNPROVEN_KEY) || "{}"); return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, UnprovenMemory[]> : {}; } catch { return {}; }
}
function save(characterId: string, list: UnprovenMemory[]): void {
  const all = readAll();
  if (list.length) all[characterId] = list.slice(-UNPROVEN_KEEP); else delete all[characterId];
  kvSet(UNPROVEN_KEY, JSON.stringify(all));
}
export const loadUnproven = (characterId: string): UnprovenMemory[] => { const list = readAll()[characterId]; return Array.isArray(list) ? list.filter(item => item?.entry?.content) : []; };
export function addUnproven(characterId: string, items: UnprovenMemory[]): void {
  if (!items.length) return;
  // 同一句只留最新的一份；數字中間的符號要留著看，「1/23 考試」和「12/3 考試」是兩件事
  const key = (item: UnprovenMemory) => item.entry.content.toLowerCase().replace(/[\s，。、！？；「」『』…~～]+/g, "");
  save(characterId, [...new Map([...loadUnproven(characterId), ...items].map(item => [key(item), item])).values()]);
}
export const removeUnproven = (characterId: string, id: string): void => save(characterId, loadUnproven(characterId).filter(item => item.id !== id));
export const clearUnproven = (characterId: string): void => { if (readAll()[characterId]) save(characterId, []); };
