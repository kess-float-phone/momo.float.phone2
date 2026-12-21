// lib/line-protocol.ts
// LINE Messaging API 純協議邏輯：簽名驗證、事件解析、文字切分、回覆／推送 payload、白名單判定。
// 零依賴（只用全域 crypto.subtle），服務端 route 與手機端 bridge 共用，可直接在 Node 測試。
// 依據：LINE Developers 官方文件（verify-webhook-signature、Messaging API reference）。
// 關鍵契約：
// - 簽名 = base64(HMAC-SHA256(原始請求 body, channel secret))，放 x-line-signature。
//   驗證必須用收到的原始位元組，解析／重排 JSON 後再算一定失敗。
// - replyToken 只能用一次、必須在收到 webhook 後 1 分鐘內用；Reply API 免費不計額度。
// - 超過 1 分鐘只能走 Push API（按人頭計費，台灣 Light 方案每月免費 200 則）。

export type LineEventType =
    | "message" | "follow" | "unfollow" | "join" | "leave"
    | "memberJoined" | "memberLeft" | "postback" | "beacon"
    | "accountLink" | "things" | "unsend" | "videoPlayComplete" | "unknown";

export type LineSource = {
    type: "user" | "group" | "room";
    userId?: string;
    groupId?: string;
    roomId?: string;
};

export type LineMessage = {
    id?: string;
    type?: string;
    text?: string;
    quoteToken?: string;
};

export type LineEvent = {
    type: LineEventType;
    mode?: string;
    timestamp?: number;
    source?: LineSource;
    replyToken?: string;
    message?: LineMessage;
    webhookEventId?: string;
    deliveryContext?: { isRedelivery?: boolean };
};

export type ParsedLineEvent = {
    /** 去重用 ID：webhookEventId，缺失時以 replyToken＋時間戳合成。 */
    id: string;
    /** message：要回覆的訊息；follow：剛加好友；ignore：其他事件不處理。 */
    kind: "message" | "follow" | "ignore";
    /** 傳訊者 userId（群組／聊天室取 source.userId）。 */
    userId: string;
    /** 回覆目標：1:1 為 userId；群組／聊天室為 groupId／roomId（Push 用）。 */
    targetId: string;
    replyToken?: string;
    /** 文字內容；非文字訊息為佔位描述。 */
    text: string;
    messageType: string;
    timestampMs: number;
    raw: LineEvent;
};

export type LineTextMessage = { type: "text"; text: string };

export const LINE_TEXT_MAX = 5000;
export const LINE_MESSAGES_MAX = 5;
/** replyToken 有效窗口：官方說 1 分鐘，留 15 秒餘裕。 */
export const LINE_REPLY_TOKEN_MAX_AGE_MS = 45_000;
/** 文字訊息佔位描述（v1 只回文字，富媒體轉文字描述）。 */
const NON_TEXT_PLACEHOLDERS: Record<string, string> = {
    image: "[對方發來一張圖片]",
    video: "[對方發來一段影片]",
    audio: "[對方發來一段語音]",
    file: "[對方發來一個檔案]",
    location: "[對方發來一個位置]",
    sticker: "[對方發來一個貼圖]",
};

/** 驗證 x-line-signature：HMAC-SHA256（原始 body，channel secret 作 key），base64，比對用 constant-time。 */
export async function verifyLineSignature(
    rawBody: string | Buffer,
    channelSecret: string,
    signature: string | null | undefined,
): Promise<boolean> {
    if (!signature || !channelSecret) return false;
    try {
        const data = typeof rawBody === "string"
            ? new TextEncoder().encode(rawBody)
            : (rawBody as Buffer);
        const key = await crypto.subtle.importKey(
            "raw",
            new TextEncoder().encode(channelSecret),
            { name: "HMAC", hash: "SHA-256" },
            false,
            ["sign"],
        );
        const mac = await crypto.subtle.sign("HMAC", key, data as BufferSource);
        const expected = base64Encode(new Uint8Array(mac));
        if (expected.length !== signature.length) return false;
        let diff = 0;
        for (let i = 0; i < expected.length; i++) {
            diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
        }
        return diff === 0;
    } catch {
        return false;
    }
}

function base64Encode(bytes: Uint8Array): string {
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
}

function cleanText(text: unknown): string {
    return typeof text === "string" ? text.trim() : "";
}

/** 解析 webhook body（已驗簽後才呼叫）：只留 message／follow，其餘事件標 ignore。 */
export function parseLineWebhookBody(body: unknown): { destination?: string; events: ParsedLineEvent[] } {
    if (!body || typeof body !== "object") return { events: [] };
    const raw = body as { destination?: unknown; events?: unknown };
    const destination = typeof raw.destination === "string" ? raw.destination : undefined;
    const list = Array.isArray(raw.events) ? raw.events : [];
    const events: ParsedLineEvent[] = [];
    for (const item of list) {
        const parsed = parseLineEvent(item);
        if (parsed) events.push(parsed);
    }
    return { destination, events };
}

export function parseLineEvent(item: unknown): ParsedLineEvent | null {
    if (!item || typeof item !== "object") return null;
    const ev = item as LineEvent;
    const source = ev.source && typeof ev.source === "object" ? ev.source : undefined;
    const userId = cleanText(source?.userId);
    if (!userId) return null;
    const type = typeof ev.type === "string" ? ev.type : "unknown";
    const timestampMs = typeof ev.timestamp === "number" ? ev.timestamp : Date.now();
    const targetId = source?.type === "group" && source.groupId
        ? source.groupId
        : source?.type === "room" && source.roomId
            ? source.roomId
            : userId;
    const id = cleanText(ev.webhookEventId)
        || `${timestampMs}-${cleanText(ev.replyToken) || userId}`;
    const replyToken = cleanText(ev.replyToken) || undefined;

    if (type === "follow") {
        return { id, kind: "follow", userId, targetId, replyToken, text: "", messageType: "follow", timestampMs, raw: ev };
    }
    if (type !== "message") {
        return { id, kind: "ignore", userId, targetId, replyToken, text: "", messageType: type, timestampMs, raw: ev };
    }
    const msg = ev.message && typeof ev.message === "object" ? ev.message : undefined;
    const messageType = typeof msg?.type === "string" ? msg.type : "unknown";
    let text: string;
    if (messageType === "text") {
        text = cleanText(msg?.text);
        if (!text) return null;
    } else if (messageType === "sticker") {
        text = describeSticker(msg);
    } else {
        text = NON_TEXT_PLACEHOLDERS[messageType] || "[對方發來一則訊息]";
    }
    return { id, kind: "message", userId, targetId, replyToken, text, messageType, timestampMs, raw: ev };
}

// ── 白名單 ────────────────────────────────────────────────────
export type LineOwnerState = {
    /** 已鎖定的擁有者 userId；null 表示尚未鎖定。 */
    ownerUserId: string | null;
    /** 擁有者之外的額外允許名單。 */
    whitelist: string[];
};

/**
 * 傳訊者是否允許。
 * - 環境變數 LINE_OWNER_USER_ID（若設定）優先於資料庫鎖定值。
 * - 已鎖定：只有擁有者本人或白名單內的人能用。
 * - 未鎖定：先放行，route 會把第一位傳訊者鎖為擁有者。
 */
export function isLineSenderAllowed(
    senderUserId: string,
    owner: LineOwnerState,
    envOwnerUserId?: string | null,
): boolean {
    const effectiveOwner = cleanText(envOwnerUserId) || owner.ownerUserId;
    if (!effectiveOwner) return true;
    if (senderUserId === effectiveOwner) return true;
    return owner.whitelist.includes(senderUserId);
}

/** 是否該把這位傳訊者自動鎖為擁有者（未鎖定、且無環境變數指定時）。 */
export function shouldAutoLockOwner(
    owner: LineOwnerState,
    envOwnerUserId?: string | null,
): boolean {
    return !cleanText(envOwnerUserId) && !owner.ownerUserId;
}

// ── 回覆／推送 ────────────────────────────────────────────────
/** 事件發生至今是否還能用 replyToken（1 分鐘窗口，留餘裕）。 */
export function shouldUseReplyApi(eventAgeMs: number, hasReplyToken: boolean): boolean {
    return hasReplyToken && eventAgeMs >= 0 && eventAgeMs <= LINE_REPLY_TOKEN_MAX_AGE_MS;
}

/** 把多段文字切成 LINE 文字訊息：每則 ≤5000 字（按字元切，不拆代理對）、每次呼叫 ≤5 則。超出的捨棄並在最後一則註明。 */
export function splitLineTextMessages(texts: string[]): LineTextMessage[] {
    const out: LineTextMessage[] = [];
    for (const raw of texts) {
        const clean = (raw ?? "").trim();
        if (!clean) continue;
        const chars = Array.from(clean);
        for (let i = 0; i < chars.length; i += LINE_TEXT_MAX) {
            out.push({ type: "text", text: chars.slice(i, i + LINE_TEXT_MAX).join("") });
        }
    }
    if (out.length > LINE_MESSAGES_MAX) {
        const kept = out.slice(0, LINE_MESSAGES_MAX);
        const last = kept[kept.length - 1];
        if (last && !last.text.endsWith("……")) {
            kept[kept.length - 1] = { type: "text", text: `${last.text}……（後面還有，太長了先說到這裡）` };
        }
        return kept;
    }
    return out;
}

export function buildReplyPayload(replyToken: string, messages: LineTextMessage[]): { replyToken: string; messages: LineTextMessage[] } {
    return { replyToken, messages };
}

export function buildPushPayload(to: string, messages: LineTextMessage[]): { to: string; messages: LineTextMessage[] } {
    return { to, messages };
}

/**
 * 貼圖轉成角色看得懂的文字：訊息貼圖帶使用者輸入的字，一般貼圖帶 LINE 給的關鍵字
 * （最多 15 個、每次隨機，官方標為實驗性欄位，可能沒有）。都沒有就用原本的佔位字。
 */
export function describeSticker(msg: Record<string, unknown> | undefined): string {
    const stickerText = typeof msg?.text === "string" ? msg.text.replace(/\s+/g, " ").trim().slice(0, 100) : "";
    const keywords = Array.isArray(msg?.keywords)
        ? msg.keywords.filter((k): k is string => typeof k === "string" && k.trim().length > 0).slice(0, 6)
        : [];
    if (stickerText) return `[對方發來一個貼圖，上面寫著：${stickerText}]`;
    if (keywords.length) return `[對方發來一個貼圖，表達的感覺：${keywords.join("、")}]`;
    return NON_TEXT_PLACEHOLDERS.sticker || "[對方發來一個貼圖]";
}
