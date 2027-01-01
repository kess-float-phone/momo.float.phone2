// lib/companion-line.ts — 記帳、背單字共用：用角色的對話綁定一次性生成短句，失敗回 null。
import { toneAfter, writtenChinese } from "./tone-rule";
import { shortTalkAndRested } from "./rested-topics";
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { buildAiSelfIdentityLines, isAiSelfCharacter, resolveAiSelfModelName } from "./real-world/prompt";
import { fillCardNames } from "./user-macro";
import { exampleDialogueSection } from "./example-dialogue";
import { clipText } from "./clip-text";
import { extractHiddenBlocks } from "./hidden-blocks";
import { isAutoApiPaused } from "./auto-api-pause";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

/** 設定 › 主動功能「專注、背單字時說話」。沒設過就是開；關掉或全部暫停用內建的句子，不呼叫模型。記帳回顧是她自己按的，不看這個 */
export const COMPANION_SAY_KEY = "float_companion_say_v1";
registerKvMigration(COMPANION_SAY_KEY);
export const isCompanionSayOn = (): boolean => kvGet(COMPANION_SAY_KEY) !== "0";
export const setCompanionSayOn = (on: boolean): void => kvSet(COMPANION_SAY_KEY, on ? "1" : "0");
export const maySayByModel = (): boolean => isCompanionSayOn() && !isAutoApiPaused();

/** 模型偶爾把短句包在 ``` 裡：只取框裡的字，沒收尾（被截斷）也一樣；沒包框就原樣。 */
export function unwrapCodeFence(text: string): string {
  const fence = text.match(/```[ \t]*(?:[a-z]+[ \t]*(?=\r?\n))?([\s\S]*?)(?:```|$)/i);
  return (fence && fence[1].trim() ? fence[1] : text.replace(/```/g, "")).trim();
}

const SENTENCE_END = /[。！？!?…~～♪♡♥」』）)]$/;

/** 可以說出口的第一行：內心、狀態那幾行不算；對方說寫到一半被切斷，而那一行又沒說完，就當作沒有（回空字串）。 */
export function firstSpokenLine(raw: string, truncated = false): string {
  const lines = extractHiddenBlocks(unwrapCodeFence(raw.replace(/\r/g, ""))).cleaned.split("\n").map(l => l.trim()).filter(Boolean);
  const line = lines[0] ?? "";
  return truncated && lines.length === 1 && !SENTENCE_END.test(line) ? "" : line;
}

export async function generateCompanionText(
  characterId: string,
  situation: (userName: string) => string,
  userPrompt: string,
  maxChars: number,
  maxTokens: number,
  /** 額外的背景（現在時間、使用者資料、世界觀）；沒給就不帶 */
  context?: (userName: string) => string,
  /** 只要第一行（一句話的陪伴）；沒說完的半句不用 */
  oneLine = false,
): Promise<string | null> {
  const character = loadCharacters().find(c => c.id === characterId);
  if (!character) return null;
  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  if (!apiConfig) return null;
  const userName = resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方";
  const system: string[] = [];
  if (isAiSelfCharacter(characterId)) system.push(...buildAiSelfIdentityLines(resolveAiSelfModelName(characterId), userName));
  system.push(
    `你是「${character.name}」。`,
    character.persona ? `人設：\n${fillCardNames(character.persona, character.name, userName)}` : "",
    character.personality ? `性格：\n${fillCardNames(character.personality, character.name, userName)}` : "",
    exampleDialogueSection(character, userName),
    context?.(userName) ?? "",
    situation(userName),
    shortTalkAndRested(characterId, userName, [userPrompt, situation(userName)]),
    `用你自己的口吻，${writtenChinese()}，不超過 ${maxChars} 個字，不要引號、不要動作描寫、不要多餘說明。`,
  );
  try {
    const result = await simpleLLMCall(
      apiConfig,
      [
        { role: "system", content: system.filter(Boolean).join("\n") },
        { role: "user", content: toneAfter(userPrompt) },
      ],
      { temperature: 0.9, max_tokens: maxTokens, label: character.name },
    );
    const raw = result.content ?? "";
    const text = oneLine ? firstSpokenLine(raw, result.wasTruncated) : extractHiddenBlocks(unwrapCodeFence(raw.replace(/\r/g, ""))).cleaned;
    if (!text) return null;
    return text.length > maxChars ? `${clipText(text, maxChars - 1)}…` : text;
  } catch {
    return null;
  }
}
