// lib/memory-private-scale.ts — 常駐記憶和想起的記憶裡明顯屬於兩個人私下親密的內容：群聊、在場這種有別人的場合不帶。
// 送出前用字判斷，不改存著的、不打 API。過敏、不要提的照帶。
import { safetyItems, saysBetter } from "./core-safety";
import { isBox } from "./memory-boxes";
import { currentContent } from "./memory-how-known";
import { keepFaded } from "./memory-lifelike";
import { attachTrace, traceOf } from "./memory-recall-trace";
import { sentNoteOf, setSentNote } from "./memory-sent-notes";
import { withoutQuotes } from "./memory-said";
import { laterText } from "./memory-state";
import { PRIVATE_PART, type MemoryEntry } from "./memory-types";

const INTIMATE = /做愛|性愛|性事|性慾|性癖|性行為|上了?床(?!休息|睡覺|睡了)|滾床單|床事|床上(?:的)?(?:表現|關係|喜歡|反應)|一夜情|親熱|纏綿|舌吻|深吻|吻遍|吻痕|愛撫|撫摸|高潮|前戲|情慾|慾望|慾火|挑逗|調情|呻吟|敏感帶|裸體|全裸|赤裸|脫光|脫掉(?:她|他|我|你|妳)?的?(?:衣|褲|裙|上衣)|內衣|內褲|情趣|保險套|避孕|手銬|調教|綁起來|咬(?:她|他|我|你|妳)?的?(?:耳|鎖骨|脖子)|大腿內側|胸部|乳|下身|私密處|壓在(?:床|牆|身下)|身下|腿軟/;
const NOT_INTIMATE = /乳(?:糖|酪|製品|膠|液|癌|牛|清)|牛乳|豆乳|鮮乳|母乳|購買慾望/g;
const DO_NOT_MENTION = /(?:不要|別|不准|不想|不願意|禁止|不喜歡)[^，。；！？\n]{0,8}(?:提|聊|講|說|問)/;

/** 明顯親密的字；模型整理時標的看 metadata.private（以前存的沒有標，只能靠字） */
export const isIntimate = (text: string): boolean => INTIMATE.test(text.replace(NOT_INTIMATE, ""));

const PROMISE = /約好|答應|說好/;
/** 拿掉這些還有剩，才算真的寫了要做什麼（「我們約好了，下次」不算） */
const EMPTY = /約好|答應|說好|我們|你們|她|他|我|你|跟|和|了|也|還|下次|以後|[，,\s]/g;
/** 親密的那一句裡還能給別人看的：普通的約定、過敏、不要提。私密優先，約定不是放行的理由。plan：這條本來就是約定 */
function shareable(sentence: string, plan: boolean, whole = false): string {
    const end = /[。；！？\n]$/.exec(sentence)?.[0] ?? "", clauses = sentence.slice(0, sentence.length - end.length).split(/[，,]/);
    const secret = clauses.map(clause => whole || isIntimate(clause)), first = secret.indexOf(true), before = clauses.slice(0, first);
    const planned = (plan || before.some(clause => PROMISE.test(clause))) && Boolean(before.join("").replace(EMPTY, ""));
    const left = clauses.flatMap((clause, i) => {
        const ban = DO_NOT_MENTION.exec(clause);
        // 單純「不要提那件事」要說得出是哪件，照原樣帶（負責人指定不要提的照帶）；是約定、或親密的寫在前面的，只留「不要提」
        if (isIntimate(clause)) return !ban ? [] : PROMISE.test(clause) || isIntimate(clause.slice(0, ban.index)) ? [ABOUT, ban[0]] : [clause];
        if (ban) return i > first ? [ABOUT, clause] : [clause];
        return safetyItems(clause, []).length || (!secret[i] && (i < first ? planned : PROMISE.test(clause))) ? [clause] : [];
    }).filter((clause, i, all) => clause !== ABOUT || all.indexOf(clause) === i);
    // 過敏、身體狀況照整句認：東西和「過敏」常分在兩小句，或寫在親密的那一小句裡。留下的少了哪一樣就補上哪一樣
    const kept = new Set(safetyItems(left.join("，"), [])), missing = safetyItems(sentence, []).filter(item => !kept.has(item));
    if (missing.length) {
        const who = (/[她他我](?=[^她他我]*過敏)/.exec(sentence) ?? /[她他我]/.exec(sentence))?.[0] ?? "";
        left.push(saysBetter(sentence) ? `${who}${missing.join("、")}過敏的事後來有變，照比較新的說法` : `${who}${SAFETY}${missing.join("、")}`);
    }
    return left.length ? left.join("，") + end : "";
}
const ABOUT = "兩個人私下的事", SAFETY = "要注意的過敏、身體狀況：";

/** 一段裡只拿掉親密的，開頭的【區塊名】照留；整段都是就回空的。whole：整段都是私下的（模型標的） */
export function withoutIntimate(text: string, whole = false, plan = false): string {
    if (!whole && !isIntimate(text)) return text;
    const label = /^【[^】]*】/.exec(text)?.[0] ?? "";
    const left = text.slice(label.length).split(/(?<=[。；！？\n])/).map(part => whole || isIntimate(part) ? shareable(part, plan, whole) : part).join("").replace(/[；\s]+$/, "");
    return left ? label + left : "";
}

/** 她寫的那條後面接的「後來怎樣了」：裡面是私密的就只說有變 */
const LATER = /（(後來|裡面有一部分後來變了)：([^（）]*)）/g;
const withoutLaterPrivate = (text: string, entry: MemoryEntry) => text.replace(LATER, (whole, head: string, said: string) => isIntimate(said) || (Array.isArray(entry.metadata?.privateLater) && (entry.metadata.privateLater as string[]).some(one => said.includes(laterText(one)))) ? head === "後來" ? "（後來有新的說法）" : "（裡面有一部分後來變了）" : whole);
function copied(entry: MemoryEntry, content: string, note: { text: string; from: string[] } | undefined, title: boolean): MemoryEntry {
    const copy: MemoryEntry = { ...entry, content, ...(title ? { tags: [], metadata: { ...entry.metadata, title: undefined } } : {}) };
    if (note) setSentNote(copy, note);
    keepFaded(entry, copy);
    return copy;
}

const withoutCorePart = (text: string, entry: MemoryEntry) => entry.type === "core" && text.includes(PRIVATE_PART) ? text.slice(0, text.indexOf(PRIVATE_PART)).trim() : text;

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
        const sent = sentNoteOf(entry), note = sent && { text: sent.text, from: sent.from }, mine = entry.metadata?.private === true || (entry.metadata?.privatePart === true && !currentContent(entry).includes(PRIVATE_PART));
        const now = withoutCorePart(withoutLaterPrivate(withoutQuotes(currentContent(entry)), entry), entry), plain = now === currentContent(entry) && !sent?.quote;
        const plan = entry.category === "promise" || entry.metadata?.block === "promises";
        // 模型標了一定要留、字認不出是哪一句的：不能漏，只拿掉字面上親密的
        const content = withoutPrivateItems(withoutIntimate(now, mine, plan) || (mine && entry.metadata?.keep === true ? withoutIntimate(now, false, plan) : ""), entry);
        // 事件盒的標題、後來改口的那句也會送出去
        const title = mine || isIntimate(`${String(entry.metadata?.title ?? "")} ${(entry.tags ?? []).join(" ")}`);
        if (!content || (note && isIntimate(note.text))) return [];
        if (content === now && plain && !title) return [entry];
        return [copied(entry, content, note, title)];
    });
    const trace = traceOf(entries);
    return trace ? attachTrace(shared, trace) : shared;
}
