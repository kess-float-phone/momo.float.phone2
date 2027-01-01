// lib/memory-private-scale.ts — 常駐記憶和想起的記憶裡明顯屬於兩個人私下親密的內容：群聊、在場這種有別人的場合不帶。
// 送出前用字判斷，不改存著的、不打 API。過敏、不要提的照帶。
import { loadCharacters } from "./character-storage";
import { safetyItems, safetyNames as namesIn, saysBetter, withoutAllergens, type SafetyName } from "./core-safety";
import { isBox } from "./memory-boxes";
import { currentContent } from "./memory-how-known";
import { keepFaded } from "./memory-lifelike";
import { memoryUserName } from "./memory-people";
import { attachTrace, traceOf } from "./memory-recall-trace";
import { sentNoteOf, setSentNote } from "./memory-sent-notes";
import { withoutQuotes } from "./memory-said";
import { laterText } from "./memory-state";
import { PRIVATE_PART, joinParts, type MemoryEntry, type SentParts } from "./memory-types";

const INTIMATE = /做愛|性愛|性事|性慾|性癖|性行為|上了?床(?!休息|睡覺|睡了)|滾床單|床事|床上(?:的)?(?:表現|關係|喜歡|反應)|一夜情|親熱|纏綿|舌吻|深吻|吻遍|吻痕|愛撫|撫摸|高潮|前戲|情慾|慾望|慾火|挑逗|調情|呻吟|敏感帶|裸體|全裸|赤裸|脫光|脫掉(?:她|他|我|你|妳)?的?(?:衣|褲|裙|上衣)|內衣|內褲|情趣|保險套|避孕|手銬|調教|綁起來|咬(?:她|他|我|你|妳)?的?(?:耳|鎖骨|脖子)|大腿內側|胸部|乳|下身|私密處|壓在(?:床|牆|身下)|身下|腿軟/;
const NOT_INTIMATE = /乳(?:糖|酪|製品|膠|液|癌|牛|清)|牛乳|豆乳|鮮乳|母乳|購買慾望/g;
const DO_NOT_MENTION = /(?:不要|別|不准|不想|不願意|禁止|不喜歡)[^，。；！？\n]{0,8}(?:提|聊|講|說|問)/;

/** 明顯親密的字；模型整理時標的看 metadata.private（以前存的沒有標，只能靠字） */
export const isIntimate = (text: string): boolean => INTIMATE.test(text.replace(NOT_INTIMATE, ""));

/** 認得出的名稱裡，本身就是私下的事的不算 */
function safetyNames(text: string): ReturnType<typeof namesIn> {
    const found = namesIn(text), names = found.names.filter(one => !isIntimate(one.name));
    return { ...found, names, unnamed: found.unnamed || (!names.length && found.names.some(one => one.allergy)) };
}

const PROMISE = /約好|答應|說好/;
/** 拿掉這些還有剩，才算真的寫了要做什麼（「我們約好了，下次」不算） */
const EMPTY = /約好|答應|說好|我們|你們|她|他|我|你|跟|和|了|也|還|下次|以後|[，,\s]/g;

/** 說得出是誰的：名字、她他我。只有認得的名字才寫，認不出的字可能就是私下的事 */
type People = { who: RegExp; names: RegExp };
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function peopleOf(characterId: string): People {
    const full = [memoryUserName(characterId), ...loadCharacters().map(item => item.name?.trim() ?? ""), "使用者", "對方"].filter(Boolean);
    // 三個字的名字平常只叫後兩個字
    const names = [...new Set(full.flatMap(name => /^\p{Script=Han}{3}$/u.test(name) ? [name, name.slice(1)] : [name]))].sort((a, b) => b.length - a.length).map(escaped).join("|");
    const one = `(?:${names}|[她他我你妳])`;
    return { who: new RegExp(`(?:${one}(?:和|跟|與))?${one}們?`, "g"), names: new RegExp(names, "g") };
}
/** 中間還有別人（她朋友、她說誰誰誰）：不能算在前面那個人頭上 */
const SOMEONE_ELSE = /[說講提問聽]|告訴|^們?的|朋友|同事|同學|室友|家人|爸|媽|哥|姊|姐|弟|妹|爺|奶|孩子|貓|狗/;
const LOOSE = /從小|天生|一直|其實|本來|原來|好像|也|就|都|還|說|有|是|的|很|非常|特別|嚴重|重度|輕微|輕度|會|對|不能|不可以|吃|喝|碰|到|了/g;
/** 寫在這幾個字後面的是被動到的那個人（被我、抱著我），不一定是在說他 */
const TOUCHED = /[被把對給跟向幫替著住]$/;
/** 這樣東西是誰的：緊接在前面的那個人；中間隔著別的事就看同一句裡只有誰。分不出來寫「有人」，不猜 */
function ownerOf(sentence: string, clauseStart: number, { at, name }: SafetyName, { who }: People): string {
    const before = sentence.slice(0, clauseStart + at), seen = [...before.matchAll(who)], near = seen.at(-1);
    const gap = (one: RegExpMatchArray) => withoutAllergens(before.slice(one.index! + one[0].length).split(name || "，").join("")), touched = (one: RegExpMatchArray) => TOUCHED.test(before.slice(0, one.index));
    if (near) {
        const others = new Set(seen.map(one => one[0])).size > 1, close = !gap(near).replace(LOOSE, "").replace(/[、，,\s]/g, "");
        if (!others || (close && !touched(near))) return SOMEONE_ELSE.test(gap(near)) ? "有人" : near[0];
        const doing = seen.filter(one => !touched(one)), only = doing.at(-1);
        return close || !only || new Set(doing.map(one => one[0])).size > 1 || SOMEONE_ELSE.test(gap(only)) ? "有人" : only[0];
    }
    const own = sentence.slice(clauseStart).split(/[，,]/)[0], after = [...own.slice(at).matchAll(who)][0];
    if (after) return after[0];
    return own.slice(0, at).split(name).join("").replace(LOOSE, "").replace(/[、\s]/g, "") ? "有人" : "";
}

/** 只留「不要提」這幾個字：中間夾著別的事（「別跟她拔門鈴的事說」）就換成不帶內容的 */
const bareBan = (ban: RegExpExecArray) => /^(?:不要|別|不准|不想|不願意|禁止|不喜歡)[再跟和對向她他我你妳人]*(?:提|聊|講|說|問)$/.test(ban[0]) ? ban[0] : "不要提";
/** 後面只接「這件事」「那件事」，沒有說是哪件 */
const sameMatter = (rest: string) => /^(?:起|到)?(?:[這那](?:件|些|個)?事?情?)?了?$/.test(rest);

/** 整句都是私下的：原句一個字都不放行，只用認得出的名稱重寫過敏、身體狀況，和「不要提」 */
function onlySafety(clauses: string[], sentence: string, people: People, /** 前面還寫了別句 */ after: boolean): string[] {
    const said = new Map<string, { who: string; kind: "allergy" | "other" | "better"; names: string[] }>(), known = new Set<string>(), bans: string[] = [];
    const add = (who: string, kind: "allergy" | "other" | "better", name: string) => { known.add(name); const key = `${who}|${kind}`, one = said.get(key) ?? { who, kind, names: [] }; if (!one.names.includes(name)) one.names.push(name); said.set(key, one); };
    let start = 0, unnamed = -1, uneaten = -1;
    for (const clause of clauses) {
        const ban = DO_NOT_MENTION.exec(clause);
        if (ban) {
            // 單純「不要提那件事」照原樣帶；前面還寫了別的、或接在別句後面的，不說是哪件（負責人 2027-01-02）
            const leads = clause.slice(0, ban.index).replace(people.names, "").replace(EMPTY, "").replace(/[說講請希望想拜託要求叫再]/g, "");
            if (start || leads || after) bans.push(ABOUT, bareBan(ban)); else bans.push(clause);
        } else {
            const found = safetyNames(clause);
            for (const one of found.names) add(ownerOf(sentence, start, one, people), one.better ? "better" : one.allergy ? "allergy" : "other", one.name);
            if (found.unnamed && unnamed < 0) unnamed = start + clause.search("過敏");
            if (found.uneaten && uneaten < 0) uneaten = start + clause.search(/不(?:能|可以|可|行)/);
        }
        start += clause.length + 1;
    }
    // 東西和「過敏」常分在兩小句
    const better = saysBetter(sentence), told = bans.join("，");
    for (const one of safetyNames(sentence).names) if (!known.has(one.name) && !told.includes(one.name)) add(ownerOf(sentence, 0, one, people), better ? "better" : "other", one.name);
    const facts = [...said.values()].map(({ who, kind, names }) => kind === "allergy" ? `${who}對${names.join("、")}過敏` : kind === "better" ? `${who}${names.join("、")}${BETTER}` : `${who}${SAFETY}${names.join("、")}`);
    if (!facts.length && unnamed >= 0) facts.push(`${ownerOf(sentence, 0, { name: "", allergy: true, better: false, at: unnamed }, people)}${UNNAMED}`);
    if (!facts.length && uneaten >= 0) facts.push(`${ownerOf(sentence, 0, { name: "", allergy: false, better: false, at: uneaten }, people)}${UNEATEN}`);
    return [...bans.filter((ban, i) => ban !== ABOUT || bans.indexOf(ban) === i), ...facts];
}

/** 親密的那一句裡還能給別人看的：普通的約定、過敏、不要提。私密優先，約定不是放行的理由。plan：這條本來就是約定 */
function shareable(sentence: string, plan: boolean, whole: boolean, people: () => People, after: boolean): string {
    const end = /[。；！？\n]$/.exec(sentence)?.[0] ?? "", clauses = sentence.slice(0, sentence.length - end.length).split(/[，,]/);
    if (whole) { const safe = onlySafety(clauses, sentence.slice(0, sentence.length - end.length), people(), after); return safe.length ? safe.join("，") + end : ""; }
    const secret = clauses.map(isIntimate), first = secret.indexOf(true), before = clauses.slice(0, first);
    const planned = (plan || before.some(clause => PROMISE.test(clause))) && Boolean(before.join("").replace(EMPTY, ""));
    const left = clauses.flatMap((clause, i) => {
        const ban = DO_NOT_MENTION.exec(clause);
        // 單純「不要提那件事」要說得出是哪件，照原樣帶（負責人指定不要提的照帶）；是約定、或親密的寫在前面的，只留「不要提」
        if (isIntimate(clause)) return !ban ? [] : PROMISE.test(clause) || i > first || isIntimate(clause.slice(0, ban.index)) ? [ABOUT, bareBan(ban)] : [clause];
        if (ban) return i < first ? [clause] : [ABOUT, sameMatter(clause.slice(ban.index + ban[0].length)) && !clause.slice(0, ban.index) ? clause : bareBan(ban)];
        return safetyItems(clause, []).length || (!secret[i] && (i < first ? planned : PROMISE.test(clause))) ? [clause] : [];
    }).filter((clause, i, all) => clause !== ABOUT || all.indexOf(clause) === i);
    // 過敏、身體狀況照整句認：東西和「過敏」常分在兩小句，或寫在親密的那一小句裡。留下的少了哪一樣就補上哪一樣
    const kept = new Set(safetyItems(left.join("，"), [])), lost = safetyItems(sentence, []).filter(item => !kept.has(item)), missing = safetyNames(sentence).names.filter(one => !kept.has(one.name));
    if (missing.length) {
        // 句子裡只有一個人就是他；不只一個就一樣一樣看緊接在前面的是誰，分不出來寫「有人」
        const known = people(), several = new Set([...sentence.matchAll(known.who)].map(one => one[0])).size > 1, only = /[她他我]/.exec(sentence)?.[0] ?? "", better = saysBetter(sentence) && !several, groups = new Map<string, string[]>();
        for (const one of missing) { const key = `${several ? ownerOf(sentence, 0, one, known) : only}|${better || one.better ? BETTER : SAFETY}`; groups.set(key, [...(groups.get(key) ?? []), one.name]); }
        for (const [key, names] of groups) { const [who, kind] = key.split("|"); left.push(kind === BETTER ? `${who}${names.join("、")}${BETTER}` : `${who}${SAFETY}${names.join("、")}`); }
    } else if (lost.length && !left.length && safetyNames(sentence).unnamed) left.push(UNNAMED);
    return left.length ? left.join("，") + end : "";
}
const ABOUT = "兩個人私下的事", SAFETY = "要注意的過敏、身體狀況：", BETTER = "過敏的事後來有變，照比較新的說法", UNNAMED = "有過敏要注意，是什麼不方便在這裡說", UNEATEN = "有不能吃的要注意，是什麼不方便在這裡說";

/** 一段裡只拿掉親密的，開頭的【區塊名】照留；整段都是就回空的。whole：整段都是私下的（模型標的） */
export function withoutIntimate(text: string, whole = false, plan = false, characterId = ""): string {
    if (!whole && !isIntimate(text)) return text;
    let known: People | undefined;
    const people = () => known ??= peopleOf(characterId);
    // 整段都是私下的，開頭那個也是內容，不照留
    const label = whole ? "" : /^【[^】]*】/.exec(text)?.[0] ?? "";
    const left = text.slice(label.length).split(/(?<=[。；！？\n])/).map((part, i, all) => whole || isIntimate(part) ? shareable(part, plan, whole, people, all.slice(0, i).some(one => one.trim())) : part).join("").replace(/[；\s]+$/, "");
    return left ? label + left : "";
}

/** 她寫的那條後面接的「後來怎樣了」：裡面是私密的就只說有變 */
const LATER = /（(後來|裡面有一部分後來變了)：([^（）]*)）/g;
const withoutLaterPrivate = (text: string, entry: MemoryEntry) => text.replace(LATER, (whole, head: string, said: string) => isIntimate(said) || (Array.isArray(entry.metadata?.privateLater) && (entry.metadata.privateLater as string[]).some(one => said.includes(laterText(one)))) ? head === "後來" ? "（後來有新的說法）" : "（裡面有一部分後來變了）" : whole);
function copied(entry: MemoryEntry, content: string, note: { text: string; from: string[] } | undefined, title: boolean): MemoryEntry {
    const { parts: _parts, ...metadata } = entry.metadata ?? {}, copy: MemoryEntry = { ...entry, content, ...(title ? { tags: [] } : {}), metadata: { ...metadata, ...(title ? { title: undefined } : {}) } };
    if (note) setSentNote(copy, note);
    keepFaded(entry, copy);
    return copy;
}

const withoutCorePart = (text: string, entry: MemoryEntry) => entry.type === "core" && text.includes(PRIVATE_PART) ? text.slice(0, text.indexOf(PRIVATE_PART)).trim() : text;

/** 拼起來的一段：先照來源一條一條隔開，私下的只留過敏、不要提的，普通的再看字，最後才接回去。一條都沒剩就是空的 */
function shareParts({ head, list }: SentParts, entry: MemoryEntry, plan: boolean): string {
    const clean = (text: string) => withoutLaterPrivate(withoutQuotes(text), entry), left = list.flatMap(({ pre = "", text, private: mine }) => {
        // 整條私下的只有後面那段字要換，日期、欄名照留
        const safe = mine ? withoutIntimate(clean(text), true, false, entry.characterId) : withoutIntimate(clean(text), false, plan, entry.characterId);
        return safe ? [{ pre, text: safe }] : [];
    });
    return left.length ? joinParts({ head, list: left }) : "";
}

/** 有別人在的場合要帶的記憶：常駐的、想起的都過這裡。私密的先拿掉，是約定也一樣；普通的約定照帶 */
export function forSharedScene(entries: MemoryEntry[]): MemoryEntry[] {
    const shared = entries.flatMap(entry => {
        // 當時的原話是私下說的：有別人在一律不帶，記憶本身照下面的規則
        const sent = sentNoteOf(entry), mine = entry.metadata?.private === true || (entry.metadata?.privatePart === true && !currentContent(entry).includes(PRIVATE_PART));
        // 整條都是私下的：後來改口的那句原話也是，只說有變
        const note = sent && { text: mine && sent.text.includes("「") ? "（這是以前的說法，後來有新的說法）" : sent.text, from: sent.from };
        const now = withoutCorePart(withoutLaterPrivate(withoutQuotes(currentContent(entry)), entry), entry), plain = now === currentContent(entry) && !sent?.quote;
        const plan = entry.category === "promise" || entry.metadata?.block === "promises";
        // 拼的那幾條跟要送的字對不上（不該發生）：分不出哪一條是私下的，有私下的就整段當成私下的
        const parts = entry.metadata?.parts as SentParts | undefined, matched = Boolean(parts) && joinParts(parts!) === currentContent(entry);
        const content = matched ? shareParts(parts!, entry, plan) : withoutIntimate(now, mine || Boolean(parts?.list.some(part => part.private)), plan, entry.characterId);
        // 事件盒的標題、後來改口的那句也會送出去
        const title = mine || isIntimate(`${String(entry.metadata?.title ?? "")} ${(entry.tags ?? []).join(" ")}`);
        if (!content || (note && isIntimate(note.text))) return [];
        if (content === now && plain && !title) return [entry];
        return [copied(entry, content, note, title)];
    });
    const trace = traceOf(entries);
    return trace ? attachTrace(shared, trace) : shared;
}
