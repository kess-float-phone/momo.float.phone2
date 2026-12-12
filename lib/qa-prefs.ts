// ── 工坊可調偏好（葉子模組，避免迴圈依賴）─────────────
// 單頁讀取字元數：答疑文件翻頁、本機內容/創作指南翻頁、倉庫檔案單次讀取共用。
// localStorage 鍵 ai_phone_qa_page_chars 覆蓋（調參/測試用）。

export const QA_DEFAULT_PAGE_CHARS = 90_000;
export const QA_PAGE_CHARS_MIN = 2_000;
export const QA_PAGE_CHARS_MAX = 100_000;

export function getQaPageChars(): number {
    try {
        const raw = Number(localStorage.getItem("ai_phone_qa_page_chars"));
        if (Number.isFinite(raw) && raw >= QA_PAGE_CHARS_MIN && raw <= QA_PAGE_CHARS_MAX) return Math.floor(raw);
    } catch {
        // ignore
    }
    return QA_DEFAULT_PAGE_CHARS;
}

/** 設定單頁讀取字元數（null = 恢復預設） */
export function setQaPageChars(chars: number | null): void {
    try {
        if (chars == null) localStorage.removeItem("ai_phone_qa_page_chars");
        else {
            const clamped = Math.min(QA_PAGE_CHARS_MAX, Math.max(QA_PAGE_CHARS_MIN, Math.floor(chars)));
            localStorage.setItem("ai_phone_qa_page_chars", String(clamped));
        }
    } catch {
        // ignore
    }
}

// 單次最大輸出 token（物理護欄）：設定後工坊每次請求帶 max_tokens，超長輸出被服務端
// 安全截斷而不是把連線拖崩；引擎會把該預算寫進系統提示，並在截斷後自動續接。
// 預設 16000；存 "0" 表示使用者顯式選擇不傳該引數（相容不支援 max_tokens 的模型/中轉）。
// localStorage 鍵 ai_phone_qa_max_output_tokens 覆蓋（調參/測試用）。
export const QA_DEFAULT_MAX_OUTPUT_TOKENS = 16_000;
export const QA_MAX_OUTPUT_TOKENS_MIN = 256;
export const QA_MAX_OUTPUT_TOKENS_MAX = 1_000_000;

export function getQaMaxOutputTokens(): number | null {
    try {
        const stored = localStorage.getItem("ai_phone_qa_max_output_tokens");
        if (stored === "0") return null; // 顯式不傳
        const raw = Number(stored);
        if (Number.isFinite(raw) && raw >= QA_MAX_OUTPUT_TOKENS_MIN && raw <= QA_MAX_OUTPUT_TOKENS_MAX) return Math.floor(raw);
    } catch {
        // ignore
    }
    return QA_DEFAULT_MAX_OUTPUT_TOKENS;
}

/** 設定單次最大輸出 token：null = 恢復預設；0 = 顯式不傳該引數 */
export function setQaMaxOutputTokens(tokens: number | null): void {
    try {
        if (tokens == null) localStorage.removeItem("ai_phone_qa_max_output_tokens");
        else if (tokens === 0) localStorage.setItem("ai_phone_qa_max_output_tokens", "0");
        else {
            const clamped = Math.min(QA_MAX_OUTPUT_TOKENS_MAX, Math.max(QA_MAX_OUTPUT_TOKENS_MIN, Math.floor(tokens)));
            localStorage.setItem("ai_phone_qa_max_output_tokens", String(clamped));
        }
    } catch {
        // ignore
    }
}

// 單輪工具呼叫上限：一次提問裡 agent 最多連續執行多少輪工具，用完提示「回覆繼續」。
// localStorage 鍵 ai_phone_qa_max_rounds 覆蓋（調參/測試用）。
export const QA_DEFAULT_MAX_ROUNDS = 20;
export const QA_MAX_ROUNDS_MIN = 1;
export const QA_MAX_ROUNDS_MAX = 50;

export function getQaMaxRounds(): number {
    try {
        const raw = Number(localStorage.getItem("ai_phone_qa_max_rounds"));
        if (Number.isFinite(raw) && raw >= QA_MAX_ROUNDS_MIN && raw <= QA_MAX_ROUNDS_MAX) return Math.floor(raw);
    } catch {
        // ignore
    }
    return QA_DEFAULT_MAX_ROUNDS;
}

/** 設定單輪工具呼叫上限（null = 恢復預設） */
export function setQaMaxRounds(rounds: number | null): void {
    try {
        if (rounds == null) localStorage.removeItem("ai_phone_qa_max_rounds");
        else {
            const clamped = Math.min(QA_MAX_ROUNDS_MAX, Math.max(QA_MAX_ROUNDS_MIN, Math.floor(rounds)));
            localStorage.setItem("ai_phone_qa_max_rounds", String(clamped));
        }
    } catch {
        // ignore
    }
}
