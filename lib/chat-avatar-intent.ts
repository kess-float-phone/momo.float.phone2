import type { ChatMessage } from "./chat-storage";

const AVATAR_INTENT_PATTERNS = [
    /(?:換|改|設定|設成|設為|用作|當作|作為|換上).{0,8}(?:頭像|頭圖)/i,
    /(?:頭像|頭圖).{0,8}(?:換|改|設定|設成|設為|用這張|用這個|用它)/i,
    /(?:給你|你|把這張|這張|這個|它).{0,10}(?:當|做|換成|設為|用作|作為|換上).{0,6}(?:頭像|頭圖)/i,
    /(?:這張|這個|它).{0,8}(?:適合|很配).{0,6}(?:你).{0,6}(?:頭像|頭圖)/i,
];

const AVATAR_DECISION_RE = /[\[【]\s*(?:接受|拒絕)頭像推薦\s*[\]】]/g;
const AVATAR_DECISION_PLACEHOLDER_PREFIX = "\uE10Aai_phone_avatar_decision_";
const AVATAR_DECISION_PLACEHOLDER_SUFFIX = "_\uE10B";
const AVATAR_INTENT_LOOKBACK_MESSAGES = 12;
const AVATAR_INTENT_LOOKBACK_MS = 30 * 60 * 1000;

function isAvatarChangeIntent(text: string): boolean {
    const normalized = text.replace(/\s+/g, "").trim();
    if (!normalized) return false;
    // “我換頭像了”是在告知自己的變化，不應誤判成要求角色換頭像。
    const describesOwnAvatar = /^(?:我|使用者).{0,8}(?:剛|已經|又)?(?:換|改|設定).{0,5}(?:頭像|頭圖)/i.test(normalized);
    const directsOtherToChange = /(?:給你|幫你|讓你|你也|你要不要|你該|你應該|對方|TA|char).{0,10}(?:換|改|設定|用|當).{0,6}(?:頭像|頭圖)/i.test(normalized)
        || /(?:把這張|這張|這個|它).{0,10}(?:換成|設為|用作|作為|當作).{0,6}(?:頭像|頭圖)/i.test(normalized);
    if (describesOwnAvatar && !directsOtherToChange) return false;
    return AVATAR_INTENT_PATTERNS.some(pattern => pattern.test(normalized));
}

function isUserImage(message: ChatMessage): boolean {
    return message.role === "user"
        && Boolean(message.mediaUrl)
        && (message.mediaType === "image"
            || (message.mediaType === "media_file" && message.mediaData?.fileType === "image"));
}

function unresolvedImageForCharacter(message: ChatMessage, characterId?: string): boolean {
    if (!isUserImage(message)) return false;
    if (message.mediaData?.avatarRecommendationForCharacterId
        && message.mediaData.avatarRecommendationForCharacterId !== characterId) return false;
    return message.mediaData?.avatarRecommendationStatus !== "accepted"
        && message.mediaData?.avatarRecommendationStatus !== "declined";
}

function isRecentEnough(image: ChatMessage, reference: ChatMessage): boolean {
    const imageTime = Date.parse(image.createdAt);
    const referenceTime = Date.parse(reference.createdAt);
    if (!Number.isFinite(imageTime) || !Number.isFinite(referenceTime)) return true;
    return referenceTime - imageTime <= AVATAR_INTENT_LOOKBACK_MS;
}

/**
 * 識別最近一次使用者換頭像意圖，並配對最近的真實相簿圖片。
 *
 * 構造 prompt 時歷史以使用者訊息結尾；角色回覆落庫後歷史會以 assistant 結尾。
 * 這裡會先跳過最新一批 assistant 氣泡，再讀取它前面的使用者輪次。若圖片發出後
 * 自動觸發過一次回覆、使用者才補一句“把剛才那張換成頭像”，也允許跨一個回覆批次
 * 向前找圖，但最多回看 12 條、30 分鐘，避免誤用舊圖。
 */
export function findUserAvatarChangeIntent(
    history: ChatMessage[],
    sessionId: string,
    characterId?: string,
): { image: ChatMessage; intentText: string } | null {
    const sessionMessages = history.filter(message => message.sessionId === sessionId);
    if (sessionMessages.length === 0) return null;

    // resolvePendingAvatarRecommendation 在角色訊息已經入快取後呼叫。跳過同一回覆批次
    // 的尾部氣泡，才能重新看到觸發這次回覆的使用者輸入。
    let endExclusive = sessionMessages.length;
    const trailing = sessionMessages[endExclusive - 1];
    if (trailing?.role === "assistant") {
        const trailingBatchId = trailing.responseBatchId;
        const trailingRaw = trailing.rawResponseText;
        while (endExclusive > 0) {
            const message = sessionMessages[endExclusive - 1];
            if (message.role !== "assistant") break;
            if (trailingBatchId && message.responseBatchId && message.responseBatchId !== trailingBatchId) break;
            if (!trailingBatchId && trailingRaw && message.rawResponseText && message.rawResponseText !== trailingRaw) break;
            endExclusive -= 1;
        }
    }

    const currentTurn: ChatMessage[] = [];
    let currentTurnStart = endExclusive;
    for (let index = endExclusive - 1; index >= 0; index -= 1) {
        const message = sessionMessages[index];
        if (message.role === "assistant") break;
        currentTurnStart = index;
        if (message.role === "user") currentTurn.unshift(message);
    }
    if (currentTurn.length === 0) return null;

    const intentText = currentTurn
        .flatMap(message => [message.content, message.mediaData?.label])
        .filter((value): value is string => Boolean(value?.trim()))
        .join("\n");
    if (!isAvatarChangeIntent(intentText)) return null;

    let image = [...currentTurn].reverse().find(message => unresolvedImageForCharacter(message, characterId));
    if (!image) {
        const reference = currentTurn[currentTurn.length - 1];
        const lookbackStart = Math.max(0, currentTurnStart - AVATAR_INTENT_LOOKBACK_MESSAGES);
        for (let index = currentTurnStart - 1; index >= lookbackStart; index -= 1) {
            const candidate = sessionMessages[index];
            if (!unresolvedImageForCharacter(candidate, characterId)) continue;
            if (!isRecentEnough(candidate, reference)) break;
            image = candidate;
            break;
        }
    }
    if (!image) return null;

    return { image, intentText };
}

/** 使用者正則可以清理方括號標籤；先佔位、執行正則後再恢復頭像控制標記。 */
export function applyWithProtectedAvatarDecisionMarkers(
    text: string,
    transform: (protectedText: string) => string,
): string {
    const markers: string[] = [];
    const protectedText = text.replace(AVATAR_DECISION_RE, marker => {
        const index = markers.push(marker) - 1;
        return `${AVATAR_DECISION_PLACEHOLDER_PREFIX}${index}${AVATAR_DECISION_PLACEHOLDER_SUFFIX}`;
    });
    const transformed = transform(protectedText);
    if (markers.length === 0) return transformed;
    const placeholderRe = new RegExp(`${AVATAR_DECISION_PLACEHOLDER_PREFIX}(\\d+)${AVATAR_DECISION_PLACEHOLDER_SUFFIX}`, "g");
    return transformed.replace(placeholderRe, (_placeholder, rawIndex: string) => markers[Number(rawIndex)] || "");
}

/** 模型偶爾漏寫控制標記時，依據自然回覆做保守兜底；拒絕詞永遠優先。 */
export function inferAvatarDecisionFromReply(text: string): "accepted" | "declined" | null {
    const normalized = text.replace(/\s+/g, "").trim();
    if (!normalized) return null;
    if (/[\[【]\s*拒絕頭像推薦\s*[\]】]/.test(normalized)) return "declined";
    if (/[\[【]\s*接受頭像推薦\s*[\]】]/.test(normalized)) return "accepted";
    if (/(?:不想|不願|不要|不用|別|不換|算了|拒絕|還是算了).{0,10}(?:頭像|這張|照片|圖片|它)?/.test(normalized)
        || /(?:頭像|這張|照片|圖片|它).{0,10}(?:不想|不願|不要|不用|不換|算了|拒絕)/.test(normalized)) {
        return "declined";
    }
    if (/(?:就用|換上|換成|設成|設為|當作頭像|用作頭像|收下|採用).{0,10}(?:這張|照片|圖片|它|頭像)?/.test(normalized)
        || /(?:這張|照片|圖片|它).{0,12}(?:就用|換上|換成|設成|設為|當頭像|收下|採用)/.test(normalized)) {
        return "accepted";
    }
    return null;
}
