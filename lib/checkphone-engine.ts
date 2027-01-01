import { chatApiConfigs } from "./chat-api-configs";
import { loadCharacters } from "./character-storage";
import { nextPaint } from "./next-paint";
import { normalizeBilingualTextInput, splitBilingualText } from "./bilingual-text";
import { previewMessagesForApi, sendLLMRequest } from "./chat-engine";
import { llmCutReason, noticeLlmCut } from "./llm-cut";
import { getChatMessagePreview, loadChatMessages, loadChatSessions, type ChatMessage, type ChatSession } from "./chat-storage";
import {
  CHECKPHONE_APP_SPECS,
  checkPhoneUiLabel,
  type CheckPhoneAssetsPayload,
  type CheckPhoneBilibiliPayload,
  type CheckPhoneBrowserPayload,
  type CheckPhoneDouyinComment,
  type CheckPhoneChatPayload,
  type CheckPhoneDouyinPayload,
  type CheckPhoneDouyinTone,
  type CheckPhoneDoubanActivityType,
  type CheckPhoneDoubanPayload,
  type CheckPhoneEmailPayload,
  type CheckPhoneInstagramPayload,
  type CheckPhoneRedditPayload,
  type CheckPhoneSteamPayload,
  type CheckPhoneTakeoutCategory,
  type CheckPhoneTakeoutPayload,
  type CheckPhoneXPayload,
  type CheckPhoneYoutubePayload,
  CHECKPHONE_DOCK_APP_IDS,
  CHECKPHONE_FIXED_APP_IDS,
  getCheckPhonePromptTags,
  type CheckPhoneMessagesPayload,
  type CheckPhoneMessageThread,
  type CheckPhoneMusicPayload,
  type CheckPhoneNotesPayload,
  type CheckPhonePhonePayload,
  type CheckPhonePhotoItem,
  type CheckPhonePhotosPayload,
  type CheckPhoneReadingPayload,
  type CheckPhoneShoppingPayload,
  type CheckPhoneTelegramPayload,
  type CheckPhoneWeiboPayload,
  type CheckPhoneXiaohongshuPayload,
  CHECKPHONE_OPTIONAL_POOL_APP_IDS,
  CHECKPHONE_OPTIONAL_SELECTION_COUNT,
  CHECKPHONE_TOP_APP_COUNT,
  formatCheckPhoneOptionalPoolText,
  isCheckPhoneAppId,
  type CheckPhoneAppId,
  type CheckPhoneManifest,
} from "./checkphone-config";
import { formatChatUiTime } from "./chat-time";
import { clipText } from "./clip-text";
import {
  normalizeJsonTypography,
  parseJsonWithRepair,
  sanitizeGenericJsonCandidate,
  stripJsonWrapperNoise,
} from "./checkphone-json-repair";
import type { LLMMessage } from "./llm-prompt-assembler";
import { normalizeSimplifiedText } from "./simplified-normalizer";
import { assemblePromptPayload } from "./llm-prompt-assembler";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { recallForPreview } from "./prompt-preview-recall";
import { getAllPosts, loadMomentComments } from "./moments-storage";
import type { MomentPost } from "./moments-types";
import {
  canCharacterSeeMomentPost,
  getVisibleMomentCommentsForCharacter,
  getVisibleMomentLikesForCharacter,
} from "./character-world-storage";
import { buildRecentDaysSchedule } from "./group-schedule";
import { buildLifePromptLine } from "./char-life";
import {
  loadApiConfigs,
  loadBindingConfig,
  loadPresets,
  loadRegexes,
  loadWorldBooks,
  resolveBinding,
  resolveUserIdentity,
} from "./settings-storage";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import { normalizeCheckPhoneBilingualPrompt } from "./bilingual-prompt-defaults";
import { loadCheckPhoneSettings } from "./checkphone-settings";
import { prepareShortTermContext } from "./short-term-assembler";
import { loadPhoneManifest, loadPhoneSnapshot } from "./checkphone-storage";
import { splitCheckPhoneBatchOutput } from "./checkphone-batch-split";
import { applyTaggedFieldKeyAliases, buildCheckPhoneChatUserLine, checkPhoneHeadingPattern, dropCutTrailingLabel, isCheckPhoneFieldKey, parseReplyTargetNumber, normalizeCheckPhoneHeadings, upgradeLegacyCheckPhoneGuard } from "./checkphone-text-compat";
import { applyCheckPhoneTimeOffset, zoneOffsetLabel } from "./checkphone-factory-compat";
import { currentPresetText } from "./preset-current";
import { buildCharacterTimeContext, getSystemTimeZone, normalizeTimeZone } from "./character-time";
import { formatCharMoney, loadCharWallet } from "./char-wallet";
import { loadXiaohongshuState } from "./xiaohongshu-storage";
import { DEFAULT_CURRENCY, resolveCharacterCurrency, type CurrencyInfo } from "./currency";
import { halfWidthDigits, plainAmount } from "./number-draft";
import { formatPromptTimestamp } from "./prompt-time";
import { buildRelationshipLine, describeMeetMode, getMeetMode } from "./real-world/relationship";
import { BOUND_API_GONE_MESSAGE, NO_API_MESSAGE } from "./provider-error-text";
import { compareTime } from "./time-order";
import { loadAllMomentComments } from "./moments-storage";

function buildCheckPhoneBilingualInstruction(enabled: boolean, customPrompt?: string): string {
  const prompt = enabled ? normalizeCheckPhoneBilingualPrompt(customPrompt) : "";
  if (!prompt) return "";
  return [
    "<checkphone_bilingual_text_instruction>",
    prompt,
    "</checkphone_bilingual_text_instruction>",
  ].join("\n");
}

/** 存著的預設裡，跟舊出廠相同的查手機段落換成現在的寫法；自己改過的行不動，也不寫回儲存。 */
function upgradeCheckPhonePreset(preset: PresetConfig | null): PresetConfig | null {
  if (!preset?.prompts?.some((prompt) => prompt.content?.includes("<checkphone_"))) return preset;
  return { ...preset, prompts: preset.prompts.map((prompt) => ({ ...prompt, content: currentPresetText(prompt.identifier, prompt.content) })) };
}

const missingApiMessage = () => loadApiConfigs().length ? BOUND_API_GONE_MESSAGE : NO_API_MESSAGE;

function resolveCheckPhoneConfigs(characterId: string): {
  apiConfig: ApiConfig | null;
  preset: PresetConfig | null;
  worldBooks: WorldBookConfig[];
  regexes: RegexConfig[];
} {
  const bindings = loadBindingConfig();
  const binding = resolveBinding(bindings, characterId, "checkphone");
  const apiConfigs = loadApiConfigs();
  const presets = loadPresets();
  const allWorldBooks = loadWorldBooks();
  const allRegexes = loadRegexes();

  // 選好的 API 找不到就不送：改送清單第一組，內容會到她沒選的供應商那裡
  const apiConfig = (binding.apiConfigId ? apiConfigs.find((item) => item.id === binding.apiConfigId) : chatApiConfigs(apiConfigs, bindings)[0]) ?? null;
  const preset = presets.find((item) => item.id === binding.presetId) ?? presets[0] ?? null;
  const worldBooks = (binding.worldBookIds ?? [])
    .map((id) => allWorldBooks.find((item) => item.id === id))
    .filter(Boolean) as WorldBookConfig[];
  const regexes = (binding.regexIds ?? [])
    .map((id) => allRegexes.find((item) => item.id === id))
    .filter(Boolean) as RegexConfig[];

  return { apiConfig, preset: upgradeCheckPhonePreset(preset), worldBooks, regexes };
}

async function buildCheckPhoneManifestMessages(
  characterId: string,
  preset: PresetConfig | null,
  worldBooks: WorldBookConfig[],
  regexes: RegexConfig[],
  /** 提示詞檢視用不連線的那份 */ remember = retrieveMemoriesForPrompt,
): Promise<LLMMessage[]> {
  await nextPaint(); // 先讓「生成中」畫出來
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) throw new Error("角色不存在");

  const userIdentity = resolveUserIdentity(characterId, "checkphone");
  const memConfig = loadMemoryConfig();
  const recentOptions = { userName: userIdentity?.name ?? "使用者", history: [] };
  const recall = prepareShortTermContext(characterId, "checkphone", { ...recentOptions, activationOnly: true });

  const [memories, coreMemories] = await Promise.all([
    remember(characterId, recall.wbActivationContext, memConfig, { events: recall.recallEvents }).catch(() => null),
    retrieveCoreMemoriesForPrompt(characterId, memConfig).catch(() => null),
  ]);
  // 想記憶要等：等的時候收回、隱藏的不能照送，近況重讀一次
  const { recentBlocks, wbActivationContext, unifiedRecentItems } = prepareShortTermContext(characterId, "checkphone", recentOptions);

  return upgradeLegacyCheckPhoneText(assemblePromptPayload({
    // 想像類 App：本體角色不套本體規則，改說明這是一起想像的故事
    imaginative: true,
    character,
    history: [],
    preset,
    worldBooks,
    regexes,
    userIdentity,
    appId: "checkphone",
    appTags: getCheckPhonePromptTags("manifest"),
    scheduleSummary: [buildRecentDaysSchedule(characterId), buildLifePromptLine(characterId, "checkphone")].filter(Boolean).join("\n"),
    coreMemories: coreMemories ? formatCoreMemories(coreMemories) : "",
    longTermMemories: memories ? formatLongTermMemories(memories) : "",
    worldBookActivationContext: wbActivationContext,
    recentBlocks,
    unifiedRecentItems,
    // 桌面清單是 JSON 任務，沒有可讀正文，不帶雙語規則。
    checkPhoneBilingualInstruction: "",
  }), character.timeZone);
}

const CHECKPHONE_COMMON_TEXT_FIELD_KEYS = [
  "headerTitle",
  "headerSubtitle",
  "displayName",
  "summary",
  "title",
  "subtitle",
  "body",
  "text",
  "preview",
  "imageDescription",
  "note",
  "author",
  "authorName",
  "authorBadge",
  "sender",
  "name",
  "handle",
  "bio",
  "tagLabel",
  "relationLabel",
  "recentLabel",
  "timeLabel",
  "updatedLabel",
  "durationLabel",
  "progressLabel",
  "chapterLabel",
  "quote",
  "coverIcon",
  "mediaIcon",
  "previewIcon",
  "albumTitle",
  "searchHint",
  "urlLabel",
  "snippet",
  "categoryLabel",
  "locationLabel",
  "shotAtLabel",
  "description",
  "moodLabel",
  "listeningMood",
  "monthlyMinutesLabel",
  "topArtistLabel",
  "heatLabel",
  "curatorNote",
  "totalLabel",
  "totalAmount",
  "deltaLabel",
  "deltaAmount",
  "periodLabel",
  "bankLabel",
  "maskedNumber",
  "balance",
  "detail",
  "accentLabel",
  "transcript",
];

function normalizeCheckPhoneSource(text: string): string {
  // 模型輸出解析入口：先把簡體結構詞彙（#標題N、[欄位]、列舉值）正規化為繁體，
  // 否則一個簡體標頭就會讓整塊靜默消失。等長替換，不影響後續 index 切片。
  const source = normalizeSimplifiedText(stripJsonWrapperNoise(text)).replace(/\r/g, "").trim()
    // 標題編號寫成全形（#備忘錄１）一樣算
    .replace(/^#{1,3}[^#\n]{1,8}[０-９]+[ \t]*[:：]?[ \t]*$/gm, (line) => line.replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0)));
  return dropCutTrailingLabel(normalizeCheckPhoneHeadings(source));
}

function parseCheckPhoneJson(
  rawOutput: string,
  options?: { textFieldKeys?: string[]; sanitizeCandidate?: (text: string) => string },
) {
  const textFieldKeys = Array.from(
    new Set([...(options?.textFieldKeys ?? []), ...CHECKPHONE_COMMON_TEXT_FIELD_KEYS]),
  );
  return parseJsonWithRepair(rawOutput, {
    textFieldKeys,
    sanitizeCandidate: options?.sanitizeCandidate,
  });
}

function sanitizeReadingJsonCandidate(text: string): string {
  let source = normalizeJsonTypography(normalizeSimplifiedText(stripJsonWrapperNoise(text)));

  // Fix duplicated quotes around whole string values:
  // "quote": ""xxx""
  source = source.replace(/(:\s*)""([^"\n]+)""/g, '$1"$2"');

  // Fix cases like: "quote": "上號":廣義上...
  source = source.replace(/(:\s*)"([^"\n]+)"\s*:\s*([^"\n]+)"/g, (_m, prefix, head, tail) => {
    return `${prefix}"${head}: ${tail}"`;
  });

  // Fix early-closed strings in long text fields:
  // "summary": "答案是42"。人生指南……
  source = source.replace(
    /("(?:headerSubtitle|summary|quote|note|body|progressLabel|title)"\s*:\s*)"([^"\n]*)"([^"\n]*?)",/g,
    (_m, prefix, head, tail) => `${prefix}"${head}${tail}",`,
  );

  // Fix text fields that start with an extra quoted phrase:
  // "body": ""輕輕鬆鬆"。好難……
  source = source.replace(
    /("(?:headerSubtitle|summary|quote|note|body|progressLabel|title)"\s*:\s*)""([^"\n]+)"([^"\n]*?)",/g,
    (_m, prefix, head, tail) => `${prefix}"${head}${tail}",`,
  );

  // Fix missing title key lines inside book objects:
  // "id": "book_2",
  // "夜航西飛",
  // "author": "..."
  source = source.replace(
    /(\n\s*"id"\s*:\s*"[^"]+"\s*,\n)(\s*)"([^"\n]+)"\s*,(\n\s*"author"\s*:)/g,
    '$1$2"title": "$3",$4',
  );

  return source;
}

function sanitizeMusicJsonCandidate(text: string): string {
  return sanitizeGenericJsonCandidate(text, {
    textFieldKeys: [
      "headerTitle",
      "nickname",
      "listeningMood",
      "monthlyMinutesLabel",
      "topArtistLabel",
      "title",
      "artist",
      "albumTitle",
      "coverIcon",
      "durationLabel",
      "note",
      "innerThought",
      "subtitle",
      "curatorNote",
    ],
  });
}

function sanitizeWeiboJsonCandidate(text: string): string {
  return sanitizeGenericJsonCandidate(text, {
    textFieldKeys: [
      "headerTitle",
      "headerSubtitle",
      "name",
      "handle",
      "bio",
      "authorName",
      "authorBadge",
      "body",
      "mediaIcon",
      "title",
      "heatLabel",
      "summary",
      "tagLabel",
      "text",
      "timeLabel",
    ],
  });
}

function uniqueAppIds(ids: string[]): CheckPhoneAppId[] {
  const seen = new Set<CheckPhoneAppId>();
  const result: CheckPhoneAppId[] = [];
  for (const id of ids) {
    if (!isCheckPhoneAppId(id) || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function normalizeManifest(characterId: string, payload: unknown): CheckPhoneManifest | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const optionalRaw = Array.isArray(record.optionalAppIds) ? record.optionalAppIds.map(String) : [];
  const topRaw = Array.isArray(record.topAppIds) ? record.topAppIds.map(String) : [];

  // 一個認得的 App 都沒有（空物件、錯誤訊息）不算清單，不拿預設的蓋掉桌面
  if (uniqueAppIds([...optionalRaw, ...topRaw]).length === 0) return null;

  const optional = uniqueAppIds(optionalRaw).filter((id) => CHECKPHONE_OPTIONAL_POOL_APP_IDS.includes(id));
  for (const id of CHECKPHONE_OPTIONAL_POOL_APP_IDS) {
    if (optional.length >= CHECKPHONE_OPTIONAL_SELECTION_COUNT) break;
    if (!optional.includes(id)) optional.push(id);
  }
  if (optional.length !== CHECKPHONE_OPTIONAL_SELECTION_COUNT) return null;

  const allowedTop = new Set<CheckPhoneAppId>([...CHECKPHONE_FIXED_APP_IDS, ...optional]);
  const top = uniqueAppIds(topRaw).filter((id) => allowedTop.has(id));
  const dedupedTop = [
    ...CHECKPHONE_FIXED_APP_IDS.filter((id) => !top.includes(id)),
    ...top,
  ];
  for (const id of optional) {
    if (!dedupedTop.includes(id)) dedupedTop.push(id);
  }
  const normalizedTop = dedupedTop.slice(0, CHECKPHONE_TOP_APP_COUNT);
  if (normalizedTop.length !== CHECKPHONE_TOP_APP_COUNT) return null;

  const now = new Date().toISOString();
  return {
    characterId,
    dockAppIds: [...CHECKPHONE_DOCK_APP_IDS],
    fixedAppIds: [...CHECKPHONE_FIXED_APP_IDS],
    optionalAppIds: optional,
    topAppIds: normalizedTop,
    allAppIds: [...normalizedTop, ...CHECKPHONE_DOCK_APP_IDS],
    generatedAt: now,
    updatedAt: now,
  };
}

/** 重整時只收到一半，原本又有內容：丟錯讓畫面留著原本的，不拿半份蓋掉。原本是空的才照用半份 */
export const PHONE_KEPT_OLD = "這次沒收完整，先留著原本的內容，可以再試一次";
async function requestPhoneText(hasOld: boolean, ...[config, preset, messages, regexes, meta, options]: Parameters<typeof sendLLMRequest>): Promise<string> {
  let finish: string | undefined;
  const text = await sendLLMRequest(config, preset, messages, regexes, meta, { ...options, onFinishReason: (reason) => { finish = reason; } });
  if (hasOld && text?.trim() && llmCutReason(finish)) throw new Error(PHONE_KEPT_OLD);
  noticeLlmCut(finish, options?.appId);
  return text;
}

/** 只有標題、寄件人這類外殼，沒有內容 */
function isHollowPhonePayload(appId: CheckPhoneAppId, payload: unknown): boolean {
  const record = payload as Record<string, unknown>;
  const none = (key: string, filled: (item: SummaryRecord) => boolean) =>
    !(Array.isArray(record[key]) ? record[key] as SummaryRecord[] : []).some((item) => item && filled(item));
  switch (appId) {
    case "notes": return none("notes", (note) => Boolean(note.body));
    case "email": return none("emails", (mail) => Boolean(mail.subject || mail.body));
    case "photos": return none("photos", () => true);
    case "instagram": return none("posts", () => true);
    case "telegram": return none("threads", (thread) => Boolean(lastMessageText(thread)));
    case "douyin": return ["works", "savedVideos", "likedVideos"].every((key) => none(key, (item) => Boolean(item.title || item.caption || item.videoDescription)));
    default: return false;
  }
}

/** 重整只回一個外殼，原本又有內容：留著原本的 */
function wouldEmptyOutPhone(appId: CheckPhoneAppId, next: unknown, previous: unknown): boolean {
  return Boolean(previous) && isHollowPhonePayload(appId, next) && !isHollowPhonePayload(appId, previous);
}

export async function generateCheckPhoneManifest(
  characterId: string,
): Promise<{ manifest: CheckPhoneManifest | null; error?: string; debugRawOutput?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { manifest: null, error: missingApiMessage(), debugRawOutput: "" };

  try {
    const hasOld = Boolean(await loadPhoneManifest(characterId));
    const messages = await buildCheckPhoneManifestMessages(characterId, preset, worldBooks, regexes);
    const rawOutput = await requestPhoneText(
      hasOld,
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_manifest" },
    );

    if (!rawOutput?.trim()) return { manifest: null, error: "LLM 返回為空", debugRawOutput: rawOutput ?? "" };
    const { parsed } = parseCheckPhoneJson(rawOutput);
    const manifest = normalizeManifest(characterId, parsed);
    if (!manifest) {
      return { manifest: null, error: "無法解析桌面安裝清單", debugRawOutput: rawOutput };
    }
    return { manifest, debugRawOutput: rawOutput };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { manifest: null, error: message, debugRawOutput: "" };
  }
}

export async function previewCheckPhonePromptPayload(
  characterId: string,
  targetAppId: CheckPhoneAppId | "manifest",
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) throw new Error(missingApiMessage());
  const character = loadCharacters().find((item) => item.id === characterId);
  const snapshot = targetAppId === "manifest"
    ? null
    : await loadPhoneSnapshot(characterId, targetAppId);
  const snapshotSummary = targetAppId === "chat"
    ? () => buildChatSnapshotSummary(characterId, snapshot?.payload as CheckPhoneChatPayload | undefined)
    : snapshot?.payload
      ? formatSnapshotSummary(snapshot.payload, targetAppId as CheckPhoneAppId)
      : "";
  const messages = targetAppId === "manifest"
    ? await buildCheckPhoneManifestMessages(characterId, preset, worldBooks, regexes, recallForPreview)
    : await buildCheckPhoneAppMessages(characterId, targetAppId, preset, worldBooks, regexes, {
        snapshotSummary,
        lastRefreshAt: snapshot?.updatedAt ?? "",
      }, recallForPreview);
  return {
    messages: previewMessagesForApi(apiConfig, preset, messages),
    characterName: `查手機:${character?.name ?? characterId}`,
    model: apiConfig.defaultModel,
    presetName: preset?.name ?? "內建預設",
  };
}

export function formatCheckPhoneManifestSummary(manifest: CheckPhoneManifest): string {
  const topLabels = manifest.topAppIds.map((id) => CHECKPHONE_APP_SPECS[id].label).join("、");
  const optionalLabels = manifest.optionalAppIds.map((id) => CHECKPHONE_APP_SPECS[id].label).join("、");
  return [
    `DOCK：${CHECKPHONE_DOCK_APP_IDS.map((id) => CHECKPHONE_APP_SPECS[id].label).join("、")}`,
    `上方固定：${CHECKPHONE_FIXED_APP_IDS.map((id) => CHECKPHONE_APP_SPECS[id].label).join("、")}`,
    `可選安裝：${optionalLabels}`,
    `桌面順序：${topLabels}`,
  ].join("\n");
}

export const CHECKPHONE_MANIFEST_OPTIONAL_POOL_TEXT = formatCheckPhoneOptionalPoolText();

type SummaryRecord = Record<string, unknown>;

const summaryText = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const summaryList = (value: unknown, limit: number, pick: (item: SummaryRecord) => string): string[] =>
  (Array.isArray(value) ? value : [])
    .map((item) => (item && typeof item === "object" ? pick(item as SummaryRecord) : ""))
    .filter(Boolean)
    .slice(0, limit);
const joinBits = (bits: string[], separator = "：") => bits.filter(Boolean).join(separator);
const summaryProfile = (record: SummaryRecord): SummaryRecord | null =>
  record.profile && typeof record.profile === "object" ? record.profile as SummaryRecord : null;
const lastMessageText = (thread: SummaryRecord): string => {
  const messages = Array.isArray(thread.messages) ? thread.messages : [];
  const last = messages[messages.length - 1];
  return last && typeof last === "object" ? summaryText((last as SummaryRecord).text) : "";
};

/** 這幾個應用的形狀會被通用分支誤判（或根本沒有分支），所以按應用 ID 直接處理。 */
const APP_SNAPSHOT_SUMMARIZERS: Partial<Record<CheckPhoneAppId, (record: SummaryRecord) => string>> = {
  shopping: (record) => {
    const stats = record.stats && typeof record.stats === "object" ? record.stats as SummaryRecord : null;
    const statsBits = stats
      ? joinBits([
          typeof stats.pendingCount === "number" ? `待收貨 ${stats.pendingCount}` : "",
          typeof stats.cartCount === "number" ? `購物車 ${stats.cartCount}` : "",
          typeof stats.savedCount === "number" ? `收藏 ${stats.savedCount}` : "",
        ], " / ")
      : "";
    return [
      statsBits,
      ...summaryList(record.recentlyViewed, 3, (item) => joinBits([summaryText(item.title), summaryText(item.priceLabel)])),
      ...summaryList(record.cartItems, 2, (item) => joinBits([`購物車 ${summaryText(item.title)}`, summaryText(item.priceLabel)])),
      ...summaryList(record.orders, 3, (item) => joinBits([summaryText(item.summary), summaryText(item.statusLabel)], " · ")),
    ].filter(Boolean).join("\n");
  },
  telegram: (record) =>
    summaryList(record.threads, 8, (thread) => joinBits([summaryText(thread.title), lastMessageText(thread)])).join("\n"),
  douban: (record) => {
    const profile = summaryProfile(record);
    return [
      profile ? joinBits([summaryText(profile.name), summaryText(profile.bio)], " · ") : "",
      ...summaryList(record.activities, 4, (item) =>
        joinBits([joinBits([summaryText(item.actionLabel), summaryText(item.title)], " "), summaryText(item.body).split(/\r?\n/)[0] ?? ""])),
      ...summaryList(record.myGroups, 2, (item) => joinBits([summaryText(item.name), summaryText(item.latestUpdate)])),
      ...summaryList(record.repliedTopics, 2, (item) => joinBits([summaryText(item.title), summaryText(item.groupName)], " · ")),
    ].filter(Boolean).join("\n");
  },
  weibo: (record) => {
    const profile = summaryProfile(record);
    const firstLine = (item: SummaryRecord) => summaryText(item.body).split(/\r?\n/)[0] ?? "";
    return [
      profile ? joinBits([summaryText(profile.name), summaryText(profile.bio)], " · ") : "",
      ...summaryList(record.myPosts, 3, (item) => joinBits(["自己發", firstLine(item)])),
      ...summaryList(record.homePosts, 3, (item) => joinBits([summaryText(item.authorName), firstLine(item)])),
      ...summaryList(record.messageThreads, 2, (thread) => joinBits([summaryText(thread.name), lastMessageText(thread)])),
    ].filter(Boolean).join("\n");
  },
  music: (record) => {
    const profile = summaryProfile(record);
    const track = (item: SummaryRecord) => joinBits([joinBits([summaryText(item.title), summaryText(item.artist)], " - "), summaryText(item.note)]);
    return [
      profile ? joinBits([summaryText(profile.listeningMood), summaryText(profile.topArtistLabel)], " · ") : "",
      ...summaryList(record.recentTracks, 4, track),
      ...summaryList(record.playlists, 2, (item) => joinBits([`歌單 ${summaryText(item.title)}`, summaryText(item.curatorNote)])),
    ].filter(Boolean).join("\n");
  },
  reading: (record) => {
    const profile = summaryProfile(record);
    return [
      profile ? joinBits([summaryText(profile.status) || summaryText(profile.summary), summaryText(profile.updatedLabel)], " · ") : "",
      ...summaryList(record.currentBooks, 3, (item) => joinBits([summaryText(item.title), summaryText(item.progressLabel)], " · ")),
      ...summaryList(record.highlights, 2, (item) => joinBits([summaryText(item.quote), summaryText(item.note)])),
      ...summaryList(record.notes, 3, (item) => joinBits([summaryText(item.title), summaryText(item.body)])),
    ].filter(Boolean).join("\n");
  },
};

/** 沒傳 appId 的舊呼叫點用形狀辨認這六個應用（必須比通用分支先判斷）。 */
function detectSnapshotAppId(record: SummaryRecord): CheckPhoneAppId | null {
  if (record.stats && Array.isArray(record.recentlyViewed) && Array.isArray(record.orders)) return "shopping";
  if (record.profile && Array.isArray(record.currentBooks) && Array.isArray(record.libraryBooks)) return "reading";
  if (record.profile && Array.isArray(record.recentTracks) && Array.isArray(record.playlists)) return "music";
  if (record.profile && Array.isArray(record.homePosts) && Array.isArray(record.myPosts)) return "weibo";
  if (record.profile && Array.isArray(record.activities) && !Array.isArray(record.accounts)) return "douban";
  if (
    Array.isArray(record.threads) &&
    record.threads.some((item) => item && typeof item === "object" && "title" in (item as SummaryRecord) && Array.isArray((item as SummaryRecord).messages))
  ) return "telegram";
  return null;
}

function formatSnapshotSummary(payload: unknown, appId?: CheckPhoneAppId): string {
  if (!payload || typeof payload !== "object") return "";
  const record = payload as Record<string, unknown>;
  const target = appId ?? detectSnapshotAppId(record);
  const summarizer = target ? APP_SNAPSHOT_SUMMARIZERS[target] : undefined;
  if (summarizer) return summarizer(record);
  if (Array.isArray(record.notes)) {
    return record.notes
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const note = item as Record<string, unknown>;
        const title = typeof note.title === "string" ? note.title.trim() : "";
        const preview = typeof note.preview === "string" ? note.preview.trim() : "";
        return [title, preview].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 6)
      .join("\n");
  }
  if (Array.isArray(record.emails)) {
    return record.emails
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const email = item as Record<string, unknown>;
        const senderName = typeof email.senderName === "string" ? email.senderName.trim() : "";
        const subject = typeof email.subject === "string" ? email.subject.trim() : "";
        const preview = typeof email.preview === "string" ? email.preview.trim() : "";
        return [[senderName, subject].filter(Boolean).join(" · "), preview].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 8)
      .join("\n");
  }
  if (Array.isArray(record.orders)) {
    return record.orders
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const order = item as Record<string, unknown>;
        const shopName = typeof order.shopName === "string" ? order.shopName.trim() : "";
        const scenario = typeof order.scenario === "string" ? order.scenario.trim() : "";
        return [shopName, scenario].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 8)
      .join("\n");
  }
  if (Array.isArray(record.threads)) {
    return record.threads
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const thread = item as Record<string, unknown>;
        const sender = typeof thread.sender === "string" ? thread.sender.trim() : "";
        const preview = typeof thread.preview === "string" ? thread.preview.trim() : "";
        return [sender, preview].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 6)
      .join("\n");
  }
  if (record.profile && Array.isArray(record.recentlyPlayed) && Array.isArray(record.wishlist) && Array.isArray(record.library)) {
    const profile = record.profile as Record<string, unknown>;
    const name = typeof profile.name === "string" ? profile.name.trim() : "";
    const recentSummary = record.recentlyPlayed
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const game = item as Record<string, unknown>;
        const title = typeof game.title === "string" ? game.title.trim() : "";
        const status = typeof game.status === "string" ? game.status.trim() : "";
        return [title, status].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 4);
    return [name, ...recentSummary].filter(Boolean).join("\n");
  }
  if (Array.isArray(record.watchHistory) && Array.isArray(record.favorites)) {
    const historySummary = record.watchHistory
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const video = item as Record<string, unknown>;
        const title = typeof video.title === "string" ? video.title.trim() : "";
        const feeling = typeof video.feeling === "string" ? video.feeling.trim() : "";
        return [title, feeling].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 4);
    return historySummary.filter(Boolean).join("\n");
  }
  if (Array.isArray(record.watchHistory) && Array.isArray(record.watchLater) && Array.isArray(record.likedVideos)) {
    const historySummary = record.watchHistory
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const video = item as Record<string, unknown>;
        const title = typeof video.title === "string" ? video.title.trim() : "";
        const feeling = typeof video.feeling === "string" ? video.feeling.trim() : "";
        return [title, feeling].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 4);
    return historySummary.filter(Boolean).join("\n");
  }
  if (record.profile && Array.isArray(record.posts) && Array.isArray(record.replies) && Array.isArray(record.likes)) {
    const profile = record.profile as Record<string, unknown>;
    const name = typeof profile.name === "string" ? profile.name.trim() : "";
    const postSummary = record.posts
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const post = item as Record<string, unknown>;
        const body = typeof post.body === "string" ? post.body.trim() : "";
        return body.split(/\r?\n/)[0]?.trim() || "";
      })
      .filter(Boolean)
      .slice(0, 4);
    return [name, ...postSummary].filter(Boolean).join("\n");
  }
  if (record.profile && Array.isArray(record.posts) && Array.isArray(record.comments)) {
    const profile = record.profile as Record<string, unknown>;
    const name = typeof profile.name === "string" ? profile.name.trim() : "";
    const postSummary = record.posts
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const post = item as Record<string, unknown>;
        const title = typeof post.title === "string" ? post.title.trim() : "";
        const innerThought = typeof post.innerThought === "string" ? post.innerThought.trim() : "";
        return [title, innerThought].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 4);
    return [name, ...postSummary].filter(Boolean).join("\n");
  }
  if (record.profile && Array.isArray(record.posts)) {
    const profile = record.profile as Record<string, unknown>;
    const name = typeof profile.name === "string" ? profile.name.trim() : "";
    const postSummary = record.posts
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const post = item as Record<string, unknown>;
        const caption = typeof post.caption === "string" ? post.caption.trim() : "";
        return caption.split(/\r?\n/)[0]?.trim() || "";
      })
      .filter(Boolean)
      .slice(0, 4);
    return [name, ...postSummary].filter(Boolean).join("\n");
  }
  if (Array.isArray(record.threads) && record.threads.some((item) => item && typeof item === "object" && "title" in (item as Record<string, unknown>))) {
    return record.threads
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const thread = item as Record<string, unknown>;
        const title = typeof thread.title === "string" ? thread.title.trim() : "";
        const messages = Array.isArray(thread.messages) ? thread.messages : [];
        const last = messages[messages.length - 1];
        const preview = last && typeof last === "object" && typeof (last as Record<string, unknown>).text === "string"
          ? ((last as Record<string, unknown>).text as string).trim()
          : "";
        return [title, preview].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 8)
      .join("\n");
  }
  if (Array.isArray(record.myGroups) && Array.isArray(record.repliedTopics) && Array.isArray(record.publishedTopics)) {
    const groupSummary = record.myGroups
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const entry = item as Record<string, unknown>;
        const name = typeof entry.name === "string" ? entry.name.trim() : "";
        const latestUpdate = typeof entry.latestUpdate === "string" ? entry.latestUpdate.trim() : "";
        return [name, latestUpdate].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 3);
    const topicSummary = record.repliedTopics
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const entry = item as Record<string, unknown>;
        const title = typeof entry.title === "string" ? entry.title.trim() : "";
        const groupName = typeof entry.groupName === "string" ? entry.groupName.trim() : "";
        return [title, groupName].filter(Boolean).join(" · ");
      })
      .filter(Boolean)
      .slice(0, 3);
    return [...groupSummary, ...topicSummary].filter(Boolean).join("\n");
  }
  if (Array.isArray(record.threads)) {
    return record.threads
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const thread = item as Record<string, unknown>;
        const sender = typeof thread.sender === "string" ? thread.sender.trim() : "";
        const preview = typeof thread.preview === "string" ? thread.preview.trim() : "";
        return [sender, preview].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 8)
      .join("\n");
  }
  if (record.profile && Array.isArray(record.works) && Array.isArray(record.savedVideos) && Array.isArray(record.likedVideos)) {
    const videoSummary = [...record.works, ...record.savedVideos, ...record.likedVideos]
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const video = item as Record<string, unknown>;
        const title = typeof video.title === "string" ? video.title.trim() : "";
        const caption = typeof video.caption === "string" ? video.caption.trim() : "";
        return [title, caption].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 6);
    return videoSummary.join("\n");
  }
  if (Array.isArray(record.history) || Array.isArray(record.bookmarks)) {
    const historySummary = Array.isArray(record.history)
      ? record.history
          .map((item) => {
            if (!item || typeof item !== "object") return "";
            const entry = item as Record<string, unknown>;
            const title = typeof entry.title === "string" ? entry.title.trim() : "";
            const content = typeof entry.content === "string" ? entry.content.trim() : "";
            return [title, content].filter(Boolean).join("：");
          })
          .filter(Boolean)
          .slice(0, 4)
      : [];
    const bookmarkSummary = Array.isArray(record.bookmarks)
      ? record.bookmarks
          .map((item) => {
            if (!item || typeof item !== "object") return "";
            const entry = item as Record<string, unknown>;
            const title = typeof entry.title === "string" ? entry.title.trim() : "";
            const reason = typeof entry.reason === "string" ? entry.reason.trim() : "";
            return [title, reason].filter(Boolean).join("：");
          })
          .filter(Boolean)
          .slice(0, 3)
      : [];
    return [...historySummary, ...bookmarkSummary].join("\n");
  }
  if (Array.isArray(record.albums) || Array.isArray(record.photos)) {
    const albumSummary = Array.isArray(record.albums)
      ? record.albums
          .map((item) => {
            if (!item || typeof item !== "object") return "";
            const album = item as Record<string, unknown>;
            const title = typeof album.title === "string" ? album.title.trim() : "";
            const moodLabel = typeof album.moodLabel === "string" ? album.moodLabel.trim() : "";
            return [title, moodLabel].filter(Boolean).join(" · ");
          })
          .filter(Boolean)
          .slice(0, 4)
      : [];
    const photoSummary = Array.isArray(record.photos)
      ? record.photos
          .map((item) => {
            if (!item || typeof item !== "object") return "";
            const photo = item as Record<string, unknown>;
            const title = typeof photo.title === "string" ? photo.title.trim() : "";
            const description = typeof photo.description === "string" ? photo.description.trim() : "";
            return [title, description].filter(Boolean).join("：");
          })
          .filter(Boolean)
          .slice(0, 4)
      : [];
    return [...albumSummary, ...photoSummary].join("\n");
  }
  if (
    Array.isArray(record.conversations) &&
    Array.isArray(record.groups) &&
    Array.isArray(record.momentsFeed) &&
    Array.isArray(record.contacts)
  ) {
    const conversationSummary = record.conversations
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const thread = item as Record<string, unknown>;
        const name = typeof thread.name === "string" ? thread.name.trim() : "";
        const preview = typeof thread.preview === "string" ? thread.preview.trim() : "";
        return [name, preview].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 4);
    const momentSummary = record.momentsFeed
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const post = item as Record<string, unknown>;
        const authorLabel = typeof post.authorLabel === "string" ? post.authorLabel.trim() : "";
        const body = typeof post.body === "string" ? post.body.trim() : "";
        return [authorLabel, body].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 3);
    return [...conversationSummary, ...momentSummary].join("\n");
  }
  if (record.headline && Array.isArray(record.accounts) && Array.isArray(record.activities)) {
    const headline = record.headline && typeof record.headline === "object" ? record.headline as Record<string, unknown> : null;
    const headlineBits = headline
      ? [
          typeof headline.totalLabel === "string" ? headline.totalLabel.trim() : "",
          typeof headline.periodLabel === "string" ? headline.periodLabel.trim() : "",
        ].filter(Boolean).join(" / ")
      : "";
    const accountSummary = Array.isArray(record.accounts)
      ? record.accounts
          .map((item) => {
            if (!item || typeof item !== "object") return "";
            const account = item as Record<string, unknown>;
            const bankLabel = typeof account.bankLabel === "string" ? account.bankLabel.trim() : "";
            const title = typeof account.title === "string" ? account.title.trim() : "";
            const balance = typeof account.balance === "string" ? account.balance.trim() : "";
            return [[bankLabel, title].filter(Boolean).join(" "), balance].filter(Boolean).join("：");
          })
          .filter(Boolean)
          .slice(0, 4)
      : [];
    const activitySummary = Array.isArray(record.activities)
      ? record.activities
          .map((item) => {
            if (!item || typeof item !== "object") return "";
            const activity = item as Record<string, unknown>;
            const title = typeof activity.title === "string" ? activity.title.trim() : "";
            const amount = typeof activity.amount === "string" ? activity.amount.trim() : "";
            return [title, amount].filter(Boolean).join("：");
          })
          .filter(Boolean)
          .slice(0, 4)
      : [];
    return [headlineBits, ...accountSummary, ...activitySummary].filter(Boolean).join("\n");
  }
  if (Array.isArray(record.recents) && Array.isArray(record.contacts) && Array.isArray(record.voicemails)) {
    const recentSummary = record.recents
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const call = item as Record<string, unknown>;
        const name = typeof call.name === "string" ? call.name.trim() : "";
        const summary = typeof call.summary === "string" ? call.summary.trim() : "";
        const innerThought = typeof call.innerThought === "string" ? call.innerThought.trim() : "";
        return [name, summary || innerThought].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 4);
    const voicemailSummary = record.voicemails
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const vm = item as Record<string, unknown>;
        const name = typeof vm.name === "string" ? vm.name.trim() : "";
        const transcript = typeof vm.transcript === "string" ? vm.transcript.trim() : "";
        const preview = transcript.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0] ?? "";
        return [name, preview].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 2);
    return [...recentSummary, ...voicemailSummary].join("\n");
  }
  if (
    record.stats &&
    Array.isArray(record.recentlyViewed) &&
    Array.isArray(record.savedItems) &&
    Array.isArray(record.cartItems) &&
    Array.isArray(record.orders)
  ) {
    const stats = record.stats && typeof record.stats === "object" ? record.stats as Record<string, unknown> : null;
    const statsBits = stats
      ? [
          typeof stats.pendingCount === "number" ? `待收貨 ${stats.pendingCount}` : "",
          typeof stats.cartCount === "number" ? `購物車 ${stats.cartCount}` : "",
          typeof stats.savedCount === "number" ? `收藏 ${stats.savedCount}` : "",
        ].filter(Boolean).join(" / ")
      : "";
    const viewedSummary = Array.isArray(record.recentlyViewed)
      ? record.recentlyViewed
          .map((item) => {
            if (!item || typeof item !== "object") return "";
            const product = item as Record<string, unknown>;
            const title = typeof product.title === "string" ? product.title.trim() : "";
            const priceLabel = typeof product.priceLabel === "string" ? product.priceLabel.trim() : "";
            return [title, priceLabel].filter(Boolean).join("：");
          })
          .filter(Boolean)
          .slice(0, 3)
      : [];
    const orderSummary = Array.isArray(record.orders)
      ? record.orders
          .map((item) => {
            if (!item || typeof item !== "object") return "";
            const order = item as Record<string, unknown>;
            const summary = typeof order.summary === "string" ? order.summary.trim() : "";
            const statusLabel = typeof order.statusLabel === "string" ? order.statusLabel.trim() : "";
            return [summary, statusLabel].filter(Boolean).join(" · ");
          })
          .filter(Boolean)
          .slice(0, 3)
      : [];
    return [statsBits, ...viewedSummary, ...orderSummary].filter(Boolean).join("\n");
  }
  if (
    record.profile &&
    Array.isArray(record.homeNotes) &&
    Array.isArray(record.myNotes) &&
    Array.isArray(record.messageThreads)
  ) {
    const profile = record.profile && typeof record.profile === "object" ? record.profile as Record<string, unknown> : null;
    const profileBits = profile
      ? [
          typeof profile.name === "string" ? profile.name.trim() : "",
          typeof profile.bio === "string" ? profile.bio.trim() : "",
        ].filter(Boolean).join(" · ")
      : "";
    const noteSummary = (Array.isArray(record.homeNotes) ? record.homeNotes : [])
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const note = item as Record<string, unknown>;
        const title = typeof note.title === "string" ? note.title.trim() : "";
        const body = typeof note.body === "string" ? note.body.trim() : "";
        return [title, body].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 4);
    const threadSummary = (Array.isArray(record.messageThreads) ? record.messageThreads : [])
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const thread = item as Record<string, unknown>;
        const name = typeof thread.name === "string" ? thread.name.trim() : "";
        const messages = Array.isArray(thread.messages) ? thread.messages : [];
        const last = messages[messages.length - 1];
        const preview =
          last && typeof last === "object" && typeof (last as Record<string, unknown>).text === "string"
            ? ((last as Record<string, unknown>).text as string).trim()
            : "";
        return [name, preview].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 3);
    return [profileBits, ...noteSummary, ...threadSummary].filter(Boolean).join("\n");
  }
  if (
    record.profile &&
    Array.isArray(record.currentBooks) &&
    Array.isArray(record.highlights) &&
    Array.isArray(record.libraryBooks) &&
    Array.isArray(record.notes)
  ) {
    const profile = record.profile && typeof record.profile === "object" ? record.profile as Record<string, unknown> : null;
    const profileBits = profile
      ? [
          typeof profile.status === "string" ? profile.status.trim() : typeof profile.summary === "string" ? profile.summary.trim() : "",
          typeof profile.updatedLabel === "string" ? profile.updatedLabel.trim() : "",
        ].filter(Boolean).join(" · ")
      : "";
    const bookSummary = (Array.isArray(record.currentBooks) ? record.currentBooks : [])
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const book = item as Record<string, unknown>;
        const title = typeof book.title === "string" ? book.title.trim() : "";
        const progressLabel = typeof book.progressLabel === "string" ? book.progressLabel.trim() : "";
        return [title, progressLabel].filter(Boolean).join(" · ");
      })
      .filter(Boolean)
      .slice(0, 3);
    const noteSummary = (Array.isArray(record.notes) ? record.notes : [])
      .map((item) => {
        if (!item || typeof item !== "object") return "";
        const note = item as Record<string, unknown>;
        const title = typeof note.title === "string" ? note.title.trim() : "";
        const body = typeof note.body === "string" ? note.body.trim() : "";
        return [title, body].filter(Boolean).join("：");
      })
      .filter(Boolean)
      .slice(0, 3);
    return [profileBits, ...bookSummary, ...noteSummary].filter(Boolean).join("\n");
  }
  return "";
}

function resolveCheckPhoneDisplayName(
  authorType: "user" | "character" | "npc",
  authorId: string,
  authorName: string | undefined,
  userName: string,
  activeCharacterId: string,
): string {
  if (authorName?.trim()) return authorName.trim();
  if (authorType === "user") return userName;
  if (authorType === "npc") return authorId;
  if (authorId === activeCharacterId) {
    return loadCharacters().find((item) => item.id === activeCharacterId)?.name ?? "對方";
  }
  return loadCharacters().find((item) => item.id === authorId)?.name ?? authorId;
}

function normalizeEntityName(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/** 內文有沒有提到這個名字：單字名（明）要寫成 @明，不然「明天」也算；英文名要是完整的字 */
function mentionsName(text: string, name: string): boolean {
  const source = normalizeEntityName(text);
  if (Array.from(name).length === 1) return source.includes(`@${name}`);
  if (/^[a-z0-9 ]+$/.test(name)) return new RegExp(`(^|[^a-z0-9])${name}($|[^a-z0-9])`).test(source);
  return source.includes(name);
}

/** 查手機裡真實會話／群聊顯示的最近訊息則數 */
const REAL_CHAT_PREVIEW_LIMIT = 10;
/** 查手機朋友圈列出的貼文則數 */
const REAL_MOMENT_LIMIT = 8;

function isVisibleChatMessage(msg: ChatMessage): boolean {
  if (msg.mediaType === "tool_call" || msg.mediaType === "tool_result" || msg.mediaType === "memory_write_request" || msg.mediaType === "tool_notice") return false;
  if (msg.origin === "reading_discuss" || msg.mediaType === "reading_discuss") return false;
  if (msg.role === "system") return false;
  const preview = getChatMessagePreview(msg).trim();
  return !!preview;
}

/** 最後 limit 則看得到的訊息（舊到新）：從最新往回找，聊得再多也只看尾端，結果與整段篩完再取尾端相同。 */
export function lastVisibleChatMessages(messages: readonly ChatMessage[], limit: number): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (let i = messages.length - 1; i >= 0 && out.length < limit; i -= 1) {
    if (isVisibleChatMessage(messages[i])) out.push(messages[i]);
  }
  return out.reverse();
}

export function getCheckPhoneRealChatText(message: ChatMessage): string {
  // 收回的先擋：不能再從貼圖的名稱或原文露出來
  if (message.isRetracted) return getChatMessagePreview(message).trim();
  if (message.mediaType === "sticker") {
    const labelFromData = typeof message.mediaData?.label === "string" ? message.mediaData.label.trim() : "";
    const labelFromContent = message.content.match(/\[表情包[：:]([^\]]+)\]/)?.[1]?.trim() ?? "";
    const label = labelFromData || labelFromContent;
    return label ? `[表情包:${label}]` : "[表情]";
  }
  return getChatMessagePreview(message).trim() || message.content.trim();
}

function extractDirectConversation(
  session: ChatSession | undefined,
  characterId: string,
  userName: string,
): CheckPhoneChatPayload["conversations"] {
  if (!session) return [];
  const visibleMessages = lastVisibleChatMessages(loadChatMessages(session.id), REAL_CHAT_PREVIEW_LIMIT);
  if (visibleMessages.length === 0) return [];
  const latest = visibleMessages[visibleMessages.length - 1];
  return [
    {
      id: `real_conv_${session.id}`,
      name: userName || "使用者",
      preview: getCheckPhoneRealChatText(latest),
      timeLabel: formatChatUiTime(latest.createdAt),
      muted: session.isMuted === true,
      pinned: session.isPinned === true,
      tagLabel: "真實會話",
      messages: visibleMessages.map((msg) => ({
        id: msg.id,
        text: getCheckPhoneRealChatText(msg),
        timeLabel: formatChatUiTime(msg.createdAt),
        direction: msg.role === "user" ? "incoming" : "outgoing",
      })),
    },
  ];
}

function extractRealGroups(
  sessions: ChatSession[],
  characterId: string,
  userName: string,
): CheckPhoneChatPayload["groups"] {
  const chars = loadCharacters();
  return sessions
    .filter((session) => session.isGroup && session.participantIds?.includes(characterId))
    .map((session) => {
      const visibleMessages = lastVisibleChatMessages(loadChatMessages(session.id), REAL_CHAT_PREVIEW_LIMIT);
      if (visibleMessages.length === 0) return null;
      const latest = visibleMessages[visibleMessages.length - 1];
      const memberCount = Math.max((session.participantIds?.length ?? 0) + (session.isSpectator ? 0 : 1), 2);
      return {
        id: `real_group_${session.id}`,
        name: session.groupName?.trim() || "群聊",
        preview: getCheckPhoneRealChatText(latest),
        timeLabel: formatChatUiTime(latest.createdAt),
        muted: session.isMuted === true,
        memberCountLabel: `${memberCount}`,
        activityLabel: formatChatUiTime(latest.createdAt),
        messages: visibleMessages.map((msg) => {
          const senderName =
            msg.role === "user"
              ? userName
              : msg.senderCharacterId
                ? chars.find((item) => item.id === msg.senderCharacterId)?.name ?? msg.senderName ?? "成員"
                : msg.senderName ?? chars.find((item) => item.id === characterId)?.name ?? "成員";
          // 舊訊息可能只留名字沒有編號：名字是別人就不算他說的
          const ownName = chars.find((item) => item.id === characterId)?.name;
          const outgoing = msg.role === "assistant"
            && (msg.senderCharacterId ? msg.senderCharacterId === characterId : !msg.senderName || msg.senderName === ownName);
          return {
            id: msg.id,
            authorLabel: senderName,
            text: getCheckPhoneRealChatText(msg),
            timeLabel: formatChatUiTime(msg.createdAt),
            direction: outgoing ? "outgoing" : "incoming",
          };
        }),
      };
    })
    .filter(Boolean) as CheckPhoneChatPayload["groups"];
}

/** 貼文的配圖與圖說，照原文現在的樣子 */
function realMomentMedia(post: MomentPost): Pick<CheckPhoneChatPayload["momentsFeed"][number], "mediaLabel" | "photoUrl" | "photoDescription"> {
  return {
    mediaLabel: post.photoUrl || post.photoDescription ? "有圖" : "文字",
    photoUrl: post.photoUrl,
    photoDescription: post.photoDescription,
  };
}

function extractRealMoments(characterId: string, userName: string): CheckPhoneChatPayload["momentsFeed"] {
  const posts = getAllPosts()
    .filter((post) =>
      (post.authorType === "user" || (post.authorType === "character" && post.authorId === characterId)) &&
      canCharacterSeeMomentPost(post, characterId)
    )
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return posts.map((post) => {
    const comments = getVisibleMomentCommentsForCharacter(post, characterId, loadMomentComments(post.id));
    const likes = getVisibleMomentLikesForCharacter(post, characterId, post.likes);
    const authorLabel = resolveCheckPhoneDisplayName(post.authorType, post.authorId, undefined, userName, characterId);
    return {
      id: `real_moment_${post.id}`,
      authorLabel,
      authorAccent:
        post.authorType === "user"
          ? "真實動態"
          : "朋友圈",
      timeLabel: formatChatUiTime(post.createdAt),
      body: post.content.trim(),
      ...realMomentMedia(post),
      likeCountLabel: `${likes.length} 贊`,
      commentCountLabel: `${comments.length} 評論`,
      comments: comments.slice(0, 8).map((comment) => ({
        id: comment.id,
        authorLabel: resolveCheckPhoneDisplayName(
          comment.authorType,
          comment.authorId,
          comment.authorName,
          userName,
          characterId,
        ),
        timeLabel: formatChatUiTime(comment.createdAt),
        text: comment.content.trim(),
        replyToLabel: comment.replyToAuthorName
          || (comment.replyToAuthorType === "user" ? userName : undefined)
          || undefined,
      })),
    };
  });
}

function buildRealCheckPhoneChatPayload(characterId: string): CheckPhoneChatPayload {
  const sessions = loadChatSessions();
  const userName = resolveUserIdentity(characterId, "checkphone")?.name ?? "使用者";
  const directSession = sessions.find((session) => !session.isGroup && session.contactId === characterId);
  const conversations = extractDirectConversation(directSession, characterId, userName);
  const groups = extractRealGroups(sessions, characterId, userName);
  const momentsFeed = extractRealMoments(characterId, userName);
  return {
    headerTitle: "聊天",
    headerSubtitle: "真實互動與補充內容",
    conversations,
    groups,
    momentsFeed,
    contacts: [],
  };
}

/**
 * 存著的聊天快照，真實的部分照來源現在的樣子再看一次：收回的換成收回字樣；改過的貼文、配圖、留言用最新的；刪掉的、隱藏的、角色看不到的拿掉。
 * 補充內容原樣。回傳新的一份，不改存檔。
 */
export function recheckCheckPhoneChatPayload(characterId: string, payload: CheckPhoneChatPayload): CheckPhoneChatPayload {
  const sessions = loadChatSessions();
  const recheckThread = <T extends CheckPhoneChatPayload["conversations"][number] | CheckPhoneChatPayload["groups"][number]>(item: T, prefix: string): T[] => {
    if (!item?.id?.startsWith(prefix)) return [item];
    const session = sessions.find((entry) => entry.id === item.id.slice(prefix.length));
    if (!session || !(session.isGroup ? session.participantIds?.includes(characterId) : session.contactId === characterId)) return [];
    const missing = new Set((item.messages ?? []).map((message) => message.id));
    const live = new Map<string, ChatMessage>();
    const all = loadChatMessages(session.id);
    // 存的是最近幾則：從最新的往回找，找齊就停
    for (let index = all.length - 1; index >= 0 && missing.size > 0; index -= 1) {
      if (missing.delete(all[index].id) && isVisibleChatMessage(all[index])) live.set(all[index].id, all[index]);
    }
    const messages = (item.messages ?? []).flatMap((message) => {
      const source = live.get(message.id);
      return source ? [{ ...message, text: getCheckPhoneRealChatText(source) }] : [];
    });
    const latest = messages[messages.length - 1];
    return latest ? [{ ...item, messages, preview: latest.text, timeLabel: latest.timeLabel }] : [];
  };
  const posts = new Map(getAllPosts().map((post) => [`real_moment_${post.id}`, post]));
  const shown: CheckPhoneChatPayload = {
    ...payload,
    conversations: (payload.conversations ?? []).flatMap((item) => recheckThread(item, "real_conv_")),
    groups: (payload.groups ?? []).flatMap((item) => recheckThread(item, "real_group_")),
    momentsFeed: (payload.momentsFeed ?? []).flatMap((item) => {
      if (!item?.id?.startsWith("real_moment_")) return [item];
      const post = posts.get(item.id);
      if (!post || !canCharacterSeeMomentPost(post, characterId)) return [];
      const visible = getVisibleMomentCommentsForCharacter(post, characterId, loadMomentComments(post.id));
      const visibleById = new Map(visible.map((comment) => [comment.id, comment]));
      const saved = item.comments ?? [];
      const comments = saved.flatMap((comment) => {
        const source = visibleById.get(comment.id);
        return source ? [{ ...comment, text: source.content.trim() }] : [];
      });
      return [{
        ...item,
        body: post.content.trim(),
        ...realMomentMedia(post),
        comments,
        commentCountLabel: comments.length < saved.length ? `${visible.length} 評論` : item.commentCountLabel,
      }];
    }),
    contacts: payload.contacts ?? [],
  };
  // 補充內容只再藏掉跟收回、隱藏、刪掉的原文一模一樣的句子
  return hideWithdrawnCopies(characterId, payload, shown);
}

/**
 * 補充內容裡跟原文一樣的句子，短於這個長度不藏：「好」「晚安」「明天見」補充裡本來就常出現，藏了會誤傷。
 * 中文一個字算 1，英文單字和數字一個算 2。
 */
const COPY_MIN_LENGTH = 6;
const COPY_EDGE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const copyLength = (text: string) => (text.match(/[\p{Script=Latin}\p{N}]+|\p{L}/gu) ?? [])
  .reduce((total, part) => total + (/^[\p{Script=Latin}\p{N}]/u.test(part) ? 2 : 1), 0);
const squash = (text: string) => text.replace(/\s+/g, "");
/** 整則和其中的每一句，去掉前後標點，太短的不要 */
const copySentences = (text: string) => [text, ...text.split(/[。！？!?…\n]+|\.(?=\s|$)/)]
  .map((part) => part.replace(COPY_EDGE, "")).filter((part) => copyLength(part) >= COPY_MIN_LENGTH);
/** 前後要是標點、空白或頭尾，才算同一句；夾在別的字中間的不算 */
const copyPattern = (sentence: string) => new RegExp(
  `(?<![\\p{L}\\p{N}])${sentence.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*")}(?![\\p{L}\\p{N}])[。！？!?…~～，,；;、.\\s]*`, "gu");

/**
 * 補充內容裡，跟已經收回、隱藏、刪掉的原文一模一樣的句子也藏起來（換句話說的不處理）。
 * 貼文分不出是後來才隱藏、還是從來沒給他看過，兩種都算看不到。還看得到的原文也有同一句就照留。原文已經刪掉的，拿快照存著的真實內容來比；快照也沒有就比不到。
 */
function hideWithdrawnCopies(characterId: string, saved: CheckPhoneChatPayload, shown: CheckPhoneChatPayload): CheckPhoneChatPayload {
  const extra = <T extends { id: string }>(items: T[] | undefined) => (items ?? []).filter((item) => !item?.id?.startsWith("real_"));
  const supplement = squash([
    ...[...extra(shown.conversations), ...extra(shown.groups)].flatMap((item) => [item.preview, ...(item.messages ?? []).map((message) => message.text)]),
    ...extra(shown.momentsFeed).flatMap((item) => [item.body, item.photoDescription, ...(item.comments ?? []).map((comment) => comment.text)]),
    ...(shown.contacts ?? []).map((item) => item.note),
  ].filter(Boolean).join("\n"));
  if (!supplement) return shown;

  const hits = new Set<string>();
  const withdraw = (...texts: (string | undefined)[]) => {
    for (const text of texts) for (const sentence of text ? copySentences(text) : []) if (supplement.includes(squash(sentence))) hits.add(sentence);
  };
  const sessions = loadChatSessions().filter((session) => session.isGroup ? session.participantIds?.includes(characterId) : session.contactId === characterId);
  const threads = sessions.map((session) => loadChatMessages(session.id));
  const gone = new Map<string, string>();
  for (const item of [...(saved.conversations ?? []), ...(saved.groups ?? [])]) {
    if (item?.id?.startsWith("real_")) for (const message of item.messages ?? []) gone.set(message.id, message.text);
  }
  for (const messages of threads) for (const message of messages) {
    gone.delete(message.id);
    if (message.isRetracted) withdraw(message.content, getCheckPhoneRealChatText({ ...message, isRetracted: false }));
  }
  for (const text of gone.values()) if (!text?.endsWith("撤回了一條訊息")) withdraw(text);
  const seenTexts: (string | undefined)[] = [];
  const livePosts = new Set<string>(), liveComments = new Set<string>();
  const allComments = new Map<string, ReturnType<typeof loadAllMomentComments>>();
  for (const comment of loadAllMomentComments()) {
    const list = allComments.get(comment.postId);
    if (list) list.push(comment); else allComments.set(comment.postId, [comment]);
  }
  for (const post of getAllPosts()) {
    if (post.authorType !== "user" && post.authorId !== characterId) continue;
    const comments = allComments.get(post.id) ?? [];
    const open = canCharacterSeeMomentPost(post, characterId);
    const visible = new Set((open ? getVisibleMomentCommentsForCharacter(post, characterId, comments) : []).map((comment) => comment.id));
    if (open) { livePosts.add(`real_moment_${post.id}`); seenTexts.push(post.content, post.photoDescription); }
    else withdraw(post.content, post.photoDescription);
    for (const comment of comments) {
      if (visible.has(comment.id)) { liveComments.add(comment.id); seenTexts.push(comment.content); }
      else withdraw(comment.content);
    }
  }
  for (const item of saved.momentsFeed ?? []) {
    if (!item?.id?.startsWith("real_moment_")) continue;
    if (!livePosts.has(item.id)) withdraw(item.body, item.photoDescription);
    for (const comment of item.comments ?? []) if (!liveComments.has(comment.id)) withdraw(comment.text);
  }
  if (hits.size === 0) return shown;

  // 有一樣的才回頭看：還看得到的原文也有這一句，就照留
  const stillSeen = (text: string | undefined) => {
    if (!text) return;
    const flat = squash(text);
    for (const sentence of hits) if (flat.includes(squash(sentence)) && copyPattern(sentence).test(text)) hits.delete(sentence);
  };
  seenTexts.forEach(stillSeen);
  for (const messages of threads) for (const message of messages) {
    if (hits.size === 0) return shown;
    if (!message.isRetracted && isVisibleChatMessage(message)) stillSeen(getCheckPhoneRealChatText(message));
  }
  // 長的先拿掉，整則一樣的不會只剩半句
  const patterns = [...hits].sort((a, b) => b.length - a.length).map(copyPattern);
  if (patterns.length === 0) return shown;
  const clean = (text: string) => {
    const next = patterns.reduce((value, pattern) => value.replace(pattern, ""), text ?? "");
    if (next === text) return text;
    const tidy = next.replace(/「」|『』|“”|""|（）|\(\)|【】/g, "").trim();
    return /[\p{L}\p{N}]/u.test(tidy) ? tidy : "";
  };
  const cleanThread = <T extends CheckPhoneChatPayload["conversations"][number] | CheckPhoneChatPayload["groups"][number]>(item: T): T[] => {
    if (item?.id?.startsWith("real_")) return [item];
    const messages = (item.messages ?? []).flatMap((message) => {
      const text = clean(message.text);
      return text === message.text ? [message] : text ? [{ ...message, text }] : [];
    });
    // 列表那一行整句被藏掉，就改成剩下的最後一則
    const preview = clean(item.preview) || messages[messages.length - 1]?.text || "";
    if (!messages.length && (item.messages?.length || !preview)) return [];
    return [{ ...item, messages, preview }];
  };
  return {
    ...shown,
    conversations: shown.conversations.flatMap(cleanThread),
    groups: shown.groups.flatMap(cleanThread),
    momentsFeed: shown.momentsFeed.flatMap((item) => {
      if (item?.id?.startsWith("real_")) return [item];
      const body = clean(item.body), photoDescription = item.photoDescription ? clean(item.photoDescription) || undefined : item.photoDescription;
      if (!body && item.body && !photoDescription && !item.photoUrl) return [];
      return [{ ...item, body, ...(item.photoDescription ? { photoDescription } : {}), comments: (item.comments ?? []).flatMap((comment) => {
        const text = clean(comment.text);
        return text === comment.text ? [comment] : text ? [{ ...comment, text }] : [];
      }) }];
    }),
    contacts: shown.contacts.map((item) => ({ ...item, note: clean(item.note) })),
  };
}

/** 給模型看的聊天資料：現在的真實內容，加上次快照的摘要（送出前才組，上次之後收回的不會再帶出去） */
function buildChatSnapshotSummary(characterId: string, previous?: CheckPhoneChatPayload | null): string {
  const last = previous ? formatSnapshotSummary(recheckCheckPhoneChatPayload(characterId, previous)) : "";
  return [
    formatRealChatSnapshotForPrompt(buildRealCheckPhoneChatPayload(characterId)),
    last ? "\n[上次完整快照摘要]\n" + last : "",
  ].filter(Boolean).join("\n");
}

function formatRealChatSnapshotForPrompt(realPayload: CheckPhoneChatPayload): string {
  const conversationLines = realPayload.conversations.map((item) => `- 會話 ${item.name}｜${item.preview}`);
  const groupLines = realPayload.groups.map((item) => `- 群聊 ${item.name}｜${item.preview}`);
  // 留言只帶畫面上會列出的那幾則貼文，貼文多了提示詞才不會一直變長
  const momentLines = realPayload.momentsFeed.flatMap((item, index) => [
    `- 朋友圈 ${item.authorLabel}｜${item.body}`,
    ...(index < REAL_MOMENT_LIMIT ? item.comments : []).map((comment) =>
      `  - 留言 ${comment.authorLabel}${comment.replyToLabel ? ` 回覆 ${comment.replyToLabel}` : ""}｜${comment.text}`),
  ]);
  const contactLines = realPayload.contacts.map((item) => `- 聯絡人 ${item.name}｜${item.tagLabel}｜${item.note}`);
  return [
    "[真實會話]",
    conversationLines.length > 0 ? conversationLines.join("\n") : "- 無",
    "",
    "[真實群聊]",
    groupLines.length > 0 ? groupLines.join("\n") : "- 無",
    "",
    "[真實朋友圈]",
    momentLines.length > 0 ? momentLines.join("\n") : "- 無",
    "",
    "[真實聯絡人]",
    contactLines.length > 0 ? contactLines.join("\n") : "- 無",
  ].join("\n");
}

function mergeChatPayload(
  realPayload: CheckPhoneChatPayload,
  supplemental: Partial<CheckPhoneChatPayload> | null,
  characterId: string,
): CheckPhoneChatPayload {
  const characters = loadCharacters();
  const characterName = characters.find((item) => item.id === characterId)?.name ?? "";
  const userName = resolveUserIdentity(characterId, "checkphone")?.name ?? "使用者";
  // 只攔使用者名稱（防偽造）和角色自己的名字（防自聊）；其他角色卡不再一刀切拉黑，
  // 否則生成的同世界配角（也是角色卡）永遠進不了補充會話/動態/聯絡人
  const blockedNpcOnlyNames = new Set<string>(
    [normalizeEntityName(userName), normalizeEntityName(characterName)].filter(Boolean),
  );
  const realConversationNames = new Set(realPayload.conversations.map((item) => normalizeEntityName(item.name)).filter(Boolean));
  const realGroupNames = new Set(realPayload.groups.map((item) => normalizeEntityName(item.name)).filter(Boolean));
  const mergeBy = <T extends { id: string }>(base: T[], extra: T[], keyFn?: (item: T) => string) => {
    // 真的那幾個各自是一筆，同名也都留；補充的才照名字去重
    const seen = new Set<string>(base.map((item) => keyFn ? keyFn(item) : item.id));
    const result: T[] = [...base];
    for (const item of extra) {
      const key = keyFn ? keyFn(item) : item.id;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(item);
    }
    return result;
  };

  return {
    headerTitle: realPayload.headerTitle,
    headerSubtitle: realPayload.headerSubtitle,
    conversations: mergeBy(
      realPayload.conversations,
      (supplemental?.conversations ?? []).filter((item) => {
        const name = normalizeEntityName(item.name);
        return !!name && !blockedNpcOnlyNames.has(name) && !realConversationNames.has(name);
      }),
      (item) => normalizeEntityName(item.name) || item.id,
    ).slice(0, 10),
    groups: mergeBy(
      realPayload.groups,
      (supplemental?.groups ?? []).filter((item) => {
        const groupName = normalizeEntityName(item.name);
        if (groupName && realGroupNames.has(groupName)) return false;
        const user = normalizeEntityName(userName);
        if (!user) return true;
        if (mentionsName(item.preview, user)) return false;
        return !item.messages.some((message) =>
          normalizeEntityName(message.authorLabel) === user || mentionsName(message.text, user));
      }),
      (item) => normalizeEntityName(item.name) || item.id,
    ).slice(0, 8),
    momentsFeed: mergeBy(
      realPayload.momentsFeed,
      (supplemental?.momentsFeed ?? []).filter(
        (item) => {
          const author = normalizeEntityName(item.authorLabel);
          return !!author && !blockedNpcOnlyNames.has(author);
        },
      ),
      (item) => `${item.id}::${item.authorLabel}::${item.body}`,
    ).slice(0, REAL_MOMENT_LIMIT),
    contacts: mergeBy(
      [],
      (supplemental?.contacts ?? []).filter((item) => {
        const name = normalizeEntityName(item.name);
        return !!name && !blockedNpcOnlyNames.has(name);
      }),
      (item) => normalizeEntityName(item.name) || item.id,
    ).slice(0, 12),
  };
}

/** 冒用使用者的都擋掉之後，還有沒有剩下補充的內容 */
function hasChatSupplement(payload: CheckPhoneChatPayload): boolean {
  return [...payload.conversations, ...payload.groups, ...payload.momentsFeed, ...payload.contacts].some((item) => !item.id.startsWith("real_"));
}

/** 角色在 Float 其他 App 的真實資料（短摘要），讓查手機和它對得上。 */
export function buildCheckPhoneRealAppContext(characterId: string, appId: CheckPhoneAppId): string {
  if (appId === "assets") {
    const wallet = loadCharWallet(characterId);
    if (!wallet.enabled || wallet.balance == null) return "";
    const recent = wallet.entries
      .slice(0, 5)
      .map((entry) => `${entry.title} ${entry.amount > 0 ? "+" : ""}${formatCharMoney(entry.amount)}`)
      .join("、");
    return [
      "[資產：角色真實錢包]",
      `{{char}}手頭現金/日常帳戶現在大約 ${formatCharMoney(wallet.balance)} 元${recent ? `；最近收支：${recent}` : ""}。`,
      "資產頁的日常帳戶餘額和近期收支要和這裡對得上；其他帳戶可以另外補。",
    ].join("\n");
  }
  if (appId === "xiaohongshu") {
    const notes = loadXiaohongshuState().notes
      .filter((note) => note.source === "character" && note.authorId === characterId)
      .sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
      .slice(0, 5);
    if (notes.length === 0) return "";
    return [
      "[小紅書：角色真的發過的筆記]",
      ...notes.map((note) => {
        const firstLine = note.body.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? "";
        return `- ${note.title || "（無標題）"}：${firstLine.slice(0, 60)}（讚 ${note.likeCount}、留言 ${note.comments.length}）`;
      }),
      "「我的筆記」要包含這些（標題與內容一致），可以再補幾篇；不要和它們矛盾。",
    ].join("\n");
  }
  return "";
}

// 舊版內建預設的英文「使用者事實約束」：存著的預設沒改過時，送出前換成台灣繁體版；改過的不動。
function upgradeLegacyCheckPhoneText(messages: LLMMessage[], timeZone?: string | null): LLMMessage[] {
  const offset = zoneOffsetLabel(normalizeTimeZone(timeZone) ?? getSystemTimeZone());
  for (const message of messages) {
    if (message.role === "system" && typeof message.content === "string" && message.content.includes("Do not invent or fabricate")) {
      message.content = upgradeLegacyCheckPhoneGuard(message.content);
    }
    if (message.role === "system" && typeof message.content === "string") {
      message.content = applyCheckPhoneTimeOffset(message.content, offset);
    }
  }
  return messages;
}

/**
 * 查手機是想像類 App，不帶完整的現實世界段；但他和使用者的關係、能不能見面是事實，
 * 沒寫時曖昧的角色手機裡像交往多年、不能見面的角色相簿裡出現兩人出遊。只寫設定過的。
 */
export function buildCheckPhoneRelationLines(characterId: string, userName: string): string[] {
  const out: string[] = [];
  try {
    const rel = buildRelationshipLine(characterId, userName).replace(/照這個關係互動。$/, "").trim();
    if (rel) out.push(`${rel}手機裡和${userName}有關的內容照這個關係。`);
    // 可以見面時 describeMeetMode 回空，不寫
    const meet = describeMeetMode(getMeetMode(characterId));
    if (meet) out.push(`你們能不能見面：${meet}。手機裡和${userName}有關的照片、行程、紀錄要符合這點。`);
  } catch { /* 沒設定不擋生成 */ }
  return out;
}

/** 這幾個 App 沒有金額欄位，不用交代幣別和物價 */
const NO_MONEY_APPS = new Set<CheckPhoneAppId>(["phone", "photos", "music", "reading", "youtube", "bilibili", "douban"]);

/** currency 給 null＝這次要的 App 都沒有金額欄位 */
export function buildCheckPhoneTimeAnchor(timeZone?: string | null, lastRefreshAt?: string, relationLines: string[] = [], currency: CurrencyInfo | null = DEFAULT_CURRENCY): string {
  const { timeContext, characterTimeZone } = buildCharacterTimeContext(timeZone);
  // 角色在別的時區時，跟上面一樣寫他當地的時間並標明時區
  const last = lastRefreshAt ? formatPromptTimestamp(lastRefreshAt, characterTimeZone ? { timeZone: characterTimeZone, includeTimeZone: true } : undefined).replace(/^\(|\)$/g, "") : "";
  const anchor = [
    "[時間錨點]",
    timeContext,
    last ? `上次刷新這支手機：${last}。新內容以上次之後到現在發生的為主。` : "",
    "所有日期、時間與時間戳都以現在為準往前推，不要晚於現在；範例裡的日期只是格式示意，不要照抄。",
    currency ? `金額以${currency.name}計價、符號寫「${currency.symbol}」，照當地物價；只要求純數字的欄位也用這個幣別估。人設或世界觀另有貨幣時以那個為準。` : "",
  ].filter(Boolean).join("\n");
  return relationLines.length ? `${anchor}\n\n[你們的關係]\n${relationLines.join("\n")}` : anchor;
}

async function buildCheckPhoneAppMessages(
  characterId: string,
  appId: CheckPhoneAppId,
  preset: PresetConfig | null,
  worldBooks: WorldBookConfig[],
  regexes: RegexConfig[],
  options?: { snapshotSummary?: string | (() => string); lastRefreshAt?: string; batchAppIds?: CheckPhoneAppId[]; firstTimeAppIds?: CheckPhoneAppId[] },
  /** 提示詞檢視用不連線的那份 */ remember = retrieveMemoriesForPrompt,
): Promise<LLMMessage[]> {
  await nextPaint(); // 先讓「生成中」畫出來
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) throw new Error("角色不存在");

  const userIdentity = resolveUserIdentity(characterId, "checkphone");
  const settings = loadCheckPhoneSettings();
  const memConfig = loadMemoryConfig();
  const recentOptions = { userName: userIdentity?.name ?? "使用者", history: [] };
  const recall = prepareShortTermContext(characterId, "checkphone", { ...recentOptions, activationOnly: true });

  const [memories, coreMemories] = await Promise.all([
    remember(characterId, recall.wbActivationContext, memConfig, { events: recall.recallEvents }).catch(() => null),
    retrieveCoreMemoriesForPrompt(characterId, memConfig).catch(() => null),
  ]);
  // 想記憶要等：等的時候收回、隱藏的不能照送，近況重讀一次
  const { recentBlocks, wbActivationContext, unifiedRecentItems } = prepareShortTermContext(characterId, "checkphone", recentOptions);

  const batchAppIds = options?.batchAppIds?.length ? options.batchAppIds : [appId];
  const appTags = [
    "checkphone",
    ...batchAppIds.map((targetId) => getCheckPhonePromptTags(targetId)[1]),
  ];
  const messages = upgradeLegacyCheckPhoneText(assemblePromptPayload({
    // 想像類 App：本體角色不套本體規則，改說明這是一起想像的故事
    imaginative: true,
    character,
    history: [],
    preset,
    worldBooks,
    regexes,
    userIdentity,
    appId: "checkphone",
    appTags,
    scheduleSummary: [buildRecentDaysSchedule(characterId), buildLifePromptLine(characterId, "checkphone")].filter(Boolean).join("\n"),
    coreMemories: coreMemories ? formatCoreMemories(coreMemories) : "",
    longTermMemories: memories ? formatLongTermMemories(memories) : "",
    worldBookActivationContext: wbActivationContext,
    recentBlocks,
    unifiedRecentItems,
    phoneAppId: appId,
    phoneAppLabel: batchAppIds.map((targetId) => CHECKPHONE_APP_SPECS[targetId].label).join("、"),
    phoneSnapshotSummary: (typeof options?.snapshotSummary === "function" ? options.snapshotSummary() : options?.snapshotSummary) ?? "",
    phoneLastRefreshAt: options?.lastRefreshAt ?? "",
    checkPhoneBilingualInstruction: buildCheckPhoneBilingualInstruction(
      settings.bilingualTranslationEnabled,
      settings.bilingualTranslationPrompt,
    ),
  }), character.timeZone);
  // 時間錨點放在程式碼裡：自訂預設不會收到模板更新，這樣所有預設都拿得到今天的日期。
  messages.push({
    role: "system",
    content: buildCheckPhoneTimeAnchor(character.timeZone, options?.lastRefreshAt, buildCheckPhoneRelationLines(characterId, userIdentity?.name?.trim() || "使用者"), batchAppIds.every(id => NO_MONEY_APPS.has(id)) ? null : resolveCharacterCurrency(characterId)),
  });
  const realAppContext = batchAppIds
    .map((targetId) => buildCheckPhoneRealAppContext(characterId, targetId))
    .filter(Boolean)
    .join("\n\n")
    .replace(/\{\{char\}\}/g, character.name);
  if (realAppContext) messages.push({ role: "system", content: realAppContext });
  if (batchAppIds.length > 1) {
    messages.push({
      role: "system",
      content: [
        `本輪要一次生成 ${batchAppIds.length} 個查手機應用：${batchAppIds.map((id) => `${id}（${checkPhoneUiLabel(CHECKPHONE_APP_SPECS[id].label)}）`).join("、")}。`,
        "上文已經給出每個應用各自的輸出契約。請依次完成全部應用；每段內部嚴格沿用該應用原契約，不要互相混合。",
        // 快照摘要是全部應用共用一塊：第一次生成的那幾個沒有上次內容，講清楚才不會硬寫成延續。
        ...(options?.firstTimeAppIds?.length
          ? [`這些應用沒有上次的快照，是第一次生成，不要寫成重新整理或延續：${options.firstTimeAppIds.join("、")}。`]
          : []),
        "必須使用以下純文字邊界包裹每個應用，邊界之外不要輸出任何文字，也不要使用 Markdown 程式碼區塊：",
        ...batchAppIds.flatMap((id) => [
          `<<<APP:${id}>>>`,
          "（這裡放該應用原契約要求的完整輸出）",
          "<<<END_APP>>>",
        ]),
      ].join("\n"),
    });
  }
  // 聊天補充塊要知道使用者叫什麼，才不會另寫一個跟使用者的「補充會話」或冒用他的名字（合併時這種會被擋掉，白生成）。
  const chatUserLine = buildCheckPhoneChatUserLine(userIdentity?.name);
  if (batchAppIds.length > 1 && batchAppIds.includes("chat")) {
    // 多應用批次：不能叫模型「只輸出聊天塊」，否則和上面的分段邊界互相矛盾。
    messages.push({
      role: "system",
      content:
        "背景資料生成任務：不要以角色身份回覆使用者，不要對使用者說話，不要使用 (breath) 等語音標記。chat 那一段只用 #補充會話 / #補充群聊 / #補充動態 / #補充聯絡人 區塊格式；其他應用照各自契約，每段都要用邊界包好。" + chatUserLine,
    });
  } else if (batchAppIds.includes("chat")) {
    // 背景資料生成任務的收尾提醒：預設裡的格式指示在提示詞最前面，模型常被後面的人設與對話紀錄拉回聊天模式、
    // 直接以角色身份回覆使用者，導致解析不到任何補充塊。放在最後一句，生成前再提醒一次。
    // 放程式碼裡而不是預設裡：自訂預設自帶一份簡體版指示，內建預設不升版本也不會重刷，預設層的防線到不了模型。
    messages.push({
      role: "system",
      content:
        "背景資料生成任務：只輸出 #補充會話 / #補充群聊 / #補充動態 / #補充聯絡人 區塊格式。不要以角色身份回覆使用者，不要對使用者說話，不要使用 (breath) 等語音標記。每個 #補充會話 只寫該聯絡人本人和手機主人的對話，不要把第三個人的話寫進別人的私聊裡；第三個人要說話時，另開一個屬於他的 #補充會話。句尾不要加 [名字] 這類標籤。" + chatUserLine,
    });
  }
  return messages;
}

function normalizeNotesPayload(payload: unknown): CheckPhoneNotesPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const notesRaw = Array.isArray(record.notes) ? record.notes : [];
  const notes = notesRaw
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const note = item as Record<string, unknown>;
      const id = typeof note.id === "string" && note.id.trim() ? note.id.trim() : `note_${index + 1}`;
      const title = typeof note.title === "string" ? note.title.trim() : "";
      const body = typeof note.body === "string" ? note.body.trim() : "";
      const imageDescription = typeof note.imageDescription === "string" ? note.imageDescription.trim() : "";
      const tagLabel = typeof note.tagLabel === "string" ? note.tagLabel.trim() : "";
      const preview = deriveNotePreview(body) || title;
      const updatedLabel = typeof note.updatedLabel === "string" ? note.updatedLabel.trim() : "";
      const pinned = note.pinned === true;
      if (!title && !body) return null;
      return { id, title, preview, body, imageDescription, tagLabel, updatedLabel, pinned, tone: "ivory" as const };
    })
    .filter(Boolean) as CheckPhoneNotesPayload["notes"];

  if (notes.length === 0) return null;
  // 最多置頂兩則，全部置頂等於沒置頂
  notes.filter((note) => note.pinned).slice(2).forEach((note) => { note.pinned = false; });

  return {
    headerTitle: "備忘錄",
    headerSubtitle: "最近寫下的碎片",
    notes: notes.slice(0, 9),
  };
}


function deriveNotePreview(body: string): string {
  return clipText(body
    .split(/\n+/)
    .map((line) => line.trim())
    .find(Boolean) ?? "", 48);
}

function parseNotesPinned(value: string | undefined): boolean {
  return value?.trim() === "是";
}

function parseNotesBlockPayload(text: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const matches = [...source.matchAll(/^#{1,3}\s*[備备][忘][錄录]\s*(\d+)\s*[:：]?\s*$/gm)];
  if (matches.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到 #備忘錄N 分類" };
  }

  const notes = matches.map((current, index) => {
    const next = matches[index + 1];
    const start = (current.index ?? 0) + current[0].length;
    const end = next?.index ?? source.length;
    const fields = parseTakeoutTaggedFields(source.slice(start, end).trim());
    const order = String(index + 1);
    return {
      id: `note_${order}`,
      title: fields["標題"] || "",
      updatedLabel: fields["時間"] || "",
      pinned: parseNotesPinned(fields["置頂"]),
      tagLabel: fields["標籤"] || "",
      imageDescription: fields["圖片描述"] || "",
      body: fields["正文"] || "",
    };
  });

  return {
    parsed: { notes },
    sanitizedCandidate: source,
    parseMode: "sanitized",
  };
}

function parseBlockBoolean(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  return normalized === "是" || normalized === "true" || normalized === "yes";
}

function normalizeEmailPayload(payload: unknown): CheckPhoneEmailPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const emailsRaw = Array.isArray(record.emails) ? record.emails : Array.isArray(record.mails) ? record.mails : [];
  const emails = emailsRaw
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const email = item as Record<string, unknown>;
      const id = typeof email.id === "string" && email.id.trim() ? email.id.trim() : `mail_${index + 1}`;
      const senderName = typeof email.senderName === "string" ? email.senderName.trim() : "";
      const senderAddress = typeof email.senderAddress === "string" ? email.senderAddress.trim() : "";
      const subject = typeof email.subject === "string" ? email.subject.trim() : "";
      const timeLabel = typeof email.timeLabel === "string" ? email.timeLabel.trim() : "";
      const body = typeof email.body === "string" ? email.body.trim() : "";
      const recipientLabel = typeof email.recipientLabel === "string" ? email.recipientLabel.trim() : "";
      const attachmentLabel =
        typeof email.attachmentLabel === "string" && email.attachmentLabel.trim() ? email.attachmentLabel.trim() : undefined;
      const unread = email.unread === true;
      const starred = email.starred === true;
      if (!senderName && !subject && !body) return null;
      return {
        id,
        senderName,
        senderAddress,
        subject,
        preview: buildEmailPreview(body),
        timeLabel,
        body,
        recipientLabel,
        unread,
        starred,
        attachmentLabel,
      };
    })
    .filter(Boolean) as CheckPhoneEmailPayload["emails"];

  if (emails.length === 0) return null;

  return {
    headerTitle: "郵箱",
    headerSubtitle: "最近的收件箱",
    emails: emails.slice(0, 18),
  };
}


function parseEmailBlockPayload(text: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const matches = [...source.matchAll(/^#{1,3}\s*[郵邮]件\s*(\d+)\s*[:：]?\s*$/gm)];
  if (matches.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到 #郵件N 分類" };
  }

  const emails = matches.map((current, index) => {
    const next = matches[index + 1];
    const start = (current.index ?? 0) + current[0].length;
    const end = next?.index ?? source.length;
    const fields = parseTakeoutTaggedFields(source.slice(start, end).trim());
    const order = String(index + 1);
    return {
      id: `mail_${order}`,
      senderName: fields["發件人"] || "",
      senderAddress: fields["郵箱"] || "",
      subject: fields["主題"] || "",
      timeLabel: fields["時間"] || "",
      body: fields["正文"] || "",
      recipientLabel: fields["收件人"] || "",
      unread: parseBlockBoolean(fields["未讀"]),
      starred: parseBlockBoolean(fields["星標"]),
      attachmentLabel: fields["附件"] || undefined,
    };
  });

  return {
    parsed: { emails },
    sanitizedCandidate: source,
    parseMode: "sanitized",
  };
}

const CHECKPHONE_TAKEOUT_CATEGORIES: CheckPhoneTakeoutCategory[] = [
  "美食",
  "飲品",
  "商超",
  "藥品",
  "其他",
];

const CHECKPHONE_METRIC_UNIT_MULTIPLIERS: Array<[string, number]> = [
  ["萬億", 1_000_000_000_000],
  ["兆", 1_000_000_000_000],
  ["十億", 1_000_000_000],
  ["千萬", 10_000_000],
  ["百萬", 1_000_000],
  ["億", 100_000_000],
  ["億", 100_000_000],
  ["萬", 10_000],
  ["萬", 10_000],
  ["千", 1_000],
  ["k", 1_000],
  ["K", 1_000],
  ["w", 10_000],
  ["W", 10_000],
  ["m", 1_000_000],
  ["M", 1_000_000],
  ["b", 1_000_000_000],
  ["B", 1_000_000_000],
];

const CHECKPHONE_METRIC_UNIT_PATTERN = /(-?\d+(?:\.\d+)?)(萬億|兆|十億|千萬|百萬|億|億|萬|萬|千|[kKwWmMbB])?/;

const CHECKPHONE_METRIC_WORD_ALIASES: Array<[RegExp, string]> = [
  [/thousands?/gi, "k"],
  [/millions?/gi, "M"],
  [/billions?/gi, "B"],
];

/**
 * 查手機各 APP 通用的數值解析：容忍 LLM 寫出的各種計數單位與噪聲。
 * 支援 1234 / 1,234 / 1.2k / 28w / 2.3M / 1.5B / 3.4千 / 5.6萬 / 1.2億 / 2.3 million 等寫法，
 * 也容忍全形數字、前後綴文字（如「約」「+」「次播放」）。無法識別時返回 NaN。
 */
function parseCheckPhoneMetricValue(value: unknown, stripPattern?: RegExp): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : Number.NaN;
  if (typeof value !== "string") return Number.NaN;
  // 只讀寫著數字的那一行：兩行是兩個數字，不接成一個大的
  const line = value.split(/\r?\n/).find((entry) => /[\d０-９]/.test(entry)) ?? value;
  // 空白隔開的千分位先接回來；其他隔著空白的是兩個數字，讀不出來就當沒寫
  const spaced = plainAmount(line).trim().replace(/(\d)[^\S\n](?=\d{3}(?!\d))/g, "$1");
  if (/\d\s+\d/.test(spaced)) return Number.NaN;
  let normalized = spaced.replace(/[,，、\s_]/g, "");
  for (const [pattern, alias] of CHECKPHONE_METRIC_WORD_ALIASES) {
    normalized = normalized.replace(pattern, alias);
  }
  if (stripPattern) normalized = normalized.replace(stripPattern, "");
  normalized = normalized.trim();
  if (!normalized) return Number.NaN;
  const match = normalized.match(CHECKPHONE_METRIC_UNIT_PATTERN);
  if (!match) return Number.NaN;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return Number.NaN;
  const unit = match[2] || "";
  if (!unit) return base;
  const multiplier = CHECKPHONE_METRIC_UNIT_MULTIPLIERS.find(([token]) => token === unit)?.[1] ?? 1;
  return multiplier === 1 ? base : Math.round(base * multiplier);
}

function parseCheckPhoneMetricInteger(value: unknown, stripPattern?: RegExp): number {
  const parsed = parseCheckPhoneMetricValue(value, stripPattern);
  return Number.isFinite(parsed) ? Math.round(parsed) : Number.NaN;
}

/** 清單有上限，但別筆還指著的不裁掉，免得連結落空 */
function keepLinked<T extends { id: string }>(items: T[], limit: number, linkedIds: Iterable<string>): T[] {
  const linked = new Set(linkedIds);
  return items.filter((item, index) => index < limit || linked.has(item.id));
}

function parseTakeoutAmount(value: string | undefined): number {
  return parseCheckPhoneMetricValue(value, /[¥￥$＄元塊錢]/g);
}

const SIMPLIFIED_TAG_CHAR_MAP: Record<string, string> = {
  备: "備", 录: "錄", 标: "標", 题: "題", 时: "時", 间: "間", 顶: "頂", 签: "籤",
  图: "圖", 邮: "郵", 会: "會", 话: "話", 账: "賬", 户: "戶", 观: "觀", 记: "記",
  频: "頻", 订: "訂", 阅: "閱", 赞: "贊", 过: "過", 动: "動", 态: "態", 贴: "貼",
  发: "發", 评: "評", 论: "論", 游: "遊", 戏: "戲", 库: "庫", 愿: "願", 单: "單",
  药: "藥", 饮: "飲", 视: "視", 辑: "輯", 线: "線", 绪: "緒", 联: "聯", 络: "絡",
  称: "稱", 号: "號", 备註: "備註", 内: "內", 响: "響", 应: "應", 对: "對", 象: "象",
  价: "價", 格: "格", 类: "類", 型: "型", 员: "員", 数: "數", 长: "長", 乐: "樂",
  听: "聽", 读: "讀", 写: "寫", 画: "畫", 册: "冊", 夹: "夾", 历: "歷", 览: "覽",
  选: "選", 择: "擇", 详: "詳", 细: "細", 简: "簡", 介: "介", 绍: "紹", 术: "術",
};

// 模板標籤已改成台灣用語；解析時新舊兩種寫法都換到同一個內部鍵名。
function normalizeTaggedFieldKey(key: string): string {
  return applyTaggedFieldKeyAliases(key.replace(/./g, (ch) => SIMPLIFIED_TAG_CHAR_MAP[ch] ?? ch).trim());
}

function parseTakeoutTaggedFields(block: string): Record<string, string> {
  const fields: Record<string, string> = {};
  const lines = normalizeSimplifiedText(stripJsonWrapperNoise(block)).replace(/\r/g, "").split("\n");
  let currentKey = "";
  let buffer: string[] = [];

  const flush = () => {
    if (!currentKey) return;
    fields[currentKey] = buffer.join("\n").trim();
    currentKey = "";
    buffer = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const match = line.match(/^\[([^\]]+)\]\s*(.*)$/);
    if (match && isCheckPhoneFieldKey(match[1] || "")) {
      flush();
      currentKey = normalizeTaggedFieldKey(match[1] || "");
      buffer = [match[2] ?? ""];
      continue;
    }
    if (!currentKey) continue;
    buffer.push(line);
  }

  flush();
  return fields;
}

function parseBlockInteger(value: string | undefined): number {
  return parseCheckPhoneMetricInteger(value);
}

function parseBlockList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(/[\n,，、/|]+/g)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function extractTopLevelTaggedBlocks(source: string, label: string): Array<{ order: string; fields: Record<string, string> }> {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const normalizedSource = normalizeSimplifiedText(source);
  const matches = [...normalizedSource.matchAll(new RegExp(`^#\\s*${escaped}(\\d+)\\s*$`, "gm"))];
  const allHeadings = [...normalizedSource.matchAll(checkPhoneHeadingPattern("gm"))];
  return matches.map((current, index) => {
    const start = (current.index ?? 0) + current[0].length;
    const next = allHeadings.find((match) => (match.index ?? 0) > (current.index ?? 0));
    const end = next?.index ?? normalizedSource.length;
    return {
      order: current[1] || String(index + 1),
      fields: parseTakeoutTaggedFields(normalizedSource.slice(start, end).trim()),
    };
  });
}

function parseTakeoutBlockPayload(text: string): {
  parsed: unknown | null;
  sanitizedCandidate: string;
  parseMode: "sanitized" | "failed";
  parseError?: string;
} {
  const source = normalizeCheckPhoneSource(text);
  if (!source) {
    return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };
  }

  const sectionMatches = [...source.matchAll(/^#\s*(美食|飲品|商超|藥品|其他)\s*$/gm)];
  if (sectionMatches.length === 0) {
    return {
      parsed: null,
      sanitizedCandidate: source,
      parseMode: "failed",
      parseError: "未找到外賣分類分類",
    };
  }
  const orders = sectionMatches.flatMap((sectionMatch, sectionIndex) => {
    const category = (sectionMatch[1] || "").trim() as CheckPhoneTakeoutCategory;
    const sectionStart = (sectionMatch.index ?? 0) + sectionMatch[0].length;
    const sectionEnd = sectionMatches[sectionIndex + 1]?.index ?? source.length;
    const sectionBody = source.slice(sectionStart, sectionEnd).trim();
    const postMatches = [...sectionBody.matchAll(/^##\s*訂單(\d+)\s*$/gm)];
    return postMatches.map((current, index) => {
      const next = postMatches[index + 1];
      const start = (current.index ?? 0) + current[0].length;
      const end = next?.index ?? sectionBody.length;
      const block = sectionBody.slice(start, end).trim();
      const fields = parseTakeoutTaggedFields(block);

      const itemIndexes = [...new Set(
        Object.keys(fields)
          .map((key) => key.match(/^商品(\d+)(?:圖示)?$/)?.[1] ?? "")
          .filter(Boolean),
      )]
        .map((value) => Number(value))
        .filter((value) => Number.isFinite(value))
        .sort((a, b) => a - b);

      const items = itemIndexes
        .map((itemIndex) => {
          const name = fields[`商品${itemIndex}`]?.trim() || "";
          const icon = fields[`商品${itemIndex}圖示`]?.trim() || "";
          if (!name || !icon) return null;
          return { name, icon };
        })
        .filter(Boolean);

      return {
        id: `takeout_${category}_${current[1] || index + 1}`,
        shopName: fields["店鋪"] || "",
        category,
        createdAt: fields["時間"] || "",
        icon: fields["圖示"] || "",
        status: fields["狀態"] || "",
        amount: parseTakeoutAmount(fields["金額"]),
        items,
        note: fields["備註"] || undefined,
        scenario: fields["情境"] || "",
        innerVoice: fields["心聲"] || "",
        review: fields["評價"] || undefined,
      };
    });
  });

  if (orders.length === 0) {
    return {
      parsed: null,
      sanitizedCandidate: source,
      parseMode: "failed",
      parseError: "未找到 ##訂單 編號塊",
    };
  }

  const parsed = {
    headerTitle: "外賣",
    headerSubtitle: "最近吃了什麼",
    orders,
  };

  return {
    parsed,
    sanitizedCandidate: JSON.stringify(parsed, null, 2),
    parseMode: "sanitized",
  };
}

function normalizeTakeoutPayload(payload: unknown): CheckPhoneTakeoutPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;

  const orders = (Array.isArray(record.orders) ? record.orders : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `takeout_${index + 1}`;
      const shopName = typeof item.shopName === "string" ? item.shopName.trim() : "";
      const category =
        typeof item.category === "string" && CHECKPHONE_TAKEOUT_CATEGORIES.includes(item.category as CheckPhoneTakeoutCategory)
          ? (item.category as CheckPhoneTakeoutCategory)
          : "其他";
      const createdAtRaw = typeof item.createdAt === "string" ? item.createdAt.trim() : "";
      const createdAt = createdAtRaw && !Number.isNaN(Date.parse(createdAtRaw)) ? createdAtRaw : new Date().toISOString();
      const icon = typeof item.icon === "string" ? item.icon.trim() : "";
      const status = typeof item.status === "string" ? item.status.trim() : "";
      const amount = parseCheckPhoneMetricValue(item.amount);
      const items = (Array.isArray(item.items) ? item.items : [])
        .map((value) => {
          if (typeof value === "string") {
            const name = value.trim();
            return name ? { name, icon } : null;
          }
          if (!value || typeof value !== "object") return null;
          const record = value as Record<string, unknown>;
          const name = typeof record.name === "string" ? record.name.trim() : "";
          const itemIcon = typeof record.icon === "string" && record.icon.trim() ? record.icon.trim() : icon;
          if (!name) return null;
          return { name, icon: itemIcon };
        })
        .filter(Boolean);
      const note = typeof item.note === "string" && item.note.trim() ? item.note.trim() : undefined;
      const scenario = typeof item.scenario === "string" ? item.scenario.trim() : "";
      const innerVoice = typeof item.innerVoice === "string" ? item.innerVoice.trim() : "";
      const review = typeof item.review === "string" && item.review.trim() ? item.review.trim() : undefined;
      if (!shopName && items.length === 0) return null;
      return {
        id,
        shopName,
        category,
        createdAt,
        icon,
        status,
        amount: Number.isFinite(amount) ? Math.max(0, Number(amount)) : 0,
        items,
        note,
        scenario,
        innerVoice,
        review,
      };
    })
    .filter(Boolean) as CheckPhoneTakeoutPayload["orders"];

  const seenIds = new Set<string>();
  const dedupedOrders = orders.filter((order) => {
    if (seenIds.has(order.id)) return false;
    seenIds.add(order.id);
    return true;
  });

  if (dedupedOrders.length === 0) return null;

  return {
    headerTitle:
      typeof record.headerTitle === "string" && record.headerTitle.trim() ? record.headerTitle.trim() : "外賣",
    headerSubtitle:
      typeof record.headerSubtitle === "string" && record.headerSubtitle.trim() ? record.headerSubtitle.trim() : "最近點了什麼",
    orders: dedupedOrders.slice().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 24),
  };
}


function diagnoseTakeoutNormalizeFailure(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "頂層不是物件";
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.orders)) return "orders 不是陣列";
  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));
  const seen = new Set<string>();
  for (let index = 0; index < record.orders.length; index += 1) {
    const entry = record.orders[index];
    if (!entry || typeof entry !== "object") return `orders[${index}] 不是物件`;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) return `orders[${index}].id 缺失`;
    if (seen.has(id)) return `orders 存在重複 id: ${id}`;
    seen.add(id);
    if (typeof item.shopName !== "string" || !item.shopName.trim()) return `orders[${index}].shopName 缺失`;
    if (typeof item.category !== "string" || !CHECKPHONE_TAKEOUT_CATEGORIES.includes(item.category as CheckPhoneTakeoutCategory)) {
      return `orders[${index}].category 非法`;
    }
    if (typeof item.createdAt !== "string" || !isIsoTimestamp(item.createdAt.trim())) return `orders[${index}].createdAt 非法`;
    if (typeof item.icon !== "string" || !item.icon.trim()) return `orders[${index}].icon 缺失`;
    if (typeof item.status !== "string" || !item.status.trim()) return `orders[${index}].status 缺失`;
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.amount))) return `orders[${index}].amount 非法`;
    if (!Array.isArray(item.items) || item.items.length === 0) return `orders[${index}].items 為空`;
    for (let itemIndex = 0; itemIndex < item.items.length; itemIndex += 1) {
      const orderItem = item.items[itemIndex];
      if (typeof orderItem === "string" && orderItem.trim()) continue;
      if (!orderItem || typeof orderItem !== "object") return `orders[${index}].items[${itemIndex}] 非法`;
      const orderItemRecord = orderItem as Record<string, unknown>;
      if (typeof orderItemRecord.name !== "string" || !orderItemRecord.name.trim()) {
        return `orders[${index}].items[${itemIndex}].name 缺失`;
      }
      if (typeof orderItemRecord.icon !== "string" || !orderItemRecord.icon.trim()) {
        return `orders[${index}].items[${itemIndex}].icon 缺失`;
      }
    }
    if (typeof item.scenario !== "string" || !item.scenario.trim()) return `orders[${index}].scenario 缺失`;
    if (typeof item.innerVoice !== "string" || !item.innerVoice.trim()) return `orders[${index}].innerVoice 缺失`;
  }
  return "結構存在欄位缺失、列舉非法或重複id";
}

function parseSteamNumericField(value: string | undefined): number {
  return parseCheckPhoneMetricValue(value, /[¥￥$＄元塊錢小時時]/g);
}

function parseSteamProgressField(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return Number.NaN;
  return parseCheckPhoneMetricValue(value.replace(/^百分之/, ""), /[％%]/g);
}

function clampSteamProgressPercent(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

function parseSteamBlockPayload(text: string): {
  parsed: unknown | null;
  sanitizedCandidate: string;
  parseMode: "sanitized" | "failed";
  parseError?: string;
} {
  const source = normalizeCheckPhoneSource(text);
  if (!source) {
    return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };
  }

  const sections = [...source.matchAll(/^#\s*(最近在玩|願望單|遊戲庫)\s*$/gm)];
  if (sections.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到遊戲庫分類" };
  }

  const firstSectionIndex = sections[0]?.index ?? 0;
  const profileBlock = source.slice(0, firstSectionIndex).trim();
  const profileFields = parseTakeoutTaggedFields(profileBlock);

  const parseSectionGames = (sectionName: "最近在玩" | "願望單" | "遊戲庫") => {
    const sectionIndex = sections.findIndex((match) => (match[1] || "").trim() === sectionName);
    if (sectionIndex < 0) return [];
    const current = sections[sectionIndex];
    const start = (current.index ?? 0) + current[0].length;
    const end = sections[sectionIndex + 1]?.index ?? source.length;
    const body = source.slice(start, end).trim();
    const gameMatches = [...body.matchAll(/^##\s*遊戲(\d+)\s*$/gm)];
    return gameMatches.map((gameMatch, index) => {
      const next = gameMatches[index + 1];
      const blockStart = (gameMatch.index ?? 0) + gameMatch[0].length;
      const blockEnd = next?.index ?? body.length;
      const fields = parseTakeoutTaggedFields(body.slice(blockStart, blockEnd).trim());
      const gameId = `steam_${sectionName}_${gameMatch[1] || index + 1}`;
      if (sectionName === "最近在玩") {
        return {
          id: gameId,
          title: fields["遊戲名"] || "",
          icon: fields["圖示"] || "",
          genre: fields["型別"] || "",
          totalHours: parseSteamNumericField(fields["總時長"]),
          recentHours: parseSteamNumericField(fields["近兩週時長"]),
          progressPercent: parseSteamProgressField(fields["進度"]),
          lastPlayedAt: fields["上次遊玩"] || "",
          status: fields["狀態"] || "",
          note: fields["感想"] || "",
        };
      }
      if (sectionName === "願望單") {
        return {
          id: gameId,
          title: fields["遊戲名"] || "",
          icon: fields["圖示"] || "",
          genre: fields["型別"] || "",
          price: parseSteamNumericField(fields["價格"]),
          reason: fields["想玩原因"] || "",
        };
      }
      return {
        id: gameId,
        title: fields["遊戲名"] || "",
        icon: fields["圖示"] || "",
        genre: fields["型別"] || "",
        totalHours: parseSteamNumericField(fields["總時長"]),
        progressPercent: parseSteamProgressField(fields["進度"]),
        lastPlayedAt: fields["上次遊玩"] || "",
        status: fields["狀態"] || "",
        note: fields["感想"] || "",
      };
    });
  };

  const parsed = {
    headerTitle: "遊戲庫",
    profile: {
      name: profileFields["暱稱"] || "",
      handle: profileFields["帳號"] || "",
      bio: profileFields["簡介"] || "",
    },
    recentlyPlayed: parseSectionGames("最近在玩"),
    wishlist: parseSectionGames("願望單"),
    library: parseSectionGames("遊戲庫"),
  };

  return {
    parsed,
    sanitizedCandidate: JSON.stringify(parsed, null, 2),
    parseMode: "sanitized",
  };
}

function normalizeSteamPayload(payload: unknown): CheckPhoneSteamPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const profileRecord = record.profile && typeof record.profile === "object" ? (record.profile as Record<string, unknown>) : null;

  const profile = {
    name: profileRecord && typeof profileRecord.name === "string" ? normalizeRedditMultilineText(profileRecord.name) : "",
    handle: profileRecord && typeof profileRecord.handle === "string" ? normalizeRedditMultilineText(profileRecord.handle) : "",
    bio: profileRecord && typeof profileRecord.bio === "string" ? normalizeRedditMultilineText(profileRecord.bio) : "",
  };

  const fallbackTimestamp = (value: string) =>
    value && !Number.isNaN(Date.parse(value)) ? value : new Date().toISOString();
  const fallbackMetric = (value: unknown) => {
    const parsed = parseCheckPhoneMetricValue(value);
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  };

  const recentlyPlayed = (Array.isArray(record.recentlyPlayed) ? record.recentlyPlayed : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `steam_recently_${index + 1}`;
      const title = typeof item.title === "string" ? item.title.trim() : "";
      const icon = typeof item.icon === "string" ? item.icon.trim() : "";
      const genre = typeof item.genre === "string" ? item.genre.trim() : "";
      const recentHours = fallbackMetric(item.recentHours);
      // 總時數至少包含這兩週玩的
      const totalHours = Math.max(fallbackMetric(item.totalHours), recentHours);
      const progressPercent = parseSteamProgressField(item.progressPercent ?? item.progress);
      const lastPlayedAt = fallbackTimestamp(typeof item.lastPlayedAt === "string" ? item.lastPlayedAt.trim() : "");
      const status = typeof item.status === "string" ? item.status.trim() : "";
      const note = typeof item.note === "string" ? item.note.trim() : "";
      if (!title) return null;
      return {
        id,
        title,
        icon,
        genre,
        totalHours,
        recentHours,
        progressPercent: clampSteamProgressPercent(Number.isFinite(progressPercent) ? progressPercent : 0),
        lastPlayedAt,
        status,
        note,
      };
    })
    .filter(Boolean) as CheckPhoneSteamPayload["recentlyPlayed"];

  const wishlist = (Array.isArray(record.wishlist) ? record.wishlist : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `steam_wishlist_${index + 1}`;
      const title = typeof item.title === "string" ? item.title.trim() : "";
      const icon = typeof item.icon === "string" ? item.icon.trim() : "";
      const genre = typeof item.genre === "string" ? item.genre.trim() : "";
      const price = fallbackMetric(item.price);
      const reason = typeof item.reason === "string" ? item.reason.trim() : "";
      if (!title) return null;
      return { id, title, icon, genre, price, reason };
    })
    .filter(Boolean) as CheckPhoneSteamPayload["wishlist"];

  const library = (Array.isArray(record.library) ? record.library : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `steam_library_${index + 1}`;
      const title = typeof item.title === "string" ? item.title.trim() : "";
      const icon = typeof item.icon === "string" ? item.icon.trim() : "";
      const genre = typeof item.genre === "string" ? item.genre.trim() : "";
      const totalHours = fallbackMetric(item.totalHours);
      const progressPercent = parseSteamProgressField(item.progressPercent ?? item.progress);
      const lastPlayedAt = fallbackTimestamp(typeof item.lastPlayedAt === "string" ? item.lastPlayedAt.trim() : "");
      const status = typeof item.status === "string" ? item.status.trim() : "";
      const note = typeof item.note === "string" ? item.note.trim() : "";
      if (!title) return null;
      return {
        id,
        title,
        icon,
        genre,
        totalHours,
        progressPercent: clampSteamProgressPercent(Number.isFinite(progressPercent) ? progressPercent : 0),
        lastPlayedAt,
        status,
        note,
      };
    })
    .filter(Boolean) as CheckPhoneSteamPayload["library"];

  const uniqueIds = new Set<string>();
  const dedupe = <T extends { id: string }>(items: T[]): T[] =>
    items.filter((item) => {
      if (uniqueIds.has(item.id)) return false;
      uniqueIds.add(item.id);
      return true;
    });
  const dedupedRecentlyPlayed = dedupe(recentlyPlayed);
  const dedupedWishlist = dedupe(wishlist);
  const dedupedLibrary = dedupe(library);

  if (dedupedRecentlyPlayed.length === 0 && dedupedWishlist.length === 0 && dedupedLibrary.length === 0) return null;

  return {
    headerTitle:
      typeof record.headerTitle === "string" && record.headerTitle.trim() && record.headerTitle.trim() !== "Steam"
        ? record.headerTitle.trim()
        : "遊戲庫",
    profile,
    recentlyPlayed: dedupedRecentlyPlayed.sort((a, b) => Date.parse(b.lastPlayedAt) - Date.parse(a.lastPlayedAt)),
    wishlist: dedupedWishlist.slice(0, 12),
    library: dedupedLibrary.sort((a, b) => Date.parse(b.lastPlayedAt) - Date.parse(a.lastPlayedAt)).slice(0, 16),
  };
}


function diagnoseSteamNormalizeFailure(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "頂層不是物件";
  const record = payload as Record<string, unknown>;
  if (!record.profile || typeof record.profile !== "object") return "profile 缺失";
  const profile = record.profile as Record<string, unknown>;
  if (typeof profile.name !== "string" || !profile.name.trim()) return "profile.name 缺失";
  if (typeof profile.handle !== "string" || !profile.handle.trim()) return "profile.handle 缺失";
  if (typeof profile.bio !== "string" || !profile.bio.trim()) return "profile.bio 缺失";
  if (!Array.isArray(record.recentlyPlayed)) return "recentlyPlayed 不是陣列";
  if (!Array.isArray(record.wishlist)) return "wishlist 不是陣列";
  if (!Array.isArray(record.library)) return "library 不是陣列";
  const seen = new Set<string>();
  for (let index = 0; index < record.recentlyPlayed.length; index += 1) {
    const item = record.recentlyPlayed[index] as Record<string, unknown>;
    if (!item || typeof item !== "object") return `recentlyPlayed[${index}] 不是物件`;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) return `recentlyPlayed[${index}].id 缺失`;
    if (seen.has(id)) return `存在重複 id: ${id}`;
    seen.add(id);
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.totalHours))) return `recentlyPlayed[${index}].totalHours 非法`;
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.recentHours))) return `recentlyPlayed[${index}].recentHours 非法`;
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.progressPercent))) return `recentlyPlayed[${index}].progressPercent 非法`;
  }
  for (let index = 0; index < record.wishlist.length; index += 1) {
    const item = record.wishlist[index] as Record<string, unknown>;
    if (!item || typeof item !== "object") return `wishlist[${index}] 不是物件`;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) return `wishlist[${index}].id 缺失`;
    if (seen.has(id)) return `存在重複 id: ${id}`;
    seen.add(id);
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.price))) return `wishlist[${index}].price 非法`;
  }
  for (let index = 0; index < record.library.length; index += 1) {
    const item = record.library[index] as Record<string, unknown>;
    if (!item || typeof item !== "object") return `library[${index}] 不是物件`;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) return `library[${index}].id 缺失`;
    if (seen.has(id)) return `存在重複 id: ${id}`;
    seen.add(id);
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.totalHours))) return `library[${index}].totalHours 非法`;
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.progressPercent))) return `library[${index}].progressPercent 非法`;
  }
  return "結構存在欄位缺失、時間非法或重複id";
}

function parseBilibiliNumericField(value: string | undefined): number {
  return parseCheckPhoneMetricValue(value, /[次播放彈幕觀看條個人]/g);
}

function parseBilibiliBlockPayload(text: string): {
  parsed: unknown | null;
  sanitizedCandidate: string;
  parseMode: "sanitized" | "failed";
  parseError?: string;
} {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const sections = [...source.matchAll(/^#\s*(觀看記錄|收藏)\s*$/gm)];
  if (sections.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到 B站分類" };
  }

  const parseSectionVideos = (sectionName: "觀看記錄" | "收藏") => {
    const sectionIndex = sections.findIndex((match) => (match[1] || "").trim() === sectionName);
    if (sectionIndex < 0) return [];
    const current = sections[sectionIndex];
    const start = (current.index ?? 0) + current[0].length;
    const end = sections[sectionIndex + 1]?.index ?? source.length;
    const body = source.slice(start, end).trim();
    const matches = [...body.matchAll(/^##\s*影片(\d+)\s*$/gm)];
    return matches.map((currentMatch, index) => {
      const next = matches[index + 1];
      const blockStart = (currentMatch.index ?? 0) + currentMatch[0].length;
      const blockEnd = next?.index ?? body.length;
      const fields = parseTakeoutTaggedFields(body.slice(blockStart, blockEnd).trim());
      const id = `bili_${sectionName}_${currentMatch[1] || index + 1}`;
      if (sectionName === "觀看記錄") {
        return {
          id,
          title: fields["標題"] || "",
          upName: fields["UP主"] || "",
          icon: fields["圖示"] || "",
          visualDescription: fields["畫面描述"] || "",
          createdAt: fields["時間"] || "",
          durationLabel: fields["時長"] || "",
          playCount: parseBilibiliNumericField(fields["播放量"]),
          progressLabel: fields["看到哪了"] || "",
          stateNote: fields["當時狀態"] || "",
          feeling: fields["感受"] || "",
        };
      }
      return {
        id,
        title: fields["標題"] || "",
        upName: fields["UP主"] || "",
        icon: fields["圖示"] || "",
        visualDescription: fields["畫面描述"] || "",
        createdAt: fields["時間"] || "",
        durationLabel: fields["時長"] || "",
        playCount: parseBilibiliNumericField(fields["播放量"]),
        saveReason: fields["收藏原因"] || "",
        feeling: fields["感受"] || "",
      };
    });
  };

  const parsed = {
    headerTitle: "B站",
    headerSubtitle: "最近看了什麼，為什麼留下它們",
    watchHistory: parseSectionVideos("觀看記錄"),
    favorites: parseSectionVideos("收藏"),
  };

  return {
    parsed,
    sanitizedCandidate: JSON.stringify(parsed, null, 2),
    parseMode: "sanitized",
  };
}

function normalizeBilibiliPayload(payload: unknown): CheckPhoneBilibiliPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const fallbackTimestamp = (value: string) =>
    value && !Number.isNaN(Date.parse(value)) ? value : new Date().toISOString();
  const fallbackPlayCount = (value: unknown) => {
    const parsed = parseCheckPhoneMetricValue(value);
    return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
  };

  const watchHistory = (Array.isArray(record.watchHistory) ? record.watchHistory : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `bili_watch_${index + 1}`;
      const title = typeof item.title === "string" ? item.title.trim() : "";
      const upName = typeof item.upName === "string" ? item.upName.trim() : "";
      const icon = typeof item.icon === "string" ? item.icon.trim() : "";
      const visualDescription = typeof item.visualDescription === "string" ? item.visualDescription.trim() : "";
      const createdAt = fallbackTimestamp(typeof item.createdAt === "string" ? item.createdAt.trim() : "");
      const durationLabel = typeof item.durationLabel === "string" ? item.durationLabel.trim() : "";
      const playCount = fallbackPlayCount(item.playCount);
      const progressLabel = typeof item.progressLabel === "string" ? item.progressLabel.trim() : "";
      const stateNote = typeof item.stateNote === "string" ? item.stateNote.trim() : "";
      const feeling = typeof item.feeling === "string" ? item.feeling.trim() : "";
      if (!title) return null;
      return { id, title, upName, icon, visualDescription, createdAt, durationLabel, playCount, progressLabel, stateNote, feeling };
    })
    .filter(Boolean) as CheckPhoneBilibiliPayload["watchHistory"];

  const favorites = (Array.isArray(record.favorites) ? record.favorites : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `bili_fav_${index + 1}`;
      const title = typeof item.title === "string" ? item.title.trim() : "";
      const upName = typeof item.upName === "string" ? item.upName.trim() : "";
      const icon = typeof item.icon === "string" ? item.icon.trim() : "";
      const visualDescription = typeof item.visualDescription === "string" ? item.visualDescription.trim() : "";
      const createdAt = fallbackTimestamp(typeof item.createdAt === "string" ? item.createdAt.trim() : "");
      const durationLabel = typeof item.durationLabel === "string" ? item.durationLabel.trim() : "";
      const playCount = fallbackPlayCount(item.playCount);
      const saveReason = typeof item.saveReason === "string" ? item.saveReason.trim() : "";
      const feeling = typeof item.feeling === "string" ? item.feeling.trim() : "";
      if (!title) return null;
      return { id, title, upName, icon, visualDescription, createdAt, durationLabel, playCount, saveReason, feeling };
    })
    .filter(Boolean) as CheckPhoneBilibiliPayload["favorites"];

  const seen = new Set<string>();
  const dedupe = <T extends { id: string }>(items: T[]): T[] =>
    items.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  const dedupedWatchHistory = dedupe(watchHistory);
  const dedupedFavorites = dedupe(favorites);

  if (dedupedWatchHistory.length === 0 && dedupedFavorites.length === 0) return null;

  return {
    headerTitle: typeof record.headerTitle === "string" && record.headerTitle.trim() ? record.headerTitle.trim() : "B站",
    headerSubtitle:
      typeof record.headerSubtitle === "string" && record.headerSubtitle.trim() ? record.headerSubtitle.trim() : "最近看了什麼，為什麼留下它們",
    watchHistory: dedupedWatchHistory.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    favorites: dedupedFavorites.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
  };
}


function diagnoseBilibiliNormalizeFailure(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "頂層不是物件";
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.watchHistory)) return "watchHistory 不是陣列";
  if (!Array.isArray(record.favorites)) return "favorites 不是陣列";
  const seen = new Set<string>();
  for (let index = 0; index < record.watchHistory.length; index += 1) {
    const item = record.watchHistory[index] as Record<string, unknown>;
    if (!item || typeof item !== "object") return `watchHistory[${index}] 不是物件`;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) return `watchHistory[${index}].id 缺失`;
    if (seen.has(id)) return `存在重複 id: ${id}`;
    seen.add(id);
    if (typeof item.visualDescription !== "string" || !item.visualDescription.trim()) return `watchHistory[${index}].visualDescription 缺失`;
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.playCount))) return `watchHistory[${index}].playCount 非法`;
  }
  for (let index = 0; index < record.favorites.length; index += 1) {
    const item = record.favorites[index] as Record<string, unknown>;
    if (!item || typeof item !== "object") return `favorites[${index}] 不是物件`;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) return `favorites[${index}].id 缺失`;
    if (seen.has(id)) return `存在重複 id: ${id}`;
    seen.add(id);
    if (typeof item.visualDescription !== "string" || !item.visualDescription.trim()) return `favorites[${index}].visualDescription 缺失`;
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.playCount))) return `favorites[${index}].playCount 非法`;
  }
  return "結構存在欄位缺失、時間非法或重複id";
}

type RedditBlockParseResult = {
  parsed: unknown | null;
  sanitizedCandidate: string;
  parseMode: "sanitized" | "failed";
  parseError?: string;
};

function parseRedditNumericField(value: string | undefined): number {
  return parseCheckPhoneMetricValue(value);
}

function normalizeRedditMultilineText(value: string): string {
  return value.replace(/\\r\\n|\\n|\\r/g, "\n").trim();
}

function parseRedditSectionBlocks(source: string, sectionMatches: RegExpMatchArray[], sectionNames: string[], blockLabel: "帖子" | "評論|留言") {
  const sectionIndex = sectionMatches.findIndex((match) => sectionNames.includes((match[1] || "").trim()));
  if (sectionIndex < 0) return [];
  const current = sectionMatches[sectionIndex];
  const start = (current.index ?? 0) + current[0].length;
  const end = sectionMatches[sectionIndex + 1]?.index ?? source.length;
  const body = source.slice(start, end).trim();
  const matches = [...body.matchAll(new RegExp(`^##\\s*(?:${blockLabel})(\\d+)\\s*$`, "gm"))];
  return matches.map((currentMatch, index) => {
    const next = matches[index + 1];
    const blockStart = (currentMatch.index ?? 0) + currentMatch[0].length;
    const blockEnd = next?.index ?? body.length;
    return {
      number: Number(currentMatch[1] || index + 1),
      fields: parseTakeoutTaggedFields(body.slice(blockStart, blockEnd).trim()),
    };
  });
}

function parseRedditBlockPayload(text: string): RedditBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const sectionMatches = [...source.matchAll(/^#\s*(Posts|Comments|發帖|帖子|評論|留言)\s*$/gm)];
  if (sectionMatches.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到 #Posts / #Comments 分類" };
  }

  const firstSectionIndex = sectionMatches[0]?.index ?? 0;
  const profileFields = parseTakeoutTaggedFields(source.slice(0, firstSectionIndex).trim());
  const profile = {
    name: normalizeRedditMultilineText(profileFields["暱稱"] || ""),
    handle: normalizeRedditMultilineText(profileFields["使用者名稱"] || ""),
    bio: normalizeRedditMultilineText(profileFields["簡介"] || ""),
    followers: parseRedditNumericField(profileFields["粉絲"]),
    postKarma: parseRedditNumericField(profileFields["Post Karma"] || profileFields["帖子 Karma"] || profileFields["Karma"]),
    commentKarma: parseRedditNumericField(profileFields["Comment Karma"] || profileFields["評論 Karma"]),
    cakeDay: profileFields["Cake Day"] || "",
  };

  const posts = parseRedditSectionBlocks(source, sectionMatches, ["Posts", "發帖", "帖子"], "帖子").map((entry) => ({
    id: `reddit_post_${entry.number}`,
    communityName: normalizeRedditMultilineText(entry.fields["社群"] || ""),
    title: normalizeRedditMultilineText(entry.fields["標題"] || ""),
    body: normalizeRedditMultilineText(entry.fields["正文"] || ""),
    createdAt: entry.fields["時間"] || "",
    upvoteCount: parseRedditNumericField(entry.fields["贊同量"]),
    commentCount: parseRedditNumericField(entry.fields["評論量"]),
    viewCount: parseRedditNumericField(entry.fields["瀏覽量"]),
    innerThought: normalizeRedditMultilineText(entry.fields["內心想法"] || entry.fields["Innerthought"] || entry.fields["InnerThought"] || entry.fields["感受"] || ""),
  }));

  const comments = parseRedditSectionBlocks(source, sectionMatches, ["Comments", "評論", "留言"], "評論|留言").map((entry) => ({
    id: `reddit_comment_${entry.number}`,
    communityName: normalizeRedditMultilineText(entry.fields["社群"] || ""),
    postTitle: normalizeRedditMultilineText(entry.fields["原帖標題"] || entry.fields["標題"] || ""),
    body: normalizeRedditMultilineText(entry.fields["正文"] || ""),
    createdAt: entry.fields["時間"] || "",
    upvoteCount: parseRedditNumericField(entry.fields["贊同量"]),
    viewCount: parseRedditNumericField(entry.fields["瀏覽量"]),
    innerThought: normalizeRedditMultilineText(entry.fields["內心想法"] || entry.fields["Innerthought"] || entry.fields["InnerThought"] || entry.fields["感受"] || ""),
  }));

  const parsed = {
    headerTitle: "Reddit",
    headerSubtitle: "Posts, Comments, About",
    profile,
    posts,
    comments,
  };

  return {
    parsed,
    sanitizedCandidate: JSON.stringify(parsed, null, 2),
    parseMode: "sanitized",
  };
}

function normalizeRedditPayload(payload: unknown): CheckPhoneRedditPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const profileRecord = record.profile && typeof record.profile === "object" ? (record.profile as Record<string, unknown>) : null;
  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));
  const fallbackCreatedAt = new Date().toISOString();
  if (!profileRecord) return null;

  const profile = {
    name: typeof profileRecord.name === "string" ? profileRecord.name.trim() : "",
    handle: typeof profileRecord.handle === "string" ? profileRecord.handle.trim() : "",
    bio: typeof profileRecord.bio === "string" ? profileRecord.bio.trim() : "",
    followers: parseCheckPhoneMetricValue(profileRecord.followers),
    postKarma: parseCheckPhoneMetricValue(profileRecord.postKarma),
    commentKarma: parseCheckPhoneMetricValue(profileRecord.commentKarma),
    cakeDay: typeof profileRecord.cakeDay === "string" ? profileRecord.cakeDay.trim() : "",
  };
  if (!profile.name || !profile.handle) return null;

  const normalizeCount = (value: unknown) => {
    const num = parseCheckPhoneMetricValue(value);
    return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
  };
  const normalizeCreatedAt = (value: string) => (value && isIsoTimestamp(value) ? value : fallbackCreatedAt);

  const posts = (Array.isArray(record.posts) ? record.posts : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `reddit_post_${index + 1}`;
      const communityName = typeof item.communityName === "string" ? normalizeRedditMultilineText(item.communityName) : "";
      const title = typeof item.title === "string" ? normalizeRedditMultilineText(item.title) : "";
      const body = typeof item.body === "string" ? normalizeRedditMultilineText(item.body) : "";
      const createdAt = typeof item.createdAt === "string" ? item.createdAt.trim() : "";
      const upvoteCount = normalizeCount(item.upvoteCount);
      const commentCount = normalizeCount(item.commentCount);
      const viewCount = normalizeCount(item.viewCount);
      const innerThought = typeof item.innerThought === "string" ? normalizeRedditMultilineText(item.innerThought) : "";
      if (!title && !body) return null;
      return {
        id,
        communityName,
        title,
        body,
        createdAt: normalizeCreatedAt(createdAt),
        upvoteCount,
        commentCount,
        viewCount,
        innerThought,
      };
    })
    .filter(Boolean) as CheckPhoneRedditPayload["posts"];

  const comments = (Array.isArray(record.comments) ? record.comments : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `reddit_comment_${index + 1}`;
      const communityName = typeof item.communityName === "string" ? normalizeRedditMultilineText(item.communityName) : "";
      const postTitle = typeof item.postTitle === "string" ? normalizeRedditMultilineText(item.postTitle) : "";
      const body = typeof item.body === "string" ? normalizeRedditMultilineText(item.body) : "";
      const createdAt = typeof item.createdAt === "string" ? item.createdAt.trim() : "";
      const upvoteCount = normalizeCount(item.upvoteCount);
      const viewCount = normalizeCount(item.viewCount);
      const innerThought = typeof item.innerThought === "string" ? normalizeRedditMultilineText(item.innerThought) : "";
      if (!postTitle && !body) return null;
      return {
        id,
        communityName,
        postTitle,
        body,
        createdAt: normalizeCreatedAt(createdAt),
        upvoteCount,
        viewCount,
        innerThought,
      };
    })
    .filter(Boolean) as CheckPhoneRedditPayload["comments"];

  if (posts.length === 0 && comments.length === 0) return null;

  const seen = new Set<string>();
  const dedupe = <T extends { id: string }>(items: T[]): T[] => {
    const kept: T[] = [];
    for (const item of items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      kept.push(item);
    }
    return kept;
  };

  return {
    headerTitle: typeof record.headerTitle === "string" && record.headerTitle.trim() ? record.headerTitle.trim() : "Reddit",
    headerSubtitle:
      typeof record.headerSubtitle === "string" && record.headerSubtitle.trim() ? record.headerSubtitle.trim() : "Posts, Comments, About",
    profile: {
      ...profile,
      followers: normalizeCount(profile.followers),
      postKarma: normalizeCount(profile.postKarma),
      // 被踩多了會是負的
      commentKarma: Number.isFinite(profile.commentKarma) ? Math.round(profile.commentKarma) : 0,
    },
    posts: dedupe(posts).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    comments: dedupe(comments).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
  };
}

function diagnoseRedditNormalizeFailure(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "頂層不是物件";
  const record = payload as Record<string, unknown>;
  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));
  if (!record.profile || typeof record.profile !== "object") return "profile 缺失";
  const profile = record.profile as Record<string, unknown>;
  if (typeof profile.name !== "string" || !profile.name.trim()) return "profile.name 缺失";
  if (typeof profile.handle !== "string" || !profile.handle.trim()) return "profile.handle 缺失";
  if (typeof profile.bio !== "string" || !profile.bio.trim()) return "profile.bio 缺失";
  if (!Number.isFinite(parseCheckPhoneMetricValue(profile.followers))) return "profile.followers 非法";
  if (!Number.isFinite(parseCheckPhoneMetricValue(profile.postKarma))) return "profile.postKarma 非法";
  if (!Number.isFinite(parseCheckPhoneMetricValue(profile.commentKarma))) return "profile.commentKarma 非法";
  if (typeof profile.cakeDay !== "string" || !isIsoTimestamp(profile.cakeDay.trim())) return "profile.cakeDay 非法";
  if (!Array.isArray(record.posts)) return "posts 不是陣列";
  if (!Array.isArray(record.comments)) return "comments 不是陣列";
  const seen = new Set<string>();
  for (let index = 0; index < record.posts.length; index += 1) {
    const item = record.posts[index] as Record<string, unknown>;
    if (!item || typeof item !== "object") return `posts[${index}] 不是物件`;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) return `posts[${index}].id 缺失`;
    if (seen.has(id)) return `存在重複 id: ${id}`;
    seen.add(id);
    if (typeof item.communityName !== "string" || !item.communityName.trim()) return `posts[${index}].communityName 缺失`;
    if (typeof item.title !== "string" || !item.title.trim()) return `posts[${index}].title 缺失`;
    if (typeof item.body !== "string" || !item.body.trim()) return `posts[${index}].body 缺失`;
    if (typeof item.createdAt !== "string" || !isIsoTimestamp(item.createdAt.trim())) return `posts[${index}].createdAt 非法`;
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.upvoteCount))) return `posts[${index}].upvoteCount 非法`;
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.commentCount))) return `posts[${index}].commentCount 非法`;
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.viewCount))) return `posts[${index}].viewCount 非法`;
    if (typeof item.innerThought !== "string" || !item.innerThought.trim()) return `posts[${index}].innerThought 缺失`;
  }
  for (let index = 0; index < record.comments.length; index += 1) {
    const item = record.comments[index] as Record<string, unknown>;
    if (!item || typeof item !== "object") return `comments[${index}] 不是物件`;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) return `comments[${index}].id 缺失`;
    if (seen.has(id)) return `存在重複 id: ${id}`;
    seen.add(id);
    if (typeof item.communityName !== "string" || !item.communityName.trim()) return `comments[${index}].communityName 缺失`;
    if (typeof item.postTitle !== "string" || !item.postTitle.trim()) return `comments[${index}].postTitle 缺失`;
    if (typeof item.body !== "string" || !item.body.trim()) return `comments[${index}].body 缺失`;
    if (typeof item.createdAt !== "string" || !isIsoTimestamp(item.createdAt.trim())) return `comments[${index}].createdAt 非法`;
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.upvoteCount))) return `comments[${index}].upvoteCount 非法`;
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.viewCount))) return `comments[${index}].viewCount 非法`;
    if (typeof item.innerThought !== "string" || !item.innerThought.trim()) return `comments[${index}].innerThought 缺失`;
  }
  return "結構存在欄位缺失、時間非法或重複id";
}

type XBlockParseResult = {
  parsed: unknown | null;
  sanitizedCandidate: string;
  parseMode: "sanitized" | "failed";
  parseError?: string;
};

function parseXNumericField(value: string | undefined): number {
  return parseCheckPhoneMetricValue(value);
}

const X_EXAMPLE_HANDLES = new Set([
  "@qiye_x",
  "@xxxxx",
  "@xxxx",
  "@x_user",
  "@user",
  "@profile",
  "@char_specific_handle",
  "@liked_author_handle",
]);

function isXExampleHandle(handle: string): boolean {
  return X_EXAMPLE_HANDLES.has(handle.toLowerCase()) || /根據角色|示例|專屬(?:帳|\u8CEC)號/.test(handle);
}

function deriveXHandleFromName(name: string): string {
  const trimmed = name.trim();
  const latin = trimmed
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 20);
  if (latin) return `@${latin}`;

  const compact = Array.from(trimmed)
    .filter((char) => /[\p{L}\p{N}]/u.test(char))
    .slice(0, 12)
    .join("");
  return compact ? `@${compact}` : "@profile";
}

function normalizeXHandle(rawHandle: string, profileName: string, characterName = ""): string {
  const normalized = rawHandle.trim() ? (rawHandle.trim().startsWith("@") ? rawHandle.trim() : `@${rawHandle.trim()}`) : "";
  if (normalized && !isXExampleHandle(normalized)) return normalized;
  return deriveXHandleFromName(profileName || characterName);
}

function normalizeXExternalHandle(rawHandle: string, displayName: string): string {
  const normalized = rawHandle.trim() ? (rawHandle.trim().startsWith("@") ? rawHandle.trim() : `@${rawHandle.trim()}`) : "";
  if (normalized && !isXExampleHandle(normalized)) return normalized;
  return deriveXHandleFromName(displayName);
}

function parseXBlockPayload(text: string): XBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const sectionMatches = [...source.matchAll(/^#\s*(帖子|回覆|媒體|喜歡)\s*$/gm)];
  if (sectionMatches.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到 #帖子 / #回覆 / #喜歡 分類" };
  }

  const firstSectionIndex = sectionMatches[0]?.index ?? 0;
  const profileFields = parseTakeoutTaggedFields(source.slice(0, firstSectionIndex).trim());
  const profile = {
    name: profileFields["暱稱"] || "",
    handle: profileFields["使用者名稱"] || "",
    bio: profileFields["簡介"] || "",
    location: profileFields["地點"] || undefined,
    joinedAt: profileFields["加入時間"] || profileFields["加入"] || undefined,
    followingCount: parseXNumericField(profileFields["關注"]),
    followerCount: parseXNumericField(profileFields["粉絲"]),
  };

  type XSection = "帖子" | "回覆" | "媒體" | "喜歡";
  const sectionBlocks = (["帖子", "回覆", "媒體", "喜歡"] as XSection[]).flatMap((sectionName) => {
    const sectionIndex = sectionMatches.findIndex((match) => (match[1] || "").trim() === sectionName);
    if (sectionIndex < 0) return [];
    const current = sectionMatches[sectionIndex];
    const start = (current.index ?? 0) + current[0].length;
    const end = sectionMatches[sectionIndex + 1]?.index ?? source.length;
    const body = source.slice(start, end).trim();
    const matches = [...body.matchAll(/^##\s*(帖子|回覆|媒體|喜歡)(\d+)\s*$/gm)];
    return matches.map((currentMatch, index) => {
      const next = matches[index + 1];
      const blockStart = (currentMatch.index ?? 0) + currentMatch[0].length;
      const blockEnd = next?.index ?? body.length;
      const label = currentMatch[1] as XSection;
      // 放錯分類的照自己的標題歸回去，別人的貼文才不會變成自己發的；「貼文N」是通稱，喜歡裡的都是別人的，照所在分類
      const misfiled = label !== "帖子" && sectionName !== "喜歡" && label !== sectionName;
      const number = Number(currentMatch[2] || index + 1);
      return {
        section: misfiled ? label : sectionName,
        number: misfiled ? `${sectionName}_${number}` : number,
        fields: parseTakeoutTaggedFields(body.slice(blockStart, blockEnd).trim()),
      };
    });
  });
  const parseSectionBlocks = (sectionName: XSection) => sectionBlocks.filter((entry) => entry.section === sectionName);

  const posts = parseSectionBlocks("帖子").map((entry) => ({
    id: `x_post_${entry.number}`,
    body: entry.fields["正文"] || "",
    mediaDescription: entry.fields["媒體描述"] || undefined,
    createdAt: entry.fields["時間"] || "",
    replyCount: parseXNumericField(entry.fields["回覆量"]),
    repostCount: parseXNumericField(entry.fields["轉發量"]),
    likeCount: parseXNumericField(entry.fields["點贊量"]),
    viewCount: parseXNumericField(entry.fields["瀏覽量"]),
    note: entry.fields["感受"] || "",
  }));

  const replies = parseSectionBlocks("回覆").map((entry) => ({
    id: `x_reply_${entry.number}`,
    targetName: entry.fields["回覆物件"] || "",
    targetSnippet: entry.fields["原帖摘要"] || "",
    body: entry.fields["正文"] || "",
    createdAt: entry.fields["時間"] || "",
    replyCount: parseXNumericField(entry.fields["回覆量"]),
    repostCount: parseXNumericField(entry.fields["轉發量"]),
    likeCount: parseXNumericField(entry.fields["點贊量"]),
    viewCount: parseXNumericField(entry.fields["瀏覽量"]),
    note: entry.fields["感受"] || "",
  }));

  const media = parseSectionBlocks("媒體").map((entry) => ({
    id: `x_media_${entry.number}`,
    body: entry.fields["正文"] || "",
    mediaDescription: entry.fields["媒體描述"] || "",
    createdAt: entry.fields["時間"] || "",
    replyCount: parseXNumericField(entry.fields["回覆量"]),
    repostCount: parseXNumericField(entry.fields["轉發量"]),
    likeCount: parseXNumericField(entry.fields["點贊量"]),
    viewCount: parseXNumericField(entry.fields["瀏覽量"]),
    note: entry.fields["感受"] || "",
  }));

  const likes = parseSectionBlocks("喜歡").map((entry) => ({
    id: `x_like_${entry.number}`,
    authorName: entry.fields["作者"] || "",
    authorHandle: entry.fields["作者使用者名稱"] || entry.fields["作者帳號"] || "",
    body: entry.fields["正文"] || "",
    mediaDescription: entry.fields["媒體描述"] || undefined,
    createdAt: entry.fields["時間"] || "",
    replyCount: parseXNumericField(entry.fields["回覆量"]),
    repostCount: parseXNumericField(entry.fields["轉發量"]),
    likeCount: parseXNumericField(entry.fields["點贊量"]),
    viewCount: parseXNumericField(entry.fields["瀏覽量"]),
    likeReason: entry.fields["喜歡原因"] || "",
  }));

  const parsed = {
    headerTitle: "X",
    headerSubtitle: "帖子、回覆與喜歡",
    profile,
    posts,
    replies,
    media,
    likes,
  };

  return {
    parsed,
    sanitizedCandidate: JSON.stringify(parsed, null, 2),
    parseMode: "sanitized",
  };
}

function normalizeXPayload(payload: unknown, characterName = ""): CheckPhoneXPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const profileRecord = record.profile && typeof record.profile === "object" ? (record.profile as Record<string, unknown>) : null;
  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));
  const fallbackCreatedAt = new Date().toISOString();
  if (!profileRecord) return null;

  const profileName = typeof profileRecord.name === "string" ? profileRecord.name.trim() : "";
  const profile = {
    name: profileName,
    handle: normalizeXHandle(typeof profileRecord.handle === "string" ? profileRecord.handle : "", profileName, characterName),
    bio: typeof profileRecord.bio === "string" ? profileRecord.bio.trim() : "",
    location:
      typeof profileRecord.location === "string" && profileRecord.location.trim()
        ? profileRecord.location.trim()
        : undefined,
    joinedAt:
      typeof profileRecord.joinedAt === "string" && profileRecord.joinedAt.trim()
        ? profileRecord.joinedAt.trim()
        : undefined,
    followingCount: parseCheckPhoneMetricValue(profileRecord.followingCount),
    followerCount: parseCheckPhoneMetricValue(profileRecord.followerCount),
  };
  if (!profile.name) return null;

  const normalizeMetric = (value: unknown) => {
    const num = parseCheckPhoneMetricValue(value);
    return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
  };
  const normalizeCreatedAt = (value: string) => (value && isIsoTimestamp(value) ? value : fallbackCreatedAt);

  const posts = (Array.isArray(record.posts) ? record.posts : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `x_post_${index + 1}`;
      const body = typeof item.body === "string" ? item.body.trim() : "";
      const mediaDescription = typeof item.mediaDescription === "string" ? item.mediaDescription.trim() : "";
      const createdAt = typeof item.createdAt === "string" ? item.createdAt.trim() : "";
      const replyCount = normalizeMetric(item.replyCount);
      const repostCount = normalizeMetric(item.repostCount);
      const likeCount = normalizeMetric(item.likeCount);
      const viewCount = normalizeMetric(item.viewCount);
      const note = typeof item.note === "string" ? item.note.trim() : "";
      if (!body) return null;
      return { id, body, mediaDescription: mediaDescription || undefined, createdAt: normalizeCreatedAt(createdAt), replyCount, repostCount, likeCount, viewCount, note };
    })
    .filter(Boolean) as CheckPhoneXPayload["posts"];

  const replies = (Array.isArray(record.replies) ? record.replies : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `x_reply_${index + 1}`;
      const targetName = typeof item.targetName === "string" ? item.targetName.trim() : "";
      const targetSnippet = typeof item.targetSnippet === "string" ? item.targetSnippet.trim() : "";
      const body = typeof item.body === "string" ? item.body.trim() : "";
      const createdAt = typeof item.createdAt === "string" ? item.createdAt.trim() : "";
      const replyCount = normalizeMetric(item.replyCount);
      const repostCount = normalizeMetric(item.repostCount);
      const likeCount = normalizeMetric(item.likeCount);
      const viewCount = normalizeMetric(item.viewCount);
      const note = typeof item.note === "string" ? item.note.trim() : "";
      if (!body) return null;
      return { id, targetName, targetSnippet, body, createdAt: normalizeCreatedAt(createdAt), replyCount, repostCount, likeCount, viewCount, note };
    })
    .filter(Boolean) as CheckPhoneXPayload["replies"];

  const media = (Array.isArray(record.media) ? record.media : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `x_media_${index + 1}`;
      const body = typeof item.body === "string" ? item.body.trim() : "";
      const mediaDescription = typeof item.mediaDescription === "string" ? item.mediaDescription.trim() : "";
      const createdAt = typeof item.createdAt === "string" ? item.createdAt.trim() : "";
      const replyCount = normalizeMetric(item.replyCount);
      const repostCount = normalizeMetric(item.repostCount);
      const likeCount = normalizeMetric(item.likeCount);
      const viewCount = normalizeMetric(item.viewCount);
      const note = typeof item.note === "string" ? item.note.trim() : "";
      if (!body) return null;
      return { id, body, mediaDescription, createdAt: normalizeCreatedAt(createdAt), replyCount, repostCount, likeCount, viewCount, note };
    })
    .filter(Boolean) as CheckPhoneXPayload["media"];

  const likes = (Array.isArray(record.likes) ? record.likes : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `x_like_${index + 1}`;
      const authorName = typeof item.authorName === "string" ? item.authorName.trim() : "";
      const authorHandle = normalizeXExternalHandle(typeof item.authorHandle === "string" ? item.authorHandle : "", authorName);
      const body = typeof item.body === "string" ? item.body.trim() : "";
      const mediaDescription = typeof item.mediaDescription === "string" ? item.mediaDescription.trim() : "";
      const createdAt = typeof item.createdAt === "string" ? item.createdAt.trim() : "";
      const replyCount = normalizeMetric(item.replyCount);
      const repostCount = normalizeMetric(item.repostCount);
      const likeCount = normalizeMetric(item.likeCount);
      const viewCount = normalizeMetric(item.viewCount);
      const likeReason = typeof item.likeReason === "string" ? item.likeReason.trim() : "";
      if (!body) return null;
      return { id, authorName, authorHandle, body, mediaDescription: mediaDescription || undefined, createdAt: normalizeCreatedAt(createdAt), replyCount, repostCount, likeCount, viewCount, likeReason };
    })
    .filter(Boolean) as CheckPhoneXPayload["likes"];

  if (posts.length === 0 && replies.length === 0 && media.length === 0 && likes.length === 0) return null;

  const seen = new Set<string>();
  const dedupe = <T extends { id: string }>(items: T[]): T[] => {
    const kept: T[] = [];
    for (const item of items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      kept.push(item);
    }
    return kept;
  };

  return {
    headerTitle: typeof record.headerTitle === "string" && record.headerTitle.trim() ? record.headerTitle.trim() : "X",
    headerSubtitle:
      typeof record.headerSubtitle === "string" && record.headerSubtitle.trim() ? record.headerSubtitle.trim() : "帖子、回覆與喜歡",
    profile: {
      ...profile,
      followingCount: normalizeMetric(profile.followingCount),
      followerCount: normalizeMetric(profile.followerCount),
    },
    posts: dedupe(posts).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    replies: dedupe(replies).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    media: dedupe(media).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    likes: dedupe(likes).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
  };
}

function diagnoseXNormalizeFailure(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "頂層不是物件";
  const record = payload as Record<string, unknown>;
  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));
  if (!record.profile || typeof record.profile !== "object") return "profile 缺失";
  const profile = record.profile as Record<string, unknown>;
  if (typeof profile.name !== "string" || !profile.name.trim()) return "profile.name 缺失";
  if (typeof profile.handle !== "string" || !profile.handle.trim()) return "profile.handle 缺失";
  if (typeof profile.bio !== "string" || !profile.bio.trim()) return "profile.bio 缺失";
  if (!Number.isFinite(parseCheckPhoneMetricValue(profile.followingCount))) return "profile.followingCount 非法";
  if (!Number.isFinite(parseCheckPhoneMetricValue(profile.followerCount))) return "profile.followerCount 非法";
  if (!Array.isArray(record.posts)) return "posts 不是陣列";
  if (!Array.isArray(record.replies)) return "replies 不是陣列";
  if ("media" in record && !Array.isArray(record.media)) return "media 不是陣列";
  if (!Array.isArray(record.likes)) return "likes 不是陣列";
  const seen = new Set<string>();
  for (const [sectionName, entries] of [
    ["posts", record.posts],
    ["replies", record.replies],
    ["media", Array.isArray(record.media) ? record.media : []],
    ["likes", record.likes],
  ] as const) {
    for (let index = 0; index < entries.length; index += 1) {
      const item = entries[index] as Record<string, unknown>;
      if (!item || typeof item !== "object") return `${sectionName}[${index}] 不是物件`;
      const id = typeof item.id === "string" ? item.id.trim() : "";
      if (!id) return `${sectionName}[${index}].id 缺失`;
      if (seen.has(id)) return `存在重複 id: ${id}`;
      seen.add(id);
      if (typeof item.createdAt !== "string" || !isIsoTimestamp(item.createdAt.trim())) return `${sectionName}[${index}].createdAt 非法`;
      if (!Number.isFinite(parseCheckPhoneMetricValue(item.replyCount))) return `${sectionName}[${index}].replyCount 非法`;
      if (!Number.isFinite(parseCheckPhoneMetricValue(item.repostCount))) return `${sectionName}[${index}].repostCount 非法`;
      if (!Number.isFinite(parseCheckPhoneMetricValue(item.likeCount))) return `${sectionName}[${index}].likeCount 非法`;
      if (!Number.isFinite(parseCheckPhoneMetricValue(item.viewCount))) return `${sectionName}[${index}].viewCount 非法`;
      if (sectionName === "likes") {
        if (typeof item.authorHandle !== "string" || !item.authorHandle.trim()) return `likes[${index}].authorHandle 缺失`;
      }
    }
  }
  return "結構存在欄位缺失、時間非法或重複id";
}

type YoutubeBlockParseResult = {
  parsed: unknown | null;
  sanitizedCandidate: string;
  parseMode: "sanitized" | "failed";
  parseError?: string;
};

function parseYoutubeNumericField(value: string | undefined): number {
  return parseCheckPhoneMetricValue(value, /[次播放訂閱者觀看位]/g);
}

function parseYoutubeSectionEntries(sectionBody: string) {
  const matches = [...sectionBody.matchAll(/^##\s*(影片|頻道)(\d+)\s*$/gm)];
  return matches.map((currentMatch, index) => {
    const next = matches[index + 1];
    const blockStart = (currentMatch.index ?? 0) + currentMatch[0].length;
    const blockEnd = next?.index ?? sectionBody.length;
    return {
      kind: currentMatch[1] === "頻道" ? "channel" : "video",
      number: Number(currentMatch[2] || index + 1),
      fields: parseTakeoutTaggedFields(sectionBody.slice(blockStart, blockEnd).trim()),
    };
  });
}

function parseYoutubeBlockPayload(text: string): YoutubeBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const sections = [...source.matchAll(/^#\s*(觀看記錄|稍後觀看|[贊讚]過的影片|[贊讚]過影片|訂閱)\s*$/gm)];
  if (sections.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到 YouTube 分類" };
  }

  const parseSectionBlocks = (...sectionNames: string[]) => {
    const sectionIndex = sections.findIndex((match) => sectionNames.includes((match[1] || "").trim().replace("讚", "贊")));
    if (sectionIndex < 0) return [];
    const current = sections[sectionIndex];
    const start = (current.index ?? 0) + current[0].length;
    const end = sections[sectionIndex + 1]?.index ?? source.length;
    return parseYoutubeSectionEntries(source.slice(start, end).trim());
  };

  const watchHistory = parseSectionBlocks("觀看記錄")
    .filter((entry) => entry.kind === "video")
    .map((entry) => ({
      id: `youtube_history_${entry.number}`,
      title: entry.fields["標題"] || "",
      channelName: entry.fields["頻道"] || "",
      icon: entry.fields["圖示"] || "",
      createdAt: entry.fields["時間"] || "",
      durationLabel: entry.fields["時長"] || "",
      playCount: parseYoutubeNumericField(entry.fields["播放量"]),
      progressLabel: entry.fields["看到哪了"] || "",
      stateNote: entry.fields["當時狀態"] || "",
      feeling: entry.fields["感受"] || "",
    }));

  const watchLater = parseSectionBlocks("稍後觀看")
    .filter((entry) => entry.kind === "video")
    .map((entry) => ({
      id: `youtube_watch_later_${entry.number}`,
      title: entry.fields["標題"] || "",
      channelName: entry.fields["頻道"] || "",
      icon: entry.fields["圖示"] || "",
      createdAt: entry.fields["時間"] || "",
      durationLabel: entry.fields["時長"] || "",
      playCount: parseYoutubeNumericField(entry.fields["播放量"]),
      stateNote: entry.fields["當時狀態"] || entry.fields["稍後原因"] || "",
      feeling: entry.fields["感受"] || "",
    }));

  const likedVideos = parseSectionBlocks("贊過的影片", "贊過影片")
    .filter((entry) => entry.kind === "video")
    .map((entry) => ({
      id: `youtube_liked_${entry.number}`,
      title: entry.fields["標題"] || "",
      channelName: entry.fields["頻道"] || "",
      icon: entry.fields["圖示"] || "",
      createdAt: entry.fields["時間"] || "",
      durationLabel: entry.fields["時長"] || "",
      playCount: parseYoutubeNumericField(entry.fields["播放量"]),
      stateNote: entry.fields["當時狀態"] || entry.fields["喜歡原因"] || "",
      feeling: entry.fields["感受"] || "",
    }));

  const parsed = {
    headerTitle: "YouTube",
    headerSubtitle: "History, Watch later, Liked videos",
    watchHistory,
    watchLater,
    likedVideos,
  };

  return {
    parsed,
    sanitizedCandidate: JSON.stringify(parsed, null, 2),
    parseMode: "sanitized",
  };
}

function normalizeYoutubePayload(payload: unknown): CheckPhoneYoutubePayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));
  const fallbackCreatedAt = new Date().toISOString();
  const profileRecord = record.profile && typeof record.profile === "object" ? (record.profile as Record<string, unknown>) : null;
  const profile = profileRecord
    ? {
        name: typeof profileRecord.name === "string" ? profileRecord.name.trim() : "",
        handle: typeof profileRecord.handle === "string" ? profileRecord.handle.trim() : "",
        bio: typeof profileRecord.bio === "string" ? profileRecord.bio.trim() : "",
        lastActiveAt: typeof profileRecord.lastActiveAt === "string" ? profileRecord.lastActiveAt.trim() : "",
      }
    : undefined;

  const normalizeVideo = (entry: unknown, fallbackId: string) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : fallbackId;
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const channelName = typeof item.channelName === "string" ? item.channelName.trim() : "";
    const icon = typeof item.icon === "string" && item.icon.trim() ? item.icon.trim() : undefined;
    const createdAt = typeof item.createdAt === "string" ? item.createdAt.trim() : "";
    const durationLabel = typeof item.durationLabel === "string" ? item.durationLabel.trim() : "";
    const playCount = parseCheckPhoneMetricValue(item.playCount);
    const progressLabel = typeof item.progressLabel === "string" ? item.progressLabel.trim() : "";
    const stateNote = typeof item.stateNote === "string"
      ? item.stateNote.trim()
      : typeof item.saveReason === "string"
        ? item.saveReason.trim()
        : "";
    const feeling = typeof item.feeling === "string" ? item.feeling.trim() : "";
    if (!title) return null;
    return {
      id,
      title,
      channelName,
      icon,
      createdAt: createdAt && isIsoTimestamp(createdAt) ? createdAt : fallbackCreatedAt,
      durationLabel,
      playCount: Number.isFinite(playCount) ? Math.max(0, Math.round(playCount)) : 0,
      progressLabel,
      stateNote,
      feeling,
    };
  };

  const watchHistory = (Array.isArray(record.watchHistory) ? record.watchHistory : [])
    .map((entry, index) => normalizeVideo(entry, `youtube_history_${index + 1}`))
    .filter(Boolean) as CheckPhoneYoutubePayload["watchHistory"];

  const watchLater = (Array.isArray(record.watchLater) ? record.watchLater : [])
    .map((entry, index) => normalizeVideo(entry, `youtube_watch_later_${index + 1}`))
    .filter(Boolean) as CheckPhoneYoutubePayload["watchLater"];

  const likedVideos = (Array.isArray(record.likedVideos) ? record.likedVideos : Array.isArray(record.likes) ? record.likes : [])
    .map((entry, index) => normalizeVideo(entry, `youtube_liked_${index + 1}`))
    .filter(Boolean) as CheckPhoneYoutubePayload["likedVideos"];

  if (watchHistory.length === 0 && watchLater.length === 0 && likedVideos.length === 0) return null;

  const seen = new Set<string>();
  const dedupe = <T extends { id: string }>(items: T[]): T[] => {
    const kept: T[] = [];
    for (const item of items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      kept.push(item);
    }
    return kept;
  };

  return {
    headerTitle: typeof record.headerTitle === "string" && record.headerTitle.trim() ? record.headerTitle.trim() : "YouTube",
    headerSubtitle:
      typeof record.headerSubtitle === "string" && record.headerSubtitle.trim() ? record.headerSubtitle.trim() : "History, Watch later, Liked videos",
    profile,
    watchHistory: dedupe(watchHistory).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    watchLater: dedupe(watchLater).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    likedVideos: dedupe(likedVideos).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
  };
}

function diagnoseYoutubeNormalizeFailure(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "頂層不是物件";
  const record = payload as Record<string, unknown>;
  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));
  if (!Array.isArray(record.watchHistory)) return "watchHistory 不是陣列";
  if (!Array.isArray(record.watchLater)) return "watchLater 不是陣列";
  if (!Array.isArray(record.likedVideos)) return "likedVideos 不是陣列";

  const diagnoseVideo = (item: Record<string, unknown>, label: string) => {
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) return `${label}.id 缺失`;
    if (typeof item.title !== "string" || !item.title.trim()) return `${label}.title 缺失`;
    if (typeof item.channelName !== "string" || !item.channelName.trim()) return `${label}.channelName 缺失`;
    if (typeof item.createdAt !== "string" || !isIsoTimestamp(item.createdAt.trim())) return `${label}.createdAt 非法`;
    if (typeof item.durationLabel !== "string" || !item.durationLabel.trim()) return `${label}.durationLabel 缺失`;
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.playCount))) return `${label}.playCount 非法`;
    if (typeof item.stateNote !== "string" || !item.stateNote.trim()) return `${label}.stateNote 缺失`;
    if (typeof item.feeling !== "string" || !item.feeling.trim()) return `${label}.feeling 缺失`;
    return null;
  };

  const seen = new Set<string>();
  for (let index = 0; index < record.watchHistory.length; index += 1) {
    const item = record.watchHistory[index] as Record<string, unknown>;
    if (!item || typeof item !== "object") return `watchHistory[${index}] 不是物件`;
    const issue = diagnoseVideo(item, `watchHistory[${index}]`);
    if (issue) return issue;
    const id = (item.id as string).trim();
    if (seen.has(id)) return `存在重複 id: ${id}`;
    seen.add(id);
    if (typeof item.progressLabel !== "string" || !item.progressLabel.trim()) return `watchHistory[${index}].progressLabel 缺失`;
  }
  for (let index = 0; index < record.watchLater.length; index += 1) {
    const item = record.watchLater[index] as Record<string, unknown>;
    if (!item || typeof item !== "object") return `watchLater[${index}] 不是物件`;
    const issue = diagnoseVideo(item, `watchLater[${index}]`);
    if (issue) return issue;
    const id = (item.id as string).trim();
    if (seen.has(id)) return `存在重複 id: ${id}`;
    seen.add(id);
  }
  for (let index = 0; index < record.likedVideos.length; index += 1) {
    const item = record.likedVideos[index] as Record<string, unknown>;
    if (!item || typeof item !== "object") return `likedVideos[${index}] 不是物件`;
    const issue = diagnoseVideo(item, `likedVideos[${index}]`);
    if (issue) return issue;
    const id = (item.id as string).trim();
    if (seen.has(id)) return `存在重複 id: ${id}`;
    seen.add(id);
  }
  return "結構存在欄位缺失、時間非法或重複id";
}

type InstagramBlockParseResult = {
  parsed: unknown | null;
  sanitizedCandidate: string;
  parseMode: "sanitized" | "failed";
  parseError?: string;
};

function parseInstagramNumericField(value: string | undefined): number {
  return parseCheckPhoneMetricValue(value);
}

function parseInstagramComments(
  fields: Record<string, string>,
  postNumber: number,
): CheckPhoneInstagramPayload["posts"][number]["comments"] {
  const indexes = [...new Set(
    Object.keys(fields)
      .map((key) => key.match(/^評論(\d+)(使用者名稱|內容|時間)$/)?.[1] ?? "")
      .filter(Boolean),
  )]
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);

  const comments: CheckPhoneInstagramPayload["posts"][number]["comments"] = [];
  for (const index of indexes) {
    const authorName = fields[`評論${index}使用者名稱`]?.trim() || "";
    const text = fields[`評論${index}內容`]?.trim() || "";
    const createdAt = fields[`評論${index}時間`]?.trim() || new Date().toISOString();
    if (!text) continue;
    comments.push({
      id: `ig_post_${postNumber}_comment_${index}`,
      authorName,
      text,
      createdAt,
      likeCount: parseInstagramNumericField(fields[`評論${index}點贊量`]),
    });
  }
  return comments;
}

function parseInstagramHighlights(sectionBody: string): CheckPhoneInstagramPayload["highlights"] {
  const highlightMatches = [...sectionBody.matchAll(/^##\s*精選(?:動態)?(\d+)\s*$/gm)];
  const highlights: CheckPhoneInstagramPayload["highlights"] = [];

  for (let index = 0; index < highlightMatches.length; index += 1) {
    const current = highlightMatches[index];
    const next = highlightMatches[index + 1];
    if (!current || current.index === undefined) continue;
    const number = Number(current[1] || index + 1);
    const start = current.index + current[0].length;
    const end = next?.index ?? sectionBody.length;
    const fields = parseDouyinTaggedFields(sectionBody.slice(start, end).trim());
    const title = fields["標題"]?.trim() || "";
    const coverIcon = fields["圖示"]?.trim() || "";
    const description = fields["內容"]?.trim() || fields["描述"]?.trim() || "";
    if (!title) continue;
    highlights.push({
      id: `ig_highlight_${number}`,
      title,
      coverIcon,
      description,
    });
  }

  return highlights;
}

function parseInstagramBlockPayload(text: string): InstagramBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const postSectionMatches = [...source.matchAll(/^#\s*帖子\s*$/gm)];
  if (postSectionMatches.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到 #帖子 分類" };
  }
  const highlightSectionMatches = [...source.matchAll(/^#\s*精選動態\s*$/gm)];

  const postSectionIndex = postSectionMatches[0]?.index ?? 0;
  const highlightSection = highlightSectionMatches[0];
  const highlightSectionIndex = highlightSection?.index;
  const firstSectionIndex = Math.min(postSectionIndex, highlightSectionIndex ?? postSectionIndex);
  const profileFields = parseDouyinTaggedFields(source.slice(0, firstSectionIndex).trim());
  const profile = {
    name: profileFields["暱稱"] || "",
    username: profileFields["使用者名稱"] || "",
    bio: profileFields["簡介"] || "",
    followingCount: parseInstagramNumericField(profileFields["關注"]),
    followerCount: parseInstagramNumericField(profileFields["粉絲"]),
  };

  const highlights = highlightSectionIndex === undefined
    ? []
    : parseInstagramHighlights(source.slice(
      highlightSectionIndex + (highlightSection?.[0].length ?? 0),
      postSectionIndex,
    ).trim());

  const sectionBody = source.slice(postSectionIndex + postSectionMatches[0][0].length).trim();
  const postMatches = [...sectionBody.matchAll(/^##\s*帖子(\d+)\s*$/gm)];
  const posts: CheckPhoneInstagramPayload["posts"] = [];

  for (let index = 0; index < postMatches.length; index += 1) {
    const current = postMatches[index];
    const next = postMatches[index + 1];
    if (!current || current.index === undefined) continue;
    const number = Number(current[1] || index + 1);
    const start = current.index + current[0].length;
    const end = next?.index ?? sectionBody.length;
    const fields = parseDouyinTaggedFields(sectionBody.slice(start, end).trim());
    posts.push({
      id: `ig_post_${number}`,
      coverIcon: fields["圖示"] || "",
      imageDescription: fields["畫面描述"] || undefined,
      createdAt: fields["發帖時間"] || fields["時間"] || "",
      location: fields["地點"] || undefined,
      caption: fields["正文"] || "",
      likeCount: parseInstagramNumericField(fields["點贊量"]),
      commentCount: parseInstagramNumericField(fields["評論量"]),
      shareCount: parseInstagramNumericField(fields["分享量"]),
      comments: parseInstagramComments(fields, number),
    });
  }

  const parsed = {
    headerTitle: "Instagram",
    headerSubtitle: "主頁與帖子",
    profile,
    highlights,
    posts,
  };

  return {
    parsed,
    sanitizedCandidate: JSON.stringify(parsed, null, 2),
    parseMode: "sanitized",
  };
}

function normalizeInstagramPayload(payload: unknown): CheckPhoneInstagramPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const profileRecord = record.profile && typeof record.profile === "object" ? (record.profile as Record<string, unknown>) : null;
  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));
  const fallbackCreatedAt = new Date().toISOString();
  if (!profileRecord) return null;

  const profile = {
    name: typeof profileRecord.name === "string" ? profileRecord.name.trim() : "",
    username: typeof profileRecord.username === "string" ? profileRecord.username.trim() : "",
    bio: typeof profileRecord.bio === "string" ? profileRecord.bio.trim() : "",
    followingCount: parseCheckPhoneMetricValue(profileRecord.followingCount),
    followerCount: parseCheckPhoneMetricValue(profileRecord.followerCount),
  };
  if (!profile.name || !profile.username) return null;

  const normalizeCount = (value: unknown) => {
    const num = parseCheckPhoneMetricValue(value);
    return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
  };
  const normalizeCreatedAt = (value: string) => (value && isIsoTimestamp(value) ? value : fallbackCreatedAt);

  const posts = (Array.isArray(record.posts) ? record.posts : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `ig_post_${index + 1}`;
      const coverIcon = typeof item.coverIcon === "string" ? item.coverIcon.trim() : "";
      const imageDescription = typeof item.imageDescription === "string" ? item.imageDescription.trim() : "";
      const createdAt = typeof item.createdAt === "string" ? item.createdAt.trim() : "";
      const location = typeof item.location === "string" ? item.location.trim() : "";
      const caption = typeof item.caption === "string" ? item.caption.trim() : "";
      const likeCount = parseCheckPhoneMetricValue(item.likeCount);
      const commentCount = parseCheckPhoneMetricValue(item.commentCount);
      const shareCount = parseCheckPhoneMetricValue(item.shareCount);
      const comments = (Array.isArray(item.comments) ? item.comments : [])
        .map((commentEntry, commentIndex) => {
          if (!commentEntry || typeof commentEntry !== "object") return null;
          const comment = commentEntry as Record<string, unknown>;
          const commentId = typeof comment.id === "string" && comment.id.trim() ? comment.id.trim() : `ig_post_${index + 1}_comment_${commentIndex + 1}`;
          const authorName = typeof comment.authorName === "string" ? comment.authorName.trim() : "";
          const text = typeof comment.text === "string" ? comment.text.trim() : "";
          const commentCreatedAt = typeof comment.createdAt === "string" ? comment.createdAt.trim() : "";
          const commentLikeCount = parseCheckPhoneMetricValue(comment.likeCount);
          if (!authorName || !text) return null;
          return {
            id: commentId,
            authorName,
            text,
            createdAt: normalizeCreatedAt(commentCreatedAt),
            likeCount: Number.isFinite(commentLikeCount) ? Math.max(0, Math.round(commentLikeCount)) : undefined,
          };
        })
        .filter(Boolean) as CheckPhoneInstagramPayload["posts"][number]["comments"];
      if (!caption && !imageDescription) return null;
      return {
        id,
        coverIcon,
        imageDescription: imageDescription || undefined,
        createdAt: normalizeCreatedAt(createdAt),
        location: location || undefined,
        caption,
        likeCount: Number.isFinite(likeCount) ? Math.max(0, Math.round(likeCount)) : 0,
        commentCount: Number.isFinite(commentCount) ? Math.max(comments.length, Math.round(commentCount)) : comments.length,
        shareCount: Number.isFinite(shareCount) ? Math.max(0, Math.round(shareCount)) : 0,
        comments: comments.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
      };
    })
    .filter(Boolean) as CheckPhoneInstagramPayload["posts"];

  const seen = new Set<string>();
  const dedupePosts = (() => {
    const kept: CheckPhoneInstagramPayload["posts"] = [];
    for (const item of posts) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const keptComments: CheckPhoneInstagramPayload["posts"][number]["comments"] = [];
      for (const comment of item.comments) {
        if (seen.has(comment.id)) continue;
        seen.add(comment.id);
        keptComments.push(comment);
      }
      kept.push({ ...item, comments: keptComments });
    }
    return kept;
  })();

  const explicitHighlights = (Array.isArray(record.highlights) ? record.highlights : [])
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `ig_highlight_${index + 1}`;
      const title = typeof item.title === "string" ? item.title.trim() : "";
      const coverIcon = typeof item.coverIcon === "string" ? item.coverIcon.trim() : "";
      const description = typeof item.description === "string" ? item.description.trim() : "";
      if (!title && !description) return null;
      return {
        id,
        title,
        coverIcon,
        description,
      };
    })
    .filter(Boolean) as CheckPhoneInstagramPayload["highlights"];

  const fallbackHighlights: CheckPhoneInstagramPayload["highlights"] = dedupePosts.slice(0, 5).map((post, index) => ({
    id: `ig_highlight_fallback_${index + 1}`,
    title: post.imageDescription?.split(/\s+/)[0] || post.location || "post",
    coverIcon: post.coverIcon,
    description: post.imageDescription || post.caption,
  }));

  return {
    headerTitle: typeof record.headerTitle === "string" && record.headerTitle.trim() ? record.headerTitle.trim() : "Instagram",
    headerSubtitle: typeof record.headerSubtitle === "string" && record.headerSubtitle.trim() ? record.headerSubtitle.trim() : "主頁與帖子",
    profile: {
      ...profile,
      followingCount: normalizeCount(profile.followingCount),
      followerCount: normalizeCount(profile.followerCount),
    },
    highlights: (explicitHighlights.length ? explicitHighlights : fallbackHighlights).slice(0, 5),
    posts: dedupePosts.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
  };
}

function diagnoseInstagramNormalizeFailure(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "頂層不是物件";
  const record = payload as Record<string, unknown>;
  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));
  if (!record.profile || typeof record.profile !== "object") return "profile 缺失";
  const profile = record.profile as Record<string, unknown>;
  if (typeof profile.name !== "string" || !profile.name.trim()) return "profile.name 缺失";
  if (typeof profile.username !== "string" || !profile.username.trim()) return "profile.username 缺失";
  if (typeof profile.bio !== "string" || !profile.bio.trim()) return "profile.bio 缺失";
  if (!Number.isFinite(parseCheckPhoneMetricValue(profile.followingCount))) return "profile.followingCount 非法";
  if (!Number.isFinite(parseCheckPhoneMetricValue(profile.followerCount))) return "profile.followerCount 非法";
  if (!Array.isArray(record.posts)) return "posts 不是陣列";
  const seen = new Set<string>();
  for (let index = 0; index < record.posts.length; index += 1) {
    const item = record.posts[index] as Record<string, unknown>;
    if (!item || typeof item !== "object") return `posts[${index}] 不是物件`;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) return `posts[${index}].id 缺失`;
    if (seen.has(id)) return `存在重複 id: ${id}`;
    seen.add(id);
    if (typeof item.coverIcon !== "string" || !item.coverIcon.trim()) return `posts[${index}].coverIcon 缺失`;
    if (typeof item.createdAt !== "string" || !isIsoTimestamp(item.createdAt.trim())) return `posts[${index}].createdAt 非法`;
    if (typeof item.caption !== "string" || !item.caption.trim()) return `posts[${index}].caption 缺失`;
    if (!Number.isFinite(parseCheckPhoneMetricValue(item.likeCount))) return `posts[${index}].likeCount 非法`;
    if (!Array.isArray(item.comments)) return `posts[${index}].comments 不是陣列`;
  }
  return "結構存在欄位缺失、時間非法或重複id";
}

function buildEmailPreview(body: string): string {
  const previewSource = splitBilingualText(body)?.original ?? normalizeBilingualTextInput(body);
  const lines = previewSource
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 2);
  const preview = lines.join(" ");
  return preview.length > 120 ? `${clipText(preview, 117).trimEnd()}...` : preview;
}

function normalizeDouyinPayload(payload: unknown, characterName = ""): CheckPhoneDouyinPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const profileRaw = record.profile && typeof record.profile === "object" ? record.profile as Record<string, unknown> : null;
  if (!profileRaw) return null;

  const profileName = typeof profileRaw.name === "string" ? profileRaw.name.trim() : "";
  const handle = typeof profileRaw.handle === "string" ? profileRaw.handle.trim() : "";
  const bio = typeof profileRaw.bio === "string" ? profileRaw.bio.trim() : "";
  const likesTotal = normalizeOptionalDouyinCount(profileRaw.likesTotal);
  const mutualFollowCount = normalizeOptionalDouyinCount(profileRaw.mutualFollowCount);
  const followingCount = normalizeOptionalDouyinCount(profileRaw.followingCount);
  const followerCount = normalizeOptionalDouyinCount(profileRaw.followerCount);
  if (!profileName) {
    return null;
  }

  const normalizedCharacterName = characterName.trim();
  const replaceCharacterName = (name: string) => {
    const trimmed = name.trim();
    if (!normalizedCharacterName || !trimmed) return name;
    const unprefixedName = trimmed.replace(/^@+/, "");
    return trimmed === normalizedCharacterName || unprefixedName === normalizedCharacterName
      ? profileName
      : name;
  };

  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));
  const normalizeComment = (entry: unknown, index = 0) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const authorName = typeof item.authorName === "string" ? replaceCharacterName(item.authorName.trim()) : "";
    const text = typeof item.text === "string" ? item.text.trim() : "";
    const rawCreatedAt = typeof item.createdAt === "string" ? item.createdAt.trim() : "";
    const createdAt = rawCreatedAt && isIsoTimestamp(rawCreatedAt) ? rawCreatedAt : new Date().toISOString();
    const replyTo =
      typeof item.replyTo === "string" && item.replyTo.trim()
        ? replaceCharacterName(item.replyTo.trim())
        : undefined;
    const replyToCommentId =
      typeof item.replyToCommentId === "string" && item.replyToCommentId.trim()
        ? item.replyToCommentId.trim()
        : undefined;
    if (!id && !text) return null;
    return { id: id || `comment_${index + 1}`, authorName, text, createdAt, replyTo, replyToCommentId };
  };

  const normalizeVideo = (entry: unknown, fallbackId = "") => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const authorName = typeof item.authorName === "string" ? replaceCharacterName(item.authorName.trim()) : "";
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const caption = typeof item.caption === "string" ? item.caption.trim() : "";
    const videoDescription =
      typeof item.videoDescription === "string" ? item.videoDescription.trim() : "";
    const coverIcon = typeof item.coverIcon === "string" ? item.coverIcon.trim() : "";
    const tone =
      item.tone === "ivory" || item.tone === "mist" || item.tone === "blush" || item.tone === "graphite"
        ? item.tone
        : "mist";
    const rawCreatedAt = typeof item.createdAt === "string" ? item.createdAt.trim() : "";
    const createdAt = rawCreatedAt && isIsoTimestamp(rawCreatedAt) ? rawCreatedAt : new Date().toISOString();
    const playCount = normalizeOptionalDouyinCount(item.playCount);
    const likeCount = normalizeOptionalDouyinCount(item.likeCount);
    const commentCount = normalizeOptionalDouyinCount(item.commentCount);
    const saveCount = normalizeOptionalDouyinCount(item.saveCount);
    const comments = (Array.isArray(item.comments) ? item.comments : [])
      .map((comment, commentIndex) => normalizeComment(comment, commentIndex))
      .filter(Boolean) as CheckPhoneDouyinPayload["works"][number]["comments"];

    if (!id && !title) {
      return null;
    }

    const uniqueCommentIds = new Set<string>();
    const uniqueComments = comments.filter((comment) => {
      if (uniqueCommentIds.has(comment.id)) return false;
      uniqueCommentIds.add(comment.id);
      return true;
    });

    return {
      id: id || fallbackId,
      ...(authorName ? { authorName } : {}),
      title,
      caption,
      ...(videoDescription ? { videoDescription } : {}),
      ...(coverIcon ? { coverIcon } : {}),
      tone,
      createdAt,
      ...(playCount === undefined ? {} : { playCount }),
      ...(likeCount === undefined ? {} : { likeCount }),
      commentCount: Math.max(commentCount ?? 0, uniqueComments.length),
      ...(saveCount === undefined ? {} : { saveCount }),
      comments: uniqueComments.slice(0, 16),
    };
  };

  const works = (Array.isArray(record.works) ? record.works : [])
    .map((item, index) => normalizeVideo(item, `works_video_${index + 1}`))
    .filter(Boolean) as CheckPhoneDouyinPayload["works"];
  const savedVideos = (Array.isArray(record.savedVideos) ? record.savedVideos : [])
    .map((item, index) => normalizeVideo(item, `saved_video_${index + 1}`))
    .filter(Boolean) as CheckPhoneDouyinPayload["savedVideos"];
  const likedVideos = (Array.isArray(record.likedVideos) ? record.likedVideos : [])
    .map((item, index) => normalizeVideo(item, `liked_video_${index + 1}`))
    .filter(Boolean) as CheckPhoneDouyinPayload["likedVideos"];

  const uniqueVideoIds = new Set<string>();
  const keepUniqueVideos = <T extends CheckPhoneDouyinPayload["works"]>(videos: T): T =>
    videos.filter((video) => {
      if (uniqueVideoIds.has(video.id)) return false;
      uniqueVideoIds.add(video.id);
      return true;
    }) as T;

  const uniqueWorks = keepUniqueVideos(works);
  const uniqueSavedVideos = keepUniqueVideos(savedVideos);
  const uniqueLikedVideos = keepUniqueVideos(likedVideos);
  if (uniqueWorks.length + uniqueSavedVideos.length + uniqueLikedVideos.length === 0) {
    return null;
  }

  return {
    headerTitle: typeof record.headerTitle === "string" && record.headerTitle.trim() ? record.headerTitle.trim() : "Reels",
    headerSubtitle:
      typeof record.headerSubtitle === "string" && record.headerSubtitle.trim() ? record.headerSubtitle.trim() : "作品、收藏與喜歡",
    profile: {
      name: profileName,
      handle,
      bio,
      ...(likesTotal === undefined ? {} : { likesTotal }),
      ...(mutualFollowCount === undefined ? {} : { mutualFollowCount }),
      ...(followingCount === undefined ? {} : { followingCount }),
      ...(followerCount === undefined ? {} : { followerCount }),
    },
    works: uniqueWorks
      .slice()
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 12),
    savedVideos: uniqueSavedVideos
      .slice()
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 12),
    likedVideos: uniqueLikedVideos
      .slice()
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 12),
  };
}

type DouyinBlockParseResult = {
  parsed: unknown | null;
  sanitizedCandidate: string;
  parseMode: "sanitized" | "failed";
  parseError?: string;
};

function parseDouyinBlockPayload(text: string): DouyinBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) {
    return {
      parsed: null,
      sanitizedCandidate: "",
      parseMode: "failed",
      parseError: "LLM 返回為空",
    };
  }

  const sectionMatches = [...source.matchAll(/^#\s*(作品|喜歡|收藏)\s*$/gm)];
  if (sectionMatches.length === 0) {
    return {
      parsed: null,
      sanitizedCandidate: source,
      parseMode: "failed",
      parseError: "未找到 #作品 / #喜歡 / #收藏 分類",
    };
  }

  const firstSectionIndex = sectionMatches[0]?.index ?? 0;
  const profileBlock = source.slice(0, firstSectionIndex).trim();
  const profileFields = parseDouyinTaggedFields(profileBlock);

  const profile = {
    name: profileFields["暱稱"] || "",
    handle: profileFields["Reels帳號"] || profileFields["抖音號"] || "",
    bio: profileFields["簡介"] || "",
    likesTotal: parseDouyinNumericField(profileFields["獲贊"]),
    mutualFollowCount: parseDouyinNumericField(profileFields["互關"]),
    followingCount: parseDouyinNumericField(profileFields["追蹤"] || profileFields["追蹤中"] || profileFields["關注"]),
    followerCount: parseDouyinNumericField(profileFields["粉絲"]),
  };

  const sectionMap: Record<string, "works" | "likedVideos" | "savedVideos"> = {
    作品: "works",
    喜歡: "likedVideos",
    收藏: "savedVideos",
    喜欢: "likedVideos",
  };

  const result: Record<string, unknown> = {
    headerTitle: "Reels",
    headerSubtitle: "作品、收藏與喜歡",
    profile,
    works: [],
    likedVideos: [],
    savedVideos: [],
  };

  const toneCycles: Record<"works" | "likedVideos" | "savedVideos", CheckPhoneDouyinTone[]> = {
    works: ["graphite", "mist", "ivory", "blush"],
    likedVideos: ["blush", "mist", "graphite", "ivory"],
    savedVideos: ["mist", "ivory", "graphite", "blush"],
  };

  for (let sectionIndex = 0; sectionIndex < sectionMatches.length; sectionIndex += 1) {
    const current = sectionMatches[sectionIndex];
    const next = sectionMatches[sectionIndex + 1];
    if (!current || current.index === undefined) continue;
    const sectionName = current[1];
    const targetKey = sectionMap[sectionName];
    if (!targetKey) continue;
    const start = current.index + current[0].length;
    const end = next?.index ?? source.length;
    const sectionBody = source.slice(start, end).trim();
    const posts = parseDouyinSectionPosts(sectionBody, targetKey, toneCycles[targetKey]);
    result[targetKey] = posts;
  }

  return {
    parsed: result,
    sanitizedCandidate: JSON.stringify(result, null, 2),
    parseMode: "sanitized",
  };
}

function parseDouyinTaggedFields(block: string): Record<string, string> {
  const fields: Record<string, string> = {};
  const lines = block.split("\n");
  let currentKey = "";
  let buffer: string[] = [];

  const flush = () => {
    if (!currentKey) return;
    fields[currentKey] = buffer.join("\n").trim();
    currentKey = "";
    buffer = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const match = line.match(/^\[([^\]]+)\]\s*(.*)$/);
    if (match && isCheckPhoneFieldKey(match[1] || "")) {
      flush();
      currentKey = normalizeTaggedFieldKey(match[1] || "");
      buffer = [match[2] ?? ""];
      continue;
    }
    if (!currentKey) continue;
    if (!line.trim()) {
      buffer.push("");
      continue;
    }
    buffer.push(line);
  }

  flush();
  return fields;
}

function parseDouyinNumericField(value: unknown): number {
  return parseCheckPhoneMetricValue(value);
}

function normalizeOptionalDouyinCount(value: unknown): number | undefined {
  const parsed = parseDouyinNumericField(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : undefined;
}

function parseDouyinSectionPosts(
  sectionBody: string,
  targetKey: "works" | "likedVideos" | "savedVideos",
  tones: CheckPhoneDouyinTone[],
): CheckPhoneDouyinPayload["works"] {
  const matches = [...sectionBody.matchAll(/^##\s*帖子(\d+)\s*$/gm)];
  if (matches.length === 0) return [];

  const items: CheckPhoneDouyinPayload["works"] = [];
  for (let index = 0; index < matches.length; index += 1) {
    const current = matches[index];
    const next = matches[index + 1];
    if (!current || current.index === undefined) continue;
    const number = Number(current[1] || index + 1);
    const start = current.index + current[0].length;
    const end = next?.index ?? sectionBody.length;
    const block = sectionBody.slice(start, end).trim();
    const fields = parseDouyinTaggedFields(block);
    const authorName = fields["創作者"] || fields["博主"] || fields["作者"] || "";
    const title = fields["帖子標題"] || "";
    const caption = fields["帖子正文"] || "";
    const videoDescription = fields["影片描述"] || "";
    const coverIcon = fields["圖示"] || "";
    const createdAt = fields["發帖時間"] || fields["時間"] || "";
    const playCount = parseDouyinNumericField(fields["播放量"]);
    const likeCount = parseDouyinNumericField(fields["點贊量"]);
    const commentCount = parseDouyinNumericField(fields["評論量"]);
    const saveCount = parseDouyinNumericField(fields["收藏量"]);

    const comments = parseDouyinBlockComments(fields, `${targetKey}_${number}`);

    items.push({
      id: `dy_${targetKey}_${number}`,
      ...(authorName ? { authorName } : {}),
      title,
      caption,
      ...(videoDescription ? { videoDescription } : {}),
      ...(coverIcon ? { coverIcon } : {}),
      tone: tones[index % tones.length] ?? "mist",
      createdAt,
      playCount,
      likeCount,
      commentCount: Number.isFinite(commentCount) ? Math.max(0, Math.round(commentCount)) : comments.length,
      saveCount,
      comments,
    });
  }
  return items;
}

function parseDouyinBlockComments(
  fields: Record<string, string>,
  prefix: string,
): CheckPhoneDouyinComment[] {
  const commentIndexes = [...new Set(
    Object.keys(fields)
      .map((key) => key.match(/^評論(\d+)(使用者名稱|內容|時間)$/)?.[1] ?? "")
      .filter(Boolean),
  )]
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  const authorByIndex = new Map(
    commentIndexes.map((index) => [index, fields[`評論${index}使用者名稱`]?.trim() || ""]),
  );
  // 沒有內容的留言不會留下來，不能當回覆對象
  const availableIndexes = new Set(commentIndexes.filter((index) => fields[`評論${index}內容`]?.trim()));

  const comments: CheckPhoneDouyinComment[] = [];
  for (const index of commentIndexes) {
    const authorName = fields[`評論${index}使用者名稱`]?.trim() || "";
    const text = fields[`評論${index}內容`]?.trim() || "";
    const createdAt = fields[`評論${index}時間`]?.trim() || new Date().toISOString();
    if (!text) continue;
    const replyTarget = fields[`評論${index}回覆物件`]?.trim() || "";
    const replyTargetIndex = parseReplyTargetNumber(replyTarget);
    const replyToCommentId =
      Number.isFinite(replyTargetIndex) &&
      replyTargetIndex > 0 &&
      replyTargetIndex < index &&
      availableIndexes.has(replyTargetIndex)
        ? `${prefix}_comment_${replyTargetIndex}`
        : undefined;
    const replyTo =
      replyToCommentId && Number.isFinite(replyTargetIndex)
        ? authorByIndex.get(replyTargetIndex) || undefined
        : undefined;
    comments.push({
      id: `${prefix}_comment_${index}`,
      authorName,
      text,
      createdAt,
      ...(replyTo ? { replyTo } : {}),
      ...(replyToCommentId ? { replyToCommentId } : {}),
    });
  }
  return comments;
}

export async function generateCheckPhoneDouyin(
  characterId: string,
  previousPayload?: CheckPhoneDouyinPayload | null,
  previousUpdatedAt?: string,
): Promise<{ payload: CheckPhoneDouyinPayload | null; summary: string; error?: string; debugRawOutput?: string; debugSanitizedOutput?: string; debugParseMode?: "raw" | "sanitized" | "failed"; debugParseError?: string; debugNormalizeError?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "douyin", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const characterName = loadCharacters().find((item) => item.id === characterId)?.name ?? "";
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName },
      { skipOutputRegex: true, appId: "checkphone_douyin" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, sanitizedCandidate, parseMode, parseError } = parseDouyinBlockPayload(rawOutput);
    const payload = normalizeDouyinPayload(parsed, characterName);
    if (payload && wouldEmptyOutPhone("douyin", payload, previousPayload)) return { payload: null, summary: "", error: PHONE_KEPT_OLD, debugRawOutput: rawOutput, debugParseMode: parseMode };
    if (!payload) {
      return {
        payload: null,
        summary: "",
        error: "無法解析 Reels 內容",
        debugRawOutput: rawOutput,
        debugSanitizedOutput: sanitizedCandidate,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
        debugNormalizeError: parsed ? diagnoseDouyinNormalizeFailure(parsed) : undefined,
      };
    }
    return {
      payload,
      summary: formatSnapshotSummary(payload),
      debugSanitizedOutput: parseMode === "sanitized" ? sanitizedCandidate : undefined,
      debugParseMode: parseMode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

export async function generateCheckPhoneInstagram(
  characterId: string,
  previousPayload?: CheckPhoneInstagramPayload | null,
  previousUpdatedAt?: string,
): Promise<{
  payload: CheckPhoneInstagramPayload | null;
  summary: string;
  error?: string;
  debugRawOutput?: string;
  debugSanitizedOutput?: string;
  debugParseMode?: "raw" | "sanitized" | "failed";
  debugParseError?: string;
  debugNormalizeError?: string;
}> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "instagram", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_instagram" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, sanitizedCandidate, parseMode, parseError } = parseInstagramBlockPayload(rawOutput);
    const payload = normalizeInstagramPayload(parsed);
    if (payload && wouldEmptyOutPhone("instagram", payload, previousPayload)) return { payload: null, summary: "", error: PHONE_KEPT_OLD, debugRawOutput: rawOutput, debugParseMode: parseMode };
    if (!payload) {
      return {
        payload: null,
        summary: "",
        error: "無法解析 Instagram 內容",
        debugRawOutput: rawOutput,
        debugSanitizedOutput: sanitizedCandidate,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
        debugNormalizeError: parsed ? diagnoseInstagramNormalizeFailure(parsed) : undefined,
      };
    }

    return {
      payload,
      summary: formatSnapshotSummary(payload),
      debugSanitizedOutput: parseMode === "sanitized" ? sanitizedCandidate : undefined,
      debugParseMode: parseMode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

function diagnoseDouyinNormalizeFailure(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "頂層不是物件";
  const record = payload as Record<string, unknown>;
  const profile = record.profile && typeof record.profile === "object" ? (record.profile as Record<string, unknown>) : null;
  if (!profile) return "缺少 profile 物件";
  if (typeof profile.name !== "string" || !profile.name.trim()) return "profile.name 缺失";

  const validTone = (value: unknown) =>
    value === "ivory" || value === "mist" || value === "blush" || value === "graphite";
  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));

  const diagnoseVideoList = (label: string, input: unknown): string | null => {
    if (!Array.isArray(input)) return `${label} 不是陣列`;
    for (let index = 0; index < input.length; index += 1) {
      const entry = input[index];
      if (!entry || typeof entry !== "object") return `${label}[${index}] 不是物件`;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" ? item.id.trim() : "";
      if (!id) return `${label}[${index}].id 缺失`;
      if (typeof item.title !== "string" || !item.title.trim()) return `${label}[${index}].title 缺失`;
      if (typeof item.caption !== "string" || !item.caption.trim()) return `${label}[${index}].caption 缺失`;
      if (!validTone(item.tone)) return `${label}[${index}].tone 非法`;
      if (typeof item.createdAt !== "string" || !isIsoTimestamp(item.createdAt.trim())) return `${label}[${index}].createdAt 非法`;
      if (!Array.isArray(item.comments)) return `${label}[${index}].comments 不是陣列`;
      for (let commentIndex = 0; commentIndex < item.comments.length; commentIndex += 1) {
        const comment = item.comments[commentIndex];
        if (!comment || typeof comment !== "object") return `${label}[${index}].comments[${commentIndex}] 不是物件`;
        const commentRecord = comment as Record<string, unknown>;
        const commentId = typeof commentRecord.id === "string" ? commentRecord.id.trim() : "";
        if (!commentId) return `${label}[${index}].comments[${commentIndex}].id 缺失`;
        if (typeof commentRecord.authorName !== "string" || !commentRecord.authorName.trim()) {
          return `${label}[${index}].comments[${commentIndex}].authorName 缺失`;
        }
        if (typeof commentRecord.text !== "string" || !commentRecord.text.trim()) {
          return `${label}[${index}].comments[${commentIndex}].text 缺失`;
        }
        if (typeof commentRecord.createdAt !== "string" || !isIsoTimestamp(commentRecord.createdAt.trim())) {
          return `${label}[${index}].comments[${commentIndex}].createdAt 非法`;
        }
      }
    }
    return null;
  };

  return (
    diagnoseVideoList("works", record.works) ||
    diagnoseVideoList("savedVideos", record.savedVideos) ||
    diagnoseVideoList("likedVideos", record.likedVideos) ||
    "沒有可展示的有效帖子"
  );
}

function normalizeTelegramPayload(payload: unknown): CheckPhoneTelegramPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));

  const normalizeLastStatus = (value: unknown): CheckPhoneTelegramPayload["threads"][number]["lastStatus"] => {
    const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (normalized === "sent" || normalized === "read" || normalized === "none") return normalized;
    return undefined;
  };

  const normalizeMessageType = (value: unknown): CheckPhoneTelegramPayload["threads"][number]["messages"][number]["messageType"] => {
    const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (normalized === "voice" || normalized === "thinking" || normalized === "text") return normalized;
    return "text";
  };

  const normalizeMessage = (entry: unknown, index = 0) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const authorName = typeof item.authorName === "string" ? item.authorName.trim() : "";
    const text = typeof item.text === "string" ? item.text.trim() : "";
    const rawCreatedAt = typeof item.createdAt === "string" ? item.createdAt.trim() : "";
    const createdAt = rawCreatedAt && isIsoTimestamp(rawCreatedAt) ? rawCreatedAt : new Date().toISOString();
    const direction = item.direction === "incoming" || item.direction === "outgoing" ? item.direction : "incoming";
    const messageType = normalizeMessageType(item.messageType);
    const replyTitle = typeof item.replyTitle === "string" && item.replyTitle.trim() ? item.replyTitle.trim() : undefined;
    const replyText = typeof item.replyText === "string" && item.replyText.trim() ? item.replyText.trim() : undefined;
    const voiceDuration = typeof item.voiceDuration === "string" && item.voiceDuration.trim() ? item.voiceDuration.trim() : undefined;
    const voiceTranscript = typeof item.voiceTranscript === "string" && item.voiceTranscript.trim() ? item.voiceTranscript.trim() : undefined;
    if (!id && !text) return null;
    return { id: id || `tg_msg_${index + 1}`, authorName, text, createdAt, direction, messageType, replyTitle, replyText, voiceDuration, voiceTranscript };
  };

  const seenThreadIds = new Set<string>();
  const threads = (Array.isArray(record.threads) ? record.threads : Array.isArray(record.chats) ? record.chats : [])
    .map((entry, threadIndex) => {
      if (!entry || typeof entry !== "object") return null;
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === "string" ? item.id.trim() : "";
      const title = typeof item.title === "string" ? item.title.trim() : "";
      const kind =
        item.kind === "saved" || item.kind === "direct" || item.kind === "group" || item.kind === "channel"
          ? item.kind
          : "direct";
      const handle = typeof item.handle === "string" && item.handle.trim() ? item.handle.trim() : undefined;
      const about = typeof item.about === "string" && item.about.trim() ? item.about.trim() : undefined;
      const avatarLabel = typeof item.avatarLabel === "string" && item.avatarLabel.trim() ? item.avatarLabel.trim() : undefined;
      const unreadRaw = item.unreadCount == null ? 0 : parseCheckPhoneMetricValue(item.unreadCount);
      const unreadCount = Number.isFinite(unreadRaw) ? unreadRaw : 0;
      const seenMessageIds = new Set<string>();
      const messages = (Array.isArray(item.messages) ? item.messages : [])
        .map((message, messageIndex) => normalizeMessage(message, messageIndex))
        .filter((message) => message !== null)
        .filter((message) => {
          if (seenMessageIds.has(message.id)) return false;
          seenMessageIds.add(message.id);
          return true;
        }) as CheckPhoneTelegramPayload["threads"][number]["messages"];
      if (!id && !title) return null;
      const threadId = id || `tg_thread_${threadIndex + 1}`;
      if (seenThreadIds.has(threadId)) return null;
      seenThreadIds.add(threadId);
      return {
        id: threadId,
        title: title || handle || "對話",
        kind,
        handle,
        about,
        avatarLabel,
        verified: item.verified === true,
        online: item.online === true,
        isBot: item.isBot === true,
        lastStatus: normalizeLastStatus(item.lastStatus),
        unreadCount: Math.max(0, Math.round(unreadCount)),
        pinned: item.pinned === true,
        muted: item.muted === true,
        messages: messages.slice(0, 18),
      };
    })
    .filter(Boolean) as CheckPhoneTelegramPayload["threads"];

  return {
    headerTitle: "Telegram",
    headerSubtitle: "Chats",
    threads: threads.slice(0, 12),
  };
}

function parseTelegramKind(value: string | undefined): CheckPhoneTelegramPayload["threads"][number]["kind"] | "" {
  const normalized = value?.trim();
  if (normalized === "saved" || normalized === "direct" || normalized === "group" || normalized === "channel") return normalized;
  return "";
}

function parseTelegramLastStatus(value: string | undefined): CheckPhoneTelegramPayload["threads"][number]["lastStatus"] | undefined {
  const normalized = value?.trim().toLowerCase();
  if (normalized === "sent" || normalized === "read" || normalized === "none") return normalized;
  return undefined;
}

function parseTelegramMessageType(value: string | undefined): CheckPhoneTelegramPayload["threads"][number]["messages"][number]["messageType"] {
  const normalized = value?.trim().toLowerCase();
  if (normalized === "voice" || normalized === "thinking" || normalized === "text") return normalized;
  return "text";
}

function parseTelegramDirection(value: string | undefined): CheckPhoneTelegramPayload["threads"][number]["messages"][number]["direction"] {
  return value?.trim() === "outgoing" ? "outgoing" : "incoming";
}

function parseTelegramBlockPayload(text: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const matches = [...source.matchAll(/^#{1,3}\s*[會会][話话]\s*(\d+)\s*[:：]?\s*$/gm)];
  if (matches.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到 #會話N 分類" };
  }

  const threads = matches.map((current, index) => {
    const next = matches[index + 1];
    const start = (current.index ?? 0) + current[0].length;
    const end = next?.index ?? source.length;
    const fields = parseTakeoutTaggedFields(source.slice(start, end).trim());
    const messageNumbers = Object.keys(fields)
      .map((key) => key.match(/^訊息(\d+)正文$/)?.[1])
      .filter(Boolean)
      .map(Number)
      .sort((a, b) => a - b);
    const threadId = `tg_thread_${index + 1}`;
    return {
      id: threadId,
      title: fields["標題"] || "",
      kind: parseTelegramKind(fields["型別"]) || "direct",
      handle: fields["帳號"] || undefined,
      about: fields["簡介"] || undefined,
      avatarLabel: fields["頭像"] || undefined,
      verified: parseBlockBoolean(fields["認證"]),
      online: parseBlockBoolean(fields["線上"]),
      isBot: parseBlockBoolean(fields["機器人"]),
      lastStatus: parseTelegramLastStatus(fields["已讀狀態"]),
      unreadCount: parseCheckPhoneMetricInteger(fields["未讀"] ?? 0),
      pinned: parseBlockBoolean(fields["置頂"]),
      muted: parseBlockBoolean(fields["靜音"]),
      messages: messageNumbers.map((number) => ({
        id: `${threadId}_msg_${number}`,
        authorName: fields[`訊息${number}作者`] || "",
        messageType: parseTelegramMessageType(fields[`訊息${number}型別`]),
        direction: parseTelegramDirection(fields[`訊息${number}方向`]),
        createdAt: fields[`訊息${number}時間`] || "",
        text: fields[`訊息${number}正文`] || "",
        replyTitle: fields[`訊息${number}引用標題`] || undefined,
        replyText: fields[`訊息${number}引用正文`] || undefined,
        voiceDuration: fields[`訊息${number}語音時長`] || undefined,
        voiceTranscript: fields[`訊息${number}語音轉寫`] || undefined,
      })),
    };
  });

  return {
    parsed: { threads },
    sanitizedCandidate: source,
    parseMode: "sanitized",
  };
}

export async function generateCheckPhoneNotes(
  characterId: string,
  previousPayload?: CheckPhoneNotesPayload | null,
  previousUpdatedAt?: string,
): Promise<{ payload: CheckPhoneNotesPayload | null; summary: string; error?: string; debugRawOutput?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "notes", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_notes" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "" };
    const { parsed } = parseNotesBlockPayload(rawOutput);
    const payload = normalizeNotesPayload(parsed);
    if (!payload) return { payload: null, summary: "", error: "無法解析備忘錄內容", debugRawOutput: rawOutput };
    if (wouldEmptyOutPhone("notes", payload, previousPayload)) return { payload: null, summary: "", error: PHONE_KEPT_OLD, debugRawOutput: rawOutput };
    return {
      payload,
      summary: formatSnapshotSummary(payload),
      debugRawOutput: rawOutput,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "" };
  }
}

export async function generateCheckPhoneEmail(
  characterId: string,
  previousPayload?: CheckPhoneEmailPayload | null,
  previousUpdatedAt?: string,
): Promise<{ payload: CheckPhoneEmailPayload | null; summary: string; error?: string; debugRawOutput?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "email", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_email" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "" };
    const { parsed } = parseEmailBlockPayload(rawOutput);
    const payload = normalizeEmailPayload(parsed);
    if (!payload) return { payload: null, summary: "", error: "無法解析信箱內容", debugRawOutput: rawOutput };
    if (wouldEmptyOutPhone("email", payload, previousPayload)) return { payload: null, summary: "", error: PHONE_KEPT_OLD, debugRawOutput: rawOutput };
    return {
      payload,
      summary: formatSnapshotSummary(payload),
      debugRawOutput: rawOutput,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "" };
  }
}

export async function generateCheckPhoneTakeout(
  characterId: string,
  previousPayload?: CheckPhoneTakeoutPayload | null,
  previousUpdatedAt?: string,
): Promise<{
  payload: CheckPhoneTakeoutPayload | null;
  summary: string;
  error?: string;
  debugRawOutput?: string;
  debugSanitizedOutput?: string;
  debugParseMode?: "raw" | "sanitized" | "failed";
  debugParseError?: string;
  debugNormalizeError?: string;
}> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "takeout", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_takeout" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, sanitizedCandidate, parseMode, parseError } = parseTakeoutBlockPayload(rawOutput);
    const payload = normalizeTakeoutPayload(parsed);
    if (!payload) {
      return {
        payload: null,
        summary: "",
        error: "無法解析外送內容",
        debugRawOutput: rawOutput,
        debugSanitizedOutput: sanitizedCandidate,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
        debugNormalizeError: parsed ? diagnoseTakeoutNormalizeFailure(parsed) : undefined,
      };
    }
    return {
      payload,
      summary: formatSnapshotSummary(payload),
      debugSanitizedOutput: parseMode === "sanitized" ? sanitizedCandidate : undefined,
      debugParseMode: parseMode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

export async function generateCheckPhoneTelegram(
  characterId: string,
  previousPayload?: CheckPhoneTelegramPayload | null,
  previousUpdatedAt?: string,
): Promise<{ payload: CheckPhoneTelegramPayload | null; summary: string; error?: string; debugRawOutput?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "telegram", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_telegram" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "" };
    const { parsed } = parseTelegramBlockPayload(rawOutput);
    const payload = normalizeTelegramPayload(parsed);
    if (!payload) return { payload: null, summary: "", error: "無法解析 Telegram 內容", debugRawOutput: rawOutput };
    if (wouldEmptyOutPhone("telegram", payload, previousPayload)) return { payload: null, summary: "", error: PHONE_KEPT_OLD, debugRawOutput: rawOutput };
    return {
      payload,
      summary: formatSnapshotSummary(payload),
      debugRawOutput: rawOutput,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "" };
  }
}

export async function generateCheckPhoneSteam(
  characterId: string,
  previousPayload?: CheckPhoneSteamPayload | null,
  previousUpdatedAt?: string,
): Promise<{
  payload: CheckPhoneSteamPayload | null;
  summary: string;
  error?: string;
  debugRawOutput?: string;
  debugSanitizedOutput?: string;
  debugParseMode?: "raw" | "sanitized" | "failed";
  debugParseError?: string;
  debugNormalizeError?: string;
}> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "steam", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_steam" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, sanitizedCandidate, parseMode, parseError } = parseSteamBlockPayload(rawOutput);
    const payload = normalizeSteamPayload(parsed);
    if (!payload) {
      return {
        payload: null,
        summary: "",
        error: "無法解析遊戲庫內容",
        debugRawOutput: rawOutput,
        debugSanitizedOutput: sanitizedCandidate,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
        debugNormalizeError: parsed ? diagnoseSteamNormalizeFailure(parsed) : undefined,
      };
    }

    return {
      payload,
      summary: formatSnapshotSummary(payload),
      debugSanitizedOutput: parseMode === "sanitized" ? sanitizedCandidate : undefined,
      debugParseMode: parseMode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

export async function generateCheckPhoneReddit(
  characterId: string,
  previousPayload?: CheckPhoneRedditPayload | null,
  previousUpdatedAt?: string,
): Promise<{
  payload: CheckPhoneRedditPayload | null;
  summary: string;
  error?: string;
  debugRawOutput?: string;
  debugSanitizedOutput?: string;
  debugParseMode?: "raw" | "sanitized" | "failed";
  debugParseError?: string;
  debugNormalizeError?: string;
}> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "reddit", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_reddit" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, sanitizedCandidate, parseMode, parseError } = parseRedditBlockPayload(rawOutput);
    const payload = normalizeRedditPayload(parsed);
    if (!payload) {
      return {
        payload: null,
        summary: "",
        error: "無法解析 Reddit 內容",
        debugRawOutput: rawOutput,
        debugSanitizedOutput: sanitizedCandidate,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
        debugNormalizeError: parsed ? diagnoseRedditNormalizeFailure(parsed) : undefined,
      };
    }

    return {
      payload,
      summary: formatSnapshotSummary(payload),
      debugSanitizedOutput: parseMode === "sanitized" ? sanitizedCandidate : undefined,
      debugParseMode: parseMode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

export async function generateCheckPhoneX(
  characterId: string,
  previousPayload?: CheckPhoneXPayload | null,
  previousUpdatedAt?: string,
): Promise<{
  payload: CheckPhoneXPayload | null;
  summary: string;
  error?: string;
  debugRawOutput?: string;
  debugSanitizedOutput?: string;
  debugParseMode?: "raw" | "sanitized" | "failed";
  debugParseError?: string;
  debugNormalizeError?: string;
}> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const characterName = loadCharacters().find((item) => item.id === characterId)?.name;
    const messages = await buildCheckPhoneAppMessages(characterId, "x", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName },
      { skipOutputRegex: true, appId: "checkphone_x" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, sanitizedCandidate, parseMode, parseError } = parseXBlockPayload(rawOutput);
    const payload = normalizeXPayload(parsed, characterName);
    if (!payload) {
      return {
        payload: null,
        summary: "",
        error: "無法解析 X 內容",
        debugRawOutput: rawOutput,
        debugSanitizedOutput: sanitizedCandidate,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
        debugNormalizeError: parsed ? diagnoseXNormalizeFailure(parsed) : undefined,
      };
    }

    return {
      payload,
      summary: formatSnapshotSummary(payload),
      debugSanitizedOutput: parseMode === "sanitized" ? sanitizedCandidate : undefined,
      debugParseMode: parseMode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

export async function generateCheckPhoneYoutube(
  characterId: string,
  previousPayload?: CheckPhoneYoutubePayload | null,
  previousUpdatedAt?: string,
): Promise<{
  payload: CheckPhoneYoutubePayload | null;
  summary: string;
  error?: string;
  debugRawOutput?: string;
  debugSanitizedOutput?: string;
  debugParseMode?: "raw" | "sanitized" | "failed";
  debugParseError?: string;
  debugNormalizeError?: string;
}> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "youtube", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_youtube" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, sanitizedCandidate, parseMode, parseError } = parseYoutubeBlockPayload(rawOutput);
    const payload = normalizeYoutubePayload(parsed);
    if (!payload) {
      return {
        payload: null,
        summary: "",
        error: "無法解析 YouTube 內容",
        debugRawOutput: rawOutput,
        debugSanitizedOutput: sanitizedCandidate,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
        debugNormalizeError: parsed ? diagnoseYoutubeNormalizeFailure(parsed) : undefined,
      };
    }

    return {
      payload,
      summary: formatSnapshotSummary(payload),
      debugSanitizedOutput: parseMode === "sanitized" ? sanitizedCandidate : undefined,
      debugParseMode: parseMode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

export async function generateCheckPhoneBilibili(
  characterId: string,
  previousPayload?: CheckPhoneBilibiliPayload | null,
  previousUpdatedAt?: string,
): Promise<{
  payload: CheckPhoneBilibiliPayload | null;
  summary: string;
  error?: string;
  debugRawOutput?: string;
  debugSanitizedOutput?: string;
  debugParseMode?: "raw" | "sanitized" | "failed";
  debugParseError?: string;
  debugNormalizeError?: string;
}> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "bilibili", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_bilibili" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, sanitizedCandidate, parseMode, parseError } = parseBilibiliBlockPayload(rawOutput);
    const payload = normalizeBilibiliPayload(parsed);
    if (!payload) {
      return {
        payload: null,
        summary: "",
        error: "無法解析 B站 內容",
        debugRawOutput: rawOutput,
        debugSanitizedOutput: sanitizedCandidate,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
        debugNormalizeError: parsed ? diagnoseBilibiliNormalizeFailure(parsed) : undefined,
      };
    }

    return {
      payload,
      summary: formatSnapshotSummary(payload),
      debugSanitizedOutput: parseMode === "sanitized" ? sanitizedCandidate : undefined,
      debugParseMode: parseMode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

function normalizeMessagesPayload(payload: unknown): CheckPhoneMessagesPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const threadsRaw = Array.isArray(record.threads) ? record.threads : [];
  const seenThreadIds = new Set<string>();
  const threads = threadsRaw
    .map((item, threadIndex) => {
      if (!item || typeof item !== "object") return null;
      const thread = item as Record<string, unknown>;
      const id = typeof thread.id === "string" && thread.id.trim() ? thread.id.trim() : "";
      const sender = typeof thread.sender === "string" ? thread.sender.trim() : "";
      const timeLabel = typeof thread.timeLabel === "string" ? thread.timeLabel.trim() : "";
      const unread = thread.unread === true;
      const muted = thread.muted === true;
      const normalizedKind = typeof thread.kind === "string" ? thread.kind.trim() : "";
      const messagesRaw = Array.isArray(thread.messages) ? thread.messages : [];
      const seenMessageIds = new Set<string>();
      const messages = messagesRaw
        .map((msg, messageIndex) => {
          if (!msg || typeof msg !== "object") return null;
          const entry = msg as Record<string, unknown>;
          const messageId = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : `msg_${messageIndex + 1}`;
          const text = typeof entry.text === "string" ? entry.text.trim() : "";
          const messageTime = typeof entry.timeLabel === "string" && entry.timeLabel.trim() ? entry.timeLabel.trim() : timeLabel;
          const direction = entry.direction === "outgoing" ? "outgoing" : "incoming";
          if (!text) return null;
          return { id: messageId, text, timeLabel: messageTime, direction };
        })
        .filter((message) => message !== null)
        .filter((message) => {
          if (seenMessageIds.has(message.id)) return false;
          seenMessageIds.add(message.id);
          return true;
        }) as CheckPhoneMessagesPayload["threads"][number]["messages"];

      const preview = messages[messages.length - 1]?.text ?? "";
      const threadTimeLabel = timeLabel || messages[messages.length - 1]?.timeLabel || "";
      if (!id && !sender) return null;
      const threadId = id || `thread_${threadIndex + 1}`;
      if (seenThreadIds.has(threadId)) return null;
      seenThreadIds.add(threadId);
      return { id: threadId, sender: sender || "未知", preview, timeLabel: threadTimeLabel, unread, muted, kind: normalizedKind || "service", messages };
    })
    .filter(Boolean) as CheckPhoneMessagesPayload["threads"];

  if (threads.length < 1) return null;
  const featuredThreadId =
    typeof record.featuredThreadId === "string" && threads.some((thread) => thread.id === record.featuredThreadId)
      ? record.featuredThreadId
      : threads[0]?.id;

  return {
    headerTitle: typeof record.headerTitle === "string" && record.headerTitle.trim() ? record.headerTitle.trim() : "資訊",
    headerSubtitle:
      typeof record.headerSubtitle === "string" && record.headerSubtitle.trim() ? record.headerSubtitle.trim() : "通知與簡訊",
    featuredThreadId,
    threads,
  };
}

function diagnoseMessagesNormalizeFailure(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "頂層不是物件";
  const record = payload as Record<string, unknown>;
  const threads = Array.isArray(record.threads) ? record.threads : [];
  if (threads.length < 1) return `threads 數量不足: ${threads.length}`;

  for (let index = 0; index < threads.length; index += 1) {
    const item = threads[index];
    if (!item || typeof item !== "object") return `threads[${index}] 不是物件`;
    const thread = item as Record<string, unknown>;
    if (typeof thread.id !== "string" || !thread.id.trim()) return `threads[${index}].id 缺失`;
    if (typeof thread.sender !== "string" || !thread.sender.trim()) return `threads[${index}].sender 缺失`;
    if (typeof thread.timeLabel !== "string" || !thread.timeLabel.trim()) return `threads[${index}].timeLabel 缺失`;
    const messages = Array.isArray(thread.messages) ? thread.messages : [];
    if (messages.length < 1) return `threads[${index}].messages 數量不足: ${messages.length}`;
    for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
      const message = messages[messageIndex];
      if (!message || typeof message !== "object") return `threads[${index}].messages[${messageIndex}] 不是物件`;
      const entry = message as Record<string, unknown>;
      if (typeof entry.text !== "string" || !entry.text.trim()) return `threads[${index}].messages[${messageIndex}].text 缺失`;
      if (typeof entry.timeLabel !== "string" || !entry.timeLabel.trim()) return `threads[${index}].messages[${messageIndex}].timeLabel 缺失`;
      if (entry.direction !== "incoming" && entry.direction !== "outgoing") return `threads[${index}].messages[${messageIndex}].direction 非法`;
    }
  }

  return "結構存在欄位缺失或方向非法";
}

export async function generateCheckPhoneMessages(
  characterId: string,
  previousPayload?: CheckPhoneMessagesPayload | null,
  previousUpdatedAt?: string,
): Promise<{ payload: CheckPhoneMessagesPayload | null; summary: string; error?: string; debugRawOutput?: string; debugSanitizedOutput?: string; debugParseMode?: "raw" | "sanitized" | "failed"; debugParseError?: string; debugNormalizeError?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "messages", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_messages" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, sanitizedCandidate, parseMode, parseError } = parseMessagesBlockPayload(rawOutput);
    const payload = normalizeMessagesPayload(parsed);
    if (!payload) {
      return {
        payload: null,
        summary: "",
        error: "無法解析訊息內容",
        debugRawOutput: rawOutput,
        debugSanitizedOutput: sanitizedCandidate,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
        debugNormalizeError: parsed ? diagnoseMessagesNormalizeFailure(parsed) : undefined,
      };
    }
    return {
      payload,
      summary: formatSnapshotSummary(payload),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

function normalizeBrowserPayload(payload: unknown): CheckPhoneBrowserPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const historyRaw = Array.isArray(record.history) ? record.history : [];
  const bookmarksRaw = Array.isArray(record.bookmarks) ? record.bookmarks : [];

  const seenHistoryIds = new Set<string>();
  const history = historyRaw
    .map((item, historyIndex) => {
      if (!item || typeof item !== "object") return null;
      const entry = item as Record<string, unknown>;
      const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : "";
      const title = typeof entry.title === "string" ? entry.title.trim() : "";
      const urlLabel = typeof entry.urlLabel === "string" ? entry.urlLabel.trim() : "";
      const rawCreatedAt = typeof entry.createdAt === "string" ? entry.createdAt.trim() : "";
      const createdAt = rawCreatedAt && !Number.isNaN(Date.parse(rawCreatedAt)) ? rawCreatedAt : new Date().toISOString();
      const content = typeof entry.content === "string" ? entry.content.trim() : "";
      const context = typeof entry.context === "string" ? entry.context.trim() : "";
      const innerThought = typeof entry.innerThought === "string" ? entry.innerThought.trim() : "";
      if (!id && !title && !urlLabel) return null;
      return { id: id || `history_${historyIndex + 1}`, title: title || urlLabel, urlLabel, createdAt, content, context, innerThought };
    })
    .filter((item) => item !== null)
    .filter((item) => {
      if (seenHistoryIds.has(item.id)) return false;
      seenHistoryIds.add(item.id);
      return true;
    }) as CheckPhoneBrowserPayload["history"];

  const seenBookmarkIds = new Set<string>();
  const bookmarks = bookmarksRaw
    .map((item, bookmarkIndex) => {
      if (!item || typeof item !== "object") return null;
      const entry = item as Record<string, unknown>;
      const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : "";
      const title = typeof entry.title === "string" ? entry.title.trim() : "";
      const urlLabel = typeof entry.urlLabel === "string" ? entry.urlLabel.trim() : "";
      const categoryLabel = typeof entry.categoryLabel === "string" ? entry.categoryLabel.trim() : "";
      const content = typeof entry.content === "string" ? entry.content.trim() : "";
      const reason = typeof entry.reason === "string" ? entry.reason.trim() : "";
      if (!id && !title && !urlLabel) return null;
      return { id: id || `bookmark_${bookmarkIndex + 1}`, title: title || urlLabel, urlLabel, categoryLabel: categoryLabel || "收藏", content, reason };
    })
    .filter((item) => item !== null)
    .filter((item) => {
      if (seenBookmarkIds.has(item.id)) return false;
      seenBookmarkIds.add(item.id);
      return true;
    }) as CheckPhoneBrowserPayload["bookmarks"];

  if (history.length === 0 && bookmarks.length === 0) return null;

  return {
    headerTitle: typeof record.headerTitle === "string" && record.headerTitle.trim() ? record.headerTitle.trim() : "瀏覽器",
    headerSubtitle:
      typeof record.headerSubtitle === "string" && record.headerSubtitle.trim() ? record.headerSubtitle.trim() : "歷史記錄與收藏夾",
    history: history.slice().sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    bookmarks,
  };
}

function extractBrowserSection(source: string, heading: string): string {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = source.match(new RegExp(`^#\\s*${escaped}\\s*$`, "m"));
  if (!match || match.index === undefined) return "";
  const start = match.index + match[0].length;
  const next = source.slice(start).match(checkPhoneHeadingPattern("m", true));
  const end = next?.index === undefined ? source.length : start + next.index;
  return source.slice(start, end).trim();
}

function parseBrowserEntryBlocks(section: string, label: string): Array<{ order: string; fields: Record<string, string> }> {
  const matches = [...section.matchAll(new RegExp(`^##\\s*${label}(\\d+)\\s*$`, "gm"))];
  return matches.map((current, index) => {
    const next = matches[index + 1];
    const start = (current.index ?? 0) + current[0].length;
    const end = next?.index ?? section.length;
    return {
      order: current[1] || String(index + 1),
      fields: parseTakeoutTaggedFields(section.slice(start, end).trim()),
    };
  });
}

function parseBrowserBlockPayload(text: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };
  const historySection = extractBrowserSection(source, "歷史記錄");
  const bookmarksSection = extractBrowserSection(source, "收藏夾");
  if (!historySection && !bookmarksSection) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到 #歷史記錄 或 #收藏夾 分類" };
  }
  const history = parseBrowserEntryBlocks(historySection, "記錄")
    .map(({ order, fields }) => ({
      id: `history${order}`,
      title: fields["標題"] || "",
      urlLabel: fields["網址"] || "",
      createdAt: fields["時間"] || new Date().toISOString(),
      content: fields["內容"] || "",
      context: fields["情境"] || "",
      innerThought: fields["內心"] || "",
    }))
    .filter((item) => item.title || item.urlLabel || item.content);
  const bookmarks = parseBrowserEntryBlocks(bookmarksSection, "收藏")
    .map(({ order, fields }) => ({
      id: `bookmark${order}`,
      title: fields["標題"] || "",
      urlLabel: fields["網址"] || "",
      categoryLabel: fields["分類"] || "收藏",
      content: fields["內容"] || "",
      reason: fields["收藏原因"] || "",
    }))
    .filter((item) => item.title || item.urlLabel || item.content);
  const parsed = {
    headerTitle: "瀏覽器",
    headerSubtitle: "歷史記錄與收藏夾",
    history,
    bookmarks,
  };
  return { parsed, sanitizedCandidate: source, parseMode: "sanitized" };
}

export async function generateCheckPhoneBrowser(
  characterId: string,
  previousPayload?: CheckPhoneBrowserPayload | null,
  previousUpdatedAt?: string,
): Promise<{
  payload: CheckPhoneBrowserPayload | null;
  summary: string;
  error?: string;
  debugRawOutput?: string;
  debugSanitizedOutput?: string;
  debugParseMode?: "raw" | "sanitized" | "failed";
  debugParseError?: string;
  debugNormalizeError?: string;
}> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "browser", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_browser" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, sanitizedCandidate, parseMode, parseError } = parseBrowserBlockPayload(rawOutput);
    const payload = normalizeBrowserPayload(parsed);
    if (!payload) {
      return {
        payload: null,
        summary: "",
        error: "無法解析瀏覽器內容",
        debugRawOutput: rawOutput,
        debugSanitizedOutput: sanitizedCandidate,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
      };
    }
    return {
      payload,
      summary: formatSnapshotSummary(payload),
      debugSanitizedOutput: parseMode === "sanitized" ? sanitizedCandidate : undefined,
      debugParseMode: parseMode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

function slugifyCheckPhoneId(value: string, fallback: string): string {
  const ascii = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return ascii || fallback;
}

function createUniqueCheckPhoneId(base: string, used: Set<string>, fallback: string): string {
  const normalizedBase = slugifyCheckPhoneId(base, fallback);
  let candidate = normalizedBase;
  let index = 2;
  while (used.has(candidate)) {
    candidate = `${normalizedBase}_${index}`;
    index += 1;
  }
  used.add(candidate);
  return candidate;
}

function parsePhotosBoolean(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "true" || normalized === "yes" || normalized === "是" || normalized === "精選";
}

function derivePhotoTone(
  title: string,
  locationLabel: string,
  description: string,
  albumIndex: number,
  photoIndex: number,
): CheckPhonePhotoItem["tone"] {
  const source = `${title} ${locationLabel} ${description}`;
  if (/(夜|黑|暗|影|深|雨夜|車窗|霓虹|隧道)/.test(source)) return photoIndex % 2 === 0 ? "shadow" : "graphite";
  if (/(雪|白|霧|紙|晨|窗紗|玻璃|月光|雲)/.test(source)) return photoIndex % 2 === 0 ? "mist" : "silver";
  const cycle: CheckPhonePhotoItem["tone"][] = ["mist", "silver", "graphite", "shadow"];
  return cycle[(albumIndex + photoIndex) % cycle.length];
}

function parsePhotoEntryBlocks(
  section: string,
  headingPattern: RegExp = /^##\s*照片(\d+)\s*$/gm,
): Array<{ order: string; fields: Record<string, string> }> {
  const matches = [...section.matchAll(headingPattern)];
  return matches.map((current, index) => {
    const next = matches[index + 1];
    const start = (current.index ?? 0) + current[0].length;
    const end = next?.index ?? section.length;
    return {
      order: current[1] || String(index + 1),
      fields: parseTakeoutTaggedFields(section.slice(start, end).trim()),
    };
  });
}

function parsePhotoAlbumBlocks(section: string): Array<{ order: string; fields: Record<string, string>; photos: Array<{ order: string; fields: Record<string, string> }> }> {
  const matches = [...section.matchAll(/^#\s*相簿(\d+)\s*$/gm)];
  return matches.map((current, index) => {
    const next = matches[index + 1];
    const start = (current.index ?? 0) + current[0].length;
    const end = next?.index ?? section.length;
    const block = section.slice(start, end).trim();
    const firstPhotoMatch = block.match(/^##\s*照片\d+\s*$/m);
    const albumMetaBlock = firstPhotoMatch ? block.slice(0, firstPhotoMatch.index ?? 0).trim() : block;
    return {
      order: current[1] || String(index + 1),
      fields: parseTakeoutTaggedFields(albumMetaBlock),
      photos: parsePhotoEntryBlocks(block, /^##\s*照片(\d+)\s*$/gm),
    };
  });
}

function parsePhotosBlockPayload(text: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };
  let albumEntries = parsePhotoAlbumBlocks(source);

  // Backward compatibility for the previous nested format:
  // #相簿 -> ##相簿N -> ###照片N
  if (albumEntries.length === 0) {
    const legacySectionMatch = source.match(/^#\s*相簿\s*$/m);
    if (legacySectionMatch) {
      const start = (legacySectionMatch.index ?? 0) + legacySectionMatch[0].length;
      const legacySection = source.slice(start).trim();
      const legacyMatches = [...legacySection.matchAll(/^##\s*相簿(\d+)\s*$/gm)];
      albumEntries = legacyMatches.map((current, index) => {
        const next = legacyMatches[index + 1];
        const blockStart = (current.index ?? 0) + current[0].length;
        const blockEnd = next?.index ?? legacySection.length;
        const block = legacySection.slice(blockStart, blockEnd).trim();
        const firstPhotoMatch = block.match(/^###\s*照片\d+\s*$/m);
        const albumMetaBlock = firstPhotoMatch ? block.slice(0, firstPhotoMatch.index ?? 0).trim() : block;
        return {
          order: current[1] || String(index + 1),
          fields: parseTakeoutTaggedFields(albumMetaBlock),
          photos: parsePhotoEntryBlocks(block, /^###\s*照片(\d+)\s*$/gm),
        };
      });
    }
  }

  if (albumEntries.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到 #相簿N 分類" };
  }

  const albums = albumEntries.map((entry) => ({
    order: entry.order,
    title: entry.fields["名稱"] || "",
    moodLabel: entry.fields["說明"] || "",
    photos: entry.photos.map((photo) => ({
      order: photo.order,
      title: photo.fields["標題"] || "",
      shotAtLabel: photo.fields["時間"] || "",
      locationLabel: photo.fields["地點"] || "",
      description: photo.fields["描述"] || "",
      previewIcon: photo.fields["預覽符號"] || "",
      featured: parsePhotosBoolean(photo.fields["精選"]),
    })),
  }));

  return {
    parsed: {
      headerTitle: "相簿",
      albums,
    },
    sanitizedCandidate: source,
    parseMode: "sanitized",
  };
}

function normalizePhotosPayload(payload: unknown): CheckPhonePhotosPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const albumsRaw = Array.isArray(record.albums) ? record.albums : [];
  const usedAlbumIds = new Set<string>();
  const usedPhotoIds = new Set<string>();
  const albums: CheckPhonePhotosPayload["albums"] = [];
  const photos: CheckPhonePhotosPayload["photos"] = [];
  let featuredPhotoId = "";

  albumsRaw.forEach((item, albumIndex) => {
    if (!item || typeof item !== "object") return;
    const album = item as Record<string, unknown>;
    const title = typeof album.title === "string" ? album.title.trim() : "";
    const moodLabel = typeof album.moodLabel === "string" ? album.moodLabel.trim() : "";
    const photosRaw = Array.isArray(album.photos) ? album.photos : [];
    const albumTitle = title || `相簿 ${albumIndex + 1}`;

    const albumId = createUniqueCheckPhoneId(albumTitle, usedAlbumIds, `album_${albumIndex + 1}`);
    const albumPhotos: CheckPhonePhotosPayload["photos"] = [];

    photosRaw.forEach((photoItem, photoIndex) => {
      if (!photoItem || typeof photoItem !== "object") return;
      const photo = photoItem as Record<string, unknown>;
      const photoTitle = typeof photo.title === "string" ? photo.title.trim() : "";
      const shotAtLabel = typeof photo.shotAtLabel === "string" ? photo.shotAtLabel.trim() : "";
      const locationLabel = typeof photo.locationLabel === "string" ? photo.locationLabel.trim() : "";
      const description = typeof photo.description === "string" ? photo.description.trim() : "";
      const previewIcon = typeof photo.previewIcon === "string" ? photo.previewIcon.trim() : "";
      const featured = photo.featured === true;
      if (!photoTitle && !description) return;

      const photoId = createUniqueCheckPhoneId(photoTitle || "照片", usedPhotoIds, `photo_${albumIndex + 1}_${photoIndex + 1}`);
      const normalizedPhoto: CheckPhonePhotosPayload["photos"][number] = {
        id: photoId,
        albumId,
        title: photoTitle || "照片",
        shotAtLabel,
        locationLabel,
        description,
        previewIcon,
        tone: derivePhotoTone(photoTitle, locationLabel, description, albumIndex, photoIndex),
      };
      albumPhotos.push(normalizedPhoto);
      photos.push(normalizedPhoto);
      if (!featuredPhotoId && featured) featuredPhotoId = photoId;
    });

    albums.push({
      id: albumId,
      title: albumTitle,
      coverPhotoId: albumPhotos[0]?.id ?? "",
      count: albumPhotos.length,
      updatedLabel: albumPhotos[0]?.shotAtLabel ?? "",
      moodLabel: moodLabel || albumPhotos[0]?.locationLabel || "",
    });
  });

  if (albums.length === 0 && photos.length === 0) return null;
  // 提示詞最多要 36 張。真的超過才截，張數、封面、精選都照留下來的算
  const kept = photos.slice(0, 36);
  if (!kept.some((photo) => photo.id === featuredPhotoId)) featuredPhotoId = kept[0]?.id ?? "";
  const keptAlbums = albums.flatMap((album) => {
    const count = kept.filter((photo) => photo.albumId === album.id).length;
    return album.count > 0 && count === 0 ? [] : [{ ...album, count }];
  });

  // 有照片的相簿都留著，不然照片找不到是哪一本；空的才照六本截
  let room = Math.max(0, 6 - keptAlbums.filter((album) => album.count > 0).length);
  return {
    headerTitle: "相簿",
    headerSubtitle: "最近的碎片",
    featuredPhotoId: featuredPhotoId || undefined,
    albums: keptAlbums.filter((album) => album.count > 0 || room-- > 0),
    photos: kept,
  };
}

export async function generateCheckPhonePhotos(
  characterId: string,
  previousPayload?: CheckPhonePhotosPayload | null,
  previousUpdatedAt?: string,
): Promise<{ payload: CheckPhonePhotosPayload | null; summary: string; error?: string; debugRawOutput?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "photos", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_photos" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "" };
    const { parsed } = parsePhotosBlockPayload(rawOutput);
    const payload = normalizePhotosPayload(parsed);
    if (!payload) return { payload: null, summary: "", error: "無法解析相簿內容", debugRawOutput: rawOutput };
    if (wouldEmptyOutPhone("photos", payload, previousPayload)) return { payload: null, summary: "", error: PHONE_KEPT_OLD, debugRawOutput: rawOutput };
    return {
      payload,
      summary: formatSnapshotSummary(payload),
      debugRawOutput: rawOutput,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "" };
  }
}

function parseChatSupplementalMessages(
  fields: Record<string, string>,
  prefix: string,
  allowAuthor: boolean,
): Array<{ id: string; text: string; timeLabel: string; direction: "incoming" | "outgoing"; authorLabel?: string }> {
  return Object.keys(fields)
    .map((key) => key.match(/^訊息(\d+)正文$/)?.[1])
    .filter(Boolean)
    .map(Number)
    .sort((a, b) => a - b)
    .map((number) => {
      const direction = fields[`訊息${number}方向`] === "outgoing" ? "outgoing" : "incoming";
      const authorLabel = allowAuthor ? fields[`訊息${number}作者`] || undefined : undefined;
      return {
        id: `${prefix}_message_${number}`,
        text: fields[`訊息${number}正文`] || "",
        timeLabel: fields[`訊息${number}時間`] || "",
        direction,
        authorLabel,
      };
    });
}

function parseChatMomentComments(
  fields: Record<string, string>,
  prefix: string,
): CheckPhoneChatPayload["momentsFeed"][number]["comments"] {
  const commentNumbers = Object.keys(fields)
    .map((key) => key.match(/^評論(\d+)作者$/)?.[1])
    .filter(Boolean)
    .map(Number)
    .sort((a, b) => a - b);
  const authorByNumber = new Map(
    commentNumbers.map((number) => [number, fields[`評論${number}作者`] || ""]),
  );

  return commentNumbers.map((number) => {
    const replyTarget = fields[`評論${number}回覆物件`]?.trim() || "";
    const replyTargetNumber = parseReplyTargetNumber(replyTarget);
    const replyToLabel =
      replyTargetNumber > 0 && replyTargetNumber < number
        ? authorByNumber.get(replyTargetNumber) || undefined
        : undefined;

    return {
      id: `${prefix}_comment_${number}`,
      authorLabel: fields[`評論${number}作者`] || "",
      timeLabel: fields[`評論${number}時間`] || "",
      text: fields[`評論${number}內容`] || "",
      replyToLabel,
    };
  });
}

function parseChatListFreeform(source: string): {
  supplementalConversations: Array<{
    id: string;
    name: string;
    muted: boolean;
    pinned: boolean;
    tagLabel: string;
    messages: Array<{ id: string; text: string; timeLabel: string; direction: "incoming" | "outgoing"; authorLabel?: string }>;
  }>;
  supplementalGroups: Array<{
    id: string;
    name: string;
    muted: boolean;
    memberCountLabel: string;
    activityLabel: string;
    messages: Array<{ id: string; text: string; timeLabel: string; direction: "incoming" | "outgoing"; authorLabel?: string }>;
  }>;
} {
  // 模型有時不寫 #補充會話 區塊，改寫自由格式的【聊天列表】：
  // 📌 小尾巴（置頂）: 最新訊息 / 👥 群名： 發言人「訊息」 / 👤 名字： 訊息
  // 這些行沒有時間欄位，解析成只有一條最新訊息的補充會話／群聊即可。
  const conversations: Array<{
    id: string;
    name: string;
    muted: boolean;
    pinned: boolean;
    tagLabel: string;
    messages: Array<{ id: string; text: string; timeLabel: string; direction: "incoming" | "outgoing"; authorLabel?: string }>;
  }> = [];
  const groups: Array<{
    id: string;
    name: string;
    muted: boolean;
    memberCountLabel: string;
    activityLabel: string;
    messages: Array<{ id: string; text: string; timeLabel: string; direction: "incoming" | "outgoing"; authorLabel?: string }>;
  }> = [];
  let convIndex = 0;
  let groupIndex = 0;
  for (const rawLine of source.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([📌👥👤])\s*(.+)$/u);
    if (!match) continue;
    const kind = match[1];
    const rest = match[2].trim();
    const sep = rest.search(/[：:]/);
    if (sep < 0) continue;
    let name = rest.slice(0, sep).trim();
    const body = rest.slice(sep + 1).trim();
    if (!name || !body) continue;
    let pinned = false;
    if (/[（(]置頂[)）]/.test(name)) {
      pinned = true;
      name = name.replace(/[（(]置頂[)）]/g, "").trim();
    }
    if (!name) continue;
    let authorLabel: string | undefined;
    let text = body;
    const quoted = body.match(/^(.+?)「(.+?)」?\s*$/);
    if (quoted && quoted[2].trim()) {
      authorLabel = quoted[1].trim();
      text = quoted[2].trim();
    }
    if (!text) continue;
    if (kind === "👥") {
      groupIndex += 1;
      groups.push({
        id: `supp_group_list_${groupIndex}`,
        name,
        muted: false,
        memberCountLabel: "多人",
        activityLabel: "最近活躍",
        messages: [{ id: `supp_group_list_${groupIndex}_message_1`, text, timeLabel: "", direction: "incoming", authorLabel }],
      });
    } else {
      convIndex += 1;
      conversations.push({
        id: `supp_conv_list_${convIndex}`,
        name,
        muted: false,
        pinned,
        tagLabel: "補充會話",
        messages: [{ id: `supp_conv_list_${convIndex}_message_1`, text, timeLabel: "", direction: "incoming", authorLabel: undefined }],
      });
    }
  }
  return { supplementalConversations: conversations, supplementalGroups: groups };
}

function stripChatQuote(text: string): string {
  const trimmed = text.trim();
  return trimmed.replace(/^["“「『'‘]+/, "").replace(/["”」』'’]+$/, "").trim();
}

function parseChatDialogSection(
  lines: string[],
  isGroup: boolean,
  characterName: string | undefined,
  idPrefix: string,
  index: number,
): {
  id: string;
  name: string;
  muted: boolean;
  pinned: boolean;
  tagLabel: string;
  memberCountLabel: string;
  activityLabel: string;
  messages: Array<{ id: string; text: string; timeLabel: string; direction: "incoming" | "outgoing"; authorLabel?: string }>;
} | null {
  // 模型有時用對話體寫補充內容，不用 [名稱]/[消息N方向] 欄位：
  //   [私聊] 林曳 林曳: 長官，A-04區域的常規巡航數據已經全部歸檔。
  //   林曳: 另外，關於明天聯合演練的覆盤報告……
  //   夏以晝: 辛苦了。不用給他設下限，讓他自己發揮。
  // 群聊同格式，首行是 [群聊] 群名 發言人: 訊息。
  let name = "";
  const spoken: Array<{ speaker: string; text: string }> = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    let content = line;
    const tag = line.match(/^\[(私聊|單聊|群聊)\]\s*(.*)$/);
    if (tag) {
      const rest = tag[2].trim();
      if (!rest) continue;
      const colonAt = rest.search(/[：:]/);
      if (colonAt >= 0) {
        const head = rest.slice(0, colonAt).trim();
        const parts = head.split(/\s+/).filter(Boolean);
        if (!name && parts.length > 0) name = parts[0];
        const speaker = parts.length > 1 ? parts.slice(1).join(" ") : parts[0] ?? "";
        content = speaker ? `${speaker}：${rest.slice(colonAt + 1).trim()}` : rest.slice(colonAt + 1).trim();
      } else {
        if (!name) name = rest.split(/\s+/)[0] ?? "";
        continue;
      }
    }
    const colonAt = content.search(/[：:]/);
    if (colonAt > 0) {
      const speaker = content.slice(0, colonAt).trim();
      const text = content.slice(colonAt + 1).trim();
      if (speaker && speaker.length <= 12 && text) {
        spoken.push({ speaker, text });
        continue;
      }
    }
    if (spoken.length > 0) spoken[spoken.length - 1].text += "\n" + content;
  }
  if (spoken.length === 0) return null;
  if (!name) {
    const other = characterName ? spoken.find((item) => item.speaker !== characterName) : undefined;
    name = (other ?? spoken[0]).speaker;
  }
  // 私聊區塊只能有該聯絡人與手機主人兩人說話。模型有時會把第三個人的對話
  //（例如蔣飛的台詞）寫進別人的私聊裡，聊天對象後面就變成別人。第三人的話直接去掉。
  const allowedSpeakers = !isGroup && name
    ? new Set([name, ...(characterName ? [characterName] : [])])
    : null;
  const filteredSpoken = allowedSpeakers
    ? spoken.filter((item) => allowedSpeakers.has(item.speaker))
    : spoken;
  if (filteredSpoken.length === 0) return null;
  return {
    id: `${idPrefix}_${index}`,
    name,
    muted: false,
    pinned: false,
    tagLabel: isGroup ? "補充群聊" : "補充會話",
    memberCountLabel: "多人",
    activityLabel: "最近活躍",
    messages: filteredSpoken.map((item, messageIndex) => ({
      id: `${idPrefix}_${index}_message_${messageIndex + 1}`,
      text: item.text,
      timeLabel: "",
      direction: characterName && item.speaker === characterName ? "outgoing" as const : "incoming" as const,
      authorLabel: item.speaker,
    })),
  };
}

function parseChatDialogBlocks(source: string, characterName?: string): {
  supplementalConversations: Array<{
    id: string;
    name: string;
    muted: boolean;
    pinned: boolean;
    tagLabel: string;
    messages: Array<{ id: string; text: string; timeLabel: string; direction: "incoming" | "outgoing"; authorLabel?: string }>;
  }>;
  supplementalGroups: Array<{
    id: string;
    name: string;
    muted: boolean;
    memberCountLabel: string;
    activityLabel: string;
    messages: Array<{ id: string; text: string; timeLabel: string; direction: "incoming" | "outgoing"; authorLabel?: string }>;
  }>;
  supplementalMoments: Array<{
    id: string;
    authorLabel: string;
    authorAccent: string;
    timeLabel: string;
    body: string;
    mediaLabel: string;
    photoDescription?: string;
    likeCountLabel: string;
    commentCountLabel: string;
    comments: Array<{ id: string; authorLabel: string; timeLabel: string; text: string; replyToLabel?: string }>;
  }>;
  supplementalContacts: Array<{
    id: string;
    name: string;
    tagLabel: string;
    relationLabel: string;
    recentLabel: string;
    note: string;
  }>;
} {
  // 模型寫了 #補充會話/#補充群聊/#補充動態/#補充聯絡人 標題（有時不帶編號），
  // 但內容是對話體而不是 [名稱]/[消息N方向] 欄位格式：
  //   #補充動態
  //   [朋友圈] 蔣飛 大半夜被抓壯丁寫報告……
  //   [照片:不使用參考圖:一張電腦螢幕截圖……]
  //   ♡ 按讚：程思思，張鵬，周廷南
  //   💬 程思思："哈哈哈哈哈哈該！"
  //     ↳ 蔣飛回覆夏以晝："夏哥我錯了！！"
  //   #補充聯絡人
  //   林曳 (遠空艦隊副官)
  const headerRe = /^#\s*補充(會話|群聊|動態|聯絡人)\s*\d*\s*$/;
  const sections: Array<{ kind: string; lines: string[] }> = [];
  let currentKind: string | null = null;
  let currentLines: string[] = [];
  for (const line of source.split("\n")) {
    const header = line.trim().match(headerRe);
    if (header) {
      if (currentKind) sections.push({ kind: currentKind, lines: currentLines });
      currentKind = header[1];
      currentLines = [];
      continue;
    }
    if (currentKind) currentLines.push(line);
  }
  if (currentKind) sections.push({ kind: currentKind, lines: currentLines });

  const conversations: Array<{
    id: string;
    name: string;
    muted: boolean;
    pinned: boolean;
    tagLabel: string;
    messages: Array<{ id: string; text: string; timeLabel: string; direction: "incoming" | "outgoing"; authorLabel?: string }>;
  }> = [];
  const groups: Array<{
    id: string;
    name: string;
    muted: boolean;
    memberCountLabel: string;
    activityLabel: string;
    messages: Array<{ id: string; text: string; timeLabel: string; direction: "incoming" | "outgoing"; authorLabel?: string }>;
  }> = [];
  const moments: Array<{
    id: string;
    authorLabel: string;
    authorAccent: string;
    timeLabel: string;
    body: string;
    mediaLabel: string;
    photoDescription?: string;
    likeCountLabel: string;
    commentCountLabel: string;
    comments: Array<{ id: string; authorLabel: string; timeLabel: string; text: string; replyToLabel?: string }>;
  }> = [];
  const contacts: Array<{
    id: string;
    name: string;
    tagLabel: string;
    relationLabel: string;
    recentLabel: string;
    note: string;
  }> = [];

  for (const section of sections) {
    if (section.kind === "會話" || section.kind === "群聊") {
      const isGroup = section.kind === "群聊";
      const parsed = parseChatDialogSection(
        section.lines,
        isGroup,
        characterName,
        isGroup ? "supp_group_dialog" : "supp_conv_dialog",
        (isGroup ? groups.length : conversations.length) + 1,
      );
      if (!parsed) continue;
      if (isGroup) {
        groups.push({
          id: parsed.id,
          name: parsed.name,
          muted: parsed.muted,
          memberCountLabel: parsed.memberCountLabel,
          activityLabel: parsed.activityLabel,
          messages: parsed.messages,
        });
      } else {
        conversations.push({
          id: parsed.id,
          name: parsed.name,
          muted: parsed.muted,
          pinned: parsed.pinned,
          tagLabel: parsed.tagLabel,
          messages: parsed.messages,
        });
      }
    } else if (section.kind === "動態") {
      let current: {
        id: string;
        authorLabel: string;
        authorAccent: string;
        timeLabel: string;
        body: string;
        mediaLabel: string;
        photoDescription?: string;
        likeCountLabel: string;
        commentCountLabel: string;
        comments: Array<{ id: string; authorLabel: string; timeLabel: string; text: string; replyToLabel?: string }>;
      } | null = null;
      const flush = () => {
        if (current && (current.authorLabel || current.body)) {
          if (current.comments.length > 0) current.commentCountLabel = `${current.comments.length} 評論`;
          moments.push(current);
        }
        current = null;
      };
      for (const rawLine of section.lines) {
        const line = rawLine.trim();
        if (!line) continue;
        const post = line.match(/^\[朋友圈\]\s*(.*)$/);
        if (post) {
          flush();
          const rest = post[1].trim();
          let author = "";
          let body = "";
          const colonAt = rest.search(/[：:]/);
          // 08:30 的冒號是時間，不是「名字：內容」
          const inTime = /\d$/.test(rest.slice(0, colonAt)) && /^\d{2}/.test(rest.slice(colonAt + 1));
          if (colonAt > 0 && colonAt <= 12 && !inTime) {
            author = rest.slice(0, colonAt).trim();
            body = rest.slice(colonAt + 1).trim();
          } else {
            const spaceAt = rest.search(/\s/);
            if (spaceAt > 0) {
              author = rest.slice(0, spaceAt).trim();
              body = rest.slice(spaceAt + 1).trim();
            } else {
              author = rest;
            }
          }
          current = {
            id: `supp_moment_dialog_${moments.length + 1}`,
            authorLabel: author,
            authorAccent: "最近動態",
            timeLabel: "",
            body,
            mediaLabel: "動態",
            photoDescription: undefined,
            likeCountLabel: "0 贊",
            commentCountLabel: "0 評論",
            comments: [],
          };
          continue;
        }
        if (!current) continue;
        const media = line.match(/^\[(照片|圖片|媒體)\s*[:：]?\s*(.*)\]$/);
        if (media) {
          const desc = (media[2] || "").trim().replace(/^((不使用參考圖|不使用参考图)[：:]*)+/, "").trim();
          if (desc) {
            current.photoDescription = desc;
            current.mediaLabel = "照片";
          }
          continue;
        }
        const likes = line.match(/^[♡❤♥👍]?\s*[點按][贊讚][：:]\s*(.+)$/u);
        if (likes) {
          const names = likes[1].split(/[，、,]/).map((item) => item.trim()).filter(Boolean);
          if (names.length > 0) current.likeCountLabel = `${names.length} 贊`;
          continue;
        }
        const reply = line.match(/^[↳⤷]\s*(\S{1,12})回覆(\S{1,12})[：:]\s*(.+)$/u);
        if (reply) {
          current.comments.push({
            id: `${current.id}_comment_${current.comments.length + 1}`,
            authorLabel: reply[1],
            timeLabel: "",
            text: stripChatQuote(reply[3]),
            replyToLabel: reply[2],
          });
          continue;
        }
        const comment = line.match(/^[💬🗨]?\s*(\S{1,12})[：:]\s*(.+)$/u);
        if (comment) {
          current.comments.push({
            id: `${current.id}_comment_${current.comments.length + 1}`,
            authorLabel: comment[1],
            timeLabel: "",
            text: stripChatQuote(comment[2]),
          });
          continue;
        }
        current.body += "\n" + line;
      }
      flush();
    } else if (section.kind === "聯絡人") {
      for (const rawLine of section.lines) {
        const line = rawLine.trim();
        if (!line) continue;
        const withRelation = line.match(/^(.+?)\s*[（(](.+)[)）]\s*$/);
        if (withRelation && withRelation[1].trim() && withRelation[2].trim()) {
          contacts.push({
            id: `supp_contact_dialog_${contacts.length + 1}`,
            name: withRelation[1].trim(),
            tagLabel: "聯絡人",
            relationLabel: withRelation[2].trim(),
            recentLabel: "",
            note: "",
          });
          continue;
        }
        if (!line.includes("：") && !line.includes(":")) {
          contacts.push({
            id: `supp_contact_dialog_${contacts.length + 1}`,
            name: line,
            tagLabel: "聯絡人",
            relationLabel: "關係",
            recentLabel: "",
            note: "",
          });
        }
      }
    }
  }
  return { supplementalConversations: conversations, supplementalGroups: groups, supplementalMoments: moments, supplementalContacts: contacts };
}

function parseChatBlockPayload(text: string, characterName?: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const supplementalConversations = extractTopLevelTaggedBlocks(source, "補充會話").map((entry) => ({
    id: `supp_conv_${entry.order}`,
    name: entry.fields["名稱"] || "",
    muted: parseBlockBoolean(entry.fields["靜音"]),
    pinned: parseBlockBoolean(entry.fields["置頂"]),
    tagLabel: entry.fields["標籤"] || "補充會話",
    messages: parseChatSupplementalMessages(entry.fields, `supp_conv_${entry.order}`, false),
  }));
  const supplementalGroups = extractTopLevelTaggedBlocks(source, "補充群聊").map((entry) => ({
    id: `supp_group_${entry.order}`,
    name: entry.fields["名稱"] || "",
    muted: parseBlockBoolean(entry.fields["靜音"]),
    memberCountLabel: entry.fields["人數"] || "多人",
    activityLabel: entry.fields["活躍"] || "最近活躍",
    messages: parseChatSupplementalMessages(entry.fields, `supp_group_${entry.order}`, true),
  }));
  const supplementalMoments = extractTopLevelTaggedBlocks(source, "補充動態").map((entry) => ({
    id: `supp_moment_${entry.order}`,
    authorLabel: entry.fields["作者"] || "",
    authorAccent: entry.fields["標記"] || "最近動態",
    timeLabel: entry.fields["時間"] || "",
    body: entry.fields["正文"] || "",
    mediaLabel: entry.fields["媒體"] || "動態",
    photoDescription: entry.fields["媒體"] || undefined,
    likeCountLabel: entry.fields["點贊"] || "0 贊",
    commentCountLabel: entry.fields["評論數"] || "0 評論",
    comments: parseChatMomentComments(entry.fields, `supp_moment_${entry.order}`),
  }));
  const supplementalContacts = extractTopLevelTaggedBlocks(source, "補充聯絡人").map((entry) => ({
    id: `supp_contact_${entry.order}`,
    name: entry.fields["名稱"] || "",
    tagLabel: entry.fields["標籤"] || "聯絡人",
    relationLabel: entry.fields["關係"] || "關係",
    recentLabel: entry.fields["最近"] || "",
    note: entry.fields["備註"] || "",
  }));

  // 標題有編號、底下卻寫成對話體時，欄位全是空的：一樣退回對話體去讀
  const readable = [...supplementalConversations, ...supplementalGroups].some((item) => item.name && item.messages.some((message) => message.text))
    || supplementalMoments.some((item) => item.body || item.photoDescription)
    || supplementalContacts.some((item) => item.name);
  if (!readable) {
    const freeform = parseChatListFreeform(source);
    if (freeform.supplementalConversations.length + freeform.supplementalGroups.length > 0) {
      return {
        parsed: {
          supplementalConversations: freeform.supplementalConversations,
          supplementalGroups: freeform.supplementalGroups,
          supplementalMoments: [],
          supplementalContacts: [],
        },
        sanitizedCandidate: source,
        parseMode: "sanitized",
      };
    }
    const dialog = parseChatDialogBlocks(source, characterName);
    if (
      dialog.supplementalConversations.length +
        dialog.supplementalGroups.length +
        dialog.supplementalMoments.length +
        dialog.supplementalContacts.length >
      0
    ) {
      return {
        parsed: {
          supplementalConversations: dialog.supplementalConversations,
          supplementalGroups: dialog.supplementalGroups,
          supplementalMoments: dialog.supplementalMoments,
          supplementalContacts: dialog.supplementalContacts,
        },
        sanitizedCandidate: source,
        parseMode: "sanitized",
      };
    }
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到聊天補充塊" };
  }

  return {
    parsed: { supplementalConversations, supplementalGroups, supplementalMoments, supplementalContacts },
    sanitizedCandidate: source,
    parseMode: "sanitized",
  };
}

function normalizeChatPayload(payload: unknown): Partial<CheckPhoneChatPayload> | null {
  // 模型有時把 [私聊]/[群聊] 這類標籤寫進 [名稱] 欄位（例如「[私聊] 林曳」），
  // 名字帶著標籤顯示、頭像也會變成「[」。名稱層統一去掉開頭的標籤。
  const stripChatNameTag = (value: string): string => {
    let result = value.trim();
    for (;;) {
      const stripped = result.replace(/^[【\[]\s*(私聊|單聊|群聊|群|朋友圈)\s*[】\]]\s*/, "").trim();
      if (stripped === result) return result;
      result = stripped;
    }
  };
  // 動態照片描述有時帶著「不使用參考圖：」這種生成提示雜訊，會原樣顯示在圖片下方。
  const stripPhotoDescriptionNoise = (value: string): string =>
    value
      .trim()
      .replace(/^((不使用參考圖|不使用参考图)[：:]*)+/, "")
      .trim();
  // 補充訊息／動態／評論常常沒有時間（對話體、自由格式的模型輸出根本不帶時間），
  // 顯示層拿到空字串就什麼都不顯示。沒有時間的，一律補同步當下的時間，
  // 讓對話框下面、動態上方的時間正常出現；模型有給時間的不動。
  const fallbackTimeLabel = formatChatUiTime(new Date().toISOString());
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const conversationSource = Array.isArray(record.supplementalConversations)
    ? record.supplementalConversations
    : Array.isArray(record.conversations)
      ? record.conversations
      : Array.isArray(record.threads)
        ? record.threads
        : [];
  const groupSource = Array.isArray(record.supplementalGroups)
    ? record.supplementalGroups
    : Array.isArray(record.groups)
      ? record.groups
      : Array.isArray(record.groupThreads)
        ? record.groupThreads
        : [];
  const momentSource = Array.isArray(record.supplementalMoments)
    ? record.supplementalMoments
    : Array.isArray(record.momentsFeed)
      ? record.momentsFeed
      : Array.isArray(record.moments)
        ? record.moments
        : [];
  const contactSource = Array.isArray(record.supplementalContacts)
    ? record.supplementalContacts
    : Array.isArray(record.contacts)
      ? record.contacts
      : [];

  // 模型有時在句尾加 [名字] 標籤（例如「看到了，辛苦。[蔣飛]」），那是對話放錯對象的痕跡。
  // 只去掉括號裡剛好是這批資料裡出現過的名字，[圖片] 這類非名字標籤不動。
  const knownNames = new Set<string>();
  for (const src of [conversationSource, groupSource, contactSource]) {
    for (const item of src) {
      if (item && typeof item === "object") {
        const n = (item as Record<string, unknown>).name;
        if (typeof n === "string" && n.trim()) knownNames.add(stripChatNameTag(n));
      }
    }
  }
  for (const item of momentSource) {
    if (item && typeof item === "object") {
      const a = (item as Record<string, unknown>).authorLabel;
      if (typeof a === "string" && a.trim()) knownNames.add(stripChatNameTag(a));
    }
  }
  const stripTrailingNameTag = (value: string): string => {
    const m = value.match(/\[([^\[\]：:，。！？、\s]{1,12})\]\s*$/);
    if (!m) return value;
    if (!knownNames.has(m[1])) return value;
    return value.slice(0, m.index).trim();
  };

  const normalizeBubble = (item: unknown, allowAuthor = false, fallbackId = "") => {
    if (!item || typeof item !== "object") return null;
    const bubble = item as Record<string, unknown>;
    const id = typeof bubble.id === "string" && bubble.id.trim() ? bubble.id.trim() : fallbackId;
    const rawText = typeof bubble.text === "string" ? bubble.text.trim() : "";
    // 模型有時把時間寫在句首（例如「(01:20) 長官，…」），那是訊息的時間，
    // 不是正文。抽出來當時間標籤，否則正文裡會多一個時間、下面又補一個同步時間，兩邊打架。
    const timePrefix = rawText.match(/^[(（\[]\s*((?:[01]?\d|2[0-3]):[0-5]\d)\s*[)）\]]\s*/);
    const text = stripTrailingNameTag(
      timePrefix ? rawText.slice(timePrefix[0].length).trim() : rawText,
    );
    const timeLabel = timePrefix
      ? timePrefix[1]
      : typeof bubble.timeLabel === "string" && bubble.timeLabel.trim()
        ? bubble.timeLabel.trim()
        : fallbackTimeLabel;
    const direction = bubble.direction === "outgoing" ? "outgoing" : "incoming";
    const authorLabel = allowAuthor && typeof bubble.authorLabel === "string" && bubble.authorLabel.trim() ? bubble.authorLabel.trim() : undefined;
    if (!text) return null;
    return { id, text, timeLabel: timeLabel || fallbackTimeLabel, direction, authorLabel };
  };

  const dedupeById = <T extends { id: string }>(items: T[]): T[] => {
    const seen = new Set<string>();
    return items.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  };

  const conversations = conversationSource
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const thread = item as Record<string, unknown>;
      const id = typeof thread.id === "string" && thread.id.trim() ? thread.id.trim() : `conv_${index + 1}`;
      const name = typeof thread.name === "string" ? stripChatNameTag(thread.name) : "";
      const tagLabel = typeof thread.tagLabel === "string" && thread.tagLabel.trim() ? thread.tagLabel.trim() : "會話";
      const muted = thread.muted === true;
      const pinned = thread.pinned === true;
      const messages = (Array.isArray(thread.messages) ? thread.messages : [])
        .map((entry, messageIndex) => normalizeBubble(entry, false, `conv_${index + 1}_msg_${messageIndex + 1}`))
        .filter(Boolean) as CheckPhoneChatPayload["conversations"][number]["messages"];
      const slicedMessages = messages.slice(-10);
      const lastMessage = slicedMessages[slicedMessages.length - 1];
      if (!name || !lastMessage) return null;
      return {
        id,
        name,
        preview: lastMessage ? lastMessage.text : "",
        timeLabel: lastMessage ? lastMessage.timeLabel : "",
        muted,
        pinned,
        tagLabel,
        messages: slicedMessages,
      };
    })
    .filter(Boolean) as CheckPhoneChatPayload["conversations"];

  const groups = groupSource
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const group = item as Record<string, unknown>;
      const id = typeof group.id === "string" && group.id.trim() ? group.id.trim() : `group_${index + 1}`;
      const name = typeof group.name === "string" ? stripChatNameTag(group.name) : "";
      const memberCountLabel =
        typeof group.memberCountLabel === "string" && group.memberCountLabel.trim() ? group.memberCountLabel.trim() : "多人";
      const activityLabel =
        typeof group.activityLabel === "string" && group.activityLabel.trim() ? group.activityLabel.trim() : "最近活躍";
      const muted = group.muted === true;
      const messages = (Array.isArray(group.messages) ? group.messages : [])
        .map((entry, messageIndex) => normalizeBubble(entry, true, `group_${index + 1}_msg_${messageIndex + 1}`))
        .filter(Boolean) as CheckPhoneChatPayload["groups"][number]["messages"];
      const slicedMessages = messages.slice(-10);
      const lastMessage = slicedMessages[slicedMessages.length - 1];
      if (!name || !lastMessage) return null;
      return {
        id,
        name,
        preview: lastMessage ? lastMessage.text : "",
        timeLabel: lastMessage ? lastMessage.timeLabel : "",
        muted,
        memberCountLabel,
        activityLabel,
        messages: slicedMessages,
      };
    })
    .filter(Boolean) as CheckPhoneChatPayload["groups"];

  const momentsFeed = momentSource
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const post = item as Record<string, unknown>;
      const id = typeof post.id === "string" && post.id.trim() ? post.id.trim() : `moment_${index + 1}`;
      const authorLabel = typeof post.authorLabel === "string" ? stripChatNameTag(post.authorLabel) : "";
      const authorAccent = typeof post.authorAccent === "string" && post.authorAccent.trim() ? post.authorAccent.trim() : "最近動態";
      const timeLabel = typeof post.timeLabel === "string" && post.timeLabel.trim() ? post.timeLabel.trim() : fallbackTimeLabel;
      const body = typeof post.body === "string" ? post.body.trim() : "";
      const mediaLabel = typeof post.mediaLabel === "string" && post.mediaLabel.trim() ? post.mediaLabel.trim() : "動態";
      const photoUrl = typeof post.photoUrl === "string" && post.photoUrl.trim() ? post.photoUrl.trim() : undefined;
      const photoDescription =
        typeof post.photoDescription === "string" && post.photoDescription.trim()
          ? stripPhotoDescriptionNoise(post.photoDescription)
          : undefined;
      const likeCountLabel = typeof post.likeCountLabel === "string" && post.likeCountLabel.trim() ? post.likeCountLabel.trim() : "0 贊";
      const commentCountLabel = typeof post.commentCountLabel === "string" && post.commentCountLabel.trim() ? post.commentCountLabel.trim() : "0 評論";
      const comments = (Array.isArray(post.comments) ? post.comments : [])
        .map((entry, commentIndex) => {
          if (!entry || typeof entry !== "object") return null;
          const comment = entry as Record<string, unknown>;
          const commentId = typeof comment.id === "string" && comment.id.trim() ? comment.id.trim() : `moment_${index + 1}_comment_${commentIndex + 1}`;
          const commentAuthor = typeof comment.authorLabel === "string" ? comment.authorLabel.trim() : "";
          const commentTime = typeof comment.timeLabel === "string" && comment.timeLabel.trim() ? comment.timeLabel.trim() : fallbackTimeLabel;
          const text = typeof comment.text === "string" ? comment.text.trim() : "";
          const replyToLabel =
            typeof comment.replyToLabel === "string" && comment.replyToLabel.trim() ? comment.replyToLabel.trim() : undefined;
          if (!text && !commentAuthor) return null;
          return { id: commentId, authorLabel: commentAuthor, timeLabel: commentTime, text, replyToLabel };
        })
        .filter(Boolean) as CheckPhoneChatPayload["momentsFeed"][number]["comments"];
      if (!body && !photoUrl && !photoDescription) return null;
      return {
        id,
        authorLabel,
        authorAccent,
        timeLabel,
        body,
        mediaLabel,
        photoUrl,
        photoDescription,
        likeCountLabel,
        commentCountLabel,
        comments: comments.slice(0, 8),
      };
    })
    .filter(Boolean) as CheckPhoneChatPayload["momentsFeed"];

  const contacts = contactSource
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const contact = item as Record<string, unknown>;
      const id = typeof contact.id === "string" && contact.id.trim() ? contact.id.trim() : `contact_${index + 1}`;
      const name = typeof contact.name === "string" ? stripChatNameTag(contact.name) : "";
      const tagLabel = typeof contact.tagLabel === "string" && contact.tagLabel.trim() ? contact.tagLabel.trim() : "聯絡人";
      const relationLabel =
        typeof contact.relationLabel === "string" && contact.relationLabel.trim() ? contact.relationLabel.trim() : "關係";
      const recentLabel = typeof contact.recentLabel === "string" && contact.recentLabel.trim() ? contact.recentLabel.trim() : "";
      const note = typeof contact.note === "string" ? contact.note.trim() : "";
      if (!name) return null;
      return { id, name, tagLabel, relationLabel, recentLabel, note };
    })
    .filter(Boolean) as CheckPhoneChatPayload["contacts"];

  // 只有標題、標籤，一筆能用的都沒有：當作沒讀到，不拿空的蓋掉上次的
  if (conversations.length + groups.length + momentsFeed.length + contacts.length === 0) return null;
  return {
    conversations: dedupeById(conversations).slice(0, 7),
    groups: dedupeById(groups).slice(0, 5),
    momentsFeed: dedupeById(momentsFeed).slice(0, 6),
    contacts: dedupeById(contacts).slice(0, 8),
  };
}


export async function generateCheckPhoneChat(
  characterId: string,
  previousPayload?: CheckPhoneChatPayload | null,
  previousUpdatedAt?: string,
): Promise<{ payload: CheckPhoneChatPayload | null; summary: string; error?: string; debugRawOutput?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "chat", preset, worldBooks, regexes, {
      snapshotSummary: () => buildChatSnapshotSummary(characterId, previousPayload),
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_chat" },
    );

    // 等回覆時可能有收回、隱藏：真實的部分現在才讀
    const realPayload = buildRealCheckPhoneChatPayload(characterId);
    // 失敗時不覆蓋上次快照：已有快照就回傳 null 讓頁面保留舊內容；從沒產生過才先顯示真實資料。
    const failurePayload = previousPayload ? null : realPayload;
    if (!rawOutput?.trim()) {
      return {
        payload: failurePayload,
        summary: failurePayload ? formatSnapshotSummary(failurePayload) : "",
        error: previousPayload ? "模型沒有回應，已保留上次內容" : "模型沒有回應，先顯示真實資料",
        debugRawOutput: rawOutput ?? "",
      };
    }
    const { parsed } = parseChatBlockPayload(rawOutput, loadCharacters().find((item) => item.id === characterId)?.name);
    const normalized = normalizeChatPayload(parsed);
    if (!normalized) {
      return {
        payload: failurePayload,
        summary: failurePayload ? formatSnapshotSummary(failurePayload) : "",
        error: previousPayload ? "無法解析補充聊天內容，已保留上次內容" : "無法解析補充聊天內容，先顯示真實資料",
        debugRawOutput: rawOutput,
      };
    }
    const merged = mergeChatPayload(realPayload, normalized, characterId);
    if (!hasChatSupplement(merged)) {
      return {
        payload: failurePayload,
        summary: failurePayload ? formatSnapshotSummary(failurePayload) : "",
        error: previousPayload ? "這次沒有可用的補充聊天內容，已保留上次內容" : "這次沒有可用的補充聊天內容，先顯示真實資料",
        debugRawOutput: rawOutput,
      };
    }
    return {
      payload: merged,
      summary: formatSnapshotSummary(merged),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    if (previousPayload) return { payload: null, summary: "", error: message, debugRawOutput: "" };
    const realPayload = buildRealCheckPhoneChatPayload(characterId);
    return { payload: realPayload, summary: formatSnapshotSummary(realPayload), error: message, debugRawOutput: "" };
  }
}

function normalizeAssetsPayload(payload: unknown): CheckPhoneAssetsPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const headlineRaw = record.headline && typeof record.headline === "object" ? record.headline as Record<string, unknown> : null;
  const totalLabel =
    headlineRaw && typeof headlineRaw.totalLabel === "string" && headlineRaw.totalLabel.trim()
      ? headlineRaw.totalLabel.trim()
      : "總資產";
  const periodLabel =
    headlineRaw && typeof headlineRaw.periodLabel === "string" && headlineRaw.periodLabel.trim()
      ? headlineRaw.periodLabel.trim()
      : "帳戶與近期流水";

  const dedupeById = <T extends { id: string }>(items: T[]): T[] => {
    const seen = new Set<string>();
    return items.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  };

  const accountsRaw = Array.isArray(record.accounts) ? record.accounts : [];
  const activitiesRaw = Array.isArray(record.activities) ? record.activities : [];

  const accounts = dedupeById(accountsRaw
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const account = item as Record<string, unknown>;
      const id = typeof account.id === "string" && account.id.trim() ? account.id.trim() : `account_${index + 1}`;
      const title = typeof account.title === "string" ? account.title.trim() : "";
      const kind = account.kind;
      const normalizedKind =
        kind === "cash" || kind === "savings" || kind === "investment" || kind === "credit"
          ? kind
          : "cash";
      const bankLabel = typeof account.bankLabel === "string" ? account.bankLabel.trim() : "";
      const maskedNumber = typeof account.maskedNumber === "string" ? account.maskedNumber.trim() : "";
      const cardStyle = account.cardStyle;
      const normalizedCardStyle =
        cardStyle === "obsidian" || cardStyle === "graphite" || cardStyle === "silver"
          ? cardStyle
          : deriveAssetCardStyle(normalizedKind);
      const balance = typeof account.balance === "string" ? account.balance.trim() : "";
      const note = typeof account.note === "string" ? account.note.trim() : "";
      const accentLabelRaw = typeof account.accentLabel === "string" ? account.accentLabel.trim() : "";
      const accentLabel =
        accentLabelRaw === "常用" ||
        accentLabelRaw === "備用" ||
        accentLabelRaw === "儲備" ||
        accentLabelRaw === "增值" ||
        accentLabelRaw === "信用"
          ? accentLabelRaw
          : "備用";
      if (!title) return null;
      return { id, title, kind: normalizedKind, bankLabel, maskedNumber, cardStyle: normalizedCardStyle, balance, note, accentLabel };
    })
    .filter(Boolean) as CheckPhoneAssetsPayload["accounts"]);

  const uniqueAccountIds = new Set<string>(accounts.map((account) => account.id));
  const firstAccountId = accounts[0]?.id ?? "";

  const activities = dedupeById(activitiesRaw
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const activity = item as Record<string, unknown>;
      const id = typeof activity.id === "string" && activity.id.trim() ? activity.id.trim() : `activity_${index + 1}`;
      const title = typeof activity.title === "string" ? activity.title.trim() : "";
      const amount = typeof activity.amount === "string" ? activity.amount.trim() : "";
      const category = typeof activity.category === "string" ? activity.category.trim() : "";
      const createdAtRaw = typeof activity.createdAt === "string" ? activity.createdAt.trim() : "";
      const createdAt = createdAtRaw && !Number.isNaN(new Date(createdAtRaw).getTime())
        ? createdAtRaw
        : new Date().toISOString();
      const accountIdRaw = typeof activity.accountId === "string" ? activity.accountId.trim() : "";
      const accountId = accountIdRaw && uniqueAccountIds.has(accountIdRaw) ? accountIdRaw : firstAccountId;
      const detail = typeof activity.detail === "string" ? activity.detail.trim() : "";
      if (!title) return null;
      return { id, title, amount, category, createdAt, accountId, detail };
    })
    .filter(Boolean) as CheckPhoneAssetsPayload["activities"]);

  // 只有標題行、沒有內容的不算成功，原本的才留得住（購物、音樂、小紅書、微博、閱讀同樣）
  if (accounts.length + activities.length === 0) return null;
  const shownActivities = activities
    .slice()
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 24);

  return {
    headerTitle: "資產",
    headerSubtitle: "帳戶與近期變動",
    headline: { totalLabel, periodLabel },
    accounts: keepLinked(accounts, 6, shownActivities.map((item) => item.accountId)),
    activities: shownActivities,
  };
}


function parseAssetAccountKind(value: string | undefined): CheckPhoneAssetsPayload["accounts"][number]["kind"] | "" {
  const normalized = value?.trim();
  if (normalized === "流動" || normalized === "現金" || normalized === "日常" || normalized === "cash") return "cash";
  if (normalized === "儲蓄" || normalized === "儲備" || normalized === "savings") return "savings";
  if (normalized === "投資" || normalized === "增值" || normalized === "investment") return "investment";
  if (normalized === "信用" || normalized === "credit") return "credit";
  return "";
}

function deriveAssetCardStyle(
  kind: CheckPhoneAssetsPayload["accounts"][number]["kind"],
): CheckPhoneAssetsPayload["accounts"][number]["cardStyle"] {
  if (kind === "cash") return "obsidian";
  if (kind === "credit") return "graphite";
  return "silver";
}

function normalizeAssetAccentLabel(value: string | undefined): CheckPhoneAssetsPayload["accounts"][number]["accentLabel"] {
  const normalized = value?.trim();
  if (normalized === "常用" || normalized === "備用" || normalized === "儲備" || normalized === "增值" || normalized === "信用") {
    return normalized;
  }
  return "備用";
}

function parseAssetsBlockPayload(text: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const accountMatches = [...source.matchAll(/^#\s*賬戶(\d+)\s*$/gm)];
  const activityMatches = [...source.matchAll(/^#\s*流水(\d+)\s*$/gm)];
  if (accountMatches.length === 0 && activityMatches.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到 #賬戶N 或 #流水N 分類" };
  }

  const blockEnd = (currentIndex: number, allMatches: RegExpMatchArray[]) => {
    const next = allMatches.find((match) => (match.index ?? 0) > currentIndex);
    return next?.index ?? source.length;
  };
  const allMatches = [...accountMatches, ...activityMatches].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

  const accountNameToId = new Map<string, string>();
  const accounts = accountMatches.map((current, index) => {
    const start = (current.index ?? 0) + current[0].length;
    const fields = parseTakeoutTaggedFields(source.slice(start, blockEnd(current.index ?? 0, allMatches)).trim());
    const order = String(index + 1);
    const kind = parseAssetAccountKind(fields["型別"]) || "cash";
    const title = fields["名稱"] || "";
    const id = `asset_account_${order}`;
    if (title) accountNameToId.set(title, id);
    return {
      id,
      title,
      kind,
      bankLabel: fields["機構"] || "",
      maskedNumber: fields["尾號"] ? `•••• ${halfWidthDigits(fields["尾號"]).replace(/\D/g, "").slice(-4)}` : "",
      cardStyle: deriveAssetCardStyle(kind),
      balance: fields["餘額"] || "",
      note: fields["備註"] || "",
      accentLabel: normalizeAssetAccentLabel(fields["標記"]),
    };
  });

  const firstAccountId = accounts[0]?.id ?? "";
  const activities = activityMatches.map((current, index) => {
    const start = (current.index ?? 0) + current[0].length;
    const fields = parseTakeoutTaggedFields(source.slice(start, blockEnd(current.index ?? 0, allMatches)).trim());
    const order = String(index + 1);
    const accountName = fields["賬戶"] || "";
    return {
      id: `asset_activity_${order}`,
      title: fields["標題"] || "",
      amount: fields["金額"] || "",
      category: fields["分類"] || "",
      createdAt: fields["時間"] || "",
      accountId: accountNameToId.get(accountName) || firstAccountId,
      detail: fields["詳情"] || "",
    };
  });

  return {
    parsed: {
      headline: { totalLabel: "總資產", periodLabel: "帳戶與近期流水" },
      accounts,
      activities,
    },
    sanitizedCandidate: source,
    parseMode: "sanitized",
  };
}

export async function generateCheckPhoneAssets(
  characterId: string,
  previousPayload?: CheckPhoneAssetsPayload | null,
  previousUpdatedAt?: string,
): Promise<{ payload: CheckPhoneAssetsPayload | null; summary: string; error?: string; debugRawOutput?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "assets", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_assets" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "" };
    const { parsed } = parseAssetsBlockPayload(rawOutput);
    const payload = normalizeAssetsPayload(parsed);
    if (!payload) return { payload: null, summary: "", error: "無法解析資產內容", debugRawOutput: rawOutput };
    return {
      payload,
      summary: formatSnapshotSummary(payload),
      debugRawOutput: rawOutput,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "" };
  }
}

function normalizePhonePayload(payload: unknown): CheckPhonePhonePayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));

  const dedupeById = <T extends { id: string }>(items: T[]): T[] => {
    const seen = new Set<string>();
    return items.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  };

  const contacts = dedupeById((Array.isArray(record.contacts) ? record.contacts : [])
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const contact = item as Record<string, unknown>;
      const id = typeof contact.id === "string" && contact.id.trim() ? contact.id.trim() : `contact_${index + 1}`;
      const name = typeof contact.name === "string" ? contact.name.trim() : "";
      const tagLabel = typeof contact.tagLabel === "string" ? contact.tagLabel.trim() : "";
      const note = typeof contact.note === "string" ? contact.note.trim() : "";
      const accentLabel = typeof contact.accentLabel === "string" && contact.accentLabel.trim() ? contact.accentLabel.trim() : tagLabel;
      if (!name) return null;
      return { id, name, tagLabel, note, accentLabel };
    })
    .filter(Boolean) as CheckPhonePhonePayload["contacts"]);

  const recents = dedupeById((Array.isArray(record.recents) ? record.recents : Array.isArray(record.calls) ? record.calls : [])
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const call = item as Record<string, unknown>;
      const id = typeof call.id === "string" && call.id.trim() ? call.id.trim() : `call_${index + 1}`;
      const name = typeof call.name === "string" ? call.name.trim() : "";
      const createdAtRaw = typeof call.createdAt === "string" ? call.createdAt.trim() : "";
      const createdAt = createdAtRaw && isIsoTimestamp(createdAtRaw) ? createdAtRaw : new Date().toISOString();
      const durationLabel = typeof call.durationLabel === "string" ? call.durationLabel.trim() : "";
      const direction = call.direction;
      const normalizedDirection =
        direction === "incoming" || direction === "outgoing" || direction === "missed"
          ? direction
          : "incoming";
      const summary = typeof call.summary === "string" ? call.summary.trim() : "";
      const innerThought = typeof call.innerThought === "string" ? call.innerThought.trim() : "";
      if (!name) return null;
      return { id, name, createdAt, durationLabel, direction: normalizedDirection, summary, innerThought };
    })
    .filter(Boolean) as CheckPhonePhonePayload["recents"]);

  const voicemails = dedupeById((Array.isArray(record.voicemails) ? record.voicemails : Array.isArray(record.voiceMails) ? record.voiceMails : [])
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const vm = item as Record<string, unknown>;
      const id = typeof vm.id === "string" && vm.id.trim() ? vm.id.trim() : `vm_${index + 1}`;
      const name = typeof vm.name === "string" ? vm.name.trim() : "";
      const createdAtRaw = typeof vm.createdAt === "string" ? vm.createdAt.trim() : "";
      const createdAt = createdAtRaw && isIsoTimestamp(createdAtRaw) ? createdAtRaw : new Date().toISOString();
      const durationLabel = typeof vm.durationLabel === "string" ? vm.durationLabel.trim() : "";
      const transcript = typeof vm.transcript === "string" ? vm.transcript.trim() : "";
      if (!name) return null;
      return { id, name, createdAt, durationLabel, transcript };
    })
    .filter(Boolean) as CheckPhonePhonePayload["voicemails"]);

  if (recents.length < 1 && contacts.length < 1 && voicemails.length < 1) return null;

  return {
    headerTitle: typeof record.headerTitle === "string" && record.headerTitle.trim() ? record.headerTitle.trim() : "電話",
    headerSubtitle:
      typeof record.headerSubtitle === "string" && record.headerSubtitle.trim()
        ? record.headerSubtitle.trim()
        : "最近聯絡與未接來電",
    recents: recents
      .slice()
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 12),
    contacts: contacts.slice(0, 10),
    voicemails: voicemails
      .slice()
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 6),
  };
}


export type PhoneBlockParseResult = {
  parsed: unknown | null;
  sanitizedCandidate: string;
  parseMode: "sanitized" | "failed";
  parseError?: string;
};

function parsePhoneDirection(value: string): CheckPhonePhonePayload["recents"][number]["direction"] | "" {
  const trimmed = value.trim();
  if (trimmed === "來電" || trimmed.toLowerCase() === "incoming") return "incoming";
  if (trimmed === "去電" || trimmed.toLowerCase() === "outgoing") return "outgoing";
  if (trimmed === "未接" || trimmed === "未接來電" || trimmed.toLowerCase() === "missed") return "missed";
  return "";
}

function parsePhoneSectionBlocks(
  source: string,
  sectionMatches: RegExpMatchArray[],
  sectionName: "最近通話" | "聯絡人" | "語音信箱",
) {
  const sectionIndex = sectionMatches.findIndex((match) => {
    const name = (match[1] || "").trim();
    return name === sectionName || (sectionName === "聯絡人" && name === "常用聯絡人");
  });
  if (sectionIndex < 0) return [];
  const current = sectionMatches[sectionIndex];
  const start = (current.index ?? 0) + current[0].length;
  const end = sectionMatches[sectionIndex + 1]?.index ?? source.length;
  const body = source.slice(start, end).trim();
  const label = sectionName === "最近通話" ? "通話" : sectionName === "聯絡人" ? "聯絡人" : "留言";
  const matches = [...body.matchAll(new RegExp(`^##\\s*${label}(\\d+)\\s*$`, "gm"))];
  return matches.map((currentMatch, index) => {
    const next = matches[index + 1];
    const blockStart = (currentMatch.index ?? 0) + currentMatch[0].length;
    const blockEnd = next?.index ?? body.length;
    return {
      number: Number(currentMatch[1] || index + 1),
      fields: parseTakeoutTaggedFields(body.slice(blockStart, blockEnd).trim()),
    };
  });
}

function parsePhoneBlockPayload(text: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const sectionMatches = [...source.matchAll(/^#\s*(最近通話|聯絡人|常用聯絡人|語音信箱)\s*$/gm)];
  if (sectionMatches.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到 #最近通話 / #聯絡人 / #語音信箱 分類" };
  }

  const recents = parsePhoneSectionBlocks(source, sectionMatches, "最近通話").map((entry) => ({
    id: `call_${entry.number}`,
    name: entry.fields["姓名"] || "",
    createdAt: entry.fields["時間"] || "",
    durationLabel: entry.fields["時長"] || "",
    direction: parsePhoneDirection(entry.fields["方向"] || ""),
    summary: entry.fields["內容"] || "",
    innerThought: entry.fields["內心"] || "",
  }));

  const contacts = parsePhoneSectionBlocks(source, sectionMatches, "聯絡人").map((entry) => ({
    id: `contact_${entry.number}`,
    name: entry.fields["姓名"] || "",
    tagLabel: entry.fields["標籤"] || "",
    note: entry.fields["備註"] || "",
    accentLabel: entry.fields["標記"] || "",
  }));

  const voicemails = parsePhoneSectionBlocks(source, sectionMatches, "語音信箱").map((entry) => ({
    id: `vm_${entry.number}`,
    name: entry.fields["姓名"] || "",
    createdAt: entry.fields["時間"] || "",
    durationLabel: entry.fields["時長"] || "",
    transcript: entry.fields["轉寫"] || "",
  }));

  const parsed = {
    headerTitle: "電話",
    headerSubtitle: "最近聯絡與未接來電",
    recents,
    contacts,
    voicemails,
  };

  return { parsed, sanitizedCandidate: source, parseMode: "sanitized" };
}

function parseMessagesBoolean(value: string | undefined): boolean {
  if (!value) return false;
  return value.toLowerCase().trim() === "true";
}

function parseMessagesDirection(value: string | undefined): "incoming" | "outgoing" | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (["incoming", "來電", "對方", "對面", "傳送人", "傳送者"].includes(normalized)) return "incoming";
  if (["outgoing", "outcoming", "去電", "自己", "本人", "我"].includes(normalized)) return "outgoing";
  return null;
}

function parseMessagesBlockPayload(text: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };
  const body = source.replace(/^#\s*(?:執行緒|對話串|線程|线程)\s*$/m, "").trim();
  const threadMatches = [...body.matchAll(/^##\s*(?:執行緒|對話串|線程|线程)(\d+)\s*$/gm)];
  if (threadMatches.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "找不到 ##對話串 段落" };
  }
  const threads = threadMatches.map((currentMatch, index) => {
    const next = threadMatches[index + 1];
    const start = (currentMatch.index ?? 0) + currentMatch[0].length;
    const end = next?.index ?? body.length;
    const fields = parseTakeoutTaggedFields(body.slice(start, end).trim());
    const messageEntries: Record<number, Record<string, string>> = {};
    for (const key of Object.keys(fields)) {
      const match = key.match(/^訊息(\d+)(.+)$/);
      if (!match) continue;
      const idx = Number(match[1]);
      const fieldName = match[2];
      if (!messageEntries[idx]) messageEntries[idx] = {};
      messageEntries[idx][fieldName] = fields[key];
    }
    const messages = Object.entries(messageEntries)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([idx, entry]) => {
        const text = entry["正文"] || entry["text"] || "";
        const timeLabel = entry["時間"] || "";
        const direction = parseMessagesDirection(entry["傳送方"] || entry["方向"] || entry["direction"]) ?? "incoming";
        return {
          id: `${currentMatch[1] || index + 1}-msg${idx}`,
          text,
          timeLabel,
          direction,
        };
      })
      .filter((item) => item.text);
    return {
      id: fields["執行緒ID"] || `thread${currentMatch[1] || index + 1}`,
      sender: fields["傳送人"] || fields["發送人"] || "",
      preview: messages[messages.length - 1]?.text || "",
      timeLabel: fields["時間"] || "",
      kind: typeof fields["型別"] === "string" && fields["型別"].trim() ? fields["型別"].trim() : "service",
      unread: parseMessagesBoolean(fields["未讀"]),
      muted: parseMessagesBoolean(fields["靜音"]),
      messages,
    };
  }).filter((thread) => thread.sender && thread.messages.length > 0);
  const parsed = {
    headerTitle: "資訊",
    headerSubtitle: "通知與簡訊",
    featuredThreadId: threads[0]?.id ?? "",
    threads,
  };
  return { parsed, sanitizedCandidate: source, parseMode: "sanitized" };
}

export async function generateCheckPhonePhone(
  characterId: string,
  previousPayload?: CheckPhonePhonePayload | null,
  previousUpdatedAt?: string,
) : Promise<{ payload: CheckPhonePhonePayload | null; summary: string; error?: string; debugRawOutput?: string; debugSanitizedOutput?: string; debugParseMode?: "raw" | "sanitized" | "failed"; debugParseError?: string; debugNormalizeError?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "phone", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_phone" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, sanitizedCandidate, parseMode, parseError } = parsePhoneBlockPayload(rawOutput);
    const normalized = normalizePhonePayload(parsed);
    if (!normalized) {
      return {
        payload: null,
        summary: "",
        error: "無法解析電話內容",
        debugRawOutput: rawOutput,
        debugSanitizedOutput: sanitizedCandidate,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
        debugNormalizeError: parsed ? diagnosePhoneNormalizeFailure(parsed) : undefined,
      };
    }
    return {
      payload: normalized,
      summary: formatSnapshotSummary(normalized),
      debugSanitizedOutput: parseMode === "sanitized" ? sanitizedCandidate : undefined,
      debugParseMode: parseMode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

function diagnosePhoneNormalizeFailure(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "頂層不是物件";
  const record = payload as Record<string, unknown>;
  const contacts = Array.isArray(record.contacts) ? record.contacts : [];
  const recents = Array.isArray(record.recents) ? record.recents : Array.isArray(record.calls) ? record.calls : [];
  const voicemails = Array.isArray(record.voicemails) ? record.voicemails : Array.isArray(record.voiceMails) ? record.voiceMails : [];

  if (contacts.length + recents.length + voicemails.length < 1) return "沒有解析到任何電話內容";

  const contactIds = new Set<string>();
  for (let index = 0; index < contacts.length; index += 1) {
    const item = contacts[index];
    if (!item || typeof item !== "object") return `contacts[${index}] 不是物件`;
    const recordItem = item as Record<string, unknown>;
    const id = typeof recordItem.id === "string" ? recordItem.id.trim() : "";
    if (!id) return `contacts[${index}].id 缺失`;
    if (contactIds.has(id)) return `contacts 存在重複 id: ${id}`;
    contactIds.add(id);
    if (typeof recordItem.name !== "string" || !recordItem.name.trim()) return `contacts[${index}].name 缺失`;
    if (typeof recordItem.tagLabel !== "string" || !recordItem.tagLabel.trim()) return `contacts[${index}].tagLabel 缺失`;
    if (typeof recordItem.note !== "string" || !recordItem.note.trim()) return `contacts[${index}].note 缺失`;
  }

  const validDirection = (value: unknown) => value === "incoming" || value === "outgoing" || value === "missed";
  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));
  const recentIds = new Set<string>();
  for (let index = 0; index < recents.length; index += 1) {
    const item = recents[index];
    if (!item || typeof item !== "object") return `recents[${index}] 不是物件`;
    const recordItem = item as Record<string, unknown>;
    const id = typeof recordItem.id === "string" ? recordItem.id.trim() : "";
    if (!id) return `recents[${index}].id 缺失`;
    if (recentIds.has(id)) return `recents 存在重複 id: ${id}`;
    recentIds.add(id);
    if (typeof recordItem.name !== "string" || !recordItem.name.trim()) return `recents[${index}].name 缺失`;
    if (typeof recordItem.createdAt !== "string" || !isIsoTimestamp(recordItem.createdAt.trim())) return `recents[${index}].createdAt 非法`;
    if (typeof recordItem.durationLabel !== "string" || !recordItem.durationLabel.trim()) return `recents[${index}].durationLabel 缺失`;
    if (!validDirection(recordItem.direction)) return `recents[${index}].direction 非法`;
    if (typeof recordItem.summary !== "string" || !recordItem.summary.trim()) return `recents[${index}].summary 缺失`;
    if (typeof recordItem.innerThought !== "string" || !recordItem.innerThought.trim()) return `recents[${index}].innerThought 缺失`;
  }

  const voicemailIds = new Set<string>();
  for (let index = 0; index < voicemails.length; index += 1) {
    const item = voicemails[index];
    if (!item || typeof item !== "object") return `voicemails[${index}] 不是物件`;
    const recordItem = item as Record<string, unknown>;
    const id = typeof recordItem.id === "string" ? recordItem.id.trim() : "";
    if (!id) return `voicemails[${index}].id 缺失`;
    if (voicemailIds.has(id)) return `voicemails 存在重複 id: ${id}`;
    voicemailIds.add(id);
    if (typeof recordItem.name !== "string" || !recordItem.name.trim()) return `voicemails[${index}].name 缺失`;
    if (typeof recordItem.createdAt !== "string" || !isIsoTimestamp(recordItem.createdAt.trim())) return `voicemails[${index}].createdAt 非法`;
    if (typeof recordItem.durationLabel !== "string" || !recordItem.durationLabel.trim()) return `voicemails[${index}].durationLabel 缺失`;
    if (typeof recordItem.transcript !== "string" || !recordItem.transcript.trim()) return `voicemails[${index}].transcript 缺失`;
  }

  return "結構存在欄位缺失、列舉非法或重複id";
}

function normalizeShoppingProduct(
  item: unknown,
  defaults?: Partial<Pick<CheckPhoneShoppingPayload["recentlyViewed"][number], "merchantLabel" | "tagLabel" | "subtitle" | "detail">>,
): CheckPhoneShoppingPayload["recentlyViewed"][number] | null {
  if (!item || typeof item !== "object") return null;
  const product = item as Record<string, unknown>;
  const title = typeof product.title === "string" ? product.title.trim() : "";
  const id = typeof product.id === "string" && product.id.trim() ? product.id.trim() : title ? `product_${title}` : "";
  const merchantLabel = typeof product.merchantLabel === "string" && product.merchantLabel.trim()
    ? product.merchantLabel.trim()
    : (defaults?.merchantLabel ?? "STORE");
  const priceLabel = typeof product.priceLabel === "string" ? product.priceLabel.trim() : "";
  const tagLabel = typeof product.tagLabel === "string" && product.tagLabel.trim()
    ? product.tagLabel.trim()
    : (defaults?.tagLabel ?? "商品");
  const subtitle = typeof product.subtitle === "string" && product.subtitle.trim()
    ? product.subtitle.trim()
    : (defaults?.subtitle ?? "");
  const detail = typeof product.detail === "string" && product.detail.trim()
    ? product.detail.trim()
    : (defaults?.detail ?? subtitle);
  const previewIcon = typeof product.previewIcon === "string" ? product.previewIcon.trim() : "";
  const tone = product.tone;
  const normalizedTone =
    tone === "ivory" || tone === "mist" || tone === "blush" || tone === "graphite"
      ? tone
      : "ivory";
  if (!title) {
    return null;
  }
  return {
    id,
    title,
    merchantLabel,
    priceLabel,
    tagLabel,
    subtitle: subtitle || detail || title,
    detail: detail || subtitle || title,
    previewIcon,
    tone: normalizedTone,
  };
}


function deriveShoppingTone(index: number): CheckPhoneShoppingPayload["recentlyViewed"][number]["tone"] {
  const tones: CheckPhoneShoppingPayload["recentlyViewed"][number]["tone"][] = ["ivory", "mist", "blush", "graphite"];
  return tones[index % tones.length] ?? "ivory";
}

function parseShoppingProductFields(
  fields: Record<string, string>,
  id: string,
  tagLabel: string,
  index: number,
): CheckPhoneShoppingPayload["recentlyViewed"][number] {
  const subtitle = fields["說明"] || fields["詳情"] || fields["名稱"] || "";
  return {
    id,
    title: fields["名稱"] || "",
    merchantLabel: fields["店鋪"] || "",
    priceLabel: fields["價格"] || "",
    tagLabel,
    subtitle,
    detail: fields["詳情"] || subtitle,
    previewIcon: fields["圖示"] || "",
    tone: deriveShoppingTone(index),
  };
}

function extractShoppingTopLevelBlocks(source: string, label: string): Array<{ order: string; fields: Record<string, string> }> {
  source = normalizeSimplifiedText(source);
  const matches = [...source.matchAll(new RegExp(`^#\\s*${label}(\\d+)\\s*$`, "gm"))];
  const allHeadings = [...source.matchAll(checkPhoneHeadingPattern("gm"))];
  return matches.map((current, index) => {
    const start = (current.index ?? 0) + current[0].length;
    const next = allHeadings.find((match) => (match.index ?? 0) > (current.index ?? 0));
    const end = next?.index ?? source.length;
    return {
      order: String(index + 1),
      fields: parseTakeoutTaggedFields(source.slice(start, end).trim()),
    };
  });
}

function parseShoppingOrderItems(
  fields: Record<string, string>,
  orderId: string,
  merchantLabel: string,
  statusLabel: string,
): CheckPhoneShoppingPayload["orders"][number]["items"] {
  const itemNumbers = Object.keys(fields)
    .map((key) => key.match(/^商品(\d+)名稱$/)?.[1])
    .filter(Boolean)
    .map(Number)
    .sort((a, b) => a - b);

  return itemNumbers.map((number, index) => {
    const prefix = `商品${number}`;
    const title = fields[`${prefix}名稱`] || "";
    const subtitle = fields[`${prefix}說明`] || fields[`${prefix}詳情`] || title;
    return {
      id: `${orderId}_item_${number}`,
      title,
      merchantLabel,
      priceLabel: fields[`${prefix}價格`] || "",
      quantityLabel: fields[`${prefix}數量`] || "× 1",
      subtitle,
      detail: fields[`${prefix}詳情`] || subtitle,
      previewIcon: fields[`${prefix}圖示`] || "",
      tone: deriveShoppingTone(index),
    };
  });
}

export function parseShoppingBlockPayload(text: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const recentlyViewed = extractShoppingTopLevelBlocks(source, "最近瀏覽").map((entry, index) =>
    parseShoppingProductFields(entry.fields, `view_${entry.order}`, "最近瀏覽", index),
  );
  const recommendations = extractShoppingTopLevelBlocks(source, "推薦").map((entry, index) =>
    parseShoppingProductFields(entry.fields, `rec_${entry.order}`, "為你推薦", index),
  );
  const savedItems = extractShoppingTopLevelBlocks(source, "收藏").map((entry, index) =>
    parseShoppingProductFields(entry.fields, `saved_${entry.order}`, "收藏", index),
  );
  const cartItems = extractShoppingTopLevelBlocks(source, "購物車").map((entry, index) => ({
    ...parseShoppingProductFields(entry.fields, `cart_${entry.order}`, "購物車", index),
    quantityLabel: entry.fields["數量"] || "× 1",
  }));
  const orders = extractShoppingTopLevelBlocks(source, "訂單").map((entry) => {
    const id = `order_${entry.order}`;
    const statusLabel = entry.fields["狀態"] || "";
    const merchantLabel = entry.fields["店鋪"] || "";
    return {
      id,
      statusLabel,
      timeLabel: entry.fields["時間"] || "",
      totalLabel: entry.fields["總價"] || "",
      merchantLabel,
      summary: entry.fields["摘要"] || "",
      note: entry.fields["備註"] || entry.fields["摘要"] || "",
      items: parseShoppingOrderItems(entry.fields, id, merchantLabel, statusLabel),
    };
  });

  if (recentlyViewed.length + recommendations.length + savedItems.length + cartItems.length + orders.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到購物塊" };
  }

  return {
    parsed: { recentlyViewed, recommendations, savedItems, cartItems, orders },
    sanitizedCandidate: source,
    parseMode: "sanitized",
  };
}

/** 還沒拿到貨的訂單；收完貨、配送完成、只等評價或付款的不算 */
function isAwaitingDelivery(statusLabel: string): boolean {
  if (/待(?!評|付|退)/.test(statusLabel)) return true;
  return /配送|運輸|收貨/.test(statusLabel) && !/已(?:確認)?收貨|(?<![未沒])完成|取消|退款|待評/.test(statusLabel);
}

export function normalizeShoppingPayload(payload: unknown): CheckPhoneShoppingPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const statsRaw = record.stats && typeof record.stats === "object" ? record.stats as Record<string, unknown> : null;

  const dedupeById = <T extends { id: string }>(items: T[]): T[] => {
    const seen = new Set<string>();
    return items.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  };

  const recentlyViewed = dedupeById((Array.isArray(record.recentlyViewed) ? record.recentlyViewed : Array.isArray(record.viewedItems) ? record.viewedItems : [])
    .map((item) => normalizeShoppingProduct(item))
    .filter(Boolean) as CheckPhoneShoppingPayload["recentlyViewed"]);
  const recommendations = dedupeById((Array.isArray(record.recommendations) ? record.recommendations : Array.isArray(record.recommendedItems) ? record.recommendedItems : [])
    .map((item) => normalizeShoppingProduct(item, { tagLabel: "為你推薦" }))
    .filter(Boolean) as CheckPhoneShoppingPayload["recommendations"]);
  const savedItems = dedupeById((Array.isArray(record.savedItems) ? record.savedItems : Array.isArray(record.favorites) ? record.favorites : [])
    .map((item) => normalizeShoppingProduct(item, { tagLabel: "收藏" }))
    .filter(Boolean) as CheckPhoneShoppingPayload["savedItems"]);
  const cartItems = dedupeById((Array.isArray(record.cartItems) ? record.cartItems : Array.isArray(record.cart) ? record.cart : [])
    .map((item) => {
      const normalized = normalizeShoppingProduct(item, { tagLabel: "購物車" });
      if (!normalized || !item || typeof item !== "object") return null;
      const product = item as Record<string, unknown>;
      const quantityLabel =
        typeof product.quantityLabel === "string" && product.quantityLabel.trim()
          ? product.quantityLabel.trim()
          : typeof product.quantity === "number"
            ? `× ${product.quantity}`
            : typeof product.quantity === "string" && product.quantity.trim()
              ? `× ${product.quantity.trim()}`
              : "× 1";
      return { ...normalized, quantityLabel };
    })
    .filter(Boolean) as CheckPhoneShoppingPayload["cartItems"]);
  const orders = dedupeById((Array.isArray(record.orders) ? record.orders : Array.isArray(record.orderList) ? record.orderList : [])
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const order = item as Record<string, unknown>;
      const rawId = typeof order.id === "string" && order.id.trim() ? order.id.trim() : "";
      const statusLabel = typeof order.statusLabel === "string" ? order.statusLabel.trim() : "";
      const timeLabel = typeof order.timeLabel === "string" ? order.timeLabel.trim() : "";
      const totalLabel = typeof order.totalLabel === "string" ? order.totalLabel.trim() : "";
      const merchantLabel = typeof order.merchantLabel === "string" ? order.merchantLabel.trim() : "";
      const summary = typeof order.summary === "string" ? order.summary.trim() : "";
      const note =
        typeof order.note === "string" && order.note.trim()
          ? order.note.trim()
          : typeof order.detail === "string" && order.detail.trim()
            ? order.detail.trim()
            : "";
      const items = (Array.isArray(order.items) ? order.items : Array.isArray(order.products) ? order.products : [])
        .map((entry) => {
          const normalized = normalizeShoppingProduct(entry, {
            merchantLabel: merchantLabel || "STORE",
            tagLabel: statusLabel || "訂單商品",
            detail: note || summary,
          });
          if (!normalized || !entry || typeof entry !== "object") return null;
          const row = entry as Record<string, unknown>;
          const quantityLabel =
            typeof row.quantityLabel === "string" && row.quantityLabel.trim()
              ? row.quantityLabel.trim()
              : typeof row.quantity === "number"
                ? `× ${row.quantity}`
                : typeof row.quantity === "string" && row.quantity.trim()
                  ? `× ${row.quantity.trim()}`
                  : "× 1";
          return { ...normalized, quantityLabel };
        })
        .filter(Boolean) as CheckPhoneShoppingPayload["orders"][number]["items"];
      if (!summary && !note && !totalLabel && items.length === 0) return null;
      const id = rawId || `order_${index + 1}`;
      return {
        id,
        statusLabel,
        timeLabel,
        totalLabel,
        merchantLabel,
        summary,
        note: note || summary,
        items: items.slice(0, 4),
      };
    })
    .filter(Boolean) as CheckPhoneShoppingPayload["orders"]);

  if (recentlyViewed.length + recommendations.length + savedItems.length + cartItems.length + orders.length === 0) return null;

  const effectiveOrders = orders.slice(0, 8);
  const shownSavedItems = savedItems.slice(0, 10);
  const shownCartItems = cartItems.slice(0, 6);

  const pendingCountRaw = statsRaw
    ? (parseCheckPhoneMetricValue(statsRaw.pendingCount))
    : NaN;
  const cartCountRaw = statsRaw
    ? (parseCheckPhoneMetricValue(statsRaw.cartCount))
    : NaN;
  const savedCountRaw = statsRaw
    ? (parseCheckPhoneMetricValue(statsRaw.savedCount))
    : NaN;
  const pendingCount = Number.isFinite(pendingCountRaw)
    ? Math.max(0, Math.round(pendingCountRaw))
    : effectiveOrders.filter((order) => isAwaitingDelivery(order.statusLabel)).length;
  const cartCount = Number.isFinite(cartCountRaw)
    ? Math.max(0, Math.round(cartCountRaw))
    : shownCartItems.length;
  const savedCount = Number.isFinite(savedCountRaw)
    ? Math.max(0, Math.round(savedCountRaw))
    : shownSavedItems.length;

  return {
    headerTitle: "購物",
    headerSubtitle: "最近的訂單與心動",
    searchHint: "搜尋商品",
    stats: {
      pendingCount,
      cartCount,
      savedCount,
    },
    recentlyViewed: recentlyViewed.slice(0, 12),
    recommendations: recommendations.slice(0, 10),
    savedItems: shownSavedItems,
    cartItems: shownCartItems,
    orders: effectiveOrders,
  };
}


export async function generateCheckPhoneShopping(
  characterId: string,
  previousPayload?: CheckPhoneShoppingPayload | null,
  previousUpdatedAt?: string,
): Promise<{ payload: CheckPhoneShoppingPayload | null; summary: string; error?: string; rawOutput?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), rawOutput: "" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "shopping", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_shopping" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", rawOutput: rawOutput ?? "" };
    const { parsed } = parseShoppingBlockPayload(rawOutput);
    const normalized = normalizeShoppingPayload(parsed);
    if (!normalized) return { payload: null, summary: "", error: "無法解析購物內容", rawOutput };
    return {
      payload: normalized,
      summary: formatSnapshotSummary(normalized),
      rawOutput,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, rawOutput: "" };
  }
}

function deriveMusicTone(index: number): CheckPhoneMusicPayload["recentTracks"][number]["tone"] {
  const tones: CheckPhoneMusicPayload["recentTracks"][number]["tone"][] = ["obsidian", "graphite", "silver", "mist"];
  return tones[index % tones.length] ?? "obsidian";
}

function extractMusicBlocks(source: string, label: string): Array<{ order: string; fields: Record<string, string> }> {
  source = normalizeSimplifiedText(source);
  const matches = [...source.matchAll(new RegExp(`^#\\s*${label}(\\d+)\\s*$`, "gm"))];
  const allHeadings = [...source.matchAll(checkPhoneHeadingPattern("gm"))];
  return matches.map((current, index) => {
    const start = (current.index ?? 0) + current[0].length;
    const next = allHeadings.find((match) => (match.index ?? 0) > (current.index ?? 0));
    const end = next?.index ?? source.length;
    return {
      order: String(index + 1),
      fields: parseTakeoutTaggedFields(source.slice(start, end).trim()),
    };
  });
}

function parseMusicTrackFields(
  fields: Record<string, string>,
  id: string,
  liked: boolean,
  index: number,
): CheckPhoneMusicPayload["recentTracks"][number] {
  return {
    id,
    title: fields["歌名"] || "",
    artist: fields["歌手"] || "",
    albumTitle: fields["專輯"] || "",
    coverIcon: fields["圖示"] || "",
    tone: deriveMusicTone(index),
    durationLabel: fields["時長"] || "",
    note: fields["內心"] || fields["備註"] || "",
    liked: liked || parseBlockBoolean(fields["喜歡"]),
  };
}

function parseMusicBlockPayload(text: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const firstSection = source.search(checkPhoneHeadingPattern());
  const profileFields = parseTakeoutTaggedFields(firstSection >= 0 ? source.slice(0, firstSection).trim() : source);
  const recentTracks = extractMusicBlocks(source, "最近播放").map((entry, index) =>
    parseMusicTrackFields(entry.fields, `recent_track_${entry.order}`, false, index),
  );
  const likedTracks = extractMusicBlocks(source, "收藏歌曲").map((entry, index) =>
    parseMusicTrackFields(entry.fields, `liked_track_${entry.order}`, true, index + recentTracks.length),
  );
  const trackTitleToId = new Map<string, string>();
  for (const track of [...recentTracks, ...likedTracks]) {
    if (track.title && !trackTitleToId.has(track.title)) trackTitleToId.set(track.title, track.id);
  }
  const playlists = extractMusicBlocks(source, "歌單").map((entry, index) => {
    const trackIds = Object.keys(entry.fields)
      .map((key) => key.match(/^歌曲(\d+)$/)?.[1])
      .filter(Boolean)
      .map(Number)
      .sort((a, b) => a - b)
      .map((number) => trackTitleToId.get(entry.fields[`歌曲${number}`] || ""))
      .filter(Boolean) as string[];
    return {
      id: `playlist_${entry.order}`,
      title: entry.fields["名稱"] || "",
      subtitle: entry.fields["副標題"] || "",
      coverIcon: entry.fields["圖示"] || "",
      tone: deriveMusicTone(index + recentTracks.length + likedTracks.length),
      trackIds,
      saved: parseBlockBoolean(entry.fields["收藏"]),
      curatorNote: entry.fields["內心"] || entry.fields["說明"] || "",
    };
  });

  if (recentTracks.length + likedTracks.length + playlists.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到音樂塊" };
  }

  return {
    parsed: {
      profile: {
        nickname: profileFields["暱稱"] || "",
        listeningMood: profileFields["聽歌狀態"] || "最近的迴圈方式",
        monthlyMinutesLabel: profileFields["本月時長"] || "本月聽歌",
        topArtistLabel: profileFields["偏愛歌手"] || "最近偏愛",
      },
      nowPlayingTrackId: recentTracks[0]?.id || likedTracks[0]?.id || "",
      recentTracks,
      likedTracks,
      playlists,
    },
    sanitizedCandidate: source,
    parseMode: "sanitized",
  };
}

function normalizeMusicPayload(payload: unknown): CheckPhoneMusicPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;

  const normalizeTrack = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const authorName = typeof item.authorName === "string" ? item.authorName.trim() : "";
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const artist = typeof item.artist === "string" ? item.artist.trim() : "";
    const albumTitle = typeof item.albumTitle === "string" ? item.albumTitle.trim() : "";
    const coverIcon = typeof item.coverIcon === "string" ? item.coverIcon.trim() : "";
    const tone =
      item.tone === "obsidian" || item.tone === "graphite" || item.tone === "silver" || item.tone === "mist"
        ? item.tone
        : "obsidian";
    const durationLabel = typeof item.durationLabel === "string" ? item.durationLabel.trim() : "";
    const note = typeof item.note === "string" && item.note.trim()
      ? item.note.trim()
      : typeof item.innerThought === "string"
        ? item.innerThought.trim()
        : "";
    if (!id || !title || !artist) return null;
    return {
      id,
      ...(authorName ? { authorName } : {}),
      title,
      artist,
      albumTitle,
      coverIcon,
      tone,
      durationLabel,
      note,
      liked: item.liked === true,
    };
  };

  const normalizePlaylist = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const subtitle = typeof item.subtitle === "string" ? item.subtitle.trim() : "";
    const coverIcon = typeof item.coverIcon === "string" ? item.coverIcon.trim() : "";
    const tone =
      item.tone === "obsidian" || item.tone === "graphite" || item.tone === "silver" || item.tone === "mist"
        ? item.tone
        : "graphite";
    const curatorNote = typeof item.curatorNote === "string" && item.curatorNote.trim()
      ? item.curatorNote.trim()
      : typeof item.innerThought === "string"
        ? item.innerThought.trim()
        : "";
    const trackIds = (Array.isArray(item.trackIds) ? item.trackIds : [])
      .map((value) => String(value).trim())
      .filter(Boolean)
      .slice(0, 24);
    if (!id || !title) return null;
    return {
      id,
      title,
      subtitle,
      coverIcon,
      tone,
      trackIds,
      saved: item.saved === true,
      curatorNote,
    };
  };

  const profileRaw = record.profile && typeof record.profile === "object" ? record.profile as Record<string, unknown> : null;
  const nickname = typeof profileRaw?.nickname === "string" ? profileRaw.nickname.trim() : "";
  const listeningMood = typeof profileRaw?.listeningMood === "string" && profileRaw.listeningMood.trim() ? profileRaw.listeningMood.trim() : "最近的迴圈方式";
  const monthlyMinutesLabel = typeof profileRaw?.monthlyMinutesLabel === "string" && profileRaw.monthlyMinutesLabel.trim() ? profileRaw.monthlyMinutesLabel.trim() : "本月聽歌";
  const topArtistLabel = typeof profileRaw?.topArtistLabel === "string" && profileRaw.topArtistLabel.trim() ? profileRaw.topArtistLabel.trim() : "最近偏愛";

  const recentTracks = (Array.isArray(record.recentTracks) ? record.recentTracks : Array.isArray(record.historyTracks) ? record.historyTracks : [])
    .map(normalizeTrack)
    .filter(Boolean) as CheckPhoneMusicPayload["recentTracks"];
  const likedTracks = (Array.isArray(record.likedTracks) ? record.likedTracks : Array.isArray(record.favorites) ? record.favorites : [])
    .map(normalizeTrack)
    .filter(Boolean) as CheckPhoneMusicPayload["likedTracks"];
  const playlists = (Array.isArray(record.playlists) ? record.playlists : Array.isArray(record.playlistCards) ? record.playlistCards : [])
    .map(normalizePlaylist)
    .filter(Boolean) as CheckPhoneMusicPayload["playlists"];

  const dedupeKeepFirst = <Item extends { id: string }>(items: Item[]): Item[] => {
    const seen = new Set<string>();
    return items.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  };
  const uniqueRecentTracks = dedupeKeepFirst(recentTracks);
  const uniqueLikedTracks = dedupeKeepFirst(likedTracks);
  const uniquePlaylists = dedupeKeepFirst(playlists).slice(0, 10);
  if (uniqueRecentTracks.length + uniqueLikedTracks.length + uniquePlaylists.length === 0) return null;

  // 同一首在收藏裡，最近播放也要是喜歡的
  const songKey = (track: { title: string; artist: string }) => `${track.title}\n${track.artist}`;
  const likedSongs = new Set(uniqueLikedTracks.map(songKey));
  const validTrackIds = new Set([...uniqueRecentTracks, ...uniqueLikedTracks].map((track) => track.id));
  const nowPlayingTrackId =
    typeof record.nowPlayingTrackId === "string" && record.nowPlayingTrackId.trim()
      ? record.nowPlayingTrackId.trim()
      : uniqueRecentTracks[0]?.id || uniqueLikedTracks[0]?.id || "";

  const normalizedPlaylists = uniquePlaylists.map((playlist) => ({
    ...playlist,
    trackIds: playlist.trackIds.filter((id) => validTrackIds.has(id)),
  }));
  const linkedTrackIds = [nowPlayingTrackId, ...normalizedPlaylists.flatMap((playlist) => playlist.trackIds)];

  return {
    headerTitle: "音樂",
    profile: {
      nickname,
      listeningMood,
      monthlyMinutesLabel,
      topArtistLabel,
    },
    nowPlayingTrackId: validTrackIds.has(nowPlayingTrackId) ? nowPlayingTrackId : undefined,
    recentTracks: keepLinked(uniqueRecentTracks, 16, linkedTrackIds)
      .map((track) => (likedSongs.has(songKey(track)) ? { ...track, liked: true } : track)),
    likedTracks: keepLinked(uniqueLikedTracks, 14, linkedTrackIds),
    playlists: normalizedPlaylists,
  };
}

export async function generateCheckPhoneMusic(
  characterId: string,
  previousPayload?: CheckPhoneMusicPayload | null,
  previousUpdatedAt?: string,
): Promise<{ payload: CheckPhoneMusicPayload | null; summary: string; error?: string; debugRawOutput?: string; debugParseMode?: "raw" | "sanitized" | "failed"; debugParseError?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "music", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_music" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, parseMode, parseError } = parseMusicBlockPayload(rawOutput);
    const normalized = normalizeMusicPayload(parsed);
    if (!normalized) {
      return {
        payload: null,
        summary: "",
        error: "無法解析音樂內容",
        debugRawOutput: rawOutput,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
      };
    }
    return {
      payload: normalized,
      summary: formatSnapshotSummary(normalized),
      debugParseMode: parseMode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

function deriveDoubanTone(index: number) {
  const tones = ["linen", "mist", "graphite", "blush"] as const;
  return tones[index % tones.length] ?? "linen";
}

const DOUBAN_ACTIVITY_TYPE_MAP: Record<string, CheckPhoneDoubanActivityType> = {
  "發帖": "post",
  "廣播": "post",
  "影評": "movie_review",
  "短評": "movie_review",
  "電影": "movie_review",
  "書評": "book_review",
  "圖書": "book_review",
  "日記": "diary",
  "聽過": "listened",
  "音樂": "listened",
  "想看": "want_watch",
  "想讀": "want_read",
};

const DOUBAN_ACTIVITY_LABELS: Record<CheckPhoneDoubanActivityType, { action: string; category: string }> = {
  post: { action: "發帖", category: "廣播" },
  movie_review: { action: "影評", category: "電影" },
  book_review: { action: "書評", category: "圖書" },
  diary: { action: "日記", category: "日記" },
  listened: { action: "聽過", category: "音樂" },
  want_watch: { action: "想看", category: "電影" },
  want_read: { action: "想讀", category: "圖書" },
};

function normalizeDoubanActivityType(value: string | undefined): CheckPhoneDoubanActivityType {
  const type = (value || "").trim();
  // 讀過一次的已經是代碼，不能再當成看不懂的類型
  if (Object.hasOwn(DOUBAN_ACTIVITY_LABELS, type)) return type as CheckPhoneDoubanActivityType;
  return DOUBAN_ACTIVITY_TYPE_MAP[type] ?? "post";
}

function parseDoubanTopicComments(
  fields: Record<string, string>,
  topicId: string,
): NonNullable<CheckPhoneDoubanPayload["repliedTopics"]>[number]["comments"] {
  return Object.keys(fields)
    .map((key) => key.match(/^評論(\d+)作者$/)?.[1])
    .filter(Boolean)
    .map(Number)
    .sort((a, b) => a - b)
    .map((number) => ({
      id: `${topicId}_comment_${number}`,
      authorName: fields[`評論${number}作者`] || "",
      text: fields[`評論${number}內容`] || "",
      createdAt: fields[`評論${number}時間`] || "",
      replyTo: fields[`評論${number}回覆`] || undefined,
    }));
}

function parseDoubanTopicFields(
  fields: Record<string, string>,
  id: string,
): NonNullable<CheckPhoneDoubanPayload["repliedTopics"]>[number] {
  return {
    id,
    groupName: fields["小組"] || "",
    title: fields["標題"] || "",
    authorName: fields["作者"] || "",
    body: fields["正文"] || "",
    createdAt: fields["時間"] || "",
    likeCount: parseBlockInteger(fields["點贊"]),
    saveCount: parseBlockInteger(fields["收藏"]),
    repostCount: parseBlockInteger(fields["轉發"]),
    comments: parseDoubanTopicComments(fields, id),
  };
}

function parseDoubanActivityFields(
  fields: Record<string, string>,
  id: string,
): CheckPhoneDoubanPayload["activities"][number] {
  const type = normalizeDoubanActivityType(fields["型別"]);
  const fallback = DOUBAN_ACTIVITY_LABELS[type];
  const rating = parseBlockInteger(fields["評分"]);
  return {
    id,
    type,
    actionLabel: fields["動作"] || fallback.action,
    categoryLabel: fields["分類"] || fallback.category,
    title: fields["標題"] || fields["條目"] || "",
    body: fields["正文"] || "",
    createdAt: fields["時間"] || "",
    subjectName: fields["條目"] || undefined,
    subjectMeta: fields["條目資訊"] || undefined,
    coverIcon: fields["圖示"] || undefined,
    rating: Number.isFinite(rating) ? rating : undefined,
    reactionCount: parseBlockInteger(fields["回應"]),
    commentCount: parseBlockInteger(fields["評論"]),
  };
}

function parseDoubanBlockPayload(text: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const activityBlocks = extractTopLevelTaggedBlocks(source, "動態");
  if (activityBlocks.length > 0) {
    const firstActivityIndex = source.search(/^#動態\d+/m);
    const profileFields = parseDouyinTaggedFields(firstActivityIndex >= 0 ? source.slice(0, firstActivityIndex).trim() : source);
    const profile = {
      name: profileFields["暱稱"] || "",
      bio: profileFields["簡介"] || "",
      location: profileFields["城市"] || undefined,
      joinedAt: profileFields["加入時間"] || undefined,
      followingCount: parseBlockInteger(profileFields["關注"]),
      followerCount: parseBlockInteger(profileFields["被關注"]),
      wantWatchCount: parseBlockInteger(profileFields["想看"]),
      wantReadCount: parseBlockInteger(profileFields["想讀"]),
    };
    const activities = activityBlocks.map((entry) => parseDoubanActivityFields(entry.fields, `douban_activity_${entry.order}`));
    return {
      parsed: { profile, activities },
      sanitizedCandidate: source,
      parseMode: "sanitized",
    };
  }

  const myGroups = extractTopLevelTaggedBlocks(source, "小組").map((entry, index) => ({
    id: `group_${entry.order}`,
    name: entry.fields["名稱"] || "",
    coverIcon: entry.fields["圖示"] || "",
    tone: deriveDoubanTone(index),
    memberCount: parseBlockInteger(entry.fields["成員數"]),
    latestUpdate: entry.fields["最近更新"] || "",
    updatedAt: entry.fields["更新時間"] || "",
  }));
  const repliedTopics = extractTopLevelTaggedBlocks(source, "回覆帖子").map((entry) =>
    parseDoubanTopicFields(entry.fields, `replied_topic_${entry.order}`),
  );
  const publishedTopics = extractTopLevelTaggedBlocks(source, "釋出帖子").map((entry) =>
    parseDoubanTopicFields(entry.fields, `published_topic_${entry.order}`),
  );

  if (myGroups.length + repliedTopics.length + publishedTopics.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到豆瓣塊" };
  }

  return {
    parsed: { myGroups, repliedTopics, publishedTopics },
    sanitizedCandidate: source,
    parseMode: "sanitized",
  };
}

function normalizeDoubanPayload(payload: unknown): CheckPhoneDoubanPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;

  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));
  const fallbackTimestamp = (value: string) => (value && isIsoTimestamp(value) ? value : new Date().toISOString());

  const dedupeKeepFirst = <Item extends { id: string }>(items: Item[]): Item[] => {
    const seen = new Set<string>();
    return items.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  };

  const normalizeComment = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const authorName = typeof item.authorName === "string" ? item.authorName.trim() : "";
    const text = typeof item.text === "string" ? item.text.trim() : "";
    const createdAt = fallbackTimestamp(typeof item.createdAt === "string" ? item.createdAt.trim() : "");
    const replyTo = typeof item.replyTo === "string" && item.replyTo.trim() ? item.replyTo.trim() : undefined;
    if (!id || !text) return null;
    return { id, authorName, text, createdAt, replyTo };
  };

  const normalizeGroup = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const coverIcon = typeof item.coverIcon === "string" ? item.coverIcon.trim() : "";
    const tone =
      item.tone === "linen" || item.tone === "mist" || item.tone === "graphite" || item.tone === "blush"
        ? item.tone
        : "linen";
    const memberCountRaw = parseCheckPhoneMetricValue(item.memberCount);
    const memberCount = Number.isFinite(memberCountRaw) ? Math.max(0, Math.round(memberCountRaw)) : 0;
    const latestUpdate = typeof item.latestUpdate === "string" ? item.latestUpdate.trim() : "";
    const updatedAt = fallbackTimestamp(typeof item.updatedAt === "string" ? item.updatedAt.trim() : "");
    if (!id || !name) {
      return null;
    }
    return {
      id,
      name,
      coverIcon,
      tone,
      memberCount,
      latestUpdate,
      updatedAt,
    };
  };

  const normalizeTopic = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const groupName = typeof item.groupName === "string" ? item.groupName.trim() : "";
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const authorName = typeof item.authorName === "string" ? item.authorName.trim() : "";
    const body = typeof item.body === "string" ? item.body.trim() : "";
    const createdAt = fallbackTimestamp(typeof item.createdAt === "string" ? item.createdAt.trim() : "");
    const likeCountRaw = parseCheckPhoneMetricValue(item.likeCount);
    const saveCountRaw = parseCheckPhoneMetricValue(item.saveCount);
    const repostCountRaw = parseCheckPhoneMetricValue(item.repostCount);
    const likeCount = Number.isFinite(likeCountRaw) ? Math.max(0, Math.round(likeCountRaw)) : 0;
    const saveCount = Number.isFinite(saveCountRaw) ? Math.max(0, Math.round(saveCountRaw)) : 0;
    const repostCount = Number.isFinite(repostCountRaw) ? Math.max(0, Math.round(repostCountRaw)) : 0;
    const comments = (Array.isArray(item.comments) ? item.comments : [])
      .map((comment) => normalizeComment(comment))
        .filter(Boolean) as NonNullable<CheckPhoneDoubanPayload["repliedTopics"]>[number]["comments"];
    if (!id || !title) {
      return null;
    }
    return {
      id,
      groupName,
      title,
      authorName,
      body,
      createdAt,
      likeCount,
      saveCount,
      repostCount,
      comments: comments.slice(0, 10),
    };
  };

  const normalizeActivity = (entry: unknown, fallbackIndex: number) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `douban_activity_${fallbackIndex + 1}`;
    const type = normalizeDoubanActivityType(typeof item.type === "string" ? item.type : undefined);
    const fallback = DOUBAN_ACTIVITY_LABELS[type];
    const actionLabel = typeof item.actionLabel === "string" && item.actionLabel.trim() ? item.actionLabel.trim() : fallback.action;
    const categoryLabel = typeof item.categoryLabel === "string" && item.categoryLabel.trim() ? item.categoryLabel.trim() : fallback.category;
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const body = typeof item.body === "string" ? item.body.trim() : "";
    const createdAt = fallbackTimestamp(typeof item.createdAt === "string" ? item.createdAt.trim() : "");
    const subjectName = typeof item.subjectName === "string" && item.subjectName.trim() ? item.subjectName.trim() : undefined;
    const subjectMeta = typeof item.subjectMeta === "string" && item.subjectMeta.trim() ? item.subjectMeta.trim() : undefined;
    const coverIcon = typeof item.coverIcon === "string" && item.coverIcon.trim() ? item.coverIcon.trim() : undefined;
    const rating = parseCheckPhoneMetricValue(item.rating);
    const reactionCount = parseCheckPhoneMetricValue(item.reactionCount);
    const commentCount = parseCheckPhoneMetricValue(item.commentCount);
    if (!title) return null;
    return {
      id,
      type,
      actionLabel,
      categoryLabel,
      title,
      body,
      createdAt,
      subjectName,
      subjectMeta,
      coverIcon,
      rating: Number.isFinite(rating) ? Math.min(5, Math.max(1, Math.round(rating))) : undefined,
      reactionCount: Number.isFinite(reactionCount) ? Math.max(0, Math.round(reactionCount)) : 0,
      commentCount: Number.isFinite(commentCount) ? Math.max(0, Math.round(commentCount)) : 0,
    };
  };

  const myGroups = dedupeKeepFirst((Array.isArray(record.myGroups) ? record.myGroups : Array.isArray(record.groups) ? record.groups : [])
    .map((entry) => normalizeGroup(entry))
    .filter(Boolean) as NonNullable<CheckPhoneDoubanPayload["myGroups"]>);
  const repliedTopics = dedupeKeepFirst((Array.isArray(record.repliedTopics) ? record.repliedTopics : Array.isArray(record.repliedPosts) ? record.repliedPosts : [])
    .map((entry) => normalizeTopic(entry))
    .filter(Boolean) as NonNullable<CheckPhoneDoubanPayload["repliedTopics"]>);
  const publishedTopics = dedupeKeepFirst((Array.isArray(record.publishedTopics) ? record.publishedTopics : Array.isArray(record.myTopics) ? record.myTopics : [])
    .map((entry) => normalizeTopic(entry))
    .filter(Boolean) as NonNullable<CheckPhoneDoubanPayload["publishedTopics"]>);

  const legacyActivities = [
    ...publishedTopics.map((item) => ({
      id: `legacy_${item.id}`,
      type: "post" as CheckPhoneDoubanActivityType,
      actionLabel: "發帖",
      categoryLabel: "小組",
      title: item.title,
      body: item.body,
      createdAt: item.createdAt,
      subjectName: item.groupName,
      coverIcon: "✎",
      reactionCount: item.likeCount,
      commentCount: item.comments.length,
    })),
    ...repliedTopics.map((item) => ({
      id: `legacy_${item.id}`,
      type: "post" as CheckPhoneDoubanActivityType,
      actionLabel: "回帖",
      categoryLabel: "小組",
      title: item.title,
      body: item.body,
      createdAt: item.createdAt,
      subjectName: item.groupName,
      coverIcon: "💬",
      reactionCount: item.likeCount,
      commentCount: item.comments.length,
    })),
    ...myGroups.map((item) => ({
      id: `legacy_${item.id}`,
      type: "post" as CheckPhoneDoubanActivityType,
      actionLabel: "關注小組",
      categoryLabel: "小組",
      title: item.name,
      body: item.latestUpdate,
      createdAt: item.updatedAt,
      coverIcon: item.coverIcon,
      reactionCount: item.memberCount,
      commentCount: 0,
    })),
  ];

  const activities = dedupeKeepFirst((Array.isArray(record.activities) ? record.activities : [])
    .map((entry, index) => normalizeActivity(entry, index))
    .filter(Boolean) as CheckPhoneDoubanPayload["activities"]);

  const normalizedActivities = dedupeKeepFirst((activities.length ? activities : legacyActivities)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, 16));

  const profileRecord = record.profile && typeof record.profile === "object" ? record.profile as Record<string, unknown> : null;
  const profileName = profileRecord && typeof profileRecord.name === "string" ? profileRecord.name.trim() : "";
  const profileBio = profileRecord && typeof profileRecord.bio === "string" ? profileRecord.bio.trim() : "";
  const joinedAt = profileRecord && typeof profileRecord.joinedAt === "string" && profileRecord.joinedAt.trim() ? profileRecord.joinedAt.trim() : undefined;
  const followingCount = parseCheckPhoneMetricValue(profileRecord?.followingCount);
  const followerCount = parseCheckPhoneMetricValue(profileRecord?.followerCount);
  const wantWatchCount = parseCheckPhoneMetricValue(profileRecord?.wantWatchCount);
  const wantReadCount = parseCheckPhoneMetricValue(profileRecord?.wantReadCount);

  const profile = {
    name: profileName || "豆友",
    bio: profileBio || "生活、電影和書籍。",
    location: profileRecord && typeof profileRecord.location === "string" && profileRecord.location.trim() ? profileRecord.location.trim() : undefined,
    joinedAt: joinedAt && isIsoTimestamp(joinedAt) ? joinedAt : undefined,
    followingCount: Number.isFinite(followingCount) ? Math.max(0, Math.round(followingCount)) : 0,
    followerCount: Number.isFinite(followerCount) ? Math.max(0, Math.round(followerCount)) : 0,
    wantWatchCount: Number.isFinite(wantWatchCount) ? Math.max(0, Math.round(wantWatchCount)) : 0,
    wantReadCount: Number.isFinite(wantReadCount) ? Math.max(0, Math.round(wantReadCount)) : 0,
  };

  if (normalizedActivities.length === 0 && myGroups.length === 0 && repliedTopics.length === 0 && publishedTopics.length === 0) return null;

  return {
    headerTitle: "我的",
    headerSubtitle: "動態",
    profile,
    activities: normalizedActivities,
    myGroups: myGroups.slice(0, 10),
    repliedTopics: repliedTopics.slice(0, 8),
    publishedTopics: publishedTopics.slice(0, 8),
  };
}

export async function generateCheckPhoneDouban(
  characterId: string,
  previousPayload?: CheckPhoneDoubanPayload | null,
  previousUpdatedAt?: string,
): Promise<{ payload: CheckPhoneDoubanPayload | null; summary: string; error?: string; debugRawOutput?: string; debugParseMode?: "raw" | "sanitized" | "failed"; debugParseError?: string; debugNormalizeError?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "douban", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_douban" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, parseMode, parseError } = parseDoubanBlockPayload(rawOutput);
    const normalized = normalizeDoubanPayload(parsed);
    if (!normalized) {
      return {
        payload: null,
        summary: "",
        error: "無法解析豆瓣內容",
        debugRawOutput: rawOutput,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
        debugNormalizeError: parsed ? diagnoseDoubanNormalizeFailure(parsed) : undefined,
      };
    }
    return {
      payload: normalized,
      summary: formatSnapshotSummary(normalized),
      debugParseMode: parseMode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

function diagnoseDoubanNormalizeFailure(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "頂層不是物件";
  const record = payload as Record<string, unknown>;

  const myGroups = Array.isArray(record.myGroups) ? record.myGroups : Array.isArray(record.groups) ? record.groups : [];
  const repliedTopics = Array.isArray(record.repliedTopics) ? record.repliedTopics : Array.isArray(record.repliedPosts) ? record.repliedPosts : [];
  const publishedTopics = Array.isArray(record.publishedTopics) ? record.publishedTopics : Array.isArray(record.myTopics) ? record.myTopics : [];
  const activities = Array.isArray(record.activities) ? record.activities : [];

  const isIsoTimestamp = (value: string) => !Number.isNaN(Date.parse(value));
  const validTone = (value: unknown) =>
    value === "linen" || value === "mist" || value === "graphite" || value === "blush";

  const findDuplicateId = (items: unknown[]) => {
    const seen = new Set<string>();
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const id = typeof (item as Record<string, unknown>).id === "string" ? ((item as Record<string, unknown>).id as string).trim() : "";
      if (!id) continue;
      if (seen.has(id)) return id;
      seen.add(id);
    }
    return null;
  };

  const duplicateGroupId = findDuplicateId(myGroups);
  if (duplicateGroupId) return `myGroups 存在重複 id: ${duplicateGroupId}`;
  const duplicateRepliedId = findDuplicateId(repliedTopics);
  if (duplicateRepliedId) return `repliedTopics 存在重複 id: ${duplicateRepliedId}`;
  const duplicatePublishedId = findDuplicateId(publishedTopics);
  if (duplicatePublishedId) return `publishedTopics 存在重複 id: ${duplicatePublishedId}`;
  const duplicateActivityId = findDuplicateId(activities);
  if (duplicateActivityId) return `activities 存在重複 id: ${duplicateActivityId}`;

  if (activities.length > 0) {
    for (let index = 0; index < activities.length; index += 1) {
      const item = activities[index];
      if (!item || typeof item !== "object") return `activities[${index}] 不是物件`;
      const entry = item as Record<string, unknown>;
      if (typeof entry.id !== "string" || !entry.id.trim()) return `activities[${index}].id 缺失`;
      if (typeof entry.title !== "string" || !entry.title.trim()) return `activities[${index}].title 缺失`;
      if (typeof entry.body !== "string" || !entry.body.trim()) return `activities[${index}].body 缺失`;
      if (typeof entry.createdAt !== "string" || !entry.createdAt.trim() || !isIsoTimestamp(entry.createdAt)) {
        return `activities[${index}].createdAt 非法`;
      }
      if (!Number.isFinite(parseCheckPhoneMetricValue(entry.reactionCount))) {
        return `activities[${index}].reactionCount 非法`;
      }
      if (!Number.isFinite(parseCheckPhoneMetricValue(entry.commentCount))) {
        return `activities[${index}].commentCount 非法`;
      }
    }
  }

  for (let index = 0; index < myGroups.length; index += 1) {
    const item = myGroups[index];
    if (!item || typeof item !== "object") return `myGroups[${index}] 不是物件`;
    const entry = item as Record<string, unknown>;
    if (typeof entry.id !== "string" || !entry.id.trim()) return `myGroups[${index}].id 缺失`;
    if (typeof entry.name !== "string" || !entry.name.trim()) return `myGroups[${index}].name 缺失`;
    if (typeof entry.coverIcon !== "string" || !entry.coverIcon.trim()) return `myGroups[${index}].coverIcon 缺失`;
    if (!validTone(entry.tone)) return `myGroups[${index}].tone 非法`;
    if (!Number.isFinite(parseCheckPhoneMetricValue(entry.memberCount))) {
      return `myGroups[${index}].memberCount 非法`;
    }
    if (typeof entry.latestUpdate !== "string" || !entry.latestUpdate.trim()) return `myGroups[${index}].latestUpdate 缺失`;
    if (typeof entry.updatedAt !== "string" || !entry.updatedAt.trim() || !isIsoTimestamp(entry.updatedAt)) {
      return `myGroups[${index}].updatedAt 非法`;
    }
  }

  const inspectTopic = (items: unknown[], label: "repliedTopics" | "publishedTopics") => {
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (!item || typeof item !== "object") return `${label}[${index}] 不是物件`;
      const entry = item as Record<string, unknown>;
      if (typeof entry.id !== "string" || !entry.id.trim()) return `${label}[${index}].id 缺失`;
      if (typeof entry.groupName !== "string" || !entry.groupName.trim()) return `${label}[${index}].groupName 缺失`;
      if (typeof entry.title !== "string" || !entry.title.trim()) return `${label}[${index}].title 缺失`;
      if (typeof entry.authorName !== "string" || !entry.authorName.trim()) return `${label}[${index}].authorName 缺失`;
      if (typeof entry.body !== "string" || !entry.body.trim()) return `${label}[${index}].body 缺失`;
      if (typeof entry.createdAt !== "string" || !entry.createdAt.trim() || !isIsoTimestamp(entry.createdAt)) {
        return `${label}[${index}].createdAt 非法`;
      }
      if (!Number.isFinite(parseCheckPhoneMetricValue(entry.likeCount))) {
        return `${label}[${index}].likeCount 非法`;
      }
      if (!Number.isFinite(parseCheckPhoneMetricValue(entry.saveCount))) {
        return `${label}[${index}].saveCount 非法`;
      }
      if (!Number.isFinite(parseCheckPhoneMetricValue(entry.repostCount))) {
        return `${label}[${index}].repostCount 非法`;
      }
      if (!Array.isArray(entry.comments)) return `${label}[${index}].comments 缺失`;
      const commentIds = new Set<string>();
      for (let commentIndex = 0; commentIndex < entry.comments.length; commentIndex += 1) {
        const comment = entry.comments[commentIndex];
        if (!comment || typeof comment !== "object") return `${label}[${index}].comments[${commentIndex}] 不是物件`;
        const commentEntry = comment as Record<string, unknown>;
        const commentId = typeof commentEntry.id === "string" ? commentEntry.id.trim() : "";
        if (!commentId) return `${label}[${index}].comments[${commentIndex}].id 缺失`;
        if (commentIds.has(commentId)) return `${label}[${index}].comments 存在重複 id: ${commentId}`;
        commentIds.add(commentId);
        if (typeof commentEntry.authorName !== "string" || !commentEntry.authorName.trim()) {
          return `${label}[${index}].comments[${commentIndex}].authorName 缺失`;
        }
        if (typeof commentEntry.text !== "string" || !commentEntry.text.trim()) {
          return `${label}[${index}].comments[${commentIndex}].text 缺失`;
        }
        if (typeof commentEntry.createdAt !== "string" || !commentEntry.createdAt.trim() || !isIsoTimestamp(commentEntry.createdAt)) {
          return `${label}[${index}].comments[${commentIndex}].createdAt 非法`;
        }
        if (
          commentEntry.replyTo !== undefined &&
          (typeof commentEntry.replyTo !== "string" || !commentEntry.replyTo.trim())
        ) {
          return `${label}[${index}].comments[${commentIndex}].replyTo 非法`;
        }
      }
    }
    return null;
  };

  const repliedIssue = inspectTopic(repliedTopics, "repliedTopics");
  if (repliedIssue) return repliedIssue;
  const publishedIssue = inspectTopic(publishedTopics, "publishedTopics");
  if (publishedIssue) return publishedIssue;

  return "結構存在欄位缺失、列舉非法或重複 id";
}

function deriveXiaohongshuTone(index: number): CheckPhoneXiaohongshuPayload["homeNotes"][number]["tone"] {
  const tones: CheckPhoneXiaohongshuPayload["homeNotes"][number]["tone"][] = ["ivory", "mist", "blush", "graphite"];
  return tones[index % tones.length] ?? "ivory";
}

function parseSocialComments(fields: Record<string, string>, itemId: string): Array<{ id: string; authorName: string; text: string; replyTo?: string; replyToCommentId?: string }> {
  const commentNumbers = Object.keys(fields)
    .map((key) => key.match(/^評論(\d+)作者$/)?.[1])
    .filter(Boolean)
    .map(Number)
    .sort((a, b) => a - b);
  const availableNumbers = new Set(commentNumbers.filter((number) => fields[`評論${number}內容`]?.trim()));
  return commentNumbers.map((number) => {
    const replyTarget = (fields[`評論${number}回覆物件`] || "").trim();
    const replyTargetNumber = parseReplyTargetNumber(replyTarget);
    const replyToCommentId =
      Number.isFinite(replyTargetNumber) && replyTargetNumber > 0 && replyTargetNumber < number && availableNumbers.has(replyTargetNumber)
        ? `${itemId}_comment_${replyTargetNumber}`
        : undefined;
    return {
      id: `${itemId}_comment_${number}`,
      authorName: fields[`評論${number}作者`] || "",
      text: fields[`評論${number}內容`] || "",
      replyTo: fields[`評論${number}回覆`] || undefined,
      replyToCommentId,
    };
  });
}

function parseSocialThreadMessages(
  fields: Record<string, string>,
  threadId: string,
): Array<{ id: string; authorName: string; text: string; timeLabel: string; direction: "incoming" | "outgoing" }> {
  return Object.keys(fields)
    .map((key) => key.match(/^訊息(\d+)作者$/)?.[1])
    .filter(Boolean)
    .map(Number)
    .sort((a, b) => a - b)
    .map((number) => {
      const direction = fields[`訊息${number}方向`] === "outgoing" ? "outgoing" : "incoming";
      return {
        id: `${threadId}_message_${number}`,
        authorName: fields[`訊息${number}作者`] || "",
        text: fields[`訊息${number}正文`] || "",
        timeLabel: fields[`訊息${number}時間`] || "",
        direction,
      };
    });
}

function parseXiaohongshuNoteFields(
  fields: Record<string, string>,
  id: string,
  index: number,
): CheckPhoneXiaohongshuPayload["homeNotes"][number] {
  return {
    id,
    authorName: fields["作者"] || "",
    title: fields["標題"] || "",
    body: fields["正文"] || "",
    ...(fields["影片描述"] ? { videoDescription: fields["影片描述"] } : {}),
    coverIcon: fields["圖示"] || "",
    tone: deriveXiaohongshuTone(index),
    likeCount: parseXiaohongshuMetric(fields["點贊"]),
    commentCount: parseXiaohongshuMetric(fields["評論數"]),
    saveCount: parseXiaohongshuMetric(fields["收藏"]),
    liked: parseBlockBoolean(fields["已贊"]),
    saved: parseBlockBoolean(fields["已收藏"]),
    tags: parseBlockList(fields["標籤"]).slice(0, 4),
    comments: parseSocialComments(fields, id),
  };
}

function parseXiaohongshuThreadType(typeValue?: string, tagLabel?: string): CheckPhoneXiaohongshuPayload["messageThreads"][number]["type"] {
  const raw = (typeValue || "").trim().toLowerCase();
  if (raw === "group" || raw === "群聊" || raw === "群" || raw === "小組" || raw.includes("group")) return "group";
  if (raw === "direct" || raw === "私信" || raw === "單聊" || raw.includes("direct")) return "direct";
  return (tagLabel || "").includes("群") ? "group" : "direct";
}

function parseXiaohongshuBlockPayload(text: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const firstSection = source.search(checkPhoneHeadingPattern());
  const profileFields = parseTakeoutTaggedFields(firstSection >= 0 ? source.slice(0, firstSection).trim() : source);
  const homeNotes = extractTopLevelTaggedBlocks(source, "首頁筆記").map((entry, index) =>
    parseXiaohongshuNoteFields(entry.fields, `home_note_${entry.order}`, index),
  );
  const videoNotes = extractTopLevelTaggedBlocks(source, "影片筆記").map((entry, index) =>
    parseXiaohongshuNoteFields(entry.fields, `video_note_${entry.order}`, index + homeNotes.length),
  );
  const myNotes = extractTopLevelTaggedBlocks(source, "我的筆記").map((entry, index) =>
    parseXiaohongshuNoteFields(entry.fields, `my_note_${entry.order}`, index + homeNotes.length + videoNotes.length),
  );
  const messageThreads = extractTopLevelTaggedBlocks(source, "訊息").map((entry) => {
    const type = parseXiaohongshuThreadType(entry.fields["型別"], entry.fields["標籤"]);
    const messages = parseSocialThreadMessages(entry.fields, `xhs_thread_${entry.order}`);
    const lastMessage = messages[messages.length - 1];
    return {
      id: `xhs_thread_${entry.order}`,
      name: entry.fields["名稱"] || "",
      type,
      unread: lastMessage?.direction === "incoming",
      tagLabel: entry.fields["標籤"] || (type === "group" ? "群聊" : "私信"),
      messages,
    };
  });

  if (homeNotes.length + videoNotes.length + myNotes.length + messageThreads.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到小紅書塊" };
  }

  return {
    parsed: {
      profile: {
        name: profileFields["暱稱"] || "",
        bio: profileFields["簡介"] || "",
        followingCount: parseXiaohongshuMetric(profileFields["關注"]),
        followerCount: parseXiaohongshuMetric(profileFields["粉絲"]),
        likedAndSavedCount: parseXiaohongshuMetric(profileFields["贊藏"]),
      },
      messageOverview: {
        likesAndSavesCount: parseBlockInteger(profileFields["贊藏通知"]),
        newFollowersCount: parseBlockInteger(profileFields["新增關注"]),
        commentsAndMentionsCount: parseBlockInteger(profileFields["評論提及"]),
      },
      homeNotes,
      videoNotes,
      myNotes,
      messageThreads,
    },
    sanitizedCandidate: source,
    parseMode: "sanitized",
  };
}

function normalizeXiaohongshuEngagementCounts(
  likeCount: number,
  commentCount: number,
  saveCount: number,
): { likeCount: number; commentCount: number; saveCount: number } {
  const normalizedCommentCount = Math.max(0, Math.round(commentCount));
  const normalizedLikeCount = Math.max(0, Math.round(likeCount));
  const normalizedSaveCount = Math.max(0, Math.round(saveCount));
  const hasLargeCommentGap =
    normalizedCommentCount > 0 &&
    (
      normalizedLikeCount * 3 < normalizedCommentCount ||
      normalizedSaveCount * 3 < normalizedCommentCount
    );

  if (!hasLargeCommentGap) {
    return {
      likeCount: normalizedLikeCount,
      commentCount: normalizedCommentCount,
      saveCount: normalizedSaveCount,
    };
  }

  // 只補太低的那一個，寫得合理的照原樣
  const repair = (count: number) => (count * 3 < normalizedCommentCount ? normalizedCommentCount * 5 : count);
  return {
    likeCount: repair(normalizedLikeCount),
    commentCount: normalizedCommentCount,
    saveCount: repair(normalizedSaveCount),
  };
}

function parseXiaohongshuMetric(value: unknown): number {
  return parseCheckPhoneMetricInteger(value);
}

function repairXiaohongshuProfileCounts(counts: {
  followingCount: number;
  followerCount: number;
  likedAndSavedCount: number;
}): {
  followingCount: number;
  followerCount: number;
  likedAndSavedCount: number;
} {
  const written = (count: number) => (Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0);
  let followingCount = written(counts.followingCount);
  let followerCount = written(counts.followerCount);
  let likedAndSavedCount = written(counts.likedAndSavedCount);
  const minValidCount = 10;
  // 三個都有寫而且都很小，是新帳號，不是漏寫
  if (Object.values(counts).every((count) => Number.isFinite(count) && count < minValidCount)) {
    return { followingCount, followerCount, likedAndSavedCount };
  }

  for (let index = 0; index < 2; index += 1) {
    if (followingCount < minValidCount) {
      followingCount = Math.max(minValidCount, Math.round((followerCount * 0.12 + likedAndSavedCount * 0.006) / 2));
    }
    if (followerCount < minValidCount) {
      followerCount = Math.max(minValidCount, Math.round((followingCount * 8 + likedAndSavedCount / 12) / 2));
    }
    if (likedAndSavedCount < minValidCount) {
      likedAndSavedCount = Math.max(minValidCount, Math.round((followerCount * 18 + followingCount * 40) / 2));
    }
  }

  return { followingCount, followerCount, likedAndSavedCount };
}

function normalizeXiaohongshuPayload(payload: unknown, characterName = ""): CheckPhoneXiaohongshuPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;

  const normalizeComment = (item: unknown) => {
    if (!item || typeof item !== "object") return null;
    const comment = item as Record<string, unknown>;
    const id = typeof comment.id === "string" && comment.id.trim() ? comment.id.trim() : "";
    const authorName = typeof comment.authorName === "string" ? comment.authorName.trim() : "";
    const text = typeof comment.text === "string" ? comment.text.trim() : "";
    const replyTo = typeof comment.replyTo === "string" && comment.replyTo.trim() ? comment.replyTo.trim() : undefined;
    const replyToCommentId =
      typeof comment.replyToCommentId === "string" && comment.replyToCommentId.trim() ? comment.replyToCommentId.trim() : undefined;
    if (!id || !text) return null;
    return { id, authorName, text, replyTo, replyToCommentId };
  };

  const normalizeNote = (item: unknown) => {
    if (!item || typeof item !== "object") return null;
    const note = item as Record<string, unknown>;
    const id = typeof note.id === "string" && note.id.trim() ? note.id.trim() : "";
    const authorName = typeof note.authorName === "string" ? note.authorName.trim() : "";
    const title = typeof note.title === "string" ? note.title.trim() : "";
    const body = typeof note.body === "string" ? note.body.trim() : "";
    const videoDescription =
      typeof note.videoDescription === "string" ? note.videoDescription.trim() : "";
    const coverIcon = typeof note.coverIcon === "string" ? note.coverIcon.trim() : "";
    const tone = note.tone;
    const normalizedTone =
      tone === "ivory" || tone === "mist" || tone === "blush" || tone === "graphite"
        ? tone
        : "ivory";
    const likeCountRaw = parseCheckPhoneMetricValue(note.likeCount);
    const commentCountRaw = parseCheckPhoneMetricValue(note.commentCount);
    const saveCountRaw = parseCheckPhoneMetricValue(note.saveCount);
    const likeCount = Number.isFinite(likeCountRaw) ? likeCountRaw : 0;
    const commentCount = Number.isFinite(commentCountRaw) ? commentCountRaw : 0;
    const saveCount = Number.isFinite(saveCountRaw) ? saveCountRaw : 0;
    const tags = (Array.isArray(note.tags) ? note.tags : [])
      .map((entry) => String(entry).trim())
      .filter(Boolean)
      .slice(0, 4);
    const comments = (Array.isArray(note.comments) ? note.comments : [])
      .map((entry) => normalizeComment(entry))
      .filter(Boolean) as CheckPhoneXiaohongshuPayload["homeNotes"][number]["comments"];
    if (!id || !title) {
      return null;
    }
    const engagementCounts = normalizeXiaohongshuEngagementCounts(likeCount, commentCount, saveCount);
    return {
      id,
      authorName,
      title,
      body,
      ...(videoDescription ? { videoDescription } : {}),
      coverIcon,
      tone: normalizedTone,
      likeCount: engagementCounts.likeCount,
      commentCount: Math.max(engagementCounts.commentCount, comments.length),
      saveCount: engagementCounts.saveCount,
      liked: note.liked === true,
      saved: note.saved === true,
      tags,
      comments: comments.slice(0, 10),
    };
  };

  const normalizeThreadMessage = (item: unknown) => {
    if (!item || typeof item !== "object") return null;
    const message = item as Record<string, unknown>;
    const id = typeof message.id === "string" && message.id.trim() ? message.id.trim() : "";
    const authorName = typeof message.authorName === "string" ? message.authorName.trim() : "";
    const text = typeof message.text === "string" ? message.text.trim() : "";
    const timeLabel = typeof message.timeLabel === "string" ? message.timeLabel.trim() : "";
    const direction =
      message.direction === "incoming" || message.direction === "outgoing"
        ? message.direction
        : "incoming";
    if (!id || !text) return null;
    return { id, authorName, text, timeLabel, direction };
  };

  const normalizeThread = (item: unknown) => {
    if (!item || typeof item !== "object") return null;
    const thread = item as Record<string, unknown>;
    const id = typeof thread.id === "string" && thread.id.trim() ? thread.id.trim() : "";
    const name = typeof thread.name === "string" ? thread.name.trim() : "";
    const type = parseXiaohongshuThreadType(
      typeof thread.type === "string" ? thread.type : undefined,
      typeof thread.tagLabel === "string" ? thread.tagLabel : undefined,
    );
    const tagLabel = typeof thread.tagLabel === "string" && thread.tagLabel.trim() ? thread.tagLabel.trim() : (type === "group" ? "群聊" : "私信");
    const messages = (Array.isArray(thread.messages) ? thread.messages : [])
      .map((entry) => normalizeThreadMessage(entry))
      .filter(Boolean) as CheckPhoneXiaohongshuPayload["messageThreads"][number]["messages"];
    if (!id || !name) return null;
    const unread = messages[messages.length - 1]?.direction === "incoming";
    // 未讀看的是最後一則，太長時留最新的
    return { id, name, type, unread, tagLabel, messages: messages.slice(-10) };
  };

  const profileRaw = record.profile && typeof record.profile === "object" ? record.profile as Record<string, unknown> : null;
  const profileName = typeof profileRaw?.name === "string" ? profileRaw.name.trim() : "";
  const handle = typeof profileRaw?.handle === "string" ? profileRaw.handle.trim() : "";
  const bio = typeof profileRaw?.bio === "string" ? profileRaw.bio.trim() : "";
  const followingCountRaw = profileRaw ? parseXiaohongshuMetric(profileRaw.followingCount) : NaN;
  const followerCountRaw = profileRaw ? parseXiaohongshuMetric(profileRaw.followerCount) : NaN;
  const likedAndSavedCountRaw =
    profileRaw ? parseXiaohongshuMetric(profileRaw.likedAndSavedCount) : NaN;

  const homeNotes = (Array.isArray(record.homeNotes) ? record.homeNotes : Array.isArray(record.discoverNotes) ? record.discoverNotes : [])
    .map((entry) => normalizeNote(entry))
    .filter(Boolean) as CheckPhoneXiaohongshuPayload["homeNotes"];
  const videoNotes = (Array.isArray(record.videoNotes) ? record.videoNotes : Array.isArray(record.videos) ? record.videos : [])
    .map((entry) => normalizeNote(entry))
    .filter(Boolean) as CheckPhoneXiaohongshuPayload["videoNotes"];
  const myNotes = (Array.isArray(record.myNotes) ? record.myNotes : Array.isArray(record.notes) ? record.notes : [])
    .map((entry) => normalizeNote(entry))
    .filter(Boolean) as CheckPhoneXiaohongshuPayload["myNotes"];
  const messageThreads = (Array.isArray(record.messageThreads) ? record.messageThreads : Array.isArray(record.threads) ? record.threads : [])
    .map((entry) => normalizeThread(entry))
    .filter(Boolean) as CheckPhoneXiaohongshuPayload["messageThreads"];

  const overviewRaw = record.messageOverview && typeof record.messageOverview === "object"
    ? record.messageOverview as Record<string, unknown>
    : record.messageStats && typeof record.messageStats === "object"
      ? record.messageStats as Record<string, unknown>
      : null;
  const likesAndSavesCount = overviewRaw
    ? (parseCheckPhoneMetricValue(overviewRaw.likesAndSavesCount))
    : NaN;
  const newFollowersCount = overviewRaw
    ? (parseCheckPhoneMetricValue(overviewRaw.newFollowersCount))
    : NaN;
  const commentsAndMentionsCount = overviewRaw
    ? (parseCheckPhoneMetricValue(overviewRaw.commentsAndMentionsCount))
    : NaN;

  const dedupeById = <Item extends { id: string }>(items: Item[]): Item[] => {
    const seen = new Set<string>();
    return items.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  };
  const uniqueHomeNotes = dedupeById(homeNotes);
  const uniqueVideoNotes = dedupeById(videoNotes);
  const uniqueMyNotes = dedupeById(myNotes);
  const uniqueMessageThreads = dedupeById(messageThreads);
  if (uniqueHomeNotes.length + uniqueVideoNotes.length + uniqueMyNotes.length + uniqueMessageThreads.length === 0) return null;
  const profileCounts = repairXiaohongshuProfileCounts({
    followingCount: followingCountRaw,
    followerCount: followerCountRaw,
    likedAndSavedCount: likedAndSavedCountRaw,
  });
  const replaceCharacterName = (name: string) => {
    const trimmed = name.trim();
    return characterName.trim() && trimmed === characterName.trim() ? profileName || name : name;
  };
  const replaceNoteAuthors = (notes: CheckPhoneXiaohongshuPayload["homeNotes"]): CheckPhoneXiaohongshuPayload["homeNotes"] =>
    notes.map((note) => ({
      ...note,
      authorName: replaceCharacterName(note.authorName),
      comments: note.comments.map((comment) => ({
        ...comment,
        authorName: replaceCharacterName(comment.authorName),
      })),
    }));
  const replaceThreadAuthors = (threads: CheckPhoneXiaohongshuPayload["messageThreads"]): CheckPhoneXiaohongshuPayload["messageThreads"] =>
    threads.map((thread) => ({
      ...thread,
      name: replaceCharacterName(thread.name),
      messages: thread.messages.map((message) => ({
        ...message,
        authorName: replaceCharacterName(message.authorName),
      })),
    }));

  return {
    headerTitle: "小紅書",
    headerSubtitle: "發現今日靈感",
    profile: {
      name: profileName,
      ...(handle ? { handle } : {}),
      bio,
      followingCount: profileCounts.followingCount,
      followerCount: profileCounts.followerCount,
      likedAndSavedCount: profileCounts.likedAndSavedCount,
    },
    homeNotes: replaceNoteAuthors(uniqueHomeNotes.slice(0, 14)),
    videoNotes: replaceNoteAuthors(uniqueVideoNotes.slice(0, 12)),
    myNotes: replaceNoteAuthors(uniqueMyNotes.slice(0, 12)),
    messageOverview: {
      likesAndSavesCount: Number.isFinite(likesAndSavesCount) ? Math.max(0, Math.round(likesAndSavesCount)) : 0,
      newFollowersCount: Number.isFinite(newFollowersCount) ? Math.max(0, Math.round(newFollowersCount)) : 0,
      commentsAndMentionsCount: Number.isFinite(commentsAndMentionsCount) ? Math.max(0, Math.round(commentsAndMentionsCount)) : 0,
    },
    messageThreads: replaceThreadAuthors(uniqueMessageThreads.slice(0, 8)),
  };
}

function deriveWeiboTone(index: number): CheckPhoneWeiboPayload["homePosts"][number]["tone"] {
  const tones: CheckPhoneWeiboPayload["homePosts"][number]["tone"][] = ["ivory", "mist", "graphite", "blush"];
  return tones[index % tones.length] ?? "ivory";
}

function parseWeiboPostFields(
  fields: Record<string, string>,
  id: string,
  index: number,
): CheckPhoneWeiboPayload["homePosts"][number] {
  return {
    id,
    authorName: fields["作者"] || "",
    authorBadge: fields["身份"] || "",
    body: fields["正文"] || "",
    mediaIcon: fields["圖示"] || "",
    tone: deriveWeiboTone(index),
    repostCount: parseBlockInteger(fields["轉發"]),
    commentCount: parseBlockInteger(fields["評論數"]),
    likeCount: parseBlockInteger(fields["點贊"]),
    comments: parseSocialComments(fields, id),
  };
}

function parseWeiboBlockPayload(text: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const firstSection = source.search(checkPhoneHeadingPattern());
  const profileFields = parseTakeoutTaggedFields(firstSection >= 0 ? source.slice(0, firstSection).trim() : source);
  const homePosts = [...extractTopLevelTaggedBlocks(source, "首頁Threads"), ...extractTopLevelTaggedBlocks(source, "首頁微博")].map((entry, index) =>
    parseWeiboPostFields(entry.fields, `home_post_${entry.order}`, index),
  );
  const trendingTopics = [...extractTopLevelTaggedBlocks(source, "熱門話題"), ...extractTopLevelTaggedBlocks(source, "熱搜")].map((entry) => ({
    id: `trend_${entry.order}`,
    title: entry.fields["標題"] || "",
    heatLabel: entry.fields["熱度"] || "",
    summary: entry.fields["摘要"] || "",
    relatedPostIds: [],
  }));
  const messageThreads = extractTopLevelTaggedBlocks(source, "訊息").map((entry) => {
    const type = entry.fields["型別"] === "group" ? "group" : "direct";
    return {
      id: `weibo_thread_${entry.order}`,
      name: entry.fields["名稱"] || "",
      type,
      unread: parseBlockBoolean(entry.fields["未讀"]),
      tagLabel: entry.fields["標籤"] || (type === "group" ? "群聊" : "私訊"),
      messages: parseSocialThreadMessages(entry.fields, `weibo_thread_${entry.order}`),
    };
  });
  const myPosts = [...extractTopLevelTaggedBlocks(source, "我的Threads"), ...extractTopLevelTaggedBlocks(source, "我的微博")].map((entry, index) =>
    parseWeiboPostFields(entry.fields, `my_post_${entry.order}`, index + homePosts.length),
  );

  if (homePosts.length + trendingTopics.length + messageThreads.length + myPosts.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到 Threads 內容" };
  }

  const mentionsCount = parseBlockInteger(profileFields["提及通知"]);
  const commentsCount = parseBlockInteger(profileFields["評論通知"]);
  const likesCount = parseBlockInteger(profileFields["點贊通知"]);

  return {
    parsed: {
      profile: {
        name: profileFields["暱稱"] || "",
        handle: profileFields["帳號"] || "",
        bio: profileFields["簡介"] || "",
        followingCount: parseBlockInteger(profileFields["追蹤"] || profileFields["關注"]),
        followerCount: parseBlockInteger(profileFields["粉絲"]),
        likedTotal: parseBlockInteger(profileFields["獲贊"]),
      },
      messageOverview: {
        mentionsCount: Number.isFinite(mentionsCount) ? mentionsCount : 0,
        commentsCount: Number.isFinite(commentsCount) ? commentsCount : 0,
        likesCount: Number.isFinite(likesCount) ? likesCount : 0,
      },
      homePosts,
      trendingTopics,
      messageThreads,
      myPosts,
    },
    sanitizedCandidate: source,
    parseMode: "sanitized",
  };
}

function normalizeWeiboPayload(payload: unknown, characterName?: string): CheckPhoneWeiboPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const characterDisplayName = characterName?.trim() ?? "";
  let weiboProfileName = "";
  const normalizeWeiboName = (value: string): string => {
    const trimmed = value.trim();
    return characterDisplayName && weiboProfileName && trimmed === characterDisplayName ? weiboProfileName : trimmed;
  };

  const dedupeKeepFirst = <Item extends { id: string }>(items: Item[]): Item[] => {
    const seen = new Set<string>();
    return items.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  };

  const normalizeComment = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const authorName = typeof item.authorName === "string" ? normalizeWeiboName(item.authorName) : "";
    const text = typeof item.text === "string" ? item.text.trim() : "";
    const replyTo = typeof item.replyTo === "string" && item.replyTo.trim() ? normalizeWeiboName(item.replyTo) : undefined;
    const replyToCommentId =
      typeof item.replyToCommentId === "string" && item.replyToCommentId.trim() ? item.replyToCommentId.trim() : undefined;
    if (!id || !text) return null;
    return { id, authorName, text, replyTo, replyToCommentId };
  };

  const normalizePost = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const authorName = typeof item.authorName === "string" ? normalizeWeiboName(item.authorName) : "";
    const authorBadge = typeof item.authorBadge === "string" ? item.authorBadge.trim() : "";
    const body = typeof item.body === "string" ? item.body.trim() : "";
    const mediaIcon = typeof item.mediaIcon === "string" ? item.mediaIcon.trim() : "";
    const tone =
      item.tone === "ivory" || item.tone === "mist" || item.tone === "graphite" || item.tone === "blush"
        ? item.tone
        : "ivory";
    const repostCountRaw = parseCheckPhoneMetricValue(item.repostCount);
    const commentCountRaw = parseCheckPhoneMetricValue(item.commentCount);
    const likeCountRaw = parseCheckPhoneMetricValue(item.likeCount);
    const repostCount = Number.isFinite(repostCountRaw) ? Math.max(0, Math.round(repostCountRaw)) : 0;
    const commentCount = Number.isFinite(commentCountRaw) ? Math.max(0, Math.round(commentCountRaw)) : 0;
    const likeCount = Number.isFinite(likeCountRaw) ? Math.max(0, Math.round(likeCountRaw)) : 0;
    const comments = (Array.isArray(item.comments) ? item.comments : [])
      .map((comment) => normalizeComment(comment))
      .filter(Boolean) as CheckPhoneWeiboPayload["homePosts"][number]["comments"];
    if (!id || !body) {
      return null;
    }
    return {
      id,
      authorName,
      authorBadge,
      body,
      mediaIcon,
      tone,
      repostCount,
      commentCount: Math.max(commentCount, comments.length),
      likeCount,
      comments: comments.slice(0, 8),
    };
  };

  const normalizeTopic = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const heatLabel = typeof item.heatLabel === "string" ? item.heatLabel.trim() : "";
    const summary = typeof item.summary === "string" ? item.summary.trim() : "";
    const relatedPostIds = (Array.isArray(item.relatedPostIds) ? item.relatedPostIds : [])
      .map((value) => String(value).trim())
      .filter(Boolean)
      .slice(0, 6);
    if (!id || !title) return null;
    return {
      id,
      title,
      heatLabel,
      summary,
      relatedPostIds,
    };
  };

  const normalizeThreadMessage = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const authorName = typeof item.authorName === "string" ? normalizeWeiboName(item.authorName) : "";
    const text = typeof item.text === "string" ? item.text.trim() : "";
    const timeLabel = typeof item.timeLabel === "string" ? item.timeLabel.trim() : "";
    const direction = item.direction === "incoming" || item.direction === "outgoing" ? item.direction : "incoming";
    if (!id || !text) return null;
    return { id, authorName, text, timeLabel, direction };
  };

  const normalizeThread = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const name = typeof item.name === "string" ? normalizeWeiboName(item.name) : "";
    const type = item.type === "direct" || item.type === "group" ? item.type : "direct";
    const tagLabel = typeof item.tagLabel === "string" && item.tagLabel.trim() ? item.tagLabel.trim() : type === "group" ? "群聊" : "私訊";
    const messages = (Array.isArray(item.messages) ? item.messages : [])
      .map((message) => normalizeThreadMessage(message))
      .filter(Boolean) as CheckPhoneWeiboPayload["messageThreads"][number]["messages"];
    if (!id || !name) return null;
    return {
      id,
      name,
      type,
      unread: item.unread === true,
      tagLabel,
      messages: messages.slice(-10),
    };
  };

  const profileRaw = record.profile && typeof record.profile === "object" ? record.profile as Record<string, unknown> : null;
  const name = typeof profileRaw?.name === "string" ? profileRaw.name.trim() : "";
  const handle = typeof profileRaw?.handle === "string" ? profileRaw.handle.trim() : "";
  const bio = typeof profileRaw?.bio === "string" ? profileRaw.bio.trim() : "";
  const followingCountRaw = parseCheckPhoneMetricValue(profileRaw?.followingCount);
  const followerCountRaw = parseCheckPhoneMetricValue(profileRaw?.followerCount);
  const likedTotalRaw = parseCheckPhoneMetricValue(profileRaw?.likedTotal);
  const followingCount = Number.isFinite(followingCountRaw) ? Math.max(0, Math.round(followingCountRaw)) : 0;
  const followerCount = Number.isFinite(followerCountRaw) ? Math.max(0, Math.round(followerCountRaw)) : 0;
  const likedTotal = Number.isFinite(likedTotalRaw) ? Math.max(0, Math.round(likedTotalRaw)) : 0;
  weiboProfileName = name;

  const homePosts = dedupeKeepFirst((Array.isArray(record.homePosts) ? record.homePosts : Array.isArray(record.feedPosts) ? record.feedPosts : [])
    .map((post) => normalizePost(post))
    .filter(Boolean) as CheckPhoneWeiboPayload["homePosts"]);
  const myPosts = dedupeKeepFirst((Array.isArray(record.myPosts) ? record.myPosts : Array.isArray(record.profilePosts) ? record.profilePosts : [])
    .map((post) => normalizePost(post))
    .filter(Boolean) as CheckPhoneWeiboPayload["myPosts"]);
  const trendingTopics = dedupeKeepFirst((Array.isArray(record.trendingTopics) ? record.trendingTopics : Array.isArray(record.hotTopics) ? record.hotTopics : [])
    .map((topic) => normalizeTopic(topic))
    .filter(Boolean) as CheckPhoneWeiboPayload["trendingTopics"]);
  const messageThreads = dedupeKeepFirst((Array.isArray(record.messageThreads) ? record.messageThreads : Array.isArray(record.threads) ? record.threads : [])
    .map((thread) => normalizeThread(thread))
    .filter(Boolean) as CheckPhoneWeiboPayload["messageThreads"]);
  if (homePosts.length + myPosts.length + trendingTopics.length + messageThreads.length === 0) return null;

  const overviewRaw = record.messageOverview && typeof record.messageOverview === "object"
    ? record.messageOverview as Record<string, unknown>
    : null;
  const mentionsCount = overviewRaw
    ? (parseCheckPhoneMetricValue(overviewRaw.mentionsCount))
    : NaN;
  const commentsCount = overviewRaw
    ? (parseCheckPhoneMetricValue(overviewRaw.commentsCount))
    : NaN;
  const likesCount = overviewRaw
    ? (parseCheckPhoneMetricValue(overviewRaw.likesCount))
    : NaN;

  const normalizedTrendingTopics = trendingTopics
    .slice(0, 12)
    .map((topic, index) => ({
      ...topic,
      rank: index + 1,
    }));

  return {
    headerTitle: "Threads",
    headerSubtitle: "今天也在重新整理的話題",
    profile: {
      name,
      handle,
      bio,
      followingCount,
      followerCount,
      likedTotal,
    },
    homePosts: homePosts.slice(0, 14),
    trendingTopics: normalizedTrendingTopics,
    messageOverview: {
      mentionsCount: Number.isFinite(mentionsCount) ? Math.max(0, Math.round(mentionsCount)) : 0,
      commentsCount: Number.isFinite(commentsCount) ? Math.max(0, Math.round(commentsCount)) : 0,
      likesCount: Number.isFinite(likesCount) ? Math.max(0, Math.round(likesCount)) : 0,
    },
    messageThreads: messageThreads.slice(0, 8),
    myPosts: myPosts.slice(0, 10),
  };
}

function deriveReadingTone(seed: string): CheckPhoneReadingPayload["currentBooks"][number]["tone"] {
  const tones: CheckPhoneReadingPayload["currentBooks"][number]["tone"][] = ["linen", "mist", "graphite"];
  const hash = Array.from(seed).reduce((total, char) => total + char.charCodeAt(0), 0);
  return tones[hash % tones.length] ?? "linen";
}

function parseReadingBookFields(
  fields: Record<string, string>,
  id: string,
  index: number,
): CheckPhoneReadingPayload["currentBooks"][number] {
  const title = fields["書名"] || "";
  const author = fields["作者"] || "";
  return {
    id,
    title,
    author,
    coverIcon: fields["圖示"] || "",
    tone: deriveReadingTone(`${id}:${title}:${author}:${index}`),
    status: fields["狀態"] as CheckPhoneReadingPayload["currentBooks"][number]["status"],
    progressLabel: fields["進度"] || "",
    summary: fields["簡介"] || "",
    tags: parseBlockList(fields["標籤"]).slice(0, 4),
  };
}

function parseReadingBlockPayload(text: string): PhoneBlockParseResult {
  const source = normalizeCheckPhoneSource(text);
  if (!source) return { parsed: null, sanitizedCandidate: "", parseMode: "failed", parseError: "LLM 返回為空" };

  const firstSection = source.search(checkPhoneHeadingPattern());
  const profileFields = parseTakeoutTaggedFields(firstSection >= 0 ? source.slice(0, firstSection).trim() : source);
  const currentBooks = extractTopLevelTaggedBlocks(source, "在讀").map((entry, index) =>
    parseReadingBookFields(entry.fields, `current_book_${entry.order}`, index),
  );
  const libraryBooks = extractTopLevelTaggedBlocks(source, "書架").map((entry, index) =>
    parseReadingBookFields(entry.fields, `library_book_${entry.order}`, index + currentBooks.length),
  );

  // 模型在書摘裡常多寫書名號或空格，照原字比對會對不上、整條消失
  const bookTitleKey = (title: string) => title.replace(/[《》〈〉「」『』“”"'\s]/g, "").toLowerCase();
  const bookTitleToId = new Map<string, string>();
  const allBooks = [...currentBooks, ...libraryBooks];
  for (const book of allBooks) {
    if (book.title && !bookTitleToId.has(bookTitleKey(book.title))) bookTitleToId.set(bookTitleKey(book.title), book.id);
  }
  const findBookId = (title: string) =>
    allBooks.find((book) => title && book.title === title)?.id || bookTitleToId.get(bookTitleKey(title)) || "";

  const highlights = extractTopLevelTaggedBlocks(source, "書摘").map((entry) => ({
    id: `highlight_${entry.order}`,
    bookId: findBookId(entry.fields["書名"] || ""),
    quote: entry.fields["摘錄"] || "",
    chapterLabel: entry.fields["章節"] || "",
    note: entry.fields["註記"] || "",
  }));
  const notes = extractTopLevelTaggedBlocks(source, "筆記").map((entry) => ({
    id: `reading_note_${entry.order}`,
    bookId: findBookId(entry.fields["書名"] || ""),
    title: entry.fields["標題"] || "",
    body: entry.fields["正文"] || "",
    updatedLabel: entry.fields["時間"] || "",
  }));

  if (currentBooks.length + libraryBooks.length + highlights.length + notes.length === 0) {
    return { parsed: null, sanitizedCandidate: source, parseMode: "failed", parseError: "未找到閱讀塊" };
  }

  return {
    parsed: {
      profile: {
        status: profileFields["閱讀狀態"] || "最近的閱讀痕跡",
        updatedLabel: profileFields["落款時間"] || profileFields["時間"] || "",
      },
      currentBooks,
      libraryBooks,
      highlights,
      notes,
    },
    sanitizedCandidate: source,
    parseMode: "sanitized",
  };
}

function normalizeReadingPayload(payload: unknown): CheckPhoneReadingPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;

  const dedupeKeepFirst = <Item extends { id: string }>(items: Item[]): Item[] => {
    const seen = new Set<string>();
    return items.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  };

  const profileRaw = record.profile && typeof record.profile === "object" ? record.profile as Record<string, unknown> : null;
  const profileStatus =
    typeof profileRaw?.status === "string" && profileRaw.status.trim()
      ? profileRaw.status.trim()
      : typeof profileRaw?.summary === "string" && profileRaw.summary.trim()
        ? profileRaw.summary.trim()
        : "最近的閱讀痕跡";
  const profileUpdatedLabel =
    typeof profileRaw?.updatedLabel === "string" && profileRaw.updatedLabel.trim()
      ? profileRaw.updatedLabel.trim()
      : "";

  const normalizeBook = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const author = typeof item.author === "string" ? item.author.trim() : "";
    const coverIcon = typeof item.coverIcon === "string" ? item.coverIcon.trim() : "";
    const tone = typeof item.tone === "string" && ["linen", "mist", "graphite"].includes(item.tone) ? item.tone as "linen" | "mist" | "graphite" : deriveReadingTone(id || title);
    const status = typeof item.status === "string" && ["reading", "finished", "wishlist", "paused"].includes(item.status) ? item.status as "reading" | "finished" | "wishlist" | "paused" : "reading";
    const progressLabel = typeof item.progressLabel === "string" ? item.progressLabel.trim() : "";
    const summary = typeof item.summary === "string" ? item.summary.trim() : "";
    const tags = Array.isArray(item.tags) ? item.tags.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 4) : [];
    if (!id || !title) return null;
    return { id, title, author, coverIcon, tone, status, progressLabel, summary, tags };
  };

  const normalizeHighlight = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const bookId = typeof item.bookId === "string" ? item.bookId.trim() : "";
    const quote = typeof item.quote === "string" ? item.quote.trim() : "";
    const chapterLabel = typeof item.chapterLabel === "string" ? item.chapterLabel.trim() : "";
    const note = typeof item.note === "string" ? item.note.trim() : "";
    if (!id || !bookId || !quote) return null;
    return { id, bookId, quote, chapterLabel, note };
  };

  const normalizeNote = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return null;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const bookId = typeof item.bookId === "string" ? item.bookId.trim() : "";
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const body = typeof item.body === "string" ? item.body.trim() : "";
    const updatedLabel = typeof item.updatedLabel === "string" ? item.updatedLabel.trim() : "";
    if (!id || !bookId || !title || !body) return null;
    return { id, bookId, title, body, updatedLabel };
  };

  const currentBooks = dedupeKeepFirst((Array.isArray(record.currentBooks) ? record.currentBooks : Array.isArray(record.readingNow) ? record.readingNow : [])
    .map(normalizeBook)
    .filter(Boolean) as CheckPhoneReadingPayload["currentBooks"]);
  const libraryBooks = dedupeKeepFirst((Array.isArray(record.libraryBooks) ? record.libraryBooks : Array.isArray(record.bookshelf) ? record.bookshelf : Array.isArray(record.shelfBooks) ? record.shelfBooks : [])
    .map(normalizeBook)
    .filter(Boolean) as CheckPhoneReadingPayload["libraryBooks"]);
  const highlights = dedupeKeepFirst((Array.isArray(record.highlights) ? record.highlights : Array.isArray(record.quotes) ? record.quotes : [])
    .map(normalizeHighlight)
    .filter(Boolean) as CheckPhoneReadingPayload["highlights"]);
  const notes = dedupeKeepFirst((Array.isArray(record.notes) ? record.notes : Array.isArray(record.readingNotes) ? record.readingNotes : [])
    .map(normalizeNote)
    .filter(Boolean) as CheckPhoneReadingPayload["notes"]);

  const validBookIds = new Set([...currentBooks, ...libraryBooks].map((book) => book.id));
  if (validBookIds.size === 0) return null;
  const linkedHighlights = highlights.filter((item) => validBookIds.has(item.bookId)).slice(0, 14);
  const linkedNotes = notes.filter((item) => validBookIds.has(item.bookId)).slice(0, 10);
  const linkedBookIds = [...linkedHighlights, ...linkedNotes].map((item) => item.bookId);

  return {
    headerTitle: "閱讀",
    headerSubtitle: "慢一點，讀進去",
    profile: {
      status: profileStatus,
      updatedLabel: profileUpdatedLabel,
    },
    currentBooks: keepLinked(currentBooks, 4, linkedBookIds),
    highlights: linkedHighlights,
    libraryBooks: keepLinked(libraryBooks, 16, linkedBookIds),
    notes: linkedNotes,
  };
}

export async function generateCheckPhoneXiaohongshu(
  characterId: string,
  previousPayload?: CheckPhoneXiaohongshuPayload | null,
  previousUpdatedAt?: string,
): Promise<{
  payload: CheckPhoneXiaohongshuPayload | null;
  summary: string;
  error?: string;
  debugRawOutput?: string;
  debugParseMode?: "sanitized" | "failed";
  debugParseError?: string;
  debugNormalizeError?: string;
}> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "xiaohongshu", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const characterName = loadCharacters().find((item) => item.id === characterId)?.name;
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName },
      { skipOutputRegex: true, appId: "checkphone_xiaohongshu" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, parseMode, parseError } = parseXiaohongshuBlockPayload(rawOutput);
    const normalized = normalizeXiaohongshuPayload(parsed, characterName);
    if (!normalized) {
      return {
        payload: null,
        summary: "",
        error: "無法解析小紅書內容",
        debugRawOutput: rawOutput,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
        debugNormalizeError: parsed ? "結構存在欄位缺失或格式非法" : undefined,
      };
    }
    return {
      payload: normalized,
      summary: formatSnapshotSummary(normalized),
      debugParseMode: parseMode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

export async function generateCheckPhoneWeibo(
  characterId: string,
  previousPayload?: CheckPhoneWeiboPayload | null,
  previousUpdatedAt?: string,
): Promise<{ payload: CheckPhoneWeiboPayload | null; summary: string; error?: string; debugRawOutput?: string; debugParseMode?: "raw" | "sanitized" | "failed"; debugParseError?: string; debugNormalizeError?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "", debugParseMode: "failed" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "weibo", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_weibo" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, parseMode, parseError } = parseWeiboBlockPayload(rawOutput);
    const characterName = loadCharacters().find((item) => item.id === characterId)?.name;
    const normalized = normalizeWeiboPayload(parsed, characterName);
    if (!normalized) {
      const debugNormalizeError = parsed ? diagnoseWeiboNormalizeFailure(parsed) : undefined;
      return {
        payload: null,
        summary: "",
        error: "無法解析 Threads 內容",
        debugRawOutput: rawOutput,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
        debugNormalizeError,
      };
    }
    return {
      payload: normalized,
      summary: formatSnapshotSummary(normalized),
      debugParseMode: parseMode,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

function diagnoseWeiboNormalizeFailure(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "頂層不是物件";
  const record = payload as Record<string, unknown>;

  const profileRaw = record.profile && typeof record.profile === "object" ? (record.profile as Record<string, unknown>) : null;
  if (!profileRaw) return "缺少 profile 物件";
  if (typeof profileRaw.name !== "string" || !profileRaw.name.trim()) return "profile.name 缺失";
  if (typeof profileRaw.handle !== "string" || !profileRaw.handle.trim()) return "profile.handle 缺失";
  if (typeof profileRaw.bio !== "string" || !profileRaw.bio.trim()) return "profile.bio 缺失";
  if (!Number.isFinite(parseCheckPhoneMetricValue(profileRaw.followingCount))) {
    return "profile.followingCount 非法";
  }
  if (!Number.isFinite(parseCheckPhoneMetricValue(profileRaw.followerCount))) {
    return "profile.followerCount 非法";
  }
  if (!Number.isFinite(parseCheckPhoneMetricValue(profileRaw.likedTotal))) {
    return "profile.likedTotal 非法";
  }

  const homePosts = Array.isArray(record.homePosts) ? record.homePosts : Array.isArray(record.feedPosts) ? record.feedPosts : [];
  const myPosts = Array.isArray(record.myPosts) ? record.myPosts : Array.isArray(record.profilePosts) ? record.profilePosts : [];
  const trendingTopics = Array.isArray(record.trendingTopics) ? record.trendingTopics : Array.isArray(record.hotTopics) ? record.hotTopics : [];
  const messageThreads = Array.isArray(record.messageThreads) ? record.messageThreads : Array.isArray(record.threads) ? record.threads : [];

  const overviewRaw = record.messageOverview && typeof record.messageOverview === "object" ? (record.messageOverview as Record<string, unknown>) : null;
  if (!overviewRaw) return "缺少 messageOverview";
  if (!Number.isFinite(parseCheckPhoneMetricValue(overviewRaw.mentionsCount))) {
    return "messageOverview.mentionsCount 非法";
  }
  if (!Number.isFinite(parseCheckPhoneMetricValue(overviewRaw.commentsCount))) {
    return "messageOverview.commentsCount 非法";
  }
  if (!Number.isFinite(parseCheckPhoneMetricValue(overviewRaw.likesCount))) {
    return "messageOverview.likesCount 非法";
  }

  return "結構存在欄位缺失、列舉非法或重複 id";
}

export async function generateCheckPhoneReading(
  characterId: string,
  previousPayload?: CheckPhoneReadingPayload | null,
  previousUpdatedAt?: string,
): Promise<{ payload: CheckPhoneReadingPayload | null; summary: string; error?: string; debugRawOutput?: string; debugSanitizedOutput?: string; debugParseMode?: "raw" | "sanitized" | "failed"; debugParseError?: string }> {
  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { payload: null, summary: "", error: missingApiMessage(), debugRawOutput: "" };

  try {
    const messages = await buildCheckPhoneAppMessages(characterId, "reading", preset, worldBooks, regexes, {
      snapshotSummary: previousPayload ? formatSnapshotSummary(previousPayload) : "",
      lastRefreshAt: previousUpdatedAt ?? "",
    });
    const rawOutput = await requestPhoneText(
      Boolean(previousPayload),
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName: loadCharacters().find((item) => item.id === characterId)?.name },
      { skipOutputRegex: true, appId: "checkphone_reading" },
    );

    if (!rawOutput?.trim()) return { payload: null, summary: "", error: "LLM 返回為空", debugRawOutput: rawOutput ?? "", debugParseMode: "failed" };
    const { parsed, sanitizedCandidate, parseMode, parseError } = parseReadingBlockPayload(rawOutput);
    const normalized = normalizeReadingPayload(parsed);
    if (!normalized) {
      return {
        payload: null,
        summary: "",
        error: "無法解析閱讀內容",
        debugRawOutput: rawOutput ?? "",
        debugSanitizedOutput: parseMode === "failed" ? sanitizedCandidate : undefined,
        debugParseMode: parseMode,
        debugParseError: parseError || undefined,
      };
    }
    return {
      payload: normalized,
      summary: formatSnapshotSummary(normalized),
      debugSanitizedOutput: parseMode === "sanitized" ? sanitizedCandidate : undefined,
      debugParseMode: parseMode,
      debugParseError: parseError || undefined,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "生成失敗";
    return { payload: null, summary: "", error: message, debugRawOutput: "", debugParseMode: "failed", debugParseError: message };
  }
}

type CheckPhoneBatchItem = {
  appId: CheckPhoneAppId;
  payload: unknown | null;
  summary: string;
  error?: string;
};

/** 一個應用的內容壞到解析出錯，不能連累同一次拿到的其他應用 */
function parseCheckPhoneBatchAppOutput(appId: CheckPhoneAppId, rawOutput: string, characterId: string, characterName: string): CheckPhoneBatchItem {
  try {
    return readCheckPhoneBatchAppOutput(appId, rawOutput, characterId, characterName);
  } catch (error) {
    console.warn("[CheckPhone] parse failed:", appId, error);
    return { appId, payload: null, summary: "", error: `無法解析${checkPhoneUiLabel(CHECKPHONE_APP_SPECS[appId].label)}內容` };
  }
}

function readCheckPhoneBatchAppOutput(
  appId: CheckPhoneAppId,
  rawOutput: string,
  characterId: string,
  characterName: string,
): CheckPhoneBatchItem {
  let parsed: unknown = null;
  let payload: unknown | null = null;

  switch (appId) {
    case "notes":
      parsed = parseNotesBlockPayload(rawOutput).parsed;
      payload = normalizeNotesPayload(parsed);
      break;
    case "email":
      parsed = parseEmailBlockPayload(rawOutput).parsed;
      payload = normalizeEmailPayload(parsed);
      break;
    case "takeout":
      parsed = parseTakeoutBlockPayload(rawOutput).parsed;
      payload = normalizeTakeoutPayload(parsed);
      break;
    case "telegram":
      parsed = parseTelegramBlockPayload(rawOutput).parsed;
      payload = normalizeTelegramPayload(parsed);
      break;
    case "steam":
      parsed = parseSteamBlockPayload(rawOutput).parsed;
      payload = normalizeSteamPayload(parsed);
      break;
    case "reddit":
      parsed = parseRedditBlockPayload(rawOutput).parsed;
      payload = normalizeRedditPayload(parsed);
      break;
    case "x":
      parsed = parseXBlockPayload(rawOutput).parsed;
      payload = normalizeXPayload(parsed, characterName);
      break;
    case "youtube":
      parsed = parseYoutubeBlockPayload(rawOutput).parsed;
      payload = normalizeYoutubePayload(parsed);
      break;
    case "bilibili":
      parsed = parseBilibiliBlockPayload(rawOutput).parsed;
      payload = normalizeBilibiliPayload(parsed);
      break;
    case "douyin":
      parsed = parseDouyinBlockPayload(rawOutput).parsed;
      payload = normalizeDouyinPayload(parsed, characterName);
      break;
    case "instagram":
      parsed = parseInstagramBlockPayload(rawOutput).parsed;
      payload = normalizeInstagramPayload(parsed);
      break;
    case "messages":
      parsed = parseMessagesBlockPayload(rawOutput).parsed;
      payload = normalizeMessagesPayload(parsed);
      break;
    case "browser":
      parsed = parseBrowserBlockPayload(rawOutput).parsed;
      payload = normalizeBrowserPayload(parsed);
      break;
    case "photos":
      parsed = parsePhotosBlockPayload(rawOutput).parsed;
      payload = normalizePhotosPayload(parsed);
      break;
    case "chat": {
      parsed = parseChatBlockPayload(rawOutput, characterName).parsed;
      const supplemental = normalizeChatPayload(parsed);
      const merged = supplemental ? mergeChatPayload(buildRealCheckPhoneChatPayload(characterId), supplemental, characterId) : null;
      payload = merged && hasChatSupplement(merged) ? merged : null;
      break;
    }
    case "assets":
      parsed = parseAssetsBlockPayload(rawOutput).parsed;
      payload = normalizeAssetsPayload(parsed);
      break;
    case "phone":
      parsed = parsePhoneBlockPayload(rawOutput).parsed;
      payload = normalizePhonePayload(parsed);
      break;
    case "shopping":
      parsed = parseShoppingBlockPayload(rawOutput).parsed;
      payload = normalizeShoppingPayload(parsed);
      break;
    case "music":
      parsed = parseMusicBlockPayload(rawOutput).parsed;
      payload = normalizeMusicPayload(parsed);
      break;
    case "douban":
      parsed = parseDoubanBlockPayload(rawOutput).parsed;
      payload = normalizeDoubanPayload(parsed);
      break;
    case "xiaohongshu":
      parsed = parseXiaohongshuBlockPayload(rawOutput).parsed;
      payload = normalizeXiaohongshuPayload(parsed, characterName);
      break;
    case "weibo":
      parsed = parseWeiboBlockPayload(rawOutput).parsed;
      payload = normalizeWeiboPayload(parsed, characterName);
      break;
    case "reading":
      parsed = parseReadingBlockPayload(rawOutput).parsed;
      payload = normalizeReadingPayload(parsed);
      break;
  }

  return payload
    ? { appId, payload, summary: formatSnapshotSummary(payload, appId) }
    : { appId, payload: null, summary: "", error: `無法解析${checkPhoneUiLabel(CHECKPHONE_APP_SPECS[appId].label)}內容` };
}

/**
 * One request generates up to four app payloads. Each app keeps its existing
 * prompt contract and parser; only the network/model round trip is shared.
 * 按一次就是一次呼叫：被截斷或漏掉的應用不自己補跑，畫面會說是哪幾個，由她決定要不要單獨重試。
 */
export async function generateCheckPhoneAppBatch(
  characterId: string,
  requestedAppIds: CheckPhoneAppId[],
): Promise<{ items: CheckPhoneBatchItem[]; error?: string; debugRawOutput?: string }> {
  const appIds = uniqueAppIds(requestedAppIds).slice(0, 4);
  if (appIds.length === 0) return { items: [], error: "請至少選擇一個應用" };

  const { apiConfig, preset, worldBooks, regexes } = resolveCheckPhoneConfigs(characterId);
  if (!apiConfig) return { items: [], error: missingApiMessage() };

  try {
    const snapshots = await Promise.all(appIds.map((appId) => loadPhoneSnapshot(characterId, appId)));
    // 送出前才組：上次快照裡已經收回、隱藏的不再帶出去
    const buildSnapshotSummary = () => {
      const parts = snapshots.map((snapshot, index) => {
        const appId = appIds[index];
        const summary = !snapshot?.payload ? "" : formatSnapshotSummary(
          appId === "chat" ? recheckCheckPhoneChatPayload(characterId, snapshot.payload as CheckPhoneChatPayload) : snapshot.payload, appId);
        return summary ? `[${checkPhoneUiLabel(CHECKPHONE_APP_SPECS[appId].label)}上次快照]\n${summary}` : "";
      });
      // 聊天在批次裡時也要附上真實聊天資料（提示詞說有給）。
      const real = appIds.includes("chat") ? formatRealChatSnapshotForPrompt(buildRealCheckPhoneChatPayload(characterId)) : "";
      return [real, ...parts].filter(Boolean).join("\n\n");
    };
    const messages = await buildCheckPhoneAppMessages(characterId, appIds[0], preset, worldBooks, regexes, {
      snapshotSummary: buildSnapshotSummary,
      lastRefreshAt: snapshots.map((snapshot) => snapshot?.updatedAt || "").filter(Boolean).sort(compareTime).at(-1) || "",
      batchAppIds: appIds,
      firstTimeAppIds: appIds.filter((_id, index) => !snapshots[index]?.payload),
    });
    const characterName = loadCharacters().find((item) => item.id === characterId)?.name ?? "";
    /** 只收到一半，或只回了外殼，原本又有內容：不換掉 */
    const keepOld = (item: CheckPhoneBatchItem, halfDone: boolean): CheckPhoneBatchItem => {
      const old = snapshots[appIds.indexOf(item.appId)]?.payload;
      return old && item.payload && (halfDone || wouldEmptyOutPhone(item.appId, item.payload, old))
        ? { appId: item.appId, payload: null, summary: "", error: PHONE_KEPT_OLD }
        : item;
    };
    let finish: string | undefined;
    const rawOutput = await sendLLMRequest(
      apiConfig,
      preset,
      messages,
      regexes,
      { characterName },
      { skipOutputRegex: true, appId: "checkphone_batch", onFinishReason: (reason) => { finish = reason; } },
    );
    noticeLlmCut(finish, "checkphone_batch");
    const cut = Boolean(llmCutReason(finish));
    if (!rawOutput?.trim()) return { items: [], error: "LLM 返回為空", debugRawOutput: rawOutput ?? "" };

    if (appIds.length === 1) {
      return {
        items: [keepOld(parseCheckPhoneBatchAppOutput(appIds[0], rawOutput, characterId, characterName), cut)],
        debugRawOutput: rawOutput,
      };
    }

    // 輸出被截斷時最後一段沒有 <<<END_APP>>>：先試著解析截到的內容。
    const { sections } = splitCheckPhoneBatchOutput(rawOutput, appIds);
    const items = appIds.map((appId): CheckPhoneBatchItem => {
      const section = sections.get(appId);
      if (!section?.text) {
        return { appId, payload: null, summary: "", error: `回應缺少${checkPhoneUiLabel(CHECKPHONE_APP_SPECS[appId].label)}段落` };
      }
      const item = parseCheckPhoneBatchAppOutput(appId, section.text, characterId, characterName);
      return item.payload || section.complete
        ? keepOld(item, !section.complete && (cut || !finish))
        : { ...item, error: `${checkPhoneUiLabel(CHECKPHONE_APP_SPECS[appId].label)}內容被截斷` };
    });
    return { items, debugRawOutput: rawOutput };
  } catch (error) {
    const message = error instanceof Error ? error.message : "批次生成失敗";
    return { items: [], error: message, debugRawOutput: "" };
  }
}
