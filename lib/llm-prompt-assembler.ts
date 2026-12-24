// lib/llm-prompt-assembler.ts

import { retractedSeen, seenRetractionText, unseenRetractionText } from "./retracted-messages";
import { Character } from "./character-types";
import { estimateTokens } from "./token-counter";
import { ChatMessage } from "./chat-storage";
import type { StateValue } from "./chat-storage";
import { PresetConfig, Prompt, PromptOrderEntry, WorldBookConfig, RegexConfig, WorldBookEntry } from "./settings-types";
import { filterActiveWorldBooks, loadWorldBookGroups } from "./worldbook-groups";
import type { UserIdentity } from "@/components/settings/user-identity";
import { MacroEngine, postProcessTrim } from "./macro-engine";
import type { RecentBlock, UnifiedRecentItem } from "./short-term-assembler";
import { readDwellingLayoutCache } from "./dwelling-storage";
import { formatDwellingContext } from "./dwelling-engine";
import { matchesActiveTags } from "./content-tag-utils";
import { formatXiaohongshuShareForPrompt } from "./chat-share";
import { stripStateAndInnerForPrompt } from "./prompt-sanitizer";
import { formatPromptTimestamp, getPromptTimestampOptionsForTimeContext, resolvePromptTimeAware, type PromptTimestampOptions } from "./prompt-time";
import { formatCharacterRelationsForPrompt } from "./character-world-storage";
import { buildCharacterTimeContext, buildGroupTimeContext, type CharacterTimeContext } from "./character-time";
import { formatShoppingPaymentRequestHistory } from "./shopping-payment-request";
import { buildGroupAdminBracketText } from "./group-admin";
import { normalizeScriptForMatch } from "./simplified-normalizer";
import { buildAiSelfStableBlock, buildRealWorldPromptBlock, isAiSelfCharacter, resolveAiSelfModelName } from "./real-world/prompt";
import { adaptChatOutputRules, adaptFactoryTone } from "./chat-alive";
import { adaptPresetFactoryText } from "./preset-factory-compat";
import { adaptGroupOfflineFormatRules, adaptOfflineFormatRules, adaptStoryFormatRules } from "./chat-offline-bridge";
import { activationItemsFor, entryInScenes, scenesForTags } from "./worldbook-scenes";
import { chainWorldBookEntries } from "./worldbook-chain";

export type LLMMessageRole = "system" | "user" | "assistant" | "tool";
export type LLMToolCallPayload = { id: string; name: string; args: Record<string, unknown>; thoughtSignature?: string };

export type LLMContentPart =
    | { type: "text"; text: string }
    | { type: "image_url"; image_url: { url: string; detail?: "low" | "high" | "auto" } };

export type LLMMessage = {
    role: LLMMessageRole;
    content: string | LLMContentPart[];
    reasoning?: string;
    openRouterReasoningDetails?: unknown[];
    toolCalls?: LLMToolCallPayload[];
    toolCallId?: string;
    name?: string;
    _debugMeta?: {
        marker?: string;
        depth?: number;
        order?: number;
        _fromHistory?: boolean;
        /** 這則聊天紀錄裡併進了聊天紀錄以外的內容（前綴不穩，不設快取斷點） */
        _mixedTail?: boolean;
        /** 最後一則聊天紀錄：Anthropic 原生端點在這裡設快取斷點 */
        _cacheBoundary?: boolean;
    };
};

export interface AssemblerInput {
    character: Character;
    history: ChatMessage[];
    preset: PresetConfig | null;
    worldBooks: WorldBookConfig[];
    regexes: RegexConfig[];
    userIdentity?: UserIdentity | null;
    userName?: string;
    appId?: string;
    /** Multi-tag filtering: entry is included only when ALL its tags ⊆ appTags. Overrides appId for tag matching. */
    appTags?: string[];
    featureFilterEnabled?: boolean;
    nativeToolHistory?: boolean;
    initialStateValues?: StateValue[];
    followUpCount?: number;
    followUpDelay?: number;
    timedWakeElapsedMinutes?: number;
    timedWakeIntent?: string;
    periodCareContext?: string;
    scheduleSummary?: string;
    currentSchedule?: string;
    longTermMemories?: string;
    coreMemories?: string;
    worldBookActivationContext?: string;  // override history-based keyword activation context
    /** 其他 App 的最近一兩筆事件（只供世界書觸發掃描，不影響時間線／記憶注入）。 */
    worldBookCrossAppContext?: string;
    /** 世界書觸發預設看最近幾則對話，預設 6；條目自己的 scanDepth 優先。 */
    worldBookScanDepth?: number;
    activateAllWorldBooks?: boolean;      // true = skip keyword matching, activate all non-disabled entries
    recentBlocks?: RecentBlock[];          // per-feature recent data blocks; last block wraps history
    unifiedRecentItems?: UnifiedRecentItem[]; // chronological short-term timeline mixing events and surviving history
    customStickerNames?: string;           // comma-separated custom sticker names for {{customStickers}} macro
    customStickerExample?: string;         // e.g. [表情包:小貓疑惑] for {{stickerExample}} macro
    musicLocal?: string;                   // local music titles for {{musicLocal}} macro
    musicCloud?: string;                   // netease playlist summary for {{musicCloud}} macro
    musicOnlineHint?: string;              // online search hint for {{musicOnlineHint}} macro
    timeContext?: CharacterTimeContext;     // precomputed system/character local time context
    promptTimestampOptions?: PromptTimestampOptions; // chat-history timestamp display options
    timeAware?: boolean;                   // when true, inject timestamps into chat history
    enableVision?: boolean;                // when true, image/sticker messages can send actual image data to LLM
    vnScenes?: string;                     // comma-separated VN scene names for {{vnScenes}} macro
    vnSprites?: string;                    // comma-separated VN sprite keys for {{vnSprites}} macro
    vnBeats?: string;                      // formatted beats outline for {{vnBeats}} macro
    vnCurrentBeat?: string;                // current beat title+description for {{vnCurrentBeat}} macro
    affinity?: string;                     // character's affinity toward user (0-100) for {{affinity}} macro
    tools?: string;                          // formatted tool definitions for {{tools}} macro
    cocreateWriteActions?: string;           // full co-create action set for {{cocreateWriteActions}} macro (write mode)
    cocreateReadActions?: string;            // read-only co-create action set for {{cocreateReadActions}} macro (discuss mode)
    groupTools?: string;                     // formatted tool definitions for {{groupTools}} macro (group chat)
    customAppRichMediaDirectives?: string;   // formatted custom app rich-media directives
    chatBilingualInstruction?: string;       // session-specific bilingual output rule for {{chatBilingualInstruction}}
    statusRegionSection?: string;            // {{statusRegionSection}} — 狀態區章節（native 原文 / 空 / 自定義契約）
    statusRegionExampleLine?: string;        // {{statusRegionExampleLine}} — 主動訊息輸出示例中的狀態區行
    statusRegionComposition?: string;        // {{statusRegionComposition}} — 文字聊天模式【輸出構成】行
    statusRegionFullExample?: string;        // {{statusRegionFullExample}} — 完整示例中的狀態值+內心行
    offlineBilingualInstruction?: string;    // offline-mode bilingual output rule for {{offlineBilingualInstruction}}
    offlineSummaryTag?: string;              // XML tag used for offline-mode summary output
    offlineStyle?: "inner" | "action";       // 線下寫法：內心／動作（只換仍是出廠原文的線下格式）
    checkPhoneBilingualInstruction?: string; // checkphone bilingual output rule for {{checkPhoneBilingualInstruction}}
    xiaohongshuBilingualInstruction?: string; // independent Xiaohongshu bilingual output rule for {{xiaohongshuBilingualInstruction}}
    phoneAppId?: string;
    phoneAppLabel?: string;
    phoneSnapshotSummary?: string;
    phoneLastRefreshAt?: string;
    characterRelations?: string;          // formatted world-group relationship marker
    /** 已自行注入現實世界／本體身分說明（或此次並非以角色身分發言，例如 NPC）時設 true，避免重複。 */
    skipAiSelfBlock?: boolean;
    /** 現實世界段裡本體角色的模型名；不給就用最近實際回覆的模型或私聊繫結的模型 */
    aiSelfModelName?: string;
    /** 組裝用的現在（毫秒）；不給就用真實時間。影響 {{time}} 等巨集與現實世界段 */
    now?: number;
    /** 想像類 App（劇情、漫卷、共創、查手機）：本體角色不套本體規則，現實世界段改帶「一起想像」那一句 */
    imaginative?: boolean;
    /**
     * 帶完整的現實世界段（世界觀、關係、所在地、天氣、節假日；不帶手機定位）。只給跟現實此刻有關的 App
     * （日記、行事曆、朋友圈發文）；預設只帶本體角色的身分說明。想像類 App 一律不帶。
     * 送去雲端存起來的範本（微信雲端）不要開：所在地、天氣、節假日會凍在同步當下。
     */
    includeRealWorld?: boolean;
    dwellingContext?: string;               // formatted dwelling layout snapshot for cross-app reference
    dwellingRoom?: string;
    dwellingFurniture?: string;
    dwellingItem?: string;
    dwellingItemPreview?: string;
    bookTitle?: string;
    chapterTitle?: string;
    chapterContent?: string;
    annotationHistory?: string;
    noteWallContext?: string;
    diaryEntryContext?: string;
    xiaohongshuFeedContext?: string;
    xiaohongshuUserPostContext?: string;
    xiaohongshuCommentContext?: string;
    xiaohongshuMentionContext?: string;
    interviewTheme?: string;
    interviewHostName?: string;
    interviewGuests?: string;
    interviewGuestCount?: string;
    interviewCurrentGuest?: string;
    interviewOtherGuests?: string;
    interviewQuestion?: string;
    interviewTranscript?: string;
    interviewPhase?: string;
    interviewRound?: string;
    interviewUserAnswer?: string;
    interviewCharacterAnswerHistory?: string;
    cocreateProjectContext?: string;
    cocreateCurrentMode?: string;
    cocreateCurrentChapter?: string;
    cocreateChapterIndex?: string;
    cocreateArchivedChapterContext?: string;
    cocreateWriterNotebook?: string;
}

type PromptBlock = {
    text: string;
    role: LLMMessageRole;
    depth: number;
    order: number;
    marker: string;
    fromHistory?: boolean;
    imageUrl?: string;      // vision: image URL/data URL attached to this prompt block
    reasoning?: string;
    openRouterReasoningDetails?: unknown[];
    toolCalls?: LLMToolCallPayload[];
    toolCallId?: string;
    toolName?: string;
};


function resolveHistoryPromptRole(msg: ChatMessage): Exclude<LLMMessageRole, "tool"> {
    // appHistoryRole：顯示身份與記憶身份分離（自定義APP卡片與現實橋文本訊息都在用）
    const appHistoryRole = msg.mediaData?.appHistoryRole;
    if (appHistoryRole === "system" || appHistoryRole === "assistant" || appHistoryRole === "user") {
        return appHistoryRole;
    }
    if (msg.role === "system" || msg.role === "assistant" || msg.role === "user") return msg.role;
    return "user";
}

function isImageGenerationMediaMessage(msg: ChatMessage): boolean {
    return msg.mediaType === "media_file"
        && msg.mediaData?.fileType === "image"
        && Boolean(msg.mediaData?.imageGenerationPrompt);
}

function formatPhotoDirective(msg: ChatMessage, prefix = ""): string {
    if (msg.mediaData?.avatarRecommendationForCharacterId) {
        const status = msg.mediaData.avatarRecommendationStatus;
        if (status === "accepted") return `${prefix}[頭像推薦:你已接受並使用這張頭像]`;
        if (status === "declined") return `${prefix}[頭像推薦:你已拒絕這張頭像]`;
        return `${prefix}[頭像推薦] 使用者向你推薦這張圖片作為你的新頭像。請根據人設自主決定：願意採用就在本次回覆末尾輸出[接受頭像推薦]；不採用則輸出[拒絕頭像推薦]。兩個控制標記不會展示給使用者。`;
    }
    const description = msg.mediaData?.label?.trim() || "圖片";
    const mode = msg.mediaData?.useReferenceImage === true ? "使用參考圖" : "不使用參考圖";
    return `${prefix}[照片:${mode}:${description}]`;
}

function formatImageGenerationDirective(msg: ChatMessage, prefix = ""): string {
    return formatPhotoDirective(msg, prefix);
}

function getPromptVisionImageUrl(msg: ChatMessage): string | undefined {
    if (((msg.mediaType === "image") || (msg.mediaType === "media_file" && msg.mediaData?.fileType === "image")) && msg.mediaUrl) {
        return msg.mediaUrl;
    }
    if (msg.role === "user" && msg.mediaType === "sticker") {
        const stickerUrl = msg.mediaData?.stickerUrl?.trim();
        return stickerUrl || undefined;
    }
    return undefined;
}

function formatDirectVisionBody(msg: ChatMessage, userName: string, charName: string): string {
    if (msg.mediaType === "sticker") return formatRichMediaForHistory(msg, userName, charName);
    return isImageGenerationMediaMessage(msg)
        ? formatImageGenerationDirective(msg)
        : formatPhotoDirective(msg);
}

function getAnnotatedSenderPrefix(body: string, msg: ChatMessage): string {
    const prefixMatch = body.match(/^\[.+?\]:\s*/);
    return prefixMatch ? prefixMatch[0] : (msg.senderName ? `[${msg.senderName}]: ` : "");
}

function formatAnnotatedVisionBody(msg: ChatMessage, body: string): string {
    const prefix = getAnnotatedSenderPrefix(body, msg);
    if (msg.mediaType === "sticker") {
        return `${prefix}${formatRichMediaForHistory(msg, "", "", true)}`;
    }
    return isImageGenerationMediaMessage(msg)
        ? formatImageGenerationDirective(msg, prefix)
        : prefix;
}

function formatAssistantImageHistoryText(msg: ChatMessage, body: string, showTs: boolean, ts: string): string {
    if (isImageGenerationMediaMessage(msg)) {
        const originalOutput = body.trim() || formatImageGenerationDirective(msg);
        const text = `系統記錄：這是你上一輪發送給使用者的圖片。\n原始輸出：${originalOutput}`;
        return showTs ? `${ts}\n${text}` : text;
    }
    return "系統記錄：這是你上一輪發送給使用者的圖片，請作為歷史圖片參考。";
}

function getValidNativeToolCalls(msg: ChatMessage, nativeResultIds: Set<string>): LLMToolCallPayload[] {
    return (msg.nativeToolCalls || [])
        .filter(call => nativeResultIds.has(call.id))
        .map(call => ({
            id: call.id,
            name: call.name,
            args: call.args,
            ...(call.thoughtSignature ? { thoughtSignature: call.thoughtSignature } : {}),
        }));
}

function isNativeToolResultMessage(msg: ChatMessage): boolean {
    return msg.mediaType === "tool_result" && !!msg.nativeToolResult;
}

function pushNativeToolHistoryBlock(params: {
    blocks: PromptBlock[];
    msg: ChatMessage;
    nativeResultIds: Set<string>;
    includedToolCallIds: Set<string>;
    depth: number;
    order: number;
    marker: string;
    text?: string;
}): boolean {
    const { blocks, msg, nativeResultIds, includedToolCallIds, depth, order, marker } = params;
    if (msg.nativeToolResult) {
        if (!includedToolCallIds.has(msg.nativeToolResult.toolCallId)) return true;
        blocks.push({
            text: msg.nativeToolResult.content || msg.content,
            role: "tool",
            depth,
            order,
            marker,
            fromHistory: true,
            toolCallId: msg.nativeToolResult.toolCallId,
            toolName: msg.nativeToolResult.name,
        });
        return true;
    }

    const toolCalls = getValidNativeToolCalls(msg, nativeResultIds);
    if (toolCalls.length === 0) return false;
    for (const call of toolCalls) includedToolCallIds.add(call.id);
    blocks.push({
        text: params.text ?? stripStateAndInnerForPrompt(msg.content || ""),
        role: "assistant",
        depth,
        order,
        marker,
        fromHistory: true,
        reasoning: msg.nativeToolReasoning,
        openRouterReasoningDetails: msg.nativeToolOpenRouterReasoningDetails,
        toolCalls,
    });
    return true;
}

function mergeMarkerText(base?: string, next?: string): string | undefined {
    const parts = [base, next]
        .flatMap(value => (value ? value.split(" + ") : []))
        .map(part => part.trim())
        .filter(Boolean);
    if (parts.length === 0) return undefined;
    return Array.from(new Set(parts)).join(" + ");
}

function resolveTimeAware(value?: boolean): boolean {
    return resolvePromptTimeAware(value);
}

function applyTimeContextToMacroEngine(engine: MacroEngine, timeContext: CharacterTimeContext, timeAware = resolvePromptTimeAware()): void {
    engine.timeAware = timeAware;
    engine.timeContext = timeContext.timeContext;
    engine.systemTimeZone = timeContext.systemTimeZone;
    engine.characterTime = timeContext.characterTime;
    engine.characterTimeZone = timeContext.characterTimeZone;
    engine.characterWeekday = timeContext.characterWeekday;
}

// ── Helper: normalize role string → LLMMessageRole ──
function normalizeRole(role: string): LLMMessageRole {
    if (role === "user" || role === "assistant" || role === "system") return role;
    return "system";
}

// ── Helper: build user persona text ──
export function buildUserPersonaText(userIdentity: UserIdentity | null | undefined, resolvedUserName: string): string {
    const parts: string[] = [];
    if (userIdentity) {
        parts.push(`The user's name is ${userIdentity.name}.`);
        if (userIdentity.gender && userIdentity.gender !== "保密") parts.push(`Gender: ${userIdentity.gender}`);
        if (userIdentity.age) parts.push(`Age: ${userIdentity.age}`);
        if (userIdentity.occupation) parts.push(`Occupation: ${userIdentity.occupation}`);
        if (userIdentity.bio) parts.push(`Bio: ${userIdentity.bio}`);
        if (userIdentity.customSettings) parts.push(`${userIdentity.customSettings}`);
    } else {
        parts.push(`The user's name is ${resolvedUserName}.`);
    }
    return parts.join("\n");
}

// ── Helper: determine processing order from prompt_order ──
function buildProcessingOrder(preset: PresetConfig): Prompt[] {
    if (!preset.prompt_order?.length) return preset.prompts;

    const map = new Map(preset.prompts.map(p => [p.identifier, p]));
    const ordered: Prompt[] = [];
    const seen = new Set<string>();

    for (const entry of preset.prompt_order) {
        if (seen.has(entry.identifier)) continue;
        seen.add(entry.identifier);
        const prompt = map.get(entry.identifier);
        if (prompt) {
            ordered.push(prompt);
        } else {
            // Marker entry not in prompts array — create synthetic marker
            ordered.push({
                identifier: entry.identifier,
                name: entry.identifier,
                role: "system",
                content: "",
                injection_depth: 0,
                enabled: true,
                marker: true,
            });
        }
    }

    for (const p of preset.prompts) {
        if (!seen.has(p.identifier)) {
            ordered.push(p);
            seen.add(p.identifier);
        }
    }

    return ordered;
}

// ── Helper: resolve effective tags for a prompt (new tags field > legacy featureTag + followUpOnly) ──
function getPromptTags(p: Prompt): string[] | null {
    if (p.tags && p.tags.length > 0) return p.tags;
    // Backward compat: convert legacy fields
    const legacy: string[] = [];
    if (p.featureTag) legacy.push(p.featureTag);
    if (p.followUpOnly) legacy.push("followup");
    return legacy.length > 0 ? legacy : null;
}

// ── Helper: check if prompt is enabled (prompt_order overrides prompt.enabled) ──
function isPromptEnabled(prompt: Prompt, promptOrder?: PromptOrderEntry[]): boolean {
    if (promptOrder) {
        const entry = promptOrder.find(e => e.identifier === prompt.identifier);
        if (entry) return entry.enabled;
    }
    return prompt.enabled;
}


// ── Helper: sanitize identifier into valid XML tag name ──
function toXmlTag(identifier: string): string {
    // Replace non-alphanumeric (except _ and -) with underscore, ensure starts with letter
    let tag = identifier.replace(/[^a-zA-Z0-9_\-]/g, "_");
    if (!/^[a-zA-Z]/.test(tag)) tag = "x_" + tag;
    return tag;
}

// ── 最近一次組裝的分類估算（用量紀錄顯示「人設／記憶／聊天紀錄／世界書」各約多少 token）──
export type PromptBreakdown = { persona: number; memory: number; history: number; worldBook: number; other: number };
let lastAssemblyBreakdown: PromptBreakdown | null = null;
/** 取最近一次 assemblePromptPayload 的分類估算（只在組裝當下計算，不重掃）。 */
export function getLastAssemblyBreakdown(): PromptBreakdown | null {
    return lastAssemblyBreakdown;
}
function breakdownCategory(b: PromptBlock): keyof PromptBreakdown {
    const m = b.marker || "";
    if (b.fromHistory || m.startsWith("History") || m.startsWith("shortTermMemory") || m.startsWith("ShortTerm Event")) return "history";
    if (m === "charDescription" || m === "charPersonality") return "persona";
    if (m === "memoryCore" || m === "memoryLongTerm") return "memory";
    if (m === "worldInfoBefore" || m === "worldInfoAfter" || m.startsWith("WB")) return "worldBook";
    return "other";
}

function wrapXml(tag: string, content: string): string {
    return `<${tag}>\n${content}\n</${tag}>`;
}

// ── Helper: get content for a marker entry ──
function applyWorldInfoRegex(text: string, regexGroups: RegexConfig[], ctx?: RegexContext): string {
    return applyRegex(text, regexGroups, 5, { isPrompt: true, ...ctx });
}

function getMarkerContent(
    identifier: string,
    character: Character,
    userPersonaText: string,
    wbBeforeEntries: WorldBookEntry[],
    wbAfterEntries: WorldBookEntry[],
    scheduleSummary?: string,
    coreMemories?: string,
    longTermMemories?: string,
    regexGroups?: RegexConfig[],
    regexCtx?: RegexContext,
    characterRelations?: string,
    dwellingContext?: string,
): string | null {
    switch (identifier) {
        case "charDescription":
            return `You are ${character.name}.\n${character.persona}`;
        case "charPersonality":
            return character.personality?.trim() || null;
        case "personaDescription":
            return userPersonaText;
        case "worldInfoBefore": {
            if (wbBeforeEntries.length === 0) return null;
            const sorted = [...wbBeforeEntries].sort((a, b) => (a.insertion_order ?? 50) - (b.insertion_order ?? 50));
            return sorted.map(e => regexGroups ? applyWorldInfoRegex(e.content, regexGroups, regexCtx) : e.content).join("\n\n");
        }
        case "worldInfoAfter": {
            if (wbAfterEntries.length === 0) return null;
            const sorted = [...wbAfterEntries].sort((a, b) => (a.insertion_order ?? 50) - (b.insertion_order ?? 50));
            return sorted.map(e => regexGroups ? applyWorldInfoRegex(e.content, regexGroups, regexCtx) : e.content).join("\n\n");
        }
        case "calendarSchedule":
            return scheduleSummary?.trim() || null;
        case "memoryCore":
            return coreMemories?.trim() || null;
        case "memoryLongTerm":
            return longTermMemories?.trim() || null;
        case "characterRelations": {
            const relations = characterRelations?.trim() || formatCharacterRelationsForPrompt(character.id).trim();
            return relations || null;
        }
        case "dwellingContext": {
            if (dwellingContext?.trim()) return dwellingContext;
            // Auto-load from in-memory cache if not explicitly provided
            const cached = readDwellingLayoutCache(character.id);
            return cached ? formatDwellingContext(cached.layout, cached.updatedAt) : null;
        }
        case "chatHistory":     // backward compat
        case "shortTermMemory":
            return null; // handled separately — chat history injected via depth-based blocks
        default:
            return null;
    }
}

function pushChronologicalShortTermBlocks(params: {
    blocks: PromptBlock[];
    items: UnifiedRecentItem[];
    history: ChatMessage[];
    resolvedUserName: string;
    characterName: string;
    timeAware: boolean;
    timestampOptions?: PromptTimestampOptions;
    visionEnabled: boolean;
    nativeToolHistory?: boolean;
}) {
    const {
        blocks,
        items,
        history,
        resolvedUserName,
        characterName,
        timeAware,
        timestampOptions,
        visionEnabled,
    } = params;

    const totalItems = items.length;
    const wrapperOpenDepth = totalItems + 1;
    blocks.push({
        text: "<shortTermMemory>",
        role: "system",
        depth: wrapperOpenDepth,
        order: 999,
        marker: "shortTermMemory-open",
    });

    let prevTs = "";
    let prevRole = "";
    let prevWasHistory = false;
    const nativeResultIds = new Set(history
        .map(msg => msg.nativeToolResult?.toolCallId)
        .filter((id): id is string => Boolean(id)));
    const includedToolCallIds = new Set<string>();

    const retractionSeen = retractedSeen(history);
    items.forEach((item, idx) => {
        const depth = totalItems - idx;
        if (item.kind === "event") {
            prevWasHistory = false;
            blocks.push({
                text: item.text,
                role: "system",
                depth,
                order: 999,
                marker: `ShortTerm Event [${item.sourceTag}]`,
            });
            return;
        }

        const msg = history[item.historyIndex];
        if (!msg) return;
        if (msg.isRetracted && !retractionSeen[item.historyIndex]) {
            blocks.push({ text: unseenRetractionText(resolvedUserName), role: "system", depth, order: 999, marker: `History [${item.historyIndex}] (retracted)`, fromHistory: true });
            return;
        }
        if (params.nativeToolHistory && pushNativeToolHistoryBlock({
            blocks,
            msg,
            nativeResultIds,
            includedToolCallIds,
            depth,
            order: 999,
            marker: `History [${item.historyIndex}]`,
        })) {
            prevWasHistory = true;
            prevRole = msg.role;
            prevTs = (timeAware && msg.createdAt) ? formatChatTimestamp(msg.createdAt, timestampOptions) : "";
            return;
        }
        if (msg.mediaType === "music_notify"
            || msg.mediaType === "tool_notice"
            || isNativeToolResultMessage(msg)
            || msg.mediaType === "memory_write_request") return;

        const promptRole = resolveHistoryPromptRole(msg);
        const ts = (timeAware && msg.createdAt) ? formatChatTimestamp(msg.createdAt, timestampOptions) : "";
        const showTs = ts && prevWasHistory && ts === prevTs && promptRole === prevRole ? false : Boolean(ts);
        prevTs = ts;
        prevRole = promptRole;
        prevWasHistory = true;

        let body = stripStateAndInnerForPrompt(msg.content);
        let imageUrl: string | undefined;

        if (msg.mediaType) {
            const visionImageUrl = visionEnabled ? getPromptVisionImageUrl(msg) : undefined;
            if (visionImageUrl) {
                body = formatDirectVisionBody(msg, resolvedUserName, characterName);
                imageUrl = visionImageUrl;
            } else {
                body = formatRichMediaForHistory(msg, resolvedUserName, characterName);
            }
        }

        if (!body.trim() && !imageUrl) return;

        const isAssistantImage = imageUrl && msg.role === "assistant" && msg.mediaType === "media_file";
        const text = isAssistantImage
            ? formatAssistantImageHistoryText(msg, body, Boolean(showTs), ts)
            : (showTs ? `${ts}\n${body}` : body);
        blocks.push({
            text,
            role: isAssistantImage ? "user" : promptRole,
            depth,
            order: 999,
            marker: `History [${item.historyIndex}]`,
            fromHistory: true,
            imageUrl,
        });

        if (msg.isRetracted) {
            const notice = seenRetractionText(resolvedUserName, msg.role !== "user");
            blocks.push({
                text: notice,
                role: "system",
                depth,
                order: 1000,
                marker: `History [${item.historyIndex}] (retracted)`,
                fromHistory: true,
            });
        }
    });

    blocks.push({
        text: "</shortTermMemory>",
        role: "system",
        depth: 1,
        order: Number.MAX_SAFE_INTEGER,
        marker: "shortTermMemory-close",
    });
}

function resolveBeforeHistoryDepth(historyLength: number, chronologicalItemLength?: number): number {
    return Math.max(996, historyLength + 2, (chronologicalItemLength ?? 0) + 2);
}

// ── Helper: classify world book entry position ──
function isWBBeforePosition(entry: WorldBookEntry): boolean {
    return entry.position === 0 || entry.position === "before_char";
}

function isWBAtDepthPosition(entry: WorldBookEntry): boolean {
    return entry.position === 4;
}

/**
 * 按深度插入的條目在同一深度的排序值。聊天紀錄的排序值是 999，條目要排在它前面，
 * 後面才剛好還有 depth 則訊息（酒館 @D 的意思）。insertion_order 999 以上（酒館常見 100～1000+）
 * 壓進 [998.5, 999) 並保持大小順序；998 以下原樣，不動既有排序。
 */
function worldBookDepthOrder(entry: WorldBookEntry): number {
    const order = entry.insertion_order ?? 50;
    return order < 999 ? order : 999 - 1 / (order - 997);
}

// 全域語言指示（一條，兩個組裝入口共用）：所有結構化輸出解析器只認繁體標籤，
// 模型回簡體會讓工具／動作／查手機區塊整塊丟失。放最前面（depth 最大）以免被埋沒。
// 注意：不要在這段文字裡寫方括號標籤範例，以免被 input regex 誤處理。
const TRADITIONAL_OUTPUT_INSTRUCTION =
    "【語言】所有回覆與結構化輸出（工具標籤、動作標籤、查手機各區塊、朋友圈、回覆標記等）一律使用繁體中文，不要輸出簡體中文；區塊標題與欄位名稱也必須用繁體。";

/**
 * Core Engine: Assembles the final LLM payload array using Depth and Order injection rules.
 * 完全由預設驅動：巨集展開、prompt_order（缺失時按 prompts 陣列順序）、
 * RELATIVE/ABSOLUTE injection_position 分類、標記條目定位。
 * 預設裡沒有的東西一律不注入——不存在人設/世界書/記憶的硬編碼兜底。
 */
export function assemblePromptPayload(input: AssemblerInput): LLMMessage[] {
    const { character, history, preset, regexes, userIdentity, userName = "User",
        longTermMemories, coreMemories } = input;
    // 整本關閉或所在分組關閉的世界書不注入；單條開關在下面逐條判斷。
    const worldBooks = filterActiveWorldBooks(input.worldBooks ?? []);
    // 本體模式（現實世界設定）：他是 AI 本人，沒有自己的時區與日程。
    const aiSelf = !input.skipAiSelfBlock && isAiSelfCharacter(character.id);
    const scheduleSummary = aiSelf ? "" : input.scheduleSummary;
    const appId = input.appId ?? "chat";
    const filterEnabled = input.featureFilterEnabled !== false;
    const followUpCount = input.followUpCount ?? 0;
    // Compute active tags: appTags if provided, else derive from appId + followUpCount
    const activeTags: string[] = input.appTags
        ? [...input.appTags]
        : [appId, ...(followUpCount > 0 ? ["followup"] : [])];
    const followUpDelay = input.followUpDelay ?? 0;
    const timedWakeElapsedMinutes = input.timedWakeElapsedMinutes ?? 0;
    const timedWakeIntent = input.timedWakeIntent ?? "";
    const periodCareContext = input.periodCareContext ?? "";
    const resolvedUserName = userIdentity?.name || userName;
    const blocks: PromptBlock[] = [];
    // 全域繁體輸出指示：放最前面（depth 最大），不逐個改 26 個 checkphone prompt。
    blocks.push({
        text: TRADITIONAL_OUTPUT_INSTRUCTION,
        role: "system",
        depth: 100000,
        order: 0,
        marker: "TraditionalOutput",
    });
    const timeAware = resolveTimeAware(input.timeAware);
    const promptTimeContext = input.timeContext ?? buildCharacterTimeContext(aiSelf ? undefined : character.timeZone, input.now === undefined ? undefined : new Date(input.now));
    const promptTimestampOptions = input.promptTimestampOptions
        ?? getPromptTimestampOptionsForTimeContext(promptTimeContext);

    // --- World Book keyword activation ---
    const { context: recentHistoryStr, scoped: scopedWbContext } = buildWorldBookScan(input, history, { char: character.name, user: resolvedUserName });
    const wbScenes = scenesForTags(activeTags);
    const wbCandidates = worldBooks.flatMap(wb => (wb.entries || []).filter(entry => !entry.disable && entryInScenes(entry, wbScenes)));
    let activatedWBEntries: WorldBookEntry[] = wbCandidates.filter(entry =>
        input.activateAllWorldBooks || isWorldBookEntryActivated(entry, recentHistoryStr, scopedWbContext));
    if (usesWorldBookChain(activeTags)) {
        activatedWBEntries = chainWorldBookEntries(activatedWBEntries, wbCandidates, new MacroEngine(character.name, resolvedUserName), isWorldBookEntryActivated);
    }

    // {{state}} is the explicit state update input; keep it separate from chat history/short-term memory.
    const latestStateValues = input.initialStateValues?.length ? input.initialStateValues : findLatestStateValues(history);
    const stateStr = formatStateValuesForPrompt(latestStateValues, !history.some(msg => msg.role === "assistant"));

    if (preset) {
        // ════════════════════════════════════════════════════════
        // PRESET DRIVEN PATH —— 所設即所得
        // 預設裡有什麼條目就注入什麼，沒有 prompt_order 時按 prompts
        // 陣列順序處理（與預設管理介面看到的順序一致）。這裡不做任何
        // 人設/世界書/記憶的硬編碼兜底。
        // ════════════════════════════════════════════════════════

        const engine = new MacroEngine(character.name, resolvedUserName);
        engine.nowMs = input.now;
        applyTimeContextToMacroEngine(engine, promptTimeContext, timeAware);
        engine.lastUserMessage = history.filter(m => m.role === "user").pop()?.content ?? "";
        engine.lastCharMessage = history.filter(m => m.role === "assistant").pop()?.content ?? "";
        engine.lastMessage = history.length > 0 ? history[history.length - 1].content : "";
        engine.description = character.persona ?? "";
        engine.personality = character.personality ?? "";
        engine.persona = userIdentity?.bio ?? "";
        engine.stateStr = stateStr;
        engine.followUpCount = followUpCount;
        engine.followUpDelay = followUpDelay;
        engine.timedWakeElapsedMinutes = String(timedWakeElapsedMinutes);
        engine.timedWakeIntent = timedWakeIntent;
        engine.periodCareContext = periodCareContext;
        engine.customStickerNames = input.customStickerNames ?? "";
        engine.customStickerExample = input.customStickerExample ?? "";
        engine.musicLocal = input.musicLocal ?? "";
        engine.musicCloud = input.musicCloud ?? "";
        engine.musicOnlineHint = input.musicOnlineHint ?? "";
        engine.currentSchedule = aiSelf ? "" : (input.currentSchedule ?? "");
        engine.vnScenes = input.vnScenes ?? "";
        engine.vnSprites = input.vnSprites ?? "";
        engine.vnBeats = input.vnBeats ?? "";
        engine.vnCurrentBeat = input.vnCurrentBeat ?? "";
        engine.affinity = input.affinity ?? "";
        engine.tools = input.tools ?? "";
        engine.cocreateWriteActions = input.cocreateWriteActions ?? "";
        engine.cocreateReadActions = input.cocreateReadActions ?? "";
        engine.groupTools = input.groupTools ?? "";
        engine.customAppRichMediaDirectives = input.customAppRichMediaDirectives ?? "";
        engine.chatBilingualInstruction = input.chatBilingualInstruction ?? "";
        engine.statusRegionSection = input.statusRegionSection ?? "";
        engine.statusRegionExampleLine = input.statusRegionExampleLine ?? "";
        engine.statusRegionComposition = input.statusRegionComposition ?? "";
        engine.statusRegionFullExample = input.statusRegionFullExample ?? "";
        engine.offlineBilingualInstruction = input.offlineBilingualInstruction ?? "";
        engine.offlineSummaryTag = input.offlineSummaryTag ?? "summary";
        engine.checkPhoneBilingualInstruction = input.checkPhoneBilingualInstruction ?? "";
        engine.xiaohongshuBilingualInstruction = input.xiaohongshuBilingualInstruction ?? "";
        engine.phoneAppId = input.phoneAppId ?? "";
        engine.phoneAppLabel = input.phoneAppLabel ?? "";
        engine.phoneSnapshotSummary = input.phoneSnapshotSummary ?? "";
        engine.phoneLastRefreshAt = input.phoneLastRefreshAt ?? "";
        engine.dwellingRoom = input.dwellingRoom ?? "";
        engine.dwellingFurniture = input.dwellingFurniture ?? "";
        engine.dwellingItem = input.dwellingItem ?? "";
        engine.dwellingItemPreview = input.dwellingItemPreview ?? "";
        engine.bookTitle = input.bookTitle ?? "";
        engine.chapterTitle = input.chapterTitle ?? "";
        engine.chapterContent = input.chapterContent ?? "";
        engine.annotationHistory = input.annotationHistory ?? "";
        engine.noteWallContext = input.noteWallContext ?? "";
        engine.diaryEntryContext = input.diaryEntryContext ?? "";
        engine.xiaohongshuFeedContext = input.xiaohongshuFeedContext ?? "";
        engine.xiaohongshuUserPostContext = input.xiaohongshuUserPostContext ?? "";
        engine.xiaohongshuCommentContext = input.xiaohongshuCommentContext ?? "";
        engine.xiaohongshuMentionContext = input.xiaohongshuMentionContext ?? "";
        engine.interviewTheme = input.interviewTheme ?? "";
        engine.interviewHostName = input.interviewHostName ?? "";
        engine.interviewGuests = input.interviewGuests ?? "";
        engine.interviewGuestCount = input.interviewGuestCount ?? "";
        engine.interviewCurrentGuest = input.interviewCurrentGuest ?? "";
        engine.interviewOtherGuests = input.interviewOtherGuests ?? "";
        engine.interviewQuestion = input.interviewQuestion ?? "";
        engine.interviewTranscript = input.interviewTranscript ?? "";
        engine.interviewPhase = input.interviewPhase ?? "";
        engine.interviewRound = input.interviewRound ?? "";
        engine.interviewUserAnswer = input.interviewUserAnswer ?? "";
        engine.interviewCharacterAnswerHistory = input.interviewCharacterAnswerHistory ?? "";
        engine.cocreateProjectContext = input.cocreateProjectContext ?? "";
        engine.cocreateCurrentMode = input.cocreateCurrentMode ?? "";
        engine.cocreateCurrentChapter = input.cocreateCurrentChapter ?? "";
        engine.cocreateChapterIndex = input.cocreateChapterIndex ?? "";
        engine.cocreateArchivedChapterContext = input.cocreateArchivedChapterContext ?? "";
        engine.cocreateWriterNotebook = input.cocreateWriterNotebook ?? "";

        const userPersonaText = buildUserPersonaText(userIdentity, resolvedUserName);
        const processingOrder = buildProcessingOrder(preset!);

        // Classify WB entries for marker placement
        const wbBeforeEntries = activatedWBEntries.filter(e => isWBBeforePosition(e));
        const wbAfterEntries = activatedWBEntries.filter(e => !isWBBeforePosition(e) && !isWBAtDepthPosition(e));
        const wbAtDepthEntries = activatedWBEntries.filter(e => isWBAtDepthPosition(e));

        let orderIdx = 0;
        let afterChatHistory = false;
        let afterOrderIdx = 0;
        const beforeHistoryDepth = resolveBeforeHistoryDepth(history.length, input.unifiedRecentItems?.length);
        const absoluteEntries: { prompt: Prompt; content: string; promptIndex: number }[] = [];

        for (let promptIndex = 0; promptIndex < processingOrder.length; promptIndex += 1) {
            const p = processingOrder[promptIndex];

            // shortTermMemory (or legacy chatHistory) marker: entries after this go to depth 0.
            // 分界作用不受開關影響（關掉也不改變其餘條目的排序）；開關只控制歷史/短期記憶是否注入，見 CHAT HISTORY 段。
            if (p.marker && (p.identifier === "shortTermMemory" || p.identifier === "chatHistory")) {
                afterChatHistory = true;
                continue;
            }

            if (!isPromptEnabled(p, preset!.prompt_order)) continue;

            // Tag-based filtering: entry's tags must ALL be present in activeTags
            if (filterEnabled && !p.marker) {
                const entryTags = getPromptTags(p);
                if (entryTags && !entryTags.every(t => activeTags.includes(t))) continue;
            }

            if (p.marker) {

                let markerContent = getMarkerContent(
                    p.identifier, character, userPersonaText,
                    wbBeforeEntries, wbAfterEntries,
                    scheduleSummary,
                    coreMemories,
                    longTermMemories,
                    regexes, { macroEngine: engine, activeTags },
                    input.characterRelations,
                    input.dwellingContext,
                );
                if (markerContent) {
                    // Expand macros in marker content ({{char}}/{{user}} in char descriptions etc.)
                    markerContent = engine.expand(markerContent);
                    markerContent = postProcessTrim(markerContent).trim();
                    if (markerContent) {
                        const xmlText = wrapXml(toXmlTag(p.identifier), markerContent);
                        if (afterChatHistory) {
                            blocks.push({
                                text: xmlText,
                                role: "system",
                                depth: 0,
                                order: 10 + afterOrderIdx++,
                                marker: p.identifier,
                            });
                        } else {
                            blocks.push({
                                text: xmlText,
                                role: "system",
                                depth: beforeHistoryDepth,
                                order: orderIdx++,
                                marker: p.identifier,
                            });
                        }
                    }
                }
                continue;
            }

            // Expand macros in prompt content
            const charIsAiSelf = isAiSelfCharacter(character.id);
            let content = engine.expand(adaptStoryFormatRules(p.identifier, adaptOfflineFormatRules(p.identifier, adaptChatOutputRules(p.identifier, adaptPresetFactoryText(adaptFactoryTone(p.content)), charIsAiSelf), character.id, charIsAiSelf, input.offlineStyle), character.id));
            content = postProcessTrim(content).trim();
            if (!content) continue;

            const role = normalizeRole(p.role);

            if ((p.injection_position ?? 0) === 0) {
                // RELATIVE entry
                if (afterChatHistory) {
                    // After chatHistory marker → inject after chat history (depth 0)
                    blocks.push({
                        text: content,
                        role,
                        depth: 0,
                        order: 10 + afterOrderIdx++,
                        marker: p.name || p.identifier,
                    });
                } else {
                    // Before chatHistory marker -> system prompt area above the current history range.
                    blocks.push({
                        text: content,
                        role,
                        depth: beforeHistoryDepth,
                        order: orderIdx++,
                        marker: p.name || p.identifier,
                    });
                }
            } else {
                // ABSOLUTE: will be injected at specific chat depth
                absoluteEntries.push({ prompt: p, content, promptIndex });
            }
        }

        // Sort and inject ABSOLUTE entries
        const rolePriority: Record<string, number> = { system: 0, user: 1, assistant: 2 };
        absoluteEntries.sort((a, b) => {
            const da = a.prompt.injection_depth ?? 0;
            const db = b.prompt.injection_depth ?? 0;
            if (da !== db) return da - db;
            if (a.promptIndex !== b.promptIndex) return a.promptIndex - b.promptIndex;
            return (rolePriority[normalizeRole(a.prompt.role)] ?? 9) - (rolePriority[normalizeRole(b.prompt.role)] ?? 9);
        });

        let prevAbsDepth = -1;
        let absDepthOrder = 0;
        absoluteEntries.forEach(entry => {
            const d = entry.prompt.injection_depth ?? 0;
            if (d !== prevAbsDepth) { absDepthOrder = 0; prevAbsDepth = d; }
            blocks.push({
                text: entry.content,
                role: normalizeRole(entry.prompt.role),
                depth: d,
                order: absDepthOrder++, // lower than history's 999 → appears before history at same depth
                marker: entry.prompt.name || entry.prompt.identifier,
            });
        });

        // World book at-depth entries (position=4) — injected at specific chat depth
        wbAtDepthEntries.forEach(entry => {
            let content = engine.expand(entry.content);
            content = postProcessTrim(content).trim();
            if (!content) return;
            content = applyWorldInfoRegex(content, regexes, { macroEngine: engine, activeTags });
            const role = entry.role === 1 ? "user" : (entry.role === 2 ? "assistant" : "system");
            blocks.push({
                // 系統角色的條目夾在聊天紀錄中間，Claude／Gemini 會轉成 user 訊息；包上標籤，模型才分得出是設定、不是對方說的話
                text: role === "system" ? wrapXml("worldInfo", content) : content,
                role,
                depth: entry.depth ?? 4,
                order: worldBookDepthOrder(entry),
                marker: `WB: ${entry.key}`,
            });
        });

    }

    // --- CHAT HISTORY / SHORT-TERM MEMORY ---
    // shortTermMemory/chatHistory 標記條目被關閉時，跳過聊天曆史與短期記憶注入
    // （標記的分界作用不受開關影響，見 prompt_order 迴圈）
    const historyMarkerPrompt = preset
        ? preset.prompts.find(p => p.marker && (p.identifier === "shortTermMemory" || p.identifier === "chatHistory"))
        : undefined;
    // 條目存在且開啟才注入；條目被關閉或預設中沒有該條目都不注入（沒有就沒有）。
    // 僅在完全未選擇預設時保持注入兜底。
    const historyInjectionEnabled = !preset
        || (historyMarkerPrompt ? isPromptEnabled(historyMarkerPrompt, preset.prompt_order) : false);
    const useChronologicalShortTerm = Boolean(input.unifiedRecentItems && input.unifiedRecentItems.length > 0);

    if (!historyInjectionEnabled) {
        // 歷史注入被關閉：不輸出 <shortTermMemory>、近期動態與聊天記錄
    } else if (useChronologicalShortTerm) {
        pushChronologicalShortTermBlocks({
            blocks,
            items: input.unifiedRecentItems!,
            history,
            resolvedUserName,
            characterName: character.name,
            timeAware,
            timestampOptions: promptTimestampOptions,
            visionEnabled: input.enableVision === true,
            nativeToolHistory: input.nativeToolHistory === true,
        });
    } else if (preset) {
        // Wrap chat history section in XML tags with per-feature recent blocks
        const rb = input.recentBlocks ?? [];
        const lastBlock = rb.length > 0 ? rb[rb.length - 1] : null;
        // The last block wraps history (if it has empty content); others are complete blocks
        const historyWrapperTag = lastBlock && !lastBlock.content ? lastBlock.tag : null;

        blocks.push({
            text: "<shortTermMemory>",
            role: "system",
            depth: history.length + 1,
            order: 999,
            marker: "shortTermMemory-open",
        });

        // Emit non-current-feature blocks as complete XML blocks (above history)
        let blockOrder = 1001;
        for (const b of rb) {
            if (b === lastBlock && historyWrapperTag) continue; // skip — will wrap history
            if (!b.content) continue;
            blocks.push({
                text: `<${b.tag}>\n${b.content}\n</${b.tag}>`,
                role: "system",
                depth: history.length + 1,
                order: blockOrder++,
                marker: b.tag,
            });
        }

        // Current feature wraps history OR is emitted as a complete block
        if (historyWrapperTag && history.length > 0) {
            blocks.push({
                text: `<${historyWrapperTag}>`,
                role: "system",
                depth: history.length + 1,
                order: blockOrder++,
                marker: `${historyWrapperTag}-open`,
            });
            blocks.push({
                text: `</${historyWrapperTag}>`,
                role: "system",
                depth: 1,
                order: 1000,
                marker: `${historyWrapperTag}-close`,
            });
        }

        blocks.push({
            text: "</shortTermMemory>",
            role: "system",
            depth: 1,
            order: Number.MAX_SAFE_INTEGER,
            marker: "shortTermMemory-close",
        });
    }

    // --- History Messages ---
    if (historyInjectionEnabled && !useChronologicalShortTerm) {
        const historyLen = history.length;
        const visionEnabled = input.enableVision === true;
        const nativeResultIds = new Set(history
            .map(msg => msg.nativeToolResult?.toolCallId)
            .filter((id): id is string => Boolean(id)));
        const includedToolCallIds = new Set<string>();

        let prevTs = "";
        let prevRole = "";
        const retractionSeen = retractedSeen(history);
        history.forEach((msg, idx) => {
            const distFromBottom = historyLen - idx;
            if (msg.isRetracted && !retractionSeen[idx]) {
                blocks.push({ text: unseenRetractionText(resolvedUserName), role: "system", depth: distFromBottom, order: 999, marker: `History [${distFromBottom}] (retracted)`, fromHistory: true });
                return;
            }
            if (input.nativeToolHistory && pushNativeToolHistoryBlock({
                blocks,
                msg,
                nativeResultIds,
                includedToolCallIds,
                depth: distFromBottom,
                order: 999,
                marker: `History [${distFromBottom}]`,
            })) {
                prevTs = (timeAware && msg.createdAt) ? formatChatTimestamp(msg.createdAt, promptTimestampOptions) : "";
                prevRole = msg.role;
                return;
            }

            // UI-only notification — skip from prompt
            if (msg.mediaType === "music_notify"
                || msg.mediaType === "tool_notice"
                || isNativeToolResultMessage(msg)
                || msg.mediaType === "memory_write_request") return;

            const promptRole = resolveHistoryPromptRole(msg);
            const ts = (timeAware && msg.createdAt) ? formatChatTimestamp(msg.createdAt, promptTimestampOptions) : "";
            const showTs = ts && !(ts === prevTs && promptRole === prevRole);
            prevTs = ts;
            prevRole = promptRole;
            let body = stripStateAndInnerForPrompt(msg.content);
            let imageUrl: string | undefined;

            // Format rich-media messages as bracket markers so the AI sees them in context
            if (msg.mediaType) {
                const visionImageUrl = visionEnabled ? getPromptVisionImageUrl(msg) : undefined;
                if (visionImageUrl) {
                    body = formatDirectVisionBody(msg, resolvedUserName, character?.name || "對方");
                    imageUrl = visionImageUrl;
                } else {
                    body = formatRichMediaForHistory(msg, resolvedUserName, character?.name || "對方");
                }
            }

            // 模擬拉黑：被使用者拒收的角色訊息在提示詞歷史裡顯式標註，
            // 模型每輪都能看到自己訊息被拒收的直接證據，持續保持被拉黑的知情狀態
            if (msg.role === "assistant" && msg.status === "rejected") {
                const rejectedMark = "[系統標註：這條訊息已發出，但被對方拒收了]";
                body = body.trim() ? `${body}\n${rejectedMark}` : rejectedMark;
            }

            if (!body.trim() && !imageUrl) return;
            const isAssistantImage = imageUrl && msg.role === "assistant" && msg.mediaType === "media_file";
            const text = isAssistantImage
                ? formatAssistantImageHistoryText(msg, body, Boolean(showTs), ts)
                : (showTs ? `${ts}\n${body}` : body);
            blocks.push({
                text,
                role: isAssistantImage ? "user" : promptRole,
                depth: distFromBottom,
                order: 999,
                marker: `History [${distFromBottom}]`,
                fromHistory: true,
                imageUrl,
            });

            // Retracted: keep the original message above, then append a system notice
            if (msg.isRetracted) {
                const notice = seenRetractionText(resolvedUserName, msg.role !== "user");
                blocks.push({
                    text: notice,
                    role: "system",
                    depth: distFromBottom,
                    order: 1000,
                    marker: `History [${distFromBottom}] (retracted)`,
                    fromHistory: true,
                });
            }
        });
    }

    // 本體／現實世界：預設只有本體角色的身分說明（想像類 App 換成「一起想像」那一句）；
    // 呼叫端明確要（includeRealWorld）才帶完整的現實世界段。呼叫端已自備時用 skipAiSelfBlock 跳過。
    if (!input.skipAiSelfBlock) {
        let realWorldBlock = "";
        try {
            realWorldBlock = input.includeRealWorld && !input.imaginative
                ? buildRealWorldPromptBlock({
                    characterId: character.id,
                    characterName: character.name,
                    characterTimeZone: character.timeZone,
                    userName: resolvedUserName,
                    modelName: input.aiSelfModelName || resolveAiSelfModelName(character.id),
                    includeLocation: false,
                    // 預設有放 {{timeContext}} 時現在幾點交給它，這裡不再講一次；自訂預設沒放就照講
                    hasNowBlock: Boolean(preset?.prompts?.some(p => !p.marker
                        && isPromptEnabled(p, preset.prompt_order)
                        && /\{\{\s*timeContext\s*\}\}/i.test(p.content ?? ""))),
                    timeAware: input.timeAware,
                    now: input.now,
                })
                : buildAiSelfStableBlock({
                    characterId: character.id,
                    userName: resolvedUserName,
                    modelName: input.aiSelfModelName,
                    imaginative: input.imaginative,
                });
        } catch { /* 現實世界段落失敗不影響生成 */ }
        if (realWorldBlock) {
            blocks.push({
                text: realWorldBlock,
                role: "system",
                depth: 0,
                order: 5,
                marker: "AiSelfIdentity",
            });
        }
    }

    // --- Sort: depth descending, then order ascending ---
    blocks.sort((a, b) => {
        if (b.depth !== a.depth) return b.depth - a.depth;
        return a.order - b.order;
    });

    // --- Aggregate into final LLM messages ---
    // 走預設時只合並相鄰的歷史訊息：預設條目本來就靠 role 交替表達結構，不能合。
    const finalPayload: LLMMessage[] = [];
    const breakdown: PromptBreakdown = { persona: 0, memory: 0, history: 0, worldBook: 0, other: 0 };
    blocks.forEach(b => {
        const inputCtx: RegexContext = b.fromHistory
            ? { depth: b.depth, activeTags, history: true }
            : { activeTags };
        const processedText = b.role === "tool" ? b.text : applyInputRegex(b.text, regexes, inputCtx);
        breakdown[breakdownCategory(b)] += estimateTokens(processedText || "");
        const carriesNativeToolData = b.role === "tool" || Boolean(b.toolCalls?.length);

        const canMerge = preset
            ? (b.fromHistory && finalPayload.length > 0 &&
               finalPayload[finalPayload.length - 1].role === b.role &&
               finalPayload[finalPayload.length - 1]._debugMeta?._fromHistory === true &&
               !carriesNativeToolData &&
               !finalPayload[finalPayload.length - 1].toolCalls?.length &&
               finalPayload[finalPayload.length - 1].role !== "tool")
            : (finalPayload.length > 0 &&
               finalPayload[finalPayload.length - 1].role === b.role &&
               !carriesNativeToolData &&
               !finalPayload[finalPayload.length - 1].toolCalls?.length &&
               finalPayload[finalPayload.length - 1].role !== "tool");

        if (b.imageUrl) {
            // Vision message: build multi-part content with image (never merged)
            const parts: LLMContentPart[] = [];
            if (processedText) parts.push({ type: "text", text: processedText });
            parts.push({ type: "image_url", image_url: { url: b.imageUrl, detail: "low" } });
            finalPayload.push({
                role: b.role,
                content: parts,
                reasoning: b.reasoning,
                openRouterReasoningDetails: b.openRouterReasoningDetails,
                toolCalls: b.toolCalls,
                toolCallId: b.toolCallId,
                name: b.toolName,
                _debugMeta: { marker: b.marker, depth: b.depth, order: b.order, _fromHistory: b.fromHistory },
            });
        } else if (canMerge && typeof finalPayload[finalPayload.length - 1].content === "string") {
            (finalPayload[finalPayload.length - 1].content as string) += "\n\n" + processedText;
            const prevMeta = finalPayload[finalPayload.length - 1]._debugMeta;
            finalPayload[finalPayload.length - 1]._debugMeta = {
                ...prevMeta,
                marker: mergeMarkerText(prevMeta?.marker, b.marker),
                ...(prevMeta?._fromHistory && !b.fromHistory ? { _mixedTail: true } : {}),
            };
        } else {
            finalPayload.push({
                role: b.role,
                content: processedText,
                reasoning: b.reasoning,
                openRouterReasoningDetails: b.openRouterReasoningDetails,
                toolCalls: b.toolCalls,
                toolCallId: b.toolCallId,
                name: b.toolName,
                _debugMeta: { marker: b.marker, depth: b.depth, order: b.order, _fromHistory: b.fromHistory },
            });
        }
    });

    // --- Post-process: merge any remaining consecutive same-role messages ---
    // This catches cases where preset entries (non-history) end up adjacent to
    // history messages with the same role, which can cause API errors.
    for (let i = finalPayload.length - 1; i > 0; i--) {
        const cur = finalPayload[i];
        const prev = finalPayload[i - 1];
        const canMerge = cur.role === prev.role
            && cur.role !== "tool"
            && !cur.toolCalls?.length
            && !prev.toolCalls?.length
            && typeof cur.content === "string"
            && typeof prev.content === "string";
        if (canMerge) {
            prev.content = prev.content + "\n\n" + cur.content;
            prev._debugMeta = {
                ...prev._debugMeta,
                marker: mergeMarkerText(prev._debugMeta?.marker, cur._debugMeta?.marker),
                ...(prev._debugMeta?._fromHistory && (!cur._debugMeta?._fromHistory || cur._debugMeta?._mixedTail) ? { _mixedTail: true } : {}),
            };
            finalPayload.splice(i, 1);
        }
    }

    markPromptCacheBoundary(finalPayload);
    lastAssemblyBreakdown = breakdown;
    return finalPayload;
}


/**
 * 標出最後一則聊天紀錄。內建預設把人設、規則放在聊天紀錄前，此刻、想起的記憶、行程放在後面；
 * 斷點設在最後一則聊天紀錄上，前面整段下一輪原樣重送就能讀快取。只標記、不搬動任何條目；
 * 那則紀錄裡若併進了別的內容（前綴每輪會變）就不標。實際只有 Anthropic 原生端點會用到。
 */
export function markPromptCacheBoundary(messages: LLMMessage[]): void {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const meta = messages[i]._debugMeta;
        if (!meta?._fromHistory) continue;
        if (!meta._mixedTail) messages[i]._debugMeta = { ...meta, _cacheBoundary: true };
        return;
    }
}

// ── Rich Media History Formatting ──────────────────────────

/** Format a rich-media message as bracket text for LLM context. */
export function formatRichMediaForHistory(msg: ChatMessage, userName: string, charName: string, isGroup?: boolean): string {
    const d = msg.mediaData;
    switch (msg.mediaType) {
        case "red_packet": {
            const cnt = d?.count;
            return isGroup && cnt && cnt > 1
                ? `[紅包:${d?.amount ?? 0}:${cnt}:${d?.label ?? "恭喜發財"}]`
                : `[紅包:${d?.amount ?? 0}:${d?.label ?? "恭喜發財"}]`;
        }
        case "transfer": {
            const sn = d?.senderName;
            const rn = d?.recipientName;
            return isGroup && sn && rn
                ? `[轉賬:${d?.amount ?? 0}:${d?.label ?? "轉賬"}:${sn}:${rn}]`
                : `[轉賬:${d?.amount ?? 0}:${d?.label ?? "轉賬"}]`;
        }
        case "gift": {
            const giftName = d?.giftName || d?.label || "禮物";
            return isGroup && d?.recipientName
                ? `[禮物:${giftName}:${d.recipientName}]`
                : `[禮物:${giftName}]`;
        }
        case "payment_request":
            return formatShoppingPaymentRequestHistory({
                amount: d?.amount,
                amountLabel: d?.paymentRequestAmountLabel,
                items: d?.paymentRequestItems,
                itemsText: d?.paymentRequestItemsText,
            });
        case "contact_card":
            return `[名片:${d?.contactCardName || d?.label || "聯絡人"}]`;
        case "app_card": {
            const historyText = d?.appHistoryText?.trim();
            if (historyText) return historyText;
            const appName = d?.appName || "APP";
            const title = d?.appCardTitle || d?.label || "應用卡片";
            const body = d?.appCardBody || d?.appCardSummary || msg.content;
            return body ? `[${appName}卡片:${title}]${body}` : `[${appName}卡片:${title}]`;
        }
        case "image":
            return formatPhotoDirective(msg);
        case "media_file":
            if (d?.fileType === "image" && isImageGenerationMediaMessage(msg)) {
                return formatImageGenerationDirective(msg);
            }
            return msg.content;
        case "audio":
            return `[語音條:${d?.label ?? "語音訊息"}]`;
        case "location":
            return `[位置:${d?.label ?? "位置"}]`;
        case "group_admin_notice":
            return d?.adminAction
                ? buildGroupAdminBracketText(d.adminAction, d.adminActorName || charName, d.adminTargetName || "", d.adminMuteMinutes)
                : msg.content;
        case "poke": {
            if (isGroup) {
                return `[${d?.pokeSender || charName}拍了拍${d?.pokeTarget || userName}]`;
            }
            const pokeTarget = d?.pokeTarget || (msg.role === "assistant" ? userName : charName);
            return `[我拍了拍${pokeTarget}]`;
        }
        case "sticker":
            return `[表情包:${d?.label ?? "表情"}]`;
        case "quote":
            return `[引用:${d?.quotePreview ?? ""}]${msg.content}`;
        case "music": {
            const artist = d?.musicArtist ? `-${d.musicArtist}` : "";
            return `[音樂:${d?.musicTitle ?? d?.label ?? "未知歌曲"}${artist}]`;
        }
        case "music_share": {
            const mTitle = d?.musicTitle || "未知歌曲";
            return `[音樂分享:${mTitle}]`;
        }
        case "xiaohongshu_note_share":
            return formatXiaohongshuShareForPrompt({
                author: d?.xiaohongshuAuthor,
                title: d?.xiaohongshuTitle,
                body: d?.xiaohongshuBody,
                description: d?.xiaohongshuDescription,
            });
        case "accept_red_packet":
            if (isGroup && d?.claimer && d?.owner) return `[${d.claimer}領取了${d.owner}的紅包]`;
            return "[領取紅包]";
        case "decline_red_packet":
            if (isGroup && d?.claimer && d?.owner) return `[${d.claimer}退回了${d.owner}的紅包]`;
            return "[拒收紅包]";
        case "accept_transfer":
            if (isGroup && d?.claimer && d?.owner) return `[${d.claimer}領取了${d.owner}的轉賬]`;
            return "[領取轉賬]";
        case "decline_transfer":
            if (isGroup && d?.claimer && d?.owner) return `[${d.claimer}退回了${d.owner}的轉賬]`;
            return "[拒收轉賬]";
        case "accept_payment_request":
            if (isGroup && d?.claimer && d?.owner) return `[${d.claimer}接受了${d.owner}的代付]`;
            return "[接受代付]";
        case "decline_payment_request":
            if (isGroup && d?.claimer && d?.owner) return `[${d.claimer}拒絕了${d.owner}的代付]`;
            return "[拒絕代付]";
        default:
            return msg.content;
    }
}

// ── Chat Timestamp Formatting ──────────────────────────────

export function formatChatTimestamp(isoStr: string, options?: PromptTimestampOptions): string {
    return formatPromptTimestamp(isoStr, options);
}

// ── State Value Lookup ──────────────────────────────

/** Scan history in reverse to find the most recent message with stateValues. */
function findLatestStateValues(history: ChatMessage[]): StateValue[] | null {
    for (let i = history.length - 1; i >= 0; i--) {
        if (history[i].stateValues && history[i].stateValues!.length > 0) {
            return history[i].stateValues!;
        }
    }
    return null;
}

/** 沒有狀態值時：真的還沒聊過才說「首次對話」；已有聊天紀錄（關過狀態值、搬來的舊紀錄）只說「無」，免得角色以為剛認識 */
function formatStateValuesForPrompt(stateValues: StateValue[] | null | undefined, firstTurn = true): string {
    return stateValues && stateValues.length > 0
        ? stateValues.map(sv => `[${sv.name}:${sv.value}]`).join("")
        : firstTurn ? "無（首次對話）" : "無";
}

// ── World Book Logic ──────────────────────────────

/**
 * Resolve the assembly depth for a world book entry based on its `position` field.
 *
 * Numeric world book position mapping:
 *   0 (before)    → before character definition
 *   1 (after)     → after character definition
 *   2 (ANTop)     → top of Author's Note    → mapped to after char (no AN in our system)
 *   3 (ANBottom)  → bottom of Author's Note  → mapped to lore section
 *   4 (atDepth)   → insert at entry.depth within chat history
 *   5 (EMTop)     → top of example messages  → mapped to after char (no EM in our system)
 *   6 (EMBottom)  → bottom of example messages → mapped to lore section
 *   7 (outlet)    → named outlet (not auto-injected) → treat as lore section
 *
 * Only position 4 (atDepth) uses entry.depth for chat-history insertion.
 * All other positions map to fixed structural depths.
 */
function resolveWorldBookDepth(entry: WorldBookEntry): number {
    const pos = entry.position;
    // String-based positions (legacy internal format)
    if (pos === "before_char") return 999;
    if (pos === "after_char") return 997;
    if (pos === "before_an") return 997;
    if (pos === "after_an") return 995;
    if (pos === "before_em") return 997;
    if (pos === "after_em") return 995;
    // Numeric positions
    if (pos === 0) return 999; // before char
    if (pos === 1) return 997; // after char
    if (pos === 2) return 997; // AN top → after char area
    if (pos === 3) return 995; // AN bottom → lore section
    if (pos === 4) return entry.depth ?? 4; // @D: use entry.depth for chat insertion
    if (pos === 5) return 997; // EM top → after char area
    if (pos === 6) return 995; // EM bottom → lore section
    if (pos === 7) return 995; // outlet → lore section (no outlet support)
    // Fallback: lore section
    return 995;
}

/** 世界書觸發預設掃描最近幾則對話（條目的 scanDepth 可覆蓋）。 */
export const WORLD_BOOK_DEFAULT_SCAN_DEPTH = 6;

/**
 * 世界書觸發掃描文字 = 目前對話最近 N 則 + 其他 App 最近一兩筆。
 * 呼叫端自帶 worldBookActivationContext 時（其他 App）沿用它；條目有 scanDepth 時，
 * 有這段對話就看對話最近 N 則，沒有就看角色最近 N 筆紀錄（認得出是哪幾筆時），否則整段。
 */
export function buildWorldBookScan(
    input: { worldBookActivationContext?: string; worldBookCrossAppContext?: string; worldBookScanDepth?: number },
    history: { content: string; role?: string }[],
    names?: { char?: string; user?: string },
): { context: string; scoped?: (depth: number) => string } {
    // 酒館掃描時每則訊息前面帶說話者名字（「名字: 內容」），用角色名當關鍵字的條目才會觸發；這裡照做
    const line = (m: { content: string; role?: string }) => {
        const who = m.role === "user" ? names?.user?.trim() : m.role === "assistant" ? names?.char?.trim() : "";
        return who ? `${who}: ${m.content}` : m.content;
    };
    if (input.worldBookActivationContext) {
        const context = input.worldBookActivationContext;
        if (history.length > 0) return { context, scoped: depth => history.slice(-depth).map(line).join("\n") };
        const items = activationItemsFor(context);
        return { context, ...(items ? { scoped: (depth: number) => items.slice(-depth).join("\n") } : {}) };
    }
    const cross = input.worldBookCrossAppContext ?? "";
    const scoped = (depth: number) => {
        const chat = history.slice(-depth).map(line).join("\n");
        return cross ? chat + "\n" + cross : chat;
    };
    return { context: scoped(input.worldBookScanDepth ?? WORLD_BOOK_DEFAULT_SCAN_DEPTH), scoped };
}

/**
 * 拆關鍵字：一般關鍵字的半形逗號、全形逗號、頓號都算分隔（中文輸入法常打出「，」「、」）；
 * 正規式關鍵字只認半形逗號，免得拆壞 {1,3} 這類寫法。
 */
export function splitWorldBookKeys(raw: string | undefined, useRegex = false): string[] {
    return (raw ?? "").split(useRegex ? "," : /[,，、]/).map(k => k.trim()).filter(Boolean);
}

/** 比對前統一字形：全形英數轉半形（ＡＢＣ１２３ → ABC123），再簡繁正規化。 */
function normalizeForWorldBookMatch(text: string): string {
    return normalizeScriptForMatch(text.normalize("NFKC"));
}

/** 單一關鍵字比對（簡繁正規化後；可選大小寫、整字）。 */
function matchWorldBookKey(key: string, ctx: string, lowerCtx: string, useRegex: boolean, caseSensitive: boolean, wholeWords: boolean): boolean {
    const k = useRegex ? normalizeScriptForMatch(key) : normalizeForWorldBookMatch(key);
    if (useRegex) {
        try {
            return new RegExp(k, caseSensitive ? "" : "i").test(ctx);
        } catch {
            return false;
        }
    }
    const needle = caseSensitive ? k : k.toLowerCase();
    const hay = caseSensitive ? ctx : lowerCtx;
    if (!wholeWords || !/^[\w\s'-]+$/.test(needle)) return hay.includes(needle);
    // 整字只對西文關鍵字有意義；中日文沒有詞界，維持子字串比對
    const re = new RegExp("(?<![\\w])" + needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\w])", caseSensitive ? "" : "i");
    return re.test(hay);
}

/** 連鎖觸發只用在劇情與線下（夢境走 app-character-context）；線上聊天維持原樣 */
function usesWorldBookChain(activeTags: readonly string[]): boolean {
    return activeTags.includes("story") || activeTags.includes("offline");
}

/**
 * scopedContext：給有 scanDepth 的條目取「最近 N 則訊息」的文字；沒提供就一律用 contextText。
 */
export function isWorldBookEntryActivated(
    entry: WorldBookEntry,
    contextText: string,
    scopedContext?: (depth: number) => string,
): boolean {
    if (entry.constant) return true;

    const keys = splitWorldBookKeys(entry.key, entry.use_regex);
    if (keys.length === 0) return false;

    const text = entry.scanDepth && scopedContext ? scopedContext(entry.scanDepth) : contextText;
    // 簡繁正規化後再比對：繁體觸發鍵要在簡體歷史上觸發，反之亦然（batch 2b）
    const normalizedCtx = normalizeForWorldBookMatch(text);
    const lowerCtx = normalizedCtx.toLowerCase();
    const caseSensitive = !!entry.caseSensitive;
    const wholeWords = !!entry.matchWholeWords;
    const keyMatch = keys.some(k => matchWorldBookKey(k, normalizedCtx, lowerCtx, entry.use_regex, caseSensitive, wholeWords));

    if (!keyMatch) return false;

    // 次要關鍵字：0 含任一、1 不含全部、2 不含任一、3 含全部
    const secondary = splitWorldBookKeys(entry.keySecondary, !!entry.keySecondaryRegex);
    if (secondary.length > 0) {
        const hits = secondary.map(k => matchWorldBookKey(k, normalizedCtx, lowerCtx, !!entry.keySecondaryRegex, caseSensitive, wholeWords));
        const any = hits.some(Boolean);
        const all = hits.every(Boolean);
        const logic = entry.keyLogic ?? 0;
        const pass = logic === 1 ? !all : logic === 2 ? !any : logic === 3 ? all : any;
        if (!pass) return false;
    }

    // Probability gate: if useProbability is enabled, roll a random check
    if (entry.useProbability && typeof entry.probability === "number" && entry.probability < 100) {
        if (entry.probability <= 0) return false;
        if (Math.random() * 100 >= entry.probability) return false;
    }

    return true;
}

// ── Regex Processing ─────────────────

/** Context passed to the regex engine to control which rules fire. */
export type RegexContext = {
    isMarkdown?: boolean;    // true when rendering for display
    isPrompt?: boolean;      // true when assembling prompt
    isEdit?: boolean;        // true when user is editing a message
    depth?: number;          // message depth (0 = latest)
    activeTags?: string[];   // current app tags used for tag-scoped rule filtering
    history?: boolean;       // true when the block is a chat history message (historyOnly rules only fire here)
    macroEngine?: MacroEngine;  // for {{char}} etc. in findRegex & replaceString
};

/**
 * 編譯快取：同一 findRegex 字串複用編譯結果。
 * 顯示層每條訊息每次渲染都會命中相同規則，之前每次都 new RegExp 重新編譯，
 * 匹配替換走慢路徑的會話（如含 <思考結束> 殘留標籤）會明顯示卡頓。
 */
const _regexFromStringCache = new Map<string, RegExp | null>();

/**
 * Parse a regex string like `/pattern/flags` into a RegExp.
 * Returns null if invalid. Does NOT force any flags — uses exactly what the user wrote.
 *
 * 注意：快取返回的是共享 RegExp 例項。帶 g/y 標誌的例項會攜帶 lastIndex 狀態，
 * 呼叫方若自行驅動匹配（exec/test 迴圈等），需在每次使用前 reset lastIndex 或複製例項；
 * 直接用 replace/matchAll 等一次性 API 則無需處理。
 */
function regexFromString(input: string): RegExp | null {
    if (_regexFromStringCache.has(input)) return _regexFromStringCache.get(input)!;
    let compiled: RegExp | null = null;
    try {
        const m = input.match(/(\/?)(.+)\1([a-z]*)/i);
        if (m) {
            if (m[3] && !/^(?!.*?(.).*?\1)[dgimsuyv]+$/.test(m[3])) {
                compiled = new RegExp(input);
            } else {
                compiled = new RegExp(m[2], m[3]);
            }
        }
    } catch {
        compiled = null;
    }
    _regexFromStringCache.set(input, compiled);
    return compiled;
}

/** Escape special regex chars in a macro value so it can be embedded in a findRegex pattern. */
function sanitizeRegexMacro(x: string): string {
    if (!x || typeof x !== "string") return x;
    return x.replace(/[\n\r\t\v\f\0.^$*+?{}[\]\\/|()]/g, (s) => {
        switch (s) {
            case "\n": return "\\n";
            case "\r": return "\\r";
            case "\t": return "\\t";
            case "\v": return "\\v";
            case "\f": return "\\f";
            case "\0": return "\\0";
            default:   return "\\" + s;
        }
    });
}

/**
 * Remove trimStrings from a string (applied to each capture-group match).
 * macroEngine is used to expand macros inside each trimString before removal.
 */
function filterString(raw: string, trimStrings: string[] | undefined, macroEngine?: MacroEngine): string {
    if (!trimStrings || trimStrings.length === 0) return raw;
    let result = raw;
    for (const ts of trimStrings) {
        const expanded = macroEngine ? macroEngine.expand(ts) : ts;
        result = result.replaceAll(expanded, "");
    }
    return result;
}

/**
 * Run a single regex rule against a string.
 * Supports: {{match}}, $0-$N, $<name>, trimStrings, macro expansion in result.
 */
function runRegexRule(rule: import("./settings-types").RegexRule, text: string, macroEngine?: MacroEngine): string {
    if (!rule.findRegex || !text) return text;

    // --- optionally substitute macros inside the findRegex pattern ---
    let regexString = rule.findRegex;
    if (rule.substituteRegex && macroEngine) {
        if (rule.substituteRegex === 2) {
            // ESCAPED: expand each macro individually, then escape regex-special chars in the resolved value
            regexString = rule.findRegex.replace(/\{\{([^{}]*?)\}\}/gs, (_m, body: string) => {
                const wrapped = `{{${body}}}`;
                const resolved = macroEngine.expand(wrapped);
                if (resolved === wrapped) return resolved; // unresolved macro, leave as-is
                return sanitizeRegexMacro(resolved);
            });
        } else {
            // RAW: just expand macros directly
            regexString = macroEngine.expand(regexString);
        }
    }

    const findRegex = regexFromString(regexString);
    if (!findRegex) return text;

    // Reset lastIndex for global/sticky regexes
    if (findRegex.global || findRegex.sticky) {
        findRegex.lastIndex = 0;
    }

    const newString = text.replace(findRegex, function (...args: unknown[]) {
        // Bridge {{match}} → $0
        const replaceStr = (rule.replaceString || "").replace(/\{\{match\}\}/gi, "$0");

        // Custom group replacement: handle $0, $1...$N, $<name> with trimStrings
        const replaced = replaceStr.replace(
            /\$(\d+)|\$<([^>]+)>/g,
            (_: string, num?: string, groupName?: string) => {
                let match: string | undefined;
                if (num !== undefined) {
                    match = args[Number(num)] as string | undefined;
                } else if (groupName) {
                    // Named group: last argument is the groups object
                    const groups = args[args.length - 1] as Record<string, string> | undefined;
                    match = groups && typeof groups === "object" ? groups[groupName] : undefined;
                }
                if (!match) return "";
                return filterString(match, rule.trimStrings, macroEngine);
            },
        );

        // Final macro substitution on the whole replacement result
        return macroEngine ? macroEngine.expand(replaced) : replaced;
    });

    return newString;
}

/**
 * Determine whether a rule should fire given the current context.
 * Applies rule filtering for display, prompt, edit, depth, and tag contexts.
 */
function shouldRunRule(
    rule: import("./settings-types").RegexRule,
    placement: number,
    ctx: RegexContext,
): boolean {
    if (rule.disabled) return false;
    if (!rule.placement?.includes(placement)) return false;
    if (!matchesActiveTags(rule.tags, ctx.activeTags ?? [])) return false;
    // historyOnly gate: only fire on chat history message blocks
    if (rule.historyOnly === true && ctx.history !== true) return false;

    // markdownOnly / promptOnly / default filtering
    const { isMarkdown = false, isPrompt = false, isEdit = false, depth } = ctx;
    const md = rule.markdownOnly === true;
    const po = rule.promptOnly === true;
    const fires =
        (md && isMarkdown) ||
        (po && isPrompt) ||
        (!md && !po && !isMarkdown && !isPrompt);
    if (!fires) return false;

    // runOnEdit gate
    if (isEdit && !rule.runOnEdit) return false;

    // depth filtering
    if (typeof depth === "number") {
        if (rule.minDepth != null && rule.minDepth >= -1 && depth < rule.minDepth) return false;
        if (rule.maxDepth != null && rule.maxDepth >= 0 && depth > rule.maxDepth) return false;
    }

    return true;
}

/** Apply regex rules that match a given placement + context. */
function applyRegex(text: string, regexGroups: RegexConfig[], placement: number, ctx: RegexContext = {}): string {
    let result = text;
    for (const group of regexGroups) {
        for (const rule of group.rules) {
            if (!shouldRunRule(rule, placement, ctx)) continue;
            try {
                result = runRegexRule(rule, result, ctx.macroEngine);
            } catch {
                // Ignore bad regex rules safely
            }
        }
    }
    return result;
}

function applyInputRegex(text: string, regexGroups: RegexConfig[], ctx?: RegexContext): string {
    return applyRegex(text, regexGroups, 1, { isPrompt: true, ...ctx });
}

/**
 * Test a single regex rule against input text (for the UI test panel).
 * Uses the same production engine so behaviour matches exactly.
 * Creates a dummy MacroEngine with placeholder names to test macro expansion.
 */
export function testRegexRule(
    rule: import("./settings-types").RegexRule,
    input: string,
): { output: string; matchCount: number; error?: string } {
    if (!rule.findRegex?.trim() || !input) return { output: input, matchCount: 0 };
    try {
        // Create a test MacroEngine so substituteRegex and macro replacement work in preview
        const testMacro = new MacroEngine("角色名", "使用者名稱");

        // Resolve findRegex with macro substitution if enabled
        let resolvedFindRegex = rule.findRegex;
        if (rule.substituteRegex && rule.substituteRegex > 0) {
            if (rule.substituteRegex === 2) {
                resolvedFindRegex = rule.findRegex.replace(/\{\{([^{}]*?)\}\}/gs, (_m, body: string) => {
                    const wrapped = `{{${body}}}`;
                    const resolved = testMacro.expand(wrapped);
                    if (resolved === wrapped) return resolved;
                    return sanitizeRegexMacro(resolved);
                });
            } else {
                resolvedFindRegex = testMacro.expand(rule.findRegex);
            }
        }

        const findRegex = regexFromString(resolvedFindRegex);
        if (!findRegex) {
            return { output: input, matchCount: 0, error: "無法解析正規表示式" };
        }
        // Count matches first (need a global copy for matchAll)
        const globalCopy = new RegExp(findRegex.source, findRegex.flags.includes("g") ? findRegex.flags : findRegex.flags + "g");
        const matchCount = [...input.matchAll(globalCopy)].length;
        // Run the actual replacement through the production engine with macro support
        const output = runRegexRule(rule, input, testMacro);
        return { output, matchCount };
    } catch (e) {
        return { output: input, matchCount: 0, error: `正則語法錯誤：${(e as Error).message}` };
    }
}

// ── Group Chat Prompt Assembly ──────────────────────────────

export interface GroupMemberData {
    character: Character;
    worldBooks: WorldBookConfig[];
    scheduleSummary?: string;
    currentSchedule?: string;
    coreMemories?: string;
    longTermMemories?: string;
    currentStateValues?: StateValue[];
    characterRelations?: string;
    /** 這位成員自己和使用者的私聊區段（空窗期＋自己最近的私聊）；只放在他自己的成員區塊，不進共用上下文 */
    privateWithUser?: string;
}

export interface GroupAssemblerInput {
    members: GroupMemberData[];
    history: ChatMessage[];
    preset: PresetConfig | null;
    regexes: RegexConfig[];
    appTags?: string[];
    userIdentity?: UserIdentity | null;
    userName?: string;
    groupName?: string;
    memberNames?: string;
    worldBookActivationContext?: string;
    worldBookCrossAppContext?: string;
    worldBookScanDepth?: number;
    recentBlocks?: RecentBlock[];
    unifiedRecentItems?: UnifiedRecentItem[];
    customStickerNames?: string;
    customStickerExample?: string;
    musicLocal?: string;
    musicCloud?: string;
    musicOnlineHint?: string;
    currentSchedule?: string;
    enableVision?: boolean;
    timeContext?: CharacterTimeContext;
    memberTimeContexts?: Record<string, CharacterTimeContext>;
    /** 群聊本體成員的身分說明（沒有本體成員時為空） */
    aiSelfNote?: string;
    promptTimestampOptions?: PromptTimestampOptions;
    timeAware?: boolean;
    tools?: string;
    cocreateWriteActions?: string;
    cocreateReadActions?: string;
    groupTools?: string;
    groupRoster?: string;
    /** 群聊公共話題盒（已排好、有上限的一段）；放在聊天紀錄後面 */
    groupTopics?: string;
    customAppRichMediaDirectives?: string;
    chatBilingualInstruction?: string;
    statusRegionSection?: string;
    statusRegionExampleLine?: string;
    statusRegionComposition?: string;
    statusRegionFullExample?: string;
    offlineBilingualInstruction?: string;
    offlineSummaryTag?: string;
    offlineStyle?: "inner" | "action";
    checkPhoneBilingualInstruction?: string;
    xiaohongshuBilingualInstruction?: string;
    nativeToolHistory?: boolean;
}

function pushGroupChronologicalShortTermBlocks(params: {
    blocks: PromptBlock[];
    items: UnifiedRecentItem[];
    history: ChatMessage[];
    timeAware: boolean;
    timestampOptions?: PromptTimestampOptions;
    visionEnabled: boolean;
    nativeToolHistory: boolean;
    /** Current group name, used only for the cross-group attribution rule. */
    groupName?: string;
}) {
    const {
        blocks,
        items,
        history,
        timeAware,
        timestampOptions,
        visionEnabled,
        nativeToolHistory,
        groupName,
    } = params;

    const totalItems = items.length;
    const wrapperOpenDepth = totalItems + 1;
    blocks.push({
        text: "<shortTermMemory>",
        role: "system",
        depth: wrapperOpenDepth,
        order: 999,
        marker: "shortTermMemory-open",
    });

    // Cross-group attribution guard (one short rule, not a ban list): the
    // chronological timeline below deliberately mixes this group's history
    // with other groups' events so groups can talk about each other. The
    // current group's own events were excluded upstream
    // (prepareGroupShortTermContext: excludeGroupSessionId), so every
    // recent_group_chat event here is from ANOTHER group. State once, right
    // above <shortTermMemory>, that a foreign group label is not this
    // group's history — otherwise the model quotes other groups' lines as
    // if they were said here.
    if (items.some(item => item.kind === "event" && item.sourceTag === "recent_group_chat")) {
        const currentName = (groupName ?? "").trim();
        blocks.push({
            text: currentName
                ? `本群是「${currentName}」。短期記憶裡凡是標了別的群名的訊息，都不是在本群說的；不在那個群的成員當時不在場、也不知道那句話，除非本群有人轉述；不要引用或回覆別群的訊息，好像它是在本群說的一樣。`
                : `短期記憶裡凡是標了別的群名的訊息，都不是在本群說的；不在那個群的成員當時不在場、也不知道那句話，除非本群有人轉述；不要引用或回覆別群的訊息，好像它是在本群說的一樣。`,
            role: "system",
            depth: wrapperOpenDepth + 1,
            order: 999,
            marker: "CrossGroupAttribution",
        });
    }

    const nativeResultIds = new Set(history
        .map(msg => msg.nativeToolResult?.toolCallId)
        .filter((id): id is string => Boolean(id)));
    const includedToolCallIds = new Set<string>();
    let prevTs = "";
    let prevRole = "";
    let prevWasHistory = false;

    items.forEach((item, idx) => {
        const depth = totalItems - idx;
        if (item.kind === "event") {
            prevWasHistory = false;
            blocks.push({
                text: item.text,
                role: "system",
                depth,
                order: 999,
                marker: `ShortTerm Event [${item.sourceTag}]`,
            });
            return;
        }

        const msg = history[item.historyIndex];
        if (!msg) return;
        if (nativeToolHistory && pushNativeToolHistoryBlock({
            blocks,
            msg,
            nativeResultIds,
            includedToolCallIds,
            depth,
            order: 999,
            marker: `History [${item.historyIndex}]`,
        })) {
            prevTs = (timeAware && msg.createdAt) ? formatChatTimestamp(msg.createdAt, timestampOptions) : "";
            prevRole = msg.role;
            prevWasHistory = true;
            return;
        }
        if (msg.mediaType === "tool_notice"
            || isNativeToolResultMessage(msg)) return;

        const promptRole = resolveHistoryPromptRole(msg);
        const ts = (timeAware && msg.createdAt) ? formatChatTimestamp(msg.createdAt, timestampOptions) : "";
        const showTs = ts && prevWasHistory && ts === prevTs && promptRole === prevRole ? false : Boolean(ts);
        prevTs = ts;
        prevRole = promptRole;
        prevWasHistory = true;

        let body = msg.content;
        let imageUrl: string | undefined;

        const visionImageUrl = visionEnabled ? getPromptVisionImageUrl(msg) : undefined;
        if (visionImageUrl) {
            body = formatAnnotatedVisionBody(msg, body);
            imageUrl = visionImageUrl;
        }

        const isAssistantImage = imageUrl && msg.role === "assistant" && msg.mediaType === "media_file";
        const text = isAssistantImage
            ? formatAssistantImageHistoryText(msg, body, Boolean(showTs), ts)
            : (showTs ? `${ts}\n${body}` : body);
        blocks.push({
            text,
            role: isAssistantImage ? "user" : promptRole,
            depth,
            order: 999,
            marker: `History [${item.historyIndex}]`,
            fromHistory: true,
            imageUrl,
        });
    });

    blocks.push({
        text: "</shortTermMemory>",
        role: "system",
        depth: 1,
        order: Number.MAX_SAFE_INTEGER,
        marker: "shortTermMemory-close",
    });
}

/**
 * Assembles a single unified prompt payload for group chat.
 * All members' character data is included in <member> blocks,
 * and the AI is asked to respond as all characters simultaneously.
 */
export function assembleGroupPromptPayload(input: GroupAssemblerInput): LLMMessage[] {
    const {
        history, preset, regexes, userIdentity,
        userName = "User", groupName, memberNames,
        recentBlocks, unifiedRecentItems,
    } = input;
    // 整本關閉或所在分組關閉的世界書不注入（每位成員各自過濾）。
    const wbGroups = loadWorldBookGroups();
    const members = input.members.map(member => {
        const active = filterActiveWorldBooks(member.worldBooks ?? [], wbGroups);
        return active === member.worldBooks ? member : { ...member, worldBooks: active };
    });
    const activeTags = input.appTags ? [...input.appTags] : ["group_chat"];
    const resolvedUserName = userIdentity?.name || userName;
    const blocks: PromptBlock[] = [];
    const timeAware = resolveTimeAware(input.timeAware);
    const groupTimeContext = input.timeContext
        ?? buildGroupTimeContext(members.map(member => ({
            name: member.character.name,
            timeZone: member.character.timeZone,
        })));
    const groupPromptTimestampOptions = input.promptTimestampOptions
        ?? getPromptTimestampOptionsForTimeContext(groupTimeContext);
    // 全域繁體輸出指示（與 assemblePromptPayload 共用同一條）。
    blocks.push({
        text: TRADITIONAL_OUTPUT_INSTRUCTION,
        role: "system",
        depth: 100000,
        order: 0,
        marker: "TraditionalOutput",
    });
    const beforeHistoryDepth = resolveBeforeHistoryDepth(history.length, unifiedRecentItems?.length);

    // Build shared activation context for world books
    const { context: activationContext, scoped: scopedActivation } = buildWorldBookScan(input, history);
    const wbScenes = scenesForTags(activeTags);

    let orderIdx = 0;

    // Markers to skip inside <member> blocks (injected at group level instead)
    const SKIP_IN_MEMBER = new Set(["personaDescription"]);

    // 1. User persona block before members and chat history.
    const userPersonaText = buildUserPersonaText(userIdentity, resolvedUserName);
    blocks.push({
        text: wrapXml("personaDescription", userPersonaText),
        role: "system",
        depth: beforeHistoryDepth,
        order: orderIdx++,
        marker: "personaDescription",
    });

    // 1.5 跨成員世界書去重(多人資料包全域性規則):
    //  - 獨享書(僅 1 個成員繫結):維持現狀——前/後條目進該成員的 <member> 塊,
    //    at-depth 條目按深度插入聊天曆史({{char}}=該成員)。
    //  - 共享書(≥2 個成員繫結):只注入一份——"角色設定前"在全部成員塊之前、
    //    "角色設定後"在全部成員塊之後、at-depth 按深度插入;
    //    {{char}}=綁定了這本書的成員名單(不是全員名單)。
    //  - at-depth 條目此前在群組裝裡被靜默丟棄(只在單聊生效),本次一併修復:
    //    插入位置與成員無關,獨享/共享的區別只是去重。
    // 繫結計數按角色 id(同名角色不合並,同一成員重複繫結只算一次);名字僅用於 {{char}} 展示
    const bookBinderIds = new Map<string, Set<string>>();
    const bookBinderNames = new Map<string, string[]>();
    for (const m of members) {
        for (const wb of m.worldBooks) {
            const ids = bookBinderIds.get(wb.id) ?? new Set<string>();
            if (!ids.has(m.character.id)) {
                ids.add(m.character.id);
                const names = bookBinderNames.get(wb.id) ?? [];
                if (!names.includes(m.character.name)) names.push(m.character.name);
                bookBinderNames.set(wb.id, names);
            }
            bookBinderIds.set(wb.id, ids);
        }
    }
    const isSharedBook = (id: string): boolean => (bookBinderIds.get(id)?.size ?? 0) >= 2;
    const atDepthInjections: { entry: WorldBookEntry; engine: MacroEngine }[] = [];
    const sharedAfterBlocks: { text: string; marker: string }[] = [];

    const seenSharedBooks = new Set<string>();
    for (const m of members) {
        for (const wb of m.worldBooks) {
            if (!isSharedBook(wb.id) || seenSharedBooks.has(wb.id)) continue;
            seenSharedBooks.add(wb.id);
            const bookEngine = new MacroEngine((bookBinderNames.get(wb.id) ?? []).join("、"), resolvedUserName);
            applyTimeContextToMacroEngine(bookEngine, groupTimeContext, timeAware);
            const candidates = (wb.entries || []).filter(entry => !entry.disable && entryInScenes(entry, wbScenes));
            const firstRound = candidates.filter(entry => isWorldBookEntryActivated(entry, activationContext, scopedActivation));
            const activated = usesWorldBookChain(activeTags)
                ? chainWorldBookEntries(firstRound, candidates, bookEngine, isWorldBookEntryActivated)
                : firstRound;
            activated.filter(e => isWBAtDepthPosition(e)).forEach(entry => {
                atDepthInjections.push({ entry, engine: bookEngine });
            });
            const renderJoined = (entries: WorldBookEntry[]): string => {
                const sorted = [...entries].sort((a, b) => (a.insertion_order ?? 50) - (b.insertion_order ?? 50));
                return postProcessTrim(bookEngine.expand(
                    sorted.map(e => applyWorldInfoRegex(e.content, regexes, { macroEngine: bookEngine, activeTags })).join("\n\n"),
                )).trim();
            };
            const beforeText = renderJoined(activated.filter(e => isWBBeforePosition(e)));
            if (beforeText) {
                blocks.push({
                    text: beforeText,
                    role: "system",
                    depth: beforeHistoryDepth,
                    order: orderIdx++,
                    marker: `sharedWorldInfo(before): ${wb.name || wb.id}`,
                });
            }
            const afterText = renderJoined(activated.filter(e => !isWBBeforePosition(e) && !isWBAtDepthPosition(e)));
            if (afterText) {
                sharedAfterBlocks.push({ text: afterText, marker: `sharedWorldInfo(after): ${wb.name || wb.id}` });
            }
        }
    }

    // 2. Per-member <member> blocks — preset-driven marker iteration
    const processingOrder = preset ? buildProcessingOrder(preset) : [];
    /** 各成員排在聊天紀錄之後的資料（想起的記憶等），全部成員跑完後一起放到聊天紀錄後面 */
    const memberAfterBlocks: string[] = [];

    for (const m of members) {
        const char = m.character;
        const engine = new MacroEngine(char.name, resolvedUserName);
        applyTimeContextToMacroEngine(
            engine,
            input.memberTimeContexts?.[char.id] ?? buildCharacterTimeContext(char.timeZone),
            timeAware,
        );
        engine.description = char.persona ?? "";
        engine.personality = char.personality ?? "";
        engine.persona = userIdentity?.bio ?? "";
        engine.stateStr = formatStateValuesForPrompt(m.currentStateValues, history.length === 0);
        engine.lastUserMessage = history.filter(msg => resolveHistoryPromptRole(msg) === "user").pop()?.content ?? "";
        engine.lastCharMessage = history.filter(msg => resolveHistoryPromptRole(msg) === "assistant").pop()?.content ?? "";
        engine.lastMessage = history.length > 0 ? history[history.length - 1].content : "";
        engine.customStickerNames = input.customStickerNames ?? "";
        engine.customStickerExample = input.customStickerExample ?? "";
        engine.musicLocal = input.musicLocal ?? "";
        engine.musicCloud = input.musicCloud ?? "";
        engine.musicOnlineHint = input.musicOnlineHint ?? "";
        engine.currentSchedule = m.currentSchedule ?? "";
        engine.tools = input.tools ?? "";
        engine.cocreateWriteActions = input.cocreateWriteActions ?? "";
        engine.cocreateReadActions = input.cocreateReadActions ?? "";
        engine.groupTools = input.groupTools ?? "";
        engine.groupRoster = input.groupRoster ?? "";
        engine.chatBilingualInstruction = input.chatBilingualInstruction ?? "";
        engine.statusRegionSection = input.statusRegionSection ?? "";
        engine.statusRegionExampleLine = input.statusRegionExampleLine ?? "";
        engine.statusRegionComposition = input.statusRegionComposition ?? "";
        engine.statusRegionFullExample = input.statusRegionFullExample ?? "";
        engine.offlineBilingualInstruction = input.offlineBilingualInstruction ?? "";
        engine.offlineSummaryTag = input.offlineSummaryTag ?? "summary";
        engine.checkPhoneBilingualInstruction = input.checkPhoneBilingualInstruction ?? "";
        engine.xiaohongshuBilingualInstruction = input.xiaohongshuBilingualInstruction ?? "";

        // Activate world book entries for this member(共享書已提升到組級注入,這裡只處理獨享書)
        const ownCandidates = m.worldBooks
            .filter(wb => !isSharedBook(wb.id))
            .flatMap(wb => (wb.entries || []).filter(entry => !entry.disable && entryInScenes(entry, wbScenes)));
        const ownFirstRound = ownCandidates.filter(entry => isWorldBookEntryActivated(entry, activationContext, scopedActivation));
        const activatedEntries = usesWorldBookChain(activeTags)
            ? chainWorldBookEntries(ownFirstRound, ownCandidates, engine, isWorldBookEntryActivated)
            : ownFirstRound;
        // 獨享書的 at-depth 條目:按深度插入聊天曆史({{char}}=該成員),不進成員塊
        activatedEntries.filter(e => isWBAtDepthPosition(e)).forEach(entry => {
            atDepthInjections.push({ entry, engine });
        });
        const wbBeforeEntries = activatedEntries.filter(e => isWBBeforePosition(e));
        const wbAfterEntries = activatedEntries.filter(e => !isWBBeforePosition(e) && !isWBAtDepthPosition(e));

        // Build member content by iterating preset markers in order
        const sections: string[] = [];
        // 預設裡排在聊天紀錄分界之後的資料標記（想起的記憶、行程）：跟私聊一樣放在聊天紀錄後面
        const afterSections: string[] = [];
        let memberAfterHistory = false;

        if (preset) {
            for (const p of processingOrder) {
                // 分界本身不是成員資料；它只決定後面的標記放到聊天紀錄之後（開關不影響分界）
                if (p.marker && (p.identifier === "shortTermMemory" || p.identifier === "chatHistory")) {
                    memberAfterHistory = true;
                    continue;
                }
                if (!isPromptEnabled(p, preset!.prompt_order)) continue;
                if (!p.marker) continue; // only process markers inside member blocks

                // Skip markers handled at group level
                if (SKIP_IN_MEMBER.has(p.identifier)) continue;

                // Get content for this marker using per-member data
                let markerContent = getMarkerContent(
                    p.identifier, char, "",
                    wbBeforeEntries, wbAfterEntries,
                    m.scheduleSummary,
                    m.coreMemories,
                    m.longTermMemories,
                    regexes, { macroEngine: engine, activeTags },
                    m.characterRelations,
                );
                if (markerContent) {
                    markerContent = engine.expand(markerContent);
                    markerContent = postProcessTrim(markerContent).trim();
                    if (markerContent) {
                        if (memberAfterHistory) afterSections.push(wrapXml(toXmlTag(p.identifier), markerContent));
                        else sections.push(markerContent);
                    }
                }
            }
        }
        if (afterSections.length) {
            memberAfterBlocks.push(`<member name="${char.name}">\n${afterSections.join("\n\n")}\n</member>`);
        }

        const stateSection = [
            "<current_state>",
            `當前該角色狀態值：${formatStateValuesForPrompt(m.currentStateValues, history.length === 0)}`,
            "</current_state>",
        ].join("\n");
        // 自己和使用者的私聊：只進這位成員自己的區塊，放在聊天紀錄前面（背景，不是緊貼生成的指示）
        const privateSection = m.privateWithUser?.trim() ?? "";
        const memberContent = postProcessTrim([stateSection, ...sections, privateSection].filter(Boolean).join("\n\n")).trim();
        if (memberContent) {
            blocks.push({
                text: `<member name="${char.name}">\n${memberContent}\n</member>`,
                role: "system",
                depth: beforeHistoryDepth,
                order: orderIdx++,
                marker: `member:${char.name}`,
            });
        }
    }
    // 2.4 成員想起的記憶等（預設裡排在聊天紀錄分界之後的）：放在聊天紀錄後面，排在群聊共用的分界後條目之前
    memberAfterBlocks.forEach((text, i) => {
        blocks.push({
            text,
            role: "system",
            depth: 0,
            order: 6 + i / 1000,
            marker: `memberAfterHistory:${i}`,
        });
    });
    if (input.groupTopics?.trim()) {
        blocks.push({ text: input.groupTopics.trim(), role: "system", depth: 0, order: 5.9, marker: "groupTopics" });
    }

    // 2.5 共享書"角色設定後"條目:全部成員塊之後,每本書一份
    for (const b of sharedAfterBlocks) {
        blocks.push({
            text: b.text,
            role: "system",
            depth: beforeHistoryDepth,
            order: orderIdx++,
            marker: b.marker,
        });
    }
    // 2.6 at-depth 世界書條目(獨享+共享,均已去重):照單聊規則插入聊天曆史對應深度
    for (const inj of atDepthInjections) {
        let content = inj.engine.expand(inj.entry.content);
        content = postProcessTrim(content).trim();
        if (!content) continue;
        content = applyWorldInfoRegex(content, regexes, { macroEngine: inj.engine, activeTags });
        const role = inj.entry.role === 1 ? "user" : (inj.entry.role === 2 ? "assistant" : "system");
        blocks.push({
            text: role === "system" ? wrapXml("worldInfo", content) : content,
            role,
            depth: inj.entry.depth ?? 4,
            order: worldBookDepthOrder(inj.entry),
            marker: `WB: ${inj.entry.key}`,
        });
    }

    // 2.7 本體成員身分（群組層級，貼近尾端）
    if (input.aiSelfNote) {
        blocks.push({ text: input.aiSelfNote, role: "system", depth: 0, order: 5, marker: "AiSelfIdentity" });
    }

    // 3. Feature-tagged prompts from preset
    if (preset) {
        const memberNameStr = memberNames || members.map(m => m.character.name).join("、");

        // Create a macro engine for group-level prompts ({{char}} = all member names)
        const groupEngine = new MacroEngine(memberNameStr, resolvedUserName);
        applyTimeContextToMacroEngine(groupEngine, groupTimeContext, timeAware);
        groupEngine.group = groupName || "";
        groupEngine.lastUserMessage = history.filter(msg => resolveHistoryPromptRole(msg) === "user").pop()?.content ?? "";
        groupEngine.lastCharMessage = history.filter(msg => resolveHistoryPromptRole(msg) === "assistant").pop()?.content ?? "";
        groupEngine.lastMessage = history.length > 0 ? history[history.length - 1].content : "";
        groupEngine.customStickerNames = input.customStickerNames ?? "";
        groupEngine.customStickerExample = input.customStickerExample ?? "";
        groupEngine.musicLocal = input.musicLocal ?? "";
        groupEngine.musicCloud = input.musicCloud ?? "";
        groupEngine.musicOnlineHint = input.musicOnlineHint ?? "";
        groupEngine.currentSchedule = input.currentSchedule ?? "";
        groupEngine.stateStr = members
            .map(m => `${m.character.name}: ${formatStateValuesForPrompt(m.currentStateValues, history.length === 0)}`)
            .join("\n");
        groupEngine.tools = input.tools ?? "";
        groupEngine.cocreateWriteActions = input.cocreateWriteActions ?? "";
        groupEngine.cocreateReadActions = input.cocreateReadActions ?? "";
        groupEngine.groupTools = input.groupTools ?? "";
        groupEngine.groupRoster = input.groupRoster ?? "";
        groupEngine.customAppRichMediaDirectives = input.customAppRichMediaDirectives ?? "";
        groupEngine.chatBilingualInstruction = input.chatBilingualInstruction ?? "";
        // 狀態區四宏：群聊的輸出格式條目是全群共享的，之前只給了 <member> 塊內的引擎，
        // 共享條目裡的 {{statusRegionSection}} 會解析成空串——群聊的狀態值/內心章節整段消失。
        groupEngine.statusRegionSection = input.statusRegionSection ?? "";
        groupEngine.statusRegionExampleLine = input.statusRegionExampleLine ?? "";
        groupEngine.statusRegionComposition = input.statusRegionComposition ?? "";
        groupEngine.statusRegionFullExample = input.statusRegionFullExample ?? "";
        groupEngine.offlineBilingualInstruction = input.offlineBilingualInstruction ?? "";
        groupEngine.offlineSummaryTag = input.offlineSummaryTag ?? "summary";

        let afterChatHistory = false;
        let afterOrderIdx = 0;

        for (let promptIndex = 0; promptIndex < processingOrder.length; promptIndex += 1) {
            const p = processingOrder[promptIndex];

            // 分界作用不受開關影響；開關只控制歷史/短期記憶是否注入，見下方 Short-term memory 段
            if (p.marker && (p.identifier === "shortTermMemory" || p.identifier === "chatHistory")) {
                afterChatHistory = true;
                continue;
            }

            if (!isPromptEnabled(p, preset!.prompt_order)) continue;

            const gcTags = getPromptTags(p);
            if (gcTags && !gcTags.every(t => activeTags.includes(t))) continue;

            if (p.marker) {
                // Skip markers (handled in <member> blocks or at group level)
                continue;
            }

            let content = groupEngine.expand(adaptGroupOfflineFormatRules(p.identifier, adaptPresetFactoryText(p.content), input.offlineStyle));
            content = postProcessTrim(content).trim();
            if (!content) continue;

            const role = normalizeRole(p.role);

            if ((p.injection_position ?? 0) === 0) {
                if (afterChatHistory) {
                    blocks.push({
                        text: content,
                        role,
                        depth: 0,
                        order: 10 + afterOrderIdx++,
                        marker: p.name || p.identifier,
                    });
                } else {
                    blocks.push({
                        text: content,
                        role,
                        depth: beforeHistoryDepth,
                        order: orderIdx++,
                        marker: p.name || p.identifier,
                    });
                }
            } else {
                // ABSOLUTE: inject at specific chat depth
                blocks.push({
                    text: content,
                    role,
                    depth: p.injection_depth ?? 0,
                    order: promptIndex,
                    marker: p.name || p.identifier,
                });
            }
        }
    }

    const useChronologicalShortTerm = Boolean(unifiedRecentItems && unifiedRecentItems.length > 0);
    // shortTermMemory/chatHistory 標記條目被關閉時，跳過聊天曆史與短期記憶注入
    const groupHistoryMarkerPrompt = preset
        ? preset.prompts.find(p => p.marker && (p.identifier === "shortTermMemory" || p.identifier === "chatHistory"))
        : undefined;
    // 條目存在且開啟才注入；條目被關閉或預設中沒有該條目都不注入（沒有就沒有）。
    // 僅在完全未選擇預設時保持注入兜底。
    const historyInjectionEnabled = !preset
        || (groupHistoryMarkerPrompt ? isPromptEnabled(groupHistoryMarkerPrompt, preset.prompt_order) : false);

    // 4. Short-term memory / chat history
    if (!historyInjectionEnabled) {
        // 歷史注入被關閉：不輸出 <shortTermMemory>、近期動態與聊天記錄
    } else if (useChronologicalShortTerm) {
        pushGroupChronologicalShortTermBlocks({
            blocks,
            items: unifiedRecentItems!,
            history,
            timeAware,
            timestampOptions: groupPromptTimestampOptions,
            visionEnabled: input.enableVision === true,
            nativeToolHistory: input.nativeToolHistory === true,
            groupName,
        });
    } else {
        const rb = recentBlocks ?? [];
        const lastBlock = rb.length > 0 ? rb[rb.length - 1] : null;
        const historyWrapperTag = lastBlock && !lastBlock.content ? lastBlock.tag : null;

        blocks.push({
            text: "<shortTermMemory>",
            role: "system",
            depth: history.length + 1,
            order: 999,
            marker: "shortTermMemory-open",
        });

        let blockOrder = 1001;
        for (const b of rb) {
            if (b === lastBlock && historyWrapperTag) continue;
            if (!b.content) continue;
            blocks.push({
                text: `<${b.tag}>\n${b.content}\n</${b.tag}>`,
                role: "system",
                depth: history.length + 1,
                order: blockOrder++,
                marker: b.tag,
            });
        }

        if (historyWrapperTag && history.length > 0) {
            blocks.push({
                text: `<${historyWrapperTag}>`,
                role: "system",
                depth: history.length + 1,
                order: blockOrder++,
                marker: `${historyWrapperTag}-open`,
            });
            blocks.push({
                text: `</${historyWrapperTag}>`,
                role: "system",
                depth: 1,
                order: 1000,
                marker: `${historyWrapperTag}-close`,
            });
        } else if (lastBlock && lastBlock.content) {
            blocks.push({
                text: `<${lastBlock.tag}>\n${lastBlock.content}\n</${lastBlock.tag}>`,
                role: "system",
                depth: history.length + 1,
                order: blockOrder++,
                marker: lastBlock.tag,
            });
        }

        blocks.push({
            text: "</shortTermMemory>",
            role: "system",
            depth: 1,
            order: Number.MAX_SAFE_INTEGER,
            marker: "shortTermMemory-close",
        });

        // 6. Chat history (with [SenderName]: prefix already applied)
        const historyLen = history.length;
        const groupVisionEnabled = input.enableVision === true;
        const nativeResultIds = new Set(history
            .map(msg => msg.nativeToolResult?.toolCallId)
            .filter((id): id is string => Boolean(id)));
        const includedToolCallIds = new Set<string>();
        let prevTs = "";
        let prevRole = "";
        history.forEach((msg, idx) => {
            const distFromBottom = historyLen - idx;
            if (input.nativeToolHistory && pushNativeToolHistoryBlock({
                blocks,
                msg,
                nativeResultIds,
                includedToolCallIds,
                depth: distFromBottom,
                order: 999,
                marker: `History [${distFromBottom}]`,
            })) {
                prevTs = (timeAware && msg.createdAt) ? formatChatTimestamp(msg.createdAt, groupPromptTimestampOptions) : "";
                prevRole = msg.role;
                return;
            }
            if (msg.mediaType === "tool_notice"
                || isNativeToolResultMessage(msg)) return;
            const promptRole = resolveHistoryPromptRole(msg);
            const ts = (timeAware && msg.createdAt) ? formatChatTimestamp(msg.createdAt, groupPromptTimestampOptions) : "";
            const showTs = ts && !(ts === prevTs && promptRole === prevRole);
            prevTs = ts;
            prevRole = promptRole;
            let body = msg.content; // Already annotated with [SenderName]: prefix
            let imageUrl: string | undefined;

            const visionImageUrl = groupVisionEnabled ? getPromptVisionImageUrl(msg) : undefined;
            if (visionImageUrl) {
                body = formatAnnotatedVisionBody(msg, body);
                imageUrl = visionImageUrl;
            }

            const isAssistantImage = imageUrl && msg.role === "assistant" && msg.mediaType === "media_file";
            const text = isAssistantImage
                ? formatAssistantImageHistoryText(msg, body, Boolean(showTs), ts)
                : (showTs ? `${ts}\n${body}` : body);

            blocks.push({
                text,
                role: isAssistantImage ? "user" : promptRole,
                depth: distFromBottom,
                order: 999,
                marker: `History [${distFromBottom}]`,
                fromHistory: true,
                imageUrl,
            });
        });
    }

    // Sort: depth descending, then order ascending
    blocks.sort((a, b) => {
        if (b.depth !== a.depth) return b.depth - a.depth;
        return a.order - b.order;
    });

    // Aggregate into final LLM messages
    const finalPayload: LLMMessage[] = [];
    blocks.forEach(b => {
        const inputCtx: RegexContext = b.fromHistory
            ? { depth: b.depth, activeTags, history: true }
            : { activeTags };
        const processedText = b.role === "tool" ? b.text : applyInputRegex(b.text, regexes, inputCtx);
        const carriesNativeToolData = b.role === "tool" || Boolean(b.toolCalls?.length);

        const canMerge = b.fromHistory && finalPayload.length > 0 &&
            finalPayload[finalPayload.length - 1].role === b.role &&
            finalPayload[finalPayload.length - 1]._debugMeta?._fromHistory === true &&
            !carriesNativeToolData &&
            !finalPayload[finalPayload.length - 1].toolCalls?.length &&
            finalPayload[finalPayload.length - 1].role !== "tool";

        if (b.imageUrl) {
            // Vision message: build multi-part content with image (never merged)
            const parts: LLMContentPart[] = [];
            if (processedText) parts.push({ type: "text", text: processedText });
            parts.push({ type: "image_url", image_url: { url: b.imageUrl, detail: "low" } });
            finalPayload.push({
                role: b.role,
                content: parts,
                reasoning: b.reasoning,
                openRouterReasoningDetails: b.openRouterReasoningDetails,
                toolCalls: b.toolCalls,
                toolCallId: b.toolCallId,
                name: b.toolName,
                _debugMeta: { marker: b.marker, depth: b.depth, order: b.order, _fromHistory: b.fromHistory },
            });
        } else if (canMerge && typeof finalPayload[finalPayload.length - 1].content === "string") {
            (finalPayload[finalPayload.length - 1].content as string) += "\n\n" + processedText;
            const prevMeta = finalPayload[finalPayload.length - 1]._debugMeta;
            finalPayload[finalPayload.length - 1]._debugMeta = {
                ...prevMeta,
                marker: mergeMarkerText(prevMeta?.marker, b.marker),
                ...(prevMeta?._fromHistory && !b.fromHistory ? { _mixedTail: true } : {}),
            };
        } else {
            finalPayload.push({
                role: b.role,
                content: processedText,
                reasoning: b.reasoning,
                openRouterReasoningDetails: b.openRouterReasoningDetails,
                toolCalls: b.toolCalls,
                toolCallId: b.toolCallId,
                name: b.toolName,
                _debugMeta: { marker: b.marker, depth: b.depth, order: b.order, _fromHistory: b.fromHistory },
            });
        }
    });

    // --- Post-process: merge any remaining consecutive same-role messages ---
    for (let i = finalPayload.length - 1; i > 0; i--) {
        const cur = finalPayload[i];
        const prev = finalPayload[i - 1];
        const canMerge = cur.role === prev.role
            && cur.role !== "tool"
            && !cur.toolCalls?.length
            && !prev.toolCalls?.length
            && typeof cur.content === "string"
            && typeof prev.content === "string";
        if (canMerge) {
            prev.content = prev.content + "\n\n" + cur.content;
            prev._debugMeta = {
                ...prev._debugMeta,
                marker: mergeMarkerText(prev._debugMeta?.marker, cur._debugMeta?.marker),
                ...(prev._debugMeta?._fromHistory && (!cur._debugMeta?._fromHistory || cur._debugMeta?._mixedTail) ? { _mixedTail: true } : {}),
            };
            finalPayload.splice(i, 1);
        }
    }

    markPromptCacheBoundary(finalPayload);
    return finalPayload;
}


export function applyOutputRegex(text: string, regexGroups: RegexConfig[], ctx?: RegexContext): string {
    return applyRegex(text, regexGroups, 2, ctx);
}

export function applyDisplayRegex(text: string, regexGroups: RegexConfig[], placement: 1 | 2 | 5 | 6 = 2, ctx?: RegexContext): string {
    return applyRegex(text, regexGroups, placement, { ...ctx, isMarkdown: true });
}

/**
 * Apply ALL output regex rules (both normal + markdownOnly).
 * Used by story mode which always re-renders from raw content and needs every output rule to fire.
 * Only skips promptOnly and disabled rules.
 */
export function applyAllOutputRegex(text: string, regexGroups: RegexConfig[], ctx?: RegexContext): string {
    let result = text;
    for (const group of regexGroups) {
        for (const rule of group.rules) {
            if (rule.disabled) continue;
            if (!rule.placement?.includes(2)) continue;
            if (rule.promptOnly) continue;
            if (!matchesActiveTags(rule.tags, ctx?.activeTags ?? [])) continue;
            try {
                result = runRegexRule(rule, result, ctx?.macroEngine);
            } catch {
                // Ignore bad regex rules safely
            }
        }
    }
    return result;
}

/** Apply placement=6 (Reasoning/Think) regex rules. */
export function applyReasoningRegex(text: string, regexGroups: RegexConfig[], ctx?: RegexContext): string {
    return applyRegex(text, regexGroups, 6, ctx);
}

/**
 * Apply ALL placement=6 (Reasoning) regex rules, bypassing markdownOnly/promptOnly filters.
 * Used by story mode which re-renders from raw and needs every reasoning rule to fire.
 */
export function applyAllReasoningRegex(text: string, regexGroups: RegexConfig[], ctx?: RegexContext): string {
    let result = text;
    for (const group of regexGroups) {
        for (const rule of group.rules) {
            if (rule.disabled) continue;
            if (!rule.placement?.includes(6)) continue;
            if (rule.promptOnly) continue;
            if (!matchesActiveTags(rule.tags, ctx?.activeTags ?? [])) continue;
            try {
                result = runRegexRule(rule, result, ctx?.macroEngine);
            } catch {
                // Ignore bad regex rules safely
            }
        }
    }
    return result;
}

/**
 * Apply output regex with isEdit=true context.
 * Only runOnEdit=true rules fire when a user edits a message.
 * The result replaces the stored rawContent.
 */
export function applyEditOutputRegex(text: string, regexGroups: RegexConfig[], ctx?: RegexContext): string {
    return applyEditRegex(text, regexGroups, 2, ctx);
}

export function applyEditRegex(text: string, regexGroups: RegexConfig[], placement: 1 | 2 | 5 | 6 = 2, ctx?: RegexContext): string {
    return applyRegex(text, regexGroups, placement, { ...ctx, isEdit: true });
}
