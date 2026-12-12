// lib/brief-persona.ts
// 簡量版人設生成：把角色完整設定壓縮成 100~200 字簡介，
// 注入到同世界有關係角色的「角色關係」marker 中（見 character-world-storage）。
//
// 與生成配角同理，刻意不走預設系統組裝（simpleLLMCall + 程式碼手動組提示詞）：
// 這是結構化壓縮任務，使用者聊天預設的角色扮演指令/正則會汙染輸出。
// API 配置沿用角色的聊天繫結（只取 config，不取預設/正則）。
//
// 注意：本模組只負責「生成文本」，不直接寫角色儲存——角色編輯器把簡介當作
// 普通表單欄位隨 SAVE 持久化，避免與編輯器記憶體狀態互相覆寫。

import { simpleLLMCall } from "./api-helpers";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";
import type { Character } from "./character-types";

/** 按傳入的角色資料（可以是編輯器裡未儲存的表單態）生成簡量人設文本。失敗拋錯（含使用者可讀資訊）。 */
export async function generateBriefPersonaText(character: Character): Promise<string> {
    if (!character.persona?.trim() && !character.personality?.trim()) {
        throw new Error("角色還沒有設定內容，先填寫人設再生成簡介。");
    }

    const bindings = loadBindingConfig();
    const slot = resolveBinding(bindings, character.id, "chat");
    if (!slot.apiConfigId) throw new Error("尚未繫結 API 配置，請先在繫結設定中配置。");
    const apiConfig = loadApiConfigs().find(c => c.id === slot.apiConfigId);
    if (!apiConfig) throw new Error("繫結的 API 配置不存在。");

    const name = character.name?.trim() || "該角色";
    const systemPrompt = [
        `你是角色檔案助手。以下是角色「${name}」的完整設定，請為TA寫一段「簡量版人設」。`,
        "它會被注入到同一世界觀中與TA有關係的其他角色的上下文裡，幫助他們在提及、轉述或與TA互動時保持TA的人設一致。",
        "",
        `【角色設定】\n${character.persona?.trim() || "（暫無）"}`,
        ...(character.personality?.trim() ? ["", `【性格】\n${character.personality.trim()}`] : []),
        "",
        "要求：",
        "- 第三人稱，100~200 字",
        "- 概括：身份背景、性格核心、說話方式與外在氣質、與人相處時的顯著特徵",
        "- 只寫別人可感知的資訊；不要洩露只有TA自己知道的秘密設定、內心隱情或劇情伏筆",
        "- 只輸出簡介正文，不要標題、引號或任何額外說明",
    ].join("\n");

    const result = await simpleLLMCall(
        apiConfig,
        [
            { role: "system", content: systemPrompt },
            { role: "user", content: `請為「${name}」生成簡量版人設。` },
        ],
        // 思考模型（gemini-pro/deepseek-reasoner 等）會先燒隱藏思考 token 再寫正文，
        // 上限給小了會 finishReason=length 且正文為空——給足餘量
        { temperature: 0.6, max_tokens: 8192 },
    );

    if (result.error || !result.content) {
        throw new Error(result.error || "模型返回了空內容，請重試。");
    }
    const brief = result.content.trim();
    if (!brief) throw new Error("模型返回了空內容，請重試。");
    return brief;
}

/** 簡介是否可能過期（角色設定在生成簡介之後又被編輯過）。 */
export function isBriefPersonaStale(character: Character): boolean {
    if (!character.briefPersona || !character.briefPersonaUpdatedAt) return false;
    if (!character.updatedAt) return false;
    return Date.parse(character.updatedAt) > Date.parse(character.briefPersonaUpdatedAt);
}
