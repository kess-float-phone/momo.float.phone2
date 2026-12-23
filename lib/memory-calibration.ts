// lib/memory-calibration.ts
// 對話校準：使用者用一句話說哪裡記錯了，模型只改寫那一條記憶。
// - 用「記憶總結」的 API（跟整理記憶同一個設定）
// - 只改那一條的內容，不新增、不刪除其他記憶；先給使用者看原本和改寫後的，確認了才存
// - 存的時候把原本的內容留在 calibrations 紀錄裡，記憶庫可以復原上一次校準
// 這裡是純函式：提示詞、解析結果、套用到記憶上。

import type { MemoryEntry } from "./memory-types";

/** 改寫後最多幾個字（跟手動編輯的上限差不多） */
export const CALIBRATION_MAX_CHARS = 600;
/** 使用者的說明最多幾個字 */
export const CALIBRATION_NOTE_MAX_CHARS = 300;

export function buildCalibrationPrompt(input: {
    characterName: string;
    content: string;
    dateLabel?: string;
    note: string;
}): string {
    return [
        `你是${input.characterName}。下面是我記得的一件事，對方說這條記得不對，請照對方說的改寫這一條。`,
        "",
        `我原本記得的${input.dateLabel ? `（${input.dateLabel}）` : ""}：`,
        input.content.trim(),
        "",
        "對方說：",
        input.note.trim(),
        "",
        "要求：",
        "- 只改對方指出的地方，其他照原本的寫法保留；口吻跟原本一樣",
        "- 對方給了日期就寫進去；不要編造對方沒說、原本也沒有的事",
        "- 只輸出改寫後的那一條記憶，不要解釋、不要引號或程式碼框",
    ].join("\n");
}

/** 模型回的改寫結果；拿掉程式碼框、引號與「改寫後：」這類開頭。空的或太長回傳 null */
export function parseCalibrationResult(text: string | null | undefined): string | null {
    if (!text) return null;
    let result = text.trim()
        .replace(/^```[a-z]*\s*/i, "").replace(/\s*```$/, "")
        .trim();
    try {
        const data = JSON.parse(result) as unknown;
        if (data && typeof data === "object" && typeof (data as { content?: unknown }).content === "string") result = (data as { content: string }).content;
        else if (typeof data === "string") result = data;
    } catch { /* 不是 JSON，照文字 */ }
    result = result.trim()
        .replace(/^(改寫後|改寫|修正後|新的記憶)\s*[:：]\s*/, "")
        .replace(/^[「『"“]([\s\S]*)[」』"”]$/, "$1")
        .trim();
    if (!result || result.length > CALIBRATION_MAX_CHARS) return null;
    return result;
}

/** 套用校準：換內容、記下原本的內容與使用者的說明。embedding 傳新的（算不出來就傳 undefined，照關鍵字想起） */
export function applyCalibration(entry: MemoryEntry, content: string, note: string, nowIso: string, embedding: number[] | undefined): MemoryEntry {
    const origin = String(entry.metadata?.origin ?? "");
    const manual = origin === "user_manual" || entry.id.includes("_manual_");
    const history = Array.isArray(entry.metadata?.calibrations) ? entry.metadata.calibrations as unknown[] : [];
    return {
        ...entry,
        content,
        embedding,
        updatedAt: nowIso,
        metadata: {
            ...(entry.metadata ?? {}),
            // 改過的記憶自動清理時不刪（跟手動編輯同一個標記）
            origin: manual ? "user_manual" : "user_edited",
            editedByUser: true,
            calibrations: [...history, { at: nowIso, from: entry.content, note: note.slice(0, CALIBRATION_NOTE_MAX_CHARS) }].slice(-10),
        },
    };
}
