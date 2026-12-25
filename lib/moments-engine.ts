// lib/moments-engine.ts
// AI generation engine + background service for Moments (朋友圈).
// Handles: AI posting (scheduled), AI commenting, AI liking, memory integration.
// Prompts are assembled through the shared assemblePromptPayload() pipeline,
// ensuring full character settings, world books, long-term memory, and user persona.

import { loadCharacters } from "./character-storage";
import { nextPaint } from "./next-paint";
import { recordAppRecall } from "./memory-usage-log";
import { loadChatContacts, loadChatSessions } from "./chat-storage";
import type { Character } from "./character-types";
import {
    addMomentPost,
    addMomentComment,
    findRecentDuplicateMomentPost,
    toggleMomentLike,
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
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { maybeRunSummarization } from "./memory-summarizer";
import { assemblePromptPayload, type LLMMessage, type AssemblerInput } from "./llm-prompt-assembler";
import type { RegexConfig } from "./settings-types";
import { prepareShortTermContext } from "./short-term-assembler";
import { parseActionTags, dispatchActions } from "./action-parser";
import { buildCalendarScheduleMarker } from "./calendar-storage";
import { characterWeekStart } from "./char-routine";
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
import { DEFAULT_MOMENTS_BILINGUAL_PROMPT, resolveBilingualPrompt } from "./bilingual-prompt-defaults";
import { generateImageFromConfiguredApi } from "./image-generation-service";
import { isAbortError, throwIfAborted } from "./abort-utils";
import { normalizeSimplifiedText } from "./simplified-normalizer";
import { getChatImageFromIndexedDB, saveChatImageToIndexedDB } from "./chat-asset-storage";
import {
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
    if (isGenerating) return;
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

async function processImmediatePostQueue() {
    if (immediatePostRunning) return;
    immediatePostRunning = true;
    while (immediatePostQueue.length > 0) {
        const id = immediatePostQueue.shift()!;
        isGenerating = true;
        try {
            await triggerAIPost(id);
        } catch (err) {
            console.error("[Moments] Immediate post error:", err);
        } finally {
            isGenerating = false;
        }
    }
    immediatePostRunning = false;
    // Notify UI globally
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("moments-immediate-post-done"));
        window.dispatchEvent(new CustomEvent("global-notice", { detail: "朋友圈發帖完成" }));
    }
}

/** Trigger immediate posts for one or more characters. Runs in background, survives UI unmount. */
export function triggerImmediatePost(characterIds: string | string[]): void {
    const ids = Array.isArray(characterIds) ? characterIds : [characterIds];
    immediatePostQueue.push(...ids);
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
            const coreResultsPromise = retrieveCoreMemoriesForPrompt(characterId, memConfig);
            // Use native timeline as retrieval context (same cross-app data as short-term memory)
            const { wbActivationContext: recentCtx, recallEvents } = prepareShortTermContext(characterId, "moments");
            // 留言、回覆時，正在看的那條朋友圈放在最後（最新）：她發「期末考前睡不著」，想起的要是考試的約定，
            // 不是最近私聊的雜事；那條朋友圈也可能是幾天前的，不在最近的動態裡
            const events = [...recallEvents, ...focus];
            const ctx = [recentCtx, ...focus].filter(s => s.trim()).join("\n");
            const [coreResults, results] = await Promise.all([
                coreResultsPromise,
                ctx.trim()
                    ? retrieveMemoriesForPrompt(characterId, ctx, memConfig, { events })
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
    const chatBilingualInstruction = buildMomentsBilingualInstruction(
        momentsConfig.bilingualTranslationEnabled === true,
        momentsConfig.bilingualTranslationPrompt,
    );

    // 9. Build AssemblerInput — unified short-term context
    const shortTerm = prepareShortTermContext(characterId, "moments");
    const { recentBlocks, wbActivationContext, unifiedRecentItems } = isNPC ? publicMomentsOnly(shortTerm) : shortTerm;

    // Calendar schedule (NPC doesn't get character's schedule)
    const scheduleSummary = isNPC ? undefined : buildCalendarScheduleMarker("character", characterId, characterWeekStart(characterId));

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
        // 角色自己發朋友圈、留言：帶現實世界（所在地、天氣），範例不再寫死地名
        includeRealWorld: !isNPC,
    };

    return { input, apiConfig, preset, character };
}

// ── AI Post Generation ──

async function triggerAIPost(characterId: string): Promise<void> {
    isGenerating = true;
    // Always update schedule first to prevent retry storms on failure
    updateScheduleAfterPost(characterId);
    try {
        const resolved = await resolveAssemblerInput(characterId, "post", [], true);
        if (!resolved) return;

        const { input, apiConfig, preset, character } = resolved;
        if (!apiConfig) {
            console.warn("[Moments] No API config for", character.name);
            return;
        }

        // Assemble prompt via shared pipeline
        const llmMessages = assemblePromptPayload(input);
        const nowMsg = momentsNowMessage(character, llmMessages);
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
        );
        if (!responseText) return;

        // Extract cross-engine actions before moments-specific parsing
        const { cleanText: postText, actions } = parseActionTags(responseText);
        if (actions.length > 0) {
            dispatchActions(actions, { characterId, sourceEngine: "moments" })
                .catch(err => console.warn("[Moments] Action dispatch failed:", err));
        }

        const parsed = parseMomentPostResponse(postText);
        if (!parsed) return;

        // 內容去重：生圖前先判重，命中直接丟棄（防止同一內容經多路徑重複入庫）
        if (findRecentDuplicateMomentPost({
            authorType: "character",
            authorId: characterId,
            content: parsed.content,
            photoDescription: parsed.photoDescription,
        })) {
            console.warn(`[Moments] SKIP duplicate AI post from ${character.name}`);
            return;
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
            return;
        }

        if (parsed.photoDescription) {
            attachMomentPhotoInBackground(post.id, parsed.photoDescription, characterId, parsed.photoUseReferenceImage === true);
        }

        // Increment event counter for auto-summarization (native data read at summarization time)
        incrementEventCounter(characterId);
        maybeRunSummarization(characterId, character.name)
            .catch(err => console.warn("[Moments] Summarization check failed:", err));

        dispatchMomentsUpdated();
        // Character's post → NPC reactions (not other main characters)
        generateNPCReactions(post, character);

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
    post: MomentPost,
    character: Character,
): Promise<{ messages: LLMMessage[]; apiConfig: ApiConfig | null; preset: PresetConfig | null; regexes: RegexConfig[]; appTags?: string[]; userName?: string } | null> {
    const resolved = await resolveAssemblerInput(character.id, "npc", [], true);
    if (!resolved) return null;

    const { input, apiConfig, preset } = resolved;

    // Assemble via shared pipeline (full world book + character context)
    const llmMessages = assemblePromptPayload(input);

    llmMessages.push(await buildMomentSnapshotMessage(post, character.id, apiConfig, "npc_reaction_post"));

    return {
        messages: llmMessages,
        apiConfig,
        preset,
        regexes: input.regexes,
        appTags: input.appTags,
        userName: input.userIdentity?.name,
    };
}

async function callLLM(
    config: ApiConfig,
    preset: PresetConfig | null,
    messages: LLMMessage[],
    characterName: string,
    regexes?: RegexConfig[],
    appTags?: string[],
    userName?: string,
): Promise<string | null> {
    try {
        return await sendLLMRequest(
            config,
            preset,
            messages,
            regexes ?? [],
            { characterName, userName },
            { appId: "moments", appTags },
        );
    } catch (err) {
        console.warn(`[Moments] LLM call failed for ${characterName}:`, err);
        return null;
    }
}

/** Single LLM call to generate both NPC comments and NPC likes for a character's post. */
async function generateNPCReactionsViaLLM(
    post: MomentPost,
    character: Character,
): Promise<void> {
    const result = await buildNPCReactionMessages(post, character);
    if (!result) return;

    const { messages, apiConfig, preset, regexes, appTags, userName } = result;
    if (!apiConfig) return;

    const rawResponse = await callLLM(apiConfig, preset, messages, `NPC-for-${character.name}`, regexes, appTags, userName);
    if (!rawResponse) return;

    // 簡體 NPC 標籤（[NPC点赞]/[NPC评论]、回复）先正規化為繁體，否則讚／留言靜默消失。
    // 動作標籤（[訊息]/[群訊息]…）同時剝掉再解析：NPC 回應不派發動作，
    // 夾帶的動作不得存進留言（顯示層另有防禦，此處保證新留言不再存壞）。
    const responseText = parseActionTags(normalizeSimplifiedText(rawResponse)).cleanText;

    const chars = loadCharacters();
    const userDisplayName = getUserName(character.id);
    const findCharacterByName = (name: string) => {
        const normalized = normalizeIdentityName(name);
        if (!normalized) return undefined;
        return chars.find(c => normalizeIdentityName(c.name) === normalized);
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
        return isMomentRealCharacterAllowedForPost(post, actor.authorId, character.id);
    };

    // Parse NPC likes
    const likeMatch = responseText.match(/\[NPC點贊\]\s*([\s\S]*?)\s*\[\/NPC點贊\]/);
    if (likeMatch) {
        const likeNames = likeMatch[1].split(/[,，]/).map(n => n.trim()).filter(Boolean);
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
    const commentMatch = responseText.match(/\[NPC評論\]\s*([\s\S]*?)\s*\[\/NPC評論\]/);
    const commentBlock = commentMatch ? commentMatch[1] : "";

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
                npcNameToCommentId.set(name, newComment.id);
                npcNameToCommentId.set(displayName, newComment.id);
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
            npcNameToCommentId.set(name, newComment.id);
            npcNameToCommentId.set(displayName, newComment.id);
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
    const commenters: Character[] = [];
    for (const { char } of visibleChars) {
        if (Math.random() < cfg.commentProb) {
            commenters.push(char);
        }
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

async function generateAIComment(post: MomentPost, character: Character): Promise<boolean> {
    const resolved = await resolveAssemblerInput(character.id, "comment", momentFocusEvents(post, character.id), true);
    if (!resolved) return false;

    const { input, apiConfig, preset } = resolved;
    if (!apiConfig) return false;

    // Assemble prompt via shared pipeline
    const llmMessages = assemblePromptPayload(input);
    const nowMsg = momentsNowMessage(character, llmMessages);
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
    if (!responseText) return false;

    // Extract cross-engine actions before comment-specific parsing
    const { cleanText: commentText, actions } = parseActionTags(responseText);
    if (actions.length > 0) {
        dispatchActions(actions, { characterId: character.id, sourceEngine: "moments" })
            .catch(err => console.warn("[Moments] Action dispatch failed:", err));
    }

    const cleaned = commentText
        .replace(/\[評論\]|\[\/評論\]/g, "")
        .replace(/^["\s]+|["\s]+$/g, "")
        .trim();

    if (!cleaned) return false;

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
            const latestByTarget = existingComments
                .slice()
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
                replyToCommentId = latestByTarget.id;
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
    post: MomentPost,
    character: Character,
    triggeringComment: MomentComment,
    targetNpcName: string,
): Promise<boolean> {
    const resolved = await resolveAssemblerInput(character.id, "npc_reply", [], true);
    if (!resolved) return false;

    const { input, apiConfig, preset } = resolved;
    if (!apiConfig) return false;

    const llmMessages = assemblePromptPayload(input);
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
    if (!responseText) return false;

    const { cleanText, actions } = parseActionTags(responseText);
    if (actions.length > 0) {
        dispatchActions(actions, { characterId: character.id, sourceEngine: "moments" })
            .catch(err => console.warn("[Moments] NPC reply action dispatch failed:", err));
    }

    const cleaned = cleanText
        .replace(/^["\s]+|["\s]+$/g, "")
        .trim();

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
    post: MomentPost,
    characterId: string,
    newComments: MomentComment[],
): Promise<boolean> {
    const visibleNewComments = getVisibleMomentCommentsForCharacter(post, characterId, newComments);
    if (visibleNewComments.length === 0) return false;

    // Check reply cap
    const existingComments = loadMomentComments(post.id);
    const visibleExistingComments = getVisibleMomentCommentsForCharacter(post, characterId, existingComments);
    const charReplyCount = existingComments.filter(
        c => c.authorType === "character" && c.authorId === characterId && c.replyToCommentId
    ).length;
    if (charReplyCount >= MAX_CHARACTER_REPLIES_PER_POST) {
        return false;
    }

    const resolved = await resolveAssemblerInput(characterId, "reply", momentFocusEvents(post, characterId, visibleNewComments), true);
    if (!resolved) return false;

    const { input, apiConfig, preset, character } = resolved;
    if (!apiConfig) return false;

    // Assemble prompt via shared pipeline
    const llmMessages = assemblePromptPayload(input);
    const nowMsg = momentsNowMessage(character, llmMessages);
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
    if (!responseText) return false;

    // 預設格式 [回覆 "評論片段"]內容[/回覆]：先對到這一條朋友圈的評論，不交給通用動作到所有朋友圈裡找
    const scopedComments = [...visibleExistingComments, ...visibleNewComments.filter(c => !visibleExistingComments.some(e => e.id === c.id))];
    const scoped = extractScopedReplies(responseText, scopedComments, visibleNewComments.map(c => c.id));
    let repliedAny = false;
    let repliedToUser = false;
    for (const { comment, content } of scoped.replies) {
        if (comment.authorType === "character" && comment.authorId === characterId) continue; // 不回自己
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
    const { cleanText: replyText, actions } = parseActionTags(scoped.rest);
    if (actions.length > 0) {
        dispatchActions(actions, { characterId, sourceEngine: "moments" })
            .catch(err => console.warn("[Moments] Action dispatch failed:", err));
    }

    // Parse response
    if (!repliedAny && replyText.includes("[不回覆]")) {
        return false;
    }

    // Match [回覆 暱稱] 內容（沒有結尾標籤的舊寫法）
    const replyPattern = /\[回覆\s+(.+?)\]\s*(.+?)(?=\[\/回覆|\[回覆|$)/g;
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
        }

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
export function onUserComment(postId: string): void {
    const posts = loadMomentPosts();
    const post = posts.find(p => p.id === postId);
    if (!post) return;

    const comments = loadMomentComments(postId);
    const latestComment = comments[comments.length - 1];
    if (!latestComment) return;

    if (latestComment.authorType === "user" && latestComment.replyToAuthorType === "npc") {
        triggerNpcReplyIfNeeded(post, latestComment);
        return;
    }

    triggerCharacterReplyIfNeeded(post, [latestComment]);
}

// ── Response Parser ──

export function parseMomentPostResponse(rawText: string): {
    content: string;
    photoDescription?: string;
    photoUseReferenceImage?: boolean;
} | null {
    // 簡體 [照片:使用参考图] 等先正規化，否則參考圖生成被靜默關掉。
    rawText = normalizeSimplifiedText(rawText);
    const blockMatch = rawText.match(/\[朋友圈\]\s*([\s\S]*?)\s*\[\/朋友圈\]/);
    const text = blockMatch ? blockMatch[1] : rawText;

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
        const reason = errorMessage || "生圖配置未啟用或生成失敗";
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
): Promise<string | undefined> {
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
        if (!generated) return undefined;
        const assetId = await saveChatImageToIndexedDB(generated.blob);
        throwIfAborted(signal);
        return `asset://${assetId}`;
    } catch (error) {
        if (isAbortError(error)) throw error;
        console.warn("[Moments] Image generation failed:", error);
        return undefined;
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
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .forEach((comment, index) => {
            commentIndexMap.set(comment.id, `c${index + 1}`);
        });

    const parts: string[] = [];
    parts.push(options?.snapshotTitle || "<朋友圈介面快照>");
    parts.push(`發帖人：${authorName}`);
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
    if (post.photoUrl) parts.push("配圖：見附圖");
    else if (post.photoDescription) parts.push(`配圖：${post.photoDescription}`);
    const likes = characterId
        ? getVisibleMomentLikesForCharacter(post, characterId, post.likes)
        : post.likes;
    if (likes.length > 0) {
        const likeNames = likes.map((like) =>
            resolveMomentAuthorName(like.authorType, like.authorId, userName, chars, like.authorName)
        );
        parts.push(`點贊：${likeNames.join("，")}`);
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
    const snapshot = buildMomentUiSnapshot(post, characterId, options);
    const text = options?.prefixLines?.length
        ? [...options.prefixLines, snapshot].join("\n")
        : snapshot;
    const imageUrl = apiConfig?.enableImageRecognition
        ? await resolveMomentPhotoForVision(post)
        : null;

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

function pollPendingReactions() {
    // Check scheduled posts
    pollScheduledPosts();

    // Check pending reaction tasks
    const now = Date.now();
    const tasks = loadPendingReactions();
    for (const task of tasks) {
        if (task.fireAt > now || firingSet.has(task.id)) continue;
        firingSet.add(task.id);
        executeReactionTask(task)
            .then(() => removePendingReaction(task.id))       // remove only on success
            .catch(err => console.error("[Moments] Reaction task error, will retry:", err))
            .finally(() => firingSet.delete(task.id));
    }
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
            if (Math.random() < likeProb) {
                didLike = toggleMomentLike(post.id, "character", character.id);
            }
            const didComment = await generateAIComment(post, character);
            if (isUserPost && didComment) {
                sendBrowserNotification("朋友圈", { body: `${character.name} 在你的朋友圈留言了` });
            } else if (isUserPost && didLike) {
                sendBrowserNotification("朋友圈", { body: `${character.name} 讚了你的朋友圈` });
            }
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
    const resolved = await resolveAssemblerInput(characterId, "post");
    if (!resolved) return null;

    const { input, apiConfig, preset, character } = resolved;

    // Assemble via shared pipeline
    const llmMessages = assemblePromptPayload(input);
    const nowMsg = momentsNowMessage(character, llmMessages);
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

/**
 * Preview the prompt that would be sent for AI commenting on a specific post.
 * Uses the same assemblePromptPayload() pipeline as the actual generation.
 */
export async function previewMomentsCommentPrompt(characterId: string, postId: string): Promise<MomentsPreviewResult | null> {
    const post = loadMomentPosts().find(p => p.id === postId);
    if (!post) return null;

    const resolved = await resolveAssemblerInput(characterId, "comment", momentFocusEvents(post, characterId));
    if (!resolved) return null;

    const { input, apiConfig, preset, character } = resolved;

    // Assemble via shared pipeline（和實際留言同一套）
    const llmMessages = assemblePromptPayload(input);
    const nowMsg = momentsNowMessage(character, llmMessages);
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

    const existingComments = loadMomentComments(post.id);

    // For preview: simulate new comments = all non-character comments (NPC + user)
    const simulatedNewComments = existingComments.filter(c => c.authorType !== "character");

    const resolved = await resolveAssemblerInput(characterId, "reply", momentFocusEvents(post, characterId, getVisibleMomentCommentsForCharacter(post, characterId, simulatedNewComments.slice(-5))));
    if (!resolved) return null;

    const { input, apiConfig, preset, character } = resolved;

    const llmMessages = assemblePromptPayload(input);
    const nowMsg = momentsNowMessage(character, llmMessages);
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
