// lib/threads-reply-engine.ts — 脆 App：請角色回覆使用者的一篇貼文。
// 回覆只存在本機，不會發到 Threads。
// 刻意不走聊天的預設組裝（預設、正則是聊天格式），用 simpleLLMCall 手動組提示詞；
// API 沿用角色的聊天繫結，使用者身分沒另綁就用預設身分，記憶用既有的檢索（以貼文內容為查詢），另帶世界書與最近的私聊。

import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { buildAppRealWorldBlock, resolveAiSelfModelName } from "./real-world/prompt";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { loadMemoryConfig } from "./memory-storage";
import { loadApiConfigs, loadBindingConfig, resolveAppBinding, resolveUserIdentity } from "./settings-storage";
import { APP_NO_INVENTED_HISTORY_RULE, buildAppWorldSetting, formatUserIdentityLines, recentPrivateChatLines } from "./app-character-context";
import type { ThreadsPost, ThreadsReply } from "./threads-client";
import { fillCardNames } from "./user-macro";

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

  // 跟私聊同一套：脆沒另選身分時用預設身分（以前沒另綁就叫她「使用者」，記憶裡卻是她的名字）
  const identity = resolveUserIdentity(character.id, "threads");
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
  const identityLines = formatUserIdentityLines(identity, userName);
  // 最近的私聊：貼文常接著私聊裡聊過的事（例如考試），回覆要對得上
  const recent = recentPrivateChatLines(character.id, { char: name, user: userName }, 10, 160);
  const worldSetting = buildAppWorldSetting(character.id, "threads", [postText, recent, coreText, longTermText].filter(Boolean).join("\n"), { char: name, user: userName });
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
    `【你的角色設定】\n${fillCardNames(character.persona, name, userName).trim() || "（暫無）"}`,
    ...(character.personality?.trim() ? ["", `【性格】\n${fillCardNames(character.personality, name, userName).trim()}`] : []),
    ...(worldSetting ? ["", `【世界設定（參考）】\n${worldSetting}`] : []),
    ...(identityLines.length ? ["", `【${userName}的資料】\n${identityLines.join("\n")}`] : []),
    ...(coreText ? ["", `【你對${userName}的核心記憶】\n${coreText}`] : []),
    ...(longTermText ? ["", `【和這篇貼文可能有關的記憶】\n${longTermText}`] : []),
    ...(recent ? ["", `【最近的私聊】\n${recent}`] : []),
    ...(others.length ? ["", `【這篇貼文底下已有的回覆】\n${others.join("\n")}`] : []),
    "",
    "要求：",
    "- 像在脆上留言：口語、簡短，通常一到三句，不超過 120 字",
    "- 針對貼文內容回應，可以帶入你們之間的記憶",
    `- ${APP_NO_INVENTED_HISTORY_RULE}`,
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
