// lib/memory-private-scale.ts — 常駐記憶和想起的記憶裡明顯屬於兩個人私下親密的內容：群聊、在場這種有別人的場合不帶。
// 送出前用字判斷，不改存著的、不打 API。過敏、不要提的照帶。
import { safetyItems } from "./core-safety";
import { isBox } from "./memory-boxes";
import { currentContent } from "./memory-how-known";
import { keepFaded } from "./memory-lifelike";
import { attachTrace, traceOf } from "./memory-recall-trace";
import { sentNoteOf, setSentNote } from "./memory-sent-notes";
import { withoutQuotes } from "./memory-said";
import type { MemoryEntry } from "./memory-types";

const INTIMATE = /做愛|性愛|性事|性慾|性癖|性行為|上了?床(?!休息|睡覺|睡了)|滾床單|床事|床上(?:的)?(?:表現|關係|喜歡|反應)|一夜情|親熱|纏綿|舌吻|深吻|吻遍|吻痕|愛撫|撫摸|高潮|前戲|情慾|慾望|慾火|挑逗|調情|呻吟|敏感帶|裸體|全裸|赤裸|脫光|脫掉(?:她|他|我|你|妳)?的?(?:衣|褲|裙|上衣)|內衣|內褲|情趣|保險套|避孕|手銬|調教|綁起來|咬(?:她|他|我|你|妳)?的?(?:耳|鎖骨|脖子)|大腿內側|胸部|乳|下身|私密處|壓在(?:床|牆|身下)|身下|腿軟/;
const NOT_INTIMATE = /乳(?:糖|酪|製品|膠|液|癌|牛|清)|牛乳|豆乳|鮮乳|母乳|購買慾望/g;
const DO_NOT_MENTION = /(?:不要|別|不准|不想|不願意|禁止|不喜歡)[^，。；！？\n]{0,8}(?:提|聊|講|說|問)/;

export const isIntimate = (text: string): boolean => INTIMATE.test(text.replace(NOT_INTIMATE, ""));

/** 一段裡只拿掉親密的那幾句，開頭的【區塊名】照留；整段都是就回空的 */
export function withoutIntimate(text: string, keep?: RegExp): string {
    if (!isIntimate(text)) return text;
    const label = /^【[^】]*】/.exec(text)?.[0] ?? "";
    const parts = text.slice(label.length).split(/(?<=[。；！？\n])/);
    const left = parts.filter(part => !isIntimate(part) || DO_NOT_MENTION.test(part) || keep?.test(part) || safetyItems(part, []).length > 0).join("").replace(/[；\s]+$/, "");
    return left ? label + left : "";
}

const PROMISE = /約好|答應|說好/;

/** 她寫的那條後面接的「後來怎樣了」：裡面是私密的就只說有變 */
const LATER = /（(後來|裡面有一部分後來變了)：([^（）]*)）/g;
const withoutLaterPrivate = (text: string) => text.replace(LATER, (whole, head: string, said: string) => isIntimate(said) ? head === "後來" ? "（後來有新的說法）" : "（裡面有一部分後來變了）" : whole);
function copied(entry: MemoryEntry, content: string, note: { text: string; from: string[] } | undefined, title: boolean): MemoryEntry {
    const copy: MemoryEntry = { ...entry, content, ...(title ? { tags: [], metadata: { ...entry.metadata, title: undefined } } : {}) };
    if (note) setSentNote(copy, note);
    keepFaded(entry, copy);
    return copy;
}

/** 有別人在的場合要帶的記憶：常駐的、想起的都過這裡。想起的那些，跟使用者的約定照帶 */
export function forSharedScene(entries: MemoryEntry[]): MemoryEntry[] {
    const shared = entries.flatMap(entry => {
        // 當時的原話是私下說的：有別人在一律不帶，記憶本身照下面的規則
        const recalled = entry.type === "long_term", sent = sentNoteOf(entry), note = sent && { text: sent.text, from: sent.from };
        const now = withoutLaterPrivate(withoutQuotes(currentContent(entry))), plain = now === currentContent(entry) && !sent?.quote;
        if (recalled && entry.category === "promise") return [plain && !(note && isIntimate(note.text)) ? entry : copied(entry, now, note && !isIntimate(note.text) ? note : undefined, isIntimate(`${String(entry.metadata?.title ?? "")} ${(entry.tags ?? []).join(" ")}`))];
        const content = withoutIntimate(now, recalled ? PROMISE : undefined);
        // 事件盒的標題、後來改口的那句也會送出去
        const title = isBox(entry) && isIntimate(`${String(entry.metadata?.title ?? "")} ${(entry.tags ?? []).join(" ")}`);
        if (!content || (note && isIntimate(note.text))) return [];
        if (content === now && plain && !title) return [entry];
        return [copied(entry, content, note, title)];
    });
    const trace = traceOf(entries);
    return trace ? attachTrace(shared, trace) : shared;
}
