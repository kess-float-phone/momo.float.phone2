/**
 * 思維鏈翻譯：呼叫繫結的「思維鏈翻譯 API」（未設定時回退全域性預設 API）
 * 把思考過程文本翻譯成簡體中文。帶記憶體級快取，避免重複請求計費。
 */
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { simpleLLMCall } from "./api-helpers";
import { NO_API_MESSAGE } from "./provider-error-text";

const TRANSLATE_INSTRUCTION = [
    "你是專業翻譯。把下面【待翻譯內容】裡的文字忠實翻譯成自然、地道的簡體中文。",
    "",
    "鐵律（最重要，違反即失敗）：",
    "- 這是「翻譯」，不是「改寫」「續寫」或「表演」。原文表達什麼意思，就譯成什麼意思，逐句對應。",
    "- 待翻譯內容往往是 AI 的分析性思考過程（例如「使用者發了張圖，我應該自然地回應……」）。必須照實翻譯這段分析本身，嚴禁把它演繹成角色的對白或內心戲，嚴禁新增原文沒有的情緒、動作、神態、語氣詞或臺詞（如「輕笑」「歪頭」「寶寶」之類原文沒寫的東西一律不許加）。",
    "- 只輸出譯文本身，不要複述以上要求，不刪減、不擴寫、不腦補、不解釋、不評論。",
    "",
    "表達要求：",
    "- 用自然的中文，避免明顯的翻譯腔（歐化句式），但不得為了「讀起來自然」而偏離、增刪原意。",
    "- 人名、稱呼、專有名詞沿用原文或上下文中已有的譯法，不要另起譯名。",
    "- 保留原有段落結構與 Markdown 格式（加粗、列表等）。",
].join("\n");

/** 把指令和原文合併成一條 user 訊息：有些模型對 system 服從度低，內聯更可靠 */
function buildTranslateUserMessage(text: string): string {
    return `${TRANSLATE_INSTRUCTION}\n\n【待翻譯內容】\n"""\n${text}\n"""`;
}

const cache = new Map<string, string>();
const CACHE_MAX = 50;

export async function translateReasoningText(
    text: string,
    options?: { signal?: AbortSignal },
): Promise<{ content?: string; error?: string }> {
    const trimmed = (text || "").trim();
    if (!trimmed) return { error: "沒有可翻譯的內容" };

    const cached = cache.get(trimmed);
    if (cached) return { content: cached };

    const apiConfig = resolveAuxiliaryApiConfig("reasoningTranslateApiConfigId");
    if (!apiConfig) {
        return { error: NO_API_MESSAGE };
    }

    // 預設 90 秒超時，避免請求掛死導致呼叫方一直處於「翻譯中」狀態
    const controller = options?.signal ? null : new AbortController();
    const timer = controller ? setTimeout(() => controller.abort(), 90_000) : null;
    try {
        const result = await simpleLLMCall(apiConfig, [
            { role: "user", content: buildTranslateUserMessage(trimmed) },
        ], { temperature: 0.2, signal: options?.signal ?? controller?.signal });

        if (!result.content?.trim()) {
            return { error: result.error || "翻譯失敗，請重試" };
        }

        if (cache.size >= CACHE_MAX) {
            const oldest = cache.keys().next().value;
            if (oldest !== undefined) cache.delete(oldest);
        }
        cache.set(trimmed, result.content.trim());
        return { content: result.content.trim() };
    } catch (e) {
        if (controller?.signal.aborted) return { error: "翻譯超時，請重試" };
        return { error: e instanceof Error ? e.message : "翻譯失敗，請重試" };
    } finally {
        if (timer) clearTimeout(timer);
    }
}
