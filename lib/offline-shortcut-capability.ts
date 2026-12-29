// 離線快捷動作能力：給離線生成快照注入"角色可呼叫快捷動作"的說明。
// 角色在離線回覆裡輸出【快捷動作：名稱】，雲端生成器（push-generate /
// push-bridge）識別標記後經個人閘道器 shortcut-create 建立命令並推送執行
// 通知，使用者點一下即執行——與【撥打電話】同一套標記模式。
// 動作目錄由 push-bridge-sync 同步到 push_bridge_config.shortcut_actions，
// 僅個人雲啟用且現實橋能力開啟時生效（站點線不注入、不同步）。

import { getWeixinCloudDeployedAt } from "./cloud-deploy-status";
import { getInternalCapability, REALITY_BRIDGE_CAPABILITY_ID } from "./internal-capability-storage";
import type { LLMMessage } from "./llm-prompt-assembler";
import { isPersonalPushCloudActive } from "./personal-push-cloud";
import {
  loadBridgeShortcutActions,
  loadShortcutEmailReady,
  parseBridgeActionParameterSchema,
  type BridgeShortcutAction,
} from "./reality-bridge/storage";
import { loadWeixinBots } from "./weixin-storage";

export type OfflineShortcutAction = {
  actionId: string;
  name: string;
  shortcutName: string;
  /** 雲端據此決定投遞通道：push 走個人雲 Web Push，email 轉投站點代發。 */
  deliveryMode: "push" | "email";
  resultMode: "none" | "text" | "image";
  expiresInSeconds?: number;
  /** 動作說明：微信通道的能力選單裡給角色看 */
  description?: string;
  /** 引數 JSON Schema 原文：雲端（微信通道等）據此教角色寫帶參標記；沒配引數則為空 */
  parameterSchema?: string;
};

// 離線續跑佔位符（整值精確匹配，與前臺續跑同一套替換契約）：
// 雲端建立需回傳的快捷命令後，把角色剛生成的回覆代入 REPLY 佔位並武裝
// shortcut_resume 任務；結果回傳後由 push-generate 把結果/圖片代入生成下一輪。
export const OFFLINE_SHORTCUT_REPLY_MARKER = "__FLOAT_OFFLINE_SHORTCUT_REPLY__";
export const OFFLINE_SHORTCUT_RESULT_MARKER = "__FLOAT_OFFLINE_SHORTCUT_RESULT__";
export const OFFLINE_SHORTCUT_IMAGE_MARKER = "__FLOAT_OFFLINE_SHORTCUT_IMAGE__";

export type OfflineShortcutContinuation = {
  request: { url: string; headers: Record<string, string>; body: Record<string, unknown>; providerKind: string };
  replyMarker: string;
  resultMarker: string;
  imageMarker: string;
  /** 該角色 API 的影像識別開關：關著時雲端不注入圖片，只在圖片位代入一句說明 */
  visionEnabled: boolean;
};

/** 有會回傳結果的快捷動作時，預掛一份"結果續跑"快照（與前臺 text 式續跑同構）。 */
export function buildOfflineShortcutContinuation(
  llmMessages: LLMMessage[],
  buildRequest: (messages: LLMMessage[]) => OfflineShortcutContinuation["request"],
  visionEnabled: boolean,
): OfflineShortcutContinuation | null {
  if (!availableActions().some(action => action.resultMode !== "none")) return null;
  try {
    const messages: LLMMessage[] = [
      ...llmMessages,
      { role: "assistant", content: OFFLINE_SHORTCUT_REPLY_MARKER },
      { role: "user", content: OFFLINE_SHORTCUT_RESULT_MARKER },
      { role: "user", content: OFFLINE_SHORTCUT_IMAGE_MARKER },
    ];
    return {
      request: buildRequest(messages),
      replyMarker: OFFLINE_SHORTCUT_REPLY_MARKER,
      resultMarker: OFFLINE_SHORTCUT_RESULT_MARKER,
      imageMarker: OFFLINE_SHORTCUT_IMAGE_MARKER,
      visionEnabled,
    };
  } catch {
    return null;
  }
}

/** 現實橋離線動作的公共門檻：個人雲啟用 + 能力開啟。 */
function bridgeActionsUsable(): boolean {
  if (typeof window === "undefined" || !isPersonalPushCloudActive()) return false;
  const capability = getInternalCapability(REALITY_BRIDGE_CAPABILITY_ID);
  return Boolean(capability && capability.enabled && capability.mode !== "off");
}

function availableActions(): BridgeShortcutAction[] {
  if (!bridgeActionsUsable()) return [];
  // 郵件送達的動作由站點代發（個人雲自己沒有發信服務），所以只有在站點確實
  // 配好了發信服務、且收件人驗證過時才交給角色——否則它會請求一個必然
  // 送不出去的動作。就緒狀態帶過期時間，由橋同步負責續期。
  const emailReady = loadShortcutEmailReady();
  return loadBridgeShortcutActions()
    .filter(action => action.enabled && (action.deliveryMode !== "email" || emailReady))
    .slice(0, 20);
}

/**
 * 是否登記過啟用中的郵件送達動作。**刻意不看就緒快取**——否則會鎖死：
 * 快取為假 → 目錄裡篩不出郵件動作 → 沒人去建立站點關聯、也沒人去續期快取 →
 * 快取永遠為假。橋同步據此決定要不要建關聯並重新整理就緒狀態。
 */
/**
 * 允許雲端代發的郵件動作 actionId 名單，同步給站點做白名單校驗。
 * 與 hasConfiguredEmailShortcutActions 同樣讀原始清單——就緒快取為假時也要把
 * 名單登記上去，否則「站點沒白名單 → 一律拒發 → 永遠就緒不了」會互相鎖死。
 */
export function listEmailShortcutActionIds(): string[] {
  if (!bridgeActionsUsable()) return [];
  return loadBridgeShortcutActions()
    .filter(action => action.enabled && action.deliveryMode === "email")
    .map(action => action.id)
    .slice(0, 40);
}

export function hasConfiguredEmailShortcutActions(): boolean {
  if (!bridgeActionsUsable()) return false;
  return loadBridgeShortcutActions().some(action => action.enabled && action.deliveryMode === "email");
}

/** 同步給雲端的動作目錄（雲端按 name 精確匹配標記裡的動作名）。 */
export function listOfflineShortcutActions(): OfflineShortcutAction[] {
  return availableActions().map(action => ({
    actionId: action.id,
    name: action.name,
    shortcutName: action.shortcutName,
    deliveryMode: action.deliveryMode,
    resultMode: action.resultMode,
    expiresInSeconds: action.expiresInSeconds,
    ...(action.description?.trim() ? { description: action.description.trim().slice(0, 200) } : {}),
    // 引數 schema 只同步解析得通的：雲端拿它教角色寫帶參標記，壞 JSON 教不了
    ...(action.parameterSchema?.trim() && parseBridgeActionParameterSchema(action.parameterSchema)
      ? { parameterSchema: action.parameterSchema.trim().slice(0, 8000) }
      : {}),
  }));
}

/** 角色離線時可用的微信送達通道：個人雲啟用 + 微信雲助手已部署 + 角色綁定了 bot。 */
export function offlineWeixinBotIdFor(characterId: string): string {
  if (typeof window === "undefined" || !isPersonalPushCloudActive()) return "";
  if (!getWeixinCloudDeployedAt()) return "";
  const bot = loadWeixinBots().find(entry => entry.enabled && entry.characterId === characterId);
  return bot?.id ?? "";
}

/** 快照注入：告訴角色離線訊息可以改送微信。返回繫結的 botId（無通道時為空串）。 */
export function maybeAppendWeixinChannel(llmMessages: LLMMessage[], characterId: string): string {
  const botId = offlineWeixinBotIdFor(characterId);
  if (!botId) return "";
  llmMessages.push({
    role: "system",
    content: "（可選能力：對方現在沒有在看你們的聊天，這條訊息TA可能不會馬上看到。"
      + "你和TA在現實中的真實微信上也有聯絡——如果你更想把這條訊息發到TA的真實微信"
      + "（注意：是TA現實裡的微信 App，不是你們這臺手機裡的微信），"
      + "就在回覆的第一行單獨輸出【發到微信】，從第二行開始照常寫正文。"
      + "不合適就不要輸出，也不要提及本條說明。）",
  });
  return botId;
}

/** 把動作的引數 schema 壓成一句人話，讓角色知道括號裡該寫什麼。無引數返回空串。 */
function describeActionParameters(action: BridgeShortcutAction): string {
  const schema = parseBridgeActionParameterSchema(action.parameterSchema);
  const properties = schema && typeof schema.properties === "object" && schema.properties !== null
    ? schema.properties as Record<string, unknown>
    : null;
  const required = new Set(Array.isArray(schema?.required) ? schema.required.map(item => String(item)) : []);
  // 選填的最多列到第 8 個；必填的一個都不能漏
  const names = properties ? Object.keys(properties).filter((name, index) => index < 8 || required.has(name)) : [];
  if (names.length === 0) return "";
  return `［參數：${names.map(name => required.has(name) ? `${name}（必填）` : name).join("、")}］`;
}

export type ShortcutCapabilityOptions = {
  /**
   * 本次快照有沒有真的掛「結果續跑」。只有掛了才允許告訴角色"結果會自動交回來"——
   * 普通回覆兜底為了避開 900KB 上限沒掛續跑（見 chat-engine），要是照樣這麼承諾，
   * 角色會說"我截圖看一下，等會告訴你"然後永遠等不到第二輪。
   */
  continuationAvailable: boolean;
};

/** 快照注入：告訴角色離線時也能呼叫快捷動作。沒有可用動作則什麼都不加。 */
export function maybeAppendShortcutCapability(
  llmMessages: LLMMessage[],
  options: ShortcutCapabilityOptions,
): void {
  const actions = availableActions();
  if (actions.length === 0) return;
  // schema 解析一次就夠，別在選單和 hasParameters 兩處各解一遍
  const described = actions.map(action => ({ action, parameters: describeActionParameters(action) }));
  const menu = described
    .map(({ action, parameters }) => {
      const description = action.description ? `（${action.description.slice(0, 40)}）` : "";
      // 郵件送達由 iOS 自動化無確認執行，推送送達要對方點一下通知——差別會
      // 影響角色怎麼措辭（"我去看一眼" vs "幫我點一下"），所以逐條標出來。
      const channel = action.deliveryMode === "email" ? "〔自動執行〕" : "〔需對方點確認〕";
      return `「${action.name}」${description}${channel}${parameters}`;
    })
    .join("、");
  const hasParameters = described.some(item => item.parameters !== "");
  llmMessages.push({
    role: "system",
    content: "（可選能力：你可以請求在對方的 iPhone 上執行這些快捷動作：" + menu
      + "。確有需要時，在回覆中單獨一行輸出【快捷動作：動作名】，動作名必須與上面完全一致；"
      + (hasParameters
        ? "帶參數的動作寫成【快捷動作：動作名({\"參數名\":\"值\"})】，括號裡是一個 JSON 物件；沒有參數的動作不要寫括號。"
        : "")
      + "標著〔自動執行〕的動作對方手機會直接跑，標著〔需對方點確認〕的會先彈一條執行提示、TA點一下才執行。"
      + (options.continuationAvailable
        ? "會回傳結果的動作，結果之後會自動交給你繼續回覆。"
        : "這一輪不會把結果回傳給你，所以不要說\"等我看完再告訴你\"之類的話，也不要等結果。")
      + "不需要就不要輸出，也不要提及本條說明。）",
  });
}
