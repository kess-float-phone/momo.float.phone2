// lib/line-bridge.ts
// LINE Bot 手機端中繼：照微信 weixin-bridge.ts 的結構。
// webhook 先由服務端驗簽、過白名單、寫入 Supabase 佇列；手機開著時本檔案輪詢佇列，
// 用同一條角色生成鏈路（createOrGetSession＋generateChatCompletion）回覆，
// 所以 LINE 對話與小手機裡同一角色的聊天共用同一份記憶（同一 session、同一歷史）。
// v1 只回文字：replyToken 1 分鐘內優先走免費 Reply API，過期改走 Push API（計費）。
// 圖片／語音等富媒體在 LINE 上以文字描述代替（LINE 圖片訊息要公開網址，v1 不做）。
// 對方傳來的圖片：經服務端取回、壓縮後照手機傳圖存進聊天，看得懂圖的模型就看得到。

import { serverErrorText } from "./server-error-text";
import { settleChatMemory } from "./chat-memory-settle";
import { dropCrossWorldMoneyParts } from "./real-world/money";
import { type LineBotConfig, saveLineServerConfig } from "./line-storage";
import { createOrGetSession, loadChatMessages, loadChatSessions, pushChatMessage, getLatestCharacterStateValues } from "./chat-storage";
import { generateChatCompletion, flattenCompletionResult } from "./chat-engine";
import type { MediaAttachment } from "./tool-executor";
import { parseAIResponse, type ParsedMessagePart } from "./rich-message-parser";
import { partsAllowedToSend } from "./voice-sometimes";
import { getStatusRegionConfig, isCustomStatusRegionActive } from "./chat-status-region";
import { formatShoppingPaymentRequestHistory } from "./shopping-payment-request";
import { fileToCompressedDataUrl } from "./music-bg";
import { assessMood } from "./mood-tracker";
import { settleCharWalletSchedule } from "./char-wallet";
import {
    splitLineTextMessages,
    shouldUseReplyApi,
    type LineTextMessage,
} from "./line-protocol";

export type LineInboxItem = {
    id: string;
    kind: "message" | "follow";
    userId: string;
    targetId: string;
    replyToken?: string;
    text: string;
    messageType: string;
    timestampMs: number;
    /** 圖片訊息的 LINE 訊息 id（向服務端取圖用） */
    messageId?: string;
};

type LinePollResponse = {
    ok?: boolean;
    items?: LineInboxItem[];
    config?: { ownerUserId: string | null; whitelist: string[]; queuePending: number };
    error?: string;
};

type LineSendResponse = {
    ok?: boolean;
    error?: string;
    message?: string;
};

const POLL_INTERVAL_MS = 5000;

function cleanText(text: unknown): string {
    return typeof text === "string" ? text.trim() : "";
}

function getMediaLabel(part: ParsedMessagePart): string {
    const data = part.mediaData || {};
    return cleanText(data.label)
        || cleanText(data.musicTitle)
        || cleanText(data.giftName)
        || cleanText(data.xiaohongshuTitle)
        || cleanText(part.content);
}

/** 富媒體 part 轉 LINE 文字（與微信 partToWeixinText 同一套轉法）。 */
function partToLineText(part: ParsedMessagePart, charName: string): string | null {
    const data = part.mediaData || {};
    const content = cleanText(part.content);
    if (!part.mediaType) return content || null;

    if (part.mediaType === "audio") {
        const label = getMediaLabel(part);
        return label ? `語音：${label}` : "發來一條語音";
    }
    if (part.mediaType === "image") {
        const label = getMediaLabel(part);
        return label ? `圖片：${label}` : "發來一張圖片";
    }
    if (part.mediaType === "video") {
        const label = getMediaLabel(part);
        return label ? `影片：${label}` : "發來一段影片";
    }
    if (part.mediaType === "location") {
        const label = getMediaLabel(part);
        return label ? `位置：${label}` : "發來一個位置";
    }
    if (part.mediaType === "sticker") {
        const label = getMediaLabel(part);
        return label ? `貼圖：${label}` : "發來一個貼圖";
    }
    if (part.mediaType === "music" || part.mediaType === "music_share") {
        const label = getMediaLabel(part);
        return label ? `音樂：${label}` : "分享了一首音樂";
    }
    if (part.mediaType === "gift") {
        const label = getMediaLabel(part);
        return label ? `禮物：${label}` : "送了一份禮物";
    }
    if (part.mediaType === "quote") {
        const quote = cleanText(data.quotePreview);
        return quote ? `引用「${quote}」：${content}` : content || null;
    }
    if (part.mediaType === "poke") {
        const sender = cleanText(data.pokeSender) || charName;
        const target = cleanText(data.pokeTarget) || "你";
        return `${sender === "我" ? charName : sender} 拍了拍 ${target}`;
    }
    if (part.mediaType === "voice_call") return `${charName}向你發起了語音通話`;
    if (part.mediaType === "video_call") return `${charName}向你發起了視訊通話`;
    if (part.mediaType === "accept_red_packet") return `${charName}領取了紅包`;
    if (part.mediaType === "decline_red_packet") return `${charName}退回了紅包`;
    if (part.mediaType === "accept_transfer") return `${charName}接受了轉賬`;
    if (part.mediaType === "decline_transfer") return `${charName}拒收了轉賬`;
    if (part.mediaType === "payment_request") return formatShoppingPaymentRequestHistory({
        amount: data.amount,
        amountLabel: data.paymentRequestAmountLabel,
        items: data.paymentRequestItems,
        itemsText: data.paymentRequestItemsText,
    });
    if (part.mediaType === "accept_payment_request") return `${charName}接受了代付`;
    if (part.mediaType === "decline_payment_request") return `${charName}拒絕了代付`;

    return content || null;
}

async function postLineAction(body: Record<string, unknown>): Promise<LineSendResponse> {
    const res = await fetch("/api/line", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    const text = await res.text().catch(() => "");
    try {
        return JSON.parse(text) as LineSendResponse;
    } catch {
        // 200 但內容讀不懂（收到一半）：不能當成做好了
        return { ok: false, error: text.slice(0, 200) || `http_${res.status}`, message: "回來的內容讀不出來，再試一次" };
    }
}

/** 送出 LINE 訊息：replyToken 新鮮時走免費 Reply API，否則走 Push API（計費）。 */
async function sendLineMessages(
    bot: LineBotConfig,
    item: LineInboxItem,
    messages: LineTextMessage[],
): Promise<void> {
    if (messages.length === 0) return;
    const ageMs = Date.now() - item.timestampMs;
    if (shouldUseReplyApi(ageMs, !!item.replyToken) && item.replyToken) {
        const res = await postLineAction({
            action: "send",
            mode: "reply",
            replyToken: item.replyToken,
            messages,
            token: bot.channelAccessToken,
        });
        if (res.ok) return;
        // replyToken 過期／已用過：改走 Push，不丟訊息。
        if (res.error !== "invalid_reply_token") {
            throw new Error(`LINE 回覆失敗: ${serverErrorText(res.error || res.message)}`);
        }
    }
    const pushRes = await postLineAction({
        action: "send",
        mode: "push",
        to: item.targetId,
        messages,
        token: bot.channelAccessToken,
    });
    if (!pushRes.ok) {
        throw new Error(`LINE 推送失敗: ${serverErrorText(pushRes.error || pushRes.message)}`);
    }
}

/** 伺服器說 Bot 對不上或還認不出來：帶著要怎麼補的說明 */
class LineDeniedError extends Error {
    constructor(message: string, readonly retry: boolean) { super(message); }
}

function parseLineDenied(text: string): LineDeniedError | null {
    try {
        const data = JSON.parse(text) as { error?: string; message?: string };
        if (!data.message || !/^line_(token_missing|token_mismatch|bot_unknown|verify_unavailable)$/.test(data.error || "")) return null;
        // 還認不出來和 LINE 暫時問不到，之後會自己好，輪詢不要停
        return new LineDeniedError(data.message, data.error === "line_bot_unknown" || data.error === "line_verify_unavailable");
    } catch {
        return null;
    }
}

async function pollLineInbox(channelAccessToken: string, signal?: AbortSignal): Promise<LinePollResponse> {
    const res = await fetch(`/api/line?action=poll&token=${encodeURIComponent(channelAccessToken)}`, { signal });
    if (!res.ok) {
        const text = await res.text().catch(() => "");
        const denied = parseLineDenied(text);
        if (denied) throw denied;
        throw new Error(serverErrorText(text.slice(0, 200), res.status));
    }
    return res.json() as Promise<LinePollResponse>;
}

/** 向服務端取 LINE 圖片並壓成 JPEG data URL；失敗回 null。 */
async function fetchLineImage(channelAccessToken: string, messageId: string): Promise<string | null> {
    try {
        const res = await fetch(`/api/line?action=content&id=${encodeURIComponent(messageId)}&token=${encodeURIComponent(channelAccessToken)}`);
        if (!res.ok) return null;
        const blob = await res.blob();
        if (!blob.type.startsWith("image/")) return null;
        return await fileToCompressedDataUrl(new File([blob], "line.jpg", { type: blob.type }), 1280, 0.8);
    } catch {
        return null;
    }
}

async function ackLineInboxItem(channelAccessToken: string, id: string, status: "done" | "failed", note?: string): Promise<boolean> {
    return postLineAction({ action: "ack", id, status, note, token: channelAccessToken }).then(res => !!res.ok, () => false);
}

/** 處理過、但「處理好了」沒送到伺服器的：再拿到同一則時只補回報，不重新生成、不重發 */
const handledItems = new Map<string, { status: "done" | "failed"; note?: string }>();

async function reportHandled(channelAccessToken: string, id: string, status: "done" | "failed", note?: string): Promise<void> {
    handledItems.set(id, { status, note });
    if (await ackLineInboxItem(channelAccessToken, id, status, note)) handledItems.delete(id);
}

/** 供設定頁讀取服務端擁有者／白名單（不含敏感值）。 */
export async function fetchLineServerConfig(channelAccessToken: string): Promise<{ ownerUserId: string | null; whitelist: string[]; queuePending: number } | null> {
    try {
        const res = await fetch(`/api/line?action=config&token=${encodeURIComponent(channelAccessToken)}`);
        if (!res.ok) return null;
        const data = await res.json() as { ok?: boolean; ownerUserId?: string | null; whitelist?: string[]; queuePending?: number };
        if (!data.ok) return null;
        return {
            ownerUserId: data.ownerUserId ?? null,
            whitelist: Array.isArray(data.whitelist) ? data.whitelist : [],
            queuePending: typeof data.queuePending === "number" ? data.queuePending : 0,
        };
    } catch {
        return null;
    }
}

/** 設定頁：把白名單寫回服務端。 */
export async function saveLineWhitelistRemote(channelAccessToken: string, whitelist: string[]): Promise<{ ok: boolean; message?: string }> {
    const res = await postLineAction({ action: "save-config", whitelist, token: channelAccessToken });
    return { ok: !!res.ok, message: res.message };
}

/** 設定頁：清除已鎖定的擁有者，下一位傳訊者會重新鎖定。 */
export async function resetLineOwnerRemote(channelAccessToken: string): Promise<{ ok: boolean; message?: string }> {
    const res = await postLineAction({ action: "reset-owner", token: channelAccessToken });
    return { ok: !!res.ok, message: res.message };
}

/** 已經在聊天裡提示過的失敗：往外丟只是要讓佇列記成「沒成功」 */
class LineReportedError extends Error {}

// ── 處理一則佇列裡的 LINE 訊息 ───────────────────────────────
async function handleIncomingLineMessage(
    bot: LineBotConfig,
    items: LineInboxItem[],
    signal: AbortSignal,
): Promise<void> {
    // 同一批連發的訊息只回一次：全部存進聊天，用最後一則的回覆權杖／對象回覆。
    const item = items[items.length - 1];
    if (!item) return;
    const incoming = items
        .map(entry => ({ entry, content: entry.kind === "follow" ? "[LINE] 我剛加你好友" : `[LINE] ${entry.text}`, image: null as string | null }))
        .filter(({ content }) => content.replace(/^\[LINE\]\s*/, "").trim().length > 0);
    if (incoming.length === 0) return;
    // 圖片先取回（取不到就維持文字描述）
    for (const one of incoming) {
        const { entry } = one;
        if (entry.kind !== "message" || entry.messageType !== "image" || !entry.messageId) continue;
        one.image = await fetchLineImage(bot.channelAccessToken, String(entry.messageId));
    }

    const session = createOrGetSession(bot.characterId);
    const history = loadChatMessages(session.id);

    try {
        // 1. 存入使用者訊息 → 通知 UI 重新整理
        const userMsgs = incoming.map(({ content, image: img }) => {
            if (img) {
                return pushChatMessage({ sessionId: session.id, role: "user", content: "", mediaType: "image", mediaData: { label: "LINE 傳來的照片" }, mediaUrl: img });
            }
            return pushChatMessage({ sessionId: session.id, role: "user", content });
        });
        notifyUI(session.id);

        // 2. 調 chat engine 生成（與手機內聊天同一條鏈路、同一份記憶）
        let rawReply: string;
        const toolMediaAttachments: MediaAttachment[] = [];
        window.dispatchEvent(new CustomEvent("line-generating", { detail: { sessionId: session.id, generating: true } }));
        try {
            rawReply = flattenCompletionResult(await generateChatCompletion(session, [...history, ...userMsgs], { appTags: ["chat", "text"], noCalls: true }, {
                onToolNotice: (notice) => {
                    pushChatMessage({ sessionId: session.id, role: "system", content: notice, mediaType: "tool_notice" });
                    notifyUI(session.id);
                },
                onToolExecution: (results) => {
                    for (const r of results) {
                        for (const att of r.mediaAttachments || []) {
                            toolMediaAttachments.push(att);
                            pushChatMessage({
                                sessionId: session.id,
                                role: "assistant",
                                content: att.title || "",
                                mediaType: "media_file",
                                mediaUrl: att.url,
                                mediaData: { fileType: att.type, fileName: att.title },
                            });
                        }
                    }
                    notifyUI(session.id);
                },
            }));
        } catch (err: unknown) {
            const errMsg = err instanceof Error ? err.message : String(err);
            pushBridgeNotice(session.id, `[LINE] AI 生成失敗: ${errMsg}`);
            throw new LineReportedError(errMsg);
        } finally {
            window.dispatchEvent(new CustomEvent("line-generating", { detail: { sessionId: session.id, generating: false } }));
        }

        // 3. 用 parseAIResponse 解析（和 chat-room／微信橋一致）
        const previousState = getLatestCharacterStateValues(bot.characterId);
        const parsedReply = parseAIResponse(rawReply, previousState);
        const { stateValues, freshStateValues, statusPanel, innerMonologue } = parsedReply;
        // 隔著世界的角色給不了真的錢：轉帳／紅包／代付卡不送出
        const parts = partsAllowedToSend(dropCrossWorldMoneyParts(parsedReply.parts, bot.characterId), bot.characterId, incoming.map(entry => entry.content));

        // 自定義狀態列渲染戳：不蓋的話 custom 模式下 [狀態列] 原文按 markdown 渲染，看著像掉格式（與微信橋一致）
        const statusRegionMode = statusPanel && isCustomStatusRegionActive(getStatusRegionConfig(session.id))
            ? ("custom" as const)
            : undefined;

        const sessions = loadChatSessions();
        const sess = sessions.find(s => s.id === session.id);
        const charName = sess?.alias || bot.nickname || "對方";

        const visibleParts: ParsedMessagePart[] = [];
        const lineTexts: string[] = [];
        for (const p of parts) {
            if (p.mediaType === "voice_call" || p.mediaType === "video_call") continue;
            if (p.mediaType === "accept_red_packet" || p.mediaType === "decline_red_packet"
                || p.mediaType === "accept_transfer" || p.mediaType === "decline_transfer"
                || p.mediaType === "accept_payment_request" || p.mediaType === "decline_payment_request") continue;
            if (p.mediaType === "poke") {
                const pokeSender = (p.mediaData?.pokeSender === "我" ? charName : p.mediaData?.pokeSender) || charName;
                const pokeTarget = p.mediaData?.pokeTarget || "你";
                pushChatMessage({
                    sessionId: session.id, role: "system",
                    content: `${pokeSender} 拍了拍 ${pokeTarget}`,
                    mediaType: "poke", mediaData: { pokeSender, pokeTarget },
                });
                lineTexts.push(`${pokeSender} 拍了拍 ${pokeTarget}`);
                continue;
            }
            visibleParts.push(p);
            const lineText = partToLineText(p, charName);
            if (lineText) lineTexts.push(lineText);
        }

        // 4. 逐條存入手機聊天記錄（和 chat-room 一模一樣，記憶互通就靠這裡）
        if (visibleParts.length === 0 && (statusPanel || innerMonologue)) {
            pushChatMessage({
                sessionId: session.id, role: "assistant", content: "",
                statusPanel, statusRegionMode, innerMonologue, stateValues: stateValues.length > 0 ? stateValues : undefined,
                freshStateValues,
            });
        } else {
            for (let i = 0; i < visibleParts.length; i++) {
                pushChatMessage({
                    sessionId: session.id, role: "assistant",
                    content: visibleParts[i].content,
                    mediaType: visibleParts[i].mediaType,
                    mediaData: visibleParts[i].mediaData,
                    statusPanel: i === 0 && statusPanel ? statusPanel : undefined,
                    statusRegionMode: i === 0 && statusPanel ? statusRegionMode : undefined,
                    innerMonologue: i === 0 && innerMonologue ? innerMonologue : undefined,
                    stateValues: i === 0 && stateValues.length > 0 ? stateValues : undefined,
                    freshStateValues: i === 0 ? freshStateValues : undefined,
                });
            }
        }
        notifyUI(session.id);
        // 與手機內私聊回覆後相同的背景收尾（心情、日程花費結算），各自有開關與節流
        settleChatMemory(bot.characterId);
        void assessMood(bot.characterId, session.id);
        void settleCharWalletSchedule(bot.characterId);

        // 5. 工具生成的媒體在 LINE 上只發文字描述（圖片本體已在手機聊天記錄裡）
        for (const att of toolMediaAttachments) {
            const label = att.title || (att.type === "image" ? "圖片" : att.type === "audio" ? "語音" : "檔案");
            lineTexts.push(`[${label}已發到手機聊天裡]`);
        }

        // 6. 發到 LINE
        const messages = splitLineTextMessages(lineTexts);
        if (messages.length === 0) return;
        // 等回覆的時候關掉了：回覆留在手機裡，不再傳出去
        if (signal.aborted) throw new LineReportedError("已停用，沒有傳出");
        try {
            await sendLineMessages(bot, item, messages);
        } catch (err: unknown) {
            const errMsg = err instanceof Error ? err.message : String(err);
            pushBridgeNotice(session.id, `[LINE 傳送] 失敗: ${errMsg.slice(0, 200)}`);
            throw new LineReportedError(errMsg);
        }
    } catch (outerErr: unknown) {
        if (outerErr instanceof LineReportedError) throw outerErr;
        const errMsg = outerErr instanceof Error ? outerErr.message : String(outerErr);
        pushBridgeNotice(session.id, `[LINE 橋接] 整體錯誤: ${errMsg}`);
        throw new LineReportedError(errMsg);
    }
}

/** 通知 chat-room 從 storage 重新載入訊息 */
function notifyUI(sessionId: string) {
    window.dispatchEvent(new CustomEvent("line-messages-updated", { detail: { sessionId } }));
}

/** 在聊天視窗中插入一條橋接狀態提示 */
function pushBridgeNotice(sessionId: string, text: string) {
    pushChatMessage({ sessionId, role: "system", content: text });
    notifyUI(sessionId);
}

// ── 單個 Bot 的輪詢主迴圈 ─────────────────────────────────────
/** 連發合併的最大間隔：同一個對象、前後兩則相差在這之內就併成一次回覆。 */
const LINE_BURST_GAP_MS = 30_000;
/** 一次最多併幾則，避免手機很久沒開、佇列積很多時一次塞太多進同一輪。 */
const LINE_BURST_MAX = 8;

/**
 * 把一次輪詢拿到的訊息分組：同一個對象、連續、間隔不超過 LINE_BURST_GAP_MS 的
 * 一般訊息併成一組；加好友事件自成一組。順序不變。
 */
export function groupLineBurst(items: LineInboxItem[]): LineInboxItem[][] {
    const groups: LineInboxItem[][] = [];
    for (const item of items) {
        const last = groups[groups.length - 1];
        const prev = last?.[last.length - 1];
        const canJoin = !!prev
            && item.kind === "message"
            && prev.kind === "message"
            && prev.targetId === item.targetId
            && prev.userId === item.userId
            && last.length < LINE_BURST_MAX
            && Math.abs(item.timestampMs - prev.timestampMs) <= LINE_BURST_GAP_MS;
        if (canJoin) last.push(item);
        else groups.push([item]);
    }
    return groups;
}

export async function runLineLoop(
    bot: LineBotConfig,
    signal: AbortSignal,
    onStatusChange: (status: "running" | "error", message?: string) => void,
): Promise<void> {
    let consecutiveErrors = 0;
    let waiting = false;
    onStatusChange("running");

    while (!signal.aborted) {
        try {
            const data = await pollLineInbox(bot.channelAccessToken, signal);
            if (signal.aborted) break;
            consecutiveErrors = 0;
            if (waiting) { waiting = false; onStatusChange("running"); }

            if (data.config) {
                saveLineServerConfig({
                    ownerUserId: data.config.ownerUserId,
                    whitelist: data.config.whitelist,
                    queuePending: data.config.queuePending,
                    updatedAt: new Date().toISOString(),
                });
            }

            if (data.items?.length) {
                // 只回一對一：以前排進來的群組訊息記成處理過，不進私聊、不生成、不回
                const direct = data.items.filter(item => item.targetId === item.userId);
                for (const item of data.items) if (item.targetId !== item.userId) await reportHandled(bot.channelAccessToken, item.id, "done", "群組訊息不回");
                const again = new Set(direct.filter(item => handledItems.has(item.id)).map(item => item.id));
                for (const item of direct) {
                    const handled = handledItems.get(item.id);
                    if (handled) await reportHandled(bot.channelAccessToken, item.id, handled.status, handled.note);
                }
                for (const group of groupLineBurst(direct.filter(item => !again.has(item.id)))) {
                    if (signal.aborted) break;
                    try {
                        await handleIncomingLineMessage(bot, group, signal);
                        for (const item of group) await reportHandled(bot.channelAccessToken, item.id, "done");
                    } catch (err) {
                        console.warn("[LineBridge] handleIncomingLineMessage error:", err);
                        const note = err instanceof Error ? err.message : String(err);
                        for (const item of group) await reportHandled(bot.channelAccessToken, item.id, "failed", note);
                    }
                }
            }
        } catch (err: unknown) {
            if (signal.aborted) break;
            const errMsg = err instanceof Error ? err.message : String(err);
            if (err instanceof LineDeniedError) {
                waiting = true;
                onStatusChange("error", errMsg);
                if (!err.retry) return;
            } else {
                consecutiveErrors++;
            }
            console.warn(`[LineBridge] poll error (${consecutiveErrors}):`, errMsg);

            if (consecutiveErrors >= 5) {
                onStatusChange("error", `連續請求失敗: ${errMsg}`);
                return;
            }
        }

        // 每 5 秒輪詢一次；手機切到後臺時瀏覽器會節流，回到前臺由 hook 重啟。
        await new Promise<void>(resolve => {
            const t = setTimeout(resolve, POLL_INTERVAL_MS);
            signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
        });
    }
}
