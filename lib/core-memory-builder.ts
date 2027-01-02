import { isExamRunning } from "./memory-exam/active";
import { stateOf } from "./memory-state";
import { isClosed } from "./memory-closure";
import { withPlainTaiwan } from "./tone-rule";
import { marksForNewCore } from "./core-retract-marks";
import { currentContent, contentWithNotes } from "./memory-how-known";
import { withoutIntimate } from "./memory-private-scale";
import { CHARACTER_GONE_MESSAGE, isCharacterGone } from "./gone";
import type { MemoryEntry } from "./memory-types";
import { NO_MATERIAL_MESSAGE, PRIVATE_PART, isFromMyNote } from "./memory-types";
import { normalizeForDedup } from "./memory-scoring";
import { unwrapModelFence } from "./model-wrap";
import { DEFAULT_CORE_MEMORY_PROMPT } from "./memory-types";
import {
    loadMemoryConfig,
    loadMemoryEntries,
    loadMemoryEntriesByType,
    saveMemoryEntry,
    deleteMemoryEntries,
    patchMemoryEntry,
    resetCoreMemoryCounter,
    getLastCoreSummarizedTimestamp,
    setLastCoreSummarizedTimestamp,
    getCognitionBehind,
    setCognitionBehind,
    markSummaryDone,
} from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { coreCoveredUntil, coreVersionsToPrune, hasPrivateCore, nextCoreVersion, previousCoreSources, previousCoreText, splitCore, splitCoreEntries, versionedAutoCores } from "./core-memory-versions";
import { carries, clausesOf, coverage, flushPendingCognition, repeats, replacedBy, rewriteCognition } from "./memory-cognition";
import { digestRide } from "./memory-digest";
import { selectForCoreRun } from "./memory-import";
import { isBox } from "./memory-boxes";
import { withTabLock } from "./memory-busy";
import { QUOTE_RULE, needsQuote, quoteNotes } from "./memory-said";
import { changedMessages, coreRetracted, updateCoreRetracted } from "./changed-messages";
import { MAX_CORE_RETRACTED, buildScrubRecord, coreRetractedSection, dropParts, saveReviseRecords, scrubRetracted, withoutRetracted } from "./memory-revise";
import { contentChangedAt, coreOrder, isUserMemory } from "./memory-patch";
import { memoryEventDateKey } from "./memory-event-time";
import { loadCharacters } from "./character-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { NO_API_MESSAGE } from "./provider-error-text";
import { MEMORY_WRITING_RULES } from "./plain-talk";
import { memoryPeopleSection, memoryUserName } from "./memory-people";
import { countPendingForCore } from "./memory-summary-status";
import { CORE_BACKOFF_KEY, clearBackoff, inBackoff, loadBackoff, noteBackoffReason, recordBackoffFailure } from "./memory-backoff";

const coreBuildingSet = new Set<string>();

/** 附在材料裡的原話，全部加起來最多幾個字 */
const CORE_QUOTE_TOTAL = 3000;
const CORE_DATE_NOTE = "（每條前面是那件事的日期，只用來分先後、判斷哪個才是最新狀態。禁止照抄日期或逐條列時間；只有在一起、紀念日這類重要的日子才寫進核心記憶。）";

/** 不管用哪份提示詞都附上：核心記憶放什麼 */
const CORE_SCOPE_RULES = `

【核心記憶放什麼】
- 核心記憶只放關係、紀念日、重要里程碑，和會影響安全的事（過敏、不能吃的、身體狀況）。
- 遊戲卡池、節日活動、短期約定這類會過期的，禁止寫進核心記憶。
- 目前的核心記憶裡已經有這類的，這次拿掉。
- 每年會再來的紀念日要留著。
- 會影響安全的事，有根據、還成立的照舊留著。`;

/** 有兩個人私下的事才附：集中寫在最後一段，有別人在的場合整段拿掉 */
const PRIVATE_NOTE = "（兩個人私下的事）";
const PRIVATE_RULE = `
- 標了${PRIVATE_NOTE}的，和目前核心記憶裡${PRIVATE_PART}那一段的，只能寫在最後面，先單獨一行寫${PRIVATE_PART}，下面再寫內容；禁止寫進前面，也禁止在前面暗示。裡面的過敏、身體狀況照常寫在前面。沒有要寫的，就在${PRIVATE_PART}下面寫「無」。`;
/** 目前這版整份當成私下的（沒有分段）才附：要模型這次分開，分不出來的不能當成可以給別人看 */
const UNSORTED_RULE = `
- 目前的核心記憶沒有分段，整份都是兩個人私下的，裡面可能混著普通的事。這次要分開：確定是普通的才寫在前面；私下的、分不出來的都寫在${PRIVATE_PART}下面，禁止寫進前面。還有私下的事時，禁止在${PRIVATE_PART}下面寫「無」。`;

type CoreTimelineItem = {
    id: string;
    timestamp: string;
    content: string;
    /** 給模型看的：帶上怎麼知道的、後來改了沒有 */
    shown: string;
    sourceApp: MemoryEntry["sourceApp"];
    sourceSessionIds: string[];
};

function formatCoreTimelineForSummarization(
    entries: CoreTimelineItem[],
): { eventsText: string; earliest: string; latest: string; count: number } | null {
    if (entries.length === 0) return null;
    return {
        eventsText: entries.map(entry => `- ${entry.shown}`).join("\n"),
        earliest: entries[0].timestamp,
        latest: entries[entries.length - 1].timestamp,
        count: entries.length,
    };
}

/** 最後那一段寫「無」、或拿完什麼都不剩的：拿掉，不留空標題 */
const withoutEmptyPart = (text: string): string => { const at = text.indexOf(PRIVATE_PART); return at >= 0 && /^[\s：:]*(?:無|沒有)?[。\s]*$/.test(text.slice(at + PRIVATE_PART.length)) ? text.slice(0, at).trim() : text; };

export const CORE_BUSY_MESSAGE = "正在提煉這個角色的核心記憶，請稍後再試";

/** 會寫核心版本的動作（提煉、換回）同一個角色一次只跑一個，跨分頁也是；正在跑就回傳 busy，不等。 */
export async function withCoreBuildLock<T>(characterId: string, run: () => Promise<T>, busy: T): Promise<T> {
    // 自動和手動同時提煉同一個角色會各寫一版：同一時間只跑一個
    if (coreBuildingSet.has(characterId)) return busy;
    coreBuildingSet.add(characterId);
    try {
        return await withTabLock("core", characterId, run, busy);
    } finally {
        coreBuildingSet.delete(characterId);
    }
}

export async function runCoreMemoryPipeline(
    characterId: string,
    characterName: string,
    options?: { force?: boolean; /** 認知消化要不要搭常駐認知那一次：預設看時候到了沒有 */ digest?: "auto" | "force" | "off" },
): Promise<{ success: boolean; error?: string; rebuiltCount?: number }> {
    try {
        return await withCoreBuildLock(characterId, async () => {
            const result = await runCoreMemoryPipelineInner(characterId, characterName, options);
            if (result.success) {
                clearBackoff(CORE_BACKOFF_KEY, characterId);
                markSummaryDone(characterId, "core");
            } else if (result.error === NO_API_MESSAGE) noteBackoffReason(CORE_BACKOFF_KEY, characterId, NO_API_MESSAGE);
            else if (!result.nothing) recordBackoffFailure(CORE_BACKOFF_KEY, characterId, Date.now(), result.error);
            return result;
        }, { success: false, error: CORE_BUSY_MESSAGE });
    } catch (error) {
        recordBackoffFailure(CORE_BACKOFF_KEY, characterId, Date.now(), error instanceof Error ? error.message : String(error));
        throw error;
    }
}

/** 收回過的話，留著的舊版核心也拿掉：之後名單清掉了，換回舊版才不會把它帶回來。有一版沒寫成就丟錯，名單留到下次再清。 */
async function scrubOldCores(characterId: string, befores: readonly string[], support: readonly string[]): Promise<void> {
    if (!befores.length) return;
    const cores = await loadMemoryEntriesByType(characterId, "core", { strict: true });
    for (const old of splitCoreEntries(cores).previous) {
        if (!scrubRetracted(old.content, befores, support).removed.length) continue;
        await patchMemoryEntry(old.id, current => {
            const left = scrubRetracted(current.content, befores, support);
            if (!left.removed.length) return null;
            const { embedding: _old, ...rest } = current;
            // 那一段的標題可能跟著拿掉的句子一起不見：記號照原本的留
            return { ...rest, content: left.text, ...(hasPrivateCore(current) ? { metadata: { ...(rest.metadata ?? {}), privatePart: true } } : {}) };
        });
    }
}

/** nothing：沒有東西要提煉，不算失敗 */
async function runCoreMemoryPipelineInner(
    characterId: string,
    characterName: string,
    options?: { force?: boolean; /** 認知消化要不要搭常駐認知那一次：預設看時候到了沒有 */ digest?: "auto" | "force" | "off" },
): Promise<{ success: boolean; error?: string; rebuiltCount?: number; nothing?: boolean }> {
    const config = loadMemoryConfig();
    // 剛收回、還沒整理到的訊息牽涉到的記憶先不拿來寫核心
    const storedEntries = await loadMemoryEntries(characterId, { strict: true });
    const allEntries = withoutRetracted(storedEntries, changedMessages(characterId));
    // 事件盒是盒裡記憶的整合，不重複算
    const allLongTermEntries = allEntries.filter(entry => entry.type === "long_term" && !isBox(entry) && !isClosed(entry) && !isFromMyNote(entry));
    const coreEntries = allEntries.filter(entry => entry.type === "core");

    if (allLongTermEntries.length === 0) {
        return { success: false, nothing: true, error: "沒有可用於總結核心記憶的長期記憶" };
    }

    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) {
        return { success: false, error: NO_API_MESSAGE };
    }

    // 核心記憶被清空了：從頭整理，不然在一起、同居這類事實不會再回到核心
    // 進度比現在還晚（手機時間被調回來過）也從頭整理，不然之後記下的都會被當成整理過了
    const lastCoreAt = getLastCoreSummarizedTimestamp(characterId);
    const afterTimestamp = options?.force || coreEntries.length === 0 || !lastCoreAt || lastCoreAt > new Date().toISOString() ? undefined : lastCoreAt;
    // 上次之後新記下的，和上次之後被糾正或改過內容的
    const changedSince = (entry: MemoryEntry, since: string | undefined) => !since || entry.createdAt > since || contentChangedAt(entry) > since;
    // 搬來的舊記憶只取一部分、整體有字數上限，免得一次塞爆提示詞
    const fresh = selectForCoreRun(allLongTermEntries.filter(entry => changedSince(entry, afterTimestamp)));
    // 目前這版沒整理到那麼後面（換回舊版、或上次沒讀完）：核心從它停下的地方接著讀，常駐認知照自己的進度只看新的
    const base = versionedAutoCores(coreEntries)[0], covered = base?.metadata?.coveredUntil ? coreCoveredUntil(base) : undefined;
    const behindCore = Boolean(fresh.length && afterTimestamp && covered && covered < afterTimestamp);
    const forCore = behindCore ? selectForCoreRun(allLongTermEntries.filter(entry => changedSince(entry, covered))) : fresh;
    // 過敏、不要提的、約定、更正過的：附當時的原話
    const quotes = quoteNotes(forCore.filter(entry => needsQuote(entry, Date.now())), { user: memoryUserName(characterId), me: characterName }, CORE_QUOTE_TOTAL);
    const entries = forCore
        .map(entry => ({
            id: entry.id,
            timestamp: entry.createdAt,
            content: entry.content,
            shown: `${contentWithNotes(entry)}${[replacedBy(entry, allLongTermEntries)].filter(Boolean).map(note => `（${note}）`).join("")}${entry.metadata?.private === true ? PRIVATE_NOTE : ""}${quotes.get(entry.id) ?? ""}`,
            sourceApp: entry.sourceApp,
            sourceSessionIds: Array.isArray(entry.metadata?.sourceSessionIds)
                ? entry.metadata.sourceSessionIds.map(String)
                : [],
        }))
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    if (entries.length === 0) {
        if (!options?.force) resetCoreMemoryCounter(characterId);
        return { success: false, nothing: true, error: "沒有新的長期記憶需要總結" };
    }

    const formatted = formatCoreTimelineForSummarization(entries);
    if (!formatted) return { success: false, error: "格式化核心記憶資料失敗" };

    const { eventsText, earliest, latest } = formatted;
    // 每條附上是哪一天的事（角色那邊的日子），才分得出先後、哪個是最新狀態；常駐認知那份照舊不附
    const timeZone = normalizeTimeZone(loadCharacters().find(item => item.id === characterId)?.timeZone) ?? getSystemTimeZone();
    const byId = new Map(allLongTermEntries.map(entry => [entry.id, entry]));
    const dayOfEntry = (entry: MemoryEntry) => {
        // 搬來、原文沒寫日期的：建立時間是搬家那天，不是事情發生那天
        return entry.metadata?.origin === "import" && !entry.metadata.timeSpan && !entry.metadata.eventAt ? "" : memoryEventDateKey(entry, timeZone);
    };
    const dayOf = (id: string) => dayOfEntry(byId.get(id)!);
    const days = entries.map(entry => dayOf(entry.id)).filter(Boolean).sort();
    const datedText = `${CORE_DATE_NOTE}${quotes.size ? `\n${QUOTE_RULE}` : ""}\n${entries.map(entry => `- ${dayOf(entry.id) || "以前（沒寫日期）"}：${entry.shown}`).join("\n")}`;
    const previousText = previousCoreText(coreEntries);
    const previousCore = previousText || "（尚無）";
    // 收回的訊息：附在這次一起處理，不另外呼叫。別的記憶也提到的照留
    const retracted = coreRetracted(characterId).slice(0, MAX_CORE_RETRACTED);
    const support = allLongTermEntries.map(entry => entry.content);
    const coreBefores = previousText ? retracted.filter(item => !item.coreDone).map(item => item.before) : [];
    const promptTemplate = config.coreMemoryPrompt?.trim() || DEFAULT_CORE_MEMORY_PROMPT;
    // 自訂提示詞沒有 {{previousCore}} 時，把目前的核心記憶放在新增記憶前面一起給模型，新版本才能取代舊版。
    const eventsForPrompt = /\{\{previousCore\}\}/i.test(promptTemplate)
        ? datedText
        : `【目前的核心記憶】\n${previousCore}\n\n【新增的長期記憶】\n${datedText}`;
    // 只看真的給模型看的、可能留下來的那幾條；更舊的版本有沒有私下的不算
    const previousPrivate = previousCoreSources(coreEntries).some(hasPrivateCore);
    /** 整份都是私下的、沒有分段的那幾份（沒有版本號的舊核心可能不只一份，一份一份看） */
    const loose = previousCoreSources(coreEntries).filter(entry => hasPrivateCore(entry) && !entry.content.includes(PRIVATE_PART)), unsorted = loose.length > 0;
    const secret = previousPrivate || forCore.some(entry => entry.metadata?.private === true);
    const prompt = promptTemplate
        .replace(/\{\{char\}\}/gi, () => characterName)
        .replace(/\{\{earliest\}\}/gi, () => days[0] ?? earliest)
        .replace(/\{\{latest\}\}/gi, () => days[days.length - 1] ?? latest)
        .replace(/\{\{previousCore\}\}/gi, () => previousCore)
        .replace(/\{\{events\}\}/gi, () => eventsForPrompt)
        .replace(/\{\{longTermMemories\}\}/gi, () => eventsForPrompt)
        // 自訂提示詞沒放記憶的位置：接在後面一起送，不然模型沒看到材料也會寫出一版核心
        + (/\{\{(?:events|longTermMemories)\}\}/i.test(promptTemplate) ? "" : `\n\n${eventsForPrompt === datedText ? `【新增的長期記憶】\n${datedText}` : eventsForPrompt}`)
        + memoryPeopleSection(characterName, memoryUserName(characterId), "core")
        + CORE_SCOPE_RULES
        + "\n- 只能用上面已經有的內容，禁止新增關於使用者的事實。"
        + (secret ? PRIVATE_RULE : "")
        + (unsorted ? UNSORTED_RULE : "")
        + MEMORY_WRITING_RULES
        + coreRetractedSection(coreBefores, "目前的核心記憶");

    if (!entries.length || !prompt.includes(datedText)) return { success: false, error: NO_MATERIAL_MESSAGE };

    // 寫的這段時間她刪掉、改過內容或日期的：這版是照舊的寫的，不能存
    const changedMeanwhile = (latest: MemoryEntry[]) => {
        const now = new Map(latest.map(entry => [entry.id, entry]));
        return [...entries, ...fresh].some(entry => {
            const kept = now.get(entry.id);
            return !kept || kept.content !== entry.content || dayOfEntry(kept) !== dayOf(entry.id);
        });
    };
    const outdated = async () => changedMeanwhile(await loadMemoryEntries(characterId, { strict: true }));
    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: withPlainTaiwan(prompt) }],
        { temperature: 0.3, label: `核心記憶·${characterName}` },
    );

    if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
    if (!result.content) {
        return { success: false, error: result.error || "核心記憶總結失敗" };
    }
    if (result.wasTruncated) {
        return { success: false, error: "核心記憶總結結果疑似被截斷，已取消入庫，請稍後重試" };
    }

    const coreTextOf = (list: MemoryEntry[]) => previousCoreText(list.filter(entry => entry.type === "core"));
    const latestEntries = await loadMemoryEntries(characterId, { strict: true });
    // 目前這版核心也可能剛被她改過、刪掉：存了就會把她改的蓋過去
    if (changedMeanwhile(latestEntries) || coreTextOf(latestEntries) !== coreTextOf(storedEntries)) return { success: false, nothing: true, error: "記憶剛被改過，這次寫的沒有存，下次再整理" };

    // 整份包在 ``` 裡的先拆掉；拆完是空的就不動舊版
    const reply = unwrapModelFence(result.content).trim();
    if (!withoutEmptyPart(reply)) {
        return { success: false, error: "核心記憶總結結果為空" };
    }
    // 收回的內容模型沒拿乾淨的在這裡拿掉；拿完什麼都不剩就留著上一版
    // 私下的記號跟著留下來的那一份走：留新的看新的，退回上一版就照上一版的。那一段空了（寫「無」或拿光）才算沒有
    const settle = (text: string, hidden: boolean) => {
        const { text: left } = scrubRetracted(text, coreBefores, support), shown = withoutEmptyPart(left);
        return { text: shown, hidden: hidden && shown === left };
    };
    // 分好段的不照單全收：前面那段再對一次來源，沿用到私下那幾句的搬回後面，不管它有沒有標
    const sortedOut = (one: { text: string; hidden: boolean }) => {
        const { open, hidden } = splitCore(one.text);
        // 沒有分段、又該有的：整份都當成私下的
        if (!one.text || (one.hidden && !hidden)) return one;
        // 原本整份都是私下的，它卻說沒有私下的：前面每一句都要從普通的記憶找得到，找不到就還是整份不給別人看
        if (unsorted && !hidden && open.split(/[。；！？\n]/).some(line => line.trim() && !openLines.some(source => coverage(line, source) >= 0.6))) return { text: open, hidden: true };
        const { text, removed: moved } = dropParts(open, (part, rest) => isSecret(part, rest, hidden)), removed = moved.filter(line => !hidden.includes(line));
        if (!moved.length) return one;
        // 過敏、身體狀況、不要提的照樣留在前面，只用名稱寫
        const safe = moved.map(line => withoutIntimate(line, true, false, characterId)).filter(line => line && !text.includes(line));
        return { text: [text, safe.length ? `${safe.join("。")}。` : "", PRIVATE_PART, removed.length ? `${removed.join("。")}。` : "", hidden].filter(Boolean).join("\n"), hidden: true };
    };
    /** 一定是私下的：上一版最後那一段、沒分段的整份、標成私下的記憶（結案的也算）。它這次自己寫在後面那段的，前面也不留 */
    const isHidden = (entry: MemoryEntry) => entry.metadata?.private === true, lines = (text: string) => text.split(/[。；！？\n]/).map(line => line.trim()).filter(Boolean);
    const hiddenLines = [...previousCoreSources(coreEntries).flatMap(entry => loose.includes(entry) ? lines(entry.content) : lines(splitCore(entry.content).hidden)), ...allEntries.filter(entry => entry.type === "long_term" && !isBox(entry) && isHidden(entry)).flatMap(entry => lines(currentContent(entry)))];
    const openLines = allLongTermEntries.filter(entry => !isHidden(entry)).map(entry => currentContent(entry));
    /** 前面的這一小句是不是私下的。普通的記憶要把同一件私下的也講了，才算本來就能給別人看；沒分段的那份來的，每一小句都要找得到普通的來源 */
    const isSecret = (part: string, rest: readonly string[], hidden: string): boolean => {
        const said = normalizeForDedup(part);
        // 「後來，」這種接在前面的短字，跟著後面那一小句
        if (said.length < 3 && /[，,]$/.test(part) && rest.length) return isSecret(rest[0], rest.slice(1), hidden);
        if (!said) return false;
        const found = [...hiddenLines.filter(line => carries(part, line)), ...lines(hidden).filter(line => repeats(part, line))];
        const sources = openLines.filter(source => coverage(part, source) >= 0.6);
        /** 這條普通的記憶，把這一小句裡私下的那幾個字也講了 */
        const tells = (source: string, line: string) => { const inside = clausesOf(line).filter(clause => repeats(part, clause)); return inside.length ? inside.every(clause => repeats(source, clause)) : coverage(part, source) >= 0.8; };
        return (unsorted && !sources.length) || found.some(line => !sources.some(source => tells(source, line)));
    };
    const fresher = sortedOut(settle(reply, secret)), kept = fresher.text ? fresher : settle(previousText, previousPrivate);
    if (!kept.text) return { success: false, error: "核心記憶總結結果為空" };
    const summary = kept.text;

    /** 這批讀到哪：最晚的那條（被糾正的用糾正的時間） */
    const reachedBy = (list: MemoryEntry[]) => list.reduce((max, entry) => { const at = coreOrder(entry); return at > max ? at : max; }, "");
    const now = new Date().toISOString();
    const dropped = scrubRetracted(previousText, coreBefores, support).removed;
    const oldCore = versionedAutoCores(coreEntries)[0] ?? coreEntries[0];
    if (dropped.length && oldCore) await saveReviseRecords(characterId, [buildScrubRecord(oldCore, dropped.join("，"), { kind: "core" }, coreBefores, now, 0)]);
    const sourceCounts = new Map<string, number>();
    for (const entry of entries) {
        sourceCounts.set(entry.sourceApp, (sourceCounts.get(entry.sourceApp) || 0) + 1);
    }
    let dominantSource: MemoryEntry["sourceApp"] = "chat";
    let maxCount = 0;
    for (const [src, count] of sourceCounts) {
        if (count > maxCount) {
            dominantSource = src as MemoryEntry["sourceApp"];
            maxCount = count;
        }
    }
    const sourceSessionIds = Array.from(new Set(entries.flatMap(entry => entry.sourceSessionIds)));

    const coreEntry: MemoryEntry = {
        id: `mem_core_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        characterId,
        sourceApp: dominantSource,
        type: "core",
        content: summary,
        importance: 0.95,
        createdAt: now,
        updatedAt: now,
        metadata: {
            summarizedLongTermEntries: entries.length,
            timeSpan: `${earliest} ~ ${latest}`,
            sourceSessionIds,
            coveredUntil: reachedBy(forCore),
            coreVersion: nextCoreVersion(coreEntries),
            // 沒照規定分段寫的也標：有別人在的場合就整份當成私下的
            ...(kept.hidden ? { privatePart: true } : {}),
        },
    };
    const handled = new Set(retracted.map(item => item.id));
    const marks = marksForNewCore(coreEntry, characterId, storedEntries, handled);
    if (marks.length) coreEntry.metadata!.retractedSources = marks;
    if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
    if (!(await saveMemoryEntry(coreEntry))) return { success: false, error: "記憶資料庫打不開，核心記憶沒有變動" };
    // 新版本取代舊版：只留最近幾版可回看；手動、改過的與舊資料不動。
    // 新版已經存好了：舊版刪不掉就留到下次，進度照走，不然會再打一次 API
    try { await deleteMemoryEntries(coreVersionsToPrune([...coreEntries, coreEntry])); } catch (error) { console.warn("[CoreMemory] prune skipped:", error); }

    updateCoreRetracted(characterId, item => handled.has(item.id) ? { ...item, coreDone: true } : item);

    // 上次整理之後又被提到（總結時合併成重複）的舊記憶：算進常駐認知的印證次數
    const reconfirmedText = allLongTermEntries
        .filter(entry => afterTimestamp && !changedSince(entry, afterTimestamp)
            && typeof entry.metadata?.confirmedAt === "string" && entry.metadata.confirmedAt > afterTimestamp)
        .map(entry => `- ${contentWithNotes(entry)}`)
        .join("\n");
    // 上次認知那次失敗了：從那時起的記憶一起補給它
    const behind = options?.force ? null : getCognitionBehind(characterId);
    const progress = reachedBy(fresh);
    const catchUp = behind === null ? [] : selectForCoreRun(allLongTermEntries.filter(entry => changedSince(entry, behind || undefined) && coreOrder(entry) <= progress));
    const cognitionBatch = [...(behind === null ? fresh : catchUp)].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const cognitionText = cognitionBatch.map(entry => `- ${contentWithNotes(entry).replace(/\n- /g, "\n・")}`).join("\n");

    // 進度：這批最晚的那條（被糾正的用糾正的時間）。放不下的都比它晚，下一次接著讀
    const caughtUp = catchUp.length ? coreOrder(catchUp[catchUp.length - 1]) : progress;
    // 核心已經存好了：先記進度、認知先當成還沒整理，等認知時頁面被關掉，下次只補認知，不會整份重跑
    setCognitionBehind(characterId, behind ?? afterTimestamp ?? "");
    setLastCoreSummarizedTimestamp(characterId, progress);
    if (!options?.force) {
        resetCoreMemoryCounter(characterId);
    }
    const cognition = await rewriteCognition(characterId, characterName, cognitionText, reconfirmedText, { befores: retracted.map(item => item.before), support }, outdated, { batch: cognitionBatch, all: allEntries.filter(entry => entry.type === "long_term") }, options?.digest === "off" ? undefined : ask => digestRide(characterId, characterName, ask, options?.digest === "force"));
    if (cognition.success) {
        // 補的那份也放不下的，下次再補
        setCognitionBehind(characterId, caughtUp < progress ? caughtUp : null);
        try {
            await scrubOldCores(characterId, retracted.map(item => item.before), support);
            updateCoreRetracted(characterId, item => handled.has(item.id) && item.coreDone ? null : item);
        } catch (error) { console.warn("[CoreMemory] 舊版還沒清完，名單留到下次：", error); }
    }
    else console.warn("[CoreMemory] Cognition rewrite skipped:", cognition.error);

    return { success: true, rebuiltCount: 1 };
}

export async function maybeRunCoreMemoryPipeline(
    characterId: string,
    characterName: string,
): Promise<void> {
    const config = loadMemoryConfig();
    if (!config.autoBuildCoreEnabled || isExamRunning()) return;
    // 上次有幾塊常駐認知沒存到：直接補寫，不打 API
    if (coreBuildingSet.has(characterId)) return;
    // 跟整理核心同一把鎖：別的分頁正在整理時，這次不補
    await withTabLock("core", characterId, () => flushPendingCognition(characterId), undefined);
    if (inBackoff(loadBackoff(CORE_BACKOFF_KEY, characterId), Date.now())) return;
    // 還沒提煉的條數，跟記憶庫卡片同一個數字
    const longTerm = (await loadMemoryEntriesByType(characterId, "long_term")).filter(entry => !isBox(entry));
    const lastCoreAt = getLastCoreSummarizedTimestamp(characterId);
    // 進度比現在還晚（手機時間被調回來過）：跟提煉時一樣當成從頭算
    const since = lastCoreAt && lastCoreAt > new Date().toISOString() ? null : lastCoreAt;
    if (countPendingForCore(longTerm, since) < config.coreSummarizationInterval) return;

    const result = await runCoreMemoryPipeline(characterId, characterName);
    if (!result.success) {
        console.warn("[CoreMemory] Auto summary failed:", result.error);
    }
}
