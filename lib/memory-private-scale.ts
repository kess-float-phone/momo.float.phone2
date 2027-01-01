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

/** 明顯親密的字；模型整理時標的看 metadata.private（以前存的沒有標，只能靠字） */
export const isIntimate = (text: string): boolean => INTIMATE.test(text.replace(NOT_INTIMATE, ""));

const PROMISE = /約好|答應|說好/;
const needed = (clause: string): boolean => DO_NOT_MENTION.test(clause) || safetyItems(clause, []).length > 0;
const ABOUT = "兩個人私下的事，";
/** 一小句裡既親密又要留的：單純不要提那件事的照原樣；是約定、或親密的寫在前面的，只留「不要提」 */
function kept(clause: string): string {
    const ban = isIntimate(clause) && !safetyItems(clause, []).length ? DO_NOT_MENTION.exec(clause) : null;
    return ban && (PROMISE.test(clause) || isIntimate(clause.slice(0, ban.index))) ? `${ABOUT}${ban[0]}，` : clause;
}
/** 親密的那一句裡還能給別人看的：過敏、不要提的那一小句；先講的、另外講的普通約定。私密優先，約定不是放行的理由 */
function shareable(sentence: string, whole = false): string {
    const clauses = sentence.split(/(?<=[，、,])/), first = whole ? 0 : clauses.findIndex(isIntimate);
    const before = clauses.slice(0, first), plan = before.some(clause => PROMISE.test(clause)) && before.join("").replace(/約好|答應|說好|[，、,\s]/g, "").length > 3;
    const left = clauses.filter((clause, i) => needed(clause) || (!whole && !isIntimate(clause) && (i < first ? plan : PROMISE.test(clause))));
    if (!left.length) return "";
    // 不要提的是前面那件私下的事：事情不寫，只留「有一件不要提」
    const about = left.length < clauses.length && DO_NOT_MENTION.test(left[0]) && !isIntimate(left[0]) ? ABOUT : "";
    return `${about}${left.map(kept).join("")}`.replace(/[，、,]$/, /[。；！？\n]$/.exec(sentence)?.[0] ?? "");
}

/** 一段裡只拿掉親密的，開頭的【區塊名】照留；整段都是就回空的。whole：整段都是私下的（模型標的） */
export function withoutIntimate(text: string, whole = false): string {
    if (!whole && !isIntimate(text)) return text;
    const label = /^【[^】]*】/.exec(text)?.[0] ?? "";
    const left = text.slice(label.length).split(/(?<=[。；！？\n])/).map(part => whole || isIntimate(part) ? shareable(part, whole) : part).join("").replace(/[；\s]+$/, "");
    return left ? label + left : "";
}

/** 她寫的那條後面接的「後來怎樣了」：裡面是私密的就只說有變 */
const LATER = /（(後來|裡面有一部分後來變了)：([^（）]*)）/g;
const withoutLaterPrivate = (text: string) => text.replace(LATER, (whole, head: string, said: string) => isIntimate(said) ? head === "後來" ? "（後來有新的說法）" : "（裡面有一部分後來變了）" : whole);
function copied(entry: MemoryEntry, content: string, note: { text: string; from: string[] } | undefined, title: boolean): MemoryEntry {
    const copy: MemoryEntry = { ...entry, content, ...(title ? { tags: [], metadata: { ...entry.metadata, title: undefined } } : {}) };
    if (note) setSentNote(copy, note);
    keepFaded(entry, copy);
    return copy;
}

/** 常駐的一段裡，從標成私下的記憶寫出來的那幾條（見 memory-cognition）：只留過敏、不要提的 */
function withoutPrivateItems(text: string, entry: MemoryEntry): string {
    const items = (Array.isArray(entry.metadata?.privateItems) ? entry.metadata.privateItems as string[] : []).flatMap(item => item.split("；")).filter(Boolean);
    if (!items.length || !text) return text;
    const label = /^【[^】]*】/.exec(text)?.[0] ?? "";
    const left = text.slice(label.length).split(/(?<=；)/).map(part => items.some(item => part.includes(item)) ? withoutIntimate(part, true) : part).join("").replace(/[；\s]+$/, "");
    return left ? label + left : "";
}

/** 有別人在的場合要帶的記憶：常駐的、想起的都過這裡。私密的先拿掉，是約定也一樣；普通的約定照帶 */
export function forSharedScene(entries: MemoryEntry[]): MemoryEntry[] {
    const shared = entries.flatMap(entry => {
        // 當時的原話是私下說的：有別人在一律不帶，記憶本身照下面的規則
        const sent = sentNoteOf(entry), note = sent && { text: sent.text, from: sent.from }, mine = entry.metadata?.private === true;
        const now = withoutLaterPrivate(withoutQuotes(currentContent(entry))), plain = now === currentContent(entry) && !sent?.quote;
        // 模型標了一定要留、字認不出是哪一句的：不能漏，只拿掉字面上親密的
        const content = withoutPrivateItems(withoutIntimate(now, mine) || (mine && entry.metadata?.keep === true ? withoutIntimate(now) : ""), entry);
        // 事件盒的標題、後來改口的那句也會送出去
        const title = mine || isIntimate(`${String(entry.metadata?.title ?? "")} ${(entry.tags ?? []).join(" ")}`);
        if (!content || (note && isIntimate(note.text))) return [];
        if (content === now && plain && !title) return [entry];
        return [copied(entry, content, note, title)];
    });
    const trace = traceOf(entries);
    return trace ? attachTrace(shared, trace) : shared;
}
