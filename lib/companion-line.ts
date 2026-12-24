// lib/companion-line.ts — 記帳、背單字共用：用角色的對話綁定一次性生成短句，失敗回 null。
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { buildAiSelfIdentityLines, isAiSelfCharacter, resolveAiSelfModelName } from "./real-world/prompt";
import { fillCardNames } from "./user-macro";

export async function generateCompanionText(
  characterId: string,
  situation: (userName: string) => string,
  userPrompt: string,
  maxChars: number,
  maxTokens: number,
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
    situation(userName),
    `用你自己的口吻，繁體中文（台灣用語），不超過 ${maxChars} 個字，不要引號、不要動作描寫、不要多餘說明。`,
  );
  try {
    const result = await simpleLLMCall(
      apiConfig,
      [
        { role: "system", content: system.filter(Boolean).join("\n") },
        { role: "user", content: userPrompt },
      ],
      { temperature: 0.9, max_tokens: maxTokens, label: character.name },
    );
    const text = result.content?.replace(/\r/g, "").trim() ?? "";
    if (!text) return null;
    return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
  } catch {
    return null;
  }
}
