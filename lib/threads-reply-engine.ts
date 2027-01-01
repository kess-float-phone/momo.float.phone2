// lib/threads-reply-engine.ts — 脆 App：請角色回覆使用者的一篇貼文。
// 回覆只存在本機，不會發到 Threads。
// 刻意不走聊天的預設組裝（預設、正則是聊天格式），用 simpleLLMCall 手動組提示詞；
// API 沿用角色的聊天繫結，使用者身分沒另綁就用預設身分，記憶用既有的檢索（以貼文內容為查詢），另帶世界書與最近的私聊。

import { forSharedScene } from "./memory-private-scale";
import { toneAfter } from "./tone-rule";
import { shortTalkAndRested } from "./rested-topics";
import { quietFor } from "./rested-text";
import { simpleLLMCall } from "./api-helpers";
import { noticeLlmCut } from "./llm-cut";
import { loadCharacters } from "./character-storage";
import { buildAppRealWorldBlock, resolveAiSelfModelName } from "./real-world/prompt";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { loadMemoryConfig } from "./memory-storage";
import { recallForPreview, type PromptPreview } from "./prompt-preview-recall";
import { loadApiConfigs, loadBindingConfig, resolveAppBinding, resolveUserIdentity } from "./settings-storage";
import { APP_NO_INVENTED_HISTORY_RULE, buildAppWorldSetting, formatUserIdentityLines, recentPrivateChat } from "./app-character-context";
import { loadThreadsAuth, loadThreadsReplies, type ThreadsPost, type ThreadsReply } from "./threads-client";
import { clipText } from "./clip-text";
import { fillCardNames } from "./user-macro";
import { exampleDialogueSection } from "./example-dialogue";
import { userTimeText } from "./user-now-text";

const MAX_REPLY_CHARS = 280;

export function cleanReply(text: string, name: string): string {
  // 模型偶爾整段包一層程式碼框
  let out = text.replace(/^\s*```[a-z]*[ \t]*$/gim, "").trim();
  // 去掉模型常加的「角色名：」前綴與成對引號；前綴可能包在引號裡面或外面
  const prefix = name ? new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[：:]`) : null;
  for (let round = 0; round < 2; round += 1) {
    if (prefix) out = out.replace(prefix, "").trim();
    out = stripOuterQuotes(out);
  }
  return out.length > MAX_REPLY_CHARS ? `${clipText(out, MAX_REPLY_CHARS)}…` : out;
}

const QUOTE_PAIRS: Record<string, string> = { "「": "」", "『": "』", "“": "”", '"': '"' };

/** 只拿掉包住整段的那一對引號；頭尾各自屬於不同引語、或左右不成對的都留著 */
function stripOuterQuotes(text: string): string {
  const open = text[0] ?? "";
  const close = QUOTE_PAIRS[open];
  if (!close || text.length < 2 || !text.endsWith(close)) return text;
  const inner = text.slice(1, -1);
  if (open === close) return inner.includes(open) ? text : inner.trim();
  let depth = 0;
  for (const char of inner) {
    if (char === open) depth += 1;
    else if (char === close && --depth < 0) return text;
  }
  return inner.trim();
}

/** 組這次要送的內容：真的送出和提示詞檢視都用這一份 */
async function buildThreadsReplyRequest(
  post: ThreadsPost,
  characterId: string,
  earlierReplies: ThreadsReply[],
  recall = retrieveMemoriesForPrompt,
) {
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

  // 生成開始時記下帳號和已存的回覆：回覆歸這個帳號；等記憶時刪掉的那幾則不送出
  const account = loadThreadsAuth();
  const owner = account?.username || undefined;
  const storedAtStart = new Set(loadThreadsReplies().map(r => r.id));
  const hasMedia = Boolean(post.media_url || post.thumbnail_url || /IMAGE|VIDEO|CAROUSEL/.test(post.media_type ?? ""));
  const postText = post.text?.trim() || (hasMedia ? "（這篇貼文只有圖片或影片）" : "（沒有拿到這篇貼文的內容）");
  const memoryConfig = loadMemoryConfig();
  let coreText = "";
  let longTermText = "";
  try {
    const [core, longTerm] = await Promise.all([
      // 貼文底下別人也看得到：私下親密的不帶
      retrieveCoreMemoriesForPrompt(character.id, memoryConfig).then(forSharedScene),
      recall(character.id, postText, memoryConfig).then(forSharedScene),
    ]);
    coreText = formatCoreMemories(core);
    longTermText = formatLongTermMemories(longTerm);
  } catch {
    // 記憶讀不到不擋回覆
  }

  const name = character.name?.trim() || "角色";
  const identityLines = formatUserIdentityLines(identity, userName);
  // 最近的私聊：貼文常接著私聊裡聊過的事（例如考試），回覆要對得上
  const recentLines = recentPrivateChat(character.id, { char: name, user: userName }, 10, 160).map(line => line.text);
  // 每則照長度截斷時可能切在表情中間，半個字元拿掉
  const recent = recentLines.join("\n").replace(/\p{Surrogate}/gu, "");
  const worldSetting = buildAppWorldSetting(character.id, "threads", [postText, recent].filter(Boolean).join("\n"), { char: name, user: userName },
    // 條目設了「看最近幾則」：只看那幾則私聊和這篇貼文
    { recent: depth => [...recentLines.slice(-depth), postText].join("\n") });
  const storedNow = new Set(loadThreadsReplies().map(r => r.id));
  const others = earlierReplies
    .filter(r => r.postId === post.id && !(storedAtStart.has(r.id) && !storedNow.has(r.id)))
    .slice(-6)
    .map(r => `- ${r.characterName}：${r.text}`);

  // 現實世界（世界觀、所在地、天氣；本體角色的身分說明也在裡面）
  const realWorld = buildAppRealWorldBlock({
    characterId: character.id,
    characterName: name,
    characterTimeZone: character.timeZone,
    userName,
    modelName: apiConfig.defaultModel || resolveAiSelfModelName(character.id),
  });
  // 貼文可能是幾天前發的：附上發文與現在的時間，免得隔了兩天還叫她「今天早點睡」
  const postedAt = userTimeText(post.timestamp ?? "");
  const nowText = userTimeText();
  const recentSent = quietFor(character.id)(recent);
  const systemPrompt = [
    `你是「${name}」。請完全以「${name}」的身分、語氣和你們的關係，回覆${userName}在脆（Threads）上發的一篇貼文。`,
    ...(realWorld ? ["", realWorld] : []),
    "",
    `【你的角色設定】\n${fillCardNames(character.persona, name, userName).trim() || "（暫無）"}`,
    ...(character.personality?.trim() ? ["", `【性格】\n${fillCardNames(character.personality, name, userName).trim()}`] : []),
    ...(character.exampleDialogue?.trim() ? ["", exampleDialogueSection(character, userName)] : []),
    ...(worldSetting ? ["", `【世界設定（參考）】\n${worldSetting}`] : []),
    ...(identityLines.length ? ["", `【${userName}的資料】\n${identityLines.join("\n")}`] : []),
    ...(coreText ? ["", `【你對${userName}的核心記憶】\n${coreText}`] : []),
    ...(longTermText ? ["", `【和這篇貼文可能有關的記憶】\n${longTermText}`] : []),
    ...(recentSent ? ["", `【最近的私聊】\n${recentSent}`] : []),
    ...(others.length ? ["", `【這篇貼文底下已有的回覆】\n${others.join("\n")}`] : []),
    "",
    shortTalkAndRested(character.id, userName, [postText]),
    "",
    "要求：",
    "- 像在脆上留言：口語、簡短，通常一到三句，不超過 120 字",
    "- 針對貼文內容回應，可以帶入你們之間的記憶",
    `- ${APP_NO_INVENTED_HISTORY_RULE}`,
    "- 不要重複別人已經說過的話",
    ...(nowText ? ["- 留意現在的時間和發文隔了多久：貼文說的「今天」「明天」以發文那天為準，已經過了的事不要當成還沒發生"] : []),
    "- 只輸出留言正文，不要加名字、引號、標題或動作描寫",
  ].join("\n");

  const messages = [
      { role: "system" as const, content: systemPrompt },
      { role: "user" as const, content: toneAfter([`${userName}的貼文：\n${postText}`, ...(nowText ? [`${postedAt ? `發文時間：${postedAt}\n` : ""}現在時間：${nowText}`] : [])].join("\n\n")) },
  ];
  return { character, apiConfig, name, account, owner, messages };
}

/** 提示詞檢視：只組不送，也不存 */
export async function previewThreadsReplyPrompt(post: ThreadsPost, characterId: string, earlierReplies: ThreadsReply[]): Promise<PromptPreview> {
  const { messages, name, apiConfig } = await buildThreadsReplyRequest(post, characterId, earlierReplies, recallForPreview);
  return { messages, characterName: name, model: apiConfig.defaultModel, presetName: "" };
}

export async function generateThreadsReply(
  post: ThreadsPost,
  characterId: string,
  earlierReplies: ThreadsReply[],
): Promise<ThreadsReply> {
  const { character, apiConfig, name, account, owner, messages } = await buildThreadsReplyRequest(post, characterId, earlierReplies);
  const result = await simpleLLMCall(apiConfig, messages, { temperature: 0.9, max_tokens: 4096 });
  if (result.error || !result.content) throw new Error(result.error || "模型回傳了空內容，請重試。");
  const text = cleanReply(result.content, name);
  // 只有隱形字元或空括號也算沒回
  if (!text.replace(/[\s\p{Default_Ignorable_Code_Point}]|^\{\s*\}$/gu, "")) throw new Error("模型回傳了空內容，請重試。");
  noticeLlmCut(result.finishReason, "threads");

  return {
    id: `thr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    postId: post.id,
    characterId: character.id,
    characterName: name,
    text,
    createdAt: Date.now(),
    ...(owner ? { owner, ...(account?.userId ? { ownerId: account.userId } : {}) } : {}),
  };
}
