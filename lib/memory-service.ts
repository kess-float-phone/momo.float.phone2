// lib/memory-service.ts
// High-level memory orchestration: retrieve long-term memories for prompt injection.

import { isClosed } from "./memory-closure";
import { isFromMyNote, joinParts, mapSent, type MemoryConfig, type MemoryEntry, type SentParts } from "./memory-types";
import { loadMemoryEntries, loadMemoryEntriesByType } from "./memory-storage";
import { attachTrace, buildTrace } from "./memory-recall-trace";
import { resolveAuxiliaryApiConfig, resolveRerankApiConfig } from "./settings-storage";
import { generateEmbedding, generateEmbeddings, resolveEmbeddingModel } from "./memory-embedding";
import { speakerRole } from "./chat-line-notes";
import type { ChatMessage } from "./chat-storage";
import { buildEventRecallQuery, buildRecallQuery, dateBoosts, entityHits } from "./memory-recall-query";
import { baselinePoint, isPinned, pinnedUntilOf, pickRumination, recentEmotion, ruminationChance, type EmotionPoint } from "./memory-rooms";
import { RERANK_CANDIDATES, isRerankReady, requestRerank, orderAfterRerank, takeWithinBudget } from "./memory-rerank";
import { expandRecalledBoxes, recallPool } from "./memory-boxes";
import { attachPastNotes, noteInside } from "./her-corrections";
import { sentNoteOf, setSentNote } from "./memory-sent-notes";
import { currentContent, howKnownNote } from "./memory-how-known";
import { QUIET_RECALL_LIMIT, readQuietTurn, withAnsweredLines } from "./memory-quiet-turn";

const RECALL_EMBEDDING_TIMEOUT_MS = 5000;
const RECALL_RETRY_MIN_MS = 1000;
import { estimateTokens } from "./token-counter";
import { putGuaranteedFirst, rankLongTermMemories } from "./memory-scoring";
import { currentUserBurst, entityGuaranteeCap, extractEntitySignals, lookupEntityCandidates } from "./memory-entity-recall";
import { analyzeContinuation, continuationFloor, getBoxLightIndex, lookupBoxCandidates } from "./memory-event-continuation";
import { scheduleLinkBackfill } from "./memory-link-backfill";
import { selectActiveCoreEntries } from "./core-memory-versions";
import { safetyNow } from "./memory-safety";
import { SAFETY_BLOCK, cognitionEntriesForPrompt } from "./memory-cognition";
import { needsQuote, quoteNotes, withoutQuotes } from "./memory-said";
import { memoryUserName } from "./memory-people";
import { loadRecallStats } from "./memory-dynamics";
import { STYLE_MULTIPLIER, loadAssociationStyle, loadLinks, loadRuminationTendency } from "./memory-links";
import { kvGet } from "./kv-db";
import { changedMessages } from "./changed-messages";
import { withoutRetracted } from "./memory-revise";
import { loadCharacters } from "./character-storage";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { dayNote } from "./date-anchors";
import { zonedDay } from "./letter-post";
import { markFaded, withoutResting } from "./memory-lifelike";

/** 心情追蹤存的位置（見 mood-tracker；這裡直接讀，避免載入整個心情模組）。 */
const MOOD_TRACK_KEY = "float_char_mood_v1";

/**
 * 角色現在的情緒（情緒啟動用），每個角色都有：
 * - 開了心情評估、12 小時內評估過：用心情基調
 * - 否則：用最近 3 天記下的事的心情（不多呼叫模型）
 */
function currentEmotion(characterId: string, entries: MemoryEntry[], now: number): EmotionPoint | undefined {
    try {
        const raw = kvGet(MOOD_TRACK_KEY);
        const mood = (raw ? JSON.parse(raw) : {})?.[characterId] as { enabled?: boolean; baseline?: number; updatedAt?: number } | undefined;
        if (mood?.enabled && typeof mood.baseline === "number" && mood.updatedAt && now - mood.updatedAt <= 12 * 3_600_000) {
            return baselinePoint(mood.baseline);
        }
    } catch { /* 改用最近記下的心情 */ }
    return recentEmotion(entries, now);
}

/** 查詢只取最近的聊天原文尾端，太長的向量查詢反而失焦。 */
const QUERY_MAX_CHARS = 1200;

function buildQuery(currentContext: string): string {
    const text = currentContext.trim();
    return text.length > QUERY_MAX_CHARS ? text.slice(-QUERY_MAX_CHARS) : text;
}

/**
 * 用一段最近的原文查記憶時的查詢向量，算一次給好幾個角色共用（多人劇情）。
 * 沒開向量召回、沒設向量 API 或失敗回傳 null。
 */
export async function embedContextQuery(currentContext: string, config: MemoryConfig): Promise<number[] | null> {
    const query = buildQuery(currentContext);
    if (!config.vectorRecallEnabled || !query) return null;
    const embeddingApiConfig = resolveAuxiliaryApiConfig("embeddingApiConfigId");
    if (!embeddingApiConfig || !resolveEmbeddingModel(embeddingApiConfig)) return null;
    try {
        return (await generateEmbedding(query, embeddingApiConfig, { timeoutMs: RECALL_EMBEDDING_TIMEOUT_MS })) ?? null;
    } catch {
        return null;
    }
}

/**
 * 組提示詞時「長期記憶」和「核心記憶」總是同時各查一次，要讀的是同一份：同一刻發出的共用一次讀取。
 * 只在同一個同步段落內共用，下一刻就重讀，不會拿到寫入前的舊資料。
 */
const sameTickReads = new Map<string, Promise<MemoryEntry[]>>();
function loadEntriesForPrompt(characterId: string, others: boolean): Promise<MemoryEntry[]> {
    let read = sameTickReads.get(characterId);
    if (!read) {
        read = loadMemoryEntries(characterId);
        sameTickReads.set(characterId, read);
        queueMicrotask(() => sameTickReads.delete(characterId));
    }
    return read.then(entries => candidatesFor(entries, others));
}

/**
 * 候選的最前門：讀出來第一件事就過這裡，後面的打分、重排序、向量、拼成一段、摘要都只拿得到留下的。
 * others：除了他和她還有別人看得到。偷看手記來的整條不進（重排序也會把正文送出去，等選完再拿掉就太晚了）。
 */
export const candidatesFor = (entries: MemoryEntry[], others: boolean): MemoryEntry[] => others ? entries.filter(entry => !isFromMyNote(entry)) : entries;

/** 剛收回、還沒整理到的訊息牽涉到的先拿掉；結案的還在 */
export const unretracted = (characterId: string, stored: MemoryEntry[]): MemoryEntry[] => withoutRetracted(stored, changedMessages(characterId), true);
/** 還算數的：收回的、整條結案的都不算 */
export const usableMemories = (characterId: string, stored: MemoryEntry[]): MemoryEntry[] => unretracted(characterId, stored).filter(entry => !isClosed(entry));

type RankReport = Parameters<NonNullable<Parameters<typeof rankLongTermMemories>[1]["report"]>>[0];

/**
 * Retrieve relevant long-term memories for prompt injection.
 * - 向量召回開啟且有設向量 API：分數 = 相似度 + 關鍵字 + 時近性 + 重要度
 * - 沒設向量 API 或取不到查詢向量：聊天裡有出現記憶裡的詞就以關鍵字為主，否則照時間由新到舊
 * 兩種都受「條數上限」與「token 預算」限制。currentContext 是最近幾則聊天原文。
 * Embedding API is resolved from auxiliary binding (global, not per-character).
 */
export async function retrieveMemoriesForPrompt(...args: Parameters<typeof pickMemories>): Promise<MemoryEntry[]> {
    const picked = await pickMemories(...args);
    // 她後來改口、取消了的：選哪幾條不變，只在送出時寫明那是以前的說法
    if (picked.length) {
        attachPastNotes(args[0], picked, (await loadEntriesForPrompt(args[0], args[3]?.others === true)).filter(entry => entry.type === "long_term"), args[3]?.asOf);
        attachQuotes(args[0], picked, args[3]?.asOf);
    }
    // 很久以前的小事只剩大概（只改送出的那一行）；補寫以前的信照原文
    markFaded(args[0], args[3]?.asOf === undefined ? picked : [], { history: args[3]?.history, events: args[3]?.events, text: args[1] }, Date.now());
    return picked;
}

async function pickMemories(
    characterId: string,
    currentContext: string,
    config: MemoryConfig,
    options?: {
        /** 這次對話的訊息（私聊、群聊）：有給就照這次對話逐則查，並抓實體與日期線索 */
        history?: Array<{ role: string; content: string; createdAt?: string; mediaType?: string; isRetracted?: boolean; mediaData?: ChatMessage["mediaData"] }>;
        /** 沒有對話的 App：最近幾件事（舊到新），每件各自查一次 */
        events?: string[];
        /** 已經算好的查詢向量（同一段文字查好幾個角色時共用，見 embedContextQuery）；null 表示算過但沒有 */
        sharedQueryEmbedding?: number[] | null;
        /** 角色、使用者、群成員的名字：點名時不算這些 */
        participantNames?: Array<string | undefined>;
        /** 當成是這個時刻（補寫以前的信） */
        asOf?: number;
        /** 正在回她剛說的這句（私聊、群聊）：「嗯」「晚安」這種沒有線索的少帶。先備好、晚點才用的，和他先開口的不要給 */
        answeringNow?: boolean;
        /** 不准連線：不重排序（向量照設定） */
        offline?: boolean;
        /** 有別人看得到；由 memoriesFor 填 */
        others?: boolean;
    },
): Promise<MemoryEntry[]> {
    // 便利貼上的事跟核心記憶一起常駐，不占這裡的名額
    const now = Date.now();
    // 剛收回、還沒整理到的訊息牽涉到的記憶先不拿出來
    const stored = (await loadEntriesForPrompt(characterId, options?.others === true)).filter(entry => entry.type === "long_term");
    const usable = usableMemories(characterId, stored);
    const known = knownBy(usable, options?.asOf);
    // 他這幾天提過、她沒接的舊事先不拿出來；她自己說起就照常
    const loaded = options?.asOf === undefined ? withoutResting(characterId, known, { history: options?.history?.map(msg => ({ ...msg, role: speakerRole(msg as Parameters<typeof speakerRole>[0]) })), events: options?.events, text: currentContext }, now) : known;
    // 連結功能上線前的舊記憶：閒下來時一小批一小批補連結（只寫連結，不改記憶）
    scheduleLinkBackfill(characterId, known, { reload: () => loadMemoryEntriesByType(characterId, "long_term") });
    // 核心那邊擠不下的便利貼，照一般記憶想起
    const shown = shownPins(loaded, options?.asOf ?? now, config.coreMemoryTokenBudget);
    // 過敏、不要提的每次都在核心那邊列了，這裡不再寫一次
    const listed = new Set(options?.asOf === undefined ? safetyNow(known).map(entry => entry.id) : []);
    const allLongTerm = loaded.filter(entry => !shown.has(entry.id) && !listed.has(entry.id));
    // 事件盒：整合過的盒代表整盒參與排序，被想起時再展開盒裡最相關的幾條
    const longTermEntries = recallPool(allLongTerm, unretracted(characterId, stored));
    if (longTermEntries.length === 0) return [];

    // 誰說的照角色記得的算，不照畫面上的位置（現實橋、自訂 App 可以分開設）；旁白不算誰說的
    const spoken = options?.history?.map(msg => ({ ...msg, role: speakerRole(msg as Parameters<typeof speakerRole>[0]) }));
    const quietTurn = spoken && options?.answeringNow ? readQuietTurn(spoken) : { kind: "normal" as const };
    if (quietTurn.kind === "quiet") return quietMemories(characterId, longTermEntries, allLongTerm, config, now);
    // 短句是在回前面那件事：拿那一兩句去找
    const history = spoken && quietTurn.kind === "answering" ? withAnsweredLines(spoken, quietTurn.lines) : spoken;
    const recallQuery = history
        ? buildRecallQuery(history)
        : options?.events?.length ? buildEventRecallQuery(options.events) : null;
    const query = recallQuery ? recallQuery.userText : buildQuery(currentContext);
    let queryEmbedding: number[] | null = null;
    let queryRoutes: Array<{ embedding: number[]; weight: number }> | undefined;
    let boosts: Record<string, number> | undefined;
    let guaranteed: string[] | undefined;
    let guaranteedCap: number | undefined;
    let floors: Record<string, number> | undefined;
    if (recallQuery && history) {
        // 點名必到：使用者最後連續說的話裡明確提到的人名、地名、物品，對得上的記憶保留名額（有上限）
        const names = (options?.participantNames ?? []).filter((name): name is string => Boolean(name?.trim()));
        const signals = extractEntitySignals(currentUserBurst(history), allLongTerm, names);
        const cap = entityGuaranteeCap(config.longTermRecallLimit);
        if (signals.length > 0 && cap > 0) {
            // 多拿一倍候選，實際收哪幾條照這次的排序決定
            guaranteed = lookupEntityCandidates(signals, longTermEntries, allLongTerm, cap * 2).map(candidate => candidate.entry.id);
            guaranteedCap = cap;
        }
        // 接著說之前的事：本機輕量索引查事件盒，分數過門檻的盒墊高分數（不呼叫模型、不算向量）
        // 索引每次都順便檢查，過期就排到閒置時重建；這次還沒建好就跳過
        const index = getBoxLightIndex(characterId, allLongTerm);
        const continuation = analyzeContinuation(history, signals.length > 0);
        if (continuation.continuing && index) {
            const poolIds = new Set(longTermEntries.map(entry => entry.id));
            const boxes = lookupBoxCandidates(index, continuation.queries);
            for (const box of boxes) {
                if (!poolIds.has(box.entry.id)) continue;
                floors ??= {};
                floors[box.entry.id] = Math.max(floors[box.entry.id] ?? 0, continuationFloor(box, continuation.score));
            }
        }
    }
    if (recallQuery) {
        // 實體：提到記憶的標籤，每個 +0.25、最多 +0.4；日期：落在提到的那段時間 +0.25（話裡有主題時，今天／最近只 +0.02）
        boosts = {};
        for (const [id, count] of entityHits(recallQuery.userText, longTermEntries)) boosts[id] = Math.min(0.4, 0.25 * count);
        for (const [id, boost] of dateBoosts(recallQuery.userText, longTermEntries, Date.now())) boosts[id] = (boosts[id] ?? 0) + boost;
    }
    const embeddingApiConfig = config.vectorRecallEnabled && query
        ? resolveAuxiliaryApiConfig("embeddingApiConfigId")
        : null;
    // 回覆路徑上向量最多等 5 秒（整批和退回單查合計），向量服務卡住就退回不用向量的排序
    const started = Date.now();
    const canEmbed = Boolean(embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig));
    if (canEmbed && recallQuery) {
        const vectors = await generateEmbeddings(recallQuery.routes.map(route => route.text), embeddingApiConfig!, { timeoutMs: RECALL_EMBEDDING_TIMEOUT_MS });
        if (vectors) queryRoutes = vectors.map((embedding, i) => ({ embedding, weight: recallQuery.routes[i].weight }));
    }
    const remaining = RECALL_EMBEDDING_TIMEOUT_MS - (Date.now() - started);
    // 整批失敗時只在剩下的時間夠（至少 1 秒）才單查一次；整批只有一路時單查也一樣，不重查
    const worthRetry = !recallQuery || recallQuery.routes.length > 1;
    if (!recallQuery && options?.sharedQueryEmbedding !== undefined) {
        queryEmbedding = options.sharedQueryEmbedding;
    } else if (canEmbed && !queryRoutes && worthRetry && remaining >= RECALL_RETRY_MIN_MS) {
        try {
            queryEmbedding = await generateEmbedding(query, embeddingApiConfig!, { timeoutMs: remaining });
        } catch {
            queryEmbedding = null;
        }
    }

    // 沒帶上的停在哪一步（只記錄，見 memory-recall-trace）
    const reported: RankReport[] = [];
    const rankOptions = {
        queryEmbedding,
        queryText: query,
        now: Date.now(),
        limit: config.longTermRecallLimit,
        tokenBudget: config.longTermTokenBudget,
        estimateTokens,
        recall: loadRecallStats(characterId),
        links: loadLinks(characterId),
        linkWeights: STYLE_MULTIPLIER[loadAssociationStyle(characterId)],
        emotion: currentEmotion(characterId, allLongTerm, now),
        rng: Math.random,
        ruminationChance: ruminationChance(loadRuminationTendency(characterId)),
        queryRoutes,
        boosts,
        floors,
        guaranteed,
        guaranteedCap,
        report: (info: RankReport) => { reported.push(info); },
    };
    const reranked = query && !options?.offline ? await rerankCandidates(longTermEntries, query, rankOptions) : null;
    const ranked = reranked ?? rankLongTermMemories(longTermEntries, rankOptions);
    const result = expandRecalledBoxes(ranked, allLongTerm, queryEmbedding ?? queryRoutes?.[0]?.embedding ?? null, config.longTermTokenBudget, estimateTokens);
    const ranking = reported.at(-1);
    if (!ranking) return result;
    const kept = new Set(usable.map(entry => entry.id));
    // 沒有盒要展開時結果就是排序那份陣列：另抄一份再掛紀錄
    return attachTrace([...result], buildTrace({
        ...ranking, reranked: Boolean(reranked), limit: config.longTermRecallLimit, budget: config.longTermTokenBudget, pool: longTermEntries.length,
        picked: ranked, held: stored.filter(entry => !kept.has(entry.id)),
    }));
}

/** 剛約好幾天內的約定，沒有線索時也排前面 */
const FRESH_PROMISE_MS = 3 * 86_400_000;
/**
 * 她只回了「嗯」「晚安」、前面也沒有在等回答的事：最近的幾條就好，剛約好的先。
 * 不查向量、不重排、不反芻（這幾步都是在找相關的事，這時候只會挑到不相干的）；便利貼放不下的照帶，不算在內。
 */
function quietMemories(characterId: string, pool: MemoryEntry[], all: MemoryEntry[], config: MemoryConfig, now: number): MemoryEntry[] {
    const floors: Record<string, number> = {};
    for (const entry of pool) if (entry.category === "promise" && now - Date.parse(entry.createdAt) < FRESH_PROMISE_MS) floors[entry.id] = 1;
    const base = { now, tokenBudget: config.longTermTokenBudget, estimateTokens, recall: loadRecallStats(characterId) };
    const pins = rankLongTermMemories(pool.filter(entry => isPinned(entry, now)), { ...base, limit: config.longTermRecallLimit });
    const rest = rankLongTermMemories(pool.filter(entry => !isPinned(entry, now)), { ...base, floors, limit: Math.min(QUIET_RECALL_LIMIT, config.longTermRecallLimit) });
    // 盒只帶經過，不再展開細節
    return expandRecalledBoxes([...pins, ...rest], all, null, 0, estimateTokens);
}

/**
 * 有設重排序 API 時：照原本規則先挑前 50 條，重排後再依條數與預算取用（反芻照舊）。
 * 沒設、失敗或逾時回傳 null，呼叫端照原本的排序。
 */
async function rerankCandidates(
    entries: MemoryEntry[],
    query: string,
    options: Parameters<typeof rankLongTermMemories>[1],
): Promise<MemoryEntry[] | null> {
    const rerankConfig = resolveRerankApiConfig();
    if (!isRerankReady(rerankConfig)) return null;
    const candidates = rankLongTermMemories(entries, { ...options, limit: RERANK_CANDIDATES, tokenBudget: Number.MAX_SAFE_INTEGER, rng: undefined, report: undefined });
    if (candidates.length < 2) return null;
    const scores = await requestRerank(rerankConfig, query, candidates.map(entry => currentContent(entry)));
    if (!scores) return null;
    // 點名必到的排最前面，重排序不會把它擠掉
    const ordered = putGuaranteedFirst(orderAfterRerank(candidates, scores, options.boosts), options.guaranteed, options.guaranteedCap);
    const picked = takeWithinBudget(ordered, options.limit, options.tokenBudget, options.estimateTokens);
    let swapped: string | undefined;
    const ruminate = options.rng ? pickRumination(entries, new Set(picked.map(entry => entry.id)), options.rng, options.ruminationChance) : null;
    if (ruminate) {
        // 點名必到的（排在最前面那幾條）不會被反芻換掉
        const named = new Set(options.guaranteed ?? []);
        const kept = new Set(picked.filter(entry => named.has(entry.id)).slice(0, options.guaranteedCap ?? named.size).map(entry => entry.id));
        const cost = (entry: MemoryEntry) => options.estimateTokens(entry.content) + 4;
        const used = picked.reduce((sum, entry) => sum + cost(entry), 0);
        const full = picked.length >= options.limit;
        let at = picked.length - 1;
        while (full && at >= 0 && kept.has(picked[at].id)) at--;
        // 換了也放不下就不換，留原本選好的
        if ((!full || at >= 0) && used - (full ? cost(picked[at]) : 0) + cost(ruminate) <= options.tokenBudget) {
            if (full) swapped = picked.splice(at, 1)[0].id;
            picked.push(ruminate);
        }
    }
    options.report?.({ by: options.queryEmbedding || options.queryRoutes?.length ? "vector" : "keyword", ordered, swapped });
    return picked;
}

/**
 * 核心記憶：手動與外部寫入的全部保留，自動整理的只取最新一版（舊版留在記憶庫可回看）。
 * 常駐認知層附在核心記憶後面一起注入。
 */
/** 補寫以前的信：只留那個時刻以前就有、之後沒改過的記憶 */
const knownBy = (entries: MemoryEntry[], asOf?: number): MemoryEntry[] => asOf === undefined ? entries : entries.filter(entry => {
    const after = (value: unknown) => typeof value === "string" && Date.parse(value) > asOf;
    if (after(entry.createdAt) || after(entry.metadata?.eventAt) || after(entry.metadata?.contentEditedAt)) return false;
    // 常駐認知一直改寫同一份：之後動過的分不出哪些是後來才知道的，整塊不帶
    return entry.type !== "cognition" || !after(entry.updatedAt);
});

export async function retrieveCoreMemoriesForPrompt(
    characterId: string,
    config: MemoryConfig,
    /** 當成是這個時刻（補寫以前的信）；不給就是現在 */
    asOf?: number,
    /** 只要便利貼和還沒兌現的約定（多人劇情裡的其他人） */
    promisesOnly = false,
    /** 有別人看得到；由 memoriesFor 填 */
    others = false,
): Promise<MemoryEntry[]> {
    const entries = knownBy(withoutRetracted(await loadEntriesForPrompt(characterId, others), changedMessages(characterId), true), asOf);
    const coreEntries = [...selectActiveCoreEntries(entries.filter(entry => entry.type === "core"))];
    const now = asOf ?? Date.now(), shown = shownPins(entries, now, config.coreMemoryTokenBudget);
    const cognition = cognitionEntriesForPrompt(entries.filter(entry => entry.type === "cognition"), new Date(now), entries.filter(entry => entry.type === "long_term"), shown);
    attachPastNotes(characterId, entries.filter(entry => entry.type === "long_term" && isPinned(entry, now)), entries, now);
    for (const list of [coreEntries, cognition]) list.forEach((entry, i) => {
        const cog = entry.type === "cognition";
        const { text, pieces, found } = noteInside(characterId, entry.content, cog ? entry.updatedAt : typeof entry.metadata?.writtenAt === "string" ? entry.metadata.writtenAt : entry.createdAt, entry.metadata?.block === "promises", cog ? /(?<=；)/ : /(?<=[。；\n])/, now);
        if (!found.length) return;
        list[i] = { ...entry, content: text, ...(entry.metadata?.parts ? { metadata: { ...entry.metadata, parts: notedParts(entry.metadata.parts as SentParts, pieces) } } : {}) };
        setSentNote(list[i], { text: "", from: found.map(item => item.id) });
    });
    const pinned = entries.filter(entry => shown.has(entry.id))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    if (pinned.length > 0) {
        const pinQuotes = quoteNotes(pinned.filter(entry => needsQuote(entry, now)), quoteNames(characterId), RECALL_QUOTE_TOTAL);
        const pins: SentParts = { head: "【近期要記得】", list: pinned.map(entry => ({ text: `${pinTextForPrompt(entry, now)}${pinQuotes.get(entry.id) ?? ""}`, ...(entry.metadata?.private === true ? { private: true as const } : {}) })) };
        const digest: MemoryEntry = {
            ...pinned[pinned.length - 1],
            id: `mem_pins_${characterId}`,
            type: "cognition",
            content: joinParts(pins),
            metadata: { pinnedEntries: pinned.map(entry => ({ id: entry.id, content: entry.content })), parts: pins },
        };
        const from = pinned.flatMap(entry => sentNoteOf(entry)?.from ?? []);
        if (from.length) setSentNote(digest, { text: "", from });
        cognition.push(digest);
    }
    if (promisesOnly) return fillByBudget(cognition.filter(entry => isPinsDigestEntry(entry) || entry.metadata?.block === "promises").reverse(), config.coreMemoryTokenBudget);
    if (coreEntries.length === 0 && cognition.length === 0) return [];

    const sorted = [...coreEntries].sort((a, b) => {
        const aDate = String(a.metadata?.eventDate ?? a.updatedAt ?? a.createdAt);
        const bDate = String(b.metadata?.eventDate ?? b.updatedAt ?? b.createdAt);
        return bDate.localeCompare(aDate);
    });

    // 便利貼先占預算（近期要記得的事不能因為核心記憶太多被擠掉），輸出順序照舊放最後
    const pinsEntry = cognition.find(isPinsDigestEntry);
    // 過敏、不要提的一定送，不跟別的搶預算
    const safety = cognition.filter(entry => entry.metadata?.block === SAFETY_BLOCK);
    const rest = [...sorted, ...cognition.filter(entry => entry !== pinsEntry && !safety.includes(entry))];
    if (!pinsEntry) return [...safety, ...fillByBudget(rest, config.coreMemoryTokenBudget)];
    const picked = fillByBudget([pinsEntry, ...rest], config.coreMemoryTokenBudget);
    return [...safety, ...(picked[0] && isPinsDigestEntry(picked[0]) ? [...picked.slice(1), picked[0]] : picked)];
}

/** 後來改口的說明接進去之後，一條一條的那份也照著換（說明一律接在「；」前面，見 noteInside） */
function notedParts({ head, list }: SentParts, pieces: ReadonlyArray<{ was: string; now: string }>): SentParts {
    let next = 0;
    return { head, list: list.map((part, i) => {
        const front = `${i ? "" : head}${part.pre ?? ""}`, end = i < list.length - 1 ? "；" : "";
        let left = front.length + part.text.length + end.length, text = "";
        while (left > 0 && next < pieces.length) { left -= pieces[next].was.length; text += pieces[next].now; next += 1; }
        return { ...part, text: text.slice(front.length, text.length - end.length) };
    }) };
}

/** 想起的那幾條附原話，全部加起來最多幾個字 */
const RECALL_QUOTE_TOTAL = 600;
/** 過敏、不要提的、約定、更正過的：記反了照原話看得出來 */
function attachQuotes(characterId: string, entries: readonly MemoryEntry[], now = Date.now()): void {
    const notes = quoteNotes(entries.filter(entry => needsQuote(entry, now)), quoteNames(characterId), RECALL_QUOTE_TOTAL);
    for (const entry of entries) { const quote = notes.get(entry.id); if (quote) setSentNote(entry, { text: "", from: [], ...sentNoteOf(entry), quote }); }
}
const quoteNames = (characterId: string) => ({ user: memoryUserName(characterId), me: loadCharacters().find(character => character.id === characterId)?.name ?? "" });

/** 這次放得進核心區的便利貼：一張一張算，快到期的先放；放不下的不會連累其他張 */
function shownPins(entries: MemoryEntry[], now: number, budget: number): Set<string> {
    const pins = entries.filter(entry => entry.type === "long_term" && isPinned(entry, now))
        .sort((a, b) => (pinnedUntilOf(a) ?? 0) - (pinnedUntilOf(b) ?? 0) || a.createdAt.localeCompare(b.createdAt));
    const shown = new Set<string>();
    let used = estimateTokens("【近期要記得】") + 4;
    for (const entry of pins) {
        const cost = estimateTokens(`${pinTextForPrompt(entry, now)}；`);
        if (used + cost > budget) continue;
        shown.add(entry.id);
        used += cost;
    }
    return shown;
}

/** 便利貼說到「明天、下週三、12/29」時，附上算好的日期和還有幾天；隔天起再附記下的日子。只改送出的文字，不改存檔。 */
export function pinTextForPrompt(entry: MemoryEntry, now: number): string {
    return `${datedPinText(entry, now)}${howKnownNote(entry)}${sentNoteOf(entry)?.text ?? ""}`;
}

function datedPinText(entry: MemoryEntry, now: number): string {
    const content = currentContent(entry);
    // 她改過日期的，照改過的那天算「明天」
    const at = new Date(entry.metadata?.dateEditedAt && typeof entry.metadata.eventAt === "string" ? entry.metadata.eventAt : entry.createdAt);
    if (!Number.isFinite(at.getTime())) return content;
    const zone = normalizeTimeZone(loadCharacters().find(character => character.id === entry.characterId)?.timeZone) || getSystemTimeZone();
    const days = dayNote(content, at, new Date(now), zone);
    const [noted, today] = [zonedDay(at, zone), zonedDay(new Date(now), zone)];
    if (days) return noted === today ? `${content}${days}` : `${content}（${Number(noted.slice(5, 7))}/${Number(noted.slice(8))} 記的；${days.slice(1)}`;
    if (noted === today) return content;
    if (!/今天|今晚|今早|明天|明早|明晚|後天|昨天|這週|本週|下週|這禮拜|下禮拜|下星期|這星期|週末|這個月|下個月/.test(content)) return content;
    if (/\d{1,2}\/\d{1,2}|\d{1,2}月\d{1,2}/.test(content)) return content;
    return `${content}（${Number(noted.slice(5, 7))}/${Number(noted.slice(8))} 記的）`;
}

/** 便利貼那一條（retrieveCoreMemoriesForPrompt 併進來的「近期要記得」）。 */
export function isPinsDigestEntry(entry: MemoryEntry): boolean {
    return entry.id.startsWith("mem_pins_");
}

/** 照順序放進預算；放不下的那條跳過，後面短的還有機會。 */
function fillByBudget(entries: MemoryEntry[], budget: number): MemoryEntry[] {
    const result: MemoryEntry[] = [];
    let used = 0;
    for (let entry of entries) {
        let tokens = estimateTokens(entry.content) + 4;
        // 放不下：先拿掉附的原話再試
        if (used + tokens > budget) { const plain = mapSent(entry, withoutQuotes); if (plain.content !== entry.content) { setSentNote(plain, sentNoteOf(entry)); entry = plain; tokens = estimateTokens(plain.content) + 4; } }
        if (used + tokens > budget) continue;
        result.push(entry);
        used += tokens;
    }
    return result;
}
