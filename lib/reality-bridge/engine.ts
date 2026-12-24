"use client";

import { simpleLLMCall } from "../api-helpers";
import { loadApiConfigs, resolveAuxiliaryApiConfig, resolveUserIdentity } from "../settings-storage";
import { loadCharacters } from "../character-storage";
import { MacroEngine } from "../macro-engine";
import {
  addChatContact,
  CHAT_REQUEST_REPLY_EVENT,
  createOrGetSession,
  loadChatContacts,
  pushChatMessage,
  reindexSessionMessageOrdersByTime,
  type ChatMessage,
  upsertImportedChatMessage,
} from "../chat-storage";
import { cancelFollowUp, requestBackgroundChatReply } from "../follow-up-service";
import { saveMemoryEntry } from "../memory-storage";
import { appendCustomAppTimelineEntry } from "../custom-app-storage";
import { upsertCalendarScheduleItem } from "../calendar-storage";
import { getWeekStartIso } from "../calendar-utils";
import { sendBrowserNotification } from "../browser-notification";
import { dispatchChatMessageNotice } from "../chat-notification-events";
import { createShortcutCommand } from "../shortcut-command-client";
import {
  REALITY_BRIDGE_DATA_EVENT,
  type BridgeFeedEntry,
  type BridgeItem,
  type BridgeRule,
} from "./types";
import {
  appendBridgeFeed,
  appendBridgeOutbox,
  bridgeConnection,
  getBridgeRuleLastRunAt,
  loadBridgeRules,
  loadBridgeSettings,
  loadBridgeShortcutActions,
  markBridgeRuleRun,
  mergeBridgeRuleRuns,
} from "./storage";

const BRIDGE_SOURCE = { id: "reality_bridge", name: "現實橋" };

function fillTemplate(template: string, item: BridgeItem): string {
  return template
    .replace(/\{payload\}/g, item.payload)
    .replace(/\{type\}/g, item.type);
}

/** 展開 {{user}}/{{char}} 等宏：現實橋訊息屬於模板性質，寫入前先替換 */
function expandBridgeMacros(text: string, characterId?: string): string {
  if (!text.includes("{{")) return text;
  const charName = characterId
    ? (loadCharacters().find(item => item.id === characterId)?.name ?? "")
    : "";
  const userName = resolveUserIdentity(characterId)?.name || "使用者";
  try {
    return new MacroEngine(charName, userName).expand(text);
  } catch {
    return text;
  }
}

async function processText(rule: BridgeRule, item: BridgeItem): Promise<string> {
  const mode = rule.process?.mode ?? "raw";
  if (mode === "template" && rule.process.template) {
    return fillTemplate(rule.process.template, item).slice(0, 4000);
  }
  if (mode === "ai" && rule.process.prompt) {
    const config = resolveAuxiliaryApiConfig("memorySummaryApiConfigId") ?? loadApiConfigs()[0];
    if (config) {
      const prompt = fillTemplate(rule.process.prompt, item);
      const result = await simpleLLMCall(config, [
        { role: "system", content: "你是「現實橋」的資料加工器。按使用者指令處理資料，只輸出處理結果本身，不要解釋。" },
        { role: "user", content: prompt + "\n\n資料內容：" + item.payload },
      ], { temperature: 0.5 });
      const text = (result.content ?? "").trim();
      if (text) return text.slice(0, 4000);
    }
  }
  return item.payload;
}

/** 廣播 bridge.data 事件給已訂閱的自定義 APP（規則動作與「允許自定義APP訂閱」總開關共用） */
function broadcastBridgeItemToApps(item: BridgeItem, text: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(REALITY_BRIDGE_DATA_EVENT, {
    detail: { type: item.type, payload: item.payload, processed: text, receivedAt: item.createdAt },
  }));
}

const BROADCAST_ACTION_NOTE = "廣播事件";

/** 通知開啟中的聊天室重新整理（與分享卡片等外部寫入同一事件） */
function notifyChatUpdated(sessionId: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId } }));
  }
}

function ensureSession(characterId: string) {
  if (!loadChatContacts().some(contact => contact.characterId === characterId)) {
    addChatContact(characterId);
  }
  return createOrGetSession(characterId);
}

async function runChatAction(
  rule: NonNullable<BridgeRule["actions"]["chat"]>,
  text: string,
): Promise<string> {
  const session = ensureSession(rule.characterId);
  // role = 聊天室裡的顯示身份；historyRole = 角色記憶裡的身份（預設跟隨顯示）
  const historyRole = rule.historyRole && rule.historyRole !== rule.role ? rule.historyRole : undefined;
  const effectiveRole = rule.historyRole || rule.role;
  pushChatMessage({
    sessionId: session.id,
    role: rule.role,
    content: expandBridgeMacros(text, session.contactId),
    mediaData: historyRole ? ({ appHistoryRole: historyRole } as ChatMessage["mediaData"]) : undefined,
  });
  notifyChatUpdated(session.id);
  // 與聊天室發訊息同款：使用者這邊有新動靜，舊的追問計劃作廢（回應生成後會重新安排）
  if (effectiveRole === "user") cancelFollowUp(session.id);
  // 記憶裡算TA自己說的話，就沒有「回話」可言；我說的/旁白事件都可以讓TA回應
  if (!rule.requestReply || effectiveRole === "assistant") return "寫入聊天";
  // 聊天室正開著這個會話時，交給它原生生成（輸入中狀態、鎖定輸入、分條協議全套）
  if (typeof window !== "undefined") {
    const detail = { source: "reality_bridge", sessionId: session.id, characterId: rule.characterId, handled: false, busy: false };
    window.dispatchEvent(new CustomEvent(CHAT_REQUEST_REPLY_EVENT, { detail }));
    if (detail.handled) return detail.busy ? "寫入聊天（角色正在回覆中）" : "寫入聊天，已由聊天室生成回應";
    // 橋自己接管後臺生成：先置 handled，避免 desktop-shell 的兜底監聽
    // 稍後又觸發一次 requestBackgroundChatReply（雙重生成）
    detail.handled = true;
  }
  // 統一後臺回覆鏈路：與追問/自定義APP同一實現
  // （分條、狀態列、拍一拍、來電、收紅包、生圖、橫幅+彈窗、逐條彈出、安排追問）
  try {
    const result = await requestBackgroundChatReply(session.id);
    if (result.ok) return "寫入聊天並生成回應";
    if (result.skipped === "already_running") return "寫入聊天（角色正在回覆中）";
  } catch (err) {
    console.warn("[現實橋] 角色回應生成失敗", err);
  }
  return "寫入聊天（回應失敗）";
}

async function runActions(rule: BridgeRule, item: BridgeItem, text: string): Promise<string[]> {
  const done: string[] = [];
  const actions = rule.actions ?? {};

  if (actions.chat?.characterId) {
    done.push(await runChatAction(actions.chat, text));
  }
  if (actions.memory?.characterId) {
    const now = new Date().toISOString();
    await saveMemoryEntry({
      id: `bridge_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      characterId: actions.memory.characterId,
      sourceApp: "chat",
      type: actions.memory.type === "core" ? "core" : "long_term",
      content: expandBridgeMacros(text, actions.memory.characterId).slice(0, 1000),
      importance: 0.6,
      createdAt: now,
      updatedAt: now,
      metadata: { origin: "reality_bridge" },
    });
    done.push("寫入記憶");
  }
  if (actions.timeline?.characterId) {
    appendCustomAppTimelineEntry(BRIDGE_SOURCE, {
      characterId: actions.timeline.characterId,
      summary: expandBridgeMacros(text, actions.timeline.characterId).slice(0, 200),
      detail: item.payload.slice(0, 1000),
    });
    done.push("寫入時間線");
  }
  if (actions.notify) {
    sendBrowserNotification("現實橋 · " + item.type, { body: expandBridgeMacros(text).slice(0, 120) });
    done.push("系統通知");
  }
  if (actions.calendar) {
    const now = new Date();
    const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const hm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    let startTime: string;
    let endTime: string;
    const duration = Number(actions.calendar.durationMinutes);
    if (Number.isFinite(duration) && duration > 0) {
      // 新版：以觸發時刻為錨點，向前或向後鋪 duration 分鐘，跨天部分鉗在今天之內
      const span = Math.min(720, Math.max(5, duration)) * 60_000;
      const start = actions.calendar.direction === "past" ? new Date(now.getTime() - span) : now;
      const end = actions.calendar.direction === "past" ? now : new Date(now.getTime() + span);
      startTime = start.getDate() === now.getDate() ? hm(start) : "00:00";
      endTime = end.getDate() === now.getDate() ? hm(end) : "23:59";
    } else {
      // 舊版規則：固定時段
      startTime = actions.calendar.startTime || "09:00";
      endTime = actions.calendar.endTime || "10:00";
    }
    upsertCalendarScheduleItem("user", "self", getWeekStartIso(now), {
      date: iso,
      startTime,
      endTime,
      location: "",
      title: expandBridgeMacros(text).slice(0, 60),
      source: "manual",
    });
    done.push("寫入日曆");
  }
  if (actions.card?.characterId) {
    const session = ensureSession(actions.card.characterId);
    const cardText = expandBridgeMacros(text, actions.card.characterId);
    pushChatMessage({
      sessionId: session.id,
      role: "user",
      content: cardText.slice(0, 2000),
      mediaType: "app_card",
      mediaData: {
        appId: BRIDGE_SOURCE.id,
        appName: BRIDGE_SOURCE.name,
        appCardTitle: item.type,
        appCardBody: cardText.slice(0, 2000),
        appCardSummary: cardText.slice(0, 200),
      } as ChatMessage["mediaData"],
    });
    notifyChatUpdated(session.id);
    done.push("傳送卡片");
  }
  if (actions.shortcut?.actionId) {
    const shortcutAction = loadBridgeShortcutActions()
      .find(entry => entry.id === actions.shortcut?.actionId && entry.enabled);
    if (shortcutAction) {
      try {
        const created = await createShortcutCommand(shortcutAction, {});
        done.push(created.delivered
          ? `發出快捷動作「${shortcutAction.name}」`
          : `快捷動作「${shortcutAction.name}」未能送達`);
      } catch (err) {
        done.push(`快捷動作「${shortcutAction.name}」失敗：${(err instanceof Error ? err.message : String(err)).slice(0, 80)}`);
      }
    }
  }
  if (actions.outbox?.type) {
    const { config, ready } = bridgeConnection();
    if (ready) {
      await appendBridgeOutbox(config, { type: actions.outbox.type, payload: expandBridgeMacros(text).slice(0, 2000), source: "rule" });
      done.push("回傳 iPhone");
    }
  }
  if (actions.broadcast) {
    broadcastBridgeItemToApps(item, text);
    done.push(BROADCAST_ACTION_NOTE);
  }
  return done;
}

/** 服務端處理過的橋事件·回端補賬：寫橋訊息、補執行非聊天動作、記流水、回灌冷卻。
 *  角色回覆正文由呼叫方（push-outbox-client）走通用解析管線單獨合併。 */
export async function applyServerBridgeEntry(meta: {
  item?: { id?: string; type?: string; payload?: string; createdAt?: string };
  /** 服務端生成並傳給微信雲訊息的同一個因果錨點 ID。 */
  chatMessageId?: string;
  ruleId?: string;
  ruleName?: string;
  ranAt?: string;
  executed?: boolean;
  processedText?: string;
  /** 聊天氣泡仍顯示 processedText；可另給模型一份更完整但不打擾 UI 的歷史文本。 */
  historyText?: string;
  feedNote?: string;
  shortcutNote?: string;
  capped?: boolean;
  chat?: {
    characterId?: string;
    sessionId?: string;
    role?: "user" | "assistant" | "system";
    historyRole?: "user" | "assistant" | "system";
    requestReply?: boolean;
  } | null;
}): Promise<{ sessionId?: string }> {
  const item: BridgeItem = {
    id: String(meta.item?.id ?? `srv_${Date.now().toString(36)}`),
    type: String(meta.item?.type ?? "資料"),
    payload: String(meta.item?.payload ?? ""),
    createdAt: String(meta.item?.createdAt ?? new Date().toISOString()),
  };
  const text = meta.processedText ?? item.payload;
  const actionNotes: string[] = [];
  let sessionId: string | undefined;

  if (meta.ruleId && meta.ranAt) {
    mergeBridgeRuleRuns({ [meta.ruleId]: meta.ranAt });
  }

  // 橋訊息寫入（與 runChatAction 的寫入部分同規則；回覆由外層合併）
  if (meta.chat?.characterId && meta.chat.role) {
    const session = ensureSession(meta.chat.characterId);
    sessionId = session.id;
    const historyRole = meta.chat.historyRole && meta.chat.historyRole !== meta.chat.role ? meta.chat.historyRole : undefined;
    const effectiveRole = meta.chat.historyRole || meta.chat.role;
    const sourceMs = Date.parse(item.createdAt);
    const createdAt = Number.isFinite(sourceMs) ? new Date(sourceMs).toISOString() : new Date().toISOString();
    const fallbackId = `bridge_${String(meta.ruleId || "rule")}_${item.id}`
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .slice(0, 240);
    upsertImportedChatMessage({
      id: String(meta.chatMessageId || fallbackId),
      sessionId: session.id,
      role: meta.chat.role,
      content: expandBridgeMacros(text, session.contactId),
      status: "sent",
      createdAt,
      mediaData: (historyRole || meta.historyText) ? ({
        ...(historyRole ? { appHistoryRole: historyRole } : {}),
        ...(meta.historyText ? { appHistoryText: expandBridgeMacros(meta.historyText, session.contactId) } : {}),
      } as ChatMessage["mediaData"]) : undefined,
    });
    // 服務端回端補賬發生在 App 重開時，不能用“此刻”作為橋事件時間；按收件箱
    // 原始 createdAt 重排，確保橋輸入位於它觸發的雲端微信回覆之前。
    reindexSessionMessageOrdersByTime(session.id);
    notifyChatUpdated(session.id);
    if (effectiveRole === "user") cancelFollowUp(session.id);
    actionNotes.push("寫入聊天（服務端觸發）");
  }

  // 非聊天動作補執行：僅對服務端真正執行過的條目重放（冷卻/無規則的存檔條不補），
  // 規則已刪則跳過
  const rule = meta.executed && meta.ruleId ? loadBridgeRules().find(r => r.id === meta.ruleId) : undefined;
  if (rule) {
    // chat/notify/shortcut 服務端已執行過，補賬只重放剩餘動作
    const deferredRule: BridgeRule = {
      ...rule,
      actions: { ...rule.actions, chat: undefined, notify: undefined, shortcut: undefined },
    };
    try {
      actionNotes.push(...await runActions(deferredRule, item, text));
    } catch (err) {
      console.warn("[現實橋] 服務端事件補賬失敗", rule.name, err);
    }
  }
  if (meta.shortcutNote) actionNotes.push(meta.shortcutNote);
  if (meta.capped) actionNotes.push("已達當日服務端回覆上限，僅存檔");

  // 「允許自定義APP訂閱」總開關：服務端補賬的條目也照常廣播（規則動作已廣播過則不重複）
  if (loadBridgeSettings().broadcastToApps && !actionNotes.includes(BROADCAST_ACTION_NOTE)) {
    broadcastBridgeItemToApps(item, text);
    actionNotes.push(BROADCAST_ACTION_NOTE);
  }

  appendBridgeFeed({
    id: item.id,
    type: item.type,
    payload: item.payload.slice(0, 2000),
    processed: text !== item.payload ? text.slice(0, 2000) : undefined,
    rules: rule ? [rule.name] : meta.ruleName ? [meta.ruleName] : [],
    actions: meta.feedNote ? [meta.feedNote, ...actionNotes] : actionNotes,
    receivedAt: new Date().toISOString(),
  });
  return { sessionId };
}

/** 處理一條收件箱資料：匹配規則 → 加工 → 執行動作 → 記錄流水。 */
export async function processBridgeItem(item: BridgeItem): Promise<BridgeFeedEntry> {
  const rules = loadBridgeRules().filter(rule =>
    rule.enabled && (rule.matchType === "*" || rule.matchType === item.type));
  const entry: BridgeFeedEntry = {
    id: item.id,
    type: item.type,
    payload: item.payload.slice(0, 2000),
    rules: rules.map(rule => rule.name),
    actions: [],
    receivedAt: new Date().toISOString(),
  };
  for (const rule of rules) {
    // 觸發間隔：間隔內再次收到同訊號，只存檔不執行（避免反覆開啟某 APP 時刷屏）
    const cooldownMs = Math.max(0, Number(rule.cooldownMinutes) || 0) * 60_000;
    if (cooldownMs > 0 && Date.now() - getBridgeRuleLastRunAt(rule.id) < cooldownMs) {
      entry.actions.push(`「${rule.name}」還在觸發間隔內，這次只存檔`);
      continue;
    }
    try {
      markBridgeRuleRun(rule.id);
      const text = await processText(rule, item);
      if (text !== item.payload) entry.processed = text.slice(0, 2000);
      entry.actions.push(...await runActions(rule, item, text));
    } catch (err) {
      entry.error = err instanceof Error ? err.message : String(err);
      console.warn("[現實橋] 規則執行失敗", rule.name, err);
    }
  }
  // 「允許自定義APP訂閱」總開關：不管有沒有命中規則，每條資料都廣播一次
  // （規則動作已廣播過則不重複；加工文本取最後一次加工結果）
  if (loadBridgeSettings().broadcastToApps && !entry.actions.includes(BROADCAST_ACTION_NOTE)) {
    broadcastBridgeItemToApps(item, entry.processed ?? item.payload);
    entry.actions.push(BROADCAST_ACTION_NOTE);
  }
  if (rules.length === 0 && entry.actions.length === 0) entry.actions.push("僅存檔（無匹配規則）");
  appendBridgeFeed(entry);
  return entry;
}
