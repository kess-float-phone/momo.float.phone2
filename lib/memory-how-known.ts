// lib/memory-how-known.ts — 每條長期記憶是怎麼知道的：親身經歷、她說的、別人說的、自己猜的、玩笑、故事或夢。
// 整理那一次順便標（不另外呼叫），程式再照出處核一次。以前的記憶沒有標，照原本的樣子，不補猜。
// 送給模型時，親身經歷和她說的不加字；其他的加短短一句，免得猜的被當成真的。
import type { MemoryEntry } from "./memory-types";
import { DREAM } from "./memory-same-thing";
import { correctionNames, pastMarkOf, pastNote, saysJoking } from "./her-corrections";

/** label：給她看的；note：送給模型時接在後面的 */
export const HOW_KNOWN = [
    { id: "self", label: "親身經歷", note: "" },
    { id: "user", label: "你說的", note: "" },
    { id: "other", label: "別人說的", note: "（聽別人說的）" },
    { id: "guess", label: "角色猜的", note: "（我自己猜的，沒確認過）" },
    { id: "joke", label: "玩笑或假設", note: "（玩笑或假設，不是當真的）" },
    { id: "story", label: "故事或夢境", note: "（故事或夢裡的，不是真的發生）" },
] as const;
export type HowKnown = (typeof HOW_KNOWN)[number]["id"];
export const isHowKnown = (value: unknown): value is HowKnown => HOW_KNOWN.some(item => item.id === value);
export const howKnownOf = (entry: Pick<MemoryEntry, "metadata">): HowKnown | undefined => isHowKnown(entry.metadata?.howKnown) ? entry.metadata.howKnown : undefined;
export const howKnownLabel = (value: unknown): string => HOW_KNOWN.find(item => item.id === value)?.label ?? "";

const TOLD_AS_STORY = new RegExp(`故事|劇情|${DREAM}|小劇場|漫卷|扮演`);
export function howKnownNote(entry: MemoryEntry): string {
    const known = howKnownOf(entry);
    if (known === "story" && TOLD_AS_STORY.test(entry.content)) return "";
    return HOW_KNOWN.find(item => item.id === known)?.note ?? "";
}
/** 這次帶到有標示的才附 */
export const HOW_KNOWN_RULE = "（標了自己猜的，禁止講成確定的事；標了聽別人說的，禁止說成親眼看到或對方親口說的；標了玩笑或假設的，禁止當成對方真的那樣想。）";

/** 以前糾正過的舊寫法：錯的那句還留在前面，後面接「日期 糾正：…」。只拿正確的 */
const OLD_CORRECTION = /\n\d{4}-\d{2}-\d{2} 糾正：/;
export function currentContent(entry: Pick<MemoryEntry, "content" | "metadata">): string {
  if (!Array.isArray(entry.metadata?.corrections) && entry.metadata?.correctedFrom === undefined) return entry.content;
  const parts = entry.content.split(OLD_CORRECTION);
  return parts.length > 1 ? parts[parts.length - 1].trim() || entry.content : entry.content;
}

/** 整理用的內容（核心、常駐認知、心得、事件盒、相關舊記憶）：帶上怎麼知道的、後來改了沒有；都沒有就是原文 */
export function contentWithNotes(entry: MemoryEntry): string {
    const mark = pastMarkOf(entry);
    return `${currentContent(entry)}${howKnownNote(entry)}${mark ? pastNote(mark, correctionNames(entry.characterId).user) : ""}`;
}

/** 附在整理提示詞的欄位說明 */
export const howKnownField = (user: string): string => `- source：這條是怎麼知道的，只能選一個：self（我親身經歷、親眼看到）、user（${user}親口說的自己的事）、other（別人說的，或${user}轉述別人的話）、guess（我自己猜的，沒有人說過）、joke（開玩笑、說反話、假設）、story（故事、扮演或夢）。猜的禁止寫成確定的事；玩笑、反話禁止寫成真的想法`;

type Line = { id: string; content: string; byUser?: boolean; sourceApp: string; sourceDetail?: string };
const GUESS = /我猜|猜測|說不定|搞不好|我覺得(?:她|他|對方)|(?:她|他|對方)?(?:好像|似乎|可能|大概|也許|應該是)/;

/** 模型標的再照出處核一次：說是她說的、卻沒有一則是她講的，不算；她後來說是開玩笑的算玩笑 */
export function settleHowKnown(input: { said?: string; content: string; story: boolean; proof: readonly { id: string }[]; sources: readonly string[]; events: readonly Line[]; names: readonly string[] }): HowKnown | undefined {
    if (input.story) return "story";
    const said = isHowKnown(input.said) ? input.said : undefined;
    if (said === "story" || said === "joke") return said;
    const from = input.events.filter(line => input.sources.includes(line.id));
    if (input.proof.length && followedByJoke(input.proof.map(ref => ref.id), input.events)) return "joke";
    if (said === "guess" || said === "other") return said;
    const aboutHer = input.names.some(name => name && input.content.includes(name));
    if (GUESS.test(input.content) && aboutHer && !input.proof.length) return "guess";
    if (said === "user" && !input.proof.length && from.length && !from.some(line => line.byUser)) return from.some(line => line.sourceDetail === "group") ? "other" : "self";
    // 說是她親口說的，卻對不上任何一則：不標
    if (said === "user" && !input.proof.length && !from.length) return undefined;
    return said ?? (input.proof.length ? "user" : undefined);
}
function followedByJoke(ids: readonly string[], events: readonly Line[]): boolean {
    const last = Math.max(...ids.map(id => events.findIndex(line => line.id === id)));
    if (last < 0) return false;
    // 那句自己說的，或她接著兩則裡馬上說的
    return [events[last], ...events.slice(last + 1, last + 7).filter(line => line.byUser).slice(0, 2)].some(line => saysJoking(line.content));
}

/** 併進舊記憶時：原本是猜的、聽說的、玩笑，後來有她親口說的或親眼看到的，換成確定的；其他照舊的 */
export function mergeHowKnown(old: unknown, next: HowKnown | undefined): HowKnown | undefined {
    if (!isHowKnown(old)) return undefined;
    return (next === "self" || next === "user") && (old === "guess" || old === "other" || old === "joke") ? next : old;
}
