"use client";

import { clipText } from "../clip-text";
import { kvGet, kvSet, registerKvMigration } from "../kv-db";
import { loadActiveAccountId } from "../account-client";
import { loadCloudBackupConfig, isCloudBackupConfigured, type CloudBackupConfig } from "../cloud-backup/config";
import { claimObject, getObject, listObjects, putObject, removeObject } from "../cloud-backup/storage-client";
import {
  BRIDGE_INBOX_PREFIX,
  BRIDGE_OUTBOX_QUEUE_PATH,
  BRIDGE_STATE_PREFIX,
  type BridgeFeedEntry,
  type BridgeItem,
  type BridgeOutboxEntry,
  type BridgeRule,
} from "./types";
import { bridgeTargets } from "./text";

const BRIDGE_RULES_KEY = "ai_phone_reality_bridge_rules_v1";
const BRIDGE_FEED_KEY = "ai_phone_reality_bridge_feed_v1";
const BRIDGE_WAITING_KEY = "float_bridge_waiting_v1";
registerKvMigration(BRIDGE_WAITING_KEY);
const BRIDGE_SETTINGS_KEY = "ai_phone_reality_bridge_settings_v1";
const BRIDGE_DATA_ITEMS_KEY = "ai_phone_reality_bridge_data_items_v1";
const BRIDGE_SHORTCUT_ACTIONS_KEY = "ai_phone_reality_bridge_shortcut_actions_v1";
const BRIDGE_RULE_RUNS_KEY = "ai_phone_reality_bridge_rule_runs_v1";
const BRIDGE_SCREEN_CHAT_KEY = "ai_phone_reality_bridge_screen_chat_v1";
const BRIDGE_EMAIL_READY_KEY = "ai_phone_reality_bridge_email_ready_v1";
const FEED_LIMIT = 200;

registerKvMigration(BRIDGE_RULES_KEY);
registerKvMigration(BRIDGE_FEED_KEY);
registerKvMigration(BRIDGE_SETTINGS_KEY);
registerKvMigration(BRIDGE_DATA_ITEMS_KEY);
registerKvMigration(BRIDGE_SHORTCUT_ACTIONS_KEY);
registerKvMigration(BRIDGE_RULE_RUNS_KEY);
registerKvMigration(BRIDGE_SCREEN_CHAT_KEY);
registerKvMigration(BRIDGE_EMAIL_READY_KEY);

export type BridgeSettings = {
  enabled: boolean;
  pollSeconds: number;
  /** 總開關：收到的每條橋資料都廣播 bridge.data 事件給已訂閱的自定義 APP（無需逐條規則勾選） */
  broadcastToApps: boolean;
};

const DEFAULT_SETTINGS: BridgeSettings = { enabled: true, pollSeconds: 20, broadcastToApps: true };

export function loadBridgeSettings(): BridgeSettings {
  try {
    const raw = kvGet(BRIDGE_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<BridgeSettings>;
    return {
      /* 缺失鍵視為開啟（預設開），僅顯式 false 視為使用者關閉 */
      enabled: parsed.enabled !== false,
      pollSeconds: Math.max(10, Math.min(300, Number(parsed.pollSeconds) || 20)),
      broadcastToApps: parsed.broadcastToApps !== false,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveBridgeSettings(settings: BridgeSettings): void {
  const wasEnabled = loadBridgeSettings().enabled;
  kvSet(BRIDGE_SETTINGS_KEY, JSON.stringify(settings));
  // 接收開關一變就通知同步器，關掉時雲端那份才清得掉
  if (wasEnabled !== settings.enabled && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("reality-bridge-rules-updated"));
  }
}

export function bridgeConnection(): { config: CloudBackupConfig; ready: boolean } {
  const config = loadCloudBackupConfig();
  return { config, ready: isCloudBackupConfigured(config) };
}

/* ---------- 規則 ---------- */

export function loadBridgeRules(): BridgeRule[] {
  try {
    const raw = kvGet(BRIDGE_RULES_KEY);
    const parsed = raw ? JSON.parse(raw) as unknown : [];
    return Array.isArray(parsed) ? parsed.filter(r => r && typeof r === "object") as BridgeRule[] : [];
  } catch {
    return [];
  }
}

/** 這條規則跑起來會不會用到模型（記成 TA 自己說的就不會回話） */
export const usesModel = (rule: BridgeRule): boolean => {
  const chat = rule.actions?.chat;
  return (rule.process?.mode === "ai" && Boolean(rule.process.prompt?.trim()))
    || Boolean(chat?.characterId && chat.requestReply && (chat.historyRole || chat.role) !== "assistant");
};

export function saveBridgeRules(rules: BridgeRule[]): void {
  const stored = new Map(loadBridgeRules().map(rule => [rule.id, rule]));
  const until = new Date().toISOString();
  const next = rules.slice(0, 100).map(rule => {
    const old = stored.get(rule.id);
    if (!old) return rule;
    const targets = bridgeTargets(old.actions);
    const history = targets === bridgeTargets(rule.actions)
      ? old.targetHistory
      : [...(old.targetHistory ?? []), { until, targets }].slice(-10);
    return history ? { ...rule, targetHistory: history } : rule;
  });
  kvSet(BRIDGE_RULES_KEY, JSON.stringify(next));
  // 離線聯動：規則變了通知同步器重新整理服務端快照
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("reality-bridge-rules-updated"));
  }
}

/* ---------- 螢幕速聊（懸浮球截圖 → 同步彈窗對話） ---------- */

export type ScreenChatSettings = {
  enabled: boolean;
  /** 彈窗裡回話的角色 */
  characterId: string;
};

const DEFAULT_SCREEN_CHAT: ScreenChatSettings = { enabled: false, characterId: "" };
const SCREEN_CHAT_ACK_PREFIX = "screen_chat_ack_v1:";

export function loadScreenChatSettings(): ScreenChatSettings {
  try {
    const raw = kvGet(BRIDGE_SCREEN_CHAT_KEY);
    if (!raw) return { ...DEFAULT_SCREEN_CHAT };
    const parsed = JSON.parse(raw) as Partial<ScreenChatSettings>;
    return {
      enabled: parsed.enabled === true,
      characterId: typeof parsed.characterId === "string" ? parsed.characterId : "",
    };
  } catch {
    return { ...DEFAULT_SCREEN_CHAT };
  }
}

/** 最近已經完整合並進小手機聊天記錄的雲端螢幕速聊輪次。 */
export function loadScreenChatAck(characterId: string): number {
  const value = Number(kvGet(`${SCREEN_CHAT_ACK_PREFIX}${characterId}`));
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export function saveScreenChatAck(characterId: string, sequence: number): void {
  if (!characterId || !Number.isSafeInteger(sequence) || sequence <= loadScreenChatAck(characterId)) return;
  kvSet(`${SCREEN_CHAT_ACK_PREFIX}${characterId}`, String(sequence));
  if (typeof window !== "undefined") {
    // 立即重傳帶確認序號的新快照；下一次雲端請求便會裁掉已回端的增量，避免上下文重複。
    window.dispatchEvent(new CustomEvent("reality-bridge-rules-updated"));
  }
}

export function saveScreenChatSettings(settings: ScreenChatSettings): void {
  kvSet(BRIDGE_SCREEN_CHAT_KEY, JSON.stringify(settings));
  // 快照走離線聯動同一條同步鏈路：設定變了通知同步器重傳
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("reality-bridge-rules-updated"));
  }
}

/* ---------- 手機資料項（使用者自定義的狀態快照，對映為「現實橋」套裝子工具） ---------- */

export type BridgeDataItem = {
  id: string;
  /** 角色看到的工具名，如「檢視健康資料」 */
  name: string;
  /** 雲端路徑標識：bridge-state/<key>.json */
  key: string;
  /** 寫給角色的說明（這是什麼資料、大概格式） */
  description: string;
  createdAt: string;
};

export function loadBridgeDataItems(): BridgeDataItem[] {
  try {
    const raw = kvGet(BRIDGE_DATA_ITEMS_KEY);
    const parsed = raw ? JSON.parse(raw) as unknown : [];
    return Array.isArray(parsed)
      ? (parsed as BridgeDataItem[]).filter(item => item && typeof item === "object" && item.name && item.key)
      : [];
  } catch {
    return [];
  }
}

export function saveBridgeDataItems(items: BridgeDataItem[]): void {
  kvSet(BRIDGE_DATA_ITEMS_KEY, JSON.stringify(items.slice(0, 30)));
}

export function sanitizeBridgeDataKey(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
}

/* ---------- 快捷動作（使用者登記後對映為「現實橋」套裝子工具） ---------- */

export type BridgeShortcutResultMode = "none" | "text" | "image";
export type BridgeShortcutDeliveryMode = "push" | "email";

export type BridgeShortcutAction = {
  id: string;
  /** 角色看到的工具名，如「開啟微信並截圖」 */
  name: string;
  /** iPhone「快捷指令」App 中的準確名稱 */
  shortcutName: string;
  /** 點選 Web Push 執行，或由 iOS 郵件自動化無確認執行 */
  deliveryMode: BridgeShortcutDeliveryMode;
  /** 告訴角色何時使用該動作 */
  description: string;
  /** 角色呼叫引數的 JSON Schema；空物件表示無引數 */
  parameterSchema: string;
  /** 是否等待快捷指令把文本或圖片回傳給當前一輪角色 */
  resultMode: BridgeShortcutResultMode;
  /** 命令過期時間，也是等待結果的最長時間 */
  expiresInSeconds: number;
  enabled: boolean;
  createdAt: string;
};

function normalizeShortcutResultMode(value: unknown): BridgeShortcutResultMode {
  return value === "text" || value === "image" ? value : "none";
}

function normalizeShortcutDeliveryMode(value: unknown): BridgeShortcutDeliveryMode {
  return value === "email" ? "email" : "push";
}

export function loadBridgeShortcutActions(): BridgeShortcutAction[] {
  try {
    const raw = kvGet(BRIDGE_SHORTCUT_ACTIONS_KEY);
    const parsed = raw ? JSON.parse(raw) as unknown : [];
    if (!Array.isArray(parsed)) return [];
    return (parsed as Partial<BridgeShortcutAction>[])
      .filter(item => item && typeof item === "object" && item.name && item.shortcutName)
      .map(item => {
        return {
          id: String(item.id || `shortcut_${Date.now().toString(36)}`),
          name: String(item.name).trim().slice(0, 30),
          shortcutName: String(item.shortcutName).trim().slice(0, 80),
          deliveryMode: normalizeShortcutDeliveryMode(item.deliveryMode),
          description: String(item.description || "").trim().slice(0, 300),
          parameterSchema: String(item.parameterSchema || "{}").slice(0, 8000),
          resultMode: normalizeShortcutResultMode(item.resultMode),
          expiresInSeconds: Math.max(30, Math.min(900, Number(item.expiresInSeconds) || 120)),
          enabled: item.enabled !== false,
          createdAt: String(item.createdAt || new Date().toISOString()),
        };
      })
      .filter(item => item.name && item.shortcutName)
      .slice(0, 30);
  } catch {
    return [];
  }
}

export function saveBridgeShortcutActions(actions: BridgeShortcutAction[]): void {
  kvSet(BRIDGE_SHORTCUT_ACTIONS_KEY, JSON.stringify(actions.slice(0, 30)));
}

/* ---------- 郵件通道就緒快取 ----------
 * 「站點已配好發信服務 + 收件人已驗證」這件事只有介面知道，而提示片語裝
 * （availableActions）是同步的，取不了介面，所以把結論快取下來。
 * 讀不到就當沒就緒——寧可少給一個動作，也不讓角色請求一個發不出去的動作。
 *
 * 帶過期時間：使用者取消郵箱驗證、或站點把發信服務撤了，快取不會一直停在
 * 「可用」上讓角色白白承諾。過期後由橋同步（push-bridge-sync）自動續期，
 * 不依賴使用者主動進現實橋頁面，也不會讓不同裝置長期給出不同答案。 */
const SHORTCUT_EMAIL_READY_TTL_MS = 12 * 60 * 60 * 1000;

type ShortcutEmailReadyCache = { ready: boolean; at: number; accountId: string };

function readShortcutEmailReadyCache(): ShortcutEmailReadyCache | null {
  try {
    const raw = kvGet(BRIDGE_EMAIL_READY_KEY);
    if (!raw) return null;
    // 舊版寫的是裸 "1"/"0"（無時間戳）：一律當作已過期，走一次續期即可。
    if (raw === "1" || raw === "0") return null;
    const parsed = JSON.parse(raw) as Partial<ShortcutEmailReadyCache>;
    if (typeof parsed?.ready !== "boolean" || typeof parsed?.at !== "number") return null;
    // 換賬號後不復用上一個賬號的結論（快取無賬號維度會導致跨賬號誤判）
    if ((parsed.accountId || "") !== loadActiveAccountId()) return null;
    // 時間比現在晚很多（手機時間調過）：當成過期，重新查一次
    if (parsed.at - Date.now() > 5 * 60 * 1000) return null;
    return { ready: parsed.ready, at: parsed.at, accountId: parsed.accountId || "" };
  } catch {
    return null;
  }
}

export function loadShortcutEmailReady(): boolean {
  const cache = readShortcutEmailReadyCache();
  if (!cache) return false;
  return cache.ready && Date.now() - cache.at < SHORTCUT_EMAIL_READY_TTL_MS;
}

/** 快取是否需要續期（不存在、已過期、或曾經寫壞）。 */
export function shortcutEmailReadyNeedsRefresh(): boolean {
  const cache = readShortcutEmailReadyCache();
  return !cache || Date.now() - cache.at >= SHORTCUT_EMAIL_READY_TTL_MS;
}

export function saveShortcutEmailReady(ready: boolean): void {
  try {
    kvSet(BRIDGE_EMAIL_READY_KEY, JSON.stringify({
      ready,
      at: Date.now(),
      accountId: loadActiveAccountId(),
    } satisfies ShortcutEmailReadyCache));
  } catch { /* 快取寫失敗只是少給一個動作，不影響主流程 */ }
}

export function parseBridgeActionParameterSchema(value: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(value || "{}") as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const schema = parsed as Record<string, unknown>;
    if (schema.type !== undefined && schema.type !== "object") return null;
    if (schema.properties !== undefined
      && (!schema.properties || typeof schema.properties !== "object" || Array.isArray(schema.properties))) return null;
    if (schema.required !== undefined
      && (!Array.isArray(schema.required) || schema.required.some(item => typeof item !== "string"))) return null;
    return schema;
  } catch {
    return null;
  }
}

/** 讀取單個狀態快照：內容 + 雲端更新時間（來自儲存後設資料，快捷指令無需自帶時間戳） */
export async function readBridgeStateSnapshot(
  config: CloudBackupConfig,
  key: string,
): Promise<{ text: string; updatedAt?: string } | null> {
  // 先拿時間再讀內容：中間又上傳的話，內容只會比標的時間新，不會把舊內容說成剛更新
  let updatedAt: string | undefined;
  try {
    const objects = await listObjects(config, BRIDGE_STATE_PREFIX, 100);
    updatedAt = objects.find(obj => obj.name === `${key}.json`)?.updatedAt;
  } catch { /* 拿不到更新時間就不帶 */ }
  const blob = await getObject(config, `${BRIDGE_STATE_PREFIX}${key}.json`);
  if (!blob) return null;
  return { text: clipText(await blob.text(), 4000), updatedAt };
}

/**
 * 讀取全部狀態快照。
 * 不給 limit＝「檢視全部手機資料」給角色看的：只給資料項清單裡還在的。
 * 給 limit＝自定義 APP 讀取：照雲端上有的給。
 */
export async function readAllBridgeStateSnapshots(
  config: CloudBackupConfig,
  limit?: number,
): Promise<Array<{ key: string; text: string; updatedAt?: string }>> {
  const listed = limit === undefined ? new Set(loadBridgeDataItems().map(item => `${item.key}.json`)) : null;
  const objects = (await listObjects(config, BRIDGE_STATE_PREFIX, 100))
    .filter(obj => obj.name.endsWith(".json") && (!listed || listed.has(obj.name)))
    .slice(0, limit ?? 30);
  const out: Array<{ key: string; text: string; updatedAt?: string }> = [];
  let failed = 0;
  for (const obj of objects) {
    try {
      const blob = await getObject(config, BRIDGE_STATE_PREFIX + obj.name);
      if (!blob) continue;
      out.push({
        key: obj.name.replace(/\.json$/, ""),
        text: clipText(await blob.text(), 800),
        updatedAt: obj.updatedAt,
      });
    } catch { failed += 1; /* 單個快照讀失敗不影響其餘 */ }
  }
  // 一份都沒讀到不能當成「手機沒有上傳過」
  if (failed > 0 && out.length === 0) throw new Error("手機資料讀取失敗，請稍後再試");
  return out;
}

/* ---------- 觸發間隔（記錄每條聯動的上次觸發時間） ---------- */

function loadRuleRuns(): Record<string, string> {
  try {
    const raw = kvGet(BRIDGE_RULE_RUNS_KEY);
    const parsed = raw ? JSON.parse(raw) as unknown : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, string>
      : {};
  } catch {
    return {};
  }
}

/** 全部觸發記錄（ruleId → ISO 時間）：離線聯動同步給服務端做冷卻判斷。 */
export function getBridgeRuleRunsMap(): Record<string, string> {
  return loadRuleRuns();
}

/** 合併服務端的觸發記錄（服務端處理期間的冷卻狀態回灌本地）。 */
export function mergeBridgeRuleRuns(serverRuns: Record<string, string>): void {
  const runs = loadRuleRuns();
  let changed = false;
  for (const [ruleId, iso] of Object.entries(serverRuns)) {
    const serverTime = Date.parse(iso);
    if (!Number.isFinite(serverTime)) continue;
    const localTime = runs[ruleId] ? Date.parse(runs[ruleId]) : 0;
    if (serverTime > localTime) {
      runs[ruleId] = iso;
      changed = true;
    }
  }
  if (changed) kvSet(BRIDGE_RULE_RUNS_KEY, JSON.stringify(runs));
}

/** 該聯動上次觸發的時間戳（毫秒）；從未觸發返回 0。 */
export function getBridgeRuleLastRunAt(ruleId: string): number {
  const iso = loadRuleRuns()[ruleId];
  const time = iso ? new Date(iso).getTime() : Number.NaN;
  return Number.isFinite(time) ? time : 0;
}

export function markBridgeRuleRun(ruleId: string): void {
  const runs = loadRuleRuns();
  runs[ruleId] = new Date().toISOString();
  const keys = Object.keys(runs);
  if (keys.length > 200) {
    // 防止已刪除規則的記錄無限堆積：只保留最近 100 條
    keys.sort((a, b) => (runs[a] < runs[b] ? -1 : 1))
      .slice(0, keys.length - 100)
      .forEach(key => delete runs[key]);
  }
  kvSet(BRIDGE_RULE_RUNS_KEY, JSON.stringify(runs));
}

/* ---------- 本地流水 ---------- */

export function loadBridgeFeed(): BridgeFeedEntry[] {
  try {
    const raw = kvGet(BRIDGE_FEED_KEY);
    const parsed = raw ? JSON.parse(raw) as unknown : [];
    return Array.isArray(parsed) ? parsed as BridgeFeedEntry[] : [];
  } catch {
    return [];
  }
}

export function appendBridgeFeed(entry: BridgeFeedEntry): void {
  const next = [entry, ...loadBridgeFeed()].slice(0, FEED_LIMIT);
  kvSet(BRIDGE_FEED_KEY, JSON.stringify(next));
}

export const BRIDGE_PAUSED_NOTE = "暫停中，恢復後再處理";

/** 暫停時收下的那一筆補跑完：併回原本那一筆，一次接收只算一筆 */
export function completeBridgeFeed(entry: BridgeFeedEntry, ruleNames: string[]): void {
  const feed = loadBridgeFeed();
  const done = new Set(ruleNames.map(name => `「${name}」${BRIDGE_PAUSED_NOTE}`));
  const at = feed.findIndex(old => old.id === entry.id && old.type === entry.type && old.payload === entry.payload
    && old.actions.some(action => done.has(action)));
  if (at < 0) return appendBridgeFeed(entry);
  const old = feed[at];
  feed[at] = {
    ...old,
    rules: [...new Set([...old.rules, ...entry.rules])],
    actions: [...old.actions.filter(action => !done.has(action)), ...entry.actions],
    processed: entry.processed ?? old.processed,
    error: entry.error ?? old.error,
  };
  kvSet(BRIDGE_FEED_KEY, JSON.stringify(feed));
}

export function clearBridgeFeed(): void {
  kvSet(BRIDGE_FEED_KEY, "[]");
}

/* ---------- 收件箱（使用者自己的 Supabase Storage） ---------- */

const PAYLOAD_MAX = 8000;

/** 清單和欄位只留前面幾個，並寫明少了多少 */
function trimPayload(value: unknown, keep: number): unknown {
  if (typeof value === "string") return value.length > 80 ? `${clipText(value, 80)}…` : value;
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    const head = value.slice(0, keep).map(item => trimPayload(item, keep));
    return value.length > keep ? [...head, `…另有 ${value.length - keep} 項沒有放進來`] : head;
  }
  const entries = Object.entries(value);
  const head = entries.slice(0, keep).map(([key, item]) => [key, trimPayload(item, keep)]);
  if (entries.length > keep) head.push(["…", `另有 ${entries.length - keep} 欄沒有放進來`]);
  return Object.fromEntries(head);
}

/** 太長時先把裡面的長文字截短，再少放幾項，整份一直是讀得懂的 JSON */
function packPayload(payload: unknown): string {
  for (const max of [Infinity, 2000, 400, 80]) {
    const text = JSON.stringify(payload, (_key, value) => typeof value === "string" && value.length > max ? `${clipText(value, max)}…` : value);
    if (text.length <= PAYLOAD_MAX) return text;
  }
  for (const keep of [1000, 300, 100, 30, 10, 3, 1]) {
    const text = JSON.stringify(trimPayload(payload, keep));
    if (text.length <= PAYLOAD_MAX) return text;
  }
  return JSON.stringify("內容太長，沒有放進來");
}

export function parseBridgeItem(name: string, text: string): BridgeItem | null {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const type = clipText(String(parsed.type ?? "").trim(), 60);
    if (!type) return null;
    const rawPayload = parsed.payload;
    const payload = typeof rawPayload === "string"
      ? clipText(rawPayload, PAYLOAD_MAX)
      : packPayload(rawPayload ?? "");
    return {
      id: name,
      type,
      payload,
      createdAt: String(parsed.createdAt ?? new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

/** 拉取並清空收件箱，返回解析成功的條目。
 *  刪除即認領：只處理真正由本次刪除取走的檔案——刪除失敗（如 key 無刪除許可權）
 *  則跳過留給下次，絕不「處理了卻刪不掉」導致每輪輪詢重複觸發；
 *  404 表示服務端掃描或其他標籤頁已搶先取走，同樣跳過。 */
/** 全部暫停時先收下、還沒處理的：恢復後才跑那幾條要用 AI 的規則 */
export type BridgeWaiting = { item: BridgeItem; ruleIds: string[] };
export function loadBridgeWaiting(): BridgeWaiting[] {
  try { const list: unknown = JSON.parse(kvGet(BRIDGE_WAITING_KEY) || "[]"); return Array.isArray(list) ? list.filter(entry => entry?.item?.id && Array.isArray(entry.ruleIds)) as BridgeWaiting[] : []; } catch { return []; }
}
export function addBridgeWaiting(entry: BridgeWaiting): void {
  // 同一秒的兩個檔案可能同名：內容也一樣才算同一筆
  const same = ({ item }: BridgeWaiting) => item.id === entry.item.id && item.type === entry.item.type
    && item.payload === entry.item.payload && item.createdAt === entry.item.createdAt;
  kvSet(BRIDGE_WAITING_KEY, JSON.stringify([...loadBridgeWaiting().filter(old => !same(old)), entry]));
}
/** 先拿掉再處理：處理到一半關掉也不會同一筆再送一次 */
export function takeBridgeWaiting(): BridgeWaiting | null {
  const [first, ...rest] = loadBridgeWaiting();
  if (!first) return null;
  kvSet(BRIDGE_WAITING_KEY, JSON.stringify(rest));
  return first;
}

/** 讀不懂的收件檔留在雲端給使用者查；這次開著 App 期間記住，不重複下載 */
const unreadableInbox = new Set<string>();

export async function pullBridgeInbox(config: CloudBackupConfig, limit = 30): Promise<BridgeItem[]> {
  // 多列幾筆，留著的壞檔才不會把後面的擋住
  const objects = await listObjects(config, BRIDGE_INBOX_PREFIX, limit + unreadableInbox.size);
  const items: BridgeItem[] = [];
  for (const obj of objects) {
    if (!obj.name || obj.name.endsWith("/")) continue;
    const path = BRIDGE_INBOX_PREFIX + obj.name;
    const version = `${path}@${obj.updatedAt ?? ""}`;
    if (unreadableInbox.has(version)) continue;
    try {
      const blob = await getObject(config, path);
      if (!blob) continue;
      const item = parseBridgeItem(obj.name, await blob.text());
      if (!item) {
        unreadableInbox.add(version);
        console.warn("[現實橋] 收件箱有一筆讀不懂，先留在雲端", path);
        continue;
      }
      if (await claimObject(config, path)) items.push(item);
    } catch (err) {
      console.warn("[現實橋] 收件箱條目認領失敗，留待下次", path, err);
    }
  }
  items.sort((a, b) => a.id.localeCompare(b.id));
  return items;
}

/* ---------- 發件箱（單一 queue.json，iPhone 執行器取走後刪除） ---------- */

let bridgeOutboxMutationQueue: Promise<void> = Promise.resolve();
const BRIDGE_OUTBOX_LOCK_NAME = "ai-phone-reality-bridge-outbox";

async function serializeBridgeOutboxMutation<T>(mutation: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && "locks" in navigator) {
    return await navigator.locks.request(BRIDGE_OUTBOX_LOCK_NAME, mutation);
  }
  const result = bridgeOutboxMutationQueue.then(mutation, mutation);
  bridgeOutboxMutationQueue = result.then(() => undefined, () => undefined);
  return await result;
}

async function loadBridgeOutboxQueue(config: CloudBackupConfig): Promise<BridgeOutboxEntry[]> {
  const blob = await getObject(config, BRIDGE_OUTBOX_QUEUE_PATH);
  if (!blob) return [];
  const text = await blob.text();
  if (!text.trim()) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { parsed = null; }
  // 讀不懂不能當成空的：接著寫入會把原本排著的蓋掉
  if (!Array.isArray(parsed)) throw new Error("現實橋發件箱的內容讀不懂，沒有覆寫；清空發件箱後可以再試");
  return parsed as BridgeOutboxEntry[];
}

const OUTBOX_LIMIT = 50;
const OUTBOX_NEAR = 45;
let outboxTold = 0;

/** iPhone 一直沒來拿，清單快滿或已經擠掉最舊的：說一聲。同一段時間各說一次，拿走之後重新算 */
function noticeOutboxFull(count: number, dropped: number): void {
  const level = dropped > 0 ? 2 : count >= OUTBOX_NEAR ? 1 : 0;
  if (level <= outboxTold) { if (level === 0) outboxTold = 0; return; }
  outboxTold = level;
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("global-notice", { detail: level === 2
    ? `現實橋等 iPhone 來拿的滿 ${OUTBOX_LIMIT} 件了，最舊的已經丟掉，之後每多一件就再丟一件`
    : `現實橋等 iPhone 來拿的有 ${count} 件了，滿 ${OUTBOX_LIMIT} 件會丟掉最舊的` }));
}

export async function appendBridgeOutbox(
  config: CloudBackupConfig,
  entry: Omit<BridgeOutboxEntry, "id" | "createdAt">,
): Promise<BridgeOutboxEntry> {
  const full: BridgeOutboxEntry = {
    ...entry,
    id: `ob_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
  };

  return serializeBridgeOutboxMutation(async () => {
    let queue = await loadBridgeOutboxQueue(config);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const all = [...queue.filter(item => item.id !== full.id), full];
      const next = all.slice(-OUTBOX_LIMIT);
      await putObject(config, BRIDGE_OUTBOX_QUEUE_PATH, JSON.stringify(next), "application/json");

      const confirmed = await loadBridgeOutboxQueue(config);
      if (confirmed.some(item => item.id === full.id)) {
        noticeOutboxFull(next.length, all.length - next.length);
        return full;
      }
      queue = confirmed;
    }
    throw new Error("現實橋發件箱寫入後校驗失敗。");
  });
}

export async function readBridgeOutbox(config: CloudBackupConfig): Promise<BridgeOutboxEntry[]> {
  return loadBridgeOutboxQueue(config);
}

export async function clearBridgeOutbox(config: CloudBackupConfig): Promise<void> {
  await serializeBridgeOutboxMutation(() => removeObject(config, BRIDGE_OUTBOX_QUEUE_PATH));
}
