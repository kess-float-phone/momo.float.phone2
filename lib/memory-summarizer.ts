// lib/memory-summarizer.ts
// Auto-summarization engine: summarizes short-term events into long-term memories.
// Trigger: every N events (configurable). Short-term events are NOT deleted after summarization.

import { isExamRunning } from "./memory-exam/active";
import { withPlainTaiwan } from "./tone-rule";
import { clipTail } from "./clip-text";
import { compareTime } from "./time-order";
import { NO_MATERIAL_MESSAGE, isFromMyNote } from "./memory-types";
import { contentWithNotes, currentContent, howKnownField, isHowKnown, mergeHowKnown, settleHowKnown } from "./memory-how-known";
import type { PastMark } from "./her-corrections";
import { MEMORY_WRITING_RULES } from "./plain-talk";
import { firstTemperamentSection, temperamentFromSummary } from "./memory-temperament";
import { memoryPeopleSection } from "./memory-people";
import { userPronouns } from "./user-pronouns";
import { addUnproven, asStory, checkFacts, isSafety, onlyFromStory, proofCode, proofSection, sameScript, saysNotToMention, markRetried, removeUnproven, type UnprovenMemory } from "./memory-proof";
import type { MemoryEntry } from "./memory-types";
import { isClosed, isDue, isWaiting } from "./memory-closure";
import { closeEntry, holders, isOpenPlan, isPlan, markHers, markOpen, markPartly, undoChange, type MemoryState } from "./memory-state";
import { safetyThings } from "./core-safety";
import { canon, sharesMatter } from "./memory-stance";
import { herDirectLines, reworded } from "./memory-said";
import { pickRetries, retryLinesOf, retrySection } from "./memory-retry";
import { isAnotherTime, memoryEventDateKey, memoryEventIso, resolveItemDate } from "./memory-event-time";
import { isUserMemory } from "./memory-patch";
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
import { coverage, isHers, isPromiseEntry, loadCognitionState, markPromises, promiseEntry } from "./memory-cognition";
import { MEMORY_MOODS, MEMORY_ROOMS } from "./memory-rooms";
import { addLinks, buildAutoLinks, loadTemperament, saveInferredTemperament } from "./memory-links";
import { consolidateRooms } from "./memory-consolidation";
import { changedMessages, settleChangedMessages, type ChangedMessage } from "./changed-messages";
import { markPatches, retractedIn } from "./core-retract-marks";
import { buildCorrectedRecord, buildReviseRecord, dropClauses, parseRevisions, planRevisions, removeReviseRecord, resolveRevisions, revisionSection, saveReviseRecords, sourceIds, sourceMessagesOf, spoken, withSources } from "./memory-revise";
import { CHARACTER_GONE_MESSAGE, isCharacterGone } from "./gone";
import { chatMessageTexts, existingChatMessageIds } from "./chat-storage";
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
/** 前後這段時間內記下的，各最多列幾條 */
const NEAR_MS = 12 * 3_600_000, MAX_NEAR = 4;
async function pickRelatedMemories(
    characterId: string,
    existing: MemoryEntry[],
    eventsText: string,
    embeddingApiConfig: ReturnType<typeof resolveAuxiliaryApiConfig> | null,
    /** 這批的訊息：同一段再整理一次時，上次從這段記下的也要列出來，模型才知道記過了 */
    chunkIds: ReadonlySet<string>,
    /** 這批是哪一天的、照哪個時區 */
    { today, timeZone, earliest, latest, groups }: { today: string; timeZone: string; earliest: string; latest: string; groups: ReadonlySet<string> },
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
    for (const entry of due) listed.add(entry);
    // 同一件事被切在兩批：剛剛那一段記下的，和同一個群那段時間收進來的話題，也列出來，模型才不會再記一條
    const near = (entry: MemoryEntry, before: number) => { const at = Date.parse(memoryEventIso(entry)); return at >= Date.parse(earliest) - before && at <= Date.parse(latest) + NEAR_MS; };
    const topics = existing.filter(entry => !listed.has(entry) && groups.has(String(entry.metadata?.groupId ?? "")) && near(entry, NEAR_MS)).slice(-MAX_NEAR);
    const justNow = existing.filter(entry => !listed.has(entry) && !topics.includes(entry) && near(entry, NEAR_MS)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(-MAX_NEAR);
    return [...listed, ...topics, ...justNow];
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
    if (!/\bdate\b/i.test(promptTemplate)) fields.push("- date：這件事是哪一天發生的（YYYY-MM-DD，照事件記錄裡的時間；跨好幾天寫最後那天；看不出來就不填）");
    if (!/entities/i.test(promptTemplate)) fields.push("- entities：這條提到的人名、寵物名、地名、作品名等專有名稱，原樣照寫，最多 12 個；沒有就不填");
    if (!/\bsource\b/i.test(promptTemplate)) fields.push(howKnownField(context.userName ?? "使用者"));
    fields.push(`- old：這條跟上面哪條舊記憶是同一件事，填那條的代號（例如 "M3"；好幾條都是就填 ["M3","M5"]）；跟這次輸出裡前面某一條是同一件事，填 "#" 加那條的序號（從 1 數，例如 "#1"）。只是相似、提到同一個人、日期或金額不一樣的，不算同一件；不確定就不要填
- act：有填 old 才寫，只能選一個：
  - same：那條已經記過，這次沒有新的事實。又提起、回想、期待記過的事，對方只是應聲，也是 same，禁止另外寫一條
  - update：那條記錯了、改變了，或有新的細節要補進去，新的細節禁止省略
  - done：那條還在等、約好、打算做的事，這次寫明已經做完
  - cancelled：那條還在等、約好、打算做的事，這次寫明取消、不做了
  - joke：那條記的其實是玩笑、騙人的，這次說破了。content 寫明那是在開玩笑，實際是怎樣
  - related：同一件事的另一段經過，兩條都要留；另外在 event 寫這件事的名稱（12 字內）
  update、done、cancelled、joke 的 content 會換掉舊的那條，要寫完整、單獨看得懂：現在是怎樣、哪一天、結果如何，禁止留著錯的說法。同一件事約了好幾次的，只填這次講到的那一次。只是又提到、還沒真的做的，禁止當成做完；取消的一定要處理，禁止讓舊的繼續等
- was：有填 old 就要寫。從那條舊記憶照抄一小段（4 到 20 字），用來核對代號，禁止改字；old 有好幾條就照順序寫成 ["…","…"]
- rest：act 是 update、done、cancelled、joke 時一定要寫。舊的那條裡如果還寫了別的事（另一種過敏、不要提的事、別件約定），那些沒有變，一件一句照原意寫成 [{"content":"…","open":false}]，open 是還在等的約定才填 true；這次變了的那件禁止寫進 rest。沒有別的事就填 []
- open：content 裡還有沒做完、還在等的約定或打算，填 true；都沒有填 false
- keep：content 裡有過敏、不能吃喝的、身體狀況，或${context.userName ?? "使用者"}說過不要再提的事，填 true；沒有填 false
- private：content 是兩個人私下的親密事（身體上的親密、情慾，和這方面的約定），就算寫得含蓄也填 true；其他都填 false。同一段裡普通的約定要另外寫一條`);
    if (/\b(?:correct|repeat_of|same_event)\b/i.test(promptTemplate)) fields.push("- 前面要求的 correct、repeat_of、same_event 都改用上面的 old 和 act，不用再填；糾正也沒有條數上限");
    fields.push("- 平常的早安、晚安、要語音、一頓普通的飯，禁止單獨寫一條。不相干的事分開寫，禁止塞進同一條；過敏、身體狀況、不要提的事，各自寫一條");
    if (!/json/i.test(promptTemplate)) {
        fields.push(`- importance：1（瑣碎）到 5（非常重要）的整數；category 只能從這些分類代號選一個：${MEMORY_CATEGORIES.map(item => item.id).join("、")}；tags：1-3 個簡短關鍵詞`);
        fields.push("- 一件事一條，只輸出 JSON 陣列，不要其他文字或程式碼框：\n[{\"content\":\"…\",\"importance\":3,\"category\":\"daily\",\"tags\":[\"…\"],\"room\":\"recent\",\"mood\":\"calm\",\"pin_days\":0}]");
    }
    if (fields.length) lines.push(`每條另外附上這些欄位：\n${fields.join("\n")}`);
    return lines.length ? `\n\n【補充要求】\n${lines.join("\n\n")}` : "";
}

/** 模型判斷是同一件事的那條舊記憶（事件盒用）；代號對不上就不收。 */
export function sameEventMeta(item: SummaryItem, related: MemoryEntry[], batchIds?: Map<number, string>): Record<string, string> {
    const target = item.oldNew ? undefined : oldOf(item, related)[0], id = item.oldNew ? batchIds?.get(item.oldNew - 1) : target && !isBox(target) && !isPromiseEntry(target) ? target.id : undefined;
    return id ? { sameEventAs: id, ...(item.eventTitle ? { eventTitle: item.eventTitle } : {}) } : {};
}
const oldOf = (item: SummaryItem, related: readonly MemoryEntry[]): MemoryEntry[] => {
    const named = (item.olds ?? []).flatMap(code => related[Number(code.slice(1)) - 1] ?? []);
    // 代號寫錯、抄的那段是真的：照抄的那段去找，剛好只有一條才算
    return (item.was ?? []).reduce((list, was) => {
        if (list.some(entry => copiedFrom(entry, was))) return list;
        const real = related.filter(entry => copiedFrom(entry, was));
        return real.length === 1 ? [...list.filter(entry => (item.was ?? []).some(other => copiedFrom(entry, other))), real[0]] : list;
    }, named);
};
const copiedFrom = (entry: MemoryEntry, was: string): boolean => { const text = normalizeForDedup(was); return text.length >= 2 && normalizeForDedup(currentContent(entry)).includes(text); };

type ChunkResult =
    /** unread：有幾條讀不出內容，其他的已經存好 */
    | { success: true; saved: MemoryEntry[]; merged: number; latest: string; unread?: number; /** 等模型的時候改過字、照舊內容寫的那條沒有存：這幾則要照新的再讀一次 */ reread?: string[] }
    /** unusable：模型回了但用不了（空的、截斷、讀不懂、說太長或不收），換小一點的一段可能就好；其他失敗（斷網、限流、存不進去）不算 */
    | { success: false; error: string; unusable?: boolean };

/** 舊的那條裡的過敏、身體狀況、不要提的，新寫的（含 rest）沒有全部講到：換掉就會漏 */
function wouldLose(old: MemoryEntry, next: string): boolean {
    const said = currentContent(old), items = safetyThings(said), loose = (text: string) => text.toLowerCase();
    return items.some(item => !loose(next).includes(loose(item))) || (saysNotToMention(said) && !saysNotToMention(next));
}

/** 這幾種會改到舊的那條 */
const isChange = (act: SummaryItem["act"]): boolean => act === "update" || act === "done" || act === "cancelled" || act === "joke";

/** 模型沒附舊記憶原文時的備援：兩條有沒有講到同一樣東西（人名不算）。一樣都沒有：代號可能指錯，舊的那條不蓋掉、不收起來，只在後面接新的說法 */
function aboutSame(old: string, next: string, people: readonly string[]): boolean {
    const bare = (text: string) => canon(people.reduce((out, name) => out.split(name).join("，"), text).replace(/[我你妳您她他它]們?|[說把]/g, "，"));
    return sharesMatter(bare(old), bare(next));
}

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
    const existingLongTerm = everything.filter(entry => entry.type === "long_term" && !isBox(entry) && !revising.has(entry.id) && !isFromMyNote(entry));
    // 記憶裡叫她名字或「她」是同一個人
    const selfNames = context.userName === "使用者" ? [] : [context.userName];
    const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
    const canEmbed = Boolean(embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig));
    const related = await pickRelatedMemories(characterId, existingLongTerm.filter(entry => !isClosed(entry)), eventsText, embeddingApiConfig, new Set(chunk.map(entry => entry.id)), { today: zonedDateKey(latest, context.timeZone), timeZone: context.timeZone, earliest, latest, groups: new Set(chunk.flatMap(entry => entry.groupSessionId ?? [])) });
    // 她自己加的約定也列出來：後來做完、取消了，模型才指得到
    const herPromises = (await loadCognitionState(characterId)).promises.filter(item => isHers(item) && !item.from?.length && (!item.state || item.state.is === "open" || (item.state.by && !holders(everything).has(item.state.by))));
    related.push(...herPromises.map(item => promiseEntry(characterId, item)));
    const byId = new Map(everything.map(entry => [entry.id, entry]));
    const relatedText = related.length ? related.map((entry, i) => `[M${i + 1}] ${memoryEventDateKey(entry, context.timeZone)}：${contentWithNotes(entry, byId)}`).join("\n") : "（沒有）";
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
    /** 舊式提示詞存成一整段的，沒有出處可以查 */
    const legacyText = written !== null && !(parsedItems && written.length && parsedItems.length) && legacyParagraph;
    if (!items) {
        return { success: false, error: "記憶總結結果無法解析，已取消入庫，請稍後重試", unusable: true };
    }
    const boxStory = ride ? readBoxRide(ride, result.content) : "";
    const settleBox = async (embedding?: number[]) => {
        if (ride && boxStory) try { await saveBoxRide(ride, boxStory, embedding); } catch (error) { console.warn("[MemorySummarizer] box story skipped:", error); }
    };
    // 只查事實：引用的話在不在、是不是她說的。意思由模型判斷，程式不比字也不改寫
    let facts = checkFacts(items, chunk, context.userName);
    if (facts.some(one => one.reason)) facts = checkFacts(items, chunk, context.userName, await sameScript());
    // 寫到她、一句原話都沒附，聊天裡也找不到是從哪幾則來的：一樣算沒有根據
    facts = facts.map((one, index) => one.reason || one.proof.length || legacyText || !items[index].content.includes(context.userName) || sourceMessagesOf(items[index].content, chunk).length ? one : { ...one, reason: "沒有附上你說的話" });
    const proofOf = (index: number) => facts[index].proof;
    const fromOf = (item: SummaryItem, index: number) => proofOf(index).length ? proofOf(index).map(ref => ref.id) : sourceMessagesOf(item.content, chunk);
    /** 對不上的：先放著，下次照原話重寫。過敏、身體狀況、不要提的一律先存，標「不太確定」 */
    const refused = new Map<number, string>();
    items.forEach((item, index) => {
        if (!facts[index].reason) return;
        if (isSafety(item.content, item.keep)) items[index] = { ...item, howKnown: "unsure", act: item.act === "same" ? "same" : undefined };
        else refused.set(index, facts[index].reason);
    });
    /** 要換掉過敏、身體狀況、不要提的，一定要她自己說：只有他說的不存也不再試，列在「沒存進去的」 */
    const notHers = new Set<number>();
    items.forEach((item, index) => {
        if (refused.has(index) || !isChange(item.act) || facts[index].proof.some(ref => ref.hers) || !oldOf(item, related).some(entry => isSafety(currentContent(entry), entry.metadata?.keep === true))) return;
        notHers.add(index);
        refused.set(index, "過敏、不要提的這類事，要你自己說的才改");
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
        if (outdatedRetry(codes)) return [];
        // 只能用自己那幾則：別條的原話、這批的聊天都不是它的根據
        const lines = retryLinesOf(retries, codes), known = { ...(old.entry.metadata ?? {}) };
        delete known.proof;
        const found = (parsedItems ?? []).filter(item => item.retry === code).flatMap((item): MemoryEntry[] => {
            const { proof, reason } = checkFacts([{ ...item, howKnown: item.howKnown ?? "user", proof: item.proof?.filter(ref => codes.includes(ref.code)).map(ref => ({ ...ref, code: `T${codes.indexOf(ref.code) + 1}` })) }], lines, context.userName)[0];
            return proof.length && !reason ? [{ ...old.entry, content: item.content, importance: item.importance, ...(item.category ? { category: item.category } : {}), metadata: { ...known, ...(item.keep ? { keep: true } : {}), ...(item.private ? { private: true } : {}), proof: proof.map(({ id, quote }) => ({ id, quote })), sourceMessageIds: Array.from(new Set([...sourceIds(old.entry), ...proof.map(ref => ref.id)])) } }] : [];
        });
        // 重寫還是對不上，可是講的是過敏、不要提的：照上次寫的先存，標「不太確定」
        const entries = found.length || !isSafety(old.entry.content, old.entry.metadata?.keep === true) ? found : [{ ...old.entry, metadata: { ...known, howKnown: "unsure", keep: true } }];
        return entries.map(entry => ({ old, codes, entry }));
    });
    /** 沒存成的：先存的半句她動過，或原話又變了 */
    const skippedRetries = new Set<string>();
    const settleRetries = () => {
        markRetried(characterId, retries.items.filter(({ codes }) => !outdatedRetry(codes)).map(({ item }) => item.id));
        for (const { old } of retried) if (!skippedRetries.has(old.id)) removeUnproven(characterId, old.id);
    };
    const revised = resolveRevisions(revisions, revisions.targets.length ? parseRevisions(result.content) : new Map());
    if (items.length === 0 && revised.edits.length === 0 && retried.length === 0) {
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

    // 先算好每條的向量，全部準備完才寫入，避免寫到一半。
    const now = new Date().toISOString();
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
    const keepMerged = (target: MemoryEntry, mergedTarget: MemoryEntry, item: SummaryItem, index: number) => {
        if (normalizeForDedup(target.content) === normalizeForDedup(item.content)) return;
        const alone = buildNew(index, item, undefined).metadata ?? {};
        textMerges.push(buildTextMergeRecord({
            target,
            mergedTarget,
            item,
            timeSpan: String(alone.timeSpan ?? `${earliest} ~ ${latest}`),
            extra: Object.fromEntries(["eventAt", "talked", "pinnedUntil", "sourceSessionIds", "sourceMessageIds", "batchId", "proof", "keep", "private", "fiction"].filter(key => alone[key] !== undefined).map(key => [key, alone[key]])),
            sourceApp: dominantSource as MemoryEntry["sourceApp"],
            added: "",
            now: Date.parse(now),
        }));
    };
    // 這批第幾條最後落在哪條記憶（新存的或併進的舊記憶）：給「跟前面第幾條同一件事」用
    const batchIds = new Map<number, string>();
    const dayOf = (item: SummaryItem) => zonedDateKey(resolveItemDate(item.date, earliest, latest, context.timeZone)?.eventAt ?? latest, context.timeZone);
    // 新記憶的向量一次整批算好放進快取，下面逐條取時直接命中；同一批有空位就順便補沒有向量的舊記憶，不多打一次
    const spareJobs = canEmbed ? spareVectorJobs(everything.filter(entry => entry.id !== (boxStory && ride?.box.id)), embeddingApiConfig!) : [];
    const spareVectors = canEmbed ? await prefetchEmbeddings([...items.flatMap((item, index) => refused.has(index) || item.act === "same" ? [] : [item.content]), ...revised.edits.flatMap(edit => edit.content ? [edit.content] : [])], embeddingApiConfig!,
        { spare: [...(boxStory ? [boxStory] : []), ...spareJobs.map(job => job.text)] }) : new Map<string, number[]>();
    // 核對到的那幾則一定算來源，收回或改過時才跟得到
    const sources = items.map((item, index) => Array.from(new Set([...sourceMessagesOf(item.content, chunk), ...proofOf(index).map(ref => ref.id)])));
    // 只有故事當根據的：寫明是故事，不拿去糾正、也不併進現實的記憶
    const inStory = new Set(items.flatMap((item, index) => onlyFromStory(item.content, sources[index], chunk) ? [index] : []));
    for (const index of inStory) items[index] = { ...items[index], content: asStory(items[index].content), howKnown: "story", act: items[index].act === "same" ? "same" : undefined };
    // 每條照自己對得上的紀錄歸來源；對不上的才照整批最多的那個
    const sourceOf = (index: number) => {
        const counts = new Map<string, number>();
        for (const entry of chunk) if (sources[index].includes(entry.id)) counts.set(entry.sourceApp, (counts.get(entry.sourceApp) ?? 0) + 1);
        return ([...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? dominantSource) as MemoryEntry["sourceApp"];
    };
    // 怎麼知道的：模型說是她說的、卻對不上哪一則的，不標
    items.forEach((item, index) => { items[index] = { ...item, howKnown: settleHowKnown({ said: item.howKnown, proof: proofOf(index), from: chunk.filter(line => sources[index].includes(line.id)) }) }; });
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
        const entry: MemoryEntry = {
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
                ...(proofOf(index).length ? { proof: storedProof(index) } : {}),
                ...(item.keep ? { keep: true } : {}), ...(item.private ? { private: true } : {}),
                sourceSessionIds,
                batchId,
                ...(item.room ? { room: item.room } : {}),
                ...(item.mood ? { mood: item.mood } : {}),
                ...(item.room === "unresolved" ? { unresolvedState: "open" } : {}),
                ...(item.room === "hopes" ? { hopeState: "active" } : {}),
                // 便利貼從事情發生那時算起；早就過期的不貼
                ...(pinnedUntil > Date.parse(now) ? { pinnedUntil: new Date(pinnedUntil).toISOString() } : {}),
                ...(item.act && item.act !== "same" ? sameEventMeta(item, related, batchIds) : {}),
            },
        };
        // 記下的時候就已經做完、取消的：不當成還在等
        return isPlan(entry, Date.parse(now)) && (item.open === false || item.act === "done" || item.act === "cancelled") && item.open !== true
            ? closeEntry(entry, item.act === "cancelled" ? "cancelled" : "done", now, { eventAt, timeSpan: itemDate?.timeSpan }) : item.open === true ? markOpen(entry, now) : entry;
    };
    const storedProof = (index: number) => proofOf(index).map(({ id, quote }) => ({ id, quote }));
    const pinFromOf = (item: SummaryItem) => Date.parse(resolveItemDate(item.date, earliest, latest, context.timeZone)?.eventAt ?? latest);
    const reread = new Set<string>();
    const staleAt = () => { const stale = altered(); return { stale, gone: new Set([...removedSources(), ...stale.map(item => item.id)]) }; };
    const outdated = (from: readonly string[], { stale, gone }: ReturnType<typeof staleAt>) => {
        if (from.length === 0 || !from.every(id => gone.has(id))) return false;
        for (const item of stale) if (item.after !== null && from.includes(item.id)) reread.add(item.id);
        return true;
    };
    /** 引用的那幾則有收回、改過的：這條是照舊的寫的，不存；還在的那幾則下次照新的再讀一次，程式不切句 */
    const shaken = (refs: readonly string[], { gone }: ReturnType<typeof staleAt>) => {
        if (!refs.some(id => gone.has(id))) return false;
        const removed = removedSources();
        for (const id of refs) if (!removed.has(id) && inChunk.has(id)) reread.add(id);
        return true;
    };
    const meanwhile = staleAt();
    const quotedIds = (index: number) => proofOf(index).map(ref => ref.id);
    const skippedNow = new Set(items.flatMap((_, index) => outdated(sources[index], meanwhile) || shaken(quotedIds(index).length ? quotedIds(index) : sources[index], meanwhile) ? [index] : []));
    /** 要改的那條：等模型的時候被刪掉、被她改過的，新的事實改成另外存 */
    const correcting = new Map<number, string>();
    const correctedRecords: ReturnType<typeof buildCorrectedRecord>[] = [];
    const reached = new Set<string>();
    /** 整條換掉過的：同一批不再換第二次，免得後面那條蓋掉前面的 */
    const replaced = new Set<string>();
    /** 她自己加的約定後來怎樣了（字不動） */
    const promiseMarks = new Map<string, MemoryState>();
    const people = [context.userName, characterName, "使用者", "對方", context.she].filter(Boolean);
    const vectorOf = async (content: string): Promise<number[] | undefined> => {
        if (!canEmbed) return undefined;
        try { return (await generateEmbedding(content, embeddingApiConfig!)) ?? undefined; } catch { return undefined; /* 靠關鍵字 */ }
    };
    const closed = (item: SummaryItem, target: MemoryEntry) => item.open === true ? null : item.act === "done" || item.act === "cancelled" ? item.act
        : item.act === "joke" ? isPlan(target, Date.parse(now)) ? "cancelled" as const : null
        : item.act === "update" && item.open === false && isPlan(target, Date.parse(now)) ? "done" as const : null;
    /** 改的是還在等的那件、模型又沒寫現在還等不等：照原本的，還在等（改期不是做完） */
    const stillOpen = (item: SummaryItem, olds: readonly MemoryEntry[]) => item.act === "update" && item.open === undefined && olds.some(entry => isOpenPlan(entry, Date.parse(now)));
    for (const [index, item] of items.entries()) {
        // 對不上原話的、來源剛被收回的：不存，也不拿去改舊記憶（編號照留，別條會用到）
        if (refused.has(index) || skippedNow.has(index)) continue;
        const olds = oldOf(item, related).filter(entry => Boolean(entry.metadata?.fiction) === inStory.has(index));
        // 玩笑、猜的、故事裡的改不動舊記憶；要改一定要有原話
        // 說破「那條是玩笑」不是玩笑：要她自己說的
        const firm = proofOf(index).length > 0 && !inStory.has(index) && (item.act === "joke" ? proofOf(index).some(ref => ref.hers) : !["joke", "guess", "story", "other", "unsure"].includes(item.howKnown ?? ""));
        if (firm && isChange(item.act)) {
            /** 代號指對了：抄的那段真的在那條裡；沒抄的看兩條有沒有講到同一樣東西 */
            const pointed = (entry: MemoryEntry) => item.was?.length ? item.was.some(was => copiedFrom(entry, was)) : aboutSame(currentContent(entry), item.content, people);
            // 有沒有漏掉過敏、不要提的：不管模型有沒有寫 rest，都拿「新的＋rest」跟舊的對一次
            const others = item.rest ?? [], said = [item.content, ...others.map(one => one.content)].join("\n"), lossy = (entry: MemoryEntry) => wouldLose(entry, said) || !pointed(entry);
            // 整條都是這件事的才換成新的；還寫了別件事的，下面分開處理
            const target = others.length ? undefined : olds.find(entry => !isUserMemory(entry) && !replaced.has(entry.id) && !lossy(entry));
            const content = item.content;
            // 她寫的字不動，只記下現在怎樣了；同一件事的別條一起結掉
            const rest = olds.filter(entry => entry !== target && !replaced.has(entry.id));
            if (target) {
                const base = touched.get(target.id) ?? target, was = base.content, embedding = await vectorOf(content), ending = closed(item, target), waiting = item.open === true || stillOpen(item, [target]);
                const when = resolveItemDate(item.date, earliest, latest, context.timeZone);
                correctedRecords.push(buildCorrectedRecord(base, content, now, index));
                correcting.set(index, target.id);
                replaced.add(target.id);
                batchIds.set(index, target.id);
                touch(base, current => {
                    reached.add(current.id);
                    // 等模型的時候她改過字：不蓋掉她的，新的另外存
                    if (isUserMemory(current) || (current.content !== was && !touched.has(current.id))) { uncorrected.push(index); return current; }
                    const meta = { ...(current.metadata ?? {}) };
                    // 改之前標的「這是以前的說法」說的是舊的那句；因為取消才拿下來的便利貼也放回去
                    if ((meta.past as PastMark | undefined)?.unpinned) delete meta.pinDone;
                    for (const key of ["past", "state", "closedBy", "said", "saidAs", "howKnown", "proof"]) delete meta[key];
                    const pinnedUntil = item.pinDays ? Date.parse(when?.eventAt ?? latest) + item.pinDays * 86_400_000 : 0;
                    const next = withSources({
                        ...current, content, embedding, updatedAt: now,
                        importance: Math.max(current.importance, item.importance),
                        ...(item.category ? { category: item.category } : {}),
                        ...(item.tags.length ? { tags: Array.from(new Set([...(current.tags ?? []), ...item.tags])).slice(0, 8) } : {}),
                        metadata: {
                            ...meta,
                            correctedFrom: currentContent(current), changedFrom: sources[index], proofWas: current.metadata?.proof, howKnownWas: current.metadata?.howKnown, contentEditedAt: now, proof: storedProof(index),
                            ...(item.howKnown ? { howKnown: item.howKnown } : {}), ...(item.keep || meta.keep ? { keep: true } : {}), ...(item.private || meta.private ? { private: true } : {}),
                            ...(item.entities?.length ? { entities: item.entities } : {}),
                            ...(item.room && item.room !== meta.room && !(ending && item.room === "hopes") ? { room: item.room, roomFrom: meta.room, roomMovedAt: now, ...(item.room === "hopes" ? { hopeState: "active" } : {}), ...(item.room === "unresolved" ? { unresolvedState: "open" } : {}) } : {}),
                            ...(pinnedUntil > Date.parse(now) ? { pinnedUntil: new Date(pinnedUntil).toISOString(), pinDone: undefined } : {}),
                            // 搬來的記憶被聊天糾正過：整批移除搬家時保留
                            ...(meta.origin === "import" ? { confirmedOutsideImport: now } : {}),
                            corrections: [...(Array.isArray(meta.corrections) ? meta.corrections as unknown[] : []), { at: now, saidAt: chunk.filter(entry => quotedIds(index).includes(entry.id)).map(entry => entry.timestamp).sort().at(-1), text: content, was: currentContent(current), day: zonedDateKey(latest, context.timeZone) || now.slice(0, 10) }],
                        },
                    }, sources[index]);
                    if (!ending) return waiting ? markOpen(next, now) : next;
                    return closeEntry(next, ending, now, when ?? { eventAt: latest });
                });
            }
            const endAs = (entry: MemoryEntry) => item.act === "done" || item.act === "cancelled" ? item.act : item.act === "joke" && isPlan(entry, Date.parse(now)) ? "cancelled" as const : "updated" as const;
            let left = others;
            const settle = (by: string) => { for (const entry of rest) {
                const is = endAs(entry), mine = !isUserMemory(entry), part = others.length > 0 || lossy(entry);
                if (isPromiseEntry(entry)) { promiseMarks.set(entry.content, { is: part ? "updated" : is, at: now, by, ...(part ? { partly: true } : {}) }); continue; }
                // 裡面還有別的事：模型寫得出來的，這條只留那幾件；寫不出來的、她寫的，字不動，記下變的是什麼
                if (part && mine && left.length && !lossy(entry)) {
                    const [first, ...more] = left; left = [];
                    correctedRecords.push(buildCorrectedRecord(touched.get(entry.id) ?? entry, first.content, now, index));
                    replaced.add(entry.id);
                    const keptAs = (base: MemoryEntry, one: typeof first, again = false): MemoryEntry => {
                        const { pinnedUntil: _until, pinDone: _done, state: _state, ...meta } = base.metadata ?? {};
                        return { ...base, content: one.content, embedding: undefined, updatedAt: now, ...(base.category === "promise" && !one.open ? { category: "daily" as const } : {}),
                            metadata: { ...(one.open ? base.metadata : meta), contentEditedAt: now, splitAt: now, ...(again ? {} : { splitBy: by, splitFrom: currentContent(base), splitWas: { category: base.category } }), ...(isSafety(one.content) ? { keep: true } : { keep: undefined }), ...(meta.room === "hopes" && !one.open ? { room: "bond", hopeState: undefined } : {}) } };
                    };
                    touch(entry, current => isUserMemory(current) || current.content !== entry.content ? current : keptAs(current, first));
                    more.forEach((one, i) => toSave.push({ ...keptAs(entry, one, true), id: `mem_lt_${Date.now()}_${index}s${i}_${Math.random().toString(36).slice(2, 8)}`, createdAt: now }));
                    continue;
                }
                touch(entry, current => part ? markPartly(current, now, by) : isUserMemory(current) ? markHers(current, is, now, by)
                    : current.content !== entry.content ? current : is === "updated" ? { ...current, metadata: { ...(current.metadata ?? {}), state: { is, at: now, by }, closedBy: by } } : closeEntry(current, is, now, { by }));
            } };
            if (target) { settle(target.id); continue; }
            if (rest.length) {
                // 指到的那條跟這件事沒有一樣的東西：不收進同一個事件
                const entry = buildNew(index, { ...item, ...(stillOpen(item, rest) ? { open: true } : {}), ...(rest.some(pointed) ? {} : { act: undefined }) }, await vectorOf(content));
                batchIds.set(index, entry.id);
                toSave.push(entry);
                settle(entry.id);
                continue;
            }
        }
        // 她自己加的那條約定已經寫著了：不再多存一條
        if (item.act === "same" && olds[0] && isPromiseEntry(olds[0])) continue;
        const markedId = item.act !== "same" ? undefined : item.oldNew ? batchIds.get(item.oldNew - 1) : olds[0]?.id;
        const join = (base: MemoryEntry): void => {
            const at = toSave.findIndex(entry => entry.id === base.id);
            batchIds.set(index, base.id);
            if (at >= 0) {
                // 同一批自己重複寫的：便利貼天數、重要度、標籤補到前面那條，不算多一次印證
                const { confirmed: _confirmed, confirmedAt: _confirmedAt, ...metadata } = joinInto(toSave[at], item, index).metadata ?? {};
                const merged = { ...joinInto(toSave[at], item, index), metadata };
                keepMerged(toSave[at], merged, item, index);
                toSave[at] = merged;
                return;
            }
            const current = touched.get(base.id) ?? base;
            keepMerged(current, joinInto(current, item, index), item, index);
            touch(current, entry => joinInto(entry, item, index));
        };
        // 模型指明已經記過的：只補印證、標籤、便利貼，字不動
        const marked = markedId ? toSave.find(entry => entry.id === markedId) ?? existingLongTerm.find(entry => entry.id === markedId) : undefined;
        if (marked) { join(marked); continue; }
        // 模型沒指明、但幾乎一字不差的。日期、數字、否定不同就不併；同樣的經歷隔 3 天以上又發生是另一次
        const itemDay = dayOf(item), again = (entry: MemoryEntry) => isAnotherTime(item, itemDay, entry, context.timeZone);
        const pool = [...toSave, ...existingLongTerm.filter(entry => !replaced.has(entry.id))].filter(entry => !again(entry) && Boolean(entry.metadata?.fiction) === inStory.has(index));
        const key = normalizeForDedup(item.content), exact = pool.findIndex(entry => normalizeForDedup(entry.content) === key);
        // 同一段聊天又整理一次：引用的是同一則的同一句，就是同一條
        const refs = proofOf(index), sameQuote = (entry: MemoryEntry) => refs.length > 0 && existingLongTerm.includes(entry) && Array.isArray(entry.metadata?.proof)
            && refs.every(ref => (entry.metadata!.proof as Array<{ id: string; quote: string }>).some(old => old.id === ref.id && (old.quote.includes(ref.quote) || ref.quote.includes(old.quote))));
        const quoted = exact >= 0 ? exact : pool.findIndex(sameQuote);
        const near = quoted >= 0 ? quoted : findTextNearDuplicate(item.content, pool, Date.parse(latest), selfNames);
        if (near >= 0) { join(pool[near]); continue; }
        const entry = buildNew(index, item, await vectorOf(item.content));
        batchIds.set(index, entry.id);
        toSave.push(entry);
    }
    // 等的這段時間角色或聊天被刪了：他不在就都不存；只剩幾則不見的，只丟掉完全來自那幾則的
    if (isCharacterGone(characterId)) return { success: false, error: CHARACTER_GONE_MESSAGE };
    if (sourcesBefore.size > 0 && removedSources().size === chunk.length) return { success: false, error: SOURCES_GONE_MESSAGE };
    const latestState = staleAt();
    for (let i = toSave.length - 1; i >= 0; i -= 1) {
        const refs = Array.isArray(toSave[i].metadata?.proof) ? (toSave[i].metadata!.proof as Array<{ id: string }>).map(ref => ref.id) : [];
        // 算向量的時候才收回、改掉的
        if (outdated(sourceIds(toSave[i]), latestState) || shaken(refs, latestState)) toSave.splice(i, 1);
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
        await saveReviseRecords(characterId, [...revised.edits.map((edit, i) => ({ ...buildReviseRecord(before.get(edit.id)!, edit, now, i), ...(edit.changes.some(change => change.after === null) ? { coreMarked: true } : {}) })), ...correctedRecords, ...swapRecords] );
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
                    // 最近那次改寫全靠收回的那幾則：換回改之前的
                    : gone.size === edit.changes.length && undoChange(current, gone) ? { ...undoChange(current, gone)!, updatedAt: now, metadata: { ...undoChange(current, gone)!.metadata, contentEditedAt: now, sourceMessageIds: sourceIds(current).filter(id => !gone.has(id)) } }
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
        const saved = await saveMemoryBatch(toSave.map(marked), [...revisePatches, ...corePatches, ...halfPatches, ...[...touches].map(([id, changes]) => ({
            id,
            change: (current: MemoryEntry) => marked(changes.reduce((entry, change) => change(entry), current)),
        }))], () => {
            for (const [index, id] of correcting) if (!reached.has(id)) uncorrected.push(index);
            for (const index of new Set(uncorrected)) extra.push(marked(buildNew(index, items[index], undefined)));
            return extra;
        });
        if (!saved) throw new Error("記憶資料庫打不開");
        if (promiseMarks.size) await markPromises(characterId, promiseMarks);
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

    addUnproven(characterId, [...refused].filter(([index]) => !skippedNow.has(index)).map(([index, reason]): UnprovenMemory => {
        const original = items[index].content;
        const { proof: _proof, ...metadata } = buildNew(index, items[index], undefined).metadata ?? {};
        // 之後要照原話重試：記下最像的是哪幾則
        const near = chunk.filter(entry => entry.sourceApp === "chat").map(entry => ({ id: entry.id, score: Math.max(coverage(spoken(entry.content), original), coverage(original, spoken(entry.content))) })).filter(item => item.score >= 0.3).sort((a, b) => b.score - a.score).slice(0, 3).map(item => item.id);
        const from = Array.from(new Set([...sources[index], ...sourceMessagesOf(original, chunk), ...near]));
        if (from.length) metadata.sourceMessageIds = from;
        return { id: `unproven_${Date.now()}_${index}`, at: now, reason, ...(notHers.has(index) ? { tries: 1, again: true as const } : {}), entry: { ...buildNew(index, items[index], undefined), metadata } };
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
