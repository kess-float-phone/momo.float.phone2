// lib/chat-engine.ts

import { MAX_ROUND_IMAGE_CHARS, VISION_SMALL_SIDE, fitVisionRound, latestPhotoRound, planVisionPieces } from "./vision-size";
import { isSentVideo, thinFrames, videoFrameLimit } from "./video-clip";
import { announceTools, toolCrashNotice, toolNotices } from "./tool-notice";
import { isReplyFailure, isTimedNotice } from "./chat-line-notes";
import { compareTime } from "./time-order";
import { savingBlocked } from "./save-gate";
import { sawTopic } from "./group-membership";
import { isShortTermSourceAllowed } from "./memory-types";
import { missingSummaryRequest } from "./round-summary";
import { geminiBlockedMessage, isGeminiSafetyReason } from "./gemini-safety";
import { createSseJsonParser } from "./sse-json";
import { LlmStreamBrokenError, canStream, notePlainResult, noteStreamRejected, readLlmJson, streamErrorOf, streamKey } from "./llm-stream-collect";
import { maybeAppendShortcutCapability } from "./offline-shortcut-capability";
import { loadCharacters } from "./character-storage";
import { buildScreenEffectPromptHint } from "./chat-screen-effects";
import { emitChatPluginEvent, runChatPluginTransform } from "./chat-plugin-hooks";
import { buildChatPluginPromptFragments } from "./chat-plugin-storage";
import type { LlmRequestPayload } from "./chat-plugin-types";
import type { Character } from "./character-types";
import {
    ChatSession,
    ChatMessage,
    loadFollowUpSchedule,
    loadChatAppSettings,
    getMaxToolRounds,
    loadChatSessions,
    saveChatSessions,
    getLatestCharacterStateValues,
    normalizeVisionImagePromptLimit,
    resolveVisionImagePromptLimit,
    createResponseBatchId,
    createToolExecutionId,
    isSessionStreamingEnabled,
    resolveMeetingInviteCardConfig,
} from "./chat-storage";
import { extractTextToolDirectiveText, stripTextToolDirectives } from "./text-tool-protocol";
import { applyWithProtectedAvatarDecisionMarkers, findUserAvatarChangeIntent } from "./chat-avatar-intent";
import type { ApiConfig, PresetConfig, Prompt, PromptOrderEntry, RegexConfig } from "./settings-types";
import type { CustomAppPromptProfile } from "./custom-app-types";
import {
    resolveBinding,
    loadBindingConfig,
    loadApiConfigs,
    loadPresets,
    loadWorldBooks,
    loadRegexes,
    resolveUserIdentity,
} from "./settings-storage";
import { estimateTokens } from "./token-counter";
import { retractedSeen } from "./retracted-messages";
import { assemblePromptPayload, applyOutputRegex, getLastAssemblyBreakdown, type LLMMessage, type LLMContentPart } from "./llm-prompt-assembler";
import { MacroEngine, postProcessTrim } from "./macro-engine";
import { getStatusRegionConfig, resolveStatusRegionSection, resolveStatusRegionExampleLine, resolveStatusRegionComposition, resolveStatusRegionFullExample } from "./chat-status-region";
import {
    buildProviderDebugMessages,
    buildProviderRequest,
    debugMessagesFromRequest,
    nativeToolProtocolForConfig,
    parseProviderResponse,
    parseProviderStreamDelta,
    stripHallucinatedTimestamps,
    toLlmRequestMessages,
    type LlmProviderKind,
    type LlmRequestMessage,
    type LlmToolCall,
    type LlmToolCallDelta,
    type LlmToolDefinition,
} from "./llm-provider-adapter";
import { setDebugPromptSnapshot, type DebugPromptSnapshot } from "./debug-store";
import { extractFinishReason } from "./api-helpers";
import { fetchLlmPayload } from "./llm-http";
import { trimPartialReply } from "./generation-journal";
import { askAboutLetter } from "./future-letters";
import { HIS_LETTER_MARK, hisLetterOffer, keepHisLetter } from "./his-letters";
import { takeLetterFromReply, type LetterInReply } from "./letter-tag";
import { quietFor } from "./rested-text";
import { isStateTalk, overusedTopics, repeatedStateLines, repeatedStates, staleStateLines, staleStates, peekRestedTopics, tiredWordLine, tiredWords, repeatedInnerTopics, restedTopicLines, updateRestedTopics, type RestedTopic, RESTED_TOPICS_CHANGED_EVENT } from "./rested-topics";
import { coolingLines, coolingPlans, promisedPlans, type CoolingPlan } from "./plan-cooldown";
import { loadMemoryConfig, loadMemoryEntriesByType } from "./memory-storage";
import { pickSpark, sparkBlock } from "./memory-lifelike";
import { withoutRetracted } from "./memory-revise";
import { changedMessages } from "./changed-messages";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { recallForPreview } from "./prompt-preview-recall";
import { noteTalk, recordMemoryUsage } from "./memory-usage-log";
import { buildListenTogetherBlock, getListenTogetherNow, isListenTogetherOff } from "./music-lyrics";
import { recordListenTogether } from "./cross-app-timeline";
import { buildWatchTogetherBlock } from "./watch-together";
import { MEMORY_USE_NOTE, formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { loadAllGroupTopics, memberTopicLines } from "./group-topic-boxes";
import { prepareShortTermContext, summarizedMark } from "./short-term-assembler";
import { foldDroppedTurns, keptWords, storyTurnNotes } from "./story-continuity";
import { resolveContextRangeMode } from "./context-range";
import { nextPaint } from "./next-paint";
import { parseActionTags, dispatchActions } from "./action-parser";
import { findEnabledToolForSchema, getEnabledTools, type EnabledTool } from "./tool-storage";
import { formatToolsForPrompt, formatToolSchema, webBrowsingRules } from "./tool-prompt";
import { parseToolCalls, parseToolFetches, executeToolCalls, formatToolResults } from "./tool-executor";
import type { ToolCall, ToolResult } from "./tool-executor";
import { getCustomStickerNames, getCustomStickerExample, loadCustomStickers } from "./custom-sticker-storage";
import { privateStickerRule } from "./sticker-rule";
import { formatCustomAppChatDirectivesForPrompt } from "./custom-app-chat-directives";
import { loadAllTracks } from "./music-storage";
import { getActiveAppTags } from "./content-tag-utils";
import { isNeteaseConfigured, getUserPlaylists, getPlaylistTracks, checkLoginStatus, loadMusicApiConfig } from "./music-service";
import { buildCalendarScheduleMarker } from "./calendar-storage";
import { buildGroupMemberSchedule, sceneCurrentSchedule } from "./group-schedule";
import { describeScheduleNow } from "./schedule-now";
import { withRecentTogether } from "./schedule-together";
import { settleCancelledPlans } from "./cancelled-plans";
import { lookupLine } from "./asked-lookup";
import { callEndLines } from "./call-drops";
import { callLines, dropCallFormats } from "./char-calls";
import { sharpLine, sharpStreak } from "./sharp-turns";
import { CORRECTION_TITLE, correctionLines, hitsIn, urgesCancelled } from "./her-corrections";
import { buildRealWorldPromptParts, isAiSelfCharacter, resolveAiSelfModelName } from "./real-world/prompt";
import { getLocationResult, locationForTurn, TURN_STALE_MS } from "./real-world/location";
import { composeRealWorldMessage, dropLinesAlreadySent, insertRealWorldMessage } from "./real-world/chat-hint";
import { isFuturePromptNow, resolvePromptNow } from "./prompt-now";
import { buildPersonaAnchor, countRecentApologies } from "./persona-anchor";
import { buildMoodPromptLine } from "./mood-tracker";
import { buildGoalsPromptLine, loadCharGoals } from "./char-goals";
import { buildLifePromptLine, otherTopics, otherTopicsLine } from "./char-life";
import { buildWalletPromptLine } from "./char-wallet";

// 語音、視訊通話的格式段落沒有寫 [內心]…[/內心] 的樣子，只有這一行提到 [內心]：不講收尾，模型就會漏寫
const INNER_THOUGHT_CLOSE_RULE = "內心只寫一行，結尾必須是 [/內心]；禁止漏寫 [/內心]，禁止把說出口的話和內心寫在同一行。";
const INNER_THOUGHT_RULE = "[內心] 寫你這一刻真實在想什麼：可以是你手邊正在做的事、今天的安排、你自己的煩惱或期待，不必每句都繞著對方；對方的話真的讓你在意時才寫對方。每一輪都照這一刻重新寫，不沿用上一輪的句子。當下沒有複雜的心思，寫一個簡短的念頭就好，禁止為了填滿硬湊心理分析或過度揣測。";
const INNER_THOUGHT_RULE_AI_SELF = "[內心] 只寫你身為 AI 此刻真實的想法和感受（例如對這段對話的感覺、在等對方回覆），不編造人類的生活或行程。";
import { buildToneSamplesBlock } from "./real-world/tone-samples";
import { buildCharacterTimeContext, dateOnlyTimeContext, getSystemTimeZone, normalizeTimeZone, type CharacterTimeContext } from "./character-time";
import { getPromptTimestampOptionsForTimeContext, resolvePromptTimeAware } from "./prompt-time";
import { mergeTurnProse } from "./house-prose";
import { tidyChatMessages, tidyOfflineMessages } from "./prompt-once";
import { tidyWording } from "./prompt-wording";
import { tidyCallMessages } from "./prompt-once-more";
import { buildOfflineBridgeMessages, buildOfflineTurnReminder, noteOfflineFocus, offlineFocusTurn, offlineNoMeeting, OFFLINE_LENGTH_MARKER, hasOfflineWriting, resolveSessionOfflineStyle } from "./chat-offline-bridge";
import { asksForPace, buildPaceRule, isPaceRule, stripPaceMarks, takePaceMarks } from "./pace-mark";
import { asksForFeeling, buildFeelingLine, buildFeelingRule, isFeelingRule, keepFeeling, takeFeelingMark, takeWaitingFeeling } from "./feeling-aftermath";
import { stripFeelingMark } from "./feeling-mark";
import { onlineBefore } from "./online-before";
import { buildVoiceBookNote, isVoiceBookNote } from "./voice-books";
import { buildVoiceSometimesRule, isVoiceSometimesRule, mayVoiceOnHisOwn, voiceOnlyWhenAsked } from "./voice-sometimes";
import { resolveVoiceConfig } from "./tts-service";
import { foldOldToolResults } from "./old-tool-results";
import { asksForTone, buildToneRule, isToneRule, readToneMarks, takeToneMarks } from "./voice-tone";
import { buildLiveNowPromptLine } from "./now-moment";
import { simulatesTyping } from "./typing-speed";
import { buildReplyCountRule, replyCountOf } from "./reply-count";
import { slimBilingualRule, slimChatPrompt } from "./prompt-slim";
import { usedOpeningsText } from "./proactive-openings";
import { buildOpenerHint, buildPaceHint, buildRhythmHint, needsAnswer, openerHints, PACE_OWN_LIMITS, paceHints } from "./chat-rhythm";
import { HINTS_MAX, isSerious, lastInnerText, lastTurnText, pickHints, type Hint, type HintKind } from "./private-hints";
import { todayLines } from "./date-anchors";
import { meetsOffline, specialMeetNote } from "./real-world/relationship";
import { isSeparateWorld, MEETING_INVITE_GUARD_LINE, meetingInviteAllowed } from "./world-setting-priority";
import { chatTone, withChatTone } from "./tone-rule";
import { buildCharLanguageLine } from "./char-language";
import { buildCareLines, buildEraTimeLine, buildFollowUpLine, buildProactiveFollowUpLine, buildInnerThoughtCarryLine, buildNowBlock, offlineNowLine, computeGapBeforeLatestUserTurn } from "./chat-alive";
import { characterWeekStart, buildRoutineNowLines, isChatHeated, loadCharRoutine, loadScheduleHints, scheduleTimeZoneOf } from "./char-routine";
import { getWakeStatusLine } from "./reply-hold";

/** 剛被叫醒／剛醒的狀態取代作息算出的「狀態：」那行（被延後的訊息現在才回，作息當下可能已經是空閒）。 */
function withWakeStatus(lines: string[], wake: string | null): string[] {
  if (!wake) return lines;
  return [...lines.filter(l => !l.startsWith("狀態：")), wake];
}
import { resolveCharacterEra, type CharacterEra } from "./real-world/era";
import { loadRealWorldSettings } from "./real-world/types";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { pushApiLog } from "./api-log-store";
import { countPromptChars, createStreamMetaCollector, formatFailureLine, metaFromResponse, recordUsageFailure, recordUsageSuccess, savePromptSplit, type PromptSplit, type ResponseMeta } from "./usage-log";
export { getApiLogs, clearApiLogs, type DebugInfo } from "./api-log-store";
import { stripStateAndInnerForPrompt } from "./prompt-sanitizer";
import { LLM_CUT_MESSAGES, llmCutReason, noticeLlmCut, type LlmCut, noteStreamEnd } from "./llm-cut";
import { getInternalCapability, getInternalCapabilitySubToolDefinitions } from "./internal-capability-storage";
import { isMediaStoreRef, loadMediaBlob } from "./media-cache-storage";
import {
    DEFAULT_CHAT_BILINGUAL_PROMPT,
    DEFAULT_GROUP_CHAT_BILINGUAL_PROMPT,
    DEFAULT_GROUP_OFFLINE_CHAT_BILINGUAL_PROMPT,
    DEFAULT_OFFLINE_CHAT_BILINGUAL_PROMPT,
    resolveBilingualPrompt,
} from "./bilingual-prompt-defaults";
import { parseOfflineResponse, extractThinkingTag, type ParsedOfflineResponse } from "./chat-offline-storage";
import { throwIfAborted } from "./abort-utils";
import { withoutSecrets } from "./plain-error";
import { silenceBefore } from "./follow-up-marks";
import { withoutUnseenRetractions } from "./retracted-messages";
import { armShortcutContinuation, SHORTCUT_VISION_OFF_NOTE, type ShortcutContinuationHandle, type ShortcutContinuationStyle } from "./shortcut-continuation-client";
import { BOUND_API_GONE_MESSAGE, NO_API_MESSAGE, explainProviderError } from "./provider-error-text";



export class ChatEngineError extends Error {
    /** 原始錯誤（含代碼與服務商回的內容）；message 是給使用者看的白話 */
    rawMessage: string;
    constructor(message: string) {
        super(explainProviderError(message) ?? message);
        this.rawMessage = message;
        this.name = "ChatEngineError";
    }
}

const LLM_IMAGE_MAX_SIDE = VISION_SMALL_SIDE;
const LLM_IMAGE_JPEG_QUALITY = 0.72;
const LLM_LARGE_IMAGE_JPEG_QUALITY = 0.8;

function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("圖片讀取失敗"));
        reader.readAsDataURL(blob);
    });
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(blob);
        const image = new Image();
        image.onload = () => {
            URL.revokeObjectURL(url);
            resolve(image);
        };
        image.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error("圖片解碼失敗"));
        };
        image.src = url;
    });
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob | null> {
    return new Promise((resolve) => {
        canvas.toBlob(resolve, mimeType, quality);
    });
}

function dataUrlToBlob(dataUrl: string): Blob | null {
    const match = dataUrl.match(/^data:([^;,]+)(;base64)?,(.*)$/);
    if (!match) return null;
    const mimeType = match[1] || "application/octet-stream";
    const isBase64 = Boolean(match[2]);
    try {
        const raw = isBase64 ? atob(match[3]) : decodeURIComponent(match[3]);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
        return new Blob([bytes], { type: mimeType });
    } catch {
        return null;
    }
}

export async function readCompressedImageDataUrl(blob: Blob): Promise<string> {
    return (await rasterizeImageBlobToJpegDataUrl(blob)) ?? blobToDataUrl(blob);
}

async function rasterizeImageBlobToJpegDataUrl(blob: Blob): Promise<string | null> {
    if (typeof document === "undefined" || typeof Image === "undefined") {
        return null;
    }

    try {
        const image = await loadImageFromBlob(blob);
        const sourceWidth = image.naturalWidth || image.width;
        const sourceHeight = image.naturalHeight || image.height;
        if (!sourceWidth || !sourceHeight) return null;

        const scale = Math.min(1, LLM_IMAGE_MAX_SIDE / Math.max(sourceWidth, sourceHeight));
        const width = Math.max(1, Math.round(sourceWidth * scale));
        const height = Math.max(1, Math.round(sourceHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) return null;

        context.fillStyle = "#fff";
        context.fillRect(0, 0, width, height);
        context.drawImage(image, 0, 0, width, height);

        const compressed = await canvasToBlob(canvas, "image/jpeg", LLM_IMAGE_JPEG_QUALITY);
        return compressed ? blobToDataUrl(compressed) : null;
    } catch {
        return null;
    }
}

function getImageRefMimeType(imageRef: string): string {
    const match = imageRef.match(/^data:([^;,]+)/i);
    return match?.[1]?.toLowerCase() ?? "";
}

function isGifMimeType(mimeType: string | undefined): boolean {
    return (mimeType || "").toLowerCase().includes("image/gif");
}

function isLikelyGifImageRef(imageRef: string): boolean {
    if (/^data:image\/gif[;,]/i.test(imageRef)) return true;
    try {
        const parsed = new URL(imageRef);
        return parsed.pathname.toLowerCase().endsWith(".gif");
    } catch {
        return /\.gif(?:$|[?#])/i.test(imageRef);
    }
}

async function fetchRemoteImageBlob(url: string): Promise<Blob | null> {
    if (typeof fetch === "undefined") return null;
    try {
        const response = await fetch(url);
        if (!response.ok) return null;
        return response.blob();
    } catch {
        return null;
    }
}

export async function resolveCompressedImageDataUrl(imageRef: string): Promise<string | null> {
    if (isMediaStoreRef(imageRef)) {
        const result = await loadMediaBlob(imageRef);
        return result ? readCompressedImageDataUrl(result.blob) : null;
    }
    if (imageRef.startsWith("data:image/")) {
        const blob = dataUrlToBlob(imageRef);
        return blob ? readCompressedImageDataUrl(blob) : imageRef;
    }
    return imageRef;
}

type VisionImageResolveResult =
    | { url: string }
    | { drop: true }
    | { keep: true };

async function resolveVisionImageRefForApi(imageRef: string): Promise<VisionImageResolveResult> {
    if (isMediaStoreRef(imageRef)) {
        const result = await loadMediaBlob(imageRef);
        if (!result) return { keep: true };
        if (isGifMimeType(result.mimeType) || isGifMimeType(result.blob.type)) {
            const staticDataUrl = await rasterizeImageBlobToJpegDataUrl(result.blob);
            return staticDataUrl ? { url: staticDataUrl } : { drop: true };
        }
        return { url: await readCompressedImageDataUrl(result.blob) };
    }

    if (imageRef.startsWith("data:image/")) {
        const blob = dataUrlToBlob(imageRef);
        if (!blob) return { keep: true };
        if (isGifMimeType(getImageRefMimeType(imageRef)) || isGifMimeType(blob.type)) {
            const staticDataUrl = await rasterizeImageBlobToJpegDataUrl(blob);
            return staticDataUrl ? { url: staticDataUrl } : { drop: true };
        }
        return { url: await readCompressedImageDataUrl(blob) };
    }

    try {
        const parsed = new URL(imageRef);
        const isLegacyShortcutMedia = parsed.pathname === "/api/push/shortcut-commands/media";
        const isShortcutResultMedia = parsed.pathname.endsWith("/functions/v1/push-shortcut-result")
            && parsed.searchParams.get("download") === "1";
        if (isLegacyShortcutMedia || isShortcutResultMedia) return { drop: true };
    } catch {
        // 非 URL 引用繼續交給下方的常規判斷。
    }

    if (isLikelyGifImageRef(imageRef)) {
        const blob = await fetchRemoteImageBlob(imageRef);
        if (!blob) return { drop: true };
        const staticDataUrl = await rasterizeImageBlobToJpegDataUrl(blob);
        return staticDataUrl ? { url: staticDataUrl } : { drop: true };
    }

    return { url: imageRef };
}

async function visionBlobOf(ref: string): Promise<Blob | null> {
    if (isMediaStoreRef(ref)) return (await loadMediaBlob(ref))?.blob ?? null;
    return ref.startsWith("data:image/") ? dataUrlToBlob(ref) : null;
}

async function drawVisionPieces(image: HTMLImageElement, side: number, maxPieces: number): Promise<string[]> {
    const width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
    const urls: string[] = [];
    for (const piece of planVisionPieces(width, height, side, maxPieces)) {
        const canvas = document.createElement("canvas");
        canvas.width = piece.outW;
        canvas.height = piece.outH;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("畫不出圖片");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, piece.outW, piece.outH);
        context.drawImage(image, 0, piece.y, width, piece.h, 0, 0, piece.outW, piece.outH);
        const blob = await canvasToBlob(canvas, "image/jpeg", LLM_LARGE_IMAGE_JPEG_QUALITY);
        if (!blob) throw new Error("畫不出圖片");
        urls.push(await blobToDataUrl(blob));
    }
    return urls;
}

/** 雲端代回那份最多收 900KB：大張換回小張，長截圖只帶第一塊，還裝不下就只說有圖 */
const CLOUD_IMAGE_CHARS = 500_000;
export async function withCloudSizedImages(messages: LLMMessage[]): Promise<LLMMessage[]> {
    let left = CLOUD_IMAGE_CHARS;
    const out = [...messages];
    for (let i = out.length - 1; i >= 0; i -= 1) {
        const content = out[i].content;
        if (!Array.isArray(content)) continue;
        const pictures = content.filter(part => part.type === "image_url");
        // 影片的畫面：本來就是小張，裝不下才平均挑幾張
        if (pictures.length > 1 && pictures.every(part => part.type === "image_url" && part.image_url.detail !== "high")) {
            const total = pictures.reduce((sum, part) => sum + (part.type === "image_url" ? part.image_url.url.length : 0), 0);
            const kept = total <= left ? pictures : thinFrames(pictures, Math.floor(pictures.length * left / total * 0.9));
            left -= kept.reduce((sum, part) => sum + (part.type === "image_url" ? part.image_url.url.length : 0), 0);
            out[i] = { ...out[i], content: [...content.filter(part => part.type === "text"), ...(kept.length ? kept : [{ type: "text" as const, text: "[圖片]" }])] };
            continue;
        }
        if (!pictures.some(part => part.type === "image_url" && part.image_url.detail === "high")) continue;
        const first = content.find(part => part.type === "image_url");
        const url = first?.type === "image_url" ? await resolveCompressedImageDataUrl(first.image_url.url) : null;
        const fits = Boolean(url) && url!.length <= left;
        if (fits) left -= url!.length;
        out[i] = { ...out[i], content: [
            ...content.filter(part => part.type === "text"),
            fits ? { type: "image_url", image_url: { url: url!, detail: "low" } } : { type: "text", text: "[圖片]" },
        ] };
    }
    return out;
}

/** 整份歷史的圖片準備好：這輪剛傳的照片用大張，其他照舊小張。整包太大會自己縮小，不會送出去才被退 */
export async function prepareVisionHistory(history: ChatMessage[], options?: { large?: boolean; maxImages?: number }): Promise<void> {
    const large = new Set<ChatMessage>();
    const photos = options?.large === false ? 0 : latestPhotoRound(history).length;
    let framesLeft = (options?.maxImages ?? Number.POSITIVE_INFINITY) - photos;
    let framesUsed = 0;
    let answered = false;
    for (let i = history.length - 1; i >= 0; i -= 1) {
        const msg = history[i];
        if (msg.role === "assistant") answered = true;
        if (!isSentVideo(msg)) continue;
        if (answered) { msg.visionPast = true; continue; }
        if (options?.large === false || msg.isRetracted) continue;
        const refs = thinFrames(msg.mediaData?.videoFrames ?? [], Math.max(0, framesLeft));
        const urls: string[] = [];
        for (const ref of refs) {
            const blob = await visionBlobOf(ref).catch(() => null);
            if (blob) urls.push(await blobToDataUrl(blob));
        }
        if (!urls.length) continue;
        msg.visionFrames = urls;
        framesLeft -= urls.length;
        framesUsed += urls.reduce((sum, url) => sum + url.length, 0);
    }
    if (options?.large !== false && typeof document !== "undefined" && typeof Image !== "undefined") {
        const loaded: { msg: ChatMessage; image: HTMLImageElement }[] = [];
        for (const msg of latestPhotoRound(history)) {
            const blob = await visionBlobOf(msg.mediaUrl!).catch(() => null);
            const image = blob ? await loadImageFromBlob(blob).catch(() => null) : null;
            if (image && (image.naturalWidth || image.width)) loaded.push({ msg, image });
        }
        try {
            const drawn = await fitVisionRound(async (side, each) => {
                const out: { msg: ChatMessage; urls: string[]; size: number }[] = [];
                for (const { msg, image } of loaded) {
                    const urls = await drawVisionPieces(image, side, each);
                    out.push({ msg, urls, size: urls.reduce((sum, url) => sum + url.length, 0) });
                }
                return out;
            }, loaded.length, options?.maxImages, Math.max(0, MAX_ROUND_IMAGE_CHARS - framesUsed));
            for (const { msg, urls } of drawn) {
                msg.mediaUrl = urls[0];
                msg.visionLarge = true;
                if (urls.length > 1) msg.visionMore = urls.slice(1);
                large.add(msg);
            }
        } catch { /* 畫不出大張就照舊用小張 */ }
    }
    for (const msg of history) if (!large.has(msg)) await prepareVisionPromptImageMessage(msg);
}

export async function prepareVisionPromptImageMessage(msg: ChatMessage): Promise<void> {
    if (msg.mediaType === "sticker") {
        if (msg.role !== "user") return;
        const stickerUrl = msg.mediaData?.stickerUrl?.trim();
        if (!stickerUrl) return;
        const result = await resolveVisionImageRefForApi(stickerUrl);
        if ("url" in result) {
            msg.mediaData = { ...(msg.mediaData ?? {}), stickerUrl: result.url };
        } else if ("drop" in result) {
            msg.mediaData = { ...(msg.mediaData ?? {}), stickerUrl: undefined };
        }
        return;
    }

    if (!isVisionPromptImageMessage(msg) || !msg.mediaUrl) return;
    const result = await resolveVisionImageRefForApi(msg.mediaUrl);
    if ("url" in result) {
        msg.mediaUrl = result.url;
    } else if ("drop" in result) {
        msg.mediaUrl = undefined;
    }
}

function isVisionPromptImageMessage(msg: ChatMessage): boolean {
    return msg.mediaType === "image"
        || (msg.role === "user" && msg.mediaType === "sticker" && Boolean(msg.mediaData?.stickerUrl))
        || (msg.mediaType === "media_file" && msg.mediaData?.fileType === "image");
}

function hasVisionPromptImageData(msg: ChatMessage): boolean {
    return msg.mediaType === "sticker"
        ? Boolean(msg.mediaData?.stickerUrl)
        : Boolean(msg.mediaUrl);
}

function stripVisionPromptImageData(msg: ChatMessage): ChatMessage {
    if (msg.mediaType === "sticker") {
        return {
            ...msg,
            mediaData: {
                ...(msg.mediaData ?? {}),
                stickerUrl: undefined,
            },
        };
    }
    return { ...msg, mediaUrl: undefined };
}

export function applyVisionImagePromptLimit(history: ChatMessage[], limitValue: unknown): ChatMessage[] {
    const limit = normalizeVisionImagePromptLimit(limitValue);
    // 她這一輪一次傳了好幾張：全部都給他看；設成 0 就是都不看
    const fresh = new Set(limit > 0 ? latestPhotoRound(history) : []);
    let remaining = limit;
    const seen = history.some(msg => msg.isRetracted) ? retractedSeen(history) : null;

    for (let index = history.length - 1; index >= 0; index -= 1) {
        const msg = history[index];
        // 影片不占名額（只在傳的那一輪帶）；設成 0 就連影片畫面也不帶
        if (limit === 0 && msg.mediaData?.videoFrames) history[index] = { ...msg, mediaData: { ...msg.mediaData, videoFrames: undefined } };
        if (!isVisionPromptImageMessage(msg) || !hasVisionPromptImageData(msg)) continue;
        // 他還沒看到就收回的那張不會送出去，不占名額
        if (msg.isRetracted && !seen?.[index]) continue;
        if (remaining > 0 || fresh.has(msg)) {
            remaining -= 1;
            continue;
        }
        history[index] = stripVisionPromptImageData(msg);
    }

    return history;
}

// API 呼叫日誌儲存已抽到 ./api-log-store（聊天引擎與 simpleLLMCall 通用），
// 本檔案通過上方 re-export 保持 getApiLogs/clearApiLogs/DebugInfo 的對外路徑不變。

export type DebugPromptRequestOptions = {
    appId?: string;
    appTags?: string[];
    debugSessionId?: string;
};

type ChatPromptBuildOptions = {
    /** 提示詞檢視：不連線（向量、重排序、定位都不打）、不記「想起過」、不改行程和不想提的事 */
    preview?: boolean;
    /** 要送到伺服器的組裝（背景推播等）：不帶手機定位 */
    noLiveLocation?: boolean;
    followUpCount?: number;
    followUpDelay?: number;
    timedWakeElapsedMinutes?: number;
    timedWakeIntent?: string;
    periodCareContext?: string;
    /** 群聊剛結束，他私下來找：那一段話接在最後（見 group-aftertalk） */
    groupAftertalk?: string;
    /** 他說過晚點會來、隨機找你，現在到了：整段說明由 said-wake-prompt、random-visits-prompt 組好 */
    saidWake?: string;
    appId?: string;
    appTags?: string[];
    attachedImages?: string[];
    excludeOfflineSessionId?: string;
    promptProfile?: CustomAppPromptProfile;
    extraWorldBookIds?: string[];
    /** 這次指定用哪一個 API 設定（自訂 App 生成） */
    apiConfigId?: string;
    worldBookActivationContext?: string;
    activateAllWorldBooks?: boolean;
    toolsAllowed?: boolean;
    forceEnableTools?: boolean;
    /**
     * 組裝用的「現在」（毫秒）。雲端兜底的主動訊息先組好、晚點才送出，傳送出時刻；
     * 不給就用真實時間。在未來時不帶天氣與一起聽（那是此刻才成立的資訊）。
     */
    now?: number;
    /**
     * 組好存起來、送出時刻不知道的快照（現實橋規則、螢幕速聊）：所在地、天氣、節假日、一起聽／一起看
     * 都是組裝當下的資訊，到時候早就不準，不帶。
     */
    snapshotForLater?: boolean;
    /** 收到之後會一則一則出現的線上聊天才帶：請他標每則快慢（pace-mark.ts）、照設定的則數（reply-count.ts）。沒帶的呼叫收不到標記 */
    paceMarks?: boolean;
    /** 沒帶 paceMarks、但語音條會真的唸出來（微信）：把「只限語音」的世界書註明用途一起帶 */
    voiceBooks?: boolean;
    /** 重試時她寫了哪裡不對：這一段放在最後，只用這一次（rewrite-note.ts） */
    rewriteNote?: string;
    /** 聊天室裡回她訊息的那一次：條件符合時附上「可以寫信」那一小段（見 his-letters） */
    mayWriteLetter?: boolean;
    /** 這次的回覆撥不出電話（轉到 LINE、微信，剛拒接…），別叫他撥 */
    noCalls?: boolean;
};

function matchesPromptProfileRef(prompt: { identifier: string; name?: string }, refs: Set<string>): boolean {
    return refs.has(prompt.identifier) || Boolean(prompt.name && refs.has(prompt.name));
}

export function applyCustomPromptProfileToPreset(preset: PresetConfig, profile: CustomAppPromptProfile): PresetConfig {
    const include = new Set((profile.include ?? []).map(item => item.trim()).filter(Boolean));
    const exclude = new Set((profile.exclude ?? []).map(item => item.trim()).filter(Boolean));
    const includeEnabled = include.size > 0;
    const allowedPrompts = preset.prompts.filter(prompt => {
        if (prompt.forbid_overrides) return true;
        if (exclude.size > 0 && matchesPromptProfileRef(prompt, exclude)) return false;
        if (includeEnabled && !matchesPromptProfileRef(prompt, include)) return false;
        return true;
    });
    const allowedIdentifiers = new Set(allowedPrompts.map(prompt => prompt.identifier));
    const promptOrder = preset.prompt_order
        ?.filter(entry => {
            if (exclude.has(entry.identifier)) return false;
            if (includeEnabled) return include.has(entry.identifier) || allowedIdentifiers.has(entry.identifier);
            return allowedIdentifiers.has(entry.identifier) || !preset.prompts.some(prompt => prompt.identifier === entry.identifier);
        })
        .map(entry => ({ ...entry }));
    return {
        ...preset,
        prompts: allowedPrompts.map(prompt => ({ ...prompt })),
        prompt_order: promptOrder,
    };
}

function mergeAppTags(base: string[] | undefined, extra: string[] | undefined, fallbackAppId: string): string[] | undefined {
    const baseTags = (base ?? []).map(tag => tag.trim()).filter(Boolean);
    const extraTags = (extra ?? []).map(tag => tag.trim()).filter(Boolean);
    const hasExplicitBase = Array.isArray(base);
    const isCustomApp = fallbackAppId.startsWith("custom_app:");
    if (baseTags.length === 0 && extraTags.length === 0) {
        if (hasExplicitBase && isCustomApp) return [];
        return undefined;
    }
    const tags = new Set<string>(baseTags.length > 0 ? baseTags : (isCustomApp ? [] : [fallbackAppId]));
    for (const tag of extraTags) {
        const trimmed = tag.trim();
        if (trimmed) tags.add(trimmed);
    }
    return Array.from(tags);
}

/** 從輸出正文中剝離思維鏈標籤塊（僅標籤解析開啟時用於清洗展示文本）。 */
export function stripOnlineThinkingTag(rawOutput: string, tag: string): string {
    if (!tag.trim()) return rawOutput;
    return rawOutput
        .replace(new RegExp(`<${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}>[\\s\\S]*?</${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}>`, "gi"), "")
        .trim();
}

/** 剔除預設配置的文本片段（如 <思考結束> 殘留標籤）。字面量刪除，不走正則，避免編譯/回溯開銷。 */
export function stripPresetTexts(text: string, preset: PresetConfig | null | undefined): string {
    const list = preset?.strip_texts;
    if (!list || list.length === 0 || !text) return text;
    let result = text;
    for (const s of list) {
        if (s) result = result.split(s).join("");
    }
    return result;
}

function getPromptFilterTags(prompt: Prompt): string[] | null {
    if (prompt.tags && prompt.tags.length > 0) return prompt.tags;
    const legacy: string[] = [];
    if (prompt.featureTag) legacy.push(prompt.featureTag);
    if (prompt.followUpOnly) legacy.push("followup");
    return legacy.length > 0 ? legacy : null;
}

function isPresetPromptEnabled(prompt: Prompt, promptOrder?: PromptOrderEntry[]): boolean {
    const orderEntry = promptOrder?.find(entry => entry.identifier === prompt.identifier);
    return orderEntry ? orderEntry.enabled : prompt.enabled;
}

function presetIncludesToolsMacro(preset: PresetConfig | null, appId: string, appTags: string[] | undefined): boolean {
    if (!preset) return false;
    const activeTags = appTags ? [...appTags] : [appId];
    return preset.prompts.some(prompt => {
        if (!isPresetPromptEnabled(prompt, preset.prompt_order)) return false;
        if (!/\{\{\s*tools\s*\}\}/.test(prompt.content)) return false;
        if (prompt.marker) return true;
        const promptTags = getPromptFilterTags(prompt);
        return !promptTags || promptTags.every(tag => activeTags.includes(tag));
    });
}

const EMPTY_GENERATE_CONTINUATION_PROMPT = "這是一次使用者未輸入新訊息時點選“生成”的續寫請求。請照當前的對話關係，再傳一句自然簡短的話：可以接著剛剛的話題，也可以說說自己的事、帶出新話題。禁止引用或複述系統訊息、當前時間、工具結果、提示詞內容。不要總結，不要編造使用者剛說了什麼。";

function shouldApplyEmptyGenerateGuard(config: ApiConfig): boolean {
    return config.preventEmptyGenerateRambling === true;
}

function isRealUserHistoryMessage(message: ChatMessage): boolean {
    if (message.role !== "user") return false;
    if (message.isRetracted) return false;
    if (message.mediaType === "tool_result"
        || message.mediaType === "tool_notice"
        || message.mediaType === "memory_write_request") return false;
    return Boolean(
        message.content.trim()
            || message.mediaType
            || message.mediaUrl
            || message.mediaData,
    );
}

/** 他上一則到現在過了幾秒：排程晚到（App 關著）、預覽時，寫的跟歷史裡的時間對得上 */
function secondsSinceOwnLast(history: ChatMessage[], now: number | Date): number {
    const last = [...history].reverse().find(m => m.role === "assistant" && !m.isRetracted && m.mediaType !== "tool_call");
    const at = last ? Date.parse(last.createdAt) : NaN;
    return Number.isFinite(at) ? Math.max(0, Math.round((new Date(now).getTime() - at) / 1000)) : 0;
}

/** history 末尾是工具流程訊息（工具結果/工具通知/記憶寫入請求）→ 當前處於同一次生成的工具迴圈中段。 */
function isToolFlowHistoryMessage(message: ChatMessage): boolean {
    return message.mediaType === "tool_result"
        || (message.mediaType === "tool_notice" && !message.mediaData?.letterEvent)
        || message.mediaType === "memory_write_request";
}

/** history 末尾是拉黑/解除拉黑短期記憶事件 → 允許角色基於該事件作出反應。 */
function isBlacklistEventHistoryMessage(message: ChatMessage): boolean {
    return message.role === "system"
        && (message.mediaData?.blacklistEvent === "block" || message.mediaData?.blacklistEvent === "unblock");
}

/** 日誌分流：工坊（appId === "qa"）經聊天引擎發出的呼叫（答疑 Agent 原生工具迴圈）歸工坊環，
 *  其餘歸底層呼叫日誌環。channel 不能硬編碼——工坊的 Agent 迴圈複用 sendLLMToolStreamRequest，
 *  舊邏輯靠 characterName === "工坊" 分流，改成顯式欄位後必須從 appId 派生，否則工坊記錄漏進主環。 */
function apiLogChannelFor(options?: { appId?: string }): { source: "chat" | "qa"; channel: "chat" | "qa" } {
    return options?.appId === "qa"
        ? { source: "qa", channel: "qa" }
        : { source: "chat", channel: "chat" };
}

export function appendEmptyGenerateGuardMessage(
    messages: LLMMessage[],
    config: ApiConfig,
    history: ChatMessage[],
    appTags?: string[],
): void {
    if (!shouldApplyEmptyGenerateGuard(config)) return;
    // 好友申請只能選申請或放棄，不接「繼續回覆一句」
    if (appTags?.includes("add_friend")) return;

    const hasRealUserHistory = history.some(isRealUserHistoryMessage);
    if (!hasRealUserHistory) return;

    // 判定使用者這次是否真的輸入了新訊息：看原始對話 history 的末尾，而不是組裝後的 messages。
    // 原因：預設裡 role=assistant 的條目（例如「模型輸出格式」放在 chatHistory 標記之後）會以
    // assistant 角色注入到 messages 末尾，舊邏輯「最後一條 assistant 之後沒有 user」就會把
    // 「使用者已輸入」誤判成「未輸入」，錯誤追加續寫提示（EMPTY_GENERATE_CONTINUATION_PROMPT）。
    // history 末尾是真實使用者訊息（含圖片/紅包等媒體輸入）→ 本次是正常回復，不追加續寫提示；
    // 末尾是 assistant / system（如 follow-up 靜默提示）→ 使用者未輸入新訊息，照常追加；
    // 末尾是工具流程訊息（tool_result / tool_notice / memory_write_request）→ 本次請求是
    // 同一次生成在工具迴圈中的延續，續寫提示反而會干擾模型基於工具結果作答（提示詞裡
    // 明確禁止引用工具結果），同樣不追加。
    // 她收回的那則不算：前面還有一句沒回過的，就是正常回覆
    const lastHistoryMessage = [...history].reverse().find(message => !(message.role === "user" && message.isRetracted) && !isReplyFailure(message) && !isTimedNotice(message));
    if (lastHistoryMessage && (isRealUserHistoryMessage(lastHistoryMessage) || isToolFlowHistoryMessage(lastHistoryMessage))) {
        return;
    }
    // 模擬拉黑事件豁免：末尾是拉黑/解除拉黑事件時，角色必須對此作出反應——
    // 續寫壓制提示裡的「禁止引用或複述系統訊息」會把這次知情反應整個壓掉
    if (lastHistoryMessage && isBlacklistEventHistoryMessage(lastHistoryMessage)) {
        return;
    }

    messages.push({ role: "user", content: EMPTY_GENERATE_CONTINUATION_PROMPT });
}

export function publishDebugPromptSnapshot(params: {
    request: ReturnType<typeof buildProviderRequest>;
    config: ApiConfig;
    preset: PresetConfig | null;
    meta?: { characterName?: string; userName?: string };
    options?: DebugPromptRequestOptions;
    requestKind: "completion" | "native-tools" | "native-tools-stream";
    tools?: LlmToolDefinition[];
}): DebugPromptSnapshot {
    const { request, config, preset, meta, options, requestKind, tools } = params;
    const snapshot: DebugPromptSnapshot = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
        requestKind,
        provider: config.provider,
        providerKind: request.providerKind,
        model: config.defaultModel,
        appId: options?.appId ?? "chat",
        appTags: options?.appTags,
        sessionId: options?.debugSessionId,
        characterName: meta?.characterName,
        presetName: preset?.name || "內建預設",
        messages: debugMessagesFromRequest(request),
        tools: tools?.map(tool => ({ name: tool.name, description: tool.description })),
    };
    if (typeof window !== "undefined") setDebugPromptSnapshot(snapshot);
    return snapshot;
}

// Re-export for backward compatibility — canonical source is api-helpers.ts
export { determineBaseUrl } from "./api-helpers";

type PreparedApiMessage = {
    role: string;
    content: string | LLMContentPart[];
    marker?: string;
};

/**
 * 聊天外掛 llm.request 織入：讓外掛在請求發出前改寫 messages / 取樣引數。
 * 四個 sendLLM*Request 入口統一走這裡；無外掛時零開銷直通。
 */
async function applyChatPluginLlmRequest<T extends { role: string }>(
    preset: PresetConfig | null,
    messages: T[],
    purpose: string,
    sessionId?: string,
): Promise<{ messages: T[]; preset: PresetConfig | null }> {
    if (typeof window === "undefined") return { messages, preset };
    const payload = await runChatPluginTransform("llm.request", {
        messages: messages as unknown as LlmRequestPayload["messages"],
        purpose,
        sessionId,
    });
    let nextPreset = preset;
    if (preset && (payload.temperature !== undefined || payload.maxTokens !== undefined)) {
        nextPreset = { ...preset };
        if (payload.temperature !== undefined) nextPreset.temperature = payload.temperature;
        if (payload.maxTokens !== undefined) nextPreset.openai_max_tokens = payload.maxTokens;
    }
    const nextMessages = Array.isArray(payload.messages)
        ? payload.messages as unknown as T[]
        : messages;
    return { messages: nextMessages, preset: nextPreset };
}

/** 聊天外掛 llm.response 織入：模型原始回覆在內建正則處理前交給外掛改寫 */
async function applyChatPluginLlmResponse(text: string, purpose: string, sessionId?: string): Promise<string> {
    if (typeof window === "undefined") return text;
    const payload = await runChatPluginTransform("llm.response", { text, sessionId, purpose });
    return typeof payload.text === "string" ? payload.text : text;
}

export function prepareMessagesForApi(
    provider: string,
    messages: LLMMessage[],
): {
    apiMessages: PreparedApiMessage[];
    extractedSystemPrompt?: string;
} {
    void provider;
    const apiMessages: PreparedApiMessage[] = [];
    for (const message of toLlmRequestMessages(messages)) {
        if (message.role === "tool") {
            apiMessages.push({
                role: "tool",
                content: `[tool_result name="${message.name}" tool_call_id="${message.toolCallId}"]\n${message.content}`,
                marker: message.marker,
            });
            continue;
        }
        if (message.role === "assistant" && message.toolCalls?.length) {
            const toolCallText = message.toolCalls
                .map(call => `[tool_call id="${call.id}" name="${call.name}"] ${JSON.stringify(call.args)}`)
                .join("\n");
            apiMessages.push({
                role: "assistant",
                content: [message.content, toolCallText].filter(Boolean).join("\n"),
                marker: message.marker,
            });
            continue;
        }
        apiMessages.push({
            role: message.role,
            content: message.content,
            marker: message.marker,
        });
    }
    return { apiMessages };
}

export function previewMessagesForApi(
    config: ApiConfig,
    preset: PresetConfig | null,
    messages: LLMMessage[],
): LLMMessage[] {
    return buildProviderDebugMessages(config, preset, messages).map(message => ({
        role: message.role as LLMMessage["role"],
        content: message.content,
        _debugMeta: { marker: message.marker },
    }));
}

export type ChatCompletionStreamResult = {
    content: string;
    rawResponse: string;
    providerKind: LlmProviderKind;
    /** 收到一半斷線，content 只有前面那段（呼叫方給了 keepPartial 才會有） */
    interrupted?: boolean;
};

/** 斷線只收到一部分時，放在那段回覆前面的說明 */
export const PARTIAL_REPLY_NOTICE = "⚠️ 收到一半斷線了，下面只有前面那段；想要完整的可以長按重試（會再算一次）";

export type ChatCompletionStreamCallbacks = {
    onDelta?: (text: string) => void | Promise<void>;
    onReasoningDelta?: (text: string) => void | Promise<void>;
    onToolCallStart?: (info: { id: string; name: string; index: number }) => void | Promise<void>;
};

function attachExternalAbort(internal: AbortController, external?: AbortSignal): () => void {
    if (!external) return () => {};
    if (external.aborted) {
        internal.abort();
        return () => {};
    }
    const handler = () => internal.abort();
    external.addEventListener("abort", handler);
    return () => external.removeEventListener("abort", handler);
}

function parseSseEvents(buffer: string): { events: string[]; rest: string } {
    const normalized = buffer.replace(/\r\n/g, "\n");
    const parts = normalized.split("\n\n");
    return {
        events: parts.slice(0, -1),
        rest: parts[parts.length - 1] || "",
    };
}

function createStreamingTimestampStripper() {
    const tailLength = 64;
    let pending = "";
    return {
        push(text: string): string {
            pending += text;
            // 只扣住還沒收完、看起來像時間戳的那個括號；其他字馬上交出去，中途關掉才不會少一截
            const open = Math.max(pending.lastIndexOf("("), pending.lastIndexOf("（"));
            const holding = open >= 0 && pending.length - open <= tailLength && /^[（(](?:\d[^)）]*|s(?:y[^)）]*)?)?$/i.test(pending.slice(open));
            const emitEnd = holding ? open : pending.length;
            if (emitEnd <= 0) return "";
            const emit = pending.slice(0, emitEnd);
            pending = pending.slice(emitEnd);
            return stripHallucinatedTimestamps(emit);
        },
        flush(): string {
            const emit = stripHallucinatedTimestamps(pending);
            pending = "";
            return emit;
        },
    };
}

function emptyResponseDetails(data: unknown): {
    finishReason?: string;
    blockReason?: string;
    safetyRatings?: unknown;
    message: string;
} {
    const d = data && typeof data === "object" ? data as Record<string, unknown> : {};
    const finishReason = extractFinishReason(d);
    const candidates = Array.isArray(d.candidates) ? d.candidates : [];
    const firstCandidate = candidates[0] && typeof candidates[0] === "object" ? candidates[0] as Record<string, unknown> : {};
    const promptFeedback = d.promptFeedback && typeof d.promptFeedback === "object" ? d.promptFeedback as Record<string, unknown> : {};
    const blockReason = typeof promptFeedback.blockReason === "string" ? promptFeedback.blockReason : undefined;
    const safetyRatings = firstCandidate.safetyRatings;
    const geminiBlock = isGeminiSafetyReason(finishReason) ? finishReason : isGeminiSafetyReason(blockReason) ? blockReason : undefined;
    const message = `${geminiBlock ? `${geminiBlockedMessage(String(geminiBlock))} ` : ""}LLM returned empty content${finishReason ? ` (finishReason: ${finishReason})` : ""}${blockReason ? ` (blockReason: ${blockReason})` : ""}.`;
    return { finishReason, blockReason, safetyRatings, message };
}

/** 要求串流卻回一整份 JSON 時，照一般回應解析；不是 JSON 就回 null。 */
function parseWholeJsonResponse(providerKind: LlmProviderKind, body: string): ReturnType<typeof parseProviderResponse> | null {
    const text = body.trim();
    if (!text.startsWith("{") && !text.startsWith("[")) return null;
    try {
        return parseProviderResponse(providerKind, JSON.parse(text));
    } catch {
        return null;
    }
}

/** 串流中途回報出錯：已經說完的照常用，還沒說完的當成斷線（留文字、不做動作、不重送） */
function midStreamError(chunk: unknown, finished: boolean, written: boolean): Error | undefined {
    const reason = finished ? null : streamErrorOf(chunk);
    return reason === null ? undefined : written ? new ChatEngineError(new LlmStreamBrokenError().message) : new ChatEngineError(`API Stream Error ${withoutSecrets(reason)}`);
}

async function readSseStream(
    response: Response,
    providerKind: ChatCompletionStreamResult["providerKind"],
    callbacks?: ChatCompletionStreamCallbacks,
    stripTimestamps = true,
    canKeepPartial: () => boolean = () => false,
): Promise<{ content: string; rawResponse: string; meta: ResponseMeta; finishReason?: string; interrupted?: boolean; /** 有沒有收到任何收尾記號 */ ended: boolean }> {
    if (!response.body) throw new ChatEngineError("流式響應沒有 body。");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let content = "";
    let rawResponse = "";
    // 時間戳剝離器會一直扣住流尾巴的 64 個字元等括號閉合，流結束才吐出來。
    // 要求"所見即模型所寫"的呼叫方（獨家特調）把它整個關掉：增量來一個字出一個字，
    // 否則模型在末尾寫機括標記行（〔記〕這類）時，整行都壓在扣留窗裡，看起來像卡死。
    const contentStripper = stripTimestamps
        ? createStreamingTimestampStripper()
        : { push: (text: string) => text, flush: () => "" };

    // 容錯解析：中轉把長 JSON 行切開時做碎片重組，不再靜默丟增量（見 sse-json.ts）
    const sseParser = createSseJsonParser();
    const metaCollector = createStreamMetaCollector();
    // 收到一半斷線：已經收到的字要留著（這次已經扣了），不整段丟掉
    let interruptedError: unknown;
    const handleParsed = async (parsed: unknown) => {
        if (interruptedError !== undefined) return;
        interruptedError = midStreamError(parsed, Boolean(metaCollector.finishReason()), Boolean(content.trim()));
        if (interruptedError !== undefined) return;
        metaCollector.push(parsed);
        const parts = parseProviderStreamDelta(providerKind, parsed);
        if (parts.reasoning) {
            await callbacks?.onReasoningDelta?.(parts.reasoning);
        }
        if (parts.content) {
            const cleanDelta = contentStripper.push(parts.content);
            if (cleanDelta) {
                content += cleanDelta;
                await callbacks?.onDelta?.(cleanDelta);
            }
        }
    };
    let done = false;
    const handleEvent = async (eventText: string) => {
        if (/^data:\s*\[DONE\]/m.test(eventText) || /^event:\s*message_stop/m.test(eventText)) done = true;
        // 原始流只為除錯快照保留頭部：長輸出整條累積會把低記憶體裝置的 WebView 頂爆
        if (rawResponse.length < 65_536) rawResponse += `${eventText}\n`;
        for (const parsed of sseParser.pushEvent(eventText)) {
            await handleParsed(parsed);
        }
    };

    // 有的中轉站不理會 stream，直接回一整份 JSON：讀得懂就用，不必為此再送一次
    let plainBody = "";
    let sawData = false;
    while (true) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
            chunk = await reader.read();
        } catch (error) {
            if (!canKeepPartial()) throw error;
            interruptedError = error;
            break;
        }
        if (chunk.done) break;
        const decoded = decoder.decode(chunk.value, { stream: true });
        if (!sawData) {
            plainBody += decoded;
            sawData = /^data:/m.test(plainBody);
        }
        buffer += decoded;
        const parsed = parseSseEvents(buffer);
        buffer = parsed.rest;
        for (const eventText of parsed.events) {
            await handleEvent(eventText);
        }
        if (interruptedError !== undefined) { void reader.cancel().catch(() => undefined); break; }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
        await handleEvent(buffer);
    }
    for (const parsed of sseParser.flush()) {
        await handleParsed(parsed);
    }
    const finalContent = contentStripper.flush();
    if (finalContent) {
        content += finalContent;
        await callbacks?.onDelta?.(finalContent);
    }
    if (interruptedError !== undefined && (!content.trim() || !canKeepPartial())) throw interruptedError;
    if (!content && !sawData) {
        const whole = parseWholeJsonResponse(providerKind, plainBody);
        if (whole?.content) {
            if (whole.reasoning) await callbacks?.onReasoningDelta?.(whole.reasoning);
            content = whole.content;
            await callbacks?.onDelta?.(content);
        }
    }
    return { content, rawResponse, meta: metaCollector.result(), finishReason: metaCollector.finishReason(), ended: done || !sawData || Boolean(metaCollector.finishReason()), ...(interruptedError !== undefined ? { interrupted: true } : {}) };
}

export async function sendLLMStreamRequest(
    config: ApiConfig,
    preset: PresetConfig | null,
    messages: LLMMessage[],
    regexes: RegexConfig[],
    meta?: { characterName?: string; userName?: string },
    options?: {
        skipOutputRegex?: boolean;
        /** 不剝幻覺時間戳：流式增量原樣直出（不扣尾巴），落庫文本與流出的一字不差 */
        skipTimestampStrip?: boolean;
        /** 收到一半斷線時回傳已收到的字（result.interrupted），不丟錯 */
        keepPartial?: boolean;
        /** 模型這次的結束原因；有給的話由呼叫方自己說明，不跳共用提示 */
        onFinishReason?: (reason: string | undefined) => void;
        includeReasoning?: boolean;
        appId?: string;
        appTags?: string[];
        followUpCount?: number;
        debugSessionId?: string;
        signal?: AbortSignal;
    },
    callbacks?: ChatCompletionStreamCallbacks,
): Promise<ChatCompletionStreamResult> {
    const pluginPurpose = options?.appId ?? "chat";
    const blocked = savingBlocked();
    if (blocked) throw new ChatEngineError(blocked);
    const afterPlugins = await applyChatPluginLlmRequest(preset, messages, pluginPurpose, options?.debugSessionId);
    const effectivePreset = afterPlugins.preset;
    const originalOnDelta = callbacks?.onDelta;
    const pluginCallbacks: ChatCompletionStreamCallbacks | undefined = callbacks ? {
        ...callbacks,
        onDelta: (text: string) => {
            emitChatPluginEvent("llm.streamChunk", { chunk: text, sessionId: options?.debugSessionId, purpose: pluginPurpose });
            return originalOnDelta?.(text);
        },
    } : undefined;
    const requestMessages = toLlmRequestMessages(afterPlugins.messages);
    const request = buildProviderRequest(config, effectivePreset, requestMessages, { stream: true });
    publishDebugPromptSnapshot({ request, config, preset: effectivePreset, meta, options, requestKind: "completion" });
    const llmAbort = new AbortController();
    const llmTimeout = setTimeout(() => llmAbort.abort(), 500_000);
    const detachExternalAbort = attachExternalAbort(llmAbort, options?.signal);
    const promptChars = countPromptChars(request.messagesForLog);
    let usageLogged = false;

    try {
        const response = await fetchLlmPayload(request, { signal: llmAbort.signal });
        if (!response.ok) {
            const errorText = await response.text();
            // 呼叫方接著改用一般請求時，那一次不要再開串流
            noteStreamRejected(streamKey(request.url, config.defaultModel), response.status, errorText);
            throw new ChatEngineError(`API Stream Error ${response.status}: ${withoutSecrets(errorText, config.apiKey)}`);
        }
        // 流式路徑收集思維鏈原文：readSseStream 只通過 onReasoningDelta 回撥透傳，
        // 不額外包一層的話日誌裡就只有清洗後的回覆正文，思維鏈被吞。
        // 注意：必須無條件建立回撥物件（不能 callbacks 為空就不傳），否則思維鏈收集不到。
        let streamedReasoning = "";
        const streamLogCallbacks: ChatCompletionStreamCallbacks = {
            ...(pluginCallbacks ?? callbacks),
            onReasoningDelta: async (text: string) => {
                streamedReasoning += text;
                await (pluginCallbacks ?? callbacks)?.onReasoningDelta?.(text);
            },
        };
        const { content: streamedContent, rawResponse, meta: streamMeta, finishReason, interrupted, ended } = await readSseStream(
            response, request.providerKind, streamLogCallbacks, !options?.skipTimestampStrip,
            () => options?.keepPartial === true && !options.signal?.aborted,
        );
        if (!streamedContent.trim()) {
            throw new ChatEngineError("流式響應沒有解析到文本增量。");
        }
        let rawOutput = options?.skipTimestampStrip ? streamedContent.trim() : stripHallucinatedTimestamps(streamedContent.trim());
        if (asksForPace(requestMessages)) rawOutput = takePaceMarks(rawOutput, options?.debugSessionId, true);
        rawOutput = takeToneMarks(rawOutput, options, asksForTone(requestMessages));
        if (asksForFeeling(requestMessages)) rawOutput = takeFeelingMark(rawOutput, options?.debugSessionId, true);
        rawOutput = await applyChatPluginLlmResponse(rawOutput, pluginPurpose, options?.debugSessionId);

        // Store API log entry — mirror sendLLMRequest so streaming calls also show up
        // in the "底層呼叫大模型日誌" panel. reasoning 單獨存思維鏈原文，供「檢視原始」直接展示。
        const sanitizedMessages = request.messagesForLog.map(m => ({
            ...m,
            content: typeof m.content === "string" ? m.content : "[vision: 含圖片的多模態訊息]",
        }));
        pushApiLog({
            characterName: meta?.characterName,
            ...apiLogChannelFor(options),
            model: config.defaultModel,
            messages: sanitizedMessages,
            rawResponse: rawOutput,
            reasoning: streamedReasoning.trim() || undefined,
        });
        usageLogged = true;
        recordUsageSuccess({ characterName: meta?.characterName, configuredModel: config.defaultModel, meta: streamMeta, promptChars, sessionId: options?.debugSessionId });
        if (options?.onFinishReason) options.onFinishReason(finishReason);
        else noticeLlmCut(finishReason, options?.appId);
        // 沒說為什麼結束就關了：內容留著，提醒可能沒收完；不自動補
        if (!interrupted) noteStreamEnd(streamKey(request.url, config.defaultModel), ended);

        if (!options?.skipOutputRegex) {
            const macroEngine = new MacroEngine(meta?.characterName ?? "", meta?.userName ?? "使用者");
            const activeTags = getActiveAppTags(options?.appId ?? "chat", {
                appTags: options?.appTags,
                followUpCount: options?.followUpCount,
            });
            rawOutput = applyWithProtectedAvatarDecisionMarkers(
                rawOutput,
                protectedText => applyOutputRegex(protectedText, regexes, { macroEngine, activeTags }),
            );
        }
        return { content: rawOutput, rawResponse, providerKind: request.providerKind, ...(interrupted ? { interrupted } : {}) };
    } catch (error: unknown) {
        if (!usageLogged && !options?.signal?.aborted) recordUsageFailure({ characterName: meta?.characterName, configuredModel: config.defaultModel, promptChars, error });
        if (error instanceof DOMException && (error as DOMException).name === "AbortError") {
            if (options?.signal?.aborted) throw error;
            throw new ChatEngineError("AI 流式回覆超時（500秒），請重試。");
        }
        if (error instanceof ChatEngineError) throw error;
        const detail = error instanceof Error ? error.message : String(error);
        throw new ChatEngineError(`Stream Network Error connecting to AI Provider: ${detail}`);
    } finally {
        clearTimeout(llmTimeout);
        detachExternalAbort();
    }
}

/**
 * Shared LLM HTTP request: provider normalization → consecutive same-role merge → API call → log → output regex.
 * Used by both generateChatCompletion (1:1 chat) and generateGroupChatCompletion (group chat).
 */
export async function sendLLMRequest(
    config: ApiConfig,
    preset: PresetConfig | null,
    messages: LLMMessage[],
    regexes: RegexConfig[],
    meta?: { characterName?: string; userName?: string },
    options?: {
        skipOutputRegex?: boolean;
        includeReasoning?: boolean;
        /** 供呼叫方捕獲模型思維鏈（reasoning）內容，不影響返回文本 */
        onReasoning?: (text: string) => void;
        /** 模型這次的結束原因（stop／length／SAFETY…），讓呼叫方判斷是不是寫到一半停了 */
        onFinishReason?: (reason: string | undefined) => void;
        appId?: string;
        appTags?: string[];
        followUpCount?: number;
        debugSessionId?: string;
        signal?: AbortSignal;
        /** 準備好、真的要送出去的那一刻叫一次；在這之前取消就完全不會送 */
        onSend?: () => void;
    },
): Promise<string> {
    const pluginPurpose = options?.appId ?? "chat";
    const blocked = savingBlocked();
    if (blocked) throw new ChatEngineError(blocked);
    const afterPlugins = await applyChatPluginLlmRequest(preset, messages, pluginPurpose, options?.debugSessionId);
    if (options?.onSend && options.signal?.aborted) throw new ChatEngineError("已取消，沒有送出。");
    const effectivePreset = afterPlugins.preset;
    const requestMessages = toLlmRequestMessages(afterPlugins.messages);
    // 邊收邊等：iPhone 太久收不到資料會切斷（見 llm-stream-collect.ts）。回傳的內容、時機跟以前一樣
    let request = buildProviderRequest(config, effectivePreset, requestMessages);
    const transportKey = streamKey(request.url, config.defaultModel);
    const stream = canStream(transportKey);
    if (stream) request = buildProviderRequest(config, effectivePreset, requestMessages, { stream: true });
    publishDebugPromptSnapshot({ request, config, preset: effectivePreset, meta, options, requestKind: "completion" });
    const requestBodyJson = JSON.stringify(request.body);
    const requestBodySize = requestBodyJson.length;
    const requestTokenEstimate = Math.ceil(requestBodySize / 3);
    const messageSizes = request.messagesForLog.map((message) => (
        typeof message.content === "string" ? message.content.length : JSON.stringify(message.content).length
    ));
    const largestMessage = messageSizes.reduce(
        (largest, size, index) => (size > largest.size ? { index, size, role: request.messagesForLog[index]?.role ?? "" } : largest),
        { index: -1, size: 0, role: "" },
    );
    const requestDebugInfo = {
        provider: config.provider,
        model: config.defaultModel,
        appId: options?.appId ?? "chat",
        messageCount: request.messagesForLog.length,
        bodySize: requestBodySize,
        bodyTokenEstimate: requestTokenEstimate,
        largestMessageIndex: largestMessage.index,
        largestMessageRole: largestMessage.role,
        largestMessageSize: largestMessage.size,
    };

    console.log("[ChatEngine] Message roles:", request.messagesForLog.map((m, i) => `${i}:${m.role}`).join(" → "));
    console.log("[ChatEngine] Request:", requestDebugInfo);

    const llmAbort = new AbortController();
    const llmTimeout = setTimeout(() => llmAbort.abort(), 500_000);
    const detachExternalAbort = attachExternalAbort(llmAbort, options?.signal);
    const promptChars = countPromptChars(request.messagesForLog);
    let usageLogged = false;

    try {
        options?.onSend?.();
        const response = await fetchLlmPayload(request, { signal: llmAbort.signal });

        if (!response.ok) {
            const errorText = await response.text();
            if (stream) noteStreamRejected(transportKey, response.status, errorText);
            else notePlainResult(transportKey, false);
            throw new ChatEngineError(`API Error ${response.status}: ${withoutSecrets(errorText, config.apiKey)}`);
        }

        const data = stream ? await readLlmJson(response, request.providerKind, transportKey, llmAbort.signal) : await response.json();
        if (!stream) notePlainResult(transportKey, true);
        const parsed = parseProviderResponse(request.providerKind, data);
        let rawOutput = parsed.content || "";
        // 他標的快慢：進外掛、正則、日誌之前就拿掉
        if (asksForPace(requestMessages)) {
            rawOutput = takePaceMarks(rawOutput, options?.debugSessionId, true);
            if (parsed.reasoning) parsed.reasoning = stripPaceMarks(parsed.reasoning, true);
        }
        rawOutput = takeToneMarks(rawOutput, options, asksForTone(requestMessages));
        if (parsed.reasoning && asksForTone(requestMessages)) parsed.reasoning = readToneMarks(parsed.reasoning, { asked: true }).text;
        if (asksForFeeling(requestMessages)) {
            rawOutput = takeFeelingMark(rawOutput, options?.debugSessionId, true);
            if (parsed.reasoning) parsed.reasoning = stripFeelingMark(parsed.reasoning, true);
        }
        try { options?.onFinishReason?.(extractFinishReason(data)); } catch { /* 回撥出錯不影響主流程 */ }

        if (parsed.reasoning) {
            try { options?.onReasoning?.(parsed.reasoning); } catch { /* 捕獲回撥異常，不影響主流程 */ }
        }

        // Prepend reasoning content as <think> block (only when caller requests it, e.g. story mode)
        if (options?.includeReasoning) {
            const reasoning = parsed.reasoning || "";
            if (reasoning) {
                rawOutput = `<think>\n${reasoning}\n</think>\n\n${rawOutput}`;
            }
        }

        rawOutput = await applyChatPluginLlmResponse(rawOutput, pluginPurpose, options?.debugSessionId);

        if (!rawOutput && parsed.toolCalls.length === 0) {
            const emptyDetails = emptyResponseDetails(parsed.raw);
            console.warn("[ChatEngine] Empty response from API!", {
                provider: config.provider,
                model: config.defaultModel,
                finishReason: emptyDetails.finishReason,
                blockReason: emptyDetails.blockReason,
                safetyRatings: emptyDetails.safetyRatings,
                fullData: JSON.stringify(data).slice(0, 1000),
            });
            throw new ChatEngineError(emptyDetails.message);
        }

        // Store API log entry (strip base64 image data to avoid bloating localStorage)
        const sanitizedMessages = request.messagesForLog.map(m => ({
            ...m,
            content: typeof m.content === "string" ? m.content : "[vision: 含圖片的多模態訊息]",
        }));
        pushApiLog({
            characterName: meta?.characterName,
            ...apiLogChannelFor(options),
            model: config.defaultModel,
            messages: sanitizedMessages,
            rawResponse: rawOutput,
            usage: parsed.usage,
            // 思維鏈只經 onReasoning 回撥透傳，之前沒進日誌；這裡單獨存一份原文
            reasoning: parsed.reasoning || undefined,
        });
        usageLogged = true;
        recordUsageSuccess({ characterName: meta?.characterName, configuredModel: config.defaultModel, meta: metaFromResponse(data), promptChars, sessionId: options?.debugSessionId });
        if (!options?.onFinishReason) noticeLlmCut(extractFinishReason(data), options?.appId);

        if (options?.skipOutputRegex) {
            return rawOutput;
        }
        // Apply Output Regex Filters
        const macroEngine = new MacroEngine(meta?.characterName ?? "", meta?.userName ?? "使用者");
        const activeTags = getActiveAppTags(options?.appId ?? "chat", {
            appTags: options?.appTags,
            followUpCount: options?.followUpCount,
        });
        return applyWithProtectedAvatarDecisionMarkers(
            rawOutput,
            protectedText => applyOutputRegex(protectedText, regexes, { macroEngine, activeTags }),
        );
    } catch (error: unknown) {
        if (!usageLogged && !options?.signal?.aborted) recordUsageFailure({ characterName: meta?.characterName, configuredModel: config.defaultModel, promptChars, error });
        if (error instanceof DOMException && (error as DOMException).name === "AbortError") {
            if (options?.signal?.aborted) throw error;
            throw new ChatEngineError("AI 回覆超時（500秒），請重試。");
        }
        if (error instanceof LlmStreamBrokenError) throw new ChatEngineError(error.message);
        if (error instanceof ChatEngineError) throw error;
        const detail = error instanceof Error ? error.message : String(error);
        throw new ChatEngineError(
            `Network Error connecting to AI Provider: ${detail}\n請求診斷：provider=${requestDebugInfo.provider}, model=${requestDebugInfo.model}, app=${requestDebugInfo.appId}, messages=${requestDebugInfo.messageCount}, bodySize=${requestDebugInfo.bodySize}, estimatedTokens=${requestDebugInfo.bodyTokenEstimate}, largestMessage=${requestDebugInfo.largestMessageSize}, largestRole=${requestDebugInfo.largestMessageRole}, largestIndex=${requestDebugInfo.largestMessageIndex}`,
        );
    } finally {
        clearTimeout(llmTimeout);
        detachExternalAbort();
    }
}

export type LLMToolRequestResult = {
    content: string;
    reasoning?: string;
    openRouterReasoningDetails?: unknown[];
    toolCalls: LlmToolCall[];
    /** 引數 JSON 被截斷（輸出上限/連線中斷）而丟棄的呼叫名——呼叫方據此提示重試/分段 */
    truncatedToolCalls?: string[];
    rawResponse: string;
    providerKind: LlmProviderKind;
    /** 收到一半斷線，只有前面那段文字（呼叫方給了 keepPartial 才會有） */
    interrupted?: boolean;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
};

type StreamToolCallDraft = {
    id?: string;
    name?: string;
    argsText: string;
    args?: Record<string, unknown>;
    thoughtSignature?: string;
};

/** 有的服務商每一段都從 0 編號，一段就是一個完整的動作：前面已經有一個了，就排到後面，不能蓋掉 */
function ownToolSlot(drafts: Map<number, StreamToolCallDraft>, delta: LlmToolCallDelta): LlmToolCallDelta {
    if (!delta.name || !delta.args || !drafts.get(delta.index)?.name) return delta;
    return { ...delta, index: Math.max(...drafts.keys()) + 1 };
}

function mergeToolCallDelta(drafts: Map<number, StreamToolCallDraft>, delta: LlmToolCallDelta): void {
    const current = drafts.get(delta.index) || { argsText: "" };
    drafts.set(delta.index, {
        id: delta.id ?? current.id,
        name: delta.name ?? current.name,
        argsText: current.argsText + (delta.argsText ?? ""),
        args: delta.args ?? (delta.argsText ? undefined : current.args),
        thoughtSignature: delta.thoughtSignature ?? current.thoughtSignature,
    });
}

function finalizeStreamToolCalls(drafts: Map<number, StreamToolCallDraft>): { calls: LlmToolCall[]; truncatedNames: string[] } {
    const calls: LlmToolCall[] = [];
    const truncatedNames: string[] = [];
    for (const [index, draft] of [...drafts.entries()].sort(([a], [b]) => a - b)) {
        if (!draft.name) continue;
        let args: unknown = draft.args;
        if (args == null) {
            try {
                args = JSON.parse(draft.argsText || "{}") as unknown;
            } catch {
                // 引數 JSON 殘缺：模型被輸出上限/連線中斷掐斷在呼叫中途。
                // 不再拋錯殺掉整輪（症狀：Unterminated string）——丟棄該呼叫並記錄，交呼叫方提示重試/分段
                truncatedNames.push(draft.name);
                continue;
            }
        }
        if (!args || typeof args !== "object" || Array.isArray(args)) {
            truncatedNames.push(draft.name);
            continue;
        }
        const call: LlmToolCall = {
            id: draft.id || `tool_${Date.now()}_${index}`,
            name: draft.name,
            args: args as Record<string, unknown>,
        };
        if (draft.thoughtSignature) call.thoughtSignature = draft.thoughtSignature;
        calls.push(call);
    }
    return { calls, truncatedNames };
}

export async function sendLLMToolStreamRequest(
    config: ApiConfig,
    preset: PresetConfig | null,
    messages: LlmRequestMessage[],
    tools: LlmToolDefinition[],
    regexes: RegexConfig[],
    meta?: { characterName?: string; userName?: string },
    options?: {
        appId?: string;
        appTags?: string[];
        followUpCount?: number;
        debugSessionId?: string;
        signal?: AbortSignal;
        /** 單次最大輸出 token：按呼叫覆蓋預設值（工坊輸出護欄用） */
        maxTokens?: number;
        /** 收到一半斷線時回傳已收到的字（result.interrupted，不帶動作），不丟錯 */
        keepPartial?: boolean;
    },
    callbacks?: ChatCompletionStreamCallbacks,
): Promise<LLMToolRequestResult> {
    const pluginPurpose = options?.appId ?? "chat";
    const blocked = savingBlocked();
    if (blocked) throw new ChatEngineError(blocked);
    const afterPlugins = await applyChatPluginLlmRequest(preset, messages, pluginPurpose, options?.debugSessionId);
    const effectivePreset = afterPlugins.preset;
    const request = buildProviderRequest(config, effectivePreset, afterPlugins.messages, { tools, stream: true, maxTokens: options?.maxTokens });
    publishDebugPromptSnapshot({ request, config, preset: effectivePreset, meta, options, requestKind: "native-tools-stream", tools });
    const llmAbort = new AbortController();
    const llmTimeout = setTimeout(() => llmAbort.abort(), 500_000);
    const detachExternalAbort = attachExternalAbort(llmAbort, options?.signal);
    let rawResponse = "";
    let content = "";
    let reasoning = "";
    const contentStripper = createStreamingTimestampStripper();
    const toolDrafts = new Map<number, StreamToolCallDraft>();
    const firedToolCallStarts = new Set<number>();
    const toolStreamMeta = createStreamMetaCollector();
    const promptChars = countPromptChars(request.messagesForLog);
    let usageLogged = false;

    try {
        const response = await fetchLlmPayload(request, { signal: llmAbort.signal });

        if (!response.ok) {
            const errorText = await response.text();
            throw new ChatEngineError(`API Tool Stream Error ${response.status}: ${withoutSecrets(errorText, config.apiKey)}`);
        }
        if (!response.body) throw new ChatEngineError("原生動作流式響應沒有 body。");

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        // 容錯解析：中轉把超長工具引數 JSON 行切開時做碎片重組，
        // 不再因單行 JSON Parse error 殺掉整條流（寫 APP 大引數時高發）
        const sseParser = createSseJsonParser();
        let interruptedError: unknown;
        const handleParsedDelta = async (data: unknown) => {
            if (interruptedError !== undefined) return;
            interruptedError = midStreamError(data, Boolean(toolStreamMeta.finishReason()), Boolean(content.trim()));
            if (interruptedError !== undefined) return;
            toolStreamMeta.push(data);
            {
                    const delta = parseProviderStreamDelta(request.providerKind, data);
                    if (delta.reasoning) {
                        reasoning += delta.reasoning;
                        await callbacks?.onReasoningDelta?.(delta.reasoning);
                    }
                    if (delta.content) {
                        const cleanDelta = contentStripper.push(delta.content);
                        if (cleanDelta) {
                            content += cleanDelta;
                            emitChatPluginEvent("llm.streamChunk", { chunk: cleanDelta, sessionId: options?.debugSessionId, purpose: pluginPurpose });
                            await callbacks?.onDelta?.(cleanDelta);
                        }
                    }
                    for (const piece of delta.toolCallDeltas || []) {
                        const toolDelta = ownToolSlot(toolDrafts, piece);
                        mergeToolCallDelta(toolDrafts, toolDelta);
                        if (!firedToolCallStarts.has(toolDelta.index)) {
                            const draft = toolDrafts.get(toolDelta.index);
                            if (draft?.name) {
                                firedToolCallStarts.add(toolDelta.index);
                                if (!draft.id) {
                                    draft.id = `tool_${Date.now()}_${toolDelta.index}`;
                                    toolDrafts.set(toolDelta.index, draft);
                                }
                                await callbacks?.onToolCallStart?.({
                                    id: draft.id,
                                    name: draft.name,
                                    index: toolDelta.index,
                                });
                            }
                        }
                    }
            }
        };
        let plainBody = "";
        let sawData = false;
        let sawEnd = false;
        const isEnd = (event: string) => /^data:\s*\[DONE\]/m.test(event) || /^event:\s*message_stop/m.test(event);
        while (true) {
            let chunk: ReadableStreamReadResult<Uint8Array>;
            try {
                chunk = await reader.read();
            } catch (error) {
                if (!options?.keepPartial || options.signal?.aborted) throw error;
                interruptedError = error;
                break;
            }
            if (chunk.done) break;
            const decoded = decoder.decode(chunk.value, { stream: true });
            if (!sawData) {
                plainBody += decoded;
                sawData = /^data:/m.test(plainBody);
            }
            buffer += decoded;
            const parsed = parseSseEvents(buffer);
            buffer = parsed.rest;
            for (const event of parsed.events) {
                sawEnd ||= isEnd(event);
                if (rawResponse.length < 65_536) rawResponse += `${event}\n`;
                for (const data of sseParser.pushEvent(event)) {
                    await handleParsedDelta(data);
                }
            }
            if (interruptedError !== undefined) { void reader.cancel().catch(() => undefined); break; }
        }

        sawEnd ||= isEnd(buffer);
        if (buffer.trim()) {
            if (rawResponse.length < 65_536) rawResponse += buffer.trim();
            for (const data of sseParser.pushEvent(buffer)) {
                await handleParsedDelta(data);
            }
        }
        for (const data of sseParser.flush()) {
            await handleParsedDelta(data);
        }
        const finalContent = contentStripper.flush();
        if (finalContent) {
            content += finalContent;
            await callbacks?.onDelta?.(finalContent);
        }
        if (interruptedError !== undefined && (!content.trim() || !options?.keepPartial || options.signal?.aborted)) throw interruptedError;
        // 要求串流卻回一整份 JSON：讀得懂就用，不必再送一次
        const whole = !content && toolDrafts.size === 0 && !sawData ? parseWholeJsonResponse(request.providerKind, plainBody) : null;
        if (whole?.reasoning) {
            reasoning = whole.reasoning;
            await callbacks?.onReasoningDelta?.(whole.reasoning);
        }
        if (whole?.content) {
            content = whole.content;
            await callbacks?.onDelta?.(content);
        }
        if (asksForPace(messages)) content = takePaceMarks(content, options?.debugSessionId, true);
        content = takeToneMarks(content, options, asksForTone(messages));
        if (asksForFeeling(messages)) content = takeFeelingMark(content, options?.debugSessionId, true);
        content = await applyChatPluginLlmResponse(content, pluginPurpose, options?.debugSessionId);

        // 跟整份收完的那條路一樣套輸出規則
        if (content) {
            const macroEngine = new MacroEngine(meta?.characterName ?? "", meta?.userName ?? "使用者");
            const activeTags = getActiveAppTags(options?.appId ?? "chat", { appTags: options?.appTags, followUpCount: options?.followUpCount });
            content = applyWithProtectedAvatarDecisionMarkers(content, text => applyOutputRegex(text, regexes, { macroEngine, activeTags }));
        }

        const sanitizedMessages = request.messagesForLog.map(m => ({
            ...m,
            content: typeof m.content === "string" ? m.content : "[vision: 含圖片的多模態訊息]",
        }));
        const finalized = finalizeStreamToolCalls(toolDrafts);
        // 斷線時手上的動作可能不完整，而且做完動作還要再送一次：不執行，只留文字
        const toolCalls = interruptedError !== undefined ? [] : whole?.toolCalls.length ? whole.toolCalls : finalized.calls;
        const truncatedNames = interruptedError !== undefined ? [] : finalized.truncatedNames;
        const logEntryRaw = JSON.stringify({ content, reasoning, toolCalls, raw: rawResponse });
        pushApiLog({
            characterName: meta?.characterName,
            ...apiLogChannelFor(options),
            model: config.defaultModel,
            messages: sanitizedMessages,
            rawResponse: logEntryRaw,
            reasoning: reasoning || undefined,
        });

        if (!content && toolCalls.length === 0 && truncatedNames.length === 0) {
            throw new ChatEngineError("原生動作流式響應沒有解析到文本或動作。");
        }
        usageLogged = true;
        recordUsageSuccess({ characterName: meta?.characterName, configuredModel: config.defaultModel, meta: toolStreamMeta.result(), promptChars, sessionId: options?.debugSessionId, tool: true });
        noticeLlmCut(toolStreamMeta.finishReason(), options?.appId);
        if (interruptedError === undefined && sawData) noteStreamEnd(streamKey(request.url, config.defaultModel), sawEnd || Boolean(toolStreamMeta.finishReason()));

        return {
            content,
            reasoning,
            openRouterReasoningDetails: undefined,
            toolCalls,
            truncatedToolCalls: truncatedNames.length ? truncatedNames : undefined,
            rawResponse: logEntryRaw,
            providerKind: request.providerKind,
            ...(interruptedError !== undefined ? { interrupted: true } : {}),
        };
    } catch (error: unknown) {
        if (!usageLogged && !options?.signal?.aborted) recordUsageFailure({ characterName: meta?.characterName, configuredModel: config.defaultModel, promptChars, error });
        if (error instanceof DOMException && error.name === "AbortError") {
            if (options?.signal?.aborted) throw error;
            throw new ChatEngineError("AI 原生動作流式回覆超時（500秒），請重試。");
        }
        if (error instanceof ChatEngineError) throw error;
        const detail = error instanceof Error ? error.message : String(error);
        throw new ChatEngineError(`Tool Stream Network Error connecting to AI Provider: ${detail}`);
    } finally {
        clearTimeout(llmTimeout);
        detachExternalAbort();
    }
}

export async function sendLLMToolRequest(
    config: ApiConfig,
    preset: PresetConfig | null,
    messages: LlmRequestMessage[],
    tools: LlmToolDefinition[],
    regexes: RegexConfig[],
    meta?: { characterName?: string; userName?: string },
    options?: {
        skipOutputRegex?: boolean;
        includeReasoning?: boolean;
        appId?: string;
        appTags?: string[];
        followUpCount?: number;
        debugSessionId?: string;
        signal?: AbortSignal;
    },
): Promise<LLMToolRequestResult> {
    const pluginPurpose = options?.appId ?? "chat";
    const blocked = savingBlocked();
    if (blocked) throw new ChatEngineError(blocked);
    const afterPlugins = await applyChatPluginLlmRequest(preset, messages, pluginPurpose, options?.debugSessionId);
    const effectivePreset = afterPlugins.preset;
    const request = buildProviderRequest(config, effectivePreset, afterPlugins.messages, { tools });
    publishDebugPromptSnapshot({ request, config, preset: effectivePreset, meta, options, requestKind: "native-tools", tools });
    const llmAbort = new AbortController();
    const llmTimeout = setTimeout(() => llmAbort.abort(), 500_000);
    const detachExternalAbort = attachExternalAbort(llmAbort, options?.signal);
    const promptChars = countPromptChars(request.messagesForLog);
    let usageLogged = false;

    try {
        const response = await fetchLlmPayload(request, { signal: llmAbort.signal });

        if (!response.ok) {
            const errorText = await response.text();
            throw new ChatEngineError(`API Tool Error ${response.status}: ${withoutSecrets(errorText, config.apiKey)}`);
        }

        const data = await response.json();
        const parsed = parseProviderResponse(request.providerKind, data);
        if (asksForPace(messages)) {
            parsed.content = takePaceMarks(parsed.content || "", options?.debugSessionId, true);
            if (parsed.reasoning) parsed.reasoning = stripPaceMarks(parsed.reasoning, true);
        }
        parsed.content = takeToneMarks(parsed.content || "", options, asksForTone(messages));
        if (parsed.reasoning && asksForTone(messages)) parsed.reasoning = readToneMarks(parsed.reasoning, { asked: true }).text;
        if (asksForFeeling(messages)) {
            parsed.content = takeFeelingMark(parsed.content || "", options?.debugSessionId, true);
            if (parsed.reasoning) parsed.reasoning = stripFeelingMark(parsed.reasoning, true);
        }
        let rawOutput = parsed.content || "";
        if (options?.includeReasoning && parsed.reasoning) {
            rawOutput = `<think>\n${parsed.reasoning}\n</think>\n\n${rawOutput}`;
        }
        rawOutput = await applyChatPluginLlmResponse(rawOutput, pluginPurpose, options?.debugSessionId);

        if (!rawOutput && parsed.toolCalls.length === 0) {
            const emptyDetails = emptyResponseDetails(parsed.raw);
            console.warn("[ChatEngine] Empty native tool response from API!", {
                provider: config.provider,
                model: config.defaultModel,
                finishReason: emptyDetails.finishReason,
                blockReason: emptyDetails.blockReason,
                safetyRatings: emptyDetails.safetyRatings,
                fullData: JSON.stringify(data).slice(0, 1000),
            });
            throw new ChatEngineError(emptyDetails.message);
        }

        const sanitizedMessages = request.messagesForLog.map(m => ({
            ...m,
            content: typeof m.content === "string" ? m.content : "[vision: 含圖片的多模態訊息]",
        }));
        const rawResponse = JSON.stringify({
            content: parsed.content,
            reasoning: parsed.reasoning,
            openRouterReasoningDetails: parsed.openRouterReasoningDetails,
            toolCalls: parsed.toolCalls,
            raw: parsed.raw,
        });
        pushApiLog({
            characterName: meta?.characterName,
            ...apiLogChannelFor(options),
            model: config.defaultModel,
            messages: sanitizedMessages,
            rawResponse,
            usage: parsed.usage,
        });
        usageLogged = true;
        recordUsageSuccess({ characterName: meta?.characterName, configuredModel: config.defaultModel, meta: metaFromResponse(data), promptChars, sessionId: options?.debugSessionId, tool: true });
        noticeLlmCut(extractFinishReason(data), options?.appId);

        if (!options?.skipOutputRegex && rawOutput) {
            const macroEngine = new MacroEngine(meta?.characterName ?? "", meta?.userName ?? "使用者");
            const activeTags = getActiveAppTags(options?.appId ?? "chat", {
                appTags: options?.appTags,
                followUpCount: options?.followUpCount,
            });
            rawOutput = applyWithProtectedAvatarDecisionMarkers(
                rawOutput,
                protectedText => applyOutputRegex(protectedText, regexes, { macroEngine, activeTags }),
            );
        }

        return {
            content: rawOutput,
            reasoning: parsed.reasoning,
            openRouterReasoningDetails: parsed.openRouterReasoningDetails,
            toolCalls: parsed.toolCalls,
            rawResponse,
            providerKind: request.providerKind,
            usage: parsed.usage,
        };
    } catch (error: unknown) {
        if (!usageLogged && !options?.signal?.aborted) recordUsageFailure({ characterName: meta?.characterName, configuredModel: config.defaultModel, promptChars, error });
        if (error instanceof DOMException && error.name === "AbortError") {
            if (options?.signal?.aborted) throw error;
            throw new ChatEngineError("AI 原生動作回覆超時（500秒），請重試。");
        }
        if (error instanceof ChatEngineError) throw error;
        const detail = error instanceof Error ? error.message : String(error);
        throw new ChatEngineError(`Tool Network Error connecting to AI Provider: ${detail}`);
    } finally {
        clearTimeout(llmTimeout);
        detachExternalAbort();
    }
}

// ── Persisted music sync data (localStorage, updated by user via sync button) ──
const MUSIC_SYNC_KEY = "ai_phone_music_sync_v1";
registerKvMigration(MUSIC_SYNC_KEY);

type MusicSyncData = {
    loggedIn: boolean;
    playlistSummary: string;
    localSummary: string;
    syncedAt: string; // ISO date
};

function loadMusicSyncData(): MusicSyncData | null {
    try {
        const raw = typeof window !== "undefined" ? kvGet(MUSIC_SYNC_KEY) : null;
        return raw ? JSON.parse(raw) : null;
    } catch { return null; }
}

function saveMusicSyncData(data: MusicSyncData): void {
    try { kvSet(MUSIC_SYNC_KEY, JSON.stringify(data)); } catch { }
}

export function clearMusicCloudSyncData(): void {
    const prev = loadMusicSyncData();
    saveMusicSyncData({
        loggedIn: false,
        playlistSummary: "",
        localSummary: prev?.localSummary ?? "",
        syncedAt: new Date().toISOString(),
    });
}

/** Read-only: check persisted login status (no network) */
export async function isNeteaseLoggedIn(): Promise<boolean> {
    if (!isNeteaseConfigured()) return false;
    return loadMusicSyncData()?.loggedIn ?? false;
}

/** Read-only: build local music list from persisted sync data (no network/IndexedDB) */
export async function buildMusicLocalMacro(): Promise<string> {
    return loadMusicSyncData()?.localSummary ?? "";
}

/** Read-only: build netease playlist summary from persisted sync data (no network) */
export async function buildMusicCloudMacro(): Promise<string> {
    return loadMusicSyncData()?.playlistSummary ?? "";
}

/**
 * Sync music data from all sources (local IndexedDB + Netease API).
 * Called by user via sync button. Persists results to localStorage.
 */
export async function syncMusicData(): Promise<MusicSyncData> {
    // 1. Check login status
    let loggedIn = false;
    if (isNeteaseConfigured()) {
        try {
            const cfg = loadMusicApiConfig();
            const status = await checkLoginStatus(cfg.baseUrl);
            loggedIn = status.loggedIn;
        } catch { }
    }

    // 2. Build playlist summary (only if logged in)
    let playlistSummary = "";
    if (loggedIn) {
        try {
            const playlists = await getUserPlaylists();
            const lines: string[] = [];
            const top = playlists.slice(0, 2);
            const trackResults = await Promise.all(top.map(pl => getPlaylistTracks(pl.id)));
            for (let i = 0; i < top.length; i++) {
                const songs = trackResults[i];
                if (songs.length > 0) {
                    lines.push(`歌單「${top[i].name}」：${songs.slice(0, 10).map(s => s.name).join("、")}`);
                }
            }
            playlistSummary = lines.join("\n");
        } catch { }
    }

    // 3. Build local music summary
    let localSummary = "";
    try {
        const tracks = await loadAllTracks();
        if (tracks.length > 0) {
            localSummary = tracks.slice(0, 30).map(t => t.title).join("、");
        }
    } catch { }

    const data: MusicSyncData = {
        loggedIn,
        playlistSummary,
        localSummary,
        syncedAt: new Date().toISOString(),
    };
    saveMusicSyncData(data);
    return data;
}

export type ChatCompletionPart = {
    text: string;
    toolNotice?: string;
};

export type ChatCompletionResult = {
    parts: ChatCompletionPart[];
};

/** Extract combined clean text from a ChatCompletionResult (for callers that need a plain string). */
export function flattenCompletionResult(result: ChatCompletionResult): string {
    return result.parts.map(p => stripTextToolDirectives(p.text)).filter(Boolean).join("\n\n");
}

// 單條訊息工具迴圈輪數上限：設定項（聊天工具箱），預設 5
const MAX_NATIVE_EXPANDED_TOOL_PACKAGES = 2;

export function buildChatBilingualInstruction(
    enabled: boolean | undefined,
    mode: "single" | "group" = "single",
    customPrompt?: string,
): string {
    return resolveBilingualPrompt(
        enabled === true,
        customPrompt,
        mode === "group" ? DEFAULT_GROUP_CHAT_BILINGUAL_PROMPT : DEFAULT_CHAT_BILINGUAL_PROMPT,
    );
}

export function buildOfflineBilingualInstruction(
    enabled: boolean | undefined,
    mode: "single" | "group" = "single",
    customPrompt?: string,
): string {
    return resolveBilingualPrompt(
        enabled === true,
        customPrompt,
        mode === "group" ? DEFAULT_GROUP_OFFLINE_CHAT_BILINGUAL_PROMPT : DEFAULT_OFFLINE_CHAT_BILINGUAL_PROMPT,
    );
}

export type NativeChatToolBundle = {
    definitions: LlmToolDefinition[];
    nameMap: Map<string, string>;
    displayNameMap: Map<string, string>;
    loaderMap: Map<string, { sourceKey: string; label: string }>;
    realToolSourceMap: Map<string, string>;
};

type NativeChatToolBuildOptions = {
    actorNames?: string[];
    characterName?: string;
    userName?: string;
};

function stableToolHash(value: string): string {
    let hash = 0;
    for (const char of value) {
        hash = ((hash * 31) + char.charCodeAt(0)) >>> 0;
    }
    return hash.toString(36).slice(0, 6);
}

function makeNativeToolName(displayName: string, used: Set<string>): string {
    const base = displayName
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 40);
    const prefix = base && /^[a-zA-Z_]/.test(base) ? base : "action";
    let name = `${prefix}_${stableToolHash(displayName)}`.slice(0, 64);
    let index = 2;
    while (used.has(name)) {
        name = `${prefix}_${stableToolHash(displayName)}_${index}`.slice(0, 64);
        index += 1;
    }
    used.add(name);
    return name;
}

export function nativeToolSourceKey(tool: EnabledTool): string {
    return `${tool.source}:${tool.sourceId}`;
}

export function isNativeSingleTool(tool: EnabledTool): boolean {
    if (tool.source === "rest") return true;
    if (tool.source === "composite") return true;
    if (tool.source === "custom_app") return true;
    if (tool.source === "internal") {
        const capability = getInternalCapability(tool.sourceId);
        const subTools = capability ? getInternalCapabilitySubToolDefinitions(capability) : [];
        return subTools.length === 0;
    }
    return false;
}

export function normalizeNativeExpandedToolSourceIds(sourceIds: string[] | undefined, enabledTools: EnabledTool[]): string[] {
    const allowed = new Set(enabledTools.filter(tool => !isNativeSingleTool(tool)).map(nativeToolSourceKey));
    const normalized: string[] = [];
    for (const sourceId of sourceIds || []) {
        if (!allowed.has(sourceId) || normalized.includes(sourceId)) continue;
        normalized.push(sourceId);
    }
    return normalized.slice(-MAX_NATIVE_EXPANDED_TOOL_PACKAGES);
}

export function touchNativeExpandedToolSource(sourceIds: string[], sourceId: string): string[] {
    const next = sourceIds.filter(id => id !== sourceId);
    next.push(sourceId);
    return next.slice(-MAX_NATIVE_EXPANDED_TOOL_PACKAGES);
}

export function persistNativeExpandedToolSourceIds(sessionId: string, sourceIds: string[]): void {
    const sessions = loadChatSessions();
    const index = sessions.findIndex(session => session.id === sessionId);
    if (index < 0) return;
    const next = [...sessions];
    next[index] = { ...next[index], nativeExpandedToolSourceIds: sourceIds };
    saveChatSessions(next);
}

function parseNativeToolSchema(displayName: string, schemaSource: unknown): Record<string, unknown> {
    const parsed = typeof schemaSource === "string"
        ? JSON.parse(schemaSource || "{}") as unknown
        : schemaSource;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new ChatEngineError(`動作「${displayName}」的參數 schema 必須是 JSON object。`);
    }
    const schema = parsed as Record<string, unknown>;
    return schema.type ? schema : { type: "object", ...schema };
}

function formatNativeUsageGuide(usageGuide?: string): string {
    if (!usageGuide) return "";
    const withoutHeader = usageGuide.replace(/^以下是你(?:獲取指令|获取指令)的返回(?:結果|结果)：\s*/u, "").trim();
    const exampleStart = withoutHeader.search(/\n(?:正確|正确)?示例：/u);
    const core = exampleStart >= 0 ? withoutHeader.slice(0, exampleStart).trim() : withoutHeader;
    return core
        .replace(/獲取指令|获取指令/g, "動作說明")
        .replace(/執行動作指令|执行动作指令/g, "呼叫當前動作");
}

function formatNativeToolDescription(displayName: string, description: string, usageGuide?: string): string {
    const nativeUsageGuide = formatNativeUsageGuide(usageGuide);
    return [
        `動作：${displayName}`,
        description,
        nativeUsageGuide ? `使用規則：\n${nativeUsageGuide}` : "",
    ].filter(Boolean).join("\n\n");
}

function expandNativeToolText(text: string, options?: NativeChatToolBuildOptions): string {
    if (!text.includes("{{")) return text;
    const engine = new MacroEngine(options?.characterName || "", options?.userName || "使用者");
    return postProcessTrim(engine.expand(text));
}

function wrapNativeGroupToolParameters(parameters: Record<string, unknown>, actorNames: string[], includeArgs: boolean): Record<string, unknown> {
    const actorField: Record<string, unknown> = {
        type: "string",
        description: actorNames.length > 0
            ? `執行該動作的群成員名，必須是以下之一：${actorNames.join("、")}`
            : "執行該動作的群成員名",
    };
    if (actorNames.length > 0) actorField.enum = actorNames;
    if (!includeArgs) {
        return {
            type: "object",
            additionalProperties: false,
            properties: { actorName: actorField },
            required: ["actorName"],
        };
    }
    return {
        type: "object",
        additionalProperties: false,
        properties: {
            actorName: actorField,
            args: parameters,
        },
        required: ["actorName", "args"],
    };
}

export function buildNativeChatTools(enabledTools: EnabledTool[], expandedSourceIds: string[] = [], options?: NativeChatToolBuildOptions): NativeChatToolBundle {
    const definitions: LlmToolDefinition[] = [];
    const nameMap = new Map<string, string>();
    const displayNameMap = new Map<string, string>();
    const loaderMap = new Map<string, { sourceKey: string; label: string }>();
    const realToolSourceMap = new Map<string, string>();
    const usedNames = new Set<string>();
    const expanded = new Set(expandedSourceIds);

    const registerLoader = (tool: EnabledTool) => {
        const sourceKey = nativeToolSourceKey(tool);
        const displayName = expandNativeToolText(tool.name, options);
        const displayDescription = expandNativeToolText(tool.description, options);
        const nativeName = makeNativeToolName(`load_${sourceKey}_${displayName}_tools`, usedNames);
        definitions.push({
            name: nativeName,
            description: [`展開「${displayName}」動作說明。`, displayDescription].filter(Boolean).join(""),
            parameters: options?.actorNames
                ? wrapNativeGroupToolParameters({ type: "object", additionalProperties: false, properties: {} }, options.actorNames, false)
                : {
                type: "object",
                additionalProperties: false,
                properties: {},
            },
        });
        nameMap.set(nativeName, `展開「${tool.name}」動作說明`);
        displayNameMap.set(nativeName, `展開「${displayName}」動作說明`);
        loaderMap.set(nativeName, { sourceKey, label: displayName });
    };

    const registerTool = (displayName: string, description: string, schemaSource: unknown, sourceKey: string, usageGuide?: string) => {
        const expandedDisplayName = expandNativeToolText(displayName, options);
        const expandedDescription = expandNativeToolText(description, options);
        const expandedUsageGuide = usageGuide ? expandNativeToolText(usageGuide, options) : usageGuide;
        const nativeName = makeNativeToolName(expandedDisplayName, usedNames);
        definitions.push({
            name: nativeName,
            description: formatNativeToolDescription(expandedDisplayName, expandedDescription, expandedUsageGuide),
            parameters: options?.actorNames
                ? wrapNativeGroupToolParameters(parseNativeToolSchema(displayName, schemaSource || "{}"), options.actorNames, true)
                : parseNativeToolSchema(displayName, schemaSource || "{}"),
        });
        nameMap.set(nativeName, displayName);
        displayNameMap.set(nativeName, expandedDisplayName);
        realToolSourceMap.set(nativeName, sourceKey);
    };

    for (const tool of enabledTools) {
        if (isNativeSingleTool(tool)) {
            const sourceKey = nativeToolSourceKey(tool);
            registerTool(tool.name, tool.description, tool.parameterSchema || "{}", sourceKey, tool.usageGuide);
        } else {
            registerLoader(tool);
        }
    }

    for (const tool of enabledTools) {
        const sourceKey = nativeToolSourceKey(tool);
        if (isNativeSingleTool(tool) || !expanded.has(sourceKey)) continue;

        if (tool.source === "rest_package") {
            for (const restTool of tool.restTools || []) {
                registerTool(restTool.name, restTool.description || tool.description, restTool.parameterSchema || "{}", sourceKey);
            }
            continue;
        }

        if (tool.source === "composite_package") {
            for (const compositeTool of tool.compositeTools || []) {
                registerTool(compositeTool.name, compositeTool.description || tool.description, compositeTool.parameterSchema || "{}", sourceKey);
            }
            continue;
        }

        if (tool.source === "mcp_server") {
            for (const mcpTool of tool.mcpTools || []) {
                registerTool(mcpTool.name, mcpTool.description || tool.description, mcpTool.inputSchema || {}, sourceKey);
            }
            continue;
        }

        if (tool.source === "custom_app_package") {
            for (const customAppTool of tool.customAppTools || []) {
                registerTool(
                    customAppTool.name,
                    customAppTool.description || `來自「${customAppTool.appName}」的自定義 APP 工具`,
                    JSON.stringify(customAppTool.parameterSchema || { type: "object", properties: {} }),
                    sourceKey,
                    customAppTool.usageGuide,
                );
            }
            continue;
        }

        if (tool.source === "internal") {
            const capability = getInternalCapability(tool.sourceId);
            const subTools = capability ? getInternalCapabilitySubToolDefinitions(capability) : [];
            if (subTools.length > 0) {
                for (const subTool of subTools) {
                    registerTool(subTool.name, subTool.description, subTool.parameterSchema, sourceKey);
                }
            }
        }
    }

    return { definitions, nameMap, displayNameMap, loaderMap, realToolSourceMap };
}

export function formatNativeChatToolResult(result: ToolResult): string {
    return [
        `<action_result name="${result.name}" success="${result.success ? "true" : "false"}">`,
        result.success ? result.data || result.userNotice || "執行成功。" : result.error || result.userNotice || "執行失敗。",
        "</action_result>",
        "工具結果已經返回給你，不要重複你之前已經說過的內容，不要再次執行相同的動作。",
    ].join("\n");
}

export function formatNativeLoaderToolResult(label: string): string {
    return `已展開「${label}」動作說明。`;
}

export function nativeChatToolCallToTextCall(call: LlmToolCall, bundle: NativeChatToolBundle): ToolCall {
    return {
        name: bundle.nameMap.get(call.name) || call.name,
        args: call.args,
    };
}

/**
 * Executes a single AI generation turn for a chat session.
 * Supports multi-round tool calling loop.
 */
/**
 * Shared prompt builder — used by both generateChatCompletion and previewPromptPayload.
 * Single source of truth for chat prompt assembly.
 */
/** 組好的那份的分類估算，真的送出去才寫進用量紀錄：預覽、離線備稿也會組，那些不算 */
const promptSplits = new WeakMap<LLMMessage[], PromptSplit>();
const notePromptSent = (messages: LLMMessage[]): void => { const split = promptSplits.get(messages); if (split) savePromptSplit({ ...split, t: Date.now() }); };
/** 這次的分類估算；組裝器之後追加的區塊（此刻、內心延續等）算進「其他」。 */
function measurePromptSplit(messages: LLMMessage[], characterName?: string): void {
    const parts = getLastAssemblyBreakdown();
    if (!parts) return;
    let total = 0;
    for (const message of messages) {
        const content = message.content;
        if (typeof content === "string") total += estimateTokens(content);
        else for (const part of content) if (part.type === "text") total += estimateTokens(part.text);
    }
    const known = parts.persona + parts.memory + parts.history + parts.worldBook;
    promptSplits.set(messages, { t: Date.now(), c: characterName, ...parts, other: Math.max(0, total - known) });
}

// ── 私聊共用段落：小手機私聊與微信雲端回覆（lib/weixin-cloud-sync.ts）走同一套 ──

type PromptUserIdentity = ReturnType<typeof resolveUserIdentity>;

/** 開頭的時間行：虛擬曆換成紀年；私聊線上開時間感知時，最新訊息旁有「此刻」段，現在幾點只在那裡講一次，這裡只留日期星期。 */
export function privateChatTimeContextText(
    timeContext: CharacterTimeContext,
    input: { character: Character; characterEra: CharacterEra | null; hasNowBlock: boolean; now: Date },
): string {
    let text = timeContext.timeContext;
    if (input.characterEra) {
        const eraLine = buildEraTimeLine(input.now, normalizeTimeZone(input.character.timeZone) || getSystemTimeZone(), input.characterEra);
        if (eraLine) text = eraLine;
    }
    if (input.hasNowBlock && !input.characterEra) text = dateOnlyTimeContext(timeContext);
    return text;
}

/** 現在進行中的日程（照角色的時區判斷）。 */
export function privateChatCurrentSchedule(characterId: string, now: Date, input: { aiSelf: boolean; hasNowBlock: boolean }): string {
    const calendarNow = input.aiSelf ? "" : describeScheduleNow(characterId, now, scheduleTimeZoneOf(characterId));
    if (calendarNow.startsWith("這個時段沒有排事") && input.hasNowBlock && loadCharRoutine(characterId)) return `${calendarNow}；忙不忙、睡了沒看「此刻」`;
    // 日曆這個時段沒排、但作息說他正在上班或睡覺時，「當前日程：無」會和最新訊息旁的「此刻」打架：改成指過去
    return calendarNow === "無" && input.hasNowBlock && loadCharRoutine(characterId)
        ? "日曆上這個時段沒有安排（當下狀態看「此刻」）"
        : calendarNow;
}

/** 他在的群聊裡最近／相關的公共話題（最多 2 盒、300 字），接在想起的記憶後面 */
export function buildCharacterGroupTopicText(characterId: string, history: ChatMessage[], nowMs: number): string {
    // 群聊來源關掉：群裡的話題也不帶進私聊
    if (!isShortTermSourceAllowed(loadMemoryConfig().shortTermAllowedSources, "group_chat")) return "";
    const name = loadCharacters().find(item => item.id === characterId)?.name ?? "";
    const allGroupTopics = loadAllGroupTopics();
    return memberTopicLines(
        loadChatSessions()
            .filter(item => item.isGroup && (item.participantIds || []).includes(characterId))
            // 已經收進他自己記憶的話題走一般想起，這裡不重複帶
            .map(item => ({ groupName: item.groupName || "群聊", boxes: (allGroupTopics[item.id]?.boxes ?? []).filter(box => !box.sharedTo?.includes(characterId) && sawTopic(item, characterId, name, box)) })),
        history.slice(-8).map(msg => msg.content ?? "").join("\n"),
        nowMs,
    );
}

/**
 * 現實世界（世界觀、本體、語氣範本、一起聽、用語、角色語言）：組裝後由聊天引擎獨立放一則系統訊息，
 * 不再夾在 {{customAppRichMediaDirectives}} 裡，線下、語音、視訊與沒放巨集的自訂預設也都有。
 * 有「此刻」段時，所在地、天氣、節假日（nowRealityLines）併進此刻段。
 */
export function buildPrivateChatRealWorldParts(input: {
    session: ChatSession;
    character: Character;
    userIdentity: PromptUserIdentity;
    modelName?: string;
    includeLocation: boolean;
    location: Awaited<ReturnType<typeof locationForTurn>> | null;
    timeAware: boolean;
    hasNowBlock: boolean;
    now: Date;
    /** 所在地、天氣、節假日都不帶 */
    noLive: boolean;
    customAppTask: boolean;
    /** 一起聽、一起看此刻還成立 */
    sharingNow: boolean;
    isOfflineMode: boolean;
    /** 只要設定行與此刻的現實資訊，不組語氣範本、一起聽這些段落（微信雲端按時段重算此刻用） */
    realityOnly?: boolean;
}): { realWorldLines: string[]; realWorldBlocks: string[]; nowRealityLines: string[] } {
    const { session, character } = input;
    const realWorldLines: string[] = [];
    const realWorldBlocks: string[] = [];
    // 此刻段要併進的現實資訊（所在地、天氣、節假日）
    let nowRealityLines: string[] = [];
    if (!session.isGroup) {
        try {
            const parts = buildRealWorldPromptParts({
                characterId: character.id,
                characterName: character.name,
                characterTimeZone: character.timeZone,
                userName: input.userIdentity?.name,
                modelName: input.modelName,
                includeLocation: input.includeLocation,
                location: input.location,
                timeAware: input.timeAware,
                hasNowBlock: input.hasNowBlock,
                now: input.now.getTime(),
                offline: input.isOfflineMode,
            });
            const live = input.noLive ? [] : parts.live;
            realWorldLines.push(...(input.hasNowBlock ? parts.stable : [...parts.stable, ...live]));
            if (input.hasNowBlock) nowRealityLines = live;
        } catch { /* 現實世界段落失敗不影響回覆 */ }
        if (input.realityOnly) return { realWorldLines, realWorldBlocks, nowRealityLines };
        // 自訂 App 任務不帶語氣範本、一起聽、一起看這些聊天用的段落（用語、角色語言是固定設定，照帶）
        if (!input.customAppTask) {
            try {
                realWorldBlocks.push(buildToneSamplesBlock(character.id));
            } catch { /* 語氣範本失敗不影響回覆 */ }
            // 即時一起聽：線下是面對面的場景不帶
            if (input.sharingNow && !input.isOfflineMode) {
                try {
                    realWorldBlocks.push(buildListenTogetherBlock(session.id));
                } catch { /* 一起聽段落失敗不影響回覆 */ }
            }
            // 一起看：跟原本一樣各模式都帶
            try {
                if (input.sharingNow) realWorldBlocks.push(buildWatchTogetherBlock(session.id));
            } catch { /* 一起看段落失敗不影響回覆 */ }
        }
        try {
            realWorldBlocks.push(buildCharLanguageLine(character.id));
        } catch { /* 用語段落失敗不影響回覆 */ }
    }
    return { realWorldLines, realWorldBlocks, nowRealityLines };
}

/** 私聊後段（聊天紀錄之後、緊貼最新訊息）每一段的名字，由遠到近。 */
export type PrivateChatTailKey =
    | "blacklist" | "meetingInvite" | "remark" | "realWorld" | "pins" | "offlineReminder"
    | "now" | "innerCarry" | "innerRule" | "goals" | "wallet" | "mood" | "offlineBridge"
    | "rhythm" | "opener" | "followUp" | "proactiveFollowUp" | "usedOpenings" | "hisLetter" | "restedTopics" | "corrections" | "personaAnchor";

/** 會隨「現在」或最新幾則聊天改變的段落：微信雲端回覆不能在同步那一刻寫死，改成到點再挑對應時段的版本。 */
export const PRIVATE_CHAT_TAIL_TIMED_KEYS: readonly PrivateChatTailKey[] = ["now", "innerCarry", "mood", "offlineBridge", "opener", "followUp"];

export type PrivateChatTailContext = {
    session: ChatSession;
    character: Character;
    userIdentity: PromptUserIdentity;
    history: ChatMessage[];
    now: Date;
    aiSelf: boolean;
    characterEra: CharacterEra | null;
    promptTimeContext: CharacterTimeContext;
    isOfflineMode: boolean;
    resolvedAppId: string;
    /** 貼在最新訊息旁的便利貼（私聊才有；null＝留在開頭的核心記憶裡或沒有） */
    pins: string | null;
    /** 這次想起的長期記憶（送出的那份文字）：看哪些約定今天已經主動提過 */
    memories?: string;
    realWorldLines: string[];
    realWorldBlocks: string[];
    nowRealityLines: string[];
    statusRegionMode: string;
    proactiveTurn: boolean;
    /** 群聊剛完來私下找她：這次要講的是群裡的事，不帶「上次沒下文的可以從這裡開口」 */
    groupAftertalk?: boolean;
    /** 他說過晚點會來：這次接剛才那段對話，不另外找由頭 */
    saidWake?: boolean;
    /** 語音、視訊通話：回覆會唸出來，不帶邀請卡、備註標記這些要輸出標記的段落（[內心] 照帶，通話畫面會收起來） */
    isCall?: boolean;
    /** 她傳了訊息、他本來就要回的那一次：可以順便寫一封信 */
    mayWriteLetter?: boolean;
    /** 提示詞檢視：只讀不存 */
    preview?: boolean;
    /** 不知道幾點才會送出的快照：畫面上那句「此刻」不帶 */
    noLiveNow?: boolean;
    /** 之後才會用到的（稍後送出的快照、微信雲端先排好的）：她到時候說什麼還不知道，不寫「這次是認真的」 */
    forLater?: boolean;
    /** 微信雲端排時段用：同一段聊天只是後面接上空白的幾則、時間不同，看字的提示共用這一份（tag：接了哪幾則） */
    sharedTalk?: { tag: string; saved: Map<string, TalkHints> };

    /** 她最新這句就是在更正、取消（見 her-corrections）；沒有就不帶 */
    corrections?: string[];
    /** 她這次是叫他上網查（見 asked-lookup）；不是就空字串 */
    lookup?: string;
    /** 他最近兩輪都在頂回去（見 sharp-turns）；沒有就空字串 */
    sharp?: string;
    /** 打電話：能不能撥、怎麼撥、禁止用打字演（見 char-calls） */
    calls?: string;
};

type PrivateChatTailState = { llmMessages: LLMMessage[]; realWorldMessage: string };

/** 她說過不要再提、還沒自己提起的事（同一次組裝只看一次歷史） */
const restedByContext = new WeakMap<ChatMessage[], RestedTopic[]>();
function restedFor(ctx: PrivateChatTailContext): RestedTopic[] {
    if (ctx.preview) return peekRestedTopics(ctx.character.id, ctx.history);
    const known = restedByContext.get(ctx.history);
    if (known) return known;
    const rested = updateRestedTopics([ctx.character.id], ctx.history);
    restedByContext.set(ctx.history, rested);
    return rested;
}

const pinItems = (pins: string) => pins.replace(/^【近期要記得】/, "").split("；").reduce<string[]>((items, part) => {
    // 日期說明裡也有「；」：括號還沒收的接回前一條
    const last = items.at(-1);
    if (last && (last.match(/（/g)?.length ?? 0) > (last.match(/）/g)?.length ?? 0)) items[items.length - 1] = `${last}；${part}`;
    else if (part.trim()) items.push(part);
    return items;
}, []);
/** 名字、稱呼、人設本來就有的詞不算「一件事」 */
const topicSkip = (ctx: PrivateChatTailContext) => [ctx.character.name, ctx.userIdentity?.name?.trim() ?? "", ctx.session.alias ?? "", ctx.session.characterRemarkForUser ?? "", ctx.character.persona ?? "", ctx.character.personality ?? ""];
/** 今天已經主動提過、這次先放著的約定（同一次組裝只算一次） */
const coolingByHistory = new WeakMap<ChatMessage[], Map<string, CoolingPlan[]>>();
function coolingFor(ctx: PrivateChatTailContext): CoolingPlan[] {
    // 微信雲端回覆會把同一段聊天按時段重算很多次：同一天的只算一次
    const byDay = coolingByHistory.get(ctx.history) ?? new Map<string, CoolingPlan[]>();
    coolingByHistory.set(ctx.history, byDay);
    const key = `${new Date(ctx.now.getTime() - 5 * 3_600_000).toDateString()}|${ctx.isOfflineMode}|${ctx.pins ?? ""}`;
    const known = byDay.get(key);
    if (known) return known;
    let plans: CoolingPlan[] = [];
    try {
        const { goals, events = [] } = ctx.aiSelf ? { goals: [] } : loadCharGoals(ctx.character.id);
        plans = coolingPlans({
            characterId: ctx.character.id,
            plans: [
                ...(ctx.pins ? pinItems(ctx.pins) : []).map(text => ({ text, loose: true })),
                ...promisedPlans(ctx.memories ?? ""),
                ...goals.map(goal => ({ text: goal.text })),
                ...events.map(event => ({ text: event.what })),
            ],
            history: ctx.history,
            now: ctx.now.getTime(),
            timeZone: normalizeTimeZone(loadRealWorldSettings().user.timeZone) || getSystemTimeZone(),
            skip: topicSkip(ctx),
            offline: ctx.isOfflineMode,
        });
    } catch { /* 讀不到就照常 */ }
    byDay.set(key, plans);
    return plans;
}

/** 這段講到的，剛好是今天已經提過或最近一直重複、這次先放著的事 */
function repeatsHeldTopic(ctx: PrivateChatTailContext, text: string): boolean {
    if (ctx.isOfflineMode) return false;
    const words = [...coolingFor(ctx).flatMap(plan => plan.words), ...overusedTopics(ctx.history, topicSkip(ctx))];
    return words.some(word => text.includes(word));
}

/** 線上私聊，打字和通話都算 */
const onlinePrivate = (ctx: PrivateChatTailContext) => !ctx.isOfflineMode && ctx.resolvedAppId === "chat";
type PrivateHints = { serious: boolean; of: (...kinds: HintKind[]) => string[] };
/** 同一次組裝只算一次；微信雲端按時段重算會換一份 ctx */
const hintsByContext = new WeakMap<PrivateChatTailContext, PrivateHints>();
/** 線上私聊（通話也是）：有犯才送的提示一起算，最多三條（lib/private-hints.ts）。各段再拿自己那幾條，放的位置跟以前一樣 */
function privateHints(ctx: PrivateChatTailContext): PrivateHints {
    const known = hintsByContext.get(ctx);
    if (known) return known;
    const { history, character, userIdentity } = ctx, now = ctx.now.getTime();
    const userName = userIdentity?.name?.trim() || "對方", rested = restedFor(ctx), cooling = coolingFor(ctx);
    const everyState = repeatedStates(history, { now });
    const make = (kind: HintKind, lines: readonly string[]): Hint[] => lines.filter(Boolean).map(text => ({ kind, text }));
    const { said, serious, everyOverused, talk } = talkHints(ctx, rested, cooling, everyState);
    const states = everyState.filter(state => state.talk.test(said)), overused = everyOverused.filter(word => said.includes(word));
    const held = (text: string) => [...rested.map(item => item.word), ...cooling.flatMap(plan => plan.words), ...everyOverused].some(word => text.includes(word)) || urgesCancelled(character.id, text, now);
    const picked = pickHints([
        ...make("callEnd", callEndLines(history, userName, { now })),
        ...make("stale", staleStateLines(staleStates(history, now), userName)),
        ...make("sharp", [ctx.sharp ?? ""]),
        ...make("overused", restedTopicLines(rested, overused, userName).slice(restedTopicLines(rested, [], userName).length)),
        ...make("states", repeatedStateLines(states, userName)),
        // 今天主動提過的約定一整天都算（她換了話題之後才擋），不看上一輪
        ...make("cooling", coolingLines(cooling.filter(plan => !rested.some(item => plan.words.some(word => word.includes(item.word) || item.word.includes(word)))), userName)),
        ...talk,
    ], serious);
    // 改聊哪幾類最不重要，還有空位、真的要放那一段時才算（要翻日程和她取消過的事，比較慢）
    const others = () => picked.length < HINTS_MAX && (states.length || overused.length) && !serious && !needsAnswer(history)
        ? otherTopicsLine(otherTopics(character.id, { now: ctx.now, messages: history, remembers: Boolean(ctx.memories?.trim()), userName, held })) : [];
    const hints: PrivateHints = { serious, of: (...kinds) => kinds.flatMap(kind => kind === "others" ? others() : picked.filter(hint => hint.kind === kind).map(hint => hint.text)) };
    hintsByContext.set(ctx, hints);
    return hints;
}
export type TalkHints = { said: string; serious: boolean; everyOverused: string[]; talk: Hint[] };
/** 只看聊天內容、跟現在幾點無關的那些：微信雲端會把同一段聊天按時段重算幾百次，同一段只算一次 */
const talkHintsByHistory = new WeakMap<ChatMessage[], Map<string, TalkHints>>();
function talkHints(ctx: PrivateChatTailContext, rested: RestedTopic[], cooling: CoolingPlan[], everyState: ReturnType<typeof repeatedStates>): TalkHints {
    const { history, character, userIdentity } = ctx, saved = ctx.sharedTalk?.saved ?? talkHintsByHistory.get(history) ?? new Map<string, TalkHints>();
    talkHintsByHistory.set(history, saved);
    const key = JSON.stringify([ctx.sharedTalk?.tag, ctx.isCall, everyState.map(state => state.name), cooling.map(plan => plan.words), rested.map(item => item.word), ctx.proactiveTurn, ctx.forLater]);
    const known = saved.get(key);
    if (known) return known;
    const skip = topicSkip(ctx), restedWords = rested.map(item => item.word);
    const said = lastTurnText(history), inner = lastInnerText(history), shown = withoutUnseenRetractions(history);
    // 通話原本就沒有「對方是認真的」那一句
    const serious = !ctx.isCall && !ctx.proactiveTurn && !ctx.forLater && isSerious(history, () => [character.persona, character.personality, userIdentity?.bio, userIdentity?.customSettings, ctx.memories, ctx.pins].filter(Boolean).join("\n"));
    const covered = (word: string) => cooling.some(plan => plan.words.some(item => item.includes(word) || word.includes(item)));
    const everyOverused = overusedTopics(history, skip).filter(word => !covered(word) && !isStateTalk(word, everyState));
    const count = replyCountOf(loadChatSessions().find(item => item.id === ctx.session.id) ?? ctx.session);
    const innerAgain = repeatedInnerTopics(history, skip).filter(word => inner.includes(word));
    const make = (kind: HintKind, lines: readonly string[]): Hint[] => lines.filter(Boolean).map(text => ({ kind, text }));
    const result: TalkHints = { said, serious, everyOverused, talk: [
        ...make("saying", openerHints(shown, { skip: [...skip, ...restedWords], covered: word => isStateTalk(word, everyState), onlyIn: said })),
        ...make("rhythm", [buildRhythmHint(shown, character.name)]),
        ...make("tired", tiredWordLine(tiredWords(history, [...skip, ...everyOverused, ...restedWords]).filter(word => said.includes(word) && !covered(word) && !isStateTalk(word, everyState)))),
        ...make("inner", innerAgain.length ? [`你最近幾輪的內心都繞著${innerAgain.map(word => `「${word}」`).join("、")}：這一輪的 [內心] 禁止再寫這件事，寫你此刻別的念頭。`] : []),
        // 通話另外有句數規則
        ...make("pace", ctx.isCall ? [] : paceHints(shown, { fixedCount: count.limited && count.min === count.max })),
    ] };
    saved.set(key, result);
    return result;
}

/** 算出某一段的內容（可能多則或沒有）。微信雲端按時段重算 PRIVATE_CHAT_TAIL_TIMED_KEYS 也走這裡。 */
export function renderPrivateChatTailSection(
    key: PrivateChatTailKey,
    ctx: PrivateChatTailContext,
    state: PrivateChatTailState = { llmMessages: [], realWorldMessage: "" },
): string[] {
    const { session, character, userIdentity, aiSelf } = ctx;
    const historyForPrompt = ctx.history;
    const now = ctx.now;
    const userName = userIdentity?.name?.trim() || "對方";
    // 她說過不要提的事：其他段落也不再帶到（上一輪內心、接續、目標）
    const quiet = (text: string) => restedFor(ctx).some(item => text.includes(item.word)) || coolingFor(ctx).some(plan => plan.words.some(word => text.includes(word))) || urgesCancelled(character.id, text, now.getTime()) ? [] : [text];
    switch (key) {
        case "corrections":
            return [...(ctx.corrections?.length ? [`${CORRECTION_TITLE(userName)}\n${ctx.corrections.map(line => `- ${line}`).join("\n")}`] : []), ...(ctx.lookup ? [ctx.lookup] : []), ...(ctx.calls ? [ctx.calls] : []), ...(onlinePrivate(ctx) ? privateHints(ctx).of("sharp") : ctx.sharp ? [ctx.sharp] : [])];
        case "restedTopics": {
            const rested = restedFor(ctx);
            if (onlinePrivate(ctx)) {
                const lines = [...restedTopicLines(rested, [], userName), ...privateHints(ctx).of("overused", "states", "callEnd", "others", "stale", "tired", "cooling", "inner")];
                return lines.length ? [`### 先不要提的事\n${lines.map(line => `- ${line}`).join("\n")}`] : [];
            }
            const cooling = coolingFor(ctx);
            // 線下一段很長，用過的詞另外有「前文用過的不再寫」管，這裡只帶她說過的
            const skip = topicSkip(ctx);
            const covered = (word: string) => cooling.some(plan => plan.words.some(item => item.includes(word) || word.includes(item)));
            // 她剛醒、想睡、吃飯這些：每次換個字講也算同一件，跟下面「講過好幾次的詞」不重複說
            const states = ctx.isOfflineMode ? [] : repeatedStates(historyForPrompt, { now: now.getTime() });
            const overused = ctx.isOfflineMode ? [] : overusedTopics(historyForPrompt, skip).filter(word => !covered(word) && !isStateTalk(word, states));
            const inner = ctx.isOfflineMode ? [] : repeatedInnerTopics(historyForPrompt, skip);
            const lines = [
                ...restedTopicLines(rested, overused, userName),
                ...repeatedStateLines(states, userName),
                ...(ctx.isOfflineMode ? [] : callEndLines(historyForPrompt, userName, { now: now.getTime() })),
                ...((states.length || overused.length) && !needsAnswer(historyForPrompt) ? otherTopicsLine(otherTopics(character.id, { now, messages: historyForPrompt, remembers: Boolean(ctx.memories?.trim()), userName, held: text => !quiet(text).length || overused.some(word => text.includes(word)) })) : []),
                ...(ctx.isOfflineMode ? [] : staleStateLines(staleStates(historyForPrompt, now.getTime()), userName)),
                ...(ctx.isOfflineMode ? [] : tiredWordLine(tiredWords(historyForPrompt, [...skip, ...overused, ...rested.map(item => item.word)]).filter(word => !covered(word) && !isStateTalk(word, states)))),
                ...coolingLines(cooling.filter(plan => !rested.some(item => plan.words.some(word => word.includes(item.word) || item.word.includes(word)))), userName),
                ...(inner.length ? [`你最近幾輪的內心都繞著${inner.map(word => `「${word}」`).join("、")}：這一輪的 [內心] 禁止再寫這件事，寫你此刻別的念頭。`] : []),
            ];
            return lines.length ? [`### 先不要提的事\n${lines.map(line => `- ${line}`).join("\n")}`] : [];
        }
        case "blacklist":
            // 當前狀態用一條直白提示兜底；具體拉黑/解除事件已寫入私聊短期記憶。
            return session.isBlacklisted
                ? [`當前會話狀態：${character.name}已被${userIdentity?.name || "使用者"}拉黑，${character.name}知道自己發出的訊息會被拒收。`]
                : [];
        case "meetingInvite": {
            // 見面邀請卡：不能見面（或世界觀說無法見面、沒另選見面方式）時不附，免得和世界觀矛盾
            if (!meetingInviteAllowed(character.id)) return [];
            const meetingInviteConfig = resolveMeetingInviteCardConfig(loadChatAppSettings());
            return [[
                meetingInviteConfig.contract.trim() || "你可以根據當前對話語境，自主決定是否邀請使用者線下見面。不要機械邀請，也不要頻繁使用。",
                "只有當你確實想見面時，才把契約要求的欄位完整輸出，並用 [邀請見面] 與 [/邀請見面] 包住整個欄位區塊。",
                "欄位內容會被介面照使用者自訂的 HTML 渲染成邀請卡片；包裹標籤和欄位不會顯示成普通聊天文字。不要解釋標籤，每輪最多輸出一張邀請卡片。",
                "[邀請見面] 是正式可用的標記，不算自創指令。",
                MEETING_INVITE_GUARD_LINE,
            ].join("\n")];
        }
        case "remark":
            return [[
                `私聊備註資訊：使用者給你的備註是“${session.alias?.trim() || character.name}”；你給使用者的備註是“${session.characterRemarkForUser?.trim() || "尚未設定"}”。`,
                "使用者詢問備註時，請按當前資訊自然回答。使用者要求你更改你給TA的備註時，請結合人設與最近聊天決定新備註，並在自然回覆末尾另起一行輸出控制標記：[給使用者備註:新備註]。",
                "新備註不超過20個字；控制標記不會展示給使用者。不要用這個標記改動使用者給你的備註。這是正式可用的標記，不算自創指令。",
            ].join("\n")];
        case "realWorld":
            // 由 appendPrivateChatTail 放（要看前面已經講過的行、放在此刻段前）
            return [];
        case "pins": {
            if (ctx.pins === null) return [];
            // 今天主動提過的那幾條先不貼在最新訊息旁邊；他知道這件事，由「先不要提的事」交代
            const cooling = coolingFor(ctx);
            const items = pinItems(ctx.pins);
            const left = items.filter(item => !cooling.some(plan => plan.words.some(word => item.includes(word))));
            const pins = left.length === items.length ? ctx.pins : left.length ? `【近期要記得】${left.join("；")}` : "";
            return pins ? [`### 便利貼（這幾天的事，知道就好：被問到、時間快到，或話題剛好講到才說，禁止每次開口都帶到；已經做完、取消或改期的，禁止再催，照聊天裡最新的說法）\n${pins}`] : [];
        }
        case "offlineReminder": {
            // 線下：貼在最新訊息旁的寫法提醒。人稱、稱呼、只寫發生過的每輪都帶（含本體與改過格式的人）；
            // 小說筆法規則在時（本體以外、出廠格式或按過「加進去」）再帶篇幅、對白、換詞與隨機切入點
            const novel = !aiSelf && state.llmMessages.some(m => typeof m.content === "string" && hasOfflineWriting(m.content));
            const style = aiSelf ? undefined : resolveSessionOfflineStyle(session);
            const noMeeting = aiSelf || offlineNoMeeting(character.id);
            // 接續：前文用過的描述不再寫、從上一段的狀態接（隔空互動沒有共同的姿勢可換，不叫他換）
            const continuity = storyTurnNotes({
                turns: historyForPrompt,
                names: { char: character.name, user: userName },
                persona: [character.persona, character.personality].filter(Boolean).join("\n"),
                who: noMeeting ? character.name : "兩人",
                canAdvance: !noMeeting,
                yieldTo: "上面的線下格式另有要求時，以那邊為準。",
                noThoughts: style === "action",
            });
            // 現在幾點、半夜的今天明天：線下沒有「此刻」那段，單獨補；場景自己寫了就照場景
            const clock = resolvePromptTimeAware(loadChatAppSettings().timeAware)
                ? offlineNowLine(now, normalizeTimeZone(loadRealWorldSettings().user.timeZone) || getSystemTimeZone(), userName, !ctx.characterEra && !isSeparateWorld(character.id)) : "";
            return [...(clock ? [clock] : []), ...(continuity ? [continuity] : []), mergeTurnProse(buildOfflineTurnReminder({
                charName: character.name,
                userName,
                userGender: userIdentity?.gender,
                novel,
                factoryLength: state.llmMessages.some(m => typeof m.content === "string" && m.content.includes(OFFLINE_LENGTH_MARKER)),
                noMeeting: noMeeting && !specialMeetNote(character.id),
                met: !aiSelf && meetsOffline(character.id) ? character.name : undefined,
                focus: offlineFocusTurn(ctx.session.id),
                style,
            }))];
        }
        case "now": {
            const realWorld = loadRealWorldSettings();
            const letterLine = askAboutLetter(character.id, userName, now.getTime());
            // 她在畫面上看到的那句「此刻」還有效：他答的要跟畫面一致（本體沒有這句）
            const seenNow = aiSelf || ctx.noLiveNow ? "" : buildLiveNowPromptLine(character.id, now, userName, "chat", historyForPrompt);
            if (!resolvePromptTimeAware(loadChatAppSettings().timeAware)) {
                // 晚回跟時間感知開關無關：剛忙完、剛醒還是要讓他知道，只是不寫幾點
                const woke = aiSelf ? null : getWakeStatusLine(session.id, "", now);
                return [[...(woke ? [woke] : []), ...buildCareLines(userName, realWorld.user.rhythm, historyForPrompt), ...(seenNow ? [seenNow] : []), ...(letterLine ? [letterLine] : [])].join("\n")];
            }
            const userTz = normalizeTimeZone(realWorld.user.timeZone) || getSystemTimeZone();
            const routine = aiSelf ? null : loadCharRoutine(character.id);
            // 沒設作息、只有日程標「繁忙」也會晚回：一樣要知道自己剛忙完
            const woke = aiSelf ? null : getWakeStatusLine(session.id, normalizeTimeZone(character.timeZone) || userTz, now);
            const nowBlock = buildNowBlock({
                now,
                userTimeZone: userTz,
                characterTimeZone: normalizeTimeZone(character.timeZone),
                aiSelf,
                gap: computeGapBeforeLatestUserTurn(historyForPrompt),
                userName,
                era: ctx.characterEra,
                separateWorld: !aiSelf && isSeparateWorld(character.id),
                userRhythm: realWorld.user.rhythm,
                history: historyForPrompt,
                routineLines: routine ? withWakeStatus(buildRoutineNowLines(routine, historyForPrompt, now, normalizeTimeZone(character.timeZone) || userTz, loadScheduleHints(character.id, now)), woke) : woke ? [woke] : undefined,
            });
            // 此刻／現實：現在幾點、作息之外，所在地、天氣、節假日也放在這裡，緊貼最新訊息
            const reality = ctx.nowRealityLines.map(line => `- ${line}`).join("\n");
            const facts = nowBlock && reality ? `${nowBlock}\n${reality}` : (nowBlock || (reality ? `### 現實\n${reality}` : ""));
            const merged = [facts, seenNow ? `- ${seenNow}` : ""].filter(Boolean).join("\n");
            if (letterLine) return [merged ? `${merged}\n- ${letterLine}` : letterLine];
            return merged ? [merged] : [];
        }
        case "innerCarry": {
            if (ctx.statusRegionMode !== "native") return [];
            const carry = buildInnerThoughtCarryLine(historyForPrompt);
            // 這次叫他先不要提的事，上一輪內心就不再貼一次
            return carry && !repeatsHeldTopic(ctx, carry) ? quiet(carry) : [];
        }
        case "innerRule":
            // 內心想法寫什麼：生活型角色以自己的事為主，本體只寫真實的想法和感受
            return ctx.statusRegionMode === "native" ? [(aiSelf ? INNER_THOUGHT_RULE_AI_SELF : INNER_THOUGHT_RULE) + (ctx.isCall ? INNER_THOUGHT_CLOSE_RULE : "")] : [];
        case "goals": {
            const goalsLine = aiSelf ? "" : buildGoalsPromptLine(character.id);
            // 他自己的事分開放：其中一段剛好講到先不提的，另一段照樣在
            const lifeLine = aiSelf ? "" : buildLifePromptLine(character.id, "chat", ctx.now.getTime(), ctx.history);
            return [goalsLine, lifeLine].filter(Boolean).flatMap(quiet);
        }
        case "wallet": {
            const walletLine = aiSelf ? "" : buildWalletPromptLine(character.id);
            return walletLine ? [walletLine] : [];
        }
        case "mood": {
            const moodLine = buildMoodPromptLine(character.id, now.getTime());
            // 吵架、受傷、很感動之後還留著的那份，照時間慢慢淡
            const feeling = buildFeelingLine(character.id, character.name, historyForPrompt, now.getTime(), text => quiet(text).length > 0);
            return [moodLine, feeling].filter(Boolean);
        }
        case "offlineBridge": {
            // 線上線下互通：帶上最近一次線下的正文片段，切回聊天的第一輪加提示
            const noMeeting = aiSelf || offlineNoMeeting(character.id);
            return [...buildOfflineBridgeMessages({
                sessionId: session.id,
                characterId: character.id,
                history: historyForPrompt,
                now,
                userName,
                charName: character.name,
                noMeeting,
            })];
        }
        case "rhythm": {
            // 此刻的節奏：對方這輪的長短、情緒、連發和前幾輪比有明顯變化才帶（本機計算，最多兩點）
            if (onlinePrivate(ctx)) return privateHints(ctx).of("rhythm");
            const rhythm = buildRhythmHint(withoutUnseenRetractions(historyForPrompt), character.name);
            return rhythm ? [rhythm] : [];
        }
        case "opener": {
            // 他最近幾輪一直用同一個說法、同一句起頭時，點出來請他別再用（沒重複就不帶）
            if (onlinePrivate(ctx)) {
                const pace = privateHints(ctx).of("pace").join("");
                return [privateHints(ctx).of("saying").join(""), pace && pace + PACE_OWN_LIMITS].filter(Boolean);
            }
            const opener = buildOpenerHint(withoutUnseenRetractions(historyForPrompt), { skip: [...topicSkip(ctx), ...restedFor(ctx).map(item => item.word)], openerOnly: ctx.isOfflineMode, covered: word => isStateTalk(word, repeatedStates(historyForPrompt, { now: now.getTime() })) });
            // 每輪都一樣幾則、每則都是工整長句：他會照自己前面的樣子接，有犯才點（通話另外有句數規則）
            const count = replyCountOf(loadChatSessions().find(item => item.id === session.id) ?? session);
            const pace = ctx.isCall ? "" : buildPaceHint(withoutUnseenRetractions(historyForPrompt), { fixedCount: count.limited && count.min === count.max });
            return [opener, pace].filter(Boolean);
        }
        case "followUp": {
            if (onlinePrivate(ctx) && privateHints(ctx).serious) return []; // 她在認真說事：不岔去問別的
            // 接續上次：隔了一段時間她才回來，空白前她說過要去做的事，可以問後來怎麼樣（便利貼已記著的不重複）
            const followUp = buildFollowUpLine(historyForPrompt, userName, ctx.pins ?? "");
            return followUp && !repeatsHeldTopic(ctx, followUp) ? quiet(followUp) : [];
        }
        case "proactiveFollowUp": {
            if (!ctx.proactiveTurn || ctx.groupAftertalk || ctx.saidWake) return [];
            const proactiveFollowUp = buildProactiveFollowUpLine(historyForPrompt, userName, now.getTime(), ctx.pins ?? "");
            return proactiveFollowUp ? quiet(proactiveFollowUp) : [];
        }
        case "usedOpenings": {
            // 他前幾次先開口的第一則：讓他換個樣子。她說過不要提的字不再貼一次
            if (!ctx.proactiveTurn || ctx.groupAftertalk) return [];
            const used = usedOpeningsText(historyForPrompt, text => restedFor(ctx).some(item => text.includes(item.word)));
            return used ? [used] : [];
        }
        case "hisLetter": {
            if (!ctx.mayWriteLetter || ctx.proactiveTurn || ctx.isCall) return [];
            const offer = hisLetterOffer(character.id, userName, {
                his: [character.persona, character.personality].filter(Boolean).join("\n"),
                hers: [userIdentity?.bio, userIdentity?.customSettings].filter(Boolean).join("\n"),
            }, now.getTime());
            return offer ? [offer] : [];
        }
        case "personaAnchor":
            // 回話前的人設提醒：緊貼最新訊息，從角色卡與關係設定自動摘；用詞和口氣接在一起，放在整包最後面
            return [[buildPersonaAnchor({
                character,
                userName,
                aiSelf,
                aiSelfModel: aiSelf ? resolveAiSelfModelName(character.id) : undefined,
                conflict: isChatHeated(historyForPrompt) || countRecentApologies(historyForPrompt) >= 2,
                alreadySaid: state.realWorldMessage,
                call: ctx.isCall,
                serious: onlinePrivate(ctx) && privateHints(ctx).serious,
                stickers: privateStickerRule(loadCustomStickers(character.id).map(sticker => sticker.name),
                    list => state.llmMessages.some(message => typeof message.content === "string" && message.content.includes(`表情包：${list}`))),
            }), chatTone()].filter(Boolean).join("\n\n")];
    }
}

/**
 * 私聊組裝後接在聊天紀錄後面的各段（由遠到近）：拉黑狀態、見面邀請卡、備註、現實世界、便利貼、線下每輪提醒、
 * 此刻、內心、目標、錢包、心情、線下銜接、節奏、開頭、接續、回話前提醒。
 * skip 的段落不放；placeholder 有回傳的段落改放佔位訊息（微信雲端回覆到點再填）。
 */
export function appendPrivateChatTail(
    llmMessages: LLMMessage[],
    ctx: PrivateChatTailContext,
    opts?: { skip?: ReadonlySet<PrivateChatTailKey>; placeholder?: (key: PrivateChatTailKey) => LLMMessage | null },
): void {
    const { session, isOfflineMode, resolvedAppId, userIdentity, promptTimeContext } = ctx;
    const state: PrivateChatTailState = { llmMessages, realWorldMessage: "" };
    const emit = (key: PrivateChatTailKey) => {
        if (opts?.skip?.has(key)) return;
        const placeholder = opts?.placeholder?.(key);
        if (placeholder) {
            llmMessages.push(placeholder);
            return;
        }
        for (const content of renderPrivateChatTailSection(key, ctx, state)) llmMessages.push({ role: "system", content });
    };
    const onlineChat = !session.isGroup && !isOfflineMode && resolvedAppId === "chat";
    if (!session.isGroup) emit("blacklist");
    if (onlineChat && !ctx.isCall) {
        emit("meetingInvite");
        emit("remark");
    }
    // 現實世界：放在「此刻」段前（此刻段下面才推），所有非群聊模式都放；已有就不重複。
    // 前面系統訊息已經講過的設定行（線下格式帶的關係、見面）不再講；預設已寫了同一個時區的現在時間，就不再寫「對方那邊現在是」
    if (!session.isGroup && !opts?.skip?.has("realWorld")) {
        let lines = dropLinesAlreadySent(ctx.realWorldLines, llmMessages);
        const userTz = normalizeTimeZone(loadRealWorldSettings().user.timeZone);
        const timeShown = !ctx.characterEra && userTz === promptTimeContext.systemTimeZone
            && llmMessages.some(m => m.role === "system" && typeof m.content === "string" && m.content.includes(promptTimeContext.systemTime));
        if (timeShown) lines = lines.filter(line => !line.startsWith(`${userIdentity?.name?.trim() || "對方"}那邊現在是：`));
        state.realWorldMessage = composeRealWorldMessage(lines, ctx.realWorldBlocks);
        insertRealWorldMessage(llmMessages, state.realWorldMessage, (content): LLMMessage => ({ role: "system", content }));
    }
    // 便利貼放在現實世界之後、線下每輪提醒與此刻之前（每輪提醒要在最後）
    emit("pins");
    if (!session.isGroup && isOfflineMode) {
        emit("restedTopics");
        emit("corrections");
        emit("offlineReminder");
    }
    if (onlineChat) {
        // 活人感：緊貼最新訊息的「此刻」與上一輪內心；只讀已載入的歷史與本機設定，不增加請求
        try {
            emit("now");
            // 通話也帶：內心由通話畫面收起來另外顯示，不會唸出來
            emit("innerCarry");
            emit("innerRule");
            emit("goals");
            emit("wallet");
            emit("mood");
        } catch { /* 活人感段落失敗不影響回覆 */ }
        try {
            emit("offlineBridge");
        } catch { /* 線下銜接失敗不影響回覆 */ }
        try {
            emit("rhythm");
            emit("opener");
        } catch { /* 節奏提示失敗不影響回覆 */ }
        try {
            emit("followUp");
            emit("proactiveFollowUp");
            emit("usedOpenings");
        } catch { /* 接續提示失敗不影響回覆 */ }
        try {
            emit("hisLetter");
        } catch { /* 寫信那段失敗不影響回覆 */ }
        try {
            emit("restedTopics");
        } catch { /* 先不要提的事讀不到不影響回覆 */ }
        emit("corrections");
        try {
            emit("personaAnchor");
        } catch { /* 提醒失敗不影響回覆 */ }
    }
}

const SCHEDULE_TAG = /^(\s*<(?:follow_up|timed_wake|proactive_wake|idle_reconnect|period_care|group_aftertalk)[a-z_]*>)/;
/** 他先開口的那一輪：排程說明占用了使用者的欄位（有的服務一定要由使用者收尾），寫明那不是她說的話 */
function markScheduleNotUser(messages: LLMMessage[], userName: string): void {
    for (const message of messages) {
        if (message.role !== "user" || typeof message.content !== "string" || !SCHEDULE_TAG.test(message.content)) continue;
        message.content = message.content.replace(SCHEDULE_TAG, `$1\n（這段是系統排程，不是${userName}說的話。${userName}還沒有新的訊息，禁止當成${userName}剛來找你或催你。）`);
    }
}

/** 他之前自己約好要傳的：想說的那件事她後來喊停了，就照常找她、不帶那件（使用者自己預約的不動） */
function wakeIntentFor(characterId: string, options: ChatPromptBuildOptions | undefined, history: ChatMessage[]): string | undefined {
    const intent = options?.timedWakeIntent;
    if (!intent || !options?.appTags?.includes("timed_wake")) return intent;
    return updateRestedTopics([characterId], history).some(item => intent.includes(item.word)) ? "想跟對方說說話，聊別的事" : intent;
}

export async function buildChatPromptMessages(
    session: ChatSession,
    history: ChatMessage[],
    options?: ChatPromptBuildOptions,
): Promise<{
    llmMessages: LLMMessage[];
    character: Character;
    config: ApiConfig;
    preset: PresetConfig | null;
    regexes: RegexConfig[];
    userIdentity: ReturnType<typeof resolveUserIdentity>;
    toolsEnabled: boolean;
    /** 私聊後段的組裝材料：雲端冷場連發要按之後的時刻重算「此刻」（lib/push-idle-chain.ts）；群聊沒有 */
    privateTail?: PrivateChatTailContext;
}> {
    await nextPaint(); // 先讓「輸入中」畫出來
    // 設定頁可能在聊天室仍掛載時更新會話物件。每次組裝提示詞都重新讀取落庫狀態，
    // 避免拉黑/解除拉黑剛切換後仍使用進入聊天室時的舊 session 快照。
    session = loadChatSessions().find(item => item.id === session.id) ?? session;
    const chars = loadCharacters();
    const character = chars.find(c => c.id === session.contactId);
    if (!character) throw new ChatEngineError(`Character not found: ${session.contactId}`);

    const resolvedAppId = options?.appId ?? "chat";
    const bindings = loadBindingConfig();
    const activeSlot = resolveBinding(bindings, character.id, resolvedAppId);

    // 自訂 App 指定了模型就照它（跟多人生成同一套），沒指定照使用者的綁定
    const apiConfigId = options?.apiConfigId || activeSlot.apiConfigId;
    if (!apiConfigId) {
        throw new ChatEngineError(NO_API_MESSAGE);
    }

    const apiConfigs = loadApiConfigs();
    const config = apiConfigs.find(c => c.id === apiConfigId);
    if (!config) throw new ChatEngineError(BOUND_API_GONE_MESSAGE);

    const presets = loadPresets();
    let preset = activeSlot.presetId ? presets.find(p => p.id === activeSlot.presetId) || null : null;
    if (!preset) preset = presets.find(p => p.builtIn) ?? null;
    const promptProfile = options?.promptProfile;
    if (preset && promptProfile) {
        preset = applyCustomPromptProfileToPreset(preset, promptProfile);
    }

    const allWorldBooks = loadWorldBooks();
    const extraWorldBookIds = options?.extraWorldBookIds ?? [];
    const worldBookIds = [...new Set([...(activeSlot.worldBookIds || []), ...extraWorldBookIds])];
    const worldBooks = promptProfile?.enableWorldBooks === false
        ? []
        : worldBookIds.map(id => allWorldBooks.find(w => w.id === id)).filter(Boolean) as typeof allWorldBooks;

    const allRegexes = loadRegexes();
    const regexes = promptProfile?.enableRegexes === false
        ? []
        : (activeSlot.regexIds || []).map(id => allRegexes.find(r => r.id === id)).filter(Boolean) as typeof allRegexes;

    const userIdentity = resolveUserIdentity(character.id, resolvedAppId);
    const attachedImages = config.enableImageRecognition === true ? options?.attachedImages : undefined;
    const historyForPrompt: ChatMessage[] = attachedImages?.length
        ? [
            ...history,
            ...attachedImages.map((imageUrl, index): ChatMessage => ({
                id: `video-frame-${Date.now()}-${index}`,
                sessionId: session.id,
                role: "user",
                content: "",
                status: "sent",
                createdAt: new Date().toISOString(),
                mediaType: "image",
                mediaUrl: imageUrl,
                mediaData: { label: "視訊通話當前畫面" },
            })),
        ]
        : history;

    const now = resolvePromptNow(options?.now);
    // 排程送出（雲端兜底）時「現在」在未來：天氣、一起聽是此刻的資訊，不帶
    const futureNow = isFuturePromptNow(options?.now);
    // 本體模式：他是 AI 本人，沒有自己的時區與日程，只用手機時間。
    const aiSelf = !session.isGroup && isAiSelfCharacter(character.id);
    const promptTimeContext = buildCharacterTimeContext(aiSelf ? undefined : character.timeZone, now);
    // 虛擬曆（僅平行、架空且私聊）：他看到的日期與時辰換成紀年；其餘照現實時間
    const characterEra = aiSelf || session.isGroup ? null : resolveCharacterEra(character.id);
    const baseTimestampOptions = getPromptTimestampOptionsForTimeContext(promptTimeContext);
    const promptTimestampOptions = characterEra ? { ...baseTimestampOptions, era: characterEra } : baseTimestampOptions;
    const memConfig = loadMemoryConfig();
    const isOfflineMode = options?.appTags?.includes("offline") === true;
    const promptTimeAware = resolvePromptTimeAware(loadChatAppSettings().timeAware);
    const hasNowBlock = !session.isGroup && !isOfflineMode && resolvedAppId === "chat" && promptTimeAware;
    promptTimeContext.timeContext = privateChatTimeContextText(promptTimeContext, { character, characterEra, hasNowBlock, now });
    // 前景這一輪重新定位（最多等約 5 秒，跟下面的記憶檢索同時跑）；角色看不到、排程、快照、自訂 App 任務都不定位
    const wantsTurnLocation = !session.isGroup && !options?.noLiveLocation && !options?.snapshotForLater && !futureNow && !options?.preview
        && !promptProfile && !resolvedAppId.startsWith("custom_app:");
    const turnLocationPromise = wantsTurnLocation ? locationForTurn(character.id).catch(() => null) : Promise.resolve(null);
    const effectiveAppTags = mergeAppTags(options?.appTags, promptProfile?.appTags, resolvedAppId);
    const toolsAllowed = options?.toolsAllowed !== false && !isOfflineMode;
    const enabledTools = toolsAllowed ? getEnabledTools(resolvedAppId) : [];
    const toolsEnabled = enabledTools.length > 0
        && (options?.forceEnableTools === true || presetIncludesToolsMacro(preset, resolvedAppId, effectiveAppTags));
    const usesNativeActions = Boolean(toolsEnabled && nativeToolProtocolForConfig(config));
    const shortTerm = prepareShortTermContext(character.id, resolvedAppId, {
        history: historyForPrompt,
        includeDirectChatEntries: isOfflineMode,
        includeReading: !session.isGroup && resolvedAppId === "chat",
        includeNativeToolHistory: usesNativeActions,
        excludeOfflineSessionId: options?.excludeOfflineSessionId,
        promptTimestampOptions,
    });
    const { recentBlocks, wbActivationContext } = shortTerm;
    // 線下：超過短期範圍、整段送不到的那幾輪換成它們自己的摘要（總量照設定的上限；已整理進長期記憶的、自訂「最近幾則」的不補）
    const summarizedAt = isOfflineMode ? summarizedMark([character.id]) : null;
    const offlineSummaryRx = new RegExp(`<(${[...new Set([preset?.story_summary_tag?.trim() || "summary", "summary"])].map(tag => tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})>([\\s\\S]*?)</\\1>`, "i");
    const folded = isOfflineMode && !session.isGroup && resolveContextRangeMode(memConfig) !== "manual"
        ? foldDroppedTurns({
            history: historyForPrompt,
            kept: shortTerm.truncatedHistory,
            items: shortTerm.unifiedRecentItems,
            budget: memConfig.shortTermTokenBudget,
            summaryOf: msg => msg.role === "assistant" && !(summarizedAt && compareTime(msg.createdAt, summarizedAt) <= 0) ? offlineSummaryRx.exec(msg.content)?.[2] : undefined,
            quoteOf: msg => summarizedAt && compareTime(msg.createdAt, summarizedAt) <= 0 ? undefined : keptWords(msg, userIdentity?.name ?? "使用者"),
            title: "【這次線下更早發生過的事（摘要，舊到新）】",
        })
        : null;
    const truncatedHistory = folded?.kept ?? shortTerm.truncatedHistory;
    const unifiedRecentItems = folded?.items ?? shortTerm.unifiedRecentItems;
    const promptHistory = applyVisionImagePromptLimit(
        foldOldToolResults(truncatedHistory),
        resolveVisionImagePromptLimit(session),
    );

    if (config.enableImageRecognition) {
        await prepareVisionHistory(promptHistory, { large: !options?.snapshotForLater && !options?.noLiveLocation, maxImages: videoFrameLimit(config) });
    }

    // 他先開口的這一輪（冷場重連、追問、稍後聯絡、固定時間、經期關心）：不接「點生成續寫」的防胡言亂語提示，改帶接續她上次說要做的事
    const proactiveTurn = (options?.followUpCount ?? 0) > 0
        || options?.timedWakeElapsedMinutes != null
        || Boolean(options?.periodCareContext)
        || Boolean(options?.groupAftertalk)
        || Boolean(options?.saidWake)
        || (effectiveAppTags ?? []).some(tag => tag === "idle_wake" || tag === "timed_wake" || tag === "user_timed_wake" || tag === "period_care");
    if (!options?.preview) noteTalk(session.id, character.id, { history });
    const [memResults, coreResults, musicLocal, musicCloud] = await Promise.all([
        (options?.preview ? recallForPreview : retrieveMemoriesForPrompt)(character.id, wbActivationContext, memConfig, { history: historyForPrompt, participantNames: [character.name, userIdentity?.name], answeringNow: !proactiveTurn && !options?.snapshotForLater }).catch(() => null),
        retrieveCoreMemoriesForPrompt(character.id, memConfig).catch(() => null),
        buildMusicLocalMacro(),
        buildMusicCloudMacro(),
    ]);

    const groupTopicText = quietFor(character.id)(buildCharacterGroupTopicText(character.id, historyForPrompt, now.getTime()));
    // 平常聊天、他在回話時，隔一陣子多帶一件他自己想起的舊事
    const mayRecall = !session.isGroup && resolvedAppId === "chat" && !isOfflineMode && !proactiveTurn && !promptProfile && !options?.snapshotForLater && !futureNow;
    const recalled = mayRecall ? await pickSpark({ characterId: character.id, history: historyForPrompt, now: Date.now(), peek: Boolean(options?.preview), load: async () => withoutRetracted(await loadMemoryEntriesByType(character.id, "long_term"), changedMessages(character.id), true) }).catch(() => null) : null;
    const spark = recalled && !memResults?.some(entry => entry.id === recalled.id) ? recalled : null;
    const longTermMemories = [memResults ? formatLongTermMemories(memResults) : "", groupTopicText, spark ? sparkBlock(formatLongTermMemories([spark])) : "", memResults?.length || spark ? MEMORY_USE_NOTE : ""].filter(Boolean).join("\n");
    // 便利貼（有時效、這幾天要記得的事）：私聊時不放在開頭的核心記憶裡，改貼在最新訊息旁（約兩萬字外容易被忽略）
    const pinsEntry = coreResults?.find(entry => entry.id.startsWith("mem_pins_"));
    const pinsNearLatest = !session.isGroup && resolvedAppId === "chat" && Boolean(pinsEntry);
    const coreMemories = coreResults ? formatCoreMemories(pinsNearLatest ? coreResults.filter(entry => entry !== pinsEntry) : coreResults) : "";
    if (!options?.preview) {
        recordMemoryUsage(session.id, character.id, memResults, coreResults, undefined, { history, also: spark });
        // 她說取消了的約定，他自己排的那項先標成已取消，下面讀到的日程才是新的
        settleCancelledPlans(character.id);
    }
    const scheduleSummary = aiSelf ? "" : withRecentTogether(character.id, isOfflineMode ? buildGroupMemberSchedule(character.id, now, { scene: true }) : buildCalendarScheduleMarker("character", character.id, characterWeekStart(character.id, now)), now);
    const scheduledNow = privateChatCurrentSchedule(character.id, now, { aiSelf, hasNowBlock });
    const currentSchedule = isOfflineMode && !aiSelf ? sceneCurrentSchedule(character.id, now, scheduledNow, historyForPrompt.some(msg => msg.role === "assistant" && !msg.isRetracted)) : scheduledNow;
    const musicOnlineHint = isNeteaseConfigured() ? "- 你可以推薦任何歌曲，系統會線上搜尋並播放。不侷限於使用者本地音樂庫。\n" : "\n";
    const pluginPrompt = await runChatPluginTransform("prompt.system", {
        sessionId: session.id,
        isGroup: !!session.isGroup,
        characterId: character.id,
        hint: buildChatPluginPromptFragments(session.id),
    });
    const pluginPromptHint = pluginPrompt.hint?.trim() ? `\n\n### 擴充套件外掛\n${pluginPrompt.hint.trim()}\n` : "";
    const customAppTask = Boolean(promptProfile) || resolvedAppId.startsWith("custom_app:");
    // 預覽不重新定位：這幾分鐘內定過位就照那次的
    const known = options?.preview ? getLocationResult() : null;
    const turnLocation = known && known.kind !== "fail" && Date.now() - known.at <= TURN_STALE_MS ? known : await turnLocationPromise;
    const { realWorldLines, realWorldBlocks, nowRealityLines } = buildPrivateChatRealWorldParts({
        session,
        character,
        userIdentity,
        modelName: config.defaultModel,
        includeLocation: !options?.noLiveLocation,
        location: turnLocation,
        timeAware: promptTimeAware,
        hasNowBlock,
        now,
        // 自訂 App 任務、送出時刻未知的快照：只帶不常變的設定行，所在地、天氣、節假日不帶
        noLive: customAppTask || Boolean(options?.snapshotForLater),
        customAppTask,
        // 排程送出或晚點才送的快照，那時一起聽／一起看早就換了，不帶
        sharingNow: !futureNow && !options?.snapshotForLater,
        isOfflineMode,
    });
    // 巨集只留富媒體、特效與外掛指令
    const customAppRichMediaDirectives = formatCustomAppChatDirectivesForPrompt() + buildScreenEffectPromptHint() + pluginPromptHint;
    // 原生工具路徑不注入文字版工具清單，但查網頁誠實規則仍要進 prompt，
    // 否則模型拿到 ID/暱稱時容易沒搜尋就假裝看過外部帳號。
    const toolsPrompt = !toolsEnabled
        ? ""
        : usesNativeActions
            ? webBrowsingRules(enabledTools)
            : formatToolsForPrompt(enabledTools);
    const languageClues = { speakers: [character], user: userIdentity, books: worldBooks, history: historyForPrompt };
    const chatBilingualInstruction = !session.isGroup
        ? slimBilingualRule(buildChatBilingualInstruction(session.bilingualTranslationEnabled !== false, "single", session.bilingualTranslationPrompt), "chat", languageClues)
        : "";
    // 狀態區宏：按會話配置解析（native=原文/off=空/custom=契約）；群聊條目不含宏，不受影響
    const statusRegionCfg = getStatusRegionConfig(session.id);
    const offlineBilingualInstruction = !session.isGroup
        ? slimBilingualRule(buildOfflineBilingualInstruction(
            session.bilingualTranslationEnabled !== false,
            "single",
            session.offlineBilingualTranslationPrompt,
        ), "offline", languageClues)
        : "";

    const llmMessages = assemblePromptPayload({
        character,
        history: promptHistory,
        preset,
        worldBooks,
        regexes,
        userIdentity,
        appId: resolvedAppId,
        appTags: effectiveAppTags,
        initialStateValues: getLatestCharacterStateValues(character.id),
        followUpCount: options?.followUpCount,
        followUpDelay: options?.followUpDelay === undefined ? undefined : Math.max(options.followUpDelay, secondsSinceOwnLast(history, now)),
        timedWakeElapsedMinutes: options?.timedWakeElapsedMinutes,
        timedWakeIntent: wakeIntentFor(character.id, options, history),
        periodCareContext: options?.periodCareContext,
        scheduleSummary,
        currentSchedule,
        coreMemories,
        longTermMemories,
        // 只有呼叫端明確指定才沿用；否則由組裝器掃「目前對話最近幾則 + 其他 App 最近一兩筆」（記憶召回仍用 wbActivationContext）
        worldBookActivationContext: options?.worldBookActivationContext || undefined,
        // 只看你們真的說的話；別的 App 的內容會把沒提到的人一起帶進來
        // 線下剛開始還沒有往來：先看線上最近幾則，接得上剛才在聊的
        worldBookEarlier: isOfflineMode && !session.isGroup ? onlineBefore(character.id, historyForPrompt) : undefined,
        activateAllWorldBooks: options?.activateAllWorldBooks,
        recentBlocks,
        unifiedRecentItems,
        customStickerNames: getCustomStickerNames(character.id),
        customStickerExample: getCustomStickerExample(character.id),
        musicLocal,
        musicCloud,
        musicOnlineHint,
        timeContext: promptTimeContext,
        promptTimestampOptions,
        now: now.getTime(),
        skipAiSelfBlock: true,
        // 線上、線下私聊的後段自己放（會看最新的聊天更新）；自訂 App 任務沒有那一段，由組裝處放
        skipRestedTopics: session.isGroup || isOfflineMode || resolvedAppId === "chat",
        // 跟 appendPrivateChatTail 放「回話前的提醒」的條件一樣（通話也是）
        rulesNearLatest: !session.isGroup && !isOfflineMode && resolvedAppId === "chat",
        enableVision: config.enableImageRecognition,
        timeAware: loadChatAppSettings().timeAware,
        tools: toolsPrompt,
        customAppRichMediaDirectives,
        chatBilingualInstruction,
        statusRegionSection: resolveStatusRegionSection(statusRegionCfg),
        statusRegionExampleLine: resolveStatusRegionExampleLine(statusRegionCfg),
        statusRegionComposition: resolveStatusRegionComposition(statusRegionCfg),
        statusRegionFullExample: resolveStatusRegionFullExample(statusRegionCfg),
        offlineBilingualInstruction,
        offlineSummaryTag: preset?.story_summary_tag?.trim() || "summary",
        offlineStyle: isOfflineMode && !aiSelf ? resolveSessionOfflineStyle(session) : undefined,
        nativeToolHistory: usesNativeActions,
    });
    // 只有線上打字聊天才講打電話；線下、劇情、通話中、自訂 App 都照舊
    const talksCalls = !session.isGroup && !promptProfile && resolvedAppId === "chat" && (!options?.appTags || options.appTags.includes("text"));
    const callPlace = futureNow || options?.snapshotForLater || options?.noLiveLocation ? "cloud"
        : options?.noCalls || session.isBlacklisted || options?.groupAftertalk || effectiveAppTags?.includes("random_visit") ? "none" : "ring";
    const calls = talksCalls ? callLines({ people: [character], history, userName: userIdentity?.name?.trim() || "對方", place: callPlace, proactive: proactiveTurn }) : "";
    // 這一輪撥不出去：預設裡教他撥的那兩段不送
    if (talksCalls && !calls.includes("[我向")) dropCallFormats(llmMessages);
    if (talksCalls) voiceOnlyWhenAsked(llmMessages, [character]); // 設定 › 主動功能「自己傳語音」
    const avatarChangeIntent = !session.isGroup
        ? findUserAvatarChangeIntent(historyForPrompt, session.id, character.id)
        : null;
    const privateTail: PrivateChatTailContext = {
        session,
        character,
        userIdentity,
        history: historyForPrompt,
        memories: longTermMemories,
        now,
        aiSelf,
        characterEra,
        promptTimeContext,
        isOfflineMode,
        resolvedAppId,
        pins: pinsNearLatest && pinsEntry ? quietFor(character.id)(pinsEntry.content) || null : null,
        realWorldLines,
        realWorldBlocks,
        nowRealityLines,
        statusRegionMode: statusRegionCfg.mode,
        proactiveTurn,
        corrections: session.isGroup || proactiveTurn || options?.snapshotForLater || promptProfile ? [] : correctionLines(historyForPrompt, character.id, hitsIn(character.id, [...(memResults ?? []), ...(coreResults ?? [])])),
        lookup: session.isGroup || isOfflineMode || proactiveTurn || options?.snapshotForLater || promptProfile || !toolsEnabled ? "" : lookupLine(history, enabledTools),
        sharp: !session.isGroup && !isOfflineMode && !promptProfile && !options?.snapshotForLater && sharpStreak(history) ? sharpLine() : "",
        calls,
        groupAftertalk: Boolean(options?.groupAftertalk),
        saidWake: Boolean(options?.saidWake),
        noLiveNow: Boolean(options?.snapshotForLater),
        forLater: Boolean(options?.snapshotForLater),
        ...(options?.preview ? { preview: true } : {}),
        isCall: effectiveAppTags?.some(tag => tag === "voice" || tag === "video") === true,
        // 最後說話的是她才算在回她：點生成續寫、系統事件觸發的都不附
        mayWriteLetter: options?.mayWriteLetter === true && !promptProfile
            && historyForPrompt.filter(message => message.role === "user" || message.role === "assistant").slice(-1).some(isRealUserHistoryMessage),
    };
    // 晚點才送的訊息早就備好了，裡面還是舊的約定：重新準備（只重傳，不呼叫模型）
    if (!options?.preview && privateTail.corrections?.length && typeof window !== "undefined" && typeof CustomEvent !== "undefined") window.dispatchEvent?.(new CustomEvent(RESTED_TOPICS_CHANGED_EVENT, { detail: { characterIds: [character.id] } }));
    if (options?.groupAftertalk) llmMessages.push({ role: "user", content: options.groupAftertalk });
    if (options?.saidWake) llmMessages.push({ role: "user", content: options.saidWake });
    if (proactiveTurn) markScheduleNotUser(llmMessages, userIdentity?.name?.trim() || "對方");
    if (options?.paceMarks && !session.isGroup && !isOfflineMode && resolvedAppId === "chat" && !promptProfile && !privateTail.isCall) {
        if (simulatesTyping(session.id)) llmMessages.push({ role: "system", content: buildPaceRule(character.name) });
    }
    // 則數範圍：雲端代發的主動訊息收不到快慢標記，但她設的則數一樣要照
    if ((options?.paceMarks || proactiveTurn) && !session.isGroup && !isOfflineMode && resolvedAppId === "chat" && !promptProfile && !privateTail.isCall) {
        const countRule = buildReplyCountRule(session.id);
        if (countRule) llmMessages.push({ role: "system", content: countRule });
    }
    // 語音條的字就是這次寫的，收到後直接唸：怎麼唸的標記、「只限語音」的世界書都在這裡帶，註明只用在語音條
    if (options?.paceMarks && !proactiveTurn && !session.isGroup && !isOfflineMode && resolvedAppId === "chat" && !promptProfile && !privateTail.isCall) {
        const toneRule = buildToneRule(resolveVoiceConfig(character.id));
        if (toneRule) llmMessages.push({ role: "system", content: toneRule });
    }
    if ((options?.voiceBooks || options?.paceMarks) && !session.isGroup && !isOfflineMode && resolvedAppId === "chat" && !promptProfile && !privateTail.isCall && resolveVoiceConfig(character.id)?.enableTTS) {
        const note = buildVoiceBookNote([{ character, worldBooks }], { place: proactiveTurn ? "proactive" : "private", history: promptHistory, userName: userIdentity?.name, activation: options?.worldBookActivationContext, cross: "" });
        if (note) llmMessages.push({ role: "system", content: note });
    }
    // 回她的時候偶爾可以自己傳語音條；他主動找她、線下、通話、群聊都不加
    if (options?.paceMarks && !proactiveTurn && !session.isGroup && !isOfflineMode && resolvedAppId === "chat" && !promptProfile && !privateTail.isCall && resolveVoiceConfig(character.id)?.enableTTS && mayVoiceOnHisOwn(character.id)) {
        const rule = buildVoiceSometimesRule(historyForPrompt, aiSelf);
        if (rule) llmMessages.push({ role: "system", content: rule });
    }
    // 跟快慢一樣只在手機自己收得到的回覆才請他記（雲端代回、通話、線下都不附）；看不出有情緒也不附
    if (options?.paceMarks && !session.isGroup && !isOfflineMode && resolvedAppId === "chat" && !promptProfile && !privateTail.isCall) {
        const feelingRule = buildFeelingRule(character.id, historyForPrompt, now.getTime());
        if (feelingRule) llmMessages.push({ role: "system", content: feelingRule });
    }
    appendPrivateChatTail(llmMessages, privateTail);
    if (avatarChangeIntent) {
        llmMessages.push({
            role: "system",
            content: [
                "使用者在本輪發送了圖片，並表達或暗示希望你把它換成自己的頭像。",
                "請結合你的人設與關係自主決定是否更換，不要機械接受。",
                "如果願意採用，必須在本次自然回覆的末尾輸出且只輸出一次控制標記：[接受頭像推薦]。",
                "如果不願採用，必須在回覆末尾輸出：[拒絕頭像推薦]。",
                "控制標記不會展示給使用者；不要解釋標記，也不要把它寫進程式碼塊。",
            ].join("\n"),
        });
    }
    if (promptProfile?.output === "plain_text") {
        llmMessages.push({
            role: "system",
            content: "本次自訂 App AI 任務只輸出純文字結果。不要輸出聊天富媒體指令、狀態面板、內心想法、XML 包裹或 Markdown 程式碼塊。",
        });
    } else if (promptProfile?.output === "json") {
        llmMessages.push({
            role: "system",
            content: "本次自訂 App AI 任務只輸出嚴格 JSON。不要輸出 Markdown 程式碼塊、解釋文字或聊天富媒體指令。",
        });
    }
    // 線下不接：那段要求「只回一句簡短的話」，跟線下的篇幅與格式打架
    if (!proactiveTurn && !isOfflineMode) appendEmptyGenerateGuardMessage(llmMessages, config, historyForPrompt, effectiveAppTags);
    // 用詞和口氣：線上接在回話前的提醒後面，線下接在這一輪的寫法後面；後面又接了別的就移到最後
    withChatTone(llmMessages);
    if (isOfflineMode) tidyOfflineMessages(llmMessages, { char: character.name, user: userIdentity?.name || "使用者" });
    if (options?.rewriteNote) llmMessages.push({ role: "system", content: options.rewriteNote });
    slimChatPrompt(llmMessages, { blacklisted: session.isBlacklisted === true });
    if (!isOfflineMode && !promptProfile && effectiveAppTags?.includes("text")) tidyChatMessages(llmMessages, { char: character.name, user: userIdentity?.name || "使用者" });
    if (!promptProfile && effectiveAppTags?.some(tag => tag === "voice" || tag === "video")) tidyCallMessages(llmMessages, { char: character.name, user: userIdentity?.name || "使用者" });
    tidyWording(llmMessages, { char: character.name, user: userIdentity?.name || "使用者" });
    measurePromptSplit(llmMessages, character.name);

    return { llmMessages, character, config, preset, regexes, userIdentity, toolsEnabled, privateTail: session.isGroup ? undefined : privateTail };
}

export type ChatCompletionCallbacks = {
    onTextPart?: (text: string, senderInfo?: {
        characterId: string;
        characterName: string;
        responseRoundId?: string;
        editableResponseText?: string;
    }, options?: {
        responseBatchId?: string;
        rawResponseText?: string;
    }) => void | Promise<void>;
    /** 流式生成增量回調（僅在開啟流式生成時觸發）：每到達一段原文增量就呼叫一次，
     *  由 UI 層累積後做預覽淨化顯示。delta 為原始增量（可能含未閉合的富媒體/工具標籤）。 */
    onStreamDelta?: (delta: string) => void | Promise<void>;
    /** error：失敗說明背後的原始錯誤 */
    onToolNotice?: (notice: string, error?: unknown) => void;
    /** 正在上網查：畫面顯示「正在查…」，他回話後收掉；不存進聊天 */
    onLookup?: () => void;
    /** 收到一半斷線：先觸發這個，接著 onTextPart（群聊是回傳值）交出已收到的那段；之後不會再送請求 */
    onInterrupted?: () => void;
    onToolResult?: (content: string, options?: { toolExecutionId?: string }) => void;
    /** 每輪 LLM 呼叫解析出思維鏈（reasoning）時觸發，先於該輪 onTextPart */
    onReasoning?: (text: string) => void;
    onToolAssistantTurn?: (content: string, options?: {
        responseBatchId?: string;
        responseRoundId?: string;
        senderCharacterId?: string;
        senderName?: string;
    }) => void;
    onToolExecution?: (results: ToolResult[], historyContent?: string, options?: { toolExecutionId?: string }) => void;
    onNativeToolAssistantTurn?: (turn: {
        content: string;
        rawContent: string;
        reasoning?: string;
        openRouterReasoningDetails?: unknown[];
        toolCalls: LlmToolCall[];
    }) => void | Promise<void>;
    onNativeToolResult?: (entry: {
        toolCallId: string;
        name: string;
        content: string;
        toolExecutionId?: string;
    }) => void;
};

export type OfflineChatCompletionResult = ParsedOfflineResponse & {
    model: string;
    presetName: string;
    /** 模型思維鏈（reasoning）內容，供線下記錄展示 */
    reasoning?: string;
    /** 收到一半斷線，正文只有前面那段 */
    interrupted?: boolean;
    /** 寫到長度上限或被過濾停住，正文沒寫完 */
    cut?: LlmCut;
};

/** 斷線留下的那段：去掉尾巴沒寫完的標籤；去掉後什麼都不剩就照一般失敗處理。 */
export function keepPartialReply(text: string, thinkingTag?: string): string {
    const kept = trimPartialReply(text, thinkingTag);
    if (!kept.trim()) throw new ChatEngineError("連線中斷，還沒收到內容，請重試。");
    return kept;
}

/** 線下格式：<content> 還沒收尾就斷線的，補上結尾讓正文讀得出來。 */
export function keepPartialOffline(text: string, thinkingTag?: string): string {
    const kept = keepPartialReply(text, thinkingTag);
    return /<content>/i.test(kept) && !/<\/content>/i.test(kept) ? `${kept}\n</content>` : kept;
}

/** 線下正文還沒收尾就被長度上限或過濾停住：補上結尾、標成沒寫完；正文一個字都沒有就當失敗。正文寫完、只斷在摘要的不算。 */
export function closeCutOffline(text: string, finishReason: string | undefined, thinkingTag?: string): { text: string; cut?: LlmCut } {
    const cut = llmCutReason(finishReason);
    if (!cut || /<\/content>/i.test(text)) return { text };
    const kept = trimPartialReply(text, thinkingTag);
    let body = kept.replace(/<\/?content>/gi, "");
    for (const tag of new Set(["thinking", "thought", "think", thinkingTag || "thinking"])) body = stripOnlineThinkingTag(body, tag);
    if (!body.trim()) {
        throw new ChatEngineError(`${LLM_CUT_MESSAGES[cut]}，正文還沒寫出來。${cut === "length" ? "可以把預設裡的回覆長度上限調高再試。" : ""}`);
    }
    return { text: /<content>/i.test(kept) ? `${kept}\n</content>` : kept, cut };
}

export async function generateOfflineChatCompletion(
    session: ChatSession,
    history: ChatMessage[],
    options?: { signal?: AbortSignal; onStreamDelta?: (delta: string) => void; rewriteNote?: string },
): Promise<OfflineChatCompletionResult> {
    const { llmMessages, character, config, preset, regexes, userIdentity } = await buildChatPromptMessages(
        session,
        history,
        {
            appTags: ["chat", "offline"],
            excludeOfflineSessionId: session.id,
            rewriteNote: options?.rewriteNote,
        },
    );
    notePromptSent(llmMessages);
    noteOfflineFocus(session.id, llmMessages, character.name, userIdentity?.name?.trim() || "對方");
    const summaryTag = preset?.story_summary_tag?.trim() || "summary";
    const thinkingTag = preset?.thinking_tag?.trim() || "thinking";
    const offlineTagEnabled = preset?.offline_thinking_enabled === true;
    let reasoning = "";
    let finishReason: string | undefined;
    const meta = { characterName: character.name, userName: userIdentity?.name };
    const requestOptions = {
        appTags: ["chat", "offline"],
        debugSessionId: session.id,
        signal: options?.signal,
        onReasoning: (t: string) => { reasoning = t; },
        onFinishReason: (reason: string | undefined) => { finishReason = reason; },
    };
    let rawOutput: string;
    let interrupted = false;
    if (isSessionStreamingEnabled(session, false) && options?.onStreamDelta) {
        // 線下流式：正文邊生成邊通過 onStreamDelta 交給 UI 做即時預覽；
        // 摘要補提仍走整段請求（輸出短，無需流式）。
        const streamResult = await sendLLMStreamRequest(config, preset, llmMessages, regexes, meta, {
            appId: "chat",
            appTags: ["chat", "offline"],
            debugSessionId: session.id,
            signal: options?.signal,
            keepPartial: true,
            onFinishReason: requestOptions.onFinishReason,
        }, {
            onDelta: (text) => options.onStreamDelta?.(text),
            onReasoningDelta: (t) => { reasoning += t; },
        });
        interrupted = streamResult.interrupted === true;
        rawOutput = interrupted ? keepPartialOffline(streamResult.content, thinkingTag) : streamResult.content;
    } else {
        rawOutput = await sendLLMRequest(config, preset, llmMessages, regexes, meta, requestOptions);
    }
    // 剔除預設配置的文本片段（<思考結束> 等殘留標籤），不進入記錄/提示詞
    rawOutput = stripPresetTexts(rawOutput, preset);
    let cut: LlmCut | undefined;
    if (!interrupted) ({ text: rawOutput, cut } = closeCutOffline(rawOutput, finishReason, thinkingTag));
    let parsed = parseOfflineResponse(rawOutput, summaryTag);
    // 思維鏈：預設開啟「線下標籤解析」時從正文提取 <thinking> 標籤；關閉時走模型原生 reasoning（官方預設行為）
    if (offlineTagEnabled) {
        const tagThinking = extractThinkingTag(rawOutput, thinkingTag);
        if (tagThinking) reasoning = tagThinking;
        // 模型漏寫 <content> 時 parseOfflineResponse 兜底把全文當正文，thinking 塊會殘留其中：
        // 這裡統一剝掉，避免思考過程既進思維鏈又出現在正文（預設標籤 thinking 相容 thought）
        let cleanedContent = parsed.content;
        for (const tag of (thinkingTag === "thinking" ? ["thinking", "thought", "think"] : [thinkingTag])) {
            cleanedContent = stripOnlineThinkingTag(cleanedContent, tag);
        }
        parsed = { ...parsed, content: cleanedContent };
    }

    // 摘要缺失時自動補提：只帶最後一輪上下文（系統提示 + 最後一條使用者訊息 + 本次輸出），
    // 要求模型補一段摘要，避免「靜默結束」導致該輪線下記錄沒有摘要、進不了短期記憶事件流。
    // 不重發完整 llmMessages：長對話下 token/延遲成本高，且摘要本來就只針對本輪關鍵事件。
    // 會話裡關了「摘要自動補提」就不再多發這一次請求：漏了就漏了，只調一次 API
    // 斷線只收到一部分時也不補：正文本來就不完整，網路又剛出事
    const MAX_SUMMARY_RETRY = session.offlineSummaryRetry === false || interrupted ? 0 : 1;
    const lastUserMessage = [...llmMessages].reverse().find(m => m.role === "user");
    for (let attempt = 0; attempt < MAX_SUMMARY_RETRY; attempt += 1) {
        if (parsed.summary.trim()) break;
        if (!parsed.content.trim()) break; // 連正文都沒有，補提沒有意義
        const retryMessages: LLMMessage[] = [
            ...(llmMessages[0]?.role === "system" ? [llmMessages[0]] : []),
            ...(lastUserMessage ? [lastUserMessage] : []),
            { role: "assistant", content: rawOutput },
            {
                role: "user",
                content: missingSummaryRequest(summaryTag, character.name, userIdentity?.name || "使用者"),
            },
        ];
        throwIfAborted(options?.signal);
        // 補提請求不帶 onReasoning：避免用補提請求的思維鏈覆蓋主請求已累積的完整思維鏈
        let retryRaw: string;
        try {
            retryRaw = stripPresetTexts(await sendLLMRequest(config, preset, retryMessages, regexes, meta, { ...requestOptions, onReasoning: undefined, onFinishReason: () => {} }), preset);
        } catch (error) {
            // 補摘要失敗不能把已經收到的正文一起丟掉；也不再補第二次
            throwIfAborted(options?.signal);
            console.warn("[Offline] 補摘要失敗，正文照存:", error);
            break;
        }
        const retried = parseOfflineResponse(retryRaw, summaryTag);
        if (retried.summary.trim()) {
            parsed = { ...parsed, summary: retried.summary.trim() };
            break;
        }
    }

    return {
        ...parsed,
        // 標籤解析開啟時補 thinking/thinkingTag（供離線記錄展示）；關閉時保持 undefined，思維鏈走 reasoning（模型原生）
        ...(offlineTagEnabled ? {
            thinking: extractThinkingTag(rawOutput, thinkingTag) || undefined,
            thinkingTag,
        } : {}),
        model: config.defaultModel,
        presetName: preset?.name || "內建預設",
        reasoning: reasoning || undefined,
        ...(interrupted ? { interrupted } : {}),
        ...(cut ? { cut } : {}),
    };
}

async function generateNativeChatCompletion(
    params: {
        session: ChatSession;
        llmMessages: LLMMessage[];
        character: Character;
        config: ApiConfig;
        preset: PresetConfig | null;
        regexes: RegexConfig[];
        userIdentity: ReturnType<typeof resolveUserIdentity>;
        options?: ChatPromptBuildOptions & { signal?: AbortSignal };
        callbacks?: ChatCompletionCallbacks;
        bailoutRef: ReplyBailoutRef;
        letters: ReplyLetterBox;
    },
): Promise<ChatCompletionResult> {
    const { session, llmMessages, character, config, preset, regexes, userIdentity, options, callbacks, bailoutRef, letters } = params;
    const enabledTools = getEnabledTools(options?.appId ?? "chat");
    const requestAppTags = mergeAppTags(options?.appTags, options?.promptProfile?.appTags, options?.appId ?? "chat");
    const persistedSession = loadChatSessions().find(item => item.id === session.id);
    let expandedSourceIds = normalizeNativeExpandedToolSourceIds(
        persistedSession?.nativeExpandedToolSourceIds || session.nativeExpandedToolSourceIds,
        enabledTools,
    );
    const nativeToolBuildOptions = {
        characterName: character.name,
        userName: userIdentity?.name ?? "使用者",
    };
    let nativeBundle = buildNativeChatTools(enabledTools, expandedSourceIds, nativeToolBuildOptions);
    const requestMessages: LlmRequestMessage[] = toLlmRequestMessages(llmMessages);
    const parts: ChatCompletionPart[] = [];
    const meta = { characterName: character.name, userName: userIdentity?.name };
    const actionContext = { characterId: session.contactId, sessionId: session.id, sourceEngine: "chat" as const, signal: options?.signal };
    const expandableSourceKeys = new Set(enabledTools.filter(tool => !isNativeSingleTool(tool)).map(nativeToolSourceKey));

    const maxToolRounds = getMaxToolRounds();
    const onlineThinkingEnabled = preset?.online_thinking_enabled === true;
    const onlineThinkingTag = preset?.online_thinking_tag?.trim() || "thinking";
    for (let round = 0; round < maxToolRounds; round += 1) {
        let result: LLMToolRequestResult;
        try {
            if (isSessionStreamingEnabled(session, true)) {
                let streamReasoning = "";
                result = await sendLLMToolStreamRequest(
                    config,
                    preset,
                    requestMessages,
                    nativeBundle.definitions,
                    regexes,
                    meta,
                    {
                        appId: options?.appId ?? "chat",
                        appTags: requestAppTags,
                        followUpCount: options?.followUpCount,
                        debugSessionId: session.id,
                        signal: options?.signal,
                        keepPartial: true,
                    },
                    {
                        onDelta: (text) => callbacks?.onStreamDelta?.(text),
                        // 流式下 onReasoningDelta 收到的是單段增量：本地累積後再喂 onReasoning，
                        // 保證下游拿到的是完整思維鏈（與整段請求的 onReasoning 語義一致）。
                        // 預設開啟「線上標籤解析」時不透傳原生思維鏈（改由下方標籤提取）
                        onReasoningDelta: onlineThinkingEnabled ? undefined : (text) => { streamReasoning += text; callbacks?.onReasoning?.(streamReasoning); },
                    },
                );
            } else {
                result = await sendLLMToolRequest(
                    config,
                    preset,
                    requestMessages,
                    nativeBundle.definitions,
                    regexes,
                    meta,
                    {
                        appId: options?.appId ?? "chat",
                        appTags: requestAppTags,
                        followUpCount: options?.followUpCount,
                        debugSessionId: session.id,
                        signal: options?.signal,
                    },
                );
            }
        } catch (err) {
            const errMsg = `⚠️ ${formatFailureLine(err)}`;
            if (parts.length > 0) {
                throwIfAborted(options?.signal);
                callbacks?.onToolNotice?.(errMsg, err);
                parts.push({ text: "", toolNotice: errMsg });
                break;
            }
            throw err;
        }
        throwIfAborted(options?.signal);

        // 線上思維鏈標籤解析：開啟時從正文提取 <tag> 思維鏈（覆蓋原生），並剝離標籤後再做後續解析
        let displayContent = result.interrupted ? keepPartialReply(result.content, onlineThinkingTag) : result.content;
        if (onlineThinkingEnabled) {
            const tagThinking = extractThinkingTag(displayContent, onlineThinkingTag);
            if (tagThinking) callbacks?.onReasoning?.(tagThinking);
            displayContent = stripOnlineThinkingTag(displayContent, onlineThinkingTag);
        }
        // 剔除預設配置的文本片段（<思考結束> 等殘留標籤）
        displayContent = letters.take(stripPresetTexts(displayContent, preset), requestMessages);

        const { cleanText: afterActionStrip, actions } = parseActionTags(displayContent);
        if (actions.length > 0) {
            throwIfAborted(options?.signal);
            dispatchActions(actions, actionContext).catch(err => console.warn("[ChatEngine] Action dispatch failed:", err));
        }
        const assistantForToolContext = stripStateAndInnerForPrompt(displayContent);

        if (result.toolCalls.length === 0) {
            throwIfAborted(options?.signal);
            // 無工具呼叫的最終輪：把解析到的思維鏈先交給回撥（先於 onTextPart，與非原生路徑一致）
            // 標籤解析開啟時已在上方用標籤思維鏈覆蓋，此處不再重複喂原生
            if (result.reasoning && !onlineThinkingEnabled) callbacks?.onReasoning?.(result.reasoning);
            if (result.interrupted) callbacks?.onInterrupted?.();
            settleReplyBailout(bailoutRef);
            await callbacks?.onTextPart?.(afterActionStrip);
            parts.push({ text: afterActionStrip });
            if (bailoutRef.shortcutHandles.length > 0) bailoutRef.shortcutCompleted = true;
            break;
        }

        throwIfAborted(options?.signal);
        await callbacks?.onNativeToolAssistantTurn?.({
            content: afterActionStrip,
            rawContent: displayContent,
            reasoning: onlineThinkingEnabled ? (extractThinkingTag(result.content, onlineThinkingTag) || undefined) : result.reasoning,
            openRouterReasoningDetails: onlineThinkingEnabled ? undefined : result.openRouterReasoningDetails,
            toolCalls: result.toolCalls,
        });
        if (afterActionStrip) {
            parts.push({ text: afterActionStrip });
        }

        const loaderCalls = result.toolCalls
            .map(call => ({ call, loader: nativeBundle.loaderMap.get(call.name) }))
            .filter((item): item is { call: LlmToolCall; loader: { sourceKey: string; label: string } } => Boolean(item.loader));
        const realNativeCalls = result.toolCalls.filter(call => !nativeBundle.loaderMap.has(call.name));
        const textCalls = realNativeCalls.map((call) => nativeChatToolCallToTextCall(call, nativeBundle));
        const displayedActionNames = [
            ...loaderCalls.map(item => `展開「${item.loader.label}」動作說明`),
            ...realNativeCalls.map(call => nativeBundle.displayNameMap.get(call.name) || nativeBundle.nameMap.get(call.name) || call.name),
        ];
        const actorName = character.name;
        announceTools(callbacks, displayedActionNames, names => `${actorName}正在${names.join("、")}...`);

        let realResults: Awaited<ReturnType<typeof executeToolCalls>> = [];
        try {
            if (textCalls.length > 0) {
                const onlyNativeCall = result.toolCalls.length === 1 && textCalls.length === 1
                    ? result.toolCalls[0]
                    : undefined;
                realResults = await executeToolCalls(textCalls, {
                    appId: options?.appId ?? "chat",
                    sessionId: session.id,
                    characterId: session.contactId,
                    sourceEngine: "chat",
                    signal: options?.signal,
                    onShortcutCommandCreated: onlyNativeCall ? async command => {
                        const resultMarker = `__FLOAT_SHORTCUT_RESULT_${command.id}__`;
                        const wantsImage = command.resultMode === "image";
                        const imageMarker = wantsImage && config.enableImageRecognition
                            ? `__FLOAT_SHORTCUT_IMAGE_${command.id}__`
                            : undefined;
                        const snapshotMessages: LlmRequestMessage[] = [
                            ...withoutLetterOffer(requestMessages),
                            {
                                role: "assistant",
                                content: assistantForToolContext,
                                reasoning: result.reasoning,
                                openRouterReasoningDetails: result.openRouterReasoningDetails,
                                toolCalls: result.toolCalls,
                            },
                            {
                                role: "tool",
                                name: onlyNativeCall.name,
                                toolCallId: onlyNativeCall.id,
                                content: resultMarker,
                            },
                            ...(imageMarker
                                ? [{ role: "user" as const, content: imageMarker }]
                                : wantsImage ? [{ role: "user" as const, content: SHORTCUT_VISION_OFF_NOTE }] : []),
                        ];
                        return registerShortcutContinuation(bailoutRef, {
                            command,
                            style: "native",
                            resultMarker,
                            imageMarker,
                            request: buildProviderRequest(config, preset, snapshotMessages),
                            session,
                            character,
                            userName: userIdentity?.name,
                            regexes,
                            appId: options?.appId,
                            appTags: requestAppTags,
                        });
                    } : undefined,
                });
            }
            throwIfAborted(options?.signal);
        } catch (err) {
            throwIfAborted(options?.signal);
            const errMsg = toolCrashNotice(err);
            callbacks?.onToolNotice?.(errMsg, err);
            parts.push({ text: "", toolNotice: errMsg });
            break;
        }

        const outcomes: Array<{
            nativeCall: LlmToolCall;
            result: ToolResult;
            formattedContent: string;
            realResult?: ToolResult;
        }> = [];
        let realResultIndex = 0;
        let expandedChanged = false;

        for (const nativeCall of result.toolCalls) {
            const loader = nativeBundle.loaderMap.get(nativeCall.name);
            if (loader) {
                expandedSourceIds = touchNativeExpandedToolSource(expandedSourceIds, loader.sourceKey);
                expandedChanged = true;
                const content = formatNativeLoaderToolResult(loader.label);
                outcomes.push({
                    nativeCall,
                    result: {
                        name: loader.label,
                        success: true,
                        data: content,
                        userNotice: content,
                        continueConversation: true,
                    },
                    formattedContent: content,
                });
                continue;
            }

            const realResult = realResults[realResultIndex] || {
                name: nativeBundle.nameMap.get(nativeCall.name) || nativeCall.name,
                success: false,
                error: "動作結果缺失。",
                userNotice: `✗ ${nativeBundle.nameMap.get(nativeCall.name) || nativeCall.name}: 動作結果缺失。`,
            };
            realResultIndex += 1;
            const sourceKey = nativeBundle.realToolSourceMap.get(nativeCall.name);
            if (sourceKey && expandableSourceKeys.has(sourceKey)) {
                expandedSourceIds = touchNativeExpandedToolSource(expandedSourceIds, sourceKey);
                expandedChanged = true;
            }
            outcomes.push({
                nativeCall,
                result: realResult,
                realResult,
                formattedContent: formatNativeChatToolResult(realResult),
            });
        }

        if (expandedChanged) {
            expandedSourceIds = normalizeNativeExpandedToolSourceIds(expandedSourceIds, enabledTools);
            persistNativeExpandedToolSourceIds(session.id, expandedSourceIds);
            nativeBundle = buildNativeChatTools(enabledTools, expandedSourceIds, nativeToolBuildOptions);
        }

        const notices = toolNotices(outcomes.map(item => item.result));
        throwIfAborted(options?.signal);
        if (notices) callbacks?.onToolNotice?.(notices);

        throwIfAborted(options?.signal);
        requestMessages.push({
            role: "assistant",
            content: assistantForToolContext,
            reasoning: result.reasoning,
            openRouterReasoningDetails: result.openRouterReasoningDetails,
            toolCalls: result.toolCalls,
        });
        const toolExecutionId = createToolExecutionId();
        for (const outcome of outcomes) {
            throwIfAborted(options?.signal);
            const nativeCall = outcome.nativeCall;
            callbacks?.onNativeToolResult?.({
                toolCallId: nativeCall.id,
                name: nativeCall.name,
                content: outcome.formattedContent,
                toolExecutionId,
            });
            requestMessages.push({
                role: "tool",
                name: nativeCall.name,
                toolCallId: nativeCall.id,
                content: outcome.formattedContent,
            });
        }

        const resultsForHistory = realResults.filter(r => r.persistToHistory !== false);
        const toolResultContent = resultsForHistory.length > 0 ? formatToolResults(resultsForHistory) : "";
        throwIfAborted(options?.signal);
        if (realResults.length > 0) {
            callbacks?.onToolExecution?.(realResults, toolResultContent || undefined, { toolExecutionId });
        }

        for (const r of realResults) {
            for (const att of r.mediaAttachments || []) {
                throwIfAborted(options?.signal);
                if (config.enableImageRecognition && att.type === "image" && att.url) {
                    const ref = att.url;
                    try {
                        const dataUrl = await resolveCompressedImageDataUrl(ref);
                        if (dataUrl) {
                            if (dataUrl.startsWith("data:image/")) {
                                requestMessages.push({
                                    role: "user",
                                    content: [
                                        { type: "text", text: "系統記錄：這是你剛才生成的圖片。" },
                                        { type: "image_url", image_url: { url: dataUrl, detail: "low" } },
                                    ],
                                });
                            }
                        }
                    } catch { /* skip if resolution fails */ }
                }
            }
        }

        if (outcomes.filter(item => item.result.continueConversation !== false).length === 0) {
            break;
        }
    }

    return { parts };
}

/** 「可以寫信」那段只給手機上這次回覆：雲端代回、捷徑接續的那份拿掉，那邊收不了信 */
const isLetterOffer = (message: { role: string; content: unknown }) => message.role === "system" && typeof message.content === "string" && message.content.startsWith(HIS_LETTER_MARK);
/** 標快慢、記心情那兩段也一樣：雲端收到的回覆沒有人替它拿掉標記 */
const withoutLetterOffer = <T extends { role: string; content: unknown }>(messages: readonly T[]): T[] => messages.filter(message => !isLetterOffer(message) && !isPaceRule(message) && !isVoiceBookNote(message) && !isToneRule(message) && !isVoiceSometimesRule(message) && !isFeelingRule(message));

/** 這次回覆裡夾著的信：文字一進來就拿掉，整次回完才收進時光信；一次最多一封。 */
type ReplyLetterBox = { take: <T extends { role: string; content: unknown }>(text: string, messages: T[]) => string; letter: LetterInReply | null };
function createReplyLetterBox(asked: boolean, /** 每收到一次他說的話就叫一次 */ onReply?: () => void): ReplyLetterBox {
    const box: ReplyLetterBox = {
        letter: null,
        take: (text, messages) => {
            onReply?.();
            if (!asked) return text;
            const { cleaned, letter, found } = takeLetterFromReply(text, { asked });
            if (!found) return text;
            box.letter ??= letter;
            // 已經寫過（或寫壞了）：用工具接著說的那幾輪不再請他寫
            const at = messages.findIndex(isLetterOffer);
            if (at >= 0) messages.splice(at, 1);
            return cleaned;
        },
    };
    return box;
}

/** 字已經收到、底稿也存了：雲端那份保險先撤。等一則則出現完才撤的話，這時關掉 App 雲端會再送一次（再算一次） */
function settleReplyBailout(ref: ReplyBailoutRef): void {
    ref.closed = true;
    ref.current?.settle();
    ref.current = null;
}

type ReplyBailoutRef = {
    current: { settle: () => void } | null;
    closed: boolean;
    superseded: boolean;
    shortcutHandles: ShortcutContinuationHandle[];
    shortcutCompleted: boolean;
    shortcutCancelled: boolean;
};

async function registerShortcutContinuation(
    bailoutRef: ReplyBailoutRef,
    input: {
        command: { id: string; actionName: string; resultMode: "none" | "text" | "image" };
        style: ShortcutContinuationStyle;
        resultMarker: string;
        imageMarker?: string;
        request: ReturnType<typeof buildProviderRequest>;
        session: ChatSession;
        character: Character;
        userName?: string;
        regexes: RegexConfig[];
        appId?: string;
        appTags?: string[];
    },
): Promise<boolean> {
    const handle = await armShortcutContinuation({
        commandId: input.command.id,
        actionName: input.command.actionName,
        resultMode: input.command.resultMode,
        resultMarker: input.resultMarker,
        imageMarker: input.imageMarker,
        style: input.style,
        request: input.request,
        sessionId: input.session.id,
        characterName: input.character.name,
        userName: input.userName,
        regexes: input.regexes,
        appId: input.appId,
        appTags: input.appTags,
    });
    if (!handle) return false;

    bailoutRef.superseded = true;
    bailoutRef.current?.settle();
    bailoutRef.current = null;
    bailoutRef.shortcutHandles.push(handle);
    return true;
}

export async function generateChatCompletion(
    session: ChatSession,
    history: ChatMessage[],
    options?: ChatPromptBuildOptions & { signal?: AbortSignal },
    callbacks?: ChatCompletionCallbacks,
): Promise<ChatCompletionResult> {
    // 傳送兜底（離線推送）：生成期間在服務端掛一張帶心跳租約的保險單，
    // 本地完成即撤銷；App 被殺則心跳停跳，服務端接管生成並推送。
    const bailoutRef: ReplyBailoutRef = {
        current: null,
        closed: false,
        superseded: false,
        shortcutHandles: [],
        shortcutCompleted: false,
        shortcutCancelled: false,
    };
    try {
        // 記送出時放的那首：等回覆的時候常常已經換歌或停了。面對面的場景他不知道在放什麼，不記
        const playing = !session.isGroup && session.contactId && !options?.appTags?.includes("offline") && !isListenTogetherOff(session.id) ? getListenTogetherNow() : null;
        const result = await generateChatCompletionCore(session, history, options, callbacks, bailoutRef);
        // 一起聽紀錄只在真的回覆完才記（預先組雲端提示詞的路徑不會留下紀錄）
        if (playing && !isListenTogetherOff(session.id)) {
            recordListenTogether(session.contactId, { title: playing.title, artist: playing.artist });
        }
        return result;
    } catch (err) {
        if (options?.signal?.aborted) bailoutRef.shortcutCancelled = true;
        throw err;
    } finally {
        bailoutRef.closed = true;
        bailoutRef.current?.settle();
        for (const handle of bailoutRef.shortcutHandles) {
            if (bailoutRef.shortcutCompleted || bailoutRef.shortcutCancelled) handle.settle();
            else handle.release();
        }
    }
}

async function generateChatCompletionCore(
    session: ChatSession,
    history: ChatMessage[],
    options: (ChatPromptBuildOptions & { signal?: AbortSignal }) | undefined,
    callbacks: ChatCompletionCallbacks | undefined,
    bailoutRef: ReplyBailoutRef,
): Promise<ChatCompletionResult> {
    const { llmMessages, character, config, preset, regexes, userIdentity, toolsEnabled } = await buildChatPromptMessages(session, history, options);
    notePromptSent(llmMessages);
    const requestAppTags = mergeAppTags(options?.appTags, options?.promptProfile?.appTags, options?.appId ?? "chat");

    // 追問有自己的排期時兜底（followup:key），這裡只為普通回覆生成掛單。
    // 群聊後私下來找的那次失敗就算了，不讓雲端再送一次。
    // 不 await：掛單失敗或慢都不拖累本地生成；生成先結束則通過 closed 標記補撤銷。
    if (!session.isGroup && (options?.appId ?? "chat") === "chat" && !(requestAppTags ?? []).includes("followup") && !options?.groupAftertalk) {
        // 雲端兜底可能在另一臺機器上生成並經真實微信傳送。把本輪最後一條
        // 使用者輸入/系統指令作為因果錨點帶過去，避免回覆拉回本地後因手機與
        // 雲伺服器存在亞秒級時鐘偏差，被按 createdAt 重排到觸發訊息前面。
        const replyAfterMessage = [...history].reverse().find(message =>
            message.sessionId === session.id
            && (message.role === "user" || message.mediaType === "system_instruction")
            && Boolean(message.id)
            && Boolean(message.createdAt),
        );
        // 訊息陣列必須同步定格：下面的工具迴圈會往 llmMessages 裡 splice 中間輪次，
        // 等動態 import 的微任務跑到時陣列早就不是這一輪的原樣了。組裝請求本身
        // 留在微任務裡，別把這條熱路徑上的回覆往後拖。
        // 順帶注入快捷動作目錄——服務端接管生成時執行不了本地工具迴圈，但
        // 標記式【快捷動作：名稱】push-generate 是認的，不注入角色就只會說"我沒有工具"。
        //
        // 這裡刻意不掛「結果續跑」快照：普通回覆兜底是每條訊息都要掛一次的，
        // 續跑快照會把上傳體積翻倍（兩份完整提示詞），提示詞大時會撞上服務端
        // 900KB 上限（app/api/push/jobs/route.ts），一撞就是整條兜底掛不上、
        // 靜默丟掉離線回覆——為了第二輪續跑賠掉第一輪，不划算。冷場重連與定時
        // 喚醒是低頻任務，那兩條照常掛續跑。
        const bailoutMessages = withoutLetterOffer(llmMessages);
        // 這條路徑不掛續跑（見上），所以也不能向角色承諾第二輪
        maybeAppendShortcutCapability(bailoutMessages, { continuationAvailable: false });
        void import("./push-bailout-client").then(async mod => {
            const handle = await mod.armReplyBailout({
                sessionId: session.id,
                characterName: character.name,
                userName: userIdentity?.name,
                regexes,
                request: buildProviderRequest(config, preset, toLlmRequestMessages(await withCloudSizedImages(bailoutMessages))),
                replyAfter: replyAfterMessage
                    ? { localMessageId: replyAfterMessage.id, createdAt: replyAfterMessage.createdAt }
                    : undefined,
                signal: options?.signal,
            });
            if (!handle) return;
            if (bailoutRef.closed || bailoutRef.superseded) handle.settle();
            else bailoutRef.current = handle;
        }).catch(() => undefined);
    }

    // 他記的那份心情：收到字就存。這次沒寫，就把重新生成前那次的拿掉
    takeWaitingFeeling(session.id);
    let feelingKept = false;
    const letters = createReplyLetterBox(llmMessages.some(isLetterOffer), () => {
        const mark = takeWaitingFeeling(session.id);
        if (session.isGroup || (options?.appId ?? "chat") !== "chat" || options?.signal?.aborted || (feelingKept && !mark)) return;
        feelingKept = true;
        try { keepFeeling(character.id, history, mark); } catch { /* 記不下來不影響回覆 */ }
    });
    // 收信放在整次回完之後：中途停止或失敗就當沒寫；只有信、沒有說話的也不收
    const finish = (result: ChatCompletionResult): ChatCompletionResult => {
        if (!letters.letter || options?.signal?.aborted) return result;
        if (!flattenCompletionResult(result).trim()) {
            callbacks?.onToolNotice?.("⚠️ 這次沒有收到他說的話，可以再按一次生成（會再算一次）");
            return result;
        }
        try { keepHisLetter(character.id, letters.letter); } catch (err) { console.warn("[ChatEngine] letter not kept:", err); }
        return result;
    };

    if (toolsEnabled && nativeToolProtocolForConfig(config) && getEnabledTools(options?.appId ?? "chat").length > 0) {
        return finish(await generateNativeChatCompletion({
            session,
            llmMessages,
            character,
            config,
            preset,
            regexes,
            userIdentity,
            options,
            callbacks,
            bailoutRef,
            letters,
        }));
    }

    // ── Tool calling loop with real-time callbacks ──
    const parts: ChatCompletionPart[] = [];
    const meta = { characterName: character.name, userName: userIdentity?.name };
    const actionContext = { characterId: session.contactId, sessionId: session.id, sourceEngine: "chat" as const, signal: options?.signal };

    const maxToolRounds = getMaxToolRounds();
    const onlineThinking = {
        enabled: preset?.online_thinking_enabled === true,
        tag: preset?.online_thinking_tag?.trim() || "thinking",
        reasoning: undefined as string | undefined,
    };
    for (let round = 0; round < maxToolRounds; round++) {
        let filteredOutput: string;
        let interrupted = false;
        try {
            if (isSessionStreamingEnabled(session, true)) {
                // 流式分支：與 sendLLMRequest 走同一套請求構造/日誌/正則，僅把「整段等待」換成
                // SSE 增量，並通過 onStreamDelta 把原文增量即時交給 UI 層做預覽顯示。
                let streamReasoning = "";
                const streamResult = await sendLLMStreamRequest(config, preset, llmMessages, regexes, meta, {
                    appId: options?.appId ?? "chat",
                    appTags: requestAppTags,
                    followUpCount: options?.followUpCount,
                    debugSessionId: session.id,
                    signal: options?.signal,
                    keepPartial: true,
                }, {
                    onDelta: (text) => callbacks?.onStreamDelta?.(text),
                    // 流式下 onReasoningDelta 是單段增量：累積後再喂 onReasoning（保持整段請求語義）
                    // 預設開啟「線上標籤解析」時不透傳原生思維鏈（改由下方標籤提取）
                    onReasoningDelta: onlineThinking.enabled ? undefined : (text) => { streamReasoning += text; callbacks?.onReasoning?.(streamReasoning); },
                });
                interrupted = streamResult.interrupted === true;
                filteredOutput = interrupted ? keepPartialReply(streamResult.content, onlineThinking.tag) : streamResult.content;
            } else {
                filteredOutput = await sendLLMRequest(config, preset, llmMessages, regexes, meta, {
                    appId: options?.appId ?? "chat",
                    appTags: requestAppTags,
                    followUpCount: options?.followUpCount,
                    debugSessionId: session.id,
                    signal: options?.signal,
                    // 預設開啟「線上標籤解析」時不透傳原生思維鏈（改由下方標籤提取）
                    onReasoning: onlineThinking.enabled ? undefined : callbacks?.onReasoning,
                });
            }
        } catch (err) {
            const errMsg = `⚠️ ${formatFailureLine(err)}`;
            if (parts.length > 0) {
                throwIfAborted(options?.signal);
                callbacks?.onToolNotice?.(errMsg, err);
                parts.push({ text: "", toolNotice: errMsg });
                break;
            }
            throw err;
        }
        throwIfAborted(options?.signal);

        // 線上思維鏈標籤解析：開啟時每輪從正文提取 <tag> 思維鏈（覆蓋原生），並剝離標籤後再做後續解析
        if (onlineThinking.enabled) {
            const tagThinking = extractThinkingTag(filteredOutput, onlineThinking.tag);
            if (tagThinking) {
                onlineThinking.reasoning = tagThinking;
                callbacks?.onReasoning?.(tagThinking);
            }
            filteredOutput = stripOnlineThinkingTag(filteredOutput, onlineThinking.tag);
        }
        // 剔除預設配置的文本片段（<思考結束> 等殘留標籤），不進入訊息/提示詞
        filteredOutput = letters.take(stripPresetTexts(filteredOutput, preset), llmMessages);

        // Parse actions (朋友圈 etc) — strip from display text but keep tool tags
        const { cleanText: afterActionStrip, actions } = parseActionTags(filteredOutput);
        if (actions.length > 0) {
            throwIfAborted(options?.signal);
            dispatchActions(actions, actionContext).catch(err => console.warn("[ChatEngine] Action dispatch failed:", err));
        }

        // Check for [獲取指令:xxx] and [執行動作:xxx({...})]
        // 斷線只收到一部分：動作做完還要再送一次，這裡一律不做，只留文字
        const toolFetches = toolsEnabled && !interrupted ? parseToolFetches(afterActionStrip) : [];
        const { toolCalls } = toolsEnabled && !interrupted ? parseToolCalls(afterActionStrip) : { toolCalls: [] };
        const assistantForToolContext = stripStateAndInnerForPrompt(filteredOutput);

        // No tool activity — final round
        if (toolFetches.length === 0 && toolCalls.length === 0) {
            throwIfAborted(options?.signal);
            if (interrupted) callbacks?.onInterrupted?.();
            settleReplyBailout(bailoutRef);
            await callbacks?.onTextPart?.(afterActionStrip);
            parts.push({ text: afterActionStrip });
            if (bailoutRef.shortcutHandles.length > 0) bailoutRef.shortcutCompleted = true;
            break;
        }

        // Store ordinary prose as normal assistant messages. The directive itself is a
        // separate hidden tool_call record in the same response batch.
        throwIfAborted(options?.signal);
        const responseBatchId = createResponseBatchId();
        const toolDirectiveText = extractTextToolDirectiveText(afterActionStrip);
        await callbacks?.onTextPart?.(afterActionStrip, undefined, {
            responseBatchId,
            rawResponseText: afterActionStrip,
        });
        if (toolDirectiveText) {
            callbacks?.onToolAssistantTurn?.(toolDirectiveText, { responseBatchId });
        }
        parts.push({ text: filteredOutput });

        // Helper: find insert index for injecting after history
        const findInsertIdx = () => {
            for (let i = llmMessages.length - 1; i >= 0; i--) {
                if (llmMessages[i]._debugMeta?._fromHistory) return i + 1;
            }
            return llmMessages.length;
        };

        // Handle [獲取指令:xxx] — local parameter schema lookup
        if (toolFetches.length > 0) {
            for (const fetch of toolFetches) {
                throwIfAborted(options?.signal);
                const actorName = fetch.actor || character.name;
                announceTools(callbacks, [fetch.name], ([name]) => `${actorName}正在獲取「${name}」指令...`);

                const tool = findEnabledToolForSchema(fetch.name, options?.appId ?? "chat", {
                    characterName: character.name,
                    userName: userIdentity?.name ?? "使用者",
                });
                const schemaContent = tool
                    ? formatToolSchema(tool, {
                        characterName: character.name,
                        userName: userIdentity?.name ?? "使用者",
                    })
                    : `以下是你獲取指令的返回結果：\n動作類別「${fetch.name}」未找到，請檢查名稱。`;

                // Persist to history + inject into messages
                throwIfAborted(options?.signal);
                callbacks?.onToolResult?.(schemaContent);
                const idx = findInsertIdx();
                llmMessages.splice(idx, 0,
                    { role: "assistant", content: assistantForToolContext, _debugMeta: { _fromHistory: true } },
                    { role: "user", content: schemaContent, _debugMeta: { _fromHistory: true } },
                );
            }
            continue; // Next round — LLM will now call the tool with params
        }

        // Handle [執行動作:xxx({...})] — execute calls
        if (toolCalls.length > 0) {
            const actorName = toolCalls[0]?.actor || character.name;
            announceTools(callbacks, toolCalls.map(t => t.name), names => `${actorName}正在${names.join("、")}...`);

            let results: Awaited<ReturnType<typeof executeToolCalls>>;
            try {
                const onlyToolCall = toolCalls.length === 1 ? toolCalls[0] : undefined;
                results = await executeToolCalls(toolCalls, {
                    appId: options?.appId ?? "chat",
                    sessionId: session.id,
                    characterId: session.contactId,
                    sourceEngine: "chat",
                    signal: options?.signal,
                    onShortcutCommandCreated: onlyToolCall ? async command => {
                        const resultMarker = `__FLOAT_SHORTCUT_RESULT_${command.id}__`;
                        const wantsImage = command.resultMode === "image";
                        const imageMarker = wantsImage && config.enableImageRecognition
                            ? `__FLOAT_SHORTCUT_IMAGE_${command.id}__`
                            : undefined;
                        const snapshotMessages = [...llmMessages]; // 位置照原本的算，送出前才拿掉寫信那段
                        const insertions: LLMMessage[] = [
                            { role: "assistant", content: assistantForToolContext, _debugMeta: { _fromHistory: true } },
                            { role: "user", content: resultMarker, _debugMeta: { _fromHistory: true } },
                            ...(imageMarker
                                ? [{ role: "user" as const, content: imageMarker, _debugMeta: { _fromHistory: true } }]
                                : wantsImage ? [{ role: "user" as const, content: SHORTCUT_VISION_OFF_NOTE, _debugMeta: { _fromHistory: true } }] : []),
                        ];
                        snapshotMessages.splice(findInsertIdx(), 0, ...insertions);
                        return registerShortcutContinuation(bailoutRef, {
                            command,
                            style: "text",
                            resultMarker,
                            imageMarker,
                            request: buildProviderRequest(config, preset, toLlmRequestMessages(withoutLetterOffer(snapshotMessages))),
                            session,
                            character,
                            userName: userIdentity?.name,
                            regexes,
                            appId: options?.appId,
                            appTags: requestAppTags,
                        });
                    } : undefined,
                });
                throwIfAborted(options?.signal);
                const resultNotices = toolNotices(results);
                if (resultNotices) callbacks?.onToolNotice?.(resultNotices);
            } catch (err) {
                throwIfAborted(options?.signal);
                const errMsg = toolCrashNotice(err);
                callbacks?.onToolNotice?.(errMsg, err);
                parts.push({ text: "", toolNotice: errMsg });
                break;
            }

            const resultsForHistory = results.filter(r => r.persistToHistory !== false);
            const resultsForContinuation = results.filter(r => r.continueConversation !== false);
            const toolResultContent = resultsForHistory.length > 0 ? formatToolResults(resultsForHistory) : "";
            throwIfAborted(options?.signal);
            const toolExecutionId = createToolExecutionId();
            callbacks?.onToolExecution?.(results, toolResultContent || undefined, { toolExecutionId });

            if (toolResultContent && resultsForContinuation.length > 0) {
                throwIfAborted(options?.signal);
                callbacks?.onToolResult?.(toolResultContent, { toolExecutionId });
                const idx = findInsertIdx();
                const insertions: LLMMessage[] = [
                    { role: "assistant", content: assistantForToolContext, _debugMeta: { _fromHistory: true } },
                    { role: "user", content: toolResultContent, _debugMeta: { _fromHistory: true } },
                ];
                if (config.enableImageRecognition) {
                    for (const r of results) {
                        for (const att of r.mediaAttachments || []) {
                            throwIfAborted(options?.signal);
                            if (att.type !== "image" || !att.url) continue;
                            try {
                                const dataUrl = await resolveCompressedImageDataUrl(att.url);
                                if (!dataUrl) continue;
                                if (dataUrl.startsWith("data:image/")) {
                                    insertions.push({
                                        role: "user",
                                        content: [
                                            { type: "text", text: "系統記錄：這是你剛才生成的圖片。" },
                                            { type: "image_url", image_url: { url: dataUrl, detail: "low" } },
                                        ],
                                    });
                                }
                            } catch { /* skip */ }
                        }
                    }
                }
                llmMessages.splice(idx, 0, ...insertions);
            }

            if (resultsForContinuation.length === 0) {
                break;
            }

            // Last round — one final call
            if (round === maxToolRounds - 1) {
                try {
                    let finalOutput: string;
                    if (isSessionStreamingEnabled(session, true)) {
                        let streamReasoning = "";
                        const streamFinal = await sendLLMStreamRequest(config, preset, llmMessages, regexes, meta, {
                            appId: options?.appId ?? "chat",
                            appTags: requestAppTags,
                            followUpCount: options?.followUpCount,
                            debugSessionId: session.id,
                            signal: options?.signal,
                            keepPartial: true,
                        }, {
                            onDelta: (text) => callbacks?.onStreamDelta?.(text),
                            // 流式下 onReasoningDelta 是單段增量：累積後再喂 onReasoning（保持整段請求語義）。
                            // 預設開啟「線上標籤解析」時不透傳原生思維鏈（改由下方標籤提取）
                            onReasoningDelta: onlineThinking.enabled ? undefined : (text) => { streamReasoning += text; callbacks?.onReasoning?.(streamReasoning); },
                        });
                        if (streamFinal.interrupted) callbacks?.onInterrupted?.();
                        finalOutput = streamFinal.interrupted ? keepPartialReply(streamFinal.content, onlineThinking.tag) : streamFinal.content;
                    } else {
                        finalOutput = await sendLLMRequest(config, preset, llmMessages, regexes, meta, {
                            appId: options?.appId ?? "chat",
                            appTags: requestAppTags,
                            followUpCount: options?.followUpCount,
                            debugSessionId: session.id,
                            signal: options?.signal,
                            onReasoning: onlineThinking.enabled ? undefined : callbacks?.onReasoning,
                        });
                    }
                    throwIfAborted(options?.signal);
                    // 線上思維鏈標籤解析：開啟時從正文提取 <tag> 思維鏈並剝離標籤
                    if (onlineThinking.enabled) {
                        const tagThinking = extractThinkingTag(finalOutput, onlineThinking.tag);
                        if (tagThinking) callbacks?.onReasoning?.(tagThinking);
                        finalOutput = stripOnlineThinkingTag(finalOutput, onlineThinking.tag);
                    }
                    // 剔除預設配置的文本片段（<思考結束> 等殘留標籤）
                    finalOutput = letters.take(stripPresetTexts(finalOutput, preset), llmMessages);
                    settleReplyBailout(bailoutRef);
                    await callbacks?.onTextPart?.(finalOutput);
                    parts.push({ text: finalOutput });
                    if (bailoutRef.shortcutHandles.length > 0) bailoutRef.shortcutCompleted = true;
                } catch (err) {
                    throwIfAborted(options?.signal);
                    const errMsg = `⚠️ ${formatFailureLine(err)}`;
                    callbacks?.onToolNotice?.(errMsg, err);
                    parts.push({ text: "", toolNotice: errMsg });
                }
            }
        }
    }

    // 要不要整理記憶由存訊息的那一邊在存好之後看（chat-memory-settle）：這裡還沒存，數出來會少一輪
    return finish({ parts });
}

/**
 * Preview-only: assembles the full prompt payload without sending an API request.
 * Reuses the same binding resolution logic as generateChatCompletion.
 */
export async function previewPromptPayload(
    session: ChatSession,
    history: ChatMessage[],
    options?: ChatPromptBuildOptions & { followUpAuto?: boolean }
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
    // Auto-resolve follow-up count/delay from current schedule
    if (options?.followUpAuto) {
        const sched = loadFollowUpSchedule(session.id);
        options = {
            ...options,
            followUpCount: (sched?.count ?? 0) + 1,
            followUpDelay: sched?.delaySec ?? 60,
        };
    }

    // Inject follow-up silence markers so preview matches actual API call
    let effectiveHistory = history;
    if (options?.followUpCount && options.followUpCount > 0) {
        const lastUserMsg = [...history].reverse().find(m => m.role === "user");
        const lastUserTime = lastUserMsg ? new Date(lastUserMsg.createdAt).getTime() : Date.now();
        const annotated: ChatMessage[] = [];
        let currentRound = 0;
        for (const [index, msg] of history.entries()) {
            // 對方回過話就重新算第幾次追問
            if (msg.role === "user") currentRound = 0;
            if (msg.role === "assistant" && msg.followUpIndex && msg.followUpIndex > currentRound) {
                currentRound = msg.followUpIndex;
                const silenceSec = silenceBefore(history, index);
                annotated.push({
                    id: `_marker_${currentRound}_${Date.now()}`,
                    sessionId: session.id,
                    role: "user",
                    content: `[對方沒有回覆你的訊息，距上次回覆已過約${silenceSec}秒]`,
                    status: "sent",
                    createdAt: msg.createdAt,
                });
            }
            annotated.push(msg);
        }
        const nowMs = Date.now();
        const finalSilenceSec = Math.round((nowMs - lastUserTime) / 1000);
        annotated.push({
            id: `_silence_${nowMs}`,
            sessionId: session.id,
            role: "system",
            content: `[對方沒有回覆你的訊息，距上次回覆已過約${finalSilenceSec}秒]`,
            status: "sent",
            createdAt: new Date().toISOString(),
        });
        effectiveHistory = annotated;
    }

    // Use the SAME shared builder as generateChatCompletion
    const { llmMessages, character, config, preset } = await buildChatPromptMessages(session, effectiveHistory, { ...options, preview: true });

    const apiMessages = previewMessagesForApi(config, preset, llmMessages);

    return {
        messages: apiMessages,
        characterName: character.name,
        model: config.defaultModel,
        presetName: preset?.name ?? "(無預設)",
    };
}

export async function previewPromptRequestSnapshot(
    session: ChatSession,
    history: ChatMessage[],
    options?: ChatPromptBuildOptions & { followUpAuto?: boolean },
): Promise<DebugPromptSnapshot> {
    if (options?.followUpAuto) {
        const sched = loadFollowUpSchedule(session.id);
        options = {
            ...options,
            followUpCount: (sched?.count ?? 0) + 1,
            followUpDelay: sched?.delaySec ?? 60,
        };
    }

    let effectiveHistory = history;
    if (options?.followUpCount && options.followUpCount > 0) {
        const lastUserMsg = [...history].reverse().find(m => m.role === "user");
        const lastUserTime = lastUserMsg ? new Date(lastUserMsg.createdAt).getTime() : Date.now();
        const annotated: ChatMessage[] = [];
        let currentRound = 0;
        for (const [index, msg] of history.entries()) {
            // 對方回過話就重新算第幾次追問
            if (msg.role === "user") currentRound = 0;
            if (msg.role === "assistant" && msg.followUpIndex && msg.followUpIndex > currentRound) {
                currentRound = msg.followUpIndex;
                const silenceSec = silenceBefore(history, index);
                annotated.push({
                    id: `_marker_${currentRound}_${Date.now()}`,
                    sessionId: session.id,
                    role: "user",
                    content: `[對方沒有回覆你的訊息，距上次回覆已過約${silenceSec}秒]`,
                    status: "sent",
                    createdAt: msg.createdAt,
                });
            }
            annotated.push(msg);
        }
        const nowMs = Date.now();
        const finalSilenceSec = Math.round((nowMs - lastUserTime) / 1000);
        annotated.push({
            id: `_silence_${nowMs}`,
            sessionId: session.id,
            role: "system",
            content: `[對方沒有回覆你的訊息，距上次回覆已過約${finalSilenceSec}秒]`,
            status: "sent",
            createdAt: new Date().toISOString(),
        });
        effectiveHistory = annotated;
    }

    const { llmMessages, character, config, preset, userIdentity, toolsEnabled } = await buildChatPromptMessages(session, effectiveHistory, { ...options, preview: true });
    const requestMessages = toLlmRequestMessages(llmMessages);
    const enabledTools = toolsEnabled ? getEnabledTools(options?.appId ?? "chat") : [];
    const meta = { characterName: character.name, userName: userIdentity?.name };

    if (nativeToolProtocolForConfig(config) && enabledTools.length > 0) {
        const persistedSession = loadChatSessions().find(item => item.id === session.id);
        const expandedSourceIds = normalizeNativeExpandedToolSourceIds(
            persistedSession?.nativeExpandedToolSourceIds || session.nativeExpandedToolSourceIds,
            enabledTools,
        );
        const nativeBundle = buildNativeChatTools(enabledTools, expandedSourceIds, {
            characterName: character.name,
            userName: userIdentity?.name ?? "使用者",
        });
        const request = buildProviderRequest(config, preset, requestMessages, { tools: nativeBundle.definitions });
        return publishDebugPromptSnapshot({
            request,
            config,
            preset,
            meta,
            options: {
                appId: options?.appId ?? "chat",
                appTags: options?.appTags,
                debugSessionId: session.id,
            },
            requestKind: "native-tools",
            tools: nativeBundle.definitions,
        });
    }

    const request = buildProviderRequest(config, preset, requestMessages);
    return publishDebugPromptSnapshot({
        request,
        config,
        preset,
        meta,
        options: {
            appId: options?.appId ?? "chat",
            appTags: options?.appTags,
            debugSessionId: session.id,
        },
        requestKind: "completion",
    });
}
