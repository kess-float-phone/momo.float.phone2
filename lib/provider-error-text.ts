// 廠商錯誤訊息可能是簡體、繁體或 OpenCC 轉過的寫法；比對關鍵字前先統一成同一種。
import { THINKING_REJECTED_TEXT, isThinkingRejection } from "./thinking-level";

const CHAR_MAP: Record<string, string> = {
    参: "參", 数: "數", 当: "當", 请: "請", 体: "體", 图: "圖", 视: "視", 觉: "覺",
    态: "態", 错: "錯", 误: "誤", 输: "輸", 内: "內", 无: "無", 识: "識",
    别: "別", 处: "處", 类: "類", 传: "傳", 链: "鏈",
};

const WORD_MAP: Array<[RegExp, string]> = [
    [/支持/g, "支援"],
    [/引數/g, "參數"],
    [/影象/g, "影像"],
    [/型別/g, "類型"],
];

export function normalizeProviderErrorText(text: string): string {
    let out = "";
    for (const ch of text) out += CHAR_MAP[ch] ?? ch;
    for (const [pattern, replacement] of WORD_MAP) out = out.replace(pattern, replacement);
    return out;
}

// ── 給使用者看的說明：發生什麼＋怎麼解決 ─────────────────
// 提到「API 設定」「影像生成 API」或「API 套用規則」的句子，畫面會接一顆「去設定」（見 components/ui/error-text.tsx）。

export const NO_API_MESSAGE = "還沒有可用的 API，先到「API 設定」加一組";
export const MISSING_API_KEY_MESSAGE = "這組 API 還沒填 API Key，到「API 設定」補上";
export const MISSING_API_URL_MESSAGE = "這組 API 還沒填 Base URL，到「API 設定」補上";
/** 這個 App 的角色全都隱藏了（設定 › 角色顯示） */
export const ALL_HIDDEN_MESSAGE = "這裡的角色都隱藏了，到「角色顯示」打開";
/** 上面已經有標題寫「角色都隱藏了」時用 */
export const SHOW_HIDDEN_MESSAGE = "到「角色顯示」打開，紀錄都還在";
export const BOUND_API_GONE_MESSAGE = "原本選的 API 已經刪掉了，到「API 套用規則」重選";

/** 對話引擎的錯誤把原文另外收在 rawMessage；要認代碼時讀這個。 */
export function rawErrorMessage(error: unknown): string {
    if (error && typeof error === "object" && typeof (error as { rawMessage?: unknown }).rawMessage === "string") {
        return (error as { rawMessage: string }).rawMessage;
    }
    return error instanceof Error ? error.message : String(error ?? "");
}

/** 句子裡指到哪一頁設定；沒指到就回傳 null。 */
export function settingsPageForMessage(text: string): "api" | "binding" | "data" | "imageGeneration" | "characterView" | null {
    if (text.includes("到「角色顯示」")) return "characterView";
    if (text.includes("到「資料管理」")) return "data";
    if (text.includes("「影像生成 API」")) return "imageGeneration";
    if (text.includes("「API 套用規則」")) return "binding";
    return text.includes("「API 設定」") ? "api" : null;
}

const MESSAGE_FIELD = /"(?:message|error|detail|msg)"\s*:\s*"((?:[^"\\]|\\.)*)/;
/** JSON 裡的說明欄位；被截斷、少了結尾引號的也拿得到 */
function messageIn(text: string): string | null {
    const start = text.indexOf("{");
    const found = start < 0 ? null : MESSAGE_FIELD.exec(text.slice(start));
    if (!found) return null;
    try { return String(JSON.parse(`"${found[1]}"`)); } catch { return found[1].replace(/\\(["\\])/g, "$1"); }
}

/** 廠商錯誤內容裡的說明文字（JSON 取 message，網頁不取）。中轉站把上游的錯整包塞進 message，一路取到最裡面，最多三層 */
function providerDetail(raw: string): string {
    let out = raw.replace(/^[^:：{<]*(?:錯誤|Error|status)\D{0,3}\d{3}\s*[:：]?\s*/i, "");
    if (raw.includes("{")) {
        out = messageIn(raw) ?? "";
        for (let depth = 1; depth < 3; depth += 1) {
            const inner = messageIn(out);
            if (!inner) break;
            out = inner;
        }
    }
    return /<[a-z!/]/i.test(out) ? "" : out.trim();
}

/** 認得的代碼翻成白話；不認得回 null */
function explainStatus(status: number, text: string): string | null {
    const tail = `（${status}）`;
    if (isThinkingRejection(status, text)) return `${THINKING_REJECTED_TEXT}${tail}`;
    if (/insufficient[_ ]?(?:quota|balance|user[_ ]quota|credit)|exceeded your current quota|credit balance|billing|餘額|餘额|余额|欠費|欠费|額度不足|额度不足/i.test(text) || status === 402) {
        return `帳號額度用完了，到服務商那邊儲值，或到「API 設定」換一組${tail}`;
    }
    if (/model[_ ]not[_ ]found|model\b.{0,80}(?:does not exist|not exist|not found|not supported|invalid)|models\/\S+ is not found|(?:invalid|unknown|no such) model|(?:找不到|不存在|無效).{0,12}模型|模型.{0,40}(?:不存在|無效|未找到|找不到)|no available channel|無可用渠道/i.test(text) && status !== 401) {
        return `找不到這個模型，到「API 設定」檢查模型名稱${tail}`;
    }
    if (/context[_ ]length|maximum context|too many tokens|prompt is too long|上下文.{0,8}(?:過長|超)/i.test(text) || status === 413) {
        return `這次內容太長，超過模型能讀的上限，換能讀更長的模型再試${tail}`;
    }
    if (status === 401 || /invalid[_ ]api[_ ]key|incorrect api key|api key not valid/i.test(text)) {
        return `API Key 不對或已失效，到「API 設定」重貼一次${tail}`;
    }
    if (status === 403) return `服務商不讓用：API Key 沒有權限，或所在地區沒開放；到「API 設定」換一組試試${tail}`;
    if (status === 404 || status === 405) return `Base URL 不對，到「API 設定」檢查，通常結尾是 /v1${tail}`;
    if (status === 429) return `請求太密或額度用完了，等一分鐘再試；還是不行就去服務商看額度${tail}`;
    if (status === 408 || status === 504 || status === 524) return `服務商太久沒回應，等一下再試${tail}`;
    if (status >= 500) return `服務商那邊暫時出錯，等一下再試${tail}`;
    return null;
}

/** 串流請求是不是被「這個服務不收串流」擋下（還沒開始寫、不算錢）。其他錯誤都不能自動改用一般請求再送，會多扣一次。 */
export function isStreamingUnsupportedError(error: unknown): boolean {
    const found = /API (?:Tool )?Stream (?:Error )?(\d{3})\b([\s\S]*)/.exec(rawErrorMessage(error));
    return !!found && isStreamRejection(Number(found[1]), found[2]);
}

/** 這個拒收跟串流有關嗎：內容太長、圖片、模型名稱這些錯，換傳法也沒用，只會多扣一次 */
export function isStreamRejection(status: number, text: string): boolean {
    if (![400, 404, 405, 415, 422, 501].includes(status)) return false;
    // 推理強度被拒：換傳法再送也一樣，只會多扣一次
    if (isThinkingRejection(status, text)) return false;
    return /stream|sse/i.test(text) || !/image|vision|圖片|图片|context|token|model|too long|過長|过长|太長/i.test(text);
}

/**
 * 把模型 API 的原始錯誤翻成一句白話。認不得就回傳 null，由呼叫方保留原文。
 * 認得的樣子：「API 錯誤 401: …」「API Error 401: …」「HTTP 401」與瀏覽器自己的連線錯誤。
 */
/** full：設定頁的測試連線用，服務商給的說明不截短 */
export function explainProviderError(error: unknown, full = false): string | null {
    const raw = rawErrorMessage(error);
    const name = error && typeof error === "object" && "name" in error ? String((error as { name?: unknown }).name) : "";
    if (!raw && !name) return null;
    // 已經是白話（自己拋的提示、翻過的句子）就不再翻
    if (settingsPageForMessage(raw)) return null;
    const text = normalizeProviderErrorText(raw);

    if (/API Key 為空/.test(text)) return MISSING_API_KEY_MESSAGE;
    if (/API 地址無效/.test(text)) return MISSING_API_URL_MESSAGE;

    const status = Number(/(?:Error|錯誤|HTTP|status)[^\d\n]{0,3}([1-5]\d{2})\b/i.exec(text)?.[1] ?? 0);
    if (status >= 400) {
        // 外層認不得：看中轉站寫的上游代碼
        const upstream = Number([...text.matchAll(/upstream\D{0,8}([45]\d{2})\b/gi)].at(-1)?.[1] ?? 0);
        const known = explainStatus(status, text) ?? (upstream && upstream !== status ? explainStatus(upstream, text) : null);
        if (known) return known;
        const detail = providerDetail(raw).replace(/\s+/g, " ");
        return `服務商拒絕了這次請求（${status}）${detail ? `：${!full && detail.length > 80 ? `${detail.slice(0, 80)}…` : detail}` : ""}`;
    }

    if (/blockReason:|finishReason[:=]\s*(?:content_filter|safety|prohibited|blocklist)|內容.{0,6}過濾/i.test(text)) return null;
    if (name === "AbortError" || name === "TimeoutError" || /超時|逾時|time(?:d)?[ -]?out|aborted/i.test(text)) return "等太久沒有回應，再試一次";
    if (/Failed to fetch|NetworkError|Network Error|Load failed|fetch failed|network connection was lost/i.test(text)) {
        return typeof navigator !== "undefined" && navigator.onLine === false
            ? "現在沒有網路，連上後再試"
            : "連不上服務商，先看網路；網路正常就到「API 設定」檢查 Base URL";
    }
    if (/Unexpected token|Unrecognized token|not valid JSON|JSON Parse error|JSON\.parse/i.test(text)) {
        return "這個網址回的不是 API 資料，到「API 設定」檢查 Base URL，通常結尾是 /v1";
    }
    if (/輸出被長度上限截斷/.test(text)) return "模型還沒寫到正文就碰到長度上限，再試一次；常發生就換模型";
    if (/返回了空內容|empty content|沒有解析到文本|沒有 body/i.test(text)) return "模型回了空白，再試一次；常發生就換模型";
    return null;
}
