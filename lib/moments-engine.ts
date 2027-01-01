// lib/moments-engine.ts
// AI generation engine + background service for Moments (朋友圈).
// Handles: AI posting (scheduled), AI commenting, AI liking, memory integration.
// Prompts are assembled through the shared assemblePromptPayload() pipeline,
// ensuring full character settings, world books, long-term memory, and user persona.

import { forSharedScene } from "./memory-private-scale";
import { isAutoApiPaused } from "./auto-api-pause";
import { dropEmptyFences, unwrapModelFence } from "./model-wrap";
import { loadCharacters } from "./character-storage";
import { nextPaint } from "./next-paint";
import { recordAppRecall } from "./memory-usage-log";
import { NO_API_MESSAGE } from "./provider-error-text";
import { explainRequestFailure } from "./usage-log";
import { loadChatContacts, loadChatSessions } from "./chat-storage";
import type { Character } from "./character-types";
import {
    addMomentPost,
    addMomentComment,
    findRecentDuplicateMomentPost,
    addMomentLike,
    noteScheduledPostDone,
    loadMomentPosts,
    saveMomentPosts,
    loadMomentComments,
    getOrCreateSchedule,
    updateScheduleAfterPost,
    loadAIMomentSchedule,
    saveAIMomentSchedule,
    loadPendingReactions,
    addPendingReaction,
    removePendingReaction,
    updatePendingReaction,
    loadMomentsConfig,
    updateMomentPost,
} from "./moments-storage";
import type { MomentPost, MomentComment, PendingReaction } from "./moments-types";
import {
    filterAutoPostCharacters,
    hasAnyAutoPost,
    lastPostTimesFromPosts,
    pickRefreshPostCandidates,
} from "./moments-autopost";
import {
    resolveBinding,
    loadBindingConfig,
    loadApiConfigs,
    loadPresets,
    loadWorldBooks,
    loadRegexes,
    resolveUserIdentity,
} from "./settings-storage";
import type { PresetConfig, ApiConfig } from "./settings-types";
import { loadMemoryConfig, incrementEventCounter } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { recallForPreview } from "./prompt-preview-recall";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { maybeRunSummarization } from "./memory-summarizer";
import { assemblePromptPayload, type LLMMessage, type AssemblerInput } from "./llm-prompt-assembler";
import type { RegexConfig } from "./settings-types";
import { prepareShortTermContext } from "./short-term-assembler";
import { parseActionTags, dispatchActions } from "./action-parser";
import { momentsCareBlock, momentsRules, noteMomentsMention, type MomentsCareInput } from "./moments-care";
import { extractHiddenBlocks } from "./hidden-blocks";
import { isCharacterGone } from "./gone";
import { compareTime } from "./time-order";
import { beginMomentPhotoRun } from "./moment-photo-runs";
import { buildRecentDaysSchedule } from "./group-schedule";
import { withRecentTogether } from "./schedule-together";
import { getCustomStickerNames, getCustomStickerExample } from "./custom-sticker-storage";
import { previewMessagesForApi, sendLLMRequest } from "./chat-engine";
import { bgSetInterval } from "./bg-timer";
import { sendBrowserNotification } from "./browser-notification";
import { buildTwoLevelMomentThreads } from "./moments-comment-threading";
import { buildMomentsNowBlock } from "./moments-now";
import { extractScopedReplies } from "./moments-reply-target";
import { getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { loadRealWorldSettings } from "./real-world/types";
import { isAiSelfCharacter } from "./real-world/prompt";
import { slimBilingualRule } from "./prompt-slim";
import { DEFAULT_MOMENTS_BILINGUAL_PROMPT, resolveBilingualPrompt } from "./bilingual-prompt-defaults";
import { describeEmptyImageResult, generateImageFromConfiguredApi } from "./image-generation-service";
import { isAbortError, throwIfAborted } from "./abort-utils";
import { normalizeSimplifiedText } from "./simplified-normalizer";
import { getChatImageFromIndexedDB, saveChatImageToIndexedDB } from "./chat-asset-storage";
import {
    canCharacterSeeMomentPost,
    getVisibleMomentCommentsForCharacter,
    getVisibleMomentLikesForCharacter,
    isMomentCommentVisibleToCharacter,
    isMomentRealCharacterAllowedForPost,
    isMomentRealCharacterAllowedForViewer,
} from "./character-world-storage";

// ── Constants ──


// ── Module state ──

let started = false;
let isGenerating = false;
let cancelReactionPoll: (() => void) | null = null;
const firingSet = new Set<string>();

// ── Public API ──

export function startMomentsService() {
    if (started) return;
    started = true;
    staggerOverduePosts();
    startReactionPoll(); // unified poll handles both reactions AND scheduled posts
}

export function stopMomentsService() {
    stopReactionPoll();
    started = false;
}

// ── Scheduling ──

/** On cold start, stagger overdue posts so they don't all fire at once. */
function staggerOverduePosts() {
    const cfg = loadMomentsConfig();
    if (!hasAnyAutoPost(cfg)) return;
    const autoIds = filterAutoPostCharacters(cfg, loadChatContacts().map(c => c.characterId));
    if (autoIds.length === 0) return;

    const now = Date.now();
    // Ensure every auto-posting contact has a schedule
    for (const id of autoIds) getOrCreateSchedule(id);
    const allSchedules = loadAIMomentSchedule();
    const autoSet = new Set(autoIds);

    const overdue = allSchedules.filter(s => autoSet.has(s.characterId) && s.nextPostAfter <= now);
    if (overdue.length > 1) {
        for (let i = 0; i < overdue.length; i++) {
            overdue[i].nextPostAfter = now + (3 + i * 8 + Math.random() * 10) * 60 * 1000;
        }
        saveAIMomentSchedule(allSchedules);
    }
}

/** Called by pollPendingReactions every 5s — check if any post is due. */
function pollScheduledPosts() {
    if (isGenerating || isAutoApiPaused()) return;
    // 自動發帖預設關閉：沒有任何角色開啟時直接返回，不讀好友、不建排程、不打模型
    const cfg = loadMomentsConfig();
    if (!hasAnyAutoPost(cfg)) return;
    const autoIds = filterAutoPostCharacters(cfg, loadChatContacts().map(c => c.characterId));
    if (autoIds.length === 0) return;
    const now = Date.now();
    // 只有使用者開啟自動發帖的角色會排程（評論/點贊/手動立即發帖不受此開關影響）
    for (const characterId of autoIds) {
        const schedule = getOrCreateSchedule(characterId);
        if (schedule.nextPostAfter <= now) {
            isGenerating = true;
            triggerAIPost(characterId)
                .catch(err => console.error("[Moments] AI post error:", err))
                .finally(() => { isGenerating = false; });
            return; // one at a time
        }
    }
}

/** Queue of character IDs waiting for immediate post. Processed by the engine independently of UI. */
const immediatePostQueue: string[] = [];
let immediatePostRunning = false;
let immediatePostNow = "";

async function processImmediatePostQueue() {
    if (immediatePostRunning) return;
    immediatePostRunning = true;
    let missed = 0;
    while (immediatePostQueue.length > 0) {
        const id = immediatePostQueue.shift()!;
        immediatePostNow = id;
        isGenerating = true;
        try {
            if (!await triggerAIPost(id)) missed += 1;
        } catch (err) {
            missed += 1;
            console.error("[Moments] Immediate post error:", err);
        } finally {
            isGenerating = false;
        }
    }
    immediatePostRunning = false;
    immediatePostNow = "";
    // Notify UI globally
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("moments-immediate-post-done"));
        window.dispatchEvent(new CustomEvent("global-notice", { detail: missed ? `有 ${missed} 則朋友圈沒寫成，想要的話再按一次` : "朋友圈已發文" }));
    }
}

/** Trigger immediate posts for one or more characters. Runs in background, survives UI unmount. */
export function triggerImmediatePost(characterIds: string | string[]): void {
    const ids = Array.isArray(characterIds) ? characterIds : [characterIds];
    // 這一位已經在寫或在排隊：離開再回來又按一次，不多送一次
    immediatePostQueue.push(...ids.filter(id => id !== immediatePostNow && !immediatePostQueue.includes(id)));
    processImmediatePostQueue();
}

/**
 * 使用者在朋友圈手動刷新：替「沒開自動發帖」的好友最多生成一則新動態。
 * 挑最久沒發帖的（一小時內發過的不算）；已有發帖在跑就不再排，避免連按堆疊。
 * 回傳這次排進去的角色 ID；沒有可生成的回傳空陣列。
 */
export function triggerRefreshPost(): string[] {
    if (isMomentsPostGenerating()) return [];
    const contactIds = loadChatContacts().map(c => c.characterId);
    if (contactIds.length === 0) return [];
    const picked = pickRefreshPostCandidates(
        contactIds,
        loadMomentsConfig(),
        lastPostTimesFromPosts(loadMomentPosts()),
        Date.now(),
    );
    if (picked.length > 0) triggerImmediatePost(picked);
    return picked;
}

/** 排程發帖、手動刷新或立即發帖是否還在生成中（給介面顯示狀態用）。 */
export function isMomentsPostGenerating(): boolean {
    return isGenerating || immediatePostRunning || immediatePostQueue.length > 0;
}

// ── Assembler Input Resolution ──

type AssemblerResult = {
    input: AssemblerInput;
    apiConfig: ApiConfig | null;
    preset: PresetConfig | null;
    character: Character;
};

function buildMomentsBilingualInstruction(enabled: boolean, customPrompt?: string): string {
    return resolveBilingualPrompt(enabled, customPrompt, DEFAULT_MOMENTS_BILINGUAL_PROMPT);
}

/**
 * Resolve all inputs needed for assemblePromptPayload(), following the same
 * Binding follows the "chat" slot directly — moments shares chat's config.
 */
/** 路人留言、回覆：只看得到朋友圈，私聊、行程、兩個人的 App 紀錄都拿掉。 */
export function publicMomentsOnly(context: Pick<ReturnType<typeof prepareShortTermContext>, "recentBlocks" | "unifiedRecentItems">) {
    const unifiedRecentItems = context.unifiedRecentItems.filter(item => item.kind === "event" && item.sourceApp === "moments");
    return {
        recentBlocks: context.recentBlocks.filter(block => block.tag === "recent_moments"),
        unifiedRecentItems,
        // 世界書也只照朋友圈的內容觸發
        wbActivationContext: unifiedRecentItems.slice(-10).map(item => item.kind === "event" ? item.text : "").join("\n"),
    };
}

async function resolveAssemblerInput(
    characterId: string,
    task: "post" | "comment" | "npc" | "npc_reply" | "reply",
    /** 這次要回應的朋友圈與評論（舊到新）：想起記憶、觸發世界書都要照它，不只看最近的動態 */
    focus: string[] = [],
    /** 真的要生成才算「被想起」；預覽提示詞不算 */
    countRecall = false,
    /** 提示詞檢視用不連線的那份 */ recall = retrieveMemoriesForPrompt,
): Promise<AssemblerResult | null> {
    await nextPaint(); // 先讓「生成中」畫出來
    const chars = loadCharacters();
    const character = chars.find(c => c.id === characterId);
    if (!character) return null;

    // 1. Resolve binding: use moments slot (falls back to global defaults if no override)
    const bindings = loadBindingConfig();
    const activeSlot = resolveBinding(bindings, characterId, "moments");

    // 2. Load API config
    let apiConfig: ApiConfig | null = null;
    if (activeSlot.apiConfigId) {
        const apiConfigs = loadApiConfigs();
        apiConfig = apiConfigs.find(c => c.id === activeSlot.apiConfigId) ?? null;
    }

    // 3. Load preset (fallback to built-in)
    const presets = loadPresets();
    let preset = activeSlot.presetId ? presets.find(p => p.id === activeSlot.presetId) ?? null : null;
    if (!preset) preset = presets.find(p => p.builtIn) ?? null;

    // 4. Load world books
    const allWorldBooks = loadWorldBooks();
    const worldBooks = (activeSlot.worldBookIds || [])
        .map(id => allWorldBooks.find(w => w.id === id))
        .filter(Boolean) as typeof allWorldBooks;

    // 5. Load regexes
    const allRegexes = loadRegexes();
    const regexes = (activeSlot.regexIds || [])
        .map(id => allRegexes.find(r => r.id === id))
        .filter(Boolean) as typeof allRegexes;

    // 6. Resolve user identity via binding cascade
    const userIdentity = resolveUserIdentity(characterId, "chat");

    // 7. Load long-term memories (NPC doesn't share the character's memory)
    let coreMemories = "";
    let longTermMemories = "";
    const memConfig = loadMemoryConfig();
    // 路人是別人：不帶角色的記憶，也看不到你們的私聊和只有兩個人的紀錄
    const isNPC = task === "npc" || task === "npc_reply";
    if (!isNPC) {
        try {
            // 朋友圈其他角色看得到：私下親密的不帶
            const coreResultsPromise = retrieveCoreMemoriesForPrompt(characterId, memConfig).then(forSharedScene);
            // Use native timeline as retrieval context (same cross-app data as short-term memory)
            const { wbActivationContext: recentCtx, recallEvents } = prepareShortTermContext(characterId, "moments");
            // 留言、回覆時，正在看的那條朋友圈放在最後（最新）：她發「期末考前睡不著」，想起的要是考試的約定，
            // 不是最近私聊的雜事；那條朋友圈也可能是幾天前的，不在最近的動態裡
            const events = [...recallEvents, ...focus];
            const ctx = [recentCtx, ...focus].filter(s => s.trim()).join("\n");
            const [coreResults, results] = await Promise.all([
                coreResultsPromise,
                ctx.trim()
                    ? recall(characterId, ctx, memConfig, { events }).then(forSharedScene)
                    : Promise.resolve([]),
            ]);
                coreMemories = formatCoreMemories(coreResults);
            longTermMemories = formatLongTermMemories(results);
            if (countRecall) recordAppRecall(characterId, results);
        } catch (err) {
            console.warn("[Moments] Memory retrieval failed:", err);
        }
    }

    // 8. Determine appTags based on task type (tag-based filtering replaces prompt_order cloning)
    const taskTagMap: Record<string, string[]> = {
        post: ["moments", "post"],
        comment: ["moments", "comment"],
        reply: ["moments", "reply"],
        npc: ["moments", "npc"],
        npc_reply: ["moments", "npc_reply"],
    };
    const appTags = taskTagMap[task] ?? ["moments"];
    const momentsConfig = loadMomentsConfig();
    const bilingualRule = buildMomentsBilingualInstruction(
        momentsConfig.bilingualTranslationEnabled === true,
        momentsConfig.bilingualTranslationPrompt,
    );
    // 路人留言看不出會用什麼語言，照送完整的；角色不會用到外語就送短版
    const chatBilingualInstruction = isNPC ? bilingualRule
        : slimBilingualRule(bilingualRule, "moments", { speakers: [character], user: userIdentity, books: worldBooks, history: focus.map(content => ({ content })) });

    // 9. Build AssemblerInput — unified short-term context
    const shortTerm = prepareShortTermContext(characterId, "moments");
    const { recentBlocks, wbActivationContext, unifiedRecentItems } = isNPC ? publicMomentsOnly(shortTerm) : shortTerm;

    // Calendar schedule (NPC doesn't get character's schedule)
    const scheduleSummary = isNPC ? undefined : withRecentTogether(characterId, buildRecentDaysSchedule(characterId), undefined, { post: true });

    const input: AssemblerInput = {
        character,
        history: [],
        preset,
        worldBooks,
        regexes,
        userIdentity,
        appId: "moments",
        appTags,
        coreMemories,
        longTermMemories,
        scheduleSummary,
        worldBookActivationContext: [wbActivationContext, ...focus].filter(s => s.trim()).join("\n"),
        activateAllWorldBooks: false,
        chatBilingualInstruction,
        recentBlocks,
        unifiedRecentItems,
        customStickerNames: getCustomStickerNames(characterId),
        customStickerExample: getCustomStickerExample(characterId),
        // NPC 任務不是以角色身分發言，不套本體說明
        skipAiSelfBlock: isNPC,
        // 角色自己寫的由 momentsCareBlock 放；路人不知道你們的約定
        skipRestedTopics: true,
        // 角色自己發朋友圈、留言：帶現實世界（所在地、天氣），範例不再寫死地名
        includeRealWorld: !isNPC,
    };

    return { input, apiConfig, preset, character };
}

// ── AI Post Generation ──

/** 回傳有沒有真的寫出一則（重複內容不算沒寫成） */
async function triggerAIPost(characterId: string): Promise<boolean> {
    isGenerating = true;
    // Always update schedule first to prevent retry storms on failure
    updateScheduleAfterPost(characterId);
    try {
        const resolved = await resolveAssemblerInput(characterId, "post", [], true);
        if (!resolved) return false;

        const { input, apiConfig, preset, character } = resolved;
        if (!apiConfig) {
            console.warn("[Moments] No API config for", character.name);
            return false;
        }

        // Assemble prompt via shared pipeline
        const llmMessages = assemblePromptPayload(input);
        const ownPosts = ownRecentPostsBlock(characterId, llmMessages);
        const nowMsg = momentsNowMessage(character, llmMessages);
        llmMessages.push({ role: "system", content: momentsCareBlock(careInput(character, input)) });
        if (ownPosts) llmMessages.push({ role: "system", content: ownPosts });
        if (nowMsg) llmMessages.push(nowMsg);

        // Append trigger instruction
        llmMessages.push({
            role: "user",
            content: "請發一條朋友圈。",
            _debugMeta: { marker: "moments_trigger" },
        });

        const responseText = await callLLM(
            apiConfig,
            preset,
            llmMessages,
            character.name,
            input.regexes,
            input.appTags,
            input.userIdentity?.name,
        ).catch(() => null);
        if (!responseText || isCharacterGone(characterId)) return false;

        // 心裡想的先拿掉：不發出去，裡面寫的動作也不做
        const { cleanText: postText, actions } = parseActionTags(closeMomentBlock(extractHiddenBlocks(responseText).cleaned));
        if (actions.length > 0) {
            dispatchActions(actions, { characterId, sourceEngine: "moments" })
                .catch(err => console.warn("[Moments] Action dispatch failed:", err));
        }
        // [朋友圈] 區塊已經由動作發出去了；區塊外多寫的話不再變成第二則
        if (actions.some(action => action.type === "朋友圈")) {
            noteScheduledPostDone(characterId);
            return true;
        }

        const parsed = parseMomentPostResponse(postText);
        if (!parsed) return false;

        // 內容去重：生圖前先判重，命中直接丟棄（防止同一內容經多路徑重複入庫）
        if (findRecentDuplicateMomentPost({
            authorType: "character",
            authorId: characterId,
            content: parsed.content,
            photoDescription: parsed.photoDescription,
        })) {
            console.warn(`[Moments] SKIP duplicate AI post from ${character.name}`);
            return true;
        }

        const contacts = loadChatContacts();
        const visibility = contacts.map(c => c.characterId);

        // 先入庫再生圖：帖子立即可見，生圖慢/超時/頁面被殺都不會丟帖
        const post = addMomentPost({
            authorType: "character",
            authorId: characterId,
            content: parsed.content,
            photoDescription: parsed.photoDescription,
            photoUseReferenceImage: parsed.photoUseReferenceImage === true,
            photoGenerationStatus: parsed.photoDescription ? "pending" : undefined,
            visibility,
        });
        if (!post) {
            console.warn(`[Moments] SKIP duplicate AI post from ${character.name}`);
            return true;
        }
        noteScheduledPostDone(characterId);

        if (parsed.photoDescription) {
            attachMomentPhotoInBackground(post.id, parsed.photoDescription, characterId, parsed.photoUseReferenceImage === true);
        }

        // Increment event counter for auto-summarization (native data read at summarization time)
        incrementEventCounter(characterId);
        maybeRunSummarization(characterId, character.name)
            .catch(err => console.warn("[Moments] Summarization check failed:", err));

        noteMomentsMention(careInput(character, input), parsed.content);
        dispatchMomentsUpdated();
        // Character's post → NPC reactions (not other main characters)
        generateNPCReactions(post, character);
        return true;

    } finally {
        isGenerating = false;
    }
}

/** Called when user publishes a post — trigger AI reactions. */
export function onUserPost(post: MomentPost): void {
    triggerAIReactionsForPost(post, "user");
}

// ── NPC Reactions (for character posts) ──

function generateNPCReactions(
    post: MomentPost,
    _character: Character,
): void {
    // Persist task to localStorage — survives refresh.
    const cfg = loadMomentsConfig();
    const delay = (cfg.npcReactionDelayMin + Math.random() * cfg.npcReactionDelayMin) * 60 * 1000;
    addPendingReaction({
        type: "npc_reaction",
        postId: post.id,
        characterId: _character.id,
        fireAt: Date.now() + delay,
    });
}

/** Build the LLM messages for NPC reactions using full prompt assembly pipeline. */
async function buildNPCReactionMessages(
    asked: MomentPost,
    character: Character,
): Promise<{ post: MomentPost; messages: LLMMessage[]; apiConfig: ApiConfig | null; preset: PresetConfig | null; regexes: RegexConfig[]; appTags?: string[]; userName?: string } | null> {
    const resolved = await resolveAssemblerInput(character.id, "npc", [], true);
    const post = latestPost(asked);
    if (!resolved || !post) return null;

    const { input, apiConfig, preset } = resolved;

    // Assemble via shared pipeline (full world book + character context)
    const llmMessages = assemblePromptPayload(input);

    llmMessages.push({ role: "system", content: momentsRules() });
    llmMessages.push(await buildMomentSnapshotMessage(post, character.id, apiConfig, "npc_reaction_post"));

    return {
        post,
        messages: llmMessages,
        apiConfig,
        preset,
        regexes: input.regexes,
        appTags: input.appTags,
        userName: input.userIdentity?.name,
    };
}

/** 模型沒回：要給她看原因的會記在那則貼文下面，其他的算了 */
class MomentsCallError extends Error {}

async function callLLM(
    config: ApiConfig,
    preset: PresetConfig | null,
    messages: LLMMessage[],
    characterName: string,
    regexes?: RegexConfig[],
    appTags?: string[],
    userName?: string,
): Promise<string> {
    let text = "";
    try {
        // 整份回覆包在 ``` 裡的先拆掉，不然反引號會留在貼文和留言上
        text = unwrapModelFence(await sendLLMRequest(
            config,
            preset,
            messages,
            regexes ?? [],
            { characterName, userName },
            { appId: "moments", appTags },
        ));
    } catch (err) {
        console.warn(`[Moments] LLM call failed for ${characterName}:`, err);
        throw new MomentsCallError(explainRequestFailure(err));
    }
    if (!text.trim()) throw new MomentsCallError("模型沒有回內容");
    return text;
}

/** Single LLM call to generate both NPC comments and NPC likes for a character's post. */
async function generateNPCReactionsViaLLM(
    asked: MomentPost,
    character: Character,
): Promise<void> {
    const result = await buildNPCReactionMessages(asked, character);
    if (!result) return;

    const { post, messages, apiConfig, preset, regexes, appTags, userName } = result;
    if (!apiConfig) return;

    const rawResponse = await callLLM(apiConfig, preset, messages, `NPC-for-${character.name}`, regexes, appTags, userName);
    if (!rawResponse || isCharacterGone(character.id) || !momentPostExists(post.id)) return;
    assertStillSaid(post, rawResponse);

    // 簡體 NPC 標籤（[NPC点赞]/[NPC评论]、回复）先正規化為繁體，否則讚／留言靜默消失。
    // 動作標籤（[訊息]/[群訊息]…）同時剝掉再解析：NPC 回應不派發動作，
    // 夾帶的動作不得存進留言（顯示層另有防禦，此處保證新留言不再存壞）。
    const responseText = parseActionTags(normalizeSimplifiedText(rawResponse), { ignoreHeader: OWN_REPLY_HEADER_RE }).cleanText;

    const chars = loadCharacters();
    const userDisplayName = getUserName(character.id);
    const findCharacterByName = (name: string) => {
        const normalized = normalizeIdentityName(name);
        if (!normalized) return undefined;
        const same = chars.filter(c => normalizeIdentityName(c.name) === normalized);
        // 同名的先認看得到這則的那位
        return same.find(c => canCharacterSeeMomentPost(post, c.id)) ?? same[0];
    };
    const resolveGeneratedMomentActor = (name: string, npcIdPrefix: string) => {
        const matchedCharacter = findCharacterByName(name);
        if (matchedCharacter) {
            return {
                actor: {
                    authorType: "character" as const,
                    authorId: matchedCharacter.id,
                },
                displayName: matchedCharacter.name,
            };
        }
        return {
            actor: {
                authorType: "npc" as const,
                authorId: `${npcIdPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                authorName: name,
            },
            displayName: name,
        };
    };
    const hasSameLike = (likes: MomentPost["likes"], actor: ReturnType<typeof resolveGeneratedMomentActor>["actor"]): boolean => (
        likes.some(like => {
            if (actor.authorType === "character") {
                return like.authorType === "character" && like.authorId === actor.authorId;
            }
            return like.authorType === "npc"
                && normalizeIdentityName(like.authorName || "") === normalizeIdentityName(actor.authorName);
        })
    );
    const isGeneratedActorAllowed = (actor: ReturnType<typeof resolveGeneratedMomentActor>["actor"]): boolean => {
        if (actor.authorType !== "character") return true;
        if (post.authorType === "character" && actor.authorId === post.authorId) {
            console.warn("[Moments] Skipping NPC-generated reaction by the post author character.");
            return false;
        }
        // 看不到這則的人不能按讚、留言
        return isMomentRealCharacterAllowedForPost(post, actor.authorId, character.id) && canCharacterSeeMomentPost(post, actor.authorId);
    };

    // Parse NPC likes
    const likeMatch = npcBlock(responseText, "點[贊讚]");
    if (likeMatch) {
        const likeNames = likeMatch.split(/[,，、\n]/).map(n => n.trim()).filter(Boolean);
        const posts = loadMomentPosts();
        const p = posts.find(pp => pp.id === post.id);
        if (p) {
            for (const name of likeNames) {
                const { actor } = resolveGeneratedMomentActor(name, "npc_like");
                if (!isGeneratedActorAllowed(actor)) continue;
                if (hasSameLike(p.likes, actor)) continue;
                p.likes.push({
                    ...actor,
                    createdAt: new Date().toISOString(),
                });
            }
            saveMomentPosts(posts);
        }
    }

    // Parse NPC comments (supports "暱稱: 內容" and "暱稱 回覆 被回覆者: 內容")
    const commentBlock = npcBlock(responseText, "評論");

    const npcCommentsCreated: MomentComment[] = [];

    if (commentBlock) {
        // Collect all NPC comment IDs created in this batch for cross-referencing replies
        const npcNameToCommentId = new Map<string, string>();
        const characterReplyTargetNames = new Set<string>();
        // Also map existing comment authors for reply resolution
        const existingComments = getVisibleMomentCommentsForCharacter(post, character.id, loadMomentComments(post.id));
        for (const ec of existingComments) {
            const ecName = ec.authorType === "user"
                ? userDisplayName
                : ec.authorType === "npc"
                    ? (ec.authorName || "")
                    : (chars.find(ch => ch.id === ec.authorId)?.name ?? "");
            if (ecName && !(ec.authorType === "npc" && normalizeIdentityName(ecName) === normalizeIdentityName(userDisplayName))) {
                npcNameToCommentId.set(ecName, ec.id);
            }
            if (ec.authorType === "character" && ecName) characterReplyTargetNames.add(ecName);
        }
        /** 記下這個名字的留言給後面的人回；路人剛好跟她同名的不記，不然會變成在回她 */
        const rememberName = (name: string, comment: MomentComment) => {
            if (comment.authorType === "npc" && normalizeIdentityName(name) === normalizeIdentityName(userDisplayName)) return;
            npcNameToCommentId.set(name, comment.id);
        };
        // Also map the post author's character name
        const postCharName = chars.find(c => c.id === post.authorId)?.name;
        if (postCharName) {
            if (!npcNameToCommentId.has(postCharName)) npcNameToCommentId.set(postCharName, "");
            characterReplyTargetNames.add(postCharName);
        }
        const resolveNpcReplyTarget = (replyToName: string): {
            replyToCommentId?: string;
            replyToAuthorId: string;
            replyToAuthorType: "user" | "character" | "npc";
            replyToAuthorName: string;
        } | null => {
            const targetName = replyToName.trim();
            if (!targetName) return null;
            const replyToCommentId = npcNameToCommentId.get(targetName) || undefined;
            if (normalizeIdentityName(targetName) === normalizeIdentityName(userDisplayName)) {
                if (!replyToCommentId) {
                    console.warn(`[Moments] Skipping NPC reply to user without existing target: "${targetName}"`);
                    return null;
                }
                return {
                    replyToCommentId,
                    replyToAuthorId: "user",
                    replyToAuthorType: "user",
                    replyToAuthorName: targetName,
                };
            }
            const replyChar = findCharacterByName(targetName);
            if (replyChar) {
                if (post.authorType === "character" && replyChar.id === post.authorId) {
                    console.warn(`[Moments] Skipping NPC reply to post author character: "${targetName}"`);
                    return null;
                }
                if (!isMomentRealCharacterAllowedForPost(post, replyChar.id, character.id)) {
                    console.warn(`[Moments] Pruned NPC reply to cross-world character: "${targetName}"`);
                    return null;
                }
                if (!characterReplyTargetNames.has(targetName)) {
                    console.warn(`[Moments] Skipping NPC reply to real character without existing target: "${targetName}"`);
                    return null;
                }
                return {
                    replyToCommentId,
                    replyToAuthorId: replyChar.id,
                    replyToAuthorType: "character",
                    replyToAuthorName: targetName,
                };
            }
            if (!replyToCommentId) {
                console.warn(`[Moments] Skipping NPC reply to non-existent commenter: "${targetName}"`);
                return null;
            }
            return {
                replyToCommentId,
                replyToAuthorId: targetName,
                replyToAuthorType: "npc",
                replyToAuthorName: targetName,
            };
        };

        const lines = commentBlock.split("\n").map(l => l.trim()).filter(Boolean);
        const npcCommentBatchStart = Date.now();
        let npcCommentBatchOffset = 0;
        const nextNpcCommentCreatedAt = () => new Date(npcCommentBatchStart + npcCommentBatchOffset++).toISOString();
        for (const line of lines) {
            // Try "暱稱 回覆 被回覆者: 內容" format first
            const replyMatch = line.match(/^(.+?)\s+回覆\s+(.+?)\s*[:：]\s*(.+)$/);
            if (replyMatch) {
                const name = replyMatch[1].trim();
                const replyToName = replyMatch[2].trim();
                const content = replyMatch[3].trim();
                if (!name || !content) continue;
                const { actor, displayName } = resolveGeneratedMomentActor(name, "npc");
                if (!isGeneratedActorAllowed(actor)) continue;

                const replyTarget = resolveNpcReplyTarget(replyToName);
                if (!replyTarget) continue;

                const newComment = addMomentComment({
                    postId: post.id,
                    ...actor,
                    content,
                    createdAt: nextNpcCommentCreatedAt(),
                    ...replyTarget,
                });
                npcCommentsCreated.push(newComment);
                rememberName(name, newComment);
                rememberName(displayName, newComment);
                if (actor.authorType === "character") characterReplyTargetNames.add(displayName);
                continue;
            }

            // Standard "暱稱: 內容" format
            const colonIdx = line.indexOf(":");
            const colonIdx2 = line.indexOf("：");
            const idx = colonIdx >= 0 && colonIdx2 >= 0
                ? Math.min(colonIdx, colonIdx2)
                : Math.max(colonIdx, colonIdx2);

            if (idx <= 0) continue;

            const name = line.slice(0, idx).trim();
            let content = line.slice(idx + 1).trim();
            if (!name || !content) continue;
            const { actor, displayName } = resolveGeneratedMomentActor(name, "npc");
            if (!isGeneratedActorAllowed(actor)) continue;

            // Check for inline [回覆 xxx] tag
            let inlineReplyName: string | undefined;
            const inlineMatch = content.match(/\[回覆\s+(.+?)\]\s*/);
            if (inlineMatch) {
                inlineReplyName = inlineMatch[1].trim();
                content = content.replace(inlineMatch[0], "").replace(/\[\/回覆[）)\]]*\]?/g, "").trim();
                if (!content) continue;
            }

            // Build reply fields if [回覆 xxx] was found
            const replyFields: Record<string, unknown> = {};
            if (inlineReplyName) {
                const replyTarget = resolveNpcReplyTarget(inlineReplyName);
                if (!replyTarget) continue;
                Object.assign(replyFields, replyTarget);
            }

            const newComment = addMomentComment({
                postId: post.id,
                ...actor,
                content,
                createdAt: nextNpcCommentCreatedAt(),
                ...replyFields,
            } as Parameters<typeof addMomentComment>[0]);
            npcCommentsCreated.push(newComment);
            rememberName(name, newComment);
            rememberName(displayName, newComment);
            if (actor.authorType === "character") characterReplyTargetNames.add(displayName);
        }
    }

    dispatchMomentsUpdated();

    // Trigger character reply if NPC comments were added
    if (npcCommentsCreated.length > 0) {
        triggerCharacterReplyIfNeeded(post, npcCommentsCreated);
    }
}

// ── AI Reactions (for user posts) ──

function triggerAIReactionsForPost(post: MomentPost, excludeAuthorId: string): void {
    const chars = loadCharacters();
    const contacts = loadChatContacts();

    const visibleChars = contacts
        .filter(c => post.visibility.includes(c.characterId) && c.characterId !== excludeAuthorId)
        .map(c => ({
            contact: c,
            char: chars.find(ch => ch.id === c.characterId),
        }))
        .filter(c => c.char) as { contact: typeof contacts[0]; char: Character }[];

    // Collect who will comment
    const cfg = loadMomentsConfig();
    const commenters: Character[] = [], likers: Character[] = [];
    for (const { char } of visibleChars) {
        if (Math.random() < cfg.commentProb) commenters.push(char);
        // 留言的人到時候自己再決定要不要按讚；不留言的也可能只按讚（不用問模型）
        else if (Math.random() < cfg.likeProb) likers.push(char);
    }
    for (const char of likers) {
        addPendingReaction({ type: "ai_like", postId: post.id, characterId: char.id, fireAt: Date.now() + (cfg.firstCommentDelaySec + Math.random() * cfg.firstCommentDelaySec) * 1000 });
    }

    // Persist tasks to localStorage — survives refresh.
    if (commenters.length > 0) {
        let fireAt = Date.now() + (cfg.firstCommentDelaySec + Math.random() * cfg.firstCommentDelaySec) * 1000;
        for (const char of commenters) {
            addPendingReaction({
                type: "ai_comment",
                postId: post.id,
                characterId: char.id,
                fireAt,
            });
            fireAt += (cfg.commentGapSec + Math.random() * cfg.commentGapSec * 2) * 1000;
        }
    }
}

/** 等模型的時候貼文可能已經刪掉 */
const momentPostExists = (postId: string): boolean => loadMomentPosts().some(post => post.id === postId);
/** 找記憶的時候改過的，照改好的送出去；刪掉的回 undefined，不送 */
const latestPost = (post: MomentPost): MomentPost | undefined => loadMomentPosts().find(item => item.id === post.id);
const wordsOnly = (text = ""): string => text.replace(/[\s\p{P}\p{S}]/gu, "");
/** 改掉的那幾個字（連續三個字以上，本來就很短的看整段）回來的話裡還寫著 */
function repeatsRemoved(before: string | undefined, after: string | undefined, reply: string): boolean {
    const old = wordsOnly(before), now = wordsOnly(after), size = Math.min(3, old.length);
    if (!size || old === now) return false;
    for (let i = 0; i + size <= old.length; i += 1) { const piece = old.slice(i, i + size); if (!now.includes(piece) && reply.includes(piece)) return true; }
    return false;
}
/** 送出去以後貼文（或在回的那幾則留言）改過，回來的話又寫到改掉的字：不放上去。沒寫到的照放，不浪費那次呼叫 */
function assertStillSaid(post: MomentPost, response: string, asked: readonly MomentComment[] = []): void {
    const reply = wordsOnly(response);
    const now = latestPost(post), comments = loadMomentComments(post.id);
    const changed = (now && (["content", "photoDescription", "location"] as const).some(key => repeatsRemoved(post[key], now[key], reply)))
        || asked.some(comment => { const later = comments.find(item => item.id === comment.id); return later && repeatsRemoved(comment.content, later.content, reply); });
    if (changed) throw new MomentsCallError("內容改過了，這次寫到改掉的字，沒有放上去");
}

async function generateAIComment(asked: MomentPost, character: Character): Promise<boolean> {
    const resolved = await resolveAssemblerInput(character.id, "comment", momentFocusEvents(asked, character.id), true);
    const post = latestPost(asked);
    if (!resolved || !post) return false;

    const { input, apiConfig, preset } = resolved;
    if (!apiConfig) throw new MomentsCallError(NO_API_MESSAGE);

    // Assemble prompt via shared pipeline
    const llmMessages = assemblePromptPayload(input);
    const nowMsg = momentsNowMessage(character, llmMessages);
    const care = careInput(character, input, post.authorType === "user" ? [post.content] : []);
    llmMessages.push({ role: "system", content: momentsCareBlock(care) });
    if (nowMsg) llmMessages.push(nowMsg);

    llmMessages.push(await buildMomentSnapshotMessage(post, character.id, apiConfig, "moments_post_data"));

    const responseText = await callLLM(
        apiConfig,
        preset,
        llmMessages,
        character.name,
        input.regexes,
        input.appTags,
        input.userIdentity?.name,
    );
    if (!responseText || isCharacterGone(character.id) || !momentPostExists(post.id)) return false;
    assertStillSaid(post, responseText);

    // 心裡想的先拿掉：不留出去，裡面寫的動作也不做
    const { cleanText: commentText, actions } = parseActionTags(extractHiddenBlocks(responseText).cleaned, { ignoreHeader: OWN_REPLY_HEADER_RE });
    if (actions.length > 0) {
        dispatchActions(actions, { characterId: character.id, sourceEngine: "moments" })
            .catch(err => console.warn("[Moments] Action dispatch failed:", err));
    }

    const cleaned = extractHiddenBlocks(commentText).cleaned
        .replace(/\[評論\]|\[\/評論\]/g, "")
        .replace(/^["\s]+|["\s]+$/g, "")
        .trim();

    if (!cleaned || cleaned.includes("[不回覆]")) return false;
    noteMomentsMention(care, cleaned);

    const userName = getUserName(character.id);
    const chars = loadCharacters();
    const existingComments = getVisibleMomentCommentsForCharacter(post, character.id, loadMomentComments(post.id));

    // Check if the AI wants to reply to a specific commenter: [回覆 暱稱] 內容
    const replyMatch = /^\[回覆\s*(.+?)\]\s*(.+)/s.exec(cleaned);
    if (replyMatch) {
        const replyToName = replyMatch[1].trim();
        const replyContent = replyMatch[2].replace(/\[\/回覆[）)\]]*\]?/g, "").trim();
        if (replyContent) {
            let replyToAuthorType: "user" | "character" | "npc" = "npc";
            let replyToAuthorId = replyToName;
            let replyToCommentId: string | undefined;

            if (replyToName === userName) {
                replyToAuthorType = "user";
                replyToAuthorId = "user";
            } else {
                const replyChar = chars.find(c => c.name === replyToName);
                if (replyChar?.id === character.id) return false; // 不回自己
                if (replyChar) {
                    if (!isMomentRealCharacterAllowedForViewer(character.id, replyChar.id)) {
                        console.warn(`[Moments] Skipping AI comment reply to cross-world character: "${replyToName}"`);
                        return false;
                    }
                    replyToAuthorType = "character";
                    replyToAuthorId = replyChar.id;
                }
            }

            // Find the latest comment by this person
            const byName = (type?: MomentComment["authorType"]) => existingComments
                .slice()
                .reverse()
                .find(c => {
                    if (type && c.authorType !== type) return false;
                    const cName = c.authorType === "user"
                        ? userName
                        : c.authorType === "npc"
                            ? c.authorName!
                            : (chars.find(ch => ch.id === c.authorId)?.name ?? "");
                    return cName === replyToName;
                });
            const latestByTarget = byName(replyToAuthorType) ?? byName();
            if (latestByTarget) {
                replyToCommentId = latestByTarget.id;
                // 是誰照那則留言記的，不只看名字：路人可能跟她同名
                replyToAuthorType = latestByTarget.authorType;
                replyToAuthorId = latestByTarget.authorId;
            }

            addMomentComment({
                postId: post.id,
                authorType: "character",
                authorId: character.id,
                content: replyContent,
                replyToCommentId,
                replyToAuthorId,
                replyToAuthorType,
                replyToAuthorName: replyToName,
            });
        } else {
            return false;
        }
    } else {
        addMomentComment({
            postId: post.id,
            authorType: "character",
            authorId: character.id,
            content: cleaned,
        });
    }

    // Increment event counter for auto-summarization (native data read at summarization time)
    incrementEventCounter(character.id);
    maybeRunSummarization(character.id, character.name)
        .catch(err => console.warn("[Moments] Summarization check failed:", err));

    dispatchMomentsUpdated();
    return true;
}

async function generateTargetedNPCReply(
    asked: MomentPost,
    character: Character,
    askedComment: MomentComment,
    targetNpcName: string,
): Promise<boolean> {
    const resolved = await resolveAssemblerInput(character.id, "npc_reply", [], true);
    const post = latestPost(asked), triggeringComment = loadMomentComments(asked.id).find(comment => comment.id === askedComment.id);
    if (!resolved || !post || !triggeringComment) return false;

    const { input, apiConfig, preset } = resolved;
    if (!apiConfig) throw new MomentsCallError(NO_API_MESSAGE);

    const llmMessages = assemblePromptPayload(input);
    llmMessages.push({ role: "system", content: momentsRules() });
    llmMessages.push(await buildMomentSnapshotMessage(post, character.id, apiConfig, "moments_npc_reply_data", {
        triggeringCommentIds: [triggeringComment.id],
        prefixLines: [
            `當前扮演的NPC：${targetNpcName}`,
            "以下是這條朋友圈當前在介面上的完整樣子。你只需要判斷這個NPC是否要回復“本次新互動”裡直接回復自己的那條內容。",
            "",
        ],
    }));

    const responseText = await callLLM(
        apiConfig,
        preset,
        llmMessages,
        `NPCReply-${targetNpcName}`,
        input.regexes,
        input.appTags,
        input.userIdentity?.name,
    );
    // 等的時候貼文、她那則留言可能已經刪掉
    if (!responseText || !loadMomentComments(post.id).some(comment => comment.id === triggeringComment.id)) return false;
    assertStillSaid(post, responseText, [triggeringComment]);

    // 路人不是他：夾帶的動作拿掉、不做
    const { cleanText } = parseActionTags(responseText, { ignoreHeader: OWN_REPLY_HEADER_RE });

    const cleaned = cleanNpcReply(cleanText);

    if (!cleaned || cleaned.includes("[不回覆]")) return false;

    const userName = getUserName(character.id);
    addMomentComment({
        postId: post.id,
        authorType: "npc",
        authorId: `npc_reply_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        authorName: targetNpcName,
        content: cleaned,
        replyToCommentId: triggeringComment.id,
        replyToAuthorId: "user",
        replyToAuthorType: "user",
        replyToAuthorName: userName,
    });

    dispatchMomentsUpdated();
    return true;
}

// ── Character Reply Logic ──

const MAX_CHARACTER_REPLIES_PER_POST = 5;

/**
 * Core function: generate a character reply to new comments on a post.
 * Called when the character's post or comment receives a new comment from user/NPC.
 */
async function triggerCharacterReply(
    asked: MomentPost,
    characterId: string,
    newComments: MomentComment[],
): Promise<boolean> {
    let post = asked;
    let visibleNewComments = getVisibleMomentCommentsForCharacter(post, characterId, newComments);
    if (visibleNewComments.length === 0) return false;

    // Check reply cap
    const existingComments = loadMomentComments(post.id);
    const visibleExistingComments = getVisibleMomentCommentsForCharacter(post, characterId, existingComments);
    const replyCount = () => loadMomentComments(post.id).filter(
        c => c.authorType === "character" && c.authorId === characterId && c.replyToCommentId
    ).length;
    if (replyCount() >= MAX_CHARACTER_REPLIES_PER_POST) {
        return false;
    }
    /** 真的要寫的那一刻再看：那則還在、還沒到上限 */
    const canStillReply = (commentId?: string) => replyCount() < MAX_CHARACTER_REPLIES_PER_POST
        && (!commentId || loadMomentComments(post.id).some(c => c.id === commentId));

    const resolved = await resolveAssemblerInput(characterId, "reply", momentFocusEvents(post, characterId, visibleNewComments), true);
    const latest = latestPost(post);
    if (!resolved || !latest) return false;
    post = latest;
    const askedIds = new Set(visibleNewComments.map(comment => comment.id));
    visibleNewComments = getVisibleMomentCommentsForCharacter(post, characterId, loadMomentComments(post.id)).filter(comment => askedIds.has(comment.id));
    if (visibleNewComments.length === 0) return false;

    const { input, apiConfig, preset, character } = resolved;
    if (!apiConfig) throw new MomentsCallError(NO_API_MESSAGE);

    // Assemble prompt via shared pipeline
    const llmMessages = assemblePromptPayload(input);
    const nowMsg = momentsNowMessage(character, llmMessages);
    const care = careInput(character, input, visibleNewComments.filter(comment => comment.authorType === "user").map(comment => comment.content));
    llmMessages.push({ role: "system", content: momentsCareBlock(care) });
    if (nowMsg) llmMessages.push(nowMsg);

    llmMessages.push(await buildMomentSnapshotMessage(post, characterId, apiConfig, "moments_reply_data", {
        triggeringCommentIds: visibleNewComments.map(c => c.id),
    }));

    const responseText = await callLLM(
        apiConfig,
        preset,
        llmMessages,
        character.name,
        input.regexes,
        input.appTags,
        input.userIdentity?.name,
    );
    if (!responseText || isCharacterGone(characterId) || !momentPostExists(post.id)) return false;
    assertStillSaid(post, responseText, visibleNewComments);

    // 心裡想的先拿掉：不當成回覆，裡面寫的動作也不做
    const spoken = extractHiddenBlocks(responseText).cleaned;
    noteMomentsMention(care, spoken);
    // 預設格式 [回覆 "評論片段"]內容[/回覆]：先對到這一條朋友圈的評論，不交給通用動作到所有朋友圈裡找
    const scopedComments = [...visibleExistingComments, ...visibleNewComments.filter(c => !visibleExistingComments.some(e => e.id === c.id))];
    const scoped = extractScopedReplies(spoken, scopedComments, visibleNewComments.map(c => c.id));
    let repliedAny = false;
    let repliedToUser = false;
    for (const { comment, content } of scoped.replies) {
        if (comment.authorType === "character" && comment.authorId === characterId) continue; // 不回自己
        if (!canStillReply(comment.id)) continue;
        addMomentComment({
            postId: post.id,
            authorType: "character",
            authorId: characterId,
            content,
            replyToCommentId: comment.id,
            replyToAuthorId: comment.authorId,
            replyToAuthorType: comment.authorType,
            replyToAuthorName: comment.authorName,
        });
        repliedAny = true;
        if (comment.authorType === "user") repliedToUser = true;
    }

    // Extract cross-engine actions before reply-specific parsing
    const { cleanText: replyText, actions } = parseActionTags(scoped.rest, { ignoreHeader: OWN_REPLY_HEADER_RE });
    if (actions.length > 0) {
        dispatchActions(actions, { characterId, sourceEngine: "moments" })
            .catch(err => console.warn("[Moments] Action dispatch failed:", err));
    }

    // Parse response
    if (!repliedAny && replyText.includes("[不回覆]")) {
        return false;
    }

    // Match [回覆 暱稱] 內容（沒有結尾標籤的舊寫法）
    const replyPattern = /\[回覆\s+(.+?)\]\s*([\s\S]+?)(?=\[\/回覆|\[回覆|$)/g;
    let match: RegExpExecArray | null;

    while ((match = replyPattern.exec(replyText)) !== null) {
        const replyToName = match[1].trim();
        const content = match[2].replace(/\[\/回覆[）)\]]*\]?/g, "").trim();
        if (!content) continue;

        // Resolve replyTo fields
        let replyToAuthorType: "user" | "character" | "npc" = "npc";
        let replyToAuthorId = replyToName;
        let replyToCommentId: string | undefined;

        const userName = getUserName(characterId);
        const chars = loadCharacters();

        if (normalizeIdentityName(replyToName) === normalizeIdentityName(userName)) {
            replyToAuthorType = "user";
            replyToAuthorId = "user";
        } else {
            const replyChar = chars.find(c => c.name === replyToName);
            if (replyChar?.id === characterId) continue; // 不回自己
            if (replyChar) {
                if (!isMomentRealCharacterAllowedForViewer(characterId, replyChar.id)) {
                    console.warn(`[Moments] Skipping character reply to cross-world character: "${replyToName}"`);
                    continue;
                }
                replyToAuthorType = "character";
                replyToAuthorId = replyChar.id;
            }
        }

        // Find the latest comment by this person to get replyToCommentId
        const latestByTarget = [...visibleExistingComments, ...visibleNewComments]
            .reverse()
            .find(c => {
                const cName = c.authorType === "user"
                    ? userName
                    : c.authorType === "npc"
                        ? c.authorName!
                        : (chars.find(ch => ch.id === c.authorId)?.name ?? "");
                return cName === replyToName;
            });
        if (latestByTarget) {
            if (replyToAuthorType === "user" && latestByTarget.authorType !== "user") {
                console.warn(`[Moments] Skipping character reply to fake user target: "${replyToName}"`);
                continue;
            }
            replyToCommentId = latestByTarget.id;
        } else if (replyToAuthorType === "user") {
            console.warn(`[Moments] Skipping character reply to user without existing target: "${replyToName}"`);
            continue;
        } else if (replyToAuthorType === "npc") {
            console.warn(`[Moments] Skipping character reply to non-existent commenter: "${replyToName}"`);
            continue;
        }
        if (!canStillReply(replyToCommentId)) continue;

        addMomentComment({
            postId: post.id,
            authorType: "character",
            authorId: characterId,
            content,
            replyToCommentId,
            replyToAuthorId,
            replyToAuthorType,
            replyToAuthorName: replyToName,
        });
        repliedAny = true;
        if (replyToAuthorType === "user") repliedToUser = true;
    }

    if (repliedAny) {
        dispatchMomentsUpdated();

        // Increment event counter for auto-summarization
        incrementEventCounter(characterId);
        maybeRunSummarization(characterId, character.name)
            .catch(err => console.warn("[Moments] Summarization check failed:", err));
    }
    return repliedToUser;
}

/**
 * Determine whether to trigger character reply based on new comments.
 * Only triggers for user/NPC comments (not character, to prevent loops).
 */
function triggerCharacterReplyIfNeeded(
    post: MomentPost,
    newComments: MomentComment[],
): void {
    // Filter: only user/NPC comments trigger replies (character comments don't, to prevent loops)
    const triggeringComments = newComments.filter(c => c.authorType === "user" || c.authorType === "npc");
    if (triggeringComments.length === 0) return;

    const chars = loadCharacters();
    const characterIdsToNotify = new Set<string>();

    // Post author is a character → notify
    if (post.authorType === "character") {
        characterIdsToNotify.add(post.authorId);
    }

    // New comments reply to a character → notify that character
    for (const c of triggeringComments) {
        if (c.replyToAuthorType === "character" && c.replyToAuthorId) {
            characterIdsToNotify.add(c.replyToAuthorId);
        }
    }

    // Persist tasks to localStorage — survives refresh.
    for (const charId of characterIdsToNotify) {
        if (!chars.find(c => c.id === charId)) continue;
        const visibleTriggeringComments = triggeringComments.filter(comment =>
            isMomentCommentVisibleToCharacter(post, comment, charId)
        );
        if (visibleTriggeringComments.length === 0) continue;

        addPendingReaction({
            type: "character_reply",
            postId: post.id,
            characterId: charId,
            fireAt: Date.now() + (loadMomentsConfig().replyDelaySec + Math.random() * loadMomentsConfig().replyDelaySec * 2) * 1000,
            triggeringCommentIds: visibleTriggeringComments.map(c => c.id),
        });
    }
}

function triggerNpcReplyIfNeeded(
    post: MomentPost,
    newComment: MomentComment,
): void {
    if (newComment.authorType !== "user") return;
    if (newComment.replyToAuthorType !== "npc") return;
    if (post.authorType !== "character") return;

    const allComments = loadMomentComments(post.id);
    const parentComment = newComment.replyToCommentId
        ? allComments.find(comment => comment.id === newComment.replyToCommentId)
        : undefined;
    const targetNpcName = parentComment?.authorType === "npc"
        ? parentComment.authorName
        : newComment.replyToAuthorName;
    if (!targetNpcName) return;

    addPendingReaction({
        type: "npc_reply",
        postId: post.id,
        characterId: post.authorId,
        fireAt: Date.now() + (loadMomentsConfig().replyDelaySec + Math.random() * loadMomentsConfig().replyDelaySec * 2) * 1000,
        triggeringCommentIds: [newComment.id],
        targetNpcName,
    });
}

/** Called after user submits a comment — trigger character reply if applicable. */
export function onUserComment(postId: string, commentId?: string): void {
    const posts = loadMomentPosts();
    const post = posts.find(p => p.id === postId);
    if (!post) return;

    const comments = loadMomentComments(postId);
    // 她剛留的那則；手機時間調過時，排在最後的不一定是它
    const latestComment = commentId ? comments.find(comment => comment.id === commentId) : comments[comments.length - 1];
    if (!latestComment) return;

    if (latestComment.authorType === "user" && latestComment.replyToAuthorType === "npc") {
        triggerNpcReplyIfNeeded(post, latestComment);
        return;
    }

    triggerCharacterReplyIfNeeded(post, [latestComment]);
}

// ── Response Parser ──

/** 這則朋友圈自己的 [回覆 暱稱]、[評論]：由這裡處理，不當成跨 App 動作（帶引號的片段才是） */
const OWN_REPLY_HEADER_RE = /^(?:評論|回覆\s+[^"\s].*)$/;

/** 配角回覆的正文：拿掉外層標籤和空圍欄，字留著 */
export function cleanNpcReply(text: string): string {
    return dropEmptyFences(extractHiddenBlocks(text).cleaned.replace(/\[(?:評論|回覆(?:\s+[^\]"\n]*)?|\/評論|\/回覆)\]/g, ""))
        .replace(/^["\s]+|["\s]+$/g, "")
        .trim();
}

/** [NPC點贊]、[NPC評論] 區塊的內容；漏寫收尾就到下一個 NPC 區塊或結尾 */
export function npcBlock(text: string, name: string): string {
    // 說明文字寫的是「點讚」，標籤被跟著寫成 [NPC點讚] 也認
    const match = text.replace(/(\[\/?NPC點)讚\]/g, "$1贊]").match(new RegExp(`\\[NPC${name}\\]\\s*([\\s\\S]*?)\\s*(?:\\[/NPC|\\[NPC|$)`));
    return match ? match[1].trim() : "";
}

/** 發文時整份回覆就是那一則：漏寫 [/朋友圈] 就補在最後，空行後面的字不會掉 */
export function closeMomentBlock(text: string): string {
    const normalized = normalizeSimplifiedText(text);
    return /\[朋友圈\]/.test(normalized) && !/\[\/朋友圈\]/.test(normalized) ? `${text.trimEnd()}\n[/朋友圈]` : text;
}

export function parseMomentPostResponse(rawText: string): {
    content: string;
    photoDescription?: string;
    photoUseReferenceImage?: boolean;
} | null {
    // 心裡想的不發出去。簡體 [照片:使用参考图] 等先正規化，否則參考圖生成被靜默關掉。
    rawText = normalizeSimplifiedText(extractHiddenBlocks(rawText).cleaned);
    const blockMatch = rawText.match(/\[朋友圈\]\s*([\s\S]*?)\s*\[\/朋友圈\]/);
    // 照片標記寫到一半就停（少了右括號）：補上，描述不會露在貼文裡
    const text = (blockMatch ? blockMatch[1] : rawText).replace(/\[照片[:：][^\]\n]*(?=\n|$)(?![\s\S]*\])/g, "$&]");

    const explicitPhotoMatch = text.match(/\[照片[:：]\s*(使用參考圖|不使用參考圖)\s*[:：]\s*([\s\S]*?)\]/);
    const legacyPhotoMatch = explicitPhotoMatch ? null : text.match(/\[照片[:：]\s*([\s\S]*?)\]/);
    const photoDescription = explicitPhotoMatch
        ? explicitPhotoMatch[2].trim()
        : legacyPhotoMatch ? legacyPhotoMatch[1].trim() : undefined;
    const photoUseReferenceImage = explicitPhotoMatch
        ? explicitPhotoMatch[1] === "使用參考圖"
        : legacyPhotoMatch
            ? /(?:自拍|對鏡拍|selfie)/i.test(photoDescription || "")
            : false;

    const content = text
        .replace(/\[照片[:：]\s*(?:使用參考圖|不使用參考圖)\s*[:：]\s*[\s\S]*?\]/g, "")
        .replace(/\[照片[:：]\s*[\s\S]*?\]/g, "")
        .replace(/\[朋友圈\]|\[\/朋友圈\]/g, "")
        .trim();

    if (!content) return null;

    return { content, photoDescription, photoUseReferenceImage };
}

// ── Helpers ──

/**
 * 生圖後臺任務：帖子已先入庫（photoGenerationStatus: "pending"），圖片生成完再補掛。
 * 失敗/超時/中斷只把狀態標為 failed（卡片上可手動重試），絕不影響帖子本身。
 */
export function attachMomentPhotoInBackground(
    postId: string,
    description: string,
    characterId: string,
    useReferenceImage: boolean,
    signal?: AbortSignal,
): void {
    const stillMine = beginMomentPhotoRun(postId);
    void (async () => {
        let photoUrl: string | undefined;
        let errorMessage: string | undefined;
        let aborted = false;
        try {
            photoUrl = await generateMomentPhotoUrl(description, characterId, useReferenceImage, signal);
        } catch (error) {
            aborted = isAbortError(error);
            errorMessage = error instanceof Error ? error.message : String(error);
        }
        const reason = errorMessage || "沒有拿到圖片，再試一次";
        const current = loadMomentPosts().find(post => post.id === postId);
        // 貼文刪了、或她後來自己重畫了：這張不用
        if (!current || !stillMine()) return;
        if ((current.photoDescription ?? "").trim() !== description.trim()) {
            // 等的時候她改了圖片描述：舊描述的圖不掛上去，留著可以重新生成
            if (current.photoGenerationStatus === "pending") updateMomentPost(postId, { photoGenerationStatus: "failed", photoGenerationError: undefined });
            dispatchMomentsUpdated();
            return;
        }
        updateMomentPost(postId, photoUrl
            ? { photoUrl, photoGenerationStatus: "generated", photoGenerationError: undefined }
            : { photoGenerationStatus: "failed", photoGenerationError: reason });
        dispatchMomentsUpdated();
        // 失敗時只在當下彈一次提示（卡片上不再掛紅字），中斷不算失敗
        if (!photoUrl && !aborted) dispatchMomentPhotoGenerationFailed(reason);
    })();
}

export const MOMENT_PHOTO_GENERATION_FAILED_EVENT = "moment-photo-generation-failed";

function dispatchMomentPhotoGenerationFailed(message: string): void {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent(MOMENT_PHOTO_GENERATION_FAILED_EVENT, { detail: { message } }));
}

export async function generateMomentPhotoUrl(
    description: string,
    characterId: string,
    useReferenceImage: boolean,
    signal?: AbortSignal,
): Promise<string> {
    try {
        throwIfAborted(signal);
        const generated = await generateImageFromConfiguredApi({
            description,
            characterId,
            appId: "moments",
            useReferenceImage,
            signal,
        });
        throwIfAborted(signal);
        if (!generated) throw new Error(describeEmptyImageResult(characterId, "moments"));
        const assetId = await saveChatImageToIndexedDB(generated.blob);
        throwIfAborted(signal);
        return `asset://${assetId}`;
    } catch (error) {
        // 原因往外丟，提示才說得出是哪裡失敗（以前吞掉，一律顯示同一句）
        if (!isAbortError(error)) console.warn("[Moments] Image generation failed:", error);
        throw error;
    }
}

function getUserName(characterId?: string): string {
    try {
        const identity = resolveUserIdentity(characterId, "chat");
        return identity?.name || "我";
    } catch {
        return "我";
    }
}

function normalizeIdentityName(name: string): string {
    return name
        .normalize("NFKC")
        .replace(/\s+/g, "")
        .toLowerCase();
}

function resolveMomentAuthorName(
    authorType: "user" | "character" | "npc",
    authorId: string,
    userName: string,
    chars: Character[],
    authorName?: string,
): string {
    if (authorType === "user") return userName;
    if (authorType === "npc") return authorName || "某人";
    return chars.find(c => c.id === authorId)?.name ?? "某人";
}

/** 想起記憶、觸發世界書用：這條朋友圈的正文與這次的新留言（舊到新，最多 3 件，不擠掉最近的其他事）。 */
export function momentFocusEvents(post: MomentPost, characterId: string, newComments: MomentComment[] = []): string[] {
    const userName = getUserName(characterId);
    const chars = loadCharacters();
    const author = resolveMomentAuthorName(post.authorType, post.authorId, userName, chars);
    const events = [`${author}的朋友圈：${post.content}${post.photoDescription ? `（配圖：${post.photoDescription}）` : ""}`];
    for (const comment of newComments.slice(-2)) events.push(formatMomentCommentLine(comment, userName, chars));
    return events.filter(e => e.trim());
}

/** 多久以前（快照用）：剛剛、N 分鐘前、N 小時前、N 天前。 */
export function formatMomentAge(createdAt: string, nowMs = Date.now()): string {
    const at = new Date(createdAt).getTime();
    if (!Number.isFinite(at)) return "";
    const min = Math.max(0, Math.round((nowMs - at) / 60_000));
    if (min < 2) return "剛剛";
    if (min < 60) return `${min} 分鐘前`;
    const hours = Math.round(min / 60);
    if (hours < 24) return `約 ${hours} 小時前`;
    return `約 ${Math.round(hours / 24)} 天前`;
}

/** 朋友圈共用的規矩要看的東西：這次送出的記憶、她在這裡寫了什麼 */
const OWN_POSTS = 5;
/** 他自己最近發過的：短期記憶常被私聊佔滿看不到，另外列出來才不會重複。已經看得到的不再列 */
export function ownRecentPostsBlock(characterId: string, messages: ReadonlyArray<{ content: unknown }>): string {
    const mine = loadMomentPosts().filter(post => post.authorType === "character" && post.authorId === characterId && post.content.trim())
        .sort((a, b) => compareTime(b.createdAt, a.createdAt)).slice(0, OWN_POSTS)
        .map(post => post.content.replace(/\s+/g, " ").trim())
        .filter(text => !messages.some(m => typeof m.content === "string" && m.content.replace(/\s+/g, " ").includes(text)));
    return mine.length ? `### 你最近發過的朋友圈（新到舊，禁止重複）\n${mine.map(text => `- ${text.length > 200 ? `${text.slice(0, 200)}…` : text}`).join("\n")}` : "";
}

function careInput(character: Character, input: AssemblerInput, hers: string[] = []): MomentsCareInput {
    return { character, userName: getUserName(character.id), memories: `${input.coreMemories ?? ""}\n${input.longTermMemories ?? ""}`, hers };
}

/** 這次的「此刻」段（角色自己發文、留言、回覆；NPC 任務不帶）。 */
function momentsNowMessage(character: Character, messages: LLMMessage[] = []): LLMMessage | null {
    try {
        const timeZone = normalizeTimeZone(character.timeZone) || normalizeTimeZone(loadRealWorldSettings().user.timeZone) || getSystemTimeZone();
        // 提示詞有「發群訊息」時才列他在哪些群：以前只說「群聊名稱必須是你所在的群聊名」卻沒給名字，猜錯就靜靜失敗
        const hasGroupAction = messages.some(m => typeof m.content === "string" && m.content.includes("[群訊息"));
        const groupNames = hasGroupAction
            ? loadChatSessions().filter(s => s.isGroup && !s.isSpectator && (s.participantIds || []).includes(character.id)).map(s => s.groupName || "").filter(Boolean)
            : undefined;
        const content = buildMomentsNowBlock({ characterId: character.id, timeZone, aiSelf: isAiSelfCharacter(character.id), groupNames });
        return content ? { role: "system", content } : null;
    } catch {
        return null;
    }
}

function formatMomentCommentLine(
    comment: MomentComment,
    userName: string,
    chars: Character[],
): string {
    const authorName = resolveMomentAuthorName(comment.authorType, comment.authorId, userName, chars, comment.authorName);
    if (!comment.replyToAuthorId) {
        return `${authorName}：${comment.content}`;
    }
    const replyTargetName = comment.replyToAuthorType
        ? resolveMomentAuthorName(
            comment.replyToAuthorType,
            comment.replyToAuthorId,
            userName,
            chars,
            comment.replyToAuthorName,
        )
        : (comment.replyToAuthorName || "某人");
    return `${authorName} 回覆 ${replyTargetName}：${comment.content}`;
}

function buildMomentUiSnapshot(
    post: MomentPost,
    characterId?: string,
    options?: {
        triggeringCommentIds?: string[];
        snapshotTitle?: string;
        /** 圖真的有附在這次請求裡 */
        photoAttached?: boolean;
    },
): string {
    const userName = getUserName(characterId);
    const chars = loadCharacters();
    const authorName = post.authorType === "user"
        ? userName
        : (chars.find(c => c.id === post.authorId)?.name ?? "某人");
    const allComments = loadMomentComments(post.id);
    const comments = characterId
        ? getVisibleMomentCommentsForCharacter(post, characterId, allComments)
        : allComments;
    const commentThreads = buildTwoLevelMomentThreads(comments);
    const commentIndexMap = new Map<string, string>();
    comments
        .slice()
        .sort((a, b) => compareTime(a.createdAt, b.createdAt))
        .forEach((comment, index) => {
            commentIndexMap.set(comment.id, `c${index + 1}`);
        });

    const parts: string[] = [];
    parts.push(options?.snapshotTitle || "<朋友圈介面快照>");
    parts.push(`發文的人：${authorName}`);
    parts.push(`正文：${post.content}`);
    // 發文時間：凌晨三點發的「睡不著」和三天前的舊文，回應的方式不一樣
    const age = formatMomentAge(post.createdAt);
    if (age) {
        let at = "";
        try {
            const tz = normalizeTimeZone(loadRealWorldSettings().user.timeZone) || getSystemTimeZone();
            at = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(post.createdAt));
        } catch { /* 只寫多久以前 */ }
        parts.push(`發布時間：${age}${at && age !== "剛剛" ? `（${userName}那邊 ${at}）` : ""}`);
    }
    if (post.location) parts.push(`地點：${post.location}`);
    if (post.photoUrl && options?.photoAttached) parts.push("配圖：見附圖");
    else if (post.photoDescription) parts.push(`配圖：${post.photoDescription}`);
    else if (post.photoUrl) parts.push("配圖：有一張圖（這次沒有附上）");
    const likes = characterId
        ? getVisibleMomentLikesForCharacter(post, characterId, post.likes)
        : post.likes;
    if (likes.length > 0) {
        const likeNames = likes.map((like) =>
            resolveMomentAuthorName(like.authorType, like.authorId, userName, chars, like.authorName)
        );
        parts.push(`按讚：${likeNames.join("，")}`);
    }

    parts.push("");
    parts.push("評論區：");
    if (commentThreads.length === 0) {
        parts.push("- 暫無評論");
    } else {
        for (const { root, replies } of commentThreads) {
            const rootLabel = commentIndexMap.get(root.id) || root.id;
            parts.push(`- [${rootLabel}] ${formatMomentCommentLine(root, userName, chars)}`);
            for (const reply of replies) {
                const replyLabel = commentIndexMap.get(reply.id) || reply.id;
                parts.push(`  - [${replyLabel}] ${formatMomentCommentLine(reply, userName, chars)}`);
            }
        }
    }

    if (options?.triggeringCommentIds && options.triggeringCommentIds.length > 0) {
        const triggeringSet = new Set(options.triggeringCommentIds);
        const triggeringComments = comments.filter(comment => triggeringSet.has(comment.id));
        if (triggeringComments.length > 0) {
            parts.push("");
            parts.push("本次新互動：");
            for (const comment of triggeringComments) {
                const label = commentIndexMap.get(comment.id) || comment.id;
                parts.push(`- [${label}] ${formatMomentCommentLine(comment, userName, chars)}`);
            }
        }
    }

    parts.push("</朋友圈介面快照>");
    return parts.join("\n");
}

async function resolveMomentPhotoForVision(post: MomentPost): Promise<string | null> {
    const photoUrl = post.photoUrl?.trim();
    if (!photoUrl) return null;
    if (!photoUrl.startsWith("asset://")) return photoUrl;

    try {
        return await getChatImageFromIndexedDB(photoUrl.slice(8));
    } catch {
        return null;
    }
}

async function buildMomentSnapshotMessage(
    post: MomentPost,
    characterId: string | undefined,
    apiConfig: ApiConfig | null,
    marker: string,
    options?: {
        triggeringCommentIds?: string[];
        snapshotTitle?: string;
        prefixLines?: string[];
    },
): Promise<LLMMessage> {
    const imageUrl = apiConfig?.enableImageRecognition
        ? await resolveMomentPhotoForVision(post)
        : null;
    const snapshot = buildMomentUiSnapshot(post, characterId, { ...options, photoAttached: Boolean(imageUrl) });
    const text = options?.prefixLines?.length
        ? [...options.prefixLines, snapshot].join("\n")
        : snapshot;

    if (!imageUrl) {
        return {
            role: "user",
            content: text,
            _debugMeta: { marker },
        };
    }

    return {
        role: "user",
        content: [
            { type: "text", text },
            { type: "image_url", image_url: { url: imageUrl, detail: "low" } },
        ],
        _debugMeta: { marker },
    };
}

function dispatchMomentsUpdated(): void {
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("moments-updated"));
    }
}

// ── Reaction Poll ──

function startReactionPoll() {
    if (cancelReactionPoll) return;
    pollPendingReactions();                                   // fire immediately on start
    cancelReactionPoll = bgSetInterval(pollPendingReactions, 30000);
}

function stopReactionPoll() {
    if (cancelReactionPoll) { cancelReactionPoll(); cancelReactionPoll = null; }
}

/** 這個互動是在回她（她的貼文，或她留的言）嗎；他們自己之間的不是 */
function answersUser(task: PendingReaction): boolean {
    if (loadMomentPosts().find(post => post.id === task.postId)?.authorType === "user") return true;
    return Boolean(task.triggeringCommentIds?.length) && loadMomentComments(task.postId).some(comment => comment.authorType === "user" && task.triggeringCommentIds!.includes(comment.id));
}

function pollPendingReactions() {
    // Check scheduled posts
    pollScheduledPosts();

    // Check pending reaction tasks
    const now = Date.now();
    const tasks = loadPendingReactions(), paused = isAutoApiPaused();
    for (const task of tasks) {
        // 沒回應成的停在那裡，不自己重送
        if (task.failed || task.fireAt > now || firingSet.has(task.id)) continue;
        // 全部暫停：他自己那則貼文底下的互動先等著；她發的文、她留的言照常回
        if (paused && !answersUser(task)) continue;
        runReactionTask(task);
    }
}

function runReactionTask(task: PendingReaction): Promise<void> {
    firingSet.add(task.id);
    let shown = Boolean(task.failed); // 貼文下面那行有變才通知
    return executeReactionTask(task)
        .then(() => removePendingReaction(task.id))       // remove only on success
        .catch(err => {
            // 在回她的：把原因留在貼文下面，等她自己按，不重送（API 按次算）
            if (answersUser(task)) shown = true, updatePendingReaction(task.id, { failed: err instanceof MomentsCallError ? err.message : explainRequestFailure(err) });
            else if (err instanceof MomentsCallError) removePendingReaction(task.id);
            else console.error("[Moments] Reaction task error, will retry:", err);
        })
        .finally(() => { firingSet.delete(task.id); if (shown) dispatchMomentsUpdated(); });
}

export type FailedMomentReaction = { id: string; who: string; text: string; reason: string; running: boolean };

/** 這則貼文底下沒回應成的：她發的文沒人留言成、她留的言沒回成。那則留言刪了就不列 */
export function failedMomentReactions(postId: string): FailedMomentReaction[] {
    const comments = loadMomentComments(postId), chars = loadCharacters();
    return loadPendingReactions().flatMap(task => {
        if (task.postId !== postId || !task.failed) return [];
        if (task.triggeringCommentIds?.length && !comments.some(comment => task.triggeringCommentIds!.includes(comment.id))) return [];
        const who = task.type === "npc_reply" ? task.targetNpcName : chars.find(char => char.id === task.characterId)?.name;
        if (!who) return [];
        return [{ id: task.id, who, text: task.type === "ai_comment" ? "的留言沒寫成" : "沒回成你的留言", reason: task.failed, running: firingSet.has(task.id) }];
    });
}

/** 她按「重新生成」：照那次原本的再送一次 */
export async function retryMomentReaction(taskId: string): Promise<void> {
    const task = loadPendingReactions().find(item => item.id === taskId);
    if (!task?.failed || firingSet.has(taskId)) return;
    const run = runReactionTask({ ...task, retried: true });
    dispatchMomentsUpdated();
    await run;
}

async function executeReactionTask(task: PendingReaction) {
    const chars = loadCharacters();
    const posts = loadMomentPosts();
    const post = posts.find(p => p.id === task.postId);
    if (!post) return;

    const isUserPost = post.authorType === "user";

    switch (task.type) {
        case "npc_reaction": {
            const character = chars.find(c => c.id === task.characterId);
            if (!character) return;
            await generateNPCReactionsViaLLM(post, character);
            if (isUserPost) sendBrowserNotification("朋友圈", { body: "有新的NPC互動" });
            break;
        }
        case "ai_comment": {
            const character = chars.find(c => c.id === task.characterId);
            if (!character) return;
            const likeProb = loadMomentsConfig().likeProb;
            let didLike = false;
            if (!task.retried && Math.random() < likeProb) {
                didLike = addMomentLike(post.id, character.id);
                if (didLike) dispatchMomentsUpdated();
            }
            const didComment = await generateAIComment(post, character);
            if (isUserPost && didComment) {
                sendBrowserNotification("朋友圈", { body: `${character.name} 在你的朋友圈留言了` });
            } else if (isUserPost && didLike) {
                sendBrowserNotification("朋友圈", { body: `${character.name} 讚了你的朋友圈` });
            }
            break;
        }
        case "ai_like": {
            const character = chars.find(c => c.id === task.characterId);
            if (!character || !addMomentLike(post.id, character.id)) return;
            dispatchMomentsUpdated();
            if (isUserPost) sendBrowserNotification("朋友圈", { body: `${character.name} 讚了你的朋友圈` });
            break;
        }
        case "character_reply": {
            const allComments = loadMomentComments(post.id);
            const triggeringComments = task.triggeringCommentIds
                ? allComments.filter(c => task.triggeringCommentIds!.includes(c.id))
                : [];
            const visibleTriggeringComments = getVisibleMomentCommentsForCharacter(post, task.characterId, triggeringComments);
            if (visibleTriggeringComments.length === 0) return;
            const replyChar = chars.find(c => c.id === task.characterId);
            const didReply = await triggerCharacterReply(post, task.characterId, visibleTriggeringComments);
            if (didReply) sendBrowserNotification("朋友圈", { body: `${replyChar?.name || "角色"} 回覆了你的留言` });
            break;
        }
        case "npc_reply": {
            const ownerChar = chars.find(c => c.id === task.characterId);
            if (!ownerChar || !task.targetNpcName) return;
            const allComments = loadMomentComments(post.id);
            const triggeringComment = task.triggeringCommentIds?.[0]
                ? allComments.find(c => c.id === task.triggeringCommentIds![0])
                : undefined;
            if (!triggeringComment) return;
            const didReply = await generateTargetedNPCReply(post, ownerChar, triggeringComment, task.targetNpcName);
            if (didReply) sendBrowserNotification("朋友圈", { body: `${task.targetNpcName} 回覆了你的留言` });
            break;
        }
    }
}

// ── Preview Functions (for Debug Panel) ──

export type MomentsPreviewResult = {
    messages: LLMMessage[];
    characterName: string;
    model: string;
    presetName: string;
};

/**
 * Preview the prompt that would be sent for AI posting.
 * Uses the same assemblePromptPayload() pipeline as the actual generation.
 */
export async function previewMomentsPostPrompt(characterId: string): Promise<MomentsPreviewResult | null> {
    const resolved = await resolveAssemblerInput(characterId, "post", [], false, recallForPreview);
    if (!resolved) return null;

    const { input, apiConfig, preset, character } = resolved;

    // Assemble via shared pipeline
    const llmMessages = assemblePromptPayload(input);
    const ownPosts = ownRecentPostsBlock(characterId, llmMessages);
    const nowMsg = momentsNowMessage(character, llmMessages);
    llmMessages.push({ role: "system", content: momentsCareBlock(careInput(character, input)) });
    if (ownPosts) llmMessages.push({ role: "system", content: ownPosts });
    if (nowMsg) llmMessages.push(nowMsg);

    // Append trigger instruction
    llmMessages.push({
        role: "user",
        content: "請發一條朋友圈。",
        _debugMeta: { marker: "moments_trigger" },
    });

    return {
        messages: apiConfig ? previewMessagesForApi(apiConfig, preset, llmMessages) : llmMessages,
        characterName: character.name,
        model: apiConfig?.defaultModel ?? "(未綁定)",
        presetName: preset?.name ?? "(無預設)",
    };
}

/** 他看不到的貼文不會叫他留言，預覽也不拼出來 */
function assertCanSeePost(post: MomentPost, characterId: string): void {
    if (!canCharacterSeeMomentPost(post, characterId)) throw new Error("這位角色看不到這則貼文，不會留言或回覆");
}

/**
 * Preview the prompt that would be sent for AI commenting on a specific post.
 * Uses the same assemblePromptPayload() pipeline as the actual generation.
 */
export async function previewMomentsCommentPrompt(characterId: string, postId: string): Promise<MomentsPreviewResult | null> {
    const post = loadMomentPosts().find(p => p.id === postId);
    if (!post) return null;

    assertCanSeePost(post, characterId);
    const resolved = await resolveAssemblerInput(characterId, "comment", momentFocusEvents(post, characterId), false, recallForPreview);
    if (!resolved) return null;

    const { input, apiConfig, preset, character } = resolved;

    // Assemble via shared pipeline（和實際留言同一套）
    const llmMessages = assemblePromptPayload(input);
    const nowMsg = momentsNowMessage(character, llmMessages);
    llmMessages.push({ role: "system", content: momentsCareBlock(careInput(character, input)) });
    if (nowMsg) llmMessages.push(nowMsg);

    llmMessages.push(await buildMomentSnapshotMessage(post, characterId, apiConfig, "moments_post_data"));

    return {
        messages: apiConfig ? previewMessagesForApi(apiConfig, preset, llmMessages) : llmMessages,
        characterName: character.name,
        model: apiConfig?.defaultModel ?? "(未綁定)",
        presetName: preset?.name ?? "(無預設)",
    };
}

/**
 * Preview the prompt that would be sent for NPC reactions on a character's post.
 */
export async function previewMomentsNPCPrompt(characterId: string, postId: string): Promise<MomentsPreviewResult | null> {
    const chars = loadCharacters();
    const character = chars.find(c => c.id === characterId);
    if (!character) return null;

    const posts = loadMomentPosts();
    const post = posts.find(p => p.id === postId);
    if (!post) return null;

    const result = await buildNPCReactionMessages(post, character);
    if (!result) return null;

    return {
        messages: result.apiConfig ? previewMessagesForApi(result.apiConfig, result.preset, result.messages) : result.messages,
        characterName: character.name,
        model: result.apiConfig?.defaultModel ?? "(未綁定)",
        presetName: result.preset?.name ?? "(無預設)",
    };
}

/**
 * Preview the prompt that would be sent for character reply on a specific post.
 */
export async function previewMomentsReplyPrompt(characterId: string, postId: string): Promise<MomentsPreviewResult | null> {
    const post = loadMomentPosts().find(p => p.id === postId);
    if (!post) return null;

    assertCanSeePost(post, characterId);
    const existingComments = loadMomentComments(post.id);

    // For preview: simulate new comments = all non-character comments (NPC + user)
    const simulatedNewComments = existingComments.filter(c => c.authorType !== "character");

    const resolved = await resolveAssemblerInput(characterId, "reply", momentFocusEvents(post, characterId, getVisibleMomentCommentsForCharacter(post, characterId, simulatedNewComments.slice(-5))), false, recallForPreview);
    if (!resolved) return null;

    const { input, apiConfig, preset, character } = resolved;

    const llmMessages = assemblePromptPayload(input);
    const nowMsg = momentsNowMessage(character, llmMessages);
    llmMessages.push({ role: "system", content: momentsCareBlock(careInput(character, input)) });
    if (nowMsg) llmMessages.push(nowMsg);

    llmMessages.push(await buildMomentSnapshotMessage(post, characterId, apiConfig, "moments_reply_data", {
        triggeringCommentIds: simulatedNewComments.slice(-5).map(c => c.id),
    }));

    return {
        messages: apiConfig ? previewMessagesForApi(apiConfig, preset, llmMessages) : llmMessages,
        characterName: character.name,
        model: apiConfig?.defaultModel ?? "(未綁定)",
        presetName: preset?.name ?? "(無預設)",
    };
}
