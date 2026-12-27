// lib/memory-summarizer.ts
// Auto-summarization engine: summarizes short-term events into long-term memories.
// Trigger: every N events (configurable). Short-term events are NOT deleted after summarization.

import { NO_MATERIAL_MESSAGE } from "./memory-types";
import { MEMORY_WRITING_RULES } from "./plain-talk";
import type { MemoryEntry } from "./memory-types";
import { isAnotherTime, memoryEventDateKey, resolveItemDate } from "./memory-event-time";
import { isUserMemory } from "./memory-patch";
import { filterActiveWorldBooks } from "./worldbook-groups";
import { DEFAULT_SUMMARIZATION_PROMPT, MEMORY_CATEGORIES } from "./memory-types";
import { extractJson, findDuplicate, mergeDuplicateInto, normalizeForDedup, parseSummaryItems, pickRelatedForSummary, type SummaryItem } from "./memory-scoring";
import {
    loadMemoryConfig,
    loadMemoryEntries,
    patchMemoryEntry,
    saveMemoryBatch,
    markSummaryDone,
    resetEventCounter,
    getLastSummarizedTimestamp,
    setLastSummarizedTimestamp,
} from "./memory-storage";
import { loadBindingConfig, loadWorldBooks, resolveAuxiliaryApiConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { isWorldBookEntryActivated } from "./llm-prompt-assembler";
import { entryInScenes } from "./worldbook-scenes";
import { loadCharacters } from "./character-storage";
import { loadNativeTimeline, formatTimelineForSummarization, filterTimelineByAllowedSources, type NativeTimelineEntry } from "./short-term-assembler";
import { generateEmbedding, prefetchEmbeddings, resolveEmbeddingModel } from "./memory-embedding";
import { simpleLLMCall } from "./api-helpers";
import { maybeRunCoreMemoryPipeline } from "./core-memory-builder";
import { maybeRunDigest } from "./memory-digest";
import { MEMORY_MOODS, MEMORY_ROOMS } from "./memory-rooms";
import { addLinks, buildAutoLinks } from "./memory-links";
import { consolidateRooms } from "./memory-consolidation";
import { findTopicOverlap } from "./group-topic-share";
import { changedMessages, settleChangedMessages, type ChangedMessage } from "./changed-messages";
import { buildReviseRecord, parseRevisions, planRevisions, resolveRevisions, revisionSection, saveReviseRecords, sourceIds, sourceMessagesOf, withSources } from "./memory-revise";
import { clearLateMessages, lateMessageIds, setSummarizingUntil } from "./late-messages";
import { STUCK_LEVELS, addSkipped, countRescueCall, loadStuck, nextStuck, removeSkipped, rescueCallsLeft, saveStuck } from "./memory-stuck";
import { SUMMARY_BACKOFF_KEY, clearBackoff, inBackoff, loadBackoff, noteBackoffReason, recordBackoffFailure } from "./memory-backoff";
import { isSummaryDue } from "./memory-pending";
import { isBox } from "./memory-boxes";
import { placeIntoBoxes } from "./memory-box-runner";
import { loadRecallStats } from "./memory-dynamics";
import { markMemoryBusy, unmarkMemoryBusy, withTabLock } from "./memory-busy";
import { chunkSummaryEvents, decideWatermarkAdvance, laterTimestamp } from "./memory-summary-status";
import { annotateRelativeDays, buildSummaryTimeGuide, summaryDateKeys, zonedDateKey } from "./memory-time-anchor";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { buildTextMergeRecord, findTextNearDuplicate, saveTextMergeRecords, type TextMergeRecord } from "./memory-text-dedupe";
import { formatPromptTimestamp, resolvePromptTimeAware } from "./prompt-time";
import { NO_API_MESSAGE } from "./provider-error-text";

/** 一批最多糾正幾條舊記憶 */
const MAX_CORRECTIONS_PER_BATCH = 2;

type SummaryContext = {
    persona: string;
    user: string;
    userName: string;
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
        timeZone: normalizeTimeZone(character?.timeZone) ?? getSystemTimeZone(),
        timeAware: resolvePromptTimeAware(),
    };
}

/** 勾了「記憶與整理」的世界書條目（角色私聊綁的書；常駐的或這批事件提到關鍵字的）。整條照帶，不從中間切。 */
function memoryWorldBookText(characterId: string, eventsText: string): string {
    const ids = resolveBinding(loadBindingConfig(), characterId, "chat").worldBookIds ?? [];
    if (ids.length === 0) return "";
    // 整組或整本關掉的世界書，總結時也不讀
    const books = filterActiveWorldBooks(loadWorldBooks().filter(book => ids.includes(book.id)));
    const recent = eventsText.slice(-4000);
    const entries = books.flatMap(book => book.entries ?? [])
        .filter(entry => !entry.disable && entryInScenes(entry, ["memory"]) && isWorldBookEntryActivated(entry, recent))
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
): Promise<MemoryEntry[]> {
    let queryEmbedding: number[] | null = null;
    if (embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig)) {
        try {
            queryEmbedding = await generateEmbedding(eventsText.slice(-1500), embeddingApiConfig, { timeoutMs: 15000 });
        } catch { /* 只用關鍵字 */ }
    }
    const recall = loadRecallStats(characterId);
    return pickRelatedForSummary(existing, eventsText, { now: Date.now(), queryEmbedding, recall });
}

/**
 * 使用者自訂過總結提示詞時，新版需要的欄位另外附在後面（不改她寫的內容）：
 * 沒放 {{persona}}／{{user}} 就補上人設摘要與對方資料；沒放 {{related}} 就補上相關舊記憶與糾正說明；
 * 沒提到 room／mood／pin_days 就補上欄位要求；沒要求 JSON 就補上輸出格式。
 */
/** 劇情、漫卷、小劇場、共創、跑團寫進時間軸時帶的標記 */
const FICTION_MARK = "故事情節，不是真的發生";

export function buildSummaryAppendix(promptTemplate: string, relatedText: string, context: { persona?: string; user?: string; fiction?: boolean } = {}): string {
    const lines: string[] = [];
    if (context.fiction) lines.push(`事件記錄裡標了「${FICTION_MARK}」的，是一起寫或一起玩的故事：記成「我們一起寫／玩了什麼故事」，不要當成現實發生過的事；故事裡的事不要拿來糾正舊記憶。`);
    if (!/\{\{persona\}\}/i.test(promptTemplate) && context.persona?.trim()) lines.push(`我是誰（人設摘要，用來判斷什麼值得記、用我的口吻記）：\n${context.persona.trim()}`);
    if (!/\{\{user\}\}/i.test(promptTemplate) && context.user?.trim()) lines.push(`對方的資料：\n${context.user.trim()}`);
    const hasRelated = /\{\{related\}\}/i.test(promptTemplate);
    if (!hasRelated) lines.push(`我之前記得的相關事（可能有記錯，或後來改變了）：\n${relatedText}`);
    const fields: string[] = [];
    if (!/\{\{rooms\}\}|\broom\b/i.test(promptTemplate)) fields.push(`- room：這件事放在心裡哪個房間，只能從這些代號選一個：${MEMORY_ROOMS.map(room => `${room.id}（${room.label}：${room.hint}）`).join("、")}`);
    if (!/\{\{moods\}\}|\bmood\b/i.test(promptTemplate)) fields.push(`- mood：記下這件事時的心情，只能從這些選一個：${MEMORY_MOODS.join("、")}`);
    if (!/pin_days/i.test(promptTemplate)) fields.push("- pin_days：接下來幾天到一個月內要記得的事（考試、約會、出差、生病、等結果、截止日）填要記得的天數 1-30，其他填 0");
    if (!/same_event/i.test(promptTemplate)) fields.push("- same_event：這條跟上面某條舊記憶明確是同一件事（同一次約會、同一場吵架、同一個計畫的後續）才填那條的代號（例如 \"M2\"）；跟這次輸出裡前面某一條是同一件事，填 \"#\" 加那條的序號（從 1 數，例如 \"#1\"）；並在 event 寫這件事的名稱（12 字內）；只是相似或提到同一個人不算，不確定就不要填");
    if (!/\bdate\b/i.test(promptTemplate)) fields.push("- date：這件事是哪一天發生的（YYYY-MM-DD，照事件記錄裡的時間；跨好幾天寫最後那天；看不出來就不填）");
    if (!/entities/i.test(promptTemplate)) fields.push("- entities：這條提到的人名、寵物名、地名、作品名等專有名稱，原樣照寫，最多 12 個；沒有就不填");
    if (!/\bcorrect\b/i.test(promptTemplate)) fields.push("- 如果事件記錄清楚顯示上面某條舊記憶記錯了或已經改變，可以寫一條糾正：content 寫正確的現況，correct 填那條的代號（例如 \"M3\"）；最多 2 條，沒把握就不要糾正");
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
    | { success: true; saved: MemoryEntry[]; merged: number; latest: string }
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
): Promise<ChunkResult> {
    const formatted = formatTimelineForSummarization(chunk);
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
    const related = await pickRelatedMemories(characterId, existingLongTerm, eventsText, embeddingApiConfig);
    const relatedText = related.length ? related.map((entry, i) => `[M${i + 1}] ${memoryEventDateKey(entry, context.timeZone)}：${entry.content}`).join("\n") : "（沒有）";
    // 自訂提示詞缺的新欄位另外附在後面；預設提示詞什麼都不附
    let loreCache: string | undefined;
    const lore = () => (loreCache ??= memoryWorldBookText(characterId, eventsText));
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
        fiction: eventsText.includes(FICTION_MARK),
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
    const summaryPrompt = promptTemplate
        .replace(/\{\{(\w+)\}\}/g, (macro, name: string) => slots[name.toLowerCase()]?.() ?? macro)
        + events
        + appendix
        // 相對時間換成實際日期（事件有帶時間才給）
        + (context.timeAware ? buildSummaryTimeGuide(chunk, context.timeZone) : "")
        + MEMORY_WRITING_RULES
        + revisionSection(revisions);
    if (!eventsText.trim() || !summaryPrompt.includes(eventsText)) return { success: false, error: NO_MATERIAL_MESSAGE };
    // 一律要求拆成多條（自訂的舊式提示詞由補充要求補上格式）；舊式提示詞的結果解析不出來時，照舊存成一段。
    const legacyParagraph = !/json/i.test(promptTemplate);

    // Call LLM for summarization — compatible with all providers
    // label 用於在「底層呼叫大模型日誌」中標識這是記憶總結呼叫
    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: summaryPrompt }],
        { temperature: 0.3, label: `記憶總結·${characterName}` },
    );

    if (!result.content) {
        return { success: false, error: result.error || "LLM 返回了空內容", unusable: CONTENT_STATUSES.has(result.status ?? 0) };
    }

    if (result.wasTruncated) {
        console.warn("[MemorySummarizer] Summary generation truncated:", result.finishReason);
        return { success: false, error: "記憶總結結果疑似被截斷，已取消入庫，請稍後重試或提高模型輸出上限", unusable: true };
    }

    // 舊式提示詞（沒要 JSON）回的不是 JSON 陣列時才照舊存成一段；是陣列卻解析不出可用的條目就算失敗
    const looksLikeJson = /^\s*(?:```|\[\s*[{\]]|\{\s*")/.test(result.content);
    const items = parseSummaryItems(result.content)
        ?? (legacyParagraph && !looksLikeJson && !Array.isArray(extractJson(result.content, "[")) ? [{ content: result.content.trim(), importance: 0.8, category: undefined, tags: [] as string[] }] : null);
    if (!items) {
        return { success: false, error: "記憶總結結果無法解析，已取消入庫，請稍後重試", unusable: true };
    }
    // 整批同一天時，模型留下的「昨天」之類補上（M/D）；跨天的批次不補
    if (context.timeAware) {
        const dayKeys = summaryDateKeys(chunk, context.timeZone);
        for (const item of items) item.content = annotateRelativeDays(item.content, dayKeys);
    }
    const revised = resolveRevisions(revisions, revisions.targets.length ? parseRevisions(result.content) : new Map());
    if (items.length === 0 && revised.edits.length === 0) {
        settleChangedMessages(characterId, [...revisions.nothing, ...revised.done], revised.retry);
        // 模型判斷這段沒有值得記的：算整理過了，推進水位，不要每傳一則就重跑整批
        return { success: true, saved: [], merged: 0, latest };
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
    const keepMerged = (target: MemoryEntry, mergedTarget: MemoryEntry, item: SummaryItem, index: number) => {
        if (normalizeForDedup(target.content) === normalizeForDedup(item.content)) return;
        const alone = buildNew(index, item, undefined).metadata ?? {};
        textMerges.push(buildTextMergeRecord({
            target,
            mergedTarget,
            item,
            timeSpan: String(alone.timeSpan ?? `${earliest} ~ ${latest}`),
            extra: Object.fromEntries(["eventAt", "pinnedUntil", "sourceSessionIds", "sourceMessageIds", "batchId"].filter(key => alone[key] !== undefined).map(key => [key, alone[key]])),
            sourceApp: dominantSource as MemoryEntry["sourceApp"],
            now: Date.parse(now),
        }));
    };
    // 這批第幾條最後落在哪條記憶（新存的或併進的舊記憶）：給「跟前面第幾條同一件事」用
    const batchIds = new Map<number, string>();
    // 新記憶的向量一次整批算好放進快取，下面逐條取時直接命中
    if (canEmbed) await prefetchEmbeddings([...items.filter(item => !item.correct).map(item => item.content), ...revised.edits.flatMap(edit => edit.content ? [edit.content] : [])], embeddingApiConfig!);
    const sources = items.map(item => sourceMessagesOf(item.content, chunk));
    const buildNew = (index: number, item: SummaryItem, embedding: number[] | undefined): MemoryEntry => {
        const itemDate = resolveItemDate(item.date, earliest, latest, context.timeZone);
        // 模型沒寫日期（或寫的離這批太遠）：當成這批最後發生的，補整理很久以前的聊天才不會變成今天的事
        const eventAt = itemDate?.eventAt ?? latest;
        const pinnedUntil = item.pinDays ? Date.parse(eventAt) + item.pinDays * 86_400_000 : 0;
        const newId = `mem_lt_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 8)}`;
        return {
            id: newId,
            characterId,
            sourceApp: dominantSource as MemoryEntry["sourceApp"],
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
                summarizedEvents: chunk.length,
                timeSpan: itemDate?.timeSpan ?? `${earliest} ~ ${latest}`,
                eventAt,
                ...(item.entities?.length ? { entities: item.entities } : {}),
                ...(sources[index].length ? { sourceMessageIds: sources[index] } : {}),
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
    for (const [index, item] of items.entries()) {
        // 糾正舊記憶：補一行「日期 糾正：…」並重算向量；手動記憶不改，一批最多 2 條
        const target = item.correct ? related[Number(item.correct.replace(/^M/i, "")) - 1] : undefined;
        if (target && corrections < MAX_CORRECTIONS_PER_BATCH && !isUserMemory(target)) {
            const base = touched.get(target.id) ?? target;
            const line = `\n${zonedDateKey(latest, context.timeZone) || now.slice(0, 10)} 糾正：${item.content}`;
            const content = `${base.content}${line}`;
            let embedding = base.embedding;
            if (canEmbed) {
                try { embedding = (await generateEmbedding(content, embeddingApiConfig!)) ?? base.embedding; } catch { /* 沿用舊向量 */ }
            }
            const baseContent = base.content;
            touch(base, current => {
                if (isUserMemory(current)) {
                    uncorrected.push(index);
                    return current;
                }
                return withSources({
                    ...current,
                    content: `${current.content}${line}`,
                    embedding: current.content === baseContent ? embedding : current.embedding,
                    updatedAt: now,
                    metadata: {
                        ...(current.metadata ?? {}),
                        correctedFrom: current.metadata?.correctedFrom ?? current.content,
                        // 搬來的記憶被聊天糾正過：整批移除搬家時保留
                        ...(current.metadata?.origin === "import" ? { confirmedOutsideImport: now } : {}),
                        corrections: [...(Array.isArray(current.metadata?.corrections) ? current.metadata.corrections as unknown[] : []), { at: now, text: item.content }],
                    },
                }, sources[index]);
            });
            corrections++;
            continue;
        }
        // 不能糾正的（手動記憶、超過兩條、代號對不上）照一般新記憶另存；不跟原本要糾正的那條比重複，免得又併回舊的說法
        // 同樣的經歷隔 3 天以上又發生：不是同一次，另存
        const itemDay = zonedDateKey(resolveItemDate(item.date, earliest, latest, context.timeZone)?.eventAt ?? latest, context.timeZone);
        const again = (entry: MemoryEntry) => isAnotherTime(item, itemDay, entry, context.timeZone);
        const pool = existingLongTerm.filter(entry => entry.id !== target?.id && !again(entry));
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
            touch(base, current => withSources(mergeDuplicateInto(current, item, Date.parse(now), pinFromOf(item)), sources[index]));
            batchIds.set(index, base.id);
            continue;
        }
        // 跟已經收進來的群聊話題是同一件事（成員自己又整理了一次同一段群聊）：補到那條，不另存
        const topicDup = findTopicOverlap(item.content, pool, topicBatch);
        if (topicDup >= 0) {
            const base = touched.get(pool[topicDup].id) ?? pool[topicDup];
            keepMerged(base, mergeDuplicateInto(base, item, Date.parse(now), pinFromOf(item)), item, index);
            touch(base, current => withSources(mergeDuplicateInto(current, item, Date.parse(now), pinFromOf(item)), sources[index]));
            batchIds.set(index, base.id);
            continue;
        }
        // 沒設向量 API：再比一次「幾乎一樣」的文字（很保守，見 memory-text-dedupe），併之前把原樣備份起來可以分開
        if (!canEmbed) {
            const near = findTextNearDuplicate(item.content, pool, Date.parse(latest), selfNames);
            if (near >= 0) {
                const base = touched.get(pool[near].id) ?? pool[near];
                keepMerged(base, mergeDuplicateInto(base, item, Date.parse(now), pinFromOf(item)), item, index);
                touch(base, current => withSources(mergeDuplicateInto(current, item, Date.parse(now), pinFromOf(item)), sources[index]));
                batchIds.set(index, base.id);
                continue;
            }
        }
        const dupInBatch = toSave.findIndex(entry => !again(entry) && findDuplicate({ content: item.content, embedding }, [entry], selfNames) >= 0);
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
    // 寫入失敗時不推進水位線、不重置計數：下次觸發會重新總結這批（重複的會被合併，不會變兩份）。
    try {
        // 文字合併的備份先寫好才寫記憶；備份寫不進去就整批下次重試，不會併了卻沒有備份
        await saveTextMergeRecords(characterId, textMerges);
        const before = new Map(revisions.targets.map(entry => [entry.id, entry]));
        await saveReviseRecords(characterId, revised.edits.map((edit, i) => buildReviseRecord(before.get(edit.id)!, edit, now, i)));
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
                        metadata: { ...(current.metadata ?? {}), contentEditedAt: now, sourceMessageIds: sourceIds(current).filter(id => !gone.has(id)) },
                    },
            };
        }));
        // 整批寫成同一筆交易：寫到一半關掉不會只存一半，下次重整理也就不會多一份
        const mark = progress ? { summaryFrom: progress.from, summaryThrough: latest, ...(progress.late.length ? { summaryLate: progress.late } : {}) } : null;
        const marked = (entry: MemoryEntry): MemoryEntry => mark ? { ...entry, metadata: { ...(entry.metadata ?? {}), ...mark } } : entry;
        uncorrected.length = 0; // 上面試算時記的不算，只看真正寫入時
        const extra: MemoryEntry[] = [];
        // 等模型的時候被刪掉的不會復活、被改過的保留她改的內容，只補上這次的印證或糾正
        const saved = await saveMemoryBatch(toSave.map(marked), [...revisePatches, ...[...touches].map(([id, changes]) => ({
            id,
            change: (current: MemoryEntry) => marked(changes.reduce((entry, change) => change(entry), current)),
        }))], () => {
            for (const index of new Set(uncorrected)) extra.push(marked(buildNew(index, items[index], undefined)));
            return extra;
        });
        if (!saved) throw new Error("記憶資料庫打不開");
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

    return { success: true, saved: toSave, merged: touched.size, latest };
}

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
    if (!config.autoSummarizeEnabled) return;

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
    for (const entry of await loadMemoryEntries(characterId, { strict: true })) {
        const from = entry.metadata?.summaryFrom;
        const through = entry.metadata?.summaryThrough;
        if (typeof from !== "string" || typeof through !== "string" || through <= from) continue;
        if (through > (next.get(from)?.through ?? "")) next.set(from, { through, late: Array.isArray(entry.metadata?.summaryLate) ? entry.metadata.summaryLate.map(String) : [] });
    }
    for (;;) {
        const step = next.get(getLastSummarizedTimestamp(characterId) ?? "");
        if (!step) return;
        clearLateMessages(characterId, step.late);
        setLastSummarizedTimestamp(characterId, step.through);
    }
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

    if (allEntries.length < (options?.skippedId ? 1 : 4)) {
        if (!options?.force && resetCounter) resetEventCounter(characterId);
        return { success: false, error: allEntries.length === 0 ? "沒有可總結的事件" : "事件不足 4 條" };
    }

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
    const split = (list: NativeTimelineEntry[], at: number) => at === 0 ? [list] : chunkSummaryEvents(list, STUCK_LEVELS[at].events, STUCK_LEVELS[at].chars);
    // 這一級切出來的還剩幾批；切小的做完，後面的照原本的大小
    let small = 0;
    const cut = () => { const pieces = split(chunks[0], level); chunks = [...pieces, ...chunks.slice(1)]; small = pieces.length; };
    if (level > 0) cut();
    const run = async (chunk: NativeTimelineEntry[]): Promise<ChunkResult> => {
        if (level > 0 && options?.auto && rescueCallsLeft(characterId) <= 0) return { success: false, error: "這一段今天試過好幾次了，明天再試" };
        if (level > 0) countRescueCall(characterId);
        const late = lateMessageIds(characterId);
        return summarizeChunk(characterId, characterName, chunk, apiConfig, config, context,
            advanceWatermark ? { from: progressNow(), late: chunk.map(entry => entry.id).filter(id => late.has(id)) } : undefined, changedMessages(characterId))
            .catch((error): ChunkResult => ({ success: false, error: error instanceof Error ? error.message : String(error) }));
    };
    const accept = (chunk: NativeTimelineEntry[], result: Extract<ChunkResult, { success: true }>) => {
        toSave.push(...result.saved);
        mergedCount += result.merged;
        clearLateMessages(characterId, chunk.map(entry => entry.id));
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
