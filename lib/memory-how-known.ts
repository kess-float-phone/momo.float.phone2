// lib/memory-how-known.ts — 每條長期記憶是怎麼知道的：親身經歷、她說的、別人說的、自己猜的、玩笑、故事或夢。
// 整理那一次順便標（不另外呼叫），程式再照出處核一次。以前的記憶沒有標，照原本的樣子，不補猜。
// 送給模型時，親身經歷和她說的不加字；其他的加短短一句，免得猜的被當成真的。
import type { MemoryEntry } from "./memory-types";
import { inStory } from "./memory-same-thing";
import { stateNote } from "./memory-state";
import { correctionNames, pastMarkOf, pastNote } from "./her-corrections";

/** label：給她看的；note：送給模型時接在後面的 */
export const HOW_KNOWN = [
    { id: "self", label: "親身經歷", note: "" },
    { id: "user", label: "你說的", note: "" },
    { id: "other", label: "別人說的", note: "（聽別人說的）" },
    { id: "guess", label: "角色猜的", note: "（我自己猜的，沒確認過）" },
    { id: "joke", label: "玩笑或假設", note: "（玩笑或假設，不是當真的）" },
    { id: "unsure", label: "不太確定", note: "（這條不太確定，先照有這回事處理，禁止當成沒事）" },
    { id: "story", label: "故事或夢境", note: "（故事或夢裡的，不是真的發生）" },
] as const;
export type HowKnown = (typeof HOW_KNOWN)[number]["id"];
export const isHowKnown = (value: unknown): value is HowKnown => HOW_KNOWN.some(item => item.id === value);
export const howKnownOf = (entry: Pick<MemoryEntry, "metadata">): HowKnown | undefined => isHowKnown(entry.metadata?.howKnown) ? entry.metadata.howKnown : undefined;
export const howKnownLabel = (value: unknown): string => HOW_KNOWN.find(item => item.id === value)?.label ?? "";

export function howKnownNote(entry: MemoryEntry): string {
    const known = howKnownOf(entry);
    if (known === "story" && inStory(entry.content)) return "";
    return HOW_KNOWN.find(item => item.id === known)?.note ?? "";
}
/** 這次帶到有標示的才附 */
export const HOW_KNOWN_RULE = "（標了自己猜的，禁止講成確定的事；標了聽別人說的，禁止說成親眼看到或對方親口說的；標了玩笑或假設的，禁止當成對方真的那樣想；標了不太確定的過敏、身體狀況，一律照有來照顧，禁止說可以吃、沒關係。）";

/** 以前糾正過的舊寫法：錯的那句還留在前面，後面接「日期 糾正：…」。只拿正確的 */
const OLD_CORRECTION = /\n\d{4}-\d{2}-\d{2} 糾正：/;
export function currentContent(entry: Pick<MemoryEntry, "content" | "metadata">): string {
  if (!Array.isArray(entry.metadata?.corrections) && entry.metadata?.correctedFrom === undefined) return entry.content;
  const parts = entry.content.split(OLD_CORRECTION);
  return parts.length > 1 ? parts[parts.length - 1].trim() || entry.content : entry.content;
}

/** 說它後來變了的那一條，現在寫什麼；那條不在了就是空的 */
export function changedTo(entry: MemoryEntry, all?: ReadonlyMap<string, MemoryEntry>): string {
  const by = (entry.metadata?.state as { by?: string } | undefined)?.by, source = by ? all?.get(by) : undefined;
  return source ? currentContent(source) : "";
}

/** 整理用的內容（核心、常駐認知、心得、事件盒、相關舊記憶）：帶上怎麼知道的、後來改了沒有；都沒有就是原文 */
export function contentWithNotes(entry: MemoryEntry, /** 這個角色全部的長期記憶：看是哪一條說它變了 */ all?: ReadonlyMap<string, MemoryEntry>): string {
    const mark = pastMarkOf(entry);
    return `${currentContent(entry)}${howKnownNote(entry)}${stateNote(entry, changedTo(entry, all))}${mark ? pastNote(mark, correctionNames(entry.characterId).user) : ""}`;
}

/** 附在整理提示詞的欄位說明 */
export const howKnownField = (user: string): string => `- source：這條是怎麼知道的，只能選一個：self（我親身經歷、親眼看到）、user（${user}親口說的自己的事）、other（別人說的，或${user}轉述別人的話）、guess（我自己猜的，沒有人說過）、joke（開玩笑、說反話、假設）、story（故事、扮演或夢）。猜的禁止寫成確定的事；玩笑、反話禁止寫成真的想法`;

/** 模型說是她親口說的、卻沒有一則是她講的，或模型沒寫：照那幾則是誰說的。群聊裡算別人說的，他自己說的算親身經歷，一則都對不上就不標 */
export function settleHowKnown({ said, proof, from }: { said?: string; proof: ReadonlyArray<{ hers: boolean }>; from: ReadonlyArray<{ byUser?: boolean; sourceDetail?: string }> }): HowKnown | undefined {
    if (isHowKnown(said) && said !== "user") return said;
    if (proof.some(ref => ref.hers)) return "user";
    if (from.some(line => line.byUser)) return said as HowKnown | undefined;
    return !from.length ? undefined : from.some(line => line.sourceDetail === "group") ? "other" : "self";
}

/** 併進舊記憶時：原本是猜的、聽說的、玩笑，後來有她親口說的或親眼看到的，換成確定的；其他照舊的 */
export function mergeHowKnown(old: unknown, next: HowKnown | undefined): HowKnown | undefined {
    if (!isHowKnown(old)) return undefined;
    return (next === "self" || next === "user") && (old === "guess" || old === "other" || old === "joke" || old === "unsure") ? next : old;
}
