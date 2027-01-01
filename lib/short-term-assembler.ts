// lib/short-term-assembler.ts
// Reads native app data (chat messages, moments posts/comments) and provides
// a unified timeline. Replaces the old ShortTermEvent IndexedDB approach.
// Used by: memory-bank-page (UI display), memory-summarizer (summarization input).

import { ATTACHED_CHAT_TAIL, fitAttachedChat } from "./attached-chat";
import { clipText } from "./clip-text";
import { lettersInFull } from "./letter-notices";
import { fitMoments, photoNote, type MomentShort } from "./moments-short-term";
import { isSentVideo, sentVideoMemoryText } from "./video-clip";
import { compareTime } from "./time-order";
import { briefToolResult, foldOldToolEntries } from "./old-tool-results";
import { extraSpeaker } from "./group-extras";
import { lateMessageIds } from "./late-messages";
import { getSystemInstructionPromptContent, isReadingDiscussMessage, isSystemInstructionMessage, loadChatSessions, loadChatMessages, type ChatMessage } from "./chat-storage";
import { buildGroupAdminBracketText } from "./group-admin";
import { loadMomentPosts, loadMomentComments } from "./moments-storage";
import type { MomentComment, MomentPost } from "./moments-types";
import { userSpeaker, CUT_NOTE, cutReplyIds, isTechnicalNotice, quoteHead, speakerRole, unfenceReply, withDeliveryNote } from "./chat-line-notes";
import { presenceIn, wasEverIn } from "./group-membership";
import { loadCharacters } from "./character-storage";
import { resolveUserIdentity } from "./settings-storage";
import { getLastSummarizedTimestamp, loadMemoryConfig } from "./memory-storage";
import { DEFAULT_SUMMARIZED_RAW_TAIL, isShortTermSourceAllowed, type MemoryConfig } from "./memory-types";
import { loadCrossAppItems, loadListenTogetherRecords, type CrossAppSource } from "./cross-app-timeline";
import { loadReadingTogether, readingTogetherRule, readingTogetherText, READING_ENTRY_PREFIX } from "./reading-together";
import { estimateTokens } from "./token-counter";
import { rememberActivationItems } from "./worldbook-scenes";
import { loadStoryProjectionEntries } from "./story-storage";
import { buildTwoLevelMomentThreads } from "./moments-comment-threading";
import { loadVnProjectionEntries } from "./vn-storage";
import { loadMapProjectionEntries, loadMapSharedProjectionEntries } from "./map-storage";
import { loadGameProjectionEntries } from "./game-storage";
import { loadDiaryEntries } from "./diary-entry-storage";
import type { DiaryEntry, DiaryEntryBlock } from "./diary-entry-types";
import { loadNoteWallProjectionEntries } from "./notewall-memory";
import { loadXiaohongshuProjectionEntries } from "./xiaohongshu-memory";
import { formatXiaohongshuShareForPrompt } from "./chat-share";
import { loadBlackMarketTheaterProjectionEntries } from "./black-market-storage";
import { loadInterviewMagazineProjectionEntries } from "./interview-magazine-memory";
import { loadCoCreateProjectionEntries } from "./cocreate-memory";
import { stripStateAndInnerForPrompt } from "./prompt-sanitizer";
import { renderUserNameMacro } from "./user-macro";
import { limitLiveByHistoryCount, resolveContextHistoryLimit } from "./context-range";
import { loadChatOfflineProjectionEntries } from "./chat-offline-storage";
import { clipAtSentence, withoutPrivateSummaries } from "./round-summary";
import { quietEvents, quietFor, quietList } from "./rested-text";
import { loadCheckPhoneProjectionEntries } from "./checkphone-storage";
import { formatShoppingPaymentRequestHistory } from "./shopping-payment-request";
import { loadCustomAppTimelineEntries } from "./custom-app-storage";
import {
    canCharacterSeeMomentPost,
    getVisibleMomentCommentsForCharacter,
    getVisibleMomentLikesForCharacter,
} from "./character-world-storage";
import {
    formatPromptEventLabel,
    formatPromptTimestamp,
    formatStoredPromptEventContent,
    resolvePromptTimeAware,
    type PromptTimestampOptions,
} from "./prompt-time";

function formatPhotoDirectiveForPrompt(msg: ChatMessage): string {
    const description = msg.mediaData?.label?.trim() || "圖片";
    const mode = msg.mediaData?.useReferenceImage === true ? "使用參考圖" : "不使用參考圖";
    return `[照片:${mode}:${description}]`;
}

export type NativeTimelineEntry = {
    id: string;
    sourceApp: "chat" | "moments" | "story" | "vn" | "map" | "game" | "diary" | "xiaohongshu" | "interview_magazine" | "cocreate" | "checkphone" | "custom_app" | "threads" | "music" | "dwelling" | "hotnews";
    sourceDetail?: "direct" | "group" | "system" | "story" | "chat_offline" | "game" | "diary_entry" | "notewall" | "xiaohongshu" | "black_market_theater" | "interview_issue" | "interview_shared_issue" | "cocreate_project" | "checkphone" | "custom_app_event"; // chat sub-type: 1:1 vs group chat vs system note
    authorType?: "user" | "character" | "npc"; // who authored this entry
    byUser?: true; // 私聊、群聊：這則是使用者自己說的
    authorId?: string; // 群聊：說這則的是哪個角色（名字會改、會重複，認編號）
    /** 這則紀錄裡使用者親手寫的字（從原始資料看作者）；空的＝整則都不是使用者寫的。沒有這欄的照來源判斷 */
    herWords?: string[];
    reading?: true; // 一起看書：陪讀時說的話、共讀紀錄（有自己的來源開關）
    postAuthorType?: "user" | "character"; // for moments: who owns the parent post
    sessionId?: string;
    groupSessionId?: string; // for group chat: which group session
    groupName?: string;      // for group chat: display name of the group
    timestamp: string; // ISO date
    content: string;   // formatted content for display / summarization
    /** 群聊線下：content 裡有只有部分人知道的事時，大家都知道的那份和他自己知道的那幾件 */
    sharedContent?: string;
    ownFacts?: string[];
    momentsMeta?: NativeMomentMeta;
    /** 朋友圈：短期記憶送的那份（照片縮成一句、放不下時先拿掉別人的留言） */
    momentShort?: MomentShort;
    /** 慢信、頭像這類私聊事件：標籤和內容分開，整理過的只送開頭 */
    privateEvent?: { head: string; text: string };
    /** 查網頁這類的結果縮成一行的樣子：過了幾輪送出時用這個，整理記憶讀的還是原文 */
    toolShort?: string;
    customAppId?: string;
    customAppName?: string;
    customAppLabel?: string;
};

export type NativeMomentComment = {
    id: string;
    author: string;
    content: string;
    createdAt: string;
    time: string;
    replyToCommentId?: string;
    replyToAuthorName?: string;
};

export type NativeMomentMeta = {
    author: string;
    content: string;
    location?: string;
    photoUrl?: string;
    photoDescription?: string;
    comments: NativeMomentComment[];
};

/** A single feature's recent data block for prompt injection. */
export type RecentBlock = {
    tag: string;     // XML tag name, e.g. "recent_chat"
    content: string; // formatted text (empty string = this block wraps the actual history)
};

export type UnifiedRecentItem =
    | {
        kind: "event";
        timestamp: string;
        sourceApp: NativeTimelineEntry["sourceApp"];
        sourceTag: string;
        text: string;
    }
    | {
        kind: "history";
        timestamp: string;
        historyIndex: number;
    };

/** 私聊的一則寫給角色讀的樣子：語音帶文字、紅包轉帳這些寫成括號。時間軸和其他 App 讀私聊共用 */
export function directMessageBody(msg: ChatMessage): string {
    let content = stripStateAndInnerForPrompt(msg.content || "");

    // Action notifications: always override content to bracket format (stored content is natural language for UI)
    if (msg.mediaType === "accept_red_packet") content = "[領取紅包]";
    else if (msg.mediaType === "decline_red_packet") content = "[拒收紅包]";
    else if (msg.mediaType === "accept_transfer") content = "[領取轉賬]";
    else if (msg.mediaType === "decline_transfer") content = "[拒收轉賬]";
    else if (msg.mediaType === "accept_payment_request") content = "[接受代付]";
    else if (msg.mediaType === "decline_payment_request") content = "[拒絕代付]";
    else if (msg.mediaType === "poke") content = `[我拍了拍${msg.mediaData?.pokeTarget || ""}]`;
    else if (isSentVideo(msg)) content = sentVideoMemoryText(msg);
    // Represent rich media as text when content is empty
    else if (!content && msg.mediaType) {
        if (msg.mediaType === "sticker") content = `[表情包:${msg.mediaData?.label || "貼紙"}]`;
        else if (msg.mediaType === "audio") content = `[語音條:${msg.mediaData?.label || "語音訊息"}]`;
        else if (msg.mediaType === "image") content = formatPhotoDirectiveForPrompt(msg);
        else if (msg.mediaType === "red_packet") content = `[紅包:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "恭喜發財"}]`;
        else if (msg.mediaType === "transfer") content = `[轉賬:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "轉賬"}]`;
        else if (msg.mediaType === "contact_card") {
            content = `[名片:${msg.mediaData?.contactCardName || msg.mediaData?.label || "聯絡人"}]`;
        }
        else if (msg.mediaType === "gift") {
            const giftName = msg.mediaData?.giftName || msg.mediaData?.label || "禮物";
            content = msg.mediaData?.recipientName
                ? `[禮物:${giftName}:${msg.mediaData.recipientName}]`
                : `[禮物:${giftName}]`;
        }
        else if (msg.mediaType === "payment_request") content = formatShoppingPaymentRequestHistory({
            amount: msg.mediaData?.amount,
            amountLabel: msg.mediaData?.paymentRequestAmountLabel,
            items: msg.mediaData?.paymentRequestItems,
            itemsText: msg.mediaData?.paymentRequestItemsText,
        });
        else if (msg.mediaType === "app_card") {
            const appName = msg.mediaData?.appName || "APP";
            const title = msg.mediaData?.appCardTitle || msg.mediaData?.label || "應用卡片";
            const body = msg.mediaData?.appCardBody || msg.mediaData?.appCardSummary || msg.content;
            // 卡片有指定給角色看的文字：跟聊天紀錄送的同一份
            content = msg.mediaData?.appHistoryText?.trim() || (body ? `[${appName}卡片:${title}]${body}` : `[${appName}卡片:${title}]`);
        }
        else if (msg.mediaType === "voice_call" || msg.mediaType === "video_call") content = `[我發起了${msg.mediaType === "voice_call" ? "語音" : "影片"}通話]`;
        else if (msg.mediaType === "location") content = `[位置:${msg.mediaData?.label || ""}]`;
        else if (msg.mediaType === "music_share") content = `[音樂分享:${msg.mediaData?.musicTitle || ""}]`;
        else if (msg.mediaType === "xiaohongshu_note_share") content = formatXiaohongshuShareForPrompt({
            author: msg.mediaData?.xiaohongshuAuthor,
            title: msg.mediaData?.xiaohongshuTitle,
            body: msg.mediaData?.xiaohongshuBody,
            description: msg.mediaData?.xiaohongshuDescription,
        });
        else if (msg.mediaType === "media_file") {
            const ft = msg.mediaData?.fileType;
            const label = msg.mediaData?.fileName || "檔案";
            if (ft === "image") content = `[工具生成的圖片:${label}]`;
            else if (ft === "audio") content = `[工具生成的音訊:${label}]`;
            else if (ft === "video") content = `[工具生成的影片:${label}]`;
            else content = `[工具生成的檔案:${label}]`;
        }
    }
    return content;
}

export function isPromptHiddenChatMessage(
    msg: Pick<ChatMessage, "role" | "content" | "mediaType" | "nativeToolResult" | "nativeToolCalls"> & Partial<Pick<ChatMessage, "mediaData">>,
    options?: { includeNativeToolHistory?: boolean },
): boolean {
    // 文本協議的 tool_call / tool_result 是正常上下文。只有原生工具輪的
    // 結構化殘留按 includeNativeToolHistory 開關控制。
    return (msg.nativeToolCalls?.length && !options?.includeNativeToolHistory)
        || (msg.mediaType === "tool_result" && !!msg.nativeToolResult && !options?.includeNativeToolHistory)
        || msg.mediaType === "tool_notice"
        || msg.mediaType === "memory_write_request"
        || msg.mediaData?.alsoAsText === true
        // 給使用者看的錯誤提示不是發生過的事
        || isTechnicalNotice(msg);
}

function renderCharacterMacro(text: string, charName?: string | null): string {
    const resolvedName = charName?.trim() || "角色";
    return String(text ?? "").replace(/\{\{\s*char\s*\}\}/gi, resolvedName);
}

/** 信件那一則裡使用者寫的字：只有她寄來、已經送到的那封才有 */
function herLetterWords(msg: ChatMessage): string[] {
    if (msg.mediaData?.letterEvent !== "arrived") return [];
    const body = /在信裡寫：\n「([\s\S]*)」\n你會/.exec(msg.content || "")?.[1]?.trim();
    return body ? [body, `${/([^\n]*寫給你的慢信)/.exec(msg.content || "")?.[1] ?? ""}`].filter(Boolean) : [];
}

/** 小紅書那一則裡使用者寫的字：角色回覆她的評論、評論她的筆記時才有；角色自己發的、回別人的都不是 */
function herXiaohongshuWords(content: string): string[] {
    const HER = "“[^”]*”（使用者的小紅書帳號）";
    const comment = new RegExp(`，${HER}評論：“([\\s\\S]*?)”，回覆：“`).exec(content)?.[1];
    const note = new RegExp(`評論了(${HER}的筆記《[^》]*》)`).exec(content)?.[1];
    return [comment, note].filter((text): text is string => Boolean(text));
}

function clipTimelineText(value: string, maxLength: number): string {
    const normalized = value.replace(/\s+/g, " ").trim();
    return normalized.length > maxLength ? `${clipText(normalized, maxLength)}...` : normalized;
}

function formatDiaryBlockForTimeline(block: DiaryEntryBlock): string {
    if (block.type === "paragraph" || block.type === "quote") return block.text;
    if (block.type === "correction") return block.replacement || block.text;
    if (block.type === "image") return block.caption || block.description;
    if (block.type === "todo") return [
        block.title,
        block.items.map(item => `${item.done ? "完成" : "待辦"}:${item.text}`).join(" / "),
    ].filter(Boolean).join(" ");
    return "";
}

function formatDiaryEntryForTimeline(entry: DiaryEntry, timeAware: boolean, timestampOptions?: PromptTimestampOptions): string {
    const body = entry.blocks.map(formatDiaryBlockForTimeline).filter(Boolean).join(" ") || entry.body;
    const markers = Array.from(new Set([
        entry.mood,
        entry.weather,
        ...entry.tags,
    ].map(item => item.trim()).filter(Boolean))).slice(0, 4);
    const markerText = markers.length > 0 ? `（${markers.join(" / ")}）` : "";
    const title = entry.title.trim() || "未命名日記";
    const text = clipTimelineText(body || title, 900);
    return `${formatPromptEventLabel("日記", entry.createdAt, timeAware, timestampOptions)} ${entry.characterName}寫了一篇日記《${title}》${markerText}：${text}`;
}

/** prepareShortTermContext 用到時間軸尾端的筆數（世界書觸發、想起記憶） */
const RECENT_TIMELINE_TAIL = 10;
/** 寫日記時，群聊、朋友圈、查手機往回帶幾天 */
const DIARY_RECENT_DAYS = 3;

const CANONICAL_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * 訊息時間是否都是同一種 ISO 格式（toISOString）而且由舊到新排好。
 * 同格式的字串逐字比較與時間軸排序用的 localeCompare 結果一致，所以這時「訊息順序的最後幾則」就是「時間軸上私聊的最後幾筆」。
 */
function isChronologicalIsoList(messages: readonly ChatMessage[]): boolean {
    let prev = "";
    for (const msg of messages) {
        const at = msg.createdAt;
        if (typeof at !== "string" || !CANONICAL_ISO_RE.test(at) || at < prev) return false;
        prev = at;
    }
    return true;
}

/**
 * 私聊條目照預算往回產生的停止條件（prepareShortTermContext 算好傳入）。下一則訊息（含）以前的私聊都不再產生，條件是：
 * - 已產生的非系統備註私聊條目 ≥ minEntries（時間軸尾端、整理過原文保留的最近幾則都只會落在已產生的範圍），
 *   而且下一則的時間嚴格早於已產生的每一筆；再加上下面任一項：
 * - 下一則不晚於整理水位 countAfter：更早的都已整理過、又不在保留的最近幾則裡，一定被略過；
 * - 下一則晚於整理水位（已產生的都不會被略過），已產生的私聊條目 token 合計 > tokens（短期預算），
 *   且下一則不晚於 notAfter（最新一則目前對話；從最舊截斷時最多截到那裡）：更早的一定被預算截掉。
 * 兩種情況下更早的私聊條目都不會留下，也不改變其他素材的去留，所以結果與全部產生相同。
 */
export interface DirectChatBudgetStop {
    minEntries: number;
    tokens: number;
    /** 整理水位；null＝不會略過任何條目 */
    countAfter: string | null;
    /** 最新一則目前對話的時間；undefined＝沒有目前對話 */
    notAfter?: string;
}

let directChatBudgetWalkEnabled = true;
/** 測試用：關掉照預算往回產生，拿全部產生的結果對照。 */
export function setDirectChatBudgetWalkForTest(enabled: boolean): void {
    directChatBudgetWalkEnabled = enabled;
}

/**
 * 短期上下文要不要（能不能）讓私聊條目照預算往回產生。任何一項不確定就回傳 undefined（照舊全部產生）。
 */
function resolveDirectChatBudgetStop(
    characterId: string,
    memConfig: MemoryConfig,
    history: readonly ChatMessage[],
    includeNativeToolHistory: boolean | undefined,
): DirectChatBudgetStop | undefined {
    if (!directChatBudgetWalkEnabled) return undefined;
    const budget = memConfig.shortTermTokenBudget;
    // 預算 0／不正常＝不截斷，只剩「已整理過」那一項能停
    const tokens = typeof budget === "number" && Number.isFinite(budget) && budget > 0 ? budget : Infinity;
    let notAfter: string | undefined;
    for (const msg of history) {
        const at = msg.createdAt;
        if (typeof at !== "string" || !CANONICAL_ISO_RE.test(at)) return undefined;
        if (isPromptHiddenChatMessage(msg, { includeNativeToolHistory })) continue;
        if (notAfter === undefined || at > notAfter) notAfter = at;
    }
    const rawTail = Math.max(1, Math.round(memConfig.summarizedRawTail ?? DEFAULT_SUMMARIZED_RAW_TAIL));
    if (!Number.isFinite(rawTail)) return undefined;
    const countAfter = memConfig.skipSummarizedRaw === false ? null : summarizedMark([characterId]);
    if (tokens === Infinity && countAfter === null) return undefined;
    return {
        minEntries: Math.max(RECENT_TIMELINE_TAIL, ATTACHED_CHAT_TAIL, rawTail),
        tokens,
        countAfter,
        notAfter,
    };
}

/** 一篇貼文底下，這幾位都看得到的留言和讚；回覆的那則有人看不到，這則也不算大家都看得到 */
export function momentSeenByAll(post: MomentPost, viewerIds: readonly string[]): { comments: MomentComment[]; likes: MomentPost["likes"] } {
    const visible = viewerIds.map(id => new Set(getVisibleMomentCommentsForCharacter(post, id, loadMomentComments(post.id)).map(comment => comment.id)));
    let comments = loadMomentComments(post.id).filter(comment => visible.every(ids => ids.has(comment.id)));
    if (viewerIds.length > 1) for (let before = -1; before !== comments.length;) {
        before = comments.length;
        const ids = new Set(comments.map(comment => comment.id));
        comments = comments.filter(comment => !comment.replyToCommentId || ids.has(comment.replyToCommentId));
    }
    return { comments, likes: viewerIds.reduce((likes, id) => getVisibleMomentLikesForCharacter(post, id, likes), post.likes) };
}

/**
 * Load a unified timeline of native app data for a character.
 * Aggregates chat messages and moments interactions into a single sorted list.
 *
 * @param characterId - The character to load data for
 * @param options.afterTimestamp - Only include entries after this ISO timestamp
 */
export function loadNativeTimeline(
    characterId: string,
    options?: {
        afterTimestamp?: string;
        userName?: string;
        appId?: import("./settings-types").ContentAppId;
        excludeOfflineSessionId?: string;
        timeAware?: boolean;
        promptTimestampOptions?: PromptTimestampOptions;
        /** 長期總結用：時間早於 afterTimestamp、但補進來得晚所以還沒整理過的訊息也要（見 late-messages） */
        includeLateMessages?: boolean;
        /** 跨 App 時間軸（脆／音樂／棲所）：只有短期上下文組裝會傳入，長期總結不帶。 */
        crossAppSources?: Partial<Record<CrossAppSource, boolean>>;
        /**
         * 呼叫端只用得到私聊條目的尾端時給：私聊條目只產生到「最後這麼多筆（含系統備註）」與「最後這麼多筆非系統備註」都湊齊為止。
         * 只能用在只看時間軸尾端、或只取私聊最後幾筆的地方（私聊這一輪、群聊成員的私聊素材與世界書觸發）。不給就全部產生。
         */
        directChatTail?: number;
        /** 群聊共用的部分：朋友圈底下只留這幾位都看得到的讚和留言。不給就照這位角色自己看得到的 */
        momentViewers?: readonly string[];
        /** 搭配 directChatTail：還要往回找到使用者最後一則私聊訊息（群聊算空窗期用）。 */
        directChatNeedsLastUser?: boolean;
        /** 短期上下文照預算截斷時用：私聊條目從最新往回產生到「更早的一定會被截掉」為止，條件見 DirectChatBudgetStop。 */
        directChatBudget?: DirectChatBudgetStop;
        /** 私聊、一起看書的來源開關；關掉的那種連條目都不產生。不給就都產生 */
        directSources?: { chat: boolean; reading: boolean };
    }
): NativeTimelineEntry[] {
    const entries: NativeTimelineEntry[] = [];
    const chars = loadCharacters();
    const userName = options?.userName ?? resolveUserIdentity(characterId, options?.appId)?.name ?? "使用者";
    // 她在私聊、群聊可能用不同的身分：那邊的話照那邊的名字標，不冠上這個 App 的名字
    const directUserName = userSpeaker(userName, resolveUserIdentity(characterId, "chat")?.name, "私聊");
    const groupUserName = userSpeaker(userName, resolveUserIdentity(undefined, "group_chat")?.name, "群聊");
    const charName = chars.find(c => c.id === characterId)?.name ?? "角色";
    const timeAware = resolvePromptTimeAware(options?.timeAware);
    const timestampOptions = options?.promptTimestampOptions;

    // ── Chat messages ──
    const sessions = loadChatSessions();
    // Include direct chat session AND group sessions where this character participates
    const session = sessions.find(s => !s.isGroup && s.contactId === characterId);
    const groupSessions = sessions.filter(s => wasEverIn(s, characterId));

    const lateIds = options?.includeLateMessages ? lateMessageIds(characterId) : new Set<string>();

    // Process group sessions
    for (const gs of groupSessions) {
        // 圍觀群她不在裡面：標出來，免得角色私聊時以為她也看到了
        const groupLabel = `群聊「${gs.groupName || "群聊"}${gs.isSpectator ? `・${userName}不在這個群` : ""}」`;
        const messages = loadChatMessages(gs.id);
        // 進群前、離群後的內容他沒看到；拉他進群、移他出去的那則通知是他自己的事，留著
        const present = presenceIn(gs, messages, characterId, charName);
        const speakerName = (id: string | undefined) => { const from = messages.find(m => m.id === id); return from ? extraSpeaker(from) ?? (chars.find(c => c.id === from.senderCharacterId)?.name || from.senderName || "") : ""; };
        const cut = cutReplyIds(messages);
        for (const msg of messages) {
            if (!present(msg.createdAt) && !(msg.mediaType === "group_admin_notice" && msg.mediaData?.adminTargetName === charName)) continue;
            if (msg.isRetracted) continue;
            if (isPromptHiddenChatMessage(msg)) continue;
            if (options?.afterTimestamp && compareTime(msg.createdAt, options.afterTimestamp) <= 0 && !lateIds.has(msg.id)) continue;

            let sender: string;
            if (msg.role === "user") sender = groupUserName;
            else if (msg.role === "tool") sender = "工具";
            else if (isSystemInstructionMessage(msg)) sender = "系統指令";
            else if (msg.role === "system") continue; // skip system messages in group timeline
            // 以角色現在的名字為準（跟群聊本身的歷史一樣）；找不到角色才用存的名字
            // 路人說的寫明是路人，整理記憶時才不會記成角色或使用者說的
            else sender = extraSpeaker(msg) ?? (chars.find(c => c.id === msg.senderCharacterId)?.name || msg.senderName || "未知");

            const msgLabel = formatPromptEventLabel(groupLabel, msg.createdAt, timeAware, timestampOptions);
            let content = stripStateAndInnerForPrompt(msg.content || "");

            // Action notifications: group format with names
            if (msg.mediaType === "accept_red_packet") content = `[${msg.mediaData?.claimer || ""}領取了${msg.mediaData?.owner || ""}的紅包]`;
            else if (msg.mediaType === "decline_red_packet") content = `[${msg.mediaData?.claimer || ""}退回了${msg.mediaData?.owner || ""}的紅包]`;
            else if (msg.mediaType === "accept_transfer") content = `[${msg.mediaData?.claimer || ""}領取了${msg.mediaData?.owner || ""}的轉賬]`;
            else if (msg.mediaType === "decline_transfer") content = `[${msg.mediaData?.claimer || ""}退回了${msg.mediaData?.owner || ""}的轉賬]`;
            else if (msg.mediaType === "accept_payment_request") content = `[${msg.mediaData?.claimer || ""}接受了${msg.mediaData?.owner || ""}的代付]`;
            else if (msg.mediaType === "decline_payment_request") content = `[${msg.mediaData?.claimer || ""}拒絕了${msg.mediaData?.owner || ""}的代付]`;
            else if (msg.mediaType === "poke") content = `[${msg.mediaData?.pokeSender || ""}拍了拍${msg.mediaData?.pokeTarget || ""}]`;
            else if (isSentVideo(msg)) content = sentVideoMemoryText(msg);
            else if (msg.mediaType === "group_admin_notice" && msg.mediaData?.adminAction) {
                content = buildGroupAdminBracketText(
                    msg.mediaData.adminAction,
                    msg.mediaData.adminActorName || "",
                    msg.mediaData.adminTargetName || "",
                    msg.mediaData.adminMuteMinutes,
                );
            }
            // Represent rich media as text when content is empty
            else if (!content && msg.mediaType) {
                if (msg.mediaType === "sticker") content = `[表情包:${msg.mediaData?.label || "貼紙"}]`;
                else if (msg.mediaType === "audio") content = `[語音條:${msg.mediaData?.label || "語音訊息"}]`;
                else if (msg.mediaType === "image") content = formatPhotoDirectiveForPrompt(msg);
                else if (msg.mediaType === "red_packet") {
                    const cnt = msg.mediaData?.count;
                    content = cnt && cnt > 1
                        ? `[紅包:${msg.mediaData?.amount ?? 0}:${cnt}:${msg.mediaData?.label || "恭喜發財"}]`
                        : `[紅包:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "恭喜發財"}]`;
                }
                else if (msg.mediaType === "transfer") {
                    const sn = msg.mediaData?.senderName;
                    const rn = msg.mediaData?.recipientName;
                    content = sn && rn
                        ? `[轉賬:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "轉賬"}:${sn}:${rn}]`
                        : `[轉賬:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "轉賬"}]`;
                }
                else if (msg.mediaType === "contact_card") {
                    content = `[名片:${msg.mediaData?.contactCardName || msg.mediaData?.label || "聯絡人"}]`;
                }
                else if (msg.mediaType === "gift") {
                    const giftName = msg.mediaData?.giftName || msg.mediaData?.label || "禮物";
                    content = msg.mediaData?.recipientName
                        ? `[禮物:${giftName}:${msg.mediaData.recipientName}]`
                        : `[禮物:${giftName}]`;
                }
                else if (msg.mediaType === "payment_request") content = formatShoppingPaymentRequestHistory({
                    amount: msg.mediaData?.amount,
                    amountLabel: msg.mediaData?.paymentRequestAmountLabel,
                    items: msg.mediaData?.paymentRequestItems,
                    itemsText: msg.mediaData?.paymentRequestItemsText,
                });
                else if (msg.mediaType === "music_share") content = `[音樂分享:${msg.mediaData?.musicTitle || ""}]`;
                else if (msg.mediaType === "xiaohongshu_note_share") content = formatXiaohongshuShareForPrompt({
                    author: msg.mediaData?.xiaohongshuAuthor,
                    title: msg.mediaData?.xiaohongshuTitle,
                    body: msg.mediaData?.xiaohongshuBody,
                    description: msg.mediaData?.xiaohongshuDescription,
                });
                else if (msg.mediaType === "location") content = `[位置:${msg.mediaData?.label || ""}]`;
            }

            if (!content.trim()) continue;
            content = quoteHead(msg, (role, id) => role === "user" ? groupUserName : speakerName(id)) + withDeliveryNote(msg, unfenceReply(msg, content)) + (cut.has(msg.id) ? CUT_NOTE : "");

            entries.push({
                id: msg.id,
                sourceApp: "chat",
                sourceDetail: "group",
                groupSessionId: gs.id,
                groupName: gs.groupName || "群聊",
                ...(msg.role === "user" ? { byUser: true as const } : msg.senderCharacterId ? { authorId: msg.senderCharacterId } : {}),
                timestamp: msg.createdAt,
                content: `${msgLabel} ${sender}: ${content}`,
            });
        }
    }

    if (session) {
        const messages = loadChatMessages(session.id);
        const cut = cutReplyIds(messages);
        // 每則訊息最多產生一筆時間軸條目
        const visitDirectMessage = (msg: ChatMessage): void => {
            if (msg.isRetracted) return;
            if (isPromptHiddenChatMessage(msg)) return;
            if (options?.afterTimestamp && compareTime(msg.createdAt, options.afterTimestamp) <= 0 && !lateIds.has(msg.id)) return;
            const isReading = isReadingDiscussMessage(msg);
            if (options?.directSources && !options.directSources[isReading ? "reading" : "chat"]) return;
            const reading = isReading ? { reading: true as const } : {};

            // 陪讀時說的話寫明在聊哪本書，不跟平常的私聊混在一起
            const msgLabel = formatPromptEventLabel(isReading ? `共讀《${getReadingBookTitle(msg)}》` : "私聊", msg.createdAt, timeAware, timestampOptions);
            const role = speakerRole(msg);

            if (msg.role === "system") {
                // UI-only notification — skip from prompt
                if (msg.mediaType === "music_notify") return;
                if (msg.mediaType === "tool_notice") return;
                if (msg.mediaType === "memory_write_request") return;
                if (isSystemInstructionMessage(msg)) {
                    const instructionContent = getSystemInstructionPromptContent(msg.content || "");
                    entries.push({
                        id: msg.id,
                        sourceApp: "chat",
                        ...reading,
                        // 內部備註/頭像等事件明確進入私聊短期記憶；普通手動系統指令
                        // 仍保留 system 分類，避免改變已有記憶行為。
                        sourceDetail: msg.mediaData?.shortTermMemoryEvent ? "direct" : "system",
                        ...(msg.mediaData?.letterEvent ? { herWords: herLetterWords(msg) } : {}),
                        timestamp: msg.createdAt,
                        content: `${msgLabel} ${msg.mediaData?.shortTermMemoryEvent ? "[私聊事件]" : "[系統指令]"} ${instructionContent}`,
                        ...(msg.mediaData?.shortTermMemoryEvent ? { privateEvent: { head: `${msgLabel} [私聊事件]`, text: instructionContent } } : {}),
                    });
                    return;
                }
                // Music not found — reformat for prompt
                if (msg.mediaType === "music_not_found") {
                    const mTitle = msg.mediaData?.musicTitle || "未知歌曲";
                    entries.push({
                        id: msg.id,
                        sourceApp: "chat",
                        sourceDetail: "system",
                        ...reading,
                        timestamp: msg.createdAt,
                        content: `${msgLabel} ${mTitle}未被檢索到，播放失敗`,
                    });
                    return;
                }
                entries.push({
                    id: msg.id,
                    sourceApp: "chat",
                    sourceDetail: "system",
                    ...reading,
                    timestamp: msg.createdAt,
                    content: `${msgLabel} ${msg.content || ""}`,
                });
                return;
            }

            const sender = role === "user" ? directUserName : role === "tool" ? "工具" : charName;
            let content = directMessageBody(msg);

            if (!content.trim()) return;
            content = quoteHead(msg, quoted => quoted === "user" ? directUserName : quoted === "assistant" ? charName : "") + withDeliveryNote(msg, unfenceReply(msg, content)) + (cut.has(msg.id) ? CUT_NOTE : "");

            entries.push({
                id: msg.id,
                sourceApp: "chat",
                sourceDetail: "direct",
                // 現實橋、自訂 App 可以指定「角色記成誰說的」：跟聊天送出去的同一個說法
                authorType: role === "user" ? "user" : role === "assistant" ? "character" : undefined,
                ...(role === "user" ? { byUser: true as const } : {}),
                ...reading,
                ...(msg.mediaType === "tool_result" ? { toolShort: `${msgLabel} ${sender}: ${briefToolResult(content, msg.nativeToolResult?.name)}` } : {}),
                timestamp: msg.createdAt,
                content: role === "system" ? `${msgLabel} ${content}` : `${msgLabel} ${sender}: ${content}`,
            });
        };
        const directTail = options?.directChatTail;
        const budgetStop = directTail === undefined ? options?.directChatBudget : undefined;
        if ((directTail !== undefined || budgetStop) && isChronologicalIsoList(messages)) {
            // 呼叫端只會用到私聊條目的最後幾筆時（見 directChatTail 的說明），或更早的私聊一定會被預算截掉時（見 DirectChatBudgetStop）：
            // 訊息時間已照先後排好，從最新往回取到夠數就停，不再把整段歷史逐則格式化（結果與全部跑完再截斷相同）。
            const needsLastUser = options?.directChatNeedsLastUser === true;
            const start = entries.length;
            let nonSystem = 0;
            let foundUser = false;
            let countedTokens = 0;
            // 整理過的那段裡，補進來得晚、還沒整理的幾則（見 late-messages）：走到整理水位之後只挑這幾則
            const unread = budgetStop && budgetStop.countAfter !== null ? lateMessageIds(characterId) : new Set<string>();
            let onlyUnread = false;
            for (let i = messages.length - 1; i >= 0; i -= 1) {
                if (onlyUnread && !unread.has(messages[i].id)) continue;
                const total = entries.length - start;
                if (directTail !== undefined) {
                    if (total >= directTail && nonSystem >= directTail && (!needsLastUser || foundUser)) break;
                } else if (budgetStop && total > 0 && nonSystem >= budgetStop.minEntries) {
                    // 下一則（以及更早的全部）時間都嚴格早於已產生的每一筆，再加上其中一項：
                    // 都已整理過（一定被略過），或預算一定截得到而且不晚於最新一則目前對話
                    const next = messages[i].createdAt;
                    const oldestKept = entries[entries.length - 1].timestamp;
                    if (next < oldestKept) {
                        if (budgetStop.countAfter !== null && compareTime(next, budgetStop.countAfter) <= 0) {
                            if (unread.size === 0) break;
                            onlyUnread = true;
                            if (!unread.has(messages[i].id)) continue;
                        }
                        if (countedTokens > budgetStop.tokens && (budgetStop.notAfter === undefined || next <= budgetStop.notAfter)) break;
                    }
                }
                visitDirectMessage(messages[i]);
                if (entries.length - start > total) {
                    const added = entries[entries.length - 1];
                    if (added.sourceDetail !== "system") nonSystem += 1;
                    if (added.sourceDetail === "direct" && added.authorType === "user") foundUser = true;
                    // 預算那一項只在下一則晚於整理水位時才看，這時已產生的都更晚、不會被略過，可以全部算進去
                    if (budgetStop && added.sourceDetail === "direct") countedTokens += estimateTokens(added.content) + 4;
                }
            }
            entries.push(...entries.splice(start).reverse());
        } else {
            for (const msg of messages) visitDirectMessage(msg);
        }
    }

    // ── Moments posts & comments (grouped by post) ──
    // Each post + its comments become ONE timeline entry.
    const posts = loadMomentPosts();
    for (const post of posts) {
        if (!canCharacterSeeMomentPost(post, characterId)) continue;
        const isCharPost = post.authorId === characterId;
        const isUserPost = post.authorType === "user";
        const seen = momentSeenByAll(post, options?.momentViewers?.length ? options.momentViewers : [characterId]);
        const { comments, likes } = seen;
        const filteredComments = options?.afterTimestamp
            ? comments.filter(c => c.createdAt > options.afterTimestamp!)
            : comments;
        const filteredLikes = options?.afterTimestamp
            ? likes.filter(like => like.createdAt > options.afterTimestamp!)
            : likes;
        const didCharacterLike = filteredLikes.some(like => like.authorType === "character" && like.authorId === characterId);
        const didCharacterComment = filteredComments.some(comment => comment.authorType === "character" && comment.authorId === characterId);
        const wasCharacterRepliedTo = filteredComments.some(comment => comment.replyToAuthorType === "character" && comment.replyToAuthorId === characterId);
        if (!isCharPost && !isUserPost && !didCharacterLike && !didCharacterComment && !wasCharacterRepliedTo) continue;

        const postAuthor = post.authorType === "character"
            ? chars.find(ch => ch.id === post.authorId)
            : undefined;
        const authorName = isUserPost ? userName : (post.authorId === characterId ? charName : (postAuthor?.name ?? "某人"));
        const postAuthorType = isUserPost ? "user" as const : "character" as const;

        // Skip entire post if both post and all comments are before afterTimestamp
        if (options?.afterTimestamp && post.createdAt <= options.afterTimestamp && filteredComments.length === 0 && filteredLikes.length === 0) continue;
        const eventTimestamps = [post.createdAt, ...filteredComments.map(c => c.createdAt), ...filteredLikes.map(like => like.createdAt)]
            .filter(Boolean)
            .sort();
        const eventTimestamp = eventTimestamps[eventTimestamps.length - 1] || post.createdAt;

        // Build post line
        const postLabel = formatPromptEventLabel("朋友圈", post.createdAt, timeAware, timestampOptions);
        const locationPart = post.location ? ` 📍${post.location}` : "";
        const photoMode = post.photoUseReferenceImage === true ? "使用參考圖" : "不使用參考圖";
        const photoPart = post.photoDescription ? `，[照片:${photoMode}:${post.photoDescription}]` : "";
        const lines: string[] = [
            `${postLabel} ${authorName}發了一條動態："${post.content}"${photoPart}${locationPart}`,
        ];
        const short: MomentShort = {
            head: { before: `${postLabel} ${authorName}發了一條動態："`, text: post.content, after: `"${photoNote(post.photoDescription)}${locationPart}` },
            lines: [],
        };
        const structuredComments: NativeMomentComment[] = [];

        const resolveLikeName = (like: typeof filteredLikes[number]): string => {
            if (like.authorType === "user") return userName;
            if (like.authorId === characterId) return charName;
            if (like.authorType === "npc") return like.authorName || "未知";
            return chars.find(ch => ch.id === like.authorId)?.name ?? "未知";
        };

        const likeNames = filteredLikes.map(resolveLikeName).filter(Boolean);
        if (likeNames.length > 0) {
            lines.push(`♡ 按讚：${likeNames.join("，")}`);
            short.lines.push({ before: "", text: lines[lines.length - 1], after: "", keep: false });
        }

        // Resolve comment author name
        const resolveCommentName = (c: typeof filteredComments[number]): string => {
            if (c.authorType === "user") return userName;
            if (c.authorId === characterId) return charName;
            if (c.authorType === "npc") return c.authorName!;
            return chars.find(ch => ch.id === c.authorId)?.name ?? "未知";
        };
        // Resolve reply target name
        const resolveReplyTarget = (c: typeof filteredComments[number]): string | undefined => {
            if (!c.replyToAuthorId) return undefined;
            // 她和角色都用現在的名字（跟畫面一樣），存的名字只給路人用
            if (c.replyToAuthorType === "user") return userName;
            if (c.replyToAuthorType !== "npc") {
                const current = chars.find(ch => ch.id === c.replyToAuthorId)?.name;
                if (current) return current;
            }
            if (c.replyToAuthorName) return c.replyToAuthorName;
            if (c.replyToAuthorId === characterId) return charName;
            if (c.replyToAuthorType === "npc") {
                // Look up NPC name from the comment being replied to
                const targetComment = filteredComments.find(fc => fc.id === c.replyToCommentId);
                return targetComment?.authorName ?? c.replyToAuthorId;
            }
            return chars.find(ch => ch.id === c.replyToAuthorId)?.name ?? "未知";
        };

        // Build two-level threaded comment lines
        // 要留的：她說的、回她的、角色在她貼文底下說的、他自己說的
        const matters = (c: typeof filteredComments[number]) => c.authorType === "user" || c.replyToAuthorType === "user" || c.authorId === characterId
            || (isUserPost && c.authorType === "character" && !c.replyToAuthorId);
        const threads = buildTwoLevelMomentThreads(filteredComments);
        for (const thread of threads) {
            const rootName = resolveCommentName(thread.root);
            const rootTs = timeAware ? formatPromptTimestamp(thread.root.createdAt, timestampOptions) : "";
            const rootHead = `💬 ${rootTs ? `${rootTs} ` : ""}${rootName}評論："`;
            lines.push(`${rootHead}${thread.root.content}"`);
            // 底下有要留的，起頭那則也留，不然看不出在回什麼
            short.lines.push({ before: rootHead, text: thread.root.content, after: "\"", keep: matters(thread.root) || thread.replies.some(matters) });
            for (const reply of thread.replies) {
                const replyName = resolveCommentName(reply);
                const replyTarget = resolveReplyTarget(reply);
                const replyTs = timeAware ? formatPromptTimestamp(reply.createdAt, timestampOptions) : "";
                const replyHead = `  ↳ ${replyTs ? `${replyTs} ` : ""}${replyName}→${replyTarget || rootName}："`;
                lines.push(`${replyHead}${reply.content}"`);
                short.lines.push({ before: replyHead, text: reply.content, after: "\"", keep: matters(reply) });
            }
        }

        // Build structured comments for momentsMeta
        for (const comment of filteredComments) {
            const cName = resolveCommentName(comment);
            const replyToAuthorName = resolveReplyTarget(comment);
            structuredComments.push({
                id: comment.id,
                author: cName,
                content: comment.content,
                createdAt: comment.createdAt,
                time: formatPromptTimestamp(comment.createdAt, timestampOptions),
                replyToCommentId: comment.replyToCommentId,
                replyToAuthorName,
            });
        }

        entries.push({
            id: post.id,
            sourceApp: "moments",
            authorType: postAuthorType,
            postAuthorType,
            timestamp: eventTimestamp,
            content: lines.join("\n"),
            momentShort: short,
            momentsMeta: {
                author: authorName,
                content: post.content,
                location: post.location,
                photoUrl: post.photoUrl,
                photoDescription: post.photoDescription,
                comments: structuredComments,
            },
        });
    }

    // ── Story projections ──
    const storyEntries = loadStoryProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
        userName,
        charName,
        lateIds,
    });
    for (const storyEntry of storyEntries) {
        entries.push({
            id: storyEntry.id,
            sourceApp: "story",
            sourceDetail: "story",
            timestamp: storyEntry.timestamp,
            content: formatStoredPromptEventContent(storyEntry.content, {
                label: "劇情",
                timestamp: storyEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Offline chat projections ──
    const offlineEntries = loadChatOfflineProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
        excludeSessionId: options?.excludeOfflineSessionId,
    });
    for (const offlineEntry of offlineEntries) {
        const formatOffline = (text: string) => formatStoredPromptEventContent(text, {
            label: "事件",
            timestamp: offlineEntry.timestamp,
            timeAware,
            timestampOptions,
        });
        entries.push({
            id: offlineEntry.id,
            sourceApp: "chat",
            sourceDetail: "chat_offline",
            sessionId: offlineEntry.sessionId,
            groupSessionId: offlineEntry.groupSessionId,
            timestamp: offlineEntry.timestamp,
            content: formatOffline(offlineEntry.content),
            ...(offlineEntry.ownFacts ? { sharedContent: formatOffline(offlineEntry.sharedContent ?? ""), ownFacts: offlineEntry.ownFacts } : {}),
        });
    }

    // ── Black market theater projections ──
    const theaterEntries = loadBlackMarketTheaterProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const theaterEntry of theaterEntries) {
        entries.push({
            id: theaterEntry.id,
            sourceApp: "story",
            sourceDetail: "black_market_theater",
            timestamp: theaterEntry.timestamp,
            content: formatStoredPromptEventContent(theaterEntry.content, {
                label: "小劇場",
                timestamp: theaterEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── VN projections ──
    const vnEntries = loadVnProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const vnEntry of vnEntries) {
        entries.push({
            id: vnEntry.id,
            sourceApp: "vn",
            timestamp: vnEntry.timestamp,
            content: formatStoredPromptEventContent(vnEntry.content, {
                label: "漫卷",
                timestamp: vnEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Map adventure projections ──
    const mapEntries = loadMapProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const mapEntry of mapEntries) {
        entries.push({
            id: mapEntry.id,
            sourceApp: "map",
            timestamp: mapEntry.timestamp,
            content: formatStoredPromptEventContent(renderUserNameMacro(mapEntry.content, userName), {
                label: "跑團遊戲",
                timestamp: mapEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // Multi-character adventure worlds are shared context, but still part of the
    // same recent timeline and should not ride a separate shared-memory channel.
    const sharedMapEntries = loadMapSharedProjectionEntries([characterId], {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const mapEntry of sharedMapEntries) {
        entries.push({
            id: mapEntry.id,
            sourceApp: "map",
            timestamp: mapEntry.timestamp,
            content: formatStoredPromptEventContent(renderUserNameMacro(mapEntry.content, userName), {
                label: "跑團遊戲",
                timestamp: mapEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Game hall projections ──
    const gameEntries = loadGameProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const gameEntry of gameEntries) {
        entries.push({
            id: gameEntry.id,
            sourceApp: "game",
            sourceDetail: "game",
            authorType: "character",
            timestamp: gameEntry.timestamp,
            content: `${formatPromptEventLabel("小遊戲", gameEntry.timestamp, timeAware, timestampOptions)} ${gameEntry.summary}`,
        });
    }

    // ── Diary entries ──
    const diaryEntries = loadDiaryEntries().filter(entry =>
        entry.characterId === characterId
        && (!options?.afterTimestamp || entry.createdAt > options.afterTimestamp)
    );
    for (const diaryEntry of diaryEntries) {
        entries.push({
            id: diaryEntry.id,
            sourceApp: "diary",
            sourceDetail: "diary_entry",
            authorType: "character",
            herWords: [],
            timestamp: diaryEntry.createdAt,
            content: formatDiaryEntryForTimeline(diaryEntry, timeAware, timestampOptions),
        });
    }

    // ── Note wall projections ──
    const noteWallEntries = loadNoteWallProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const noteWallEntry of noteWallEntries) {
        entries.push({
            id: noteWallEntry.id,
            sourceApp: "diary",
            sourceDetail: "notewall",
            authorType: "character",
            herWords: [],
            timestamp: noteWallEntry.timestamp,
            content: formatStoredPromptEventContent(noteWallEntry.content, {
                label: "便籤牆",
                timestamp: noteWallEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Xiaohongshu projections ──
    const xiaohongshuEntries = loadXiaohongshuProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const xiaohongshuEntry of xiaohongshuEntries) {
        entries.push({
            id: xiaohongshuEntry.id,
            sourceApp: "xiaohongshu",
            sourceDetail: "xiaohongshu",
            authorType: "character",
            herWords: herXiaohongshuWords(xiaohongshuEntry.content),
            timestamp: xiaohongshuEntry.timestamp,
            content: formatStoredPromptEventContent(xiaohongshuEntry.content, {
                label: "小紅書",
                timestamp: xiaohongshuEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Check phone projections ──
    const checkPhoneEntries = loadCheckPhoneProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const checkPhoneEntry of checkPhoneEntries) {
        const rendered = renderCharacterMacro(renderUserNameMacro(checkPhoneEntry.content, userName), charName);
        entries.push({
            id: checkPhoneEntry.id,
            sourceApp: "checkphone",
            sourceDetail: "checkphone",
            authorType: "user",
            timestamp: checkPhoneEntry.timestamp,
            content: formatStoredPromptEventContent(rendered, {
                label: "查手機",
                timestamp: checkPhoneEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Interview magazine projections ──
    const interviewEntries = loadInterviewMagazineProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const interviewEntry of interviewEntries) {
        entries.push({
            id: interviewEntry.id,
            sourceApp: "interview_magazine",
            sourceDetail: interviewEntry.shared ? "interview_shared_issue" : "interview_issue",
            authorType: "character",
            timestamp: interviewEntry.timestamp,
            content: formatStoredPromptEventContent(interviewText(interviewEntry, userName), {
                label: "訪談",
                timestamp: interviewEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Co-create projections ──
    const cocreateEntries = loadCoCreateProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const cocreateEntry of cocreateEntries) {
        entries.push({
            id: cocreateEntry.id,
            sourceApp: "cocreate",
            sourceDetail: "cocreate_project",
            authorType: "character",
            sessionId: cocreateEntry.sessionId,
            timestamp: cocreateEntry.timestamp,
            content: formatStoredPromptEventContent(cocreateEntry.content, {
                label: "共創",
                timestamp: cocreateEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Custom app timeline events ──
    const customAppEntries = loadCustomAppTimelineEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
        lateIds,
    });
    for (const customEntry of customAppEntries) {
        const label = customEntry.appLabel || customEntry.appName || "APP";
        entries.push({
            id: customEntry.id,
            sourceApp: "custom_app",
            sourceDetail: "custom_app_event",
            authorType: "user",
            timestamp: customEntry.createdAt,
            customAppId: customEntry.appId,
            customAppName: customEntry.appName,
            customAppLabel: label,
            // 自己沒寫來源和時間的補上：不然「明天」不知道是哪天的明天
            content: customEntry.summary.startsWith(`[${label}`)
                ? formatStoredPromptEventContent(customEntry.summary, { label, timestamp: customEntry.createdAt, timeAware, timestampOptions })
                : `${formatPromptEventLabel(label, customEntry.createdAt, timeAware, timestampOptions)} ${customEntry.summary}`,
        });
    }

    // ── 一起聽：算私聊裡發生的事（受「聊天」來源開關管；「音樂」播放紀錄預設關，不跟它走），短期上下文與長期總結都帶 ──
    for (const r of loadListenTogetherRecords(characterId, options?.afterTimestamp)) {
        entries.push({
            id: `listen_together_${r.at}_${r.title}`,
            sourceApp: "chat",
            sourceDetail: "direct",
            authorType: "user",
            sessionId: session?.id,
            timestamp: new Date(r.at).toISOString(),
            content: `${formatPromptEventLabel("一起聽", r.at, timeAware, timestampOptions)} ${userName}和${charName}一起聽了《${r.title}》${r.artist ? `－${r.artist}` : ""}`,
        });
    }

    // ── Cross-app timeline（脆／音樂／棲所）：每來源 ≤5 筆、近 3 天，讀 kv／記憶體快取 ──
    if (options?.crossAppSources) {
        const crossItems = loadCrossAppItems(characterId, {
            userName,
            enabled: options.crossAppSources,
            afterTimestamp: options.afterTimestamp,
        });
        for (const item of crossItems) {
            entries.push({
                id: item.id,
                sourceApp: item.source,
                ...(item.source === "threads" && item.id.startsWith("threads_reply_") ? { authorType: "character" as const, herWords: [] } : { authorType: "user" as const }),
                timestamp: item.timestamp,
                content: `${formatPromptEventLabel(item.label, item.timestamp, timeAware, timestampOptions)} ${item.summary}`,
            });
        }
    }

    // Sort by timestamp ascending（照實際時刻，整理的先後和進度才對得上）
    entries.sort((a, b) => compareTime(a.timestamp, b.timestamp));
    return entries;
}

// Fixed order — lower = further from LLM output (appears higher in prompt)
const FEATURE_ORDER: Record<string, number> = { map: 0, game: 0.5, moments: 1, xiaohongshu: 1.5, checkphone: 1.7, story: 2, vn: 2, theater: 2.2, interview: 2.35, cocreate: 2.4, diary_entry: 2.45, notewall: 2.5, custom_app: 2.6, cross_app: 2.7, group_chat: 3, chat: 4 };
// Map appId → XML tag name for the "current feature" wrapper
const FEATURE_TAG: Record<string, string> = {
    chat: "recent_chat",
    group_chat: "recent_group_chat",
    moments: "recent_moments",
    story: "recent_events",
    vn: "recent_events",
    adventure: "recent_game",
    game: "recent_game",
    diary: "recent_notewall",
    xiaohongshu: "recent_xiaohongshu",
    checkphone: "recent_checkphone",
    interview_magazine: "recent_interview",
    cocreate: "recent_cocreate",
};

function getFeatureTag(appId: string): string {
    return appId === "custom_app" || appId.startsWith("custom_app:") ? "recent_custom_app" : FEATURE_TAG[appId] ?? FEATURE_TAG.chat;
}

function isChatOfflineEntry(entry: NativeTimelineEntry): boolean {
    return entry.sourceDetail === "chat_offline";
}

/**
 * 私聊素材：私聊訊息與私聊裡的事件（direct）、私聊系統備註（system）、私聊的線下（沒有群聊 id 的 chat_offline）。
 * 群聊的角色不能看到每位成員和使用者的私聊；長期記憶是角色自己的，不在這裡擋。
 */
export function isPrivateChatEntry(entry: Pick<NativeTimelineEntry, "sourceApp" | "sourceDetail" | "groupSessionId">): boolean {
    if (entry.sourceApp !== "chat") return false;
    if (entry.sourceDetail === "group") return false;
    if (entry.sourceDetail === "chat_offline") return !entry.groupSessionId;
    return true;
}

/** 使用者最後一次在私聊裡傳訊息給這位角色的時間（毫秒）：只算使用者自己傳的私聊訊息
 *  （角色主動傳的、系統備註、私聊事件、線下都不算），不帶內容；沒有回 null。 */
export function lastPrivateChatAt(timeline: Array<Pick<NativeTimelineEntry, "sourceApp" | "sourceDetail" | "authorType" | "timestamp">>): number | null {
    let latest: number | null = null;
    for (const entry of timeline) {
        if (entry.sourceApp !== "chat" || entry.sourceDetail !== "direct" || entry.authorType !== "user") continue;
        const at = Date.parse(entry.timestamp);
        if (Number.isFinite(at) && (latest === null || at > latest)) latest = at;
    }
    return latest;
}

/**
 * 這位角色和使用者兩個人的 App 紀錄（故事、小劇場、視覺小說、查手機、共創、日記、便利貼牆、自訂 App）：
 * 跟私聊一樣只給他自己，群聊的共用上下文不帶。
 */
export function isMemberOnlyAppEntry(entry: Pick<NativeTimelineEntry, "sourceApp" | "sourceDetail">): boolean {
    if (entry.sourceApp === "diary") return entry.sourceDetail === "diary_entry" || entry.sourceDetail === "notewall";
    return entry.sourceApp === "story" || entry.sourceApp === "vn" || entry.sourceApp === "checkphone"
        || entry.sourceApp === "cocreate" || entry.sourceApp === "custom_app";
}

/** 群聊每位成員自己的私聊最多帶幾筆。 */
export const MEMBER_PRIVATE_ENTRY_LIMIT = 12;
/** 每筆私聊素材最多帶幾個字（超過的截斷）。 */
export const MEMBER_PRIVATE_ENTRY_CHARS = 240;
/** 每位成員私聊素材的 token 上限；實際上限還會依短期記憶預算按人數再壓低。 */
export const MEMBER_PRIVATE_TOKEN_CAP = 800;

/** 每件「只有部分人知道」的事大約留幾個字（停在句尾） */
const MEMBER_FACT_CHARS = 400;

export type MemberPrivateContext = { lastAt: number | null; entries: string[]; /** 這份群聊紀錄裡有他不在場時說的話 */ missed?: boolean; /** 群聊線下只有部分成員知道、而他知道的事 */ facts?: string[] };

/** 他知道、別的成員不一定知道的線下事：從最新往回取到 token 上限，最新一件一定留；回傳舊到新 */
function pickMemberFacts(timeline: NativeTimelineEntry[], tokenCap: number, dateOf: (entry: NativeTimelineEntry) => string): string[] {
    const facts = timeline.flatMap(entry => (entry.ownFacts ?? []).map(fact => `${dateOf(entry)} ${clipAtSentence(fact, MEMBER_FACT_CHARS)}`));
    const picked: string[] = [];
    let tokens = 0;
    for (const fact of facts.reverse()) {
        tokens += estimateTokens(fact) + 4;
        if (picked.length && tokens > tokenCap) break;
        picked.push(fact);
    }
    return picked.reverse();
}

/** 每位成員私聊素材的 token 上限：預設上限，和「短期預算的一半平分給每位成員」取小的（預算 0＝不限）。 */
export function memberPrivateTokenCap(budget: number, memberCount: number): number {
    if (!(budget > 0)) return MEMBER_PRIVATE_TOKEN_CAP;
    return Math.max(0, Math.min(MEMBER_PRIVATE_TOKEN_CAP, Math.floor(budget / 2 / Math.max(1, memberCount))));
}

/**
 * 這位成員自己的最近私聊與兩人 App 紀錄（私聊訊息、私聊事件、私聊線下、故事等；系統備註不帶）：
 * 每筆截到一定字數，從最新往回取到筆數或 token 上限為止，回傳舊到新。
 */
export function pickMemberPrivateEntries(
    timeline: Array<Pick<NativeTimelineEntry, "sourceApp" | "sourceDetail" | "groupSessionId" | "timestamp" | "content">>,
    limit: number = MEMBER_PRIVATE_ENTRY_LIMIT,
    tokenCap: number = MEMBER_PRIVATE_TOKEN_CAP,
    /** 不是每位成員都知道的（單人的小遊戲、專訪、只有他待過的群）也放這裡 */
    alsoOwn: (entry: Pick<NativeTimelineEntry, "sourceApp" | "sourceDetail" | "groupSessionId" | "timestamp" | "content">) => boolean = () => false,
): string[] {
    const candidates = timeline
        .filter(entry => ((isPrivateChatEntry(entry) && entry.sourceDetail !== "system") || isMemberOnlyAppEntry(entry) || alsoOwn(entry)) && entry.content.trim())
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const picked: string[] = [];
    let tokens = 0;
    for (let i = candidates.length - 1; i >= 0 && picked.length < limit; i--) {
        const text = clipTimelineText(candidates[i].content, MEMBER_PRIVATE_ENTRY_CHARS);
        const cost = estimateTokens(text) + 4;
        if (tokens + cost > tokenCap) break;
        tokens += cost;
        picked.push(text);
    }
    return picked.reverse();
}

/** 群聊組上下文用：拿掉私聊素材與兩人 App 紀錄，其他 App 的照舊。 */
export function excludePrivateChatEntries<T extends Pick<NativeTimelineEntry, "sourceApp" | "sourceDetail" | "groupSessionId">>(timeline: T[]): T[] {
    return timeline.filter(entry => !isPrivateChatEntry(entry) && !isMemberOnlyAppEntry(entry));
}

/**
 * 群聊共用上下文裡可以留的別的群：這個群的每位成員都在那個群裡（那個群的內容在場的人都看過）。
 * 有人沒在的群一律不帶，避免把別的群的對話洩給沒參加的成員。
 */
export function sharedGroupSessionIds(
    memberIds: string[],
    currentGroupSessionId: string | undefined,
    sessions: Array<{ id: string; isGroup?: boolean; participantIds?: string[] }>,
): Set<string> {
    const ids = new Set<string>();
    if (currentGroupSessionId) ids.add(currentGroupSessionId);
    const members = [...new Set(memberIds)];
    if (members.length === 0) return ids;
    for (const session of sessions) {
        if (!session.isGroup || session.id === currentGroupSessionId) continue;
        const participants = new Set(session.participantIds ?? []);
        if (members.every(id => participants.has(id))) ids.add(session.id);
    }
    return ids;
}

function formatCoReadingTimestamp(isoStr: string, timeAware: boolean, timestampOptions?: PromptTimestampOptions): string {
    if (!timeAware) return "";
    const ts = formatPromptTimestamp(isoStr, timestampOptions);
    return ts ? ts.replace("(", "（").replace(")", "）") : "";
}

/** 訪談那句：第一個名字是現在的她，摘要裡的照訪談當時的字。以前存的把摘要裡同樣的字全換成了巨集，換回原本的 */
function interviewText(entry: { content: string; userName?: string }, userName: string): string {
    let first = true;
    return entry.content.replace(/\{\{\s*user\s*\}\}/gi, () => {
        const name = first ? userSpeaker(userName, entry.userName, "訪談") : entry.userName?.trim() || userName;
        first = false;
        return name;
    });
}

export function getReadingBookTitle(msg: ChatMessage, fallback = "當前書籍"): string {
    return msg.mediaData?.readingBookTitle?.trim() || fallback;
}

function buildCoReadingBoundaryEntries(
    history: ChatMessage[],
    params: { characterName: string; userName: string; timeAware: boolean; timestampOptions?: PromptTimestampOptions },
): NativeTimelineEntry[] {
    const entries: NativeTimelineEntry[] = [];
    let lastMode: "chat" | "reading" | null = null;
    let activeBookTitle = "";

    for (const msg of history) {
        if (msg.isRetracted) continue;
        if (isPromptHiddenChatMessage(msg)) continue;
        const mode = isReadingDiscussMessage(msg) ? "reading" : "chat";
        const bookTitle = mode === "reading" ? getReadingBookTitle(msg, activeBookTitle || "當前書籍") : activeBookTitle || "當前書籍";

        if (mode !== lastMode) {
            if (mode === "reading") {
                activeBookTitle = bookTitle;
                entries.push({
                    id: `coreading_start_${msg.id}`,
                    sourceApp: "chat",
                    sourceDetail: "direct",
                    sessionId: msg.sessionId,
                    timestamp: msg.createdAt,
                    content: `[共讀${formatCoReadingTimestamp(msg.createdAt, params.timeAware, params.timestampOptions)}]${params.userName}和${params.characterName}開始了共讀《${activeBookTitle}》`,
                });
            } else if (lastMode === "reading") {
                entries.push({
                    id: `coreading_end_${msg.id}`,
                    sourceApp: "chat",
                    sourceDetail: "direct",
                    sessionId: msg.sessionId,
                    timestamp: msg.createdAt,
                    content: `[共讀${formatCoReadingTimestamp(msg.createdAt, params.timeAware, params.timestampOptions)}]${params.userName}和${params.characterName}結束了共讀《${activeBookTitle || "當前書籍"}》`,
                });
            }
            lastMode = mode;
        }

        // 沒離開陪讀就換了一本：也要看得出從哪一句起是另一本
        else if (mode === "reading" && activeBookTitle && bookTitle !== activeBookTitle) entries.push({
            id: `coreading_switch_${msg.id}`,
            sourceApp: "chat",
            sourceDetail: "direct",
            sessionId: msg.sessionId,
            timestamp: msg.createdAt,
            content: `[共讀${formatCoReadingTimestamp(msg.createdAt, params.timeAware, params.timestampOptions)}]${params.userName}和${params.characterName}放下《${activeBookTitle}》，換成共讀《${bookTitle}》`,
        });

        if (mode === "reading") activeBookTitle = bookTitle;
    }

    return entries;
}

/** 從最舊開始截時最多截到哪：最新一則對話（通常是對方剛傳的）一定留下，就算它一則就超過預算。 */
function newestHistoryFloor(pool: Array<{ kind: string }>, live: number[]): number {
    for (let p = live.length - 1; p >= 0; p--) if (pool[live[p]].kind === "history") return p;
    return live.length;
}

/** Keep newest entries that fit within a token budget. */
function truncateTimelineByTokenBudget(
    entries: NativeTimelineEntry[],
    budget: number,
): NativeTimelineEntry[] {
    if (budget <= 0) return entries;
    let total = 0;
    for (let i = entries.length - 1; i >= 0; i--) {
        total += estimateTokens(entries[i].content) + 4;
        if (total > budget) return entries.slice(i + 1);
    }
    return entries;
}

/**
 * Drop timeline entries whose source app the user has switched off in
 * 記憶來源 settings. Applies to every consumer of the timeline — the
 * short-term context assembler as well as long-term summarization.
 */
export function filterTimelineByAllowedSources(
    entries: NativeTimelineEntry[],
    allowed?: MemoryConfig["shortTermAllowedSources"],
): NativeTimelineEntry[] {
    const rules = allowed ?? loadMemoryConfig().shortTermAllowedSources ?? {};
    return entries.filter(entry => {
        // 群聊的線下也算群聊
        const inGroup = entry.sourceApp === "chat" && (entry.sourceDetail === "group" || (entry.sourceDetail === "chat_offline" && entry.groupSessionId));
        return isShortTermSourceAllowed(rules, inGroup ? "group_chat" : entry.reading ? "reading" : entry.sourceApp);
    });
}

/**
 * Unified interface for all modules to get short-term memory context.
 *
 * Returns `RecentBlock[]` + `truncatedHistory`.
 * All short-term content (timeline entries + history messages) is merged into one
 * timestamped pool and truncated from the oldest until total tokens ≤ shortTermTokenBudget.
 *
 * For history-style appIds, the current feature's block has empty content because
 * the actual content is the history turns (wrapped by the assembler).
 */
/** 私聊短期帶最近幾筆共讀紀錄 */
const SHORT_TERM_READING_LIMIT = 3;

/**
 * 共讀紀錄（她選他陪讀時看了哪本書）。不放進 loadNativeTimeline：那裡的筆數會推動自動整理、也給群聊用；
 * 只有私聊短期和長期整理各自來拿，都照「聊天」來源的開關。
 */
export function loadReadingTogetherEntries(characterId: string, options: {
    limit: number; afterTimestamp?: string; untilTimestamp?: string; userName?: string; timeAware?: boolean; promptTimestampOptions?: PromptTimestampOptions; withRule?: boolean;
}): NativeTimelineEntry[] {
    const names = {
        user: options.userName ?? resolveUserIdentity(characterId, "chat")?.name ?? "使用者",
        character: loadCharacters().find(c => c.id === characterId)?.name ?? "角色",
    };
    return loadReadingTogether(characterId, options.afterTimestamp, options.untilTimestamp).slice(-options.limit).map((record, i, list) => ({
        id: `${READING_ENTRY_PREFIX}${record.id}`,
        sourceApp: "chat",
        sourceDetail: "system",
        reading: true,
        timestamp: record.at,
        content: `${formatPromptEventLabel("共讀紀錄", record.at, resolvePromptTimeAware(options.timeAware), options.promptTimestampOptions)} ${readingTogetherText(record, names)}${options.withRule && i === list.length - 1 ? `\n${readingTogetherRule(names)}` : ""}`,
    }));
}

/** 世界書觸發用：時間線裡最近 `count` 筆「其他 App」事件（目前對話本身由歷史訊息負責）。 */
export function buildWbCrossAppContext(timeline: NativeTimelineEntry[], appId: string, count = 2): string {
    // 私聊：略過私聊本身（歷史訊息已涵蓋）；群聊：略過群聊本身
    const isOwnConversation = (e: NativeTimelineEntry) =>
        e.sourceApp === "chat"
        && ((appId === "chat" && e.sourceDetail !== "group")
            || (appId === "group_chat" && e.sourceDetail === "group"));
    return timeline
        .filter(e => !isOwnConversation(e))
        .slice(-count)
        .map(e => e.content)
        .join("\n");
}

/**
 * 幾個角色都整理到的時間點（取最早的）。群聊時同一則訊息要每個成員都整理過才能不送；
 * 有任何一個成員還沒整理過就回傳 null（全部照送）。
 */
export function summarizedMark(characterIds: string[]): string | null {
    let mark: string | null = null;
    for (const id of new Set(characterIds)) {
        const own = getLastSummarizedTimestamp(id);
        if (!own) return null;
        if (mark === null || compareTime(own, mark) < 0) mark = own;
    }
    return mark;
}

/**
 * 依時間排好的短期素材中，哪些不用再送（已整理進長期記憶）。
 * 只跳過「總結真的讀得到」的素材（isSummarizable）：來源被關掉、跨 App 動態、不在時間線裡的對話都照送。
 * 保留最近 DEFAULT_SUMMARIZED_RAW_TAIL 則對話（沒有對話時保留最近幾筆可整理素材）銜接。
 */
export function summarizedRawSkip<T extends { timestamp: string; kind?: string }>(
    pool: T[],
    memConfig: Pick<MemoryConfig, "skipSummarizedRaw" | "summarizedRawTail">,
    characterIds: string | string[],
    isSummarizable: (item: T) => boolean,
): Set<number> {
    const skip = new Set<number>();
    if (memConfig.skipSummarizedRaw === false) return skip;
    const mark = summarizedMark(Array.isArray(characterIds) ? characterIds : [characterIds]);
    if (!mark) return skip;
    const eligible = pool.map((item, i) => ({ item, i })).filter(({ item }) => isSummarizable(item));
    const conversation = eligible.filter(({ item }) => item.kind === "history");
    const tailFrom = conversation.length > 0 ? conversation : eligible;
    const tail = Math.max(1, Math.round(memConfig.summarizedRawTail ?? DEFAULT_SUMMARIZED_RAW_TAIL));
    const keep = new Set(tailFrom.slice(-tail).map(({ i }) => i));
    for (const { item, i } of eligible) {
        if (compareTime(item.timestamp, mark) <= 0 && !keep.has(i)) skip.add(i);
    }
    return skip;
}

export function prepareShortTermContext(
    characterId: string,
    appId: string,
    options?: {
        userName?: string;
        history?: ChatMessage[];
        excludeGroupSessionId?: string;
        excludeOfflineSessionId?: string;
        includeNativeToolHistory?: boolean;
        includeDirectChatEntries?: boolean;
        /** 呼叫端只用 wbActivationContext／recallEvents（時間軸尾端）：私聊只產生尾端幾筆，其餘回傳欄位不完整，不要拿來用。 */
        activationOnly?: boolean;
        /** 其他 App 的近況最多帶最新幾筆，把預算留給目前這份對話（共創）。不給就照預算全帶。 */
        maxOtherEvents?: number;
        /** 這幾筆（事件 id）不帶：共創刪掉的章留下的總結 */
        excludeEvents?: ReadonlySet<string>;
        /** 現在就是陪讀的對話：「一起看書」關著，這份對話自己的內容照送 */
        readingRoom?: boolean;
        /** 私聊：帶上共讀紀錄 */
        includeReading?: boolean;
        /** 只讀取該時間之後的跨應用最近事件；劇情分線用它隔離建立前的短期記憶。 */
        afterTimestamp?: string;
        timeAware?: boolean;
        promptTimestampOptions?: PromptTimestampOptions;
    },
): {
    recentBlocks: RecentBlock[];
    truncatedHistory: ChatMessage[];
    wbActivationContext: string;
    /** 其他 App 最近一兩筆事件，只給世界書觸發掃描用。 */
    wbCrossAppContext: string;
    unifiedRecentItems: UnifiedRecentItem[];
    /** 最近 10 件事（舊到新）：沒有對話的 App 想起記憶時，每件各自查一次。 */
    recallEvents: string[];
} {
    const timeAware = resolvePromptTimeAware(options?.timeAware);
    const memConfig = loadMemoryConfig();
    const allowedRules = memConfig.shortTermAllowedSources;
    // 私聊這一輪：私聊本身由聊天紀錄送，時間軸上的私聊條目只會用到最後 10 筆（世界書觸發、想起記憶），不必整段格式化
    const directChatOnlyTail = (appId === "chat" && !options?.includeDirectChatEntries) || options?.activationOnly === true;
    // 其他 App（劇情、日記、查手機……）要私聊條目：私聊和一起看書都關掉就一筆都不會留；開著就照短期預算往回產生到夠用為止
    const directSources = { chat: isShortTermSourceAllowed(allowedRules, "chat"), reading: isShortTermSourceAllowed(allowedRules, "reading") };
    const chatSourceOff = !directSources.chat && !directSources.reading;
    // 自己關掉「一起看書」：私聊的對話紀錄裡，陪讀時說的話也不帶。沒碰過這個開關的照舊
    const history = allowedRules?.reading === false && !options?.readingRoom ? (options?.history ?? []).filter(msg => !isReadingDiscussMessage(msg)) : options?.history ?? [];
    // 私聊、私聊線下：還沒聊過的最新一封信、正在聊的信，整封帶著（整理過、超過範圍也帶）
    const wholeLetters = appId === "chat" && !chatSourceOff && !options?.readingRoom && !options?.activationOnly && memConfig.skipSummarizedRaw !== false ? lettersInFull(characterId, history) : new Set<string>();
    const directChatBudget = !directChatOnlyTail && !chatSourceOff && !wholeLetters.size
        ? resolveDirectChatBudgetStop(characterId, memConfig, history, options?.includeNativeToolHistory)
        : undefined;
    let timeline = loadNativeTimeline(characterId, {
        userName: options?.userName,
        appId: appId as import("./settings-types").ContentAppId,
        excludeOfflineSessionId: options?.excludeOfflineSessionId,
        afterTimestamp: options?.afterTimestamp,
        timeAware,
        promptTimestampOptions: options?.promptTimestampOptions,
        ...(directChatOnlyTail ? { directChatTail: RECENT_TIMELINE_TAIL } : {}),
        ...(!directChatOnlyTail && chatSourceOff && directChatBudgetWalkEnabled ? { directChatTail: 0 } : {}),
        ...(directChatBudget ? { directChatBudget } : {}),
        directSources,
        // 關掉的來源連讀取都跳過
        crossAppSources: {
            threads: isShortTermSourceAllowed(allowedRules, "threads"),
            music: isShortTermSourceAllowed(allowedRules, "music"),
            dwelling: isShortTermSourceAllowed(allowedRules, "dwelling"),
            hotnews: isShortTermSourceAllowed(allowedRules, "hotnews"),
        },
    });

    timeline = filterTimelineByAllowedSources(timeline, memConfig.shortTermAllowedSources);
    if (options?.excludeEvents?.size) timeline = timeline.filter(e => !options.excludeEvents!.has(e.id));

    timeline = foldOldToolEntries(timeline);

    // Activation context: full timeline for keyword matching (not truncated)
    const wbActivationContext = timeline.slice(-RECENT_TIMELINE_TAIL).map(e => e.content).join("\n");
    rememberActivationItems(wbActivationContext, timeline.slice(-RECENT_TIMELINE_TAIL).map(e => e.content));
    const wbCrossAppContext = buildWbCrossAppContext(timeline, appId);
    const recallEvents = timeline.slice(-RECENT_TIMELINE_TAIL).map(e => e.content);
    const budget = memConfig.shortTermTokenBudget;
    const currentTag = getFeatureTag(appId);
    const characterName = loadCharacters().find(c => c.id === characterId)?.name ?? "角色";
    const wrapsCurrentHistory = appId === "chat" || appId === "group_chat" || appId === "story" || appId === "vn" || appId === "adventure";
    const skipDirectChatEntries = appId === "chat" && !options?.includeDirectChatEntries;

    const lateIds = lateMessageIds(characterId);
    // 線下和其他 App（日記、朋友圈、查手機、小紅書、劇情……）附帶的線上私聊：最近 20 則，更早的整理進記憶了才不帶。她選「自訂最近幾則」的照她的
    const mark = memConfig.skipSummarizedRaw === false ? null : summarizedMark([characterId]);
    const attachesChat = mark !== null && (appId === "chat" ? options?.includeDirectChatEntries === true : appId !== "group_chat" && !appId.startsWith("custom_app:"));
    const isAttachedChat = (e: NativeTimelineEntry) => e.sourceApp === "chat" && e.sourceDetail === "direct" && !e.id.startsWith("listen_together_");
    const attached = attachesChat
        ? new Map(fitAttachedChat(timeline.filter(isAttachedChat), e => !lateIds.has(e.id) && compareTime(e.timestamp, mark!) <= 0, memConfig.summarizedRawTail ?? DEFAULT_SUMMARIZED_RAW_TAIL, wholeLetters).map(e => [e.id, e]))
        : null;
    if (attached) timeline = timeline.flatMap(e => isAttachedChat(e) ? attached.get(e.id) ?? [] : [e]);

    // 寫日記：以前的日記「日記脈絡」那段會帶，這裡不再放；群聊、朋友圈、查手機只帶最近三天，還沒整理進記憶的群聊照帶
    if (appId === "diary") {
        const since = new Date(Date.now() - DIARY_RECENT_DAYS * 24 * 60 * 60 * 1000).toISOString();
        const isGroup = (e: NativeTimelineEntry) => e.sourceDetail === "group" || Boolean(e.groupSessionId);
        timeline = timeline.filter(e => {
            if (e.sourceApp === "diary") return e.sourceDetail !== "diary_entry";
            if (e.sourceApp !== "moments" && e.sourceApp !== "checkphone" && !isGroup(e)) return true;
            return compareTime(e.timestamp, since) >= 0 || (isGroup(e) && (!mark || lateIds.has(e.id) || compareTime(e.timestamp, mark) > 0));
        });
    }

    // ── Collect non-history entries per block ──
    const raw: { tag: string; order: number; entries: NativeTimelineEntry[] }[] = [];

    // All moments-related entries now participate in the unified recent timeline.
    const momentsEntries = fitMoments(timeline.filter(e => e.sourceApp === "moments"));
    if (momentsEntries.length > 0) {
        raw.push({ tag: "recent_moments", order: FEATURE_ORDER.moments, entries: momentsEntries });
    }

    if (appId !== "story") {
        const storyEntries = timeline.filter(e =>
            e.sourceApp === "story"
            && e.sourceDetail !== "black_market_theater"
            && !isChatOfflineEntry(e)
        );
        if (storyEntries.length > 0) {
            raw.push({ tag: "recent_events", order: FEATURE_ORDER.story, entries: storyEntries });
        }
    }

    const theaterEntries = timeline.filter(e => e.sourceApp === "story" && e.sourceDetail === "black_market_theater");
    if (theaterEntries.length > 0) {
        raw.push({ tag: "recent_theater", order: FEATURE_ORDER.theater, entries: theaterEntries });
    }

    if (appId !== "vn") {
        const vnEntries = timeline.filter(e => e.sourceApp === "vn");
        if (vnEntries.length > 0) {
            raw.push({ tag: "recent_events", order: FEATURE_ORDER.vn, entries: vnEntries });
        }
    }

    // Map adventure projections — skip in adventure mode (already has full journal/stream context)
    if (appId !== "adventure") {
        const mapEventEntries = timeline.filter(e => e.sourceApp === "map");
        if (mapEventEntries.length > 0) {
            raw.push({ tag: "recent_game", order: FEATURE_ORDER.map, entries: mapEventEntries });
        }
    }

    const gameEventEntries = timeline.filter(e => e.sourceApp === "game");
    if (gameEventEntries.length > 0) {
        raw.push({ tag: "recent_game", order: FEATURE_ORDER.game, entries: gameEventEntries });
    }

    const diaryEntries = timeline.filter(e => e.sourceApp === "diary" && e.sourceDetail === "diary_entry");
    if (diaryEntries.length > 0) {
        raw.push({ tag: "recent_diary", order: FEATURE_ORDER.diary_entry, entries: diaryEntries });
    }

    const noteWallEntries = timeline.filter(e => e.sourceApp === "diary" && e.sourceDetail === "notewall");
    if (noteWallEntries.length > 0) {
        raw.push({ tag: "recent_notewall", order: FEATURE_ORDER.notewall, entries: noteWallEntries });
    }

    const xiaohongshuEntries = timeline.filter(e => e.sourceApp === "xiaohongshu");
    if (xiaohongshuEntries.length > 0) {
        raw.push({ tag: "recent_xiaohongshu", order: FEATURE_ORDER.xiaohongshu, entries: xiaohongshuEntries });
    }

    const checkPhoneEntries = timeline.filter(e => e.sourceApp === "checkphone");
    if (checkPhoneEntries.length > 0) {
        raw.push({ tag: "recent_checkphone", order: FEATURE_ORDER.checkphone, entries: checkPhoneEntries });
    }

    const interviewEntries = timeline.filter(e => e.sourceApp === "interview_magazine");
    if (interviewEntries.length > 0) {
        raw.push({ tag: "recent_interview", order: FEATURE_ORDER.interview, entries: interviewEntries });
    }

    const cocreateEntries = timeline.filter(e => e.sourceApp === "cocreate");
    if (cocreateEntries.length > 0) {
        raw.push({ tag: "recent_cocreate", order: FEATURE_ORDER.cocreate, entries: cocreateEntries });
    }

    const customAppEntries = timeline.filter(e => e.sourceApp === "custom_app");
    if (customAppEntries.length > 0) {
        raw.push({ tag: "recent_custom_app", order: FEATURE_ORDER.custom_app, entries: customAppEntries });
    }

    // 跨 App 時間軸（脆／音樂／棲所）：合為同一區塊，內容照時間序、各行帶來源標籤
    // 一起聽紀錄歸在私聊（總結用），但聊天本身會略過私聊條目，所以放在跨 App 區塊顯示，下方私聊區塊排除它避免重複。
    const isListenTogether = (e: NativeTimelineEntry) => e.id.startsWith("listen_together_");
    const crossAppEntries = timeline.filter(e => e.sourceApp === "threads" || e.sourceApp === "music" || e.sourceApp === "dwelling" || e.sourceApp === "hotnews" || isListenTogether(e));
    if (crossAppEntries.length > 0) {
        raw.push({ tag: "recent_cross_app", order: FEATURE_ORDER.cross_app, entries: crossAppEntries });
    }

    const groupChatEntries = timeline.filter(e =>
        e.sourceApp === "chat"
        && e.sourceDetail === "group"
        && e.groupSessionId !== options?.excludeGroupSessionId
    );
    if (groupChatEntries.length > 0) {
        raw.push({ tag: "recent_group_chat", order: FEATURE_ORDER.group_chat, entries: groupChatEntries });
    }

    // Direct chat from timeline — skipped only when the current history already comes from chat/group_chat.
    if (!skipDirectChatEntries) {
        const chatEntries = timeline.filter(e => e.sourceApp === "chat" && e.sourceDetail === "direct" && !isListenTogether(e));
        if (chatEntries.length > 0) {
            raw.push({ tag: "recent_chat", order: FEATURE_ORDER.chat, entries: chatEntries });
        }
    }

    const offlineGroupChatEntries = timeline.filter(e => isChatOfflineEntry(e) && e.groupSessionId);
    if (offlineGroupChatEntries.length > 0) {
        raw.push({ tag: "recent_group_chat", order: FEATURE_ORDER.group_chat, entries: offlineGroupChatEntries });
    }

    const offlineDirectChatEntries = timeline.filter(e => isChatOfflineEntry(e) && !e.groupSessionId);
    if (offlineDirectChatEntries.length > 0) {
        raw.push({ tag: "recent_chat", order: FEATURE_ORDER.chat, entries: offlineDirectChatEntries });
    }

    const coReadingEntries = buildCoReadingBoundaryEntries(history, {
        characterName,
        userName: options?.userName ?? "使用者",
        timeAware,
        timestampOptions: options?.promptTimestampOptions,
    });
    if (coReadingEntries.length > 0) {
        raw.push({ tag: "recent_chat", order: FEATURE_ORDER.chat, entries: coReadingEntries });
    }

    // Sort blocks: by order ascending, current feature always last
    raw.sort((a, b) => {
        const aCur = a.tag === currentTag ? 1 : 0;
        const bCur = b.tag === currentTag ? 1 : 0;
        if (aCur !== bCur) return aCur - bCur;
        return a.order - b.order;
    });

    // ── Unified truncation: merge entries + history by timestamp, truncate from oldest ──
    type PoolItem =
        | { kind: "entry"; timestamp: string; tokens: number; entryId: string; sourceTag: string }
        | { kind: "history"; timestamp: string; tokens: number; msgIdx: number };

    const pool: PoolItem[] = [];
    const entryMeta = new Map<string, { entry: NativeTimelineEntry; sourceTag: string }>();
    const newestIds = options?.maxOtherEvents === undefined ? null : new Set(
        raw.flatMap(r => r.entries).sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, options.maxOtherEvents).map(e => e.id),
    );
    for (const r of raw) {
        for (const e of r.entries) {
            if (newestIds && !newestIds.has(e.id)) continue;
            entryMeta.set(e.id, { entry: e, sourceTag: r.tag });
            pool.push({ kind: "entry", timestamp: e.timestamp, tokens: estimateTokens(e.content) + 4, entryId: e.id, sourceTag: r.tag });
        }
    }
    for (let i = 0; i < history.length; i++) {
        if (isPromptHiddenChatMessage(history[i], { includeNativeToolHistory: options?.includeNativeToolHistory })) continue;
        pool.push({ kind: "history", timestamp: history[i].createdAt, tokens: estimateTokens(history[i].content) + 4, msgIdx: i });
    }

    pool.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    // 整理過的原文不再整段送：長期記憶已整理到的部分只留最近幾則銜接，其餘靠記憶想起。
    // 對話本身只有私聊／群聊在總結讀的時間線裡，而且那個來源要開著；跨 App 動態總結不讀。
    const sourceRules = memConfig.shortTermAllowedSources ?? {};
    const historySummarizable = (appId === "chat" || appId === "group_chat") && isShortTermSourceAllowed(sourceRules, appId);
    const skip = summarizedRawSkip(pool, memConfig, characterId, item => item.kind === "history"
        ? historySummarizable && !lateIds.has(history[item.msgIdx].id)
        : !lateIds.has(item.entryId) && !["threads", "music", "dwelling", "hotnews"].includes(entryMeta.get(item.entryId)?.entry.sourceApp ?? ""));
    // 附帶的線上私聊留哪些上面已經決定
    if (attached) pool.forEach((item, i) => { if (item.kind === "entry" && attached.has(item.entryId)) skip.delete(i); });
    // 範圍：自訂＝最近 N 則；自動調整＝水位之後的原文，另有安全上限（token 預算仍是硬上限）
    const live = limitLiveByHistoryCount(pool, pool.map((_, i) => i).filter(i => !skip.has(i)), resolveContextHistoryLimit(memConfig));

    // Truncate from oldest until within budget
    let total = live.reduce((sum, i) => sum + pool[i].tokens, 0);
    let startIdx = 0;
    if (budget > 0) {
        const floor = newestHistoryFloor(pool, live);
        while (total > budget && startIdx < floor) {
            total -= pool[live[startIdx]].tokens;
            startIdx++;
        }
    }

    const sent = live.slice(startIdx);
    if (wholeLetters.size) {
        pool.forEach((item, i) => { if (wholeLetters.has(item.kind === "entry" ? item.entryId : history[item.msgIdx].id) && !sent.includes(i)) sent.push(i); });
        sent.sort((a, b) => a - b);
    }

    // Determine survivors
    const survivingEntryIds = new Set<string>();
    const survivingMsgIndices = new Set<number>();
    for (const i of sent) {
        const p = pool[i];
        if (p.kind === "entry") survivingEntryIds.add(p.entryId);
        else survivingMsgIndices.add(p.msgIdx);
    }

    // Build truncated history (preserve original order)
    const truncatedHistoryWithOrigIdx = history
        .map((msg, idx) => ({ msg, idx }))
        .filter(item => survivingMsgIndices.has(item.idx));
    const truncatedHistory = truncatedHistoryWithOrigIdx.map(item => item.msg);
    const historyIndexMap = new Map<number, number>();
    truncatedHistoryWithOrigIdx.forEach((item, idx) => {
        historyIndexMap.set(item.idx, idx);
    });

    // Build recentBlocks from surviving entries
    const recentBlocks: RecentBlock[] = [];
    for (const r of raw) {
        const surviving = r.entries.filter(e => survivingEntryIds.has(e.id));
        if (surviving.length === 0) continue;
        recentBlocks.push({ tag: r.tag, content: surviving.map(e => e.content).join("\n\n") });
    }

    // History-style apps use an empty wrapper block around the real history turns.
    if (wrapsCurrentHistory && truncatedHistory.length > 0) {
        recentBlocks.push({ tag: currentTag, content: "" });
    }

    const unifiedRecentItems: UnifiedRecentItem[] = [];
    // 只放留下來的（startIdx 是 live 裡的位置；整理過而跳過的事件不再放回來）
    for (const i of sent) {
        const item = pool[i];
        if (item.kind === "entry") {
            const meta = entryMeta.get(item.entryId);
            if (!meta) continue;
            unifiedRecentItems.push({
                kind: "event",
                timestamp: item.timestamp,
                sourceApp: meta.entry.sourceApp,
                sourceTag: meta.sourceTag,
                text: meta.entry.content,
            });
            continue;
        }

        const historyIndex = historyIndexMap.get(item.msgIdx);
        if (historyIndex === undefined) continue;
        unifiedRecentItems.push({
            kind: "history",
            timestamp: item.timestamp,
            historyIndex,
        });
    }

    // 共讀紀錄另外加，不佔聊天的額度；整理過的不再送
    if (options?.includeReading) {
        const reading = filterTimelineByAllowedSources(loadReadingTogetherEntries(characterId, {
            limit: SHORT_TERM_READING_LIMIT, withRule: true, userName: options.userName, timeAware, promptTimestampOptions: options.promptTimestampOptions,
            afterTimestamp: memConfig.skipSummarizedRaw === false ? undefined : summarizedMark([characterId]) ?? undefined,
        }), sourceRules);
        for (const entry of reading) {
            const at = unifiedRecentItems.findIndex(item => compareTime(item.timestamp, entry.timestamp) > 0);
            unifiedRecentItems.splice(at < 0 ? unifiedRecentItems.length : at, 0, { kind: "event", timestamp: entry.timestamp, sourceApp: entry.sourceApp, sourceTag: "recent_cross_app", text: entry.content });
        }
        if (reading.length) recentBlocks.unshift({ tag: "recent_cross_app", content: reading.map(entry => entry.content).join("\n\n") });
    }

    // 只在講「她叫我別提那件事」的句子不送出去；查記憶、觸發世界書用的那幾份照原樣
    const quiet = quietFor(characterId);
    return { recentBlocks: recentBlocks.flatMap(block => {
        const content = quiet(block.content);
        return content || !block.content ? [content === block.content ? block : { ...block, content }] : [];
    }), truncatedHistory, wbActivationContext, wbCrossAppContext, unifiedRecentItems: quietEvents(unifiedRecentItems, quiet), recallEvents };
}

function buildNativeTimelineKey(entry: NativeTimelineEntry): string {
    return [entry.sourceApp, entry.sourceDetail ?? "", entry.groupSessionId ?? "", entry.id].join(":");
}

/** 大家都看得到的貼文底下，只有這位（不是每位成員）看得到的留言：放進他自己的區塊 */
function momentsOnlyFor(
    characterId: string,
    memberIds: readonly string[],
    visibleToAll: (postId: string) => boolean,
    options: { userName: string; timeAware: boolean; timestampOptions?: PromptTimestampOptions },
): NativeTimelineEntry[] {
    if (memberIds.length < 2) return [];
    const chars = loadCharacters();
    const nameOf = (who: { authorType: string; authorId: string; authorName?: string }) => who.authorType === "user" ? options.userName
        : who.authorType === "npc" ? who.authorName || "未知" : chars.find(char => char.id === who.authorId)?.name ?? "未知";
    return loadMomentPosts().filter(post => visibleToAll(post.id)).flatMap((post): NativeTimelineEntry[] => {
        const shared = new Set(momentSeenByAll(post, memberIds).comments.map(comment => comment.id));
        const own = momentSeenByAll(post, [characterId]).comments.filter(comment => !shared.has(comment.id));
        if (!own.length) return [];
        const timestamp = own[own.length - 1].createdAt;
        return [{
            id: `moment_own_${post.id}`,
            sourceApp: "moments",
            timestamp,
            content: `${formatPromptEventLabel("朋友圈", timestamp, options.timeAware, options.timestampOptions)} ${nameOf(post)}那則「${clipTimelineText(post.content, 24)}」下面，不是每個人都看得到的留言：${own.map(comment => `${nameOf(comment)}：「${comment.content}」`).join(" ")}`,
        }];
    });
}

export function prepareGroupShortTermContext(
    characterIds: string[],
    history: ChatMessage[],
    options?: {
        userName?: string;
        excludeGroupSessionId?: string;
        /** 目前這個群的 id（線下模式不排除群聊紀錄時也要知道是哪個群） */
        currentGroupSessionId?: string;
        excludeOfflineSessionId?: string;
        includeNativeToolHistory?: boolean;
        timeAware?: boolean;
        promptTimestampOptions?: PromptTimestampOptions;
        /** false＝不帶任何成員的私聊區段（旁觀群）；兩人 App 紀錄照樣不進共用上下文 */
        includeMemberPrivate?: boolean;
    },
): {
    truncatedHistory: ChatMessage[];
    wbActivationContext: string;
    wbCrossAppContext: string;
    unifiedRecentItems: UnifiedRecentItem[];
    /** 每位成員自己的私聊（只放進該成員自己的區塊，不進共用上下文）：最後私聊時間與最近幾筆 */
    memberPrivate: Record<string, MemberPrivateContext>;
} {
    const uniqueCharacterIds = [...new Set(characterIds)];
    const timelineByKey = new Map<string, NativeTimelineEntry>();
    const memberPrivate: Record<string, MemberPrivateContext> = {};
    const timeAware = resolvePromptTimeAware(options?.timeAware);
    const memConfig = loadMemoryConfig();
    const allowed = memConfig.shortTermAllowedSources ?? {};
    const includeMemberPrivate = options?.includeMemberPrivate !== false;
    const privateTokenCap = memberPrivateTokenCap(memConfig.shortTermTokenBudget, uniqueCharacterIds.length);
    let privateTokens = 0;
    // 別的群：只留這個群每位成員都在的群（當前群本身的訊息在 history 裡，不重複）
    const sharedGroups = sharedGroupSessionIds(uniqueCharacterIds, options?.currentGroupSessionId ?? options?.excludeGroupSessionId, loadChatSessions());
    // 朋友圈：每位成員都看得到的貼文才進共用上下文；底下的讚和留言只留大家都看得到的，其餘放進看得到的那幾位自己的區塊
    const postsById = new Map(loadMomentPosts().map(post => [post.id, post]));
    const momentVisibleToAll = (postId: string): boolean => {
        const post = postsById.get(postId);
        return Boolean(post) && uniqueCharacterIds.every(id => canCharacterSeeMomentPost(post!, id));
    };

    const currentGroup = loadChatSessions().find(session => session.id === (options?.currentGroupSessionId ?? options?.excludeGroupSessionId));
    // 每一筆有哪幾位知道：不是每位都有的（單人的小遊戲、專訪、冒險，有人那時不在的群聊），不放進大家共用的部分
    const knownBy = new Map<string, Set<string>>();
    const timelines = uniqueCharacterIds.map(characterId => {
        let timeline = loadNativeTimeline(characterId, {
            userName: options?.userName,
            appId: "group_chat",
            excludeOfflineSessionId: options?.excludeOfflineSessionId,
            timeAware,
            promptTimestampOptions: options?.promptTimestampOptions,
            // 私聊條目在這裡只用到：最後幾筆私聊素材、使用者最後一則私聊的時間；共用上下文整段拿掉
            directChatTail: MEMBER_PRIVATE_ENTRY_LIMIT,
            directChatNeedsLastUser: true,
            momentViewers: uniqueCharacterIds,
        });
        // 空窗期只看時間，不受來源開關影響
        const lastAt = lastPrivateChatAt(timeline);
        timeline = filterTimelineByAllowedSources(timeline, allowed);
        for (const entry of timeline) {
            const key = buildNativeTimelineKey(entry);
            knownBy.set(key, (knownBy.get(key) ?? new Set()).add(characterId));
        }
        return { characterId, lastAt, timeline };
    });
    const notEveryone = (entry: NativeTimelineEntry): boolean => entry.sourceApp !== "moments" && (knownBy.get(buildNativeTimelineKey(entry))?.size ?? 0) < uniqueCharacterIds.length;

    // 目前這個群：某個時間是不是每位成員都在場
    const presence = currentGroup ? new Map(uniqueCharacterIds.map(id => [id, presenceIn(currentGroup, loadChatMessages(currentGroup.id), id, loadCharacters().find(char => char.id === id)?.name ?? "")])) : null;
    const presentMembers = [...(presence ?? [])].filter(([id]) => currentGroup?.participantIds?.includes(id)).map(([, present]) => present);
    const everyoneThere = (at: string): boolean => presentMembers.every(present => present(at));

    for (const { characterId, lastAt, timeline: own } of timelines) {
        let timeline = own;
        // 線下只有他知道的事：大家共用的部分不帶，放在他自己的區塊（別的群只留大家都在的，跟下面同一個條件）
        const facts = pickMemberFacts(own.filter(entry => entry.ownFacts && sharedGroups.has(entry.groupSessionId ?? "")), privateTokenCap,
            entry => formatPromptEventLabel("事件", entry.timestamp, timeAware, options?.promptTimestampOptions));
        privateTokens += facts.reduce((sum, text) => sum + estimateTokens(text) + 4, 0);
        if (facts.length) memberPrivate[characterId] = { lastAt, entries: [], facts };
        // 私聊與兩人 App 紀錄只給這位成員自己：截短、有上限，放進他的區塊；共用上下文不帶任何人的
        if (includeMemberPrivate) {
            // 目前這個群的內容本來就在下面的對話裡；別的群有人不在，照舊不帶進這個群
            const ownOnly = (entry: NativeTimelineEntry) => notEveryone(entry) && !entry.groupSessionId;
            const extraComments = isShortTermSourceAllowed(allowed, "moments") ? momentsOnlyFor(characterId, uniqueCharacterIds, momentVisibleToAll, { userName: options?.userName ?? "使用者", timeAware, timestampOptions: options?.promptTimestampOptions }) : [];
            const entries = pickMemberPrivateEntries([...timeline, ...extraComments], MEMBER_PRIVATE_ENTRY_LIMIT, privateTokenCap,
                entry => extraComments.includes(entry as NativeTimelineEntry) || ownOnly(entry as NativeTimelineEntry));
            privateTokens += entries.reduce((sum, text) => sum + estimateTokens(text) + 4, 0);
            const present = presence?.get(characterId);
            const missed = Boolean(present) && history.some(msg => (msg.role === "user" || msg.role === "assistant") && msg.mediaType !== "group_admin_notice" && !present!(msg.createdAt));
            memberPrivate[characterId] = { lastAt, entries, ...(missed ? { missed: true } : {}), ...(facts.length ? { facts } : {}) };
        }
        timeline = excludePrivateChatEntries(timeline);
        for (const entry of timeline) {
            if (entry.groupSessionId && (entry.sourceDetail === "group" || isChatOfflineEntry(entry))) {
                if (entry.sourceDetail === "group" && entry.groupSessionId === options?.excludeGroupSessionId) continue;
                if (!sharedGroups.has(entry.groupSessionId)) continue;
            }
            // 目前這個群自己的紀錄照留（有人不在場的那段，寫在他自己的區塊）
            if (notEveryone(entry) && !(currentGroup && entry.groupSessionId === currentGroup.id)) continue;
            if (entry.sourceApp === "moments" && !momentVisibleToAll(entry.id)) continue;
            timelineByKey.set(buildNativeTimelineKey(entry), entry.ownFacts ? { ...entry, content: entry.sharedContent ?? "" } : entry);
        }
    }

    const timeline = [...timelineByKey.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    // 世界書是大家共用的：觸發文字只用每位成員都知道的
    const known = timeline.filter(entry => !notEveryone(entry));
    const activationPool = [
        ...known.map(entry => ({ timestamp: entry.timestamp, content: entry.content })),
        ...history.filter(msg => msg.mediaType !== "tool_notice" && everyoneThere(msg.createdAt)).map(msg => ({ timestamp: msg.createdAt, content: msg.content.includes("_private") ? withoutPrivateSummaries(msg.content) : msg.content })),
    ].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const wbActivationContext = activationPool.slice(-10).map(item => item.content).join("\n");
    rememberActivationItems(wbActivationContext, activationPool.slice(-10).map(item => item.content));
    const wbCrossAppContext = buildWbCrossAppContext(known, "group_chat");

    // 成員私聊區段也算在短期預算裡：共用的部分扣掉它們再截
    const budget = memConfig.shortTermTokenBudget > 0
        ? Math.max(1, memConfig.shortTermTokenBudget - privateTokens)
        : memConfig.shortTermTokenBudget;

    const raw: { tag: string; order: number; entries: NativeTimelineEntry[] }[] = [];

    const momentsEntries = fitMoments(timeline.filter(e => e.sourceApp === "moments"));
    if (momentsEntries.length > 0) {
        raw.push({ tag: "recent_moments", order: FEATURE_ORDER.moments, entries: momentsEntries });
    }

    const storyEntries = timeline.filter(e =>
        e.sourceApp === "story"
        && e.sourceDetail !== "black_market_theater"
        && !isChatOfflineEntry(e)
    );
    if (storyEntries.length > 0) {
        raw.push({ tag: "recent_events", order: FEATURE_ORDER.story, entries: storyEntries });
    }

    const theaterEntries = timeline.filter(e => e.sourceApp === "story" && e.sourceDetail === "black_market_theater");
    if (theaterEntries.length > 0) {
        raw.push({ tag: "recent_theater", order: FEATURE_ORDER.theater, entries: theaterEntries });
    }

    const vnEntries = timeline.filter(e => e.sourceApp === "vn");
    if (vnEntries.length > 0) {
        raw.push({ tag: "recent_events", order: FEATURE_ORDER.vn, entries: vnEntries });
    }

    const mapEntries = timeline.filter(e => e.sourceApp === "map");
    if (mapEntries.length > 0) {
        raw.push({ tag: "recent_game", order: FEATURE_ORDER.map, entries: mapEntries });
    }

    const gameEntries = timeline.filter(e => e.sourceApp === "game");
    if (gameEntries.length > 0) {
        raw.push({ tag: "recent_game", order: FEATURE_ORDER.game, entries: gameEntries });
    }

    const diaryEntries = timeline.filter(e => e.sourceApp === "diary" && e.sourceDetail === "diary_entry");
    if (diaryEntries.length > 0) {
        raw.push({ tag: "recent_diary", order: FEATURE_ORDER.diary_entry, entries: diaryEntries });
    }

    const noteWallEntries = timeline.filter(e => e.sourceApp === "diary" && e.sourceDetail === "notewall");
    if (noteWallEntries.length > 0) {
        raw.push({ tag: "recent_notewall", order: FEATURE_ORDER.notewall, entries: noteWallEntries });
    }

    const xiaohongshuEntries = timeline.filter(e => e.sourceApp === "xiaohongshu");
    if (xiaohongshuEntries.length > 0) {
        raw.push({ tag: "recent_xiaohongshu", order: FEATURE_ORDER.xiaohongshu, entries: xiaohongshuEntries });
    }

    const checkPhoneEntries = timeline.filter(e => e.sourceApp === "checkphone");
    if (checkPhoneEntries.length > 0) {
        raw.push({ tag: "recent_checkphone", order: FEATURE_ORDER.checkphone, entries: checkPhoneEntries });
    }

    const interviewEntries = timeline.filter(e => e.sourceApp === "interview_magazine");
    if (interviewEntries.length > 0) {
        raw.push({ tag: "recent_interview", order: FEATURE_ORDER.interview, entries: interviewEntries });
    }

    const cocreateEntries = timeline.filter(e => e.sourceApp === "cocreate");
    if (cocreateEntries.length > 0) {
        raw.push({ tag: "recent_cocreate", order: FEATURE_ORDER.cocreate, entries: cocreateEntries });
    }

    const customAppEntries = timeline.filter(e => e.sourceApp === "custom_app");
    if (customAppEntries.length > 0) {
        raw.push({ tag: "recent_custom_app", order: FEATURE_ORDER.custom_app, entries: customAppEntries });
    }

    const groupChatEntries = timeline.filter(e => e.sourceApp === "chat" && e.sourceDetail === "group");
    if (groupChatEntries.length > 0) {
        raw.push({ tag: "recent_group_chat", order: FEATURE_ORDER.group_chat, entries: groupChatEntries });
    }

    const offlineGroupChatEntries = timeline.filter(e => isChatOfflineEntry(e) && e.groupSessionId);
    if (offlineGroupChatEntries.length > 0) {
        raw.push({ tag: "recent_group_chat", order: FEATURE_ORDER.group_chat, entries: offlineGroupChatEntries });
    }

    type PoolItem =
        | { kind: "entry"; timestamp: string; tokens: number; entryId: string }
        | { kind: "history"; timestamp: string; tokens: number; msgIdx: number };

    const pool: PoolItem[] = [];
    const entryMeta = new Map<string, NativeTimelineEntry>();
    for (const block of raw) {
        for (const entry of block.entries) {
            const key = buildNativeTimelineKey(entry);
            entryMeta.set(key, entry);
            pool.push({
                kind: "entry",
                timestamp: entry.timestamp,
                tokens: estimateTokens(entry.content) + 4,
                entryId: key,
            });
        }
    }
    for (let i = 0; i < history.length; i++) {
        if (isPromptHiddenChatMessage(history[i], { includeNativeToolHistory: options?.includeNativeToolHistory })) continue;
        pool.push({
            kind: "history",
            timestamp: history[i].createdAt,
            tokens: estimateTokens(history[i].content) + 4,
            msgIdx: i,
        });
    }

    pool.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    // 整理過的原文不再整段送（跟私聊同一套）：每個成員都整理到的部分只留最近幾則銜接，其餘靠記憶想起。
    // 群聊本身要「群聊」來源開著才算總結讀得到。
    const groupSummarizable = isShortTermSourceAllowed(allowed, "group_chat");
    const lateIds = new Set(uniqueCharacterIds.flatMap(id => [...lateMessageIds(id)]));
    const skip = summarizedRawSkip(pool, memConfig, uniqueCharacterIds, item => item.kind === "history"
        ? groupSummarizable && !lateIds.has(history[item.msgIdx].id)
        : !lateIds.has(item.entryId) && !["threads", "music", "dwelling", "hotnews"].includes(entryMeta.get(item.entryId)?.sourceApp ?? ""));
    const live = limitLiveByHistoryCount(pool, pool.map((_, i) => i).filter(i => !skip.has(i)), resolveContextHistoryLimit(memConfig));

    let total = live.reduce((sum, i) => sum + pool[i].tokens, 0);
    let liveStart = 0;
    if (budget > 0) {
        const floor = newestHistoryFloor(pool, live);
        while (total > budget && liveStart < floor) {
            total -= pool[live[liveStart]].tokens;
            liveStart++;
        }
    }
    const surviving = new Set(live.slice(liveStart));
    // 後面照舊從 startIdx 往後看，只是跳過沒留下的
    const startIdx = live.length > liveStart ? live[liveStart] : pool.length;

    const survivingMsgIndices = new Set<number>();
    for (let i = startIdx; i < pool.length; i++) {
        const item = pool[i];
        if (!surviving.has(i)) continue;
        if (item.kind === "history") {
            survivingMsgIndices.add(item.msgIdx);
        }
    }
    const truncatedHistoryWithOrigIdx = history
        .map((msg, idx) => ({ msg, idx }))
        .filter((item) => survivingMsgIndices.has(item.idx));
    const truncatedHistory = truncatedHistoryWithOrigIdx.map(item => item.msg);
    const historyIndexMap = new Map<number, number>();
    truncatedHistoryWithOrigIdx.forEach((item, idx) => {
        historyIndexMap.set(item.idx, idx);
    });

    const unifiedRecentItems: UnifiedRecentItem[] = [];
    for (let i = startIdx; i < pool.length; i++) {
        const item = pool[i];
        if (!surviving.has(i)) continue;
        if (item.kind === "entry") {
            const entry = entryMeta.get(item.entryId);
            if (!entry) continue;
            unifiedRecentItems.push({
                kind: "event",
                timestamp: item.timestamp,
                sourceApp: entry.sourceApp,
                sourceTag: entry.sourceDetail === "group" ? "recent_group_chat" : (
                    entry.sourceApp === "moments" ? "recent_moments" :
                        entry.sourceApp === "map" ? "recent_game" :
                            entry.sourceApp === "game" ? "recent_game" :
                                entry.sourceApp === "xiaohongshu" ? "recent_xiaohongshu" :
                                    entry.sourceApp === "checkphone" ? "recent_checkphone" :
                                        entry.sourceApp === "interview_magazine" ? "recent_interview" :
                                                entry.sourceApp === "cocreate" ? "recent_cocreate" :
                                                    entry.sourceApp === "custom_app" ? "recent_custom_app" :
                                                        entry.sourceApp === "story" && entry.sourceDetail === "black_market_theater" ? "recent_theater" :
                                                            entry.sourceApp === "diary" && entry.sourceDetail === "diary_entry" ? "recent_diary" :
                                                                entry.sourceApp === "diary" && entry.sourceDetail === "notewall" ? "recent_notewall" :
                                                                    entry.sourceApp === "chat" ? "recent_chat" : "recent_events"
                ),
                text: entry.content,
            });
            continue;
        }

        const historyIndex = historyIndexMap.get(item.msgIdx);
        if (historyIndex === undefined) continue;
        unifiedRecentItems.push({
            kind: "history",
            timestamp: item.timestamp,
            historyIndex,
        });
    }

    // 只在講「她叫我別提那件事」的句子不送出去：各人的照各人的清單
    for (const id of Object.keys(memberPrivate)) {
        const own = memberPrivate[id], quiet = quietFor(id);
        memberPrivate[id] = { ...own, entries: quietList(own.entries, quiet), ...(own.facts ? { facts: quietList(own.facts, quiet) } : {}) };
    }
    return { truncatedHistory, wbActivationContext, wbCrossAppContext, unifiedRecentItems: quietEvents(unifiedRecentItems, quietFor(uniqueCharacterIds)), memberPrivate };
}

/**
 * Format timeline entries for the summarization pipeline.
 * Returns the formatted event text and time range.
 */
export function formatTimelineForSummarization(
    entries: NativeTimelineEntry[],
    options?: { timeAware?: boolean; /** 每則前面加代號，給核對出處用 */ codeOf?: (index: number) => string },
): { eventsText: string; earliest: string; latest: string; count: number } | null {
    if (entries.length === 0) return null;

    const timeAware = resolvePromptTimeAware(options?.timeAware);
    const eventsText = entries
        .map((e, i) => `- ${options?.codeOf ? `[${options.codeOf(i)}] ` : ""}${timeAware ? e.content : formatStoredPromptEventContent(e.content, {
            label: "事件",
            timestamp: e.timestamp,
            timeAware,
        })}`)
        .join("\n");
    return {
        eventsText,
        earliest: entries[0].timestamp,
        latest: entries[entries.length - 1].timestamp,
        count: entries.length,
    };
}
