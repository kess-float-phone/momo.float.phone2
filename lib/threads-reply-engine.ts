// lib/threads-reply-engine.ts — 脆 App：請角色回覆使用者的一篇貼文。
// 回覆只存在本機，不會發到 Threads。
// 刻意不走聊天的預設組裝（預設、正則是聊天格式），用 simpleLLMCall 手動組提示詞；
// API 沿用角色的聊天繫結，使用者身分沿用繫結的身分，記憶用既有的檢索（以貼文內容為查詢）。

import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { buildAppRealWorldBlock, resolveAiSelfModelName } from "./real-world/prompt";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { loadMemoryConfig } from "./memory-storage";
import { loadApiConfigs, loadBindingConfig, loadUserIdentities, resolveAppBinding } from "./settings-storage";
import type { ThreadsPost, ThreadsReply } from "./threads-client";

const MAX_REPLY_CHARS = 280;

function cleanReply(text: string, name: string): string {
  let out = text.trim();
  // 去掉模型常加的「角色名：」前綴與成對引號
  if (name && (out.startsWith(`${name}：`) || out.startsWith(`${name}:`))) {
    out = out.slice(name.length + 1).trim();
  }
  out = out.replace(/^[「『"“]([\s\S]*)[」』"”]$/, "$1").trim();
  return out.length > MAX_REPLY_CHARS ? `${out.slice(0, MAX_REPLY_CHARS)}…` : out;
}

export async function generateThreadsReply(
  post: ThreadsPost,
  characterId: string,
  earlierReplies: ThreadsReply[],
): Promise<ThreadsReply> {
  const character = loadCharacters().find(c => c.id === characterId);
  if (!character) throw new Error("找不到這個角色。");

  const bindings = loadBindingConfig();
  const slot = resolveAppBinding(bindings, character.id, "threads");
  if (!slot.apiConfigId) throw new Error("還沒替這個角色設定 API，請到設定 › API 套用規則。");
  const apiConfig = loadApiConfigs().find(c => c.id === slot.apiConfigId);
  if (!apiConfig) throw new Error("找不到設定的 API。");

  const identity = slot.userIdentityId
    ? loadUserIdentities().find(u => u.id === slot.userIdentityId)
    : undefined;
  const userName = identity?.name?.trim() || "使用者";

  const postText = post.text?.trim() || "（這篇貼文只有圖片或影片）";
  const memoryConfig = loadMemoryConfig();
  let coreText = "";
  let longTermText = "";
  try {
    const [core, longTerm] = await Promise.all([
      retrieveCoreMemoriesForPrompt(character.id, memoryConfig),
      retrieveMemoriesForPrompt(character.id, postText, memoryConfig),
    ]);
    coreText = formatCoreMemories(core);
    longTermText = formatLongTermMemories(longTerm);
  } catch {
    // 記憶讀不到不擋回覆
  }

  const name = character.name?.trim() || "角色";
  const identityLines = identity
    ? [
        `名字：${userName}`,
        identity.gender ? `性別：${identity.gender}` : "",
        identity.age ? `年齡：${identity.age}` : "",
        identity.occupation ? `職業：${identity.occupation}` : "",
        identity.bio ? `簡介：${identity.bio}` : "",
        identity.customSettings ? `補充：${identity.customSettings}` : "",
      ].filter(Boolean)
    : [];
  const others = earlierReplies
    .filter(r => r.postId === post.id)
    .slice(-6)
    .map(r => `- ${r.characterName}：${r.text}`);

  // 現實世界（世界觀、所在地、天氣；本體角色的身分說明也在裡面）
  const realWorld = buildAppRealWorldBlock({
    characterId: character.id,
    characterName: name,
    characterTimeZone: character.timeZone,
    userName,
    modelName: resolveAiSelfModelName(character.id) || apiConfig.defaultModel,
  });
  const systemPrompt = [
    `你是「${name}」。請完全以「${name}」的身分、語氣和你們的關係，回覆${userName}在脆（Threads）上發的一篇貼文。`,
    ...(realWorld ? ["", realWorld] : []),
    "",
    `【你的角色設定】\n${character.persona?.trim() || "（暫無）"}`,
    ...(character.personality?.trim() ? ["", `【性格】\n${character.personality.trim()}`] : []),
    ...(identityLines.length ? ["", `【${userName}的資料】\n${identityLines.join("\n")}`] : []),
    ...(coreText ? ["", `【你對${userName}的核心記憶】\n${coreText}`] : []),
    ...(longTermText ? ["", `【和這篇貼文可能有關的記憶】\n${longTermText}`] : []),
    ...(others.length ? ["", `【這篇貼文底下已有的回覆】\n${others.join("\n")}`] : []),
    "",
    "要求：",
    "- 像在脆上留言：口語、簡短，通常一到三句，不超過 120 字",
    "- 針對貼文內容回應，可以帶入你們之間的記憶，但不要編造沒發生過的共同經歷",
    "- 不要重複別人已經說過的話",
    "- 只輸出留言正文，不要加名字、引號、標題或動作描寫",
  ].join("\n");

  const result = await simpleLLMCall(
    apiConfig,
    [
      { role: "system", content: systemPrompt },
      { role: "user", content: `${userName}的貼文：\n${postText}` },
    ],
    { temperature: 0.9, max_tokens: 4096 },
  );
  if (result.error || !result.content) throw new Error(result.error || "模型回傳了空內容，請重試。");
  const text = cleanReply(result.content, name);
  if (!text) throw new Error("模型回傳了空內容，請重試。");

  return {
    id: `thr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    postId: post.id,
    characterId: character.id,
    characterName: name,
    text,
    createdAt: Date.now(),
  };
}
