// lib/memory-summarizer.ts
// Auto-summarization engine: summarizes short-term events into long-term memories.
// Trigger: every N events (configurable). Short-term events are NOT deleted after summarization.

import { isExamRunning } from "./memory-exam/active";
import { withPlainTaiwan } from "./tone-rule";
import { clipTail } from "./clip-text";
import { compareTime } from "./time-order";
import { NO_MATERIAL_MESSAGE } from "./memory-types";
import { contentWithNotes, currentContent, howKnownField, isHowKnown, mergeHowKnown, settleHowKnown } from "./memory-how-known";
import { markPastMemories, saysSerious, type PastMark } from "./her-corrections";
import { MEMORY_WRITING_RULES } from "./plain-talk";
import { firstTemperamentSection, temperamentFromSummary } from "./memory-temperament";
import { memoryPeopleSection } from "./memory-people";
import { userPronouns } from "./user-pronouns";
import { withoutQuoteHead } from "./chat-line-notes";
import { callsFor, withCalls, peopleIn } from "./memory-calls";
import { againstHim, asMe, correctedText, firmWords } from "./memory-correct";
import { addUnproven, asStory, checkProof, onlyFromStory, ownPart, proofCode, proofSection, sameScript, markRetried, removeUnproven, type ProofContext, type UnprovenMemory } from "./memory-proof";
import type { MemoryEntry } from "./memory-types";
import { isSaidAs, judge, sourceOf as gateSourceOf, type GateSource, JOKED, TEASING } from "./memory-gate";
import { herDirectLines, jokedIn, reworded, saidAround } from "./memory-said";
import { pickRetries, retryLinesOf, retrySection } from "./memory-retry";
import { MAX_ADDITIONS, additionsIn, findRetold, happenedNow, isRetelling, looksBack, repeatClash, rewriteHolds, sureDetails, usableFact } from "./memory-repeat";
import { hopeStateOf } from "./memory-rooms";
import { isAnotherTime, memoryEventDateKey, resolveItemDate } from "./memory-event-time";
import { isUserMemory } from "./memory-patch";
import { closedMeta, closing, endedBy, isClosed, isDue, isWaiting } from "./memory-closure";
import { withTalk } from "./memory-talked";
import { filterActiveWorldBooks } from "./worldbook-groups";
import { DEFAULT_SUMMARIZATION_PROMPT, MEMORY_CATEGORIES } from "./memory-types";
import { MEMORY_ITEM_MAX_CHARS, extractJson, findDuplicate, mergeDuplicateInto, normalizeForDedup, countUnreadableItems, splitLongItems, parseSummaryItems, pickRelatedForSummary, type SummaryItem } from "./memory-scoring";
import {
    loadMemoryConfig,
    loadMemoryEntries,
    loadMemoryEntriesByType,
    patchMemoryEntry,
    saveMemoryBatch,
    markSummaryDone,
    resetEventCounter,
    getLastSummarizedTimestamp,
    setLastSummarizedTimestamp,
} from "./memory-storage";
import { loadBindingConfig, loadWorldBooks, resolveAuxiliaryApiConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { isWorldBookEntryActivated } from "./llm-prompt-assembler";
import { MacroEngine } from "./macro-engine";
import { chainForPlace } from "./worldbook-chain";
import { entryInScenes } from "./worldbook-scenes";
import { loadCharacters } from "./character-storage";
import { loadNativeTimeline, formatTimelineForSummarization, filterTimelineByAllowedSources, loadReadingTogetherEntries, type NativeTimelineEntry } from "./short-term-assembler";
import { generateEmbedding, prefetchEmbeddings, resolveEmbeddingModel } from "./memory-embedding";
import { simpleLLMCall } from "./api-helpers";
import { maybeRunCoreMemoryPipeline } from "./core-memory-builder";
import { maybeRunDigest } from "./memory-digest";
import { coverage } from "./memory-cognition";
import { MEMORY_MOODS, MEMORY_ROOMS } from "./memory-rooms";
import { addLinks, buildAutoLinks, loadTemperament, saveInferredTemperament } from "./memory-links";
import { consolidateRooms } from "./memory-consolidation";
import { findTopicOverlap } from "./group-topic-share";
import { changedMessages, settleChangedMessages, type ChangedMessage } from "./changed-messages";
import { markPatches, retractedIn } from "./core-retract-marks";
import { buildCorrectedRecord, buildReviseRecord, dropClauses, parseRevisions, planRevisions, removeReviseRecord, resolveRevisions, revisionSection, saveReviseRecords, sourceIds, sourceMessagesOf, spoken, withSources } from "./memory-revise";
import { CHARACTER_GONE_MESSAGE, isCharacterGone } from "./gone";
import { chatMessageTexts, existingChatMessageIds } from "./chat-storage";
import { tookBack } from "./memory-joke";
import { clearLateMessages, lateMessageIds, noteLateMessage, setSummarizingUntil } from "./late-messages";
import { STUCK_LEVELS, addSkipped, canRideAgain, countRescueCall, loadSkipped, loadStuck, nextStuck, removeSkipped, rescueCallsLeft, saveStuck, updateSkipped, type SkippedSpan } from "./memory-stuck";
import { SUMMARY_BACKOFF_KEY, clearBackoff, inBackoff, loadBackoff, noteBackoffReason, recordBackoffFailure } from "./memory-backoff";
import { isSummaryDue } from "./memory-pending";
import { isBox } from "./memory-boxes";
import { boxRideSection, pickBoxRide, placeIntoBoxes, readBoxRide, saveBoxRide } from "./memory-box-runner";
import { spareVectorJobs, writeVector } from "./memory-vector-backfill";
import { loadRecallStats } from "./memory-dynamics";
import { markMemoryBusy, unmarkMemoryBusy, withTabLock } from "./memory-busy";
import { MIN_SUMMARY_EVENTS, SUMMARY_CHUNK_MAX_CHARS, SUMMARY_CHUNK_MAX_EVENTS, chunkSummaryEvents, decideWatermarkAdvance, laterTimestamp } from "./memory-summary-status";
import { annotateRelativeDays, beforeSleep, buildSummaryTimeGuide, summaryDateKeys, zonedDateKey } from "./memory-time-anchor";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { buildTextMergeRecord, findTextNearDuplicate, removeTextMergeRecord, saveTextMergeRecords, type TextMergeRecord } from "./memory-text-dedupe";
import { formatPromptTimestamp, resolvePromptTimeAware } from "./prompt-time";
import { isReadingTogetherEntry, READING_SUMMARY_RULE } from "./reading-together";
import { NO_API_MESSAGE } from "./provider-error-text";

/** 一批最多糾正幾條舊記憶 */
const MAX_CORRECTIONS_PER_BATCH = 2;
/** 同一段再整理一次時，最多多列幾條上次從這段記下的 */
const MAX_FROM_SAME_CHUNK = 12;
/** 到期了、還在等的舊約定，擠不進最相關那幾條時最多另外列幾條 */
const MAX_DUE = 8;

type SummaryContext = {
    persona: string;
    user: string;
    userName: string;
    /** 她或他；沒設性別是空的 */
    she: string;
    /** 角色那邊的時區（沒設就用使用者這邊的），事件時間與相對日期都照它算 */
    timeZone: string;
    /** 事件有沒有帶時間（聊天時間感知）；關掉時不做日期換算 */
    timeAware: boolean;
};

/** 整理時給模型看的人設與對方資料，整份照帶（只幫忙理解，不寫成記憶）。 */
function buildSummaryContext(characterId: string): SummaryContext {
    const character = loadCharacters().find(item => item.id === characterId);
    const persona = [character?.persona, character?.personality].map(text => (text ?? "").trim()).filter(Boolean).join("\n");
    const identity = resolveUserIdentity(characterId, "chat");
    const user = identity
        ? [identity.name && `名字：${identity.name}`, identity.gender && `性別：${identity.gender}`, identity.age && `年齡：${identity.age}`,
            identity.occupation && `職業：${identity.occupation}`, identity.bio, identity.customSettings]
            .map(text => (text ?? "").trim()).filter(Boolean).join("\n")
        : "";
    return {
        persona: persona,
        user: user,
        userName: identity?.name?.trim() || "使用者",
        she: userPronouns(identity?.gender).third,
        timeZone: normalizeTimeZone(character?.timeZone) ?? getSystemTimeZone(),
        timeAware: resolvePromptTimeAware(),
    };
}

/** 勾了「記憶與整理」的世界書條目（角色私聊綁的書；常駐的或這批事件提到關鍵字的）。整條照帶，不從中間切。 */
function memoryWorldBookText(characterId: string, eventsText: string, chunk: readonly NativeTimelineEntry[]): string {
    const ids = resolveBinding(loadBindingConfig(), characterId, "chat").worldBookIds ?? [];
    if (ids.length === 0) return "";
    // 整組或整本關掉的世界書，總結時也不讀
    const books = filterActiveWorldBooks(loadWorldBooks().filter(book => ids.includes(book.id)));
    const recent = eventsText.slice(-4000);
    // 條目自己設了只看最近幾則的，照它的
    const lastFew = (depth: number) => chunk.slice(-depth).map(entry => entry.content).join("\n");
    const candidates = books.flatMap(book => book.entries ?? []).filter(entry => !entry.disable && entryInScenes(entry, ["memory"]));
    const names = [loadCharacters().find(c => c.id === characterId)?.name ?? "角色", resolveUserIdentity(characterId, "chat")?.name ?? "使用者"] as const;
    const entries = chainForPlace(false, candidates.filter(entry => isWorldBookEntryActivated(entry, recent, lastFew)), candidates, new MacroEngine(...names), isWorldBookEntryActivated)
        .sort((a, b) => (a.insertion_order ?? 50) - (b.insertion_order ?? 50));
    return entries.map(entry => entry.content.trim()).filter(Boolean).join("\n");
}

/**
 * 跟這批事件最相關的舊記憶（最多 12 條）：向量＋關鍵字一起算，便利貼與最近 3 天真的想起過的一定帶上（見 pickRelatedForSummary）。
 * 向量只在有設向量 API 時查一次（背景整理，不在回覆路徑上），查不到就只用關鍵字。
 */
async function pickRelatedMemories(
    characterId: string,
    existing: MemoryEntry[],
    eventsText: string,
    embeddingApiConfig: ReturnType<typeof resolveAuxiliaryApiConfig> | null,
    /** 這批的訊息：同一段再整理一次時，上次從這段記下的也要列出來，模型才知道記過了 */
    chunkIds: ReadonlySet<string>,
    /** 這批是哪一天的、照哪個時區 */
    { today, timeZone }: { today: string; timeZone: string },
): Promise<MemoryEntry[]> {
    let queryEmbedding: number[] | null = null;
    if (embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig)) {
        try {
            queryEmbedding = await generateEmbedding(clipTail(eventsText, 1500), embeddingApiConfig, { timeoutMs: 15000 });
        } catch { /* 只用關鍵字 */ }
    }
    const recall = loadRecallStats(characterId);
    const picked = pickRelatedForSummary(existing, eventsText, { now: Date.now(), queryEmbedding, recall });
    const again = existing.filter(entry => !picked.includes(entry) && sourceIds(entry).some(id => chunkIds.has(id)));
    const listed = new Set([...picked, ...again.slice(-MAX_FROM_SAME_CHUNK)]);
    const due = existing.filter(entry => !listed.has(entry) && isWaiting(entry, Date.now()) && isDue(entry, memoryEventDateKey(entry, timeZone), today))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_DUE);
    return [...listed, ...due];
}

/**
 * 使用者自訂過總結提示詞時，新版需要的欄位另外附在後面（不改她寫的內容）：
 * 沒放 {{persona}}／{{user}} 就補上人設摘要與對方資料；沒放 {{related}} 就補上相關舊記憶與糾正說明；
 * 沒提到 room／mood／pin_days 就補上欄位要求；沒要求 JSON 就補上輸出格式。
 */
/** 一次整理最多帶最近幾筆共讀紀錄 */
const SUMMARY_READING_LIMIT = 10;
/** 劇情、漫卷、小劇場、共創、跑團寫進時間軸時帶的標記 */
const FICTION_MARK = "故事情節，不是真的發生";

export function buildSummaryAppendix(promptTemplate: string, relatedText: string, context: { userName?: string; persona?: string; user?: string; fiction?: boolean; reading?: boolean; readingRecord?: boolean } = {}): string {
    const lines: string[] = [];
    if (context.fiction) lines.push(`事件記錄裡標了「${FICTION_MARK}」的，是一起寫或一起玩的故事：記成「我們一起寫／玩了什麼故事」，不要當成現實發生過的事；故事裡的事不要拿來糾正舊記憶。`);
    if (context.reading) lines.push("前面標了「共讀《書名》」的，是一起看那本書時說的話：記成對那本書的看法，並寫出書名；書裡人物做的事、照書裡口氣講的話，禁止當成使用者自己現在的事。");
    if (context.readingRecord) lines.push(READING_SUMMARY_RULE);
    lines.push("用台灣繁體中文、平實的口吻寫；感受只寫事件記錄裡看得出來的，禁止文藝腔、霸總口氣，禁止補上記錄沒有的深意。");
    if (!/\{\{persona\}\}/i.test(promptTemplate) && context.persona?.trim()) lines.push(`我是誰（人設摘要，用來判斷什麼值得記、用我的口吻記）：\n${context.persona.trim()}`);
    if (!/\{\{user\}\}/i.test(promptTemplate) && context.user?.trim()) lines.push(`對方的資料：\n${context.user.trim()}`);
    const hasRelated = /\{\{related\}\}/i.test(promptTemplate);
    if (!hasRelated) lines.push(`我之前記得的相關事（可能有記錯，或後來改變了）：\n${relatedText}`);
    const fields: string[] = [];
    if (!/\{\{rooms\}\}|\broom\b/i.test(promptTemplate)) fields.push(`- room：這件事放在心裡哪個房間，只能從這些代號選一個：${MEMORY_ROOMS.map(room => `${room.id}（${room.label}：${room.hint}）`).join("、")}`);
    if (!/\{\{moods\}\}|\bmood\b/i.test(promptTemplate)) fields.push(`- mood：記下這件事時的心情，只能從這些選一個：${MEMORY_MOODS.join("、")}`);
    if (!/pin_days/i.test(promptTemplate)) fields.push("- pin_days：接下來幾天到一個月內要記得的事（考試、約會、出差、生病、等結果、截止日）填要記得的天數 1-30，其他填 0");
    if (!/same_event/i.test(promptTemplate)) fields.push("- same_event：這條跟上面某條舊記憶明確是同一件事（同一次約會、同一場吵架、同一個計畫的後續）才填那條的代號（例如 \"M2\"）；跟這次輸出裡前面某一條是同一件事，填 \"#\" 加那條的序號（從 1 數，例如 \"#1\"）；並在 event 寫這件事的名稱（12 字內）；只是相似或提到同一個人不算，不確定就不要填");
    if (!/repeat_of/i.test(promptTemplate)) fields.push("- repeat_of：這條講的事上面某條舊記憶已經記過（同一次約定、同一天的同一件事，只是換個說法或多了細節），填那條的代號；跟這次輸出裡前面某一條重複，填 \"#\" 加那條的序號。新的細節照樣寫在 content，禁止省略。日期、金額、人不一樣，或是取消、改期、後來的發展，都不算重複，禁止填；不確定就不要填。只是期待或想念已經記過的那件事、沒有新的細節，就不要另外寫一條。我自己又提起、回想以前的事，對方只是應聲或附和：不是又發生一次，禁止另外寫一條；填 repeat_of，date 寫原本那天。聊出新的內容或有進展，一樣填 repeat_of，新的那部分另外寫在 new_fact");
    if (!/new_fact/i.test(promptTemplate)) fields.push("- new_fact：有填 repeat_of 才寫。只寫那條舊記憶沒有的新事實，一句話，用 content 裡的字；換個說法講同樣的事、再講一次心情或理由，都不是新事實，填 \"\"");
    if (!/\brewrite\b/i.test(promptTemplate)) fields.push("- rewrite：那條舊記憶裡已經有兩段「補充：」，而且 new_fact 有內容，才寫；其他情況禁止填。把那條和新事實重寫成一段通順的話，意思一樣的只留一次；日期、數字、人名、地名和「不」「沒有」這類否定都要留著，禁止寫「補充」，禁止加上原本沒有的事");
    if (!/\bdate\b/i.test(promptTemplate)) fields.push("- date：這件事是哪一天發生的（YYYY-MM-DD，照事件記錄裡的時間；跨好幾天寫最後那天；看不出來就不填）");
    if (!/entities/i.test(promptTemplate)) fields.push("- entities：這條提到的人名、寵物名、地名、作品名等專有名稱，原樣照寫，最多 12 個；沒有就不填");
    if (!/\bsource\b/i.test(promptTemplate)) fields.push(howKnownField(context.userName ?? "使用者"));
    if (!/\bcorrect\b/i.test(promptTemplate)) fields.push("- 如果事件記錄清楚顯示上面某條舊記憶記錯了或已經改變，可以寫一條糾正：content 寫正確的現況，correct 填那條的代號（例如 \"M3\"）；最多 2 條，沒把握就不要糾正");
    fields.push("- 有填 correct 的那條：content 會整條換掉舊的，所以要寫完整，舊的那條裡沒變的事實照樣寫進去；禁止用來換掉講別件事的記憶");
    fields.push("- 後續結案：上面某條舊記憶還在等、約好、打算做的事，這次的事件記錄寫明已經做完或取消了，一定要寫 correct 填那條的代號，不算在 2 條裡。content 寫哪一天、做了什麼、結果怎樣，換掉原本「等某天要做」的說法，禁止新舊各留一條；舊的那條裡還沒到的別件約定、過敏、不要提的，照樣寫進去。只是又提到、還沒真的做的，禁止當成做完");
    fields.push("- 平常的早安、晚安、要語音、一頓普通的飯，禁止單獨寫一條；同一天、彼此相關的小事合成一條。裡面有約定、過敏、身體狀況、不要提的事或重要的轉折，照樣要寫，禁止因為合併而漏掉");
    if (!/json/i.test(promptTemplate)) {
        fields.push(`- importance：1（瑣碎）到 5（非常重要）的整數；category 只能從這些分類代號選一個：${MEMORY_CATEGORIES.map(item => item.id).join("、")}；tags：1-3 個簡短關鍵詞`);
        fields.push("- 一件事一條，只輸出 JSON 陣列，不要其他文字或程式碼框：\n[{\"content\":\"…\",\"importance\":3,\"category\":\"daily\",\"tags\":[\"…\"],\"room\":\"recent\",\"mood\":\"calm\",\"pin_days\":0}]");
    }
    if (fields.length) lines.push(`每條另外附上這些欄位：\n${fields.join("\n")}`);
    return lines.length ? `\n\n【補充要求】\n${lines.join("\n\n")}` : "";
}

/** 模型判斷是同一件事的那條舊記憶（事件盒用）；代號對不上就不收。 */
export function sameEventMeta(item: SummaryItem, related: MemoryEntry[], batchIds?: Map<number, string>): Record<string, string> {
    // 同一批前面那條（存成新記憶或併進舊記憶後的 id）
    if (item.sameEventNew && batchIds?.has(item.sameEventNew - 1)) {
        return { sameEventAs: batchIds.get(item.sameEventNew - 1)!, ...(item.eventTitle ? { eventTitle: item.eventTitle } : {}) };
    }
    const target = item.sameEvent ? related[Number(item.sameEvent.replace(/^M/i, "")) - 1] : undefined;
    if (!target || isBox(target)) return {};
    return { sameEventAs: target.id, ...(item.eventTitle ? { eventTitle: item.eventTitle } : {}) };
}

type ChunkResult =
    /** unread：有幾條讀不出內容，其他的已經存好 */
    | { success: true; saved: MemoryEntry[]; merged: number; latest: string; unread?: number; /** 等模型的時候改過字、照舊內容寫的那條沒有存：這幾則要照新的再讀一次 */ reread?: string[] }
    /** unusable：模型回了但用不了（空的、截斷、讀不懂、說太長或不收），換小一點的一段可能就好；其他失敗（斷網、限流、存不進去）不算 */
    | { success: false; error: string; unusable?: boolean };

/** 這些狀態碼多半是這段內容的問題（太長、不收），不是連線或金鑰 */
const CONTENT_STATUSES = new Set([200, 400, 413, 422]);

async function summarizeChunk(
    characterId: string,
    characterName: string,
    chunk: NativeTimelineEntry[],
    apiConfig: NonNullable<ReturnType<typeof resolveAuxiliaryApiConfig>>,
    config: ReturnType<typeof loadMemoryConfig>,
    context: SummaryContext,
    /** 這批整理完會把進度從 from 推到這批最後一則：跟記憶一起記下來，進度沒存到時下次照這個接上（見 recoverProgress） */
    progress?: { from: string; late: string[] },
    /** 整理過才收回或改過的訊息：跟這批一起送，不另外呼叫 */
    changes: ChangedMessage[] = [],
    /** 讀聊天那一刻已經記著的收回與改字：之後才多出來的，就是等模型的時候收回或改的 */
    known: readonly ChangedMessage[] = changes,
    /** older：順便再讀的舊片段是哪幾則；boxes：這次可以順便重寫一盒的經過 */
    { older, boxes = false }: { older?: ReadonlySet<string>; boxes?: boolean } = {},
): Promise<ChunkResult> {
    const formatted = formatTimelineForSummarization(chunk, { codeOf: proofCode });
    if (!formatted) return { success: false, error: "格式化事件資料失敗" };

    const { eventsText, earliest, latest } = formatted;

    // Use user-editable prompt template from config, with placeholder substitution
    const promptTemplate = config.summarizationPrompt?.trim() || DEFAULT_SUMMARIZATION_PROMPT;
    // 整理時看得到的背景：人設摘要、對方資料、最相關的約 10 條舊記憶（可糾正）
    const everything = await loadMemoryEntries(characterId, { strict: true });
    const revisions = planRevisions(changes, everything);
    const revising = new Set(revisions.targets.map(entry => entry.id));
    // 正要跟著訊息改的那幾條不拿來比重複，也不列在相關舊記憶裡
    const existingLongTerm = everything.filter(entry => entry.type === "long_term" && !isBox(entry) && !revising.has(entry.id));
    // 記憶裡叫她名字或「她」是同一個人
    const selfNames = context.userName === "使用者" ? [] : [context.userName];
    const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
    const canEmbed = Boolean(embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig));
    const related = await pickRelatedMemories(characterId, existingLongTerm.filter(entry => !isClosed(entry)), eventsText, embeddingApiConfig, new Set(chunk.map(entry => entry.id)), { today: zonedDateKey(latest, context.timeZone), timeZone: context.timeZone });
    const relatedText = related.length ? related.map((entry, i) => `[M${i + 1}] ${memoryEventDateKey(entry, context.timeZone)}：${contentWithNotes(entry)}`).join("\n") : "（沒有）";
    // 上次沒存進去的：這次順便照原話重寫一次，不另外呼叫
    const retries = pickRetries(characterId, everything, chunk.length, { userName: context.userName, characterName, timeZone: context.timeZone });
    /** 送出那一刻那幾則的字 */
    const retryBefore = chatMessageTexts(retries.lines.map(line => line.id));
    // 經過過期的事件盒：順便請它重寫，不另外呼叫
    const ride = boxes ? pickBoxRide(everything, revising, context.timeZone) : null;
    // 自訂提示詞缺的新欄位另外附在後面；預設提示詞什麼都不附
    let loreCache: string | undefined;
    const lore = () => (loreCache ??= memoryWorldBookText(characterId, eventsText, chunk));
    // 人設、世界書裡寫的 {{user}}／{{char}} 是名字，不是整份資料
    const withNames = (text: string) => text.replace(/\{\{user\}\}/gi, () => context.userName).replace(/\{\{char\}\}/gi, () => characterName);
    const personaText = withNames(context.persona ?? "");
    const personaWithLore = () => withNames((personaText || "（沒有）") + (lore() ? `\n\n世界設定：\n${lore()}` : ""));
    // 自訂提示詞沒放 {{persona}} 時，人設摘要與世界設定附在補充要求裡（沒有人設也照樣附世界設定）
    const appendix = buildSummaryAppendix(promptTemplate, relatedText, {
        persona: /\{\{persona\}\}/i.test(promptTemplate)
            ? undefined
            : withNames([personaText.trim(), lore() ? `世界設定：\n${lore()}` : ""].filter(Boolean).join("\n\n")),
        user: context.user,
        userName: context.userName,
        fiction: eventsText.includes(FICTION_MARK),
        reading: chunk.some(entry => /^\[共讀《/.test(entry.content)),
        readingRecord: chunk.some(isReadingTogetherEntry),
    });
    // 一次掃完：換進去的內容（人設、聊天）裡就算有 {{…}} 或 $ 符號也原樣保留
    const spanTime = (iso: string) => (context.timeAware ? formatPromptTimestamp(iso, { timeZone: context.timeZone }).slice(1, -1) : "") || iso;
    const slots: Record<string, () => string> = {
        persona: personaWithLore,
        user: () => context.user || "（沒有）",
        related: () => relatedText,
        char: () => characterName,
        // 跟每則事件前面的時間同一個時區，不給 UTC，免得日期差一天
        earliest: () => spanTime(earliest),
        latest: () => spanTime(latest),
        events: () => eventsText,
        categories: () => MEMORY_CATEGORIES.map(item => `${item.id}（${item.label}）`).join("、"),
        rooms: () => MEMORY_ROOMS.map(room => `${room.id}（${room.label}：${room.hint}）`).join("、"),
        moods: () => MEMORY_MOODS.join("、"),
    };
    // 自訂提示詞沒放 {{events}}：接在後面一起送，不然模型沒看到聊天也會編出一份，這批還會被當成整理過
    const events = /\{\{events\}\}/i.test(promptTemplate) ? "" : `\n\n【這次要整理的事件記錄】\n${eventsText}`;
    // 還沒判斷過記憶個性：這一次順便問，不另外呼叫；沒有人設就等消化時再說
    const askTemperament = Boolean(context.persona.trim()) && !loadTemperament(characterId).inferredAt;
    const summaryPrompt = promptTemplate
        .replace(/\{\{(\w+)\}\}/g, (macro, name: string) => slots[name.toLowerCase()]?.() ?? macro)
        + events
        + appendix
        // 相對時間換成實際日期（事件有帶時間才給）
        + (context.timeAware ? buildSummaryTimeGuide(chunk, context.timeZone) : "")
        + memoryPeopleSection(characterName, context.userName, "first")
        + MEMORY_WRITING_RULES
        + (askTemperament ? firstTemperamentSection() : "")
        + proofSection(context.userName)
        + retrySection(retries)
        + revisionSection(revisions)
        + boxRideSection(ride, characterName);
    if (!eventsText.trim() || !summaryPrompt.includes(eventsText)) return { success: false, error: NO_MATERIAL_MESSAGE };
    // 一律要求拆成多條（自訂的舊式提示詞由補充要求補上格式）；舊式提示詞的結果解析不出來時，照舊存成一段。
    const legacyParagraph = !/json/i.test(promptTemplate);

    const sourcesBefore = existingChatMessageIds(chunk.map(entry => entry.id));
    const removedSources = () => { const left = existingChatMessageIds(sourcesBefore); return new Set([...sourcesBefore].filter(id => !left.has(id))); };
    const inChunk = new Set(chunk.map(entry => entry.id));
    /** 讀過之後才收回或改字的：模型看到的是舊的 */
    const textsBefore = chatMessageTexts(inChunk);
    const altered = (): Array<Pick<ChangedMessage, "id" | "before" | "after">> => {
        const noted = changedMessages(characterId).filter(item => inChunk.has(item.id) && !known.some(old => old.id === item.id && old.after === item.after));
        // 不是從編輯選單改的（卡片、匯入更新）也要看得到
        const quiet = [...chatMessageTexts(inChunk)].filter(([id, text]) => text !== textsBefore.get(id) && !noted.some(item => item.id === id));
        return [...noted, ...quiet.map(([id, after]) => ({ id, before: textsBefore.get(id) ?? "", after }))];
    };
    // Call LLM for summarization — compatible with all providers
    // label 用於在「底層呼叫大模型日誌」中標識這是記憶總結呼叫
    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: withPlainTaiwan(summaryPrompt) }],
        { temperature: 0.3, label: `記憶總結·${characterName}` },
    );

    if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
    if (sourcesBefore.size > 0 && sourcesBefore.size === chunk.length && removedSources().size === sourcesBefore.size) return { success: false, error: SOURCES_GONE_MESSAGE };

    if (!result.content) {
        return { success: false, error: result.error || "LLM 返回了空內容", unusable: CONTENT_STATUSES.has(result.status ?? 0) };
    }

    if (result.wasTruncated) {
        console.warn("[MemorySummarizer] Summary generation truncated:", result.finishReason);
        return { success: false, error: "記憶總結結果疑似被截斷，已取消入庫，請稍後重試或提高模型輸出上限", unusable: true };
    }

    if (askTemperament) {
        const temperament = temperamentFromSummary(result.content);
        if (temperament) try { saveInferredTemperament(characterId, temperament); } catch { /* 下次再問 */ }
    }

    // 舊式提示詞（沒要 JSON）回的不是 JSON 陣列時才照舊存成一段；是陣列卻解析不出可用的條目就算失敗
    const looksLikeJson = /^\s*(?:```|\[\s*[{\]]|\{\s*")/.test(result.content);
    const unread = countUnreadableItems(result.content);
    const parsedItems = parseSummaryItems(result.content);
    const written = (parsedItems && splitLongItems(parsedItems.filter(item => !item.retry)))
        ?? (legacyParagraph && !looksLikeJson && !Array.isArray(extractJson(result.content, "[")) ? [{ content: result.content.trim(), importance: 0.8, category: undefined, tags: [] as string[] }] : null);
    const items = written;
    if (!items) {
        return { success: false, error: "記憶總結結果無法解析，已取消入庫，請稍後重試", unusable: true };
    }
    const boxStory = ride ? readBoxRide(ride, result.content) : "";
    const settleBox = async (embedding?: number[]) => {
        if (ride && boxStory) try { await saveBoxRide(ride, boxStory, embedding); } catch (error) { console.warn("[MemorySummarizer] box story skipped:", error); }
    };
    // 核對出處：關於她的事找不到她說的話，就不存成她的事（只剩他自己的事的，存那部分）
    const learned = callsFor(characterId, chunk.filter(entry => entry.sourceApp === "chat" && entry.sourceDetail === "direct").map(entry => ({ by: entry.byUser ? "user" as const : "me" as const, text: withoutQuoteHead(spoken(entry.content)) })));
    const calls = { ...learned, others: [...learned.others ?? [], ...peopleIn(existingLongTerm.map(entry => entry.content))] };
    const proofContext: ProofContext = { user: context.userName, character: characterName, she: context.she, calls };
    let proofs = checkProof(items, chunk, proofContext);
    if (proofs.some(result => !result.ok)) proofs = checkProof(items, chunk, { ...proofContext, same: await sameScript() });
    /** 照原話比：誰對誰做、是在問還是說定、是不是真的喜歡 */
    let past: GateSource[] | undefined;
    const me = { id: characterId, name: characterName };
    /** 她後來說是騙人的那幾則 */
    const joked = jokedIn(chunk, me);
    const him = { name: characterName, calls };
    /** 模型標成在鬧，她那句卻強調自己是認真的：照認真的 */
    /** 鬧脾氣說討厭他、沒強調認真的：當成鬧著說 */
    const sulking = (item: SummaryItem, ids: readonly string[]) => againstHim(item.content, him) && !chunk.some(entry => entry.byUser && (!ids.length || ids.includes(entry.id)) && saysSerious(spoken(entry.content)));
    const saidAsOf = (item: SummaryItem, ids: readonly string[]) => sulking(item, ids) ? "joke" as const : !isSaidAs(item.saidAs) ? undefined
        : item.saidAs === "joke" && chunk.some(entry => entry.byUser && ids.includes(entry.id) && saysSerious(spoken(entry.content))) ? "fact" as const : item.saidAs;
    const names = { user: context.userName, she: context.she, calls };
    const checkSaid = (item: SummaryItem, ids: readonly string[], from: readonly NativeTimelineEntry[] = chunk) => sulking(item, ids) && !TEASING.test(item.content) && !/^[^，]{1,8}說(?!好)/.test(item.content) ? { kind: "wrong" as const, reason: JOKED } : judge(againstHim(item.content, him) ? asMe(item.content, him) : item.content, [{
        id: "said", text: "", said: saidAround(ids, from, me, joked), day: zonedDateKey(latest, context.timeZone), ...(saidAsOf(item, ids) ? { saidAs: saidAsOf(item, ids) } : {}),
    }], names, { history: () => past ??= existingLongTerm.map(entry => gateSourceOf(entry, context.timeZone)) });
    const fromOf = (item: SummaryItem, index: number) => { const proof = proofs[index]; return proof?.ok && proof.proof?.length ? proof.proof.map(ref => ref.id) : sourceMessagesOf(item.content, chunk); };
    proofs = proofs.map((result, index) => {
        if (!result.ok || onlyFromStory(items[index].content, fromOf(items[index], index), chunk)) return result;
        const verdict = checkSaid({ ...items[index], content: result.keep ?? items[index].content }, fromOf(items[index], index));
        return verdict.kind === "wrong" ? { ok: false as const, reason: verdict.reason } : result;
    });
    /** 模型說這條是哪條舊記憶的後續：後面只留一部分內容時，糾正會取消，結案照樣要對 */
    const pointed = items.map(item => item.correct ?? item.sameEvent ?? item.repeatOf);
    const refused = new Map<number, { reason: string; original: string }>();
    const dropped = new Set<number>();
    proofs.forEach((result, index) => {
        if (result.ok) {
            // 一條裡只有一部分有根據：存有根據的，剩下的進待核對
            if (result.keep && result.rest) {
                refused.set(index, { reason: result.reason ?? "", original: result.rest });
                items[index] = { ...items[index], content: result.keep, correct: undefined };
            }
            return;
        }
        // 他寫明是自己猜的、只是沒有人說過：照猜的存，送出時會寫明是猜的
        if (items[index].howKnown === "guess" && /沒有附上你說的話/.test(result.reason)) { items[index] = { ...items[index], correct: undefined }; return; }
        const rest = ownPart(items[index], proofContext);
        const own = rest && checkSaid({ ...items[index], content: rest, saidAs: undefined }, sourceMessagesOf(rest, chunk)).kind !== "wrong" ? rest : "";
        refused.set(index, { reason: result.reason, original: items[index].content });
        if (own) items[index] = { ...items[index], content: own, correct: undefined };
        else dropped.add(index);
    });
    // 她說的每一句是什麼時候：看說「明天」之前有沒有睡過。這批只有開頭幾句時，往前多看一段
    let hers: Array<{ at: string; text: string }> | undefined;
    const herLines = () => hers ??= [...herDirectLines(characterId, latest), ...chunk.filter(entry => entry.byUser && entry.sourceDetail !== "direct").map(entry => ({ at: entry.timestamp, text: spoken(entry.content) }))];
    // 順便再讀的舊片段裡的事，模型沒寫哪一天的：照那幾則的日期，不算成最近的事
    if (older?.size) items.forEach((item, index) => {
        const own = chunk.filter(entry => fromOf(item, index).includes(entry.id));
        if (!item.date && own.length && own.every(entry => older.has(entry.id))) items[index] = { ...item, date: zonedDateKey(own[own.length - 1].timestamp, context.timeZone) };
    });
    // 模型留下的「昨天」之類補上（M/D）：照這條出處那幾則的日期；對不上出處的，整批同一天才補
    if (context.timeAware) items.forEach((item, index) => {
        const ids = fromOf(item, index), own = chunk.filter(entry => ids.includes(entry.id));
        const late = own.length > 0 && own.every(entry => beforeSleep(entry.timestamp, herLines(), context.timeZone));
        items[index] = { ...item, content: annotateRelativeDays(item.content, summaryDateKeys(own.length ? own : chunk, context.timeZone), late) };
    });
    // 重試的那幾條：這次對得上原話才算過；過不了、沒回都不再試
    const retryText = () => chatMessageTexts(retries.lines.map(line => line.id));
    /** 等模型的時候那幾則被收回、改掉的：這次寫的不算，下次照新的再試 */
    const outdatedRetry = (codes: readonly string[]) => { const now = retryText(); return retryLinesOf(retries, codes).some(line => now.get(line.id) !== retryBefore.get(line.id)); };
    const retried = retries.items.flatMap(({ code, item: old, codes }) => {
        const found = parsedItems?.find(item => item.retry === code);
        if (!found || outdatedRetry(codes)) return [];
        // 只能用自己那幾則：別條的原話、這批的聊天都不是它的根據
        const lines = retryLinesOf(retries, codes);
        const result = checkProof([{ ...found, proof: found.proof?.filter(ref => codes.includes(ref.code)).map(ref => ({ ...ref, code: `T${codes.indexOf(ref.code) + 1}` })) }], lines, proofContext)[0];
        if (!result?.ok || result.keep || !result.proof?.length) return [];
        const ids = result.proof.map(ref => ref.id);
        if (checkSaid(found, ids, lines).kind === "wrong") return [];
        const { proof: _old, ...metadata } = old.entry.metadata ?? {};
        return [{ old, codes, entry: { ...old.entry, content: found.content, importance: found.importance, metadata: { ...metadata, proof: result.proof, said: saidAround(ids, lines, me), sourceMessageIds: Array.from(new Set([...sourceIds(old.entry), ...ids])) } } as MemoryEntry }];
    });
    /** 沒存成的：先存的半句她動過，或原話又變了 */
    const skippedRetries = new Set<string>();
    const settleRetries = () => {
        markRetried(characterId, retries.items.filter(({ codes }) => !outdatedRetry(codes)).map(({ item }) => item.id));
        for (const { old } of retried) if (!skippedRetries.has(old.id)) removeUnproven(characterId, old.id);
    };
    const revised = resolveRevisions(revisions, revisions.targets.length ? parseRevisions(result.content) : new Map());
    // 她說剛剛那句是騙人的：已經存了的照取消處理，標成過去（字不改、不刪），留底
    const taken = tookBack(joked, existingLongTerm, new Date().toISOString());
    if (items.length === 0 && revised.edits.length === 0 && retried.length === 0 && taken.length === 0) {
        settleRetries();
        settleChangedMessages(characterId, [...revisions.nothing, ...revised.done], revised.retry);
        await settleBox();
        // 模型判斷這段沒有值得記的：算整理過了，推進水位，不要每傳一則就重跑整批
        return { success: true, saved: [], merged: 0, latest, ...(unread ? { unread } : {}) };
    }

    // Determine sourceApp: use the most common source among summarized entries
    const sourceCounts = new Map<string, number>();
    for (const e of chunk) {
        sourceCounts.set(e.sourceApp, (sourceCounts.get(e.sourceApp) || 0) + 1);
    }
    let dominantSource = "chat";
    let maxCount = 0;
    for (const [src, count] of sourceCounts) {
        if (count > maxCount) { dominantSource = src; maxCount = count; }
    }
    const sourceSessionIds = Array.from(new Set(
        chunk
            .map(entry => entry.sessionId)
            .filter((sessionId): sessionId is string => Boolean(sessionId)),
    ));

    // 群聊話題去重只看這批的時間範圍，而且這批要真的有群聊素材（群聊或群聊線下）
    const topicBatch = {
        earliest,
        latest,
        groupSessionIds: Array.from(new Set(chunk
            .map(entry => entry.groupSessionId)
            .filter((id): id is string => Boolean(id)))),
    };
    // 先算好每條的向量，全部準備完才寫入，避免寫到一半。
    const now = new Date().toISOString();
    let corrections = 0;
    const batchId = `mem_batch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const toSave: MemoryEntry[] = [];
    // 併進或糾正的舊記憶：touched 是照讀出來那份算的（同一批內接著用），touches 是同一串改法，
    // 真正寫入時套在資料庫最新那份上（等模型的時候她可能改過或刪了）
    const touched = new Map<string, MemoryEntry>();
    const touches = new Map<string, Array<(base: MemoryEntry) => MemoryEntry>>();
    const touch = (base: MemoryEntry, change: (base: MemoryEntry) => MemoryEntry) => {
        touched.set(base.id, change(base));
        touches.set(base.id, [...(touches.get(base.id) ?? []), change]);
    };
    /** 原本要糾正，但那條剛被她手動改過：不動她寫的，新的事實另外存一條 */
    const uncorrected: number[] = [];
    const textMerges: TextMergeRecord[] = [];
    /** 併之前把兩邊原樣留底，記憶庫可以分開；一字不差的沒有東西會不見，不留 */
    const keepMerged = (target: MemoryEntry, mergedTarget: MemoryEntry, item: SummaryItem, index: number, added = "", rewritten?: string) => {
        if (normalizeForDedup(target.content) === normalizeForDedup(item.content)) return;
        const alone = buildNew(index, item, undefined).metadata ?? {};
        textMerges.push(buildTextMergeRecord({
            target,
            mergedTarget,
            item,
            timeSpan: String(alone.timeSpan ?? `${earliest} ~ ${latest}`),
            extra: Object.fromEntries(["eventAt", "talked", "pinnedUntil", "sourceSessionIds", "sourceMessageIds", "batchId", "proof", "said", "saidAs", "fiction"].filter(key => alone[key] !== undefined).map(key => [key, alone[key]])),
            sourceApp: dominantSource as MemoryEntry["sourceApp"],
            added,
            rewritten,
            now: Date.parse(now),
        }));
        return textMerges[textMerges.length - 1].id;
    };
    // 這批第幾條最後落在哪條記憶（新存的或併進的舊記憶）：給「跟前面第幾條同一件事」用
    const batchIds = new Map<number, string>();
    const proofOf = (index: number) => { const result = proofs[index]; return result?.ok ? result.proof ?? [] : []; };
    const repeatNames = { user: context.userName, she: context.she, character: characterName };
    const dayOf = (item: SummaryItem) => zonedDateKey(resolveItemDate(item.date, earliest, latest, context.timeZone)?.eventAt ?? latest, context.timeZone);
    const isFictionItem = (index: number) => onlyFromStory(items[index].content, Array.from(new Set([...sourceMessagesOf(items[index].content, chunk), ...proofOf(index).map(ref => ref.id)])), chunk);
    // 他又提起以前的事：只標同一件事、或什麼都沒標的，也當成標了「記過了」；真的有後續、又發生一次的不算
    items.forEach((item, index) => {
        if (item.correct || item.repeatOf || item.repeatOfNew || !isRetelling(item.content)) return;
        const found = item.sameEvent ? Number(item.sameEvent.replace(/^M/i, "")) - 1 : findRetold(item.content, related.map(entry => entry.content), repeatNames);
        if (related[found]) items[index] = { ...item, repeatOf: `M${found + 1}` };
    });
    /** 模型標了「已經記過」而且對得上的：回併完的整段字，和接在後面的那段（沒有新的事實就是原字、空的）；對不上回 null，照原本存 */
    const detailsFor = (index: number, base: MemoryEntry): { content: string; added: string } | null => {
        const item = items[index], day = dayOf(item), fiction = story ? story.has(index) : isFictionItem(index);
        if (base.type !== "long_term" || base.characterId !== characterId || isBox(base) || base.metadata?.past || Boolean(base.metadata?.fiction) !== fiction) return null;
        if (base.metadata?.room === "hopes" && !["active", "anchor"].includes(hopeStateOf(base))) return null;
        // 還沒到的事隔幾天再提是同一件；已經做過的事隔幾天又做一次不是
        const upcoming = Boolean(item.pinDays) || item.room === "hopes" || item.category === "promise";
        const baseDay = memoryEventDateKey(base, context.timeZone);
        // 在回想：字看得出來，或日期寫的就是原本那天（比這批聊天早）
        const retold = isRetelling(item.content) || (item.date === baseDay && baseDay < zonedDateKey(earliest, context.timeZone))
            // 模型比過、寫了有沒有新事實，內容又沒有剛發生的事
            || (item.newFact === undefined ? looksBack(item.content, base.content, repeatNames) : !happenedNow(item.content));
        if (!upcoming && !retold && isAnotherTime(item, day, base, context.timeZone)) return null;
        if (repeatClash({ content: item.content, day: retold ? baseDay : day, entities: item.entities }, { content: base.content, day: baseDay, entities: Array.isArray(base.metadata?.entities) ? base.metadata.entities as string[] : [] }, repeatNames, retold)) return null;
        const same = { content: base.content, added: "" };
        const fact = (item.newFact === undefined ? null : usableFact(item.newFact, item.content, base.content, repeatNames)) ?? sureDetails(item.content, base.content, repeatNames, retold);
        if (!fact) return same;
        // 她親手寫的不改字：有新的事實就另外存
        if (isUserMemory(base)) return null;
        const added = `\n補充：${fact}`;
        if (additionsIn(base.content) < MAX_ADDITIONS && base.content.length + added.length <= MEMORY_ITEM_MAX_CHARS) return { content: base.content + added, added };
        // 補過兩次了：不再往下接。重寫的那份核對得過才換；過不了就只算又提到，這次說的在留底裡，分得出來
        const known = [...(item.entities ?? []), ...(Array.isArray(base.metadata?.entities) ? base.metadata.entities as string[] : [])];
        return item.rewrite && rewriteHolds(item.rewrite, base.content, fact, known, repeatNames) ? { content: item.rewrite, added: "" } : same;
    };
    const markedOld = (item: SummaryItem) => item.repeatOf ? related[Number(item.repeatOf.slice(1)) - 1] : undefined;
    let story: Set<number> | undefined;
    // 要併進去的，先算好併完的字，向量才能跟其他的一起算，不多打一次
    const drafts = new Map<string, MemoryEntry>(), draftOf = new Map<number, string>(), textFor = new Map<number, string>();
    items.forEach((item, index) => {
        if (dropped.has(index) || item.correct) return;
        const key = item.repeatOfNew ? draftOf.get(item.repeatOfNew - 1) : markedOld(item)?.id;
        const base = key ? drafts.get(key) ?? markedOld(item) : undefined;
        const joined = base ? detailsFor(index, base) : null;
        if (!base || !joined) {
            draftOf.set(index, `new_${index}`);
            drafts.set(`new_${index}`, { id: `new_${index}`, characterId, sourceApp: "chat", type: "long_term", content: item.content, category: item.category, importance: item.importance, createdAt: now, updatedAt: now, metadata: { eventAt: resolveItemDate(item.date, earliest, latest, context.timeZone)?.eventAt ?? latest, entities: item.entities, ...(isFictionItem(index) ? { fiction: true } : {}) } });
            return;
        }
        draftOf.set(index, key!);
        drafts.set(key!, { ...base, content: joined.content });
        textFor.set(index, joined.content);
    });
    // 新記憶的向量一次整批算好放進快取，下面逐條取時直接命中；同一批有空位就順便補沒有向量的舊記憶，不多打一次
    const spareJobs = canEmbed ? spareVectorJobs(everything.filter(entry => entry.id !== (boxStory && ride?.box.id)), embeddingApiConfig!) : [];
    const spareVectors = canEmbed ? await prefetchEmbeddings([...items.flatMap((item, index) => item.correct ? [] : [textFor.get(index) ?? item.content]), ...revised.edits.flatMap(edit => edit.content ? [edit.content] : [])], embeddingApiConfig!,
        { spare: [...(boxStory ? [boxStory] : []), ...spareJobs.map(job => job.text)] }) : new Map<string, number[]>();
    // 核對到的那幾則一定算來源，收回或改過時才跟得到
    const sources = items.map((item, index) => Array.from(new Set([...sourceMessagesOf(item.content, chunk), ...proofOf(index).map(ref => ref.id)])));
    // 只有故事當根據的：寫明是故事，不拿去糾正、也不併進現實的記憶
    story = new Set(items.flatMap((item, index) => onlyFromStory(item.content, sources[index], chunk) ? [index] : []));
    const inStory = story;
    for (const index of inStory) items[index] = { ...items[index], content: asStory(items[index].content), correct: undefined };
    // 每條照自己對得上的紀錄歸來源；對不上的才照整批最多的那個
    const sourceOf = (index: number) => {
        const counts = new Map<string, number>();
        for (const entry of chunk) if (sources[index].includes(entry.id)) counts.set(entry.sourceApp, (counts.get(entry.sourceApp) ?? 0) + 1);
        return ([...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? dominantSource) as MemoryEntry["sourceApp"];
    };
    // 怎麼知道的：模型標的照出處再核一次，併進舊記憶時也用核過的
    items.forEach((item, index) => { items[index] = { ...item, howKnown: settleHowKnown({ said: saidAsOf(item, proofOf(index).map(ref => ref.id)) === "joke" ? "joke" : item.howKnown, content: item.content, story: inStory.has(index), proof: proofOf(index), sources: sources[index], events: chunk, names: [context.userName, "對方", context.she] }) }; });
    /** 這條是哪幾則聊到的：對得上的那幾則；對不上就這批最後一則。只看聊天，別的 App 的事不算聊到 */
    const talkTimes = (index: number): string[] => {
        const talk = chunk.filter(entry => entry.sourceApp === "chat" && entry.sourceDetail !== "system");
        const own = talk.filter(entry => sources[index].includes(entry.id));
        return (own.length ? own : talk.slice(-1)).map(entry => entry.timestamp);
    };
    const joinInto = (base: MemoryEntry, item: SummaryItem, index: number) => {
        const merged = withSources(mergeDuplicateInto(withTalk(base, talkTimes(index), context.timeZone), item, Date.parse(now), pinFromOf(item)), sources[index]);
        // 同一段聊天再整理一次：不是又提到，印證次數不加
        const known = new Set(sourceIds(base));
        if (!sources[index].length || !sources[index].every(id => known.has(id))) return merged;
        const { confirmed: _confirmed, confirmedAt: _confirmedAt, ...metadata } = merged.metadata ?? {};
        return { ...merged, metadata: { ...metadata, ...Object.fromEntries(["confirmed", "confirmedAt"].filter(key => base.metadata?.[key] !== undefined).map(key => [key, base.metadata![key]])) } };
    };
    const buildNew = (index: number, item: SummaryItem, embedding: number[] | undefined): MemoryEntry => {
        const itemDate = resolveItemDate(item.date, earliest, latest, context.timeZone);
        // 模型沒寫日期（或寫的離這批太遠）：當成這批最後發生的，補整理很久以前的聊天才不會變成今天的事
        const eventAt = itemDate?.eventAt ?? latest;
        const pinnedUntil = item.pinDays ? Date.parse(eventAt) + item.pinDays * 86_400_000 : 0;
        const newId = `mem_lt_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 8)}`;
        const talked = withTalk({ metadata: { origin: "new" } } as unknown as MemoryEntry, talkTimes(index), context.timeZone).metadata?.talked;
        return {
            id: newId,
            characterId,
            sourceApp: sourceOf(index),
            type: "long_term",
            content: item.content,
            embedding,
            importance: item.importance,
            ...(item.category ? { category: item.category } : {}),
            ...(item.tags.length ? { tags: item.tags } : {}),
            createdAt: now,
            updatedAt: now,
            metadata: {
                // 新版打分（1～5 正確換算）：重新評分舊記憶時不會再算到這條
                scoreV: 2,
                ...(inStory.has(index) ? { fiction: true } : {}),
                summarizedEvents: chunk.length,
                timeSpan: itemDate?.timeSpan ?? `${earliest} ~ ${latest}`,
                eventAt,
                ...(item.entities?.length ? { entities: item.entities } : {}),
                ...(sources[index].length ? { sourceMessageIds: sources[index] } : {}),
                ...(item.howKnown ? { howKnown: item.howKnown } : {}),
                ...(talked ? { talked } : {}),
                ...(proofOf(index).length ? { proof: proofOf(index) } : {}),
                ...(() => { const said = saidAround(proofOf(index).length ? proofOf(index).map(ref => ref.id) : sources[index], chunk, me, joked); return said.length ? { said } : {}; })(),
                ...(saidAsOf(item, proofOf(index).map(ref => ref.id)) ? { saidAs: saidAsOf(item, proofOf(index).map(ref => ref.id)) } : {}),
                sourceSessionIds,
                batchId,
                ...(item.room ? { room: item.room } : {}),
                ...(item.mood ? { mood: item.mood } : {}),
                ...(item.room === "unresolved" ? { unresolvedState: "open" } : {}),
                ...(item.room === "hopes" ? { hopeState: "active" } : {}),
                // 便利貼從事情發生那時算起；早就過期的不貼
                ...(pinnedUntil > Date.parse(now) ? { pinnedUntil: new Date(pinnedUntil).toISOString() } : {}),
                ...sameEventMeta(item, related, batchIds),
            },
        };
    };
    const pinFromOf = (item: SummaryItem) => Date.parse(resolveItemDate(item.date, earliest, latest, context.timeZone)?.eventAt ?? latest);
    const reread = new Set<string>();
    const staleAt = () => { const stale = altered(); return { stale, gone: new Set([...removedSources(), ...stale.map(item => item.id)]) }; };
    const outdated = (from: readonly string[], { stale, gone }: ReturnType<typeof staleAt>) => {
        if (from.length === 0 || !from.every(id => gone.has(id))) return false;
        for (const item of stale) if (item.after !== null && from.includes(item.id)) reread.add(item.id);
        return true;
    };
    /** 她自己說的那幾則全收回或改掉了：剩下的來源是他問的那句，撐不起她的事 */
    const answerGone = (refs: readonly { id: string }[], gone: ReadonlySet<string>) => {
        const hers = refs.filter(ref => chunk.some(entry => entry.id === ref.id && entry.byUser));
        return hers.length > 0 && hers.every(ref => gone.has(ref.id));
    };
    const rereadAnswers = (refs: readonly { id: string }[], { stale }: ReturnType<typeof staleAt>) => {
        for (const change of stale) if (change.after !== null && refs.some(ref => ref.id === change.id)) reread.add(change.id);
    };
    const meanwhile = staleAt();
    const skippedNow = new Set(items.flatMap((_, index) => outdated(sources[index], meanwhile) ? [index] : []));
    // 還有別的來源的：只拿掉講到收回或舊說法的那幾句，剩下的下次整理再照新的改
    items.forEach((item, index) => {
        if (skippedNow.has(index)) return;
        let content = item.content;
        for (const change of meanwhile.stale) if (sources[index].includes(change.id) && content) content = dropClauses(content, change.before);
        if (content === item.content) {
            // 「好」這種短答在記憶裡找不到是哪幾句：跟沒附出處一樣，只留他自己的事
            if (!answerGone(proofOf(index), meanwhile.gone)) return;
            rereadAnswers(proofOf(index), meanwhile);
            const own = ownPart(item, proofContext);
            if (own) { items[index] = { ...item, content: own, correct: undefined }; proofs[index] = { ok: true }; }
            else skippedNow.add(index);
            return;
        }
        if (content) items[index] = { ...item, content, correct: undefined };
        else { skippedNow.add(index); for (const change of meanwhile.stale) if (change.after !== null && sources[index].includes(change.id)) reread.add(change.id); }
    });
    /** 要糾正的那條：等模型的時候被刪掉的，新的事實改成另外存 */
    const correcting = new Map<number, string>();
    const endable = (index: number, item: SummaryItem) => !inStory.has(index) && item.saidAs !== "joke" && item.howKnown !== "guess" && item.howKnown !== "joke";
    const people = [context.userName, characterName, ...(calls.others ?? [])];
    const ends = (entry: MemoryEntry, index: number) => !isUserMemory(entry) && !entry.metadata?.fiction && isWaiting(entry, Date.now())
        ? closing(currentContent(entry), memoryEventDateKey(entry, context.timeZone), { text: items[index].content, day: dayOf(items[index]), names: people, marked: true }) : null;
    /** 這條寫明舊的那件事做完了：換成做完之後的整條 */
    const closeWith = (index: number, item: SummaryItem): { target: MemoryEntry; text: string } | null => {
        const target = pointed[index] && endable(index, item) ? related[Number(pointed[index]!.replace(/^M/i, "")) - 1] : undefined;
        const ended = target && !touched.has(target.id) ? ends(target, index) : null;
        return target && ended ? { target, text: ended.text } : null;
    };
    const correctedRecords: ReturnType<typeof buildCorrectedRecord>[] = [];
    /** 併進已經存著的那條：留底的編號，最後沒併成就拿掉 */
    const repeatRecords = new Map<number, string>();
    const reached = new Set<string>();
    for (const [index, item] of items.entries()) {
        if (dropped.has(index)) continue;
        // 完全來自剛被刪掉、收回或改掉的那幾則：不存，也不拿去糾正或補到舊記憶（編號照留，別條會用到）
        if (skippedNow.has(index)) continue;
        // 糾正舊記憶：整條換成正確的，原本的說法記在 correctedFrom、另外留底可以改回去；手動記憶不改，一批最多 2 條
        const closed = closeWith(index, item);
        const target = closed?.target ?? (item.correct && item.saidAs !== "joke" ? related[Number(item.correct.replace(/^M/i, "")) - 1] : undefined);
        // 講的不是同一件事、看不準：代號可能指錯了，兩條都留。是同一件事的，舊的裡沒被新的取代的小句留著
        // 她自己認真講出新的那件事才換：在問、在鬧、在假設、看不準的，舊的不動
        const refs = proofOf(index).length ? proofOf(index).map(ref => ref.id) : sources[index], own = chunk.filter(entry => refs.length ? refs.includes(entry.id) : entry.byUser);
        const words = () => firmWords(currentContent(touched.get(target!.id) ?? target!), item.content, saidAround(own.map(entry => entry.id), own, me, joked).filter(line => line.by === "user" && !line.joke).map(line => withCalls(line.text, "her", calls)), him);
        const firm = target && !closed ? words() : [];
        const fixed = closed ? closed.text : target && firm.length && (corrections < MAX_CORRECTIONS_PER_BATCH || (isWaiting(target, Date.now()) && /取消|作罷|不[去約辦]了/.test(item.content))) && !isUserMemory(target)
            ? correctedText(currentContent(touched.get(target.id) ?? target), item.content, firm, [context.userName, characterName, context.she], him) : null;
        if (target && fixed) {
            const base = touched.get(target.id) ?? target;
            const content = fixed;
            // 拿不到新的就不留舊句的向量，不然會照錯的那句被想起來；沒向量也能靠關鍵字
            let embedding: number[] | undefined;
            if (canEmbed) {
                try { embedding = (await generateEmbedding(content, embeddingApiConfig!)) ?? undefined; } catch { /* 靠關鍵字 */ }
            }
            const baseContent = base.content;
            correctedRecords.push(buildCorrectedRecord(base, content, now, index));
            correcting.set(index, target.id);
            touch(base, current => {
                reached.add(current.id);
                // 等模型的時候她改過字：不蓋掉她的，新的另外存
                if (isUserMemory(current) || (current.content !== baseContent && !touched.has(current.id))) {
                    uncorrected.push(index);
                    return current;
                }
                const ended = closed ? closedMeta(current, now, resolveItemDate(item.date, earliest, latest, context.timeZone) ?? { eventAt: latest }) : undefined;
                return withSources({
                    ...current,
                    ...(ended?.category ? { category: ended.category } : {}),
                    content,
                    embedding,
                    updatedAt: now,
                    metadata: {
                        ...(ended?.metadata ?? current.metadata ?? {}),
                        ...(mergeHowKnown(current.metadata?.howKnown, isHowKnown(item.howKnown) ? item.howKnown : undefined) ? { howKnown: mergeHowKnown(current.metadata?.howKnown, isHowKnown(item.howKnown) ? item.howKnown : undefined) } : {}),
                        correctedFrom: currentContent(current),
                        contentEditedAt: now,
                        said: saidAround(proofOf(index).map(ref => ref.id), chunk, me, joked),
                        ...(proofOf(index).length ? { proof: proofOf(index) } : {}),
                        // 改之前標的「這是以前的說法」說的是舊的那句；因為取消才拿下來的便利貼也放回去
                        ...(current.metadata?.past ? { past: undefined, ...((current.metadata.past as PastMark).unpinned ? { pinDone: undefined } : {}) } : {}),
                        // 搬來的記憶被聊天糾正過：整批移除搬家時保留
                        ...(current.metadata?.origin === "import" ? { confirmedOutsideImport: now } : {}),
                        corrections: [...(Array.isArray(current.metadata?.corrections) ? current.metadata.corrections as unknown[] : []), { at: now, saidAt: own.map(entry => entry.timestamp).sort().at(-1), text: content, was: currentContent(current), day: zonedDateKey(latest, context.timeZone) || now.slice(0, 10) }],
                    },
                }, sources[index]);
            });
            if (closed) batchIds.set(index, target.id); else corrections++;
            continue;
        }
        // 已經記過的同一件事：新的細節補進那條，不另外存；對不上的往下照原本存
        const markedId = item.correct ? undefined : item.repeatOfNew ? batchIds.get(item.repeatOfNew - 1) : markedOld(item)?.id;
        const fresh = toSave.findIndex(entry => entry.id === markedId);
        const old = markedId ? toSave[fresh] ?? touched.get(markedId) ?? existingLongTerm.find(entry => entry.id === markedId) : undefined;
        const joined = old ? detailsFor(index, old) : null;
        if (old && joined) {
            const { content, added } = joined, edited = content !== old.content;
            // 跟先算好的不一樣（等的時候有收回）就沿用舊向量，不為它多打一次
            let vector = old.embedding;
            if (canEmbed && edited && textFor.get(index) === content) try { vector = (await generateEmbedding(content, embeddingApiConfig!)) ?? vector; } catch { /* 沿用舊向量 */ }
            const change = (current: MemoryEntry): MemoryEntry => {
                const merged = joinInto(current, item, index);
                return edited ? { ...merged, content, ...(vector ? { embedding: vector } : {}), metadata: { ...merged.metadata, contentEditedAt: now } } : merged;
            };
            const recordId = keepMerged(old, change(old), item, index, added, edited && !added ? content : undefined);
            batchIds.set(index, old.id);
            if (fresh >= 0) {
                // 同一批自己重複寫的不算多一次印證
                const { confirmed: _confirmed, confirmedAt: _confirmedAt, contentEditedAt: _editedAt, ...metadata } = change(old).metadata ?? {};
                toSave[fresh] = { ...change(old), metadata };
                continue;
            }
            correcting.set(index, old.id);
            if (recordId) repeatRecords.set(index, recordId);
            touch(old, current => {
                reached.add(current.id);
                // 等模型的時候她改過那條：不動她的，這條另外存
                if (current.content !== old.content) { uncorrected.push(index); return current; }
                return change(current);
            });
            continue;
        }
        // 不能糾正的（手動記憶、超過兩條、代號對不上）照一般新記憶另存；不跟原本要糾正的那條比重複，免得又併回舊的說法
        // 同樣的經歷隔 3 天以上又發生：不是同一次，另存
        const itemDay = zonedDateKey(resolveItemDate(item.date, earliest, latest, context.timeZone)?.eventAt ?? latest, context.timeZone);
        const again = (entry: MemoryEntry) => isAnotherTime(item, itemDay, entry, context.timeZone);
        const pool = existingLongTerm.filter(entry => entry.id !== target?.id && !again(entry) && (!inStory.has(index) || entry.metadata?.fiction === true));
        let embedding: number[] | undefined;
        if (canEmbed) {
            try {
                embedding = (await generateEmbedding(item.content, embeddingApiConfig!)) ?? undefined;
            } catch { /* ignore */ }
        }
        // 和既有記憶重複：不新增，把重要度、標籤、便利貼天數、房間、心情補到舊的那條（見 mergeDuplicateInto）。
        const dupExisting = findDuplicate({ content: item.content, embedding }, pool, selfNames);
        if (dupExisting >= 0) {
            const base = touched.get(pool[dupExisting].id) ?? pool[dupExisting];
            keepMerged(base, mergeDuplicateInto(base, item, Date.parse(now), pinFromOf(item)), item, index);
            touch(base, current => joinInto(current, item, index));
            batchIds.set(index, base.id);
            continue;
        }
        // 同一段聊天再整理一次：來源都是那幾則、講的也是那件事，換了說法也不多一條
        const undated = item.content.replace(/（\d[^）]*）/g, "");
        const retoldAt = sources[index].length ? pool.findIndex(entry => { const known = new Set(sourceIds(entry)); return sources[index].every(id => known.has(id)) && Math.min(coverage(undated, entry.content), coverage(entry.content, undated)) >= 0.6 && !repeatClash({ content: item.content, day: itemDay, entities: item.entities }, { content: entry.content, day: itemDay }, repeatNames); }) : -1;
        if (retoldAt >= 0) {
            const base = touched.get(pool[retoldAt].id) ?? pool[retoldAt];
            keepMerged(base, mergeDuplicateInto(base, item, Date.parse(now), pinFromOf(item)), item, index);
            touch(base, current => joinInto(current, item, index));
            batchIds.set(index, base.id);
            continue;
        }
        // 跟已經收進來的群聊話題是同一件事（成員自己又整理了一次同一段群聊）：補到那條，不另存
        const topicDup = findTopicOverlap(item.content, pool, topicBatch);
        if (topicDup >= 0) {
            const base = touched.get(pool[topicDup].id) ?? pool[topicDup];
            keepMerged(base, mergeDuplicateInto(base, item, Date.parse(now), pinFromOf(item)), item, index);
            touch(base, current => joinInto(current, item, index));
            batchIds.set(index, base.id);
            continue;
        }
        // 兩邊有一邊沒有向量：再比一次「幾乎一樣」的文字（很保守，見 memory-text-dedupe），併之前把原樣備份起來可以分開
        const textOnly = embedding ? pool.filter(entry => !entry.embedding?.length) : pool;
        if (textOnly.length) {
            const near = findTextNearDuplicate(item.content, textOnly, Date.parse(latest), selfNames);
            if (near >= 0) {
                const base = touched.get(textOnly[near].id) ?? textOnly[near];
                keepMerged(base, mergeDuplicateInto(base, item, Date.parse(now), pinFromOf(item)), item, index);
                touch(base, current => joinInto(current, item, index));
                batchIds.set(index, base.id);
                continue;
            }
        }
        const dupInBatch = toSave.findIndex(entry => !again(entry) && (findDuplicate({ content: item.content, embedding }, [entry], selfNames) >= 0
            || ((!embedding || !entry.embedding?.length) && Boolean(entry.metadata?.fiction) === inStory.has(index) && findTextNearDuplicate(item.content, [entry], Date.parse(latest), selfNames) >= 0)));
        if (dupInBatch >= 0) {
            // 同一批重複寫的：便利貼天數、重要度、標籤補到前面那條，不算多一次印證
            const first = toSave[dupInBatch];
            const merged = mergeDuplicateInto(first, item, Date.parse(now), pinFromOf(item));
            const metadata = { ...merged.metadata };
            delete metadata.confirmed;
            delete metadata.confirmedAt;
            toSave[dupInBatch] = withSources({ ...merged, metadata }, sources[index]);
            keepMerged(first, toSave[dupInBatch], item, index);
            batchIds.set(index, first.id);
            continue;
        }
        const entry = buildNew(index, item, embedding);
        batchIds.set(index, entry.id);
        toSave.push(entry);
    }
    // 等的這段時間角色或聊天被刪了：他不在就都不存；只剩幾則不見的，只丟掉完全來自那幾則的
    if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
    if (sourcesBefore.size > 0 && removedSources().size === chunk.length) return { success: false, error: SOURCES_GONE_MESSAGE };
    const latestState = staleAt();
    for (let i = toSave.length - 1; i >= 0; i -= 1) {
        const refs = Array.isArray(toSave[i].metadata?.proof) ? toSave[i].metadata!.proof as Array<{ id: string }> : [];
        // 算向量的時候才收回答覆的
        const answerJustGone = answerGone(refs, latestState.gone) && !answerGone(refs, meanwhile.gone);
        if (answerJustGone) rereadAnswers(refs, latestState);
        if (outdated(sourceIds(toSave[i]), latestState) || answerJustGone) toSave.splice(i, 1);
    }
    // 做完的那件事還有別條舊記憶也在等（或模型沒指明）：對得上的一起結案，字不改、不刪，只是不再當成還沒做的事帶出去
    for (const [index, id] of batchIds) {
        if (!endable(index, items[index]) || !(toSave.some(entry => entry.id === id) || touched.has(id))) continue;
        for (const { id: old, change } of endedBy({ id, text: items[index].content, day: dayOf(items[index]) }, existingLongTerm.filter(entry => !touched.has(entry.id)), people, entry => memoryEventDateKey(entry, context.timeZone), now)) touch(existingLongTerm.find(entry => entry.id === old)!, change);
    }
    // 重試過了的：上次先存了半句的換成完整的（原本的留底），不然另存；已經有一樣的就不多一條
    const swaps: Array<{ half: MemoryEntry; entry: MemoryEntry }> = [];
    /** 重試要存的那條 → 是哪一條重試、靠哪幾則 */
    const retrySaves = new Map<string, { id: string; codes: string[] }>();
    const halves = retried.some(({ old }) => old.half) ? new Map((await loadMemoryEntries(characterId, { strict: true })).map(entry => [entry.id, entry])) : new Map<string, MemoryEntry>();
    for (const { old, entry, codes } of retried) {
        const kept = old.half ? halves.get(old.half) : undefined;
        const half = kept && !kept.metadata?.contentEditedAt && !isUserMemory(kept) && !touched.has(kept.id) && kept.content === (everything.find(item => item.id === kept.id)?.content ?? kept.content) ? kept : undefined;
        // 先存的那半句她刪掉、改過了：不換也不另存，免得刪掉的又回來
        if ((old.half && !half) || outdatedRetry(codes)) { skippedRetries.add(old.id); continue; }
        if (!half && (findDuplicate({ content: entry.content }, [...existingLongTerm, ...toSave], selfNames) >= 0 || findTextNearDuplicate(entry.content, [...existingLongTerm, ...toSave], Date.parse(latest), selfNames) >= 0)) continue;
        let embedding: number[] | undefined;
        if (canEmbed) try { embedding = (await generateEmbedding(entry.content, embeddingApiConfig!)) ?? undefined; } catch { /* 沒向量也能靠關鍵字 */ }
        const id = half?.id ?? `mem_lt_${Date.now()}_r${toSave.length}_${Math.random().toString(36).slice(2, 8)}`;
        retrySaves.set(id, { id: old.id, codes });
        if (half) swaps.push({ half, entry: { ...entry, embedding } });
        else toSave.push({ ...entry, id, embedding, createdAt: now, updatedAt: now });
    }
    // 寫入失敗時不推進水位線、不重置計數：下次觸發會重新總結這批（重複的會被合併，不會變兩份）。
    try {
        // 文字合併的備份先寫好才寫記憶；備份寫不進去就整批下次重試，不會併了卻沒有備份
        await saveTextMergeRecords(characterId, textMerges);
        const before = new Map(revisions.targets.map(entry => [entry.id, entry]));
        const swapRecords = swaps.map(({ half, entry }, i) => buildCorrectedRecord(half, entry.content, now, 100 + i));
        await saveReviseRecords(characterId, [...revised.edits.map((edit, i) => ({ ...buildReviseRecord(before.get(edit.id)!, edit, now, i), ...(edit.changes.some(change => change.after === null) ? { coreMarked: true } : {}) })), ...correctedRecords, ...swapRecords, ...taken.map(({ entry, content }, i) => buildCorrectedRecord(entry, content, now, 200 + i))]);
        // 改過的訊息跟她口頭更正一樣記下舊的說法，核心、常駐認知才不會照舊的講；收回的不記（那句不能再留著）
        const editedFix = (current: MemoryEntry, edit: (typeof revised.edits)[number]) => {
            if (edit.content === null || edit.changes.some(change => change.after === null) || currentContent(current) === edit.content) return {};
            const was = Array.isArray(current.metadata?.corrections) ? current.metadata.corrections as Array<{ at?: string; saidAt?: string }> : [];
            // 用那則訊息的時間，不早於上一次更正：這中間她另外說的更正照樣對得上
            const saidAt = [was.at(-1)?.saidAt ?? was.at(-1)?.at ?? "", ...edit.changes.map(change => change.createdAt)].sort().at(-1);
            return { corrections: [...was, { at: now, saidAt, text: edit.content, was: currentContent(current), day: now.slice(0, 10) }] };
        };
        const revisePatches = await Promise.all(revised.edits.map(async edit => {
            let embedding: number[] | undefined;
            if (canEmbed && edit.content) try { embedding = (await generateEmbedding(edit.content, embeddingApiConfig!)) ?? undefined; } catch { /* 沒向量也能靠關鍵字 */ }
            const gone = new Set(edit.changes.filter(change => change.after === null).map(change => change.id));
            return {
                id: edit.id,
                // 等模型的時候她自己改過的不動
                change: (current: MemoryEntry): MemoryEntry | null | "delete" => current.content !== before.get(edit.id)!.content || isUserMemory(current) ? null
                    : edit.content === null ? "delete" : {
                        ...current, content: edit.content, embedding, updatedAt: now,
                        metadata: { ...(current.metadata ?? {}), ...reworded(current.metadata, edit.changes), contentEditedAt: now, sourceMessageIds: sourceIds(current).filter(id => !gone.has(id)), ...editedFix(current, edit) },
                    },
            };
        }));
        // 向量都回來了、真的要寫之前再看一次：重試靠的那幾則這時候收回、改掉的不寫，也不算試過
        const late = new Set([...retrySaves].filter(([, retry]) => outdatedRetry(retry.codes)).map(([id, retry]) => { skippedRetries.add(retry.id); return id; }));
        if (late.size) {
            for (let i = toSave.length - 1; i >= 0; i -= 1) if (late.has(toSave[i].id)) toSave.splice(i, 1);
            for (let i = swaps.length - 1; i >= 0; i -= 1) if (late.has(swaps[i].half.id)) {
                swaps.splice(i, 1);
                await removeReviseRecord(characterId, swapRecords[i].id).catch(() => { /* 多一筆紀錄不影響記憶 */ });
            }
        }
        // 因為收回被改掉、拿掉的：整理範圍有包到那條的核心版本記一個記號，跟記憶一起存；存不進去就整批下次再來
        const takenBackFrom = retractedIn(characterId, revised.edits.map(edit => ({ entry: before.get(edit.id)!, changes: edit.changes })));
        const corePatches = takenBackFrom.length ? markPatches(await loadMemoryEntriesByType(characterId, "core", { strict: true }), takenBackFrom) : [];
        // 整批寫成同一筆交易：寫到一半關掉不會只存一半，下次重整理也就不會多一份
        const mark = progress ? { summaryFrom: progress.from, summaryThrough: latest, ...(progress.late.length ? { summaryLate: progress.late } : {}) } : null;
        const marked = (entry: MemoryEntry): MemoryEntry => mark ? { ...entry, metadata: { ...(entry.metadata ?? {}), ...mark } } : entry;
        uncorrected.length = 0; // 上面試算時記的不算，只看真正寫入時
        reached.clear();
        const extra: MemoryEntry[] = [];
        // 等模型的時候被刪掉的不會復活、被改過的保留她改的內容，只補上這次的印證或糾正
        // 記下的時間照真正存進去的這一刻：等向量的時候核心、消化可能已經讀到比較晚的，時間寫早了會被當成看過
        const savedAt = new Date().toISOString();
        toSave.forEach((entry, i) => { if (entry.createdAt === now) toSave[i] = { ...entry, createdAt: savedAt }; });
        const halfPatches = swaps.map(({ half, entry }) => ({
            id: half.id,
            change: (current: MemoryEntry): MemoryEntry | null => current.content !== half.content ? null : { ...current, content: entry.content, embedding: entry.embedding, importance: Math.max(current.importance, entry.importance), updatedAt: now, metadata: { ...(current.metadata ?? {}), ...entry.metadata, contentEditedAt: now } },
        }));
        const saved = await saveMemoryBatch(toSave.map(marked), [...revisePatches, ...corePatches, ...halfPatches, ...taken.map(({ entry, change }) => ({ id: entry.id, change })), ...[...touches].map(([id, changes]) => ({
            id,
            change: (current: MemoryEntry) => marked(changes.reduce((entry, change) => change(entry), current)),
        }))], () => {
            for (const [index, id] of correcting) if (!reached.has(id)) uncorrected.push(index);
            for (const index of new Set(uncorrected)) extra.push(marked(buildNew(index, items[index], undefined)));
            return extra;
        });
        if (!saved) throw new Error("記憶資料庫打不開");
        for (const index of new Set(uncorrected)) if (repeatRecords.has(index)) await removeTextMergeRecord(characterId, repeatRecords.get(index)!).catch(() => { /* 多一筆紀錄不影響記憶 */ });
        settleRetries();
        settleChangedMessages(characterId, [...revisions.nothing, ...revised.done], revised.retry);
        for (const entry of extra) {
            toSave.push(entry);
            if (!canEmbed) continue;
            try {
                const embedding = await generateEmbedding(entry.content, embeddingApiConfig!);
                if (embedding) await patchMemoryEntry(entry.id, current => ({ ...current, embedding }));
            } catch { /* 沒向量也能靠關鍵字 */ }
        }
    } catch (error) {
        console.warn("[MemorySummarizer] save failed, batch kept for retry:", error);
        return { success: false, error: `記憶寫入失敗，這批內容會在下次自動重試（${error instanceof Error ? error.message : String(error)}）` };
    }

    await settleBox(spareVectors.get(boxStory));
    try {
        for (const job of spareJobs) { const vector = spareVectors.get(job.text); if (vector) await writeVector(job, vector); }
    } catch (error) { console.warn("[MemorySummarizer] spare vectors skipped:", error); }

    // 她改口、取消了的：以前那幾條標成過去（字不改、不刪），新存的就是現況。不另外呼叫；標不上下次再標
    try {
        for (const [id, change] of markPastMemories(characterId, await loadMemoryEntries(characterId))) await patchMemoryEntry(id, change);
    } catch (error) { console.warn("[MemorySummarizer] past marks skipped:", error); }

    addUnproven(characterId, [...refused].filter(([index]) => !skippedNow.has(index)).map(([index, { reason, original }]): UnprovenMemory => {
        const { proof: _proof, said: _said, ...metadata } = buildNew(index, items[index], undefined).metadata ?? {};
        // 之後要照原話重試：記下最像的是哪幾則
        const near = chunk.filter(entry => entry.sourceApp === "chat").map(entry => ({ id: entry.id, score: Math.max(coverage(spoken(entry.content), original), coverage(original, spoken(entry.content))) })).filter(item => item.score >= 0.3).sort((a, b) => b.score - a.score).slice(0, 3).map(item => item.id);
        const from = Array.from(new Set([...sources[index], ...sourceMessagesOf(original, chunk), ...near]));
        if (from.length) metadata.sourceMessageIds = from;
        const half = toSave.find(entry => entry.id === batchIds.get(index))?.id;
        return { id: `unproven_${Date.now()}_${index}`, at: now, reason, ...(half ? { half } : {}), entry: { ...buildNew(index, { ...items[index], content: original }, undefined), metadata } };
    }));
    return { success: true, saved: toSave, merged: touched.size, latest, ...(unread ? { unread } : {}), ...(reread.size ? { reread: [...reread] } : {}) };
}

/** 整批來源在等模型時都被刪了：不存、不推進度、不記失敗 */
export const SOURCES_GONE_MESSAGE = "這段聊天剛被刪掉，這次整理的結果沒有存";

/** Per-character lock to prevent concurrent summarization. */
const summarizingSet = new Set<string>();

/**
 * 還沒整理的則數滿 summarizationEventInterval 就整理（跟記憶庫卡片同一個數字，見 memory-pending）。
 * API config is resolved from auxiliary binding (global, not per-character).
 */
export async function maybeRunSummarization(
    characterId: string,
    characterName: string
): Promise<void> {
    const config = loadMemoryConfig();
    if (!config.autoSummarizeEnabled || isCharacterGone(characterId) || isExamRunning()) return;

    if (summarizingSet.has(characterId)) return;
    // 上次真的失敗了：冷卻中先不自動重跑
    if (inBackoff(loadBackoff(SUMMARY_BACKOFF_KEY, characterId), Date.now())) return;
    if (!isSummaryDue(characterId, config.summarizationEventInterval)) return;

    await runSummarizationPipeline(characterId, characterName, { auto: true });
}

/** 這個角色現在是不是正在整理長期記憶（自動或手動） */
export function isSummarizing(characterId: string): boolean {
    return summarizingSet.has(characterId);
}

/**
 * Run the full summarization pipeline.
 * Reads events since last summarization, summarizes them, saves as long-term memory.
 * Does NOT delete short-term events — they are only trimmed by token budget elsewhere.
 * API config is resolved from auxiliary binding (global, not per-character).
 */
export async function runSummarizationPipeline(
    characterId: string,
    characterName: string,
    options?: {
        force?: boolean;
        /** 手動指定總結起點（覆蓋進度水位線）；force 為真時忽略 */
        sinceTimestamp?: string;
        /** 手動指定總結終點（含）：從聊天挑起訖時用；之後的事件留給下次整理 */
        untilTimestamp?: string;
        /** 再整理一次之前略過的那一小段（見 memory-stuck）；成功就從略過清單拿掉 */
        skippedId?: string;
        /** 自動觸發的（受一天的呼叫上限） */
        auto?: boolean;
    }
): Promise<{ success: boolean; error?: string }> {
    // 自動和手動同時整理同一個角色會整理出兩份：同一時間只跑一個
    if (summarizingSet.has(characterId)) {
        return { success: false, error: "正在整理這個角色的記憶，請稍後再試" };
    }
    summarizingSet.add(characterId);
    // 整理期間背景的房間整理先跳過這個角色，免得兩邊同時改同一條記憶
    markMemoryBusy(characterId);
    try {
        return await withTabLock("summary", characterId, () => runSummarizationPipelineInner(characterId, characterName, options),
            { success: false, error: "正在整理這個角色的記憶，請稍後再試" });
    } catch (error) {
        // 中途丟錯也算失敗：記下來，自動整理先冷卻
        recordBackoffFailure(SUMMARY_BACKOFF_KEY, characterId, Date.now(), error instanceof Error ? error.message : String(error));
        throw error;
    } finally {
        setSummarizingUntil(characterId, null);
        unmarkMemoryBusy(characterId);
        summarizingSet.delete(characterId);
    }
}

/**
 * 記憶存好了、進度還沒存到就被關掉（或進度寫不進去、另一個分頁剛整理完）：照記憶上記的起訖把進度接上，
 * 不然同一段會再整理一次、多出一份。只認從現在的進度開始的那批，一批接一批往後推。
 */
async function recoverProgress(characterId: string): Promise<void> {
    const next = new Map<string, { through: string; late: string[] }>();
    // 同一刻可能有兩種寫法（進度存成 Z，以前的紀錄是 +08:00）：照時刻對
    const moment = (at: string): string => { const ms = Date.parse(at); return Number.isNaN(ms) ? at : String(ms); };
    for (const entry of await loadMemoryEntries(characterId, { strict: true })) {
        const from = entry.metadata?.summaryFrom;
        const through = entry.metadata?.summaryThrough;
        if (typeof from !== "string" || typeof through !== "string" || compareTime(through, from) <= 0) continue;
        if (compareTime(through, next.get(moment(from))?.through ?? "") > 0) next.set(moment(from), { through, late: Array.isArray(entry.metadata?.summaryLate) ? entry.metadata.summaryLate.map(String) : [] });
    }
    for (;;) {
        const step = next.get(moment(getLastSummarizedTimestamp(characterId) ?? ""));
        if (!step) return;
        clearLateMessages(characterId, step.late);
        setLastSummarizedTimestamp(characterId, step.through);
    }
}

type Rider = { span: SkippedSpan; entries: NativeTimelineEntry[]; ids: ReadonlySet<string>; /** 放不下的那些；null＝這次全放得下 */ rest: Partial<SkippedSpan> | null };

/** 以前有幾條沒讀出來的那段，這批放得下多少就帶多少（從最早的開始）；太零碎就不帶 */
function pickRider(characterId: string, batch: readonly NativeTimelineEntry[], context: SummaryContext, config: ReturnType<typeof loadMemoryConfig>): Rider | null {
    const span = loadSkipped(characterId).find(canRideAgain);
    if (!span) return null;
    const inBatch = new Set(batch.map(entry => entry.id)), to = Date.parse(span.to);
    const all = filterTimelineByAllowedSources(loadNativeTimeline(characterId, {
        afterTimestamp: new Date(Date.parse(span.from) - 1).toISOString(), appId: "chat",
        ...(context.timeAware ? { promptTimestampOptions: { timeZone: context.timeZone } } : {}),
    }), config.shortTermAllowedSources).filter(entry => Date.parse(entry.timestamp) <= to && !inBatch.has(entry.id));
    // 那段聊天都刪掉了：沒有東西可以再讀
    if (!all.length) { removeSkipped(characterId, span.id); return null; }
    let room = SUMMARY_CHUNK_MAX_EVENTS - batch.length, chars = SUMMARY_CHUNK_MAX_CHARS - batch.reduce((sum, entry) => sum + entry.content.length, 0);
    const entries: NativeTimelineEntry[] = [];
    for (const entry of all) {
        chars -= entry.content.length;
        if (room-- <= 0 || chars < 0) break;
        entries.push(entry);
    }
    if (entries.length < Math.min(MIN_SUMMARY_EVENTS, all.length)) return null;
    const left = all.slice(entries.length);
    return { span, entries, ids: new Set(entries.map(entry => entry.id)), rest: left.length ? { from: left[0].timestamp, count: left.length } : null };
}

async function runSummarizationPipelineInner(
    characterId: string,
    characterName: string,
    options?: { force?: boolean; sinceTimestamp?: string; untilTimestamp?: string; skippedId?: string; auto?: boolean },
): Promise<{ success: boolean; error?: string }> {
    const config = loadMemoryConfig();

    // Resolve API from auxiliary binding
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) {
        noteBackoffReason(SUMMARY_BACKOFF_KEY, characterId, NO_API_MESSAGE);
        return { success: false, error: NO_API_MESSAGE };
    }

    // Read native app data (chat messages, moments) directly — no separate event log
    try {
        await recoverProgress(characterId);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        recordBackoffFailure(SUMMARY_BACKOFF_KEY, characterId, Date.now(), message);
        return { success: false, error: message };
    }
    const watermark = getLastSummarizedTimestamp(characterId);
    const afterTimestamp = options?.force
        ? undefined
        : options?.sinceTimestamp ?? (watermark ?? undefined);
    // 手動選的範圍若沒從進度接上（例如進度在 20 天前、只整理最近 7 天），
    // 推進進度會讓中間那段永遠沒人整理：這種範圍只整理、不動進度
    // 但中間那段其實已經沒有沒整理的（例如最近 7 天就涵蓋了全部），就照常推進
    const advanceWatermark = decideWatermarkAdvance(afterTimestamp, watermark, () => filterTimelineByAllowedSources(
        loadNativeTimeline(characterId, watermark ? { afterTimestamp: watermark } : undefined),
        config.shortTermAllowedSources,
    ));
    // 記憶來源開關同樣作用於長期總結：被關掉的來源不進總結素材。
    // 進度水位線取「過濾後」最後一條的時間，因此關掉的來源不會把水位線推過頭，
    // 但已被水位線越過的內容重新開啟後也不會回補——這一點在設定裡已註明。
    const context = buildSummaryContext(characterId);
    const known = changedMessages(characterId);
    // 事件時間照角色那邊的時區寫，模型才能把「昨天」換成角色那邊的那一天
    const until = options?.untilTimestamp ? Date.parse(options.untilTimestamp) : NaN;
    const allEntries = filterTimelineByAllowedSources(
        loadNativeTimeline(characterId, {
            ...(afterTimestamp ? { afterTimestamp } : {}),
            // 名字跟聊天、下面的「對方資料」用同一個身分，不然角色會以為是兩個人
            appId: "chat",
            includeLateMessages: !options?.sinceTimestamp,
            ...(context.timeAware ? { promptTimestampOptions: { timeZone: context.timeZone } } : {}),
        }),
        config.shortTermAllowedSources,
    ).filter(entry => !Number.isFinite(until) || Date.parse(entry.timestamp) <= until);
    // 有指定終點時，終點之後還有事件，自動整理的累積不歸零
    const resetCounter = advanceWatermark && !options?.untilTimestamp;

    if (options?.skippedId && allEntries.length === 0 && loadNativeTimeline(characterId, { ...(afterTimestamp ? { afterTimestamp } : {}), appId: "chat" })
        .every(entry => Number.isFinite(until) && Date.parse(entry.timestamp) > until)) {
        // 那一段的聊天都刪掉了：沒有東西可以再整理，從清單拿掉，後面的才輪得到
        removeSkipped(characterId, options.skippedId);
        return { success: false, error: "這一段聊天已經刪掉了，不用再整理" };
    }
    if (allEntries.length < (options?.skippedId ? 1 : 4)) {
        if (!options?.force && resetCounter) resetEventCounter(characterId);
        return { success: false, error: allEntries.length === 0 ? "沒有可總結的事件" : "事件不足 4 條" };
    }

    // 共讀紀錄跟著一起送：不算進則數、不另外分批，只搭最後一則不比它開始得早的那批；還沒有更晚的聊天就等下次
    let readingAfter = afterTimestamp;
    const readingFor = (chunk: NativeTimelineEntry[]) => filterTimelineByAllowedSources(loadReadingTogetherEntries(characterId, {
        limit: SUMMARY_READING_LIMIT, afterTimestamp: readingAfter, untilTimestamp: chunk[chunk.length - 1].timestamp, userName: context.userName, timeAware: context.timeAware,
        ...(context.timeAware ? { promptTimestampOptions: { timeZone: context.timeZone } } : {}),
    }), config.shortTermAllowedSources);
    setSummarizingUntil(characterId, allEntries[allEntries.length - 1].timestamp);
    // 按則數與字數分批（線下長篇一則上千字，只按則數切會整批讀不完）；最後一批太少且併得下就併進前一批
    let chunks: NativeTimelineEntry[][] = chunkSummaryEvents(allEntries);
    const toSave: MemoryEntry[] = [];
    let mergedCount = 0;
    let firstError: string | undefined;
    let advanced = false;
    const progressNow = () => getLastSummarizedTimestamp(characterId) ?? "";
    // 卡住的那批（見 memory-stuck）：同一個進度連續失敗過，照記下的級數切小批。只在會推進度的整理用；手動的不受一天的上限
    let stuck = advanceWatermark ? loadStuck(characterId, progressNow()) : null;
    let level = stuck?.level ?? 0;
    // 這次只要一批、還放得下：把以前有幾條沒讀出來的那段搭著再讀一次，不多打一次
    let rider = advanceWatermark && level === 0 && !options?.force && !options?.untilTimestamp && chunks.length === 1 ? pickRider(characterId, allEntries, context, config) : null;
    if (rider) chunks = [[...rider.entries, ...allEntries].sort((a, b) => compareTime(a.timestamp, b.timestamp))];
    const split = (list: NativeTimelineEntry[], at: number) => at === 0 ? [list] : chunkSummaryEvents(list, STUCK_LEVELS[at].events, STUCK_LEVELS[at].chars);
    // 這一級切出來的還剩幾批；切小的做完，後面的照原本的大小
    let small = 0;
    const cut = () => { const pieces = split(chunks[0], level); chunks = [...pieces, ...chunks.slice(1)]; small = pieces.length; };
    if (level > 0) cut();
    const run = async (chunk: NativeTimelineEntry[]): Promise<ChunkResult> => {
        if (level > 0 && options?.auto && rescueCallsLeft(characterId) <= 0) return { success: false, error: "這一段今天試過好幾次了，明天再試" };
        if (level > 0) countRescueCall(characterId);
        const late = lateMessageIds(characterId);
        // 同一時間的排在聊天前面，這批最後一則仍是聊天，進度不變
        const sent = [...readingFor(chunk), ...chunk].sort((a, b) => compareTime(a.timestamp, b.timestamp));
        return summarizeChunk(characterId, characterName, sent, apiConfig, config, context,
            advanceWatermark ? { from: progressNow(), late: chunk.map(entry => entry.id).filter(id => late.has(id)) } : undefined, changedMessages(characterId), known, { older: rider?.ids, boxes: level === 0 })
            .catch((error): ChunkResult => ({ success: false, error: error instanceof Error ? error.message : String(error) }));
    };
    const accept = (chunk: NativeTimelineEntry[], result: Extract<ChunkResult, { success: true }>) => {
        toSave.push(...result.saved);
        mergedCount += result.merged;
        const end = chunk[chunk.length - 1].timestamp;
        let own = chunk;
        if (rider) {
            // 讀完的拿掉，還剩的下次接著；這次又有讀不出來的，就不再自動試
            updateSkipped(characterId, rider.span.id, result.unread ? { retried: true } : rider.rest);
            own = chunk.filter(entry => !rider!.ids.has(entry.id));
            rider = null;
        }
        if (!readingAfter || compareTime(end, readingAfter) > 0) readingAfter = end;
        // 有幾條讀不出來：進度照走，這一段記進「略過的」，她可以再整理一次（重複的會併掉）
        if (result.unread) addSkipped(characterId, { from: own[0].timestamp, to: own[own.length - 1].timestamp, count: own.length, reason: `模型寫的有 ${result.unread} 條讀不出內容，其他的已經存好`, partly: true });
        clearLateMessages(characterId, chunk.map(entry => entry.id));
        // 等的時候改過字的，照新的再讀；跟這批最後一則同一時間、還沒輪到的，進度一推就會被當成整理過，也先記著
        const again = [...chunk.filter(entry => result.reread?.includes(entry.id)), ...(advanceWatermark ? chunks.slice(1).flat().filter(entry => compareTime(entry.timestamp, result.latest) === 0) : [])];
        for (const entry of again) noteLateMessage([characterId], { id: entry.id, createdAt: entry.timestamp });
        // 每批成功就推進水位線：中途失敗時，已整理的不會重做；只往後推，不倒退
        if (advanceWatermark) {
            setLastSummarizedTimestamp(characterId, laterTimestamp(getLastSummarizedTimestamp(characterId), result.latest));
            saveStuck(characterId, null);
            stuck = null;
        }
        advanced = true;
        chunks.shift();
        if (level > 0 && --small <= 0) level = 0;
    };
    while (chunks.length > 0) {
        const chunk = chunks[0];
        // 最小的一段試滿了、後面又還沒有新的聊天可以比對：自動的先不再花呼叫
        if (options?.auto && chunks.length < 2 && level === STUCK_LEVELS.length - 1 && (stuck?.fails ?? 0) >= STUCK_LEVELS[level].tries) {
            firstError = "最後一小段試過好幾次了，等有新的聊天再一起整理";
            break;
        }
        const result = await run(chunk);
        if (result.success) { accept(chunk, result); continue; }
        firstError = result.error;
        if (!advanceWatermark || !result.unusable) break;
        // 搭了舊片段才失敗的：不算這批的問題，舊片段不再自動試，這批下次自己整理
        if (rider) { updateSkipped(characterId, rider.span.id, { retried: true }); break; }
        const before = level;
        stuck = nextStuck(stuck, progressNow(), level);
        saveStuck(characterId, stuck);
        if (stuck.level > before) {
            // 這個大小試滿了：馬上切小，前面好的先整理掉
            level = stuck.level;
            cut();
            firstError = undefined;
            continue;
        }
        if (level < STUCK_LEVELS.length - 1 || stuck.fails < STUCK_LEVELS[level].tries || chunks.length < 2) break;
        // 最小的一段也試滿了：後面那段整理得過，才確定是這段的問題
        // 先記下再試：後面那段存好了卻來不及記，這段就默默不見了
        const skipped = addSkipped(characterId, { from: chunk[0].timestamp, to: chunk[chunk.length - 1].timestamp, count: chunk.length, reason: result.error });
        const next = await run(chunks[1]);
        if (!next.success) { removeSkipped(characterId, skipped); break; }
        clearLateMessages(characterId, chunk.map(entry => entry.id));
        chunks.shift();
        small--;
        accept(chunks[0], next);
        firstError = undefined;
    }
    if (options?.skippedId && !firstError) removeSkipped(characterId, options.skippedId);
    if (firstError && toSave.length === 0 && mergedCount === 0 && !advanced) {
        recordBackoffFailure(SUMMARY_BACKOFF_KEY, characterId, Date.now(), firstError);
        return { success: false, error: firstError };
    }
    clearBackoff(SUMMARY_BACKOFF_KEY, characterId);
    // 只整理了一部分：剩下的還滿著，先冷卻一下，不要下一則回覆馬上又跑
    if (firstError) recordBackoffFailure(SUMMARY_BACKOFF_KEY, characterId, Date.now(), firstError);
    markSummaryDone(characterId, "long");
    // 沒推進進度的手動範圍不算消化掉自動整理的累積
    if (resetCounter) resetEventCounter(characterId);

    // 數量上限不再刪記憶：只算「近況」，超過的最淡的沉下去（見 consolidateRooms／memory-rooms）；
    // 其他房間、事件盒與盒裡的記憶都不受上限影響。

    // 新記憶和舊記憶之間建連結（時間、心情、人事）；再整理房間（近況搬進心裡、太多的沉下去）
    try {
        const alive = (await loadMemoryEntries(characterId)).filter(entry => entry.type === "long_term");
        const aliveIds = new Set(alive.map(entry => entry.id));
        const fresh = toSave.filter(entry => aliveIds.has(entry.id));
        addLinks(characterId, buildAutoLinks(fresh, alive.filter(entry => !fresh.some(item => item.id === entry.id))), aliveIds);
        await consolidateRooms(characterId, alive);
    } catch (error) {
        console.warn("[MemorySummarizer] links/rooms skipped:", error);
    }
    // 同一件事的記憶收進事件盒；滿 4 條整合成一段經過
    try {
        await placeIntoBoxes(characterId, characterName, toSave);
    } catch (error) {
        console.warn("[MemorySummarizer] boxes skipped:", error);
    }

    // 這次什麼都沒新增或合併（模型說沒有可記的）：不用觸發核心記憶與消化
    if (toSave.length || mergedCount) {
        await maybeRunCoreMemoryPipeline(characterId, characterName);
        try {
            await maybeRunDigest(characterId, characterName);
        } catch (error) {
            console.warn("[MemorySummarizer] digest skipped:", error);
        }
    }

    console.log(`[MemorySummarizer] Summarized ${allEntries.length} entries in ${chunks.length} batch(es) → ${toSave.length} new, ${mergedCount} merged`);
    return firstError ? { success: false, error: `已整理一部分，剩下的下次再整理（${firstError}）` } : { success: true };
}
