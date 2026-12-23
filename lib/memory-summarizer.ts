// lib/memory-summarizer.ts
// Auto-summarization engine: summarizes short-term events into long-term memories.
// Trigger: every N events (configurable). Short-term events are NOT deleted after summarization.

import type { MemoryEntry } from "./memory-types";
import { localDateKey, memoryEventTime, resolveItemDate } from "./memory-event-time";
import { filterActiveWorldBooks } from "./worldbook-groups";
import { DEFAULT_SUMMARIZATION_PROMPT, MEMORY_CATEGORIES } from "./memory-types";
import { extractJson, findDuplicate, mergeDuplicateInto, parseSummaryItems, pickRelatedForSummary, type SummaryItem } from "./memory-scoring";
import {
    loadMemoryConfig,
    loadMemoryEntries,
    saveMemoryEntry,
    getEventCounter,
    resetEventCounter,
    getLastSummarizedTimestamp,
    setLastSummarizedTimestamp,
    incrementCoreMemoryCounter,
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
import { SUMMARY_BACKOFF_KEY, clearBackoff, inBackoff, loadBackoff, recordBackoffFailure } from "./memory-backoff";
import { isBox } from "./memory-boxes";
import { placeIntoBoxes } from "./memory-box-runner";
import { loadRecallStats } from "./memory-dynamics";
import { markMemoryBusy, unmarkMemoryBusy } from "./memory-busy";
import { chunkSummaryEvents, decideWatermarkAdvance, laterTimestamp } from "./memory-summary-status";
import { annotateRelativeDays, buildSummaryTimeGuide, summaryDateKeys } from "./memory-time-anchor";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { buildTextMergeRecord, findTextNearDuplicate, saveTextMergeRecords, type TextMergeRecord } from "./memory-text-dedupe";
import { resolvePromptTimeAware } from "./prompt-time";

/** 使用者手動新增或改過的記憶，自動清理時不刪。 */
function isUserMemory(entry: MemoryEntry): boolean {
    const origin = String(entry.metadata?.origin ?? "");
    return origin === "user_manual" || origin === "user_edited" || entry.id.includes("_manual_");
}

/** 一批最多糾正幾條舊記憶 */
const MAX_CORRECTIONS_PER_BATCH = 2;
const PERSONA_MAX_CHARS = 600;
const USER_MAX_CHARS = 400;

type SummaryContext = {
    persona: string;
    user: string;
    /** 角色那邊的時區（沒設就用使用者這邊的），事件時間與相對日期都照它算 */
    timeZone: string;
    /** 事件有沒有帶時間（聊天時間感知）；關掉時不做日期換算 */
    timeAware: boolean;
};

/** 整理時給模型看的人設摘要與對方資料（只幫忙理解，不寫成記憶）。 */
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
        persona: persona.slice(0, PERSONA_MAX_CHARS),
        user: user.slice(0, USER_MAX_CHARS),
        timeZone: normalizeTimeZone(character?.timeZone) ?? getSystemTimeZone(),
        timeAware: resolvePromptTimeAware(),
    };
}

/** 勾了「記憶與整理」的世界書條目（角色私聊綁的書；常駐的或這批事件提到關鍵字的），最多 1500 字。 */
function memoryWorldBookText(characterId: string, eventsText: string): string {
    const ids = resolveBinding(loadBindingConfig(), characterId, "chat").worldBookIds ?? [];
    if (ids.length === 0) return "";
    // 整組或整本關掉的世界書，總結時也不讀
    const books = filterActiveWorldBooks(loadWorldBooks().filter(book => ids.includes(book.id)));
    const recent = eventsText.slice(-4000);
    const entries = books.flatMap(book => book.entries ?? [])
        .filter(entry => !entry.disable && entryInScenes(entry, ["memory"]) && isWorldBookEntryActivated(entry, recent))
        .sort((a, b) => (a.insertion_order ?? 50) - (b.insertion_order ?? 50));
    return entries.map(entry => entry.content.trim()).filter(Boolean).join("\n").slice(0, 1500);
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
export function buildSummaryAppendix(promptTemplate: string, relatedText: string, context: { persona?: string; user?: string } = {}): string {
    const lines: string[] = [];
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
    | { success: false; error: string };

async function summarizeChunk(
    characterId: string,
    characterName: string,
    chunk: NativeTimelineEntry[],
    apiConfig: NonNullable<ReturnType<typeof resolveAuxiliaryApiConfig>>,
    config: ReturnType<typeof loadMemoryConfig>,
    context: SummaryContext,
): Promise<ChunkResult> {
    const formatted = formatTimelineForSummarization(chunk);
    if (!formatted) return { success: false, error: "格式化事件資料失敗" };

    const { eventsText, earliest, latest } = formatted;

    // Use user-editable prompt template from config, with placeholder substitution
    const promptTemplate = config.summarizationPrompt?.trim() || DEFAULT_SUMMARIZATION_PROMPT;
    // 整理時看得到的背景：人設摘要、對方資料、最相關的約 10 條舊記憶（可糾正）
    const existingLongTerm = (await loadMemoryEntries(characterId)).filter(entry => entry.type === "long_term" && !isBox(entry));
    const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
    const canEmbed = Boolean(embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig));
    const related = await pickRelatedMemories(characterId, existingLongTerm, eventsText, embeddingApiConfig);
    const relatedText = related.length ? related.map((entry, i) => `[M${i + 1}] ${localDateKey(memoryEventTime(entry))}：${entry.content}`).join("\n") : "（沒有）";
    // 自訂提示詞缺的新欄位另外附在後面；預設提示詞什麼都不附
    let loreCache: string | undefined;
    const lore = () => (loreCache ??= memoryWorldBookText(characterId, eventsText));
    const personaWithLore = () => (context.persona || "（沒有）") + (lore() ? `\n\n世界設定：\n${lore()}` : "");
    // 自訂提示詞沒放 {{persona}} 時，人設摘要與世界設定附在補充要求裡（沒有人設也照樣附世界設定）
    const appendix = buildSummaryAppendix(promptTemplate, relatedText, {
        persona: /\{\{persona\}\}/i.test(promptTemplate)
            ? undefined
            : [context.persona?.trim(), lore() ? `世界設定：\n${lore()}` : ""].filter(Boolean).join("\n\n"),
        user: context.user,
    });
    const summaryPrompt = promptTemplate
        .replace(/\{\{persona\}\}/gi, personaWithLore)
        .replace(/\{\{user\}\}/gi, context.user || "（沒有）")
        .replace(/\{\{related\}\}/gi, () => relatedText)
        .replace(/\{\{char\}\}/gi, characterName)
        .replace(/\{\{earliest\}\}/gi, earliest)
        .replace(/\{\{latest\}\}/gi, latest)
        .replace(/\{\{events\}\}/gi, eventsText)
        .replace(/\{\{categories\}\}/gi, MEMORY_CATEGORIES.map(item => `${item.id}（${item.label}）`).join("、"))
        .replace(/\{\{rooms\}\}/gi, MEMORY_ROOMS.map(room => `${room.id}（${room.label}：${room.hint}）`).join("、"))
        .replace(/\{\{moods\}\}/gi, MEMORY_MOODS.join("、"))
        + appendix
        // 相對時間換成實際日期（事件有帶時間才給）
        + (context.timeAware ? buildSummaryTimeGuide(chunk, context.timeZone) : "");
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
        return { success: false, error: result.error || "LLM 返回了空內容" };
    }

    if (result.wasTruncated) {
        console.warn("[MemorySummarizer] Summary generation truncated:", result.finishReason);
        return { success: false, error: "記憶總結結果疑似被截斷，已取消入庫，請稍後重試或提高模型輸出上限" };
    }

    // 舊式提示詞（沒要 JSON）回的不是 JSON 陣列時才照舊存成一段；是陣列卻解析不出可用的條目就算失敗
    const items = parseSummaryItems(result.content)
        ?? (legacyParagraph && !Array.isArray(extractJson(result.content, "[")) ? [{ content: result.content.trim(), importance: 0.8, category: undefined, tags: [] as string[] }] : null);
    if (!items) {
        return { success: false, error: "記憶總結結果無法解析，已取消入庫，請稍後重試" };
    }
    // 整批同一天時，模型留下的「昨天」之類補上（M/D）；跨天的批次不補
    if (context.timeAware) {
        const dayKeys = summaryDateKeys(chunk, context.timeZone);
        for (const item of items) item.content = annotateRelativeDays(item.content, dayKeys);
    }
    if (items.length === 0) {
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
    const touched = new Map<string, MemoryEntry>();
    const textMerges: TextMergeRecord[] = [];
    // 這批第幾條最後落在哪條記憶（新存的或併進的舊記憶）：給「跟前面第幾條同一件事」用
    const batchIds = new Map<number, string>();
    // 新記憶的向量一次整批算好放進快取，下面逐條取時直接命中
    if (canEmbed) await prefetchEmbeddings(items.filter(item => !item.correct).map(item => item.content), embeddingApiConfig!);
    for (const [index, item] of items.entries()) {
        // 糾正舊記憶：補一行「日期 糾正：…」並重算向量；手動記憶不改，一批最多 2 條
        const target = item.correct ? related[Number(item.correct.replace(/^M/i, "")) - 1] : undefined;
        if (target && corrections < MAX_CORRECTIONS_PER_BATCH && !isUserMemory(target)) {
            const base = touched.get(target.id) ?? target;
            const content = `${base.content}\n${now.slice(0, 10)} 糾正：${item.content}`;
            let embedding = base.embedding;
            if (canEmbed) {
                try { embedding = (await generateEmbedding(content, embeddingApiConfig!)) ?? base.embedding; } catch { /* 沿用舊向量 */ }
            }
            touched.set(base.id, {
                ...base,
                content,
                embedding,
                updatedAt: now,
                metadata: {
                    ...(base.metadata ?? {}),
                    correctedFrom: base.metadata?.correctedFrom ?? target.content,
                    // 搬來的記憶被聊天糾正過：整批移除搬家時保留
                    ...(base.metadata?.origin === "import" ? { confirmedOutsideImport: now } : {}),
                    corrections: [...(Array.isArray(base.metadata?.corrections) ? base.metadata.corrections as unknown[] : []), { at: now, text: item.content }],
                },
            });
            corrections++;
            continue;
        }
        if (item.correct) continue;
        let embedding: number[] | undefined;
        if (canEmbed) {
            try {
                embedding = (await generateEmbedding(item.content, embeddingApiConfig!)) ?? undefined;
            } catch { /* ignore */ }
        }
        // 和既有記憶重複：不新增，把重要度、標籤、便利貼天數、房間、心情補到舊的那條（見 mergeDuplicateInto）。
        const dupExisting = findDuplicate({ content: item.content, embedding }, existingLongTerm);
        if (dupExisting >= 0) {
            const base = touched.get(existingLongTerm[dupExisting].id) ?? existingLongTerm[dupExisting];
            touched.set(base.id, mergeDuplicateInto(base, item, Date.parse(now)));
            batchIds.set(index, base.id);
            continue;
        }
        // 跟已經收進來的群聊話題是同一件事（成員自己又整理了一次同一段群聊）：補到那條，不另存
        const topicDup = findTopicOverlap(item.content, existingLongTerm, topicBatch);
        if (topicDup >= 0) {
            const base = touched.get(existingLongTerm[topicDup].id) ?? existingLongTerm[topicDup];
            touched.set(base.id, mergeDuplicateInto(base, item, Date.parse(now)));
            batchIds.set(index, base.id);
            continue;
        }
        // 沒設向量 API：再比一次「幾乎一樣」的文字（很保守，見 memory-text-dedupe），併之前把原樣備份起來可以分開
        if (!canEmbed) {
            const near = findTextNearDuplicate(item.content, existingLongTerm, Date.parse(latest));
            if (near >= 0) {
                const base = touched.get(existingLongTerm[near].id) ?? existingLongTerm[near];
                const mergedTarget = mergeDuplicateInto(base, item, Date.parse(now));
                textMerges.push(buildTextMergeRecord({
                    target: base,
                    mergedTarget,
                    item,
                    timeSpan: `${earliest} ~ ${latest}`,
                    sourceApp: dominantSource as MemoryEntry["sourceApp"],
                    now: Date.parse(now),
                }));
                touched.set(base.id, mergedTarget);
                batchIds.set(index, base.id);
                continue;
            }
        }
        const dupInBatch = findDuplicate({ content: item.content, embedding }, toSave);
        if (dupInBatch >= 0) { batchIds.set(index, toSave[dupInBatch].id); continue; }
        const itemDate = resolveItemDate(item.date, earliest, latest);
        const newId = `mem_lt_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 8)}`;
        batchIds.set(index, newId);
        toSave.push({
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
                ...(itemDate ? { eventAt: itemDate.eventAt } : {}),
                ...(item.entities?.length ? { entities: item.entities } : {}),
                sourceSessionIds,
                batchId,
                ...(item.room ? { room: item.room } : {}),
                ...(item.mood ? { mood: item.mood } : {}),
                ...(item.room === "unresolved" ? { unresolvedState: "open" } : {}),
                ...(item.room === "hopes" ? { hopeState: "active" } : {}),
                ...(item.pinDays ? { pinnedUntil: new Date(Date.now() + item.pinDays * 86_400_000).toISOString() } : {}),
                ...sameEventMeta(item, related, batchIds),
            },
        });
    }
    // 寫入失敗時不推進水位線、不重置計數：下次觸發會重新總結這批（重複的會被合併，不會變兩份）。
    try {
        // 文字合併的備份先寫好才寫記憶；備份寫不進去就整批下次重試，不會併了卻沒有備份
        await saveTextMergeRecords(characterId, textMerges);
        for (const entry of [...toSave, ...touched.values()]) {
            const saved = await saveMemoryEntry(entry);
            if (!saved) throw new Error("記憶資料庫打不開");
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
 * Check if summarization should run based on event counter, then execute.
 * Trigger: counter >= summarizationEventInterval.
 * API config is resolved from auxiliary binding (global, not per-character).
 */
export async function maybeRunSummarization(
    characterId: string,
    characterName: string
): Promise<void> {
    const config = loadMemoryConfig();
    if (!config.autoSummarizeEnabled) return;

    const counter = getEventCounter(characterId);
    if (counter < config.summarizationEventInterval) return;
    // 上次真的失敗了：冷卻中先不自動重跑
    if (inBackoff(loadBackoff(SUMMARY_BACKOFF_KEY, characterId), Date.now())) return;

    if (summarizingSet.has(characterId)) return;
    await runSummarizationPipeline(characterId, characterName);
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
        return await runSummarizationPipelineInner(characterId, characterName, options);
    } catch (error) {
        // 中途丟錯也算失敗：記下來，自動整理先冷卻
        recordBackoffFailure(SUMMARY_BACKOFF_KEY, characterId);
        throw error;
    } finally {
        unmarkMemoryBusy(characterId);
        summarizingSet.delete(characterId);
    }
}

async function runSummarizationPipelineInner(
    characterId: string,
    characterName: string,
    options?: { force?: boolean; sinceTimestamp?: string; untilTimestamp?: string },
): Promise<{ success: boolean; error?: string }> {
    const config = loadMemoryConfig();

    // Resolve API from auxiliary binding
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) {
        return { success: false, error: "未配置記憶總結 API（請在綁定配置 → 輔助API綁定中設定）" };
    }

    // Read native app data (chat messages, moments) directly — no separate event log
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
            ...(context.timeAware ? { promptTimestampOptions: { timeZone: context.timeZone } } : {}),
        }),
        config.shortTermAllowedSources,
    ).filter(entry => !Number.isFinite(until) || Date.parse(entry.timestamp) <= until);
    // 有指定終點時，終點之後還有事件，自動整理的累積不歸零
    const resetCounter = advanceWatermark && !options?.untilTimestamp;

    if (allEntries.length < 4) {
        if (!options?.force && resetCounter) resetEventCounter(characterId);
        return { success: false, error: allEntries.length === 0 ? "沒有可總結的事件" : "事件不足 4 條" };
    }

    // 按則數與字數分批（線下長篇一則上千字，只按則數切會整批讀不完）；最後一批太少且併得下就併進前一批
    const chunks: NativeTimelineEntry[][] = chunkSummaryEvents(allEntries);
    const toSave: MemoryEntry[] = [];
    let mergedCount = 0;
    let firstError: string | undefined;
    let advanced = false;
    for (const chunk of chunks) {
        const result = await summarizeChunk(characterId, characterName, chunk, apiConfig, config, context);
        if (!result.success) { firstError = result.error; break; }
        toSave.push(...result.saved);
        mergedCount += result.merged;
        // 每批成功就推進水位線：中途失敗時，已整理的不會重做；只往後推，不倒退
        if (advanceWatermark) {
            setLastSummarizedTimestamp(characterId, laterTimestamp(getLastSummarizedTimestamp(characterId), result.latest));
        }
        advanced = true;
    }
    if (firstError && toSave.length === 0 && mergedCount === 0 && !advanced) {
        recordBackoffFailure(SUMMARY_BACKOFF_KEY, characterId);
        return { success: false, error: firstError };
    }
    clearBackoff(SUMMARY_BACKOFF_KEY, characterId);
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
        incrementCoreMemoryCounter(characterId);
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
