// lib/chat-storage.ts

import { clipText } from "./clip-text";
import { DELETED_PREVIEW, isTechnicalNotice } from "./chat-line-notes";
import { noteLateMessage } from "./late-messages";
import { noteChangedMessage } from "./changed-messages";
import { followBridgeMessage } from "./outside-memory";
import { moveReplaced } from "./replaced-replies";
import { clearReplyVersions, forgetReplyVersions, syncVersionQuotes } from "./reply-versions-store";
import {
    chatDb,
    initChatDb,
    dbPutMessage, dbWriteMessage, dbDeleteMessage, dbDeleteMessagesBySession, dbDeleteMessagesByIds,
    dbPutMessages, dbPutSessions, dbPutContacts, dbDeleteSession,
    dbReplaceContacts, dbReplaceSessions, dbBulkPutMessages,
} from "./chat-db";
import { resolveUserIdentity } from "./settings-storage";
import { loadCharacters, saveCharacters } from "./character-storage";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { removeGroupTopics } from "./group-topic-boxes";
import { emitChatPluginEvent, runChatPluginTransformSync } from "./chat-plugin-hooks";
import { parseAIResponse } from "./rich-message-parser";
import { guardSavedVoice } from "./voice-sometimes";
import { withHiddenBlocksFolded } from "./hidden-blocks";
import { normalizeSimplifiedText } from "./simplified-normalizer";
import { extractTextToolDirectiveText } from "./text-tool-protocol";
import type { TypingSpeedSettings } from "./typing-speed";
import type { ReplyCountSettings } from "./reply-count";
import { storedIdOf, withVoiceAudio } from "./rescued-voice";
import { findUserAvatarChangeIntent, inferAvatarDecisionFromReply } from "./chat-avatar-intent";

export const DEFAULT_VISION_IMAGE_PROMPT_LIMIT = 1;
export const MAX_VISION_IMAGE_PROMPT_LIMIT = 20;
export const CHAT_INITIAL_VISIBLE_MESSAGE_COUNT = 50;
export const CHAT_LOAD_MORE_MESSAGE_COUNT = 30;

export function normalizeVisionImagePromptLimit(value: unknown): number {
    if (value === undefined || value === null || value === "") return DEFAULT_VISION_IMAGE_PROMPT_LIMIT;
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return DEFAULT_VISION_IMAGE_PROMPT_LIMIT;
    return Math.max(0, Math.min(MAX_VISION_IMAGE_PROMPT_LIMIT, Math.floor(parsed)));
}

export type ChatContact = {
    id: string; // unique contact id
    characterId: string; // links to global character in character-storage.ts
    nickname?: string;
    addedAt: string; // ISO date
};

export type ChatSession = {
    id: string;
    contactId: string;
    lastMessageId?: string;
    lastMessagePreview?: string;
    unreadCount: number;
    updatedAt: string; // ISO date
    isPinned: boolean;
    backgroundImage?: string; // Add support for custom background
    /** 僅當前私聊裡展示的使用者頭像；不修改使用者身份、主頁或其他會話 */
    userAvatarOverride?: string;
    /** 使用者更換當前會話頭像後是否通知角色。未設定時預設開啟 */
    notifyCharacterOnUserAvatarChange?: boolean;
    /** 角色給使用者設定的私聊備註；會顯示在“查手機”的真實私聊列表中。 */
    characterRemarkForUser?: string;
    /** 角色給使用者備註的最後更新時間。 */
    characterRemarkForUserUpdatedAt?: string;
    /** 使用者修改“給TA備註”後是否立即通知角色並觸發回應；預設關閉。 */
    notifyCharacterOnAliasChange?: boolean;
    autoReplied?: boolean; // Whether the initial greeting auto-reply has been triggered
    alias?: string;
    videoBackground?: string;
    voiceBackground?: string;
    isBlacklisted?: boolean;
    customCSS?: string;
    isMuted?: boolean;
    bilingualTranslationEnabled?: boolean;
    collapseBilingualTranslation?: boolean;
    /** 丟棄角色輸出的無效表情包（名稱不在角色表情包與內建表情中時直接濾除該訊息） */
    discardInvalidStickers?: boolean;
    bilingualTranslationPrompt?: string;
    offlineBilingualTranslationPrompt?: string;
    nativeExpandedToolSourceIds?: string[];
    visionImagePromptLimit?: number;
    /** false 表示當前私聊明確覆蓋全域性最近圖片數量；舊會話預設跟隨已設定的全域性值 */
    visionImagePromptLimitUsesGlobal?: boolean;
    /** 流式生成（線上）：開啟後該會話的線上 AI 回覆邊生成邊顯示（預設關，保持原整段請求行為） */
    streamOnline?: boolean;
    /** 流式生成（線下）：開啟後該會話的線下 AI 回覆邊生成邊顯示（預設關，保持原整段請求行為） */
    streamOffline?: boolean;
    /** 這個聊天室自己的打字速度（lib/typing-speed.ts）；沒有就跟聊天設定的一樣 */
    typingSpeed?: TypingSpeedSettings;
    /** 這個聊天室自己的回覆則數（lib/reply-count.ts）；沒有就跟聊天設定的一樣 */
    replyCount?: ReplyCountSettings;
    /**
     * 線下摘要自動補提：模型沒寫 <summary> 時再發一次小請求讓它補。預設開；
     * 關掉就只調一次 API，那一輪沒摘要（不進短期記憶的事件流）。按次計費的介面想省一半呼叫時關它。
     */
    offlineSummaryRetry?: boolean;
    /** 線下寫法（本體以外、線下格式沒改過時生效）：預設／內心／動作／輕快。沒有這一欄＝沒選過，用預設 */
    offlineStyle?: "plain" | "inner" | "action" | "brisk";
    /**
     * 角色專屬提示音（私聊聊天資訊裡設定）。按種類覆蓋全域性聊天資訊裡的同名配置：
     * 會話裡顯式設定的欄位優先，其餘（音訊來源、子開關等）繼承全域性；群聊暫無設定入口。
     */
    sounds?: ChatSoundsConfig;
    // Group chat fields
    isGroup?: boolean;
    groupName?: string;
    participantIds?: string[]; // characterId array
    groupVideoBackgrounds?: Record<string, string>; // characterId|"self" → image ID
    // Group admin fields ("self" = the user)
    groupOwnerId?: string; // "self" | characterId; legacy groups default to "self", spectator groups to first member
    groupAdminIds?: string[]; // characterId | "self"
    groupMutes?: Record<string, string>; // (characterId | "self") → mute expiry ISO
    allowAdminActionsOnUser?: boolean; // characters may kick/mute the user (default off)
    /** 群裡的路人（lib/group-extras.ts）；沒有就跟以前一樣 */
    groupExtras?: Array<{ id: string; name: string; intro: string; avatar?: string }>;
    isSpectator?: boolean; // 圍觀群：使用者不在群內，只能生成/線下
    /** 成員進出的時間（lib/group-membership.ts）：進群前、離群後的內容不算他看過 */
    memberChanges?: Array<{ id: string; type: "join" | "leave"; at: string }>;
};

export type ChatMessageStatus = "sending" | "sent" | "read" | "failed" | "rejected";
export type ChatMessageRole = "user" | "assistant" | "system" | "tool";

export type StateValue = { name: string; value: number };
export type NativeToolCallRecord = { id: string; name: string; args: Record<string, unknown>; thoughtSignature?: string };
export type NativeToolResultRecord = { toolCallId: string; name: string; content: string };

/** 時光信的動靜：她寄出／送到他手上／他回信送到／他寄來的信送到／他寫好寄出（畫面上沒有這一行） */
export type LetterEvent = "sent" | "arrived" | "reply" | "letter" | "wrote";

export type ChatMessage = {
    id: string;
    sessionId: string;
    role: ChatMessageRole;
    content: string;
    status: ChatMessageStatus;
    createdAt: string; // ISO date
    order?: number; // Stable per-session display order
    responseBatchId?: string; // Assistant raw-response batch id
    rawResponseText?: string; // Assistant raw response before parsing/splitting
    responseRoundId?: string; // Group-chat whole-round id shared across all bubbles in one assistant turn
    toolExecutionId?: string; // Links visible tool attachments to their persisted tool result
    /** 失敗說明背後的原始錯誤（金鑰已遮），只給她在「看完整訊息」看 */
    noticeDetail?: string;
    /** 「定時訊息沒有送出」那一行：她原本排的那一筆和開始送的時間，重新傳送用（見 timed-wake-failed） */
    timedWake?: { wake: import("./timed-wake-storage").TimedWakeSchedule; startedAt: number; unsure?: true };
    editableResponseText?: string; // Processed text shown in the reply editor
    isRetracted?: boolean;
    /** 收回的時候他還沒回過話：這則從來沒交給他看，之後不管回幾次都不送內容 */
    retractedUnseen?: boolean;
    mediaType?: "image" | "audio" | "video"
        | "red_packet" | "transfer" | "location"
        | "poke" | "sticker" | "quote" | "dice"
        | "voice_call" | "video_call"
        | "meeting_invite"
        | "accept_red_packet" | "decline_red_packet" | "accept_transfer" | "decline_transfer"
        | "payment_request" | "accept_payment_request" | "decline_payment_request"
        | "music" | "music_share" | "music_notify" | "music_not_found"
        | "xiaohongshu_note_share"
        | "gift"
        | "contact_card"
        | "app_card"
        | "tool_notice"
        | "tool_call"
        | "tool_result"
        | "memory_write_request"
        | "reading_discuss"
        | "system_instruction"
        | "group_admin_notice"
        | "media_file"
        | `plugin:${string}`; // 聊天外掛自定義訊息型別（由註冊該 kind 的外掛渲染氣泡）
    origin?: "chat" | "reading_discuss" | "custom_app" | "custom_app_background" | "story_floating_phone";
    mediaUrl?: string;
    /** 只在組提示詞的那份副本上：這輪剛傳的照片用大張；長截圖切開後，第二塊起放 visionMore。不存 */
    visionLarge?: boolean;
    visionMore?: string[];
    /** 同上，也不存：她這輪傳的影片，抽出來的畫面（data URL）；visionPast＝之前傳的影片 */
    visionFrames?: string[];
    visionPast?: boolean;
    mediaData?: {
        amount?: number;          // 紅包/轉賬金額
        count?: number;           // 紅包個數
        label?: string;           // 紅包留言/轉賬備註/照片描述/位置名/表情名
        status?: "pending" | "opened" | "received" | "declined" | "paid" | "canceled";  // 紅包/轉賬/代付狀態
        quoteMessageId?: string;  // 引用訊息 ID
        quotePreview?: string;    // 引用訊息預覽文本
        quoteRole?: ChatMessageRole; // 引用訊息的 role
        stickerUrl?: string;      // 表情包圖片路徑
        diceFace?: number;        // 骰子點數（1-6），氣泡翻滾後定格並與全屏動效一致
        pokeSender?: string;      // 拍一拍發起人名字
        pokeTarget?: string;      // 拍一拍目標名字
        contactCardName?: string; // 名片被推薦人名字（渲染時按推薦人同世界即時解析，未建檔也可成卡）
        senderName?: string;      // 轉賬發起人顯示名（群聊）
        recipientId?: string;     // 轉賬收款人角色 ID
        recipientName?: string;   // 轉賬收款人顯示名
        claimedBy?: string[];     // 群紅包已領取人名列表
        declinedBy?: string[];    // 群紅包退回的人名：他不能再領，其他人照樣可以
        handledIds?: string[];    // 領過或退過的人的編號（使用者是 "user"）；舊的沒有，照名字認
        claimedAmounts?: Record<string, number>; // 拼手氣紅包：每人領取金額
        walletTransactionId?: string; // 傳送紅包/轉賬時扣款流水
        walletRefundTransactionId?: string; // 被拒收/退回時退款流水
        walletDepositTransactionId?: string; // 領取紅包/轉賬時入賬流水
        shoppingGiftId?: string; // 購物訂單中的可送禮物例項 ID
        giftOrderId?: string;    // 禮物來源訂單 ID
        giftItemId?: string;     // 禮物來源商品 ID
        giftName?: string;       // 禮物商品名
        giftMerchantLabel?: string; // 禮物來源商家
        giftPriceLabel?: string; // 禮物商品價格
        giftPreviewIcon?: string;// 禮物展示圖示
        giftTone?: "ivory" | "mist" | "blush" | "graphite";
        giftDeliveredAt?: string;// 到貨時間
        giftSentAt?: string;     // 送出時間
        paymentRequestId?: string; // 代付請求 ID
        shoppingOrderId?: string;  // 代付關聯購物訂單 ID
        paymentRequestAmountLabel?: string; // 代付金額展示
        paymentRequestItemsText?: string;   // AI 輸出的代付商品文本
        paymentRequestItems?: Array<{
            title: string;
            detail: string;
            priceLabel: string;
            quantityLabel: string;
        }>;
        paymentRequestSummary?: string;
        paymentRequesterId?: string;
        paymentRequesterName?: string;
        paymentPayerId?: string;
        paymentPayerName?: string;
        paymentRequestedAt?: string;
        paymentResolvedAt?: string;
        paymentWalletTransactionId?: string;
        blackMarketTheaterLocalId?: string;
        blackMarketTheaterTemplateId?: string;
        blackMarketTheaterTitle?: string;
        blackMarketTheaterCodeName?: string;
        blackMarketTheaterRarity?: string;
        blackMarketTheaterSynopsis?: string;
        blackMarketTheaterGlyph?: string;
        blackMarketTheaterStartedAt?: string;
        claimer?: string;         // 領取/接受動作的執行人名
        owner?: string;           // 領取/接受動作的目標人名（誰發的紅包/轉賬）
        adminAction?: "transfer_owner" | "set_admin" | "unset_admin" | "kick" | "invite" | "mute" | "unmute"; // 群管理操作型別
        adminActorName?: string;  // 群管理操作執行人顯示名
        adminTargetName?: string; // 群管理操作目標顯示名
        adminMuteMinutes?: number;// 禁言時長（分鐘）
        blacklistEvent?: "block" | "unblock"; // 模擬拉黑系統事件型別（私聊：使用者拉黑/解除拉黑角色）
        blacklistCharacterName?: string; // 拉黑事件發生時的角色名（用於事件詳情與上下文）
        blacklistUserName?: string;      // 拉黑事件發生時的使用者名稱（用於事件詳情與上下文）
        musicTitle?: string;      // 音樂標題
        musicArtist?: string;     // 音樂歌手
        xiaohongshuAuthor?: string;       // 小紅書分享作者
        xiaohongshuTitle?: string;        // 小紅書分享標題
        xiaohongshuBody?: string;         // 小紅書分享正文
        xiaohongshuDescription?: string;  // 小紅書分享圖片/影片描述
        xiaohongshuNoteType?: "post" | "video";
        xiaohongshuTags?: string[];
        xiaohongshuImageAssetId?: string;
        xiaohongshuCoverIcon?: string;
        xiaohongshuTone?: string;
        callDuration?: string;    // 通話時長（如 05:23）
        callDropped?: boolean;    // 沒按掛斷鍵通話就結束了（離開畫面、被切掉）；舊紀錄沒有
        voiceDuration?: number;   // 語音條時長（秒）
        synthesizedFromText?: string; // 語音條當前音訊對應的合成文本
        rescuedVoices?: Record<string, string>; // 從原文補救出來的語音條：要唸的字 → 合成好的音訊（rescued-voice.ts）
        voiceTone?: string; // 他標了怎麼唸的那份字（只在合成時用，見 voice-tone.ts）
        synthesizedEmotion?: string; // 舊語音條存的情緒（現在合成不指定情緒，也不拿它判斷要不要重做）
        memoryContent?: string;   // 記憶寫入內容
        memoryCharacterId?: string;    // 誰想記的（群聊）
        memoryCharacterName?: string;
        memoryReason?: string;    // 記憶寫入原因
        memoryImportance?: number;// 記憶寫入重要性
        memoryRequestStatus?: "pending" | "approved" | "ignored";
        /** 角色發起的線下見面邀請。 */
        floatInviteId?: string;   // 主動約你出門的邀約卡 ID（float_invites_v1）
        meetingInviteStatus?: "pending" | "accepted" | "declined";
        meetingInviteCharacterId?: string;
        meetingInviteCharacterName?: string;
        /** 角色本輪輸出的邀請卡片原始欄位，交給自定義 HTML 靈活渲染。 */
        meetingInviteRaw?: string;
        meetingInviteTitle?: string;
        meetingInviteDescription?: string;
        meetingInviteAcceptResponse?: string;
        meetingInviteDeclineResponse?: string;
        meetingInviteResolvedAt?: string;
        meetingInviteStorySessionId?: string;
        fileType?: "audio" | "image" | "video" | "file";
        fileName?: string;
        fileDuration?: number;
        /** 使用者傳的影片：封面（media-store）。有這欄才用影片泡泡，工具給的影片照舊 */
        videoCover?: string;
        /** 抽出來給他看的畫面（media-store），照時間先後；重新生成還要用，所以留著 */
        videoFrames?: string[];
        videoCoverOnly?: boolean;
        videoLive?: boolean;
        useReferenceImage?: boolean; // AI photo tag: whether to send the character reference image to the generator
        imageGenerationMediaRef?: string;
        imageGenerationPrompt?: string;
        imageGenerationUsedReference?: boolean;
        imageGenerationStatus?: "pending" | "failed" | "generated";
        imageGenerationError?: string;
        mediaCompressedAt?: string;
        mediaCleanedAt?: string;
        /** 她在「照片和影片」親手刪的；一定同時有 mediaCleanedAt */
        mediaDeletedAt?: string;
        readingBookTitle?: string; // 閱讀討論所屬書名，用於 prompt 短期記憶邊界
        readingBookId?: string; // 是哪一本（同名的書分得開）；舊訊息沒有
        appId?: string;
        appName?: string;
        appCardTitle?: string;
        appCardBody?: string;
        appCardSummary?: string;
        appCardTone?: string;
        appCardLayout?: Record<string, unknown>;
        appDirectiveId?: string;
        appDirectiveLabel?: string;
        appDirectiveArgs?: string[];
        appDirectiveRaw?: string;
        appSceneId?: string;
        appSceneTag?: string;
        appTags?: string[];
        appHistoryText?: string;
        appHistoryRole?: ChatMessageRole;
        /** 現實橋同一次也寫進了這位的記憶：這則收回、改掉時一起處理 */
        bridgeMemoryOf?: string;
        /** 這張卡片的內容，同一次已經另外寫成一則文字；給角色看時只算那則 */
        alsoAsText?: boolean;
        avatarRecommendationForCharacterId?: string;
        avatarRecommendationStatus?: "pending" | "accepted" | "declined";
        /** 內部系統事件只在聊天流裡顯示一條小橫條，不展示完整系統指令卡片。 */
        compactSystemInstruction?: boolean;
        /** 該內部系統事件需要作為私聊短期事件進入統一記憶時間線。 */
        shortTermMemoryEvent?: boolean;
        /** 時光信在私聊留下的那行小字（見 letter-notices） */
        letterEvent?: LetterEvent;
        letterId?: string;
    };
    isTyping?: boolean; // temporary flag for UI rendering
    statusPanel?: string; // AI display-only status content from [狀態列] tags
    statusRegionMode?: "custom"; // 該訊息生成時會話處於自定義狀態列模式（預設=原生渲染）
    innerMonologue?: string; // AI inner monologue content from [內心] tags
    reasoningText?: string; // 模型思維鏈（reasoning/CoT）內容，掛在回覆批次的第一條氣泡上
    stateValues?: StateValue[]; // parsed character state values from inner monologue
    // 本輪回覆實際輸出的狀態值（未合併歷史）。undefined = 舊資料（渲染時回退到 stateValues）；
    // [] = 本輪明確沒輸出（內心卡片不顯示狀態面板）。stateValues 仍存合併快照供狀態鏈讀取。
    freshStateValues?: StateValue[];
    followUpIndex?: number; // which follow-up round produced this message (1 = first follow-up)
    /** 他先開口的那一次（固定時間、冷場重連、稍後聯絡）：同一次的每則都一樣。追發看 followUpIndex；沒有就是不知道，舊訊息不補 */
    proactiveId?: string;
    nativeToolCalls?: NativeToolCallRecord[]; // assistant native function/tool calls for prompt replay
    nativeToolResult?: NativeToolResultRecord; // tool result paired with an assistant native tool call
    nativeToolReasoning?: string; // provider reasoning content required by some tool APIs
    nativeToolOpenRouterReasoningDetails?: unknown[]; // OpenRouter provider-private reasoning state for tool replay
    /** 本體（ai_self）私聊回覆生成當下記下的實際模型與 token 用量；舊訊息沒有，渲染只讀這裡 */
    meta?: { model?: string; usage?: { prompt?: number; completion?: number; total?: number } };
    cloudSync?: {
        source: "weixin-cloud";
        botId?: string;
        externalId?: string;
        direction?: "inbound" | "outbound" | "local";
        syncedAt?: string;
        /** 雲端主動回覆對應的本地觸發訊息，用於跨時鐘因果排序。 */
        replyAfterLocalMessageId?: string;
    };
    // Group chat fields
    senderCharacterId?: string; // which character sent this assistant message in a group chat
    senderName?: string; // cached display name to avoid repeated lookups
};

export type MeetingInviteCardConfig = {
    mode: "native" | "custom";
    /** 附加到私聊提示詞中的邀請輸出約定；固定控制標記仍由系統兜底。 */
    contract: string;
    /** 沙盒中執行的 HTML/CSS/JS；可用 window.STATUS_RAW / {{RAW}} 讀取卡片資料。 */
    renderHtml: string;
    previewRaw: string;
};

export const DEFAULT_MEETING_INVITE_CONTRACT = [
    "當你確實希望與使用者線下見面時，才輸出一張邀請卡片；不要機械邀請，不要頻繁邀請，每輪最多一次。",
    "卡片內容必須結合當前語境與人設填寫，按下面格式逐行輸出：",
    "邀請人=<你的名字>",
    "標題=<你給使用者的邀請標題>",
    "說明=<本次見面的具體說明>",
    "同意反應=<使用者同意後你會說的話>",
    "拒絕反應=<使用者拒絕後你會說的話>",
].join("\n");

export const DEFAULT_MEETING_INVITE_PREVIEW = "邀請人=江來汛\n標題=江來汛給你遞來了一張心動邀請函💌\n說明=就在樓下車裡，暖氣打好了，想抱抱你、親親你，順便帶你吃宵夜\n同意反應=算你有良心！趕緊套好外套下樓，副駕駛已經給你留好了，抱不到五分鐘誰也別想走！\n拒絕反應=寶寶你耍我呢……小狗真要在車裡凍死了，你真忍心看我一個人在這受凍啊？\n狀態=pending";

export const DEFAULT_MEETING_INVITE_RENDER = `<style>
*{box-sizing:border-box}body{margin:0;background:transparent;color:#47382d;font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}.card{padding:16px;border-radius:16px;background:linear-gradient(145deg,#fffaf2,#fff);border:1px solid rgba(160,120,76,.18);box-shadow:0 8px 24px rgba(82,58,34,.10)}.eyebrow{font-size:10px;letter-spacing:.16em;opacity:.56;margin-bottom:8px}.title{display:block;font-size:15px;line-height:1.45}.desc{margin:7px 0 14px;font-size:12px;opacity:.65}.actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}.actions button{border-radius:10px;padding:9px 8px;font:inherit}.decline{border:1px solid rgba(71,56,45,.16);background:rgba(255,255,255,.72);color:inherit}.accept{border:0;background:#4b4038;color:#fff}.result{font-size:12px;opacity:.72}
</style>
<section class="card"><div class="eyebrow">OFFLINE INVITATION</div><strong id="title" class="title"></strong><p id="desc" class="desc"></p><div id="actions" class="actions"><button class="decline" data-meeting-action="decline">不同意（不要見面）</button><button class="accept" data-meeting-action="accept">同意</button></div><div id="result" class="result" hidden></div></section>
<script>
const data={};for(const line of (window.STATUS_RAW||'').split(/\\n+/)){const i=line.indexOf('=');if(i>0)data[line.slice(0,i).trim()]=line.slice(i+1).trim()}
document.getElementById('title').textContent=data['標題']||((data['邀請人']||'他')+'想邀請你見面，是否同意？');document.getElementById('desc').textContent=data['說明']||'';const status=data['狀態']||'pending';if(status!=='pending'){document.getElementById('actions').hidden=true;const result=document.getElementById('result');result.hidden=false;result.textContent=status==='accepted'?(data['同意反應']||'已同意，正在進入見面劇情'):(data['拒絕反應']||'已選擇不見面')}
</script>`;

export function resolveMeetingInviteCardConfig(settings?: ChatAppSettings): MeetingInviteCardConfig {
    const raw = settings?.meetingInviteCard;
    return {
        mode: raw?.mode === "custom" ? "custom" : "native",
        contract: typeof raw?.contract === "string" ? raw.contract : DEFAULT_MEETING_INVITE_CONTRACT,
        renderHtml: typeof raw?.renderHtml === "string" ? raw.renderHtml : DEFAULT_MEETING_INVITE_RENDER,
        previewRaw: typeof raw?.previewRaw === "string" ? raw.previewRaw : DEFAULT_MEETING_INVITE_PREVIEW,
    };
}

export type ChatAppSettings = {
    globalAppBackground?: string; // base64 or URL
    /** 私聊內“我的頭像”預設值；單獨會話頭像優先 */
    globalChatUserAvatar?: string;
    /** 私聊背景預設值；單獨會話背景優先 */
    globalChatBackgroundImage?: string;
    /** 聊天室 CSS 預設值；單獨會話 CSS 優先，主頁外觀 CSS 優先順序最低 */
    globalChatCustomCSS?: string;
    /** 全域性私聊的邀請見面卡片輸出契約與沙盒渲染。 */
    meetingInviteCard?: MeetingInviteCardConfig;
    /** 私聊預設傳入的最近圖片數量；單獨會話設定優先 */
    globalVisionImagePromptLimit?: number;
    timeAware?: boolean; // When true, inject timestamps into prompt so AI knows message timing (default: true)
    promptViewerEnabled?: boolean; // When true, show the floating prompt viewer entry
    quickActionEnabled?: boolean; // When true, show the floating quick action entry
    browserNotificationsEnabled?: boolean; // When true, send browser Notification API alerts when page is hidden
    enterToSendEnabled?: boolean; // When true, Enter sends chat input and Shift+Enter inserts a newline
    callVibrationEnabled?: boolean; // 語音/影片來電等待接聽時迴圈振動（預設開；iOS 網頁不支援振動則無效果）
    maxToolRounds?: number; // 單條訊息的工具迴圈輪數上限（預設 5；每輪=一次模型請求，輪內呼叫條數不限）
    /** 全域性聊天提示音配置（新訊息/傳送訊息/來電/致電/結束通話），在“全域性聊天資訊”裡設定 */
    globalChatSounds?: ChatSoundsConfig;
    floatingDockEnabled?: boolean; // 懸浮球貼邊半隱藏收攏模式（預設關）
    /** 台灣繁中用語：提示詞加一句用台灣繁體與慣用語（預設開；沒存過＝開） */
    taiwanPhrasing?: boolean;
    /** 回覆出現的速度，全部聊天共用（lib/typing-speed.ts）；沒存過＝自然 */
    typingSpeed?: TypingSpeedSettings;
    /** 線上聊天一次回覆傳幾則，全部聊天共用（lib/reply-count.ts）；沒存過＝不限 */
    replyCount?: ReplyCountSettings;
    /** 內建文風：會生成長文的 App 預設都帶（預設開；沒存過＝開），見 lib/house-prose.ts */
    houseProse?: boolean;
    /** 內建文風她改過的段落（沒改過的不存，跟著更新走；空字串＝那段不送） */
    houseProseText?: Partial<Record<"common" | "fiction" | "first" | "interview" | "cocreate", string>>;
    showTokenUsage?: boolean; // 本體角色回覆下方的模型名後面加顯示 token 數（預設關）；設定在「API 設定」的用量紀錄
};

// ── 聊天提示音配置 ────────────────────────────────────────────────

export type ChatSoundKind = "newMessage" | "sendMessage" | "incomingCall" | "outgoingCall" | "hangup";

export type ChatSoundConfig = {
    /** 是否開啟該提示音 */
    enabled?: boolean;
    /** 音訊來源："file"=使用者上傳的音訊檔案（IndexedDB 資產 id）；"url"=音訊 URL */
    sourceType?: "file" | "url";
    /** sourceType="file" 時為資產 id；sourceType="url" 時為音訊地址 */
    value?: string;
    /** （僅新訊息音效）開啟後當前正開啟該聊天時，角色新訊息不播放音效 */
    muteActiveChat?: boolean;
    /** （僅新訊息音效）開啟後同一角色連續多條訊息只播一次音效 */
    notifyOncePerBurst?: boolean;
};

export type ChatSoundsConfig = {
    newMessage?: ChatSoundConfig;
    sendMessage?: ChatSoundConfig;
    incomingCall?: ChatSoundConfig;
    outgoingCall?: ChatSoundConfig;
    hangup?: ChatSoundConfig;
};

/**
 * 提示音配置解析：私聊角色專屬（單獨會話 sounds）＞ 全域性聊天資訊（globalChatSounds）。
 * 會話裡顯式設定的欄位（開關 / 音訊來源 / 子開關）覆蓋全域性，其餘欄位繼承全域性；
 * “專屬開啟但沒配音訊”時沿用全域性音訊，“專屬關閉”則該角色不播這個音。
 */
export function resolveChatSoundConfig(
    kind: ChatSoundKind,
    session: Pick<ChatSession, "sounds"> | null | undefined,
): ChatSoundConfig {
    const merged: ChatSoundConfig = { ...(loadChatAppSettings().globalChatSounds?.[kind] ?? {}) };
    const own = session?.sounds?.[kind];
    if (own) {
        // 只覆蓋會話裡顯式設定的欄位；undefined（如“清除音訊”後的殘留鍵）不參與覆蓋
        for (const [key, value] of Object.entries(own)) {
            if (value !== undefined) (merged as Record<string, unknown>)[key] = value;
        }
    }
    return merged;
}

/** 按 id 從會話快取取會話（提示音等同步讀取路徑用；找不到時返回 null）。 */
export function findChatSessionById(sessionId: string): ChatSession | null {
    return loadChatSessions().find(s => s.id === sessionId) ?? null;
}

/** 單條訊息工具迴圈輪數上限（預設 5，夾在 1–20 之間） */
export function getMaxToolRounds(): number {
    const raw = loadChatAppSettings().maxToolRounds;
    if (typeof raw !== "number" || !Number.isFinite(raw)) return 5;
    return Math.max(1, Math.min(20, Math.round(raw)));
}

/** 視覺上下文數量：單獨會話 > 全域性聊天資訊 > 內建預設值，私聊與群聊通用。 */
export function resolveVisionImagePromptLimit(session: Pick<ChatSession, "visionImagePromptLimit" | "visionImagePromptLimitUsesGlobal" | "isGroup"> | null | undefined): number {
    const globalValue = loadChatAppSettings().globalVisionImagePromptLimit;
    if (session?.visionImagePromptLimitUsesGlobal === false) {
        return normalizeVisionImagePromptLimit(session.visionImagePromptLimit);
    }
    return normalizeVisionImagePromptLimit(globalValue ?? session?.visionImagePromptLimit);
}

/** 聊天內使用者頭像：單獨會話 > 全域性聊天資訊 > 使用者資料頭像，私聊與群聊通用。 */
export function resolveChatUserAvatar(
    session: Pick<ChatSession, "userAvatarOverride" | "isGroup"> | null | undefined,
    identityAvatar?: string | null,
): string {
    return session?.userAvatarOverride || loadChatAppSettings().globalChatUserAvatar || identityAvatar || "";
}

/** 聊天背景：單獨會話 > 全域性聊天資訊，私聊與群聊通用。 */
export function resolveChatBackgroundImage(session: Pick<ChatSession, "backgroundImage" | "isGroup"> | null | undefined): string {
    if (session?.backgroundImage) return session.backgroundImage;
    return loadChatAppSettings().globalChatBackgroundImage || "";
}

/** 會話是否開啟線上流式生成（預設關；按會話獨立控制，單聊/群聊都生效） */
export function isSessionStreamingEnabled(session: Pick<ChatSession, "streamOnline" | "streamOffline"> | null | undefined, online: boolean): boolean {
    if (!session) return false;
    return online ? session.streamOnline === true : session.streamOffline === true;
}

export const CHAT_APP_SETTINGS_UPDATED_EVENT = "chat-app-settings-updated";
export const CHAT_MESSAGE_PUSHED_EVENT = "chat-message-pushed";
export const CHAT_MESSAGES_DELETED_EVENT = "chat-messages-deleted";
export const CHAT_REQUEST_REPLY_EVENT = "chat-request-reply";
/** 長按編輯整批迴復後重建訊息：攜帶新訊息與編輯後的原文，供雲同步回寫。 */
export const CHAT_RESPONSE_BATCH_REPLACED_EVENT = "chat-response-batch-replaced";

let _activeChatSessionId: string | null = null;

/** 告訴共享訊息層當前真正顯示在前臺的聊天室，供未讀計數統一判斷。 */
export function setActiveChatSessionId(sessionId: string | null): void {
    _activeChatSessionId = sessionId;
}

/** 當前顯示在前臺的聊天室 id（沒有開啟任何聊天室時為 null）。 */
export function getActiveChatSessionId(): string | null {
    return _activeChatSessionId;
}

export function markChatSessionRead(sessionId: string): void {
    const session = _sessionsCache.find(item => item.id === sessionId);
    if (!session || session.unreadCount === 0) return;
    session.unreadCount = 0;
    dbPutSessions([session]);
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId } }));
    }
}

const AVATAR_ACCEPT_RE = /[\[【]\s*接受頭像推薦\s*[\]】]/;
const AVATAR_DECLINE_RE = /[\[【]\s*拒絕頭像推薦\s*[\]】]/;

function resolvePendingAvatarRecommendation(message: ChatMessage): void {
    if (message.role !== "assistant" || !message.rawResponseText) return;

    const session = _sessionsCache.find(item => item.id === message.sessionId);
    if (!session || session.isGroup) return;
    // 只看這個會話（照快取先後、從後往前找），結果和把整份快取反轉再找相同
    const sessionMessages = getSessionMessagesInCacheOrder(message.sessionId);
    const legacyRecommendation = [...sessionMessages].reverse().find(item =>
        item.sessionId === message.sessionId
        && item.role === "user"
        && item.mediaType === "image"
        && !item.isRetracted
        && item.mediaData?.avatarRecommendationForCharacterId === session.contactId
        && item.mediaData?.avatarRecommendationStatus === "pending"
        && Boolean(item.mediaUrl),
    );
    const recommendation = legacyRecommendation
        || findUserAvatarChangeIntent(sessionMessages as ChatMessage[], message.sessionId, session.contactId)?.image;
    if (!recommendation) return;

    const explicitAccepted = AVATAR_ACCEPT_RE.test(message.rawResponseText);
    const explicitDeclined = AVATAR_DECLINE_RE.test(message.rawResponseText);
    const inferredDecision = !explicitAccepted && !explicitDeclined
        ? inferAvatarDecisionFromReply(`${message.rawResponseText}\n${message.content}`)
        : null;
    // 兩種標記都有時當成拒絕，跟 inferAvatarDecisionFromReply 一樣
    const declined = explicitDeclined || inferredDecision === "declined";
    const accepted = !declined && (explicitAccepted || inferredDecision === "accepted");
    if (!accepted && !declined) return;

    recommendation.mediaData = {
        ...recommendation.mediaData,
        avatarRecommendationForCharacterId: session.contactId,
        avatarRecommendationStatus: accepted ? "accepted" : "declined",
    };
    dbPutMessage(recommendation);

    if (accepted && recommendation.mediaUrl) {
        const characters = loadCharacters();
        const index = characters.findIndex(character => character.id === session.contactId);
        if (index >= 0) {
            characters[index] = {
                ...characters[index],
                avatar: recommendation.mediaUrl,
                updatedAt: new Date().toISOString(),
            };
            saveCharacters(characters);
        }
    }

    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("chat-avatar-recommendation-resolved", {
            detail: { sessionId: message.sessionId, accepted },
        }));
    }
}

// ── Media Preview Map ─────────────────────────
const MEDIA_PREVIEW_MAP: Record<string, string> = {
    image: "[圖片]", audio: "[語音]", video: "[影片]",
    red_packet: "[紅包]", transfer: "[轉帳]", location: "[位置]",
    poke: "[拍了拍你]", sticker: "[表情]", quote: "[引用]", dice: "[擲骰子]",
    gift: "[禮物]",
    contact_card: "[名片]",
    payment_request: "[代付請求]",
    music: "[音樂]",
    music_share: "[音樂分享]",
    xiaohongshu_note_share: "[小紅書分享]",
    app_card: "[應用卡片]",
    tool_notice: "[執行動作]",
    system_instruction: "[旁白]",
    media_file: "[檔案]",
};

export function isReadingDiscussMessage(msg: Pick<ChatMessage, "origin" | "mediaType">): boolean {
    return msg.origin === "reading_discuss" || msg.mediaType === "reading_discuss";
}

export function isSystemInstructionMessage(msg: Pick<ChatMessage, "role" | "mediaType">): boolean {
    return msg.role === "system" && msg.mediaType === "system_instruction";
}

const HIDDEN_SYSTEM_INSTRUCTION_RE = /<hidden-system>([\s\S]*?)<\/hidden-system>/gi;

/** 系統事件在聊天介面中可見的小橫條文案；隱藏標籤中的提示詞絕不渲染。 */
export function getSystemInstructionDisplayContent(content: string): string {
    return content.replace(HIDDEN_SYSTEM_INSTRUCTION_RE, "").replace(/\n{2,}/g, "\n").trim();
}

/** 取出供角色與短期記憶讀取的詳細內容；有隱藏標籤時不重複帶上外層展示文案。 */
export function getSystemInstructionPromptContent(content: string): string {
    const hidden: string[] = [];
    content.replace(HIDDEN_SYSTEM_INSTRUCTION_RE, (_full, body: string) => {
        const normalized = body.trim();
        if (normalized) hidden.push(normalized);
        return "";
    });
    return hidden.length > 0 ? hidden.join("\n") : content.trim();
}

export function getChatMessagePreview(msg: ChatMessage): string {
    if (isReadingDiscussMessage(msg)) return "";

    // 查名字要解析整份身分和綁定設定，一般文字訊息用不到：用到才查
    const resolveUserName = () => { try { return resolveUserIdentity()?.name; } catch { return undefined; } };
    const toYou = (text: string) => {
        const userName = resolveUserName();
        return userName ? text.split(userName).join("你") : text;
    };

    // Retracted: "你/對方撤回了一條訊息"
    if (msg.isRetracted) return (msg.role === "user" ? "你" : "對方") + "撤回了一條訊息";

    if (msg.mediaType === "tool_result" || msg.mediaType === "tool_call") return "";
    if (msg.mediaType === "quote" && msg.content) return msg.content;
    if (msg.mediaType === "music_notify") return msg.content;
    if (msg.mediaData?.letterEvent) return getSystemInstructionDisplayContent(msg.content);
    if (msg.mediaType === "memory_write_request") {
        const status = msg.mediaData?.memoryRequestStatus;
        if (status === "approved") return "[已寫入長期記憶]";
        if (status === "ignored") return "[已忽略記憶寫入]";
        return "[記憶寫入申請]";
    }
    if (isSystemInstructionMessage(msg)) {
        const content = getSystemInstructionDisplayContent(msg.content);
        if (msg.mediaData?.compactSystemInstruction) return content;
        return content ? `[旁白] ${content}` : "[旁白]";
    }

    // Action notifications: show natural language with user name → "你"
    if (msg.mediaType === "accept_red_packet" || msg.mediaType === "decline_red_packet"
        || msg.mediaType === "accept_transfer" || msg.mediaType === "decline_transfer"
        || msg.mediaType === "accept_payment_request" || msg.mediaType === "decline_payment_request"
        || msg.mediaType === "group_admin_notice") {
        return toYou(msg.content);
    }

    // Call messages: stored as assistant/user role, detect by content
    const callInit = msg.content?.match(/\[我向(.+?)(?:發起了|发起了)((?:語音|语音|視訊|视频|影片)(?:通話|通话))\]/);
    if (callInit) {
        if (msg.role === "user") return `你向${callInit[1]}發起了${normalizeSimplifiedText(callInit[2])}`;
        const sess = _sessionsCache.find(s => s.id === msg.sessionId);
        const charName = msg.senderName || (!sess?.isGroup
            ? loadCharacters().find(c => c.id === sess?.contactId)?.name
            : undefined);
        if (sess?.isGroup || callInit[1] === "群聊") {
            return `${charName || "對方"}向群聊發起了${normalizeSimplifiedText(callInit[2])}`;
        }
        return `${charName || "對方"}向你發起了${normalizeSimplifiedText(callInit[2])}`;
    }
    const callHangup = msg.content?.match(/\[我(?:結束通話了|结束通话了|挂断了|掛斷了)((群?(?:語音|语音|視訊|视频|影片)(?:通話|通话)))\]/);
    if (callHangup) {
        const dur = msg.mediaData?.callDuration;
        return dur ? `${normalizeSimplifiedText(callHangup[1])} ${dur}` : normalizeSimplifiedText(callHangup[1]);
    }
    const callReject = msg.content?.match(/\[我(?:拒絕了|拒绝了)((群?(?:語音|语音|視訊|视频|影片)(?:通話|通话)))\]/);
    if (callReject) return `你拒絕了${normalizeSimplifiedText(callReject[1])}`;
    const callCancel = msg.content?.match(/\[我取消了((群?(?:語音|语音|視訊|视频|影片)(?:通話|通话)))\]/);
    if (callCancel) return `你取消了${normalizeSimplifiedText(callCancel[1])}`;

    // Poke: "你 拍了拍 XX" / "XX 拍了拍 你" (no brackets, user name → "你")
    if (msg.mediaType === "poke") {
        const userName = resolveUserName();
        const sender = msg.mediaData?.pokeSender || (msg.role === "user" ? "你" : "對方");
        const target = msg.mediaData?.pokeTarget || (msg.role === "user" ? "對方" : "你");
        const dSender = (userName && sender === userName) ? "你" : sender;
        const dTarget = (userName && target === userName) ? "你" : target;
        return `${dSender} 拍了拍 ${dTarget}`;
    }
    if (msg.mediaType === "media_file" && msg.mediaData?.fileType === "video") {
        const note = msg.role === "user" && (msg.mediaData.videoCover || msg.mediaData.mediaDeletedAt) ? msg.content.trim() : "";
        return note ? `[影片] ${note}` : "[影片]";
    }
    if (msg.mediaType === "media_file" && msg.mediaData?.fileType === "image") {
        return msg.mediaData.label ? `[圖片] ${msg.mediaData.label}` : "[圖片]";
    }
    if (msg.mediaType === "image") {
        const label = msg.mediaData?.label?.trim();
        return label ? `[圖片] ${label}` : "[圖片]";
    }
    if (msg.mediaType === "app_card") {
        const appName = msg.mediaData?.appName || "APP";
        const title = msg.mediaData?.appCardTitle || msg.mediaData?.appCardSummary || msg.content;
        return title ? `[${appName}] ${title}` : `[${appName}]`;
    }

    if (msg.mediaType) return MEDIA_PREVIEW_MAP[msg.mediaType] || `[${msg.mediaType}]`;

    // 舊訊息正文裡沒收乾淨的內心：預覽也不露出來
    msg = withHiddenBlocksFolded(msg);
    // Silent thought/status: empty content + folded panel → "♥"
    if (!msg.content.trim() && (msg.innerMonologue || msg.statusPanel || msg.reasoningText) && msg.role === "assistant") return "♥";

    // System messages: call messages → clean format, others → user name → "你"
    if (msg.role === "system") {
        const c = msg.content;
        // Call initiation: [我向XX發起了語音通話] → 你/對方發起了語音通話
        const initiate = c.match(/\[我向(.+?)(?:發起了|发起了)((?:語音|语音|視訊|视频|影片)(?:通話|通话))\]/);
        if (initiate) {
            const target = initiate[1];
            const userName = resolveUserName();
            if (userName && target === userName) return `對方發起了${normalizeSimplifiedText(initiate[2])}`;
            return `你發起了${normalizeSimplifiedText(initiate[2])}`;
        }
        // Follow-up AI initiated: [我發起了語音通話] → 對方發起了語音通話
        const initNoTarget = c.match(/\[我(?:發起了|发起了)((?:語音|语音|視訊|视频|影片)(?:通話|通话))\]/);
        if (initNoTarget) return `對方發起了${normalizeSimplifiedText(initNoTarget[1])}`;
        // Hangup: [我結束通話了語音通話] → 語音通話 05:23 (duration from mediaData or legacy content)
        const hangup = c.match(/\[我(?:結束通話了|结束通话了|挂断了|掛斷了)(群?(?:語音|语音|視訊|视频|影片)(?:通話|通话))\](?:\((?:時長|时长)\s*(\d+:\d+)\))?/);
        if (hangup) {
            const dur = msg.mediaData?.callDuration || hangup[2];
            return dur ? `${normalizeSimplifiedText(hangup[1])} ${dur}` : normalizeSimplifiedText(hangup[1]);
        }
        // Reject: [我拒絕了語音通話] → 你拒絕了語音通話
        const reject = c.match(/\[我(?:拒絕了|拒绝了)(群?(?:語音|语音|視訊|视频|影片)(?:通話|通话))\]/);
        if (reject) return `你拒絕了${normalizeSimplifiedText(reject[1])}`;
        // Cancel: [我取消了語音通話] → 你取消了語音通話
        const cancel = c.match(/\[我取消了(群?(?:語音|语音|視訊|视频|影片)(?:通話|通话))\]/);
        if (cancel) return `你取消了${normalizeSimplifiedText(cancel[1])}`;
        // Other system messages: user name → "你"
        return toYou(c);
    }

    return msg.content;
}

function hasPreviewText(text: string | undefined): boolean {
    return !!text?.trim();
}

function isSessionPreviewCandidate(msg: ChatMessage): boolean {
    if (isReadingDiscussMessage(msg)) return false;
    if (msg.mediaData?.letterEvent) return msg.mediaData.letterEvent !== "wrote";
    if (msg.mediaType === "tool_result" || msg.mediaType === "tool_call") return false;
    if (msg.mediaType === "tool_notice" || isTechnicalNotice(msg)) return false;
    if (msg.mediaType === "memory_write_request") return false;
    if (msg.role === "tool") return false;
    if (msg.nativeToolCalls?.length && !hasPreviewText(msg.content)) return false;

    if (msg.isRetracted) return true;
    if (msg.mediaType) return true;
    if (hasPreviewText(msg.content)) return true;
    if (hasPreviewText(msg.statusPanel) || hasPreviewText(msg.innerMonologue) || hasPreviewText(msg.reasoningText)) return true;

    return false;
}

function getStableMessageOrder(msg: ChatMessage): number | null {
    return typeof msg.order === "number" && Number.isFinite(msg.order) ? msg.order : null;
}

function getMessageTimeValue(msg: Pick<ChatMessage, "createdAt">): number {
    const value = new Date(msg.createdAt).getTime();
    return Number.isFinite(value) ? value : 0;
}

export function compareChatMessages(a: ChatMessage, b: ChatMessage): number {
    const aOrder = getStableMessageOrder(a);
    const bOrder = getStableMessageOrder(b);
    if (aOrder !== null && bOrder !== null && aOrder !== bOrder) {
        return aOrder - bOrder;
    }

    const timeDiff = getMessageTimeValue(a) - getMessageTimeValue(b);
    if (timeDiff !== 0) return timeDiff;

    if (aOrder !== null && bOrder === null) return -1;
    if (aOrder === null && bOrder !== null) return 1;
    return a.id.localeCompare(b.id);
}

// ── 按會話分組、排好序的訊息索引（快取） ──
// 以前每次取某個會話的訊息、最後一則可見訊息，都要把全部會話的訊息掃一遍再排序；
// 聊天清單排序、每列預覽、loadChatSessions 一輪就呼叫幾十上百次，聊越多越卡。
// 現在訊息快取有變（換成新陣列、長度變了、或下面原地改動時呼叫 markMessagesChanged）才重新分組，
// 每個會話第一次被讀到時才排序。內容、排序規則與以前逐次 filter + sort 的結果完全相同。
let _messagesVersion = 0;
function markMessagesChanged(): void {
    _messagesVersion += 1;
}
type SessionMessageIndex = {
    version: number;
    source: ChatMessage[];
    length: number;
    /** 每個會話的訊息，保持訊息快取裡的原始先後（不排序） */
    groups: Map<string, ChatMessage[]>;
    /** 每個會話排好序的副本，第一次讀到才建立 */
    sorted: Map<string, ChatMessage[]>;
    lastVisible: Map<string, ChatMessage | null>;
};
let _sessionIndex: SessionMessageIndex | null = null;
const EMPTY_SESSION_MESSAGES: readonly ChatMessage[] = Object.freeze([]);

function getSessionMessageIndex(): SessionMessageIndex {
    const source = _loadAllMessages();
    const cached = _sessionIndex;
    if (cached && cached.version === _messagesVersion && cached.source === source && cached.length === source.length) {
        return cached;
    }
    const groups = new Map<string, ChatMessage[]>();
    for (const msg of source) {
        const list = groups.get(msg.sessionId);
        if (list) list.push(msg);
        else groups.set(msg.sessionId, [msg]);
    }
    _sessionIndex = { version: _messagesVersion, source, length: source.length, groups, sorted: new Map(), lastVisible: new Map() };
    return _sessionIndex;
}

/** 訊息快取尾端剛 push 一則：索引還是最新時直接補進該會話，不用整份重新分組（結果與重新分組相同）。 */
function noteMessageAppended(msg: ChatMessage): void {
    const index = _sessionIndex;
    const source = _loadAllMessages();
    if (!index || index.version !== _messagesVersion || index.source !== source || index.length !== source.length - 1 || source[source.length - 1] !== msg) {
        markMessagesChanged();
        return;
    }
    const list = index.groups.get(msg.sessionId);
    if (list) list.push(msg);
    else index.groups.set(msg.sessionId, [msg]);
    index.sorted.delete(msg.sessionId);
    index.lastVisible.delete(msg.sessionId);
    index.length = source.length;
}

/** 某會話排好序的訊息（快取裡的陣列，唯讀；要交出去給外面改的請先複製）。 */
function getSortedSessionMessagesShared(sessionId: string): readonly ChatMessage[] {
    const index = getSessionMessageIndex();
    const cached = index.sorted.get(sessionId);
    if (cached) return cached;
    const list = index.groups.get(sessionId);
    if (!list) return EMPTY_SESSION_MESSAGES;
    const sorted = list.slice().sort(compareChatMessages);
    index.sorted.set(sessionId, sorted);
    return sorted;
}

/** 某會話的訊息，照訊息快取裡的原始先後（等同 _messagesCache.filter(同會話)；唯讀）。 */
function getSessionMessagesInCacheOrder(sessionId: string): readonly ChatMessage[] {
    return getSessionMessageIndex().groups.get(sessionId) ?? EMPTY_SESSION_MESSAGES;
}

function getSortedSessionMessages(sessionId: string): ChatMessage[] {
    return getSortedSessionMessagesShared(sessionId).slice();
}

/** 測試用：丟掉索引快取、取出整份訊息快取，用來比對快取結果和逐次重算一模一樣。 */
export const __chatSessionIndexTestHooks = {
    dropIndex(): void { _sessionIndex = null; },
    allMessages(): readonly ChatMessage[] { return _loadAllMessages(); },
};

function getNextMessageOrder(sessionId: string): number {
    let maxOrder = -1;
    for (const msg of getSessionMessagesInCacheOrder(sessionId)) {
        const order = getStableMessageOrder(msg);
        if (order !== null && order > maxOrder) maxOrder = order;
    }
    return maxOrder + 1;
}

function reindexSessionMessageOrders(sessionId: string): void {
    const ordered = getSortedSessionMessagesShared(sessionId);
    const changed = new Map<string, ChatMessage>();

    ordered.forEach((msg, index) => {
        if (msg.order === index) return;
        changed.set(msg.id, { ...msg, order: index });
    });

    if (changed.size === 0) return;
    _messagesCache = _messagesCache.map(msg => changed.get(msg.id) || msg);
    dbPutMessages([...changed.values()]);
}

export function reindexSessionMessageOrdersByTime(sessionId: string): void {
    const ordered = _loadAllMessages()
        .filter(m => m.sessionId === sessionId)
        .sort((a, b) => {
            const timeDiff = getMessageTimeValue(a) - getMessageTimeValue(b);
            if (timeDiff !== 0) return timeDiff;
            return a.id.localeCompare(b.id);
        });
    const changed = new Map<string, ChatMessage>();

    ordered.forEach((msg, index) => {
        if (msg.order === index) return;
        changed.set(msg.id, { ...msg, order: index });
    });

    if (changed.size > 0) {
        _messagesCache = _messagesCache.map(msg => changed.get(msg.id) || msg);
        dbPutMessages([...changed.values()]);
    }

    const lastMsg = getLastVisibleSessionMessage(sessionId);
    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1 && lastMsg) {
        sessions[sessIdx].lastMessageId = lastMsg.id;
        sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
        sessions[sessIdx].updatedAt = lastMsg.createdAt;
        saveChatSessions(sessions);
    }
}

export function getLastVisibleSessionMessage(sessionId: string): ChatMessage | null {
    const index = getSessionMessageIndex();
    const cached = index.lastVisible.get(sessionId);
    if (cached !== undefined) return cached;
    const messages = getSortedSessionMessagesShared(sessionId);
    let found: ChatMessage | null = null;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const msg = messages[i];
        if (!isSessionPreviewCandidate(msg)) continue;
        found = msg;
        break;
    }
    index.lastVisible.set(sessionId, found);
    return found;
}

// ── Storage Keys (settings & follow-up stay in localStorage) ──
const SETTINGS_KEY = "ai_phone_chat_settings_v1";
const DEFAULT_CHAT_APP_SETTINGS: ChatAppSettings = {
    timeAware: true,
    promptViewerEnabled: false,
    quickActionEnabled: false,
    enterToSendEnabled: false,
    floatingDockEnabled: false,
    showTokenUsage: false,
};

// ── In-Memory Caches (hydrated from IndexedDB on startup) ──────────
let _contactsCache: ChatContact[] = [];
let _sessionsCache: ChatSession[] = [];
let _messagesCache: ChatMessage[] = [];
let _hydrated = false;
let _hydratePromise: Promise<void> | null = null;

type NormalizedList<T> = { items: T[]; changed: boolean };
type NormalizedSessionList = NormalizedList<ChatSession> & { redirects: Map<string, string> };

function parseIsoTime(value: string | undefined): number {
    if (!value) return 0;
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
}

function isPreferredContact(candidate: ChatContact, current: ChatContact): boolean {
    const candidateTime = parseIsoTime(candidate.addedAt);
    const currentTime = parseIsoTime(current.addedAt);
    if (candidateTime !== currentTime) return candidateTime > currentTime;
    return candidate.id.localeCompare(current.id) > 0;
}

function normalizeChatContacts(contacts: ChatContact[]): NormalizedList<ChatContact> {
    const normalized: ChatContact[] = [];
    const indexByCharacter = new Map<string, number>();
    let changed = false;

    for (const contact of contacts) {
        const characterId = contact.characterId?.trim();
        if (!contact.id || !characterId) {
            changed = true;
            continue;
        }
        const item = characterId === contact.characterId ? contact : { ...contact, characterId };
        const existingIndex = indexByCharacter.get(characterId);
        if (existingIndex === undefined) {
            indexByCharacter.set(characterId, normalized.length);
            normalized.push(item);
            if (item !== contact) changed = true;
            continue;
        }

        changed = true;
        if (isPreferredContact(item, normalized[existingIndex])) {
            normalized[existingIndex] = item;
        }
    }

    return { items: normalized, changed };
}

function getSessionActivityTime(session: ChatSession): number {
    const lastVisible = getLastVisibleSessionMessage(session.id);
    return Math.max(parseIsoTime(lastVisible?.createdAt), parseIsoTime(session.updatedAt));
}

function isPreferredSession(candidate: ChatSession, current: ChatSession): boolean {
    const candidateActivity = getSessionActivityTime(candidate);
    const currentActivity = getSessionActivityTime(current);
    if (candidateActivity !== currentActivity) return candidateActivity > currentActivity;

    const candidateUpdated = parseIsoTime(candidate.updatedAt);
    const currentUpdated = parseIsoTime(current.updatedAt);
    if (candidateUpdated !== currentUpdated) return candidateUpdated > currentUpdated;

    return candidate.id.localeCompare(current.id) > 0;
}

function normalizeChatSessions(sessions: ChatSession[]): NormalizedSessionList {
    const byId = new Map<string, ChatSession>();
    const idOrder: string[] = [];
    const redirects = new Map<string, string>();
    let changed = false;

    for (const session of sessions) {
        const id = session.id?.trim();
        const contactId = session.contactId?.trim();
        if (!id || !contactId) {
            changed = true;
            continue;
        }
        const item = id === session.id && contactId === session.contactId
            ? session
            : { ...session, id, contactId };
        const existing = byId.get(id);
        if (!existing) {
            byId.set(id, item);
            idOrder.push(id);
            if (item !== session) changed = true;
            continue;
        }

        changed = true;
        if (isPreferredSession(item, existing)) {
            byId.set(id, item);
        }
    }

    const normalized: ChatSession[] = [];
    const privateIndexByContact = new Map<string, number>();

    for (const id of idOrder) {
        const session = byId.get(id);
        if (!session) continue;
        if (session.isGroup) {
            normalized.push(session);
            continue;
        }

        const existingIndex = privateIndexByContact.get(session.contactId);
        if (existingIndex === undefined) {
            privateIndexByContact.set(session.contactId, normalized.length);
            normalized.push(session);
            continue;
        }

        changed = true;
        if (isPreferredSession(session, normalized[existingIndex])) {
            const previous = normalized[existingIndex];
            if (previous.id !== session.id) redirects.set(previous.id, session.id);
            normalized[existingIndex] = session;
        } else if (session.id !== normalized[existingIndex].id) {
            redirects.set(session.id, normalized[existingIndex].id);
        }
    }

    // 三份以上重複時，前面讓給的那份可能後來也讓出去了：一路指到最後留下的那份
    for (const [from, to] of redirects) {
        let last = to;
        for (let next = redirects.get(last); next && next !== from; next = redirects.get(last)) last = next;
        if (last !== to) redirects.set(from, last);
    }

    return { items: normalized, changed, redirects };
}

// ── 使用者主動刪除的好友（墓碑）────────────────────────
// 刪好友是「刪聯絡人、留會話」——會話留著，重新加回來才能接上歷史記錄。
// 但下面的 restoreContactsForPrivateSessions 是條資料搶救邏輯：它看到
// 「有會話卻沒聯絡人」就認定聯絡人表丟了，照著會話把聯絡人重建回來，
// 於是剛刪掉的好友立刻復活。這裡把使用者的主動刪除記一筆，讓搶救邏輯跳過
// 它們；重新加好友時 addChatContact 會自動銷掉墓碑。
const REMOVED_CONTACTS_KEY = "ai_phone_removed_contacts_v1";
registerKvMigration(REMOVED_CONTACTS_KEY);

function loadRemovedContactIds(): Set<string> {
    if (typeof window === "undefined") return new Set<string>();
    try {
        const raw = kvGet(REMOVED_CONTACTS_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        const ids: string[] = Array.isArray(parsed) ? parsed.filter((id: unknown): id is string => typeof id === "string" && !!id) : [];
        return new Set<string>(ids);
    } catch {
        return new Set<string>();
    }
}

function saveRemovedContactIds(ids: Set<string>): void {
    if (typeof window === "undefined") return;
    kvSet(REMOVED_CONTACTS_KEY, JSON.stringify([...ids]));
}

function markContactRemoved(characterId: string): void {
    if (!characterId) return;
    const ids = loadRemovedContactIds();
    if (ids.has(characterId)) return;
    ids.add(characterId);
    saveRemovedContactIds(ids);
}

function unmarkContactRemoved(characterId: string): void {
    if (!characterId) return;
    const ids = loadRemovedContactIds();
    if (!ids.delete(characterId)) return;
    saveRemovedContactIds(ids);
}

function restoreContactsForPrivateSessions(contacts: ChatContact[], sessions: ChatSession[]): NormalizedList<ChatContact> {
    const characterIds = new Set(loadCharacters().map(character => character.id));
    const removedByUser = loadRemovedContactIds();
    const privateSessionsWithMessages = sessions.filter(session =>
        !session.isGroup
        && session.contactId
        && characterIds.has(session.contactId)
        && !removedByUser.has(session.contactId)
        && Boolean(getLastVisibleSessionMessage(session.id))
    );
    if (privateSessionsWithMessages.length === 0 || contacts.length >= privateSessionsWithMessages.length) {
        return { items: contacts, changed: false };
    }
    if (contacts.length > 0 && contacts.length > Math.floor(privateSessionsWithMessages.length / 2)) {
        return { items: contacts, changed: false };
    }

    const contactIds = new Set(contacts.map(contact => contact.characterId));
    const restored: ChatContact[] = [...contacts];
    let changed = false;

    for (const session of privateSessionsWithMessages) {
        if (contactIds.has(session.contactId)) continue;
        const safeId = session.contactId.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 80) || Date.now().toString(36);
        restored.push({
            id: `contact_recovered_${safeId}`,
            characterId: session.contactId,
            addedAt: session.updatedAt || new Date().toISOString(),
        });
        contactIds.add(session.contactId);
        changed = true;
    }

    const normalized = normalizeChatContacts(restored);
    return { items: normalized.items, changed: changed || normalized.changed };
}

function redirectMessagesToPreferredSessions(redirects: Map<string, string>): number {
    if (redirects.size === 0) return 0;
    const affectedSessionIds = new Set<string>();
    const changedMessages: ChatMessage[] = [];

    _messagesCache = _messagesCache.map(message => {
        const nextSessionId = redirects.get(message.sessionId);
        if (!nextSessionId || nextSessionId === message.sessionId) return message;
        affectedSessionIds.add(nextSessionId);
        const updated = { ...message, sessionId: nextSessionId };
        changedMessages.push(updated);
        return updated;
    });

    if (changedMessages.length === 0) return 0;
    dbPutMessages(changedMessages);
    affectedSessionIds.forEach(reindexSessionMessageOrders);
    return changedMessages.length;
}

/** 下面兩輪整理會動到的訊息至少要符合這裡；條件只能比它們寬 */
function mayBeLegacyToolMessage(message: ChatMessage): boolean {
    if (message.mediaType === "tool_result") return !message.nativeToolResult && (message.role === "user" || message.role === "assistant");
    return message.mediaType === "tool_notice" && message.role === "assistant" && Boolean(message.rawResponseText && message.responseBatchId);
}

function normalizeLegacyTextToolHistory(messages: ChatMessage[]): {
    items: ChatMessage[];
    changedMessages: ChatMessage[];
} {
    // 整理過的庫（平常每次開 App）沒有要改的舊格式：不必把全部訊息排一次序
    if (!messages.some(mayBeLegacyToolMessage)) return { items: messages, changedMessages: [] };
    const byId = new Map(messages.map(message => [message.id, message]));
    const changed = new Map<string, ChatMessage>();
    const added: ChatMessage[] = [];
    const sorted = [...messages].sort(compareChatMessages);

    for (const original of sorted) {
        const current = byId.get(original.id) || original;

        if (current.role === "user" && current.mediaType === "tool_result" && !current.nativeToolResult) {
            const normalized = { ...current, role: "tool" as const };
            byId.set(current.id, normalized);
            changed.set(current.id, normalized);
            continue;
        }

        if (current.role !== "assistant" || current.mediaType !== "tool_result" || current.nativeToolResult) continue;
        const directiveText = extractTextToolDirectiveText(current.content);
        if (!directiveText) continue;

        const currentTime = parseIsoTime(current.createdAt);
        const candidateCopies = sorted
            .map(message => byId.get(message.id) || message)
            .filter(message => {
                if (
                    message.sessionId !== current.sessionId
                    || message.role !== "assistant"
                    || message.mediaType !== "tool_notice"
                    || !message.rawResponseText
                ) return false;
                if (message.rawResponseText === current.content) return true;
                const copyTime = parseIsoTime(message.createdAt);
                return Math.abs(copyTime - currentTime) < 60_000
                    && extractTextToolDirectiveText(message.rawResponseText) === directiveText;
            });
        const copyGroups = new Map<string, ChatMessage[]>();
        for (const copy of candidateCopies) {
            if (!copy.responseBatchId) continue;
            const group = copyGroups.get(copy.responseBatchId) || [];
            group.push(copy);
            copyGroups.set(copy.responseBatchId, group);
        }
        const currentOrder = getStableMessageOrder(current);
        const matchingCopies = [...copyGroups.values()].sort((left, right) => {
            const score = (group: ChatMessage[]) => Math.min(...group.map(copy => {
                const copyOrder = getStableMessageOrder(copy);
                if (currentOrder !== null && copyOrder !== null) {
                    return copyOrder >= currentOrder
                        ? copyOrder - currentOrder
                        : 1_000_000 + currentOrder - copyOrder;
                }
                return Math.abs(parseIsoTime(copy.createdAt) - currentTime);
            }));
            return score(left) - score(right);
        })[0] || [];

        const responseBatchId = matchingCopies[0]?.responseBatchId || current.responseBatchId || createResponseBatchId();
        const copyOrders = matchingCopies
            .map(message => getStableMessageOrder(message))
            .filter((order): order is number => order !== null);
        const nextOrder = copyOrders.length > 0
            ? Math.max(...copyOrders) + 0.0001
            : current.order;
        const normalizedCall: ChatMessage = {
            ...current,
            content: directiveText,
            mediaType: "tool_call",
            responseBatchId,
            rawResponseText: undefined,
            order: nextOrder,
        };
        byId.set(current.id, normalizedCall);
        changed.set(current.id, normalizedCall);

        for (const copy of matchingCopies) {
            const normalizedCopy: ChatMessage = {
                ...copy,
                mediaType: undefined,
                responseBatchId,
            };
            byId.set(copy.id, normalizedCopy);
            changed.set(copy.id, normalizedCopy);
        }
    }

    for (const original of sorted) {
        const current = byId.get(original.id) || original;
        if (
            current.role !== "assistant"
            || current.mediaType !== "tool_notice"
            || !current.rawResponseText
            || !current.responseBatchId
        ) continue;
        const directiveText = extractTextToolDirectiveText(current.rawResponseText);
        if (!directiveText) continue;

        const batchCopies = sorted
            .map(message => byId.get(message.id) || message)
            .filter(message =>
                message.sessionId === current.sessionId
                && message.responseBatchId === current.responseBatchId
                && message.role === "assistant"
                && message.mediaType === "tool_notice"
            );
        for (const copy of batchCopies) {
            const normalizedCopy: ChatMessage = { ...copy, mediaType: undefined };
            byId.set(copy.id, normalizedCopy);
            changed.set(copy.id, normalizedCopy);
        }

        const copyOrders = batchCopies
            .map(message => getStableMessageOrder(message))
            .filter((order): order is number => order !== null);
        const toolCall: ChatMessage = {
            id: createMessageId(),
            sessionId: current.sessionId,
            role: "assistant",
            content: directiveText,
            status: current.status,
            createdAt: current.createdAt,
            order: copyOrders.length > 0 ? Math.max(...copyOrders) + 0.0001 : current.order,
            responseBatchId: current.responseBatchId,
            responseRoundId: current.responseRoundId,
            editableResponseText: current.editableResponseText,
            mediaType: "tool_call",
            senderCharacterId: current.senderCharacterId,
            senderName: current.senderName,
        };
        added.push(toolCall);
        byId.set(toolCall.id, toolCall);
        changed.set(toolCall.id, toolCall);
    }

    return {
        items: [...messages.map(message => byId.get(message.id) || message), ...added],
        changedMessages: [...changed.values()],
    };
}

// 一次掃過全部訊息、按會話分組（保留原陣列順序），再各自排序取最後一條可預覽訊息。
// 結果與逐會話呼叫 getLastVisibleSessionMessage 完全相同，但不再是「會話數 × 訊息數」。
function buildLastVisibleMessageMap(): Map<string, ChatMessage> {
    const result = new Map<string, ChatMessage>();
    for (const sessionId of getSessionMessageIndex().groups.keys()) {
        const last = getLastVisibleSessionMessage(sessionId);
        if (last) result.set(sessionId, last);
    }
    return result;
}

function refreshSessionPreviewMetadata(sessions: ChatSession[]): NormalizedList<ChatSession> {
    let changed = false;
    const lastVisible = buildLastVisibleMessageMap();
    const items = sessions.map(session => {
        const lastMsg = lastVisible.get(session.id) || null;
        const nextLastMessageId = lastMsg?.id;
        const nextPreview = lastMsg ? getChatMessagePreview(lastMsg) : "";
        // 補送的信照送達的時刻記，可能比最後一次聊天早：清單的時間不倒退
        const nextUpdatedAt = !lastMsg || (lastMsg.mediaData?.letterEvent && session.updatedAt > lastMsg.createdAt) ? session.updatedAt : lastMsg.createdAt;
        if (
            session.lastMessageId === nextLastMessageId
            && (session.lastMessagePreview || "") === nextPreview
            && session.updatedAt === nextUpdatedAt
        ) {
            return session;
        }
        changed = true;
        return {
            ...session,
            lastMessageId: nextLastMessageId,
            lastMessagePreview: nextPreview,
            updatedAt: nextUpdatedAt,
        };
    });
    return { items, changed };
}

/** 缺欄位或型別不對的訊息，在記憶體裡補成能顯示的樣子；資料庫裡那筆不改。一則壞掉不能讓聊天整個打不開。 */
export function repairMessageShape(message: ChatMessage): ChatMessage {
    const raw = message as unknown as Record<string, unknown>;
    const fix: Record<string, unknown> = {};
    if (typeof raw.content !== "string") fix.content = raw.content === undefined || raw.content === null ? "" : typeof raw.content === "object" ? "（這則訊息的內容壞了）" : String(raw.content);
    if (typeof raw.createdAt !== "string") {
        const time = new Date(typeof raw.createdAt === "number" ? raw.createdAt : 0);
        fix.createdAt = (Number.isNaN(time.getTime()) ? new Date(0) : time).toISOString();
    }
    if (typeof raw.role !== "string") fix.role = "system";
    if (typeof raw.sessionId !== "string") fix.sessionId = "";
    for (const key of ["mediaUrl", "innerMonologue", "statusPanel", "reasoningText"]) {
        if (raw[key] !== undefined && raw[key] !== null && typeof raw[key] !== "string") fix[key] = undefined;
    }
    for (const key of ["stateValues", "freshStateValues"]) {
        const values = raw[key];
        if (values === undefined || (Array.isArray(values) && values.every(item => item && typeof item === "object"))) continue;
        fix[key] = Array.isArray(values) ? values.filter(item => item && typeof item === "object") : undefined;
    }
    return Object.keys(fix).length > 0 ? { ...message, ...fix } as ChatMessage : message;
}

/** 還在讀的時候就已經存進來的（會話、好友、訊息）：讀出來的可能是更早的樣子，不能把它們蓋掉 */
function withEarlyWrites(data: { messages: ChatMessage[]; sessions: ChatSession[]; contacts: ChatContact[] }): typeof data {
    if (_messagesCache.length + _sessionsCache.length + _contactsCache.length === 0) return data;
    const merge = <T extends { id: string }>(read: T[], early: T[]): T[] => {
        if (early.length === 0) return read;
        const newer = new Set(early.map(item => item.id));
        return [...read.filter(item => !newer.has(item.id)), ...early];
    };
    // 那時還不知道前面有幾則，順序是從 0 排的：接到讀出來的後面
    const ids = new Set(_messagesCache.map(message => message.id));
    const next = new Map<string, number>();
    if (ids.size) for (const message of data.messages) {
        if (!ids.has(message.id) && typeof message.order === "number") next.set(message.sessionId, Math.max(next.get(message.sessionId) ?? 0, message.order + 1));
    }
    const early = [..._messagesCache].sort(compareChatMessages).map(message => {
        const order = next.get(message.sessionId);
        if (order === undefined || typeof message.order !== "number" || message.order >= order) return message;
        next.set(message.sessionId, order + 1);
        const moved = { ...message, order };
        dbPutMessage(moved);
        return moved;
    });
    return { messages: merge(data.messages, early), sessions: merge(data.sessions, _sessionsCache), contacts: merge(data.contacts, _contactsCache) };
}

/**
 * Hydrate in-memory caches from IndexedDB. Must be awaited once at app startup
 * before any chat data is accessed. Concurrent calls share the same promise;
 * a failed attempt allows the next call to retry.
 */
export function hydrateChatStorage(): Promise<void> {
    if (_hydrated || typeof window === "undefined") return Promise.resolve();
    if (_hydratePromise) return _hydratePromise;
    _hydratePromise = initChatDb().then(loaded => {
        const data = withEarlyWrites(loaded);
        const normalizedToolHistory = normalizeLegacyTextToolHistory(data.messages.map(repairMessageShape));
        _messagesCache = normalizedToolHistory.items;
        if (normalizedToolHistory.changedMessages.length > 0) {
            dbPutMessages(normalizedToolHistory.changedMessages);
        }
        let normalizedContacts = normalizeChatContacts(data.contacts);
        const normalizedSessions = normalizeChatSessions(data.sessions);
        const redirectedMessages = redirectMessagesToPreferredSessions(normalizedSessions.redirects);
        const refreshedSessions = refreshSessionPreviewMetadata(normalizedSessions.items);
        normalizedContacts = restoreContactsForPrivateSessions(normalizedContacts.items, normalizedSessions.items);
        _contactsCache = normalizedContacts.items;
        _sessionsCache = refreshedSessions.items;
        if (normalizedContacts.changed) dbReplaceContacts(normalizedContacts.items);
        if (normalizedSessions.changed || redirectedMessages > 0 || refreshedSessions.changed) dbReplaceSessions(refreshedSessions.items);
        _hydrated = true;
    }).catch(err => {
        console.warn("[ChatStorage] hydration failed, will retry on next call:", err);
        _hydratePromise = null;
    });
    return _hydratePromise;
}

export function isChatStorageHydrated(): boolean {
    return _hydrated;
}

function _loadAllMessages(): ChatMessage[] {
    return _messagesCache;
}

// ── CRUD for Contacts ─────────────────────────
export function loadChatContacts(): ChatContact[] {
    let normalized = normalizeChatContacts(_contactsCache);
    normalized = restoreContactsForPrivateSessions(normalized.items, _sessionsCache);
    if (normalized.changed) {
        _contactsCache = normalized.items;
        if (_hydrated && typeof window !== "undefined") dbReplaceContacts(normalized.items);
    }
    return _contactsCache;
}

export function saveChatContacts(contacts: ChatContact[]) {
    const normalized = normalizeChatContacts(contacts);
    _contactsCache = normalized.items;
    if (!_hydrated && typeof window !== "undefined") {
        console.warn("[ChatStorage] saveChatContacts before hydration; using additive write to avoid replacing existing contacts.");
        dbPutContacts(normalized.items);
        return;
    }
    dbReplaceContacts(normalized.items);
}

export function addChatContact(characterId: string): ChatContact | null {
    // 任何一條"重新加上好友"的路徑都會走到這裡（通過好友申請、搜尋新增、
    // 後臺引擎重新建聯絡），統一在這裡解除刪除狀態，不會漏。
    unmarkContactRemoved(characterId);
    const contacts = loadChatContacts();
    if (contacts.find(c => c.characterId === characterId)) return null; // already exists

    const newContact: ChatContact = {
        id: `contact_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId,
        addedAt: new Date().toISOString()
    };
    saveChatContacts([...contacts, newContact]);
    return newContact;
}

export function removeChatContact(characterId: string) {
    const contacts = loadChatContacts();
    saveChatContacts(contacts.filter(c => c.characterId !== characterId));
    markContactRemoved(characterId);
}

// ── CRUD for Sessions ─────────────────────────
export function loadChatSessions(): ChatSession[] {
    const normalized = normalizeChatSessions(_sessionsCache);
    const redirectedMessages = redirectMessagesToPreferredSessions(normalized.redirects);
    const refreshed = refreshSessionPreviewMetadata(normalized.items);
    if (normalized.changed || redirectedMessages > 0 || refreshed.changed) {
        _sessionsCache = refreshed.items;
        if (_hydrated && typeof window !== "undefined") dbReplaceSessions(refreshed.items);
    }
    return _sessionsCache;
}

export function saveChatSessions(sessions: ChatSession[]) {
    const normalized = normalizeChatSessions(sessions);
    const redirectedMessages = redirectMessagesToPreferredSessions(normalized.redirects);
    const refreshed = refreshSessionPreviewMetadata(normalized.items);
    _sessionsCache = refreshed.items;
    if (!_hydrated && typeof window !== "undefined") {
        console.warn("[ChatStorage] saveChatSessions before hydration; using additive write to avoid replacing existing sessions.");
        dbPutSessions(refreshed.items);
        return;
    }
    if (normalized.changed || redirectedMessages > 0 || refreshed.changed) dbReplaceSessions(refreshed.items);
    else dbPutSessions(refreshed.items);
}

export function createOrGetSession(contactId: string): ChatSession {
    const sessions = loadChatSessions();
    const existing = sessions.find(s => s.contactId === contactId);
    if (existing) return existing;

    const newSession: ChatSession = {
        id: `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        contactId,
        unreadCount: 0,
        updatedAt: new Date().toISOString(),
        isPinned: false,
        bilingualTranslationEnabled: true,
        collapseBilingualTranslation: true,
    };
    saveChatSessions([newSession, ...sessions]); // Prepend new session
    return newSession;
}

export function createGroupSession(groupName: string, participantIds: string[], options?: { isSpectator?: boolean }): ChatSession {
    const sessions = loadChatSessions();
    const isSpectator = options?.isSpectator === true;
    const newSession: ChatSession = {
        id: `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        contactId: `group_${Date.now()}`, // synthetic contactId for group
        unreadCount: 0,
        updatedAt: new Date().toISOString(),
        isPinned: false,
        bilingualTranslationEnabled: true,
        collapseBilingualTranslation: true,
        visionImagePromptLimit: DEFAULT_VISION_IMAGE_PROMPT_LIMIT,
        isGroup: true,
        groupName,
        participantIds,
        // 圍觀群使用者不在群內，群主落在第一位成員頭上
        groupOwnerId: isSpectator ? participantIds[0] : "self",
        ...(isSpectator ? { isSpectator: true } : {}),
    };
    saveChatSessions([newSession, ...sessions]);
    return newSession;
}

/** 這次打開 App 之後刪掉的會話：還在跑的生成不能再往裡面寫 */
const _deletedSessionIds = new Set<string>();
/** 會話刪掉了（名單裡也沒有）；備份還原回來的不算 */
export function isChatSessionGone(sessionId: string): boolean {
    return _deletedSessionIds.has(sessionId) && !_sessionsCache.some(session => session.id === sessionId);
}

/** 這些編號裡，現在還在的線上訊息 */
export function existingChatMessageIds(ids: Iterable<string>): Set<string> {
    const wanted = new Set(ids);
    return new Set(_messagesCache.filter(message => wanted.has(message.id)).map(message => message.id));
}

/** 這幾則現在的字（收回的是 null）；整理記憶時用來看等模型的這段時間有沒有被改過 */
export function chatMessageTexts(ids: Iterable<string>): Map<string, string | null> {
    const wanted = new Set(ids);
    return new Map(_messagesCache.filter(message => wanted.has(message.id)).map(message => [message.id, message.isRetracted ? null : message.content ?? ""]));
}

/** 這幾則是誰說的、說了什麼（收回的、系統的不列）；群聊裡別的成員算 other */
export function chatMessageLines(ids: Iterable<string>): Map<string, { by: "user" | "me" | "other"; text: string; /** 在哪個聊天室 */ room: string; /** 群聊：是哪個角色說的 */ from?: string }> {
    const wanted = new Set(ids);
    if (wanted.size === 0) return new Map();
    return new Map(_messagesCache.filter(message => wanted.has(message.id) && !message.isRetracted && (message.role === "user" || message.role === "assistant"))
        .map(message => [message.id, { by: message.role === "user" ? "user" as const : message.senderCharacterId ? "other" as const : "me" as const, text: message.content ?? "", room: message.sessionId, ...(message.senderCharacterId ? { from: message.senderCharacterId } : {}) }]));
}

export function deleteChatSession(sessionId: string) {
    _deletedSessionIds.add(sessionId);
    const sessions = loadChatSessions();
    const filtered = sessions.filter(s => s.id !== sessionId);
    saveChatSessions(filtered);
    dbDeleteSession(sessionId);
    clearReplyVersions(sessionId);
    clearChatSessionMessages(sessionId); // Cleanup associated messages
    // 群聊的公共話題盒一起刪；順便清掉已不存在的群留下的
    removeGroupTopics(sessionId, filtered.map(s => s.id));
}

// 把一個會話的全部訊息挪到另一個會話名下（重複會話合併用）。
// 兩邊的 order 序號各自從 0 起，直接混排會串位，挪完後按時間重排目標會話。
export function reassignChatSessionMessages(fromSessionId: string, toSessionId: string): number {
    if (fromSessionId === toSessionId) return 0;
    moveReplaced(fromSessionId, toSessionId);
    clearReplyVersions(fromSessionId);
    const changed: ChatMessage[] = [];
    _messagesCache = _messagesCache.map(message => {
        if (message.sessionId !== fromSessionId) return message;
        const updated = { ...message, sessionId: toSessionId };
        changed.push(updated);
        return updated;
    });
    if (changed.length === 0) return 0;
    dbPutMessages(changed);
    reindexSessionMessageOrdersByTime(toSessionId);
    return changed.length;
}

// ── CRUD for Messages ─────────────────────────
export function loadChatMessages(sessionId: string, limit?: number): ChatMessage[] {
    const all = getSortedSessionMessagesShared(sessionId);
    if (limit && limit < all.length) return all.slice(-limit);
    return all.slice();
}

function createMessageId(): string {
    return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createResponseBatchId(): string {
    return `resp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createResponseRoundId(): string {
    return `round_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createToolExecutionId(): string {
    return `toolrun_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/** 他的信送到她手上：跟他傳來的訊息一樣算未讀、有提示音 */
export function isLetterFromHim(msg: Pick<ChatMessage, "mediaData">): boolean {
    return msg.mediaData?.letterEvent === "reply" || msg.mediaData?.letterEvent === "letter";
}

// 私聊新存了幾則（還沒算進「多久整理一次記憶」的）：每個角色一份，只在這次開著時有用，重開後會整個重數
const _savedSinceSettle = new Map<string, { total: number; replies: number }>();
const NOT_A_CHAT_LINE = new Set(["tool_call", "tool_result", "tool_notice", "memory_write_request", "reading_discuss"]);
function noteSavedMessage(msg: ChatMessage): void {
    if ((msg.role !== "user" && msg.role !== "assistant") || msg.nativeToolCalls?.length || NOT_A_CHAT_LINE.has(msg.mediaType ?? "")) return;
    if (!msg.content?.trim() && !msg.mediaType) return;
    const session = _sessionsCache.find(item => item.id === msg.sessionId);
    if (!session || session.isGroup) return;
    const seen = _savedSinceSettle.get(session.contactId) ?? { total: 0, replies: 0 };
    seen.total += 1;
    if (msg.role === "assistant") seen.replies += 1;
    _savedSinceSettle.set(session.contactId, seen);
}
/** 拿走這個角色新存的則數；他還沒回過（這一輪沒成）就留著、回 0。always：線下那種不看他有沒有回 */
export function takeSavedMessageCount(characterId: string, always = false): number {
    const seen = _savedSinceSettle.get(characterId);
    if (!seen || (!seen.replies && !always)) return 0;
    _savedSinceSettle.delete(characterId);
    return seen.total;
}

export function pushChatMessage(msg: Omit<ChatMessage, "id" | "createdAt" | "status"> & {
    /** 同一件事固定同一個編號時才給（重複存也只有一則） */
    id?: string;
    status?: ChatMessageStatus;
    createdAt?: string;
}): ChatMessage {
    // 固定編號的那則已經在了：不再存一份，也不再多算未讀和整理的則數
    const same = msg.id ? getSessionMessagesInCacheOrder(msg.sessionId).find(item => item.id === msg.id) : undefined;
    if (same) return same;
    let newMsg: ChatMessage = {
        ...msg,
        id: msg.id || createMessageId(),
        createdAt: msg.createdAt || new Date().toISOString(),
        order: getNextMessageOrder(msg.sessionId),
        status: msg.status || "sent"
    };

    // 聊天外掛織入點：訊息落庫前同步改寫（全部訊息路徑都會經過這裡）
    const pluginResult = runChatPluginTransformSync("message.beforePersist", { message: newMsg });
    if (pluginResult.message && typeof pluginResult.message === "object" && pluginResult.message.id === newMsg.id) {
        newMsg = pluginResult.message;
    }

    // 設定 › 主動功能「自己傳語音」：關著、她也沒要，就存成打字
    const voiceSession = _sessionsCache.find(s => s.id === newMsg.sessionId);
    newMsg = guardSavedVoice(newMsg, voiceSession?.isGroup ? newMsg.senderCharacterId : voiceSession?.contactId,
        () => getSortedSessionMessages(newMsg.sessionId));

    // 模擬拉黑（私聊）：使用者把角色拉黑後，角色發出去的訊息會被使用者拒收——
    // 角色訊息標記 rejected（介面上顯示仿微信紅色感嘆號 + 拒收提示）；
    // 使用者自己發的訊息正常送達，不帶任何標記。統一在這裡處理，
    // 聊天頁生成、後臺兜底回覆、follow-up 等所有落庫路徑全覆蓋。
    if (newMsg.role === "assistant") {
        const sessionForBlock = _sessionsCache.find(s => s.id === newMsg.sessionId);
        if (sessionForBlock && !sessionForBlock.isGroup && sessionForBlock.isBlacklisted) {
            newMsg.status = "rejected";
        }
    }

    // 等回覆的時候這個聊天室被刪了：這則不存，也不會多出未讀或記憶計數
    if (isChatSessionGone(newMsg.sessionId)) return newMsg;

    _messagesCache.push(newMsg);
    noteMessageAppended(newMsg);
    dbPutMessage(newMsg);
    noteSavedMessage(newMsg);
    // 補送的訊息帶的是原本該送出的時間、手機時間往回調過，都可能比整理進度還早
    noteLateMessage(_sessionsForLate(newMsg.sessionId), newMsg);
    resolvePendingAvatarRecommendation(newMsg);

    // Auto update session last message only for records that can produce a list preview.
    // 最佳化：直接增量更新記憶體會話快取並非同步寫單條，避免每次傳送都走 loadChatSessions +
    // saveChatSessions 觸發全量會話預覽重算（會話/訊息多了以後會明顯示卡頓）。
    const preview = getChatMessagePreview(newMsg);
    const sessIdx = _sessionsCache.findIndex(s => s.id === msg.sessionId);
    if (sessIdx !== -1 && isSessionPreviewCandidate(newMsg)) {
        const target = _sessionsCache[sessIdx];
        target.lastMessageId = newMsg.id;
        if (preview) target.lastMessagePreview = preview;
        // 信照送達的時刻記，可能比最後一次聊天早：清單順序不倒退
        if (!newMsg.mediaData?.letterEvent || newMsg.createdAt > target.updatedAt) target.updatedAt = newMsg.createdAt;
        if (
            (newMsg.role === "assistant" || isLetterFromHim(newMsg))
            && (_activeChatSessionId !== newMsg.sessionId
                || (typeof document !== "undefined" && document.visibilityState !== "visible"))
        ) {
            target.unreadCount = Math.max(0, target.unreadCount || 0) + 1;
        }
        dbPutSessions([target]);
    } else if (sessIdx === -1) {
        // 快取未命中（極端情況）：回退全量路徑，保證列表預覽仍會重新整理
        const sessions = loadChatSessions();
        const idx2 = sessions.findIndex(s => s.id === msg.sessionId);
        if (idx2 !== -1 && isSessionPreviewCandidate(newMsg)) {
            sessions[idx2].lastMessageId = newMsg.id;
            if (preview) sessions[idx2].lastMessagePreview = preview;
            sessions[idx2].updatedAt = newMsg.createdAt;
            if (
                newMsg.role === "assistant"
                && (_activeChatSessionId !== newMsg.sessionId
                    || (typeof document !== "undefined" && document.visibilityState !== "visible"))
            ) {
                sessions[idx2].unreadCount = Math.max(0, sessions[idx2].unreadCount || 0) + 1;
            }
            saveChatSessions(sessions);
        }
    }

    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(CHAT_MESSAGE_PUSHED_EVENT, { detail: { message: newMsg } }));
    }
    emitChatPluginEvent("message.persisted", { message: newMsg });

    return newMsg;
}

/** 這則訊息會進哪些角色的長期記憶：私聊是那個角色，群聊是全部成員 */
function _sessionsForLate(sessionId: string): string[] {
    const session = _sessionsCache.find(item => item.id === sessionId);
    if (!session) return [];
    return session.isGroup ? session.participantIds ?? [] : [session.contactId];
}

export function upsertImportedChatMessage(msg: ChatMessage): { message: ChatMessage; inserted: boolean } {
    const existing = _messagesCache.find(item => item.id === msg.id);
    if (existing) return { message: existing, inserted: false };
    // 聊天室已經刪掉：雲端晚到的那則不收
    if (isChatSessionGone(msg.sessionId)) return { message: msg, inserted: false };

    const newMsg: ChatMessage = {
        ...msg,
        status: msg.status || "sent",
        createdAt: msg.createdAt || new Date().toISOString(),
        order: typeof msg.order === "number" ? msg.order : getNextMessageOrder(msg.sessionId),
    };

    _messagesCache.push(newMsg);
    noteMessageAppended(newMsg);
    dbPutMessage(newMsg);
    const owner = _sessionsForLate(newMsg.sessionId);
    if (owner.length) noteLateMessage(owner, newMsg);
    noteSavedMessage(newMsg);

    // 只有真正可能成為「最後一條可見訊息」時才做全量預覽重新整理：
    // loadChatSessions() 會遍歷全部會話並對整張訊息快取排序，逐條匯入
    // （雲同步拉取等迴圈呼叫）時會退化成 O(條數 × 會話數 × 訊息數 log 訊息數)。
    if (isSessionPreviewCandidate(newMsg)) {
        const preview = getChatMessagePreview(newMsg);
        const sessions = loadChatSessions();
        const sessIdx = sessions.findIndex(s => s.id === newMsg.sessionId);
        if (sessIdx !== -1) {
            const currentLast = getLastVisibleSessionMessage(newMsg.sessionId);
            if (!currentLast || currentLast.id === newMsg.id) {
                sessions[sessIdx].lastMessageId = newMsg.id;
                if (preview) sessions[sessIdx].lastMessagePreview = preview;
                sessions[sessIdx].updatedAt = newMsg.createdAt;
                saveChatSessions(sessions);
            }
        }
    }

    return { message: newMsg, inserted: true };
}

// 批次匯入（聊天記錄遷移專用）。舊的逐條 upsert 路徑每條訊息都會觸發
// loadChatSessions() 的全量預覽重算（每個會話都對整張訊息快取做一次
// filter+sort），並且目標會話 updatedAt 變化會讓 sessions 表排隊一次
// clear+bulkPut 事務——幾千條記錄就能把主執行緒凍結數分鐘、堆積上千個清表
// 事務，中途任何一次失敗/殺程序/配額滿都可能把會話表寫壞（「匯入後資料
// 被清空、小手機回到初始狀態」事故的直接來源）。
// 這裡改為：一次性去重、一次分塊等待落庫（失敗上拋）、最後只重新整理一次
// 受影響會話的預覽，不再觸碰其餘會話。
export async function bulkUpsertImportedMessages(
    messages: ChatMessage[],
): Promise<{ insertedCount: number; skippedCount: number }> {
    if (messages.length === 0) return { insertedCount: 0, skippedCount: 0 };

    const existingIds = new Set(_messagesCache.map(item => item.id));
    const nextOrderBySession = new Map<string, number>();
    const inserted: ChatMessage[] = [];
    let skippedCount = 0;

    for (const source of messages) {
        if (existingIds.has(source.id)) {
            skippedCount += 1;
            continue;
        }
        let order = getStableMessageOrder(source);
        if (order === null) {
            const sessionId = source.sessionId || "";
            const next = nextOrderBySession.get(sessionId) ?? getNextMessageOrder(sessionId);
            nextOrderBySession.set(sessionId, next + 1);
            order = next;
        }
        const newMsg: ChatMessage = {
            ...source,
            status: source.status || "sent",
            createdAt: source.createdAt || new Date().toISOString(),
            order,
        };
        existingIds.add(newMsg.id);
        inserted.push(newMsg);
    }

    if (inserted.length === 0) return { insertedCount: 0, skippedCount };

    // concat 而不是 push(...arr)：超大陣列（數萬條）展開會觸發 RangeError。
    _messagesCache = _messagesCache.concat(inserted);
    // 可等待、分塊、錯誤上拋的真實落庫；失敗時呼叫方能感知並提示使用者，
    // 而不是記憶體裡「匯入成功」、重啟後資料消失。
    await dbBulkPutMessages(inserted);

    // 會話預覽 / updatedAt 只在全部落庫後統一重新整理一次。
    const affectedSessionIds = new Set(inserted.map(msg => msg.sessionId));
    const sessions = loadChatSessions();
    let sessionsChanged = false;
    for (const sessionId of affectedSessionIds) {
        const sessIdx = sessions.findIndex(s => s.id === sessionId);
        if (sessIdx === -1) continue;
        const currentLast = getLastVisibleSessionMessage(sessionId);
        if (!currentLast) continue;
        const preview = getChatMessagePreview(currentLast);
        if (
            sessions[sessIdx].lastMessageId === currentLast.id
            && (sessions[sessIdx].lastMessagePreview || "") === preview
            && sessions[sessIdx].updatedAt === currentLast.createdAt
        ) continue;
        sessions[sessIdx].lastMessageId = currentLast.id;
        if (preview) sessions[sessIdx].lastMessagePreview = preview;
        sessions[sessIdx].updatedAt = currentLast.createdAt;
        sessionsChanged = true;
    }
    if (sessionsChanged) saveChatSessions(sessions);

    return { insertedCount: inserted.length, skippedCount };
}

function removeFirstExactResponsePart(rawResponseText: string, content: string): string {
    const part = content.trim();
    if (!part) return rawResponseText;
    const index = rawResponseText.indexOf(part);
    if (index === -1) return rawResponseText;
    return `${rawResponseText.slice(0, index)}${rawResponseText.slice(index + part.length)}`
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

function formatStateValuesForRaw(stateValues?: StateValue[]): string {
    if (!stateValues || stateValues.length === 0) return "";
    return stateValues.map(item => `[${item.name}:${item.value}]`).join("");
}

function messageToEditableRawPart(message: ChatMessage): string {
    if (message.mediaType === "tool_notice" || message.mediaType === "tool_result") return "";
    if (message.mediaType === "poke") {
        const sender = message.mediaData?.pokeSender?.trim();
        const target = message.mediaData?.pokeTarget?.trim();
        if (sender && target) return `[${sender}拍了拍${target}]`;
    }
    if (message.mediaType === "image") {
        const label = message.mediaData?.label?.trim() || message.content.trim();
        if (label) return `[照片:${label}]`;
    }
    return message.content.trim();
}

function rebuildEditableRawFromRemainingBatch(messages: ChatMessage[]): string {
    const sorted = [...messages]
        .filter(message => message.role === "assistant")
        .sort(compareChatMessages);
    if (sorted.length === 0) return "";

    const metaCarrier = sorted.find(message =>
        (message.stateValues && message.stateValues.length > 0)
        || message.statusPanel
        || message.innerMonologue
    );
    const headerParts = [
        formatStateValuesForRaw(metaCarrier?.stateValues),
        metaCarrier?.statusPanel ? `[狀態列]${metaCarrier.statusPanel}[/狀態列]` : "",
        metaCarrier?.innerMonologue ? `[內心]${metaCarrier.innerMonologue}[/內心]` : "",
    ].filter(Boolean);
    const bodyParts = sorted
        .map(messageToEditableRawPart)
        .filter(part => part.length > 0);

    return [...headerParts, ...bodyParts].join("\n\n").trim();
}

function normalizeParsedRawPartForCompare(part: ReturnType<typeof parseAIResponse>["parts"][number]): string {
    if (part.mediaType === "poke") {
        const sender = part.mediaData?.pokeSender?.trim();
        const target = part.mediaData?.pokeTarget?.trim();
        return sender && target ? `${sender} 拍了拍 ${target}` : "";
    }
    if (part.mediaType === "image") {
        return part.mediaData?.label?.trim() || part.content.trim();
    }
    return part.content.trim();
}

function rawTextStillContainsDeletedPart(rawText: string, deleted: ChatMessage): boolean {
    const deletedText = deleted.content.trim();
    if (deletedText && rawText.includes(deletedText)) return true;
    try {
        return parseAIResponse(rawText, []).parts.some(part => {
            if (deleted.mediaType === "poke" && part.mediaType === "poke") return true;
            const normalized = normalizeParsedRawPartForCompare(part);
            if (!normalized) return false;
            return normalized === deletedText
                || (!!deletedText && normalized.includes(deletedText))
                || (!!deleted.mediaData?.label && normalized.includes(String(deleted.mediaData.label)));
        });
    } catch {
        return false;
    }
}

function syncDeletedResponseBatchMetadata(deletedMessages: ChatMessage[]): void {
    const deletedByBatch = new Map<string, ChatMessage[]>();
    const deletedByRound = new Map<string, ChatMessage[]>();
    for (const message of deletedMessages) {
        if (message.responseBatchId) {
            const key = `${message.sessionId}\u0000${message.responseBatchId}`;
            const batch = deletedByBatch.get(key) || [];
            batch.push(message);
            deletedByBatch.set(key, batch);
        }
        if (message.responseRoundId) {
            const key = `${message.sessionId}\u0000${message.responseRoundId}`;
            const round = deletedByRound.get(key) || [];
            round.push(message);
            deletedByRound.set(key, round);
        }
    }

    const changed = new Map<string, ChatMessage>();
    for (const [key, deletedBatch] of deletedByBatch) {
        const separatorIndex = key.indexOf("\u0000");
        const sessionId = key.slice(0, separatorIndex);
        const responseBatchId = key.slice(separatorIndex + 1);
        const remainingBatch = _messagesCache.filter(message =>
            message.sessionId === sessionId && message.responseBatchId === responseBatchId
        );
        const rawCarrier = remainingBatch.find(message => message.rawResponseText !== undefined)
            || deletedBatch.find(message => message.rawResponseText !== undefined);
        if (rawCarrier?.rawResponseText === undefined) continue;

        const assistantDeleted = [...deletedBatch].sort(compareChatMessages).filter(deleted =>
            deleted.role === "assistant"
            && deleted.mediaType !== "tool_notice"
            && deleted.mediaType !== "tool_result"
        );
        let nextRaw = rawCarrier.rawResponseText;
        let needsRebuild = remainingBatch.some(message => message.role === "assistant") && assistantDeleted.length > 0;
        for (const deleted of assistantDeleted) {
            const before = nextRaw;
            nextRaw = removeFirstExactResponsePart(nextRaw, deleted.content);
            if (nextRaw === before && rawTextStillContainsDeletedPart(nextRaw, deleted)) {
                needsRebuild = true;
            }
        }
        if (needsRebuild) {
            const rebuilt = rebuildEditableRawFromRemainingBatch(remainingBatch);
            if (rebuilt) nextRaw = rebuilt;
        }
        if (nextRaw === rawCarrier.rawResponseText) continue;

        for (const message of remainingBatch) {
            if (message.rawResponseText === undefined || message.rawResponseText === nextRaw) continue;
            changed.set(message.id, { ...message, rawResponseText: nextRaw });
        }
    }

    for (const [key, deletedRound] of deletedByRound) {
        const separatorIndex = key.indexOf("\u0000");
        const sessionId = key.slice(0, separatorIndex);
        const responseRoundId = key.slice(separatorIndex + 1);
        const remainingRound = _messagesCache.filter(message =>
            message.sessionId === sessionId && message.responseRoundId === responseRoundId
        );
        const editableCarrier = remainingRound.find(message => message.editableResponseText !== undefined)
            || deletedRound.find(message => message.editableResponseText !== undefined);
        if (editableCarrier?.editableResponseText === undefined) continue;

        let nextEditable = editableCarrier.editableResponseText;
        for (const deleted of [...deletedRound].sort(compareChatMessages)) {
            if (
                deleted.role !== "assistant"
                || deleted.mediaType === "tool_notice"
                || deleted.mediaType === "tool_result"
            ) continue;
            nextEditable = removeFirstExactResponsePart(nextEditable, deleted.content);
        }
        if (nextEditable === editableCarrier.editableResponseText) continue;

        for (const message of remainingRound) {
            if (message.editableResponseText === undefined || message.editableResponseText === nextEditable) continue;
            const current = changed.get(message.id) || message;
            changed.set(message.id, { ...current, editableResponseText: nextEditable });
        }
    }

    if (changed.size === 0) return;
    _messagesCache = _messagesCache.map(message => changed.get(message.id) || message);
    dbPutMessages([...changed.values()]);
}

function expandToolExecutionDeleteSet(messages: ChatMessage[]): ChatMessage[] {
    const toolExecutionIds = new Set(
        messages
            .map(message => message.toolExecutionId)
            .filter((id): id is string => !!id),
    );
    if (toolExecutionIds.size === 0) return messages;

    const messageIds = new Set(messages.map(message => message.id));
    const sessionIds = new Set(messages.map(message => message.sessionId));
    const expanded = [...messages];
    for (const message of _messagesCache) {
        if (
            messageIds.has(message.id)
            || !sessionIds.has(message.sessionId)
            || !message.toolExecutionId
            || !toolExecutionIds.has(message.toolExecutionId)
        ) continue;
        messageIds.add(message.id);
        expanded.push(message);
    }
    return expanded;
}

/** 這一則和畫面上排在它後面的：照畫面真的那個先後切，不另外兩兩比（新舊格式混在一起時，比出來的會跟畫面不一樣） */
function messagesFromHere(target: ChatMessage): ChatMessage[] {
    const shown = loadChatMessages(target.sessionId);
    const at = shown.findIndex(m => m.id === target.id);
    return at < 0 ? [target] : shown.slice(at);
}

/** 刪除前確認用：列出「刪除」（below=false）或「刪除以下」（below=true）實際會刪掉的訊息，範圍與下面兩個刪除函式相同。 */
export function listChatMessagesToDelete(messageId: string, below: boolean): ChatMessage[] {
    const targetMsg = _messagesCache.find(m => m.id === messageId);
    if (!targetMsg) return [];
    return expandToolExecutionDeleteSet(below
        ? messagesFromHere(targetMsg)
        : [targetMsg]);
}

export function deleteChatMessage(messageId: string) {
    const targetMsg = _messagesCache.find(m => m.id === messageId);
    if (!targetMsg) return;
    const sessionId = targetMsg.sessionId;

    const deletedMessages = expandToolExecutionDeleteSet([targetMsg]);
    const deletedIds = new Set(deletedMessages.map(message => message.id));
    _messagesCache = _messagesCache.filter(message => !deletedIds.has(message.id));
    syncDeletedResponseBatchMetadata(deletedMessages);
    dbDeleteMessagesByIds([...deletedIds]);

    // Recalculate the last message for the session to update the preview
    const lastMsg = getLastVisibleSessionMessage(sessionId);

    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1) {
        if (lastMsg) {
            sessions[sessIdx].lastMessageId = lastMsg.id;
            sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
            sessions[sessIdx].updatedAt = lastMsg.createdAt;
        } else {
            sessions[sessIdx].lastMessageId = undefined;
            sessions[sessIdx].lastMessagePreview = "";
            sessions[sessIdx].unreadCount = 0;
        }
        saveChatSessions(sessions);
    }

    forgetReplyVersions(sessionId, deletedMessages);
    syncDeletedQuotes(sessionId, [...deletedIds]);
    dispatchDeletedMessages(deletedMessages);
}

/** Delete a message and all messages after it in the same session. */
/** 把剛刪掉的放回原本的位置（重試沒有成功）；之後才加的提示排到它們後面 */
export function restoreChatMessages(removed: readonly ChatMessage[]): void {
    const have = new Set(_messagesCache.map(m => m.id));
    const back = removed.filter(m => !have.has(m.id));
    if (back.length === 0) return;
    const sessionId = back[0].sessionId;
    // 等的時候聊天室被刪了：不寫回去
    if (isChatSessionGone(sessionId)) return;
    const orders = back.map(m => m.order).filter((order): order is number => typeof order === "number");
    if (orders.length) {
        const first = Math.min(...orders), shift = Math.max(...orders) - first + 1;
        _messagesCache = _messagesCache.map(m => {
            if (m.sessionId !== sessionId || typeof m.order !== "number" || m.order < first) return m;
            const moved = { ...m, order: m.order + shift };
            dbPutMessage(moved);
            return moved;
        });
    }
    _messagesCache = [..._messagesCache, ...back];
    markMessagesChanged();
    for (const message of back) dbPutMessage(message);
    const lastMsg = getLastVisibleSessionMessage(sessionId);
    const sessions = loadChatSessions();
    const session = sessions.find(s => s.id === sessionId);
    if (session && lastMsg) {
        session.lastMessageId = lastMsg.id;
        session.lastMessagePreview = getChatMessagePreview(lastMsg);
        session.updatedAt = lastMsg.createdAt;
        saveChatSessions(sessions);
    }
}

/** 回傳刪掉的那幾則，沒成功時可以放回來 */
export function deleteChatMessagesFrom(messageId: string): ChatMessage[] {
    const targetMsg = _messagesCache.find(m => m.id === messageId);
    if (!targetMsg) return [];
    const sessionId = targetMsg.sessionId;

    const deletedMessages = expandToolExecutionDeleteSet(
        messagesFromHere(targetMsg),
    );
    const deletedIds = deletedMessages.map(m => m.id);
    const deletedIdSet = new Set(deletedIds);

    _messagesCache = _messagesCache.filter(m => !deletedIdSet.has(m.id));
    syncDeletedResponseBatchMetadata(deletedMessages);
    dbDeleteMessagesByIds(deletedIds);

    const lastMsg = getLastVisibleSessionMessage(sessionId);

    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1) {
        if (lastMsg) {
            sessions[sessIdx].lastMessageId = lastMsg.id;
            sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
            sessions[sessIdx].updatedAt = lastMsg.createdAt;
        } else {
            sessions[sessIdx].lastMessageId = undefined;
            sessions[sessIdx].lastMessagePreview = "";
            sessions[sessIdx].unreadCount = 0;
        }
        saveChatSessions(sessions);
    }

    syncDeletedQuotes(sessionId, deletedIds);
    forgetReplyVersions(sessionId, deletedMessages);
    dispatchDeletedMessages(deletedMessages);
    return deletedMessages;
}

/** 重新生成的版本切換：拿掉 removeIds，換上 add，接在同一個位置（都在最後一輪）。內容沒有新增，不算未讀、不通知。 */
export function swapChatMessages(sessionId: string, removeIds: readonly string[], add: readonly ChatMessage[]): void {
    const incoming = new Set(add.map(m => m.id));
    const leaving = new Set(removeIds);
    const kept = new Map(_messagesCache.filter(m => incoming.has(m.id) && !leaving.has(m.id)).map(m => [m.id, m.order]));
    _messagesCache = _messagesCache.filter(m => !incoming.has(m.id) && !(m.sessionId === sessionId && leaving.has(m.id)));
    let order = getNextMessageOrder(sessionId);
    const placed = [...add].sort(compareChatMessages).map(m => ({ ...m, sessionId, order: kept.get(m.id) ?? order++ }));
    _messagesCache = [..._messagesCache, ...placed];
    markMessagesChanged();
    dbPutMessages(placed);
    dbDeleteMessagesByIds(removeIds.filter(id => !incoming.has(id)));
    const lastMsg = getLastVisibleSessionMessage(sessionId);
    const sessions = loadChatSessions();
    const session = sessions.find(s => s.id === sessionId);
    if (session && lastMsg) {
        session.lastMessageId = lastMsg.id;
        session.lastMessagePreview = getChatMessagePreview(lastMsg);
        saveChatSessions(sessions);
    }
}

export function deleteChatMessagesByIds(sessionId: string, messageIds: string[]): number {
    const targetIds = new Set(messageIds);
    if (targetIds.size === 0) return 0;

    const deletedMessages = expandToolExecutionDeleteSet(
        _messagesCache.filter(m => m.sessionId === sessionId && targetIds.has(m.id)),
    );
    const deletedIds = deletedMessages.map(m => m.id);
    if (deletedIds.length === 0) return 0;

    const deletedIdSet = new Set(deletedIds);
    _messagesCache = _messagesCache.filter(m => m.sessionId !== sessionId || !deletedIdSet.has(m.id));
    syncDeletedResponseBatchMetadata(deletedMessages);
    dbDeleteMessagesByIds(deletedIds);
    reindexSessionMessageOrders(sessionId);

    const lastMsg = getLastVisibleSessionMessage(sessionId);
    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1) {
        if (lastMsg) {
            sessions[sessIdx].lastMessageId = lastMsg.id;
            sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
            sessions[sessIdx].updatedAt = lastMsg.createdAt;
        } else {
            sessions[sessIdx].lastMessageId = undefined;
            sessions[sessIdx].lastMessagePreview = "";
            sessions[sessIdx].unreadCount = 0;
        }
        saveChatSessions(sessions);
    }

    syncDeletedQuotes(sessionId, deletedIds);
    forgetReplyVersions(sessionId, deletedMessages);
    dispatchDeletedMessages(deletedMessages);
    return deletedIds.length;
}

/** 原訊息刪掉了：引用框裡也不留原文，提示詞才不會還帶著刪掉的那句 */
function syncDeletedQuotes(sessionId: string, ids: readonly string[]): void {
    const gone = new Set(ids);
    syncVersionQuotes(sessionId, gone, DELETED_PREVIEW);
    for (const id of new Set(_messagesCache.filter(m => m.sessionId === sessionId && m.mediaData?.quoteMessageId && gone.has(m.mediaData.quoteMessageId)).map(m => m.mediaData!.quoteMessageId!))) syncQuotesOf(sessionId, id, DELETED_PREVIEW);
}

/** 引用了這則的訊息：引用框裡的字跟著改，不然畫面和提示詞都還留著改掉、收回前的原文 */
function syncQuotesOf(sessionId: string, messageId: string, preview: string): void {
    syncVersionQuotes(sessionId, new Set([messageId]), preview);
    let changed = false;
    _messagesCache.forEach((msg, i) => {
        if (msg.sessionId !== sessionId || msg.mediaData?.quoteMessageId !== messageId || msg.mediaData.quotePreview === preview) return;
        _messagesCache[i] = { ...msg, mediaData: { ...msg.mediaData, quotePreview: preview } };
        dbPutMessage(_messagesCache[i]);
        changed = true;
    });
    if (!changed) return;
    markMessagesChanged();
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId } }));
}

function _followBridgeMemory(message: ChatMessage, after: string | null): void {
    const owner = message.mediaData?.bridgeMemoryOf;
    if (owner) void followBridgeMessage(owner, message, message.content ?? "", after, ids => [...chatMessageTexts(ids).values()].includes(message.content ?? "")).catch(error => console.warn("[ChatStorage] 現實橋的記憶沒有跟著改", error));
}

export function editChatMessage(messageId: string, newContent: string) {
    const msgIdx = _messagesCache.findIndex(m => m.id === messageId);
    if (msgIdx !== -1) {
        // 整理過才改的：下次整理時記憶跟著改
        noteChangedMessage(_sessionsForLate(_messagesCache[msgIdx].sessionId), _messagesCache[msgIdx], _messagesCache[msgIdx].content ?? "", newContent);
        _followBridgeMemory(_messagesCache[msgIdx], newContent);
        _messagesCache[msgIdx] = { ..._messagesCache[msgIdx], content: newContent };
        markMessagesChanged();
        dbPutMessage(_messagesCache[msgIdx]);
        syncQuotesOf(_messagesCache[msgIdx].sessionId, messageId, clipText(newContent, 50));

        const sessionId = _messagesCache[msgIdx].sessionId;
        const lastMsg = getLastVisibleSessionMessage(sessionId);

        const sessions = loadChatSessions();
        const sessIdx = sessions.findIndex(s => s.id === sessionId);
        if (sessIdx !== -1 && lastMsg && sessions[sessIdx].lastMessageId === lastMsg.id) {
            sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
            saveChatSessions(sessions);
        }
    }
}

/** maybeSent：收回時他正在回，這則可能已經送出去了，不能說他沒看到 */
export function retractChatMessage(messageId: string, { maybeSent = false }: { maybeSent?: boolean } = {}) {
    const msgIdx = _messagesCache.findIndex(m => m.id === messageId);
    if (msgIdx !== -1) {
        const target = _messagesCache[msgIdx];
        noteChangedMessage(_sessionsForLate(target.sessionId), target, target.content?.trim() || target.mediaData?.label || "", null);
        _followBridgeMemory(target, null);
        const unseen = target.role === "user" && !maybeSent
            && !_messagesCache.some((m, i) => m.sessionId === target.sessionId && m.role === "assistant" && (m.createdAt > target.createdAt || (m.createdAt === target.createdAt && i > msgIdx)));
        _messagesCache[msgIdx] = { ..._messagesCache[msgIdx], isRetracted: true, ...(unseen ? { retractedUnseen: true } : {}) };
        markMessagesChanged();
        dbPutMessage(_messagesCache[msgIdx]);
        syncQuotesOf(_messagesCache[msgIdx].sessionId, messageId, "已撤回的訊息");

        const sessionId = _messagesCache[msgIdx].sessionId;
        const lastMsg = getLastVisibleSessionMessage(sessionId);

        const sessions = loadChatSessions();
        const sessIdx = sessions.findIndex(s => s.id === sessionId);
        if (sessIdx !== -1 && lastMsg && sessions[sessIdx].lastMessageId === lastMsg.id) {
            sessions[sessIdx].lastMessagePreview = "撤回了一條訊息";
            saveChatSessions(sessions);
        }
    }
}

/** 「清空線上聊天記錄」：只清普通聊天，共讀的討論留著（在那本書裡看得到） */
export function clearOnlineChatMessages(sessionId: string): number {
    clearReplyVersions(sessionId);
    return deleteChatMessagesByIds(sessionId, _messagesCache.filter(m => m.sessionId === sessionId && !isReadingDiscussMessage(m)).map(m => m.id));
}

export function clearChatSessionMessages(sessionId: string) {
    clearReplyVersions(sessionId);
    const deletedMessages = _messagesCache.filter(m => m.sessionId === sessionId);
    _messagesCache = _messagesCache.filter(m => m.sessionId !== sessionId);
    dbDeleteMessagesBySession(sessionId, deletedMessages.map(m => m.id));

    // Update session to remove last message preview
    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1) {
        sessions[sessIdx].lastMessageId = undefined;
        sessions[sessIdx].lastMessagePreview = "";
        sessions[sessIdx].unreadCount = 0;
        saveChatSessions(sessions);
    }

    dispatchDeletedMessages(deletedMessages);
}

function dispatchDeletedMessages(messages: ChatMessage[]): void {
    if (typeof window === "undefined" || messages.length === 0) return;
    window.dispatchEvent(new CustomEvent(CHAT_MESSAGES_DELETED_EVENT, { detail: { messages } }));
    for (const message of messages) {
        emitChatPluginEvent("message.deleted", { id: message.id, sessionId: message.sessionId });
    }
}

export type ClearChatSessionToolHistoryResult = {
    deletedMessages: number;
    cleanedMessages: number;
};

function isToolHistoryMessage(msg: ChatMessage): boolean {
    return msg.role === "tool"
        || msg.mediaType === "tool_call"
        || msg.mediaType === "tool_result"
        || (msg.mediaType === "tool_notice" && !msg.mediaData?.letterEvent)
        || !!msg.nativeToolResult;
}

function hasNativeToolReplayMetadata(msg: ChatMessage): boolean {
    return msg.nativeToolCalls !== undefined
        || msg.nativeToolReasoning !== undefined
        || msg.nativeToolOpenRouterReasoningDetails !== undefined;
}

function hasVisibleMessagePayload(msg: ChatMessage): boolean {
    return !!msg.content.trim()
        || !!msg.mediaUrl
        || (!!msg.mediaType && msg.mediaType !== "tool_call" && msg.mediaType !== "tool_result" && msg.mediaType !== "tool_notice")
        || !!msg.statusPanel?.trim()
        || !!msg.innerMonologue?.trim()
        || !!msg.reasoningText?.trim()
        || !!msg.stateValues?.length;
}

export function clearChatSessionToolHistory(sessionId: string): ClearChatSessionToolHistoryResult {
    const sessionMessages = getSortedSessionMessages(sessionId);
    const deletedIds = new Set<string>();
    const cleanedMessages: ChatMessage[] = [];

    for (const msg of sessionMessages) {
        if (isToolHistoryMessage(msg)) {
            deletedIds.add(msg.id);
            continue;
        }

        if (!hasNativeToolReplayMetadata(msg)) continue;

        const cleaned: ChatMessage = { ...msg };
        delete cleaned.nativeToolCalls;
        delete cleaned.nativeToolReasoning;
        delete cleaned.nativeToolOpenRouterReasoningDetails;

        if (msg.role === "assistant" && !hasVisibleMessagePayload(cleaned)) {
            deletedIds.add(msg.id);
            continue;
        }

        cleanedMessages.push(cleaned);
    }

    if (deletedIds.size === 0 && cleanedMessages.length === 0) {
        return { deletedMessages: 0, cleanedMessages: 0 };
    }

    const cleanedById = new Map(cleanedMessages.map(msg => [msg.id, msg]));
    _messagesCache = _messagesCache
        .filter(msg => msg.sessionId !== sessionId || !deletedIds.has(msg.id))
        .map(msg => cleanedById.get(msg.id) || msg);

    if (deletedIds.size > 0) {
        syncDeletedResponseBatchMetadata(sessionMessages.filter(message => deletedIds.has(message.id)));
    }

    if (deletedIds.size > 0) dbDeleteMessagesByIds([...deletedIds]);
    if (cleanedMessages.length > 0) dbPutMessages(cleanedMessages);
    if (deletedIds.size > 0) reindexSessionMessageOrders(sessionId);

    const lastMsg = getLastVisibleSessionMessage(sessionId);
    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1) {
        if (lastMsg) {
            sessions[sessIdx].lastMessageId = lastMsg.id;
            sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
            sessions[sessIdx].updatedAt = lastMsg.createdAt;
        } else {
            sessions[sessIdx].lastMessageId = undefined;
            sessions[sessIdx].lastMessagePreview = "";
            sessions[sessIdx].unreadCount = 0;
        }
        saveChatSessions(sessions);
    }

    return { deletedMessages: deletedIds.size, cleanedMessages: cleanedMessages.length };
}

// ── CRUD for App Settings ─────────────────────
export function loadChatAppSettings(): ChatAppSettings {
    if (typeof window === "undefined") return DEFAULT_CHAT_APP_SETTINGS;
    try {
        const raw = kvGet(SETTINGS_KEY);
        return raw ? { ...DEFAULT_CHAT_APP_SETTINGS, ...JSON.parse(raw) } : DEFAULT_CHAT_APP_SETTINGS;
    } catch {
        return DEFAULT_CHAT_APP_SETTINGS;
    }
}

export function saveChatAppSettings(settings: ChatAppSettings) {
    if (typeof window === "undefined") return;
    kvSet(SETTINGS_KEY, JSON.stringify(settings));
    window.dispatchEvent(new CustomEvent(CHAT_APP_SETTINGS_UPDATED_EVENT, { detail: settings }));
}

// --- Follow-up schedule persistence (supports multiple sessions) ---

const FOLLOW_UP_SCHEDULES_KEY = "ai_phone_followup_schedules_v1";
registerKvMigration(SETTINGS_KEY);
registerKvMigration(FOLLOW_UP_SCHEDULES_KEY);

export type FollowUpSchedule = {
    sessionId: string;
    fireAt: number;   // timestamp (ms) when next follow-up should fire
    count: number;     // how many follow-ups already sent
    delaySec?: number; // actual computed delay (for {{delay}} prompt template)
};

export function loadAllFollowUpSchedules(): FollowUpSchedule[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(FOLLOW_UP_SCHEDULES_KEY);
        return raw ? JSON.parse(raw) as FollowUpSchedule[] : [];
    } catch { return []; }
}

function saveAllFollowUpSchedules(schedules: FollowUpSchedule[]): void {
    if (typeof window === "undefined") return;
    kvSet(FOLLOW_UP_SCHEDULES_KEY, JSON.stringify(schedules));
}

export function saveFollowUpSchedule(schedule: FollowUpSchedule): void {
    const all = loadAllFollowUpSchedules();
    const idx = all.findIndex(s => s.sessionId === schedule.sessionId);
    if (idx >= 0) all[idx] = schedule; else all.push(schedule);
    saveAllFollowUpSchedules(all);
}

export function loadFollowUpSchedule(sessionId: string): FollowUpSchedule | null {
    return loadAllFollowUpSchedules().find(s => s.sessionId === sessionId) || null;
}

export function clearFollowUpSchedule(sessionId: string): void {
    saveAllFollowUpSchedules(loadAllFollowUpSchedules().filter(s => s.sessionId !== sessionId));
}

/** Update the mediaData.status of a message (for red packet / transfer interactions). */
export function updateMessageMediaStatus(messageId: string, newStatus: "pending" | "opened" | "received" | "declined") {
    const idx = _messagesCache.findIndex(m => m.id === messageId);
    if (idx !== -1) {
        _messagesCache[idx] = { ..._messagesCache[idx], mediaData: { ..._messagesCache[idx].mediaData, status: newStatus } };
        markMessagesChanged();
        dbPutMessage(_messagesCache[idx]);
    }
}

/** Update the full mediaData of a message (for group red packet claims, etc.). */
export function updateMessageMediaData(messageId: string, data: ChatMessage["mediaData"]) {
    const idx = _messagesCache.findIndex(m => m.id === messageId);
    if (idx !== -1) {
        // 語音條的文字存在這裡
        const target = _messagesCache[idx];
        if (target.mediaType === "audio" && data?.label) noteChangedMessage(_sessionsForLate(target.sessionId), target, target.mediaData?.label ?? "", data.label);
        _messagesCache[idx] = { ..._messagesCache[idx], mediaData: data };
        markMessagesChanged();
        dbPutMessage(_messagesCache[idx]);
    }
}

export function updateMessageMediaUrl(messageId: string, mediaUrl: string) {
    const idx = _messagesCache.findIndex(m => m.id === messageId);
    if (idx !== -1) {
        _messagesCache[idx] = { ..._messagesCache[idx], mediaUrl };
        markMessagesChanged();
        dbPutMessage(_messagesCache[idx]);
    }
}

/**
 * 語音合成結果落庫：優先走記憶體快取（當前會話可見時同步生效）；快取裡沒有
 * （合成期間使用者已切走會話）就直接讀庫改庫——合成一次的音訊絕不能丟，
 * 丟了就是下一次白花錢的重新合成。
 */
export async function persistMessageVoiceAudio(
    messageId: string,
    mediaUrl: string,
    synthesizedFromText: string,
): Promise<void> {
    // 從原文補救出來的泡泡（編號帶 __display_）：記在它原本那一則上，不然下次進來又要扣一次
    const storedId = storedIdOf(messageId);
    const idx = _messagesCache.findIndex(m => m.id === storedId);
    if (idx !== -1) {
        const next = withVoiceAudio(_messagesCache[idx], mediaUrl, synthesizedFromText);
        _messagesCache[idx] = next;
        markMessagesChanged();
        dbPutMessage(next);
        return;
    }
    try {
        const stored = await chatDb.messages.get(storedId);
        if (stored) await dbWriteMessage(withVoiceAudio(stored, mediaUrl, synthesizedFromText));
    } catch (err) {
        console.warn("[ChatDB] persist voice audio failed:", err);
    }
}

/** 這則訊息現在的樣子；已經刪掉就是 null。等圖片、等清理之後要寫回前先看一次 */
export async function getCurrentChatMessage(messageId: string): Promise<ChatMessage | null> {
    const cached = _messagesCache.find(message => message.id === messageId);
    if (cached || _hydrated) return cached ?? null;
    return await chatDb.messages.get(messageId) ?? null;
}

export function updateChatMessage(
    messageId: string,
    patch: Partial<Pick<ChatMessage, "content" | "mediaType" | "mediaUrl" | "mediaData">>,
): ChatMessage | null {
    const idx = _messagesCache.findIndex(m => m.id === messageId);
    if (idx === -1) return null;

    _messagesCache[idx] = { ..._messagesCache[idx], ...patch };
    markMessagesChanged();
    const updated = _messagesCache[idx];
    dbPutMessage(updated);

    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === updated.sessionId);
    if (sessIdx !== -1 && sessions[sessIdx].lastMessageId === updated.id) {
        sessions[sessIdx].lastMessagePreview = getChatMessagePreview(updated);
        sessions[sessIdx].updatedAt = updated.createdAt;
        saveChatSessions(sessions);
    }

    emitChatPluginEvent("message.updated", { id: messageId, patch });

    return updated;
}

function replacePhotoDirectiveDescription(
    text: string | undefined,
    oldDescription: string,
    nextDescription: string,
    nextUseReferenceImage?: boolean,
): string | undefined {
    const oldDesc = oldDescription.trim();
    const nextDesc = nextDescription.trim();
    // 原描述必須匹配到具體那一條照片標籤才改：一條回覆裡可能有多張照片，
    // 放寬成"原描述為空也改"會把其它照片的描述一併覆蓋。
    if (!text || !oldDesc || !nextDesc) return text;

    let changed = false;
    const withExplicitMode = text.replace(/\[照片[:：]\s*(使用參考圖|不使用參考圖)\s*[:：]\s*([^\]]+?)\]/g, (full, mode: string, desc: string) => {
        if (desc.trim() !== oldDesc) return full;
        const targetMode = nextUseReferenceImage !== undefined
            ? (nextUseReferenceImage ? "使用參考圖" : "不使用參考圖")
            : mode;
        if (targetMode === mode && desc.trim() === nextDesc) return full;
        changed = true;
        return `[照片:${targetMode}:${nextDesc}]`;
    });
    if (changed) return withExplicitMode;

    return text.replace(/\[照片[:：]\s*([^\]]+?)\]/g, (full, desc: string) => {
        if (desc.trim() !== oldDesc) return full;
        const targetMode = nextUseReferenceImage !== undefined
            ? (nextUseReferenceImage ? "使用參考圖" : "不使用參考圖")
            : undefined;
        const replacement = targetMode ? `[照片:${targetMode}:${nextDesc}]` : `[照片:${nextDesc}]`;
        if (replacement === full) return full;
        changed = true;
        return replacement;
    });
}

export function syncChatGeneratedImagePromptText(
    messageId: string,
    oldDescription: string,
    nextDescription: string,
    nextUseReferenceImage?: boolean,
): ChatMessage[] {
    const target = _messagesCache.find(m => m.id === messageId);
    if (!target) return [];

    const changed = new Map<string, ChatMessage>();
    const targetNextRaw = replacePhotoDirectiveDescription(target.rawResponseText, oldDescription, nextDescription, nextUseReferenceImage);
    const targetNextEditable = replacePhotoDirectiveDescription(target.editableResponseText, oldDescription, nextDescription, nextUseReferenceImage);

    if (target.rawResponseText && targetNextRaw && targetNextRaw !== target.rawResponseText && target.responseBatchId) {
        for (const msg of _messagesCache) {
            if (
                msg.sessionId === target.sessionId
                && msg.responseBatchId === target.responseBatchId
                && msg.rawResponseText === target.rawResponseText
            ) {
                changed.set(msg.id, { ...(changed.get(msg.id) || msg), rawResponseText: targetNextRaw });
            }
        }
    }

    if (target.editableResponseText && targetNextEditable && targetNextEditable !== target.editableResponseText && target.responseRoundId) {
        for (const msg of _messagesCache) {
            if (
                msg.sessionId === target.sessionId
                && msg.responseRoundId === target.responseRoundId
                && msg.editableResponseText === target.editableResponseText
            ) {
                changed.set(msg.id, { ...(changed.get(msg.id) || msg), editableResponseText: targetNextEditable });
            }
        }
    }

    if (changed.size === 0) return [];
    _messagesCache = _messagesCache.map(msg => changed.get(msg.id) || msg);
    const updatedMessages = [...changed.values()];
    dbPutMessages(updatedMessages);
    return updatedMessages;
}

/**
 * Replace a single message with multiple parsed parts (for rich media reprocessing).
 * Preserves the original timestamp and metadata; returns the new messages.
 */
export function replaceMessageWithParts(
    originalId: string,
    parts: { content: string; mediaType?: ChatMessage["mediaType"]; mediaData?: ChatMessage["mediaData"] }[],
): ChatMessage[] {
    const idx = _messagesCache.findIndex(m => m.id === originalId);
    if (idx === -1 || parts.length === 0) return [];

    const original = _messagesCache[idx];
    const baseOrder = getStableMessageOrder(original) ?? getNextMessageOrder(original.sessionId);

    // Remove original
    _messagesCache.splice(idx, 1);
    markMessagesChanged();
    dbDeleteMessage(originalId);

    // Insert parsed parts at the same position, preserving timestamp
    const newMsgs: ChatMessage[] = [];
    for (let i = 0; i < parts.length; i++) {
        const newMsg: ChatMessage = {
            id: `${originalId}_p${i}`,
            sessionId: original.sessionId,
            role: original.role,
            content: parts[i].content,
            mediaType: parts[i].mediaType,
            origin: original.origin,
            mediaData: parts[i].mediaData,
            status: original.status,
            createdAt: original.createdAt,
            order: baseOrder + i * 0.001,
            responseBatchId: original.responseBatchId,
            rawResponseText: original.rawResponseText,
            responseRoundId: original.responseRoundId,
            editableResponseText: original.editableResponseText,
            statusPanel: i === 0 ? original.statusPanel : undefined,
            innerMonologue: i === 0 ? original.innerMonologue : undefined,
            reasoningText: i === 0 ? original.reasoningText : undefined,
            stateValues: i === 0 ? original.stateValues : undefined,
            freshStateValues: i === 0 ? original.freshStateValues : undefined,
            followUpIndex: original.followUpIndex,
            ...(original.proactiveId ? { proactiveId: original.proactiveId } : {}),
            senderCharacterId: original.senderCharacterId,
            senderName: original.senderName,
        };
        _messagesCache.splice(idx + i, 0, newMsg);
        markMessagesChanged();
        dbPutMessage(newMsg);
        newMsgs.push(newMsg);
    }

    reindexSessionMessageOrders(original.sessionId);
    const newIds = new Set(newMsgs.map(msg => msg.id));
    return getSortedSessionMessages(original.sessionId).filter(msg => newIds.has(msg.id));
}

export function replaceResponseBatchWithParts(
    sessionId: string,
    responseBatchId: string,
    rawResponseText: string,
    parts: { content: string; mediaType?: ChatMessage["mediaType"]; mediaData?: ChatMessage["mediaData"] }[],
    options?: {
        statusPanel?: string;
        statusRegionMode?: "custom";
        innerMonologue?: string;
        reasoningText?: string;
        stateValues?: StateValue[];
        freshStateValues?: StateValue[];
        /** 面板掛在第幾條（預設第 0 條；呼叫方跳過拍一拍/通話留痕這類不顯示面板的訊息） */
        metaPartIndex?: number;
        toolCallContent?: string;
    },
): ChatMessage[] {
    if (parts.length === 0) return [];

    const batchMessages = _loadAllMessages()
        .filter(m => m.sessionId === sessionId && m.responseBatchId === responseBatchId)
        .sort(compareChatMessages);
    if (batchMessages.length === 0) return [];

    const firstMessage = batchMessages[0];
    const baseOrder = getStableMessageOrder(firstMessage) ?? getNextMessageOrder(sessionId);
    const insertIdx = _messagesCache.findIndex(m => m.id === firstMessage.id);
    if (insertIdx === -1) return [];

    const deletedIds = batchMessages.map(m => m.id);
    _messagesCache = _messagesCache.filter(m => !deletedIds.includes(m.id));
    dbDeleteMessagesByIds(deletedIds);

    const baseTime = new Date(firstMessage.createdAt).getTime();
    const visibleMessages: ChatMessage[] = parts.map((part, index) => ({
        id: createMessageId(),
        sessionId,
        role: firstMessage.role,
        content: part.content,
        mediaType: part.mediaType,
        origin: firstMessage.origin,
        mediaData: part.mediaData,
        status: firstMessage.status,
        createdAt: new Date(baseTime + index).toISOString(),
        order: baseOrder + index * 0.001,
        responseBatchId,
        rawResponseText,
        responseRoundId: firstMessage.responseRoundId,
        editableResponseText: firstMessage.editableResponseText,
        // 雲訊息身份必須跟著走：丟了它，微信雲同步下一輪會把原文當成「還沒匯入過」
        // 再導一遍，編輯後的版本和原文並存（編輯一次多一條）。
        cloudSync: firstMessage.cloudSync,
        statusPanel: index === (options?.metaPartIndex ?? 0) ? options?.statusPanel : undefined,
        statusRegionMode: index === (options?.metaPartIndex ?? 0) && options?.statusPanel ? options?.statusRegionMode : undefined,
        innerMonologue: index === (options?.metaPartIndex ?? 0) ? options?.innerMonologue : undefined,
        reasoningText: index === (options?.metaPartIndex ?? 0) ? options?.reasoningText : undefined,
        stateValues: index === (options?.metaPartIndex ?? 0) ? options?.stateValues : undefined,
        freshStateValues: index === (options?.metaPartIndex ?? 0) ? options?.freshStateValues : undefined,
        followUpIndex: firstMessage.followUpIndex,
        ...(firstMessage.proactiveId ? { proactiveId: firstMessage.proactiveId } : {}),
        senderCharacterId: firstMessage.senderCharacterId,
        senderName: firstMessage.senderName,
    }));
    const toolCallContent = options?.toolCallContent?.trim();
    const toolCallMessage: ChatMessage | undefined = toolCallContent
        ? {
            id: createMessageId(),
            sessionId,
            role: "assistant",
            content: toolCallContent,
            mediaType: "tool_call",
            status: firstMessage.status,
            createdAt: new Date(baseTime + parts.length).toISOString(),
            order: baseOrder + parts.length * 0.001,
            responseBatchId,
            responseRoundId: firstMessage.responseRoundId,
            editableResponseText: firstMessage.editableResponseText,
            cloudSync: firstMessage.cloudSync,
            followUpIndex: firstMessage.followUpIndex,
            senderCharacterId: firstMessage.senderCharacterId,
            senderName: firstMessage.senderName,
        }
        : undefined;
    const newMessages = toolCallMessage ? [...visibleMessages, toolCallMessage] : visibleMessages;

    _messagesCache.splice(insertIdx, 0, ...newMessages);
    markMessagesChanged();
    dbPutMessages(newMessages);
    reindexSessionMessageOrders(sessionId);

    const lastMsg = getLastVisibleSessionMessage(sessionId);
    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1) {
        if (lastMsg) {
            sessions[sessIdx].lastMessageId = lastMsg.id;
            sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
            sessions[sessIdx].updatedAt = lastMsg.createdAt;
        } else {
            sessions[sessIdx].lastMessageId = undefined;
            sessions[sessIdx].lastMessagePreview = "";
            sessions[sessIdx].unreadCount = 0;
        }
        saveChatSessions(sessions);
    }

    dispatchResponseBatchReplaced(sessionId, newMessages, rawResponseText);
    return newMessages;
}

/**
 * 整批迴復被編輯重建：這裡不能走 CHAT_MESSAGE_PUSHED / CHAT_MESSAGES_DELETED
 * （前者會被當成新訊息新建雲端物件，後者會把雲端原件刪掉），所以單獨發一個事件，
 * 由雲同步側「就地覆蓋同一條雲訊息」。
 */
function dispatchResponseBatchReplaced(sessionId: string, messages: ChatMessage[], rawResponseText: string): void {
    if (typeof window === "undefined" || messages.length === 0) return;
    window.dispatchEvent(new CustomEvent(CHAT_RESPONSE_BATCH_REPLACED_EVENT, {
        detail: { sessionId, messages, rawResponseText },
    }));
}

export function replaceGroupResponseRound(
    sessionId: string,
    responseRoundId: string,
    editableResponseText: string,
    messages: Array<{
        content: string;
        mediaType?: ChatMessage["mediaType"];
        mediaData?: ChatMessage["mediaData"];
        rawResponseText?: string;
        responseBatchId?: string;
        statusPanel?: string;
        statusRegionMode?: "custom";
        innerMonologue?: string;
        reasoningText?: string;
        stateValues?: StateValue[];
        freshStateValues?: StateValue[];
        senderCharacterId?: string;
        senderName?: string;
    }>,
): ChatMessage[] {
    if (messages.length === 0) return [];

    const roundMessages = _loadAllMessages()
        .filter(m => m.sessionId === sessionId && m.responseRoundId === responseRoundId)
        .sort(compareChatMessages);
    if (roundMessages.length === 0) return [];

    const firstMessage = roundMessages[0];
    const baseOrder = getStableMessageOrder(firstMessage) ?? getNextMessageOrder(sessionId);
    const insertIdx = _messagesCache.findIndex(m => m.id === firstMessage.id);
    if (insertIdx === -1) return [];

    const deletedIds = roundMessages.map(m => m.id);
    _messagesCache = _messagesCache.filter(m => !deletedIds.includes(m.id));
    dbDeleteMessagesByIds(deletedIds);

    const baseTime = new Date(firstMessage.createdAt).getTime();
    const newMessages: ChatMessage[] = messages.map((msg, index) => ({
        id: createMessageId(),
        sessionId,
        role: firstMessage.role,
        content: msg.content,
        mediaType: msg.mediaType,
        origin: firstMessage.origin,
        mediaData: msg.mediaData,
        status: firstMessage.status,
        createdAt: new Date(baseTime + index).toISOString(),
        order: baseOrder + index * 0.001,
        responseBatchId: msg.responseBatchId,
        rawResponseText: msg.rawResponseText,
        responseRoundId,
        editableResponseText,
        cloudSync: firstMessage.cloudSync,
        statusPanel: msg.statusPanel,
        statusRegionMode: msg.statusRegionMode,
        innerMonologue: msg.innerMonologue,
        reasoningText: msg.reasoningText,
        stateValues: msg.stateValues,
        freshStateValues: msg.freshStateValues,
        followUpIndex: firstMessage.followUpIndex,
        ...(firstMessage.proactiveId ? { proactiveId: firstMessage.proactiveId } : {}),
        senderCharacterId: msg.senderCharacterId,
        senderName: msg.senderName,
    }));

    _messagesCache.splice(insertIdx, 0, ...newMessages);
    markMessagesChanged();
    dbPutMessages(newMessages);
    reindexSessionMessageOrders(sessionId);

    const lastMsg = getLastVisibleSessionMessage(sessionId);
    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1) {
        if (lastMsg) {
            sessions[sessIdx].lastMessageId = lastMsg.id;
            sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
            sessions[sessIdx].updatedAt = lastMsg.createdAt;
        } else {
            sessions[sessIdx].lastMessageId = undefined;
            sessions[sessIdx].lastMessagePreview = "";
            sessions[sessIdx].unreadCount = 0;
        }
        saveChatSessions(sessions);
    }

    return newMessages;
}

/** Scan messages in reverse to find the most recent stateValues. */
export function getLatestStateValues(sessionId: string): StateValue[] {
    const msgs = loadChatMessages(sessionId);
    for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].stateValues && msgs[i].stateValues!.length > 0) {
            return msgs[i].stateValues!;
        }
    }
    return [];
}

function getStateOwnerCharacterId(
    msg: Pick<ChatMessage, "sessionId" | "senderCharacterId" | "stateValues">,
    sessionsById: Map<string, ChatSession>,
): string | null {
    if (!msg.stateValues || msg.stateValues.length === 0) return null;
    if (msg.senderCharacterId) return msg.senderCharacterId;

    const session = sessionsById.get(msg.sessionId);
    if (!session || session.isGroup) return null;
    return session.contactId || null;
}

/** toISOString 的寫法（四位數年份、毫秒、Z） */
const isPlainIsoTime = (value: string): boolean => value.length === 24 && value[23] === "Z" && value[10] === "T" && value[4] === "-";

function isBeforeStateCutoff(
    msg: Pick<ChatMessage, "createdAt" | "id">,
    before?: Pick<ChatMessage, "createdAt" | "id">,
): boolean {
    if (!before) return true;
    const msgTime = getMessageTimeValue(msg);
    const beforeTime = getMessageTimeValue(before);
    if (msgTime !== beforeTime) return msgTime < beforeTime;
    return msg.id < before.id;
}

/** Scan all direct and group chat messages for a character's latest stateValues. */
export function getLatestCharacterStateValues(
    characterId: string,
    options?: { before?: Pick<ChatMessage, "createdAt" | "id"> },
): StateValue[] {
    if (!characterId) return [];
    const sessionsById = new Map(loadChatSessions().map(session => [session.id, session]));
    // 每次回覆都會查：掃一遍記住最新的一則就好，不把全部訊息排序。先看是不是這個角色的，再解析時間
    let latest: ChatMessage | null = null;
    let latestTime = 0;
    for (const msg of _loadAllMessages()) {
        if (getStateOwnerCharacterId(msg, sessionsById) !== characterId) continue;
        // 同樣寫法的時間比字串就分得出早晚，明顯較舊的不必解析
        if (latest && latestTime > 0 && isPlainIsoTime(msg.createdAt) && isPlainIsoTime(latest.createdAt) && msg.createdAt < latest.createdAt) continue;
        if (!isBeforeStateCutoff(msg, options?.before)) continue;
        const time = getMessageTimeValue(msg);
        if (latest && (time < latestTime || (time === latestTime && msg.id.localeCompare(latest.id) <= 0))) continue;
        latest = msg;
        latestTime = time;
    }

    return latest?.stateValues || [];
}
