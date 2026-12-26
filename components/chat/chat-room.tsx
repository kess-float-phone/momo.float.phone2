"use client";

import { forwardRef, Fragment, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChatSession, ChatMessage, CHAT_APP_SETTINGS_UPDATED_EVENT, CHAT_INITIAL_VISIBLE_MESSAGE_COUNT, CHAT_LOAD_MORE_MESSAGE_COUNT, CHAT_REQUEST_REPLY_EVENT, loadChatAppSettings, loadChatMessages, loadChatContacts, loadChatSessions, saveChatSessions, pushChatMessage, updateChatMessage, deleteChatMessage, deleteChatMessagesFrom, deleteChatMessagesByIds, listChatMessagesToDelete, retractChatMessage, editChatMessage, updateMessageMediaData, replaceResponseBatchWithParts, replaceGroupResponseRound, isReadingDiscussMessage, isSystemInstructionMessage, getSystemInstructionDisplayContent, createResponseBatchId, createResponseRoundId, getLatestStateValues, getLatestCharacterStateValues, compareChatMessages, isSessionStreamingEnabled, resolveChatBackgroundImage, resolveChatUserAvatar } from "@/lib/chat-storage";
import { cleanStreamText, splitStreamPreviewSegments, stripLiteralTexts, stripXmlTagBlocks } from "@/lib/stream-preview";
import type { StateValue } from "@/lib/chat-storage";
import { parseStateValues, mergeStateValues } from "@/lib/state-value-parser";
import { parseAIResponse, type ParsedMessagePart } from "@/lib/rich-message-parser";
import { splitBilingualText } from "@/lib/bilingual-text";
import { isKnownStickerLabel } from "@/lib/sticker-data";
import { translateReasoningText } from "@/lib/reasoning-translate";
import { findMemoryUsageForMessage, type MemoryUsageRecord } from "@/lib/memory-usage-log";
import { MemoryUsageSheet } from "@/components/memory/memory-usage-sheet";
import { sameRowDeps } from "@/lib/chat-row-deps";
import { CrashBoundary } from "@/components/crash-boundary";
import { installChatDraftKeeper } from "@/lib/chat-draft-keeper";
import { isRepeatedInnerThought } from "@/lib/chat-alive";
import { dropCrossWorldMoneyParts } from "@/lib/real-world/money";
import { requestAutoScheduleSoon } from "@/lib/auto-schedule";
import { MessageBubble, MediaDetailModal, prewarmStickerCache, BilingualTextBlock, isStandaloneHtmlPreviewContent, normalizeTextBubbleContent } from "./message-bubble";
import { GeneratedImageErrorDialog } from "./generated-image-error-dialog";
import { currencyIconFontRatio, resolveSessionCurrency } from "@/lib/currency";
import { PhotoInputModal, TextPhotoModal, VoiceRecordModal, RedPacketModal, LocationInputModal, SystemInstructionModal } from "./rich-input-modals";
import { EmojiPanel, StickerPanel } from "./emoji-panel";
import { StickerSearchSuggest } from "./sticker-search-suggest";
import { StateValuesPanel } from "./state-values-panel";
import { bypassReplyHoldOnce, holdReplyIfNeeded } from "@/lib/reply-hold";
import { ReplyHoldBanner, useReplyHold } from "@/components/chat/reply-hold-banner";
import { assessMood } from "@/lib/mood-tracker";
import { recordCharMoney, recordCharMoneyAction, settleCharWalletSchedule } from "@/lib/char-wallet";
import { usePresence } from "@/components/chat/now-moment-chip";
import { generateChatCompletion, generateOfflineChatCompletion, flattenCompletionResult, ChatEngineError, PARTIAL_REPLY_NOTICE } from "@/lib/chat-engine";
import { explainRequestFailure, formatFailureLine, formatMetaLine, takeResponseMeta } from "@/lib/usage-log";
import { isAiSelfCharacter } from "@/lib/real-world/prompt";
import { normalizeOfflineStyle, OFFLINE_STYLE_LABELS, type OfflineStyle } from "@/lib/chat-offline-bridge";
import { recordAiSelfActualModel } from "@/lib/real-world/ai-self-model";
import { splitProseLines } from "@/lib/prose-segments";
import { formatOfflineTurnXml as formatOfflineTurnXmlShared, buildOfflinePromptHistory as buildOfflinePromptHistoryShared } from "@/lib/offline-prompt-builder";
import { getStatusRegionConfig, isCustomStatusRegionActive, STATUS_REGION_UPDATED_EVENT } from "@/lib/chat-status-region";
import { CustomStatusFrame } from "@/components/chat/custom-status-frame";
import { sendBrowserNotification } from "@/lib/browser-notification";
import { addToneSample } from "@/lib/real-world/tone-samples";
import { dispatchChatMessageNotice } from "@/lib/chat-notification-events";
import { shouldSendChatInputOnEnter } from "@/lib/chat-input-keyboard";
import { useChatBottomReserve } from "./use-chat-bottom-reserve";
import { CHAT_VIEWPORT_DEFAULT_MODE, resolveChatViewportMode, useChatPortalTarget, useChatViewport, type ChatViewportMode } from "./use-chat-viewport";
import { useCallViewportBoxStyle } from "./use-call-keyboard-offset";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import remarkGfm from "remark-gfm";
import { createPortal } from "react-dom";

import { CHARACTERS_UPDATED_EVENT, loadCharacters } from "@/lib/character-storage";
import { Character } from "@/lib/character-types";
import { loadCustomAppChatPlusActions, type RegisteredCustomAppChatPlusAction } from "@/lib/custom-app-chat-directives";
import { CUSTOM_APPS_UPDATED_EVENT, getInstalledCustomApp } from "@/lib/custom-app-storage";
import { toCustomAppIconId, type InstalledCustomApp } from "@/lib/custom-app-types";
import { CustomAppRunner } from "@/components/app-market/custom-app-runner";
import { CustomAppForegroundBoundary } from "@/components/app-market/custom-app-failure";

import { ChatSettingsPanel } from "./chat-settings-panel";
import { VoiceCallScreen } from "./voice-call-screen";
import { VideoCallScreen } from "./video-call-screen";
import { GroupCallScreen } from "./group-call-screen";
import { TransferTargetModal } from "./transfer-target-modal";
import { GiftPickerModal } from "./gift-picker-modal";
import { ConfirmDialog } from "@/components/ui/modal";
import { usePhotoTone } from "./use-photo-tone";
import { RoomSheet } from "./room-sheet";
import { describeChatDelete, retryNeedsConfirm, type ChatDeleteKind } from "@/lib/chat-delete-confirm";
import { deleteWeixinCloudMessagesFromCloud, emitWeixinSyncToast, syncAllWeixinBotRuntimesToCloud } from "@/lib/weixin-cloud-sync";
import { loadBindingConfig, loadPresets, loadRegexes, resolveBinding, resolveUserIdentity, USER_IDENTITIES_UPDATED_EVENT } from "@/lib/settings-storage";
import { generateGroupChatCompletion, generateGroupOfflineChatCompletion, parseGroupChatResponse, buildEditableGroupRoundText } from "@/lib/group-chat-engine";
import { appendChatOfflineTurn, deleteChatOfflineTurn, deleteChatOfflineTurnsFrom, extractThinkingTag, loadChatOfflineTurns, parseOfflineResponse, saveChatOfflineTurns, updateChatOfflineTurn, type ChatOfflineTurn } from "@/lib/chat-offline-storage";
import { applyDisplayRegex, applyEditRegex } from "@/lib/llm-prompt-assembler";
import { scheduleFollowUp, cancelFollowUp, cancelBackgroundGeneration, isBackgroundReplyGenerating } from "@/lib/follow-up-service";
import { useKeyboardDismissAutoSend } from "@/components/chat/use-keyboard-dismiss-auto-send";
import { cancelBailoutKey } from "@/lib/push-bailout-client";
import { PENDING_REPLY_PREFIX } from "@/lib/friend-request-engine";
import type { UserIdentity } from "@/components/settings/user-identity";
import { ListenTogetherChip } from "./listen-together-chip";
import { WatchTogetherView } from "./watch-together-view";
import { NowMomentChip } from "./now-moment-chip";
import { AlertCircle, Blocks, Check, Trash2, User, ChevronLeft, ChevronRight, Clapperboard, Clock, Gift, Languages, Loader2, MonitorPlay, MoreHorizontal, X } from "lucide-react";
import { setDebugChatState } from "@/lib/debug-store";
import { SessionCustomCSS } from "@/components/ui/session-custom-css";
import { setChatActive } from "@/lib/music-action-queue";
import { getMusicControlBridge } from "@/lib/music-control-bridge";
import { findPlayableMatch, getNeteaseLyrics, getNeteaseSongDetail } from "@/lib/music-service";
import { approveMemoryWriteRequest } from "@/lib/tool-executor";
import type { MemoryWriteRequest, ToolResult } from "@/lib/tool-executor";
import { formatBubbleTime, formatChatUiTime, formatDayStamp } from "@/lib/chat-time";
import { chatPhotoArtAllowed, chatRoomArtAllowed, muteBeautyPackChat, trackRoomClouds } from "@/lib/chat-room-art";
import { trackRoomMotion } from "@/lib/chat-room-motion";
import { parseActionTags } from "@/lib/action-parser";
import { kvGet, kvSet, kvRemove } from "@/lib/kv-db";
import { creditWalletBalance, payWithWalletBalance } from "@/lib/wallet-storage";
import { loadDeliveredShoppingGifts, type ShoppingGiftCandidate } from "@/lib/shopping-gift-utils";
import { settleShoppingPaymentRequest } from "@/lib/shopping-payment-request";
import type { RegexConfig } from "@/lib/settings-types";
import { MacroEngine } from "@/lib/macro-engine";
import {
    createPendingChatGeneratedImageData,
    generateAndApplyChatGeneratedImage,
    isPendingChatGeneratedImageMessage,
} from "@/lib/generated-image-retry";
import { scrollElementWithinContainer } from "@/lib/dom-scroll";
import { ChatFallbackAvatar } from "./chat-fallback-avatar";
import { ChatScreenEffectOverlay, type ActiveScreenEffect } from "./chat-screen-effect";
import {
    formatChatDiceResultMessage,
    isDiceOnlyMessage,
    matchChatScreenEffectRule,
    rollChatDiceFace,
} from "@/lib/chat-screen-effects";
import { revealDelay, throwIfAborted } from "@/lib/abort-utils";
import { GENERATION_OTHER_TAB_MESSAGE, GenerationBusyError, beginGenerationRun, claimAcrossTabs, isAccidentalStop } from "@/lib/generation-runs";
import { GENERATION_INPUT_RECOVERED_EVENT, beginGenerationJournal, giveBackInput, takeRecoveredInput } from "@/lib/generation-journal";
import { GROUP_SELF_KEY, canGroupAdminAct, applyGroupAdminAction, buildGroupAdminNoticeText, getGroupMemberDisplayName, getGroupMuteRemainingMs, getGroupRole, isGroupMuted, formatMuteRemainingLabel, resolveGroupMemberKeyByName, type GroupAdminAction } from "@/lib/group-admin";
import { extractTextToolDirectiveText } from "@/lib/text-tool-protocol";
import { emitChatPluginEvent, getChatPluginHookBus, runChatPluginTransform } from "@/lib/chat-plugin-hooks";
import { nextPaint } from "@/lib/next-paint";
import { CHAT_PLUGIN_TOAST_EVENT, getChatPluginRuntime } from "@/lib/chat-plugin-runtime";
import { ChatPluginSlot } from "@/components/chat/chat-plugin-slot";
import {
    createOrGetStorySession,
    hydrateStoryStorage,
    loadStorySessionsForOwner,
    saveStoryLaunchTarget,
    updateStorySession,
} from "@/lib/story-storage";
import { ErrorText } from "@/components/ui/error-text";

// ── Call system message detection ──────────────────────────
// Call messages are stored with user/assistant role for correct prompt alternation,
// but should render as centered system notifications in the UI.
const CALL_SYS_RE = /\[我(?:向.+)?(?:發起了|发起了|結束通話了|挂断了|掛斷了|拒絕了|拒绝了|取消了)(?:群?(?:語音|语音|視訊|视频|影片)通話)/;
function isCallSysMsg(msg: ChatMessage): boolean {
    return CALL_SYS_RE.test(msg.content);
}
// 語音條標籤偵測（顯示層兜底用）：與 rich-message-parser 的語音條正則對齊，
// 接受繁／簡／混合寫法與半形／全形括號。只用來決定「要不要重解析」，不直接決定渲染。
const VOICE_TAG_RE = /[\[［]\s*(?:語音條|语音条|語音条)\s*[：:]/;
/** 原文含語音條標籤，但已落庫的批次裡沒有任何一條 audio 訊息 → 解析時漏掉了 */
function hasUnparsedVoiceTag(raw: string, batch: ChatMessage[]): boolean {
    if (!VOICE_TAG_RE.test(raw)) return false;
    return !batch.some(m => m.mediaType === "audio");
}
/** Returns the effective UI role: call messages render as "system" regardless of stored role */
const ACTION_MEDIA_TYPES = new Set(["poke", "accept_red_packet", "decline_red_packet", "accept_transfer", "decline_transfer", "accept_payment_request", "decline_payment_request", "group_admin_notice"]);
// 拍一拍/群管理通知/通話留痕渲染成灰色系統小字，沒有 💭 面板入口——
// 狀態列/內心獨白/狀態值掛上去會被顯示層吞掉，掛載時必須跳過它們
function canCarryFoldedPanel(part: { content?: string; mediaType?: ChatMessage["mediaType"] }): boolean {
    if (part.mediaType === "poke" || part.mediaType === "group_admin_notice") return false;
    return !CALL_SYS_RE.test(part.content || "");
}
function uiRole(msg: ChatMessage): string {
    if (msg.role === "system" || ACTION_MEDIA_TYPES.has(msg.mediaType || "")) return "system";
    if (isCallSysMsg(msg)) return "system";
    return msg.role;
}

function isChatRoomElementVisible(element: HTMLElement | null): boolean {
    if (!element || !element.isConnected) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden";
}

function splitOfflineParagraphs(text: string): string[] {
    const normalized = text.replace(/\r\n?/g, "\n").trim();
    if (!normalized) return [];
    // 空行分段後，單換行也當分段（pre-wrap 下單換行會多出一整行空白）；帶 HTML／表格／清單或雙語「|」的區塊照原樣
    const splitPlainText = (value: string) => value
        .split(/\n\s*\n+/)
        .map(part => part.trim())
        .filter(Boolean)
        .flatMap(splitProseLines);

    const parts: string[] = [];
    const fenceRx = /(^|\n)([ \t]*)(```|~~~)[^\n]*\n[\s\S]*?\n[ \t]*\3(?=\n|$)/g;
    let cursor = 0;
    let match: RegExpExecArray | null;

    while ((match = fenceRx.exec(normalized)) !== null) {
        const fenceStart = match.index + match[1].length;
        const before = normalized.slice(cursor, fenceStart);
        parts.push(...splitPlainText(before));

        const fencedBlock = normalized.slice(fenceStart, fenceRx.lastIndex).trim();
        if (fencedBlock) parts.push(fencedBlock);
        cursor = fenceRx.lastIndex;
    }

    parts.push(...splitPlainText(normalized.slice(cursor)));
    return parts;
}

function hasOfflineHtmlPreview(text: string): boolean {
    return splitOfflineParagraphs(text).some(part => isStandaloneHtmlPreviewContent(part));
}

// 聊天室的一列訊息：deps 每一項都沒變就沿用上次畫好的結果，不重建整列。
// 以前載入更早的訊息、收到新回覆、串流每一幀都會把畫面上全部泡泡重畫一次，聊越久越卡。
// 這則資料壞了、畫不出來時只有這一列顯示說明，整個聊天室照常。
const ChatMessageRow = memo(function ChatMessageRow({ render }: { deps: readonly unknown[]; render: () => React.ReactNode }) {
    return (
        <CrashBoundary name="聊天訊息" resetKey={render} fallback={<div className="chat-sys-msg mx-auto">這則訊息顯示不出來，資料還留著</div>}>
            <ChatMessageRowContent render={render} />
        </CrashBoundary>
    );
}, sameRowDeps);

function ChatMessageRowContent({ render }: { render: () => React.ReactNode }) {
    return <>{render()}</>;
}

const OfflineAssistantTextBlock = memo(function OfflineAssistantTextBlock({
    text,
    defaultExpanded,
}: {
    text: string;
    defaultExpanded: boolean;
}) {
    const paragraphs = useMemo(() => splitOfflineParagraphs(text), [text]);
    if (paragraphs.length <= 1) {
        return <BilingualTextBlock text={text} mode="markdown" defaultExpanded={defaultExpanded} htmlFrameVariant="offline" />;
    }
    return (
        <div className="chat-offline-paragraph-stack">
            {paragraphs.map((paragraph, index) => (
                <div className="chat-offline-paragraph" key={`${index}-${paragraph.slice(0, 16)}`}>
                    <BilingualTextBlock text={paragraph} mode="markdown" defaultExpanded={defaultExpanded} htmlFrameVariant="offline" />
                </div>
            ))}
        </div>
    );
});

const CHAT_VISUAL_MEDIA_TYPES = new Set([
    "sticker",
    "dice",
    "red_packet",
    "transfer",
    "payment_request",
    "gift",
    "contact_card",
    "image",
    "location",
    "music_share",
    "xiaohongshu_note_share",
    "app_card",
    "audio",
    "video",
    "quote",
    "media_file",
]);

const WEIXIN_CLOUD_DELETE_TIMEOUT_MS = 15000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error(message)), timeoutMs);
        promise.then(
            value => {
                window.clearTimeout(timer);
                resolve(value);
            },
            error => {
                window.clearTimeout(timer);
                reject(error);
            },
        );
    });
}

function getWeixinCloudDeleteTargetCount(messages: ChatMessage[]): number {
    const targets = new Set<string>();
    for (const message of messages) {
        const sync = message.cloudSync;
        if (sync?.source !== "weixin-cloud") continue;
        if (!sync.botId || !sync.externalId) continue;
        targets.add(`${sync.botId}\u0000${sync.externalId}`);
    }
    return targets.size;
}

const CHAT_MEDIA_BUBBLE_TYPES = new Set([
    "sticker",
    "dice",
    "red_packet",
    "transfer",
    "payment_request",
    "gift",
    "contact_card",
    "image",
    "location",
    "music_share",
    "xiaohongshu_note_share",
    "app_card",
    "media_file",
]);

const STANDALONE_CARD_BUBBLE_STYLE = {
    background: "transparent",
    border: "none",
    boxShadow: "none",
    backdropFilter: "none",
    WebkitBackdropFilter: "none",
    padding: 0,
    overflow: "visible",
} as const;

function getChatFlowVisibleContent(msg: ChatMessage, displayContent?: string): string {
    return normalizeTextBubbleContent(displayContent ?? msg.content);
}

function isChatVisualMedia(msg: ChatMessage): boolean {
    return !!msg.mediaType && CHAT_VISUAL_MEDIA_TYPES.has(msg.mediaType);
}
/** 思維鏈觸發條的單行摘要：取首個非空行並剝離 markdown 標記（**、`、# 等），避免星號原樣顯示 */
function reasoningPreviewLine(text: string): string {
    for (const rawLine of text.split("\n")) {
        const line = rawLine
            .replace(/```+/g, "")
            .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
            .replace(/\*\*([^*]+)\*\*/g, "$1")
            .replace(/__([^_]+)__/g, "$1")
            .replace(/\*([^*]+)\*/g, "$1")
            .replace(/`([^`]+)`/g, "$1")
            .replace(/^\s*#{1,6}\s+/, "")
            .replace(/^\s*>\s+/, "")
            .replace(/^\s*[-*+]\s+/, "")
            .replace(/[*`]+/g, "")
            .trim();
        if (line) return line;
    }
    return "思考過程";
}

function isHiddenChatFlowMessage(msg: ChatMessage, displayContent?: string): boolean {
    if (msg.mediaType === "tool_result" || msg.mediaType === "tool_call") return true;
    return !isChatVisualMedia(msg)
        && !getChatFlowVisibleContent(msg, displayContent)
        && uiRole(msg) !== "system"
        && !msg.statusPanel
        && !msg.innerMonologue
        && !msg.reasoningText;
}

// ── Background generation tracking ──────────────────────────
const GENERATING_PREFIX = "chat-generating:";
const CHAT_BG_COMPLETE = "chat-bg-complete";
const CHAT_OFFLINE_MODE_PREFIX = "chat-offline-mode:";
const CHAT_THEATER_MODE_PREFIX = "chat-theater-mode:";
const GENERATING_LOCK_TTL_MS = 5 * 60 * 1000;
const OFFLINE_INITIAL_LOAD = 10;
const OFFLINE_LOAD_MORE_COUNT = 10;

type PendingNativeToolCall = {
    id: string;
    name: string;
};

type ActiveGenerationRun = {
    runId: string;
    controller: AbortController;
    pendingNativeToolCalls: PendingNativeToolCall[];
    /** 讓背景的追問、定時訊息知道這個聊天室正在回，別同時再送一次 */
    end: () => void;
};

type ActiveOfflineRun = { runId: string; controller: AbortController; startedAt: number; input: string };

type GenerationRunGuard = {
    signal?: AbortSignal;
    isActive?: () => boolean;
};

type AssistantMessageDraft = Omit<ChatMessage, "id" | "createdAt" | "status"> & { status?: ChatMessage["status"] };

type ManagedGenerationOptions = {
    history: ChatMessage[];
    errorPrefix?: string;
    onDecline?: () => void | Promise<void>;
};

const EMPTY_GROUP_REPLY_NOTICE = "⚠️ 這次的回覆沒有一段對得上群裡的人，所以沒顯示；原文在「聊天 → 主頁 → 底層呼叫大模型日誌」";
/** 線下那輪結束（成功或失敗）：離開過再回來的畫面靠這個重新載入 */
const OFFLINE_GENERATION_DONE_EVENT = "chat-offline-generation-done";

const PARTIAL_OFFLINE_MESSAGE = "收到一半斷線了，先留住前面那段；長按可以重試（會再算一次）";

const activeGenerationRuns = new Map<string, ActiveGenerationRun>();
const activeOfflineGenerationRuns = new Map<string, ActiveOfflineRun>();

function generationLockKey(sessionId: string): string {
    return GENERATING_PREFIX + sessionId;
}

function setGenerationLock(sessionId: string): void {
    kvSet(generationLockKey(sessionId), JSON.stringify({ startedAt: Date.now() }));
}

function clearGenerationLock(sessionId: string): void {
    kvRemove(generationLockKey(sessionId));
}

function hasActiveGenerationLock(sessionId: string): boolean {
    // 真的還在跑就算，寫超過五分鐘的長回覆也不會被當成沒在生成
    if (activeGenerationRuns.has(sessionId)) return true;
    const key = generationLockKey(sessionId);
    const raw = kvGet(key);
    if (!raw) return false;
    let startedAt = 0;
    try {
        const parsed = JSON.parse(raw);
        startedAt = Number(parsed?.startedAt) || 0;
    } catch {
        startedAt = 0;
    }
    if (!startedAt || Date.now() - startedAt > GENERATING_LOCK_TTL_MS) {
        kvRemove(key);
        return false;
    }
    return true;
}

function createGenerationRun(sessionId: string): ActiveGenerationRun {
    const existing = activeGenerationRuns.get(sessionId);
    existing?.controller.abort();
    const run: ActiveGenerationRun = {
        runId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        controller: new AbortController(),
        pendingNativeToolCalls: [],
        end: beginGenerationRun(`chat:${sessionId}`),
    };
    activeGenerationRuns.set(sessionId, run);
    return run;
}

function isGenerationRunActive(sessionId: string, runId: string): boolean {
    const run = activeGenerationRuns.get(sessionId);
    return Boolean(run && run.runId === runId && !run.controller.signal.aborted);
}

function finishGenerationRun(sessionId: string, runId: string): boolean {
    const run = activeGenerationRuns.get(sessionId);
    if (!run || run.runId !== runId) return false;
    activeGenerationRuns.delete(sessionId);
    run.end();
    return true;
}

function trackNativeToolCalls(sessionId: string, runId: string, calls: PendingNativeToolCall[]): void {
    const run = activeGenerationRuns.get(sessionId);
    if (!run || run.runId !== runId) return;
    const existingIds = new Set(run.pendingNativeToolCalls.map(call => call.id));
    for (const call of calls) {
        if (call.id && !existingIds.has(call.id)) {
            run.pendingNativeToolCalls.push(call);
            existingIds.add(call.id);
        }
    }
}

function resolveNativeToolCall(sessionId: string, runId: string, toolCallId: string): void {
    const run = activeGenerationRuns.get(sessionId);
    if (!run || run.runId !== runId) return;
    run.pendingNativeToolCalls = run.pendingNativeToolCalls.filter(call => call.id !== toolCallId);
}

function cancelGenerationRun(sessionId: string): ActiveGenerationRun | null {
    const run = activeGenerationRuns.get(sessionId);
    if (!run) return null;
    run.controller.abort();
    activeGenerationRuns.delete(sessionId);
    run.end();
    return run;
}

function isAbortLikeError(error: unknown): boolean {
    if (!error) return false;
    if (error instanceof DOMException && error.name === "AbortError") return true;
    if (error instanceof Error) {
        return error.name === "AbortError" || /aborted|abort/i.test(error.message);
    }
    return false;
}

function throwIfGenerationStopped(guard?: GenerationRunGuard): void {
    throwIfAborted(guard?.signal);
    if (guard?.isActive && !guard.isActive()) {
        throw new DOMException("Aborted", "AbortError");
    }
}

function createOfflineGenerationRun(sessionId: string, input: string): ActiveOfflineRun {
    const existing = activeOfflineGenerationRuns.get(sessionId);
    existing?.controller.abort();
    const run = {
        runId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        controller: new AbortController(),
        startedAt: Date.now(),
        input,
    };
    activeOfflineGenerationRuns.set(sessionId, run);
    return run;
}

function isOfflineGenerationRunActive(sessionId: string, runId: string): boolean {
    const run = activeOfflineGenerationRuns.get(sessionId);
    return Boolean(run && run.runId === runId && !run.controller.signal.aborted);
}

function finishOfflineGenerationRun(sessionId: string, runId: string): boolean {
    const run = activeOfflineGenerationRuns.get(sessionId);
    if (!run || run.runId !== runId) return false;
    activeOfflineGenerationRuns.delete(sessionId);
    return true;
}

function cancelOfflineGenerationRun(sessionId: string): boolean {
    const run = activeOfflineGenerationRuns.get(sessionId);
    if (!run) return false;
    run.controller.abort();
    activeOfflineGenerationRuns.delete(sessionId);
    return true;
}

// ── Rich media reprocessing on mount ──────────────────────────

const TIME_GAP = 1 * 60 * 1000;

function shouldShowTimestamp(currentMsg: string, prevMsg: string | null): boolean {
    if (!prevMsg) return true; // First message always shows time
    return new Date(currentMsg).getTime() - new Date(prevMsg).getTime() > TIME_GAP;
}

type ChatRoomProps = {
    session: ChatSession;
    onBack: () => void;
    /** 會話在設定頁被刪除後回撥：由外層解除安裝本聊天室並回到列表 */
    onDeleted?: () => void;
    /** Fix D：phone-chat-app 傳入；快取中未顯示的聊天室不掛 viewport hook、不量測。 */
    active?: boolean;
};

type OfflineActionTarget = {
    turnId: string;
    role: "user" | "assistant";
};

type ContextMenuAnchor = {
    x: number;
    y: number;
};

type RenderChatMessage = ChatMessage & {
    displayProjected?: boolean;
    displaySourceId?: string;
};

type ScrollAnchorSnapshot = {
    messageId: string;
    offsetDelta: number;
};

type PendingMessageJump = {
    messageId: string;
    fallbackMessageId?: string;
};

const TRANSIENT_MESSAGE_PREFIX = "ui-transient-";
type RichModalKind = "photo" | "text_photo" | "red_packet" | "transfer" | "location" | "transfer_target" | "voice_msg" | "gift" | "system_instruction" | "watch_together";
type ChatTextInputHandle = {
    appendText: (text: string, options?: { focus?: boolean }) => void;
    clear: () => void;
    getText: () => string;
};
type OfflineTextInputHandle = {
    getText: () => string;
    appendText: (text: string, options?: { focus?: boolean }) => void;
    clear: () => void;
    setText: (text: string) => void;
    restoreIfEmpty: (text: string) => void;
};

function isTransientMessage(msg: Pick<ChatMessage, "id"> | string): boolean {
    return (typeof msg === "string" ? msg : msg.id).startsWith(TRANSIENT_MESSAGE_PREFIX);
}

function copyTextToClipboard(text: string): void {
    const fallbackCopy = () => {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0";
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        try { document.execCommand("copy"); } catch {}
        document.body.removeChild(ta);
    };
    if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).catch(fallbackCopy);
    } else {
        fallbackCopy();
    }
}

function MemoryWriteRequestCard({
    msg,
    onApprove,
    onIgnore,
}: {
    msg: ChatMessage;
    onApprove: (msg: ChatMessage) => void | Promise<void>;
    onIgnore: (msg: ChatMessage) => void;
}) {
    const status = msg.mediaData?.memoryRequestStatus || "pending";
    const content = msg.mediaData?.memoryContent || msg.content;
    const reason = msg.mediaData?.memoryReason;
    const importance = msg.mediaData?.memoryImportance;
    const statusText = status === "approved" ? "已寫入長期記憶" : status === "ignored" ? "已忽略本次寫入" : "等待你確認";

    return (
        <div className="w-[280px] rounded-2xl border border-[var(--c-input-border)] bg-[var(--c-card)]/95 backdrop-blur px-4 py-3 flex flex-col gap-3 ui-bubble-shadow">
            <div className="flex items-center justify-between gap-3">
                <span className="menu-label">對方想記住這件事</span>
                <span className="menu-desc !mt-0 shrink-0">{statusText}</span>
            </div>
            <div className="rounded-xl bg-[var(--c-input)]/70 px-3 py-2">
                <p className="menu-desc !mt-0 leading-6 whitespace-pre-wrap">{content}</p>
            </div>
            {(reason || typeof importance === "number") && (
                <div className="flex flex-col gap-1">
                    {reason && <span className="menu-desc !mt-0">原因：{reason}</span>}
                    {typeof importance === "number" && <span className="menu-desc !mt-0">重要性：{importance.toFixed(2)}</span>}
                </div>
            )}
            {status === "pending" ? (
                <div className="flex gap-2">
                    <button onClick={() => void onApprove(msg)} className="ui-btn ui-btn-primary flex-1">確認寫入</button>
                    <button onClick={() => onIgnore(msg)} className="ui-btn ui-btn-outline flex-1">忽略</button>
                </div>
            ) : null}
        </div>
    );
}

function SystemInstructionCard({ content }: { content: string }) {
    return (
        <>
            <div className="chat-system-instruction-head">
                <span className="chat-system-instruction-title">系統指令</span>
            </div>
            <div className="chat-system-instruction-body">{content}</div>
        </>
    );
}

type CustomChatPlusPresentation = "panel" | "modal" | "fullscreen" | "none";

type ActiveCustomChatPlus = {
    app: InstalledCustomApp;
    action: RegisteredCustomAppChatPlusAction;
    presentation: Exclude<CustomChatPlusPresentation, "fullscreen">;
    launchContext: Record<string, unknown>;
};

function getCustomChatPlusPresentation(action: RegisteredCustomAppChatPlusAction): CustomChatPlusPresentation {
    if (action.presentation === "fullscreen" || action.presentation === "app") return "fullscreen";
    if (action.presentation === "modal") return "modal";
    if (action.presentation === "none") return "none";
    return "panel";
}

function normalizeCustomPanelHeight(value: unknown): string | undefined {
    const text = String(value ?? "").trim();
    if (!text) return undefined;
    if (/^\d{2,3}$/.test(text)) return `${Math.max(220, Math.min(680, Number(text)))}px`;
    if (/^\d{2,3}px$/.test(text)) return text;
    if (/^\d{2,3}vh$/.test(text)) return text;
    if (/^calc\([^)]+\)$/.test(text)) return text;
    return undefined;
}

const ChatTextInputBar = memo(forwardRef<ChatTextInputHandle, {
    characterName: string;
    characterId: string;
    stickerCharacterIds?: string[];
    isGroup: boolean;
    isSpectator: boolean;
    muteUntilMs: number;
    isGenerating: boolean;
    theaterMode: boolean;
    enterToSendEnabled: boolean;
    quotingMessage: ChatMessage | null;
    showEmojiPanel: boolean;
    showStickerPanel: boolean;
    showPlusMenu: boolean;
    customPlusActions: RegisteredCustomAppChatPlusAction[];
    onClearQuote: () => void;
    onToggleOfflineMode: () => void;
    onClosePanels: () => void;
    onToggleEmojiPanel: () => void;
    onToggleStickerPanel: () => void;
    onTogglePlusMenu: () => void;
    onToggleTheaterMode: () => void;
    onCloseTheaterMode: () => void;
    onOpenRichModal: (modal: RichModalKind) => void;
    onOpenCustomPlusAction: (action: RegisteredCustomAppChatPlusAction) => void;
    onStartVideoCall: () => void;
    onStartVoiceCall: () => void;
    onSendText: (text: string, options?: { autoReply?: boolean }) => boolean;
    onStopGeneration: () => void;
    onTriggerAIResponse: () => void;
	onSendSticker: (name: string, url?: string) => void;
}>(function ChatTextInputBar({
    characterName,
    characterId,
    stickerCharacterIds,
    isGroup,
    isSpectator,
    muteUntilMs,
    isGenerating,
    theaterMode,
    enterToSendEnabled,
    quotingMessage,
    showEmojiPanel,
    showStickerPanel,
    showPlusMenu,
    customPlusActions,
    onClearQuote,
    onToggleOfflineMode,
    onClosePanels,
    onToggleEmojiPanel,
    onToggleStickerPanel,
    onTogglePlusMenu,
    onToggleTheaterMode,
    onCloseTheaterMode,
    onOpenRichModal,
    onOpenCustomPlusAction,
    onStartVideoCall,
    onStartVoiceCall,
    onSendText,
    onStopGeneration,
    onTriggerAIResponse,
    onSendSticker,
}, ref) {
    // Fix D：非受控 textarea。inputText 只剩「鏡像」：供聯想 query、送出按鈕
    // disabled、title 讀取；真正的文字以 textarea DOM 為準，打字期間 React
    // 不再把 state 餵回 .value，注音組字不會被重渲染打斷。
    const [inputText, setInputText] = useState("");
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const composingRef = useRef(false);
    const pendingAppendRef = useRef<string[]>([]);
    // 表情包搜尋聯想：ESC/失焦置 true 隱藏，輸入變化重新開啟
    const [suggestClosed, setSuggestClosed] = useState(false);
    // 圍觀群/被禁言：輸入與富媒體入口全部鎖定，只留線下切換和生成按鈕
    const [muteNowTick, setMuteNowTick] = useState(() => Date.now());
    useEffect(() => {
        if (!muteUntilMs || muteUntilMs <= Date.now()) return;
        const timer = window.setInterval(() => setMuteNowTick(Date.now()), 30000);
        return () => window.clearInterval(timer);
    }, [muteUntilMs]);
    const muteRemainingMs = muteUntilMs > muteNowTick ? muteUntilMs - muteNowTick : 0;
    const inputLocked = isSpectator || muteRemainingMs > 0;

    const resetTextareaHeight = () => {
        if (textareaRef.current) textareaRef.current.style.height = "auto";
    };

    const readDraft = useCallback(() => textareaRef.current?.value ?? inputText, [inputText]);
    const clearDraft = useCallback(() => {
        const ta = textareaRef.current;
        if (ta) ta.value = "";
        setInputText("");
        resetTextareaHeight();
    }, []);
    const flushPendingAppend = useCallback(() => {
        const ta = textareaRef.current;
        if (!ta || pendingAppendRef.current.length === 0) return;
        const text = pendingAppendRef.current.join("");
        pendingAppendRef.current = [];
        ta.value = ta.value + text;
        setInputText(ta.value);
        requestAnimationFrame(() => {
            ta.style.height = "auto";
            ta.style.height = Math.min(ta.scrollHeight, 120) + "px";
        });
    }, []);
    const appendText = useCallback((text: string, options?: { focus?: boolean }) => {
        const ta = textareaRef.current;
        if (!ta) return;
        // 組字期間絕對不指派 .value：先排隊，等組字結束再補上。
        if (composingRef.current) {
            pendingAppendRef.current.push(text);
            return;
        }
        ta.value = ta.value + text;
        setInputText(ta.value);
        requestAnimationFrame(() => {
            ta.style.height = "auto";
            ta.style.height = Math.min(ta.scrollHeight, 120) + "px";
            if (options?.focus !== false) ta.focus();
        });
    }, []);

    useImperativeHandle(ref, () => ({
        appendText,
        clear: clearDraft,
        getText: () => textareaRef.current?.value ?? "",
    }), [appendText, clearDraft]);

    const handleSubmit = () => {
        if (inputLocked) return;
        if (isGenerating) {
            onStopGeneration();
            return;
        }
        // 組字期間 Enter／送出不動作（組字結束後使用者可再按一次）。
        if (composingRef.current) return;
        const trimmed = readDraft().trim();
        if (!trimmed) return;
        if (!onSendText(trimmed)) return;
        clearDraft();
        onClosePanels();
    };

    // 送出後鍵盤不收：按傳送鍵時若輸入框正聚焦，攔下按鈕搶焦點，送出後把焦點留在輸入框。
    // 角色自動回覆看「鍵盤收起後幾秒」，所以只有使用者點空白處收起鍵盤才會開始倒數。
    const keepFocusOnSendRef = useRef(false);
    const handleSendPointerDown = (event: { preventDefault: () => void }) => {
        const focused = typeof document !== "undefined" ? document.activeElement : null;
        keepFocusOnSendRef.current = !isGenerating && focused === textareaRef.current && focused !== null;
        if (keepFocusOnSendRef.current) event.preventDefault();
    };
    const handleSendClick = () => {
        const keepFocus = keepFocusOnSendRef.current;
        keepFocusOnSendRef.current = false;
        handleSubmit();
        if (keepFocus && textareaRef.current && document.activeElement !== textareaRef.current) {
            textareaRef.current.focus({ preventScroll: true });
        }
    };

    const panelOpen = showEmojiPanel || showStickerPanel || showPlusMenu;
    const suggestCharacterIds = useMemo(
        () => (isGroup ? (stickerCharacterIds || []) : characterId ? [characterId] : []),
        [isGroup, stickerCharacterIds, characterId],
    );
    const suggestEnabled = !inputLocked && !panelOpen && !suggestClosed && inputText.trim().length > 0;
    // ＋選單「轉帳」圖示裡的符號照聊天的幣別（私聊照對方所在地、群聊照使用者），沒設是 $
    const plusMenuCurrencySymbol = resolveSessionCurrency({ isGroup, contactId: characterId }).symbol;
    const plusMenuItems = [
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" /></svg>, label: "照片牆", onClick: () => onOpenRichModal("photo") },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2" /><line x1="7" y1="8" x2="17" y2="8" /><line x1="7" y1="12" x2="14" y2="12" /><line x1="7" y1="16" x2="11" y2="16" /></svg>, label: "文字圖片", onClick: () => onOpenRichModal("text_photo") },
        { icon: <AlertCircle size={22} strokeWidth={1.5} color="var(--c-text)" />, label: "系統指令", onClick: () => onOpenRichModal("system_instruction") },
        { icon: <Clapperboard size={22} strokeWidth={1.5} color={theaterMode ? "var(--c-icon-active)" : "var(--c-text)"} />, label: "番外指令模式", active: theaterMode, onClick: onToggleTheaterMode },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M23 7l-7 5 7 5V7z" /><rect x="1" y="5" width="15" height="14" rx="2" ry="2" /></svg>, label: "視訊通話", onClick: onStartVideoCall },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><line x1="12" y1="19" x2="12" y2="22" /></svg>, label: "語音通話", onClick: onStartVoiceCall },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="5" width="20" height="14" rx="2" /><line x1="2" y1="10" x2="22" y2="10" /></svg>, label: "紅包", onClick: () => onOpenRichModal("red_packet") },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><text x="12" y="12" dominantBaseline="central" textAnchor="middle" fontSize={Math.round(25 * currencyIconFontRatio(plusMenuCurrencySymbol))} fill="var(--c-text)" stroke="none">{plusMenuCurrencySymbol}</text></svg>, label: "轉帳", onClick: () => onOpenRichModal(isGroup ? "transfer_target" : "transfer") },
        { icon: <Gift size={22} strokeWidth={1.5} color="var(--c-text)" />, label: "禮物", onClick: () => onOpenRichModal("gift") },
        ...(isGroup ? [] : [{ icon: <MonitorPlay size={22} strokeWidth={1.5} color="var(--c-text)" />, label: "一起看", onClick: () => onOpenRichModal("watch_together") }]),
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" /><circle cx="12" cy="10" r="3" /></svg>, label: "位置", onClick: () => onOpenRichModal("location") },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><line x1="12" y1="19" x2="12" y2="22" /><line x1="8" y1="22" x2="16" y2="22" /></svg>, label: "語音條", onClick: () => onOpenRichModal("voice_msg") },
        ...customPlusActions.map(action => ({
            icon: action.appIconDataUrl
                ? <span className="chat-plus-custom-app-icon" style={{ backgroundImage: `url(${action.appIconDataUrl})` }} aria-hidden="true" />
                : <Blocks size={22} strokeWidth={1.5} color="var(--c-text)" />,
            label: action.label,
            onClick: () => onOpenCustomPlusAction(action),
        })),
    ];

    return (
        <div className="chat-input-bar chat-room-main-pane flex flex-col" data-ui="input" data-one-row="">
            {theaterMode && (
                <div className="chat-theater-mode-strip" role="status">
                    <span className="chat-theater-mode-icon" aria-hidden="true">
                        <Clapperboard size={16} strokeWidth={1.8} />
                    </span>
                    <span className="chat-theater-mode-title">番外指令模式</span>
                    <button
                        type="button"
                        className="chat-theater-mode-close"
                        onClick={onCloseTheaterMode}
                        aria-label="關閉番外指令模式"
                        title="關閉番外指令模式"
                    >
                        <X size={14} strokeWidth={2} />
                    </button>
                </div>
            )}
            {quotingMessage && (
                <div className="chat-quote-bar">
                    <div className="flex-1 ts-12 text-[var(--c-icon)] overflow-hidden text-ellipsis whitespace-nowrap">
                        引用 {quotingMessage.role === "user" ? "你" : characterName}: {quotingMessage.content.slice(0, 40)}
                    </div>
                    <button onClick={onClearQuote} className="ui-bare-btn text-[var(--c-icon)] ts-16 leading-none p-[2px]">✕</button>
                </div>
            )}

            {suggestEnabled && (
                <StickerSearchSuggest
                    query={inputText}
                    characterIds={suggestCharacterIds}
                    onSend={(name, url) => {
                        onSendSticker(name, url);
                        clearDraft();
                    }}
                    onClose={() => setSuggestClosed(true)}
                />
            )}
            <textarea
                ref={textareaRef}
                rows={1}
                defaultValue=""
                onChange={e => {
                    // 只更新鏡像（供聯想／送出按鈕用），不把 state 餵回 .value。
                    setInputText(e.target.value);
                    setSuggestClosed(false);
                    e.target.style.height = "auto";
                    e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px";
                }}
                onCompositionStart={() => { composingRef.current = true; }}
                onCompositionEnd={() => {
                    composingRef.current = false;
                    flushPendingAppend();
                }}
                onFocus={(e) => {
                    if (panelOpen) {
                        e.target.blur();
                        onClosePanels();
                        const target = e.target as HTMLTextAreaElement;
                        requestAnimationFrame(() => requestAnimationFrame(() => target.focus()));
                    }
                    setSuggestClosed(false);
                }}
                onBlur={() => setSuggestClosed(true)}
                onKeyDown={e => {
                    if (e.key === "Escape") {
                        setSuggestClosed(true);
                        return;
                    }
                    // 組字期間不送出（keyCode 229 不可單獨當組字訊號，見 lib/chat-input-keyboard.ts；
                    // 這裡以 composingRef＋nativeEvent.isComposing 為準）。
                    if (composingRef.current || e.nativeEvent.isComposing) return;
                    if (shouldSendChatInputOnEnter(e, enterToSendEnabled)) {
                        e.preventDefault();
                        handleSubmit();
                    }
                }}
                enterKeyHint={enterToSendEnabled ? "send" : "enter"}
                className="chat-input-textarea"
                disabled={inputLocked}
                placeholder={inputLocked
                    ? (isSpectator ? "圍觀中，你不在這個群裡" : `禁言中，剩餘${Math.ceil(muteRemainingMs / 60000)}分鐘`)
                    : (theaterMode ? "寫下番外指令..." : undefined)}
            />

            <div className="chat-input-actions">
                <button
                    onClick={onToggleOfflineMode}
                    data-key="place" className="ui-bare-btn text-[var(--c-text)] chat-offline-toggle"
                    aria-label="線下模式"
                    title="線下模式"
                >
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0Z" />
                        <circle cx="12" cy="10" r="3" />
                    </svg>
                </button>
                <button data-key="emoji" onClick={onToggleEmojiPanel} disabled={inputLocked} className="ui-bare-btn text-[var(--c-text)]" style={inputLocked ? { opacity: 0.35 } : undefined}>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M8 14s1.5 2 4 2 4-2 4-2" /><line x1="9" y1="9" x2="9.01" y2="9" /><line x1="15" y1="9" x2="15.01" y2="9" /></svg>
                </button>
                <button data-key="sticker" onClick={onToggleStickerPanel} disabled={inputLocked} className="ui-bare-btn text-[var(--c-text)]" style={inputLocked ? { opacity: 0.35 } : undefined}>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z" /><polyline points="14 3 14 8 21 8" /><path d="M8 13h0" /><path d="M16 13h0" /><path d="M10 17c.5.3 1.2.5 2 .5s1.5-.2 2-.5" /></svg>
                </button>
                <button data-key="plus" onClick={onTogglePlusMenu} disabled={inputLocked} className="ui-bare-btn text-[var(--c-text)]" style={inputLocked ? { opacity: 0.35 } : undefined}>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="16" /><line x1="8" y1="12" x2="16" y2="12" /></svg>
                </button>
                <button
                    data-key="send"
                    onPointerDown={handleSendPointerDown}
                    onMouseDown={(event) => { if (keepFocusOnSendRef.current) event.preventDefault(); }}
                    onClick={handleSendClick}
                    disabled={!isGenerating && (inputLocked || !inputText.trim())}
                    style={inputLocked && !isGenerating ? { opacity: 0.35 } : undefined}
                    className="ui-bare-btn text-[var(--c-text)]"
                    aria-label={isGenerating ? "停止本輪生成" : "傳送"}
                    title={isGenerating ? "停止本輪生成" : "傳送"}
                >
                    {isGenerating ? (
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <circle cx="12" cy="12" r="10" />
                            <rect x="9" y="9" width="6" height="6" rx="1" />
                        </svg>
                    ) : (
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>
                    )}
                </button>
                {!isGenerating && (
                    <button
                        data-key="reply"
                        className="ui-bare-btn text-[var(--c-text)]"
                        title={!inputLocked && inputText.trim() ? "傳送輸入框內容並觸發回覆" : "觸發 AI 主動回覆"}
                        onClick={() => {
                            const trimmed = readDraft().trim();
                            // 輸入框已有文字：傳送輸入框內容並立即觸發模型回覆（一次按鍵完成），
                            // 避免「打完字卻忘記傳送」；沒文字時才只觸發 AI 主動回覆
                            if (!inputLocked && trimmed) {
                                if (!onSendText(trimmed, { autoReply: true })) return;
                                clearDraft();
                            } else {
                                onTriggerAIResponse();
                            }
                            onClosePanels();
                        }}
                    >
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.582a.5.5 0 0 1 0 .963L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
                            <path d="M20 3v4" /><path d="M22 5h-4" />
                        </svg>
                    </button>
                )}
            </div>

            {showPlusMenu && (
                <div className="chat-plus-menu">
                    {plusMenuItems.map((item, i) => (
                        <div key={`${item.label}-${i}`} onClick={item.onClick} className="chat-plus-menu-item flex flex-col items-center gap-1.5 cursor-pointer" {...(item.active ? { "data-active": "" } : {})}>
                            <div className="chat-plus-icon-box">
                                {item.icon}
                            </div>
                            <span className="ts-11 text-[var(--c-text)]">{item.label}</span>
                        </div>
                    ))}
                </div>
            )}
            {showPlusMenu && (
                <ChatPluginSlot name="chat.inputToolbar" slotProps={{ isGroup }} className="chat-plugin-input-toolbar" />
            )}

            {showEmojiPanel && (
                <EmojiPanel
                    onSelect={(emoji) => appendText(emoji, { focus: false })}
                    onEffectSend={(text) => {
                        if (inputLocked || isGenerating) return;
                        onSendText(text);
                        onClosePanels();
                    }}
                />
            )}

            {showStickerPanel && (
                <StickerPanel
                    onSend={onSendSticker}
                    characterId={characterId}
                    characterIds={stickerCharacterIds}
                />
            )}
        </div>
    );
}));

const OfflineTextInputBar = memo(forwardRef<OfflineTextInputHandle, {
    isOfflineGenerating: boolean;
    isSpectator: boolean;
    showEmojiPanel: boolean;
    enterToSendEnabled: boolean;
    onToggleOfflineMode: () => void;
    onCloseEmojiPanel: () => void;
    onToggleEmojiPanel: () => void;
    onSendText: (text: string) => boolean;
    onStopGeneration: () => void;
    /** 線下寫法；本體私聊不顯示切換（傳 null） */
    offlineStyle: OfflineStyle | null;
    onToggleOfflineStyle: () => void;
}>(function OfflineTextInputBar({
    offlineStyle,
    onToggleOfflineStyle,
    isOfflineGenerating,
    isSpectator,
    showEmojiPanel,
    enterToSendEnabled,
    onToggleOfflineMode,
    onCloseEmojiPanel,
    onToggleEmojiPanel,
    onSendText,
    onStopGeneration,
}, ref) {
    const [inputText, setInputText] = useState("");
    const inputTextRef = useRef("");
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    // Fix D：與線上輸入列同樣的非受控寫法（inputText 只剩鏡像）。
    const composingRef = useRef(false);
    const pendingAppendRef = useRef<string[]>([]);

    const resetTextareaHeight = () => {
        if (textareaRef.current) textareaRef.current.style.height = "auto";
    };

    const resizeTextarea = useCallback(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.style.height = "auto";
        ta.style.height = Math.min(ta.scrollHeight, 120) + "px";
    }, []);

    const setTextAndResize = useCallback((text: string) => {
        inputTextRef.current = text;
        setInputText(text);
        if (textareaRef.current) textareaRef.current.value = text;
        requestAnimationFrame(resizeTextarea);
    }, [resizeTextarea]);

    const appendText = useCallback((text: string, options?: { focus?: boolean }) => {
        const ta = textareaRef.current;
        if (!ta) return;
        // 組字期間絕對不指派 .value：先排隊，等組字結束再補上。
        if (composingRef.current) {
            pendingAppendRef.current.push(text);
            return;
        }
        ta.value = ta.value + text;
        inputTextRef.current = ta.value;
        setInputText(ta.value);
        requestAnimationFrame(() => {
            resizeTextarea();
            if (options?.focus !== false) textareaRef.current?.focus();
        });
    }, [resizeTextarea]);
    const flushPendingAppend = useCallback(() => {
        const ta = textareaRef.current;
        if (!ta || pendingAppendRef.current.length === 0) return;
        const text = pendingAppendRef.current.join("");
        pendingAppendRef.current = [];
        ta.value = ta.value + text;
        setTextAndResize(ta.value);
    }, [setTextAndResize]);

    useImperativeHandle(ref, () => ({
        clear: () => {
            inputTextRef.current = "";
            setInputText("");
            if (textareaRef.current) textareaRef.current.value = "";
            resetTextareaHeight();
        },
        setText: setTextAndResize,
        restoreIfEmpty: (text: string) => {
            if (inputTextRef.current.trim()) return;
            setTextAndResize(text);
        },
        getText: () => textareaRef.current?.value ?? "",
        appendText,
    }), [appendText, setTextAndResize]);

    const handleSubmit = () => {
        if (isOfflineGenerating) {
            onSendText(inputTextRef.current);
            return;
        }
        const trimmed = inputTextRef.current.trim();
        if (!trimmed && !isSpectator) return;
        if (!onSendText(trimmed)) return;
        inputTextRef.current = "";
        setInputText("");
        if (textareaRef.current) textareaRef.current.value = "";
        resetTextareaHeight();
    };

    return (
        <div className="chat-input-bar chat-room-main-pane flex flex-col" data-ui="input" data-one-row="">
            <textarea
                ref={textareaRef}
                rows={1}
                defaultValue=""
                onChange={e => {
                    inputTextRef.current = e.target.value;
                    setInputText(e.target.value);
                    e.target.style.height = "auto";
                    e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px";
                }}
                onCompositionStart={() => { composingRef.current = true; }}
                onCompositionEnd={() => {
                    composingRef.current = false;
                    flushPendingAppend();
                }}
                onFocus={(e) => {
                    if (showEmojiPanel) {
                        e.target.blur();
                        onCloseEmojiPanel();
                        const target = e.target as HTMLTextAreaElement;
                        requestAnimationFrame(() => requestAnimationFrame(() => target.focus()));
                    }
                }}
                onKeyDown={e => {
                    if (composingRef.current || e.nativeEvent.isComposing) return;
                    if (shouldSendChatInputOnEnter(e, enterToSendEnabled)) {
                        e.preventDefault();
                        handleSubmit();
                    }
                }}
                enterKeyHint={enterToSendEnabled ? "send" : "enter"}
                className="chat-input-textarea"
                disabled={isSpectator}
                placeholder={isSpectator ? "圍觀中，點右側按鈕推進他們的線下互動" : undefined}
            />
            <div className="chat-input-actions">
                <button
                    data-key="online"
                    type="button"
                    onClick={onToggleOfflineMode}
                    disabled={isOfflineGenerating}
                    className="ui-bare-btn text-[var(--c-text)]"
                    aria-label="返回線上模式"
                    title="返回線上模式"
                >
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z" />
                        <path d="M8 9h8" />
                        <path d="M8 13h5" />
                    </svg>
                </button>
                {offlineStyle && (
                    <button
                        type="button"
                        onClick={onToggleOfflineStyle}
                        disabled={isOfflineGenerating}
                        className="chat-offline-style-toggle"
                        aria-label={`線下寫法：${OFFLINE_STYLE_LABELS[offlineStyle]}，點一下換成${OFFLINE_STYLE_LABELS[offlineStyle === "inner" ? "action" : "inner"]}`}
                        title="線下寫法"
                    >
                        {OFFLINE_STYLE_LABELS[offlineStyle]}
                    </button>
                )}
                <button
                    data-key="emoji"
                    onClick={onToggleEmojiPanel}
                    disabled={isSpectator}
                    className="ui-bare-btn text-[var(--c-text)]"
                    style={isSpectator ? { opacity: 0.35 } : undefined}
                    aria-label="表情"
                    title="表情"
                >
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M8 14s1.5 2 4 2 4-2 4-2" /><line x1="9" y1="9" x2="9.01" y2="9" /><line x1="15" y1="9" x2="15.01" y2="9" /></svg>
                </button>
                <button
                    data-key="send"
                    type="button"
                    onClick={() => { if (isOfflineGenerating) onStopGeneration(); else handleSubmit(); }}
                    disabled={!isOfflineGenerating && !isSpectator && !inputText.trim()}
                    className="ui-bare-btn text-[var(--c-text)]"
                    aria-label={isOfflineGenerating ? "停止線下生成" : "傳送"}
                    title={isOfflineGenerating ? "停止線下生成" : "傳送"}
                >
                    {isOfflineGenerating ? (
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <circle cx="12" cy="12" r="10" />
                            <rect x="9" y="9" width="6" height="6" rx="1" />
                        </svg>
                    ) : (
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>
                    )}
                </button>
            </div>
            {showEmojiPanel && (
                <EmojiPanel onSelect={(emoji) => appendText(emoji, { focus: false })} />
            )}
        </div>
    );
}));

export function ChatRoom({ session, onBack, onDeleted, active }: ChatRoomProps) {
    const [liveCSS, setLiveCSS] = useState(session.customCSS || "");
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [transientMessages, setTransientMessages] = useState<ChatMessage[]>([]);
    const [stickerReady, setStickerReady] = useState(false);
    const [character, setCharacter] = useState<Character | null>(() => {
        const chars = loadCharacters();
        return chars.find(c => c.id === session.contactId) || null;
    });
    const [isGenerating, setIsGenerating] = useState(false);
    const [offlineMode, setOfflineMode] = useState(false);
    const [theaterMode, setTheaterMode] = useState(() => kvGet(CHAT_THEATER_MODE_PREFIX + session.id) === "1");
    const [offlineTurns, setOfflineTurns] = useState<ChatOfflineTurn[]>([]);
    const [offlineVisibleCount, setOfflineVisibleCount] = useState(OFFLINE_INITIAL_LOAD);
    const [pendingOfflineUserText, setPendingOfflineUserText] = useState("");
    const [isOfflineGenerating, setIsOfflineGenerating] = useState(false);
    // 流式生成預覽：線上（單聊/群聊）與線下各一份，生成中即時重新整理，結束後清空
    const [streamPreview, setStreamPreview] = useState<null | {
        /** 單聊：按空行定型的分段氣泡列表，最後一段在打字 */
        texts?: string[];
        parts?: { characterId: string; characterName: string; texts: string[] }[];
    }>(null);
    const [offlineStreamPreview, setOfflineStreamPreview] = useState<null | { content: string; summary: string }>(null);
    const streamAccumRef = useRef("");
    const offlineStreamAccumRef = useRef("");
    // 群聊/單聊流式預覽解析的 rAF 合併幀（限頻：一幀最多解析一次全文）
    const streamParseFrameRef = useRef(0);
    // 線下模式流式預覽解析的 rAF 合併幀（獨立於線上，避免互相干擾）
    const offlineStreamFrameRef = useRef(0);
    const [activeOfflineTarget, setActiveOfflineTarget] = useState<OfflineActionTarget | null>(null);
    const [editingOfflineTarget, setEditingOfflineTarget] = useState<OfflineActionTarget | null>(null);
    const [editingOfflineContent, setEditingOfflineContent] = useState("");
    const [regexRevision, setRegexRevision] = useState(0);
    // Whether there are unsent user messages waiting for AI generation
    const [pendingGenerate, setPendingGenerate] = useState(false);
    // 生成期間又來了一次回覆請求（如拉黑/解除拉黑事件）且被判定為忙碌丟棄：
    // 記一筆，等當前這輪生成收尾後強制補跑一輪，不能靠 pendingGenerate（它只認「最後一條是使用者訊息」）
    const pendingReplyRequestRef = useRef(false);
    const [chatToast, setChatToast] = useState<string | null>(null);
    const chatToastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
    // 自動生圖失敗：彈一次彈窗提示，關掉即消失（同一輪裡多張失敗只提示第一條）
    const [imageGenerationFailure, setImageGenerationFailure] = useState<string | null>(null);
    const [cloudDeletePending, setCloudDeletePending] = useState<{ count: number } | null>(null);
    const [showPlusMenu, setShowPlusMenu] = useState(false);
    const [customPlusActions, setCustomPlusActions] = useState<RegisteredCustomAppChatPlusAction[]>(() => loadCustomAppChatPlusActions());
    const [activeCustomChatPlus, setActiveCustomChatPlus] = useState<ActiveCustomChatPlus | null>(null);
    const [showSettings, setShowSettings] = useState(false);
    const [showVoiceCall, setShowVoiceCall] = useState(false);
    const [showVideoCall, setShowVideoCall] = useState(false);
    const [callMinimized, setCallMinimized] = useState(false);
    const [callInitiator, setCallInitiator] = useState<"user" | "character">("user");
    const [callInitiatorName, setCallInitiatorName] = useState<string>("");
    const [userIdentity, setUserIdentity] = useState<UserIdentity | null>(null);
    const [enterToSendEnabled, setEnterToSendEnabled] = useState(() => loadChatAppSettings().enterToSendEnabled === true);
    const [chatAppSettingsRevision, setChatAppSettingsRevision] = useState(0);
    const showTokenUsage = useMemo(() => loadChatAppSettings().showTokenUsage === true, [chatAppSettingsRevision]);

    // Rich media input modals
    const [richModal, setRichModal] = useState<RichModalKind | null>(null);
    const [transferTarget, setTransferTarget] = useState<Character | null>(null);
    // Media detail modal (red packet / transfer detail view)
    const [mediaDetailMsg, setMediaDetailMsg] = useState<ChatMessage | null>(null);
    // Quote reply
    const [quotingMessage, setQuotingMessage] = useState<ChatMessage | null>(null);
    const [memoryUsageRecord, setMemoryUsageRecord] = useState<MemoryUsageRecord | null>(null);
    // Emoji panel
    const [showEmojiPanel, setShowEmojiPanel] = useState(false);
    const [showStickerPanel, setShowStickerPanel] = useState(false);
    const chatTextInputRef = useRef<ChatTextInputHandle | null>(null);
    const offlineTextInputRef = useRef<OfflineTextInputHandle | null>(null);
    // 退到背景或重新整理時，打到一半的字先存起來
    useEffect(() => installChatDraftKeeper(
        session.id,
        offlineMode,
        () => (offlineMode ? offlineTextInputRef.current : chatTextInputRef.current),
    ), [session.id, offlineMode]);

    useEffect(() => {
        const syncEnterToSend = () => {
            setEnterToSendEnabled(loadChatAppSettings().enterToSendEnabled === true);
            setChatAppSettingsRevision(value => value + 1);
        };
        window.addEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, syncEnterToSend);
        return () => window.removeEventListener(CHAT_APP_SETTINGS_UPDATED_EVENT, syncEnterToSend);
    }, []);

    useEffect(() => {
        const syncStatusRegion = () => setChatAppSettingsRevision(value => value + 1);
        window.addEventListener(STATUS_REGION_UPDATED_EVENT, syncStatusRegion);
        return () => window.removeEventListener(STATUS_REGION_UPDATED_EVENT, syncStatusRegion);
    }, []);

    useEffect(() => {
        const syncCustomPlusActions = () => setCustomPlusActions(loadCustomAppChatPlusActions());
        window.addEventListener(CUSTOM_APPS_UPDATED_EVENT, syncCustomPlusActions);
        return () => window.removeEventListener(CUSTOM_APPS_UPDATED_EVENT, syncCustomPlusActions);
    }, []);

    useEffect(() => {
        setTheaterMode(kvGet(CHAT_THEATER_MODE_PREFIX + session.id) === "1");
    }, [session.id]);

    // 聊天外掛：進入聊天廣播 session.opened
    useEffect(() => {
        emitChatPluginEvent("session.opened", { sessionId: session.id, isGroup: !!session.isGroup });
    }, [session.id, session.isGroup]);

    // 聊天外掛：監聽外掛 toast（支援常駐載入態 + 手動關閉）
    const chatToastIdRef = useRef<string | null>(null);
    useEffect(() => {
        const handler = (e: Event) => {
            const detail = (e as CustomEvent<{ id?: string; text: string; durationMs?: number; close?: boolean }>).detail || { text: "" };
            // 關閉請求：僅當關閉的是當前正在顯示的那條時才清除
            if (detail.close) {
                if (chatToastIdRef.current === detail.id) {
                    clearTimeout(chatToastTimer.current);
                    setChatToast(null);
                    chatToastIdRef.current = null;
                }
                return;
            }
            if (!detail.text) return;
            clearTimeout(chatToastTimer.current);
            chatToastIdRef.current = detail.id ?? null;
            setChatToast(detail.text);
            // durationMs <= 0 表示常駐（載入態），不自動消失；預設用 2400ms
            if (detail.durationMs === undefined || detail.durationMs > 0) {
                chatToastTimer.current = setTimeout(() => {
                    setChatToast(null);
                    chatToastIdRef.current = null;
                }, detail.durationMs ?? 2400);
            }
        };
        window.addEventListener(CHAT_PLUGIN_TOAST_EVENT, handler);
        return () => window.removeEventListener(CHAT_PLUGIN_TOAST_EVENT, handler);
    }, []);

    const effectiveBackgroundImage = useMemo(
        () => resolveChatBackgroundImage(session),
        [session.backgroundImage, session.isGroup, chatAppSettingsRevision],
    );
    const effectiveUserAvatar = useMemo(
        () => resolveChatUserAvatar(session, userIdentity?.avatarUrl),
        [session.userAvatarOverride, session.isGroup, userIdentity?.avatarUrl, chatAppSettingsRevision],
    );
    const globalChatCSS = useMemo(
        () => loadChatAppSettings().globalChatCustomCSS || "",
        [chatAppSettingsRevision],
    );
    // 天空底：自己設了顏色或自訂 CSS 的聊天室不套用（樣式在 styles/chat-room-art.css）
    const artAllowed = useMemo(
        () => (effectiveBackgroundImage ? chatPhotoArtAllowed : chatRoomArtAllowed)(`${globalChatCSS}\n${liveCSS}`),
        // active：回到聊天室時重看一次主題有沒有改過
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [effectiveBackgroundImage, globalChatCSS, liveCSS, active],
    );
    const [bgImageResolved, setBgImageResolved] = useState<string | null>(null);
    const [bgLoading, setBgLoading] = useState(!!effectiveBackgroundImage);
    // 自己放了背景圖：背景用使用者的圖，其他照天空版（styles/chat-photo-art.css）；圖找不到就回到天空
    const roomPhoto = artAllowed && !!effectiveBackgroundImage && (bgLoading || !!bgImageResolved);
    const roomArt = artAllowed && !roomPhoto;

    const wrapperRef = useRef<HTMLDivElement>(null);

    // 全屏特效：命中觸發詞的新訊息播放表情雨/禮花（微信同款）
    const [activeScreenEffect, setActiveScreenEffect] = useState<ActiveScreenEffect | null>(null);
    const screenFxSeenRef = useRef<Set<string>>(new Set());
    const screenFxMountedAtRef = useRef(Date.now());

    useEffect(() => {
        const seen = screenFxSeenRef.current;
        let fired = activeScreenEffect !== null;
        for (const msg of messages) {
            if (seen.has(msg.id)) continue;
            seen.add(msg.id);
            if (msg.role !== "user" && msg.role !== "assistant") continue;
            // 只對本次開啟聊天室之後產生的訊息生效，歷史載入/翻頁不觸發
            if (new Date(msg.createdAt).getTime() < screenFxMountedAtRef.current) continue;
            // 骰子氣泡：氣泡自己翻滾定格，這裡同步播全屏骰子（點數一致）
            if (msg.mediaType === "dice") {
                if (fired) continue;
                const face = Math.min(6, Math.max(1, Number(msg.mediaData?.diceFace) || 1));
                setActiveScreenEffect({ runId: msg.id, effect: "dice", emojis: "", diceFace: face });
                fired = true;
                continue;
            }
            if (msg.mediaType || !msg.content) continue;
            const hit = matchChatScreenEffectRule(msg.content);
            if (!hit) continue;
            if (hit.effect === "dice") {
                // 單獨一條骰子圖示（角色發的）：原地轉成骰子氣泡（內容保持圖示），
                // 點數由系統旁白公佈，避免結果掛在角色訊息上被模仿
                const face = rollChatDiceFace();
                const patch = {
                    mediaType: "dice" as const,
                    mediaData: { ...msg.mediaData, diceFace: face },
                };
                updateChatMessage(msg.id, patch);
                setMessages(prev => prev.map(m => (m.id === msg.id ? { ...m, ...patch } : m)));
                const diceAside = pushChatMessage({
                    sessionId: session.id,
                    role: "system",
                    content: formatChatDiceResultMessage(face),
                });
                setMessages(prev => [...prev, diceAside]);
                if (!fired) {
                    setActiveScreenEffect({ runId: msg.id, effect: "dice", emojis: "", diceFace: face });
                    fired = true;
                }
                continue;
            }
            if (fired) continue;
            setActiveScreenEffect({ runId: msg.id, ...hit });
            fired = true;
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [messages]);

    useEffect(() => {
        if (!effectiveBackgroundImage) {
            setBgImageResolved(null);
            setBgLoading(false);
            return;
        }
        if (effectiveBackgroundImage.startsWith("data:") || effectiveBackgroundImage.startsWith("http")) {
            setBgImageResolved(effectiveBackgroundImage);
            setBgLoading(false);
            return;
        }
        // It's an ID — load from IndexedDB
        setBgLoading(true);
        import("@/lib/chat-asset-storage").then(({ getChatImageFromIndexedDB }) => {
            getChatImageFromIndexedDB(effectiveBackgroundImage).then(dataUrl => {
                if (dataUrl) {
                    setBgImageResolved(dataUrl);
                }
                setBgLoading(false);
            });
        });
    }, [effectiveBackgroundImage]);

    // Message Actions state
    const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
    const [contextMenuAnchor, setContextMenuAnchor] = useState<ContextMenuAnchor | null>(null);
    const [isMultiSelectMode, setIsMultiSelectMode] = useState(false);
    const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(new Set());
    const [showConfirmMultiDelete, setShowConfirmMultiDelete] = useState(false);
    // 刪除／刪除以下／重試以下：先記著要刪哪則，確認視窗按下去才真的刪
    const [deleteRequest, setDeleteRequest] = useState<{ kind: ChatDeleteKind; id: string; callMessages?: ChatMessage[] } | null>(null);
    const [expandedMonologueId, setExpandedThinkingId] = useState<string | null>(null);
    // 思維鏈底部彈窗：存當前檢視的 reasoning 文本，null = 關閉
    const [reasoningSheetText, setReasoningSheetText] = useState<string | null>(null);
    // 思維鏈翻譯（彈窗內點選翻譯按鈕生成，切換彈窗內容時重置）
    const [reasoningTranslation, setReasoningTranslation] = useState<string | null>(null);
    const [reasoningTranslating, setReasoningTranslating] = useState(false);
    const [reasoningTranslateError, setReasoningTranslateError] = useState<string | null>(null);
    // 譯文顯示模式：對照（中文在上）/ 僅中文 / 僅原文
    const [reasoningViewMode, setReasoningViewMode] = useState<"both" | "zh" | "orig">("both");
    useEffect(() => {
        setReasoningTranslation(null);
        setReasoningTranslating(false);
        setReasoningTranslateError(null);
        setReasoningViewMode("both");
    }, [reasoningSheetText]);
    const handleTranslateReasoning = async () => {
        if (!reasoningSheetText || reasoningTranslating) return;
        if (reasoningTranslation) { setReasoningTranslation(null); setReasoningViewMode("both"); return; }
        setReasoningTranslating(true);
        setReasoningTranslateError(null);
        try {
            const result = await translateReasoningText(reasoningSheetText);
            if (result.content) { setReasoningTranslation(result.content); setReasoningViewMode("both"); }
            else setReasoningTranslateError(result.error || "翻譯失敗，請重試");
        } catch {
            setReasoningTranslateError("翻譯失敗，請重試");
        } finally {
            setReasoningTranslating(false);
        }
    };
    const [voiceTextIds, setVoiceTextIds] = useState<Set<string>>(new Set());
    const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
    const [editingContent, setEditingContent] = useState("");
    const [editingResponseBatchId, setEditingResponseBatchId] = useState<string | null>(null);
    const [editingResponseRoundId, setEditingResponseRoundId] = useState<string | null>(null);
    const [editingResponseContent, setEditingResponseContent] = useState("");
    const [expandedVoiceCallIds, setExpandedVoiceCallIds] = useState<Set<string>>(new Set());
    const [expandedBlacklistEventIds, setExpandedBlacklistEventIds] = useState<Set<string>>(new Set());
    const [highlightMessageId, setHighlightMessageId] = useState<string | null>(null);
    const [hasMore, setHasMore] = useState(false);
    const INITIAL_LOAD = CHAT_INITIAL_VISIBLE_MESSAGE_COUNT;
    const LOAD_MORE_COUNT = CHAT_LOAD_MORE_MESSAGE_COUNT;


    const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
    const startPosRef = useRef<{ x: number, y: number } | null>(null);
    const longPressTriggeredRef = useRef(false);

    const scrollRef = useRef<HTMLDivElement>(null);
    const mountedRef = useRef(true);
    const isGeneratingRef = useRef(false);
    const visibleMessagesRef = useRef<ChatMessage[]>([]);
    const hasMoreRef = useRef(false);
    const offlineGenerationInputRef = useRef("");
    useEffect(() => () => { mountedRef.current = false; }, []);
    useEffect(() => { visibleMessagesRef.current = messages; }, [messages]);
    useEffect(() => { hasMoreRef.current = hasMore; }, [hasMore]);
    useChatBottomReserve(
        wrapperRef,
        scrollRef,
        `${session.id}:${offlineMode}:${isMultiSelectMode}:${showEmojiPanel}:${showStickerPanel}:${showPlusMenu}:${theaterMode}:${!!quotingMessage}`,
    );

    // Fix E（deploy #31）：聊天室 portal 到 document.body，容器本身就是 visual viewport。
    // 模式 B 預設（完整 vv hook，容器跟著 visual viewport 走）；模式 A（fixed inset:0，
    // 零 vv 補償）只在出問題時由 ?kbd=a 或 localStorage float.chatViewportMode 切回，
    // 兩種模式絕不同時混用。初始狀態直接用預設常數，不再先 A 後翻 B。
    const isActive = active ?? true;
    const [chatViewportMode, setChatViewportMode] = useState<ChatViewportMode>(CHAT_VIEWPORT_DEFAULT_MODE);
    useEffect(() => { setChatViewportMode(resolveChatViewportMode()); }, []);
    const chatPortalTarget = useChatPortalTarget();
    // 美化包的聊天樣式全是 !important，天空聊天室開著時先讓它停手，離開再放回去
    useLayoutEffect(() => {
        if (artAllowed && active !== false) return muteBeautyPackChat();
    }, [artAllowed, active]);
    usePhotoTone(wrapperRef, roomPhoto ? bgImageResolved : null, ":scope > .chat-wallpaper", chatPortalTarget);
    // 訊息捲過地平線時換字色（天空上深藍、雲海上白）。先行內掛、再搬到 body 時節點會重建，跟著重掛
    useEffect(() => {
        if (!roomArt || active === false || !wrapperRef.current) return;
        return trackRoomClouds(wrapperRef.current);
    }, [roomArt, active, chatPortalTarget]);
    // 新訊息進場、送出的動效
    useEffect(() => {
        if (!artAllowed || active === false || !wrapperRef.current) return;
        return trackRoomMotion(wrapperRef.current);
    }, [artAllowed, active, chatPortalTarget]);
    useChatViewport(wrapperRef, scrollRef, { mode: chatViewportMode, enabled: isActive, portalReady: chatPortalTarget });
    // 聊天資訊層跟通話 overlay 是同一個問題（#36）：absolute inset-0 經 portal
    // 掛到 document.body 時，高度取 initial containing block＝layout viewport；
    // 她 iOS PWA 的 layout viewport 只有 812 CSS px（innerHeight 在鍵盤收起後
    // 沒恢復），可視螢幕／100lvh 是 874。資訊層只蓋到 812，底部 62px 透出後面
    // 聊天室的桌布（設定開啟時房間主面板 visibility:hidden、wrapper 背景透明，
    // 只剩 100lvh 的 .chat-wallpaper）。直接跟 visual viewport 走（鍵盤關：
    // top 0／height 874；鍵盤開：top 340／height 472）。桌機時 hook 回
    // undefined，維持 inset-0 填殼不動。hook 本身是 #36 已驗證的
    // useCallViewportBoxStyle，不改名（通話那邊還在用），避免動到已驗證的路徑。
    const settingsViewportStyle = useCallViewportBoxStyle();


    const selectStoredMessageWindow = useCallback((allMsgs: ChatMessage[]) => {
        if (allMsgs.length <= INITIAL_LOAD) {
            return { nextMessages: allMsgs, nextHasMore: false };
        }

        const visibleStoredMessages = visibleMessagesRef.current.filter(msg => !isTransientMessage(msg));
        const currentVisibleCount = Math.max(visibleStoredMessages.length, INITIAL_LOAD);

        if (!hasMoreRef.current && visibleStoredMessages.length >= allMsgs.length) {
            return { nextMessages: allMsgs, nextHasMore: false };
        }

        const firstVisibleId = visibleStoredMessages[0]?.id;
        const firstVisibleIndex = firstVisibleId
            ? allMsgs.findIndex(msg => msg.id === firstVisibleId)
            : -1;
        let startIndex = firstVisibleIndex >= 0
            ? firstVisibleIndex
            : Math.max(0, allMsgs.length - currentVisibleCount);
        // 停在底部時視窗不再無限變大：以前視窗固定從第一則可見訊息起算，
        // 一直聊下去畫面上的泡泡只增不減。超過「初始量＋一次載入量」就收回最近的初始量；
        // 使用者往上翻看歷史時不收，往上捲照舊可以再載入。
        if (isNearBottomRef.current && allMsgs.length - startIndex > INITIAL_LOAD + LOAD_MORE_COUNT) {
            startIndex = allMsgs.length - INITIAL_LOAD;
        }

        return {
            nextMessages: allMsgs.slice(startIndex),
            nextHasMore: startIndex > 0,
        };
    }, []);

    const applyStoredMessageWindow = useCallback((allMsgs: ChatMessage[]) => {
        const { nextMessages, nextHasMore } = selectStoredMessageWindow(allMsgs);
        visibleMessagesRef.current = nextMessages;
        hasMoreRef.current = nextHasMore;
        setHasMore(nextHasMore);
        setMessages(nextMessages);
    }, [selectStoredMessageWindow]);

    const syncMessagesFromStorage = useCallback(() => {
        applyStoredMessageWindow(loadChatMessages(session.id));
    }, [applyStoredMessageWindow, session.id]);

    // 從聊天資訊頁直接跳到別的聊天（通知、桌面入口）：這間不再是目前聊天，資訊頁和確認視窗一起關掉，
    // 不然資訊頁掛在 body 上，會繼續蓋住新開的聊天。
    useEffect(() => {
        if (isActive) return;
        setDeleteRequest(null);
        if (!showSettings) return;
        setShowSettings(false);
        syncMessagesFromStorage();
    }, [isActive, showSettings, syncMessagesFromStorage]);

    const closeContextMenu = () => {
        setActiveMessageId(null);
        setActiveOfflineTarget(null);
        setContextMenuAnchor(null);
    };

    const openMessageContextMenu = (msgId: string, anchor: ContextMenuAnchor) => {
        setActiveOfflineTarget(null);
        setContextMenuAnchor(anchor);
        setActiveMessageId(msgId);
    };

    const openOfflineContextMenu = (target: OfflineActionTarget, anchor: ContextMenuAnchor) => {
        setActiveMessageId(null);
        setContextMenuAnchor(anchor);
        setActiveOfflineTarget(target);
    };

    const getContextMenuInitialStyle = () => {
        const anchor = contextMenuAnchor;
        if (!anchor) return { left: 0, top: 0 };
        return { left: anchor.x, top: Math.max(8, anchor.y - 90) };
    };

    const positionFloatingContextMenu = (el: HTMLDivElement | null) => {
        if (!el || !contextMenuAnchor) return;
        const margin = 8;
        const gap = 12;
        const anchor = contextMenuAnchor;
        const menuW = el.offsetWidth;
        const menuH = el.offsetHeight;
        const viewportW = window.innerWidth;
        const viewportH = window.innerHeight;
        let left = anchor.x - menuW / 2;
        left = Math.max(margin, Math.min(left, viewportW - menuW - margin));
        const placeBelow = anchor.y - menuH - gap < margin;
        let top = placeBelow ? anchor.y + gap : anchor.y - menuH - gap;
        top = Math.max(margin, Math.min(top, viewportH - menuH - margin));
        el.style.left = `${left}px`;
        el.style.top = `${top}px`;
        el.style.right = "auto";
        el.style.bottom = "auto";
        const tri = el.querySelector("[data-menu-triangle]") as HTMLElement | null;
        if (tri) {
            const triLeft = Math.max(14, Math.min(anchor.x - left, menuW - 14));
            tri.style.left = `${triLeft}px`;
            tri.style.right = "auto";
            tri.style.transform = "translateX(-50%)";
            if (placeBelow) {
                tri.style.top = "-6px";
                tri.style.bottom = "auto";
                tri.style.borderTop = "none";
                tri.style.borderBottom = "6px solid var(--ctx-menu-bg, #2c2c2c)";
            } else {
                tri.style.top = "auto";
                tri.style.bottom = "-6px";
                tri.style.borderBottom = "none";
                tri.style.borderTop = "6px solid var(--ctx-menu-bg, #2c2c2c)";
            }
        }
    };

    // --- Music action queue: send music operations as system messages ---
    useEffect(() => {
        const flushCallback = (text: string) => {
            const sysMsg = pushChatMessage({ sessionId: session.id, role: "system", content: text });
            setMessages(prev => [...prev, sysMsg]);
        };
        setChatActive(true, flushCallback);
        return () => { setChatActive(false); };
    }, [session.id]);

    // --- Follow-up: listen for background service events ---
    useEffect(() => {
        const onStarted = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                console.log("[ChatRoom] followup-started received, setting isGenerating=true");
                setIsGenerating(true);
            }
        };
        const onMessageSaved = (e: Event) => {
            const detail = (e as CustomEvent<{ sessionId?: string; message?: ChatMessage }>).detail;
            if (detail?.sessionId !== session.id || !detail.message) return;
            setMessages(prev => (
                prev.some(item => item.id === detail.message!.id)
                    ? prev
                    : [...prev, detail.message!]
            ));
        };
        const onFired = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                console.log("[ChatRoom] followup-fired received, reloading messages, setting isGenerating=false");
                // Reload messages from storage (the service already saved them)
                syncMessagesFromStorage();
                // 前景自己也在回的話，按鈕狀態由前景那輪收尾
                if (activeGenerationRuns.has(session.id)) return;
                setIsGenerating(false);
                // 背景那輪期間被擋下的回覆請求（拉黑等事件）：等它收尾後補一次
                if (pendingReplyRequestRef.current) {
                    pendingReplyRequestRef.current = false;
                    setTimeout(() => window.dispatchEvent(new CustomEvent(CHAT_REQUEST_REPLY_EVENT, { detail: { sessionId: session.id } })), 0);
                }
            }
        };
        window.addEventListener("followup-started", onStarted);
        window.addEventListener("followup-message-saved", onMessageSaved);
        window.addEventListener("followup-fired", onFired);
        // 生成中途才進入聊天室會錯過 followup-started 事件，
        // 掛載時主動查一次後臺生成狀態，把「正在輸入」補回來
        if (isBackgroundReplyGenerating(session.id)) {
            setIsGenerating(true);
        }
        return () => {
            window.removeEventListener("followup-started", onStarted);
            window.removeEventListener("followup-message-saved", onMessageSaved);
            window.removeEventListener("followup-fired", onFired);
        };
    }, [session.id, syncMessagesFromStorage]);

    // Listen for live CSS updates from 小卷
    useEffect(() => {
        const onCSSUpdate = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                setLiveCSS(detail.css || "");
            }
        };
        window.addEventListener("chat-session-css-updated", onCSSUpdate);
        return () => window.removeEventListener("chat-session-css-updated", onCSSUpdate);
    }, [session.id]);

    // Listen for WeChat bridge: reload from storage (preserves rich formatting)
    useEffect(() => {
        const onWeixinUpdate = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                syncMessagesFromStorage();
            }
        };
        const onWeixinGenerating = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                setIsGenerating(Boolean(detail.generating));
                isGeneratingRef.current = Boolean(detail.generating);
            }
        };
        window.addEventListener("weixin-messages-updated", onWeixinUpdate);
        window.addEventListener("weixin-generating", onWeixinGenerating);
        return () => {
            window.removeEventListener("weixin-messages-updated", onWeixinUpdate);
            window.removeEventListener("weixin-generating", onWeixinGenerating);
        };
    }, [session.id, syncMessagesFromStorage]);

    // Listen for messages inserted by other apps, such as share-to-chat cards.
    useEffect(() => {
        const onExternalMessageUpdate = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                syncMessagesFromStorage();
            }
        };
        window.addEventListener("chat-messages-updated", onExternalMessageUpdate);
        return () => window.removeEventListener("chat-messages-updated", onExternalMessageUpdate);
    }, [session.id, syncMessagesFromStorage]);

    // --- Background generation: reload messages when a bg API call completes ---
    useEffect(() => {
        const handler = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                syncMessagesFromStorage();
                isGeneratingRef.current = false;
                setIsGenerating(false);
                clearGenerationLock(session.id);
            }
        };
        window.addEventListener(CHAT_BG_COMPLETE, handler);
        return () => window.removeEventListener(CHAT_BG_COMPLETE, handler);
    }, [session.id, syncMessagesFromStorage]);


    // 線下那輪在別的畫面收完：重新載入；沒收到的把她寫的放回輸入框
    useEffect(() => {
        const restoreInput = () => {
            if (!offlineMode || !offlineTextInputRef.current) return;
            if (takeRecoveredInput(`offline-note:${session.id}`)) showChatToast("上次線下那段收到一半 App 就被關掉，先留住前面那段；長按可以重試（會再算一次）", 6000);
            const input = takeRecoveredInput(`offline:${session.id}`);
            if (!input) return;
            offlineTextInputRef.current.restoreIfEmpty(input);
            showChatToast("剛才線下那段沒收到，妳寫的放回輸入框了", 5000);
        };
        const onDone = (e: Event) => {
            if ((e as CustomEvent).detail?.sessionId !== session.id || activeOfflineGenerationRuns.has(session.id)) return;
            setOfflineTurns(loadChatOfflineTurns(session.id));
            setPendingOfflineUserText("");
            setIsOfflineGenerating(false);
            restoreInput();
        };
        restoreInput();
        window.addEventListener(OFFLINE_GENERATION_DONE_EVENT, onDone);
        window.addEventListener(GENERATION_INPUT_RECOVERED_EVENT, restoreInput);
        return () => {
            window.removeEventListener(OFFLINE_GENERATION_DONE_EVENT, onDone);
            window.removeEventListener(GENERATION_INPUT_RECOVERED_EVENT, restoreInput);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session.id, offlineMode]);

    // Group chat: map of characterId → Character for quick lookup
    const groupCharMap = useMemo(() => {
        if (!session.isGroup) return new Map<string, Character>();
        const chars = loadCharacters();
        const map = new Map<string, Character>();
        for (const id of session.participantIds || []) {
            const c = chars.find(ch => ch.id === id);
            if (c) map.set(id, c);
        }
        return map;
    }, [session.isGroup, session.participantIds]);

    // Flat array of group characters for components that need it
    const groupCharacters = useMemo(() => [...groupCharMap.values()], [groupCharMap]);
    const groupCharacterNames = useMemo(() => groupCharacters.map(item => item.name).filter(Boolean).join("、"), [groupCharacters]);

    const activeRegexes = useMemo<RegexConfig[]>(() => {
        const bindings = loadBindingConfig();
        const activeSlot = resolveBinding(bindings, session.isGroup ? undefined : session.contactId, session.isGroup ? "group_chat" : "chat");
        const allRegexes = loadRegexes();
        return (activeSlot.regexIds || [])
            .map(id => allRegexes.find(regex => regex.id === id))
            .filter((regex): regex is RegexConfig => Boolean(regex));
    }, [regexRevision, session.contactId, session.isGroup]);

    // 流式預覽的標籤淨化配置：與引擎同源（當前會話繫結的預設）。預設開啟標籤式思維鏈時，
    // 生成過程中的預覽也要按同一套標籤剝掉思考過程/摘要，否則最終訊息裡被引擎剝掉的內容
    // 會先在預覽氣泡裡閃現（cleanStreamText 自身不猜配置型標籤名，由這裡統一傳入）。
    const streamPreviewTagConfig = useMemo(() => {
        const bindings = loadBindingConfig();
        const slot = resolveBinding(bindings, session.isGroup ? undefined : session.contactId, session.isGroup ? "group_chat" : "chat");
        const preset = loadPresets().find(item => item.id === slot.presetId) || null;
        const withThoughtCompat = (tag: string): string[] => (tag === "thinking" ? ["thinking", "thought", "think"] : [tag]);
        return {
            online: preset?.online_thinking_enabled === true
                ? withThoughtCompat(preset.online_thinking_tag?.trim() || "thinking")
                : [],
            offlineThinking: preset?.offline_thinking_enabled === true
                ? withThoughtCompat(preset.thinking_tag?.trim() || "thinking")
                : [],
            summaryTag: preset?.story_summary_tag?.trim() || "summary",
            // 預設「剔除文本」：引擎最終會刪，預覽階段同步刪，避免閃現（字面量刪除，成本極低）
            stripTexts: (preset?.strip_texts || []).filter(Boolean),
        };
    }, [regexRevision, session.contactId, session.isGroup]);

    const displayRegexMacroEngine = useMemo(() => {
        const charName = session.isGroup
            ? (session.groupName || groupCharacterNames || "群聊")
            : (character?.name || "對方");
        const engine = new MacroEngine(charName, userIdentity?.name || "你");
        engine.group = groupCharacterNames || (session.isGroup ? (session.groupName || "群聊") : "");
        return engine;
    }, [character?.name, groupCharacterNames, session.groupName, session.isGroup, userIdentity?.name]);

    const getRegexActiveTags = useCallback((isOffline: boolean) => (
        session.isGroup
            ? ["group_chat", isOffline ? "offline" : "text"]
            : ["chat", isOffline ? "offline" : "text"]
    ), [session.isGroup]);

    const renderDisplayText = useCallback((
        text: string,
        placement: 1 | 2 | 5 | 6,
        isOffline = false,
    ) => {
        if (!text || activeRegexes.length === 0) return text;
        return applyDisplayRegex(text, activeRegexes, placement, {
            macroEngine: displayRegexMacroEngine,
            activeTags: getRegexActiveTags(isOffline),
        });
    }, [activeRegexes, displayRegexMacroEngine, getRegexActiveTags]);

    // 訊息物件不會原地修改（更新一律換新物件），所以按物件記住套完顯示正則的結果；
    // 顯示規則一變（renderDisplayText 換參照）整份快取跟著丟掉。
    const displayContentCache = useMemo(() => {
        void renderDisplayText;
        return new WeakMap<RenderChatMessage, string>();
    }, [renderDisplayText]);
    const getMessageDisplayContent = useCallback((message: RenderChatMessage): string => {
        if (message.displayProjected) return message.content;
        const cached = displayContentCache.get(message);
        if (cached !== undefined) return cached;
        const text = renderDisplayText(message.content, message.role === "user" ? 1 : 2, false);
        displayContentCache.set(message, text);
        return text;
    }, [displayContentCache, renderDisplayText]);

    const applyEditTextRegex = useCallback((
        text: string,
        placement: 1 | 2 | 5 | 6,
        isOffline = false,
    ) => {
        if (!text || activeRegexes.length === 0) return text;
        return applyEditRegex(text, activeRegexes, placement, {
            macroEngine: displayRegexMacroEngine,
            activeTags: getRegexActiveTags(isOffline),
        });
    }, [activeRegexes, displayRegexMacroEngine, getRegexActiveTags]);

    // 「丟棄角色輸出的無效表情包」開關：濾除名稱不在角色表情包/內建表情中的 sticker part
    const stripInvalidStickerParts = useCallback((rawParts: ParsedMessagePart[], senderCharacterId?: string): ParsedMessagePart[] => {
        // 隔著世界的角色給不了真的錢：轉帳／紅包／代付卡不存（提示詞也有講，這裡是保險）
        const parts = dropCrossWorldMoneyParts(rawParts, senderCharacterId ?? (session.isGroup ? undefined : session.contactId));
        if (session.discardInvalidStickers !== true) return parts;
        const characterIds = senderCharacterId
            ? [senderCharacterId]
            : (session.isGroup ? (session.participantIds ?? []) : [session.contactId]);
        return parts.filter(part => part.mediaType !== "sticker"
            || isKnownStickerLabel(part.mediaData?.label || "", characterIds));
    }, [session.discardInvalidStickers, session.isGroup, session.participantIds, session.contactId]);

    const normalizeDisplayParts = useCallback((parts: ReturnType<typeof parseAIResponse>["parts"]) => {
        const charN = character?.name || "對方";
        const userN = userIdentity?.name || "你";
        return parts.flatMap(part => {
            if (
                part.mediaType === "voice_call" ||
                part.mediaType === "video_call" ||
                part.mediaType === "accept_red_packet" ||
                part.mediaType === "decline_red_packet" ||
                part.mediaType === "accept_transfer" ||
                part.mediaType === "decline_transfer" ||
                part.mediaType === "accept_payment_request" ||
                part.mediaType === "decline_payment_request"
            ) {
                return [];
            }
            if (part.mediaType === "music") {
                const title = part.mediaData?.musicTitle || part.mediaData?.label;
                return title ? [{ content: `[音樂:${title}]` }] : [];
            }
            if (part.mediaType === "group_admin_notice") {
                const d = part.mediaData;
                if (!d?.adminAction || !d.adminActorName) return [];
                return [{
                    content: buildGroupAdminNoticeText(d.adminAction, d.adminActorName, d.adminTargetName || "", d.adminMuteMinutes),
                    mediaType: "group_admin_notice" as const,
                    mediaData: d,
                }];
            }
            if (part.mediaType === "poke") {
                const pokeSender = (part.mediaData?.pokeSender === "我" ? charN : part.mediaData?.pokeSender) || charN;
                const pokeTarget = part.mediaData?.pokeTarget || userN;
                return [{
                    content: `${pokeSender} 拍了拍 ${pokeTarget}`,
                    mediaType: "poke" as const,
                    mediaData: { pokeSender, pokeTarget },
                }];
            }
            return [part];
        }).filter(part => part.mediaType || part.content.trim());
    }, [character?.name, userIdentity?.name]);

    useEffect(() => {
        const refreshRegexes = () => setRegexRevision(value => value + 1);
        window.addEventListener("settings-regexes-updated", refreshRegexes);
        window.addEventListener("settings-bindings-updated", refreshRegexes);
        window.addEventListener("settings-presets-updated", refreshRegexes);
        return () => {
            window.removeEventListener("settings-regexes-updated", refreshRegexes);
            window.removeEventListener("settings-bindings-updated", refreshRegexes);
            window.removeEventListener("settings-presets-updated", refreshRegexes);
        };
    }, []);

    useEffect(() => {
        const refreshAvatars = () => {
            const latestCharacter = loadCharacters().find(item => item.id === session.contactId) || null;
            setCharacter(latestCharacter);
            setUserIdentity(resolveUserIdentity(session.contactId, "chat"));
        };
        window.addEventListener(CHARACTERS_UPDATED_EVENT, refreshAvatars);
        window.addEventListener(USER_IDENTITIES_UPDATED_EVENT, refreshAvatars);
        return () => {
            window.removeEventListener(CHARACTERS_UPDATED_EVENT, refreshAvatars);
            window.removeEventListener(USER_IDENTITIES_UPDATED_EVENT, refreshAvatars);
        };
    }, [session.contactId]);

    const availableShoppingGifts = useMemo(
        () => loadDeliveredShoppingGifts(),
        [messages],
    );

    useEffect(() => {
        setUserIdentity(resolveUserIdentity(session.contactId, "chat"));
        setTransientMessages([]);
        setOfflineMode(kvGet(CHAT_OFFLINE_MODE_PREFIX + session.id) === "1");
        setOfflineVisibleCount(OFFLINE_INITIAL_LOAD);
        offlineTextInputRef.current?.clear();
        // 離開聊天室時線下那輪還在寫：回來照樣顯示生成中，不能再送一次
        const offlineRunning = activeOfflineGenerationRuns.get(session.id);
        setPendingOfflineUserText(offlineRunning?.input ?? "");
        setIsOfflineGenerating(Boolean(offlineRunning));
        setActiveOfflineTarget(null);
        setContextMenuAnchor(null);
        setIsMultiSelectMode(false);
        setSelectedMessageIds(new Set());
        setShowConfirmMultiDelete(false);
        setEditingOfflineTarget(null);
        setEditingOfflineContent("");
        setOfflineTurns(loadChatOfflineTurns(session.id));

        // Prewarm sticker cache for all relevant characters, then load messages
        const allMsgs = loadChatMessages(session.id);
        const msgs = allMsgs.length > INITIAL_LOAD ? allMsgs.slice(-INITIAL_LOAD) : allMsgs;
        const charIds = session.isGroup && session.participantIds
            ? session.participantIds
            : [session.contactId];
        // 先讓聊天室出現，下一格再放訊息；等的時候可能有新訊息進來，所以重讀一次
        let cancelled = false;
        Promise.all([nextPaint(), ...charIds.map(id => prewarmStickerCache(id))]).then(() => {
            if (cancelled) return;
            const latest = loadChatMessages(session.id);
            const shown = latest.length > INITIAL_LOAD ? latest.slice(-INITIAL_LOAD) : latest;
            setStickerReady(true);
            needsInitialScrollRef.current = true;
            prevMsgCountRef.current = 0;
            visibleMessagesRef.current = shown;
            hasMoreRef.current = latest.length > INITIAL_LOAD;
            setHasMore(hasMoreRef.current);
            setMessages(shown);
        });

        // If a background generation is still in progress, show loading indicator.
        // Old or expired locks are cleared so the room cannot stay frozen forever.
        if (hasActiveGenerationLock(session.id)) {
            isGeneratingRef.current = true;
            setIsGenerating(true);
        } else {
            isGeneratingRef.current = false;
            setIsGenerating(false);
        }

        // Auto-reply logic for newly added friends with a greeting
        const freshSession = loadChatSessions().find(s => s.id === session.id);
        const alreadyReplied = freshSession?.autoReplied;

        if (session.isGroup && !alreadyReplied && msgs.length === 1 && msgs[0].role === "system") {
            // Group chat initial greeting: single API call for all members
            const sessions2 = loadChatSessions();
            const sessIdx2 = sessions2.findIndex(s => s.id === session.id);
            if (sessIdx2 !== -1) {
                sessions2[sessIdx2].autoReplied = true;
                saveChatSessions(sessions2);
            }

            void runManagedGeneration({ history: msgs });
        } else if (!session.isGroup && !alreadyReplied &&
            msgs.length === 2 &&
            msgs[0].role === "system" && msgs[0].content.includes("已添加了") &&
            msgs[1].role === "user") {

            const sessions = loadChatSessions();
            const sessIdx = sessions.findIndex(s => s.id === session.id);
            if (sessIdx !== -1) {
                sessions[sessIdx].autoReplied = true;
                saveChatSessions(sessions);
            }

            void runManagedGeneration({ history: msgs, onDecline: triggerReply });
        }

        // Friend request accepted: trigger AI reply (localStorage flag set by handleAcceptFriendRequest)
        const pendingKey = PENDING_REPLY_PREFIX + session.id;
        if (kvGet(pendingKey)) {
            kvRemove(pendingKey);
            void runManagedGeneration({ history: msgs, onDecline: triggerReply });
        }
        return () => { cancelled = true; };
    }, [session.id]);

    const needsInitialScrollRef = useRef(true);
    const prevMsgCountRef = useRef(0);
    const loadingMoreRef = useRef(false);
    const loadMoreScrollRestoreRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
    const offlineLoadMoreRestoreRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
    const loadMoreAnchorRef = useRef<ScrollAnchorSnapshot | null>(null);
    const loadMoreResizeObserverRef = useRef<ResizeObserver | null>(null);
    const loadMoreAnchorTimerRef = useRef<number | null>(null);
    const initialScrollVersionRef = useRef(0);
    const pendingSearchJumpRef = useRef<PendingMessageJump | null>(null);
    const searchJumpHighlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const stopLoadMoreAnchorTracking = useCallback(() => {
        loadMoreResizeObserverRef.current?.disconnect();
        loadMoreResizeObserverRef.current = null;
        if (loadMoreAnchorTimerRef.current !== null) {
            window.clearTimeout(loadMoreAnchorTimerRef.current);
            loadMoreAnchorTimerRef.current = null;
        }
        loadMoreAnchorRef.current = null;
    }, []);

    useEffect(() => stopLoadMoreAnchorTracking, [stopLoadMoreAnchorTracking]);
    useEffect(() => () => {
        if (searchJumpHighlightTimerRef.current) clearTimeout(searchJumpHighlightTimerRef.current);
    }, []);

    const flashMessageHighlight = useCallback((messageId: string) => {
        setHighlightMessageId(messageId);
        if (searchJumpHighlightTimerRef.current) {
            clearTimeout(searchJumpHighlightTimerRef.current);
        }
        searchJumpHighlightTimerRef.current = setTimeout(() => {
            setHighlightMessageId(current => current === messageId ? null : current);
            searchJumpHighlightTimerRef.current = null;
        }, 2000);
    }, []);

    const captureScrollAnchor = useCallback((): ScrollAnchorSnapshot | null => {
        const el = scrollRef.current;
        if (!el) return null;
        const containerRect = el.getBoundingClientRect();
        const candidates = Array.from(el.querySelectorAll<HTMLElement>('[id^="message-"]'));
        for (const candidate of candidates) {
            const rect = candidate.getBoundingClientRect();
            if (rect.bottom <= containerRect.top) continue;
            if (rect.top >= containerRect.bottom) continue;
            return {
                messageId: candidate.id.replace(/^message-/, ""),
                offsetDelta: candidate.offsetTop - el.scrollTop,
            };
        }
        return null;
    }, []);

    const restoreScrollAnchor = useCallback((anchor: ScrollAnchorSnapshot | null): boolean => {
        const el = scrollRef.current;
        if (!el || !anchor) return false;
        const target = document.getElementById(`message-${anchor.messageId}`);
        if (!target) return false;
        el.scrollTop = target.offsetTop - anchor.offsetDelta;
        return true;
    }, []);

    const watchLoadMoreAnchorImages = useCallback((anchor: ScrollAnchorSnapshot | null) => {
        const el = scrollRef.current;
        if (!el || !anchor) {
            stopLoadMoreAnchorTracking();
            return;
        }
        const target = document.getElementById(`message-${anchor.messageId}`);
        if (!target) {
            stopLoadMoreAnchorTracking();
            return;
        }

        loadMoreResizeObserverRef.current?.disconnect();
        loadMoreResizeObserverRef.current = null;
        if (loadMoreAnchorTimerRef.current !== null) {
            window.clearTimeout(loadMoreAnchorTimerRef.current);
            loadMoreAnchorTimerRef.current = null;
        }

        const targetTop = target.getBoundingClientRect().top;
        const imagesAboveAnchor = Array.from(el.querySelectorAll("img"))
            .filter(img => img.getBoundingClientRect().top < targetTop);

        if (imagesAboveAnchor.length === 0) {
            stopLoadMoreAnchorTracking();
            return;
        }

        const restoreAfterImageResize = () => {
            if (loadMoreAnchorRef.current !== anchor) return;
            restoreScrollAnchor(anchor);
            requestAnimationFrame(() => restoreScrollAnchor(anchor));
        };

        if (typeof ResizeObserver !== "undefined") {
            const observer = new ResizeObserver(restoreAfterImageResize);
            imagesAboveAnchor.forEach(img => observer.observe(img));
            loadMoreResizeObserverRef.current = observer;
        }

        imagesAboveAnchor.forEach(img => {
            img.addEventListener("load", restoreAfterImageResize, { once: true });
            img.addEventListener("error", restoreAfterImageResize, { once: true });
            img.decode?.().then(restoreAfterImageResize).catch(() => {});
        });

        loadMoreAnchorTimerRef.current = window.setTimeout(() => {
            if (loadMoreAnchorRef.current === anchor) {
                stopLoadMoreAnchorTracking();
            }
        }, 3000);
    }, [restoreScrollAnchor, stopLoadMoreAnchorTracking]);

    const loadMore = useCallback(() => {
        if (!hasMore || loadingMoreRef.current) return;
        stopLoadMoreAnchorTracking();
        loadingMoreRef.current = true;
        initialScrollVersionRef.current += 1;
        const el = scrollRef.current;
        if (el) {
            loadMoreAnchorRef.current = captureScrollAnchor();
            loadMoreScrollRestoreRef.current = {
                scrollHeight: el.scrollHeight,
                scrollTop: el.scrollTop,
            };
        }
        const allMsgs = loadChatMessages(session.id);
        const currentCount = messages.length;
        const nextCount = Math.min(currentCount + LOAD_MORE_COUNT, allMsgs.length);
        if (nextCount <= currentCount) {
            hasMoreRef.current = false;
            setHasMore(false);
            stopLoadMoreAnchorTracking();
            loadMoreScrollRestoreRef.current = null;
            loadingMoreRef.current = false;
            return;
        }
        const nextMessages = allMsgs.slice(-nextCount);
        const nextHasMore = nextCount < allMsgs.length;
        visibleMessagesRef.current = nextMessages;
        hasMoreRef.current = nextHasMore;
        setHasMore(nextHasMore);
        setMessages(nextMessages);
    }, [captureScrollAnchor, hasMore, messages.length, session.id, stopLoadMoreAnchorTracking]);
    // useLayoutEffect: runs synchronously after DOM mutation, before browser paint
    // Prevents flash of wrong scroll position, works reliably under transform: scale()
    const displayMessages = useMemo(() => {
        return [...messages, ...transientMessages]
            .map((msg, index) => ({ msg, index }))
            .sort((a, b) => {
                const orderDiff = compareChatMessages(a.msg, b.msg);
                return orderDiff !== 0 ? orderDiff : a.index - b.index;
            })
            .map(item => item.msg);
    }, [messages, transientMessages]);

    useLayoutEffect(() => {
        const el = scrollRef.current;
        const anchor = loadMoreAnchorRef.current;
        const loadMoreRestore = loadMoreScrollRestoreRef.current;
        if (loadMoreRestore) {
            if (el && !restoreScrollAnchor(anchor)) {
                el.scrollTop = loadMoreRestore.scrollTop + (el.scrollHeight - loadMoreRestore.scrollHeight);
            }
            loadMoreScrollRestoreRef.current = null;
            loadingMoreRef.current = false;
            prevMsgCountRef.current = displayMessages.length;
            watchLoadMoreAnchorImages(anchor);
            return;
        }

        const pendingJump = pendingSearchJumpRef.current;
        if (pendingJump && el) {
            const jumpIds = pendingJump.fallbackMessageId && pendingJump.fallbackMessageId !== pendingJump.messageId
                ? [pendingJump.messageId, pendingJump.fallbackMessageId]
                : [pendingJump.messageId];
            const targetId = jumpIds.find(id => document.getElementById(`message-${id}`));
            const target = targetId ? document.getElementById(`message-${targetId}`) as HTMLElement | null : null;
            if (targetId && target) {
                pendingSearchJumpRef.current = null;
                scrollElementWithinContainer(el, target, { behavior: "smooth", block: "center" });
                flashMessageHighlight(targetId);
            } else {
                pendingSearchJumpRef.current = null;
            }
            prevMsgCountRef.current = displayMessages.length;
            return;
        }

        if (needsInitialScrollRef.current && displayMessages.length > 0 && el) {
            needsInitialScrollRef.current = false;
            prevMsgCountRef.current = displayMessages.length;
            const scrollVersion = ++initialScrollVersionRef.current;

            // Wait for all images inside the scroll container to finish loading, then scroll once
            const imgs = Array.from(el.querySelectorAll("img"));
            const pending = imgs.filter(img => !img.complete);
            console.log(`[SCROLL] imgs total=${imgs.length}, pending=${pending.length}`);

            if (pending.length === 0) {
                el.scrollTop = el.scrollHeight;
                console.log(`[SCROLL] done (no pending), sH=${el.scrollHeight}`);
            } else {
                let loaded = 0;
                const onDone = () => {
                    loaded++;
                    if (loaded >= pending.length) {
                        if (initialScrollVersionRef.current !== scrollVersion || loadingMoreRef.current) return;
                        el.scrollTop = el.scrollHeight;
                        console.log(`[SCROLL] done (all loaded), sH=${el.scrollHeight}`);
                    }
                };
                for (const img of pending) {
                    img.addEventListener("load", onDone, { once: true });
                    img.addEventListener("error", onDone, { once: true });
                }
            }
        } else if (displayMessages.length > prevMsgCountRef.current && el) {
            el.scrollTop = el.scrollHeight;
        }
        prevMsgCountRef.current = displayMessages.length;
    }, [displayMessages, flashMessageHighlight, restoreScrollAnchor, watchLoadMoreAnchorImages]);

    useLayoutEffect(() => {
        if (!offlineMode) return;
        const el = scrollRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [offlineMode, offlineTurns.length, isOfflineGenerating, pendingOfflineUserText]);

    // 線下切回線上：訊息列整個重掛，捲動位置還停在線下那邊，要回到最新一則
    const wasOfflineRef = useRef(offlineMode);
    useLayoutEffect(() => {
        const wasOffline = wasOfflineRef.current;
        wasOfflineRef.current = offlineMode;
        if (!wasOffline || offlineMode) return;
        const toBottom = () => { const el = scrollRef.current; if (el) el.scrollTop = el.scrollHeight; };
        toBottom();
        const frame = window.requestAnimationFrame(toBottom);
        return () => window.cancelAnimationFrame(frame);
    }, [offlineMode]);

    // 流式預覽增量更新時跟隨滾動到底：僅在使用者本來就停在底部附近時跟隨，
    // 使用者上翻歷史/檢視舊訊息時絕不拽回底部（否則長回覆生成中根本無法閱讀）。
    const isNearBottomRef = useRef(true);
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        const onScroll = () => {
            // 距底部 < 120px 視為"在底部附近"；使用者上翻即停用自動跟隨
            isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        };
        el.addEventListener("scroll", onScroll, { passive: true });
        return () => el.removeEventListener("scroll", onScroll);
    }, []);
    // 只在接近底部時才跟隨，且用 rAF 合併到下一幀，避免每幀 setState 後 layout 抖動
    const streamFollowRef = useRef(0);
    const followStreamScroll = useCallback(() => {
        if (streamFollowRef.current) return;
        streamFollowRef.current = window.requestAnimationFrame(() => {
            streamFollowRef.current = 0;
            if (!isNearBottomRef.current) return;
            const el = scrollRef.current;
            if (el) el.scrollTop = el.scrollHeight;
        });
    }, []);
    useLayoutEffect(() => {
        if (!streamPreview && !offlineStreamPreview) return;
        followStreamScroll();
    }, [streamPreview, offlineStreamPreview, offlineMode, followStreamScroll]);

    // 解除安裝時清理掛起的流式預覽 rAF 幀，防止切會話後回撥殘留觸發 setState
    useEffect(() => {
        return () => {
            if (streamParseFrameRef.current) cancelAnimationFrame(streamParseFrameRef.current);
            if (offlineStreamFrameRef.current) cancelAnimationFrame(offlineStreamFrameRef.current);
            if (streamFollowRef.current) cancelAnimationFrame(streamFollowRef.current);
            streamParseFrameRef.current = 0;
            offlineStreamFrameRef.current = 0;
            streamFollowRef.current = 0;
        };
    }, []);

    // Sync current session+messages to debug store for DebugPromptPanel
    useEffect(() => {
        setDebugChatState({ session, messages });
        return () => { setDebugChatState(null); };
    }, [session, messages]);

    // Listen for AI-initiated call triggers from follow-up service
    useEffect(() => {
        const handler = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.sessionId === session.id) {
                // Only handle call if this ChatRoom is currently visible
                if (!isChatRoomElementVisible(wrapperRef.current)) return;
                setCallInitiator("character");
                if (detail.type === "voice") setShowVoiceCall(true);
                else if (detail.type === "video") setShowVideoCall(true);
                // Dismiss the global incoming-call bar (if showing)
                window.dispatchEvent(new CustomEvent("incoming-call-dismiss"));
            }
        };
        window.addEventListener("ai-call-trigger", handler);
        return () => window.removeEventListener("ai-call-trigger", handler);
    }, [session.id]);

    // Helper: handle AI accepting/declining user's red packet or transfer
    const buildAssistantActionEditMeta = (rawResponseText: string) => ({
        responseBatchId: createResponseBatchId(),
        rawResponseText,
    });

    const handleAIMediaAction = (actionType: string, charN: string, userN: string) => {
        // Find the target message in current messages (most recent matching user message with pending status)
        const targetMediaType = actionType.includes("payment_request")
            ? "payment_request"
            : actionType.includes("red_packet") ? "red_packet" : "transfer";
        const targetMsg = [...messages].reverse().find(
            m => m.role === "user" && m.mediaType === targetMediaType && m.mediaData?.status === "pending"
        );
        if (!targetMsg) return;

        let newStatus: "opened" | "received" | "declined" | "paid";
        let sysText: string;
        let rawResponseText: string;
        if (actionType === "accept_red_packet") {
            newStatus = "opened";
            const amt = targetMsg.mediaData?.amount;
            const amtStr = amt != null ? `，金額:${amt}元` : "";
            sysText = `${charN}領取了${userN}的紅包${amtStr}`;
            rawResponseText = `[${charN}領取了${userN}的紅包]`;
        } else if (actionType === "decline_red_packet") {
            newStatus = "declined";
            sysText = `${charN}退回了${userN}的紅包`;
            rawResponseText = `[${charN}退回了${userN}的紅包]`;
        } else if (actionType === "accept_transfer") {
            newStatus = "received";
            sysText = `${charN}領取了${userN}的轉帳`;
            rawResponseText = `[${charN}領取了${userN}的轉賬]`;
        } else if (actionType === "accept_payment_request") {
            newStatus = "paid";
            sysText = `${charN}接受了${userN}的代付請求`;
            rawResponseText = `[${charN}接受了${userN}的代付]`;
            settleShoppingPaymentRequest({
                orderId: targetMsg.mediaData?.shoppingOrderId,
                requestId: targetMsg.mediaData?.paymentRequestId,
                accepted: true,
                payerCharacterId: session.contactId,
                payerCharacterName: charN,
            });
        } else if (actionType === "decline_payment_request") {
            newStatus = "declined";
            sysText = `${charN}拒絕了${userN}的代付請求`;
            rawResponseText = `[${charN}拒絕了${userN}的代付]`;
            settleShoppingPaymentRequest({
                orderId: targetMsg.mediaData?.shoppingOrderId,
                requestId: targetMsg.mediaData?.paymentRequestId,
                accepted: false,
                payerCharacterId: session.contactId,
                payerCharacterName: charN,
            });
        } else {
            newStatus = "declined";
            sysText = `${charN}拒收了${userN}的轉帳`;
            rawResponseText = `[${charN}拒收了${userN}的轉賬]`;
        }

        const refundReason = actionType === "decline_red_packet" ? "紅包退回" : actionType === "decline_transfer" ? "轉賬退回" : null;
        const updatedMediaData = {
            ...(refundReason ? refundOutgoingMoneyMessage(targetMsg, refundReason) : targetMsg.mediaData),
            status: newStatus,
            ...(targetMediaType === "payment_request" ? {
                paymentResolvedAt: new Date().toISOString(),
                paymentPayerId: session.contactId,
                paymentPayerName: charN,
            } : {}),
        };
        updateMessageMediaData(targetMsg.id, updatedMediaData);
        if (!session.isGroup) recordCharMoneyAction(session.contactId, actionType, targetMsg.mediaData);
        setMessages(prev => prev.map(m =>
            m.id === targetMsg.id ? { ...m, mediaData: updatedMediaData } : m
        ));
        // Insert action notification (correct role + mediaType for prompt formatting)
        const sysMsg = pushChatMessage({
            sessionId: session.id,
            role: "assistant",
            content: sysText,
            mediaType: actionType as ChatMessage["mediaType"],
            ...buildAssistantActionEditMeta(rawResponseText),
        });
        setMessages(prev => [...prev, sysMsg]);
    };

    // ── 群聊紅包/轉賬動作處理 ──
    // 獲取訊息傳送人顯示名（user→使用者名稱，assistant→角色名）
    const getMsgSender = (m: ChatMessage) =>
        m.role === "user" ? (userIdentity?.name || "你") : (m.senderName || "未知");

    // 紅包：按 ownerName 匹配發送人，領取/退回
    // 拼手氣紅包：隨機分配金額（二倍均值法）
    const calcRedPacketShare = (totalAmount: number, claimedAmounts: Record<string, number>, totalRecipients: number): number => {
        const claimedTotal = Object.values(claimedAmounts).reduce((s, v) => s + v, 0);
        const remaining = totalAmount - claimedTotal;
        const claimedCount = Object.keys(claimedAmounts).length;
        const leftCount = totalRecipients - claimedCount;
        if (leftCount <= 1) return Math.round(remaining * 100) / 100; // 最後一個人拿剩餘
        const avg = remaining / leftCount;
        const max = avg * 2;
        const share = Math.max(0.01, Math.random() * max);
        return Math.round(Math.min(share, remaining - 0.01 * (leftCount - 1)) * 100) / 100;
    };

    const handleGroupRedPacketAction = (action: "accept" | "decline", claimerName: string, ownerName?: string) => {
        // 從 localStorage 讀最新資料，避免 processGroupParts 迴圈中多人領取時閉包過期
        const freshMessages = loadChatMessages(session.id);
        const targetMsg = [...freshMessages].reverse().find(m => {
            if (m.mediaType !== "red_packet") return false;
            if (m.mediaData?.status !== "pending" && m.mediaData?.status !== "opened") return false;
            // 已被領完的跳過
            if (m.mediaData?.status === "opened") {
                const cnt = m.mediaData?.count || 1;
                if ((m.mediaData?.claimedBy?.length || 0) >= cnt) return false;
            }
            if (!ownerName) return true;
            return getMsgSender(m) === ownerName;
        });
        if (!targetMsg) return;
        // 已領過的不能重複領
        if (targetMsg.mediaData?.claimedBy?.includes(claimerName)) return;
        const owner = ownerName || getMsgSender(targetMsg);
        const ownerDisplay = owner === (userIdentity?.name) ? "你" : owner;
        // 發紅包的人自己不能領
        if (claimerName === owner) return;
        const totalRecipients = targetMsg.mediaData?.count || 1;
        // 已領滿則拒絕
        if ((targetMsg.mediaData?.claimedBy?.length || 0) >= totalRecipients) return;
        if (action === "accept") {
            const prevAmounts = targetMsg.mediaData?.claimedAmounts || {};
            const share = calcRedPacketShare(targetMsg.mediaData?.amount || 0, prevAmounts, totalRecipients);
            const claimedBy = [...(targetMsg.mediaData?.claimedBy || []), claimerName];
            const claimedAmounts = { ...prevAmounts, [claimerName]: share };
            // 所有人都領完才標記 opened，否則保持 pending 讓其他人繼續領
            const allClaimed = claimedBy.length >= totalRecipients;
            const newStatus = allClaimed ? "opened" as const : "pending" as const;
            const updatedData = { ...targetMsg.mediaData, status: newStatus, claimedBy, claimedAmounts };
            updateMessageMediaData(targetMsg.id, updatedData);
            setMessages(prev => prev.map(m => m.id === targetMsg.id ? { ...m, mediaData: updatedData } : m));
            const sysMsg = pushChatMessage({
                sessionId: session.id,
                role: "assistant",
                content: `${claimerName}領取了${ownerDisplay}的紅包，金額:${share}元`,
                mediaType: "accept_red_packet",
                mediaData: { claimer: claimerName, owner: ownerDisplay },
                senderName: claimerName,
                ...buildAssistantActionEditMeta(`[${claimerName}領取了${ownerDisplay}的紅包]`),
            });
            setMessages(prev => [...prev, sysMsg]);
        } else {
            const sysMsg = pushChatMessage({
                sessionId: session.id,
                role: "assistant",
                content: `${claimerName}退回了${ownerDisplay}的紅包`,
                mediaType: "decline_red_packet",
                mediaData: { claimer: claimerName, owner: ownerDisplay },
                senderName: claimerName,
                ...buildAssistantActionEditMeta(`[${claimerName}退回了${ownerDisplay}的紅包]`),
            });
            setMessages(prev => [...prev, sysMsg]);
        }
    };

    // 轉賬：按 ownerName 匹配發送人，且驗證 claimerName === recipientName
    const handleGroupTransferAction = (action: "accept" | "decline", claimerName: string, ownerName?: string) => {
        const freshMessages = loadChatMessages(session.id);
        const targetMsg = [...freshMessages].reverse().find(m => {
            if (m.mediaType !== "transfer" || m.mediaData?.status !== "pending") return false;
            if (!ownerName) return true;
            const sender = m.mediaData?.senderName || getMsgSender(m);
            return sender === ownerName;
        });
        if (!targetMsg) return;
        // 驗證：只有收款人才能接受/拒收
        const recipient = targetMsg.mediaData?.recipientName;
        if (recipient && recipient !== claimerName) return; // 非收款人，操作無效
        const owner = ownerName || targetMsg.mediaData?.senderName || getMsgSender(targetMsg);
        const ownerDisplay = owner === (userIdentity?.name) ? "你" : owner;
        const newStatus = action === "accept" ? "received" as const : "declined" as const;
        const refundData = action === "decline" && targetMsg.role === "user"
            ? refundOutgoingMoneyMessage(targetMsg, "轉賬退回")
            : targetMsg.mediaData;
        const updatedData = { ...refundData, status: newStatus };
        updateMessageMediaData(targetMsg.id, updatedData);
        setMessages(prev => prev.map(m => m.id === targetMsg.id ? { ...m, mediaData: updatedData } : m));
        const isAccept = action === "accept";
        const sysText = isAccept
            ? `${claimerName}領取了${ownerDisplay}的轉帳`
            : `${claimerName}退回了${ownerDisplay}的轉帳`;
        const sysMsg = pushChatMessage({
            sessionId: session.id,
            role: "assistant",
            content: sysText,
            mediaType: isAccept ? "accept_transfer" : "decline_transfer",
            mediaData: { claimer: claimerName, owner: ownerDisplay },
            senderName: claimerName,
            ...buildAssistantActionEditMeta(
                isAccept
                    ? `[${claimerName}領取了${ownerDisplay}的轉賬]`
                    : `[${claimerName}退回了${ownerDisplay}的轉賬]`
            ),
        });
        setMessages(prev => [...prev, sysMsg]);
    };

    const handleGroupPaymentRequestAction = (action: "accept" | "decline", claimerName: string, ownerName?: string) => {
        const freshMessages = loadChatMessages(session.id);
        const targetMsg = [...freshMessages].reverse().find(m => {
            if (m.mediaType !== "payment_request" || m.mediaData?.status !== "pending") return false;
            if (!ownerName) return true;
            const sender = m.mediaData?.paymentRequesterName || m.mediaData?.senderName || getMsgSender(m);
            return sender === ownerName;
        });
        if (!targetMsg) return;
        const owner = ownerName || targetMsg.mediaData?.paymentRequesterName || targetMsg.mediaData?.senderName || getMsgSender(targetMsg);
        const ownerDisplay = owner === (userIdentity?.name) ? "你" : owner;
        const isAccept = action === "accept";
        const updatedData = {
            ...targetMsg.mediaData,
            status: isAccept ? "paid" as const : "declined" as const,
            paymentResolvedAt: new Date().toISOString(),
            paymentPayerName: claimerName,
        };
        if (targetMsg.role === "user") {
            settleShoppingPaymentRequest({
                orderId: targetMsg.mediaData?.shoppingOrderId,
                requestId: targetMsg.mediaData?.paymentRequestId,
                accepted: isAccept,
                payerCharacterName: claimerName,
            });
        }
        updateMessageMediaData(targetMsg.id, updatedData);
        setMessages(prev => prev.map(m => m.id === targetMsg.id ? { ...m, mediaData: updatedData } : m));
        const sysText = isAccept
            ? `${claimerName}接受了${ownerDisplay}的代付請求`
            : `${claimerName}拒絕了${ownerDisplay}的代付請求`;
        const sysMsg = pushChatMessage({
            sessionId: session.id,
            role: "assistant",
            content: sysText,
            mediaType: isAccept ? "accept_payment_request" : "decline_payment_request",
            mediaData: { claimer: claimerName, owner: ownerDisplay },
            senderName: claimerName,
            ...buildAssistantActionEditMeta(
                isAccept
                    ? `[${claimerName}接受了${ownerDisplay}的代付]`
                    : `[${claimerName}拒絕了${ownerDisplay}的代付]`
            ),
        });
        setMessages(prev => [...prev, sysMsg]);
    };

    // Group admin action from AI output: validate permission + apply.
    // Returns display fields, or null when the tag must be silently dropped.
    const applyAIGroupAdminAction = (actorCharacterId: string, data: ChatMessage["mediaData"]) => {
        if (!session.isGroup || !data?.adminAction) return null;
        const action = data.adminAction as GroupAdminAction;
        const userN = userIdentity?.name || "使用者";
        const actorKey = resolveGroupMemberKeyByName(session, data.adminActorName || "", userN);
        // 執行人必須是輸出該標籤的角色本人
        if (!actorKey || actorKey !== actorCharacterId) return null;
        const targetKey = resolveGroupMemberKeyByName(session, data.adminTargetName || "", userN, { includeOutsiders: action === "invite" });
        if (!targetKey) return null;
        if (!canGroupAdminAct(session, actorKey, action, targetKey)) return null;
        applyGroupAdminAction(session, action, actorKey, targetKey, data.adminMuteMinutes);
        const actorDisplay = getGroupMemberDisplayName(actorKey, userN);
        const targetDisplay = getGroupMemberDisplayName(targetKey, userN);
        return {
            content: buildGroupAdminNoticeText(action, actorDisplay, targetDisplay, data.adminMuteMinutes),
            mediaData: {
                adminAction: action,
                adminActorName: actorDisplay,
                adminTargetName: targetDisplay,
                ...(action === "mute" ? { adminMuteMinutes: data.adminMuteMinutes || 10 } : {}),
            } as ChatMessage["mediaData"],
            senderName: actorDisplay,
        };
    };

    // Helper: process group chat AI response parts with media filtering
    const processGroupParts = async (
        results: { characterId: string; characterName: string; responseText: string }[],
        msgsSetter: typeof setMessages,
        guard?: GenerationRunGuard,
        roundReasoning?: string,
        // 流式生成已讓使用者看著內容長出來了：落庫改為立即放出，跳過 800ms 模擬打位元組奏，
        // 否則預覽流完一遍後訊息又逐條「重播」一遍，觀感像兩次流式
        revealOptions?: { instantReveal?: boolean },
    ) => {
        throwIfGenerationStopped(guard);
        const responseRoundId = createResponseRoundId();
        const editableResponseText = buildEditableGroupRoundText(results);
        // 群聊一輪回覆只有一份思維鏈，掛到本輪第一條落庫訊息上
        let reasoningAttached = !roundReasoning;
        const takeRoundReasoning = (): string | undefined => {
            if (reasoningAttached) return undefined;
            reasoningAttached = true;
            return roundReasoning;
        };
        const imageReplacementTasks: Promise<unknown>[] = [];
        const currentStateByCharacter = new Map<string, StateValue[]>();
        const getCurrentStateForCharacter = (characterId: string): StateValue[] => {
            const cached = currentStateByCharacter.get(characterId);
            if (cached) return cached;
            const latest = getLatestCharacterStateValues(characterId);
            currentStateByCharacter.set(characterId, latest);
            return latest;
        };
        let isFirst = true;
        for (const r of results) {
            throwIfGenerationStopped(guard);
            // 被踢出或禁言中的角色本輪不再發聲
            if (!(session.participantIds || []).includes(r.characterId)) continue;
            if (isGroupMuted(session, r.characterId)) continue;
            const responseBatchId = createResponseBatchId();
            const { parts: rawParts, stateValues, freshStateValues, statusPanel, innerMonologue } = parseAIResponse(r.responseText, getCurrentStateForCharacter(r.characterId), { splitLines: true });
            const parts = stripInvalidStickerParts(rawParts, r.characterId);
            let attachedState = false;
            let savedAnyPart = false;
            for (const part of parts) {
                throwIfGenerationStopped(guard);
                // Filter action types
                if (part.mediaType === "voice_call" || part.mediaType === "video_call") {
                    if (session.isSpectator) continue; // 圍觀群不能把使用者捲進群通話
                    const callType = part.mediaType === "voice_call" ? "voice" : "video";
                    const isHidden = !mountedRef.current || !isChatRoomElementVisible(wrapperRef.current);
                    if (isHidden) {
                        window.dispatchEvent(new CustomEvent("ai-call-trigger", {
                            detail: { sessionId: session.id, type: callType, characterName: r.characterName },
                        }));
                    } else {
                        setCallInitiator("character");
                        setCallInitiatorName(r.characterName);
                        if (callType === "voice") setShowVoiceCall(true);
                        else setShowVideoCall(true);
                    }
                    continue;
                }
                if (part.mediaType === "accept_red_packet") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupRedPacketAction("accept", claimer, owner);
                    continue;
                }
                if (part.mediaType === "decline_red_packet") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupRedPacketAction("decline", claimer, owner);
                    continue;
                }
                if (part.mediaType === "accept_transfer") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupTransferAction("accept", claimer, owner);
                    continue;
                }
                if (part.mediaType === "decline_transfer") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupTransferAction("decline", claimer, owner);
                    continue;
                }
                if (part.mediaType === "accept_payment_request") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupPaymentRequestAction("accept", claimer, owner);
                    continue;
                }
                if (part.mediaType === "decline_payment_request") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupPaymentRequestAction("decline", claimer, owner);
                    continue;
                }
                if (part.mediaType === "group_admin_notice") {
                    if (!isFirst && !revealOptions?.instantReveal) await revealDelay(800, guard?.signal);
                    throwIfGenerationStopped(guard);
                    const applied = applyAIGroupAdminAction(r.characterId, part.mediaData);
                    if (!applied) continue; // 無許可權/名字不合法：整個標籤靜默丟棄
                    isFirst = false;
                    // 帶上段落自己的 batch 後設資料（與拍一拍同款）：
                    // 投影層按 batch 連續排布，缺了會被後續氣泡擠到整段末尾
                    const msg = pushChatMessage({
                        sessionId: session.id, role: "assistant",
                        content: applied.content,
                        mediaType: "group_admin_notice",
                        mediaData: applied.mediaData,
                        responseBatchId,
                        rawResponseText: r.responseText,
                        responseRoundId,
                        editableResponseText,
                        // 系統小字樣式不顯示面板，不在這裡掛載（見 canCarryFoldedPanel）
                        senderCharacterId: r.characterId,
                        senderName: applied.senderName,
                    });
                    savedAnyPart = true;
                    msgsSetter(prev => [...prev, msg]);
                    continue;
                }
                // Poke: keep it as a poke media message so UI renders it as a system notice.
                if (part.mediaType === "poke") {
                    const pokeSender = (part.mediaData?.pokeSender === "我" ? r.characterName : part.mediaData?.pokeSender) || r.characterName;
                    const pokeTarget = part.mediaData?.pokeTarget || "某人";
                    if (!isFirst && !revealOptions?.instantReveal) await revealDelay(800, guard?.signal);
                    throwIfGenerationStopped(guard);
                    isFirst = false;
                    const msg = pushChatMessage({
                        sessionId: session.id, role: "assistant",
                        content: `${pokeSender} 拍了拍 ${pokeTarget}`,
                        mediaType: "poke",
                        mediaData: { pokeSender, pokeTarget },
                        responseBatchId,
                        rawResponseText: r.responseText,
                        responseRoundId,
                        editableResponseText,
                        // 系統小字樣式不顯示面板，不在這裡掛載（見 canCarryFoldedPanel）
                        senderCharacterId: r.characterId,
                        senderName: pokeSender,
                    });
                    savedAnyPart = true;
                    msgsSetter(prev => [...prev, msg]);
                    dispatchChatMessageNotice({
                        sessionId: session.id,
                        senderName: session.groupName || "群聊",
                        body: `${pokeSender}: ${msg.content}`.slice(0, 80),
                        isGroup: true,
                    });
                    continue;
                }
                if (!isFirst && !revealOptions?.instantReveal) await revealDelay(800, guard?.signal);
                throwIfGenerationStopped(guard);
                isFirst = false;
                const attachHere = !attachedState && canCarryFoldedPanel(part);
                const draft = buildAssistantMessageDraft(part, {
                    sessionId: session.id,
                    role: "assistant",
                    content: part.content,
                    mediaType: part.mediaType,
                    mediaData: part.mediaData,
                    responseBatchId,
                    rawResponseText: r.responseText,
                    responseRoundId,
                    editableResponseText,
                    statusPanel: attachHere && statusPanel ? statusPanel : undefined,
                    statusRegionMode: customStatusActive && attachHere && statusPanel ? "custom" as const : undefined,
                    innerMonologue: attachHere && innerMonologue ? innerMonologue : undefined,
                    reasoningText: takeRoundReasoning(),
                    stateValues: attachHere && stateValues.length > 0 ? stateValues : undefined,
                    freshStateValues: attachHere ? freshStateValues : undefined,
                    senderCharacterId: r.characterId,
                    senderName: r.characterName,
                }, guard);
                throwIfGenerationStopped(guard);
                const msg = pushChatMessage(draft);
                imageReplacementTasks.push(scheduleGeneratedImageReplacement(msg, r.characterId, guard));
                if (attachHere) attachedState = true;
                savedAnyPart = true;
                msgsSetter(prev => [...prev, msg]);
                const body = msg.content.trim()
                    || (msg.mediaType === "media_file" && msg.mediaData?.fileType === "image" && msg.mediaData?.label
                        ? `發了一張照片: ${msg.mediaData.label}`
                        : (msg.mediaType ? "發來一條訊息" : ""));
                dispatchChatMessageNotice({
                    sessionId: session.id,
                    senderName: session.groupName || "群聊",
                    body: `${r.characterName}: ${body}`.slice(0, 80),
                    isGroup: true,
                });
            }
            // 面板沒落到任何正常氣泡上（純靜默，或整段只有拍一拍/群管理通知）→ 補空訊息馱面板
            if (!attachedState && (statusPanel || innerMonologue || stateValues.length > 0)) {
                throwIfGenerationStopped(guard);
                const msg = pushChatMessage({
                    sessionId: session.id,
                    role: "assistant",
                    content: "",
                    responseBatchId,
                    rawResponseText: r.responseText,
                    responseRoundId,
                    editableResponseText,
                    statusPanel,
                    statusRegionMode: customStatusActive && statusPanel ? "custom" as const : undefined,
                    innerMonologue,
                    reasoningText: takeRoundReasoning(),
                    stateValues: stateValues.length > 0 ? stateValues : undefined,
                    freshStateValues,
                    senderCharacterId: r.characterId,
                    senderName: r.characterName,
                });
                msgsSetter(prev => [...prev, msg]);
            }
            if (stateValues.length > 0) {
                currentStateByCharacter.set(r.characterId, stateValues);
            }
        }
        if (imageReplacementTasks.length > 0) {
            await Promise.allSettled(imageReplacementTasks);
            throwIfGenerationStopped(guard);
        }
    };

    // AI auto-play: search & play a song by title/artist when AI recommends music
    const autoPlayMusic = async (title: string, charName: string, artist?: string) => {
        const musicBridge = getMusicControlBridge();
        if (!musicBridge) { console.warn("[AutoPlay] MusicPlayer not available"); return; }
        try {
            const found = await findPlayableMatch(title, artist);
            if (!found) {
                const playMsg = pushChatMessage({ sessionId: session.id, role: "system", content: `${charName}播放了「${title}」`, mediaType: "music_notify" });
                const failMsg = pushChatMessage({ sessionId: session.id, role: "system", content: "沒有找到這個音樂哦~", mediaType: "music_not_found", mediaData: { musicTitle: title } });
                setMessages(prev => [...prev, playMsg, failMsg]);
                return;
            }

            let playedTitle = title;
            const { result: match, playUrl } = found;
            if (match.source === "local" && match.localTrack) {
                await musicBridge.playTrack(match.localTrack);
                playedTitle = match.localTrack.title;
            } else if (match.source === "netease" && match.neteaseResult && playUrl) {
                const r = match.neteaseResult;
                const detail = await getNeteaseSongDetail(r.id);
                const lyrics = await getNeteaseLyrics(r.id);
                playedTitle = detail?.name || r.name;
                await musicBridge.playTrack({
                    id: `netease_${r.id}`,
                    title: playedTitle,
                    artist: detail?.artists || r.artists,
                    duration: r.duration / 1000,
                    coverUrl: detail?.coverUrl,
                    lyrics,
                    liked: false,
                    addedAt: new Date().toISOString(),
                });
            }
            const okMsg = pushChatMessage({ sessionId: session.id, role: "system", content: `${charName}播放了「${playedTitle}」`, mediaType: "music_notify" });
            setMessages(prev => [...prev, okMsg]);
        } catch (err) {
            console.warn("[AutoPlay] Failed:", err);
            const playMsg = pushChatMessage({ sessionId: session.id, role: "system", content: `${charName}播放了「${title}」`, mediaType: "music_notify" });
            const failMsg = pushChatMessage({ sessionId: session.id, role: "system", content: "沒有找到這個音樂哦~" });
            setMessages(prev => [...prev, playMsg, failMsg]);
        }
    };

    // ── Toast helper ──
    const clearChatToast = () => {
        clearTimeout(chatToastTimer.current);
        setChatToast(null);
    };

    const showChatToast = (text: string, duration = 2000) => {
        clearTimeout(chatToastTimer.current);
        setChatToast(text);
        if (duration > 0) {
            chatToastTimer.current = setTimeout(() => setChatToast(null), duration);
        }
    };

    const showPersistentChatToast = (text: string) => {
        clearTimeout(chatToastTimer.current);
        setChatToast(text);
    };

    const clearStuckGeneration = () => {
        const cancelledRun = cancelGenerationRun(session.id);
        cancelBackgroundGeneration(session.id);
        cancelBailoutKey(`reply:${session.id}`);
        if (cancelledRun?.pendingNativeToolCalls.length) {
            for (const call of cancelledRun.pendingNativeToolCalls) {
                pushChatMessage({
                    sessionId: session.id,
                    role: "tool",
                    content: "本次動作已被使用者取消。",
                    mediaType: "tool_result",
                    nativeToolResult: {
                        toolCallId: call.id,
                        name: call.name,
                        content: "本次動作已被使用者取消。",
                    },
                });
            }
        }
        isGeneratingRef.current = false;
        setIsGenerating(false);
        clearGenerationLock(session.id);
        setPendingGenerate(true);
        syncMessagesFromStorage();
        showChatToast("已停止本輪生成");
    };

    const clearOfflineGeneration = () => {
        // 連點傳送的第二下會落在剛變成「停止」的同一顆按鈕上，不能算停止
        if (isAccidentalStop(activeOfflineGenerationRuns.get(session.id)?.startedAt)) return;
        const cancelled = cancelOfflineGenerationRun(session.id);
        if (!cancelled && !isOfflineGenerating) return;
        const pendingText = offlineGenerationInputRef.current || pendingOfflineUserText;
        offlineTextInputRef.current?.restoreIfEmpty(pendingText);
        setPendingOfflineUserText("");
        offlineGenerationInputRef.current = "";
        setIsOfflineGenerating(false);
        showChatToast("已停止線下生成");
    };

    const stripEditableToolTags = (text: string) => text
        .replace(/\[[^\]]*?(?:獲取指令|獲取工具)[:：][^\]]*\]/g, "")
        .replace(/\[[^\]]*?(?:執行動作|工具呼叫)[:：][^\]]*?[（(][\s\S]*?[)）]\]/g, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();

    const cleanEditableAssistantText = (text: string) => {
        const { cleanText } = parseActionTags(text);
        return stripEditableToolTags(cleanText);
    };

    const hasKnownGroupSenderPrefix = (text: string) => {
        return groupCharacters.some((groupCharacter) => {
            const escapedName = groupCharacter.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            return new RegExp(`^\\[${escapedName}\\]:\\s*`, "m").test(text);
        });
    };

    const buildAssistantMessageDraft = (
        part: ParsedMessagePart,
        draft: AssistantMessageDraft,
        guard?: GenerationRunGuard,
    ): AssistantMessageDraft => {
        if (draft.mediaType === "tool_notice" || part.mediaType !== "image") return draft;

        const description = part.mediaData?.label?.trim();
        if (!description) return draft;

        throwIfGenerationStopped(guard);
        return {
            ...draft,
            mediaType: "image",
            mediaData: createPendingChatGeneratedImageData(part.mediaData, description),
        };
    };

    const scheduleGeneratedImageReplacement = (
        message: ChatMessage,
        characterId?: string,
        guard?: GenerationRunGuard,
    ): Promise<ChatMessage | null> => {
        if (!isPendingChatGeneratedImageMessage(message)) return Promise.resolve(null);
        return generateAndApplyChatGeneratedImage(message, characterId || session.contactId, { signal: guard?.signal })
            .catch(error => {
                if (!isAbortLikeError(error)) {
                    console.warn("[ImageGeneration] Failed to generate chat image:", error);
                    const reason = error instanceof Error ? error.message : String(error);
                    setImageGenerationFailure(prev => prev ?? reason);
                }
                return null;
            });
    };

    // ── Music Card Click-to-Play ──
    const handleMusicCardPlay = async (title: string, artist?: string) => {
        const musicBridge = getMusicControlBridge();
        if (!musicBridge) { showChatToast("音樂播放器未就緒"); return; }
        showPersistentChatToast("載入音樂中...");
        try {
            const found = await findPlayableMatch(title, artist);
            if (!found) {
                showChatToast("沒有找到該音樂哦~");
                return;
            }
            const { result: match, playUrl } = found;
            if (match.source === "local" && match.localTrack) {
                await musicBridge.playTrack(match.localTrack);
            } else if (match.source === "netease" && match.neteaseResult && playUrl) {
                const r = match.neteaseResult;
                const detail = await getNeteaseSongDetail(r.id);
                const lyrics = await getNeteaseLyrics(r.id);
                await musicBridge.playTrack({
                    id: `netease_${r.id}`,
                    title: detail?.name || r.name,
                    artist: detail?.artists || r.artists,
                    duration: r.duration / 1000,
                    coverUrl: detail?.coverUrl,
                    lyrics,
                    liked: false,
                    addedAt: new Date().toISOString(),
                });
            }
            clearChatToast();
        } catch {
            showChatToast("沒有找到該音樂哦~");
        }
    };

    // ── #49: 語音條口語重生成 ─────────────────────────────
    // 語音條原本是在文字聊天回覆裡順手寫出來的（appTags ["chat","text"]，
    // idx 19 只是 3146 字「文字聊天模式」條目裡 443 字的小節），模型全程
    // 在「打字聊天」心態，寫出來的句子再長、語氣詞再多，聽起來還是僵。
    // 這裡另起一通 ["chat","voice"] 生成（與語音通話同一條路，idx 27
    // 整條都是「正在打語音電話、必須只輸出純口語對話」），讓模型在
    // 「說話」心態下重新生成口語內容，再當作語音條的 label 去 TTS。
    // 失敗／超時／被中止時回傳 null，呼叫方沿用原本 [语音条:...] 的文字
    // 當回落，語音條絕不會因此消失或卡住。
    const VOICE_REGEN_TIMEOUT_MS = 45_000;

    // 從一次 ["chat","voice"] 生成結果裡抽出乾淨的口語文字：只取純文字段
    // （排除所有富媒體標籤），雙語取原文；模型若直接回了 [语音条:...]，
    // 取它的 label；抽不到就回 null。
    const extractVoiceSpokenText = (result: Awaited<ReturnType<typeof generateChatCompletion>>): string | null => {
        const flat = flattenCompletionResult(result);
        if (!flat.trim()) return null;
        const { parts } = parseAIResponse(flat, []);
        const texts = parts
            .filter((p) => !p.mediaType && p.content.trim())
            .map((p) => p.content
                .split("\n")
                .map((line) => splitBilingualText(line)?.original || line)
                .join("\n")
                .trim())
            .filter(Boolean);
        if (texts.length > 0) return texts.join("\n").trim() || null;
        const audioLabel = parts.find((p) => p.mediaType === "audio")?.mediaData?.label?.trim();
        return audioLabel || null;
    };

    // 另起一通 ["chat","voice"] 生成（與語音通話 voice-call-screen.tsx:414
    // 完全相同的呼叫），用說話心態重新生成口語內容。歷史取目前已落庫的
    // 訊息（與本次聊天生成同一份來源）；只處理 1:1 私聊，群聊走另一條
    // 生成路（processGroupParts），不在此處理。
    const regenerateVoiceMessageLabel = async (
        guard?: GenerationRunGuard,
    ): Promise<string | null> => {
        if (session.isGroup) return null;
        const history = loadChatMessages(session.id);
        const regenController = new AbortController();
        const onGuardAbort = () => regenController.abort();
        if (guard?.signal) {
            if (guard.signal.aborted) return null;
            guard.signal.addEventListener("abort", onGuardAbort, { once: true });
        }
        const timeoutId = window.setTimeout(() => regenController.abort(), VOICE_REGEN_TIMEOUT_MS);
        try {
            const result = await generateChatCompletion(session, history, {
                appTags: ["chat", "voice"],
                signal: regenController.signal,
            });
            const spoken = extractVoiceSpokenText(result);
            if (!spoken) {
                console.warn("[VoiceMessage] 口語重生成無可用文字，沿用原本語音文字");
                return null;
            }
            return spoken;
        } catch (error) {
            // 中止（使用者停止生成／超時／被新一輪頂替）與任何失敗都回落，
            // 不讓語音條消失或卡住。
            if (!isAbortLikeError(error)) {
                console.warn("[VoiceMessage] 口語重生成失敗，沿用原本語音文字:", error);
            }
            return null;
        } finally {
            window.clearTimeout(timeoutId);
            guard?.signal?.removeEventListener("abort", onGuardAbort);
        }
    };

    // Helper: Split AI response by \n\n into multiple messages (online chat mode)
    // Uses shared parseAIResponse for rich-media support.
    // Returns { hasVisible, stateValues, hasDecline } — hasVisible is false if the AI chose [靜默].
    const splitAndSaveAIMessages = async (
        aiResponseText: string,
        options?: {
            responseBatchId?: string;
            rawResponseText?: string;
            reasoningText?: string;
            /** 流式生成場景：使用者已看過內容逐段長出，落庫立即放出、跳過模擬打位元組奏 */
            instantReveal?: boolean;
            /** 本體私聊：這輪回覆實際的模型與用量，掛在本輪最後一條氣泡上 */
            usageMeta?: ChatMessage["meta"];
        } & GenerationRunGuard,
    ): Promise<{ hasVisible: boolean; stateValues: StateValue[]; triggerCall?: "voice" | "video"; hasDecline?: boolean }> => {
        throwIfGenerationStopped(options);
        // 聊過就排日程：新匯入的角色第一次聊天後幾秒內排上當週（今天排過的會略過）
        if (!session.isGroup) requestAutoScheduleSoon();
        const responseBatchId = options?.responseBatchId || createResponseBatchId();
        const rawResponseText = options?.rawResponseText ?? aiResponseText;
        const previousState = session.isGroup
            ? getLatestStateValues(session.id)
            : getLatestCharacterStateValues(session.contactId);

        const { parts: rawParts, stateValues, freshStateValues, statusPanel, innerMonologue: parsedInnerMonologue, characterRemarkForUser } = parseAIResponse(aiResponseText, previousState, { splitLines: true });
        // 模型把上一輪的內心一字不差抄回來時不再顯示（舊的那句已經在上一輪卡片裡），只留這輪新的數值
        const innerMonologue = !session.isGroup && isRepeatedInnerThought(parsedInnerMonologue, loadChatMessages(session.id, 40))
            ? ""
            : parsedInnerMonologue;
        if (!session.isGroup && characterRemarkForUser) {
            const normalizedRemark = characterRemarkForUser.replace(/[\r\n]/g, " ").trim().slice(0, 20);
            if (normalizedRemark) {
                const updatedAt = new Date().toISOString();
                const sessions = loadChatSessions();
                const index = sessions.findIndex(item => item.id === session.id);
                if (index >= 0) {
                    sessions[index] = {
                        ...sessions[index],
                        characterRemarkForUser: normalizedRemark,
                        characterRemarkForUserUpdatedAt: updatedAt,
                    };
                    saveChatSessions(sessions);
                }
                Object.assign(session, {
                    characterRemarkForUser: normalizedRemark,
                    characterRemarkForUserUpdatedAt: updatedAt,
                });
                window.dispatchEvent(new CustomEvent("chat-character-remark-updated", {
                    detail: { sessionId: session.id, remark: normalizedRemark, updatedAt },
                }));
            }
        }
        const parts = stripInvalidStickerParts(rawParts);
        throwIfGenerationStopped(options);

        // Detect call triggers and AI media actions, filter them out
        let triggerCall: "voice" | "video" | undefined;
        let hasDecline = false;
        const charN = character?.name || "對方";
        const userN = userIdentity?.name || "你";
        const filteredParts: typeof parts = [];
        const afterPublishEffects: Array<((message: ChatMessage) => void) | undefined> = [];
        const pushFilteredPart = (part: (typeof parts)[number], afterPublish?: (message: ChatMessage) => void) => {
            filteredParts.push(part);
            afterPublishEffects.push(afterPublish);
        };
        for (const p of parts) {
            throwIfGenerationStopped(options);
            if (p.mediaType === "voice_call") { triggerCall = "voice"; continue; }
            if (p.mediaType === "video_call") { triggerCall = "video"; continue; }
            if (p.mediaType === "meeting_invite") {
                // 僅允許私聊角色發起；把角色快照寫進卡片，避免角色改名後舊邀請失去歸屬。
                if (session.isGroup) continue;
                pushFilteredPart({
                    ...p,
                    content: p.content || `${charN}發出了線下見面邀請`,
                    mediaData: {
                        ...p.mediaData,
                        meetingInviteStatus: "pending",
                        meetingInviteCharacterId: session.contactId,
                        meetingInviteCharacterName: charN,
                    },
                });
                continue;
            }
            if (p.mediaType === "accept_red_packet" || p.mediaType === "decline_red_packet"
                || p.mediaType === "accept_transfer" || p.mediaType === "decline_transfer"
                || p.mediaType === "accept_payment_request" || p.mediaType === "decline_payment_request") {
                if (p.mediaType === "decline_red_packet" || p.mediaType === "decline_transfer" || p.mediaType === "decline_payment_request") {
                    hasDecline = true;
                }
                throwIfGenerationStopped(options);
                handleAIMediaAction(p.mediaType, charN, userN);
                continue;
            }
            // Music: convert to plain text [音樂:xxx] (stays in history for AI), auto-play
            if (p.mediaType === "music") {
                const mTitle = p.mediaData?.musicTitle || p.mediaData?.label;
                if (mTitle) {
                    pushFilteredPart(
                        { content: `[音樂:${mTitle}]` },
                        () => autoPlayMusic(mTitle, charN, p.mediaData?.musicArtist || undefined),
                    );
                    continue;
                }
            }
            // Poke: keep mediaType so UI renders it as a system notice, while preserving response order.
            if (p.mediaType === "poke") {
                const pokeSender = (p.mediaData?.pokeSender === "我" ? charN : p.mediaData?.pokeSender) || charN;
                const pokeTarget = p.mediaData?.pokeTarget || userN;
                pushFilteredPart({
                    content: `${pokeSender} 拍了拍 ${pokeTarget}`,
                    mediaType: "poke",
                    mediaData: { pokeSender, pokeTarget },
                });
                continue;
            }
            pushFilteredPart(p);
        }

        if (filteredParts.length === 0) {
            // Silence: only status panel / inner monologue / reasoning, no visible chat text
            if (statusPanel || innerMonologue || options?.reasoningText) {
                throwIfGenerationStopped(options);
                const aiMsg = pushChatMessage({
                    sessionId: session.id,
                    role: "assistant",
                    content: "",
                    responseBatchId,
                    rawResponseText,
                    statusPanel,
                    statusRegionMode: customStatusActive && statusPanel ? "custom" as const : undefined,
                    innerMonologue,
                    reasoningText: options?.reasoningText,
                    stateValues: stateValues.length > 0 ? stateValues : undefined,
                    freshStateValues,
                });
                setMessages(prev => [...prev, aiMsg]);
            }
            return { hasVisible: false, stateValues, triggerCall, hasDecline };
        }

        // Build rich-media drafts first, then publish them in the same order as the UI display.
        const messageDrafts: Array<{ draft: AssistantMessageDraft; afterPublish?: (message: ChatMessage) => Promise<unknown> | void }> = [];
        const imageReplacementTasks: Promise<unknown>[] = [];
        // 面板掛到第一條能顯示它的訊息上；全是拍一拍等系統樣式時補空訊息馱面板
        let metaIdx = filteredParts.findIndex(canCarryFoldedPanel);
        if (metaIdx === -1 && (statusPanel || innerMonologue || stateValues.length > 0)) {
            pushFilteredPart({ content: "" });
            metaIdx = filteredParts.length - 1;
        }
        // #49: 語音條口語重生成——解析後立即並行啟動（不擋文字氣泡出版），
        // 出版到該條語音時再等它完成、把 label 換成說話心態的版本。
        // 只對 1:1 私聊生效；群聊走另一條生成路，不在此處理。
        const voiceRegenTasks = new Map<number, Promise<string | null>>();
        if (!session.isGroup) {
            for (let pi = 0; pi < filteredParts.length; pi += 1) {
                const part = filteredParts[pi];
                if (part.mediaType === "audio" && part.mediaData?.label?.trim()) {
                    voiceRegenTasks.set(pi, regenerateVoiceMessageLabel(options));
                }
            }
        }
        for (let idx = 0; idx < filteredParts.length; idx += 1) {
            throwIfGenerationStopped(options);
            const part = filteredParts[idx];
            const mediaType = part.mediaType;
            const draft = buildAssistantMessageDraft(part, {
                sessionId: session.id,
                role: "assistant",
                content: part.content,
                mediaType,
                mediaData: part.mediaData,
                responseBatchId,
                rawResponseText,
                statusPanel: idx === metaIdx && statusPanel ? statusPanel : undefined,
                statusRegionMode: customStatusActive && idx === metaIdx && statusPanel ? "custom" as const : undefined,
                innerMonologue: idx === metaIdx && innerMonologue ? innerMonologue : undefined,
                reasoningText: idx === metaIdx ? options?.reasoningText : undefined,
                stateValues: idx === metaIdx && stateValues.length > 0 ? stateValues : undefined,
                freshStateValues: idx === metaIdx ? freshStateValues : undefined,
                meta: idx === filteredParts.length - 1 ? options?.usageMeta : undefined,
            }, options);
            throwIfGenerationStopped(options);
            messageDrafts.push({
                draft,
                afterPublish: isPendingChatGeneratedImageMessage(draft)
                    ? (message) => scheduleGeneratedImageReplacement(message, session.contactId, options)
                    : afterPublishEffects[idx],
            });
        }

        const mediaLabels: Record<string, string> = {
            red_packet: "發了一個紅包",
            transfer: "發了一筆轉帳",
            payment_request: "發起了代付請求",
            sticker: "發了一個表情",
            image: "發了一張照片",
            location: "分享了位置",
            audio: "發了一則語音",
            music_share: "分享了音樂",
            xiaohongshu_note_share: "分享了一則小紅書貼文",
            app_card: "分享了一張應用卡片",
            quote: "引用回覆",
        };
        const getNoticeBody = (m: ChatMessage): string => {
            const text = m.content.trim();
            if (text) return text;
            if (!m.mediaType) return "";
            if (m.mediaType === "sticker") return `發了一個表情 ${m.mediaData?.label || ""}`.trim();
            if (m.mediaType === "image") return m.mediaData?.label ? `發了一張照片: ${m.mediaData.label}` : "發了一張照片";
            if (m.mediaType === "media_file" && m.mediaData?.fileType === "image") {
                return m.mediaData?.label ? `發了一張照片: ${m.mediaData.label}` : "發了一張照片";
            }
            if (m.mediaType === "location") return `分享了位置: ${m.mediaData?.label || ""}`.trim();
            if (m.mediaType === "audio") return `發了一則語音: ${m.mediaData?.label || ""}`.trim();
            if (m.mediaType === "music_share") return `分享了音樂: ${m.mediaData?.musicTitle || ""}`.trim();
            if (m.mediaType === "xiaohongshu_note_share") return `分享了一則小紅書貼文: ${m.mediaData?.xiaohongshuTitle || ""}`.trim();
            if (m.mediaType === "app_card") return `分享了${m.mediaData?.appName || "APP"}卡片: ${m.mediaData?.appCardTitle || m.mediaData?.appCardSummary || ""}`.trim();
            if (m.mediaType === "quote") return `引用回覆: ${m.mediaData?.quotePreview || ""}`.trim();
            if (m.mediaType === "payment_request") return `發起了代付請求: ${m.mediaData?.paymentRequestAmountLabel || m.mediaData?.amount || ""}`.trim();
            return mediaLabels[m.mediaType] || "";
        };
        const dispatchVisibleNotice = (m: ChatMessage): void => {
            const body = getNoticeBody(m);
            if (!body) return;
            dispatchChatMessageNotice({
                sessionId: session.id,
                senderName: charN,
                avatar: character?.avatar || null,
                body: body.slice(0, 80),
            });
        };

        const publishVisibleMessage = (entry: { draft: AssistantMessageDraft; afterPublish?: (message: ChatMessage) => void }): ChatMessage => {
            throwIfGenerationStopped(options);
            const msg = pushChatMessage(entry.draft);
            setMessages(prev => [...prev, msg]);
            dispatchVisibleNotice(msg);
            const body = getNoticeBody(msg);
            if (body) {
                sendBrowserNotification(charN, { body: body.slice(0, 60), icon: character?.avatar || undefined });
            }
            const afterPublishResult = entry.afterPublish?.(msg);
            if (afterPublishResult) imageReplacementTasks.push(Promise.resolve(afterPublishResult));
            return msg;
        };

        // #49: 語音條出版前，先等它的口語重生成完成，把 label 換成「說話」
        // 心態下生成的版本再落庫；重生成失敗／超時時沿用原本文字（已回落）。
        // 文字氣泡不受影響，仍按原節奏出版。
        const publishVoiceRegenerated = async (
            entry: { draft: AssistantMessageDraft; afterPublish?: (message: ChatMessage) => void },
            index: number,
        ): Promise<void> => {
            const task = voiceRegenTasks.get(index);
            if (task && entry.draft.mediaType === "audio") {
                throwIfGenerationStopped(options);
                const spoken = await task;
                if (spoken) {
                    entry.draft = {
                        ...entry.draft,
                        mediaData: { ...entry.draft.mediaData, label: spoken },
                    };
                }
            }
            publishVisibleMessage(entry);
        };

        // Display messages one by one with staggered delays; update preview and notice with the same rhythm.
        // 流式預覽已經按段展示過一遍時（instantReveal）直接全部放出，避免二次「重播」。
        if (messageDrafts.length <= 1 || options?.instantReveal) {
            for (let i = 0; i < messageDrafts.length; i++) {
                await publishVoiceRegenerated(messageDrafts[i], i);
            }
        } else {
            await publishVoiceRegenerated(messageDrafts[0], 0);
            for (let i = 1; i < messageDrafts.length; i++) {
                await revealDelay(800, options?.signal);
                throwIfGenerationStopped(options);
                await publishVoiceRegenerated(messageDrafts[i], i);
            }
        }
        if (imageReplacementTasks.length > 0) {
            await Promise.allSettled(imageReplacementTasks);
            throwIfGenerationStopped(options);
        }
        return { hasVisible: true, stateValues, triggerCall, hasDecline };
    };

    /** 收到的回覆拆不開、存到一半出錯時，整段原文照存一則，不讓已經扣次數的內容不見。 */
    const saveReplyKeepingRaw = async (
        text: string,
        options: NonNullable<Parameters<typeof splitAndSaveAIMessages>[1]>,
    ): ReturnType<typeof splitAndSaveAIMessages> => {
        const responseBatchId = options.responseBatchId || createResponseBatchId();
        try {
            return await splitAndSaveAIMessages(text, { ...options, responseBatchId });
        } catch (error) {
            if (isAbortLikeError(error) || options.isActive?.() === false) throw error;
            console.error("[ChatRoom] 回覆拆分失敗，改存原文:", error);
            if (!loadChatMessages(session.id).some(item => item.responseBatchId === responseBatchId)) {
                const msg = pushChatMessage({ sessionId: session.id, role: "assistant", content: text.trim(), responseBatchId, rawResponseText: text });
                setMessages(prev => [...prev, msg]);
            }
            return { hasVisible: true, stateValues: [] };
        }
    };

    // Helper: handle AI-triggered call from splitAndSaveAIMessages result
    const handleCallTrigger = (triggerCall?: "voice" | "video") => {
        if (!triggerCall) return;
        setCallInitiator("character");
        if (triggerCall === "voice") setShowVoiceCall(true);
        else setShowVideoCall(true);
    };

    const persistHiddenToolResult = (content?: string, toolExecutionId?: string) => {
        if (!content) return;
        pushChatMessage({
            sessionId: session.id,
            role: "tool",
            content,
            mediaType: "tool_result",
            toolExecutionId,
        });
    };

    const persistHiddenAssistantToolCall = (content?: string, options?: {
        responseBatchId?: string;
        responseRoundId?: string;
        senderCharacterId?: string;
        senderName?: string;
    }) => {
        if (!content) return;
        pushChatMessage({
            sessionId: session.id,
            role: "assistant",
            content,
            mediaType: "tool_call",
            responseBatchId: options?.responseBatchId,
            responseRoundId: options?.responseRoundId,
            senderCharacterId: options?.senderCharacterId,
            senderName: options?.senderName,
        });
    };

    const persistToolNotice = (content?: string) => {
        if (!content) return;
        const msg = pushChatMessage({
            sessionId: session.id,
            role: "system",
            content,
            mediaType: "tool_notice",
        });
        setMessages(prev => [...prev, msg]);
    };

    const appendTransientMessage = (
        role: ChatMessage["role"],
        content: string,
        mediaType?: ChatMessage["mediaType"],
        mediaData?: ChatMessage["mediaData"],
    ) => {
        const transientMsg: ChatMessage = {
            id: `${TRANSIENT_MESSAGE_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            sessionId: session.id,
            role,
            content,
            status: "sent",
            createdAt: new Date().toISOString(),
            ...(mediaType ? { mediaType } : {}),
            ...(mediaData ? { mediaData } : {}),
        };
        setTransientMessages(prev => [...prev, transientMsg]);
    };

    const updateTransientMessage = (msgId: string, updater: (msg: ChatMessage) => ChatMessage) => {
        setTransientMessages(prev => prev.map(msg => msg.id === msgId ? updater(msg) : msg));
    };

    const removeTransientMessage = (msgId: string) => {
        setTransientMessages(prev => prev.filter(msg => msg.id !== msgId));
    };

    const handleToolExecution = (results: ToolResult[], guard?: GenerationRunGuard, toolExecutionId?: string) => {
        throwIfGenerationStopped(guard);
        const pending = results.find(result => result.pendingApproval && result.pendingRequest);
        if (pending?.pendingRequest) {
            throwIfGenerationStopped(guard);
            appendTransientMessage("system", pending.pendingRequest.content, "memory_write_request", {
                memoryContent: pending.pendingRequest.content,
                memoryReason: pending.pendingRequest.reason,
                memoryImportance: pending.pendingRequest.importance,
                memoryRequestStatus: "pending",
            });
        }
        for (const result of results) {
            for (const att of result.mediaAttachments || []) {
                throwIfGenerationStopped(guard);
                const msg = pushChatMessage({
                    sessionId: session.id,
                    role: "assistant",
                    content: att.title || "",
                    mediaType: "media_file",
                    mediaUrl: att.url,
                    mediaData: { fileType: att.type, fileName: att.title },
                    toolExecutionId,
                    ...(session.isGroup ? {
                        senderCharacterId: result.actorCharacterId,
                        senderName: result.actorName,
                    } : {}),
                });
                setMessages(prev => [...prev, msg]);
            }
        }
    };

    const handleApproveMemoryWrite = async (msg: ChatMessage) => {
        if (msg.mediaType !== "memory_write_request") return;
        persistHiddenToolResult("確認寫入記憶");
        const request: MemoryWriteRequest = {
            capabilityId: "memory_write",
            sessionId: session.id,
            characterId: session.contactId,
            content: msg.mediaData?.memoryContent || msg.content,
            importance: msg.mediaData?.memoryImportance ?? 0.8,
            ...(msg.mediaData?.memoryReason ? { reason: msg.mediaData.memoryReason } : {}),
        };

        const result = await approveMemoryWriteRequest(request);
        if (result.success) {
            updateTransientMessage(msg.id, current => ({
                ...current,
                mediaData: {
                    ...current.mediaData,
                    memoryRequestStatus: "approved",
                },
            }));
        }

        persistToolNotice(result.userNotice || (result.success ? "已寫入長期記憶" : (result.error || "記憶寫入失敗")));
    };

    const handleIgnoreMemoryWrite = (msg: ChatMessage) => {
        if (msg.mediaType !== "memory_write_request") return;
        persistHiddenToolResult("忽略寫入記憶");
        updateTransientMessage(msg.id, current => ({
            ...current,
            mediaData: {
                ...current.mediaData,
                memoryRequestStatus: "ignored",
            },
        }));
        persistToolNotice("已忽略本次記憶寫入");
    };

    // Helper: transform stored system message to UI display text
    // Stored (prompt): [XX向YY發起了語音通話] / [我向XX發起了語音通話]
    // UI: XX向群聊發起了視訊通話 / 你向XX發起了語音通話 / XX向你發起了語音通話
    const formatSysMsgForUI = (content: string, msg?: ChatMessage): string => {
        let text = content;
        const charN = character?.name || "對方";
        const userN = userIdentity?.name;
        // Call initiation: [我向XX發起了語音/視訊通話]
        text = text.replace(/\[我向(.+?)發起了((?:群?(?:語音|影片)通話))\]/, (_, target, callType) => {
            // 單聊：target=使用者名稱 → 角色發起；target=角色名 → 使用者發起
            // 群聊：target=群聊，用 role 判斷
            if (userN && target === userN) return `${charN}向你發起了${callType}`;
            if (target === "群聊" && msg?.role === "assistant") {
                const sender = msg.senderName || charN;
                return `${sender}向群聊發起了${callType}`;
            }
            return `你向${target}發起了${callType}`;
        });
        // Follow-up AI initiated: [我發起了語音/視訊通話]
        text = text.replace(/\[我發起了((?:語音|影片)通話)\]/, `${charN}發起了$1`);
        // Hangup: [我結束通話了XX通話] (duration now in mediaData, not content)
        text = text.replace(/\[我結束通話了(.+?通話)\](?:\(時長\s*(.+?)\))?/, (_, callType, dur) =>
            dur ? `你結束通話了${callType}，時長 ${dur}` : `你結束通話了${callType}`
        );
        // Reject: [我拒絕了XX通話]
        text = text.replace(/\[我拒絕了(.+?通話)\]/, `你拒絕了$1`);
        // Cancel: [我取消了XX通話]
        text = text.replace(/\[我取消了(.+?通話)\]/, `你取消了$1`);
        // General user name → "你"
        if (userN) text = text.replace(new RegExp(userN, "g"), "你");
        // Friend add normalization
        text = text.replace(/^.+(?=已添加了)/, "你");
        text = text.replace(/^.+向(.+)發起了好友申請\n.+通過了好友申請$/, "你已添加了$1，現在可以開始聊天了。");
        text = text.replace(/，備註：[\s\S]*$/, "");
        return text;
    };

    // QQ 式頭銜徽標：群主/管理員，按當前群身份即時計算（被踢/卸任後舊訊息不再顯示）
    const renderGroupRoleBadge = (senderCharacterId?: string) => {
        if (!session.isGroup || !senderCharacterId) return null;
        if (!(session.participantIds || []).includes(senderCharacterId)) return null;
        const role = getGroupRole(session, senderCharacterId);
        if (role === "owner") return <span className="chat-role-badge chat-role-badge-owner">群主</span>;
        if (role === "admin") return <span className="chat-role-badge chat-role-badge-admin">管理員</span>;
        return null;
    };

    const runManagedGeneration = async ({
        history,
        errorPrefix = "傳送失敗",
        onDecline,
    }: ManagedGenerationOptions) => {
        // 這個聊天室正在回（前景，或背景的追問、定時訊息）：不重複送
        if (activeGenerationRuns.has(session.id) || isBackgroundReplyGenerating(session.id)) return;
        if (isGeneratingRef.current) {
            // 上一輪被外部取消/頂替後收尾提前返回過，標記已是陳舊狀態：復位後繼續本次請求
            isGeneratingRef.current = false;
            setIsGenerating(false);
            clearGenerationLock(session.id);
        }

        const generationRun = createGenerationRun(session.id);
        const generationRunId = generationRun.runId;
        const isCurrentGeneration = () => isGenerationRunActive(session.id, generationRunId);
        const generationGuard: GenerationRunGuard = { signal: generationRun.controller.signal, isActive: isCurrentGeneration };
        let shouldRunDeclineReply = false;
        const journal = beginGenerationJournal("chat", session.id);
        let releaseTab: (() => void) | null = null;

        isGeneratingRef.current = true;
        setIsGenerating(true);
        setGenerationLock(session.id);

        try {
            releaseTab = await claimAcrossTabs(`chat:${session.id}`);
            if (!releaseTab) throw new GenerationBusyError(GENERATION_OTHER_TAB_MESSAGE);
            if (!isCurrentGeneration()) return;
            if (session.isGroup) {
                let roundReasoning: string | undefined;
                const results = await generateGroupChatCompletion(
                    session,
                    history,
                    {
                        onReasoning: (t) => { roundReasoning = t; },
                        onInterrupted: () => {
                            if (!isCurrentGeneration()) return;
                            journal.markPartial();
                            persistToolNotice(PARTIAL_REPLY_NOTICE);
                        },
                        onStreamDelta: (delta) => {
                            if (!isCurrentGeneration()) return;
                            journal.append(delta);
                            streamAccumRef.current += delta;
                            // 群聊全文解析較重：合併到 rAF 下一幀執行，避免一幀多段增量重複解析
                            if (streamParseFrameRef.current) return;
                            streamParseFrameRef.current = window.requestAnimationFrame(() => {
                                streamParseFrameRef.current = 0;
                                if (!isCurrentGeneration()) return;
                                const nameToId = new Map(groupCharacters.map(item => [item.name, item.id]));
                                const rawParts = parseGroupChatResponse(streamAccumRef.current, nameToId);
                                const parts = rawParts
                                    .filter(item => item.responseText.trim())
                                    .map(item => ({
                                        characterId: item.characterId,
                                        characterName: item.characterName,
                                        texts: splitStreamPreviewSegments(cleanStreamText(item.responseText, { stripXmlTags: streamPreviewTagConfig.online, stripLiterals: streamPreviewTagConfig.stripTexts })),
                                    }));
                                setStreamPreview({ parts });
                            });
                        },
                        onTextPart: () => {
                            if (streamParseFrameRef.current) {
                                cancelAnimationFrame(streamParseFrameRef.current);
                                streamParseFrameRef.current = 0;
                            }
                            streamAccumRef.current = "";
                            setStreamPreview(null);
                        },
                    },
                    {
                        signal: generationRun.controller.signal,
                        appTags: theaterMode ? ["group_chat"] : undefined,
                    },
                );
                if (!isCurrentGeneration()) return;
                if (results.length === 0) persistToolNotice(EMPTY_GROUP_REPLY_NOTICE);
                else journal.received(buildEditableGroupRoundText(results));
                await processGroupParts(results, setMessages, generationGuard, roundReasoning, { instantReveal: isSessionStreamingEnabled(session, true) });
            } else {
                let capturedReasoning: string | undefined;
                const cr = await generateChatCompletion(
                    session,
                    history,
                    {
                        appTags: theaterMode ? ["chat"] : ["chat", "text"],
                        signal: generationRun.controller.signal,
                    },
                    {
                        onReasoning: (t) => { capturedReasoning = t; },
                        onInterrupted: () => {
                            if (!isCurrentGeneration()) return;
                            journal.markPartial();
                            persistToolNotice(PARTIAL_REPLY_NOTICE);
                        },
                        onStreamDelta: (delta) => {
                            if (!isCurrentGeneration()) return;
                            journal.append(delta);
                            streamAccumRef.current += delta;
                            // 預覽更新合併到 rAF 下一幀：每幀最多一次全文淨化+setState，避免高頻增量卡頓
                            if (streamParseFrameRef.current) return;
                            streamParseFrameRef.current = window.requestAnimationFrame(() => {
                                streamParseFrameRef.current = 0;
                                if (!isCurrentGeneration()) return;
                                setStreamPreview({ texts: splitStreamPreviewSegments(cleanStreamText(streamAccumRef.current, { stripXmlTags: streamPreviewTagConfig.online, stripLiterals: streamPreviewTagConfig.stripTexts })) });
                            });
                        },
                        onTextPart: () => {
                            if (streamParseFrameRef.current) {
                                cancelAnimationFrame(streamParseFrameRef.current);
                                streamParseFrameRef.current = 0;
                            }
                            streamAccumRef.current = "";
                            setStreamPreview(null);
                        },
                    },
                );
                if (!isCurrentGeneration()) return;
                journal.received(flattenCompletionResult(cr));
                const result = await saveReplyKeepingRaw(flattenCompletionResult(cr), { ...generationGuard, reasoningText: capturedReasoning, instantReveal: isSessionStreamingEnabled(session, true) });
                if (!isCurrentGeneration()) return;
                scheduleFollowUp(session.id, 0, result.stateValues);
                handleCallTrigger(result.triggerCall);
                shouldRunDeclineReply = Boolean(result.hasDecline);
            }
        } catch (error: any) {
            if (error instanceof GenerationBusyError) { showChatToast(error.message, 5000); return; }
            if (!isCurrentGeneration() || isAbortLikeError(error)) return;
            const errorMsg = pushChatMessage({
                sessionId: session.id,
                role: "system",
                content: `⚠️ ${errorPrefix}：${explainRequestFailure(error)}`,
            });
            setMessages(prev => [...prev, errorMsg]);
        } finally {
            journal.end();
            releaseTab?.();
            if (finishGenerationRun(session.id, generationRunId)) {
                isGeneratingRef.current = false;
                setIsGenerating(false);
                clearGenerationLock(session.id);
                if (!mountedRef.current) {
                    window.dispatchEvent(new CustomEvent(CHAT_BG_COMPLETE, { detail: { sessionId: session.id } }));
                }
            } else if (!activeGenerationRuns.has(session.id)) {
                // 本輪被外部取消且沒有新一輪接手：仍需復位，否則「生成中」標記永久卡死，
                // 後續聯動/追問的回覆請求會被靜默吞掉
                isGeneratingRef.current = false;
                setIsGenerating(false);
                clearGenerationLock(session.id);
            }
        }

        if (shouldRunDeclineReply && onDecline) await onDecline();
    };

    // Helper: trigger one AI reply based on current chat history (for events like call connect/hangup, decline)
    const triggerReply = async () => {
        const latestMessages = loadChatMessages(session.id);
        applyStoredMessageWindow(latestMessages);
        await runManagedGeneration({ history: latestMessages });
    };

    // ── Rich media send helpers ──
    const getMoneyMediaAmount = (mediaData: ChatMessage["mediaData"]): number => {
        const amount = Number(mediaData?.amount ?? 0);
        return Number.isFinite(amount) ? Math.max(0, Math.round(amount * 100) / 100) : 0;
    };

    const debitOutgoingMoneyMessage = (
        mediaType: ChatMessage["mediaType"],
        mediaData: ChatMessage["mediaData"],
    ): { ok: boolean; mediaData?: ChatMessage["mediaData"] } => {
        if (mediaType !== "red_packet" && mediaType !== "transfer") return { ok: true, mediaData };
        const amount = getMoneyMediaAmount(mediaData);
        if (amount <= 0) {
            showChatToast("金額無效");
            return { ok: false };
        }
        const isRedPacket = mediaType === "red_packet";
        const result = payWithWalletBalance({
            amount,
            title: isRedPacket ? "發紅包" : "發轉賬",
            detail: `${session.isGroup ? session.groupName || "群聊" : character?.name || "聊天"}：${isRedPacket ? "發紅包" : "發轉賬"} ${amount.toFixed(2)} 元`,
            category: isRedPacket ? "紅包" : "轉賬",
        });
        if (!result.ok || !result.transaction) {
            showChatToast(result.error ?? "餘額不足");
            return { ok: false };
        }
        return {
            ok: true,
            mediaData: {
                ...mediaData,
                walletTransactionId: result.transaction.id,
            },
        };
    };

    const refundOutgoingMoneyMessage = (msg: ChatMessage, reason: "紅包退回" | "轉賬退回"): ChatMessage["mediaData"] => {
        const data = msg.mediaData;
        if (!data?.walletTransactionId || data.walletRefundTransactionId) return data;
        const amount = getMoneyMediaAmount(data);
        if (amount <= 0) return data;
        const result = creditWalletBalance(amount, reason, `${reason}：${data.label || msg.content || "聊天款項"}`, "聊天退款");
        if (!result.ok || !result.transaction) return data;
        return {
            ...data,
            walletRefundTransactionId: result.transaction.id,
        };
    };

    const creditIncomingMoneyMessage = (msg: ChatMessage, actionType: string): ChatMessage => {
        if (actionType !== "accept_red_packet" && actionType !== "accept_transfer") return msg;
        const data = msg.mediaData;
        if (data?.walletDepositTransactionId) return msg;
        const userName = userIdentity?.name || "你";
        const amount = actionType === "accept_red_packet"
            ? Number(data?.claimedAmounts?.[userName] ?? data?.amount ?? 0)
            : Number(data?.amount ?? 0);
        const safeAmount = Number.isFinite(amount) ? Math.max(0, Math.round(amount * 100) / 100) : 0;
        if (safeAmount <= 0) return msg;
        const result = creditWalletBalance(
            safeAmount,
            actionType === "accept_red_packet" ? "領取紅包" : "收款",
            `${actionType === "accept_red_packet" ? "領取紅包" : "收款"}：${data?.label || msg.content || "聊天款項"}`,
            actionType === "accept_red_packet" ? "紅包" : "轉賬",
        );
        if (!result.ok || !result.transaction) return msg;
        const updatedData = {
            ...data,
            walletDepositTransactionId: result.transaction.id,
        };
        updateMessageMediaData(msg.id, updatedData);
        // 妳收下他給的：從他的錢包扣（他的錢包有開才記）
        if (!session.isGroup) recordCharMoney(session.contactId, -safeAmount, actionType === "accept_red_packet" ? "給妳的紅包" : "轉帳給妳");
        return { ...msg, mediaData: updatedData };
    };

    const sendRichMessage = (mediaType: ChatMessage["mediaType"], mediaData: ChatMessage["mediaData"], content: string = "", mediaUrl?: string): boolean => {
        if (!ensureGroupSpeakPermission()) return false;
        if (isGenerating) {
            showChatToast("請先等待對方回覆");
            return false;
        }
        cancelFollowUp(session.id);

        if (mediaType === "poke") {
            const pokeSender = userIdentity?.name || "你";
            const pokeTarget = mediaData?.pokeTarget || character?.name || "對方";
            const sysMsg = pushChatMessage({
                sessionId: session.id,
                role: "user",
                content: `${pokeSender} 拍了拍 ${pokeTarget}`,
                mediaType: "poke",
                mediaData: { pokeSender, pokeTarget },
            });
            setMessages(prev => [...prev, sysMsg]);
            setPendingGenerate(true);
            return true;
        }

        const walletDebit = debitOutgoingMoneyMessage(mediaType, mediaData);
        if (!walletDebit.ok) return false;

        const newMsg = pushChatMessage({
            sessionId: session.id,
            role: "user",
            content,
            mediaType,
            mediaData: walletDebit.mediaData,
            ...(mediaUrl ? { mediaUrl } : {}),
        });
        setMessages(prev => [...prev, newMsg]);
        setPendingGenerate(true);
        return true;
    };

    const sendSystemInstruction = (content: string): boolean => {
        if (isGenerating) {
            showChatToast("請先等待對方回覆");
            return false;
        }
        const trimmed = content.trim();
        if (!trimmed) return false;

        cancelFollowUp(session.id);
        setQuotingMessage(null);

        const newMsg = pushChatMessage({
            sessionId: session.id,
            role: "system",
            content: trimmed,
            mediaType: "system_instruction",
        });
        setMessages(prev => [...prev, newMsg]);
        setPendingGenerate(true);
        return true;
    };

    const handleOpenCustomPlusAction = useCallback((action: RegisteredCustomAppChatPlusAction) => {
        setShowPlusMenu(false);
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setRichModal(null);
        const app = getInstalledCustomApp(action.appId);
        if (!app) {
            showChatToast("這個自訂 APP 已不存在");
            setCustomPlusActions(loadCustomAppChatPlusActions());
            return;
        }
        const presentation = getCustomChatPlusPresentation(action);
        const launchContext = {
            source: "chat_plus_action",
            sessionId: session.id,
            characterId: session.contactId,
            characterName: character?.name,
            isGroup: Boolean(session.isGroup),
            groupName: session.groupName,
            participantIds: session.participantIds ?? [],
            participants: groupCharacters.map(item => ({ id: item.id, name: item.name })),
            actionId: action.id,
            actionLabel: action.label,
            entry: action.entry,
            directiveId: action.directiveId,
            sceneId: action.sceneId,
            sceneTag: action.sceneTag,
            appTags: action.tags,
            data: action.data,
            presentation,
            panelHeight: action.panelHeight,
            appId: action.appId,
            appName: action.appName,
        };
        if (presentation === "fullscreen") {
            window.dispatchEvent(new CustomEvent("open-app", {
                detail: {
                    appId: toCustomAppIconId(action.appId),
                    launchContext,
                },
            }));
            return;
        }
        setActiveCustomChatPlus({
            app,
            action,
            presentation,
            launchContext,
        });
    }, [character?.name, groupCharacters, session.contactId, session.groupName, session.id, session.isGroup, session.participantIds]);

    const sendShoppingGiftMessage = (gift: ShoppingGiftCandidate, recipient?: Character): boolean => {
        if (session.isGroup && !recipient) {
            showChatToast("請選擇收禮物件");
            return false;
        }
        const sent = sendRichMessage("gift", {
            label: gift.productName,
            giftName: gift.productName,
            shoppingGiftId: gift.id,
            giftOrderId: gift.orderId,
            giftItemId: gift.itemId,
            giftMerchantLabel: gift.merchantLabel,
            giftPriceLabel: gift.priceLabel,
            giftPreviewIcon: gift.previewIcon,
            giftTone: gift.tone,
            giftDeliveredAt: gift.deliveredAt,
            giftSentAt: new Date().toISOString(),
            senderName: userIdentity?.name || "你",
            ...(recipient ? { recipientId: recipient.id, recipientName: recipient.name } : {}),
        });
        if (sent) showChatToast("禮物已送出");
        return sent;
    };

    const triggerAIResponse = async () => {
        if (!session.isGroup && holdReplyIfNeeded(session.id, session.contactId, loadChatMessages(session.id))) {
            // 作息判定他在睡或在忙：訊息先放著，頂部提示條會說明（有「叫醒他」）。不另外跳 toast：會蓋住提示條，每一則又跳一次
            return;
        }
        // 這個聊天室正在回（前景，或背景的追問、定時訊息）：不重複送
        if (activeGenerationRuns.has(session.id) || isBackgroundReplyGenerating(session.id)) return;
        if (isGeneratingRef.current) {
            // 上一輪被外部取消/頂替後收尾提前返回過，標記已是陳舊狀態：復位後繼續本次請求
            isGeneratingRef.current = false;
            setIsGenerating(false);
            clearGenerationLock(session.id);
        }
        const generationRun = createGenerationRun(session.id);
        const generationRunId = generationRun.runId;
        const isCurrentGeneration = () => isGenerationRunActive(session.id, generationRunId);
        const generationGuard: GenerationRunGuard = { signal: generationRun.controller.signal, isActive: isCurrentGeneration };
        let shouldRunDeclineReply = false;
        const journal = beginGenerationJournal("chat", session.id);
        let releaseTab: (() => void) | null = null;
        isGeneratingRef.current = true;
        setIsGenerating(true);
        setPendingGenerate(false);
        setGenerationLock(session.id);
        streamAccumRef.current = "";
        setStreamPreview(null);
        try {
            releaseTab = await claimAcrossTabs(`chat:${session.id}`);
            if (!releaseTab) throw new GenerationBusyError(GENERATION_OTHER_TAB_MESSAGE);
            if (!isCurrentGeneration()) return;
            const latestMessages = loadChatMessages(session.id);
            if (session.isGroup) {
                const streamedImageReplacementTasks: Promise<unknown>[] = [];
                // 每輪 LLM 呼叫的思維鏈：中間輪掛到該輪首條氣泡，最終輪傳給 processGroupParts
                let pendingGroupReasoning: string | undefined;
                let savedGroupPart = false;
                const results = await generateGroupChatCompletion(session, latestMessages, {
                    onReasoning: (t) => { pendingGroupReasoning = t; },
                    onInterrupted: () => {
                        if (!isCurrentGeneration()) return;
                        journal.markPartial();
                        persistToolNotice(PARTIAL_REPLY_NOTICE);
                    },
                    onStreamDelta: (delta) => {
                        if (!isCurrentGeneration()) return;
                        journal.append(delta);
                        streamAccumRef.current += delta;
                        // 群聊全文解析較重：合併到 rAF 下一幀執行，避免一幀多段增量重複解析
                        if (streamParseFrameRef.current) return;
                        streamParseFrameRef.current = window.requestAnimationFrame(() => {
                            streamParseFrameRef.current = 0;
                            if (!isCurrentGeneration()) return;
                            const nameToId = new Map(groupCharacters.map(item => [item.name, item.id]));
                            const rawParts = parseGroupChatResponse(streamAccumRef.current, nameToId);
                            const parts = rawParts
                                .filter(item => item.responseText.trim())
                                .map(item => ({
                                    characterId: item.characterId,
                                    characterName: item.characterName,
                                    texts: splitStreamPreviewSegments(cleanStreamText(item.responseText, { stripXmlTags: streamPreviewTagConfig.online, stripLiterals: streamPreviewTagConfig.stripTexts })),
                                }));
                            setStreamPreview({ parts });
                        });
                    },
                    onTextPart: async (text, senderInfo, options) => {
                        if (!isCurrentGeneration()) return;
                        // 本輪群聊內容經 onTextPart 落庫後重置，供下一輪（工具輪）重新預覽
                        if (streamParseFrameRef.current) {
                            cancelAnimationFrame(streamParseFrameRef.current);
                            streamParseFrameRef.current = 0;
                        }
                        streamAccumRef.current = "";
                        setStreamPreview(null);
                        savedGroupPart = true;
                        if (!text.trim() || !senderInfo) return;
                        const cleanedEditableText = cleanEditableAssistantText(text);
                        if (!cleanedEditableText) return;
                        const roundReasoning = pendingGroupReasoning;
                        pendingGroupReasoning = undefined;
                        const responseBatchId = options?.responseBatchId || createResponseBatchId();
                        const rawResponseText = options?.rawResponseText ?? text;
                        const responseRoundId = senderInfo.responseRoundId || createResponseRoundId();
                        const editableResponseText = senderInfo.editableResponseText || `[${senderInfo.characterName}]: ${cleanedEditableText}`;
                        const previousState = getLatestCharacterStateValues(senderInfo.characterId);
                        const { parts: rawParts, stateValues, freshStateValues, statusPanel, innerMonologue } = parseAIResponse(text, previousState, { splitLines: true });
                        const parts = stripInvalidStickerParts(rawParts, senderInfo.characterId);
                        let attachedState = false;
                        let savedAnyPart = false;
                        for (const part of parts) {
                            throwIfGenerationStopped(generationGuard);
                            if (!part.content.trim() && !part.mediaType) continue;
                            const draft = buildAssistantMessageDraft(part, {
                                sessionId: session.id,
                                role: "assistant",
                                content: part.content,
                                mediaType: part.mediaType,
                                mediaData: part.mediaData,
                                responseBatchId,
                                rawResponseText,
                                responseRoundId,
                                editableResponseText,
                                statusPanel: !attachedState && statusPanel ? statusPanel : undefined,
                                statusRegionMode: customStatusActive && !attachedState && statusPanel ? "custom" as const : undefined,
                                innerMonologue: !attachedState && innerMonologue ? innerMonologue : undefined,
                                reasoningText: !attachedState ? roundReasoning : undefined,
                                stateValues: !attachedState && stateValues.length > 0 ? stateValues : undefined,
                                freshStateValues: !attachedState ? freshStateValues : undefined,
                                senderCharacterId: senderInfo.characterId,
                                senderName: senderInfo.characterName,
                            }, generationGuard);
                            throwIfGenerationStopped(generationGuard);
                            const msg = pushChatMessage(draft);
                            streamedImageReplacementTasks.push(scheduleGeneratedImageReplacement(msg, senderInfo.characterId, generationGuard));
                            attachedState = true;
                            savedAnyPart = true;
                            setMessages(prev => [...prev, msg]);
                        }
                        if (!savedAnyPart && (statusPanel || innerMonologue || roundReasoning)) {
                            throwIfGenerationStopped(generationGuard);
                            const msg = pushChatMessage({
                                sessionId: session.id,
                                role: "assistant",
                                content: "",
                                mediaType: undefined,
                                responseBatchId,
                                rawResponseText,
                                responseRoundId,
                                editableResponseText,
                                statusPanel,
                                statusRegionMode: customStatusActive && statusPanel ? "custom" as const : undefined,
                                innerMonologue,
                                reasoningText: roundReasoning,
                                stateValues: stateValues.length > 0 ? stateValues : undefined,
                                freshStateValues,
                                senderCharacterId: senderInfo.characterId,
                                senderName: senderInfo.characterName,
                            });
                            setMessages(prev => [...prev, msg]);
                        }
                    },
                    onToolNotice: (notice) => {
                        if (!isCurrentGeneration()) return;
                        persistToolNotice(notice);
                    },
                    onToolResult: (content, options) => {
                        if (!isCurrentGeneration()) return;
                        pushChatMessage({
                            sessionId: session.id,
                            role: "tool",
                            content,
                            mediaType: "tool_result",
                            toolExecutionId: options?.toolExecutionId,
                        });
                    },
                    onToolAssistantTurn: (content, options) => {
                        if (!isCurrentGeneration()) return;
                        persistHiddenAssistantToolCall(content, options);
                    },
                    onToolExecution: (results, _historyContent, options) => {
                        if (!isCurrentGeneration()) return;
                        handleToolExecution(results, generationGuard, options?.toolExecutionId);
                    },
                    onNativeToolAssistantTurn: async ({ content, rawContent, reasoning, openRouterReasoningDetails, toolCalls }) => {
                        if (!isCurrentGeneration()) return;
                        savedGroupPart = true;
                        const nameToId = new Map(groupCharacters.map(item => [item.name, item.id]));
                        const visibleResults = parseGroupChatResponse(content, nameToId)
                            .filter(item => item.responseText.trim());
                        if (visibleResults.length > 0) {
                            await processGroupParts(visibleResults, setMessages, generationGuard, reasoning, { instantReveal: isSessionStreamingEnabled(session, true) });
                        }

                        throwIfGenerationStopped(generationGuard);
                        const firstActorName = typeof toolCalls[0]?.args?.actorName === "string"
                            ? toolCalls[0].args.actorName.trim()
                            : "";
                        const firstActor = groupCharacters.find(item => item.name === firstActorName);
                        pushChatMessage({
                            sessionId: session.id,
                            role: "assistant",
                            content: "",
                            rawResponseText: rawContent,
                            nativeToolCalls: toolCalls,
                            nativeToolReasoning: reasoning,
                            nativeToolOpenRouterReasoningDetails: openRouterReasoningDetails,
                            senderCharacterId: firstActor?.id,
                            senderName: firstActorName || firstActor?.name,
                        });
                        trackNativeToolCalls(session.id, generationRunId, toolCalls.map(call => ({ id: call.id, name: call.name })));
                    },
                    onNativeToolResult: ({ toolCallId, name, content, toolExecutionId }) => {
                        if (!isCurrentGeneration()) return;
                        pushChatMessage({
                            sessionId: session.id,
                            role: "tool",
                            content,
                            mediaType: "tool_result",
                            toolExecutionId,
                            nativeToolResult: { toolCallId, name, content },
                        });
                        resolveNativeToolCall(session.id, generationRunId, toolCallId);
                    },
                }, {
                    signal: generationRun.controller.signal,
                    appTags: theaterMode ? ["group_chat"] : undefined,
                });
                if (!isCurrentGeneration()) return;
                if (streamedImageReplacementTasks.length > 0) {
                    await Promise.allSettled(streamedImageReplacementTasks);
                    throwIfGenerationStopped(generationGuard);
                }
                if (results.length === 0 && !savedGroupPart) persistToolNotice(EMPTY_GROUP_REPLY_NOTICE);
                if (results.length > 0) journal.received(buildEditableGroupRoundText(results));
                await processGroupParts(results, setMessages, generationGuard, pendingGroupReasoning, { instantReveal: isSessionStreamingEnabled(session, true) });
            } else {
                let lastSendResult: Awaited<ReturnType<typeof splitAndSaveAIMessages>> | undefined;
                // 每輪 LLM 呼叫的思維鏈，onReasoning 先於該輪 onTextPart 觸發
                let pendingReasoning: string | undefined;

                const result = await generateChatCompletion(session, latestMessages, {
                    appTags: theaterMode ? ["chat"] : ["chat", "text"],
                    signal: generationRun.controller.signal,
                }, {
                    onReasoning: (t) => { pendingReasoning = t; },
                    onInterrupted: () => {
                        if (!isCurrentGeneration()) return;
                        journal.markPartial();
                        persistToolNotice(PARTIAL_REPLY_NOTICE);
                    },
                    onStreamDelta: (delta) => {
                        if (!isCurrentGeneration()) return;
                        journal.append(delta);
                        streamAccumRef.current += delta;
                        // 預覽更新合併到 rAF 下一幀：每幀最多一次全文淨化+setState，避免高頻增量卡頓
                        if (streamParseFrameRef.current) return;
                        streamParseFrameRef.current = window.requestAnimationFrame(() => {
                            streamParseFrameRef.current = 0;
                            if (!isCurrentGeneration()) return;
                            setStreamPreview({ texts: splitStreamPreviewSegments(cleanStreamText(streamAccumRef.current, { stripXmlTags: streamPreviewTagConfig.online, stripLiterals: streamPreviewTagConfig.stripTexts })) });
                        });
                    },
                    onTextPart: async (text, _senderInfo, options) => {
                        if (!isCurrentGeneration()) return;
                        // 本輪流式已結束且內容經 splitAndSaveAIMessages 落庫：清掉預覽、重置累積，
                        // 供下一輪（工具輪）重新累積預覽
                        if (streamParseFrameRef.current) {
                            cancelAnimationFrame(streamParseFrameRef.current);
                            streamParseFrameRef.current = 0;
                        }
                        streamAccumRef.current = "";
                        setStreamPreview(null);
                        if (text.trim()) {
                            const reasoningText = pendingReasoning;
                            pendingReasoning = undefined;
                            // 只有本體私聊把實際模型／用量記到訊息上；其他角色不留任何痕跡
                            const responseMeta = takeResponseMeta(session.id);
                            const usageMeta = responseMeta && !session.isGroup && isAiSelfCharacter(session.contactId) ? responseMeta : undefined;
                            journal.received(text);
                            lastSendResult = await saveReplyKeepingRaw(text, { ...options, ...generationGuard, reasoningText, usageMeta, instantReveal: isSessionStreamingEnabled(session, true) });
                            if (usageMeta?.model) recordAiSelfActualModel(session.contactId, usageMeta.model);
                        }
                        journal.reset();
                    },
                    onToolNotice: (notice) => {
                        if (!isCurrentGeneration()) return;
                        persistToolNotice(notice);
                    },
                    onToolResult: (content, options) => {
                        if (!isCurrentGeneration()) return;
                        // Persist to history for future LLM context, hidden from UI
                        persistHiddenToolResult(content, options?.toolExecutionId);
                    },
                    onToolAssistantTurn: (content, options) => {
                        if (!isCurrentGeneration()) return;
                        persistHiddenAssistantToolCall(content, options);
                    },
                    onNativeToolAssistantTurn: async ({ content, rawContent, reasoning, openRouterReasoningDetails, toolCalls }) => {
                        if (!isCurrentGeneration()) return;
                        // Publish the visible turn (text + stickers / images / red packets /
                        // etc.) through the same splitter as normal replies, so rich media
                        // isn't dropped and blank-line-separated text becomes separate
                        // bubbles. The native tool-call metadata then rides on a separate
                        // empty carrier message — mirroring the group-chat path above.
                        if (content.trim()) {
                            await splitAndSaveAIMessages(content, { ...generationGuard, reasoningText: reasoning, instantReveal: isSessionStreamingEnabled(session, true) });
                        }
                        if (!isCurrentGeneration()) return;
                        const carrier = pushChatMessage({
                            sessionId: session.id,
                            role: "assistant",
                            content: "",
                            rawResponseText: rawContent,
                            nativeToolCalls: toolCalls,
                            nativeToolReasoning: reasoning,
                            nativeToolOpenRouterReasoningDetails: openRouterReasoningDetails,
                        });
                        setMessages(prev => [...prev, carrier]);
                        trackNativeToolCalls(session.id, generationRunId, toolCalls.map(call => ({ id: call.id, name: call.name })));
                    },
                    onNativeToolResult: ({ toolCallId, name, content, toolExecutionId }) => {
                        if (!isCurrentGeneration()) return;
                        const msg = pushChatMessage({
                            sessionId: session.id,
                            role: "tool",
                            content,
                            mediaType: "tool_result",
                            toolExecutionId,
                            nativeToolResult: { toolCallId, name, content },
                        });
                        setMessages(prev => [...prev, msg]);
                        resolveNativeToolCall(session.id, generationRunId, toolCallId);
                    },
                    onToolExecution: (results, _historyContent, options) => {
                        if (!isCurrentGeneration()) return;
                        handleToolExecution(results, generationGuard, options?.toolExecutionId);
                    },
                });
                if (!isCurrentGeneration()) return;

                if (lastSendResult) {
                    scheduleFollowUp(session.id, 0, lastSendResult.stateValues);
                    const isHidden = !mountedRef.current || !isChatRoomElementVisible(wrapperRef.current);
                    if (isHidden && lastSendResult.triggerCall) {
                        window.dispatchEvent(new CustomEvent("ai-call-trigger", {
                            detail: { sessionId: session.id, type: lastSendResult.triggerCall },
                        }));
                    } else {
                        handleCallTrigger(lastSendResult.triggerCall);
                    }
                    shouldRunDeclineReply = Boolean(lastSendResult.hasDecline);
                }
            }
            // 心情評估（角色自己開才有）：回覆完背景多跑一次，不擋畫面
            if (!session.isGroup && isCurrentGeneration()) {
                void assessMood(session.contactId, session.id);
                void settleCharWalletSchedule(session.contactId);
            }
        } catch (error: any) {
            if (error instanceof GenerationBusyError) { showChatToast(error.message, 5000); return; }
            if (!isCurrentGeneration() || isAbortLikeError(error)) return;
            const errorMsg = pushChatMessage({
                sessionId: session.id,
                role: "system",
                content: `⚠️ ${formatFailureLine(error)}`
            });
            setMessages(prev => [...prev, errorMsg]);
        } finally {
            journal.end();
            releaseTab?.();
            if (finishGenerationRun(session.id, generationRunId)) {
                isGeneratingRef.current = false;
                setIsGenerating(false);
                clearGenerationLock(session.id);
                if (!mountedRef.current) {
                    window.dispatchEvent(new CustomEvent(CHAT_BG_COMPLETE, { detail: { sessionId: session.id } }));
                }
                // 生成期間被丟棄的回覆請求（拉黑/解除拉黑等系統事件）優先補跑一輪，
                // 保證角色不會對生成期間發生的事件渾然不知；這類請求不滿足下面
                // 「最後一條是使用者訊息」的 pendingGenerate 兜底條件，必須單獨處理
                if (pendingReplyRequestRef.current) {
                    pendingReplyRequestRef.current = false;
                    void triggerAIResponse();
                } else {
                    // If user sent more messages while AI was generating, show the generate button again
                    const latestMsgs = loadChatMessages(session.id);
                    const last = latestMsgs[latestMsgs.length - 1];
                    if (last && last.role === "user") {
                        setPendingGenerate(true);
                    }
                }
            } else if (!activeGenerationRuns.has(session.id)) {
                // 本輪被外部取消且沒有新一輪接手：仍需復位，否則「生成中」標記永久卡死，
                // 後續聯動/追問的回覆請求會被靜默吞掉
                isGeneratingRef.current = false;
                setIsGenerating(false);
                clearGenerationLock(session.id);
            }
        }
        if (shouldRunDeclineReply) await triggerReply();
    };

    // 頂部狀態（在線／忙碌／勿擾／睡覺）與延後回覆時不顯示已讀
    const headerPresence = usePresence(session.contactId, !session.isGroup && !offlineMode, isGenerating);
    const replyHold = useReplyHold(session.id);

    // 收起鍵盤（或關掉表情/加號面板）並安靜 N 秒後自動觸發回覆，
    // 等價於替使用者點一次「觸發回覆」。判定全在 hook 內部，配置關掉後與手動模式一致。
    useKeyboardDismissAutoSend(wrapperRef, {
        active: !offlineMode && !isMultiSelectMode,
        pending: pendingGenerate,
        generating: isGenerating,
        panelOpen: showEmojiPanel || showStickerPanel || showPlusMenu,
        sessionId: session.id,
        onTrigger: () => { void triggerAIResponse(); },
    });

    useEffect(() => {
        const handleCustomAppReplyRequest = (event: Event) => {
            const detail = (event as CustomEvent<{
                sessionId?: string;
                characterId?: string;
                handled?: boolean;
                busy?: boolean;
            }>).detail;
            const requestSessionId = typeof detail?.sessionId === "string" ? detail.sessionId : "";
            const requestCharacterId = typeof detail?.characterId === "string" ? detail.characterId : "";
            const matches = requestSessionId
                ? requestSessionId === session.id
                : Boolean(requestCharacterId && !session.isGroup && requestCharacterId === session.contactId);
            if (!matches) return;

            if (detail) detail.handled = true;
            syncMessagesFromStorage();
            // 真在生成中：如實告知呼叫方（避免記成「已生成回應」）。
            // 注意：pendingGenerate 兜底只在「最後一條是使用者訊息」時才會補觸發（見 finally 塊），
            // 拉黑/解除拉黑等系統事件觸發的回覆請求最後一條是 role:"system"，走不到那條兜底——
            // 若這裡直接丟棄，角色就會對生成期間發生的拉黑事件渾然不知（舊回覆照常送達，
            // 且不會再補一輪「知情反應」）。用 pendingReplyRequestRef 記一筆，本輪結束後強制補跑。
            if (activeGenerationRuns.has(session.id) || isBackgroundReplyGenerating(session.id)) {
                if (detail) detail.busy = true;
                pendingReplyRequestRef.current = true;
                return;
            }
            void triggerAIResponse();
        };

        window.addEventListener(CHAT_REQUEST_REPLY_EVENT, handleCustomAppReplyRequest);
        return () => window.removeEventListener(CHAT_REQUEST_REPLY_EVENT, handleCustomAppReplyRequest);
    }, [session.contactId, session.id, session.isGroup, syncMessagesFromStorage, triggerAIResponse]);

    // 圍觀群/被禁言時使用者不能發言
    const ensureGroupSpeakPermission = (): boolean => {
        if (!session.isGroup) return true;
        if (session.isSpectator) {
            showChatToast("圍觀群不能發言，只能點生成");
            return false;
        }
        const muteMs = getGroupMuteRemainingMs(session, GROUP_SELF_KEY);
        if (muteMs > 0) {
            showChatToast(`你已被禁言，剩餘${formatMuteRemainingLabel(muteMs)}`);
            return false;
        }
        return true;
    };

    const handleSendText = (text: string, options?: { autoReply?: boolean }): boolean => {
        if (!ensureGroupSpeakPermission()) return false;
        if (isGenerating) {
            showChatToast("請先等待對方回覆");
            return false;
        }
        const trimmed = text.trim();
        if (!trimmed) return false;

        // Cancel any pending follow-up for this session
        cancelFollowUp(session.id);

        // If quoting a message, send as quote type
        const isQuoting = !!quotingMessage;
        const quoteData = quotingMessage ? {
            quoteMessageId: quotingMessage.id,
            quotePreview: quotingMessage.content.slice(0, 50),
            quoteRole: quotingMessage.role,
        } : undefined;
        setQuotingMessage(null);

        const commitSendText = (currentText: string) => {
            // 擲骰子：整條訊息就是骰子圖示時，發骰子氣泡（內容僅圖示），
            // 點數由系統旁白公佈——避免結果掛在 user 訊息上被角色模仿格式
            const diceOnly = !isQuoting && isDiceOnlyMessage(currentText);
            const diceFace = diceOnly ? rollChatDiceFace() : 0;

            const newMsg = pushChatMessage({
                sessionId: session.id,
                role: "user",
                content: currentText,
                mediaType: diceOnly ? "dice" : isQuoting ? "quote" : undefined,
                mediaData: diceOnly ? { diceFace } : isQuoting ? quoteData : undefined,
            });

            setMessages(prev => [...prev, newMsg]);
            if (diceOnly) {
                const diceAside = pushChatMessage({
                    sessionId: session.id,
                    role: "system",
                    content: formatChatDiceResultMessage(diceFace),
                });
                setMessages(prev => [...prev, diceAside]);
            }
            setPendingGenerate(true);
            // 按回復鍵傳送：訊息落庫後立即觸發模型回覆（無論外掛是否非同步改寫，
            // 都在訊息真正寫入後觸發，避免回覆基於舊上下文）
            // autoReply 都來自使用者親手按的按鈕：算硬要他回，不受作息延後
            if (options?.autoReply) { if (!session.isGroup) bypassReplyHoldOnce(session.id); void triggerAIResponse(); }
        };

        // 聊天外掛織入點 user.beforeSend：無外掛時走原同步路徑，
        // 有外掛時輸入框先清空，改寫/取消在非同步續體裡完成
        if (getChatPluginHookBus().hasHandlers("user.beforeSend")) {
            void runChatPluginTransform("user.beforeSend", {
                text: trimmed,
                sessionId: session.id,
                isGroup: !!session.isGroup,
                cancelled: false,
            }).then(payload => {
                if (payload.cancelled) return;
                const finalText = typeof payload.text === "string" ? payload.text.trim() : trimmed;
                if (finalText) commitSendText(finalText);
            });
        } else {
            commitSendText(trimmed);
        }
        return true;
    };

    const handleMeetingInviteAction = async (invite: ChatMessage, action: "accept" | "decline") => {
        if (invite.mediaData?.meetingInviteStatus && invite.mediaData.meetingInviteStatus !== "pending") return;
        const resolvedAt = new Date().toISOString();
        if (action === "decline") {
            const nextMediaData: ChatMessage["mediaData"] = {
                ...invite.mediaData,
                meetingInviteStatus: "declined",
                meetingInviteResolvedAt: resolvedAt,
            };
            updateMessageMediaData(invite.id, nextMediaData);
            setMessages((current) => current.map((item) => item.id === invite.id ? { ...item, mediaData: nextMediaData } : item));
            // 按普通使用者訊息落庫並立即觸發回覆，讓角色真實收到拒絕而不是隻改卡片外觀。
            handleSendText("不同意", { autoReply: true });
            return;
        }

        try {
            await hydrateStoryStorage();
            const characterId = invite.mediaData?.meetingInviteCharacterId || session.contactId;
            const characterName = invite.mediaData?.meetingInviteCharacterName || character?.name || "角色";
            const mainSession = loadStorySessionsForOwner("single", characterId)
                .find((item) => (item.branchId || "main") === "main")
                || createOrGetStorySession(characterId, { ownerType: "single", ownerId: characterId, branchId: "main" });
            const now = new Date();
            const branchName = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
            const storySession = createOrGetStorySession(characterId, {
                ownerType: "single",
                ownerId: characterId,
                participantIds: [characterId],
                branchId: `invite_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                branchName,
                inheritRecentMemory: true,
                independentStory: false,
                baseSession: mainSession,
            });
            const acceptedReaction = invite.mediaData?.meetingInviteAcceptResponse?.trim();
            const meetingDescription = invite.mediaData?.meetingInviteDescription?.trim();
            const launchPrompt = `${characterName}在線上邀請${userIdentity?.name || "使用者"}線下見面，使用者已經同意。${meetingDescription ? `邀請說明：${meetingDescription}。` : ""}${acceptedReaction ? `${characterName}對此的反應是：${acceptedReaction}。` : ""}請由${characterName}根據剛才的私聊語境自然開啟這次見面劇情。`;
            updateStorySession(storySession.id, {
                autoStartPrompt: launchPrompt,
                autoStartRequestedAt: resolvedAt,
            });
            const nextStorySession = {
                ...storySession,
                autoStartPrompt: launchPrompt,
                autoStartRequestedAt: resolvedAt,
            };
            saveStoryLaunchTarget(nextStorySession);

            const nextMediaData: ChatMessage["mediaData"] = {
                ...invite.mediaData,
                meetingInviteStatus: "accepted",
                meetingInviteResolvedAt: resolvedAt,
                meetingInviteStorySessionId: storySession.id,
            };
            updateMessageMediaData(invite.id, nextMediaData);
            setMessages((current) => current.map((item) => item.id === invite.id ? { ...item, mediaData: nextMediaData } : item));
            window.dispatchEvent(new CustomEvent("open-app", { detail: { appId: "story" } }));
        } catch (error) {
            showChatToast(error instanceof Error ? error.message : "建立見面劇情失敗，請稍後再試");
        }
    };

    // 泡泡回呼保持同一個參照：MessageBubble 有 memo，以前每次渲染都傳新的箭頭函式，
    // 串流時每一幀都讓畫面上所有泡泡重畫，聊得越久越卡。這裡用 ref 拿最新的處理函式。
    const bubbleHandlersRef = useRef({ handleMusicCardPlay, handleMeetingInviteAction, sessionId: session.id });
    bubbleHandlersRef.current = { handleMusicCardPlay, handleMeetingInviteAction, sessionId: session.id };
    const handleBubbleUpdate = useCallback((updated: ChatMessage) => {
        setMessages(prev => prev.map(m => m.id === updated.id ? updated : m));
    }, []);
    const handleBubbleSystemMessage = useCallback((text: string) => {
        const sysMsg = pushChatMessage({
            sessionId: bubbleHandlersRef.current.sessionId,
            role: "system",
            content: text,
        });
        setMessages(prev => [...prev, sysMsg]);
    }, []);
    const handleBubbleMusicPlay = useCallback(
        (title: string, artist?: string) => bubbleHandlersRef.current.handleMusicCardPlay(title, artist),
        [],
    );
    const handleBubbleMeetingInvite = useCallback(
        (invite: ChatMessage, action: "accept" | "decline") => bubbleHandlersRef.current.handleMeetingInviteAction(invite, action),
        [],
    );
    const handleBubbleActionSelect = useCallback((text: string) => {
        chatTextInputRef.current?.appendText(text);
    }, []);

    // 線下 XML 構造與提示詞檢視器共用 lib/offline-prompt-builder（社群 #108），
    // 保證「預覽 = 真實發出的提示詞」；此處僅包一層穩定引用。
    // 自定義狀態列：custom 生效時新訊息蓋戳，摺疊區改走使用者渲染程式碼；舊訊息按原生渲染
    const statusRegionCfg = getStatusRegionConfig(session.id, !session.isGroup);
    const customStatusActive = isCustomStatusRegionActive(statusRegionCfg);

    const formatOfflineTurnXml = useCallback((turn: ChatOfflineTurn): string => formatOfflineTurnXmlShared(turn), []);

    const buildOfflinePromptHistory = (turns: ChatOfflineTurn[], pendingUserContent: string): ChatMessage[] =>
        buildOfflinePromptHistoryShared(session, turns, pendingUserContent);
    const getOfflineCopyText = (turn: ChatOfflineTurn, role: OfflineActionTarget["role"]): string => {
        if (role === "user") return turn.userContent;
        return formatOfflineTurnXml(turn);
    };

    const getOfflineDisplayText = useCallback((turn: ChatOfflineTurn) => {
        const rawSource = formatOfflineTurnXml(turn);
        const rawDisplay = renderDisplayText(rawSource, 2, true);
        const parsed = rawDisplay !== rawSource
            ? parseOfflineResponse(rawDisplay, turn.summaryTag || "summary")
            : null;
        const hasParsedDisplay = Boolean(parsed?.content.trim() || parsed?.summary.trim());
        return {
            userContent: renderDisplayText(turn.userContent, 1, true),
            assistantContent: hasParsedDisplay
                ? (parsed!.content.trim() || renderDisplayText(turn.assistantContent, 2, true))
                : renderDisplayText(turn.assistantContent, 2, true),
            summary: hasParsedDisplay
                ? (parsed!.summary.trim() || renderDisplayText(turn.summary, 2, true))
                : renderDisplayText(turn.summary, 2, true),
        };
    }, [formatOfflineTurnXml, renderDisplayText]);

    const visibleOfflineTurns = useMemo(() => {
        return offlineTurns.slice(-offlineVisibleCount);
    }, [offlineTurns, offlineVisibleCount]);

    const hasMoreOfflineTurns = visibleOfflineTurns.length < offlineTurns.length;

    const offlineDisplayByTurnId = useMemo(() => {
        const map = new Map<string, ReturnType<typeof getOfflineDisplayText>>();
        for (const turn of visibleOfflineTurns) {
            map.set(turn.id, getOfflineDisplayText(turn));
        }
        return map;
    }, [getOfflineDisplayText, visibleOfflineTurns]);

    const loadMoreOfflineTurns = useCallback(() => {
        if (!hasMoreOfflineTurns) return;
        const el = scrollRef.current;
        if (el) {
            offlineLoadMoreRestoreRef.current = {
                scrollHeight: el.scrollHeight,
                scrollTop: el.scrollTop,
            };
        }
        setOfflineVisibleCount(count => Math.min(count + OFFLINE_LOAD_MORE_COUNT, offlineTurns.length));
    }, [hasMoreOfflineTurns, offlineTurns.length]);

    useLayoutEffect(() => {
        const restore = offlineLoadMoreRestoreRef.current;
        const el = scrollRef.current;
        if (!restore || !el) return;
        el.scrollTop = restore.scrollTop + (el.scrollHeight - restore.scrollHeight);
        offlineLoadMoreRestoreRef.current = null;
    }, [visibleOfflineTurns.length]);

    const handleOfflinePointerDown = (e: React.PointerEvent, target: OfflineActionTarget) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        e.preventDefault();
        const anchor = { x: e.clientX, y: e.clientY };
        startPosRef.current = anchor;
        longPressTriggeredRef.current = false;
        if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = setTimeout(() => {
            longPressTriggeredRef.current = true;
            openOfflineContextMenu(target, anchor);
            longPressTimerRef.current = null;
        }, 500);
    };

    const handleOfflineEditStart = (turn: ChatOfflineTurn, role: OfflineActionTarget["role"]) => {
        setActiveOfflineTarget(null);
        setEditingOfflineTarget({ turnId: turn.id, role });
        setEditingOfflineContent(role === "user" ? turn.userContent : formatOfflineTurnXml(turn));
    };

    const toggleOfflineMode = () => {
        if (!offlineMode && isGenerating) {
            showChatToast("請先等待對方回覆");
            return;
        }
        if (offlineMode && isOfflineGenerating) {
            showChatToast("線下回覆產生中");
            return;
        }
        cancelFollowUp(session.id);
        setShowPlusMenu(false);
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setRichModal(null);
        setQuotingMessage(null);
        setActiveOfflineTarget(null);
        setOfflineTurns(loadChatOfflineTurns(session.id));
        setOfflineVisibleCount(OFFLINE_INITIAL_LOAD);
        setOfflineMode(prev => {
            const next = !prev;
            kvSet(CHAT_OFFLINE_MODE_PREFIX + session.id, next ? "1" : "0");
            return next;
        });
    };

    // 線下寫法（內心／動作）：存在會話上，下一輪生成就照新的寫
    const [, bumpOfflineStyle] = useState(0);
    const toggleOfflineStyle = () => {
        const next = normalizeOfflineStyle(session.offlineStyle) === "inner" ? "action" : "inner";
        const sessions = loadChatSessions();
        const idx = sessions.findIndex(item => item.id === session.id);
        if (idx !== -1) {
            sessions[idx] = { ...sessions[idx], offlineStyle: next };
            saveChatSessions(sessions);
        }
        Object.assign(session, { offlineStyle: next });
        bumpOfflineStyle(n => n + 1);
        showChatToast(`線下寫法：${OFFLINE_STYLE_LABELS[next]}`);
    };

    const toggleTheaterMode = () => {
        setShowPlusMenu(false);
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setTheaterMode(prev => {
            const next = !prev;
            if (next) kvSet(CHAT_THEATER_MODE_PREFIX + session.id, "1");
            else kvRemove(CHAT_THEATER_MODE_PREFIX + session.id);
            return next;
        });
    };

    const closeTheaterMode = () => {
        kvRemove(CHAT_THEATER_MODE_PREFIX + session.id);
        setTheaterMode(false);
    };

    const handleOfflineSend = (inputText: string): boolean => {
        if (isOfflineGenerating || activeOfflineGenerationRuns.has(session.id)) {
            showChatToast("線下回覆產生中");
            return false;
        }
        const currentText = inputText.trim();
        if (!currentText && !(session.isGroup && session.isSpectator)) return false;

        cancelFollowUp(session.id);
        setShowPlusMenu(false);
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setRichModal(null);
        setPendingOfflineUserText(currentText);
        offlineGenerationInputRef.current = currentText;
        setIsOfflineGenerating(true);
        offlineStreamAccumRef.current = "";
        setOfflineStreamPreview(null);
        const offlineRun = createOfflineGenerationRun(session.id, currentText);
        const offlineRunId = offlineRun.runId;
        const isCurrentOfflineRun = () => isOfflineGenerationRunActive(session.id, offlineRunId);
        const journal = beginGenerationJournal("offline", session.id, currentText);

        void (async () => {
            let releaseTab: (() => void) | null = null;
            try {
                releaseTab = await claimAcrossTabs(`offline:${session.id}`);
                if (!releaseTab) throw new GenerationBusyError(GENERATION_OTHER_TAB_MESSAGE);
                if (!isCurrentOfflineRun()) return;
                const history = buildOfflinePromptHistory(offlineTurns, currentText);
                const onOfflineDelta = (delta: string) => {
                    if (!isCurrentOfflineRun()) return;
                    journal.append(delta);
                    offlineStreamAccumRef.current += delta;
                    // 線下預覽解析合併到 rAF 下一幀：每幀最多一次全文解析+setState
                    if (offlineStreamFrameRef.current) return;
                    offlineStreamFrameRef.current = window.requestAnimationFrame(() => {
                        offlineStreamFrameRef.current = 0;
                        if (!isCurrentOfflineRun()) return;
                        // 與引擎順序一致：先按預設 strip_texts 清洗原文，再解析（避免剔除文本影響 XML 結構時預覽與最終結果不一致）
                        const previewRaw = stripLiteralTexts(offlineStreamAccumRef.current, streamPreviewTagConfig.stripTexts);
                        const parsed = parseOfflineResponse(previewRaw, streamPreviewTagConfig.summaryTag);
                        // 流式碎片階段 XML 標籤可能未閉合：content 提取不到時，剝掉開標籤殘片直接顯示原文；
                        // 思維鏈/自定義摘要標籤按當前預設整塊隱藏，避免生成過程中閃現（與引擎最終清洗同源）
                        const previewContent = (parsed.content
                            ? stripXmlTagBlocks(parsed.content, [streamPreviewTagConfig.summaryTag, ...streamPreviewTagConfig.offlineThinking])
                            : stripXmlTagBlocks(previewRaw, [streamPreviewTagConfig.summaryTag, ...streamPreviewTagConfig.offlineThinking])
                                .replace(/<\/?(?:content|summary|thinking|thought|think)>/gi, "")
                                .replace(/<[^>]+>/g, "")
                        ).trim();
                        setOfflineStreamPreview({ content: previewContent, summary: parsed.summary });
                    });
                };
                const result = session.isGroup
                    ? await generateGroupOfflineChatCompletion(session, history, { signal: offlineRun.controller.signal, onStreamDelta: onOfflineDelta })
                    : await generateOfflineChatCompletion(session, history, { signal: offlineRun.controller.signal, onStreamDelta: onOfflineDelta });
                if (!isCurrentOfflineRun()) return;
                const assistantContent = result.content.trim() || result.rawText.trim();
                if (!assistantContent) throw new Error("AI 沒有返回線下正文");
                if (result.interrupted) {
                    journal.markPartial();
                    showChatToast(PARTIAL_OFFLINE_MESSAGE, 6000);
                } else if (!result.summary.trim()) showChatToast(`未提取到 <${result.summaryTag}> 摘要`);
                const saved = appendChatOfflineTurn({
                    sessionId: session.id,
                    userContent: currentText,
                    assistantContent,
                    summary: result.summary.trim(),
                    summaryTag: result.summaryTag,
                    rawText: result.rawText,
                    reasoningText: result.reasoning,
                    thinkingText: result.thinking,
                    thinkingTag: result.thinkingTag,
                });
                setOfflineTurns(prev => [...prev, saved]);
            } catch (error: any) {
                if (!isCurrentOfflineRun() || isAbortLikeError(error)) return;
                if (offlineTextInputRef.current) offlineTextInputRef.current.setText(currentText);
                else giveBackInput(`offline:${session.id}`, currentText);
                showChatToast(error instanceof GenerationBusyError ? error.message : `線下生成失敗：${explainRequestFailure(error)}`, 5000);
            } finally {
                journal.end();
                releaseTab?.();
                if (!finishOfflineGenerationRun(session.id, offlineRunId)) return;
                window.dispatchEvent(new CustomEvent(OFFLINE_GENERATION_DONE_EVENT, { detail: { sessionId: session.id } }));
                setPendingOfflineUserText("");
                offlineGenerationInputRef.current = "";
                setIsOfflineGenerating(false);
                offlineStreamAccumRef.current = "";
                setOfflineStreamPreview(null);
            }
        })();
        return true;
    };

    const handleOfflineEditSave = () => {
        if (!editingOfflineTarget) return;
        const content = editingOfflineContent.trim();
        const turn = offlineTurns.find(item => item.id === editingOfflineTarget.turnId);
        if (!turn) {
            setEditingOfflineTarget(null);
            setEditingOfflineContent("");
            return;
        }
        if (!content) {
            showChatToast("編輯內容不能為空");
            return;
        }

        if (editingOfflineTarget.role === "user") {
            const nextContent = applyEditTextRegex(content, 1, true);
            const updated = updateChatOfflineTurn(session.id, turn.id, { userContent: nextContent });
            if (updated) setOfflineTurns(prev => prev.map(item => item.id === updated.id ? updated : item));
            setEditingOfflineTarget(null);
            setEditingOfflineContent("");
            return;
        }

        const nextContent = applyEditTextRegex(content, 2, true);
        const parsed = parseOfflineResponse(nextContent, turn.summaryTag || "summary");
        const assistantContent = parsed.content.trim() || parsed.rawText.trim();
        if (!assistantContent) {
            showChatToast("沒有解析到線下正文");
            return;
        }
        if (!parsed.summary.trim()) showChatToast(`未提取到 <${parsed.summaryTag}> 摘要`);
        // 思維鏈：parseOfflineResponse 已迴歸官方兩引數（不再提取 thinking）。
        // 若該條原本帶標籤思維鏈（預設開啟線下標籤解析），按原標籤從編輯後的正文重新提取，否則保持無。
        const editedThinking = turn.thinkingText !== undefined
            ? (extractThinkingTag(nextContent, turn.thinkingTag) || undefined)
            : undefined;
        const updated = updateChatOfflineTurn(session.id, turn.id, {
            assistantContent,
            summary: parsed.summary.trim(),
            summaryTag: parsed.summaryTag,
            rawText: parsed.rawText,
            thinkingText: editedThinking,
            thinkingTag: editedThinking !== undefined ? turn.thinkingTag : undefined,
        });
        if (updated) setOfflineTurns(prev => prev.map(item => item.id === updated.id ? updated : item));
        setEditingOfflineTarget(null);
        setEditingOfflineContent("");
    };

    const handleOfflineDeleteTurn = (turnId: string) => {
        setActiveOfflineTarget(null);
        setDeleteRequest({ kind: "offline-one", id: turnId });
    };

    const handleOfflineDeleteTurnsFrom = (turnId: string) => {
        setActiveOfflineTarget(null);
        setDeleteRequest({ kind: "offline-below", id: turnId });
    };

    const handleOfflineRetryFrom = async (turnId: string, confirmed = false) => {
        if (isOfflineGenerating) {
            showChatToast("線下回覆產生中");
            return;
        }
        const idx = offlineTurns.findIndex(turn => turn.id === turnId);
        if (idx < 0) return;
        const targetTurn = offlineTurns[idx];
        const baseTurns = offlineTurns.slice(0, idx);
        const retryInput = targetTurn.userContent.trim();
        if (!retryInput) {
            showChatToast("這一輪沒有可重試的使用者輸入");
            return;
        }
        if (!confirmed && idx < offlineTurns.length - 1) {
            setActiveOfflineTarget(null);
            setDeleteRequest({ kind: "offline-retry", id: turnId });
            return;
        }

        cancelFollowUp(session.id);
        setActiveOfflineTarget(null);
        setShowPlusMenu(false);
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setRichModal(null);
        saveChatOfflineTurns(session.id, baseTurns);
        setOfflineTurns(baseTurns);
        setPendingOfflineUserText(retryInput);
        offlineGenerationInputRef.current = retryInput;
        setIsOfflineGenerating(true);
        offlineStreamAccumRef.current = "";
        setOfflineStreamPreview(null);
        const offlineRun = createOfflineGenerationRun(session.id, retryInput);
        const offlineRunId = offlineRun.runId;
        const isCurrentOfflineRun = () => isOfflineGenerationRunActive(session.id, offlineRunId);
        let releaseTab: (() => void) | null = null;
        let savedRetry = false;

        try {
            releaseTab = await claimAcrossTabs(`offline:${session.id}`);
            if (!releaseTab) throw new GenerationBusyError(GENERATION_OTHER_TAB_MESSAGE);
            if (!isCurrentOfflineRun()) return;
            const history = buildOfflinePromptHistory(baseTurns, retryInput);
            const onOfflineDelta = (delta: string) => {
                if (!isCurrentOfflineRun()) return;
                offlineStreamAccumRef.current += delta;
                // 線下預覽解析合併到 rAF 下一幀：每幀最多一次全文解析+setState（與首次傳送路徑對齊）
                if (offlineStreamFrameRef.current) return;
                offlineStreamFrameRef.current = window.requestAnimationFrame(() => {
                    offlineStreamFrameRef.current = 0;
                    if (!isCurrentOfflineRun()) return;
                    // 與引擎順序一致：先按預設 strip_texts 清洗原文，再解析（避免剔除文本影響 XML 結構時預覽與最終結果不一致）
                    const previewRaw = stripLiteralTexts(offlineStreamAccumRef.current, streamPreviewTagConfig.stripTexts);
                    const parsed = parseOfflineResponse(previewRaw, streamPreviewTagConfig.summaryTag);
                    // 流式碎片階段 XML 標籤可能未閉合：content 提取不到時，剝掉開標籤殘片直接顯示原文；
                    // 思維鏈/自定義摘要標籤按當前預設整塊隱藏，避免生成過程中閃現（與引擎最終清洗同源）
                    const previewContent = (parsed.content
                        ? stripXmlTagBlocks(parsed.content, [streamPreviewTagConfig.summaryTag, ...streamPreviewTagConfig.offlineThinking])
                        : stripXmlTagBlocks(previewRaw, [streamPreviewTagConfig.summaryTag, ...streamPreviewTagConfig.offlineThinking])
                            .replace(/<\/?(?:content|summary|thinking|thought|think)>/gi, "")
                            .replace(/<[^>]+>/g, "")
                    ).trim();
                    setOfflineStreamPreview({ content: previewContent, summary: parsed.summary });
                });
            };
            const result = session.isGroup
                ? await generateGroupOfflineChatCompletion(session, history, { signal: offlineRun.controller.signal, onStreamDelta: onOfflineDelta })
                : await generateOfflineChatCompletion(session, history, { signal: offlineRun.controller.signal, onStreamDelta: onOfflineDelta });
            if (!isCurrentOfflineRun()) return;
            const assistantContent = result.content.trim() || result.rawText.trim();
            if (!assistantContent) throw new Error("AI 沒有返回線下正文");
            if (result.interrupted) showChatToast(PARTIAL_OFFLINE_MESSAGE, 6000);
            else if (!result.summary.trim()) showChatToast(`未提取到 <${result.summaryTag}> 摘要`);
            savedRetry = true;
            const saved = appendChatOfflineTurn({
                sessionId: session.id,
                userContent: retryInput,
                assistantContent,
                summary: result.summary.trim(),
                summaryTag: result.summaryTag,
                rawText: result.rawText,
                reasoningText: result.reasoning,
                thinkingText: result.thinking,
                thinkingTag: result.thinkingTag,
            });
            setOfflineTurns([...baseTurns, saved]);
        } catch (error: any) {
            if (!isCurrentOfflineRun() || isAbortLikeError(error)) return;
            showChatToast(error instanceof GenerationBusyError ? error.message : `線下重試失敗，原本那段放回來了：${explainRequestFailure(error)}`, 5000);
        } finally {
            releaseTab?.();
            // 沒重寫成（失敗或按了停止）：原本那段放回來，不會兩頭空
            if (!savedRetry && loadChatOfflineTurns(session.id).length === baseTurns.length) {
                saveChatOfflineTurns(session.id, offlineTurns);
                setOfflineTurns(offlineTurns);
            }
            if (!finishOfflineGenerationRun(session.id, offlineRunId)) return;
            window.dispatchEvent(new CustomEvent(OFFLINE_GENERATION_DONE_EVENT, { detail: { sessionId: session.id } }));
            setPendingOfflineUserText("");
            offlineGenerationInputRef.current = "";
            setIsOfflineGenerating(false);
            offlineStreamAccumRef.current = "";
            setOfflineStreamPreview(null);
        }
    };

    const handleRetry = async (msgId: string, confirmed = false) => {
        const msgIndex = messages.findIndex(m => m.id === msgId);
        if (msgIndex === -1 || messages[msgIndex].role !== "assistant") return;
        if (!confirmed && retryNeedsConfirm(messages, msgId)) {
            setActiveMessageId(null);
            setDeleteRequest({ kind: "retry", id: msgId });
            return;
        }

        const contextMessages = messages.slice(0, msgIndex);

        // Delete this message and everything after it
        deleteChatMessagesFrom(msgId);
        setMessages(prev => prev.slice(0, msgIndex));
        setActiveMessageId(null);

        // Cancel any pending follow-up for this session
        cancelFollowUp(session.id);

        await runManagedGeneration({
            history: contextMessages,
            errorPrefix: "重試失敗",
            onDecline: triggerReply,
        });
    };

    const handleRetractMessage = (msgId: string) => {
        retractChatMessage(msgId);
        setMessages(prev => prev.map(m => m.id === msgId ? { ...m, isRetracted: true } : m));
        setActiveMessageId(null);
    };

    const handleEditMessageStart = (msg: ChatMessage) => {
        setEditingResponseBatchId(null);
        setEditingResponseRoundId(null);
        setEditingResponseContent("");
        setEditingMessageId(msg.id);
        // 語音條的文字存在 mediaData.label 裡，content 是空的
        setEditingContent(msg.mediaType === "audio" ? (msg.mediaData?.label || msg.content) : msg.content);
        setActiveMessageId(null);
    };

    const handleEditMessageSave = () => {
        if (!editingMessageId || !editingContent.trim()) {
            setEditingMessageId(null);
            setEditingContent("");
            return;
        }

        const originalMessage = messages.find(m => m.id === editingMessageId) || loadChatMessages(session.id).find(m => m.id === editingMessageId);
        const isEditingSystemInstruction = originalMessage ? isSystemInstructionMessage(originalMessage) : false;
        const placement = originalMessage?.role === "user" ? 1 : 2;
        const nextContent = isEditingSystemInstruction
            ? editingContent.trim()
            : applyEditTextRegex(editingContent.trim(), placement, false);
        if (originalMessage?.mediaType === "audio") {
            // 語音條的顯示文字和 AI 上下文都讀 mediaData.label，改 content 不生效；
            // synthesizedFromText 保留舊值，AI 語音會因文字不一致自動重新合成
            const nextMediaData = { ...originalMessage.mediaData, label: nextContent };
            updateMessageMediaData(editingMessageId, nextMediaData);
            setMessages(prev => prev.map(m => m.id === editingMessageId ? { ...m, mediaData: nextMediaData } : m));
        } else {
            editChatMessage(editingMessageId, nextContent);
            setMessages(prev => prev.map(m => m.id === editingMessageId ? { ...m, content: nextContent } : m));
        }
        setEditingMessageId(null);
        setEditingContent("");
        const ta = document.querySelector<HTMLTextAreaElement>(".chat-input-textarea");
        if (ta) ta.style.height = "auto";
    };

    const normalizeEditedAssistantParts = (
        parts: ReturnType<typeof parseAIResponse>["parts"],
        senderNameOverride?: string,
        options?: { omitHandledFinancialActions?: boolean },
    ) => {
        return parts.flatMap(part => {
            if (part.mediaType === "music") {
                const title = part.mediaData?.musicTitle || part.mediaData?.label || "未知歌曲";
                const artist = part.mediaData?.musicArtist ? `-${part.mediaData.musicArtist}` : "";
                return [{ content: `[音樂:${title}${artist}]` }];
            }
            if (part.mediaType === "voice_call") {
                return [{ content: "[我發起了語音通話]" }];
            }
            if (part.mediaType === "video_call") {
                return [{ content: "[我發起了視訊通話]" }];
            }
            if (
                options?.omitHandledFinancialActions &&
                (
                    part.mediaType === "accept_red_packet" ||
                    part.mediaType === "decline_red_packet" ||
                    part.mediaType === "accept_transfer" ||
                    part.mediaType === "decline_transfer" ||
                    part.mediaType === "accept_payment_request" ||
                    part.mediaType === "decline_payment_request"
                )
            ) {
                return [];
            }
            if (part.mediaType === "accept_red_packet") {
                return [{ content: "[領取紅包]" }];
            }
            if (part.mediaType === "decline_red_packet") {
                return [{ content: "[拒收紅包]" }];
            }
            if (part.mediaType === "accept_transfer") {
                return [{ content: "[領取轉賬]" }];
            }
            if (part.mediaType === "decline_transfer") {
                return [{ content: "[拒收轉賬]" }];
            }
            if (part.mediaType === "accept_payment_request") {
                return [{ content: "[接受代付]" }];
            }
            if (part.mediaType === "decline_payment_request") {
                return [{ content: "[拒絕代付]" }];
            }
            if (part.mediaType === "poke") {
                const sender = (part.mediaData?.pokeSender === "我" ? senderNameOverride : part.mediaData?.pokeSender)
                    || senderNameOverride
                    || (character?.name || "對方");
                const target = part.mediaData?.pokeTarget || (userIdentity?.name || "你");
                return [{
                    content: `${sender} 拍了拍 ${target}`,
                    mediaType: "poke" as const,
                    mediaData: { pokeSender: sender, pokeTarget: target },
                }];
            }
            return [part];
        }).filter(part => part.mediaType || part.content.trim());
    };

    const handleEditResponseStart = (msg: ChatMessage) => {
        if (session.isGroup && msg.responseRoundId && msg.editableResponseText) {
            setEditingMessageId(null);
            setEditingContent("");
            setEditingResponseBatchId(null);
            setEditingResponseRoundId(msg.responseRoundId);
            setEditingResponseContent(msg.editableResponseText);
            setActiveMessageId(null);
            return;
        }
        if (!msg.responseBatchId || !msg.rawResponseText) {
            handleEditMessageStart(msg);
            return;
        }
        setEditingMessageId(null);
        setEditingContent("");
        setEditingResponseBatchId(msg.responseBatchId);
        setEditingResponseRoundId(null);
        setEditingResponseContent(msg.rawResponseText);
        setActiveMessageId(null);
    };

    const handleEditResponseSave = () => {
        if (!editingResponseContent.trim()) {
            setEditingResponseBatchId(null);
            setEditingResponseRoundId(null);
            setEditingResponseContent("");
            return;
        }

        const editedResponseContent = applyEditTextRegex(editingResponseContent.trim(), 2, false);

        if (session.isGroup && editingResponseRoundId) {
            const storedMessages = loadChatMessages(session.id);
            const roundMessages = storedMessages.filter(msg => msg.responseRoundId === editingResponseRoundId);
            if (roundMessages.length === 0) {
                showChatToast("沒有找到這輪群聊回覆");
                setEditingResponseRoundId(null);
                setEditingResponseContent("");
                return;
            }

            const firstRoundIndex = storedMessages.findIndex(msg => msg.id === roundMessages[0].id);
            const stateCutoff = storedMessages[firstRoundIndex];

            const nameToId = new Map<string, string>();
            groupCharacters.forEach((groupCharacter) => {
                nameToId.set(groupCharacter.name, groupCharacter.id);
            });
            if (!hasKnownGroupSenderPrefix(editedResponseContent)) {
                showChatToast("群聊編輯內容需要保留 [角色名]: 字首");
                return;
            }
            const segments = parseGroupChatResponse(editedResponseContent, nameToId);
            if (segments.length === 0) {
                showChatToast("沒有識別到可編輯的群聊成員字首");
                return;
            }

            const replacementMessages: Array<{
                content: string;
                mediaType?: ChatMessage["mediaType"];
                mediaData?: ChatMessage["mediaData"];
                rawResponseText?: string;
                responseBatchId?: string;
                statusPanel?: string;
                statusRegionMode?: "custom";
                innerMonologue?: string;
                stateValues?: StateValue[];
                freshStateValues?: StateValue[];
                senderCharacterId?: string;
                senderName?: string;
            }> = [];

            const currentStateByCharacter = new Map<string, StateValue[]>();
            const getCurrentStateForCharacter = (characterId: string): StateValue[] => {
                const cached = currentStateByCharacter.get(characterId);
                if (cached) return cached;
                const latest = getLatestCharacterStateValues(characterId, stateCutoff ? { before: stateCutoff } : undefined);
                currentStateByCharacter.set(characterId, latest);
                return latest;
            };
            for (const segment of segments) {
                const responseBatchId = createResponseBatchId();
                const { parts: rawParts, stateValues, freshStateValues, statusPanel, innerMonologue } = parseAIResponse(segment.responseText, getCurrentStateForCharacter(segment.characterId), { splitLines: true });
                const parts = stripInvalidStickerParts(rawParts, segment.characterId);
                const normalizedParts = normalizeEditedAssistantParts(parts, segment.characterName, {
                    omitHandledFinancialActions: true,
                });
                let attachedState = false;
                for (const part of normalizedParts) {
                    if (!part.content.trim() && !part.mediaType && (!(statusPanel || innerMonologue) || attachedState)) continue;
                    // 面板只掛到能顯示它的正常氣泡上（拍一拍/通話留痕是系統小字）
                    const attachHere = !attachedState && canCarryFoldedPanel(part);
                    replacementMessages.push({
                        content: part.content,
                        mediaType: part.mediaType,
                        mediaData: part.mediaData,
                        rawResponseText: segment.responseText,
                        responseBatchId,
                        statusPanel: attachHere && statusPanel ? statusPanel : undefined,
                        statusRegionMode: customStatusActive && attachHere && statusPanel ? "custom" as const : undefined,
                        innerMonologue: attachHere && innerMonologue ? innerMonologue : undefined,
                        stateValues: attachHere && stateValues.length > 0 ? stateValues : undefined,
                        freshStateValues: attachHere ? freshStateValues : undefined,
                        senderCharacterId: segment.characterId,
                        senderName: segment.characterName,
                    });
                    if (attachHere) attachedState = true;
                }
                if (!attachedState && (statusPanel || innerMonologue || stateValues.length > 0)) {
                    replacementMessages.push({
                        content: "",
                        rawResponseText: segment.responseText,
                        responseBatchId,
                        statusPanel,
                        statusRegionMode: customStatusActive && statusPanel ? "custom" as const : undefined,
                        innerMonologue,
                        stateValues: stateValues.length > 0 ? stateValues : undefined,
                        freshStateValues,
                        senderCharacterId: segment.characterId,
                        senderName: segment.characterName,
                    });
                    attachedState = true;
                }
                const toolCallContent = extractTextToolDirectiveText(segment.responseText);
                if (toolCallContent) {
                    replacementMessages.push({
                        content: toolCallContent,
                        mediaType: "tool_call",
                        responseBatchId,
                        senderCharacterId: segment.characterId,
                        senderName: segment.characterName,
                    });
                }
                if (stateValues.length > 0) {
                    currentStateByCharacter.set(segment.characterId, stateValues);
                }
            }

            if (replacementMessages.length === 0) {
                showChatToast("編輯後的群聊回覆沒有可顯示內容");
                return;
            }

            replaceGroupResponseRound(
                session.id,
                editingResponseRoundId,
                editedResponseContent,
                replacementMessages,
            );
            syncMessagesFromStorage();
            setEditingResponseBatchId(null);
            setEditingResponseRoundId(null);
            setEditingResponseContent("");
            setActiveMessageId(null);
            return;
        }

        if (!editingResponseBatchId) {
            setEditingResponseBatchId(null);
            setEditingResponseRoundId(null);
            setEditingResponseContent("");
            return;
        }

        const storedMessages = loadChatMessages(session.id);
        const batchMessages = storedMessages.filter(msg => msg.responseBatchId === editingResponseBatchId);
        if (batchMessages.length === 0) {
            showChatToast("沒有找到這次回覆的原始內容");
            setEditingResponseBatchId(null);
            setEditingResponseRoundId(null);
            setEditingResponseContent("");
            return;
        }

        const firstBatchIndex = storedMessages.findIndex(msg => msg.id === batchMessages[0].id);
        const stateCutoff = storedMessages[firstBatchIndex];
        const previousState = session.isGroup
            ? getLatestStateValues(session.id)
            : getLatestCharacterStateValues(session.contactId, stateCutoff ? { before: stateCutoff } : undefined);

        const { parts: rawParts, stateValues, freshStateValues, statusPanel, innerMonologue } = parseAIResponse(editedResponseContent, previousState, { splitLines: true });
        const parts = stripInvalidStickerParts(rawParts);
        const normalizedParts = normalizeEditedAssistantParts(parts);
        if (normalizedParts.length === 0 && (statusPanel || innerMonologue)) {
            normalizedParts.push({ content: "" });
        }
        if (normalizedParts.length === 0) {
            showChatToast("編輯後的回覆沒有可顯示內容");
            return;
        }
        // 面板掛到第一條能顯示它的訊息上（編輯後第一條可能是拍一拍或通話留痕，
        // 那類系統小字不顯示面板）；全是系統樣式時補空訊息馱面板
        let metaPartIndex = normalizedParts.findIndex(canCarryFoldedPanel);
        if (metaPartIndex === -1) {
            if (statusPanel || innerMonologue || stateValues.length > 0) {
                normalizedParts.push({ content: "" });
                metaPartIndex = normalizedParts.length - 1;
            } else {
                metaPartIndex = 0;
            }
        }

        // 編輯只改文字，不改這批訊息生成時所處的狀態列模式——沿用原戳，
        // 否則編輯一次就退回原生渲染，而且切回原生後再編輯又會反向串檔。
        const originalStatusRegionMode = batchMessages.find(m => m.statusRegionMode === "custom")?.statusRegionMode;

        replaceResponseBatchWithParts(
            session.id,
            editingResponseBatchId,
            editedResponseContent,
            normalizedParts,
            {
                statusPanel,
                statusRegionMode: originalStatusRegionMode,
                innerMonologue,
                stateValues: stateValues.length > 0 ? stateValues : undefined,
                freshStateValues,
                metaPartIndex,
                toolCallContent: extractTextToolDirectiveText(editedResponseContent),
            },
        );
        syncMessagesFromStorage();
        setEditingResponseBatchId(null);
        setEditingResponseRoundId(null);
        setEditingResponseContent("");
        setActiveMessageId(null);
    };

    const handleMessagePointerDown = (e: React.PointerEvent, msgId: string) => {
        if (isMultiSelectMode) return;
        // Prevent right click from triggering the timer, as it has its own context menu handler
        if (e.pointerType === 'mouse' && e.button !== 0) return;

        // Prevent text selection on long press
        e.preventDefault();

        const anchor = { x: e.clientX, y: e.clientY };
        startPosRef.current = anchor;
        longPressTriggeredRef.current = false;

        if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = setTimeout(() => {
            longPressTriggeredRef.current = true;
            openMessageContextMenu(msgId, anchor);
            longPressTimerRef.current = null;
        }, 500); // 500ms long press
    };

    const handleMessagePointerUp = (e: React.PointerEvent) => {
        startPosRef.current = null;
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
        // If a long press just triggered, stop the event from becoming a click
        if (longPressTriggeredRef.current) {
            e.stopPropagation();
            e.preventDefault();
            longPressTriggeredRef.current = false;
        }
    };

    const handleMessagePointerCancel = () => {
        startPosRef.current = null;
        longPressTriggeredRef.current = false;
        if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
    };

    const deleteWeixinCloudBeforeLocal = async (
        targetMessages: ChatMessage[],
        applyLocalDelete: () => void,
        successText?: string,
    ) => {
        if (cloudDeletePending) {
            showChatToast("正在刪除雲端記錄，請稍候");
            return;
        }
        const cloudTargetCount = getWeixinCloudDeleteTargetCount(targetMessages);
        if (cloudTargetCount <= 0) {
            applyLocalDelete();
            if (successText) showChatToast(successText);
            return;
        }

        setCloudDeletePending({ count: cloudTargetCount });
        try {
            const deletedCount = await withTimeout(
                deleteWeixinCloudMessagesFromCloud(targetMessages),
                WEIXIN_CLOUD_DELETE_TIMEOUT_MS,
                "雲端刪除超時，請檢查網路後重試。",
            );
            if (deletedCount < cloudTargetCount) {
                throw new Error("雲端記錄沒有完全刪除，請檢查同步設定後重試。");
            }
            applyLocalDelete();
            if (successText) showChatToast(successText);
            // 刪訊息物件只解決"訊息目錄"這一半：刪掉的歷史早就烘焙進雲端執行包的
            // bakedHistory 裡，不重烘焙的話雲端助手（微信）照樣記得剛刪的內容。
            // 事件監聽那條重同步是 3 秒防抖，這裡顯式先跑；成功無感，失敗必須報。
            void syncAllWeixinBotRuntimesToCloud()
                .catch(() => {
                    emitWeixinSyncToast("微信執行包同步失敗：角色可能還記得剛刪的內容，請到「設定 → 微信」手動同步執行包。", { id: "weixin-runtime", duration: 4500 });
                });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            showChatToast(`雲端刪除失敗：${message}`, 3500);
        } finally {
            setCloudDeletePending(null);
        }
    };

    const handleDeleteMessage = (msgId: string) => {
        if (isTransientMessage(msgId)) {
            removeTransientMessage(msgId);
            setActiveMessageId(null);
            return;
        }
        setActiveMessageId(null);
        if (!loadChatMessages(session.id).some(m => m.id === msgId)) return;
        setDeleteRequest({ kind: "one", id: msgId });
    };

    const runDeleteMessage = (msgId: string) => {
        const targetMsg = loadChatMessages(session.id).find(m => m.id === msgId);
        if (!targetMsg) return;
        void deleteWeixinCloudBeforeLocal([targetMsg], () => {
            deleteChatMessage(msgId);
            syncMessagesFromStorage();
        });
    };

    const handleDeleteMessagesFrom = (msgId: string) => {
        if (isTransientMessage(msgId)) {
            setTransientMessages(prev => {
                const idx = prev.findIndex(m => m.id === msgId);
                return idx >= 0 ? prev.slice(0, idx) : prev;
            });
            setActiveMessageId(null);
            return;
        }
        setActiveMessageId(null);
        if (!loadChatMessages(session.id).some(m => m.id === msgId)) return;
        setDeleteRequest({ kind: "below", id: msgId });
    };

    const runDeleteMessagesFrom = (msgId: string) => {
        const storedMessages = loadChatMessages(session.id);
        const targetMsg = storedMessages.find(m => m.id === msgId);
        if (!targetMsg) return;
        const targetMessages = storedMessages.filter(m => (
            m.sessionId === session.id && compareChatMessages(m, targetMsg) >= 0
        ));
        void deleteWeixinCloudBeforeLocal(targetMessages, () => {
            deleteChatMessagesFrom(msgId);
            syncMessagesFromStorage();
        });
    };

    const handleDeleteConfirmed = () => {
        if (!deleteRequest) return;
        const { kind, id, callMessages = [] } = deleteRequest;
        setDeleteRequest(null);
        switch (kind) {
            case "one": runDeleteMessage(id); break;
            case "below": runDeleteMessagesFrom(id); break;
            case "retry": void handleRetry(id, true); break;
            case "offline-one": setOfflineTurns(deleteChatOfflineTurn(session.id, id)); break;
            case "offline-below": setOfflineTurns(deleteChatOfflineTurnsFrom(session.id, id)); break;
            case "offline-retry": void handleOfflineRetryFrom(id, true); break;
            case "call": {
                const ids = callMessages.map(m => m.id);
                void deleteWeixinCloudBeforeLocal(callMessages, () => {
                    ids.forEach(msgId => deleteChatMessage(msgId));
                    setMessages(prev => prev.filter(m => !ids.includes(m.id)));
                });
                break;
            }
        }
    };

    const renderOfflineContextMenu = (turn: ChatOfflineTurn, role: OfflineActionTarget["role"]) => {
        const menu = (
            <div
                onPointerDown={e => e.stopPropagation()}
                ref={positionFloatingContextMenu}
                style={getContextMenuInitialStyle()}
                className="ctx-menu chat-floating-ctx-menu flex flex-col items-center gap-[6px] py-[4px] px-0"
                data-role={role}
            >
                <div className="flex">
                    <button onClick={() => { copyTextToClipboard(getOfflineCopyText(turn, role)); setActiveOfflineTarget(null); }} className="ctx-menu-btn">複製</button>
                    <button onClick={() => handleOfflineEditStart(turn, role)} className="ctx-menu-btn">編輯</button>
                    <button onClick={() => void handleOfflineRetryFrom(turn.id)} className="ctx-menu-btn ctx-menu-btn-danger">重試以下</button>
                </div>
                <div className="flex">
                    <button onClick={() => handleOfflineDeleteTurn(turn.id)} className="ctx-menu-btn ctx-menu-btn-danger">刪除</button>
                    <button onClick={() => handleOfflineDeleteTurnsFrom(turn.id)} className="ctx-menu-btn ctx-menu-btn-danger">刪除以下</button>
                </div>
                <div data-menu-triangle className="ctx-menu-triangle absolute -top-[6px] w-0 h-0" />
            </div>
        );
        return wrapperRef.current ? createPortal(menu, wrapperRef.current) : menu;
    };

    const getStoredActionMessageId = (msg: ChatMessage | RenderChatMessage): string => {
        return "displaySourceId" in msg && msg.displaySourceId ? msg.displaySourceId : msg.id;
    };

    /** Reusable context menu for user/assistant bubbles */
    const renderBubbleContextMenu = (m: ChatMessage, options?: { allowMultiSelect?: boolean }) => {
        const storedMessageId = getStoredActionMessageId(m);
        const menu = (
            <div
                onPointerDown={e => e.stopPropagation()}
                ref={positionFloatingContextMenu}
                style={getContextMenuInitialStyle()}
                className="ctx-menu chat-floating-ctx-menu flex flex-col items-center gap-[6px] py-[4px] px-0"
                data-role={m.role}>
                <div className="flex">
                    <button onClick={() => {
                        const text = m.content;
                        const fallbackCopy = () => {
                            const ta = document.createElement("textarea");
                            ta.value = text;
                            ta.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0";
                            document.body.appendChild(ta);
                            ta.focus();
                            ta.select();
                            try { document.execCommand("copy"); } catch {}
                            document.body.removeChild(ta);
                        };
                        if (navigator.clipboard?.writeText) {
                            navigator.clipboard.writeText(text).catch(fallbackCopy);
                        } else {
                            fallbackCopy();
                        }
                        setActiveMessageId(null);
                    }} className="ctx-menu-btn">複製</button>
                    <button onClick={() => (m.role === "assistant" ? handleEditResponseStart(m) : handleEditMessageStart(m))} className="ctx-menu-btn">
                        {m.role === "assistant" && (m.rawResponseText || m.editableResponseText) ? "編輯回覆" : "編輯"}
                    </button>
                    {m.mediaType === "audio" && m.mediaData?.label && (
                        <button onClick={() => { setVoiceTextIds(prev => { const next = new Set(prev); if (next.has(m.id)) next.delete(m.id); else next.add(m.id); return next; }); setActiveMessageId(null); }} className="ctx-menu-btn">轉文字</button>
                    )}
                    {m.role === "user" && (
                        <button onClick={() => handleRetractMessage(storedMessageId)} className="ctx-menu-btn">收回訊息</button>
                    )}
                    {m.role === "assistant" && (
                        <button onClick={() => handleRetry(storedMessageId)} className="ctx-menu-btn ctx-menu-btn-danger">重試以下</button>
                    )}
                </div>
                <div className="flex">
                    <button onClick={() => { setQuotingMessage(m); setActiveMessageId(null); }} className="ctx-menu-btn">引用</button>
                    {options?.allowMultiSelect !== false && (
                        <button onClick={() => startMultiSelectFromMessage(m)} className="ctx-menu-btn">多選</button>
                    )}
                    <button onClick={() => handleDeleteMessage(storedMessageId)} className="ctx-menu-btn ctx-menu-btn-danger">刪除</button>
                    <button onClick={() => handleDeleteMessagesFrom(storedMessageId)} className="ctx-menu-btn ctx-menu-btn-danger">刪除以下</button>
                </div>
                {m.role === "assistant" && !session.isGroup && character?.id && m.content?.trim() && (
                    <div className="flex">
                        <button onClick={() => {
                            const added = addToneSample(character.id, m.content);
                            window.dispatchEvent(new CustomEvent("global-notice", { detail: added ? "已設為語氣範本" : "已經在語氣範本裡了" }));
                            setActiveMessageId(null);
                        }} className="ctx-menu-btn">設為語氣範本</button>
                    </div>
                )}
                {m.role === "assistant" && (() => {
                    const usage = findMemoryUsageForMessage(session.id, m.createdAt, session.isGroup ? m.senderCharacterId : undefined);
                    if (!usage) return null;
                    return (
                        <div className="flex">
                            <button onClick={() => { setMemoryUsageRecord(usage); setActiveMessageId(null); }} className="ctx-menu-btn">用到的記憶（{usage.items.length}）</button>
                        </div>
                    );
                })()}
                {(() => {
                    // 聊天外掛註冊的訊息操作選單項
                    const pluginActions = getChatPluginRuntime().getMessageActions(m);
                    if (pluginActions.length === 0) return null;
                    return (
                        <div className="flex">
                            {pluginActions.map(action => (
                                <button
                                    key={`${action.pluginId}:${action.id}`}
                                    className="ctx-menu-btn"
                                    onClick={() => {
                                        getChatPluginRuntime().runMessageAction(action, m);
                                        setActiveMessageId(null);
                                    }}
                                >{action.label}</button>
                            ))}
                        </div>
                    );
                })()}
                <div data-menu-triangle className="ctx-menu-triangle absolute -top-[6px] w-0 h-0" />
            </div>
        );
        return wrapperRef.current ? createPortal(menu, wrapperRef.current) : menu;
    };

    const renderDeleteOnlyContextMenu = (onDelete: () => void, onMultiSelect?: () => void) => {
        const menu = (
            <div
                onPointerDown={e => e.stopPropagation()}
                ref={positionFloatingContextMenu}
                style={getContextMenuInitialStyle()}
                className="ctx-menu chat-floating-ctx-menu flex py-[6px] px-0"
            >
                {onMultiSelect && (
                    <button
                        onClick={(e) => {
                            e.stopPropagation();
                            onMultiSelect();
                        }}
                        className="ctx-menu-btn"
                    >多選</button>
                )}
                <button
                    onClick={(e) => {
                        e.stopPropagation();
                        onDelete();
                        closeContextMenu();
                    }}
                    className="ctx-menu-btn ctx-menu-btn-danger"
                >刪除</button>
                <div data-menu-triangle className="ctx-menu-triangle absolute -top-[6px] w-0 h-0" />
            </div>
        );
        return wrapperRef.current ? createPortal(menu, wrapperRef.current) : menu;
    };

    const renderSystemContextMenu = (msg: ChatMessage) => {
        const storedMessageId = getStoredActionMessageId(msg);
        if (isSystemInstructionMessage(msg)) {
            const instructionMenu = (
                <div
                    onPointerDown={e => e.stopPropagation()}
                    ref={positionFloatingContextMenu}
                    style={getContextMenuInitialStyle()}
                    className="ctx-menu chat-floating-ctx-menu flex py-[6px] px-0"
                >
                    <button
                        onClick={() => {
                            copyTextToClipboard(msg.content);
                            closeContextMenu();
                        }}
                        className="ctx-menu-btn"
                    >複製</button>
                    <button
                        onClick={() => {
                            handleEditMessageStart(msg);
                        }}
                        className="ctx-menu-btn"
                    >編輯</button>
                    <button
                        onClick={() => {
                            handleDeleteMessage(storedMessageId);
                            closeContextMenu();
                        }}
                        className="ctx-menu-btn ctx-menu-btn-danger"
                    >刪除</button>
                    <div data-menu-triangle className="ctx-menu-triangle absolute -top-[6px] w-0 h-0" />
                </div>
            );
            return wrapperRef.current ? createPortal(instructionMenu, wrapperRef.current) : instructionMenu;
        }

        const menu = (
            <div
                onPointerDown={e => e.stopPropagation()}
                ref={positionFloatingContextMenu}
                style={getContextMenuInitialStyle()}
                className="ctx-menu chat-floating-ctx-menu flex py-[6px] px-0"
            >
                <button
                    onClick={() => {
                        const text = msg.mediaType === "memory_write_request"
                            ? (msg.mediaData?.memoryContent || msg.content)
                            : msg.content;
                        copyTextToClipboard(text);
                        closeContextMenu();
                    }}
                    className="ctx-menu-btn"
                >複製</button>
                {(msg.rawResponseText || msg.responseBatchId || msg.editableResponseText) && (
                    <button
                        onClick={() => {
                            handleEditResponseStart(msg);
                        }}
                        className="ctx-menu-btn"
                    >編輯</button>
                )}
                <button
                    onClick={() => {
                        startMultiSelectFromMessage(msg);
                    }}
                    className="ctx-menu-btn"
                >多選</button>
                <button
                    onClick={() => {
                        handleDeleteMessage(storedMessageId);
                        closeContextMenu();
                    }}
                    className="ctx-menu-btn ctx-menu-btn-danger"
                >刪除</button>
                <div data-menu-triangle className="ctx-menu-triangle absolute -top-[6px] w-0 h-0" />
            </div>
        );
        return wrapperRef.current ? createPortal(menu, wrapperRef.current) : menu;
    };

    // ── Voice call message grouping ──────────────────
    // Deduplicate messages (staggered timeouts + concurrent reloads can cause duplicates)
    const dedupedMessages = useMemo(() => {
        const seen = new Set<string>();
        return displayMessages.filter(m => {
            if (isReadingDiscussMessage(m)) return false;
            if (seen.has(m.id)) return false;
            seen.add(m.id);
            return true;
        });
    }, [displayMessages]);

    // 每批回覆的投影結果按批快取：批內訊息物件與顯示規則都沒變就沿用上次的物件，
    // 不再每次重跑正則與解析，泡泡也就不會因為拿到新物件而整串重畫。
    const projectionCacheRef = useRef(new Map<string, {
        batch: ChatMessage[];
        renderDisplayText: typeof renderDisplayText;
        normalizeDisplayParts: typeof normalizeDisplayParts;
        out: RenderChatMessage[];
    }>());
    const projectedMessages = useMemo<RenderChatMessage[]>(() => {
        const previousCache = projectionCacheRef.current;
        const nextCache: typeof previousCache = new Map();
        const batches = new Map<string, ChatMessage[]>();
        for (const msg of dedupedMessages) {
            if (msg.role !== "assistant" || !msg.responseBatchId || !msg.rawResponseText?.trim()) continue;
            const key = `${msg.responseRoundId || ""}\x1f${msg.responseBatchId}\x1f${msg.rawResponseText}`;
            const batch = batches.get(key) || [];
            batch.push(msg);
            batches.set(key, batch);
        }

        const projected: RenderChatMessage[] = [];
        const consumedBatchKeys = new Set<string>();
        for (const msg of dedupedMessages) {
            const batchKey = msg.role === "assistant" && msg.responseBatchId && msg.rawResponseText?.trim()
                ? `${msg.responseRoundId || ""}\x1f${msg.responseBatchId}\x1f${msg.rawResponseText}`
                : "";
            // 顯示層兜底：沒有批次資訊的助理純文字訊息，若內容含語音條標籤，
            // 用自身 content 當 raw 走同一條重解析投影（舊資料／解析旁路的修復）。
            let batch: ChatMessage[];
            let raw: string | undefined;
            if (!batchKey) {
                if (msg.role === "assistant" && !msg.mediaType && hasUnparsedVoiceTag(msg.content, [msg])) {
                    batch = [msg];
                    raw = msg.content.trim();
                } else {
                    projected.push(msg);
                    continue;
                }
            } else {
                if (consumedBatchKeys.has(batchKey)) continue;
                consumedBatchKeys.add(batchKey);

                batch = batches.get(batchKey) || [msg];
                raw = batch[0]?.rawResponseText?.trim();
            }
            if (!raw) {
                projected.push(...batch);
                continue;
            }
            const cacheKey = batchKey || `\x1e${msg.id}`;
            const cached = previousCache.get(cacheKey);
            if (cached
                && cached.renderDisplayText === renderDisplayText
                && cached.normalizeDisplayParts === normalizeDisplayParts
                && cached.batch.length === batch.length
                && cached.batch.every((item, i) => item === batch[i])) {
                nextCache.set(cacheKey, cached);
                projected.push(...cached.out);
                continue;
            }
            const outStart = projected.length;
            const rememberProjection = () => {
                nextCache.set(cacheKey, { batch, renderDisplayText, normalizeDisplayParts, out: projected.slice(outStart) });
            };
            const displayRaw = renderDisplayText(raw, 2, false);
            // displayRaw 不變時照舊原樣顯示；但若原文含未被解析的語音條標籤，
            // 仍要走重解析——否則已落庫為純文字的 [語音條:...] 會永遠以原文顯示。
            if (displayRaw === raw && !hasUnparsedVoiceTag(displayRaw, batch)) {
                projected.push(...batch);
                rememberProjection();
                continue;
            }
            // 新訊息存的時候單換行已經拆成好幾則，舊訊息沒有：照這一輪實際存了幾則決定，舊的不會突然變樣
            const whole = parseAIResponse(displayRaw, []);
            const parsed = batch.length > whole.parts.length ? parseAIResponse(displayRaw, [], { splitLines: true }) : whole;
            const parts = normalizeDisplayParts(parsed.parts);
            // 面板投影到第一條能顯示它的訊息上（拍一拍/通話留痕是系統小字，沒有面板入口）
            const displayMetaIdx = parts.findIndex(canCarryFoldedPanel);
            const storedMeta = batch.find(m => m.statusPanel || m.innerMonologue || m.reasoningText || (m.stateValues && m.stateValues.length > 0));
            let metaProjected = false;
            parts.forEach((part, index) => {
                const base = batch[Math.min(index, batch.length - 1)] || batch[0];
                if (!base) return;
                const sourceId = base.id;
                const id = index < batch.length ? sourceId : `${batch[0].id}__display_${index}`;
                const isMetaSlot = index === displayMetaIdx;
                const statusPanelHere = isMetaSlot ? (parsed.statusPanel || storedMeta?.statusPanel) : undefined;
                // 面板從 storedMeta 挪到了別的槽位，戳要跟著面板走：光靠 ...base 展開會取到
                // 槽位那條訊息的戳（多半是空的），投影后狀態列就退回原生渲染了。
                const statusRegionModeHere = isMetaSlot && statusPanelHere
                    ? (storedMeta?.statusRegionMode ?? base.statusRegionMode)
                    : undefined;
                const innerMonologueHere = isMetaSlot ? (parsed.innerMonologue || storedMeta?.innerMonologue) : undefined;
                const reasoningTextHere = isMetaSlot ? storedMeta?.reasoningText : undefined;
                const stateValuesHere = isMetaSlot ? storedMeta?.stateValues : undefined;
                const freshStateValuesHere = isMetaSlot ? storedMeta?.freshStateValues : undefined;
                if (isMetaSlot && (statusPanelHere || innerMonologueHere || reasoningTextHere || (stateValuesHere && stateValuesHere.length > 0))) {
                    metaProjected = true;
                }
                // 語音條的 mediaData 裡存著播放必需的狀態（synthesizedFromText/voiceDuration），
                // 直接用重解析結果整體替換會把它們丟掉，導致氣泡永遠判定"待重合成"而點不響。
                // 雙方都是語音條時按儲存值打底、重解析欄位覆蓋。
                // 顯示層兜底把純文字重解析成语音條時，base 是文字訊息：同樣以 base 的
                // mediaData 打底（點播後 onUpdate／persist 寫回來的 mediaUrl、
                // synthesizedFromText 才不會在下一次投影時被洗掉），label 等重解析欄位覆蓋。
                const mediaData = part.mediaType === "audio"
                    ? { ...(base.mediaData || {}), ...part.mediaData }
                    : part.mediaData;
                projected.push({
                    ...base,
                    id,
                    content: part.content,
                    mediaType: part.mediaType,
                    mediaData,
                    statusPanel: statusPanelHere,
                    statusRegionMode: statusRegionModeHere,
                    innerMonologue: innerMonologueHere,
                    reasoningText: reasoningTextHere,
                    stateValues: stateValuesHere,
                    freshStateValues: freshStateValuesHere,
                    displayProjected: true,
                    displaySourceId: sourceId,
                });
            });
            // 投影后沒有任何訊息馱面板（比如整段只剩拍一拍/通話留痕）→ 補一條空投影訊息
            if (!metaProjected && storedMeta) {
                projected.push({
                    ...storedMeta,
                    id: `${batch[0].id}__display_meta`,
                    content: "",
                    mediaType: undefined,
                    mediaData: undefined,
                    displayProjected: true,
                    displaySourceId: storedMeta.id,
                });
            }
            rememberProjection();
        }
        projectionCacheRef.current = nextCache;
        return projected;
    }, [dedupedMessages, normalizeDisplayParts, renderDisplayText]);

    // Build a map: startMsgId → { startIdx, endIdx, duration }
    // and a set of all message indices that belong to a voice call group
    const voiceCallGroups = useMemo(() => {
        const groups: { startId: string; startIdx: number; endIdx: number; duration: string; callType: "voice" | "video" }[] = [];
        const memberSet = new Set<number>();

        let i = 0;
        while (i < projectedMessages.length) {
            const msg = projectedMessages[i];
            if (uiRole(msg) !== "system") { i++; continue; }
            // Detect call START precisely: "發起了語音通話" / "發起了視訊通話"
            const isVoiceStart = msg.content.includes("發起了語音通話") || msg.content.includes("发起了语音通话");
            const isVideoStart = msg.content.includes("發起了視訊通話") || msg.content.includes("发起了视频通话");
            if (isVoiceStart || isVideoStart) {
                const callType = isVideoStart ? "video" : "voice";
                const kw = isVideoStart ? "視訊通話" : "語音通話";
                let endIdx = -1;
                let duration = "";
                for (let j = i + 1; j < projectedMessages.length; j++) {
                    if (uiRole(projectedMessages[j]) !== "system") continue;
                    const c = projectedMessages[j].content;
                    // Another call start → separate call, stop
                    if (c.includes("發起了語音通話") || c.includes("发起了语音通话") || c.includes("發起了視訊通話") || c.includes("发起了视频通话")) break;
                    // Call end: 結束通話/拒絕/取消（相容"群語音通話"/"群視訊通話"）
                    if (c.includes(`結束通話了${kw}`) || c.includes(`結束通話了群${kw}`) || c.includes(`拒絕了${kw}`) || c.includes(`拒絕了群${kw}`) || c.includes(`取消了${kw}`) || c.includes(`取消了群${kw}`)) {
                        endIdx = j;
                        // 時長不在 content 裡：結束標記的 content 只有 [我結束通話了語音通話]，
                        // 時長存在結束訊息的 mediaData.callDuration（"MM:SS"），舊寫法永遠抓不到，
                        // 所以膠囊一直不顯示時長。先讀 mediaData，舊格式 content 帶「時長」時再回退。
                        const endMsg = projectedMessages[j];
                        const match = c.match(/時長\s*(\d+:\d+)/);
                        duration = match ? match[1] : (endMsg.mediaData?.callDuration || "");
                        break;
                    }
                }
                if (endIdx > i) {
                    groups.push({ startId: msg.id, startIdx: i, endIdx, duration, callType });
                    for (let k = i; k <= endIdx; k++) memberSet.add(k);
                    i = endIdx + 1;
                    continue;
                }
            }
            i++;
        }
        return { groups, memberSet };
    }, [projectedMessages]);

    // 訊息列的事件處理：沒重畫的列也要拿到最新的處理函式（例如多選模式的判斷），
    // 所以列裡一律呼叫這組固定參照，它再轉給本次渲染的版本。
    const rowEventHandlersRef = useRef({
        handleMessagePointerDown, handleMessagePointerUp, handleMessagePointerCancel, openMessageContextMenu,
        handleApproveMemoryWrite, handleIgnoreMemoryWrite, sendRichMessage,
    });
    useLayoutEffect(() => {
        rowEventHandlersRef.current = {
            handleMessagePointerDown, handleMessagePointerUp, handleMessagePointerCancel, openMessageContextMenu,
            handleApproveMemoryWrite, handleIgnoreMemoryWrite, sendRichMessage,
        };
    });
    const rowEvents = useMemo(() => ({
        handleMessagePointerDown: (e: React.PointerEvent, msgId: string) => rowEventHandlersRef.current.handleMessagePointerDown(e, msgId),
        handleMessagePointerUp: (e: React.PointerEvent) => rowEventHandlersRef.current.handleMessagePointerUp(e),
        handleMessagePointerCancel: () => rowEventHandlersRef.current.handleMessagePointerCancel(),
        openMessageContextMenu: (msgId: string, anchor: ContextMenuAnchor) => rowEventHandlersRef.current.openMessageContextMenu(msgId, anchor),
        handleApproveMemoryWrite: (msg: ChatMessage) => rowEventHandlersRef.current.handleApproveMemoryWrite(msg),
        handleIgnoreMemoryWrite: (msg: ChatMessage) => rowEventHandlersRef.current.handleIgnoreMemoryWrite(msg),
        sendRichMessage: (...args: Parameters<typeof sendRichMessage>) => rowEventHandlersRef.current.sendRichMessage(...args),
    }), []);
    // 長按開選單的那一列每次都重畫（選單裡的處理函式要是最新的）
    const activeRowRenderToken = {};
    // 「昨天 22:58」這類時間標籤隔天要換字
    const chatTimeDayKey = new Date().toDateString();

    const getSelectableStoredMessageId = useCallback((msg: RenderChatMessage): string | null => {
        const id = msg.displaySourceId || msg.id;
        if (!id || id.startsWith("vc-") || isTransientMessage(id)) return null;
        return id;
    }, []);

    const visibleSelectableMessageIds = useMemo(() => {
        const ids: string[] = [];
        const seen = new Set<string>();
        projectedMessages.forEach((msg, idx) => {
            if (voiceCallGroups.memberSet.has(idx)) return;
            const storedId = getSelectableStoredMessageId(msg);
            if (!storedId || seen.has(storedId)) return;
            const displayContent = getMessageDisplayContent(msg);
            if (isHiddenChatFlowMessage(msg, displayContent)) return;
            seen.add(storedId);
            ids.push(storedId);
        });
        return ids;
    }, [getMessageDisplayContent, getSelectableStoredMessageId, projectedMessages, voiceCallGroups.memberSet]);

    const multiDeleteTargetIds = useMemo(() => {
        if (selectedMessageIds.size === 0) return [];
        const storedMessages = loadChatMessages(session.id);
        const storedIndexById = new Map(storedMessages.map((msg, index) => [msg.id, index]));
        const targets = new Set<string>();

        selectedMessageIds.forEach(id => {
            if (storedIndexById.has(id)) targets.add(id);
        });

        for (let i = 0; i < visibleSelectableMessageIds.length - 1; i += 1) {
            const leftId = visibleSelectableMessageIds[i];
            const rightId = visibleSelectableMessageIds[i + 1];
            if (!selectedMessageIds.has(leftId) || !selectedMessageIds.has(rightId)) continue;

            const leftIndex = storedIndexById.get(leftId);
            const rightIndex = storedIndexById.get(rightId);
            if (leftIndex === undefined || rightIndex === undefined || rightIndex <= leftIndex) continue;

            for (let storedIndex = leftIndex + 1; storedIndex < rightIndex; storedIndex += 1) {
                targets.add(storedMessages[storedIndex].id);
            }
        }

        return [...targets];
    }, [selectedMessageIds, session.id, visibleSelectableMessageIds]);

    // 每次重畫都重數一次：確認視窗開著時又來了新訊息，則數要跟著對
    const deletePrompt = (() => {
        if (!deleteRequest) return null;
        const { kind, id } = deleteRequest;
        if (kind === "call") return describeChatDelete(kind, deleteRequest.callMessages?.length ?? 0);
        if (kind === "offline-one" || kind === "offline-below" || kind === "offline-retry") {
            const index = offlineTurns.findIndex(turn => turn.id === id);
            return index < 0 ? null : describeChatDelete(kind, offlineTurns.length - index);
        }
        const targets = listChatMessagesToDelete(id, kind !== "one");
        if (targets.length === 0) return null;
        // 通話裡的訊息收在通話列，不在可選清單裡，但畫面上展開看得到
        const visibleIds = new Set(visibleSelectableMessageIds);
        voiceCallGroups.memberSet.forEach(index => visibleIds.add(getStoredActionMessageId(projectedMessages[index])));
        const hidden = targets.filter(msg => msg.id !== id && !visibleIds.has(msg.id)).length;
        return describeChatDelete(kind, targets.length, hidden);
    })();

    const cancelMultiSelect = useCallback(() => {
        setIsMultiSelectMode(false);
        setSelectedMessageIds(new Set());
        setShowConfirmMultiDelete(false);
    }, []);

    const toggleMultiSelectedMessage = useCallback((messageId: string) => {
        setSelectedMessageIds(prev => {
            const next = new Set(prev);
            if (next.has(messageId)) next.delete(messageId);
            else next.add(messageId);
            return next;
        });
    }, []);

    const startMultiSelectFromMessage = useCallback((msg: RenderChatMessage) => {
        const storedId = getSelectableStoredMessageId(msg);
        if (!storedId) return;
        closeContextMenu();
        setShowEmojiPanel(false);
        setShowStickerPanel(false);
        setShowPlusMenu(false);
        setIsMultiSelectMode(true);
        setSelectedMessageIds(new Set([storedId]));
    }, [getSelectableStoredMessageId]);

    const confirmMultiDelete = useCallback(() => {
        if (multiDeleteTargetIds.length === 0) {
            showChatToast("請選擇要刪除的訊息");
            return;
        }
        setShowConfirmMultiDelete(true);
    }, [multiDeleteTargetIds.length]);

    const handleMultiDeleteConfirmed = () => {
        const targetIds = new Set(multiDeleteTargetIds);
        const targetMessages = loadChatMessages(session.id).filter(msg => targetIds.has(msg.id));
        setShowConfirmMultiDelete(false);
        void deleteWeixinCloudBeforeLocal(targetMessages, () => {
            const deletedCount = deleteChatMessagesByIds(session.id, multiDeleteTargetIds);
            syncMessagesFromStorage();
            cancelMultiSelect();
            if (deletedCount > 0) showChatToast(`已刪除 ${deletedCount} 條歷史`);
        });
    };

    /* Settings panel is rendered as an overlay (not early return) to preserve chat scroll position */

    const jumpToStoredMessage = useCallback((messageId: string) => {
        const allMsgs = loadChatMessages(session.id);
        const targetIndex = allMsgs.findIndex(msg => msg.id === messageId);
        if (targetIndex < 0) return;

        let nextCount = Math.min(INITIAL_LOAD, allMsgs.length);
        while (allMsgs.length - nextCount > targetIndex) {
            nextCount = Math.min(allMsgs.length, nextCount + LOAD_MORE_COUNT);
        }
        const computedStartIndex = Math.max(0, allMsgs.length - nextCount);
        const currentFirstVisibleId = visibleMessagesRef.current.find(msg => !isTransientMessage(msg))?.id;
        const currentStartIndex = currentFirstVisibleId
            ? allMsgs.findIndex(msg => msg.id === currentFirstVisibleId)
            : -1;
        const startIndex = currentStartIndex >= 0
            ? Math.min(computedStartIndex, currentStartIndex)
            : computedStartIndex;
        const nextMessages = allMsgs.slice(startIndex);
        const targetMsg = allMsgs[targetIndex];
        const batchKey = targetMsg?.role === "assistant" && targetMsg.responseBatchId && targetMsg.rawResponseText?.trim()
            ? `${targetMsg.responseRoundId || ""}\x1f${targetMsg.responseBatchId}\x1f${targetMsg.rawResponseText}`
            : "";
        const fallbackMessageId = batchKey
            ? nextMessages.find(msg => (
                msg.role === "assistant" &&
                msg.responseBatchId &&
                msg.rawResponseText?.trim() &&
                `${msg.responseRoundId || ""}\x1f${msg.responseBatchId}\x1f${msg.rawResponseText}` === batchKey
            ))?.id
            : undefined;

        stopLoadMoreAnchorTracking();
        loadMoreScrollRestoreRef.current = null;
        loadingMoreRef.current = false;
        initialScrollVersionRef.current += 1;
        needsInitialScrollRef.current = false;
        pendingSearchJumpRef.current = {
            messageId,
            ...(fallbackMessageId && fallbackMessageId !== messageId ? { fallbackMessageId } : {}),
        };

        const nextHasMore = startIndex > 0;
        visibleMessagesRef.current = nextMessages;
        hasMoreRef.current = nextHasMore;
        setHasMore(nextHasMore);
        setMessages(nextMessages);
    }, [session.id, stopLoadMoreAnchorTracking]);

    // Shared handler: reload messages + re-trigger scroll-to-bottom after call ends
    const returnFromCall = (hide: () => void) => {
        hide();
        setCallMinimized(false);
        needsInitialScrollRef.current = true;
        prevMsgCountRef.current = 0;
        syncMessagesFromStorage();
        triggerReply();
    };

    const editingMessage = editingMessageId ? messages.find(m => m.id === editingMessageId) : null;
    const editingSystemInstruction = editingMessage ? isSystemInstructionMessage(editingMessage) : false;

    // 群聊通話沒有縮小懸浮窗，維持原有的整屏早退渲染
    if (showVoiceCall && session.isGroup && groupCharacters.length > 0) {
        return (
            <GroupCallScreen
                type="voice"
                session={session}
                characters={groupCharacters}
                initiator={callInitiator}
                initiatorName={callInitiatorName}
                onEnd={() => returnFromCall(() => setShowVoiceCall(false))}
            />
        );
    }

    if (showVideoCall && session.isGroup && groupCharacters.length > 0) {
        return (
            <GroupCallScreen
                type="video"
                session={session}
                characters={groupCharacters}
                initiator={callInitiator}
                initiatorName={callInitiatorName}
                onEnd={() => returnFromCall(() => setShowVideoCall(false))}
            />
        );
    }
    // 單聊語音/視訊通話改為在下方主返回內聯渲染（而非提前 return），
    // 這樣縮小為懸浮窗時聊天頁與通話元件可以同時掛載，通話狀態（計時/字幕）不會丟失。

    const chatRoomBackgroundStyle = bgImageResolved ? {
        backgroundColor: "#fff",
        // 讀好圖之後換成短網址，同一張
        backgroundImage: roomPhoto ? `var(--photo-url, url(${bgImageResolved}))` : `url(${bgImageResolved})`,
        backgroundPosition: "center",
        backgroundSize: "cover",
        backgroundRepeat: "no-repeat",
    } : undefined;

    const viewportNode = (
        <div ref={wrapperRef} className={`session-${session.id} chat-room-wrapper chat-viewport page-shell inset-0 flex flex-col z-20`} style={{ display: isActive ? undefined : "none" }} data-kbd-mode={chatViewportMode} {...(chatPortalTarget ? { "data-portal": "" } : {})} {...(bgLoading ? { "data-loading": "" } : {})} {...(bgImageResolved ? { "data-has-bg-image": "" } : {})} {...(showSettings ? { "data-settings-open": "" } : {})} {...(artAllowed ? { "data-room-art": roomPhoto ? "photo" : "" } : {})}>
            {/* Fix D：桌布與互動版面分離。桌布貼 baseline 高度（100lvh），鍵盤開合時位置不動；
                背景圖從 wrapper 的 style 搬到這裡，wrapper 只留主題底色。 */}
            <div className="chat-wallpaper" style={{ ...chatRoomBackgroundStyle }} aria-hidden="true" />
            {/* CSS priority: session > global chat info > homepage appearance CSS. */}
            {globalChatCSS && (
                <SessionCustomCSS css={globalChatCSS} scope={`.session-${session.id}`} />
            )}
            {liveCSS && (
                <SessionCustomCSS css={liveCSS} scope={`.session-${session.id}`} />
            )}

            {/* 全屏特效層（表情雨/禮花），不攔截任何觸控操作 */}
            <ChatScreenEffectOverlay active={activeScreenEffect} onDone={() => setActiveScreenEffect(null)} />
            {/* Header */}
            <header className="page-header chat-room-main-pane" data-ui="header">
                <div className="page-header-safe-area" />
                <div className="page-header-content">
                    <button className="page-back-btn" type="button" onClick={onBack} aria-label="返回">
                        <ChevronLeft size={24} strokeWidth={1.5} />
                    </button>
                    <span className="page-title chat-thread-title">
                        <span className="chat-thread-name">
                            {offlineMode ? "線下 · " : ""}
                            {session.isGroup
                                ? `${session.groupName || "群聊"}(${(session.participantIds?.length || 0) + (session.isSpectator ? 0 : 1)})`
                                : (session.alias || character?.name || `User_${session.contactId.slice(-4)}`)}
                        </span>
                        {!(isGenerating || isOfflineGenerating) && headerPresence && (
                            <span className="chat-typing-indicator chat-presence" data-status={headerPresence.status}>
                                <i className="chat-presence-dot" aria-hidden="true" />
                                {headerPresence.label}{headerPresence.place ? ` · ${headerPresence.place}` : ""}
                            </span>
                        )}
                        {(isGenerating || isOfflineGenerating) && (
                            <span className="chat-typing-indicator">
                                {offlineMode ? "線下生成中" : "對方正在輸入"}<span className="chat-typing-dots"><i/><i/><i/></span>
                            </span>
                        )}
                    </span>
                    <span className="page-header-right">
                        {!session.isGroup && <ListenTogetherChip sessionId={session.id} />}
                        {!session.isGroup && <NowMomentChip characterId={session.contactId} characterName={character?.name || "他"} />}
                        <button className="page-back-btn" type="button" onClick={() => setShowSettings(true)} aria-label="更多">
                            <MoreHorizontal size={22} strokeWidth={1.5} />
                        </button>
                    </span>
                </div>
            </header>
            {!session.isGroup && <ReplyHoldBanner sessionId={session.id} characterId={session.contactId} />}
            <ChatPluginSlot
                name="chat.header"
                slotProps={{ sessionId: session.id, isGroup: !!session.isGroup }}
                className="chat-plugin-header chat-room-main-pane"
            />

            {/* Message List */}
            <div
                ref={scrollRef}
                className="page-body chat-room-main-pane flex flex-col gap-4 chat-scroll-anchored"
                onScroll={(e) => {
                    if (activeMessageId || activeOfflineTarget) closeContextMenu();
                }}
                onPointerDown={(e) => {
                    if (activeMessageId || activeOfflineTarget) closeContextMenu();
                    if (showEmojiPanel) setShowEmojiPanel(false);
                    if (showStickerPanel) setShowStickerPanel(false);
                    if (showPlusMenu) setShowPlusMenu(false);
                }}
            >
                {offlineMode && (
                    <div className="chat-offline-body">
                        {offlineTurns.length === 0 && !pendingOfflineUserText ? (
                            <div className="chat-offline-empty">
                                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0Z" /><circle cx="12" cy="10" r="3" /></svg>
                                線下模式
                            </div>
                        ) : null}
                        {hasMoreOfflineTurns && (
                            <button
                                type="button"
                                className="chat-sys-msg chat-load-more-button"
                                onClick={loadMoreOfflineTurns}
                            >
                                <span>檢視更多線下記錄</span>
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="18 15 12 9 6 15" />
                                </svg>
                            </button>
                        )}
                        {visibleOfflineTurns.map((turn, turnIdx) => {
                            const offlineDisplay = offlineDisplayByTurnId.get(turn.id) ?? getOfflineDisplayText(turn);
                            const assistantHasHtmlPreview = hasOfflineHtmlPreview(offlineDisplay.assistantContent);
                            const prevTime = turnIdx > 0 ? visibleOfflineTurns[turnIdx - 1].createdAt : null;
                            const showTime = !prevTime || shouldShowTimestamp(turn.createdAt, prevTime);
                            return (
                            <Fragment key={turn.id}>
                            {showTime && <div className="chat-offline-time">{formatChatUiTime(turn.createdAt)}</div>}
                            <div className="chat-offline-turn">
                                <div className="chat-offline-entry" data-role="user" style={offlineDisplay.userContent.trim() ? undefined : { display: "none" }}>
                                    {/* 頭像佔位：預設 display:none（見 chat.css），供自定義 CSS 顯示 */}
                                    <div className="chat-offline-avatar" aria-hidden="true">
                                        {effectiveUserAvatar ? <img src={effectiveUserAvatar} alt="" /> : <User size={18} color="var(--c-text)" />}
                                    </div>
                                    <div className="chat-offline-label">你</div>
                                    <div
                                        className="chat-offline-text"
                                        onPointerDown={(e) => { e.stopPropagation(); handleOfflinePointerDown(e, { turnId: turn.id, role: "user" }); }}
                                        onPointerUp={(e) => handleMessagePointerUp(e)}
                                        onPointerCancel={handleMessagePointerCancel}
                                        onPointerLeave={handleMessagePointerCancel}
                                        onPointerMove={(e) => {
                                            if (startPosRef.current) {
                                                const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                            }
                                        }}
                                        onContextMenu={(e) => { e.preventDefault(); openOfflineContextMenu({ turnId: turn.id, role: "user" }, { x: e.clientX, y: e.clientY }); }}
                                        {...(activeOfflineTarget?.turnId === turn.id && activeOfflineTarget.role === "user" ? { "data-active": "" } : {})}
                                    >
                                        {activeOfflineTarget?.turnId === turn.id && activeOfflineTarget.role === "user" && renderOfflineContextMenu(turn, "user")}
                                        <BilingualTextBlock
                                            text={offlineDisplay.userContent}
                                            mode="markdown"
                                            defaultExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                        />
                                    </div>
                                </div>
                                <div className="chat-offline-entry" data-role="assistant">
                                    {/* 頭像佔位：預設 display:none（見 chat.css），供自定義 CSS 顯示 */}
                                    <div className="chat-offline-avatar" aria-hidden="true">
                                        {character?.avatar ? <img src={character.avatar} alt="" /> : <ChatFallbackAvatar />}
                                    </div>
                                    <div className="chat-offline-label-row">
                                        <div className="chat-offline-label">{session.isGroup ? (session.groupName || "群聊") : (character?.name || "對方")}</div>
                                        {assistantHasHtmlPreview ? (
                                            <button
                                                type="button"
                                                className="chat-offline-menu-trigger"
                                                aria-label="線下回覆操作"
                                                title="線下回覆操作"
                                                onPointerDown={(e) => {
                                                    e.stopPropagation();
                                                    handleMessagePointerCancel();
                                                }}
                                                onClick={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    const rect = e.currentTarget.getBoundingClientRect();
                                                    openOfflineContextMenu({ turnId: turn.id, role: "assistant" }, {
                                                        x: rect.left + rect.width / 2,
                                                        y: rect.bottom,
                                                    });
                                                }}
                                            >
                                                <MoreHorizontal size={16} strokeWidth={2} />
                                            </button>
                                        ) : null}
                                    </div>
                                    {/* 思維鏈觸發條（線下模式，Claude app 風格）：優先展示預設格式 <thinking> 解析結果，預設回退模型 API 原生思考 */}
                                    {(turn.thinkingText || turn.reasoningText) && (
                                        <button
                                            type="button"
                                            className="chat-reasoning-trigger"
                                            onClick={(e) => { e.stopPropagation(); setReasoningSheetText(turn.thinkingText || turn.reasoningText || null); }}
                                            aria-label="檢視思考過程"
                                        >
                                            <Clock size={13} strokeWidth={1.8} className="chat-reasoning-trigger-icon" />
                                            <span className="chat-reasoning-trigger-text">{reasoningPreviewLine(turn.thinkingText || turn.reasoningText || "")}</span>
                                            <ChevronRight size={14} strokeWidth={1.8} className="chat-reasoning-trigger-icon" />
                                        </button>
                                    )}
                                    <div
                                        className="chat-offline-text"
                                        onPointerDown={(e) => { e.stopPropagation(); handleOfflinePointerDown(e, { turnId: turn.id, role: "assistant" }); }}
                                        onPointerUp={(e) => handleMessagePointerUp(e)}
                                        onPointerCancel={handleMessagePointerCancel}
                                        onPointerLeave={handleMessagePointerCancel}
                                        onPointerMove={(e) => {
                                            if (startPosRef.current) {
                                                const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                            }
                                        }}
                                        onContextMenu={(e) => { e.preventDefault(); openOfflineContextMenu({ turnId: turn.id, role: "assistant" }, { x: e.clientX, y: e.clientY }); }}
                                        {...(activeOfflineTarget?.turnId === turn.id && activeOfflineTarget.role === "assistant" ? { "data-active": "" } : {})}
                                    >
                                        {activeOfflineTarget?.turnId === turn.id && activeOfflineTarget.role === "assistant" && renderOfflineContextMenu(turn, "assistant")}
                                        <OfflineAssistantTextBlock
                                            text={offlineDisplay.assistantContent}
                                            defaultExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                        />
                                    </div>
                                    {turn.summary.trim() && (
                                        <details className="chat-offline-summary-fold">
                                            {/* 本輪寫進短期記憶的事件摘要：收合顯示，方便核對與編輯 */}
                                            <summary>記憶摘要</summary>
                                            <div className="chat-offline-summary-content">
                                                <BilingualTextBlock
                                                    text={offlineDisplay.summary}
                                                    mode="markdown"
                                                    defaultExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                                />
                                            </div>
                                        </details>
                                    )}
                                </div>
                            </div>
                            </Fragment>
                            );
                        })}
                        {(pendingOfflineUserText || isOfflineGenerating) && (
                            <div className="chat-offline-turn">
                                <div className="chat-offline-entry" data-role="user" style={pendingOfflineUserText ? undefined : { display: "none" }}>
                                    {/* 頭像佔位：預設 display:none（見 chat.css），供自定義 CSS 顯示 */}
                                    <div className="chat-offline-avatar" aria-hidden="true">
                                        {effectiveUserAvatar ? <img src={effectiveUserAvatar} alt="" /> : <User size={18} color="var(--c-text)" />}
                                    </div>
                                    <div className="chat-offline-label">你</div>
                                    <div className="chat-offline-text">
                                        <BilingualTextBlock
                                            text={renderDisplayText(pendingOfflineUserText, 1, true)}
                                            mode="markdown"
                                            defaultExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                        />
                                    </div>
                                </div>
                                {offlineStreamPreview?.content ? (
                                    /* 流式預覽原地長出：與正式劇情正文同結構（頭像/角色名/正文區），
                                       正文用輕量 pre-wrap 渲染（避免每幀 markdown/雙語解析），落庫時原地換成正式排版 */
                                    <div className="chat-offline-entry" data-role="assistant">
                                        <div className="chat-offline-avatar" aria-hidden="true">
                                            {character?.avatar ? <img src={character.avatar} alt="" /> : <ChatFallbackAvatar />}
                                        </div>
                                        <div className="chat-offline-label-row">
                                            <div className="chat-offline-label">{session.isGroup ? (session.groupName || "群聊") : (character?.name || "對方")}</div>
                                        </div>
                                        <div className="chat-offline-text">
                                            <div className="chat-stream-text whitespace-pre-wrap break-words">{offlineStreamPreview.content}</div>
                                            <span className="chat-stream-cursor" aria-hidden="true" />
                                        </div>
                                    </div>
                                ) : (
                                    <div className="chat-offline-generating">
                                        <span>線下回覆產生中</span>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}
                {!offlineMode && hasMore && (
                    <button
                        type="button"
                        className="chat-sys-msg chat-load-more-button"
                        onClick={loadMore}
                    >
                        <span>檢視更多訊息</span>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="18 15 12 9 6 15" />
                        </svg>
                    </button>
                )}
                {!offlineMode && projectedMessages.map((msg, idx) => {
                    // ── Voice call group: collapsed widget ──
                    const vcGroup = voiceCallGroups.groups.find(g => g.startIdx === idx);
                    if (vcGroup) {
                        const isExpanded = expandedVoiceCallIds.has(vcGroup.startId);
                        const groupMessages = projectedMessages.slice(vcGroup.startIdx, vcGroup.endIdx + 1);
                        const chatCount = groupMessages.filter(m => uiRole(m) !== "system").length;
                        return (
                            <div key={`vc-${vcGroup.startId}`} className="flex flex-col gap-2">
                                <div
                                    onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, `vc-${vcGroup.startId}`); }}
                                    onPointerUp={(e) => handleMessagePointerUp(e)}
                                    onPointerCancel={handleMessagePointerCancel}
                                    onPointerLeave={handleMessagePointerCancel}
                                    onPointerMove={(e) => {
                                        if (startPosRef.current) {
                                            const dx = Math.abs(e.clientX - startPosRef.current.x);
                                            const dy = Math.abs(e.clientY - startPosRef.current.y);
                                            if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                        }
                                    }}
                                    onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(`vc-${vcGroup.startId}`, { x: e.clientX, y: e.clientY }); }}
                                    onClick={() => {
                                        if (activeMessageId === `vc-${vcGroup.startId}`) return;
                                        setExpandedVoiceCallIds(prev => {
                                            const next = new Set(prev);
                                            if (next.has(vcGroup.startId)) next.delete(vcGroup.startId);
                                            else next.add(vcGroup.startId);
                                            return next;
                                        });
                                    }}
                                    className="chat-sys-msg flex items-center justify-center gap-[6px] py-[6px] px-[14px] mx-auto rounded-2xl cursor-pointer relative"
                                    {...(activeMessageId === `vc-${vcGroup.startId}` ? { "data-active": "" } : {})}
                                >
                                    {vcGroup.callType === "video" ? (
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                            <path d="M23 7l-7 5 7 5V7z" /><rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                                        </svg>
                                    ) : (
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                                            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
                                        </svg>
                                    )}
                                    <span>{vcGroup.callType === "video" ? "視訊通話" : "語音通話"}{vcGroup.duration ? ` ${vcGroup.duration}` : ""}{chatCount > 0 ? ` · ${chatCount} 則訊息` : ""}</span>
                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                                        className="ui-chevron-down-flip" {...(isExpanded ? { "data-open": "" } : {})}>
                                        <polyline points="6 9 12 15 18 9" />
                                    </svg>
                                    {activeMessageId === `vc-${vcGroup.startId}` && renderDeleteOnlyContextMenu(() => {
                                        setDeleteRequest({ kind: "call", id: vcGroup.startId, callMessages: groupMessages });
                                    })}
                                </div>
                                {isExpanded && (
                                    <div className="chat-vc-group-border">
                                        {groupMessages.map((gMsg) => (
                                            uiRole(gMsg) === "system" ? (
                                                <div key={gMsg.id} className="flex justify-center">
                                                    <div
                                                        onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, gMsg.id); }}
                                                        onPointerUp={(e) => handleMessagePointerUp(e)}
                                                        onPointerCancel={handleMessagePointerCancel}
                                                        onPointerLeave={handleMessagePointerCancel}
                                                        onPointerMove={(e) => {
                                                            if (startPosRef.current) {
                                                                const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                                const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                                if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                                            }
                                                        }}
                                                        onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(gMsg.id, { x: e.clientX, y: e.clientY }); }}
                                                        className="chat-sys-msg relative cursor-pointer"
                                                        {...(activeMessageId === gMsg.id ? { "data-active": "" } : {})}
                                                    >
                                                        {formatSysMsgForUI(gMsg.content, gMsg)}
                                                        {activeMessageId === gMsg.id && renderDeleteOnlyContextMenu(() => handleDeleteMessage(getStoredActionMessageId(gMsg)))}
                                                    </div>
                                                </div>
                                            ) : (
                                                <div key={gMsg.id} className={`flex ${gMsg.role === "user" ? "justify-end" : "justify-start"}`}>
                                                    <div className="flex flex-col min-w-0 max-w-[75%]">
                                                        {session.isGroup && gMsg.role !== "user" && (
                                                            <span className="chat-group-sender-name">{gMsg.senderName || ""}{renderGroupRoleBadge(gMsg.senderCharacterId)}</span>
                                                        )}
                                                        <div
                                                            onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, gMsg.id); }}
                                                            onPointerUp={(e) => handleMessagePointerUp(e)}
                                                            onPointerCancel={handleMessagePointerCancel}
                                                            onPointerLeave={handleMessagePointerCancel}
                                                            onPointerMove={(e) => {
                                                                if (startPosRef.current) {
                                                                    const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                                    const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                                    if (dx > 10 || dy > 10) handleMessagePointerCancel();
                                                                }
                                                            }}
                                                            onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(gMsg.id, { x: e.clientX, y: e.clientY }); }}
                                                            className={`chat-bubble-role-${gMsg.role} py-2 px-3 rounded-md break-words relative cursor-pointer`}
                                                            {...(activeMessageId === gMsg.id ? { "data-active": "" } : {})}
                                                        >
                                                            <BilingualTextBlock
                                                                text={gMsg.displayProjected ? gMsg.content : renderDisplayText(gMsg.content, gMsg.role === "user" ? 1 : 2, false)}
                                                                mode="markdown"
                                                                defaultExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                                            />
                                                            {activeMessageId === gMsg.id && renderBubbleContextMenu(gMsg, { allowMultiSelect: false })}
                                                        </div>
                                                    </div>
                                                </div>
                                            )
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    }

                    // Skip messages that belong to a voice call group (rendered above)
                    if (voiceCallGroups.memberSet.has(idx)) return null;

                    const renderMsg = msg;
                    const isSystemInstruction = isSystemInstructionMessage(renderMsg);
                    const isCompactSystemInstruction = isSystemInstruction && renderMsg.mediaData?.compactSystemInstruction === true;
                    const bubbleDisplayContent = getMessageDisplayContent(renderMsg);
                    let prevVisibleMsg: RenderChatMessage | null = null;
                    for (let prevIdx = idx - 1; prevIdx >= 0; prevIdx -= 1) {
                        if (voiceCallGroups.memberSet.has(prevIdx)) continue;
                        const candidate = projectedMessages[prevIdx];
                        const candidateDisplayContent = getMessageDisplayContent(candidate);
                        if (isHiddenChatFlowMessage(candidate, candidateDisplayContent)) continue;
                        prevVisibleMsg = candidate;
                        break;
                    }
                    const showTime = shouldShowTimestamp(msg.createdAt, prevVisibleMsg?.createdAt ?? null);
                    const isConsecutive = prevVisibleMsg && !showTime && uiRole(prevVisibleMsg) === uiRole(msg) && uiRole(msg) !== "system"
                        && (!session.isGroup || prevVisibleMsg.senderCharacterId === msg.senderCharacterId);
                    // The LINE layout shares a sender label and avatar for up to three
                    // minutes. Keep timestamp separators on their original schedule.
                    const gapMs = prevVisibleMsg && msg.role === "assistant"
                        ? Date.parse(msg.createdAt) - Date.parse(prevVisibleMsg.createdAt) : NaN;
                    const followsSender = !!prevVisibleMsg && !prevVisibleMsg.isRetracted
                        && uiRole(msg) === "assistant" && uiRole(prevVisibleMsg) === "assistant"
                        && (!session.isGroup || (prevVisibleMsg.senderCharacterId === msg.senderCharacterId && prevVisibleMsg.senderName === msg.senderName))
                        && gapMs >= 0 && gapMs <= 3 * 60_000
                        && (isChatVisualMedia(prevVisibleMsg) || !!getMessageDisplayContent(prevVisibleMsg).trim());
                    // Hide bubbles with no visible content (empty text, stripped music tags, etc.)
                    const visibleContent = getChatFlowVisibleContent(renderMsg, bubbleDisplayContent);
                    const isVisualMedia = isChatVisualMedia(renderMsg);
                    const hiddenEmpty = isHiddenChatFlowMessage(renderMsg, bubbleDisplayContent);
                    const hasFoldedPanel = !!(renderMsg.statusPanel || renderMsg.innerMonologue);
                    // 內心卡片只展示本輪實際輸出的狀態值；舊資料沒有 freshStateValues 時回退到合併快照
                    const cardStateValues = msg.freshStateValues ?? msg.stateValues;
                    const isSilentThought = !visibleContent && !renderMsg.mediaType && hasFoldedPanel && msg.role !== "user";
                    const isStandaloneHtmlPreview = !renderMsg.mediaType && isStandaloneHtmlPreviewContent(bubbleDisplayContent);
                    const isMediaBubble = (renderMsg.mediaType && CHAT_MEDIA_BUBBLE_TYPES.has(renderMsg.mediaType)) || isStandaloneHtmlPreview;
                    // Empty bubble: no visible content AND no visual media AND no folded panel.
                    const isEmptyBubble = !isVisualMedia && !visibleContent && uiRole(msg) !== "system" && !hasFoldedPanel;
                    const selectableStoredId = getSelectableStoredMessageId(msg);
                    const isMultiSelectable = isMultiSelectMode && !!selectableStoredId && !hiddenEmpty;
                    const isMultiSelected = !!selectableStoredId && selectedMessageIds.has(selectableStoredId);
                    const blacklistEvent = msg.mediaData?.blacklistEvent;
                    const isBlacklistEventExpanded = Boolean(blacklistEvent && expandedBlacklistEventIds.has(msg.id));
                    const multiSelectWrapperProps = isMultiSelectable ? {
                        onClickCapture: (e: React.MouseEvent) => {
                            e.preventDefault();
                            e.stopPropagation();
                            toggleMultiSelectedMessage(selectableStoredId!);
                        },
                        "data-multi-select": "",
                        ...(isMultiSelected ? { "data-selected": "" } : {}),
                    } : {};

                    // 這一列只在自己的輸入變了才重畫（載入更早的訊息、串流、打字不再重畫整串）。
                    // render 內讀到的值都要列進 deps；事件處理走 rowEvents（永遠呼叫最新版本），
                    // 選單只在被長按的那列出現，那列每次都重畫，選單內的處理函式不會過期。
                    const rowIsActive = activeMessageId === msg.id;
                    const rowDeps = [
                        renderMsg, bubbleDisplayContent, showTime, isConsecutive, followsSender,
                        rowIsActive ? activeRowRenderToken : false,
                        editingMessageId === msg.id, highlightMessageId === msg.id, expandedMonologueId === msg.id,
                        isMultiSelectable, isMultiSelected, isBlacklistEventExpanded, voiceTextIds.has(msg.id),
                        msg.role === "user" && !!replyHold && Date.parse(msg.createdAt) >= replyHold.sinceMs,
                        session.isGroup ? session : null, session.isGroup, session.contactId, session.collapseBilingualTranslation,
                        character, userIdentity, effectiveUserAvatar, groupCharMap, renderDisplayText, showTokenUsage,
                        statusRegionCfg.renderHtml, chatTimeDayKey,
                    ];

                    return (
                        <ChatMessageRow key={msg.id} deps={rowDeps} render={() => (
                        <div key={msg.id} className="flex flex-col gap-4" {...(hiddenEmpty ? { style: { display: "none" } } : {})} {...(isEmptyBubble && renderMsg.reasoningText && !showTime ? { "data-reasoning-only": "" } : {})}>
                            {showTime && (
                                <div className="flex justify-center w-full">
                                    <span className="chat-sys-msg py-[2px] px-2 rounded select-none">
                                        {formatDayStamp(msg.createdAt)}
                                    </span>
                                </div>
                            )}
                            {/* 思維鏈觸發條（Claude app 風格）：點選開啟底部彈窗 */}
                            {renderMsg.reasoningText && msg.role !== "user" && uiRole(msg) !== "system" && (
                                <div className="chat-msg-wrapper" data-role={uiRole(msg)} data-reasoning-row="" style={{ marginBottom: -8 }}>
                                    <div className="w-[40px] shrink-0" />
                                    <button
                                        type="button"
                                        className="chat-reasoning-trigger"
                                        onClick={(e) => { e.stopPropagation(); setReasoningSheetText(renderMsg.reasoningText || null); }}
                                        aria-label="檢視思考過程"
                                    >
                                        <Clock size={13} strokeWidth={1.8} className="chat-reasoning-trigger-icon" />
                                        <span className="chat-reasoning-trigger-text">{reasoningPreviewLine(renderMsg.reasoningText)}</span>
                                        <ChevronRight size={14} strokeWidth={1.8} className="chat-reasoning-trigger-icon" />
                                    </button>
                                </div>
                            )}
                            <div
                                id={`message-${msg.id}`}
                                className="chat-msg-wrapper"
                                data-role={uiRole(msg)}
                                {...(isEmptyBubble && renderMsg.reasoningText ? { "data-reasoning-empty": "" } : {})}
                                {...(isConsecutive ? { "data-consecutive": "" } : {})}
                                data-follow-up={followsSender || undefined}
                                {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                {...(highlightMessageId === msg.id ? { "data-highlight": "" } : {})}
                                {...multiSelectWrapperProps}
                            >
                                {isMultiSelectable && (
                                    <span className="chat-multi-select-check" aria-hidden="true">
                                        {isMultiSelected && <Check size={14} strokeWidth={2.5} />}
                                    </span>
                                )}
                                {uiRole(msg) === "system" ? (
                                    <div
                                        onPointerDown={(e) => { e.stopPropagation(); rowEvents.handleMessagePointerDown(e, msg.id); }}
                                        onPointerUp={(e) => {
                                            const wasLongPress = longPressTriggeredRef.current;
                                            rowEvents.handleMessagePointerUp(e);
                                            if (blacklistEvent && !wasLongPress) {
                                                setExpandedBlacklistEventIds(prev => {
                                                    const next = new Set(prev);
                                                    if (next.has(msg.id)) next.delete(msg.id);
                                                    else next.add(msg.id);
                                                    return next;
                                                });
                                            }
                                        }}
                                        onPointerCancel={rowEvents.handleMessagePointerCancel}
                                        onPointerLeave={rowEvents.handleMessagePointerCancel}
                                        onPointerMove={(e) => {
                                            if (startPosRef.current) {
                                                const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                if (dx > 10 || dy > 10) rowEvents.handleMessagePointerCancel();
                                            }
                                        }}
                                        onContextMenu={(e) => { e.preventDefault(); rowEvents.openMessageContextMenu(msg.id, { x: e.clientX, y: e.clientY }); }}
                                        className={isCompactSystemInstruction
                                            ? "chat-sys-msg break-all max-w-[90%] relative cursor-pointer"
                                            : isSystemInstruction
                                            ? "chat-system-instruction-card relative cursor-pointer"
                                            : `chat-sys-msg break-all max-w-[90%] relative cursor-pointer${blacklistEvent ? " chat-blacklist-event" : ""}${
                                                // 骰子旁白：等骰子落定再淡入，避免劇透點數
                                                msg.content.startsWith("🎲 擲出了") && Date.now() - new Date(msg.createdAt).getTime() < 6000
                                                    ? " dice-aside-reveal"
                                                    : ""
                                            }`}
                                        {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                    >
                                        {isCompactSystemInstruction ? (
                                            <span>{getSystemInstructionDisplayContent(msg.content)}</span>
                                        ) : isSystemInstruction ? (
                                            <SystemInstructionCard content={msg.content} />
                                        ) : msg.mediaType === "memory_write_request" ? (
                                            <MemoryWriteRequestCard
                                                msg={msg}
                                                onApprove={rowEvents.handleApproveMemoryWrite}
                                                onIgnore={rowEvents.handleIgnoreMemoryWrite}
                                            />
                                        ) : blacklistEvent ? (
                                            <div className="chat-blacklist-event-content">
                                                <span className="chat-blacklist-event-summary">
                                                    {blacklistEvent === "block"
                                                        ? `${msg.mediaData?.blacklistCharacterName || character?.name || "對方"}被你拉黑了`
                                                        : `你解除了對${msg.mediaData?.blacklistCharacterName || character?.name || "對方"}的拉黑`}
                                                </span>
                                                {isBlacklistEventExpanded && (
                                                    <span className="chat-blacklist-event-detail">
                                                        <span>時間：{formatChatUiTime(msg.createdAt)}</span>
                                                        <span>{blacklistEvent === "block"
                                                            ? `${msg.mediaData?.blacklistUserName || userIdentity?.name || "使用者"}把${msg.mediaData?.blacklistCharacterName || character?.name || "對方"}私聊拉黑了，${msg.mediaData?.blacklistCharacterName || character?.name || "對方"}發出的訊息會被拒收`
                                                            : `${msg.mediaData?.blacklistUserName || userIdentity?.name || "使用者"}解除了對${msg.mediaData?.blacklistCharacterName || character?.name || "對方"}的私聊拉黑，${msg.mediaData?.blacklistCharacterName || character?.name || "對方"}發出的訊息恢復正常接收`}</span>
                                                    </span>
                                                )}
                                            </div>
                                        ) : (
                                            <>
                                                {msg.mediaType === "poke"
                                                    ? (() => {
                                                        const sender = msg.mediaData?.pokeSender || (msg.role === "user" ? "你" : (character?.name || "對方"));
                                                        const target = msg.mediaData?.pokeTarget || (msg.role === "user" ? (character?.name || "對方") : "你");
                                                        const displaySender = sender === userIdentity?.name ? "你" : sender;
                                                        const displayTarget = target === userIdentity?.name ? "你" : target;
                                                        return `${displaySender} 拍了拍 ${displayTarget}`;
                                                    })()
                                                    : msg.content.startsWith("⚠️") ? <span className="chat-error-text"><ErrorText text={msg.content} /></span> : formatSysMsgForUI(msg.content, msg)}
                                            </>
                                        )}
                                        {activeMessageId === msg.id && renderSystemContextMenu(msg)}
                                    </div>
                                ) : msg.isRetracted ? (
                                    <div
                                        onPointerDown={(e) => { e.stopPropagation(); rowEvents.handleMessagePointerDown(e, msg.id); }}
                                        onPointerUp={(e) => rowEvents.handleMessagePointerUp(e)}
                                        onPointerCancel={rowEvents.handleMessagePointerCancel}
                                        onPointerLeave={rowEvents.handleMessagePointerCancel}
                                        onPointerMove={(e) => {
                                            if (startPosRef.current) {
                                                const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                if (dx > 10 || dy > 10) rowEvents.handleMessagePointerCancel();
                                            }
                                        }}
                                        onContextMenu={(e) => { e.preventDefault(); rowEvents.openMessageContextMenu(msg.id, { x: e.clientX, y: e.clientY }); }}
                                        className="chat-sys-msg mx-auto relative cursor-pointer"
                                        {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                    >
                                        {msg.role === "user" ? "你" : (character?.name || "對方")}收回了一則訊息
                                        {activeMessageId === msg.id && renderDeleteOnlyContextMenu(() => handleDeleteMessage(getStoredActionMessageId(msg)), () => startMultiSelectFromMessage(msg))}
                                    </div>
                                ) : (
                                    <>
                                        {msg.role !== "user" && !isEmptyBubble && (
                                            isSilentThought ? (
                                                /* Silent + inner monologue: no avatar, just heart */
                                                <div
                                                    onPointerDown={(e) => { e.stopPropagation(); rowEvents.handleMessagePointerDown(e, msg.id); }}
                                                    onPointerUp={(e) => rowEvents.handleMessagePointerUp(e)}
                                                    onPointerCancel={rowEvents.handleMessagePointerCancel}
                                                    onPointerLeave={rowEvents.handleMessagePointerCancel}
                                                    onPointerMove={(e) => {
                                                        if (startPosRef.current) {
                                                            const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                            const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                            if (dx > 10 || dy > 10) rowEvents.handleMessagePointerCancel();
                                                        }
                                                    }}
                                                    onContextMenu={(e) => { e.preventDefault(); rowEvents.openMessageContextMenu(msg.id, { x: e.clientX, y: e.clientY }); }}
                                                    onClick={(e) => {
                                                        if (activeMessageId === msg.id) return;
                                                        e.stopPropagation();
                                                        setExpandedThinkingId(prev => prev === msg.id ? null : msg.id);
                                                    }}
                                                    className="chat-monologue-heart flex items-center justify-center shrink-0 w-[40px] h-[24px] relative cursor-pointer"
                                                    title={session.isGroup ? `${msg.senderName || "群成員"}的摺疊狀態` : "檢視摺疊狀態"}
                                                    aria-label={session.isGroup ? `${msg.senderName || "群成員"}的摺疊狀態` : "檢視摺疊狀態"}
                                                    {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                                >
                                                    <span className="chat-monologue-heart ts-18 leading-none inline-block" {...(expandedMonologueId === msg.id ? { "data-active": "" } : {})}><svg viewBox="0 0 16 16" width="18" height="18" style={{display:"block"}}><path d="M8 14s-6-4-6-8c0-2.5 1.5-4 3.5-4 1 0 2 .5 2.5 1.5C8.5 2.5 9.5 2 10.5 2 12.5 2 14 3.5 14 6c0 4-6 8-6 8z" fill="currentColor"/></svg></span>
                                                    {activeMessageId === msg.id && renderDeleteOnlyContextMenu(() => handleDeleteMessage(getStoredActionMessageId(msg)), () => startMultiSelectFromMessage(msg))}
                                                </div>
                                            ) : (
                                                <div className="chat-msg-avatar flex flex-col items-center gap-1 shrink-0">
                                                    {(() => {
                                                        const senderChar = session.isGroup && msg.senderCharacterId
                                                            ? groupCharMap.get(msg.senderCharacterId) || character
                                                            : character;
                                                        return (
                                                            <>
                                                    <div onDoubleClick={() => {
                                                        const targetChar = session.isGroup && msg.senderCharacterId
                                                            ? groupCharMap.get(msg.senderCharacterId) || character
                                                            : character;
                                                        if (targetChar) rowEvents.sendRichMessage("poke", { pokeTarget: targetChar.name });
                                                    }} className="w-[40px] h-[40px] rounded-[20px] bg-[var(--c-input)] overflow-hidden cursor-pointer">
                                                        {senderChar?.avatar ? (
                                                            <img src={senderChar.avatar} className="w-full h-full object-cover" alt="" />
                                                        ) : (
                                                            <ChatFallbackAvatar />
                                                        )}
                                                    </div>
                                                            </>
                                                        );
                                                    })()}
                                                </div>
                                            )
                                        )}
                                        {!isSilentThought && !isEmptyBubble && <div
                                            className={`chat-msg-content-wrap flex flex-col min-w-0 max-w-[70%] ${isStandaloneHtmlPreview ? "chat-msg-content-wrap-html" : ""}`}
                                            {...(isStandaloneHtmlPreview ? { "data-html": "true" } : {})}
                                        >
                                            {session.isGroup && msg.role !== "user" && !followsSender && (
                                                <span className="chat-group-sender-name">{msg.senderName || ""}{renderGroupRoleBadge(msg.senderCharacterId)}</span>
                                            )}
                                            <div
                                            {...(editingMessageId !== msg.id ? {
                                                onPointerDown: (e: React.PointerEvent) => { e.stopPropagation(); rowEvents.handleMessagePointerDown(e, msg.id); },
                                                onPointerUp: (e: React.PointerEvent) => rowEvents.handleMessagePointerUp(e),
                                                onPointerCancel: rowEvents.handleMessagePointerCancel,
                                                onPointerLeave: rowEvents.handleMessagePointerCancel,
                                                onPointerMove: (e: React.PointerEvent) => {
                                                    if (startPosRef.current) {
                                                        const dx = Math.abs(e.clientX - startPosRef.current.x);
                                                        const dy = Math.abs(e.clientY - startPosRef.current.y);
                                                        if (dx > 10 || dy > 10) rowEvents.handleMessagePointerCancel();
                                                    }
                                                },
                                                onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); rowEvents.openMessageContextMenu(msg.id, { x: e.clientX, y: e.clientY }); },
                                            } : {})}
                                            className={`chat-bubble-role-${msg.role} ${isMediaBubble ? "chat-bubble-media" : ""} ${isStandaloneHtmlPreview ? "chat-bubble-html-preview" : ""} ${renderMsg.mediaType === "music_share" ? "chat-bubble-music-share" : ""} ${renderMsg.mediaType === "gift" || renderMsg.mediaType === "image" || isStandaloneHtmlPreview ? "rounded-none" : "rounded-md"} break-words relative cursor-pointer select-none`}
                                            style={isStandaloneHtmlPreview ? STANDALONE_CARD_BUBBLE_STYLE : undefined}
                                            data-ui={msg.role === "user" ? "bubble-user" : "bubble-bot"}
                                            data-msg-id={msg.id}
                                            data-media={renderMsg.mediaType}
                                            {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                            >
                                            {/* Message Actions Popup */}
                                            {activeMessageId === msg.id && renderBubbleContextMenu(msg)}

                                            <MessageBubble
                                                msg={renderMsg}
                                                displayContent={msg.displayProjected ? undefined : bubbleDisplayContent}
                                                charName={character?.name}
                                                userName={userIdentity?.name || "你"}
                                                groupSize={session.isGroup ? (session.participantIds?.length || 0) + (session.isSpectator ? 0 : 1) : undefined}
                                                onShowDetail={setMediaDetailMsg}
                                                characterId={msg.senderCharacterId || session.contactId}
                                                onUpdate={handleBubbleUpdate}
                                                onSystemMessage={handleBubbleSystemMessage}
                                                onMusicPlay={handleBubbleMusicPlay}
                                                onActionSelect={handleBubbleActionSelect}
                                                onMeetingInviteAction={handleBubbleMeetingInvite}
                                                defaultTranslationExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                            />
                                            </div>
                                            <span className={`chat-msg-time-line chat-msg-time-${msg.role}`}>
                                                {msg.role === "user" && (
                                                    <span className="chat-msg-receipt">
                                                        {effectiveUserAvatar && <img className="chat-msg-avatar" src={effectiveUserAvatar} alt="Me" />}
                                                        {!(replyHold && Date.parse(msg.createdAt) >= replyHold.sinceMs) && <span className="chat-msg-read">已讀</span>}
                                                    </span>
                                                )}
                                                <span>{formatBubbleTime(msg.createdAt)}</span>
                                            </span>
                                        </div>}
                                        {msg.role !== "user" && !isSilentThought && !isEmptyBubble && hasFoldedPanel && (
                                            <button
                                                onClick={(e) => { e.stopPropagation(); setExpandedThinkingId(prev => prev === msg.id ? null : msg.id); }}
                                                className="chat-monologue-heart bg-none border-none cursor-pointer p-1 ts-14 leading-none self-end shrink-0 -ml-2"
                                                {...(expandedMonologueId === msg.id ? { "data-active": "" } : {})}
                                                title="檢視摺疊狀態"
                                                aria-label="檢視摺疊狀態"
                                            >
                                                <svg viewBox="0 0 16 16" width="14" height="14" style={{display:"block"}}>
                                                    <path d="M8 14s-6-4-6-8c0-2.5 1.5-4 3.5-4 1 0 2 .5 2.5 1.5C8.5 2.5 9.5 2 10.5 2 12.5 2 14 3.5 14 6c0 4-6 8-6 8z" fill="currentColor"/>
                                                </svg>
                                            </button>
                                        )}
                                        {/* 模擬拉黑：角色訊息被使用者拒收的仿微信紅色感嘆號（角色氣泡右側） */}
                                        {msg.role === "assistant" && !isSilentThought && !isEmptyBubble && msg.status === "rejected" && (
                                            <span
                                                className="chat-msg-rejected-mark"
                                                role="img"
                                                aria-label="訊息已發出，但被對方拒收了"
                                                title="訊息已發出，但被對方拒收了"
                                            >
                                                <svg viewBox="0 0 20 20" width="18" height="18" style={{ display: "block" }}>
                                                    <circle cx="10" cy="10" r="9" fill="#fa5151" />
                                                    <rect x="9" y="4.6" width="2" height="7.4" rx="1" fill="#fff" />
                                                    <circle cx="10" cy="14.9" r="1.15" fill="#fff" />
                                                </svg>
                                            </span>
                                        )}
                                    </>
                                )}
                            </div>
                            {/* 模擬拉黑：拒收提示（仿微信灰字，靠角色一側） */}
                            {msg.role === "assistant" && msg.status === "rejected" && (
                                <div className="chat-msg-rejected-note">訊息已發出，但被對方拒收了</div>
                            )}
                            {/* 本體回覆的實際模型（與選填的 token 數）；舊訊息沒有 meta 就不顯示 */}
                            {msg.role === "assistant" && msg.meta && !session.isGroup && (() => {
                                const usageLine = formatMetaLine(msg.meta, showTokenUsage);
                                return usageLine ? <div className="chat-msg-usage-note">{usageLine}</div> : null;
                            })()}
                            {/* Voice message: text transcription bubble */}
                            {renderMsg.mediaType === "audio" && voiceTextIds.has(msg.id) && renderMsg.mediaData?.label && (
                                <div className={`chat-msg-wrapper`} data-role={uiRole(msg)} style={{ marginTop: -12 }}>
                                    {msg.role !== "user" && <div className="w-[40px] shrink-0" />}
                                    <div className="voice-msg-text-bubble">
                                        <BilingualTextBlock
                                            text={msg.displayProjected ? (renderMsg.mediaData?.label || "") : renderDisplayText(renderMsg.mediaData?.label || "", msg.role === "user" ? 1 : 2, false)}
                                            mode="markdown"
                                            defaultExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                        />
                                    </div>
                                    {msg.role === "user" && <div className="w-[40px] shrink-0" />}
                                </div>
                            )}
                            {/* 狀態列：一律裸渲染，不套便利貼外框（自定義模式下交給使用者的渲染程式碼，
                                否則 [狀態列] 原文直接走 markdown/內聯 HTML，讓 AI 直出的卡片自己當外框）。
                                狀態值跟內心獨白走（留在便利貼裡）；這輪沒有內心獨白時便利貼不出現，
                                數值裸放在狀態列上方。 */}
                            {hasFoldedPanel && expandedMonologueId === msg.id
                                && (renderMsg.statusPanel || (!renderMsg.innerMonologue && cardStateValues && cardStateValues.length > 0)) && (
                                <div className="chat-status-bare">
                                    {!renderMsg.innerMonologue && cardStateValues && cardStateValues.length > 0 && (
                                        <StateValuesPanel stateValues={cardStateValues} />
                                    )}
                                    {renderMsg.statusPanel && (
                                        msg.statusRegionMode === "custom" && statusRegionCfg.renderHtml.trim() ? (
                                            <CustomStatusFrame html={statusRegionCfg.renderHtml} raw={renderMsg.statusPanel} />
                                        ) : (
                                            <BilingualTextBlock text={msg.displayProjected ? renderMsg.statusPanel : renderDisplayText(renderMsg.statusPanel, 6, false)} mode="markdown" defaultExpanded={session.collapseBilingualTranslation !== false ? false : true} />
                                        )
                                    )}
                                </div>
                            )}
                            {/* Inner monologue card (sticky note / journal style) */}
                            {hasFoldedPanel && expandedMonologueId === msg.id && renderMsg.innerMonologue && (
                                <div className="chat-thought-card">
                                    {/* Decorative washi tape */}
                                    <div className="chat-thought-tape-left" />
                                    <div className="chat-thought-tape-right" />
                                    {/* Title */}
                                    <div className="chat-thought-title">
                                        💭 內心獨白
                                    </div>
                                    {/* State values panel */}
                                    {cardStateValues && cardStateValues.length > 0 && (
                                        <StateValuesPanel stateValues={cardStateValues} />
                                    )}
                                    <div className="chat-thought-body">
                                        <BilingualTextBlock text={msg.displayProjected ? renderMsg.innerMonologue : renderDisplayText(renderMsg.innerMonologue, 6, false)} mode="markdown" defaultExpanded={session.collapseBilingualTranslation !== false ? false : true} />
                                    </div>
                                    {/* Signature */}
                                    <div className="chat-thought-sig">
                                        — {session.isGroup ? (msg.senderName || "群成員") : (character?.name || "TA")}
                                    </div>
                                </div>
                            )}
                        </div>
                        )} />
                    );
                })}
                {/* 流式生成預覽：生成中即時顯示原文增量，結束後由正式訊息替換 */}
                {!offlineMode && streamPreview && (
                    <div className="chat-stream-preview" data-ui="stream-preview">
                        {session.isGroup && streamPreview.parts && streamPreview.parts.length > 0 ? (
                            /* 按空行定型：寫完的段落立即成為獨立氣泡（與最終拆條同規則），只有最後一段帶游標打字 */
                            streamPreview.parts.map((part, i) => {
                                const senderChar = groupCharMap.get(part.characterId) || character;
                                const isLastPart = i === (streamPreview.parts?.length ?? 0) - 1;
                                return part.texts.map((segText, j) => {
                                    const isTyping = isLastPart && j === part.texts.length - 1;
                                    return (
                                        <div key={`stream-${part.characterId}-${i}-${j}`} className="chat-msg-wrapper" data-role="assistant">
                                            <div className="chat-msg-avatar flex flex-col items-center gap-1 shrink-0">
                                                <div className="w-[40px] h-[40px] rounded-[20px] bg-[var(--c-input)] overflow-hidden">
                                                    {senderChar?.avatar ? <img src={senderChar.avatar} className="w-full h-full object-cover" alt="" /> : <ChatFallbackAvatar />}
                                                </div>
                                            </div>
                                            <div className="chat-msg-content-wrap flex flex-col min-w-0 max-w-[70%]">
                                                <span className="chat-group-sender-name">{part.characterName}</span>
                                                <div className="chat-bubble-role-assistant chat-stream-bubble break-words rounded-md px-3 py-2">
                                                    {/* 流式預覽用輕量 pre-wrap 渲染：避免每幀跑 markdown/雙語解析導致閃爍卡頓 */}
                                                    <div className="chat-stream-text whitespace-pre-wrap break-words">{segText}</div>
                                                    {isTyping && <span className="chat-stream-cursor" aria-hidden="true" />}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                });
                            })
                        ) : streamPreview.texts && streamPreview.texts.length > 0 ? (
                            streamPreview.texts.map((segText, j) => {
                                const isTyping = j === (streamPreview.texts?.length ?? 0) - 1;
                                return (
                                    <div key={`stream-seg-${j}`} className="chat-msg-wrapper" data-role="assistant">
                                        <div className="chat-msg-avatar flex flex-col items-center gap-1 shrink-0">
                                            <div className="w-[40px] h-[40px] rounded-[20px] bg-[var(--c-input)] overflow-hidden">
                                                {character?.avatar ? <img src={character.avatar} className="w-full h-full object-cover" alt="" /> : <ChatFallbackAvatar />}
                                            </div>
                                        </div>
                                        <div className="chat-msg-content-wrap flex flex-col min-w-0 max-w-[70%]">
                                            <div className="chat-bubble-role-assistant chat-stream-bubble break-words rounded-md px-3 py-2">
                                                {/* 流式預覽用輕量 pre-wrap 渲染：避免每幀跑 markdown/雙語解析導致閃爍卡頓 */}
                                                <div className="chat-stream-text whitespace-pre-wrap break-words">{segText}</div>
                                                {isTyping && <span className="chat-stream-cursor" aria-hidden="true" />}
                                            </div>
                                        </div>
                                    </div>
                                );
                            })
                        ) : null}
                    </div>
                )}
                {/* Scroll anchor: browser keeps this in view when content above changes height */}
                <div style={{ overflowAnchor: 'auto', height: 1 }} />
            </div>

            {/* Input Bar — absolute at bottom, same layer as header */}
            {isMultiSelectMode && !offlineMode && (
                <div className="chat-multi-select-bar chat-room-main-pane" data-ui="multi-select">
                    <button
                        type="button"
                        className="chat-multi-select-icon-btn"
                        onClick={cancelMultiSelect}
                        aria-label="退出多選"
                        title="退出多選"
                    >
                        <X size={20} strokeWidth={1.8} />
                    </button>
                    <div className="chat-multi-select-summary">
                        <strong>已選 {selectedMessageIds.size} 條</strong>
                        <span>
                            {multiDeleteTargetIds.length > selectedMessageIds.size
                                ? `實際刪除 ${multiDeleteTargetIds.length} 條，含隱藏歷史`
                                : `實際刪除 ${multiDeleteTargetIds.length} 條`}
                        </span>
                    </div>
                    <button
                        type="button"
                        className="chat-multi-select-delete-btn"
                        disabled={selectedMessageIds.size === 0 || multiDeleteTargetIds.length === 0}
                        onClick={confirmMultiDelete}
                    >
                        <Trash2 size={18} strokeWidth={1.8} />
                        刪除
                    </button>
                </div>
            )}
            {!isMultiSelectMode && (offlineMode ? (
                <OfflineTextInputBar
                    key={session.id}
                    ref={offlineTextInputRef}
                    isOfflineGenerating={isOfflineGenerating}
                    isSpectator={!!session.isGroup && !!session.isSpectator}
                    showEmojiPanel={showEmojiPanel}
                    enterToSendEnabled={enterToSendEnabled}
                    onToggleOfflineMode={toggleOfflineMode}
                    onCloseEmojiPanel={() => setShowEmojiPanel(false)}
                    onToggleEmojiPanel={() => { setShowEmojiPanel(!showEmojiPanel); setShowStickerPanel(false); setShowPlusMenu(false); }}
                    onSendText={handleOfflineSend}
                    onStopGeneration={clearOfflineGeneration}
                    offlineStyle={!session.isGroup && isAiSelfCharacter(session.contactId) ? null : normalizeOfflineStyle(session.offlineStyle)}
                    onToggleOfflineStyle={toggleOfflineStyle}
                />
            ) : (
            <ChatTextInputBar
                ref={chatTextInputRef}
                characterName={character?.name || "對方"}
                characterId={session.contactId}
	                stickerCharacterIds={session.isGroup ? session.participantIds : undefined}
	                isGroup={!!session.isGroup}
	                isSpectator={!!session.isGroup && !!session.isSpectator}
	                muteUntilMs={session.isGroup && session.groupMutes?.[GROUP_SELF_KEY] ? new Date(session.groupMutes[GROUP_SELF_KEY]).getTime() : 0}
	                isGenerating={isGenerating}
	                theaterMode={theaterMode}
	                enterToSendEnabled={enterToSendEnabled}
	                quotingMessage={quotingMessage}
                showEmojiPanel={showEmojiPanel}
                showStickerPanel={showStickerPanel}
                showPlusMenu={showPlusMenu}
                customPlusActions={customPlusActions}
                onClearQuote={() => setQuotingMessage(null)}
                onToggleOfflineMode={toggleOfflineMode}
                onClosePanels={() => { setShowEmojiPanel(false); setShowStickerPanel(false); setShowPlusMenu(false); }}
	                onToggleEmojiPanel={() => { setShowEmojiPanel(!showEmojiPanel); setShowStickerPanel(false); setShowPlusMenu(false); }}
	                onToggleStickerPanel={() => { setShowStickerPanel(!showStickerPanel); setShowEmojiPanel(false); setShowPlusMenu(false); }}
	                onTogglePlusMenu={() => { setShowPlusMenu(!showPlusMenu); setShowEmojiPanel(false); setShowStickerPanel(false); }}
	                onToggleTheaterMode={toggleTheaterMode}
	                onCloseTheaterMode={closeTheaterMode}
	                onOpenRichModal={(modal) => { setShowPlusMenu(false); setRichModal(modal); }}
                onOpenCustomPlusAction={handleOpenCustomPlusAction}
                onStartVideoCall={() => { cancelFollowUp(session.id); setShowPlusMenu(false); setCallInitiator("user"); setShowVideoCall(true); }}
                onStartVoiceCall={() => { cancelFollowUp(session.id); setShowPlusMenu(false); setCallInitiator("user"); setShowVoiceCall(true); }}
                onSendText={handleSendText}
                onStopGeneration={clearStuckGeneration}
                onTriggerAIResponse={() => { if (!session.isGroup) bypassReplyHoldOnce(session.id); void triggerAIResponse(); }}
                onSendSticker={(name, url) => { setShowStickerPanel(false); sendRichMessage("sticker", { label: name, stickerUrl: url }); }}
            />
            ))}

            {showConfirmMultiDelete && (
                <RoomSheet>
                <ConfirmDialog
                    title="刪除選中訊息？"
                    message={
                        multiDeleteTargetIds.length > selectedMessageIds.size
                            ? `會刪除已選訊息，連同它們之間看不到的紀錄，共 ${multiDeleteTargetIds.length} 則，刪除後無法復原。`
                            : `會刪除已選的 ${multiDeleteTargetIds.length} 則訊息，刪除後無法復原。`
                    }
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel="刪除"
                    cancelLabel="取消"
                    onConfirm={handleMultiDeleteConfirmed}
                    onCancel={() => setShowConfirmMultiDelete(false)}
                />
                </RoomSheet>
            )}

            {deleteRequest && deletePrompt && (
                <RoomSheet>
                <ConfirmDialog
                    title={deletePrompt.title}
                    message={deletePrompt.message}
                    icon={AlertCircle}
                    variant="danger"
                    confirmLabel={deletePrompt.confirmLabel}
                    cancelLabel="取消"
                    onConfirm={handleDeleteConfirmed}
                    onCancel={() => setDeleteRequest(null)}
                />
                </RoomSheet>
            )}

            {/* Settings Panel — portaled outside session-scoped CSS, preserves chat room mount */}
            {showSettings && isActive && wrapperRef.current?.parentElement && createPortal(
                <div className="chat-settings-layer absolute inset-0 z-50" style={settingsViewportStyle}>
                    <ChatSettingsPanel
                        art={artAllowed}
                        photo={roomPhoto ? bgImageResolved : null}
                        session={session}
                        onClose={() => {
                            setShowSettings(false);
                            // Reload messages in case history was cleared
                            syncMessagesFromStorage();
                        }}
                        onJumpToMessage={(messageId) => {
                            setShowSettings(false);
                            jumpToStoredMessage(messageId);
                        }}
                        onToolHistoryCleared={syncMessagesFromStorage}
                        offlineHistoryBusy={isOfflineGenerating}
                        onOfflineHistoryCleared={() => {
                            setOfflineTurns([]);
                            setOfflineVisibleCount(OFFLINE_INITIAL_LOAD);
                            setPendingOfflineUserText("");
                            offlineGenerationInputRef.current = "";
                            setActiveOfflineTarget(null);
                            setContextMenuAnchor(null);
                            setEditingOfflineTarget(null);
                            setEditingOfflineContent("");
                            showChatToast("已清空線下聊天記錄");
                        }}
                        onDeleteFriend={() => onBack()}
                        onSessionDeleted={() => {
                            setShowSettings(false);
                            (onDeleted ?? onBack)();
                        }}
                    />
                </div>,
                wrapperRef.current.parentElement
            )}

            {activeCustomChatPlus && activeCustomChatPlus.presentation === "none" && (
                <div className="chat-custom-app-headless" aria-hidden="true">
                    <CustomAppRunner
                        app={activeCustomChatPlus.app}
                        launchContext={activeCustomChatPlus.launchContext}
                        embedded
                        onClose={() => setActiveCustomChatPlus(null)}
                        onNotice={showChatToast}
                    />
                </div>
            )}

            {activeCustomChatPlus && activeCustomChatPlus.presentation !== "none" && (
                <div
                    className={`chat-custom-app-layer is-${activeCustomChatPlus.presentation}`}
                    role="presentation"
                    onClick={() => setActiveCustomChatPlus(null)}
                >
                    <div
                        className="chat-custom-app-shell"
                        role="dialog"
                        aria-modal="true"
                        aria-label={activeCustomChatPlus.action.label}
                        style={{
                            "--chat-custom-app-panel-height": normalizeCustomPanelHeight(activeCustomChatPlus.action.panelHeight) ?? undefined,
                        } as React.CSSProperties}
                        onClick={event => event.stopPropagation()}
                    >
                        <div className="chat-custom-app-head">
                            <div className="chat-custom-app-title">
                                <span className="chat-custom-app-icon" aria-hidden="true">
                                    {activeCustomChatPlus.app.iconDataUrl ? <img src={activeCustomChatPlus.app.iconDataUrl} alt="" /> : <Blocks size={18} />}
                                </span>
                                <span>{activeCustomChatPlus.action.label}</span>
                            </div>
                            <button
                                type="button"
                                className="chat-custom-app-close"
                                onClick={() => setActiveCustomChatPlus(null)}
                                aria-label="關閉"
                            >
                                <X size={18} strokeWidth={2} />
                            </button>
                        </div>
                        <div className="chat-custom-app-body">
                            <CustomAppForegroundBoundary
                                key={activeCustomChatPlus.app.id}
                                appName={activeCustomChatPlus.app.name}
                                appId={activeCustomChatPlus.app.id}
                                appVersion={activeCustomChatPlus.app.version}
                                manifestId={activeCustomChatPlus.app.manifest?.id}
                                closeLabel="返回聊天"
                                onClose={() => setActiveCustomChatPlus(null)}
                            >
                                <CustomAppRunner
                                    app={activeCustomChatPlus.app}
                                    launchContext={activeCustomChatPlus.launchContext}
                                    embedded
                                    onClose={() => setActiveCustomChatPlus(null)}
                                    onNotice={showChatToast}
                                />
                            </CustomAppForegroundBoundary>
                        </div>
                    </div>
                </div>
            )}

            {/* Rich Media Input Modals */}
            {richModal === "voice_msg" && (
                <VoiceRecordModal
                    characterId={session.contactId}
                    onSend={(text, audioDataUrl) => {
                        setRichModal(null);
                        sendRichMessage("audio", { label: text }, "", audioDataUrl);
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "text_photo" && (
                <TextPhotoModal
                    onSend={(text) => { setRichModal(null); sendRichMessage("image", { label: text }); }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "photo" && (
                <PhotoInputModal
                    onSend={(desc, imageDataUrl) => { setRichModal(null); sendRichMessage("image", { label: desc }, "", imageDataUrl); }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "watch_together" && !session.isGroup && (
                <WatchTogetherView
                    chatSessionId={session.id}
                    characterName={character?.name || "他"}
                    messages={messages}
                    isGenerating={isGenerating}
                    onSendText={(text) => handleSendText(text, { autoReply: true })}
                    onSendImage={(dataUrl) => {
                        // 截圖走原本的圖片訊息（視覺模型看得到），送出後直接請他回
                        const sent = sendRichMessage("image", { label: "影片截圖" }, "", dataUrl);
                        if (sent) void triggerAIResponse();
                        return sent;
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "gift" && (
                <GiftPickerModal
                    gifts={availableShoppingGifts}
                    isGroup={session.isGroup}
                    recipients={groupCharacters}
                    onSend={(gift, recipient) => {
                        const sent = sendShoppingGiftMessage(gift, recipient);
                        if (sent) setRichModal(null);
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "red_packet" && (
                <RedPacketModal
                    mode="red_packet"
                    isGroup={session.isGroup}
                    currencySymbol={resolveSessionCurrency(session).symbol}
                    onSend={(amount, label, count) => {
                        const sent = sendRichMessage("red_packet", { amount, label, status: "pending", count: count || 1 });
                        if (sent) setRichModal(null);
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "transfer_target" && session.isGroup && (
                <TransferTargetModal
                    participants={groupCharacters}
                    onSelect={(char) => {
                        setTransferTarget(char);
                        setRichModal("transfer");
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "transfer" && (
                <RedPacketModal
                    mode="transfer"
                    currencySymbol={resolveSessionCurrency(session).symbol}
                    onSend={(amount, label) => {
                        if (session.isGroup && transferTarget) {
                            const sent = sendRichMessage("transfer", {
                                amount, label, status: "pending",
                                senderName: userIdentity?.name || "你",
                                recipientId: transferTarget.id,
                                recipientName: transferTarget.name,
                            });
                            if (sent) {
                                setRichModal(null);
                                setTransferTarget(null);
                            }
                        } else {
                            const sent = sendRichMessage("transfer", { amount, label, status: "pending" });
                            if (sent) setRichModal(null);
                        }
                    }}
                    onClose={() => { setRichModal(null); setTransferTarget(null); }}
                />
            )}
            {richModal === "location" && (
                <LocationInputModal
                    onSend={(loc) => { setRichModal(null); sendRichMessage("location", { label: loc }); }}
                    onClose={() => setRichModal(null)}
                />
            )}
            {richModal === "system_instruction" && (
                <SystemInstructionModal
                    onSend={(text) => {
                        const sent = sendSystemInstruction(text);
                        if (sent) setRichModal(null);
                    }}
                    onClose={() => setRichModal(null)}
                />
            )}

            {/* 思維鏈底部彈窗（Claude app 風格） */}
            {reasoningSheetText !== null && (
                <RoomSheet>
                <div
                    className="modal-overlay modal-overlay-bottom"
                    data-ui="modal"
                    role="dialog"
                    aria-modal="true"
                    aria-label="思考過程"
                    onClick={() => setReasoningSheetText(null)}
                >
                    <div className="modal-sheet chat-reasoning-sheet" onClick={(e) => e.stopPropagation()}>
                        <div className="chat-reasoning-sheet-handle" />
                        <div className="chat-reasoning-sheet-header">
                            <button
                                type="button"
                                className="chat-reasoning-sheet-close"
                                onClick={handleTranslateReasoning}
                                aria-label={reasoningTranslation ? "隱藏譯文" : "翻譯思考過程"}
                                title={reasoningTranslation ? "隱藏譯文" : "翻譯思考過程"}
                            >
                                {reasoningTranslating
                                    ? <Loader2 size={18} strokeWidth={2} className="animate-spin" />
                                    : <Languages size={18} strokeWidth={2} {...(reasoningTranslation ? { color: "var(--c-icon-active)" } : {})} />}
                            </button>
                            <span className="chat-reasoning-sheet-title">思考過程</span>
                            <button
                                type="button"
                                className="chat-reasoning-sheet-close"
                                onClick={() => setReasoningSheetText(null)}
                                aria-label="關閉"
                            >
                                <X size={18} strokeWidth={2} />
                            </button>
                        </div>
                        <div className="chat-reasoning-sheet-body">
                            {reasoningTranslateError && (
                                <div className="chat-reasoning-translate-error">{reasoningTranslateError}</div>
                            )}
                            {reasoningTranslation && (
                                <div className="chat-reasoning-view-switch">
                                    {([["zh", "中文"], ["orig", "原文"], ["both", "對照"]] as const).map(([mode, text]) => (
                                        <button
                                            key={mode}
                                            type="button"
                                            className="chat-reasoning-view-btn"
                                            {...(reasoningViewMode === mode ? { "data-active": "" } : {})}
                                            onClick={() => setReasoningViewMode(mode)}
                                        >{text}</button>
                                    ))}
                                </div>
                            )}
                            {reasoningTranslation && reasoningViewMode !== "orig" && (
                                <div className={reasoningViewMode === "both" ? "chat-reasoning-translation" : undefined}>
                                    <BilingualTextBlock text={reasoningTranslation} mode="markdown" defaultExpanded />
                                </div>
                            )}
                            {(reasoningViewMode !== "zh" || !reasoningTranslation) && (
                                <BilingualTextBlock text={reasoningSheetText} mode="markdown" defaultExpanded />
                            )}
                        </div>
                    </div>
                </div>
                </RoomSheet>
            )}

            {/* Red Packet / Transfer Detail Modal */}
            {memoryUsageRecord && (
                <MemoryUsageSheet record={memoryUsageRecord} onClose={() => setMemoryUsageRecord(null)} />
            )}
            {mediaDetailMsg && (
                <RoomSheet>
                <MediaDetailModal
                    msg={mediaDetailMsg}
                    userName={userIdentity?.name || "你"}
                    groupSize={session.isGroup ? (session.participantIds?.length || 0) + (session.isSpectator ? 0 : 1) : undefined}
                    onAccept={(updatedMsg, sysText, actionType) => {
                        const walletUpdatedMsg = updatedMsg.role === "assistant"
                            ? creditIncomingMoneyMessage(updatedMsg, actionType)
                            : updatedMsg;
                        setMessages(prev => prev.map(m => m.id === walletUpdatedMsg.id ? walletUpdatedMsg : m));
                        setMediaDetailMsg(null);
                        const claimerN = userIdentity?.name || "你";
                        const ownerN = walletUpdatedMsg.senderName || (walletUpdatedMsg.role === "assistant" ? (character?.name || "對方") : claimerN);
                        const sysMsg = pushChatMessage({
                            sessionId: session.id, role: "user", content: sysText,
                            mediaType: actionType as ChatMessage["mediaType"],
                            ...(session.isGroup ? { mediaData: { claimer: claimerN, owner: ownerN }, senderName: claimerN } : {}),
                        });
                        setMessages(prev => [...prev, sysMsg]);
                    }}
                    onClose={() => setMediaDetailMsg(null)}
                />
                </RoomSheet>
            )}

            {editingOfflineTarget && (
                <RoomSheet>
                <div className="chat-html-overlay" onClick={() => { setEditingOfflineTarget(null); setEditingOfflineContent(""); }}>
                    <div
                        className="g-card room-sheet-panel room-sheet-edit w-[min(84vw,420px)] max-h-[78vh] p-4 flex flex-col gap-3"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex flex-col gap-1">
                                <span className="menu-label">
                                    {editingOfflineTarget.role === "user" ? "編輯線下輸入" : "編輯線下回覆"}
                                </span>
                                <span className="menu-desc !mt-0">
                                    {editingOfflineTarget.role === "user"
                                        ? "儲存後會更新這一輪線下歷史"
                                        : "儲存後會重新解析 content 和摘要，並更新短期記憶事件流"}
                                </span>
                            </div>
                            <button
                                onClick={() => { setEditingOfflineTarget(null); setEditingOfflineContent(""); }}
                                className="ui-bare-btn text-[var(--c-icon)] ts-18 leading-none"
                                type="button"
                            >✕</button>
                        </div>
                        <textarea
                            autoFocus
                            value={editingOfflineContent}
                            onChange={(e) => setEditingOfflineContent(e.target.value)}
                            className="w-full min-h-[220px] max-h-[52vh] resize-none rounded-2xl border border-[var(--c-input-border)] bg-[var(--c-input)] px-4 py-3 ts-14 text-[var(--c-text)] outline-none room-sheet-field"
                        />
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={() => { setEditingOfflineTarget(null); setEditingOfflineContent(""); }}
                                className="ui-btn ui-btn-outline"
                                type="button"
                            >取消</button>
                            <button
                                onClick={handleOfflineEditSave}
                                disabled={!editingOfflineContent.trim()}
                                className="ui-btn ui-btn-primary"
                                type="button"
                            >儲存</button>
                        </div>
                    </div>
                </div>
                </RoomSheet>
            )}

            {editingMessageId && (
                <RoomSheet>
                <div className="chat-html-overlay" onClick={() => { setEditingMessageId(null); setEditingContent(""); }}>
                    <div
                        className="g-card room-sheet-panel room-sheet-edit w-[min(84vw,420px)] max-h-[78vh] p-4 flex flex-col gap-3"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex flex-col gap-1">
                                <span className="menu-label">{editingSystemInstruction ? "編輯系統指令" : "編輯訊息"}</span>
                                <span className="menu-desc !mt-0">{editingSystemInstruction ? "儲存後會按目前位置更新後續上下文" : "儲存後會同步更新聊天記錄和後續上下文"}</span>
                            </div>
                            <button
                                onClick={() => { setEditingMessageId(null); setEditingContent(""); }}
                                className="ui-bare-btn text-[var(--c-icon)] ts-18 leading-none"
                                type="button"
                            >✕</button>
                        </div>
                        <textarea
                            autoFocus
                            value={editingContent}
                            onChange={(e) => setEditingContent(e.target.value)}
                            className="w-full min-h-[180px] max-h-[52vh] resize-none rounded-2xl border border-[var(--c-input-border)] bg-[var(--c-input)] px-4 py-3 ts-14 text-[var(--c-text)] outline-none room-sheet-field"
                        />
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={() => { setEditingMessageId(null); setEditingContent(""); }}
                                className="ui-btn ui-btn-outline"
                                type="button"
                            >取消</button>
                            <button
                                onClick={handleEditMessageSave}
                                disabled={!editingContent.trim()}
                                className="ui-btn ui-btn-primary"
                                type="button"
                            >儲存</button>
                        </div>
                    </div>
                </div>
                </RoomSheet>
            )}

            {(editingResponseBatchId || editingResponseRoundId) && (
                <RoomSheet>
                <div className="chat-html-overlay" onClick={() => { setEditingResponseBatchId(null); setEditingResponseRoundId(null); setEditingResponseContent(""); }}>
                    <div
                        className="g-card room-sheet-panel room-sheet-edit w-[min(84vw,420px)] max-h-[78vh] p-4 flex flex-col gap-3"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex flex-col gap-1">
                                <span className="menu-label">編輯本次回覆</span>
                                <span className="menu-desc !mt-0">儲存後會按新的編輯文本重新拆分這次 AI 回覆</span>
                            </div>
                            <button
                                onClick={() => { setEditingResponseBatchId(null); setEditingResponseRoundId(null); setEditingResponseContent(""); }}
                                className="ui-bare-btn text-[var(--c-icon)] ts-18 leading-none"
                                type="button"
                            >✕</button>
                        </div>
                        <textarea
                            autoFocus
                            value={editingResponseContent}
                            onChange={(e) => setEditingResponseContent(e.target.value)}
                            className="w-full min-h-[220px] max-h-[52vh] resize-none rounded-2xl border border-[var(--c-input-border)] bg-[var(--c-input)] px-4 py-3 ts-14 text-[var(--c-text)] outline-none room-sheet-field"
                        />
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={() => { setEditingResponseBatchId(null); setEditingResponseRoundId(null); setEditingResponseContent(""); }}
                                className="ui-btn ui-btn-outline"
                                type="button"
                            >取消</button>
                            <button
                                onClick={handleEditResponseSave}
                                disabled={!editingResponseContent.trim()}
                                className="ui-btn ui-btn-primary"
                                type="button"
                            >儲存</button>
                        </div>
                    </div>
                </div>
                </RoomSheet>
            )}

            {cloudDeletePending && (
                <RoomSheet>
                <div className="modal-overlay" data-ui="modal" role="alertdialog" aria-modal="true" aria-label="正在刪除雲端記錄">
                    <div className="modal-dialog" data-ui="modal-dialog" onClick={(e) => e.stopPropagation()}>
                        <Loader2 size={30} className="animate-spin text-[var(--c-icon-active)]" />
                        <div className="flex flex-col items-center gap-2 text-center">
                            <h3 className="modal-title">正在刪除雲端記錄</h3>
                            <p className="menu-desc !mt-0">
                                正在刪除 {cloudDeletePending.count} 條微信雲端記錄，請不要關閉頁面。
                            </p>
                            <p className="menu-desc !mt-0">
                                超過 {Math.round(WEIXIN_CLOUD_DELETE_TIMEOUT_MS / 1000)} 秒未完成會自動判定失敗。
                            </p>
                        </div>
                    </div>
                </div>
                </RoomSheet>
            )}

            {imageGenerationFailure && (
                <GeneratedImageErrorDialog
                    message={imageGenerationFailure}
                    onClose={() => setImageGenerationFailure(null)}
                />
            )}

            {/* Chat toast notification (overlay, does not affect layout) */}
            {chatToast && (
                <div className="chat-toast-overlay">
                    <div className="wp-toast chat-toast-floating">
                        {chatToast === "載入音樂中..." ? (
                            <span className="ui-loading-toast-content">
                                <span className="ui-loading-spinner" />
                                <span>{chatToast}</span>
                            </span>
                        ) : chatToast}
                    </div>
                </div>
            )}

            {/* 單聊語音/視訊通話：內聯掛載（而非提前 return），使縮小為懸浮窗時通話元件
                不被解除安裝，計時/字幕等狀態得以保留；元件內部依據 minimized 決定渲染
                全屏介面還是左側懸浮窗 */}
            {/* 通話層掛到聊天室的父容器，脫離 session 自定義 CSS 的作用域。
                這樣使用者美化 header/footer、定位和 z-index 時不會遮擋通話頂欄/底欄。 */}
            {wrapperRef.current?.parentElement && showVoiceCall && character && createPortal(
                <VoiceCallScreen
                    session={session}
                    character={character}
                    initiator={callInitiator}
                    minimized={callMinimized}
                    onMinimize={() => setCallMinimized(true)}
                    onRestore={() => setCallMinimized(false)}
                    onEnd={() => returnFromCall(() => setShowVoiceCall(false))}
                />,
                wrapperRef.current.parentElement,
            )}
            {wrapperRef.current?.parentElement && showVideoCall && character && createPortal(
                <VideoCallScreen
                    session={session}
                    character={character}
                    initiator={callInitiator}
                    minimized={callMinimized}
                    onMinimize={() => setCallMinimized(true)}
                    onRestore={() => setCallMinimized(false)}
                    onEnd={() => returnFromCall(() => setShowVideoCall(false))}
                />,
                wrapperRef.current.parentElement,
            )}

        </div >
    );
    // Fix D：手機版把整間聊天室 portal 到 document.body，脫離 .phone-shell-wrap 的
    // transform containing block；桌機留在殼裡不動。
    if (chatPortalTarget && typeof document !== "undefined") {
        return createPortal(viewportNode, document.body);
    }
    return viewportNode;
}
