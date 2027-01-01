import { tidyWording } from "./prompt-wording";
import { withChatTone } from "./tone-rule";
import { serverErrorText } from "./server-error-text";
import { settleSessionMemory } from "./chat-memory-settle";
import { dropCrossWorldMoneyParts } from "./real-world/money";
import type { ChatMessage, ChatSession } from "./chat-storage";
import {
  createOrGetSession,
  CHAT_MESSAGES_DELETED_EVENT,
  CHAT_MESSAGE_PUSHED_EVENT,
  CHAT_RESPONSE_BATCH_REPLACED_EVENT,
  getLatestCharacterStateValues,
  hydrateChatStorage,
  isChatStorageHydrated,
  loadChatAppSettings,
  loadChatContacts,
  loadChatMessages,
  loadChatSessions,
  resolveVisionImagePromptLimit,
  reindexSessionMessageOrdersByTime,
  upsertImportedChatMessage,
} from "./chat-storage";
import { loadCharacters, withoutSignatureImage } from "./character-storage";
import type { Character } from "./character-types";
import {
  loadApiConfigs,
  loadBindingConfig,
  loadImageGenerationSettings,
  loadPresets,
  loadRegexes,
  loadVoiceConfigs,
  loadWorldBooks,
  resolveBinding,
  resolveUserIdentity,
  ensureSettingsStorageHydrated,
} from "./settings-storage";
import type {
  ApiConfig,
  BindingSlot,
  PresetConfig,
  RegexConfig,
  VoiceApiConfig,
  WorldBookConfig,
} from "./settings-types";
import { loadMemoryConfig, loadMemoryEntries } from "./memory-storage";
import type { MemoryConfig, MemoryEntry } from "./memory-types";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { quietFor } from "./rested-text";
import { MEMORY_USE_NOTE, formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { prepareShortTermContext, type RecentBlock, type UnifiedRecentItem } from "./short-term-assembler";
import { retractedSeen } from "./retracted-messages";
import { applyEditRegex, assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { MacroEngine } from "./macro-engine";
import {
  appendEmptyGenerateGuardMessage,
  appendPrivateChatTail,
  applyVisionImagePromptLimit,
  buildCharacterGroupTopicText,
  buildChatBilingualInstruction,
  buildMusicCloudMacro,
  buildMusicLocalMacro,
  buildOfflineBilingualInstruction,
  buildPrivateChatRealWorldParts,
  PRIVATE_CHAT_TAIL_TIMED_KEYS,
  privateChatCurrentSchedule,
  privateChatTimeContextText,
  renderPrivateChatTailSection,
  type PrivateChatTailContext,
  type TalkHints,
  type PrivateChatTailKey,
} from "./chat-engine";
import { isAiSelfCharacter } from "./real-world/prompt";
import { resolveCharacterEra } from "./real-world/era";
import { resolvePromptTimeAware } from "./prompt-time";
import type { CharacterTimeContext } from "./character-time";
import { nativeToolProtocolForConfig } from "./llm-provider-adapter";
import { stripHallucinatedTimestamps } from "./api-helpers";
import { getEnabledTools } from "./tool-storage";
import { getCustomStickerExample, getCustomStickerNames, resolveCustomStickerMap } from "./custom-sticker-storage";
import { getChatImageFromIndexedDB } from "./chat-asset-storage";
import { buildCalendarScheduleMarker } from "./calendar-storage";
import { withRecentTogether } from "./schedule-together";
import { characterWeekStart } from "./char-routine";
import { buildCharacterTimeContext } from "./character-time";
import { isNeteaseConfigured } from "./music-service";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { getWeixinCloudDeployedAt } from "./cloud-deploy-status";
import {
  isCloudBackupConfigured,
  loadCloudBackupConfig,
  normalizeBackupUrl,
  CLOUD_BACKUP_BUCKET,
  type CloudBackupConfig,
} from "./cloud-backup/config";
import { ensureBucket, getObject, listObjects, putObject, removeObject } from "./cloud-backup/storage-client";
import type { WeixinBotConfig } from "./weixin-storage";
import { loadWeixinBots } from "./weixin-storage";
import { HIDDEN_ENTRIES_CHANGED_EVENT, filterActiveWorldBooks } from "./worldbook-groups";
import { parseAIResponse } from "./rich-message-parser";
import { callLines, dropCallFormats } from "./char-calls";
import { mayVoiceOnHisOwn, voiceOnlyWhenAsked } from "./voice-sometimes";
import { SEND_RULES_EVENT } from "./auto-api-pause";
import { getStatusRegionConfig, isCustomStatusRegionActive } from "./chat-status-region";

const WEIXIN_CLOUD_CONFIG_KEY = "weixin_cloud_sync_config_v1";
const WEIXIN_CLOUD_PREFIX = "weixin-cloud";
const WEIXIN_CLOUD_INDEX_PATH = `${WEIXIN_CLOUD_PREFIX}/index.json`;
const WEIXIN_CLOUD_HISTORY_SLOT_TOKEN = "__AI_PHONE_WEIXIN_CLOUD_HISTORY_SLOT_V1__";
/** v2 深度哨兵：__AI_PHONE_WX_SLOT_D<d>__ 標記「距離歷史底部 d 條」的位置 */
const WEIXIN_CLOUD_DEPTH_SLOT_PREFIX = "__AI_PHONE_WX_SLOT_D";
/** 歷史起點哨兵：把「同步時已烘焙的歷史」從結構塊裡切出來，深度注入才能插回它內部 */
const WEIXIN_CLOUD_HISTORY_HEAD_TOKEN = "__AI_PHONE_WX_SLOT_HEAD__";
/** 哨兵條數上限：深度再大也沒有實際意義，且每個哨兵都會佔一條歷史位 */
const WEIXIN_CLOUD_MAX_DEPTH_SLOTS = 48;
const WEIXIN_CLOUD_CHAT_APP_TAGS = ["chat", "text"];
const DEFAULT_MESSAGE_LIMIT = 80;
const REALTIME_PULL_INTERVAL_MS = 8000;
const LOCAL_UPLOAD_FLUSH_DELAY_MS = 500;
const RUNTIME_CONFIG_SYNC_DEBOUNCE_MS = 3000;
const RUNTIME_AUTO_SYNC_THROTTLE_MS = 60 * 60 * 1000;

registerKvMigration(WEIXIN_CLOUD_CONFIG_KEY);

export type WeixinCloudSyncConfig = {
  enabled: boolean;
  lastSyncedAt?: string;
  lastRuntimePackagePath?: string;
};

export type WeixinCloudRuntimeSnapshot = {
  format: "ai-phone-weixin-runtime";
  version: 1;
  promptEngineVersion: 2;
  createdAt: string;
  source: {
    app: "ai-phone";
    appId: "chat";
    appTags: string[];
    promptBuilder: "buildChatPromptMessages";
    note: string;
  };
  bot: WeixinBotConfig;
  character: Character;
  session: ChatSession;
  messages: ChatMessage[];
  bindingSlot: BindingSlot;
  apiConfig: ApiConfig;
  voiceConfig: VoiceApiConfig | null;
  preset: PresetConfig | null;
  worldBooks: WorldBookConfig[];
  regexes: RegexConfig[];
  userIdentity: ReturnType<typeof resolveUserIdentity>;
  memoryConfig: MemoryConfig;
  memories: MemoryEntry[];
  chatAppSettings: ReturnType<typeof loadChatAppSettings>;
  promptContext: WeixinCloudPromptContext;
  stats: {
    messageCount: number;
    memoryCount: number;
    worldBookCount: number;
    regexGroupCount: number;
  };
};

export type WeixinCloudPromptContext = {
  appId: "chat";
  appTags?: string[];
  promptHistory: ChatMessage[];
  llmMessages: LLMMessage[];
  promptTemplate?: WeixinCloudPromptTemplate;
  recentBlocks: RecentBlock[];
  unifiedRecentItems: UnifiedRecentItem[];
  worldBookActivationContext: string;
  initialStateValues: ReturnType<typeof getLatestCharacterStateValues>;
  longTermMemories: string;
  coreMemories: string;
  scheduleSummary: string;
  currentSchedule: string;
  customStickerNames: string;
  customStickerExample: string;
  customStickerMap?: Record<string, string>;
  imageGeneration?: WeixinCloudImageGenerationContext;
  musicLocal: string;
  musicCloud: string;
  musicOnlineHint: string;
  tools: string;
  chatBilingualInstruction: string;
  offlineBilingualInstruction: string;
  offlineSummaryTag: string;
  enableVision: boolean;
  /** 雲端助手是否傳送媒體回覆（生圖/表情包/語音卡）；核心模組按此開關執行 */
  mediaReply?: boolean;
  /** false：他不能自己傳語音，助手收到回覆後擋下來（她開口要的照傳） */
  voiceOnHisOwn?: boolean;
  timeAware: boolean;
  /**
   * 使用者裝置時區（IANA）。雲函式跑在 UTC，不下發這個欄位的話它給微信訊息打的
   * 時間戳會比執行包裡烘焙的小手機歷史時間戳整整差幾個時區，同一段提示詞裡出現
   * 兩套鍾——既讓模型看到時間跳變，也更容易照著編時間戳。
   */
  promptTimeZone?: string;
  /** 與小手機 getPromptTimestampOptionsForTimeContext 對齊：角色時區與系統時區有差異時才帶時區名 */
  promptTimestampIncludeZone?: boolean;
  nativeToolHistory: boolean;
  /** 開頭的時間行與組裝用的「現在」（同步那一刻；有此刻段時只寫日期，助手到點再換成當天） */
  timeContext?: CharacterTimeContext;
  promptNow?: number;
  /** 私聊後段：和小手機私聊同一套（chat-engine 的 appendPrivateChatTail） */
  privateChatTail?: WeixinCloudPrivateChatTail;
};

/**
 * 私聊後段（聊天紀錄之後、緊貼最新訊息）。parts 照小手機的順序排：同步那一刻就定了的段落直接是文字，
 * 會隨時間或最新幾則聊天改變的段落（此刻、心情、接續…）只留名字，由 nowSlots 按回覆當下的時段填進去。
 */
export type WeixinCloudPrivateChatTail = {
  parts: Array<{ content: string } | { anchor: PrivateChatTailKey }>;
  nowSlots?: WeixinCloudNowSlots;
};

/**
 * 預先算好的「之後每個時段」版本：從 startAt 起每 stepMinutes 分鐘一格、共 count 格，每格都用小手機同一套函式
 * 以那個時刻為「現在」算出來。助手挑回覆當下所在的那一格，不在雲端重寫任何提示詞邏輯。
 * 文字以「行」去重：lines 是行字典，texts 是每段內容（行索引，以換行接起來）。
 * fresh＝她隔了一陣子才傳來（間隔從同步時最後一則聊天算起）；ongoing＝微信上正聊著（剛有一來一往）。
 * swaps：開頭的日期行、當前日程這類寫在前段的字，到點換成那一格的值（needle 是同步時寫進去的原字）。
 */
export type WeixinCloudNowSlots = {
  version: 1;
  startAt: string;
  stepMinutes: number;
  count: number;
  keys: PrivateChatTailKey[];
  lines: string[];
  texts: number[][];
  fresh: number[][][];
  ongoing: number[][][];
  swaps: Array<{ needle: string; values: number[] }>;
};

export type WeixinCloudImageGenerationContext = {
  enabled: boolean;
  requestMode: "direct" | "server";
  apiKey: string;
  baseUrl: string;
  model: string;
  size: string;
  quality: string;
  extraPrompt: string;
  referenceImageDataUrl?: string;
  referenceUpdatedAt?: number;
};

/**
 * 輕量提示詞模板：助手拿它 + 新微信訊息拼出完整提示詞，不需要在雲端跑一遍組裝器。
 *
 * v1 只有 before/after 兩段，切分點是歷史末尾的單個 slot——深度注入（世界書
 * position=4、預設 injection_position≠0）在同步那一刻就被算好位置釘進 beforeMessages，
 * 之後微信每來一條訊息，這些條目距離底部就遠一條，越聊越飄。
 *
 * v2 在歷史末尾插 maxDepth+1 個哨兵 slot，把「距離底部 d 條」這個位置切出來，
 * 助手按當前的新訊息條數重新定位。beforeMessages / afterMessages 仍按 v1 語義填好，
 * 老助手（未更新的本地包）讀到 v2 模板也能照常工作，只是恢復成 v1 的漂移行為。
 */
export type WeixinCloudPromptTemplate = {
  version: 1 | 2;
  slotToken: string;
  beforeMessages: LLMMessage[];
  afterMessages: LLMMessage[];
  baseHistoryLength: number;
  createdAt: string;
  /** v2：歷史之上的固定部分（角色卡、預設前置塊等） */
  structuralMessages?: LLMMessage[];
  /**
   * v2：同步那一刻已經烘焙好的歷史訊息，單獨成段。
   * 助手把它和新微信訊息接成一條完整歷史再算深度——否則新訊息條數少於 depth 時，
   * 注入塊沒法插回舊歷史內部，只能貼在它下面（與小手機不一致）。
   */
  bakedHistoryMessages?: LLMMessage[];
  /** v2：depth 段，助手把 messages 放到「完整歷史倒數第 depth 條」之前 */
  depthSegments?: Array<{ depth: number; messages: LLMMessage[] }>;
  /** v2：本次烘焙覆蓋到的最大深度，超過它的注入仍留在 structuralMessages 裡 */
  maxDepth?: number;
  /**
   * 私聊後段裡到點才填的段落要插在 afterMessages 的哪裡（index＝插在第幾則之前，同一處可有多段，照陣列順序）。
   * 舊助手不認這個欄位，照舊只送 afterMessages（裡面只有同步那一刻就定了的段落）。
   */
  tailAnchors?: Array<{ key: PrivateChatTailKey; index: number }>;
};

export type WeixinCloudRuntimeIndexItem = {
  botId: string;
  characterId: string;
  characterName: string;
  sessionId: string;
  path: string;
  updatedAt: string;
  messageCount: number;
  memoryCount: number;
  bytes: number;
};

export type WeixinCloudRuntimeIndex = {
  format: "ai-phone-weixin-cloud-index";
  version: 1;
  updatedAt: string;
  packages: WeixinCloudRuntimeIndexItem[];
};

export type WeixinCloudSyncResult = {
  path: string;
  bytes: number;
  snapshot: WeixinCloudRuntimeSnapshot;
};

export type WeixinCloudStoredMessage = {
  format: "ai-phone-weixin-cloud-message";
  version: 1;
  direction: "inbound" | "outbound" | "local";
  botId: string;
  characterId: string;
  sessionId: string;
  externalId: string;
  localMessageId?: string;
  receivedAt?: string;
  createdAt?: string;
  role: "user" | "assistant" | "system";
  content: string;
  /** 微信收到的圖片（已解密）在備份桶裡的儲存路徑與型別，由助手寫入 */
  imagePath?: string;
  imageMime?: string;
  raw?: unknown;
  needsReply?: boolean;
  repliedAt?: string;
  /** 離線兜底改送微信時，本輪回覆所對應的本地觸發訊息。 */
  replyAfterLocalMessageId?: string;
  replyAfterCreatedAt?: string;
  /** 同一次主動傳送被拆成多段時的穩定順序（從 0 開始）。 */
  replySequence?: number;
  /** 這條回覆實際觸發過的快捷動作標記（原文+在剝離後正文中的位置）：由助手寫入，
   *  匯入時在對應位置插入一對 tool_call/tool_notice 訊息 */
  shortcutMarker?: { text: string; insertAt: number; name: string };
  /** 舊欄位（v1 只存名稱+引數，無原文位置）：僅為相容存量雲訊息保留讀取 */
  shortcutInvocation?: { name: string; args?: Record<string, unknown> };
};

export type WeixinCloudMessagePullResult = {
  added: number;
  skipped: number;
  errors: string[];
  sessionIds: string[];
};

// ── 同步過程可見化 ──
// lib 層沒有 UI，把同步事件廣播出去，desktop-shell 掛了一個全域性小 toast 承載。
// 只報失敗：進度/成功提示（「同步中…」「已同步 N 條」）按使用者反饋全部撤掉——
// 同步本來就該無感，成功是常態不值得打擾；失敗才需要被看見，且自帶節流防刷屏。
export const WEIXIN_SYNC_TOAST_EVENT = "weixin-cloud-sync-toast";
const syncToastLastAt = new Map<string, number>();

export function emitWeixinSyncToast(
  text: string | null,
  options: { id: string; sticky?: boolean; throttleMs?: number; duration?: number },
): void {
  if (typeof window === "undefined") return;
  const throttleMs = options.throttleMs ?? 0;
  if (text !== null && throttleMs > 0) {
    const last = syncToastLastAt.get(text) ?? 0;
    if (Date.now() - last < throttleMs) {
      // 結果被節流也得把掛著的「…中」撤下來，否則常駐提示永遠不消失
      window.dispatchEvent(new CustomEvent(WEIXIN_SYNC_TOAST_EVENT, { detail: { id: options.id, text: null } }));
      return;
    }
    syncToastLastAt.set(text, Date.now());
  }
  window.dispatchEvent(new CustomEvent(WEIXIN_SYNC_TOAST_EVENT, {
    detail: { id: options.id, text, sticky: options.sticky === true, duration: options.duration ?? 2200 },
  }));
}

export type WeixinLocalAssistantConfig = {
  format: "ai-phone-weixin-local-assistant-config";
  version: 1;
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  supabaseBucket: string;
  pollIntervalSeconds: number;
};

export function loadWeixinCloudSyncConfig(): WeixinCloudSyncConfig {
  if (typeof window === "undefined") return getDefaultWeixinCloudSyncConfig();
  try {
    const raw = kvGet(WEIXIN_CLOUD_CONFIG_KEY);
    // “微信本地助手”入口被精簡後，舊的訊息同步開關不再有 UI；但它的
    // 預設 false 仍會讓已部署雲助手的裝置完全跳過雲訊息拉取。部署標記
    // 或已同步執行包都代表這條同步鏈路應當啟用，併兼容此前留下的 false。
    if (!raw) return { enabled: Boolean(getWeixinCloudDeployedAt()) };
    const parsed = JSON.parse(raw) as Partial<WeixinCloudSyncConfig>;
    const hasSyncedRuntime = typeof parsed.lastRuntimePackagePath === "string"
      && parsed.lastRuntimePackagePath.length > 0;
    return {
      enabled: parsed.enabled === true || hasSyncedRuntime || Boolean(getWeixinCloudDeployedAt()),
      lastSyncedAt: typeof parsed.lastSyncedAt === "string" ? parsed.lastSyncedAt : undefined,
      lastRuntimePackagePath: typeof parsed.lastRuntimePackagePath === "string" ? parsed.lastRuntimePackagePath : undefined,
    };
  } catch {
    return { enabled: Boolean(getWeixinCloudDeployedAt()) };
  }
}

export function saveWeixinCloudSyncConfig(config: WeixinCloudSyncConfig): void {
  if (typeof window === "undefined") return;
  kvSet(WEIXIN_CLOUD_CONFIG_KEY, JSON.stringify({
    enabled: config.enabled === true,
    lastSyncedAt: config.lastSyncedAt,
    lastRuntimePackagePath: config.lastRuntimePackagePath,
  }));
}

export function isWeixinCloudSupabaseReady(config: CloudBackupConfig = loadCloudBackupConfig()): boolean {
  return isCloudBackupConfigured(config);
}

// ---- 微信雲端助手（Supabase Edge Function 託管自動回覆） ----

const WEIXIN_CLOUD_CRON_SECRET_PATH = `${WEIXIN_CLOUD_PREFIX}/cron-secret.json`;
const WEIXIN_CLOUD_ASSISTANT_STATE_PATH = `${WEIXIN_CLOUD_PREFIX}/state/cloud-assistant.json`;

/** 使用者在 Supabase 控制台建立雲函式時必須使用的名字（決定函式 URL）。 */
export const WEIXIN_CLOUD_FUNCTION_SLUG = "weixin-assistant";
export const WEIXIN_CLOUD_CRON_JOB_NAME = "ai-phone-weixin-assistant";

export type WeixinCloudAssistantHeartbeat = {
  lastRunAt?: string;
  lastError?: string;
  polled?: number;
  received?: number;
  stored?: number;
  sent?: number;
  elapsedMs?: number;
  /** bucket = 正在使用小手機同步的最新核心；bundled = 使用函式內建版本 */
  codeSource?: string;
};

function requireCloudBackupConfig(): CloudBackupConfig {
  const config = loadCloudBackupConfig();
  if (!isCloudBackupConfigured(config)) {
    throw new Error("請先在資料管理裡設定 Supabase 雲端備份。");
  }
  return config;
}

export function buildWeixinCloudAssistantFunctionUrl(config: CloudBackupConfig = loadCloudBackupConfig()): string {
  const base = normalizeBackupUrl(config.url);
  if (!base) throw new Error("請先在資料管理裡設定 Supabase 雲端備份。");
  return `${base}/functions/v1/${WEIXIN_CLOUD_FUNCTION_SLUG}`;
}

/**
 * 換裝置重連用的部署探測：微信雲函式沒有健康檢查介面，但部署流程一定會把
 * cron 金鑰寫進備份桶（見 ensureWeixinCloudCronSecret）——桶裡有這個物件，
 * 就說明該專案部署過微信接入。
 */
export async function probeWeixinCloudDeployed(): Promise<boolean> {
  const config = requireCloudBackupConfig();
  const existing = await getObject(config, WEIXIN_CLOUD_CRON_SECRET_PATH);
  return Boolean(existing);
}

/**
 * 定時任務呼叫雲函式用的共享金鑰。雲函式沒有獨立配置入口，金鑰直接存在使用者
 * 自己的備份桶裡（雲函式用 service_role 讀同一物件做比對），小手機負責首次生成。
 */
export async function ensureWeixinCloudCronSecret(): Promise<string> {
  const config = requireCloudBackupConfig();
  await ensureBucket(config);

  const existing = await getObject(config, WEIXIN_CLOUD_CRON_SECRET_PATH);
  if (existing) {
    try {
      const parsed = JSON.parse(await existing.text()) as { token?: unknown };
      if (typeof parsed.token === "string" && parsed.token.trim().length >= 16) return parsed.token.trim();
    } catch {
      // 內容損壞則重新生成覆蓋
    }
  }

  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const token = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  await putObject(config, WEIXIN_CLOUD_CRON_SECRET_PATH, JSON.stringify({
    format: "ai-phone-weixin-cloud-cron-secret",
    version: 1,
    token,
    createdAt: new Date().toISOString(),
  }, null, 2), "application/json");
  return token;
}

/** 生成已填好使用者專案 URL 和金鑰的定時任務 SQL，貼上到 Supabase SQL Editor 即可。 */
export function buildWeixinCloudAssistantCronSql(token: string, config: CloudBackupConfig = loadCloudBackupConfig()): string {
  const functionUrl = buildWeixinCloudAssistantFunctionUrl(config);
  return `-- AI Phone 微信雲端助手定時任務：每分鐘觸發一次，雲端函式內部每 ~12 秒子輪詢微信訊息並自動回覆。
-- 回覆速度與舊的 10 秒定時基本一致，但 Edge Function 呼叫次數降到 1/6（約 4.3 萬次/月）。
-- 在 Supabase Dashboard → SQL Editor 裡整段執行；重複執行會覆蓋同名任務，可安全重跑。
-- 前提：已在 Edge Functions 裡部署名為 ${WEIXIN_CLOUD_FUNCTION_SLUG} 的雲端函式，並關閉其 JWT 校驗。

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('${WEIXIN_CLOUD_CRON_JOB_NAME}', '* * * * *', $CRON$
  select net.http_post(
    url     := '${functionUrl}',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body    := jsonb_build_object('token', '${token}', 'bucket', '${CLOUD_BACKUP_BUCKET}', 'mode', 'loop'),
    timeout_milliseconds := 8000
  );
$CRON$);

-- pg_cron 每次執行都會往 cron.job_run_details 記一行，長期不清會蠶食資料庫容量；
-- 掛一個每天清理的任務，只保留最近 3 天。
select cron.schedule('${WEIXIN_CLOUD_CRON_JOB_NAME}-cleanup', '0 3 * * *', $CRON$
  delete from cron.job_run_details where end_time < now() - interval '3 days';
$CRON$);

-- 停用雲端助手時執行：
-- select cron.unschedule('${WEIXIN_CLOUD_CRON_JOB_NAME}');
-- select cron.unschedule('${WEIXIN_CLOUD_CRON_JOB_NAME}-cleanup');
`;
}

/** 讀取雲函式每次執行後寫回的心跳狀態；null 表示雲函式從未成功執行過。 */
export async function fetchWeixinCloudAssistantHeartbeat(): Promise<WeixinCloudAssistantHeartbeat | null> {
  const config = requireCloudBackupConfig();
  const blob = await getObject(config, WEIXIN_CLOUD_ASSISTANT_STATE_PATH);
  if (!blob) return null;
  try {
    const parsed = JSON.parse(await blob.text()) as WeixinCloudAssistantHeartbeat & { format?: string };
    if (parsed?.format !== "ai-phone-weixin-cloud-assistant-state") return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * 通過 Supabase 管理 API 一鍵部署雲函式（等價於 supabase functions deploy --use-api）。
 * 需要使用者提供賬號 Access Token（supabase.com/dashboard/account/tokens 生成）；
 * token 只在本次請求中使用，不做任何持久化。部署時直接指定 verify_jwt=false，
 * 使用者無需再去函式設定裡關 JWT 開關。
 */
export async function deployWeixinCloudFunction(accessToken: string): Promise<void> {
  const config = requireCloudBackupConfig();
  const token = accessToken.trim();
  if (!token) throw new Error("請先貼上 Supabase Access Token。");

  const base = normalizeBackupUrl(config.url);
  const ref = (() => {
    try {
      return new URL(base).hostname.split(".")[0] || "";
    } catch {
      return "";
    }
  })();
  if (!ref) throw new Error("無法從雲端備份地址解析專案標識，請檢查資料管理裡的 Supabase URL。");

  const codeRes = await fetch("/weixin-local-assistant/cloud-function.mjs", { cache: "no-store" });
  if (!codeRes.ok) throw new Error("取得雲端函式程式碼失敗，請重新整理頁面重試。");
  const code = await codeRes.text();

  // 經站點服務端代理轉發（/api/weixin/deploy-function）：api.supabase.com
  // 不對第三方站點來源返回 CORS 放行頭，瀏覽器直連會被攔截，與 iLink
  // 走 /api/weixin 代理是同一類問題。token 僅透傳，服務端不儲存不記錄。
  let res: Response;
  try {
    res = await fetch("/api/weixin/deploy-function", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ref, token, code }),
    });
  } catch {
    throw new Error("連不上網站部署介面，請檢查網路後重試；也可改用下方「手動部署方式」。");
  }
  if (res.status === 502) {
    throw new Error("伺服器暫時連不上 Supabase 管理介面，請稍後重試；也可改用下方「手動部署方式」。");
  }

  if (res.status === 401) {
    throw new Error("Access Token 無效或已過期，請到 supabase.com → Account → Access Tokens 重新生成。");
  }
  if (res.status === 403) {
    throw new Error("這個 Access Token 沒有該專案的權限，請確認它來自和雲端備份同一個 Supabase 帳號。");
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`部署失敗：${serverErrorText(text.slice(0, 200), res.status)}`);
  }
}

/** 線上開啟/停用雲端定時輪詢：由雲函式直連資料庫執行 cron.schedule / cron.unschedule。 */
export async function setWeixinCloudAssistantScheduled(enabled: boolean): Promise<{ scheduled: boolean }> {
  const config = requireCloudBackupConfig();
  const token = await ensureWeixinCloudCronSecret();
  const url = buildWeixinCloudAssistantFunctionUrl(config);

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, bucket: CLOUD_BACKUP_BUCKET, action: enabled ? "enable" : "disable" }),
    });
  } catch {
    throw new Error("連不上雲端函式。請先完成①②兩步（部署 weixin-assistant 函式並關閉 JWT 校驗）。");
  }

  const data = await res.json().catch(() => null) as { ok?: boolean; scheduled?: boolean; error?: string } | null;
  if (res.status === 401) {
    throw new Error(data?.error === "invalid_token"
      ? "雲端函式金鑰不匹配，請重新部署最新的雲端函式程式碼後重試。"
      : "雲端函式拒絕訪問（401）。請在函式的 Settings 裡關掉「Verify JWT with legacy secret」（部分版本叫 Enforce JWT verification）並儲存後重試。");
  }
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `雲端函式返回 HTTP ${res.status}`);
  }
  if (typeof data.scheduled !== "boolean") {
    throw new Error("雲端函式版本較舊，不支援線上開關。請點「複製雲端函式程式碼」，到函式的 Code 標籤替換為最新程式碼重新部署；或使用「複製定時 SQL」手動操作。");
  }
  return { scheduled: data.scheduled };
}

/** 從瀏覽器直接呼叫一次雲函式，驗證部署是否成功。 */
export async function testWeixinCloudAssistantOnce(): Promise<{ ok: boolean; sent: number; error?: string }> {
  const config = requireCloudBackupConfig();
  const token = await ensureWeixinCloudCronSecret();
  const url = buildWeixinCloudAssistantFunctionUrl(config);

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // debug 同時強制全量掃描一次：手動驗證不吃「待回覆標誌」的空閒短路，
      // 保證「拉訊息 → 生成 → 回覆」全鏈路真實跑一遍。
      body: JSON.stringify({ token, bucket: CLOUD_BACKUP_BUCKET, debug: true }),
    });
  } catch {
    throw new Error("連不上雲端函式。請確認已部署名為 weixin-assistant 的 Edge Function，並已關閉該函式的 JWT 校驗。");
  }

  const data = await res.json().catch(() => null) as { ok?: boolean; sent?: number; error?: string } | null;
  if (res.status === 401) {
    throw new Error(data?.error === "invalid_token"
      ? "雲端函式金鑰不匹配，請重新複製定時 SQL 並在 SQL Editor 裡重新執行。"
      : "雲端函式拒絕訪問（401）。請在函式的 Settings 裡關掉「Verify JWT with legacy secret」（部分版本叫 Enforce JWT verification）並儲存後重試。");
  }
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `雲端函式返回 HTTP ${res.status}`);
  }
  return { ok: true, sent: Number(data.sent) || 0, error: data.error };
}

export function buildWeixinLocalAssistantConfigCode(
  options?: { pollIntervalSeconds?: number },
): string {
  const cloudConfig = loadCloudBackupConfig();
  if (!isCloudBackupConfigured(cloudConfig)) {
    throw new Error("請先在資料管理裡設定 Supabase 雲端備份。");
  }
  const payload: WeixinLocalAssistantConfig = {
    format: "ai-phone-weixin-local-assistant-config",
    version: 1,
    supabaseUrl: cloudConfig.url,
    supabaseServiceRoleKey: cloudConfig.key,
    supabaseBucket: CLOUD_BACKUP_BUCKET,
    pollIntervalSeconds: clampLocalAssistantPollInterval(options?.pollIntervalSeconds),
  };
  return encodeConfigCode(JSON.stringify(payload));
}

export async function buildWeixinCloudRuntimeSnapshot(
  botId: string,
  options?: { messageLimit?: number },
): Promise<WeixinCloudRuntimeSnapshot> {
  await Promise.all([hydrateChatStorage(), ensureSettingsStorageHydrated()]);

  const bot = loadWeixinBots().find(item => item.id === botId);
  if (!bot) throw new Error("未找到微信 Bot 設定。");
  if (!bot.botToken?.trim()) throw new Error("該微信 Bot 缺少登入 token，請重新掃碼。");

  const character = loadCharacters().map(withoutSignatureImage).find(item => item.id === bot.characterId);
  if (!character) throw new Error("該微信 Bot 綁定的角色不存在。");

  const session = createOrGetSession(character.id);
  const messageLimit = Math.max(10, Math.min(300, Math.floor(options?.messageLimit ?? DEFAULT_MESSAGE_LIMIT)));
  const messages = loadChatMessages(session.id, messageLimit)
    // 她寄信、收信的小字只給她看，不放進他讀的紀錄
    .filter(message => !(message.mediaData?.letterEvent && message.mediaType === "tool_notice"))
    .map(cloneMessageForCloud);

  const bindings = loadBindingConfig();
  const bindingSlot = resolveBinding(bindings, character.id, "chat");

  const apiConfig = bindingSlot.apiConfigId
    ? loadApiConfigs().find(item => item.id === bindingSlot.apiConfigId)
    : undefined;
  if (!apiConfig) throw new Error(`角色「${character.name}」沒有綁定可用於聊天的 API 設定。`);

  const voiceConfig = bindingSlot.voiceConfigId
    ? loadVoiceConfigs().find(item => item.id === bindingSlot.voiceConfigId) ?? null
    : null;

  const presets = loadPresets();
  const preset = bindingSlot.presetId
    ? presets.find(item => item.id === bindingSlot.presetId) ?? presets.find(item => item.builtIn) ?? null
    : presets.find(item => item.builtIn) ?? null;

  const allWorldBooks = loadWorldBooks();
  const worldBooks = filterActiveWorldBooks((bindingSlot.worldBookIds || [])
    .map(id => allWorldBooks.find(item => item.id === id))
    .filter((item): item is WorldBookConfig => Boolean(item)));

  const allRegexes = loadRegexes();
  const regexes = (bindingSlot.regexIds || [])
    .map(id => allRegexes.find(item => item.id === id))
    .filter((item): item is RegexConfig => Boolean(item));

  const memoryConfig = loadMemoryConfig();
  const memories = await loadMemoryEntries(character.id);
  const chatAppSettings = loadChatAppSettings();
  const promptContext = await buildWeixinCloudPromptContext({
    character,
    session,
    messages,
    apiConfig,
    preset,
    worldBooks,
    regexes,
    userIdentity: resolveUserIdentity(character.id, "chat"),
    memoryConfig,
    chatAppSettings,
  });

  return {
    format: "ai-phone-weixin-runtime",
    version: 1,
    promptEngineVersion: 2,
    createdAt: new Date().toISOString(),
    source: {
      app: "ai-phone",
      appId: "chat",
      appTags: ["chat", "text"],
      promptBuilder: "buildChatPromptMessages",
      note: "Cloud worker must reuse the same prompt assembly contract as the in-phone chat engine; this snapshot is only the data boundary.",
    },
    bot,
    character,
    session,
    messages,
    bindingSlot,
    apiConfig,
    voiceConfig,
    preset,
    worldBooks,
    regexes,
    userIdentity: resolveUserIdentity(character.id, "chat"),
    memoryConfig,
    memories,
    chatAppSettings,
    promptContext,
    stats: {
      messageCount: messages.length,
      memoryCount: memories.length,
      worldBookCount: worldBooks.length,
      regexGroupCount: regexes.length,
    },
  };
}

/**
 * tailMode：inline＝到點才填的段落用同步那一格的版本直接寫進去（完整提示詞、預覽用）；
 * anchors＝放佔位訊息，讓模板記下位置，助手回覆時再按當下時段填。
 */
export function buildWeixinCloudPromptMessages(
  snapshot: WeixinCloudRuntimeSnapshot,
  options?: { history?: ChatMessage[]; skipEmptyGenerateGuard?: boolean; tailMode?: "inline" | "anchors" },
): LLMMessage[] {
  const context = snapshot.promptContext;
  if (!context) {
    throw new Error("執行包缺少 promptContext，請先在小手機內重新同步執行包。");
  }
  const history = options?.history ?? context.promptHistory;
  const unifiedRecentItems = buildWeixinCloudUnifiedRecentItems(context, history);
  const messages = assemblePromptPayload({
    character: snapshot.character,
    history,
    preset: snapshot.preset,
    worldBooks: snapshot.worldBooks,
    regexes: snapshot.regexes,
    userIdentity: snapshot.userIdentity,
    appId: context.appId,
    appTags: context.appTags?.length ? context.appTags : snapshot.source?.appTags ?? WEIXIN_CLOUD_CHAT_APP_TAGS,
    initialStateValues: context.initialStateValues,
    scheduleSummary: context.scheduleSummary,
    currentSchedule: context.currentSchedule,
    coreMemories: context.coreMemories,
    longTermMemories: context.longTermMemories,
    worldBookActivationContext: buildWeixinCloudWorldBookActivationContext(context, history),
    recentBlocks: context.recentBlocks,
    unifiedRecentItems,
    customStickerNames: context.customStickerNames,
    customStickerExample: context.customStickerExample,
    musicLocal: context.musicLocal,
    musicCloud: context.musicCloud,
    musicOnlineHint: context.musicOnlineHint,
    enableVision: context.enableVision,
    timeAware: context.timeAware,
    tools: context.tools,
    chatBilingualInstruction: context.chatBilingualInstruction,
    offlineBilingualInstruction: context.offlineBilingualInstruction,
    offlineSummaryTag: context.offlineSummaryTag,
    nativeToolHistory: context.nativeToolHistory,
    ...(context.timeContext ? { timeContext: { ...context.timeContext } } : {}),
    ...(typeof context.promptNow === "number" ? { now: context.promptNow } : {}),
    // 現實世界段由私聊後段自己放（同小手機私聊），組裝器不另放本體段
    ...(context.privateChatTail ? { skipAiSelfBlock: true, skipRestedTopics: true, rulesNearLatest: true } : {}),
  });
  dropCallFormats(messages); // 微信那邊撥不了電話
  voiceOnlyWhenAsked(messages, [snapshot.character]);
  appendWeixinCloudPrivateChatTail(messages, context, options?.tailMode ?? "inline");
  tidyWording(messages, { char: snapshot.character.name, user: snapshot.userIdentity?.name || "使用者" });
  if (!options?.skipEmptyGenerateGuard) {
    appendEmptyGenerateGuardMessage(messages, snapshot.apiConfig, history);
  }
  // 模板裡夾著到點才填的佔位訊息，照後段的順序放就好；整份送出的才再確認一次在最後
  return options?.tailMode === "anchors" ? messages : withChatTone(messages);
}

export function buildWeixinCloudPromptTemplate(snapshot: WeixinCloudRuntimeSnapshot): WeixinCloudPromptTemplate {
  const context = snapshot.promptContext;
  // maxDepth + 1 個哨兵：depth=d 的注入塊（order < 歷史塊的 999）會落在 slot_{d+1}
  // 和 slot_d 之間，多插一個才能把最大深度那一檔也單獨切出來。
  const maxDepth = resolveWeixinCloudMaxInjectionDepth(snapshot);
  const slotCount = Math.min(WEIXIN_CLOUD_MAX_DEPTH_SLOTS, Math.max(2, maxDepth + 1));
  // 由深到淺追加，最後一條哨兵位於歷史最底部（depth 1）
  const slotDepths = Array.from({ length: slotCount }, (_, i) => slotCount - i);
  const slotMessage = (id: string, content: string, createdAt: string): ChatMessage => ({
    id,
    sessionId: snapshot.session.id,
    role: "system",
    content,
    status: "sent",
    createdAt,
  });
  // 短期時間線是按時間戳排序的，哨兵的時間必須壓過整條線的兩端，否則一條時間戳比
  // 同步時刻還晚的歷史訊息（時鐘偏差、匯入的舊資料）就能把哨兵擠到歷史中間，
  // 切出來的段全錯。ISO 字串按字典序即時間序；並列時按加入順序決勝，
  // 頭哨兵排在最前、深度哨兵追加在最後，所以取閉區間端點就夠。
  const timeline = [
    ...context.promptHistory.map(message => message.createdAt),
    ...context.unifiedRecentItems.map(item => item.timestamp),
    snapshot.createdAt,
  ].filter(Boolean).sort();
  const headCreatedAt = timeline[0] ?? snapshot.createdAt;
  const slotCreatedAt = timeline[timeline.length - 1] ?? snapshot.createdAt;

  const slotMessages = slotDepths.map(depth =>
    slotMessage(`weixin-cloud-history-slot-d${depth}`, depthSlotToken(depth), slotCreatedAt));

  // 歷史起點哨兵插在最前：它上面是結構塊，下面到第一個深度哨兵之間就是已烘焙的歷史。
  const headMessage = slotMessage("weixin-cloud-history-head", WEIXIN_CLOUD_HISTORY_HEAD_TOKEN, headCreatedAt);

  // 前插會把 unifiedRecentItems 裡的 historyIndex 全體錯位一位，必須同步右移，
  // 否則歷史項會指向錯誤的訊息，烘焙出來的歷史順序整個亂掉。
  const headHistory = [headMessage, ...context.promptHistory];
  const headSnapshot: WeixinCloudRuntimeSnapshot = {
    ...snapshot,
    promptContext: {
      ...context,
      promptHistory: headHistory,
      unifiedRecentItems: [
        { kind: "history", timestamp: headCreatedAt, historyIndex: 0 },
        ...context.unifiedRecentItems.map(item =>
          item.kind === "history" ? { ...item, historyIndex: item.historyIndex + 1 } : { ...item }),
      ],
    },
  };

  const templateMessages = buildWeixinCloudPromptMessages(headSnapshot, {
    history: [...headHistory, ...slotMessages],
    skipEmptyGenerateGuard: true,
    tailMode: "anchors",
  });

  const segments = splitPromptMessagesByTokens(
    templateMessages,
    [WEIXIN_CLOUD_HISTORY_HEAD_TOKEN, ...slotDepths.map(depthSlotToken)],
  );
  const structuralMessages = segments[0];
  const bakedHistoryMessages = segments[1];
  // 私聊後段的佔位訊息拿掉、記下位置：舊助手照舊送 afterMessages（只有固定段落），新助手按位置填當下時段的版本
  const afterMessages: LLMMessage[] = [];
  const tailAnchors: Array<{ key: PrivateChatTailKey; index: number }> = [];
  for (const message of segments[segments.length - 1]) {
    const key = typeof message.content === "string" ? parseTailAnchorToken(message.content) : null;
    if (key) tailAnchors.push({ key, index: afterMessages.length });
    else afterMessages.push(message);
  }
  // segments[j]（2 ≤ j ≤ slotCount）= 位於 slot_{slotCount-j+2} 與 slot_{slotCount-j+1}
  // 之間的內容，也就是 depth = slotCount - j + 1 的注入塊。
  const depthSegments = segments
    .slice(2, segments.length - 1)
    .map((messages, index) => ({ depth: slotCount - index - 1, messages }))
    .filter(segment => segment.messages.length > 0);

  return {
    version: 2,
    slotToken: WEIXIN_CLOUD_HISTORY_SLOT_TOKEN,
    // v1 語義 = 深度注入按「零條新訊息」時的位置嵌進已烘焙歷史，正是老模板的排布，
    // 未更新的老助手讀到它得到與改動前一致的提示詞。
    beforeMessages: [...structuralMessages, ...interleaveDepthSegments(depthSegments, bakedHistoryMessages)],
    afterMessages,
    baseHistoryLength: context.promptHistory.length,
    createdAt: snapshot.createdAt,
    structuralMessages,
    bakedHistoryMessages,
    depthSegments,
    maxDepth: slotCount - 1,
    ...(tailAnchors.length ? { tailAnchors } : {}),
  };
}

// ── 私聊後段（微信雲端回覆和小手機私聊同一套） ──

const WEIXIN_CLOUD_TAIL_ANCHOR_PREFIX = "__AI_PHONE_WX_TAIL_";
const WEIXIN_NOW_SLOT_STEP_MINUTES = 5;
/** 同步後幾小時內的回覆有此刻；超過就只剩固定段落（小手機打開時至少每小時重新同步一次） */
const WEIXIN_NOW_SLOT_HOURS = 48;
const WEIXIN_CLOUD_TAIL_TIMED = new Set<PrivateChatTailKey>(PRIVATE_CHAT_TAIL_TIMED_KEYS);
/**
 * 微信回覆不帶的段落：
 * - 見面邀請卡：要在小手機裡渲染成卡片，微信只會收到一串欄位文字；
 * - 節奏：要比對她這一輪實際打的字，同步時還沒有這一輪，雲端也不跑提示詞邏輯。
 */
const WEIXIN_CLOUD_TAIL_SKIP = new Set<PrivateChatTailKey>(["meetingInvite", "rhythm"]);

function tailAnchorToken(key: PrivateChatTailKey): string {
  return `${WEIXIN_CLOUD_TAIL_ANCHOR_PREFIX}${key}__`;
}

function parseTailAnchorToken(content: string): PrivateChatTailKey | null {
  const match = content.trim().match(/^__AI_PHONE_WX_TAIL_([A-Za-z]+)__$/);
  return match && WEIXIN_CLOUD_TAIL_TIMED.has(match[1] as PrivateChatTailKey) ? match[1] as PrivateChatTailKey : null;
}

function appendWeixinCloudPrivateChatTail(
  messages: LLMMessage[],
  context: WeixinCloudPromptContext,
  mode: "inline" | "anchors",
): void {
  const tail = context.privateChatTail;
  if (!tail) return;
  const slotIndex = tail.nowSlots ? nowSlotIndexAt(tail.nowSlots, context.promptNow ?? Date.now()) : -1;
  for (const part of tail.parts) {
    if ("content" in part) {
      messages.push({ role: "system", content: part.content });
    } else if (mode === "anchors") {
      messages.push({ role: "system", content: tailAnchorToken(part.anchor) });
    } else if (tail.nowSlots && slotIndex >= 0) {
      for (const content of renderNowSlotSection(tail.nowSlots, "fresh", slotIndex, part.anchor)) {
        messages.push({ role: "system", content });
      }
    }
  }
}

/** 回覆當下落在第幾格（不在範圍內回 -1）。和助手側 assistant-core.mjs 的 pickNowSlotIndex 同一套。 */
export function nowSlotIndexAt(slots: WeixinCloudNowSlots, nowMs: number): number {
  const start = Date.parse(slots.startAt);
  const step = slots.stepMinutes * 60_000;
  if (!Number.isFinite(start) || !(step > 0)) return -1;
  const index = Math.floor((nowMs - start) / step);
  return index >= 0 && index < slots.count ? index : -1;
}

/** 解出某一格某一段的內容。和助手側 assistant-core.mjs 的 renderNowSlotSection 同一套。 */
export function renderNowSlotSection(
  slots: WeixinCloudNowSlots,
  variant: "fresh" | "ongoing",
  index: number,
  key: PrivateChatTailKey,
): string[] {
  const keyIndex = slots.keys.indexOf(key);
  const cell = slots[variant]?.[index]?.[keyIndex];
  if (keyIndex < 0 || !Array.isArray(cell)) return [];
  return cell.map(textIndex => (slots.texts[textIndex] ?? []).map(lineIndex => slots.lines[lineIndex] ?? "").join("\n"));
}

/** 文字以「行」去重的字典：同一行、同一段內容只存一次。 */
function createSlotDictionary() {
  const lines: string[] = [];
  const lineIndex = new Map<string, number>();
  const texts: number[][] = [];
  const textIndex = new Map<string, number>();
  const addText = (text: string): number => {
    const known = textIndex.get(text);
    if (known !== undefined) return known;
    const encoded = text.split("\n").map(line => {
      let index = lineIndex.get(line);
      if (index === undefined) {
        index = lines.length;
        lines.push(line);
        lineIndex.set(line, index);
      }
      return index;
    });
    texts.push(encoded);
    textIndex.set(text, texts.length - 1);
    return texts.length - 1;
  };
  return { lines, texts, addText };
}

/**
 * 同步時把私聊後段排好：固定段落直接寫字，會隨時間改變的段落留名字，並預先算好之後每 5 分鐘一格的版本。
 * base 是不含後段的組裝結果（用來判斷現實世界哪些行前面講過、日期與日程寫在哪裡）。
 */
async function buildWeixinCloudPrivateChatTail(
  base: LLMMessage[],
  ctx: PrivateChatTailContext,
  input: {
    realWorld: Omit<Parameters<typeof buildPrivateChatRealWorldParts>[0], "now">;
    hasNowBlock: boolean;
    currentSchedule: string;
  },
): Promise<WeixinCloudPrivateChatTail> {
  const scratch = [...base];
  appendPrivateChatTail(scratch, ctx, {
    skip: WEIXIN_CLOUD_TAIL_SKIP,
    placeholder: key => WEIXIN_CLOUD_TAIL_TIMED.has(key) ? { role: "system", content: tailAnchorToken(key) } : null,
  });
  const baseSet = new Set(base);
  const parts: WeixinCloudPrivateChatTail["parts"] = scratch
    .filter(message => !baseSet.has(message) && typeof message.content === "string")
    .map(message => {
      const key = parseTailAnchorToken(message.content as string);
      return key ? { anchor: key } : { content: message.content as string };
    });
  const keys = parts.flatMap(part => ("anchor" in part ? [part.anchor] : []));
  if (keys.length === 0) return { parts };

  const baseText = base.map(message => (typeof message.content === "string" ? message.content : "")).join("\n");
  const step = WEIXIN_NOW_SLOT_STEP_MINUTES * 60_000;
  const startMs = Math.floor(ctx.now.getTime() / step) * step;
  const count = (WEIXIN_NOW_SLOT_HOURS * 60) / WEIXIN_NOW_SLOT_STEP_MINUTES;
  const dict = createSlotDictionary();

  // 前段寫死的字：開頭的日期行（有此刻段時只寫日期，跨過午夜要換）、現在進行中的日程
  const swapNeedles: Array<{ needle: string; at: (t: Date) => string }> = [];
  const timeNeedle = ctx.promptTimeContext.timeContext;
  if (timeNeedle && baseText.includes(timeNeedle)) {
    swapNeedles.push({
      needle: timeNeedle,
      at: t => privateChatTimeContextText(buildCharacterTimeContext(ctx.aiSelf ? undefined : ctx.character.timeZone, t), {
        character: ctx.character, characterEra: ctx.characterEra, hasNowBlock: input.hasNowBlock, now: t,
      }),
    });
  }
  const scheduleAt = (t: Date) => privateChatCurrentSchedule(ctx.character.id, t, { aiSelf: ctx.aiSelf, hasNowBlock: input.hasNowBlock });
  const labelled = `當前正在進行的日程：${input.currentSchedule}`;
  if (input.currentSchedule && baseText.includes(labelled)) {
    swapNeedles.push({ needle: labelled, at: t => `當前正在進行的日程：${scheduleAt(t)}` });
  } else if (input.currentSchedule.length >= 4 && baseText.includes(input.currentSchedule)) {
    swapNeedles.push({ needle: input.currentSchedule, at: scheduleAt });
  }
  const swaps = swapNeedles.map(item => ({ needle: item.needle, values: [] as number[] }));

  const synthetic = (role: "user" | "assistant", at: number, tag: string): ChatMessage => ({
    id: `weixin-now-slot-${tag}`,
    sessionId: ctx.session.id,
    role,
    content: "",
    status: "sent",
    createdAt: new Date(at).toISOString(),
  });
  const fresh: number[][][] = [];
  const ongoing: number[][][] = [];
  const sharedTalk = new Map<string, TalkHints>();
  let sliceStartedAt = Date.now();
  for (let i = 0; i < count; i += 1) {
    // 同步在小手機前景跑：每算一小段就讓出主執行緒，不卡畫面
    if (Date.now() - sliceStartedAt > 30) {
      await new Promise(resolve => setTimeout(resolve, 0));
      sliceStartedAt = Date.now();
    }
    const at = startMs + i * step;
    const t = new Date(at);
    let nowRealityLines: string[] = [];
    try {
      nowRealityLines = buildPrivateChatRealWorldParts({ ...input.realWorld, now: t }).nowRealityLines;
    } catch { /* 現實資訊失敗不影響回覆 */ }
    const render = (tag: string, history: ChatMessage[]) => keys.map(key => {
      try {
        return renderPrivateChatTailSection(key, { ...ctx, now: t, history, nowRealityLines, sharedTalk: { tag, saved: sharedTalk } }).map(dict.addText);
      } catch {
        return [];
      }
    });
    // 她隔了一陣子才傳來：這一輪是她剛傳的（間隔從同步時最後一則算）
    fresh.push(render("fresh", [...ctx.history, synthetic("user", at, "u")]));
    // 微信上正聊著：她傳、他剛回過一則（沒有內心、不同開頭），她又傳來
    ongoing.push(render("ongoing", [...ctx.history, synthetic("user", at - 3 * 60_000, "p"), synthetic("assistant", at - 2 * 60_000, "a"), synthetic("user", at, "u")]));
    swapNeedles.forEach((item, index) => {
      let value = item.needle;
      try { value = item.at(t); } catch { /* 換不了就留原字 */ }
      swaps[index].values.push(dict.addText(value));
    });
  }
  return {
    parts,
    nowSlots: {
      version: 1,
      startAt: new Date(startMs).toISOString(),
      stepMinutes: WEIXIN_NOW_SLOT_STEP_MINUTES,
      count,
      keys,
      lines: dict.lines,
      texts: dict.texts,
      fresh,
      ongoing,
      swaps,
    },
  };
}

/**
 * 把 depth 段插回歷史：depth = d 表示「距離底部第 d 條」，即插在下標 total - d 之前。
 * 與助手側 assistant-core.mjs 的同名函式是同一套規則，改一處要一起改。
 */
function interleaveDepthSegments(
  segments: Array<{ depth: number; messages: LLMMessage[] }>,
  history: LLMMessage[],
): LLMMessage[] {
  const total = history.length;
  const buckets = new Map<number, LLMMessage[]>();
  const ordered = [...segments]
    .filter(segment => segment.messages.length > 0)
    .sort((a, b) => b.depth - a.depth);

  for (const segment of ordered) {
    const index = segment.depth <= 0 ? total : (segment.depth >= total ? 0 : total - segment.depth);
    buckets.set(index, [...(buckets.get(index) ?? []), ...segment.messages]);
  }

  const out: LLMMessage[] = [];
  for (let i = 0; i <= total; i += 1) {
    const bucket = buckets.get(i);
    if (bucket) out.push(...bucket);
    if (i < total) out.push(history[i]);
  }
  return out;
}

/** 預設 ABSOLUTE 條目（injection_position ≠ 0）與世界書 position=4 條目裡的最大注入深度 */
function resolveWeixinCloudMaxInjectionDepth(snapshot: WeixinCloudRuntimeSnapshot): number {
  let maxDepth = 0;
  for (const prompt of snapshot.preset?.prompts ?? []) {
    if ((prompt.injection_position ?? 0) === 0) continue;
    maxDepth = Math.max(maxDepth, Math.floor(prompt.injection_depth ?? 0));
  }
  for (const worldBook of snapshot.worldBooks) {
    for (const entry of worldBook.entries ?? []) {
      if (entry.disable) continue;
      if (entry.position !== 4) continue;
      maxDepth = Math.max(maxDepth, Math.floor(entry.depth ?? 4));
    }
  }
  return Number.isFinite(maxDepth) && maxDepth > 0 ? maxDepth : 0;
}

function isWeixinCloudDepthSlotMessage(message: ChatMessage): boolean {
  return typeof message.content === "string"
    && (message.content.includes(WEIXIN_CLOUD_DEPTH_SLOT_PREFIX)
      || message.content.includes(WEIXIN_CLOUD_HISTORY_HEAD_TOKEN)
      || message.content.includes(WEIXIN_CLOUD_HISTORY_SLOT_TOKEN));
}

function depthSlotToken(depth: number): string {
  return `${WEIXIN_CLOUD_DEPTH_SLOT_PREFIX}${depth}__`;
}

/** 組裝後的歷史塊可能把時間戳和哨兵合進同一條訊息，切分時把這行時間戳一起丟掉 */
const WEIXIN_CLOUD_TIMESTAMP_ONLY_LINE = /^\s*[（(]\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?(?:\s+[^)）]*)?[)）]\s*$/;

/**
 * 按哨兵 token 逐行切分組裝結果，返回 tokens.length + 1 段。
 * 逐行而非按下標切：組裝器會把相鄰同 role 的塊合併成一條訊息，一條訊息裡可能
 * 同時含多個哨兵，而且開了時間感知時哨兵上面還會多一行時間戳。
 */
function splitPromptMessagesByTokens(messages: LLMMessage[], tokens: string[]): LLMMessage[][] {
  const segments: LLMMessage[][] = [[]];
  let tokenIndex = 0;

  for (const message of messages) {
    const current = () => segments[segments.length - 1];
    if (typeof message.content !== "string") {
      current().push(stripPromptMessageForCloud(message));
      continue;
    }

    let buffer: string[] = [];
    const flush = () => {
      const text = buffer.join("\n").trim();
      buffer = [];
      if (text) current().push(stripPromptMessageForCloud({ ...message, content: text }));
    };

    for (const line of message.content.split("\n")) {
      if (tokenIndex < tokens.length && line.includes(tokens[tokenIndex])) {
        while (buffer.length > 0 && (!buffer[buffer.length - 1].trim() || WEIXIN_CLOUD_TIMESTAMP_ONLY_LINE.test(buffer[buffer.length - 1]))) {
          buffer.pop();
        }
        flush();
        segments.push([]);
        tokenIndex += 1;
        continue;
      }
      buffer.push(line);
    }
    flush();
  }

  if (tokenIndex !== tokens.length) {
    throw new Error("生成微信本機助手執行包失敗：未找到微信訊息插入點。");
  }
  return segments;
}

function stripPromptMessageForCloud(message: LLMMessage): LLMMessage {
  const next: LLMMessage = {
    role: message.role,
    content: clonePromptContent(message.content),
  };
  if (message.reasoning) next.reasoning = message.reasoning;
  if (message.openRouterReasoningDetails) next.openRouterReasoningDetails = message.openRouterReasoningDetails;
  if (message.toolCalls?.length) next.toolCalls = message.toolCalls.map(call => ({
    id: call.id,
    name: call.name,
    args: { ...call.args },
    thoughtSignature: call.thoughtSignature,
  }));
  if (message.toolCallId) next.toolCallId = message.toolCallId;
  if (message.name) next.name = message.name;
  return next;
}

function clonePromptContent(content: LLMMessage["content"]): LLMMessage["content"] {
  if (typeof content === "string") return content;
  return content.map(part => {
    if (part.type === "text") return { type: "text", text: part.text };
    return { type: "image_url", image_url: { ...part.image_url } };
  });
}

function buildWeixinCloudUnifiedRecentItems(
  context: WeixinCloudPromptContext,
  history: ChatMessage[],
): UnifiedRecentItem[] {
  const baseItems = Array.isArray(context.unifiedRecentItems) ? context.unifiedRecentItems : [];
  if (baseItems.length === 0) return [];

  const baseHistoryLength = Array.isArray(context.promptHistory) ? context.promptHistory.length : 0;
  if (history.length <= baseHistoryLength) return baseItems.map(item => ({ ...item }));

  const items = baseItems.map((item, index) => ({ item: { ...item }, index }));
  for (let historyIndex = baseHistoryLength; historyIndex < history.length; historyIndex += 1) {
    const msg = history[historyIndex];
    items.push({
      item: {
        kind: "history",
        timestamp: msg.createdAt || new Date().toISOString(),
        historyIndex,
      },
      index: items.length,
    });
  }

  return items
    .sort((a, b) => {
      const at = a.item.timestamp || "";
      const bt = b.item.timestamp || "";
      if (at !== bt) return at.localeCompare(bt);
      return a.index - b.index;
    })
    .map(entry => entry.item);
}

function buildWeixinCloudWorldBookActivationContext(
  context: WeixinCloudPromptContext,
  history: ChatMessage[],
): string {
  const seen = retractedSeen(history);
  const recentHistory = history
    // 沒讀到就收回的字不拿來觸發（和私聊、群聊同一套）
    .map((message, index) => (message.isRetracted && !seen[index] ? { ...message, content: "" } : message))
    // 烘焙模板時歷史末尾掛著一串深度哨兵，不能讓它們頂掉真正的近期對話，
    // 否則世界書關鍵詞啟用會在最關鍵的最近 10 條上什麼都匹配不到。
    .filter(message => !isWeixinCloudDepthSlotMessage(message))
    .slice(-10)
    .map(message => message.content)
    .filter(Boolean)
    .join("\n");
  if (!recentHistory.trim()) return context.worldBookActivationContext;
  return [context.worldBookActivationContext, recentHistory]
    .filter(value => value?.trim())
    .join("\n");
}

export async function syncWeixinBotRuntimeToCloud(
  botId: string,
  options?: { cloudConfig?: CloudBackupConfig; messageLimit?: number },
): Promise<WeixinCloudSyncResult> {
  const cloudConfig = options?.cloudConfig ?? loadCloudBackupConfig();
  if (!isCloudBackupConfigured(cloudConfig)) {
    throw new Error("請先在資料管理裡設定 Supabase 雲端備份。");
  }

  const snapshot = await buildWeixinCloudRuntimeSnapshot(botId, { messageLimit: options?.messageLimit });
  const path = runtimeSnapshotPath(snapshot.bot.id);
  const json = JSON.stringify(snapshot, null, 2);
  const bytes = new TextEncoder().encode(json).byteLength;

  await ensureBucket(cloudConfig);
  await putObject(cloudConfig, path, json, "application/json");
  await updateRuntimeIndex(cloudConfig, {
    botId: snapshot.bot.id,
    characterId: snapshot.character.id,
    characterName: snapshot.character.name,
    sessionId: snapshot.session.id,
    path,
    updatedAt: snapshot.createdAt,
    messageCount: snapshot.stats.messageCount,
    memoryCount: snapshot.stats.memoryCount,
    bytes,
  });

  const localConfig = loadWeixinCloudSyncConfig();
  saveWeixinCloudSyncConfig({
    ...localConfig,
    enabled: true,
    lastSyncedAt: snapshot.createdAt,
    lastRuntimePackagePath: path,
  });

  return { path, bytes, snapshot };
}

/** 同步執行包時組好提示詞上下文與模板（測試直接呼叫，可指定同步的那一刻）。 */
export async function buildWeixinCloudPromptContext(params: {
  character: Character;
  session: ChatSession;
  messages: ChatMessage[];
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  worldBooks: WorldBookConfig[];
  regexes: RegexConfig[];
  userIdentity: ReturnType<typeof resolveUserIdentity>;
  memoryConfig: MemoryConfig;
  chatAppSettings: ReturnType<typeof loadChatAppSettings>;
  now?: Date;
}): Promise<WeixinCloudPromptContext> {
  const appId = "chat" as const;
  const enabledTools = getEnabledTools(appId);
  const usesNativeActions = Boolean(nativeToolProtocolForConfig(params.apiConfig) && enabledTools.length > 0);
  const { recentBlocks, truncatedHistory, wbActivationContext, unifiedRecentItems } = prepareShortTermContext(
    params.character.id,
    appId,
    {
      history: params.messages,
      includeNativeToolHistory: usesNativeActions,
      timeAware: params.chatAppSettings.timeAware,
    },
  );
  const promptHistory = applyVisionImagePromptLimit(
    truncatedHistory.map(msg => cloneMessageForCloud(msg)),
    resolveVisionImagePromptLimit(params.session),
  );

  const [memResults, coreResults, musicLocal, musicCloud, customStickerMap, imageGeneration] = await Promise.all([
    retrieveMemoriesForPrompt(params.character.id, wbActivationContext, params.memoryConfig, { history: params.messages, participantNames: [params.character.name, params.userIdentity?.name] }).catch(() => null),
    retrieveCoreMemoriesForPrompt(params.character.id, params.memoryConfig).catch(() => null),
    buildMusicLocalMacro(),
    buildMusicCloudMacro(),
    resolveCustomStickerMap(params.character.id).catch(() => ({} as Record<string, string>)),
    buildWeixinCloudImageGenerationContext(params.character.id, params.character.name).catch(() => undefined),
  ]);

  const now = params.now ?? new Date();
  const promptTimeContext = buildCharacterTimeContext(params.character.timeZone, now);
  // 私聊同一套的時間、日程、便利貼、群聊話題（chat-engine buildChatPromptMessages）
  const aiSelf = !params.session.isGroup && isAiSelfCharacter(params.character.id);
  const characterEra = aiSelf || params.session.isGroup ? null : resolveCharacterEra(params.character.id);
  const promptTimeAware = resolvePromptTimeAware(params.chatAppSettings.timeAware);
  const hasNowBlock = !params.session.isGroup && promptTimeAware;
  const privateTimeContext = buildCharacterTimeContext(aiSelf ? undefined : params.character.timeZone, now);
  privateTimeContext.timeContext = privateChatTimeContextText(privateTimeContext, { character: params.character, characterEra, hasNowBlock, now });
  // 便利貼（有時效、這幾天要記得的事）：和私聊一樣不放在開頭的核心記憶裡，改貼在最新訊息旁
  const pinsEntry = params.session.isGroup ? undefined : coreResults?.find(entry => entry.id.startsWith("mem_pins_"));
  const currentSchedule = privateChatCurrentSchedule(params.character.id, now, { aiSelf, hasNowBlock });
  // 微信鏈路不執行原生 tool_calls；個人雲助手會在執行時另行讀取並注入
  // iPhone 快捷動作目錄，所以這裡僅停用原生工具，不與快捷動作能力衝突。
  const toolsPrompt = "<tool_availability>當前對話正通過微信進行：原生工具呼叫不可用。不要輸出「獲取指令」「執行動作」或其他原生工具呼叫格式，也不要模仿歷史訊息中的原生工具呼叫記錄；如執行時另有明確的 iPhone 快捷動作能力說明，可按該說明使用。</tool_availability>";

  const promptContext: WeixinCloudPromptContext = {
    appId,
    appTags: WEIXIN_CLOUD_CHAT_APP_TAGS,
    promptHistory,
    llmMessages: [],
    recentBlocks,
    unifiedRecentItems,
    worldBookActivationContext: wbActivationContext,
    initialStateValues: getLatestCharacterStateValues(params.character.id),
    longTermMemories: [memResults ? formatLongTermMemories(memResults) : "", quietFor(params.character.id)(buildCharacterGroupTopicText(params.character.id, params.messages, now.getTime())), memResults?.length ? MEMORY_USE_NOTE : ""].filter(Boolean).join("\n"),
    coreMemories: coreResults ? formatCoreMemories(pinsEntry ? coreResults.filter(entry => entry !== pinsEntry) : coreResults) : "",
    scheduleSummary: aiSelf ? "" : withRecentTogether(params.character.id, buildCalendarScheduleMarker("character", params.character.id, characterWeekStart(params.character.id, now)), now),
    currentSchedule,
    customStickerNames: getCustomStickerNames(params.character.id),
    customStickerExample: getCustomStickerExample(params.character.id),
    customStickerMap,
    imageGeneration,
    musicLocal,
    musicCloud,
    musicOnlineHint: isNeteaseConfigured()
      ? "- 你可以推薦任何歌曲，系統會線上搜尋並播放。不侷限於使用者本地音樂庫。\n"
      : "\n",
    tools: toolsPrompt,
    chatBilingualInstruction: params.session.isGroup
      ? ""
      : buildChatBilingualInstruction(
        params.session.bilingualTranslationEnabled !== false,
        "single",
        params.session.bilingualTranslationPrompt,
      ),
    offlineBilingualInstruction: params.session.isGroup
      ? ""
      : buildOfflineBilingualInstruction(
        params.session.bilingualTranslationEnabled !== false,
        "single",
        params.session.offlineBilingualTranslationPrompt,
      ),
    offlineSummaryTag: params.preset?.story_summary_tag?.trim() || "summary",
    enableVision: params.apiConfig.enableImageRecognition === true,
    mediaReply: true,
    voiceOnHisOwn: mayVoiceOnHisOwn(params.character.id),
    timeAware: params.chatAppSettings.timeAware !== false,
    promptTimeZone: promptTimeContext.systemTimeZone,
    promptTimestampIncludeZone: promptTimeContext.hasDifference,
    nativeToolHistory: usesNativeActions,
    timeContext: privateTimeContext,
    promptNow: now.getTime(),
    // 先放空的後段：底稿要跟最後一樣不帶組裝器的本體段，現實世界哪些行講過才判斷得準
    privateChatTail: { parts: [] },
  };
  const shellCreatedAt = now.toISOString();
  const shellSnapshot: WeixinCloudRuntimeSnapshot = {
    format: "ai-phone-weixin-runtime",
    version: 1,
    promptEngineVersion: 2,
    createdAt: shellCreatedAt,
    source: {
      app: "ai-phone",
      appId: "chat",
      appTags: ["chat", "text"],
      promptBuilder: "buildChatPromptMessages",
      note: "temporary prompt context build shell",
    },
    bot: {} as WeixinBotConfig,
    character: params.character,
    session: params.session,
    messages: params.messages,
    bindingSlot: {} as BindingSlot,
    apiConfig: params.apiConfig,
    voiceConfig: null,
    preset: params.preset,
    worldBooks: params.worldBooks,
    regexes: params.regexes,
    userIdentity: params.userIdentity,
    memoryConfig: params.memoryConfig,
    memories: [],
    chatAppSettings: params.chatAppSettings,
    promptContext,
    stats: { messageCount: params.messages.length, memoryCount: 0, worldBookCount: 0, regexGroupCount: 0 },
  };
  const realWorldInput = {
    session: params.session,
    character: params.character,
    userIdentity: params.userIdentity,
    modelName: params.apiConfig.defaultModel,
    // 定位要手機當下才拿得到；天氣在同步後就不準（到點的時段不帶，同步當下那一格照帶快取）
    includeLocation: false,
    location: null,
    timeAware: promptTimeAware,
    hasNowBlock,
    noLive: false,
    customAppTask: false,
    // 一起聽、一起看到回覆時早就換了
    sharingNow: false,
    isOfflineMode: false,
  };
  const realWorld = buildPrivateChatRealWorldParts({ ...realWorldInput, now });
  try {
    promptContext.privateChatTail = await buildWeixinCloudPrivateChatTail(
      buildWeixinCloudPromptMessages(shellSnapshot, { skipEmptyGenerateGuard: true }),
      {
        session: params.session,
        character: params.character,
        userIdentity: params.userIdentity,
        history: params.messages,
        memories: promptContext.longTermMemories,
        now,
        aiSelf,
        characterEra,
        promptTimeContext: privateTimeContext,
        isOfflineMode: false,
        resolvedAppId: "chat",
        pins: pinsEntry ? quietFor(params.character.id)(pinsEntry.content) || null : null,
        realWorldLines: realWorld.realWorldLines,
        realWorldBlocks: realWorld.realWorldBlocks,
        nowRealityLines: [],
        statusRegionMode: getStatusRegionConfig(params.session.id).mode,
        proactiveTurn: false,
        forLater: true,
        calls: callLines({ people: [params.character], history: [], userName: params.userIdentity?.name?.trim() || "對方", place: "none" }),
      },
      { realWorld: { ...realWorldInput, realityOnly: true }, hasNowBlock, currentSchedule },
    );
  } catch (err) {
    // 後段失敗時便利貼也要回到開頭，不能整段不見
    console.warn("[WeixinCloudSync] private chat tail failed:", err);
    delete promptContext.privateChatTail;
    promptContext.coreMemories = coreResults ? formatCoreMemories(coreResults) : "";
  }
  promptContext.llmMessages = buildWeixinCloudPromptMessages(shellSnapshot);
  promptContext.promptTemplate = buildWeixinCloudPromptTemplate(shellSnapshot);
  return promptContext;
}

/**
 * 雲端把這段原樣接在每張照片的描述後面，手機這邊不知道那張拍的是誰，所以條件寫在字裡：
 * 附了參考圖、或描述寫到這個角色入鏡才照外觀畫，只有景物時整段不用。她自己填的放最後，照舊。
 */
export function buildWeixinImageExtraPrompt(params: { extraPrompt: string; name: string; feature?: string; hasReference: boolean }): string {
  const feature = params.feature?.trim(), name = params.name.trim();
  return [
    params.hasReference && "有附參考圖時，參考圖只用來認五官和髮型；動作、表情、場景以描述為準。",
    feature && name && `只有附了參考圖，或描述寫到${name}入鏡時，${name}的外觀才照這段：${feature}。描述裡只有景物或物件時，這段不用，禁止因此畫出人。`,
    params.extraPrompt.trim(),
  ].filter(Boolean).join("\n\n");
}

async function buildWeixinCloudImageGenerationContext(characterId: string, name: string): Promise<WeixinCloudImageGenerationContext> {
  const settings = loadImageGenerationSettings();
  const reference = settings.characterReferences?.[characterId];
  const referenceImageDataUrl = reference?.assetId
    ? await getChatImageFromIndexedDB(reference.assetId).catch(() => null)
    : null;
  const normalizedReferenceImageDataUrl = referenceImageDataUrl
    ? await normalizeWeixinCloudReferenceImageForEdit(referenceImageDataUrl)
    : null;

  return {
    enabled: settings.enabled === true,
    requestMode: settings.requestMode,
    apiKey: settings.apiKey,
    baseUrl: settings.baseUrl,
    model: settings.model,
    size: settings.size,
    quality: settings.quality,
    extraPrompt: buildWeixinImageExtraPrompt({
      extraPrompt: settings.extraPrompt, name, feature: reference?.featurePrompt, hasReference: Boolean(normalizedReferenceImageDataUrl),
    }),
    ...(normalizedReferenceImageDataUrl ? { referenceImageDataUrl: normalizedReferenceImageDataUrl } : {}),
    ...(reference?.updatedAt ? { referenceUpdatedAt: reference.updatedAt } : {}),
  };
}

async function normalizeWeixinCloudReferenceImageForEdit(dataUrl: string): Promise<string> {
  if (/^data:image\/png[;,]/i.test(dataUrl)) return dataUrl;
  if (typeof document === "undefined" || typeof Image === "undefined") return dataUrl;

  try {
    const image = await loadWeixinCloudDataUrlImage(dataUrl);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) return dataUrl;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return dataUrl;
    context.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL("image/png");
  } catch {
    return dataUrl;
  }
}

function loadWeixinCloudDataUrlImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("參考圖解碼失敗"));
    image.src = dataUrl;
  });
}

export async function syncAllWeixinBotRuntimesToCloud(
  options?: { cloudConfig?: CloudBackupConfig; messageLimit?: number },
): Promise<WeixinCloudSyncResult[]> {
  const bots = getActiveWeixinCloudBots();
  if (bots.length === 0) return [];
  const results: WeixinCloudSyncResult[] = [];
  for (const bot of bots) {
    results.push(await syncWeixinBotRuntimeToCloud(bot.id, options));
  }
  // 順帶把最新核心邏輯傳到桶裡：雲函式的自更新載入器會優先使用它，
  // 這樣函式部署一次之後，邏輯更新隨同步自動生效。失敗不阻塞執行包同步。
  await syncWeixinCloudFunctionCore(options?.cloudConfig).catch(() => {});
  return results;
}

const WEIXIN_CLOUD_CORE_CODE_PATH = `${WEIXIN_CLOUD_PREFIX}/function-core.mjs`;

/** 把站點攜帶的 assistant-core.mjs 上傳到備份桶，供雲函式執行時動態載入。 */
export async function syncWeixinCloudFunctionCore(cloudConfig?: CloudBackupConfig): Promise<void> {
  if (typeof window === "undefined") return;
  const config = cloudConfig ?? loadCloudBackupConfig();
  if (!isCloudBackupConfigured(config)) return;
  const res = await fetch("/weixin-local-assistant/assistant-core.mjs", { cache: "no-store" });
  if (!res.ok) return;
  const code = await res.text();
  if (!code.includes("export async function pollOnce")) return;
  await putObject(config, WEIXIN_CLOUD_CORE_CODE_PATH, code, "text/javascript");
}

/** 一次最多往回看幾則 */
const CLOUD_SCAN_MAX = 50_000;
/** 整則都不該出現的（隔著世界的角色只傳了一筆錢）：記著，不要每輪都重抓。重開 App 會再看一次 */
const filteredObjectNames = new Set<string>();

export async function pullWeixinCloudMessagesFromCloud(
  options?: {
    cloudConfig?: CloudBackupConfig;
    botId?: string;
    limitPerBot?: number;
    /**
     * latest = 只看最新一頁，整頁全是新訊息時自動繼續翻頁直到翻到見過的
     *（常規 8 秒輪詢用，積壓再多也一次拉完）；full（預設）= 把所有頁走遍，
     * 兜住歷史上「中間漏一段沒匯入」的坑。limitPerBot 只是每頁大小，不是總上限。
     */
    scan?: "latest" | "full";
  },
): Promise<WeixinCloudMessagePullResult> {
  await Promise.all([hydrateChatStorage(), ensureSettingsStorageHydrated()]);
  const cloudConfig = options?.cloudConfig ?? loadCloudBackupConfig();
  if (!isCloudBackupConfigured(cloudConfig)) {
    throw new Error("請先在資料管理裡設定 Supabase 雲端備份。");
  }

  const result: WeixinCloudMessagePullResult = { added: 0, skipped: 0, errors: [], sessionIds: [] };
  let index: WeixinCloudRuntimeIndex;
  try {
    index = await loadRuntimeIndex(cloudConfig);
  } catch (err) {
    // 沒讀到清單不等於沒有訊息
    result.errors.push(err instanceof Error ? err.message : String(err));
    return result;
  }
  const targets = options?.botId
    ? index.packages.filter(item => item.botId === options.botId)
    : index.packages;
  const touchedSessionIds = new Set<string>();
  const limit = Math.max(1, Math.min(500, Math.floor(options?.limitPerBot ?? 100)));

  for (const target of targets) {
    const prefix = `${WEIXIN_CLOUD_PREFIX}/messages/${sanitizePathPart(target.botId)}/`;

    // 已匯入過的物件不再逐個下載：物件名就是 sanitize 過的 externalId，
    // 和本地訊息 cloudSync 裡存的能對上。之前每 8 秒把全部物件序列下載一遍，
    // 訊息一多單輪就要幾十秒，新訊息自然「等好久才拉回來」。
    const seenSession = createOrGetSession(target.characterId);
    const seenExternalIds = new Set<string>();
    for (const message of loadChatMessages(seenSession.id)) {
      const sync = message.cloudSync;
      if (sync?.source === "weixin-cloud" && sync.botId === target.botId && sync.externalId) {
        seenExternalIds.add(sanitizePathPart(sync.externalId));
      }
    }
    const isKnownName = (name: string) => {
      const nameNoExt = name.replace(/\.json$/i, "");
      return nameNoExt.startsWith("local_") || seenExternalIds.has(nameNoExt) || filteredObjectNames.has(`${target.botId}/${nameNoExt}`);
    };

    // 按建立時間倒序 + 翻頁列舉。老邏輯按名字升序且只取第一頁：桶裡物件一旦
    // 超過一頁，最新的訊息可能根本不在窗口裡——表現就是「微信都回了，小手機
    // 半天拉不到」。limit 現在只是每頁大小：latest 模式整頁全新就繼續往下翻
    //（離線積壓再多也一次拉完），full 模式走遍所有頁。
    const objects: Awaited<ReturnType<typeof listObjects>> = [];
    try {
      const scanFull = options?.scan !== "latest";
      for (let offset = 0; ; offset += limit) {
        if (offset >= CLOUD_SCAN_MAX) {
          result.errors.push(`${target.characterName}: 雲端訊息太多，只看了最新的 ${CLOUD_SCAN_MAX} 則`);
          break;
        }
        const page = await listObjects(cloudConfig, prefix, limit, { column: "created_at", order: "desc" }, offset);
        objects.push(...page);
        if (page.length < limit) break;
        // latest 模式：這一頁裡出現了已經見過的物件，說明更老的也都拉過了，就此打住
        if (!scanFull && page.some(object => object.name && !object.name.endsWith("/") && isKnownName(object.name))) break;
      }
    } catch (err) {
      result.errors.push(`${target.characterName}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }

    const freshObjects = objects.filter(object => object.name && !object.name.endsWith("/") && !isKnownName(object.name));
    result.skipped += objects.length - freshObjects.length;

    const storedMessages: WeixinCloudStoredMessage[] = [];
    for (const object of freshObjects) {
      const path = `${prefix}${object.name}`;
      try {
        const blob = await getObject(cloudConfig, path);
        if (!blob) {
          result.skipped += 1;
          continue;
        }
        const stored = JSON.parse(await blob.text()) as WeixinCloudStoredMessage;
        if (
          isCloudStoredMessage(stored)
          && stored.botId === target.botId
          && stored.characterId === target.characterId
        ) {
          if (isLocalUploadedCloudMessage(stored)) {
            result.skipped += 1;
            continue;
          }
          storedMessages.push(stored);
        } else {
          result.skipped += 1;
        }
      } catch (err) {
        result.errors.push(`${object.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    storedMessages.sort((a, b) => cloudStoredMessageTime(a).localeCompare(cloudStoredMessageTime(b)));
    for (const stored of storedMessages) {
      let imported: Awaited<ReturnType<typeof importCloudStoredMessage>>;
      try {
        imported = await importCloudStoredMessage(cloudConfig, stored);
      } catch (err) {
        // 圖片暫時抓不到：這則先不放進來，下一輪再抓，不然就永遠是一行字
        result.errors.push(`${target.characterName}: 圖片沒抓到，稍後再試（${err instanceof Error ? err.message : String(err)}）`);
        continue;
      }
      if (imported.inserted) {
        result.added += 1;
        touchedSessionIds.add(imported.sessionId);
      } else {
        result.skipped += 1;
      }
    }
  }

  for (const sessionId of touchedSessionIds) {
    settleSessionMemory(sessionId);
    reindexSessionMessageOrdersByTime(sessionId);
  }
  result.sessionIds = Array.from(touchedSessionIds);
  return result;
}

export function startWeixinCloudRealtimeSync(): () => void {
  if (typeof window === "undefined") return () => {};

  let stopped = false;
  let pullInFlight: Promise<void> | null = null;
  let uploadInFlight = false;
  let lastPullAt = 0;
  let uploadFlushTimer: number | null = null;
  const uploadQueue = new Map<string, ChatMessage>();
  const deletedLocalMessageIds = new Set<string>();

  const shouldRun = () => {
    const config = loadWeixinCloudSyncConfig();
    return config.enabled === true && isWeixinCloudSupabaseReady();
  };

  const dispatchPulledSessions = (sessionIds: string[]) => {
    for (const sessionId of sessionIds) {
      window.dispatchEvent(new CustomEvent("weixin-messages-updated", { detail: { sessionId } }));
      window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId } }));
    }
    if (sessionIds.length > 0) {
      window.dispatchEvent(new CustomEvent("weixin-cloud-messages-pulled", { detail: { sessionIds } }));
    }
  };

  // 全量翻頁掃描的節流：常規輪詢只看最新頁（整頁全新會自動續翻），
  // 啟動、回前臺、以及每 10 分鐘做一次全量，兜歷史坑
  const FULL_SCAN_INTERVAL_MS = 10 * 60 * 1000;
  let lastFullScanAt = 0;

  const pullNow = async (force = false, deep = false) => {
    if (stopped || pullInFlight || !shouldRun()) return;
    if (!force && document.visibilityState !== "visible") return;
    const now = Date.now();
    if (!force && now - lastPullAt < REALTIME_PULL_INTERVAL_MS - 500) return;
    lastPullAt = now;
    const scan = deep || now - lastFullScanAt >= FULL_SCAN_INTERVAL_MS ? "full" as const : "latest" as const;
    // 儲存 promise 而不只是布林：執行包同步要能等這一輪拉取落庫（見 syncRuntimesNow）。
    const running = (async () => {
      try {
        const result = await pullWeixinCloudMessagesFromCloud({ limitPerBot: 200, scan });
        if (scan === "full") lastFullScanAt = Date.now();
        if (result.added > 0) dispatchPulledSessions(result.sessionIds);
        if (result.errors.length > 0 && navigator.onLine !== false) {
          console.warn("[WeixinCloudSync] pull errors:", result.errors);
          emitWeixinSyncToast(`微信訊息拉取失敗：${result.errors[0]}`, { id: "weixin-pull", throttleMs: 30_000, duration: 4000 });
        }
      } catch (err) {
        console.warn("[WeixinCloudSync] auto pull failed:", err);
        emitWeixinSyncToast(`微信訊息拉取失敗：${err instanceof Error ? err.message : String(err)}`, { id: "weixin-pull", throttleMs: 30_000, duration: 4000 });
      }
    })();
    pullInFlight = running;
    try {
      await running;
    } finally {
      if (pullInFlight === running) pullInFlight = null;
    }
  };

  const flushUploads = async () => {
    if (stopped || uploadInFlight || uploadQueue.size === 0) return;
    if (!shouldRun()) {
      uploadQueue.clear();
      return;
    }
    uploadInFlight = true;
    let failed = 0;
    const items = Array.from(uploadQueue.values());
    uploadQueue.clear();
    try {
      for (const queued of items) {
        if (deletedLocalMessageIds.has(queued.id)) continue;
        // 排隊的這段時間可能收回、改過或刪掉：傳現在的樣子；收回的不傳
        const message = loadChatMessages(queued.sessionId).find(item => item.id === queued.id);
        if (isChatStorageHydrated() && !message) continue;
        try {
          await syncLocalWeixinCloudMessageToCloud(message ?? queued);
        } catch (err) {
          // 這一筆沒傳成不連累後面的；留著，下一輪再傳
          if (!uploadQueue.has(queued.id)) uploadQueue.set(queued.id, queued);
          failed += 1;
          console.warn("[WeixinCloudSync] local upload failed:", err);
          emitWeixinSyncToast(`微信訊息上傳雲端失敗：${err instanceof Error ? err.message : String(err)}`, { id: "weixin-upload", throttleMs: 30_000, duration: 4000 });
        }
      }
    } finally {
      uploadInFlight = false;
      // 只剩剛才失敗的就等下一次輪詢再試，不連續重打
      if (uploadQueue.size > failed) scheduleUploadFlush();
    }
  };

  const scheduleUploadFlush = () => {
    if (uploadFlushTimer) return;
    uploadFlushTimer = window.setTimeout(() => {
      uploadFlushTimer = null;
      void flushUploads();
    }, LOCAL_UPLOAD_FLUSH_DELAY_MS);
  };

  const onMessagePushed = (event: Event) => {
    const message = (event as CustomEvent).detail?.message as ChatMessage | undefined;
    if (!message || !shouldUploadLocalWeixinMessage(message)) return;
    uploadQueue.set(message.id, message);
    scheduleUploadFlush();
  };

  const onResponseBatchReplaced = (event: Event) => {
    const detail = (event as CustomEvent).detail as
      { messages?: ChatMessage[]; rawResponseText?: string } | undefined;
    if (!Array.isArray(detail?.messages) || typeof detail?.rawResponseText !== "string") return;
    if (!shouldRun()) return;
    if (!findWeixinCloudOutboundAnchor(detail.messages)) return;

    // 編輯後的分段沿用原 cloudSync，拉取側的去重照舊命中；這裡把編輯結果回寫雲端，
    // 否則助手下一輪從雲訊息目錄讀到的仍是編輯前的原文。
    void syncEditedWeixinCloudMessageToCloud(detail.messages, detail.rawResponseText)
      .catch((err) => {
        console.warn("[WeixinCloudSync] edited reply write-back failed:", err);
        emitWeixinSyncToast(`編輯回寫微信雲端失敗：${err instanceof Error ? err.message : String(err)}`, { id: "weixin-edit", duration: 4000 });
      });

    // 只回寫雲訊息還不夠：這條回覆若已經烘焙進當前執行包，助手會因為它的時間戳
    // 早於執行包生成時刻而在歷史過濾階段把雲物件排除，只看到模板裡的舊版本。
    // 重新同步一次執行包才能真正讓編輯生效——順帶也是回寫失敗時的兜底，
    // 因為本地訊息已經是編輯後的內容，重新烘焙同樣會帶上。
    scheduleRuntimeSync();
  };

  const onMessagesDeleted = (event: Event) => {
    const messages = (event as CustomEvent).detail?.messages as ChatMessage[] | undefined;
    if (!Array.isArray(messages) || messages.length === 0) return;
    for (const message of messages) {
      uploadQueue.delete(message.id);
      deletedLocalMessageIds.add(message.id);
    }
    void deleteWeixinCloudMessagesFromCloud(messages).catch((err) => {
      console.warn("[WeixinCloudSync] cloud delete failed:", err);
    });

    // 只刪雲訊息物件不夠，理由和上面編輯回覆那條完全一樣：刪掉的若是執行包生成
    // 之前的訊息，它早就被烘焙進 bakedHistoryMessages 了，而助手按
    // 「時間戳 > 執行包生成時刻」過濾雲物件（assistant-core 的 generateReply），
    // 那條雲物件本來就不進提示詞——刪了等於沒刪，雲端照樣記得。
    // 重新烘焙一次執行包才能真正讓刪除生效。防抖會把連刪的一批合成一次。
    //
    // 但只有刪到微信那個角色的訊息才需要重烘：執行包裡只有繫結 bot 的角色，
    // 刪別的角色的訊息重烘出來一模一樣，白傳一遍不說，使用者在別處聊天時
    // 還會莫名其妙看見「微信執行包同步中…」。
    if (messages.some(touchesWeixinRuntime)) scheduleRuntimeSync();
  };

  // ── 執行包自動同步 ──
  // Bot 配置變化（新增/刪除/啟停/重掃碼）後 3 秒內自動同步執行包，
  // 否則雲端/本地助手會一直拿著舊 token 和舊配置輪詢；
  // 回到前臺和啟動時按 1 小時節流做兜底重新整理（順帶覆蓋 API/預設等變更）。
  let runtimeSyncInFlight = false;
  let lastRuntimeSyncAt = 0;
  let runtimeSyncTimer: number | null = null;
  /** 同步到一半設定又變了：做完再同步一次，不然雲端停在舊的 */
  let runtimeSyncAgain = false;

  const syncRuntimesNow = async (force = false) => {
    if (runtimeSyncInFlight && force) runtimeSyncAgain = true;
    if (stopped || runtimeSyncInFlight || !shouldRun()) return;
    if (!force && Date.now() - lastRuntimeSyncAt < RUNTIME_AUTO_SYNC_THROTTLE_MS) return;
    runtimeSyncInFlight = true;
    try {
      // 必須等這一輪拉取落庫再烘焙。執行包會把本地聊天烤進 bakedHistory，
      // 與「拉取微信雲端聊天 → 寫回本地」併發時，可能烤出一份缺最新幾輪的歷史，
      // 雲端助手照著它回答就是丟上下文——使用者看到的就是角色突然不記得剛說過的話。
      await pullInFlight;
      if (stopped) return;
      await syncAllWeixinBotRuntimesToCloud();
      lastRuntimeSyncAt = Date.now();
    } catch (err) {
      // 這次沒傳上去：下次回到前臺不受一小時節流，直接再傳
      lastRuntimeSyncAt = 0;
      console.warn("[WeixinCloudSync] runtime auto sync failed:", err);
      emitWeixinSyncToast(`微信執行包同步失敗：${err instanceof Error ? err.message : String(err)}`, { id: "weixin-runtime", throttleMs: 30_000, duration: 4000 });
    } finally {
      runtimeSyncInFlight = false;
      if (runtimeSyncAgain) { runtimeSyncAgain = false; scheduleRuntimeSync(); }
    }
  };

  const scheduleRuntimeSync = () => {
    if (runtimeSyncTimer) window.clearTimeout(runtimeSyncTimer);
    runtimeSyncTimer = window.setTimeout(() => {
      runtimeSyncTimer = null;
      void syncRuntimesNow(true);
    }, RUNTIME_CONFIG_SYNC_DEBOUNCE_MS);
  };

  const onVisibility = () => {
    if (document.visibilityState === "visible") {
      // 先拉聊天再同步執行包，別併發：見 syncRuntimesNow 裡的說明。
      // 回前臺做全量掃：離開的這段時間積壓最可能發生
      void pullNow(true, true).then(() => syncRuntimesNow(false));
    }
  };

  const onFocus = () => {
    void pullNow(true);
  };

  const onConfigChanged = () => {
    if (!shouldRun()) return;
    void pullNow(true);
    scheduleRuntimeSync();
  };

  window.addEventListener(CHAT_MESSAGE_PUSHED_EVENT, onMessagePushed);
  window.addEventListener(CHAT_RESPONSE_BATCH_REPLACED_EVENT, onResponseBatchReplaced);
  window.addEventListener(CHAT_MESSAGES_DELETED_EVENT, onMessagesDeleted);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("focus", onFocus);
  window.addEventListener("weixin-config-changed", onConfigChanged);
  // 執行包裡有世界書：「他還不知道」一改就重做，不等下次例行同步
  window.addEventListener(HIDDEN_ENTRIES_CHANGED_EVENT, scheduleRuntimeSync);
  window.addEventListener(SEND_RULES_EVENT, scheduleRuntimeSync);

  const interval = window.setInterval(() => {
    if (uploadQueue.size > 0 && navigator.onLine !== false) scheduleUploadFlush();
    void pullNow(false);
  }, REALTIME_PULL_INTERVAL_MS);
  void pullNow(true).then(() => syncRuntimesNow(false));

  return () => {
    stopped = true;
    window.clearInterval(interval);
    if (uploadFlushTimer) window.clearTimeout(uploadFlushTimer);
    if (runtimeSyncTimer) window.clearTimeout(runtimeSyncTimer);
    window.removeEventListener(CHAT_MESSAGE_PUSHED_EVENT, onMessagePushed);
    window.removeEventListener(CHAT_RESPONSE_BATCH_REPLACED_EVENT, onResponseBatchReplaced);
    window.removeEventListener(CHAT_MESSAGES_DELETED_EVENT, onMessagesDeleted);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("weixin-config-changed", onConfigChanged);
    window.removeEventListener(HIDDEN_ENTRIES_CHANGED_EVENT, scheduleRuntimeSync);
    window.removeEventListener(SEND_RULES_EVENT, scheduleRuntimeSync);
    uploadQueue.clear();
  };
}

export async function syncLocalWeixinCloudMessageToCloud(message: ChatMessage): Promise<boolean> {
  if (!shouldUploadLocalWeixinMessage(message)) return false;
  const localConfig = loadWeixinCloudSyncConfig();
  if (localConfig.enabled !== true) return false;
  const cloudConfig = loadCloudBackupConfig();
  if (!isCloudBackupConfigured(cloudConfig)) return false;

  const target = resolveWeixinCloudMessageTarget(message);
  if (!target) return false;

  const content = message.content.trim();
  if (!content) return false;

  const externalId = `local_${message.id}`;
  const payload: WeixinCloudStoredMessage = {
    format: "ai-phone-weixin-cloud-message",
    version: 1,
    direction: message.role === "assistant" ? "outbound" : "local",
    botId: target.bot.id,
    characterId: target.characterId,
    sessionId: target.session.id,
    externalId,
    localMessageId: message.id,
    createdAt: message.createdAt,
    role: message.role === "assistant" ? "assistant" : "user",
    content,
    needsReply: false,
  };

  await putObject(
    cloudConfig,
    weixinCloudMessagePath(target.bot.id, externalId),
    JSON.stringify(payload, null, 2),
    "application/json",
  );
  return true;
}

/**
 * 長按編輯一條從微信拉回來的回覆後，把編輯結果就地覆蓋回同一條雲訊息。
 *
 * 不能走 syncLocalWeixinCloudMessageToCloud：那條路會新建 `local_<msgId>` 物件，
 * 雲端就同時存在原文與編輯版，助手組提示詞時兩份都讀得到。這裡只改 content，
 * 保留 externalId / raw / needsReply 等欄位，雲端物件數量不變。
 */
/** 這條訊息是否屬於微信執行包覆蓋的範圍（繫結 bot 的那個角色，或從微信雲端匯入的訊息）。 */
function touchesWeixinRuntime(message: ChatMessage): boolean {
  if (message.cloudSync?.source === "weixin-cloud") return true;
  return resolveWeixinCloudMessageTarget(message) !== null;
}

export function findWeixinCloudOutboundAnchor(messages: ChatMessage[]): ChatMessage | undefined {
  return messages.find(message =>
    message.cloudSync?.source === "weixin-cloud"
    && message.cloudSync.direction === "outbound"
    && Boolean(message.cloudSync.botId)
    && Boolean(message.cloudSync.externalId),
  );
}

export async function syncEditedWeixinCloudMessageToCloud(
  messages: ChatMessage[],
  rawResponseText: string,
): Promise<boolean> {
  const anchor = findWeixinCloudOutboundAnchor(messages);
  if (!anchor?.cloudSync?.botId || !anchor.cloudSync.externalId) return false;
  if (loadWeixinCloudSyncConfig().enabled !== true) return false;

  const cloudConfig = loadCloudBackupConfig();
  if (!isCloudBackupConfigured(cloudConfig)) return false;

  const content = rawResponseText.trim();
  if (!content) return false;

  const path = weixinCloudMessagePath(anchor.cloudSync.botId, anchor.cloudSync.externalId);
  const blob = await getObject(cloudConfig, path);
  // 雲端原件已被刪掉（或還沒落盤）就不補建：憑空造一條會讓助手把它當新訊息處理。
  if (!blob) return false;

  let stored: WeixinCloudStoredMessage;
  try {
    stored = JSON.parse(await blob.text()) as WeixinCloudStoredMessage;
  } catch {
    return false;
  }
  if (!isCloudStoredMessage(stored)) return false;
  if (stored.content === content) return true;

  await putObject(
    cloudConfig,
    path,
    JSON.stringify({ ...stored, content, editedAt: new Date().toISOString() }, null, 2),
    "application/json",
  );
  return true;
}

export async function deleteWeixinCloudMessagesFromCloud(messages: ChatMessage[]): Promise<number> {
  const cloudConfig = loadCloudBackupConfig();
  if (!isCloudBackupConfigured(cloudConfig)) return 0;

  const paths = new Set<string>();
  for (const message of messages) {
    const sync = message.cloudSync;
    if (sync?.source === "weixin-cloud" && sync.botId && sync.externalId) {
      paths.add(weixinCloudMessagePath(sync.botId, sync.externalId));
      continue;
    }
    if (message.role !== "user" && message.role !== "assistant") continue;
    // 傳上去之後 Bot 停用過、訊息收回過都一樣要刪；同一個角色的每個 Bot 都刪一次，沒有這個檔不算錯
    for (const bot of weixinBotsOf(message)) paths.add(weixinCloudMessagePath(bot.id, `local_${message.id}`));
  }

  // 逐條容錯：一條刪失敗不連坐後面的——先把能刪的都刪掉，最後統一拋錯。
  // 失敗對使用者可見（聊天室的刪除流程會 toast 這條報錯並保留本地訊息），
  // 重試時只剩漏網的那幾條要刪，不會推倒重來。
  let deleted = 0;
  let failed = 0;
  for (const path of paths) {
    try {
      await removeObject(cloudConfig, path);
      deleted += 1;
    } catch (err) {
      failed += 1;
      console.warn("[WeixinCloudSync] remove cloud message failed:", path, err);
    }
  }
  if (failed > 0) {
    throw new Error(`有 ${failed} 條雲端訊息沒刪掉（已刪 ${deleted} 條），請重試。`);
  }
  return deleted;
}

function shouldUploadLocalWeixinMessage(message: ChatMessage): boolean {
  if (message.cloudSync?.source === "weixin-cloud") return false;
  if (message.status === "failed" || message.status === "sending") return false;
  if (message.role !== "user" && message.role !== "assistant") return false;
  if (message.isRetracted) return false;
  if (message.origin && message.origin !== "chat") return false;
  if (!message.content.trim()) return false;
  if (message.mediaType === "tool_notice" || message.mediaType === "tool_call" || message.mediaType === "tool_result" || message.mediaType === "memory_write_request") return false;
  if (message.nativeToolCalls?.length || message.nativeToolResult) return false;
  return Boolean(resolveWeixinCloudMessageTarget(message));
}

/** 這則訊息的角色綁過的 Bot，停用的也算 */
function weixinBotsOf(message: ChatMessage): WeixinBotConfig[] {
  const session = loadChatSessions().find(item => item.id === message.sessionId);
  if (!session || session.isGroup) return [];
  const characterId = loadChatContacts().find(item => item.id === session.contactId)?.characterId || session.contactId;
  // 沒部署過雲端的人，停用的 Bot 不會有東西在雲端，不必問
  const synced = loadWeixinCloudSyncConfig().enabled;
  return loadWeixinBots().filter(item => item.characterId === characterId && (synced || (item.enabled && item.botToken.trim())));
}

function resolveWeixinCloudMessageTarget(message: ChatMessage): { bot: WeixinBotConfig; session: ChatSession; characterId: string } | null {
  const session = loadChatSessions().find(item => item.id === message.sessionId);
  if (!session || session.isGroup) return null;

  const contact = loadChatContacts().find(item => item.id === session.contactId);
  const characterId = contact?.characterId || session.contactId;
  const bot = loadWeixinBots().find(item => item.enabled && item.botToken.trim() && item.characterId === characterId);
  if (!bot) return null;
  return { bot, session, characterId };
}

function weixinCloudMessagePath(botId: string, externalId: string): string {
  return `${WEIXIN_CLOUD_PREFIX}/messages/${sanitizePathPart(botId)}/${sanitizePathPart(externalId)}.json`;
}

function getDefaultWeixinCloudSyncConfig(): WeixinCloudSyncConfig {
  return { enabled: false };
}

function clampLocalAssistantPollInterval(value: unknown): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 5;
  return Math.min(60, Math.max(3, n));
}

function encodeConfigCode(json: string): string {
  if (typeof window !== "undefined" && typeof window.btoa === "function") {
    const bytes = new TextEncoder().encode(json);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return window.btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }
  if (typeof Buffer !== "undefined") {
    return Buffer.from(json, "utf8").toString("base64url");
  }
  throw new Error("目前環境不支援生成設定碼。");
}

function runtimeSnapshotPath(botId: string): string {
  return `${WEIXIN_CLOUD_PREFIX}/runtime/${sanitizePathPart(botId)}.json`;
}

function sanitizePathPart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

async function importCloudStoredMessage(
  cloudConfig: CloudBackupConfig,
  stored: WeixinCloudStoredMessage,
): Promise<{ inserted: boolean; sessionId: string }> {
  if (!isCloudStoredMessage(stored)) return { inserted: false, sessionId: "" };
  if (isLocalUploadedCloudMessage(stored)) return { inserted: false, sessionId: "" };
  const session = createOrGetSession(stored.characterId);
  if (stored.localMessageId && loadChatMessages(session.id).some(message => message.id === stored.localMessageId)) {
    return { inserted: false, sessionId: session.id };
  }
  const createdAt = resolveCloudImportedMessageCreatedAt(stored, session);
  if (stored.role === "assistant" && stored.direction === "outbound") {
    return importCloudAssistantMessage(stored, session, createdAt);
  }
  const id = cloudMessageId(stored);
  if (loadChatMessages(session.id).some(message => message.id === id)) {
    return { inserted: false, sessionId: session.id };
  }
  // 微信收到的圖片：去重之後才下載，轉成 data URL 以圖片氣泡展示
  const imageDataUrl = stored.imagePath
    ? await loadCloudStoredMessageImage(cloudConfig, stored)
    : undefined;
  const msg: ChatMessage = {
    id,
    sessionId: session.id,
    role: stored.role,
    content: imageDataUrl ? "" : stored.content,
    ...(imageDataUrl ? { mediaType: "image" as const, mediaUrl: imageDataUrl } : {}),
    status: "sent",
    createdAt,
    cloudSync: {
      source: "weixin-cloud",
      botId: stored.botId,
      externalId: stored.externalId,
      direction: stored.direction,
      syncedAt: new Date().toISOString(),
    },
  };
  return { inserted: upsertImportedChatMessage(msg).inserted, sessionId: session.id };
}

/**
 * 雲端主動回覆與觸發它的本地輸入分別使用伺服器、手機時鐘。若兩邊相差幾百
 * 毫秒，純 createdAt 排序會把回覆放到輸入前面。帶因果錨點的新訊息只在必要
 * 時向後校正；舊訊息/普通微信訊息保持原時間，避免改變既有會話排序。
 */
export function resolveCloudImportedMessageCreatedAt(
  stored: WeixinCloudStoredMessage,
  session: Pick<ChatSession, "id">,
): string {
  const sourceTime = stored.receivedAt || stored.createdAt || new Date().toISOString();
  if (stored.role !== "assistant" || stored.direction !== "outbound") return sourceTime;

  const anchorId = typeof stored.replyAfterLocalMessageId === "string"
    ? stored.replyAfterLocalMessageId.trim()
    : "";
  const localAnchor = anchorId
    ? loadChatMessages(session.id).find(message => message.id === anchorId)
    : undefined;
  const anchorTime = localAnchor?.createdAt || stored.replyAfterCreatedAt || "";
  const sourceMs = Date.parse(sourceTime);
  const anchorMs = Date.parse(anchorTime);
  if (!Number.isFinite(sourceMs) || !Number.isFinite(anchorMs)) return sourceTime;

  const rawSequence = Number(stored.replySequence);
  const sequence = Number.isInteger(rawSequence) && rawSequence >= 0
    ? Math.min(rawSequence, 1000)
    : 0;
  const minimumReplyMs = anchorMs + sequence + 1;
  return sourceMs >= minimumReplyMs ? sourceTime : new Date(minimumReplyMs).toISOString();
}

async function loadCloudStoredMessageImage(
  cloudConfig: CloudBackupConfig,
  stored: WeixinCloudStoredMessage,
): Promise<string | undefined> {
  if (!stored.imagePath || !stored.imagePath.startsWith("weixin-cloud/media/")) return undefined;
  const blob = await getObject(cloudConfig, stored.imagePath);
  if (!blob) return undefined;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (bytes.length === 0) return undefined;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const mime = stored.imageMime || blob.type || "image/jpeg";
  return `data:${mime};base64,${btoa(binary)}`;
}

/** 匯入前按角色繫結的正則指令碼整形（編輯類、placement=2），與聊天室生成/編輯路徑同一套處理。 */
function normalizeCloudAssistantContentForImport(
  stored: Pick<WeixinCloudStoredMessage, "content" | "characterId">,
  characterName: string,
): string {
  const content = stored.content;
  try {
    const bindings = loadBindingConfig();
    const slot = resolveBinding(bindings, stored.characterId, "chat");
    const allRegexes = loadRegexes();
    const regexes = (slot.regexIds || [])
      .map(id => allRegexes.find(item => item.id === id))
      .filter((item): item is RegexConfig => Boolean(item));
    if (regexes.length === 0) return content;
    const macroEngine = new MacroEngine(characterName, resolveUserIdentity(stored.characterId)?.name || "你");
    return applyEditRegex(content, regexes, 2, { macroEngine, activeTags: ["chat", "text"] });
  } catch {
    return content;
  }
}

/** 雲訊息上的快捷動作呼叫記錄統一成標記形態；v1 舊欄位只有名稱+引數，合成等價標記放末尾。 */
function normalizeStoredShortcutMarker(
  stored: WeixinCloudStoredMessage,
): { text: string; insertAt: number; name: string } | null {
  const marker = stored.shortcutMarker;
  if (
    marker && typeof marker === "object"
    && typeof marker.text === "string" && marker.text
    && typeof marker.name === "string" && marker.name
  ) {
    return {
      text: marker.text,
      insertAt: typeof marker.insertAt === "number" && Number.isFinite(marker.insertAt)
        ? marker.insertAt
        : Number.MAX_SAFE_INTEGER,
      name: marker.name,
    };
  }
  const legacy = stored.shortcutInvocation;
  if (legacy && typeof legacy === "object" && typeof legacy.name === "string" && legacy.name) {
    let argsJson = "{}";
    try { argsJson = JSON.stringify(legacy.args ?? {}); } catch { /* 保底空物件 */ }
    return {
      text: `【快捷動作：${legacy.name}${argsJson === "{}" ? "" : `(${argsJson})`}】`,
      insertAt: Number.MAX_SAFE_INTEGER,
      name: legacy.name,
    };
  }
  return null;
}

function importCloudAssistantMessage(
  stored: WeixinCloudStoredMessage,
  session: ChatSession,
  createdAt: string,
): { inserted: boolean; sessionId: string } {
  const existing = loadChatMessages(session.id).some(message =>
    message.cloudSync?.source === "weixin-cloud"
    && message.cloudSync.botId === stored.botId
    && message.cloudSync.externalId === stored.externalId
  );
  if (existing) return { inserted: false, sessionId: session.id };

  const characterName = loadCharacters().find(item => item.id === stored.characterId)?.name || "對方";
  // 兜底再剝一次幻覺時間戳：助手側已經剝過，但舊執行包/舊雲函式按老正則清洗，
  // 桶裡存量訊息仍可能殘留 (2026-08-19 13:54 Asia/Shanghai) 這類尾巴。
  // 放在正則整形之前，長按編輯時看到的原文（rawResponseText）也是乾淨的。
  const strippedContent = stripHallucinatedTimestamps(stored.content);
  // 與聊天室編輯/生成路徑保持一致：先跑角色繫結的編輯類正則整形，再解析。
  // 否則狀態列等內容與正則美化指令碼期望的格式對不上（匯入的訊息會顯示成純文本）。
  const normalizedContent = normalizeCloudAssistantContentForImport(
    { content: strippedContent, characterId: stored.characterId },
    characterName,
  );
  const parsedRaw = parseAIResponse(normalizedContent, getLatestCharacterStateValues(stored.characterId));
  // 隔著世界的角色給不了真的錢：轉帳／紅包／代付卡不存
  const parsed = { ...parsedRaw, parts: dropCrossWorldMoneyParts(parsedRaw.parts, stored.characterId) };
  // 自定義狀態列渲染戳：不蓋的話 custom 模式下 [狀態列] 原文按 markdown 渲染，看著像掉格式
  const statusRegionMode = parsed.statusPanel && isCustomStatusRegionActive(getStatusRegionConfig(session.id))
    ? ("custom" as const)
    : undefined;
  const visibleParts = parsed.parts.filter(part =>
    part.mediaType !== "voice_call"
    && part.mediaType !== "video_call"
    && part.mediaType !== "accept_red_packet"
    && part.mediaType !== "decline_red_packet"
    && part.mediaType !== "accept_transfer"
    && part.mediaType !== "decline_transfer"
    && part.mediaType !== "accept_payment_request"
    && part.mediaType !== "decline_payment_request"
  );

  // 整則就是一筆被擋下來的錢：不存，也不能把原文當成他說的話放出來
  if (parsedRaw.parts.length > 0 && parsed.parts.length === 0 && !parsed.statusPanel && !parsed.innerMonologue && parsed.stateValues.length === 0) {
    filteredObjectNames.add(`${stored.botId}/${sanitizePathPart(stored.externalId)}`);
    return { inserted: false, sessionId: session.id };
  }

  const messages: ChatMessage[] = [];
  /** 內心、狀態跟著他說的第一句；拍一拍是系統提示，帶不了 */
  const firstSpoken = visibleParts.findIndex(part => part.mediaType !== "poke");
  visibleParts.forEach((part, index) => {
    if (part.mediaType === "poke") {
      const pokeSender = (part.mediaData?.pokeSender === "我" ? characterName : part.mediaData?.pokeSender) || characterName;
      const pokeTarget = part.mediaData?.pokeTarget || "你";
      messages.push(makeCloudImportedMessage(stored, session.id, createdAt, index, {
        role: "system",
        content: `${pokeSender} 拍了拍 ${pokeTarget}`,
        mediaType: "poke",
        mediaData: { pokeSender, pokeTarget },
      }, strippedContent));
      return;
    }
    messages.push(makeCloudImportedMessage(stored, session.id, createdAt, index, {
      role: "assistant",
      content: part.content,
      mediaType: part.mediaType,
      mediaData: part.mediaData,
      statusPanel: index === firstSpoken && parsed.statusPanel ? parsed.statusPanel : undefined,
      statusRegionMode: index === firstSpoken && parsed.statusPanel ? statusRegionMode : undefined,
      innerMonologue: index === firstSpoken && parsed.innerMonologue ? parsed.innerMonologue : undefined,
      stateValues: index === firstSpoken && parsed.stateValues.length > 0 ? parsed.stateValues : undefined,
      freshStateValues: index === firstSpoken ? parsed.freshStateValues : undefined,
    }, strippedContent));
  });

  if (firstSpoken === -1 && (parsed.statusPanel || parsed.innerMonologue || parsed.stateValues.length > 0)) {
    messages.push(makeCloudImportedMessage(stored, session.id, createdAt, messages.length, {
      role: "assistant",
      content: "",
      statusPanel: parsed.statusPanel || undefined,
      statusRegionMode,
      innerMonologue: parsed.innerMonologue || undefined,
      stateValues: parsed.stateValues.length > 0 ? parsed.stateValues : undefined,
      freshStateValues: parsed.freshStateValues,
    }, strippedContent));
  }
  if (messages.length === 0) {
    messages.push(makeCloudImportedMessage(stored, session.id, createdAt, 0, {
      role: "assistant",
      content: normalizedContent,
    }, strippedContent));
  }

  // 雲端執行過的快捷動作：在標記原來所在的分條位置插入一對 tool_call（標記原文，
  // 組裝器不跳過——重新烘焙執行包時原樣進上下文，氣泡隱藏）+ tool_notice（可見
  // 灰條），與小手機內直接呼叫快捷動作的顯示一致。位置用游標掃描近似對映
  //（匯入前經過時間戳剝離/正則整形，偏移只能對齊到分條邊界），找不到就兜底放末尾。
  const marker = normalizeStoredShortcutMarker(stored);
  if (marker) {
    let insertIdx = messages.length;
    let cursor = 0;
    for (let i = 0; i < visibleParts.length && i < messages.length; i++) {
      const probe = (visibleParts[i].content || "").trim();
      const at = probe ? normalizedContent.indexOf(probe, cursor) : -1;
      if (at >= 0) {
        if (at >= marker.insertAt) { insertIdx = i; break; }
        cursor = at + probe.length;
      }
    }
    messages.splice(
      insertIdx,
      0,
      makeCloudImportedMessage(stored, session.id, createdAt, 900, {
        role: "assistant",
        content: marker.text,
        mediaType: "tool_call",
      }, strippedContent),
      makeCloudImportedMessage(stored, session.id, createdAt, 901, {
        role: "system",
        content: `發出快捷動作「${marker.name}」`,
        mediaType: "tool_notice",
      }, strippedContent),
    );
    // 時間戳按最終順序重排：原本 index 即位置（基準+index 毫秒），配對插進中間後
    // 得重新按位置遞增，否則烘焙歷史時配對會被時間序甩到末尾
    const baseTime = new Date(createdAt).getTime();
    const safeTime = Number.isFinite(baseTime) ? baseTime : Date.now();
    messages.forEach((message, position) => {
      message.createdAt = new Date(safeTime + position).toISOString();
    });
  }

  let inserted = false;
  for (const message of messages) {
    if (upsertImportedChatMessage(message).inserted) inserted = true;
  }
  return { inserted, sessionId: session.id };
}

function makeCloudImportedMessage(
  stored: WeixinCloudStoredMessage,
  sessionId: string,
  createdAt: string,
  index: number,
  patch: Partial<ChatMessage> & Pick<ChatMessage, "role" | "content">,
  rawResponseText: string = stored.content,
): ChatMessage {
  const baseTime = new Date(createdAt).getTime();
  const safeTime = Number.isFinite(baseTime) ? baseTime : Date.now();
  return {
    id: `${cloudMessageId(stored)}_${index}`,
    sessionId,
    status: "sent",
    createdAt: new Date(safeTime + index).toISOString(),
    // 同一條雲端回覆的所有分段共享批次：長按編輯時可以像普通訊息一樣
    // 編輯整個批次的原始輸出（含狀態列），儲存後重新分段。
    responseBatchId: `wxcloud_batch_${cloudMessageId(stored)}`,
    rawResponseText,
    ...patch,
    cloudSync: {
      source: "weixin-cloud",
      botId: stored.botId,
      externalId: stored.externalId,
      direction: stored.direction,
      syncedAt: new Date().toISOString(),
      ...(stored.replyAfterLocalMessageId
        ? { replyAfterLocalMessageId: stored.replyAfterLocalMessageId }
        : {}),
    },
  };
}

function cloudMessageId(stored: WeixinCloudStoredMessage): string {
  return `wxcloud_${sanitizePathPart(stored.botId)}_${sanitizePathPart(stored.externalId)}`;
}

function cloudStoredMessageTime(stored: WeixinCloudStoredMessage): string {
  return stored.receivedAt || stored.createdAt || "";
}

function isCloudStoredMessage(value: unknown): value is WeixinCloudStoredMessage {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<WeixinCloudStoredMessage>;
  return Boolean(
    item.format === "ai-phone-weixin-cloud-message"
    && item.version === 1
    && (item.direction === "inbound" || item.direction === "outbound" || item.direction === "local")
    && typeof item.botId === "string"
    && typeof item.characterId === "string"
    && typeof item.sessionId === "string"
    && typeof item.externalId === "string"
    && (item.role === "user" || item.role === "assistant" || item.role === "system")
    && typeof item.content === "string"
  );
}

function isLocalUploadedCloudMessage(stored: WeixinCloudStoredMessage): boolean {
  return stored.direction === "local"
    || Boolean(stored.localMessageId)
    || stored.externalId.startsWith("local_");
}

export function cloneMessageForCloud(message: ChatMessage): ChatMessage {
  const cloned: ChatMessage = JSON.parse(JSON.stringify(message)) as ChatMessage;
  // 影片只留文字：檔案都在手機裡，雲端讀不到
  if (cloned.mediaData?.videoFrames) delete cloned.mediaData.videoFrames;
  if (typeof cloned.mediaUrl === "string" && cloned.mediaUrl.startsWith("data:")) {
    cloned.mediaUrl = undefined;
    cloned.mediaData = {
      ...(cloned.mediaData || {}),
      label: cloned.mediaData?.label || "本機媒體未上傳到雲端",
    };
  }
  return cloned;
}

async function loadRuntimeIndex(config: CloudBackupConfig): Promise<WeixinCloudRuntimeIndex> {
  const fallback: WeixinCloudRuntimeIndex = {
    format: "ai-phone-weixin-cloud-index",
    version: 1,
    updatedAt: new Date(0).toISOString(),
    packages: [],
  };
  const blob = await getObject(config, WEIXIN_CLOUD_INDEX_PATH);
  if (!blob) return fallback; // 真的還沒有
  try {
    const parsed = JSON.parse(await blob.text()) as Partial<WeixinCloudRuntimeIndex>;
    if (parsed.format !== "ai-phone-weixin-cloud-index" || !Array.isArray(parsed.packages)) return fallback;
    return {
      format: "ai-phone-weixin-cloud-index",
      version: 1,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : fallback.updatedAt,
      packages: parsed.packages.filter(isRuntimeIndexItem),
    };
  } catch {
    throw new Error("雲端的微信清單讀不完整，稍後再試");
  }
}

async function updateRuntimeIndex(config: CloudBackupConfig, item: WeixinCloudRuntimeIndexItem): Promise<void> {
  const next: WeixinCloudRuntimeIndex = {
    format: "ai-phone-weixin-cloud-index",
    version: 1,
    updatedAt: item.updatedAt,
    packages: [item],
  };
  await putObject(config, WEIXIN_CLOUD_INDEX_PATH, JSON.stringify(next, null, 2), "application/json");
}

function getActiveWeixinCloudBots(): WeixinBotConfig[] {
  const bots = loadWeixinBots().filter(bot => bot.enabled && bot.botToken.trim());
  if (bots.length <= 1) return bots;
  return [...bots].sort((a, b) => b.addedAt.localeCompare(a.addedAt)).slice(0, 1);
}

function isRuntimeIndexItem(value: unknown): value is WeixinCloudRuntimeIndexItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<WeixinCloudRuntimeIndexItem>;
  return Boolean(
    typeof item.botId === "string"
    && typeof item.characterId === "string"
    && typeof item.characterName === "string"
    && typeof item.sessionId === "string"
    && typeof item.path === "string"
    && typeof item.updatedAt === "string"
  );
}
