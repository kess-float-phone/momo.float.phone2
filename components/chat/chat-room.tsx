"use client";

import { callLineKind, hasOwnPicture, heartsBesideCalls } from "@/lib/call-rows";
import { BackIcon } from "@/components/ui/back-icon";
import { findStickerByName } from "@/lib/sticker-data";
import { findCustomStickerByName } from "@/lib/custom-sticker-storage";
import { ChatThreadName } from "./chat-thread-name";
import { clipText } from "@/lib/clip-text";
import { getChatMessagePreview, loadFollowUpSchedule } from "@/lib/chat-storage";
import { beginRegenerate, finishRegenerate, replyVersionFor, switchReplyVersion, type ReplyVersionView } from "@/lib/reply-versions";
import { VERSION_LOCK_TEXT } from "@/lib/reply-versions-store";
import { noteReplaced } from "@/lib/replaced-replies";
import { noteSaidWake } from "@/lib/said-wake";
import { roundMoney } from "@/lib/number-draft";
import { restoreChatMessages } from "@/lib/chat-storage";
import { saveFutureLetters } from "@/lib/future-letters";
import { useReducer, forwardRef, Fragment, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { ChatSession, ChatMessage, CHAT_APP_SETTINGS_UPDATED_EVENT, CHAT_INITIAL_VISIBLE_MESSAGE_COUNT, CHAT_LOAD_MORE_MESSAGE_COUNT, CHAT_REQUEST_REPLY_EVENT, loadChatAppSettings, loadChatMessages, loadChatContacts, loadChatSessions, saveChatSessions, pushChatMessage, updateChatMessage, deleteChatMessage, deleteChatMessagesFrom, deleteChatMessagesByIds, listChatMessagesToDelete, retractChatMessage, editChatMessage, updateMessageMediaData, replaceResponseBatchWithParts, replaceGroupResponseRound, isReadingDiscussMessage, isSystemInstructionMessage, getSystemInstructionDisplayContent, createResponseBatchId, createResponseRoundId, getLatestStateValues, getLatestCharacterStateValues, compareChatMessages, isSessionStreamingEnabled, resolveChatBackgroundImage, resolveChatUserAvatar } from "@/lib/chat-storage";
import { cleanStreamText, splitStreamPreviewSegments, stripLiteralTexts, stripXmlTagBlocks } from "@/lib/stream-preview";
import { withHiddenBlocksFolded } from "@/lib/hidden-blocks";
import type { StateValue } from "@/lib/chat-storage";
import { parseStateValues, mergeStateValues } from "@/lib/state-value-parser";
import { parseAIResponse, type ParsedMessagePart } from "@/lib/rich-message-parser";
import { withVoiceTone } from "@/lib/voice-tone";
import { isKnownStickerLabel } from "@/lib/sticker-data";
import { translateReasoningText } from "@/lib/reasoning-translate";
import { isReturningToChatInfo } from "@/lib/chat-info-return";
import { findMemoryUsageForMessage, type MemoryUsageRecord } from "@/lib/memory-usage-log";
import { MemoryUsageSheet } from "@/components/memory/memory-usage-sheet";
import { sameRowDeps } from "@/lib/chat-row-deps";
import { CrashBoundary } from "@/components/crash-boundary";
import { installChatDraftKeeper } from "@/lib/chat-draft-keeper";
import { callNoticeText, startsAfterBreak } from "@/lib/call-notice";
import { isCallCancelMarker, isCallPart, rawWithoutCall } from "@/lib/call-marker";
import { holdCallOpening, mayRing } from "@/lib/char-calls";
import { loadFutureLetters, markEnvelopeOpened, type FutureLetter } from "@/lib/future-letters";
import { forgetWithMessages } from "@/lib/forget-with-messages";
import { ForgetMemoriesOption } from "./forget-memories-option";
import { withdrawHisLetters } from "@/lib/his-letters";
import { LetterReader } from "@/components/letters/letter-envelope";
import { settleChatMemory } from "@/lib/chat-memory-settle";
import { isMessageUnsaved } from "@/lib/chat-db";
import { UNSAVED_CHANGED_EVENT } from "@/lib/durable-table";
import { isRepeatedInnerThought } from "@/lib/chat-alive";
import { dropCrossWorldMoneyParts } from "@/lib/real-world/money";
import { requestAutoScheduleSoon } from "@/lib/auto-schedule";
import { MessageBubble, saveVideoMessage, MediaDetailModal, prewarmStickerCache, BilingualTextBlock, isStandaloneHtmlPreviewContent, normalizeTextBubbleContent } from "./message-bubble";
import { GeneratedImageErrorDialog } from "./generated-image-error-dialog";
import { CLOSE_MESSAGE_MENU_EVENT } from "@/lib/chat-menu-event";
import { currencyIconFontRatio, resolveSessionCurrency } from "@/lib/currency";
import { VideoInputModal, type VideoDraft } from "./video-input-modal";
import { PhotoPickModal, PHOTO_PICK_ACCEPT } from "./photo-pick-modal";
import { dropStoredVideo, quotedText, storeSentVideo, videoFrameLimit } from "@/lib/video-clip";
import { TextPhotoModal, VoiceRecordModal, RedPacketModal, LocationInputModal, SystemInstructionModal } from "./rich-input-modals";
import { EmojiPanel, StickerPanel } from "./emoji-panel";
import { StickerSearchSuggest } from "./sticker-search-suggest";
import { StateValuesPanel } from "./state-values-panel";
import { bypassReplyHoldOnce, holdReplyIfNeeded } from "@/lib/reply-hold";
import { ReplyHoldBanner, useReplyHold } from "@/components/chat/reply-hold-banner";
import { assessMood } from "@/lib/mood-tracker";
import { groupExtrasOf, isGroupExtraId, onlyExtraWords, withExtras } from "@/lib/group-extras";
import { senderNameNow } from "@/lib/group-sender-name";
import { claimRedPacket, declineRedPacket, findGroupMoney, findSeenMoney, isRefundStuck, REFUND_STUCK, refundDeletedMoney, retractMessage, settleTransfer } from "@/lib/chat-money";
import { recordCharMoney, recordCharMoneyAction, settleCharWalletSchedule } from "@/lib/char-wallet";
import { usePresence } from "@/components/chat/now-moment-chip";
import { generateChatCompletion, generateOfflineChatCompletion, flattenCompletionResult, ChatEngineError, PARTIAL_REPLY_NOTICE } from "@/lib/chat-engine";
import { explainRequestFailure, formatFailureLine, formatMetaLine, takeResponseMeta } from "@/lib/usage-log";
import { isAiSelfCharacter } from "@/lib/real-world/prompt";
import { meetsOnlyInImagination } from "@/lib/real-world/relationship";
import { REAL_WORLD_UPDATED_EVENT } from "@/lib/real-world/types";
import { normalizeOfflineStyle, OFFLINE_STYLE_LABELS, OFFLINE_STYLE_NOTES, OFFLINE_STYLES, type OfflineStyle } from "@/lib/chat-offline-bridge";
import { recordAiSelfActualModel } from "@/lib/real-world/ai-self-model";
import { splitProseLines } from "@/lib/prose-segments";
import { formatOfflineTurnXml as formatOfflineTurnXmlShared, buildOfflinePromptHistory as buildOfflinePromptHistoryShared } from "@/lib/offline-prompt-builder";
import { getStatusRegionConfig, isCustomStatusRegionActive, STATUS_REGION_UPDATED_EVENT } from "@/lib/chat-status-region";
import { CustomStatusFrame } from "@/components/chat/custom-status-frame";
import { sendBrowserNotification } from "@/lib/browser-notification";
import { addToneSample } from "@/lib/real-world/tone-samples";
import { dispatchChatMessageNotice, noticeText } from "@/lib/chat-notification-events";
import { shouldSendChatInputOnEnter } from "@/lib/chat-input-keyboard";
import { useChatBottomReserve } from "./use-chat-bottom-reserve";
import { ChatFloatingDay, useTodayKey } from "./chat-day";
import { pastSlice, pastWindowAround, widenPastWindow, type PastWindow } from "@/lib/chat-past-window";
import { holdRowPosition, leaveBottom, useKeepBottomOnImageLoad, useScrollElement } from "./scroll-hold";
import { dayStampRows } from "@/lib/chat-day-stamps";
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
import { RewriteReason } from "@/components/ui/rewrite-reason";
import { buildRewriteNote, rejectedReply } from "@/lib/rewrite-note";
import { usePhotoTone } from "./use-photo-tone";
import { useOwnInk } from "@/components/ui/own-css";
import { ROOM_SPOTS, RoomStyleTags, useRoomBack, useRoomStyles } from "./room-own-css";
import { RoomSheet } from "./room-sheet";
import { describeChatDelete, describeLastRetry, retryNeedsConfirm, type ChatDeleteKind } from "@/lib/chat-delete-confirm";
import { deleteWeixinCloudMessagesFromCloud, emitWeixinSyncToast, syncAllWeixinBotRuntimesToCloud } from "@/lib/weixin-cloud-sync";
import { loadApiConfigs, loadBindingConfig, loadPresets, loadRegexes, resolveBinding, resolveUserIdentity, USER_IDENTITIES_UPDATED_EVENT } from "@/lib/settings-storage";
import { generateGroupChatCompletion, generateGroupOfflineChatCompletion, parseGroupChatResponse, buildEditableGroupRoundText } from "@/lib/group-chat-engine";
import { appendChatOfflineTurn, deleteChatOfflineTurn, deleteChatOfflineTurnsFrom, extractThinkingTag, loadChatOfflineTurns, parseOfflineResponse, saveChatOfflineTurns, updateChatOfflineTurn, type ChatOfflineTurn } from "@/lib/chat-offline-storage";
import { applyDisplayRegex, applyEditRegex } from "@/lib/llm-prompt-assembler";
import { scheduleFollowUp, cancelFollowUp, cancelBackgroundGeneration, isBackgroundReplyGenerating, resendTimedWake } from "@/lib/follow-up-service";
import { StarHint } from "@/components/chat/star-hint";
import { isKeyboardAutoSendEnabled } from "@/lib/keyboard-auto-send-config";
import { useKeyboardDismissAutoSend } from "@/components/chat/use-keyboard-dismiss-auto-send";
import { cancelBailoutKey } from "@/lib/push-bailout-client";
import { PENDING_REPLY_PREFIX } from "@/lib/friend-request-engine";
import type { UserIdentity } from "@/components/settings/user-identity";
import { ListenTogetherChip } from "./listen-together-chip";
import { WatchTogetherView } from "./watch-together-view";
import { NowMomentChip } from "./now-moment-chip";
import { AlertCircle, ArrowLeftRight, Blocks, Brain, Check, Copy, FileText, ListChecks, ListX, MessageSquareQuote, MessageSquareWarning, PencilLine, Quote, RotateCcw, Trash2, Undo2, User, ChevronRight, Clapperboard, Clock, Download, Gift, Languages, Loader2, MonitorPlay, MoreHorizontal, X } from "lucide-react";
import { MessageMenu, type MessageMenuItem } from "./message-menu";
import { setDebugChatState } from "@/lib/debug-store";
import { setChatActive } from "@/lib/music-action-queue";
import { getMusicControlBridge, type PlayResult } from "@/lib/music-control-bridge";
import { findPlayableMatch, getNeteaseLyrics, getNeteaseSongDetail } from "@/lib/music-service";
import { LOOKING_UP, toolNotice } from "@/lib/tool-notice";
import { approveMemoryWriteRequest } from "@/lib/tool-executor";
import type { MemoryWriteRequest, ToolResult } from "@/lib/tool-executor";
import { formatBubbleTime, formatChatUiTime, formatDayStamp } from "@/lib/chat-time";
import { muteBeautyPackChat, trackRoomWidth } from "@/lib/chat-room-art";
import { trackBubbleFit } from "@/lib/bubble-fit";
import { trackRoomMotion } from "@/lib/chat-room-motion";
import { parseActionTags } from "@/lib/action-parser";
import { kvGet, kvSet, kvRemove } from "@/lib/kv-db";
import { creditWalletBalance, payErrorHelp, payWithWalletBalance } from "@/lib/wallet-storage";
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
import { throwIfAborted } from "@/lib/abort-utils";
import { projectReplies, type ProjectionCache, type RenderChatMessage } from "@/lib/reply-projection";
import { storedIdOf, withVoiceAudio } from "@/lib/rescued-voice";
import { beginReveal, flushReveal, getRevealingBatches, getRevealState, isRevealing, subscribeReveal, type Reveal } from "@/lib/reveal-queue";
import { askedMessageIds, isCauseDeleted, GENERATION_OTHER_TAB_MESSAGE, GenerationBusyError, beginGenerationRun, claimAcrossTabs, isAccidentalStop } from "@/lib/generation-runs";
import { GENERATION_INPUT_RECOVERED_EVENT, beginGenerationJournal, giveBackInput, peekRecoveredInput, takeRecoveredInput } from "@/lib/generation-journal";
import { GROUP_SELF_KEY, canGroupAdminAct, applyGroupAdminAction, buildGroupAdminNoticeText, getGroupMemberDisplayName, getGroupRole, groupSpeakBlock, isGroupMuted, resolveGroupMemberKeyByName, type GroupAdminAction } from "@/lib/group-admin";
import { pendingMemoryRequests } from "@/lib/memory-request-cards";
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
import { ChatNoticeLine } from "./chat-notice-line";
import { isTechnicalNotice, isTimedNotice, noticeKind, noticeView, staleNotices } from "@/lib/chat-line-notes";
import { copyTextToClipboard } from "@/lib/clipboard";
import { failureDetail, failureToRetry, isReplyFailureLine, openReplyFailures, pushReplyFailure } from "@/lib/reply-failure";

// ── Call system message detection ──────────────────────────
// Call messages are stored with user/assistant role for correct prompt alternation,
// but should render as centered system notifications in the UI.
const CALL_SYS_RE = /\[我(?:向.+)?(?:發起了|发起了|結束通話了|挂断了|掛斷了|拒絕了|拒绝了|取消了)(?:群?(?:語音|语音|視訊|视频|影片)通話)/;
function isCallSysMsg(msg: ChatMessage): boolean {
    return CALL_SYS_RE.test(msg.content);
}
/** Returns the effective UI role: call messages render as "system" regardless of stored role */
/** 紅包和轉帳：文字存在 mediaData.label */
const hasMoneyLabel = (m: ChatMessage) => m.mediaType === "red_packet" || m.mediaType === "transfer";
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
/** 往回跳超過這麼多則，就只畫那一則前後，不從那則一路畫到最新（幾千則手機會卡住） */
const JUMP_MAX_MESSAGE_COUNT = 1000;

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
    if (msg.mediaData?.letterEvent === "wrote") return true;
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
    /** 這次要回她的哪幾句；全被刪掉就不回了 */
    asked?: string[];
    /** 讓背景的追問、定時訊息知道這個聊天室正在回，別同時再送一次 */
    end: () => void;
};

type ActiveOfflineRun = { runId: string; controller: AbortController; startedAt: number; input: string };

type GenerationRunGuard = {
    signal?: AbortSignal;
    isActive?: () => boolean;
    /** 開始等模型的時間：第一則出現前要扣掉已經等過的。每輪出現完就重新算（動作做完還會再等一輪） */
    clock?: { startedAt?: number };
    /** 送出這次請求時他看得到的訊息：收紅包、收轉帳只認這裡面的 */
    seen?: readonly ChatMessage[];
};

type AssistantMessageDraft = Omit<ChatMessage, "id" | "createdAt" | "status"> & { status?: ChatMessage["status"] };

type ManagedGenerationOptions = {
    history: ChatMessage[];
    errorPrefix?: string;
    /** 重試時她寫的「哪裡不對」，只用這一次 */
    rewriteNote?: string;
    onDecline?: () => void | Promise<void>;
};

const EMPTY_GROUP_REPLY_NOTICE = "⚠️ 這次的回覆沒有一段對得上群裡的人，所以沒顯示；原文在「聊天 → 主頁 → 底層呼叫大模型日誌」";
/** 線下那輪結束（成功或失敗）：離開過再回來的畫面靠這個重新載入 */
const OFFLINE_GENERATION_DONE_EVENT = "chat-offline-generation-done";

const CUT_OFFLINE_MESSAGE = "這段沒寫完就停了，先留住前面；可以接著傳「繼續」，或把預設裡的回覆長度上限調高";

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

/** 隔多久算換一段：線下記錄放時間、線上連著說的分組都看這個；線上的日期另外算（dayStampRows） */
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

type ScrollAnchorSnapshot = {
    messageId: string;
    offsetDelta: number;
};

type PendingMessageJump = {
    messageId: string;
    fallbackMessageId?: string;
};

/** 同一次回覆拆成幾則時，畫面上可能只留第一則：回那一則的 id */
function sameReplyId(list: readonly ChatMessage[], target: ChatMessage): string | undefined {
    const keyOf = (msg: ChatMessage) => msg.role === "assistant" && msg.responseBatchId && msg.rawResponseText?.trim()
        ? `${msg.responseRoundId || ""}\x1f${msg.responseBatchId}\x1f${msg.rawResponseText}` : "";
    const key = keyOf(target);
    return key ? list.find(msg => keyOf(msg) === key)?.id : undefined;
}

const TRANSIENT_MESSAGE_PREFIX = "ui-transient-";
const LOOKUP_ROW_ID = `${TRANSIENT_MESSAGE_PREFIX}lookup`;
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
    /** 回傳有沒有放進去（輸入框已經有字就不動） */
    restoreIfEmpty: (text: string) => boolean;
};

function isTransientMessage(msg: Pick<ChatMessage, "id"> | string): boolean {
    return (typeof msg === "string" ? msg : msg.id).startsWith(TRANSIENT_MESSAGE_PREFIX);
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
                <span className="menu-label">{msg.mediaData?.memoryCharacterName || "對方"}想記住這件事</span>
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
                <span className="chat-system-instruction-title">旁白</span>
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

/** 打到一半的字記在聊天室：多選、切換線下時輸入列會整個換掉，收起來前先記著，回來再放回去（送出後是空的，就不會再出現） */
function useKeptDraft(textareaRef: RefObject<HTMLTextAreaElement | null>, draftRef: RefObject<string>) {
    useLayoutEffect(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        if (draftRef.current) {
            ta.value = draftRef.current;
            ta.style.height = "auto";
            ta.style.height = Math.min(ta.scrollHeight, 120) + "px";
        }
        return () => { draftRef.current = ta.value; };
    }, [textareaRef, draftRef]);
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
	onSendSticker: (name: string, url?: string) => boolean | void;
    draftRef: RefObject<string>;
}>(function ChatTextInputBar({
    draftRef,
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
    const [inputText, setInputText] = useState(() => draftRef.current);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    useKeptDraft(textareaRef, draftRef);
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
        if (isGenerating) {
            onStopGeneration();
            return;
        }
        if (inputLocked) return;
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
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" /></svg>, label: "照片", onClick: () => onOpenRichModal("photo") },
        { icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--c-text)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2" /><line x1="7" y1="8" x2="17" y2="8" /><line x1="7" y1="12" x2="14" y2="12" /><line x1="7" y1="16" x2="11" y2="16" /></svg>, label: "描述照片", onClick: () => onOpenRichModal("text_photo") },
        { icon: <AlertCircle size={22} strokeWidth={1.5} color="var(--c-text)" />, label: "旁白", onClick: () => onOpenRichModal("system_instruction") },
        { icon: <Clapperboard size={22} strokeWidth={1.5} color={theaterMode ? "var(--c-icon-active)" : "var(--c-text)"} />, label: "番外模式", active: theaterMode, onClick: onToggleTheaterMode },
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
                    <span className="chat-theater-mode-title">番外模式</span>
                    <button
                        type="button"
                        className="chat-theater-mode-close"
                        onClick={onCloseTheaterMode}
                        aria-label="關閉番外模式"
                        title="關閉番外模式"
                    >
                        <X size={14} strokeWidth={2} />
                    </button>
                </div>
            )}
            {quotingMessage && (
                <div className="chat-quote-bar">
                    <div className="flex-1 ts-12 text-[var(--c-icon)] overflow-hidden text-ellipsis whitespace-nowrap">
                        引用 {quotingMessage.role === "user" ? "你" : characterName}: {clipText(quotedText(quotingMessage), 40)}
                    </div>
                    <button onClick={onClearQuote} className="ui-bare-btn text-[var(--c-icon)] ts-16 leading-none p-[2px]">✕</button>
                </div>
            )}

            {suggestEnabled && (
                <StickerSearchSuggest
                    query={inputText}
                    characterIds={suggestCharacterIds}
                    onSend={(name, url) => {
                        // 沒送成（他正在回）：打到一半的字留著
                        if (onSendSticker(name, url) === false) return;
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
                    ? (isSpectator ? "只圍觀不發言\n按星星續聊" : `禁言中\n剩餘${Math.ceil(muteRemainingMs / 60000)}分鐘`)
                    : (theaterMode ? "寫番外..." : undefined)}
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
                <button data-key="emoji" aria-label="表情" onClick={onToggleEmojiPanel} disabled={inputLocked} className="ui-bare-btn text-[var(--c-text)]" style={inputLocked ? { opacity: 0.35 } : undefined}>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M8 14s1.5 2 4 2 4-2 4-2" /><line x1="9" y1="9" x2="9.01" y2="9" /><line x1="15" y1="9" x2="15.01" y2="9" /></svg>
                </button>
                <button data-key="sticker" aria-label="表情包" onClick={onToggleStickerPanel} disabled={inputLocked} className="ui-bare-btn text-[var(--c-text)]" style={inputLocked ? { opacity: 0.35 } : undefined}>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z" /><polyline points="14 3 14 8 21 8" /><path d="M8 13h0" /><path d="M16 13h0" /><path d="M10 17c.5.3 1.2.5 2 .5s1.5-.2 2-.5" /></svg>
                </button>
                <button data-key="plus" aria-label="更多功能" onClick={onTogglePlusMenu} disabled={inputLocked} className="ui-bare-btn text-[var(--c-text)]" style={inputLocked ? { opacity: 0.35 } : undefined}>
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
                        aria-label={!inputLocked && inputText.trim() ? "傳送並請對方回覆" : "請對方回覆"}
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
                        <div key={`${item.label}-${i}`} role="button" tabIndex={0} onClick={item.onClick} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); item.onClick(); } }} className="chat-plus-menu-item flex flex-col items-center gap-1.5 cursor-pointer" {...(item.active ? { "data-active": "" } : {})}>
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

function onRealWorldChange(changed: () => void) {
    window.addEventListener(REAL_WORLD_UPDATED_EVENT, changed);
    return () => window.removeEventListener(REAL_WORLD_UPDATED_EVENT, changed);
}

/** 線下寫法：按了跳出小選單。選了不收，看得到那句說明；點外面、按 Esc 或再按一次才收 */
function OfflineStyleMenu({ value, disabled, onPick }: { value: OfflineStyle; disabled: boolean; onPick: (style: OfflineStyle) => void }) {
    const [open, setOpen] = useState(false);
    const boxRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const outside = (event: PointerEvent) => { if (!boxRef.current?.contains(event.target as Node)) setOpen(false); };
        const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
        document.addEventListener("pointerdown", outside, true);
        document.addEventListener("keydown", escape);
        return () => { document.removeEventListener("pointerdown", outside, true); document.removeEventListener("keydown", escape); };
    }, [open]);
    const shown = open && !disabled;
    return (
        <div className="chat-offline-style" ref={boxRef}>
            <button type="button" className="chat-offline-style-toggle" onClick={() => setOpen(shown ? false : true)} disabled={disabled}
                aria-haspopup="menu" aria-expanded={shown} aria-label={`線下寫法：${OFFLINE_STYLE_LABELS[value]}`} title="線下寫法">
                {OFFLINE_STYLE_LABELS[value]}
            </button>
            {shown && (
                <div className="chat-offline-style-menu" role="menu" aria-label="線下寫法">
                    {OFFLINE_STYLES.map(id => (
                        <button key={id} type="button" role="menuitemradio" aria-checked={id === value} onClick={() => onPick(id)}>{OFFLINE_STYLE_LABELS[id]}</button>
                    ))}
                    <p className="style-note" aria-live="polite">{OFFLINE_STYLE_NOTES[value]}</p>
                </div>
            )}
        </div>
    );
}

/** 還沒寫過線下的空白畫面：可以寫什麼、下面那兩顆是什麼。寫了就不在 */
function OfflineIntro({ characterId, group, spectator, style }: { characterId: string; group: boolean; spectator: boolean; style: OfflineStyle | null }) {
    const who = group ? "他們" : "他";
    // 聊天室一直掛著：在別處選好了，這一行要跟著消失
    const imagined = useSyncExternalStore(onRealWorldChange, () => !group && meetsOnlyInImagination(characterId), () => false);
    return (
        <div className="chat-offline-intro">
            {!spectator && <p>寫你在做什麼、說了什麼，{who}會接著寫</p>}
            {style && <p>「{OFFLINE_STYLE_LABELS[style]}」{OFFLINE_STYLE_NOTES[style]}，按一下可以換</p>}
            <p>
                按
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z" />
                    <path d="M8 9h8" />
                    <path d="M8 13h5" />
                </svg>
                回到傳訊息
            </p>
            {/* 放不下就在逗號後面換行 */}
            {imagined && <p><span>還沒選能不能見面，</span><span>他會寫成想像</span></p>}
        </div>
    );
}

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
    onPickOfflineStyle: (style: OfflineStyle) => void;
    draftRef: RefObject<string>;
}>(function OfflineTextInputBar({
    draftRef,
    offlineStyle,
    onPickOfflineStyle,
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
    const [inputText, setInputText] = useState(() => draftRef.current);
    const inputTextRef = useRef(inputText);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    useKeptDraft(textareaRef, draftRef);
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
            if (inputTextRef.current.trim()) return false;
            setTextAndResize(text);
            return true;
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
                {offlineStyle && <OfflineStyleMenu value={offlineStyle} disabled={isOfflineGenerating} onPick={onPickOfflineStyle} />}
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
    // 正在看很久以前的那一段；messages 照舊是最新的那幾則，收發訊息、生成都不受影響
    const [past, setPast] = useState<PastWindow | null>(null);
    const [stickerReady, setStickerReady] = useState(false);
    const [character, setCharacter] = useState<Character | null>(() => {
        const chars = loadCharacters();
        return chars.find(c => c.id === session.contactId) || null;
    });
    const [isGenerating, setIsGenerating] = useState(false);
    // 字都收到了，正在一則則出現：這時可以傳新訊息，剩下的會先放完
    const revealState = useSyncExternalStore(subscribeReveal, () => getRevealState(session.id), () => undefined);
    // 還在一則則出現的是哪幾批。跟訊息一樣用 state：最後一則和「放完了」照順序進來，中間不會少一則
    const [liveBatches, setLiveBatches] = useState(() => getRevealingBatches(session.id));
    useEffect(() => {
        const sync = () => setLiveBatches(getRevealingBatches(session.id));
        sync();
        return subscribeReveal(sync);
    }, [session.id]);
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
    const [showSettings, setShowSettings] = useState(() => isReturningToChatInfo(session.id));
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
    const draftRef = useRef("");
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
    // 使用者自己的樣式加權蓋在新版上，沒設的照新版（components/chat/room-own-css.tsx）
    const roomStyles = useRoomStyles([globalChatCSS, liveCSS], active);
    const [bgImageResolved, setBgImageResolved] = useState<string | null>(null);
    const [bgLoading, setBgLoading] = useState(!!effectiveBackgroundImage);
    const wrapperRef = useRef<HTMLDivElement>(null);
    const chatPortalTarget = useChatPortalTarget();
    // 自己放了背景圖：背景用使用者的圖，其他照天空版（styles/chat-photo-art.css）；圖找不到就回到天空
    const ownPhoto = !!effectiveBackgroundImage && (bgLoading || !!bgImageResolved);
    const cssPhoto = useRoomBack(wrapperRef, roomStyles.text, ownPhoto, chatPortalTarget);
    const roomPhoto = ownPhoto || !!cssPhoto;
    const roomArt = !roomPhoto;
    useOwnInk(wrapperRef, roomStyles.text, ROOM_SPOTS, `${Boolean(chatPortalTarget)}${messages.length > 0}`);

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
        let left = false;
        import("@/lib/chat-asset-storage").then(({ getChatImageFromIndexedDB }) => {
            getChatImageFromIndexedDB(effectiveBackgroundImage).then(dataUrl => {
                if (left) return; // 又換了一張：晚讀到的這張不要
                setBgImageResolved(dataUrl || null); // 找不到就回到沒有背景圖，不留著上一張
                setBgLoading(false);
            });
        });
        return () => { left = true; };
    }, [effectiveBackgroundImage]);

    // Message Actions state
    const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
    const [isMultiSelectMode, setIsMultiSelectMode] = useState(false);
    const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(new Set());
    const [showConfirmMultiDelete, setShowConfirmMultiDelete] = useState(false);
    // 刪除／刪除以下／重試以下：先記著要刪哪則，確認視窗按下去才真的刪
    /** 刪除確認裡勾了「相關的記憶也一起忘掉」；每次都從不勾開始 */
    const [forgetToo, setForgetToo] = useState(false);
    /** 重試時寫的「哪裡不對」：照那則記著，沒重寫成時還在；只放記憶體，不存 */
    const rewriteDraftsRef = useRef(new Map<string, string>());
    const [rewriteReason, setRewriteReason] = useState("");
    const [deleteRequest, setDeleteRequest] = useState<{ kind: ChatDeleteKind; id: string; callMessages?: ChatMessage[] } | null>(null);
    const [expandedMonologueId, setExpandedThinkingId] = useState<string | null>(null);
    // 最下面那則按愛心展開時，卡片會整張長在輸入列後面，看起來像按了沒反應：往上帶到看得見
    useEffect(() => {
        if (!expandedMonologueId) return;
        const frame = requestAnimationFrame(() => {
            const box = scrollRef.current;
            const card = [...(box?.querySelectorAll(".chat-thought-card, .chat-status-bare") ?? [])].at(-1);
            if (!box || !card) return;
            const view = box.getBoundingClientRect();
            const rect = card.getBoundingClientRect();
            const inputTop = wrapperRef.current?.querySelector('[data-ui="input"]')?.getBoundingClientRect().top ?? view.bottom;
            const hidden = rect.bottom + 12 - Math.min(view.bottom, inputTop);
            if (hidden > 0) box.scrollTop += Math.min(hidden, Math.max(0, rect.top - view.top - 120));
        });
        return () => cancelAnimationFrame(frame);
    }, [expandedMonologueId]);
    // 思維鏈底部彈窗：存當前檢視的 reasoning 文本，null = 關閉
    const [reasoningSheetText, setReasoningSheetText] = useState<string | null>(null);
    const reasoningSheetRef = useRef<string | null>(null);
    reasoningSheetRef.current = reasoningSheetText;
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
        if (reasoningTranslation) { setReasoningTranslation(null); setReasoningTranslateError(null); setReasoningViewMode("both"); return; }
        setReasoningTranslating(true);
        setReasoningTranslateError(null);
        const stale = () => reasoningSheetRef.current !== reasoningSheetText; // 等的時候換看別則了
        try {
            const result = await translateReasoningText(reasoningSheetText);
            if (stale()) return;
            if (result.content) {
                setReasoningTranslation(result.content);
                setReasoningViewMode("both");
                if (result.cut) setReasoningTranslateError("譯文可能沒寫完；收起來再按一次翻譯，會重翻（再算一次）");
            }
            else setReasoningTranslateError(result.error || "翻譯失敗，請重試");
        } catch {
            if (!stale()) setReasoningTranslateError("翻譯失敗，請重試");
        } finally {
            if (!stale()) setReasoningTranslating(false);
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
    // 美化包的聊天樣式全是 !important，聊天室開著時先讓它停手，離開再放回去
    useLayoutEffect(() => {
        if (active !== false) return muteBeautyPackChat();
    }, [active]);
    usePhotoTone(wrapperRef, ownPhoto ? bgImageResolved : cssPhoto, ":scope > .chat-wallpaper", chatPortalTarget);
    // 泡泡最寬到哪裡照聊天室寬度算。先行內掛、再搬到 body 時節點會重建，跟著重掛
    useLayoutEffect(() => {
        if (!roomArt || active === false || !wrapperRef.current) return;
        return trackRoomWidth(wrapperRef.current);
    }, [roomArt, active, chatPortalTarget]);
    // 換行的泡泡縮到最長那一行，右邊不留空。線上、線下換頁時清單會換掉，跟著重掛
    useLayoutEffect(() => {
        const list = wrapperRef.current?.querySelector<HTMLElement>(":scope > .page-body");
        if (active === false || offlineMode || !list) return;
        return trackBubbleFit(list);
    }, [active, offlineMode, chatPortalTarget]);
    // 新訊息進場、送出的動效
    useEffect(() => {
        if (active === false || !wrapperRef.current) return;
        return trackRoomMotion(wrapperRef.current);
    }, [active, chatPortalTarget]);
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
    };

    useEffect(() => {
        const close = () => { setActiveMessageId(null); setActiveOfflineTarget(null); };
        window.addEventListener(CLOSE_MESSAGE_MENU_EVENT, close);
        return () => window.removeEventListener(CLOSE_MESSAGE_MENU_EVENT, close);
    }, []);

    const openMessageContextMenu = (msgId: string, _anchor?: ContextMenuAnchor) => {
        // 要改、要重試、要刪：先把還沒出現的放完，才不會改完又冒出來
        void flushReveal(session.id);
        setActiveOfflineTarget(null);
        setActiveMessageId(msgId);
    };

    const openOfflineContextMenu = (target: OfflineActionTarget, _anchor?: ContextMenuAnchor) => {
        setActiveMessageId(null);
        setActiveOfflineTarget(target);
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

    const resumePendingReply = useCallback(() => {
        if (!pendingReplyRequestRef.current) return;
        pendingReplyRequestRef.current = false;
        setTimeout(() => window.dispatchEvent(new CustomEvent(CHAT_REQUEST_REPLY_EVENT, { detail: { source: "queued", sessionId: session.id } })), 0);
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
                resumePendingReply();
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
                resumePendingReply();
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
            const input = peekRecoveredInput(`offline:${session.id}`);
            // 輸入框裡已經有新寫的：舊的先留著，等新的送出、框空了再放回來
            if (!input || !offlineTextInputRef.current.restoreIfEmpty(input)) return;
            takeRecoveredInput(`offline:${session.id}`);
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

    const [charactersRevision, setCharactersRevision] = useState(0);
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
        // charactersRevision：角色改名、換頭像時重讀，每一列也跟著重畫
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session.isGroup, session.participantIds, charactersRevision]);

    // Flat array of group characters for components that need it
    const groupCharacters = useMemo(() => [...groupCharMap.values()], [groupCharMap]);
    /** 群裡這句是誰說的：路人用他自己的頭像，不能拿角色的來頂 */
    const groupSpeakerOf = (id: string, name?: string): { name: string; avatar?: string | null } | undefined => {
        if (!isGroupExtraId(id)) return groupCharMap.get(id) || character || undefined;
        return groupExtrasOf(session).find(item => item.id === id) ?? { name: name || "路人" };
    };
    const groupCharacterNames = useMemo(() => groupCharacters.map(item => item.name).filter(Boolean).join("、"), [groupCharacters]);

    const activeRegexes = useMemo<RegexConfig[]>(() => {
        const bindings = loadBindingConfig();
        const activeSlot = resolveBinding(bindings, session.isGroup ? undefined : session.contactId, session.isGroup ? "group_chat" : "chat");
        const allRegexes = loadRegexes();
        return (activeSlot.regexIds || [])
            .map(id => allRegexes.find(regex => regex.id === id))
            .filter((regex): regex is RegexConfig => Boolean(regex));
    }, [regexRevision, session.contactId, session.isGroup]);

    /** 「＋」的照片：按下去直接開手機的選單，選好才開視窗 */
    const mediaPickRef = useRef<HTMLInputElement>(null);
    const [pickedMedia, setPickedMedia] = useState<File[]>([]);
    const closeMediaPick = () => { setPickedMedia([]); setRichModal(null); };
    const takePickedMedia = (files: File[]) => {
        if (!files.length) return;
        setPickedMedia(prev => [...prev, ...files]);
        setRichModal("photo");
    };
    const pickedPhotos = useMemo(() => pickedMedia.filter(file => !file.type.startsWith("video/")), [pickedMedia]);
    const pickedVideos = useMemo(() => pickedMedia.filter(file => file.type.startsWith("video/")), [pickedMedia]);

    const videoApi = useMemo(() => {
        if (richModal !== "photo") return null;
        const slot = resolveBinding(loadBindingConfig(), session.isGroup ? undefined : session.contactId, session.isGroup ? "group_chat" : "chat");
        return loadApiConfigs().find(item => item.id === slot.apiConfigId) ?? null;
    }, [richModal, session.contactId, session.isGroup]);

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
            setCharactersRevision(value => value + 1);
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
        setPast(null);
        setOfflineMode(kvGet(CHAT_OFFLINE_MODE_PREFIX + session.id) === "1");
        setOfflineVisibleCount(OFFLINE_INITIAL_LOAD);
        offlineTextInputRef.current?.clear();
        // 離開聊天室時線下那輪還在寫：回來照樣顯示生成中，不能再送一次
        const offlineRunning = activeOfflineGenerationRuns.get(session.id);
        setPendingOfflineUserText(offlineRunning?.input ?? "");
        setIsOfflineGenerating(Boolean(offlineRunning));
        setActiveOfflineTarget(null);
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
    const loadMoreHoldRef = useRef<(() => void) | null>(null);
    const pendingSearchJumpRef = useRef<PendingMessageJump | null>(null);
    const searchJumpHighlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const stopLoadMoreAnchorTracking = useCallback(() => {
        loadMoreHoldRef.current?.();
        loadMoreHoldRef.current = null;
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

        // 上面的照片是晚一點才讀出來、才撐開的：一直對著同一則，直到她自己捲動
        loadMoreHoldRef.current?.();
        loadMoreHoldRef.current = holdRowPosition(el, target, () => { if (loadMoreAnchorRef.current === anchor) restoreScrollAnchor(anchor); }, stopLoadMoreAnchorTracking);
    }, [restoreScrollAnchor, stopLoadMoreAnchorTracking]);

    // 看著的那一段每次都從存著的拿：改字、刪除、回應表情跟著變
    const pastView = useMemo(() => past && pastSlice(loadChatMessages(session.id), past),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [messages, past, session.id]);
    const shownMessages = pastView?.messages ?? messages;
    const viewingPast = pastView !== null;

    /** 上下要多出訊息之前，記住現在看到哪一則 */
    const holdScrollPlace = useCallback(() => {
        stopLoadMoreAnchorTracking();
        const el = scrollRef.current;
        if (!el) return;
        leaveBottom(el);
        loadMoreAnchorRef.current = captureScrollAnchor();
        loadMoreScrollRestoreRef.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
    }, [captureScrollAnchor, stopLoadMoreAnchorTracking]);

    const widenPast = (side: "older" | "newer") => {
        if (!past) return;
        const next = widenPastWindow(loadChatMessages(session.id), past, side, LOAD_MORE_COUNT);
        if (!next) return;
        holdScrollPlace();
        setPast(next);
    };

    const backToLatest = useCallback(() => {
        stopLoadMoreAnchorTracking();
        loadMoreScrollRestoreRef.current = null;
        needsInitialScrollRef.current = true;
        isNearBottomRef.current = true;
        setPast(null);
    }, [stopLoadMoreAnchorTracking]);

    // 往下看到最新一則、或後面的都刪掉了：接回平常的樣子，停在原地
    useLayoutEffect(() => {
        if (!past || pastView?.hasNewer) return;
        if (pastView) {
            holdScrollPlace();
            isNearBottomRef.current = false;
            visibleMessagesRef.current = pastView.messages;
            hasMoreRef.current = pastView.hasOlder;
            setHasMore(pastView.hasOlder);
            setMessages(pastView.messages);
        } else needsInitialScrollRef.current = true;
        setPast(null);
    }, [holdScrollPlace, past, pastView]);

    // 她送出新的一則：帶回最新，看得到自己剛傳的
    const lastOwnId = useMemo(() => [...messages].reverse().find(msg => msg.role === "user" && !isTransientMessage(msg))?.id, [messages]);
    const seenOwnIdRef = useRef(lastOwnId);
    useLayoutEffect(() => {
        if (!lastOwnId || seenOwnIdRef.current === lastOwnId) return;
        seenOwnIdRef.current = lastOwnId;
        if (past) backToLatest();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [lastOwnId]);

    const loadMore = useCallback(() => {
        if (!hasMore || loadingMoreRef.current) return;
        holdScrollPlace();
        loadingMoreRef.current = true;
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
    }, [hasMore, holdScrollPlace, messages.length, session.id, stopLoadMoreAnchorTracking]);
    // useLayoutEffect: runs synchronously after DOM mutation, before browser paint
    // Prevents flash of wrong scroll position, works reliably under transform: scale()
    const displayMessages = useMemo(() => {
        return [...shownMessages, ...(viewingPast ? [] : transientMessages)]
            .map((msg, index) => ({ msg, index }))
            .sort((a, b) => {
                const orderDiff = compareChatMessages(a.msg, b.msg);
                return orderDiff !== 0 ? orderDiff : a.index - b.index;
            })
            .map(item => item.msg);
    }, [shownMessages, transientMessages, viewingPast]);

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
                leaveBottom(el);
                // 直接到位：慢慢捲的途中圖片一讀好，會被當成還停在最底、又拉回最新一則
                scrollElementWithinContainer(el, target, { block: "center" });
                loadMoreAnchorRef.current = { messageId: targetId, offsetDelta: target.offsetTop - el.scrollTop };
                watchLoadMoreAnchorImages(loadMoreAnchorRef.current);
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
            // 圖片晚點才讀出來時，由 useKeepBottomOnImageLoad 跟著停在最底；她往上捲就不再拉回來
            el.scrollTop = el.scrollHeight;
        } else if (displayMessages.length > prevMsgCountRef.current && el && (isNearBottomRef.current || displayMessages.slice(prevMsgCountRef.current).some(msg => msg.role === "user"))) {
            // 她正往上看舊的：他傳來新的也停在原地；她自己送出的照樣帶到最下面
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
    const scrollElement = useScrollElement(scrollRef);
    useKeepBottomOnImageLoad(scrollElement);
    const isNearBottomRef = useRef(true);
    useEffect(() => {
        const el = scrollElement;
        if (!el) return;
        const onScroll = () => {
            // 距底部 < 120px 視為"在底部附近"；使用者上翻即停用自動跟隨
            isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        };
        el.addEventListener("scroll", onScroll, { passive: true });
        return () => el.removeEventListener("scroll", onScroll);
    }, [scrollElement]);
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
        if ((!streamPreview && !offlineStreamPreview) || viewingPast) return;
        followStreamScroll();
    }, [viewingPast, streamPreview, offlineStreamPreview, offlineMode, followStreamScroll]);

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
                setCallInitiatorName(detail.characterName || ""); // 桌面橫幅接聽的群來電，帶著誰打的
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

    /** seen：送出這次請求時他看得到的訊息。等回覆時才來的不收，收回的也不換成別筆 */
    const handleAIMediaAction = (actionType: string, charN: string, userN: string, seen: readonly ChatMessage[] = messages): boolean => {
        const targetMediaType = actionType.includes("payment_request")
            ? "payment_request"
            : actionType.includes("red_packet") ? "red_packet" : "transfer";
        const targetMsg = findSeenMoney(seen, session.id, targetMediaType);
        if (!targetMsg) return false;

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
            const paidOrder = settleShoppingPaymentRequest({
                orderId: targetMsg.mediaData?.shoppingOrderId,
                requestId: targetMsg.mediaData?.paymentRequestId,
                accepted: true,
                payerCharacterId: session.contactId,
                payerCharacterName: charN,
            });
            // 訂單已經清掉或早就處理過：沒有東西可以付，他的錢和卡片都不動
            if (!paidOrder && (targetMsg.mediaData?.shoppingOrderId || targetMsg.mediaData?.paymentRequestId)) return false;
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

        let updatedMediaData: ChatMessage["mediaData"];
        if (targetMediaType === "payment_request") {
            updatedMediaData = {
                ...targetMsg.mediaData,
                status: newStatus,
                paymentResolvedAt: new Date().toISOString(),
                paymentPayerId: session.contactId,
                paymentPayerName: charN,
            };
            updateMessageMediaData(targetMsg.id, updatedMediaData);
        } else {
            const change = targetMediaType === "transfer" ? settleTransfer(targetMsg, newStatus === "received")
                : newStatus === "opened" ? claimRedPacket(targetMsg, charN) : declineRedPacket(targetMsg, charN);
            if (newStatus === "declined" && isRefundStuck(targetMsg)) showChatToast(REFUND_STUCK, 4000);
            if (!change) return false;
            updatedMediaData = change.data;
        }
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
        return true;
    };

    // ── 群聊紅包/轉賬動作處理 ──
    // 獲取訊息傳送人顯示名（user→使用者名稱，assistant→角色名）
    const getMsgSender = (m: ChatMessage) =>
        m.role === "user" ? (userIdentity?.name || "你") : (m.senderName || "未知");

    const pushGroupMoneyNotice = (kind: "red_packet" | "transfer", accept: boolean, claimerName: string, owner: string, share?: number) => {
        const ownerDisplay = owner === (userIdentity?.name) ? "你" : owner;
        const verb = accept ? "領取了" : "退回了";
        const sysMsg = pushChatMessage({
            sessionId: session.id,
            role: "assistant",
            content: `${claimerName}${verb}${ownerDisplay}的${kind === "red_packet" ? "紅包" : "轉帳"}${share === undefined ? "" : `，金額:${share}元`}`,
            mediaType: `${accept ? "accept" : "decline"}_${kind}` as ChatMessage["mediaType"],
            mediaData: { claimer: claimerName, owner: ownerDisplay },
            senderName: claimerName,
            ...buildAssistantActionEditMeta(`[${claimerName}${verb}${ownerDisplay}的${kind === "red_packet" ? "紅包" : "轉賬"}]`),
        });
        setMessages(prev => [...prev, sysMsg]);
    };

    /** 這個群裡，發的人以外有幾個人能領 */
    const moneyEligibleCount = () => session.isGroup ? Math.max(1, (session.participantIds?.length || 0) + (session.isSpectator ? 0 : 1) - 1) : 1;
    const moneySenderOf = (m: ChatMessage) => (m.mediaType === "transfer" && m.mediaData?.senderName) || getMsgSender(m);

    // 狀態每次都看存著的，避免 processGroupParts 迴圈裡好幾個人領取時用到舊的
    const handleGroupMoneyAction = (kind: "red_packet" | "transfer", accept: boolean, claimerName: string, claimerId: string | undefined, ownerName?: string, seen: readonly ChatMessage[] = messages) => {
        // 只有群裡的角色能碰錢：路人、不在群裡的名字都不算
        if (!groupCharacters.some(item => claimerId ? item.id === claimerId : item.name === claimerName)) return;
        const target = findGroupMoney(seen, kind, { claimer: claimerName, claimerId, owner: ownerName, senderOf: moneySenderOf });
        if (!target) return;
        const change = kind === "transfer" ? settleTransfer(target, accept)
            : accept ? claimRedPacket(target, claimerName, moneyEligibleCount(), undefined, claimerId) : declineRedPacket(target, claimerName, moneyEligibleCount(), claimerId);
        if (!accept && isRefundStuck(target, moneyEligibleCount())) showChatToast(REFUND_STUCK, 4000);
        if (!change) return;
        setMessages(prev => prev.map(m => m.id === target.id ? { ...m, mediaData: change.data } : m));
        pushGroupMoneyNotice(kind, accept, claimerName, ownerName || moneySenderOf(target), change.share);
    };

    const handleGroupPaymentRequestAction = (action: "accept" | "decline", claimerName: string, ownerName?: string, seen: readonly ChatMessage[] = messages, claimerId?: string) => {
        if (!groupCharacters.some(item => claimerId ? item.id === claimerId : item.name === claimerName)) return;
        const targetMsg = findGroupMoney(seen, "payment_request", {
            claimer: claimerName, owner: ownerName,
            senderOf: m => m.mediaData?.paymentRequesterName || m.mediaData?.senderName || getMsgSender(m),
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
        const reveal = startReveal(guard, revealOptions?.instantReveal);
        try { await publishGroupParts(results, msgsSetter, reveal, guard, roundReasoning); } finally { reveal.end(); }
    };

    /** 一輪回覆開始一則則出現 */
    const startReveal = (guard?: GenerationRunGuard, instant?: boolean): Reveal => {
        const reveal = beginReveal(session.id, { startedAt: guard?.clock?.startedAt, signal: guard?.signal, instant });
        return { ...reveal, end: () => { reveal.end(); if (guard?.clock) guard.clock.startedAt = Date.now(); } };
    };

    /** 人已經離開這個聊天室：重新進來的那個畫面靠這個接上剛出現的那則 */
    const tellReopenedRoom = (message: ChatMessage) => {
        if (!mountedRef.current) window.dispatchEvent(new CustomEvent("followup-message-saved", { detail: { sessionId: session.id, message } }));
    };

    const publishGroupParts = async (
        results: { characterId: string; characterName: string; responseText: string }[],
        msgsSetter: typeof setMessages,
        reveal: Reveal,
        guard?: GenerationRunGuard,
        roundReasoning?: string,
    ) => {
        const responseRoundId = createResponseRoundId();
        // 每位撥的電話響不響：關著、她也沒叫他打的不響，那行也不留在原文裡
        const beforeRound = loadChatMessages(session.id, 60);
        const ringing = new Set(results.map(r => r.characterId).filter(id => !isGroupMuted(session, id) && mayRing(session, id, groupCharacters, beforeRound)));
        const editableResponseText = buildEditableGroupRoundText(results.map(r => ({ ...r, responseText: rawWithoutCall(r.responseText, ringing.has(r.characterId)) })));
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
        for (const r of results) {
            throwIfGenerationStopped(guard);
            // 被踢出或禁言中的角色本輪不再發聲
            if (!(session.participantIds || []).includes(r.characterId) && !groupExtrasOf(session).some(item => item.id === r.characterId)) continue;
            if (isGroupMuted(session, r.characterId)) continue;
            const responseBatchId = createResponseBatchId();
            reveal.batch(responseBatchId);
            const { parts: rawParts, stateValues, freshStateValues, statusPanel, innerMonologue, callOpening } = parseAIResponse(r.responseText, getCurrentStateForCharacter(r.characterId), { splitLines: true });
            const rawText = rawWithoutCall(r.responseText, ringing.has(r.characterId));
            const parts = stripInvalidStickerParts(rawParts, r.characterId);
            let attachedState = false;
            let savedAnyPart = false;
            /** 標記裡寫的是哪一位：寫自己就是他；別的名字剛好一位才認，同名分不出來給空字串 */
            const claimerIdOf = (name: string): string | undefined => {
                if (name === r.characterName) return r.characterId;
                const same = groupCharacters.filter(item => item.name === name);
                return same.length > 1 ? "" : same[0]?.id;
            };
            for (const part of parts) {
                throwIfGenerationStopped(guard);
                // Filter action types
                if (part.mediaType === "voice_call" || part.mediaType === "video_call") {
                    if (!ringing.has(r.characterId)) continue; // 沒開「主動打電話」；圍觀群也不能把使用者捲進群通話
                    holdCallOpening(session.id, callOpening ?? "");
                    const callType = part.mediaType === "voice_call" ? "voice" : "video";
                    const isHidden = !mountedRef.current || !isChatRoomElementVisible(wrapperRef.current);
                    if (isHidden) {
                        window.dispatchEvent(new CustomEvent("ai-call-trigger", {
                            detail: { sessionId: session.id, type: callType, characterName: r.characterName, characterId: r.characterId },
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
                    handleGroupMoneyAction("red_packet", true, claimer, claimerIdOf(claimer), owner, guard?.seen);
                    continue;
                }
                if (part.mediaType === "decline_red_packet") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupMoneyAction("red_packet", false, claimer, claimerIdOf(claimer), owner, guard?.seen);
                    continue;
                }
                if (part.mediaType === "accept_transfer") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupMoneyAction("transfer", true, claimer, claimerIdOf(claimer), owner, guard?.seen);
                    continue;
                }
                if (part.mediaType === "decline_transfer") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupMoneyAction("transfer", false, claimer, claimerIdOf(claimer), owner, guard?.seen);
                    continue;
                }
                if (part.mediaType === "accept_payment_request") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupPaymentRequestAction("accept", claimer, owner, guard?.seen, claimerIdOf(claimer));
                    continue;
                }
                if (part.mediaType === "decline_payment_request") {
                    throwIfGenerationStopped(guard);
                    const claimer = part.mediaData?.claimer || r.characterName;
                    const owner = part.mediaData?.owner;
                    handleGroupPaymentRequestAction("decline", claimer, owner, guard?.seen, claimerIdOf(claimer));
                    continue;
                }
                if (part.mediaType === "group_admin_notice") {
                    await reveal.wait(part, r.characterName);
                    throwIfGenerationStopped(guard);
                    const applied = applyAIGroupAdminAction(r.characterId, part.mediaData);
                    if (!applied) continue; // 無許可權/名字不合法：整個標籤靜默丟棄
                    // 帶上段落自己的 batch 後設資料（與拍一拍同款）：
                    // 投影層按 batch 連續排布，缺了會被後續氣泡擠到整段末尾
                    const msg = pushChatMessage({
                        sessionId: session.id, role: "assistant",
                        content: applied.content,
                        mediaType: "group_admin_notice",
                        mediaData: applied.mediaData,
                        responseBatchId,
                        rawResponseText: rawText,
                        responseRoundId,
                        editableResponseText,
                        // 系統小字樣式不顯示面板，不在這裡掛載（見 canCarryFoldedPanel）
                        senderCharacterId: r.characterId,
                        senderName: applied.senderName,
                    });
                    savedAnyPart = true;
                    msgsSetter(prev => [...prev, msg]);
                    tellReopenedRoom(msg);
                    continue;
                }
                // Poke: keep it as a poke media message so UI renders it as a system notice.
                if (part.mediaType === "poke") {
                    const pokeSender = (part.mediaData?.pokeSender === "我" ? r.characterName : part.mediaData?.pokeSender) || r.characterName;
                    const pokeTarget = part.mediaData?.pokeTarget || "某人";
                    await reveal.wait(part, r.characterName);
                    throwIfGenerationStopped(guard);
                    const msg = pushChatMessage({
                        sessionId: session.id, role: "assistant",
                        content: `${pokeSender} 拍了拍 ${pokeTarget}`,
                        mediaType: "poke",
                        mediaData: { pokeSender, pokeTarget },
                        responseBatchId,
                        rawResponseText: rawText,
                        responseRoundId,
                        editableResponseText,
                        // 系統小字樣式不顯示面板，不在這裡掛載（見 canCarryFoldedPanel）
                        senderCharacterId: r.characterId,
                        senderName: pokeSender,
                    });
                    savedAnyPart = true;
                    msgsSetter(prev => [...prev, msg]);
                    tellReopenedRoom(msg);
                    dispatchChatMessageNotice({
                        sessionId: session.id,
                        senderName: session.groupName || "群聊",
                        body: `${pokeSender}: ${msg.content}`.slice(0, 80),
                        isGroup: true,
                    });
                    continue;
                }
                await reveal.wait(part, r.characterName);
                throwIfGenerationStopped(guard);
                const attachHere = !attachedState && canCarryFoldedPanel(part);
                const draft = buildAssistantMessageDraft(part, {
                    sessionId: session.id,
                    role: "assistant",
                    content: part.content,
                    mediaType: part.mediaType,
                    mediaData: withVoiceTone(session.id, part.mediaType, part.mediaData),
                    responseBatchId,
                    rawResponseText: rawText,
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
                tellReopenedRoom(msg);
                const body = noticeText(msg.content)
                    || (msg.mediaType === "media_file" && msg.mediaData?.fileType === "image" && msg.mediaData?.label
                        ? `發了一張照片: ${msg.mediaData.label}`
                        : (msg.mediaType ? "傳來一則訊息" : ""));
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
                    rawResponseText: rawText,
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
                tellReopenedRoom(msg);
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
                const failMsg = pushChatMessage({ sessionId: session.id, role: "system", content: "沒有找到這個音樂哦~", mediaType: "music_not_found", mediaData: { musicTitle: title } });
                setMessages(prev => [...prev, failMsg]);
                return;
            }

            let playedTitle = title;
            let played: PlayResult | undefined;
            const { result: match, playUrl } = found;
            if (match.source === "local" && match.localTrack) {
                played = await musicBridge.playTrack(match.localTrack);
                playedTitle = match.localTrack.title;
            } else if (match.source === "netease" && match.neteaseResult && playUrl) {
                const r = match.neteaseResult;
                const detail = await getNeteaseSongDetail(r.id);
                const lyrics = await getNeteaseLyrics(r.id);
                playedTitle = detail?.name || r.name;
                played = await musicBridge.playTrack({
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
            // 沒真的播出來就照實說
            const okMsg = pushChatMessage({ sessionId: session.id, role: "system", content: played?.ok ? `${charName}播放了「${playedTitle}」` : played?.message || `「${playedTitle}」沒有播出來，稍後再試`, mediaType: "music_notify" });
            setMessages(prev => [...prev, okMsg]);
        } catch (err) {
            console.warn("[AutoPlay] Failed:", err);
            const failMsg = pushChatMessage({ sessionId: session.id, role: "system", content: "沒有找到這個音樂哦~" });
            setMessages(prev => [...prev, failMsg]);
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
        // 字都收到了，只是還沒全部出現：不能丟，全部放出來就好
        if (isRevealing(session.id)) { void flushReveal(session.id); return; }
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

    /** 他正要回的那幾句全被刪掉：還沒寫完的取消，寫好的（含正在一則則出現的）都留著 */
    const stopIfCauseDeleted = () => {
        const rows = loadChatMessages(session.id);
        if (!isCauseDeleted(activeGenerationRuns.get(session.id)?.asked, rows) || isRevealing(session.id)) return;
        clearStuckGeneration();
        setPendingGenerate(rows[rows.length - 1]?.role === "user");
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
        return [...groupCharacters, ...groupExtrasOf(session)].some((groupCharacter) => {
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
            let played: PlayResult | undefined;
            if (match.source === "local" && match.localTrack) {
                played = await musicBridge.playTrack(match.localTrack);
            } else if (match.source === "netease" && match.neteaseResult && playUrl) {
                const r = match.neteaseResult;
                const detail = await getNeteaseSongDetail(r.id);
                const lyrics = await getNeteaseLyrics(r.id);
                played = await musicBridge.playTrack({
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
            if (played && !played.ok) showChatToast(played.message, 2600);
            else clearChatToast();
        } catch {
            showChatToast("沒有找到該音樂哦~");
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
        let rawResponseText = options?.rawResponseText ?? aiResponseText;
        const previousState = session.isGroup
            ? getLatestStateValues(session.id)
            : getLatestCharacterStateValues(session.contactId);

        const { parts: rawParts, stateValues, freshStateValues, statusPanel, innerMonologue: parsedInnerMonologue, characterRemarkForUser, callOpening } = parseAIResponse(aiResponseText, previousState, { splitLines: true });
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
        // 開關關著、她也沒叫他打：不響，那行也不留下來
        const rings = parts.some(isCallPart) && mayRing(session, session.contactId, character ? [character] : [], loadChatMessages(session.id, 60));
        rawResponseText = rawWithoutCall(rawResponseText, rings);
        if (rings) holdCallOpening(session.id, callOpening ?? "");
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
            if (isCallPart(p)) { if (rings) triggerCall = p.mediaType === "voice_call" ? "voice" : "video"; continue; }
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
                throwIfGenerationStopped(options);
                const done = handleAIMediaAction(p.mediaType, charN, userN, options?.seen);
                // 真的退了才接著再回一輪；沒有可以退的就不多送一次
                if (done && p.mediaType.startsWith("decline_")) hasDecline = true;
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
            // 只給了狀態值的也要留一筆，下次才接得上（畫面上不會多一則）
            if (statusPanel || innerMonologue || options?.reasoningText || freshStateValues.length > 0) {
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
        for (let idx = 0; idx < filteredParts.length; idx += 1) {
            throwIfGenerationStopped(options);
            const part = filteredParts[idx];
            const mediaType = part.mediaType;
            const draft = buildAssistantMessageDraft(part, {
                sessionId: session.id,
                role: "assistant",
                content: part.content,
                mediaType,
                mediaData: withVoiceTone(session.id, mediaType, part.mediaData),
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
            const text = noticeText(m.content);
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
            tellReopenedRoom(msg);
            dispatchVisibleNotice(msg);
            const body = getNoticeBody(msg);
            if (body) {
                sendBrowserNotification(charN, { body: body.slice(0, 60), icon: character?.avatar || undefined });
            }
            const afterPublishResult = entry.afterPublish?.(msg);
            if (afterPublishResult) imageReplacementTasks.push(Promise.resolve(afterPublishResult));
            return msg;
        };

        const reveal = startReveal(options, options?.instantReveal);
        reveal.batch(responseBatchId);
        // Display messages one by one with staggered delays; update preview and notice with the same rhythm.
        // 流式預覽已經按段展示過一遍時（instantReveal）直接全部放出，避免二次「重播」。
        // 每則等多久照打字速度的設定（reveal-queue.ts）；還沒出現的不存，整輪的字在底稿裡。
        try {
            for (let i = 0; i < messageDrafts.length; i++) {
                await reveal.wait(messageDrafts[i].draft);
                throwIfGenerationStopped(options);
                publishVisibleMessage(messageDrafts[i]);
            }
        } finally {
            reveal.end();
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
                const kept = rawWithoutCall(text, false);
                const msg = pushChatMessage({ sessionId: session.id, role: "assistant", content: kept, responseBatchId, rawResponseText: kept });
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

    /** 沒回成的那行：前一次留下的換掉 */
    const showReplyFailure = (content: string, mediaType?: "tool_notice", error?: unknown) => {
        const { message, dropped } = pushReplyFailure(session.id, content, mediaType, error);
        setMessages(prev => [...prev.filter(item => !dropped.includes(item.id)), message]);
    };
    /** 這次回成了：之前的失敗說明收掉 */
    const clearReplyFailures = (ids: string[]) => {
        if (!ids.length) return;
        deleteChatMessagesByIds(session.id, ids);
        setMessages(prev => prev.filter(item => !ids.includes(item.id)));
    };

    const persistToolNotice = (content?: string, error?: unknown) => {
        if (!content) return;
        if (isReplyFailureLine(content)) { showReplyFailure(content, "tool_notice", error); return; }
        const noticeDetail = failureDetail(error);
        const msg = pushChatMessage({
            sessionId: session.id,
            role: "system",
            content,
            mediaType: "tool_notice",
            ...(noticeDetail ? { noticeDetail } : {}),
        });
        setMessages(prev => [...prev, msg]);
    };

    /** 「正在查…」只在畫面上，不存：關掉 App 或斷線都不會留下 */
    const hideLookup = () => setMessages(prev => prev.some(item => item.id === LOOKUP_ROW_ID) ? prev.filter(item => item.id !== LOOKUP_ROW_ID) : prev);
    const showLookup = () => setMessages(prev => [...prev.filter(item => item.id !== LOOKUP_ROW_ID), {
        id: LOOKUP_ROW_ID, sessionId: session.id, role: "system", content: LOOKING_UP, status: "sent", mediaType: "tool_notice", createdAt: new Date().toISOString(),
    } as ChatMessage]);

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
        // 同一批可能不只一位想記：每一筆都要有自己的確認卡
        for (const request of pendingMemoryRequests(results)) {
            throwIfGenerationStopped(guard);
            appendTransientMessage("system", request.content, "memory_write_request", {
                memoryContent: request.content,
                memoryReason: request.reason,
                memoryImportance: request.importance,
                memoryRequestStatus: "pending",
                // 群聊：是哪一位想記的，確認後寫進他自己的記憶
                memoryCharacterId: request.characterId,
                memoryCharacterName: session.isGroup ? groupCharacters.find(item => item.id === request.characterId)?.name : undefined,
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
            characterId: msg.mediaData?.memoryCharacterId || session.contactId,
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

        persistToolNotice(result.success ? result.userNotice || "已寫入長期記憶" : toolNotice(result));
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
        const userN = userIdentity?.name;
        let text = callNoticeText(content, {
            character: character?.name || "對方", user: userN, sender: msg && senderNameNow(msg), fromCharacter: msg?.role === "assistant",
        });
        // General user name → "你"
        // 名字裡剛好有她名字的（她叫「安」、他叫「小安」）先收起來，不然會變成「小你」
        const names = [character?.name, msg && senderNameNow(msg)].filter((name): name is string => !!name && !!userN && name !== userN && name.includes(userN));
        names.forEach((name, i) => { text = text.split(name).join(`\u0001${i}\u0001`); });
        if (userN) text = text.split(userN).join("你");
        names.forEach((name, i) => { text = text.split(`\u0001${i}\u0001`).join(name); });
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
        rewriteNote,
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
        generationRun.asked = askedMessageIds(history);
        const generationRunId = generationRun.runId;
        const isCurrentGeneration = () => isGenerationRunActive(session.id, generationRunId);
        const generationGuard: GenerationRunGuard = { signal: generationRun.controller.signal, isActive: isCurrentGeneration, clock: { startedAt: Date.now() }, seen: history };
        let shouldRunDeclineReply = false;
        const failedBefore = openReplyFailures(session.id);
        const journal = beginGenerationJournal("chat", session.id);
        let releaseTab: (() => void) | null = null;

        isGeneratingRef.current = true;
        setIsGenerating(true);
        setGenerationLock(session.id);

        try {
            releaseTab = await claimAcrossTabs(`chat:${session.id}`, { ask: true });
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
                                const nameToId = withExtras(new Map(groupCharacters.map(item => [item.name, item.id])), session);
                                const rawParts = onlyExtraWords(parseGroupChatResponse(streamAccumRef.current, nameToId, userIdentity?.name));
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
                        paceMarks: !theaterMode,
                        rewriteNote,
                    },
                );
                if (!isCurrentGeneration()) return;
                if (results.length === 0) persistToolNotice(EMPTY_GROUP_REPLY_NOTICE);
                const kept = results.length === 0 || journal.received(buildEditableGroupRoundText(results));
                await processGroupParts(results, setMessages, generationGuard, roundReasoning, { instantReveal: !kept || isSessionStreamingEnabled(session, true) });
            } else {
                let capturedReasoning: string | undefined;
                const cr = await generateChatCompletion(
                    session,
                    history,
                    {
                        appTags: theaterMode ? ["chat"] : ["chat", "text"],
                        signal: generationRun.controller.signal,
                        mayWriteLetter: !theaterMode,
                        paceMarks: !theaterMode,
                        rewriteNote,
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
                const kept = journal.received(flattenCompletionResult(cr));
                const result = await saveReplyKeepingRaw(flattenCompletionResult(cr), { ...generationGuard, reasoningText: capturedReasoning, instantReveal: !kept || isSessionStreamingEnabled(session, true) });
                if (!isCurrentGeneration()) return;
                settleChatMemory(session.contactId);
                scheduleFollowUp(session.id, 0, result.stateValues);
                handleCallTrigger(result.triggerCall);
                shouldRunDeclineReply = Boolean(result.hasDecline);
            }
            if (isCurrentGeneration()) clearReplyFailures(failedBefore);
        } catch (error: any) {
            if (error instanceof GenerationBusyError) { showChatToast(error.message, 5000); return; }
            if (!isCurrentGeneration() || isAbortLikeError(error)) return;
            showReplyFailure(`⚠️ ${errorPrefix}：${explainRequestFailure(error)}`, undefined, error);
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
        else if (!activeGenerationRuns.has(session.id)) resumePendingReply();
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
        return Number.isFinite(amount) ? Math.max(0, roundMoney(amount)) : 0;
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
            showChatToast(payErrorHelp(result.error) ?? "餘額不足", 6000);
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

    /** 收下他給的：入帳成功才算收下；沒入帳就還原成待收，回 null */
    const creditIncomingMoneyMessage = (msg: ChatMessage, actionType: string): ChatMessage | null => {
        if (actionType !== "accept_red_packet" && actionType !== "accept_transfer") return msg;
        const data = msg.mediaData;
        if (data?.walletDepositTransactionId) return msg;
        const userName = userIdentity?.name || "你";
        const amount = actionType === "accept_red_packet"
            ? Number(data?.claimedAmounts?.[userName] ?? data?.amount ?? 0)
            : Number(data?.amount ?? 0);
        const safeAmount = Number.isFinite(amount) ? Math.max(0, roundMoney(amount)) : 0;
        if (safeAmount <= 0) return msg;
        const result = creditWalletBalance(
            safeAmount,
            actionType === "accept_red_packet" ? "領取紅包" : "收款",
            `${actionType === "accept_red_packet" ? "領取紅包" : "收款"}：${data?.label || msg.content || "聊天款項"}`,
            actionType === "accept_red_packet" ? "紅包" : "轉賬",
        );
        if (!result.ok || !result.transaction) {
            if (actionType === "accept_transfer") updateMessageMediaData(msg.id, { ...data, status: "pending" });
            showChatToast(result.error ?? "沒有入帳，錢沒有動");
            return actionType === "accept_transfer" ? null : msg;
        }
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
        if (isRevealing(session.id)) {
            void afterReveal(() => sendRichMessageNow(mediaType, mediaData, content, mediaUrl));
            return true;
        }
        if (isGenerating) {
            showChatToast("請先等待對方回覆");
            return false;
        }
        return sendRichMessageNow(mediaType, mediaData, content, mediaUrl);
    };

    /** 他的話還沒全部出現，使用者就傳了新的：先把剩下的放完，再放使用者這則 */
    const afterReveal = (send: () => unknown) => flushReveal(session.id).then(() => { send(); });

    const sendRichMessageNow = (mediaType: ChatMessage["mediaType"], mediaData: ChatMessage["mediaData"], content: string, mediaUrl?: string): boolean => {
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

    const sendPickedVideo = async ({ file, clip, note, coverOnly }: VideoDraft) => {
        let stored: Awaited<ReturnType<typeof storeSentVideo>>;
        try {
            stored = await storeSentVideo(file, clip, coverOnly);
        } catch (err) {
            console.warn("[ChatVideo] 沒存成：", err);
            return "影片沒存好，可能是手機空間不夠";
        }
        // 沒送成（他正在回、被禁言）：剛存的檔案拿掉，視窗留著
        if (!sendRichMessage("media_file", stored.mediaData, note, stored.mediaUrl)) { await dropStoredVideo(stored); return; }
        closeMediaPick();
    };

    const sendSystemInstruction = (content: string): boolean => {
        if (isGenerating && !isRevealing(session.id)) {
            showChatToast("請先等待對方回覆");
            return false;
        }
        const trimmed = content.trim();
        if (!trimmed) return false;
        if (isRevealing(session.id)) { void afterReveal(() => sendSystemInstructionNow(trimmed)); return true; }
        return sendSystemInstructionNow(trimmed);
    };

    const sendSystemInstructionNow = (trimmed: string): boolean => {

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

    /** ask：別的分頁在寫時要不要問。自己跑的（自訂 App、現實橋、補跑）不問，安靜讓開 */
    const triggerAIResponse = async (ask = true) => {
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
        const generationGuard: GenerationRunGuard = { signal: generationRun.controller.signal, isActive: isCurrentGeneration, clock: { startedAt: Date.now() } };
        let shouldRunDeclineReply = false;
        const failedBefore = openReplyFailures(session.id);
        const journal = beginGenerationJournal("chat", session.id);
        let releaseTab: (() => void) | null = null;
        isGeneratingRef.current = true;
        setIsGenerating(true);
        setPendingGenerate(false);
        setGenerationLock(session.id);
        streamAccumRef.current = "";
        setStreamPreview(null);
        try {
            releaseTab = await claimAcrossTabs(`chat:${session.id}`, { ask });
            if (!releaseTab) throw new GenerationBusyError(GENERATION_OTHER_TAB_MESSAGE);
            if (!isCurrentGeneration()) return;
            const latestMessages = loadChatMessages(session.id);
            generationGuard.seen = latestMessages;
            generationRun.asked = askedMessageIds(latestMessages);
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
                            const nameToId = withExtras(new Map(groupCharacters.map(item => [item.name, item.id])), session);
                            const rawParts = onlyExtraWords(parseGroupChatResponse(streamAccumRef.current, nameToId, userIdentity?.name));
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
                        hideLookup();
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
                        const kept = journal.received(`[${senderInfo.characterName}]: ${text}`);
                        const reveal = startReveal(generationGuard, !kept || isSessionStreamingEnabled(session, true));
                        reveal.batch(responseBatchId);
                        try {
                        for (const part of parts) {
                            throwIfGenerationStopped(generationGuard);
                            if (!part.content.trim() && !part.mediaType) continue;
                            await reveal.wait(part, senderInfo.characterName);
                            throwIfGenerationStopped(generationGuard);
                            const draft = buildAssistantMessageDraft(part, {
                                sessionId: session.id,
                                role: "assistant",
                                content: part.content,
                                mediaType: part.mediaType,
                                mediaData: withVoiceTone(session.id, part.mediaType, part.mediaData),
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
                            tellReopenedRoom(msg);
                        }
                        } finally { reveal.end(); }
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
                        journal.reset();
                    },
                    onLookup: () => { if (isCurrentGeneration()) showLookup(); },
                    onToolNotice: (notice) => {
                        if (!isCurrentGeneration()) return;
                        hideLookup();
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
                        const nameToId = withExtras(new Map(groupCharacters.map(item => [item.name, item.id])), session);
                        const visibleResults = onlyExtraWords(parseGroupChatResponse(content, nameToId, userIdentity?.name))
                            .filter(item => item.responseText.trim());
                        if (visibleResults.length > 0) {
                            const kept = journal.received(buildEditableGroupRoundText(visibleResults));
                            await processGroupParts(visibleResults, setMessages, generationGuard, reasoning, { instantReveal: !kept || isSessionStreamingEnabled(session, true) });
                            journal.reset();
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
                    paceMarks: !theaterMode,
                });
                if (!isCurrentGeneration()) return;
                if (streamedImageReplacementTasks.length > 0) {
                    await Promise.allSettled(streamedImageReplacementTasks);
                    throwIfGenerationStopped(generationGuard);
                }
                if (results.length === 0 && !savedGroupPart) persistToolNotice(EMPTY_GROUP_REPLY_NOTICE);
                const kept = results.length === 0 || journal.received(buildEditableGroupRoundText(results));
                await processGroupParts(results, setMessages, generationGuard, pendingGroupReasoning, { instantReveal: !kept || isSessionStreamingEnabled(session, true) });
            } else {
                let lastSendResult: Awaited<ReturnType<typeof splitAndSaveAIMessages>> | undefined;
                // 每輪 LLM 呼叫的思維鏈，onReasoning 先於該輪 onTextPart 觸發
                let pendingReasoning: string | undefined;

                const result = await generateChatCompletion(session, latestMessages, {
                    appTags: theaterMode ? ["chat"] : ["chat", "text"],
                    signal: generationRun.controller.signal,
                    mayWriteLetter: !theaterMode,
                    paceMarks: !theaterMode,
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
                        hideLookup();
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
                            const kept = journal.received(text);
                            const rang = lastSendResult?.triggerCall; // 前一輪先撥了、又用了工具：接著說完照樣響
                            lastSendResult = await saveReplyKeepingRaw(text, { ...options, ...generationGuard, reasoningText, usageMeta, instantReveal: !kept || isSessionStreamingEnabled(session, true) });
                            if (rang && !lastSendResult.triggerCall) lastSendResult.triggerCall = rang;
                            if (usageMeta?.model) recordAiSelfActualModel(session.contactId, usageMeta.model);
                        }
                        journal.reset();
                    },
                    onLookup: () => { if (isCurrentGeneration()) showLookup(); },
                    onToolNotice: (notice) => {
                        if (!isCurrentGeneration()) return;
                        hideLookup();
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
                            const kept = journal.received(content);
                            await splitAndSaveAIMessages(content, { ...generationGuard, reasoningText: reasoning, instantReveal: !kept || isSessionStreamingEnabled(session, true) });
                            journal.reset();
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
                settleChatMemory(session.contactId);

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
            if (isCurrentGeneration()) clearReplyFailures(failedBefore);
            // 心情評估（角色自己開才有）：回覆完背景多跑一次，不擋畫面
            if (!session.isGroup && isCurrentGeneration()) {
                void assessMood(session.contactId, session.id);
                void settleCharWalletSchedule(session.contactId);
            }
        } catch (error: any) {
            if (error instanceof GenerationBusyError) { if (ask) showChatToast(error.message, 5000); return; }
            if (!isCurrentGeneration() || isAbortLikeError(error)) return;
            showReplyFailure(`⚠️ ${formatFailureLine(error)}`, undefined, error);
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
                    void triggerAIResponse(false);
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
    /** 猶豫時打到一半停一下：「正在輸入」先消失再出現 */
    useEffect(() => { if (!isGenerating) hideLookup(); }, [isGenerating]); // eslint-disable-line react-hooks/exhaustive-deps
    const typingShown = (isGenerating || Boolean(revealState)) && revealState?.typing !== false;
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
                source?: string;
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
            // 帶 source 的是自己跑的；「叫醒他」和設定頁的按鈕沒有
            void triggerAIResponse(!detail?.source);
        };

        window.addEventListener(CHAT_REQUEST_REPLY_EVENT, handleCustomAppReplyRequest);
        return () => window.removeEventListener(CHAT_REQUEST_REPLY_EVENT, handleCustomAppReplyRequest);
    }, [session.contactId, session.id, session.isGroup, syncMessagesFromStorage, triggerAIResponse]);

    // 圍觀群/被禁言時使用者不能發言
    const ensureGroupSpeakPermission = (): boolean => {
        const blocked = groupSpeakBlock(session);
        if (blocked) showChatToast(blocked);
        return !blocked;
    };

    const pluginSendRef = useRef<Promise<void>>(Promise.resolve());
    const handleSendText = (text: string, options?: { autoReply?: boolean }): boolean => {
        if (!ensureGroupSpeakPermission()) return false;
        const revealing = isRevealing(session.id);
        if (isGenerating && !revealing) {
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
            quotePreview: clipText(quotedText(quotingMessage), 50),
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
            if (options?.autoReply) {
                if (!session.isGroup) bypassReplyHoldOnce(session.id);
                // 上一輪剛放完、還在收尾：收完馬上接著回，不會漏掉
                if (activeGenerationRuns.has(session.id) || isBackgroundReplyGenerating(session.id)) pendingReplyRequestRef.current = true;
                else void triggerAIResponse();
            }
        };
        const commit = (currentText: string) => { if (isRevealing(session.id)) void afterReveal(() => commitSendText(currentText)); else commitSendText(currentText); };

        // 聊天外掛織入點 user.beforeSend：無外掛時走原同步路徑，
        // 有外掛時輸入框先清空，改寫/取消在非同步續體裡完成
        if (getChatPluginHookBus().hasHandlers("user.beforeSend")) {
            // 一則一則照按下去的順序存：前一則外掛改得慢，後一則也等它
            const before = pluginSendRef.current;
            pluginSendRef.current = runChatPluginTransform("user.beforeSend", {
                text: trimmed,
                sessionId: session.id,
                isGroup: !!session.isGroup,
                cancelled: false,
            }).then(async payload => {
                await before;
                if (payload.cancelled) {
                    // 外掛沒讓它送出去：字放回空的輸入框，她又打了新的就不動
                    if (chatTextInputRef.current?.getText() === "") {
                        chatTextInputRef.current.appendText(text, { focus: false });
                        if (quotingMessage) setQuotingMessage(current => current ?? quotingMessage);
                    }
                    return;
                }
                const finalText = typeof payload.text === "string" ? payload.text.trim() : trimmed;
                if (finalText) commit(finalText);
            }).catch(error => { console.warn("[ChatPlugin] beforeSend failed:", error); });
        } else {
            commit(trimmed);
        }
        return true;
    };

    const acceptingInviteRef = useRef(new Set<string>());
    const handleMeetingInviteAction = async (invite: ChatMessage, action: "accept" | "decline") => {
        if (invite.mediaData?.meetingInviteStatus && invite.mediaData.meetingInviteStatus !== "pending") return;
        const resolvedAt = new Date().toISOString();
        if (action === "decline") {
            // 按普通使用者訊息落庫並立即觸發回覆，讓角色真實收到拒絕而不是隻改卡片外觀。
            // 現在送不出去（他正在回）：卡片留著，等一下還能按
            if (!handleSendText("不同意", { autoReply: true })) return;
            const nextMediaData: ChatMessage["mediaData"] = {
                ...invite.mediaData,
                meetingInviteStatus: "declined",
                meetingInviteResolvedAt: resolvedAt,
            };
            updateMessageMediaData(invite.id, nextMediaData);
            setMessages((current) => current.map((item) => item.id === invite.id ? { ...item, mediaData: nextMediaData } : item));
            return;
        }

        // 劇情資料還在讀的時候又按了一次：只開一條
        if (acceptingInviteRef.current.has(invite.id)) return;
        acceptingInviteRef.current.add(invite.id);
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
        } finally {
            acceptingInviteRef.current.delete(invite.id);
        }
    };

    // 泡泡回呼保持同一個參照：MessageBubble 有 memo，以前每次渲染都傳新的箭頭函式，
    // 串流時每一幀都讓畫面上所有泡泡重畫，聊得越久越卡。這裡用 ref 拿最新的處理函式。
    const bubbleHandlersRef = useRef({ handleMusicCardPlay, handleMeetingInviteAction, sessionId: session.id });
    bubbleHandlersRef.current = { handleMusicCardPlay, handleMeetingInviteAction, sessionId: session.id };
    const handleBubbleUpdate = useCallback((updated: ChatMessage) => {
        // 語音合成好了：只記音訊。畫面上的那份可能是套過顯示規則、或從原文補出來的，不能整則蓋回去
        const spoken = updated.mediaType === "audio" && updated.mediaUrl ? updated.mediaData?.synthesizedFromText : undefined;
        setMessages(prev => prev.map(m => spoken ? (m.id === storedIdOf(updated.id) ? withVoiceAudio(m, updated.mediaUrl!, spoken) : m) : m.id === updated.id ? updated : m));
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
            void flushReveal(session.id);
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

    // 線下寫法：存在會話上，下一輪生成就照新的寫
    const [, bumpOfflineStyle] = useState(0);
    const pickOfflineStyle = (next: OfflineStyle) => {
        const sessions = loadChatSessions();
        const idx = sessions.findIndex(item => item.id === session.id);
        if (idx !== -1) {
            sessions[idx] = { ...sessions[idx], offlineStyle: next };
            saveChatSessions(sessions);
        }
        Object.assign(session, { offlineStyle: next });
        bumpOfflineStyle(n => n + 1);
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

    /** 線下沒回成的那一行：只在畫面上，下一次送出或重試就收掉 */
    const [offlineNotice, setOfflineNotice] = useState<{ content: string; noticeDetail?: string; redo: { send: string } | { turnId: string } } | null>(null);
    const showOfflineNotice = (content: string, redo: { send: string } | { turnId: string }, error?: unknown) =>
        setOfflineNotice({ content, noticeDetail: failureDetail(error), redo });
    const redoOffline = (redo: { send: string } | { turnId: string }) => {
        if ("turnId" in redo) { void handleOfflineRetryFrom(redo.turnId); return; }
        // 送失敗時字放回輸入框了：重送就清掉
        if (handleOfflineSend(redo.send)) offlineTextInputRef.current?.setText("");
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
        setOfflineNotice(null);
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
                releaseTab = await claimAcrossTabs(`offline:${session.id}`, { ask: true });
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
                } else if (result.cut) showChatToast(CUT_OFFLINE_MESSAGE, 6000);
                else if (!result.summary.trim()) showChatToast(`未提取到 <${result.summaryTag}> 摘要`);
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
                unfinished: Boolean(result.interrupted || result.cut),
                });
                setOfflineTurns(prev => [...prev, saved]);
                if (result.interrupted) showOfflineNotice(PARTIAL_REPLY_NOTICE, { turnId: saved.id });
                if (!session.isGroup) settleChatMemory(session.contactId, 2);
            } catch (error: any) {
                if (!isCurrentOfflineRun() || isAbortLikeError(error)) return;
                if (offlineTextInputRef.current) offlineTextInputRef.current.setText(currentText);
                else giveBackInput(`offline:${session.id}`, currentText);
                if (error instanceof GenerationBusyError) showChatToast(error.message, 5000);
                else showOfflineNotice(`⚠️ ${formatFailureLine(error)}`, { send: currentText }, error);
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
            unfinished: undefined,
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

    /** 打開重試的確認視窗；ask＝她從選單選「說哪裡不對」，後面沒有別的也要開 */
    const openRetryDialog = (kind: "retry" | "offline-retry", id: string) => {
        setRewriteReason(rewriteDraftsRef.current.get(id) ?? "");
        setDeleteRequest({ kind, id });
    };
    const rewriteUserName = () => resolveUserIdentity(session.isGroup ? undefined : session.contactId, "chat")?.name?.trim() || "對方";

    const handleOfflineRetryFrom = async (turnId: string, confirmed = false, ask = false, reason = "") => {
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
        if (!confirmed && (ask || idx < offlineTurns.length - 1)) {
            setActiveOfflineTarget(null);
            openRetryDialog("offline-retry", turnId);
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
        setOfflineNotice(null);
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
            releaseTab = await claimAcrossTabs(`offline:${session.id}`, { ask: true });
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
            const rewriteNote = buildRewriteNote({ reason, rejected: targetTurn.assistantContent, user: rewriteUserName(), kind: "prose" });
            const result = session.isGroup
                ? await generateGroupOfflineChatCompletion(session, history, { signal: offlineRun.controller.signal, onStreamDelta: onOfflineDelta, rewriteNote })
                : await generateOfflineChatCompletion(session, history, { signal: offlineRun.controller.signal, onStreamDelta: onOfflineDelta, rewriteNote });
            if (!isCurrentOfflineRun()) return;
            const assistantContent = result.content.trim() || result.rawText.trim();
            if (!assistantContent) throw new Error("AI 沒有返回線下正文");
            if (result.interrupted) { /* 下面那一行說 */ }
            else if (result.cut) showChatToast(CUT_OFFLINE_MESSAGE, 6000);
            else if (!result.summary.trim()) showChatToast(`未提取到 <${result.summaryTag}> 摘要`);
            savedRetry = true;
            rewriteDraftsRef.current.delete(turnId);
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
                unfinished: Boolean(result.interrupted || result.cut),
            });
            noteReplaced(session.id, [saved], [[targetTurn]]);
            setOfflineTurns([...baseTurns, saved]);
            if (result.interrupted) showOfflineNotice(PARTIAL_REPLY_NOTICE, { turnId: saved.id });
            if (!session.isGroup) settleChatMemory(session.contactId, 2);
        } catch (error: any) {
            if (!isCurrentOfflineRun() || isAbortLikeError(error)) return;
            if (error instanceof GenerationBusyError) showChatToast(error.message, 5000);
            else showOfflineNotice(`⚠️ 重試失敗：${explainRequestFailure(error)}`, { turnId }, error);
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

    /** 刪掉的裡面有她傳的、還沒人收的紅包或轉帳：退回餘額並說一聲 */
    const returnDeletedMoney = (gone: ChatMessage[]): string => {
        const back = refundDeletedMoney(gone);
        const note = back > 0 ? `沒領走的 ${back.toFixed(2)} 元退回餘額` : "";
        if (note) showChatToast(note, 4000);
        return note;
    };

    /** 「重試失敗」那行是重試哪一則 */
    const failedRetryRef = useRef<{ lineId: string; msgId: string; reason: string } | null>(null);
    const handleRetry = async (msgId: string, confirmed = false, ask = false, reason = "") => {
        const known = viewingPast ? loadChatMessages(session.id) : messages;
        const target = known.find(m => m.id === msgId);
        if (target?.role !== "assistant") return;
        if (!confirmed && (ask || retryNeedsConfirm(known, msgId))) {
            setActiveMessageId(null);
            openRetryDialog("retry", msgId);
            return;
        }
        // 還在一則則出現：先全部放完、收好尾再重來
        await flushReveal(session.id);
        for (let i = 0; i < 20 && (activeGenerationRuns.has(session.id) || isBackgroundReplyGenerating(session.id)); i += 1) await new Promise(resolve => setTimeout(resolve, 50));
        if (activeGenerationRuns.has(session.id) || isBackgroundReplyGenerating(session.id)) {
            setActiveMessageId(null);
            showChatToast("請先等待對方回覆");
            return;
        }

        // 等的時候這則已經不在了：沒有要重來的，信也不動
        if (!loadChatMessages(session.id).some(m => m.id === msgId)) { setActiveMessageId(null); return; }
        // 那次回覆夾著的信也當沒寫過
        const withdrawn = session.isGroup ? [] : withdrawHisLetters(session.contactId, target.createdAt);
        // 這則和後面的先收起來當舊版本，再從聊天紀錄拿掉
        setActiveMessageId(null);
        const started = beginRegenerate(session.id, msgId, withdrawn);
        if (!started) return;
        syncMessagesFromStorage();

        // Cancel any pending follow-up for this session
        cancelFollowUp(session.id);

        await runManagedGeneration({
            history: started.history,
            errorPrefix: "重試失敗",
            rewriteNote: buildRewriteNote({ reason, rejected: rejectedReply(started.removed, session.isGroup), user: rewriteUserName(), kind: session.isGroup ? "group" : "chat" }),
            onDecline: triggerReply,
        });
        // 沒有拿到新的回覆（斷線、沒設定 API、按了停止）：原本那則放回來
        const ended = finishRegenerate(session.id);
        if (ended === "new") { rewriteDraftsRef.current.delete(msgId); returnDeletedMoney(started.removed); }
        if (ended !== "restored") return;
        // 只放回這次撤下的；等的時候她自己刪掉的別封不動
        const letters = loadFutureLetters(), kept = new Set(letters.map(l => l.id)), lost = withdrawn.filter(l => !kept.has(l.id));
        if (lost.length) saveFutureLetters([...letters, ...lost]);
        // 跟著放回來的舊失敗說明不留，只留這次的；它的「重新生成」是再重試這一則
        const failures = openReplyFailures(session.id), latest = failures.pop();
        if (failures.length) deleteChatMessagesByIds(session.id, failures);
        failedRetryRef.current = latest && !started.removed.some(item => item.id === latest) ? { lineId: latest, msgId, reason } : null;
        syncMessagesFromStorage();
    };

    /** 換成重新生成留下的另一版，一版一版輪著換：只換聊天紀錄，不打 API */
    const showNextReplyVersion = ({ index, count, lock }: ReplyVersionView) => {
        if (lock) { showChatToast(VERSION_LOCK_TEXT[lock], 4000); return; }
        const to = (index + 1) % count;
        const hadFollowUp = loadFollowUpSchedule(session.id) !== null;
        if (!switchReplyVersion(session.id, to)) return;
        syncMessagesFromStorage();
        showChatToast(`第 ${to + 1} 版，共 ${count} 版`);
        // 排好的追問、雲端那份帶的是剛才那版：撤掉，照現在這版重排
        cancelFollowUp(session.id);
        if (hadFollowUp && !session.isGroup) scheduleFollowUp(session.id, 0, getLatestCharacterStateValues(session.contactId));
        noteSaidWake(session.id); // 換到的這版說了晚點會來，就照這版的
    };

    const handleRetractMessage = (msgId: string) => {
        const target = loadChatMessages(session.id).find(m => m.id === msgId);
        if (!target) return;
        const { data, note, kept } = retractMessage(target, { maybeSent: isGenerating });
        if (kept) { showChatToast(note, 4000); setActiveMessageId(null); return; }
        setMessages(prev => prev.map(m => m.id === msgId ? { ...m, isRetracted: true, mediaData: data } : m));
        setQuotingMessage(prev => prev?.id === msgId ? null : prev); // 正要引用它：不引用了，不然送出去又帶著原文
        if (note) showChatToast(note, 4000);
        setActiveMessageId(null);
    };

    const handleEditMessageStart = (msg: ChatMessage) => {
        setEditingResponseBatchId(null);
        setEditingResponseRoundId(null);
        setEditingResponseContent("");
        setEditingMessageId(msg.id);
        // 語音條的文字存在 mediaData.label 裡，content 是空的
        // 紅包的祝福、轉帳的備註也是：卡片和角色讀到的都是 label
        setEditingContent(msg.mediaType === "audio" ? (msg.mediaData?.label || msg.content) : hasMoneyLabel(msg) ? (msg.mediaData?.label ?? "") : msg.content);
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
        } else if (originalMessage && hasMoneyLabel(originalMessage)) {
            // content 清空：以前改的字留在那裡，會跟卡片上的不一樣
            const patch = { content: "", mediaData: { ...originalMessage.mediaData, label: nextContent } };
            updateChatMessage(editingMessageId, patch);
            setMessages(prev => prev.map(m => m.id === editingMessageId ? { ...m, ...patch } : m));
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

            const nameToId = withExtras(new Map(groupCharacters.map(item => [item.name, item.id])), session);
            // 已經拿掉的路人：這一輪原本有他的話就照認
            for (const msg of roundMessages) if (isGroupExtraId(msg.senderCharacterId) && msg.senderName && !nameToId.has(msg.senderName)) nameToId.set(msg.senderName, msg.senderCharacterId!);
            if (!hasKnownGroupSenderPrefix(editedResponseContent)) {
                showChatToast("群聊編輯內容需要保留 [角色名]: 字首");
                return;
            }
            const segments = onlyExtraWords(parseGroupChatResponse(editedResponseContent, nameToId));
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
        applyLocalDelete: () => void | Promise<void>,
        successText?: string,
    ) => {
        if (cloudDeletePending) {
            showChatToast("正在刪除雲端記錄，請稍候");
            return;
        }
        const cloudTargetCount = getWeixinCloudDeleteTargetCount(targetMessages);
        if (cloudTargetCount <= 0) {
            void Promise.resolve(applyLocalDelete()).catch(err => console.warn("[Chat] delete follow-up failed", err));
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
            await applyLocalDelete();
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

    /** 這個聊天室裡有自己記憶的人 */
    const memoryOwnerIds = session.isGroup ? session.participantIds ?? [] : [session.contactId];
    const forgetRelated = async (messageIds: string[]) => {
        try {
            const count = await forgetWithMessages(memoryOwnerIds, messageIds);
            if (count > 0) showChatToast(`已一起忘掉 ${count} 條記憶，記憶庫可以復原`);
        } catch (error) {
            console.warn("[Chat] forget memories failed", error);
            showChatToast("訊息刪掉了，相關的記憶沒刪成，可以到記憶庫手動刪", 4000);
        }
    };

    const runDeleteMessage = (msgId: string, forget = false) => {
        const targetMsg = loadChatMessages(session.id).find(m => m.id === msgId);
        if (!targetMsg) return;
        const ids = listChatMessagesToDelete(msgId, false).map(m => m.id);
        void deleteWeixinCloudBeforeLocal([targetMsg], async () => {
            const gone = loadChatMessages(session.id).filter(m => m.id === msgId);
            deleteChatMessage(msgId);
            syncMessagesFromStorage();
            stopIfCauseDeleted();
            returnDeletedMoney(gone);
            if (forget) await forgetRelated(ids);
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

    const runDeleteMessagesFrom = (msgId: string, forget = false) => {
        const storedMessages = loadChatMessages(session.id);
        const targetMsg = storedMessages.find(m => m.id === msgId);
        if (!targetMsg) return;
        const targetMessages = storedMessages.filter(m => (
            m.sessionId === session.id && compareChatMessages(m, targetMsg) >= 0
        ));
        const ids = listChatMessagesToDelete(msgId, true).map(m => m.id);
        void deleteWeixinCloudBeforeLocal(targetMessages, async () => {
            // 只刪確認時列出的那些：等雲端的時候又傳來的留著
            const gone = loadChatMessages(session.id).filter(m => ids.includes(m.id));
            deleteChatMessagesByIds(session.id, ids);
            syncMessagesFromStorage();
            stopIfCauseDeleted();
            returnDeletedMoney(gone);
            if (forget) await forgetRelated(ids);
        });
    };

    const handleDeleteConfirmed = () => {
        if (!deleteRequest) return;
        const { kind, id, callMessages = [] } = deleteRequest;
        const reason = rewriteReason.trim();
        setDeleteRequest(null);
        setRewriteReason("");
        if (kind === "retry" || kind === "offline-retry") { if (reason) rewriteDraftsRef.current.set(id, reason); else rewriteDraftsRef.current.delete(id); }
        const forget = forgetToo;
        setForgetToo(false);
        switch (kind) {
            case "one": runDeleteMessage(id, forget); break;
            case "below": runDeleteMessagesFrom(id, forget); break;
            case "retry": void handleRetry(id, true, false, reason); break;
            case "offline-one": setOfflineTurns(deleteChatOfflineTurn(session.id, id)); break;
            case "offline-below": setOfflineTurns(deleteChatOfflineTurnsFrom(session.id, id)); break;
            case "offline-retry": void handleOfflineRetryFrom(id, true, false, reason); break;
            case "call": {
                const ids = callMessages.map(m => m.id);
                void deleteWeixinCloudBeforeLocal(callMessages, () => {
                    ids.forEach(msgId => deleteChatMessage(msgId));
                    setMessages(prev => prev.filter(m => !ids.includes(m.id)));
                    stopIfCauseDeleted();
                });
                break;
            }
        }
    };

    const renderOfflineContextMenu = (turn: ChatOfflineTurn, role: OfflineActionTarget["role"]) => (
        <MessageMenu items={[
            { key: "copy", label: "複製", icon: <Copy />, onSelect: () => { copyTextToClipboard(getOfflineCopyText(turn, role)); setActiveOfflineTarget(null); } },
            { key: "edit", label: "編輯", icon: <PencilLine />, onSelect: () => handleOfflineEditStart(turn, role) },
            { key: "retry", label: "重試以下", icon: <RotateCcw />, danger: true, onSelect: () => void handleOfflineRetryFrom(turn.id) },
            { key: "retry-why", label: "說哪裡不對", icon: <MessageSquareWarning />, danger: true, onSelect: () => void handleOfflineRetryFrom(turn.id, false, true) },
            { key: "delete", label: "刪除", icon: <Trash2 />, danger: true, onSelect: () => handleOfflineDeleteTurn(turn.id) },
            { key: "delete-from", label: "刪除以下", icon: <ListX />, danger: true, onSelect: () => handleOfflineDeleteTurnsFrom(turn.id) },
        ]} />
    );

    const getStoredActionMessageId = (msg: ChatMessage | RenderChatMessage): string => {
        return "displaySourceId" in msg && msg.displaySourceId ? msg.displaySourceId : msg.id;
    };

    /** 一般泡泡的長按選單 */
    const renderBubbleContextMenu = (m: ChatMessage, options?: { allowMultiSelect?: boolean }) => {
        const storedMessageId = getStoredActionMessageId(m);
        const close = () => setActiveMessageId(null);
        const items: MessageMenuItem[] = [
            { key: "copy", label: "複製", icon: <Copy />, onSelect: () => { copyTextToClipboard(m.content); close(); } },
            {
                key: "edit",
                label: m.role === "assistant" && (m.rawResponseText || m.editableResponseText) ? "編輯回覆" : "編輯",
                icon: <PencilLine />,
                onSelect: () => (m.role === "assistant" ? handleEditResponseStart(m) : handleEditMessageStart(m)),
            },
            { key: "quote", label: "引用", icon: <Quote />, onSelect: () => { setQuotingMessage(m); close(); } },
        ];
        if (options?.allowMultiSelect !== false) items.push({ key: "select", label: "多選", icon: <ListChecks />, onSelect: () => startMultiSelectFromMessage(m) });
        if (m.mediaType === "audio" && m.mediaData?.label) items.push({
            key: "voice-text", label: "轉文字", icon: <FileText />,
            onSelect: () => { setVoiceTextIds(prev => { const next = new Set(prev); if (next.has(m.id)) next.delete(m.id); else next.add(m.id); return next; }); close(); },
        });
        if (m.mediaType === "media_file" && m.mediaData?.fileType === "video" && m.mediaUrl) items.push({
            key: "save", label: "儲存", title: "儲存影片", icon: <Download />,
            onSelect: () => { close(); void saveVideoMessage(m).then(ok => { if (!ok) showChatToast("影片讀不到了"); }); },
        });
        if (m.role === "user") items.push({ key: "retract", label: "收回訊息", icon: <Undo2 />, onSelect: () => handleRetractMessage(storedMessageId) });
        if (m.role === "assistant" && !session.isGroup && character?.id && m.content?.trim()) items.push({
            key: "tone", label: "語氣範本", title: "設為語氣範本", icon: <MessageSquareQuote />,
            onSelect: () => {
                const added = addToneSample(character.id, m.content);
                window.dispatchEvent(new CustomEvent("global-notice", { detail: added ? "已設為語氣範本" : "已經在語氣範本裡了" }));
                close();
            },
        });
        const usage = m.role === "assistant" ? findMemoryUsageForMessage(session.id, m.createdAt, session.isGroup ? m.senderCharacterId : undefined) : null;
        if (usage) items.push({ key: "memory", label: "用到的記憶", title: `用到的記憶（${usage.items.length}）`, count: usage.items.length, icon: <Brain />, onSelect: () => { setMemoryUsageRecord(usage); close(); } });
        const version = m.role === "assistant" && !isGenerating && !revealState && !offlineMode ? replyVersionFor(session.id, storedMessageId) : null;
        if (version) items.push({
            key: "version", label: "換版本", icon: <ArrowLeftRight />, dim: Boolean(version.lock),
            title: `換版本（第 ${version.index + 1} 版，共 ${version.count} 版${version.lock ? "，不能切換" : ""}）`,
            onSelect: () => { close(); showNextReplyVersion(version); },
        });
        // 聊天外掛註冊的訊息操作
        for (const action of getChatPluginRuntime().getMessageActions(m)) items.push({
            key: `${action.pluginId}:${action.id}`, label: action.label, icon: <Blocks />,
            onSelect: () => { getChatPluginRuntime().runMessageAction(action, m); close(); },
        });
        if (m.role === "assistant") items.push({ key: "retry", label: "重試以下", icon: <RotateCcw />, danger: true, onSelect: () => handleRetry(storedMessageId) }, { key: "retry-why", label: "說哪裡不對", icon: <MessageSquareWarning />, danger: true, onSelect: () => handleRetry(storedMessageId, false, true) });
        items.push(
            { key: "delete", label: "刪除", icon: <Trash2 />, danger: true, onSelect: () => handleDeleteMessage(storedMessageId) },
            { key: "delete-from", label: "刪除以下", icon: <ListX />, danger: true, onSelect: () => handleDeleteMessagesFrom(storedMessageId) },
        );
        return <MessageMenu items={items} />;
    };

    const renderDeleteOnlyContextMenu = (onDelete: () => void, onMultiSelect?: () => void) => (
        <MessageMenu items={[
            ...(onMultiSelect ? [{ key: "select", label: "多選", icon: <ListChecks />, onSelect: onMultiSelect }] : []),
            { key: "delete", label: "刪除", icon: <Trash2 />, danger: true, onSelect: () => { onDelete(); closeContextMenu(); } },
        ]} />
    );

    const renderSystemContextMenu = (msg: ChatMessage) => {
        const instruction = isSystemInstructionMessage(msg);
        const items: MessageMenuItem[] = [{
            key: "copy", label: "複製", icon: <Copy />,
            onSelect: () => { copyTextToClipboard(msg.mediaType === "memory_write_request" ? (msg.mediaData?.memoryContent || msg.content) : msg.content); closeContextMenu(); },
        }];
        if (instruction) items.push({ key: "edit", label: "編輯", icon: <PencilLine />, onSelect: () => handleEditMessageStart(msg) });
        else if (msg.rawResponseText || msg.responseBatchId || msg.editableResponseText) items.push({ key: "edit", label: "編輯", icon: <PencilLine />, onSelect: () => handleEditResponseStart(msg) });
        if (!instruction) items.push({ key: "select", label: "多選", icon: <ListChecks />, onSelect: () => startMultiSelectFromMessage(msg) });
        items.push({ key: "delete", label: "刪除", icon: <Trash2 />, danger: true, onSelect: () => { handleDeleteMessage(getStoredActionMessageId(msg)); closeContextMenu(); } });
        return <MessageMenu items={items} />;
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
        }).map(withHiddenBlocksFolded); // 舊訊息正文裡漏收尾的 [內心]：只在顯示時收起來
    }, [displayMessages]);

    const projectionCacheRef = useRef<ProjectionCache>(new Map());
    const projectedMessages = useMemo<RenderChatMessage[]>(() => {
        const { projected, cache } = projectReplies(dedupedMessages, {
            renderDisplayText, normalizeDisplayParts, carriesPanel: canCarryFoldedPanel,
            live: new Set(liveBatches ? liveBatches.split("\n") : []), previous: projectionCacheRef.current,
        });
        projectionCacheRef.current = cache;
        // 失敗說明最多顯示一行；收掉的不佔位置
        const stale = staleNotices(projected);
        return stale.size ? projected.filter(msg => !stale.has(msg.id)) : projected;
    }, [dedupedMessages, liveBatches, normalizeDisplayParts, renderDisplayText]);

    // Build a map: startMsgId → { startIdx, endIdx, duration }
    // and a set of all message indices that belong to a voice call group
    const voiceCallGroups = useMemo(() => {
        const groups: { startId: string; startIdx: number; endIdx: number; duration: string; cancelled: boolean; callType: "voice" | "video" }[] = [];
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
                let cancelled = false;
                for (let j = i + 1; j < projectedMessages.length; j++) {
                    if (uiRole(projectedMessages[j]) !== "system") continue;
                    const c = projectedMessages[j].content;
                    // Another call start → separate call, stop
                    if (c.includes("發起了語音通話") || c.includes("发起了语音通话") || c.includes("發起了視訊通話") || c.includes("发起了视频通话")) break;
                    // Call end: 結束通話/拒絕/取消（相容"群語音通話"/"群視訊通話"）
                    if (c.includes(`結束通話了${kw}`) || c.includes(`結束通話了群${kw}`) || c.includes(`拒絕了${kw}`) || c.includes(`拒絕了群${kw}`) || c.includes(`取消了${kw}`) || c.includes(`取消了群${kw}`)) {
                        endIdx = j;
                        cancelled = c.includes(`取消了${kw}`) || c.includes(`取消了群${kw}`);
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
                    groups.push({ startId: msg.id, startIdx: i, endIdx, duration, cancelled, callType });
                    for (let k = i; k <= endIdx; k++) memberSet.add(k);
                    i = endIdx + 1;
                    continue;
                }
            }
            i++;
        }
        return { groups, memberSet };
    }, [projectedMessages]);
    const callLineOf = (msg: RenderChatMessage) => {
        const shown = getMessageDisplayContent(msg);
        return callLineKind(msg, isHiddenChatFlowMessage(msg, shown), getChatFlowVisibleContent(msg, shown));
    };
    /** 通話裡有圖的貼圖、照片：跟聊天室一樣畫出來 */
    const callPictureOf = (msg: RenderChatMessage) => hasOwnPicture(msg, label =>
        Boolean(findCustomStickerByName(msg.senderCharacterId || session.contactId, label) || findStickerByName(label)?.emoji));
    // 那一輪只有打電話、沒有文字：愛心放在那通的膠囊旁邊，原位不再留一行
    const callHearts = useMemo(() => {
        const beside = heartsBesideCalls(projectedMessages, voiceCallGroups.groups,
            msg => uiRole(msg) === "assistant" && !msg.mediaType && !!(msg.innerMonologue || msg.statusPanel) && !getChatFlowVisibleContent(msg, getMessageDisplayContent(msg)),
            msg => isHiddenChatFlowMessage(msg, getMessageDisplayContent(msg)));
        return { beside, ids: new Set([...beside.values()].flat().map(msg => msg.id)) };
    }, [getMessageDisplayContent, projectedMessages, voiceCallGroups]);
    const isRowHidden = useCallback((msg: RenderChatMessage) => (callHearts.ids.has(msg.id) && !msg.reasoningText)
        || isHiddenChatFlowMessage(msg, getMessageDisplayContent(msg)), [callHearts, getMessageDisplayContent]);

    // 信的小字點一下就打開那封信
    const [openedLetter, setOpenedLetter] = useState<{ letter: FutureLetter; kind: "letter" | "reply" | "sent"; opening: boolean } | null>(null);
    /** 失敗那行的「重新生成」：跟按「請對方回覆」一樣；重試某一則沒成的，再重試那一則 */
    const regenerateFailed = (lineId: string) => {
        if (messages.some(item => item.id === lineId && isTimedNotice(item))) {
            void resendTimedWake(session.id, lineId).then(result => {
                if (result === "waiting") showChatToast("上次那則可能還在路上，等一下再看");
                else if (result === "busy") showChatToast("他正在回，等一下再按");
                else if (result === "arrived") showChatToast("上次那則其實有送到");
            });
            return;
        }
        const retry = failedRetryRef.current;
        if (retry?.lineId === lineId) { void handleRetry(retry.msgId, Boolean(retry.reason), false, retry.reason); return; }
        // 下面本來就有那次回覆的（收到一半、動作沒做完、重試沒成）：重試它
        const line = messages.find(item => item.id === lineId);
        if (line && (noticeKind(line.content) !== "fail" || line.content.startsWith("⚠️ 重試失敗"))) {
            const last = [...messages].reverse().find(item => item.role === "user" || (item.role === "assistant" && !item.mediaType?.startsWith("tool_")));
            if (last?.role === "assistant") { void handleRetry(last.id); return; }
        }
        if (!session.isGroup) bypassReplyHoldOnce(session.id);
        void triggerAIResponse();
    };
    const openLetter = (msg: ChatMessage) => {
        const letter = loadFutureLetters().find(item => item.id === msg.mediaData?.letterId);
        const event = msg.mediaData?.letterEvent;
        const kind = event === "reply" || event === "letter" ? event : "sent";
        if (!letter || (kind === "reply" && !letter.reply)) { showChatToast("找不到這封信，可能已經刪掉了"); return; }
        setOpenedLetter({ letter, kind, opening: kind === "reply" ? letter.replyOpened === false : kind === "letter" && letter.opened === false });
    };

    // 訊息列的事件處理：沒重畫的列也要拿到最新的處理函式（例如多選模式的判斷），
    // 所以列裡一律呼叫這組固定參照，它再轉給本次渲染的版本。
    const rowEventHandlersRef = useRef({
        handleMessagePointerDown, handleMessagePointerUp, handleMessagePointerCancel, openMessageContextMenu,
        handleApproveMemoryWrite, handleIgnoreMemoryWrite, sendRichMessage, openLetter, regenerateFailed,
    });
    useLayoutEffect(() => {
        rowEventHandlersRef.current = {
            handleMessagePointerDown, handleMessagePointerUp, handleMessagePointerCancel, openMessageContextMenu,
            handleApproveMemoryWrite, handleIgnoreMemoryWrite, sendRichMessage, openLetter, regenerateFailed,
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
        openLetter: (msg: ChatMessage) => rowEventHandlersRef.current.openLetter(msg),
        regenerateFailed: (lineId: string) => rowEventHandlersRef.current.regenerateFailed(lineId),
    }), []);
    // 沒回成、後面沒有人再說話：那一行按得到「重新生成」。重試某一則沒成的，離開過就不知道是哪一則了，照舊長按重試
    const failedLine = viewingPast || isGenerating || revealState ? null : failureToRetry(projectedMessages);
    // 正在回、上一輪沒回成、多選、會自己回、晚點才回、睡覺或忙碌、只能圍觀、禁言、封鎖：不用按星星，或按了也沒用
    const noStarNeeded = isMultiSelectMode || isGenerating || !!revealState || !!failedLine || !!replyHold || !!session.isBlacklisted
            || headerPresence?.status === "sleep" || headerPresence?.status === "dnd" || headerPresence?.status === "busy"
            || isKeyboardAutoSendEnabled(session.id)
            || (!!session.isGroup && (!!session.isSpectator || isGroupMuted(session, GROUP_SELF_KEY)));
    // 長按開選單的那一列每次都重畫（選單裡的處理函式要是最新的）
    const activeRowRenderToken = {};
    // 有訊息沒存進手機、或後來補存好了：標出來的那幾列要跟著變
    const [, noteUnsaved] = useReducer((count: number) => count + 1, 0);
    useEffect(() => {
        window.addEventListener(UNSAVED_CHANGED_EVENT, noteUnsaved);
        return () => window.removeEventListener(UNSAVED_CHANGED_EVENT, noteUnsaved);
    }, []);
    // 「昨天」這類日期標籤過了午夜要換字
    const chatTimeDayKey = useTodayKey();
    const dayStamps = useMemo(() => dayStampRows(projectedMessages.flatMap((msg, index) => {
        const inCall = voiceCallGroups.memberSet.has(index);
        if (inCall ? !voiceCallGroups.groups.some(g => g.startIdx === index) : isRowHidden(msg)) return [];
        return [{ index, createdAt: msg.createdAt }];
    })), [isRowHidden, projectedMessages, voiceCallGroups]);
    // 點愛心展開的狀態列和內心獨白：訊息旁邊、通話膠囊旁邊、通話裡的都用這一支
    const renderFoldedPanel = (msg: RenderChatMessage) => {
        // 內心卡片只展示本輪實際輸出的狀態值；舊資料沒有 freshStateValues 時回退到合併快照
        const cardStateValues = msg.freshStateValues ?? msg.stateValues;
        return (
            <>
                {(msg.statusPanel || (!msg.innerMonologue && cardStateValues && cardStateValues.length > 0)) && (
                    <div className="chat-status-bare">
                        {!msg.innerMonologue && cardStateValues && cardStateValues.length > 0 && (
                            <StateValuesPanel stateValues={cardStateValues} />
                        )}
                        {msg.statusPanel && (
                            msg.statusRegionMode === "custom" && statusRegionCfg.renderHtml.trim() ? (
                                <CustomStatusFrame html={statusRegionCfg.renderHtml} raw={msg.statusPanel} />
                            ) : (
                                <BilingualTextBlock text={msg.displayProjected ? msg.statusPanel : renderDisplayText(msg.statusPanel, 6, false)} mode="markdown" defaultExpanded={session.collapseBilingualTranslation !== false ? false : true} />
                            )
                        )}
                    </div>
                )}
                {/* Inner monologue card (sticky note / journal style) */}
                {msg.innerMonologue && (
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
                            <BilingualTextBlock text={msg.displayProjected ? msg.innerMonologue : renderDisplayText(msg.innerMonologue, 6, false)} mode="markdown" defaultExpanded={session.collapseBilingualTranslation !== false ? false : true} />
                        </div>
                        {/* Signature */}
                        <div className="chat-thought-sig">
                            — {session.isGroup ? (senderNameNow(msg) || "群成員") : (character?.name || "TA")}
                        </div>
                    </div>
                )}
            </>
        );
    };
    const renderCallHeart = (msg: RenderChatMessage) => (
        <span key={msg.id} className="chat-call-heart-spot"
            onPointerDown={(e) => { e.stopPropagation(); handleMessagePointerDown(e, msg.id); }}
            onPointerUp={handleMessagePointerUp}
            onPointerCancel={handleMessagePointerCancel}
            onPointerLeave={handleMessagePointerCancel}
            onContextMenu={(e) => { e.preventDefault(); openMessageContextMenu(msg.id, { x: e.clientX, y: e.clientY }); }}>
            <button type="button" className="chat-monologue-heart chat-call-heart" {...(expandedMonologueId === msg.id ? { "data-active": "" } : {})}
                onClick={(e) => { e.stopPropagation(); if (activeMessageId !== msg.id) setExpandedThinkingId(prev => prev === msg.id ? null : msg.id); }}
                title="檢視摺疊狀態" aria-label={session.isGroup ? `${senderNameNow(msg) || "群成員"}的摺疊狀態` : "檢視摺疊狀態"}>
                <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M8 14s-6-4-6-8c0-2.5 1.5-4 3.5-4 1 0 2 .5 2.5 1.5C8.5 2.5 9.5 2 10.5 2 12.5 2 14 3.5 14 6c0 4-6 8-6 8z" fill="currentColor"/>
                </svg>
            </button>
            {activeMessageId === msg.id && renderDeleteOnlyContextMenu(() => handleDeleteMessage(getStoredActionMessageId(msg)))}
        </span>
    );
    const renderDayStamp = (createdAt: string) => (
        <div className="chat-day-row flex justify-center w-full">
            <span className="chat-sys-msg chat-day-stamp select-none" data-day-stamp="">{formatDayStamp(createdAt)}</span>
        </div>
    );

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
            if (isRowHidden(msg)) return;
            seen.add(storedId);
            ids.push(storedId);
        });
        return ids;
    }, [isRowHidden, getSelectableStoredMessageId, projectedMessages, voiceCallGroups.memberSet]);

    const multiDeleteTargetIds = useMemo(() => {
        if (selectedMessageIds.size === 0) return [];
        const storedMessages = loadChatMessages(session.id);
        const storedIndexById = new Map(storedMessages.map((msg, index) => [msg.id, index]));
        const targets = new Set<string>();

        selectedMessageIds.forEach(id => {
            if (storedIndexById.has(id)) targets.add(id);
        });
        // 夾在中間的通話點開就看得到，不算「看不到的紀錄」，不跟著刪
        const callIds = new Set([...voiceCallGroups.memberSet].map(index => projectedMessages[index].displaySourceId || projectedMessages[index].id));
        for (const msg of [...callHearts.beside.values()].flat()) callIds.add(msg.displaySourceId || msg.id);

        for (let i = 0; i < visibleSelectableMessageIds.length - 1; i += 1) {
            const leftId = visibleSelectableMessageIds[i];
            const rightId = visibleSelectableMessageIds[i + 1];
            if (!selectedMessageIds.has(leftId) || !selectedMessageIds.has(rightId)) continue;

            const leftIndex = storedIndexById.get(leftId);
            const rightIndex = storedIndexById.get(rightId);
            if (leftIndex === undefined || rightIndex === undefined || rightIndex <= leftIndex) continue;

            for (let storedIndex = leftIndex + 1; storedIndex < rightIndex; storedIndex += 1) {
                if (!callIds.has(storedMessages[storedIndex].id)) targets.add(storedMessages[storedIndex].id);
            }
        }

        return [...targets];
    }, [callHearts, projectedMessages, selectedMessageIds, session.id, visibleSelectableMessageIds, voiceCallGroups.memberSet]);

    // 每次重畫都重數一次：確認視窗開著時又來了新訊息，則數要跟著對
    const deletePrompt = (() => {
        if (!deleteRequest) return null;
        const { kind, id } = deleteRequest;
        if (kind === "call") return describeChatDelete(kind, deleteRequest.callMessages?.length ?? 0);
        if (kind === "offline-one" || kind === "offline-below" || kind === "offline-retry") {
            const index = offlineTurns.findIndex(turn => turn.id === id);
            if (kind === "offline-retry" && index === offlineTurns.length - 1) return describeLastRetry();
            return index < 0 ? null : describeChatDelete(kind, offlineTurns.length - index);
        }
        const targets = listChatMessagesToDelete(id, kind !== "one");
        if (targets.length === 0) return null;
        if (kind === "retry" && !retryNeedsConfirm(viewingPast ? loadChatMessages(session.id) : messages, id)) return describeLastRetry();
        // 通話裡的訊息收在通話列，不在可選清單裡，但畫面上展開看得到
        const visibleIds = new Set(visibleSelectableMessageIds);
        voiceCallGroups.memberSet.forEach(index => visibleIds.add(getStoredActionMessageId(projectedMessages[index])));
        for (const msg of [...callHearts.beside.values()].flat()) visibleIds.add(getStoredActionMessageId(msg));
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
        const forget = forgetToo;
        setForgetToo(false);
        const forgetIds = [...targetIds];
        void deleteWeixinCloudBeforeLocal(targetMessages, async () => {
            const gone = loadChatMessages(session.id).filter(m => targetIds.has(m.id));
            const deletedCount = deleteChatMessagesByIds(session.id, multiDeleteTargetIds);
            syncMessagesFromStorage();
            stopIfCauseDeleted();
            cancelMultiSelect();
            if (deletedCount > 0 && !returnDeletedMoney(gone)) showChatToast(`已刪除 ${deletedCount} 則紀錄`);
            if (forget) await forgetRelated(forgetIds);
        });
    };

    /* Settings panel is rendered as an overlay (not early return) to preserve chat scroll position */

    const jumpToStoredMessage = useCallback((messageId: string) => {
        const allMsgs = loadChatMessages(session.id);
        const targetIndex = allMsgs.findIndex(msg => msg.id === messageId);
        if (targetIndex < 0) return;
        stopLoadMoreAnchorTracking();
        loadMoreScrollRestoreRef.current = null;
        loadingMoreRef.current = false;
        needsInitialScrollRef.current = false;
        // 接著關面板會重讀一次：不先說「不在底部」，會被收回最近的幾則，跳不過去
        isNearBottomRef.current = false;
        const jumpTo = (list: ChatMessage[]) => {
            const fallbackMessageId = sameReplyId(list, allMsgs[targetIndex]);
            pendingSearchJumpRef.current = {
                messageId,
                ...(fallbackMessageId && fallbackMessageId !== messageId ? { fallbackMessageId } : {}),
            };
        };
        if (allMsgs.length - targetIndex > JUMP_MAX_MESSAGE_COUNT) {
            const next = pastWindowAround(allMsgs, targetIndex, LOAD_MORE_COUNT);
            jumpTo(pastSlice(allMsgs, next)?.messages ?? []);
            setPast(next);
            return;
        }

        setPast(null);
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
        jumpTo(nextMessages);

        const nextHasMore = startIndex > 0;
        visibleMessagesRef.current = nextMessages;
        hasMoreRef.current = nextHasMore;
        setHasMore(nextHasMore);
        setMessages(nextMessages);
    }, [session.id, stopLoadMoreAnchorTracking]);

    // Shared handler: reload messages + re-trigger scroll-to-bottom after call ends
    const returnFromCall = (hide: () => void, declined?: boolean) => {
        hide();
        setCallMinimized(false);
        setPast(null);
        needsInitialScrollRef.current = true;
        prevMsgCountRef.current = 0;
        syncMessagesFromStorage();
        // 群聊來電拒接、還沒接通就取消：不回話，也不用 API
        if (!declined && !isCallCancelMarker(loadChatMessages(session.id, 1)[0]?.content)) triggerReply();
    };

    const editingMessage = editingMessageId ? shownMessages.find(m => m.id === editingMessageId) : null;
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
                onEnd={declined => returnFromCall(() => setShowVoiceCall(false), declined)}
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
                onEnd={declined => returnFromCall(() => setShowVideoCall(false), declined)}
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
        <div ref={wrapperRef} className={`session-${session.id} chat-room-wrapper chat-viewport page-shell inset-0 flex flex-col z-20`} style={{ display: isActive ? undefined : "none" }} data-kbd-mode={chatViewportMode} {...(chatPortalTarget ? { "data-portal": "" } : {})} {...(bgLoading ? { "data-loading": "" } : {})} {...(bgImageResolved ? { "data-has-bg-image": "" } : {})} {...(showSettings ? { "data-settings-open": "" } : {})} data-room-art={roomPhoto ? "photo" : ""} {...(cssPhoto ? { "data-room-image": "" } : {})} {...(roomStyles.text ? { "data-room-own": "" } : {})}>
            {/* Fix D：桌布與互動版面分離。桌布貼 baseline 高度（100lvh），鍵盤開合時位置不動；
                背景圖從 wrapper 的 style 搬到這裡，wrapper 只留主題底色。 */}
            <div className="chat-wallpaper" style={{ ...chatRoomBackgroundStyle }} aria-hidden="true" />
            {/* CSS priority: session > global chat info > homepage appearance CSS. */}
            <RoomStyleTags styles={roomStyles} scope={`.session-${session.id}`} />

            {/* 全屏特效層（表情雨/禮花），不攔截任何觸控操作 */}
            <ChatScreenEffectOverlay active={activeScreenEffect} onDone={() => setActiveScreenEffect(null)} />
            {/* Header */}
            <header className="page-header chat-room-main-pane" data-ui="header">
                <div className="page-header-safe-area" />
                <div className="page-header-content">
                    <button className="page-back-btn" type="button" onClick={onBack} aria-label="返回">
                        <BackIcon />
                    </button>
                    <span className="page-title chat-thread-title">
                        <ChatThreadName>
                            {offlineMode ? "線下 · " : ""}
                            {session.isGroup
                                ? `${session.groupName || "群聊"}(${(session.participantIds?.length || 0) + (session.isSpectator ? 0 : 1)})`
                                : (session.alias || character?.name || `使用者 ${session.contactId.slice(-4)}`)}
                        </ChatThreadName>
                        {!(typingShown || isOfflineGenerating) && headerPresence && (
                            <span className="chat-typing-indicator chat-presence" data-status={headerPresence.status}>
                                <i className="chat-presence-dot" aria-hidden="true" />
                                {headerPresence.label}{headerPresence.place ? ` · ${headerPresence.place}` : ""}
                            </span>
                        )}
                        {(typingShown || isOfflineGenerating) && (
                            <span className="chat-typing-indicator">
                                {offlineMode ? "線下生成中" : `${revealState?.who || "對方"}正在輸入`}<span className="chat-typing-dots"><i/><i/><i/></span>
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

            {!offlineMode && <ChatFloatingDay scrollRef={scrollRef} />}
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
                                <OfflineIntro
                                    characterId={session.contactId}
                                    group={!!session.isGroup}
                                    spectator={!!session.isGroup && !!session.isSpectator}
                                    style={!session.isGroup && isAiSelfCharacter(session.contactId) ? null : normalizeOfflineStyle(session.offlineStyle)}
                                />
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
                                    {turn.unfinished && <div className="chat-offline-time">這段沒寫完</div>}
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
                        {offlineNotice && !isOfflineGenerating && (!("turnId" in offlineNotice.redo) || offlineTurns.some(turn => "turnId" in offlineNotice.redo && turn.id === offlineNotice.redo.turnId)) && (
                            <div className="flex justify-center w-full">
                                <ChatNoticeLine view={noticeView(offlineNotice)} onRedo={() => redoOffline(offlineNotice.redo)} />
                            </div>
                        )}
                    </div>
                )}
                {!offlineMode && (pastView ? pastView.hasOlder : hasMore) && (
                    <button
                        type="button"
                        className="chat-sys-msg chat-load-more-button"
                        onClick={pastView ? () => widenPast("older") : loadMore}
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
                        const besideHearts = callHearts.beside.get(vcGroup.startId) ?? [];
                        const chatCount = groupMessages.filter(m => uiRole(m) !== "system" && callLineOf(m) === "bubble").length;
                        return (
                            <div key={`vc-${vcGroup.startId}`} className="chat-call-row flex flex-col gap-4">
                                {dayStamps.has(idx) && renderDayStamp(msg.createdAt)}
                                <div className="chat-call-line">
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
                                    <span>{vcGroup.callType === "video" ? "視訊通話" : "語音通話"}{vcGroup.cancelled ? " 已取消" : vcGroup.duration ? ` ${vcGroup.duration}` : ""}{chatCount > 0 ? ` · ${chatCount} 則訊息` : ""}</span>
                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                                        className="ui-chevron-down-flip" {...(isExpanded ? { "data-open": "" } : {})}>
                                        <polyline points="6 9 12 15 18 9" />
                                    </svg>
                                    {activeMessageId === `vc-${vcGroup.startId}` && renderDeleteOnlyContextMenu(() => {
                                        setDeleteRequest({ kind: "call", id: vcGroup.startId, callMessages: groupMessages });
                                    })}
                                </div>
                                {besideHearts.length > 0 && <span className="chat-call-hearts">{besideHearts.map(renderCallHeart)}</span>}
                                </div>
                                {besideHearts.filter(heart => heart.id === expandedMonologueId).map(heart => <div key={heart.id}>{renderFoldedPanel(heart)}</div>)}
                                {isExpanded && (
                                    <div className="chat-vc-group-border">
                                        {groupMessages.map((gMsg) => (
                                            uiRole(gMsg) === "system" || gMsg.isRetracted ? (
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
                                                        {gMsg.isRetracted
                                                            ? `${gMsg.role === "user" ? "你" : ((session.isGroup ? senderNameNow(gMsg) : character?.name) || "對方")}收回了一則訊息`
                                                            : formatSysMsgForUI(gMsg.content, gMsg)}
                                                        {activeMessageId === gMsg.id && renderDeleteOnlyContextMenu(() => handleDeleteMessage(getStoredActionMessageId(gMsg)))}
                                                    </div>
                                                </div>
                                            ) : callLineOf(gMsg) === "none" ? null : callLineOf(gMsg) === "heart" ? (
                                                <div key={gMsg.id} className="chat-call-quiet">
                                                    {renderCallHeart(gMsg)}
                                                    {expandedMonologueId === gMsg.id && renderFoldedPanel(gMsg)}
                                                </div>
                                            ) : (
                                                <div key={gMsg.id} className={`flex ${gMsg.role === "user" ? "justify-end" : "justify-start"}`} data-call-line={gMsg.role}>
                                                    <div className="flex flex-col min-w-0">
                                                        {session.isGroup && gMsg.role !== "user" && (
                                                            <span className="chat-group-sender-name">{senderNameNow(gMsg) || ""}{renderGroupRoleBadge(gMsg.senderCharacterId)}</span>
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
                                                            className={`chat-bubble-role-${gMsg.role} ${callPictureOf(gMsg) ? "chat-bubble-media rounded-none" : "py-2 px-3 rounded-md"} break-words relative cursor-pointer`}
                                                            {...(callPictureOf(gMsg) ? { "data-media": gMsg.mediaType } : {})}
                                                            {...(activeMessageId === gMsg.id ? { "data-active": "" } : {})}
                                                        >
                                                            {callPictureOf(gMsg) ? (
                                                                <MessageBubble
                                                                    msg={gMsg}
                                                                    charName={character?.name}
                                                                    userName={userIdentity?.name || "你"}
                                                                    onShowDetail={setMediaDetailMsg}
                                                                    characterId={gMsg.senderCharacterId || session.contactId}
                                                                    onUpdate={handleBubbleUpdate}
                                                                />
                                                            ) : <BilingualTextBlock
                                                                text={gMsg.mediaType && !gMsg.content.trim() ? getChatMessagePreview(gMsg) : gMsg.displayProjected ? gMsg.content : renderDisplayText(gMsg.content, gMsg.role === "user" ? 1 : 2, false)}
                                                                mode="markdown"
                                                                defaultExpanded={session.collapseBilingualTranslation !== false ? false : true}
                                                            />}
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
                    let prevVisibleIdx = -1;
                    for (let prevIdx = idx - 1; prevIdx >= 0; prevIdx -= 1) {
                        if (voiceCallGroups.memberSet.has(prevIdx)) continue;
                        const candidate = projectedMessages[prevIdx];
                        if (isRowHidden(candidate)) continue;
                        prevVisibleMsg = candidate;
                        prevVisibleIdx = prevIdx;
                        break;
                    }
                    const showDay = dayStamps.has(idx);
                    // 中間隔著通話膠囊或日期：不是連著說的，重新算一組
                    const afterBreak = startsAfterBreak(idx, prevVisibleIdx, i => voiceCallGroups.memberSet.has(i), showDay);
                    // 上面是日期、通話或一行小字：隔 12，不是 6／7
                    const afterNote = afterBreak || (!!prevVisibleMsg && uiRole(prevVisibleMsg) === "system");
                    const isConsecutive = prevVisibleMsg && !afterBreak && !shouldShowTimestamp(msg.createdAt, prevVisibleMsg.createdAt) && uiRole(prevVisibleMsg) === uiRole(msg) && uiRole(msg) !== "system"
                        && (!session.isGroup || prevVisibleMsg.senderCharacterId === msg.senderCharacterId);
                    // The LINE layout shares a sender label and avatar for up to three
                    // minutes. Keep timestamp separators on their original schedule.
                    const gapMs = prevVisibleMsg && msg.role === "assistant"
                        ? Date.parse(msg.createdAt) - Date.parse(prevVisibleMsg.createdAt) : NaN;
                    const followsSender = !!prevVisibleMsg && !afterBreak && !prevVisibleMsg.isRetracted
                        && uiRole(msg) === "assistant" && uiRole(prevVisibleMsg) === "assistant"
                        && (!session.isGroup || (prevVisibleMsg.senderCharacterId === msg.senderCharacterId && senderNameNow(prevVisibleMsg) === senderNameNow(msg)))
                        && gapMs >= 0 && gapMs <= 3 * 60_000
                        && (isChatVisualMedia(prevVisibleMsg) || !!getMessageDisplayContent(prevVisibleMsg).trim());
                    // Hide bubbles with no visible content (empty text, stripped music tags, etc.)
                    const visibleContent = getChatFlowVisibleContent(renderMsg, bubbleDisplayContent);
                    const isVisualMedia = isChatVisualMedia(renderMsg);
                    const hiddenEmpty = isRowHidden(renderMsg);
                    const heartMoved = callHearts.ids.has(msg.id);
                    const hasFoldedPanel = !heartMoved && !!(renderMsg.statusPanel || renderMsg.innerMonologue);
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
                    const notice = isTechnicalNotice(msg) ? noticeView(msg) : null;
                    const canRegenerate = !!notice && !isGenerating && !revealState;
                    const rowDeps = [
                        canRegenerate, heartMoved,
                        renderMsg, bubbleDisplayContent, showDay, isConsecutive, followsSender, afterNote,
                        rowIsActive ? activeRowRenderToken : false,
                        editingMessageId === msg.id, highlightMessageId === msg.id, expandedMonologueId === msg.id,
                        isMultiSelectable, isMultiSelected, isBlacklistEventExpanded, voiceTextIds.has(msg.id),
                        msg.role === "user" && !!replyHold && Date.parse(msg.createdAt) >= replyHold.sinceMs,
                        session.isGroup ? session : null, session.isGroup, session.contactId, session.collapseBilingualTranslation,
                        character, userIdentity, effectiveUserAvatar, groupCharMap, session.groupExtras, renderDisplayText, showTokenUsage,
                        statusRegionCfg.renderHtml, chatTimeDayKey, isMessageUnsaved(getStoredActionMessageId(msg)),
                    ];

                    return (
                        <ChatMessageRow key={msg.id} deps={rowDeps} render={() => (
                        <div key={msg.id} className="flex flex-col gap-4" {...(hiddenEmpty ? { style: { display: "none" } } : {})} {...(isEmptyBubble && renderMsg.reasoningText && !showDay ? { "data-reasoning-only": "" } : {})}>
                            {showDay && renderDayStamp(msg.createdAt)}
                            {/* 思維鏈觸發條（Claude app 風格）：點選開啟底部彈窗 */}
                            {renderMsg.reasoningText && msg.role !== "user" && uiRole(msg) !== "system" && (
                                <div className="chat-msg-wrapper" data-role={uiRole(msg)} data-reasoning-row="" data-after-note={afterNote || undefined} style={{ marginBottom: -8 }}>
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
                                data-after-note={afterNote || undefined}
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
                                            const tapped = startPosRef.current !== null; // 按下和放開都在這一行才算點
                                            rowEvents.handleMessagePointerUp(e);
                                            if (msg.mediaData?.letterEvent && tapped && !wasLongPress && e.button === 0) rowEvents.openLetter(msg);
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
                                        className={msg.mediaData?.letterEvent
                                            ? "chat-sys-msg chat-day-stamp chat-letter-note relative cursor-pointer"
                                            : notice
                                            ? "chat-notice-row relative cursor-pointer"
                                            : isCompactSystemInstruction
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
                                        {msg.mediaData?.letterEvent ? (
                                            <span className="chat-letter-note-text">{getSystemInstructionDisplayContent(msg.content)}</span>
                                        ) : isCompactSystemInstruction ? (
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
                                                        ? `${msg.mediaData?.blacklistCharacterName || character?.name || "對方"}被你封鎖了`
                                                        : `你解除了對${msg.mediaData?.blacklistCharacterName || character?.name || "對方"}的封鎖`}
                                                </span>
                                                {isBlacklistEventExpanded && (
                                                    <span className="chat-blacklist-event-detail">
                                                        <span>時間：{formatChatUiTime(msg.createdAt)}</span>
                                                        <span>{blacklistEvent === "block"
                                                            ? `${msg.mediaData?.blacklistUserName || userIdentity?.name || "使用者"}把${msg.mediaData?.blacklistCharacterName || character?.name || "對方"}封鎖了，${msg.mediaData?.blacklistCharacterName || character?.name || "對方"}發出的訊息會被拒收`
                                                            : `${msg.mediaData?.blacklistUserName || userIdentity?.name || "使用者"}解除了對${msg.mediaData?.blacklistCharacterName || character?.name || "對方"}的封鎖，${msg.mediaData?.blacklistCharacterName || character?.name || "對方"}發出的訊息恢復正常接收`}</span>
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
                                                    : notice ? <ChatNoticeLine view={notice} onRedo={canRegenerate ? () => rowEvents.regenerateFailed(msg.id) : undefined} pressed={() => longPressTriggeredRef.current} /> : formatSysMsgForUI(msg.content, msg)}
                                            </>
                                        )}
                                        {activeMessageId === msg.id && (msg.mediaData?.letterEvent
                                            ? renderDeleteOnlyContextMenu(() => handleDeleteMessage(getStoredActionMessageId(msg)), () => startMultiSelectFromMessage(msg))
                                            : renderSystemContextMenu(msg))}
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
                                        {msg.role === "user" ? "你" : ((session.isGroup ? senderNameNow(msg) : character?.name) || "對方")}收回了一則訊息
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
                                                    title={session.isGroup ? `${senderNameNow(msg) || "群成員"}的摺疊狀態` : "檢視摺疊狀態"}
                                                    aria-label={session.isGroup ? `${senderNameNow(msg) || "群成員"}的摺疊狀態` : "檢視摺疊狀態"}
                                                    {...(activeMessageId === msg.id ? { "data-active": "" } : {})}
                                                >
                                                    <span className="chat-monologue-heart ts-18 leading-none inline-block" {...(expandedMonologueId === msg.id ? { "data-active": "" } : {})}><svg viewBox="0 0 16 16" width="18" height="18" style={{display:"block"}}><path d="M8 14s-6-4-6-8c0-2.5 1.5-4 3.5-4 1 0 2 .5 2.5 1.5C8.5 2.5 9.5 2 10.5 2 12.5 2 14 3.5 14 6c0 4-6 8-6 8z" fill="currentColor"/></svg></span>
                                                    {activeMessageId === msg.id && renderDeleteOnlyContextMenu(() => handleDeleteMessage(getStoredActionMessageId(msg)), () => startMultiSelectFromMessage(msg))}
                                                </div>
                                            ) : (
                                                <div className="chat-msg-avatar flex flex-col items-center gap-1 shrink-0">
                                                    {(() => {
                                                        const senderChar = session.isGroup && msg.senderCharacterId
                                                            ? groupSpeakerOf(msg.senderCharacterId, msg.senderName)
                                                            : character;
                                                        return (
                                                            <>
                                                    <div onDoubleClick={() => {
                                                        const targetChar = session.isGroup && msg.senderCharacterId
                                                            ? groupSpeakerOf(msg.senderCharacterId, msg.senderName)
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
                                                <span className="chat-group-sender-name">{senderNameNow(msg) || ""}{renderGroupRoleBadge(msg.senderCharacterId)}</span>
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
                                                senderName={session.isGroup && msg.role !== "user" ? senderNameNow(msg) : undefined}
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
                                                {msg.role === "user" && !(replyHold && Date.parse(msg.createdAt) >= replyHold.sinceMs) && (
                                                    <span className="chat-msg-receipt chat-msg-read">已讀</span>
                                                )}
                                                <span>{formatBubbleTime(msg.createdAt)}</span>
                                            </span>
                                            {/* 有內心或思考可看：愛心排在時間正上方，不佔高度（styles/chat.css） */}
                                            {msg.role !== "user" && hasFoldedPanel && (
                                                <button
                                                    type="button"
                                                    onClick={(e) => { e.stopPropagation(); setExpandedThinkingId(prev => prev === msg.id ? null : msg.id); }}
                                                    className="chat-monologue-heart chat-heart-above-time"
                                                    {...(expandedMonologueId === msg.id ? { "data-active": "" } : {})}
                                                    title="檢視摺疊狀態"
                                                    aria-label="檢視摺疊狀態"
                                                >
                                                    <svg viewBox="0 0 16 16" aria-hidden="true">
                                                        <path d="M8 14s-6-4-6-8c0-2.5 1.5-4 3.5-4 1 0 2 .5 2.5 1.5C8.5 2.5 9.5 2 10.5 2 12.5 2 14 3.5 14 6c0 4-6 8-6 8z" fill="currentColor"/>
                                                    </svg>
                                                </button>
                                            )}
                                        </div>}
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
                            {isMessageUnsaved(getStoredActionMessageId(msg)) && (
                                <div className="chat-msg-rejected-note" data-side={msg.role === "user" ? "self" : undefined}>還沒存進手機，先別關掉</div>
                            )}
                            {msg.role === "assistant" && msg.status === "rejected" && (
                                <div className="chat-msg-rejected-note">訊息已發出，但被對方拒收了</div>
                            )}
                            {/* 本體回覆的實際模型（與選填的 token 數）；舊訊息沒有 meta 就不顯示 */}
                            {msg.role === "assistant" && msg.meta && !session.isGroup && (() => {
                                const usageLine = formatMetaLine(msg.meta, showTokenUsage);
                                return usageLine ? <div className="chat-msg-usage-note">{usageLine}</div> : null;
                            })()}
                            {/* Voice message: text transcription bubble */}
                            {renderMsg.mediaType === "audio" && voiceTextIds.has(msg.id) && !msg.isRetracted && renderMsg.mediaData?.label && (
                                <div className={`chat-msg-wrapper`} data-role={uiRole(msg)} style={{ marginTop: -12 }}>
                                    {msg.role !== "user" && <div className="w-[40px] shrink-0" />}
                                    <div className="voice-msg-text-bubble">
                                        <BilingualTextBlock
                                            text={msg.displayProjected ? (renderMsg.displayVoiceText || renderMsg.mediaData?.label || "") : renderDisplayText(renderMsg.mediaData?.label || "", msg.role === "user" ? 1 : 2, false)}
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
                            {hasFoldedPanel && expandedMonologueId === msg.id && renderFoldedPanel(msg)}
                        </div>
                        )} />
                    );
                })}
                {/* 流式生成預覽：生成中即時顯示原文增量，結束後由正式訊息替換 */}
                {!offlineMode && !viewingPast && streamPreview && (
                    <div className="chat-stream-preview" data-ui="stream-preview">
                        {session.isGroup && streamPreview.parts && streamPreview.parts.length > 0 ? (
                            /* 按空行定型：寫完的段落立即成為獨立氣泡（與最終拆條同規則），只有最後一段帶游標打字 */
                            streamPreview.parts.map((part, i) => {
                                const senderChar = groupSpeakerOf(part.characterId, part.characterName);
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
                {!offlineMode && viewingPast && (
                    <div className="chat-past-nav">
                        <button type="button" className="chat-sys-msg chat-load-more-button" onClick={() => widenPast("newer")}>看後面的訊息</button>
                        <button type="button" className="chat-sys-msg chat-load-more-button" onClick={backToLatest}>回到最新</button>
                    </div>
                )}
                {/* Scroll anchor: browser keeps this in view when content above changes height */}
                <div style={{ overflowAnchor: 'auto', minHeight: 1, flexShrink: 0 }}>
                    {!offlineMode && !viewingPast && <StarHint messages={messages} quiet={noStarNeeded} unsaved={isMessageUnsaved} />}
                </div>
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
                        <strong>已選 {selectedMessageIds.size} 則</strong>
                        <span>
                            {multiDeleteTargetIds.length > selectedMessageIds.size
                                ? `實際刪除 ${multiDeleteTargetIds.length} 則，含看不到的紀錄`
                                : `實際刪除 ${multiDeleteTargetIds.length} 則`}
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
                    draftRef={draftRef}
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
                    onPickOfflineStyle={pickOfflineStyle}
                />
            ) : (
            <ChatTextInputBar
                ref={chatTextInputRef}
                draftRef={draftRef}
                characterName={character?.name || "對方"}
                characterId={session.contactId}
	                stickerCharacterIds={session.isGroup ? session.participantIds : undefined}
	                isGroup={!!session.isGroup}
	                isSpectator={!!session.isGroup && !!session.isSpectator}
	                muteUntilMs={session.isGroup && session.groupMutes?.[GROUP_SELF_KEY] ? new Date(session.groupMutes[GROUP_SELF_KEY]).getTime() : 0}
	                isGenerating={isGenerating && !revealState}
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
	                onOpenRichModal={(modal) => { if (modal === "photo") mediaPickRef.current?.click(); setShowPlusMenu(false); if (modal !== "photo") setRichModal(modal); }}
                onOpenCustomPlusAction={handleOpenCustomPlusAction}
                onStartVideoCall={() => { void flushReveal(session.id); cancelFollowUp(session.id); setShowPlusMenu(false); setCallInitiator("user"); setShowVideoCall(true); }}
                onStartVoiceCall={() => { void flushReveal(session.id); cancelFollowUp(session.id); setShowPlusMenu(false); setCallInitiator("user"); setShowVoiceCall(true); }}
                onSendText={handleSendText}
                onStopGeneration={clearStuckGeneration}
                onTriggerAIResponse={() => { if (!session.isGroup) bypassReplyHoldOnce(session.id); void triggerAIResponse(); }}
                onSendSticker={(name, url) => { setShowStickerPanel(false); return sendRichMessage("sticker", { label: name, stickerUrl: url }); }}
            />
            ))}

            {showConfirmMultiDelete && (
                <RoomSheet>
                <ConfirmDialog
                    title="刪除選取的訊息？"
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
                    onCancel={() => { setShowConfirmMultiDelete(false); setForgetToo(false); }}
                >
                    <ForgetMemoriesOption characterIds={memoryOwnerIds} messageIds={multiDeleteTargetIds} checked={forgetToo} onChange={setForgetToo} />
                </ConfirmDialog>
                </RoomSheet>
            )}

            {deleteRequest && deletePrompt && (
                <RoomSheet>
                <ConfirmDialog
                    title={deletePrompt.title}
                    dialogClassName={deleteRequest.kind === "retry" || deleteRequest.kind === "offline-retry" ? "rewrite-dialog" : undefined} overlayClassName={deleteRequest.kind === "retry" || deleteRequest.kind === "offline-retry" ? "rewrite-overlay" : undefined}
                    message={deletePrompt.message}
                    icon={deletePrompt.safe ? undefined : AlertCircle}
                    variant={deletePrompt.safe ? "default" : "danger"}
                    confirmLabel={deletePrompt.confirmLabel}
                    cancelLabel="取消"
                    onConfirm={handleDeleteConfirmed}
                    onCancel={() => { setDeleteRequest(null); setForgetToo(false); setRewriteReason(""); }}
                >
                    {(deleteRequest.kind === "retry" || deleteRequest.kind === "offline-retry") && <RewriteReason value={rewriteReason} onChange={setRewriteReason} persona={loadCharacters().find(c => c.id === (session.isGroup ? messages.find(m => m.id === deleteRequest.id)?.senderCharacterId : session.contactId))?.persona} />}
                    {(deleteRequest.kind === "one" || deleteRequest.kind === "below") && (
                        <ForgetMemoriesOption characterIds={memoryOwnerIds} messageIds={listChatMessagesToDelete(deleteRequest.id, deleteRequest.kind === "below").map(m => m.id)} checked={forgetToo} onChange={setForgetToo} />
                    )}
                </ConfirmDialog>
                </RoomSheet>
            )}

            {/* Settings Panel — portaled outside session-scoped CSS, preserves chat room mount */}
            {showSettings && isActive && wrapperRef.current?.parentElement && createPortal(
                <div className="chat-settings-layer absolute inset-0 z-50" style={settingsViewportStyle}>
                    <ChatSettingsPanel
                        photo={bgImageResolved}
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
            <input ref={mediaPickRef} type="file" accept={PHOTO_PICK_ACCEPT} multiple className="hidden" onChange={e => { const files = [...(e.target.files ?? [])]; e.target.value = ""; takePickedMedia(files); }} />
            {richModal === "photo" && pickedPhotos.length > 0 && (
                <PhotoPickModal
                    files={pickedPhotos}
                    videosAfter={pickedVideos.length}
                    limit={videoApi?.enableImageRecognition ? videoFrameLimit(videoApi) : undefined}
                    onAdd={() => mediaPickRef.current?.click()}
                    onRemove={file => setPickedMedia(prev => prev.filter(item => item !== file))}
                    onSend={urls => {
                        // 照選的順序一張一則，按星星才請他回，一次請求看完全部
                        for (const url of urls) if (!sendRichMessage("image", { label: "" }, "", url)) return;
                        if (pickedVideos.length) setPickedMedia(pickedVideos); else closeMediaPick();
                    }}
                    onClose={closeMediaPick}
                />
            )}
            {richModal === "photo" && pickedPhotos.length === 0 && pickedVideos.length > 0 && (
                <VideoInputModal
                    file={pickedVideos[0]}
                    dropped={pickedVideos.length - 1}
                    canSee={videoApi?.enableImageRecognition === true}
                    limit={videoFrameLimit(videoApi)}
                    onSend={sendPickedVideo}
                    onClose={closeMediaPick}
                />
            )}
            {richModal === "watch_together" && !session.isGroup && (
                <WatchTogetherView
                    chatSessionId={session.id}
                    characterName={character?.name || "他"}
                    messages={messages}
                    isGenerating={isGenerating && !revealState}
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
                    eligible={moneyEligibleCount()}
                    groupSize={session.isGroup ? (session.participantIds?.length || 0) + (session.isSpectator ? 0 : 1) : undefined}
                    onAccept={(updatedMsg, sysText, actionType) => {
                        const walletUpdatedMsg = updatedMsg.role === "assistant"
                            ? creditIncomingMoneyMessage(updatedMsg, actionType)
                            : updatedMsg;
                        if (!walletUpdatedMsg) { setMediaDetailMsg(null); return; }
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
                                className="ui-bare-btn tap-44 tap-44-xl text-[var(--c-icon)] ts-18 leading-none"
                                type="button"
                                aria-label="關閉"
                            ><X size={18} strokeWidth={1.6} /></button>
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
                                <span className="menu-label">{editingSystemInstruction ? "編輯旁白" : "編輯訊息"}</span>
                                <span className="menu-desc !mt-0">{editingSystemInstruction ? "儲存後會按目前位置更新後續上下文" : "儲存後會同步更新聊天記錄和後續上下文"}</span>
                            </div>
                            <button
                                onClick={() => { setEditingMessageId(null); setEditingContent(""); }}
                                className="ui-bare-btn tap-44 tap-44-xl text-[var(--c-icon)] ts-18 leading-none"
                                type="button"
                                aria-label="關閉"
                            ><X size={18} strokeWidth={1.6} /></button>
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
                                <span className="menu-desc !mt-0">儲存後會依修改後的文字重新分段</span>
                            </div>
                            <button
                                onClick={() => { setEditingResponseBatchId(null); setEditingResponseRoundId(null); setEditingResponseContent(""); }}
                                className="ui-bare-btn tap-44 tap-44-xl text-[var(--c-icon)] ts-18 leading-none"
                                type="button"
                                aria-label="關閉"
                            ><X size={18} strokeWidth={1.6} /></button>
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
                                正在刪除 {cloudDeletePending.count} 則微信雲端記錄，請不要關閉頁面。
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
            {openedLetter && (
                <LetterReader
                    letter={openedLetter.letter}
                    kind={openedLetter.kind}
                    opening={openedLetter.opening}
                    onClose={() => {
                        if (openedLetter.kind !== "sent") markEnvelopeOpened(openedLetter.letter.id, openedLetter.kind);
                        setOpenedLetter(null);
                    }}
                />
            )}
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
