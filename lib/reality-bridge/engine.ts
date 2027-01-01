"use client";

import { chatApiConfigs } from "../chat-api-configs";
import { isAutoApiPaused } from "../auto-api-pause";
import { addBridgeWaiting } from "./storage";
import { unwrapModelFence } from "../model-wrap";
import { NO_API_MESSAGE } from "../provider-error-text";
import { simpleLLMCall } from "../api-helpers";
import { loadApiConfigs, loadBindingConfig, resolveAuxiliaryApiConfig, resolveUserIdentity } from "../settings-storage";
import { loadCharacters } from "../character-storage";
import { MacroEngine } from "../macro-engine";
import {
  addChatContact,
  CHAT_REQUEST_REPLY_EVENT,
  createOrGetSession,
  loadChatContacts,
  loadChatMessages,
  pushChatMessage,
  reindexSessionMessageOrdersByTime,
  type ChatMessage,
  upsertImportedChatMessage,
} from "../chat-storage";
import { cancelFollowUp, requestBackgroundChatReply } from "../follow-up-service";
import { noteLateMessage } from "../late-messages";
import { BRIDGE_MEMORY_MAX, saveOutsideMemory } from "../outside-memory";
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
import { bridgeCharacterId, bridgeTargets, bridgeTargetsAt, clipText, fillBridgeTemplate } from "./text";
import {
  appendBridgeFeed,
  appendBridgeOutbox,
  BRIDGE_PAUSED_NOTE,
  bridgeConnection,
  completeBridgeFeed,
  getBridgeRuleLastRunAt,
  loadBridgeFeed,
  loadBridgeRules,
  loadBridgeSettings,
  loadBridgeShortcutActions,
  markBridgeRuleRun,
  mergeBridgeRuleRuns,
} from "./storage";

const BRIDGE_SOURCE = { id: "reality_bridge", name: "現實橋" };

/** 展開 {{user}}/{{char}} 等宏：現實橋訊息屬於模板性質，寫入前先替換 */
function expandBridgeMacros(text: string, characterId?: string): string {
  if (!text.includes("{{")) return text;
  // 不知道是哪位也不能變成空白，句子會少一個人
  const charName = (characterId && loadCharacters().find(item => item.id === characterId)?.name) || "角色";
  const userName = resolveUserIdentity(characterId)?.name || "使用者";
  try {
    return new MacroEngine(charName, userName).expand(text);
  } catch {
    return text;
  }
}

const BRIDGE_AI_BLANK = "AI 沒有給出加工結果，後面的動作都沒有做";
const BRIDGE_AI_CUT = "AI 的加工結果沒寫完，後面的動作都沒有做";
/** 停在半個標記上（「【備」）：歷史只留前面讀得懂的部分 */
const dropOpenMark = (text: string) => text.replace(/[【\[［「『（(<][^】\]］」』）)>\n]*$/, "").trimEnd();

/** 加工失敗（AI 回空白、沒設定 API）一律丟錯，由呼叫方停下來：原文可能有店名、卡號，不能當成加工結果往下送 */
async function processText(rule: BridgeRule, item: BridgeItem): Promise<{ text: string; cut?: boolean }> {
  const mode = rule.process?.mode ?? "raw";
  if (mode === "template") {
    if (!rule.process.template?.trim()) throw new Error("句式沒有填，後面的動作都沒有做");
    const text = clipText(fillBridgeTemplate(rule.process.template, item), 4000);
    if (!text.trim()) throw new Error("套句式的結果是空白，後面的動作都沒有做");
    return { text };
  }
  if (mode === "ai") {
    if (!rule.process.prompt?.trim()) throw new Error("AI 指令沒有填，後面的動作都沒有做");
    const config = resolveAuxiliaryApiConfig("memorySummaryApiConfigId") ?? chatApiConfigs(loadApiConfigs(), loadBindingConfig())[0];
    if (!config) throw new Error(`${NO_API_MESSAGE}。後面的動作都沒有做`);
    const prompt = fillBridgeTemplate(rule.process.prompt, item);
    const result = await simpleLLMCall(config, [
      { role: "system", content: "你是「現實橋」的資料加工器。按使用者指令處理資料，只輸出處理結果本身，不要解釋。" },
      // 指令裡已經用 {payload} 放了資料，就不再附一次
      { role: "user", content: rule.process.prompt.includes("{payload}") ? prompt : prompt + "\n\n資料內容：" + item.payload },
    ], { temperature: 0.5 });
    const text = unwrapModelFence(result.content ?? "").trim();
    if (!text) throw new Error(result.error ? `${result.error}。後面的動作都沒有做` : BRIDGE_AI_BLANK);
    return result.wasTruncated ? { text: clipText(dropOpenMark(text), 4000), cut: true } : { text: clipText(text, 4000) };
  }
  return { text: item.payload };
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
  memoryOf?: string,
): Promise<{ note: string; message: ChatMessage }> {
  const session = ensureSession(rule.characterId);
  // role = 聊天室裡的顯示身份；historyRole = 角色記憶裡的身份（預設跟隨顯示）
  const historyRole = rule.historyRole && rule.historyRole !== rule.role ? rule.historyRole : undefined;
  const effectiveRole = rule.historyRole || rule.role;
  const message = pushChatMessage({
    sessionId: session.id,
    role: rule.role,
    content: expandBridgeMacros(text, session.contactId),
    mediaData: historyRole || memoryOf ? ({ ...(historyRole ? { appHistoryRole: historyRole } : {}), ...(memoryOf ? { bridgeMemoryOf: memoryOf } : {}) } as ChatMessage["mediaData"]) : undefined,
  });
  const did = (note: string) => ({ note, message });
  notifyChatUpdated(session.id);
  // 與聊天室發訊息同款：使用者這邊有新動靜，舊的追問計劃作廢（回應生成後會重新安排）
  if (effectiveRole === "user") cancelFollowUp(session.id);
  // 記憶裡算TA自己說的話，就沒有「回話」可言；我說的/旁白事件都可以讓TA回應
  if (!rule.requestReply || effectiveRole === "assistant") return did("寫入聊天");
  // 聊天室正開著這個會話時，交給它原生生成（輸入中狀態、鎖定輸入、分條協議全套）
  if (typeof window !== "undefined") {
    const detail = { source: "reality_bridge", sessionId: session.id, characterId: rule.characterId, handled: false, busy: false };
    window.dispatchEvent(new CustomEvent(CHAT_REQUEST_REPLY_EVENT, { detail }));
    if (detail.handled) return did(detail.busy ? "寫入聊天（角色正在回覆中）" : "寫入聊天，已由聊天室生成回應");
    // 橋自己接管後臺生成：先置 handled，避免 desktop-shell 的兜底監聽
    // 稍後又觸發一次 requestBackgroundChatReply（雙重生成）
    detail.handled = true;
  }
  // 統一後臺回覆鏈路：與追問/自定義APP同一實現
  // （分條、狀態列、拍一拍、來電、收紅包、生圖、橫幅+彈窗、逐條彈出、安排追問）
  try {
    const result = await requestBackgroundChatReply(session.id);
    if (result.ok) return did("寫入聊天並生成回應");
    if (result.skipped === "already_running") return did("寫入聊天（角色正在回覆中）");
  } catch (err) {
    console.warn("[現實橋] 角色回應生成失敗", err);
  }
  return did("寫入聊天（回應失敗）");
}

/** 這筆資料是什麼時候觸發的；沒有或讀不懂、比現在還晚，就用現在 */
function triggeredAt(value: string): Date {
  const time = Date.parse(value);
  return Number.isFinite(time) && time <= Date.now() ? new Date(time) : new Date();
}

/** chat：同一次寫進聊天的那則，之後收回、改掉時記憶跟著處理 */
async function runMemoryAction(rule: NonNullable<BridgeRule["actions"]["memory"]>, text: string, when: string, chat?: ChatMessage): Promise<string> {
  // 等 TA 回話的時候，那則可能已經收回或改過
  const live = chat && loadChatMessages(chat.sessionId).find(message => message.id === chat.id);
  if (live?.isRetracted) return "原訊息已收回，沒有寫入記憶";
  const edited = live && live.content !== chat!.content ? live.content : undefined;
  const now = new Date().toISOString();
  const saved = await saveOutsideMemory({
    id: `bridge_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    characterId: rule.characterId,
    sourceApp: "chat",
    type: rule.type === "core" ? "core" : "long_term",
    content: clipText((edited ?? expandBridgeMacros(text, rule.characterId)).trim(), BRIDGE_MEMORY_MAX),
    importance: 0.6,
    createdAt: now,
    updatedAt: now,
    metadata: { origin: "reality_bridge", eventAt: when, timeSpan: `${when} ~ ${when}`, writtenAt: when, ...(live ? { sourceMessageIds: [live.id] } : {}) },
  }, { byDay: true });
  return saved === "failed" ? "記憶沒有存成功" : saved === "same" ? "記憶裡已經有一樣的，沒有重複存" : "寫入記憶";
}

/** chatDone：聊天那則已經由服務端寫好時，那則在誰的聊天裡；at：觸發時刻；written：服務端寫好的那則 */
async function runActions(rule: BridgeRule, item: BridgeItem, text: string, chatDone?: string, at = item.createdAt, written?: ChatMessage): Promise<string[]> {
  const done: string[] = [];
  const actions = rule.actions ?? {};
  const aboutId = bridgeCharacterId(chatDone ? { ...actions, chat: { characterId: chatDone, role: "user", requestReply: false } } : actions);
  // 同一個訊號可以同時有文字、卡片和短期記憶；畫面上都留，角色只讀到一次
  const textIn = actions.chat?.characterId || chatDone;
  // 雲端補送、暫停後補跑的：記成觸發那時，不是補做的現在
  const when = triggeredAt(at).toISOString();

  if (actions.chat?.characterId) {
    const chat = await runChatAction(actions.chat, text, actions.memory?.characterId);
    written = chat.message;
    done.push(chat.note);
  }
  if (actions.memory?.characterId) done.push(await runMemoryAction(actions.memory, text, when, written));
  if (actions.timeline?.characterId) {
    const entry = appendCustomAppTimelineEntry(BRIDGE_SOURCE, {
      characterId: actions.timeline.characterId,
      summary: clipText(expandBridgeMacros(text, actions.timeline.characterId), 200),
      createdAt: when,
      detail: clipText(item.payload, 1000),
      ...([textIn, actions.card?.characterId].includes(actions.timeline.characterId) ? { data: { alsoInChat: true } } : {}),
    });
    // 時間比整理進度還早的，記下來，下次整理才讀得到
    if (!entry.data?.alsoInChat) noteLateMessage([actions.timeline.characterId], entry);
    done.push("寫入時間線");
  }
  if (actions.notify) {
    sendBrowserNotification("現實橋 · " + item.type, { body: clipText(expandBridgeMacros(text, aboutId), 120) });
    done.push("系統通知");
  }
  if (actions.calendar) {
    const now = triggeredAt(at);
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
      // 剛好在午夜邊上會變成零分鐘：留一分鐘
      if (startTime >= endTime) [startTime, endTime] = startTime === "00:00" ? ["00:00", "00:01"] : ["23:58", "23:59"];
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
      title: clipText(expandBridgeMacros(text, aboutId), 60),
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
      content: clipText(cardText, 2000),
      mediaType: "app_card",
      mediaData: {
        appId: BRIDGE_SOURCE.id,
        appName: BRIDGE_SOURCE.name,
        appCardTitle: item.type,
        appCardBody: clipText(cardText, 2000),
        appCardSummary: clipText(cardText, 200),
        ...(textIn === actions.card.characterId ? { alsoAsText: true } : {}),
      } as ChatMessage["mediaData"],
    });
    notifyChatUpdated(session.id);
    done.push("傳送卡片");
  }
  if (actions.shortcut?.actionId) {
    const shortcutAction = loadBridgeShortcutActions()
      .find(entry => entry.id === actions.shortcut?.actionId && entry.enabled);
    if (!shortcutAction) {
      done.push("聯動指定的快捷動作已刪除或停用，沒有執行");
    } else if (shortcutAction.deliveryMode === "email") {
      // 聯動只支援點通知執行；改成郵件後不能自己寄出去
      done.push(`快捷動作「${shortcutAction.name}」改成郵件傳送了，聯動不會自動寄出`);
    } else {
      try {
        const created = await createShortcutCommand(shortcutAction, {});
        done.push(created.delivered
          ? `發出快捷動作「${shortcutAction.name}」`
          : `快捷動作「${shortcutAction.name}」未能送達`);
      } catch (err) {
        done.push(`快捷動作「${shortcutAction.name}」失敗：${clipText(err instanceof Error ? err.message : String(err), 80)}`);
      }
    }
  }
  if (actions.outbox?.type) {
    const { config, ready } = bridgeConnection();
    if (ready) {
      try {
        await appendBridgeOutbox(config, { type: actions.outbox.type, payload: clipText(expandBridgeMacros(text, aboutId), 2000), source: "rule" });
        done.push("回傳 iPhone");
      } catch (err) {
        done.push(`回傳 iPhone 失敗：${clipText(err instanceof Error ? err.message : String(err), 80)}`);
      }
    } else {
      done.push("還沒設定雲端儲存，沒有回傳 iPhone");
    }
  }
  if (actions.broadcast) {
    broadcastBridgeItemToApps(item, text);
    done.push(BROADCAST_ACTION_NOTE);
  }
  return done;
}

/** 雲端執行的時候這條聯動給的對象，跟現在的是不是不一樣 */
function replayTargetChanged(rule: BridgeRule, ranAt: string, chatDone?: string): boolean {
  const chatNow = rule.actions?.chat?.characterId;
  if (chatDone && chatNow && chatNow !== chatDone) return true;
  return bridgeTargetsAt(rule, Date.parse(ranAt)) !== bridgeTargets(rule.actions);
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
  let retracted = false;
  let written: ChatMessage | undefined;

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
      .slice(0, 200)
      // 中文檔名換成底線後會撞在一起，補上原名的碼
      + (/[^\x00-\x7F]/.test(item.id) ? `_${Array.from(item.id, c => c.codePointAt(0)!.toString(36)).join("").slice(-39)}` : "");
    const memoryOf = meta.executed ? loadBridgeRules().find(r => r.id === meta.ruleId)?.actions?.memory?.characterId : undefined;
    const { message } = upsertImportedChatMessage({
      id: String(meta.chatMessageId || fallbackId),
      sessionId: session.id,
      role: meta.chat.role,
      content: expandBridgeMacros(text, session.contactId),
      status: "sent",
      createdAt,
      mediaData: (historyRole || meta.historyText || memoryOf) ? ({
        ...(memoryOf ? { bridgeMemoryOf: memoryOf } : {}),
        ...(historyRole ? { appHistoryRole: historyRole } : {}),
        ...(meta.historyText ? { appHistoryText: expandBridgeMacros(meta.historyText, session.contactId) } : {}),
      } as ChatMessage["mediaData"]) : undefined,
    });
    retracted = message.isRetracted === true;
    written = message;
    // 服務端回端補賬發生在 App 重開時，不能用“此刻”作為橋事件時間；按收件箱
    // 原始 createdAt 重排，確保橋輸入位於它觸發的雲端微信回覆之前。
    reindexSessionMessageOrdersByTime(session.id);
    notifyChatUpdated(session.id);
    if (effectiveRole === "user") cancelFollowUp(session.id);
    actionNotes.push("寫入聊天（服務端觸發）");
  }

  // 上次補做完、還沒跟雲端回報就關掉的，會再送來一次：不重做。編號是檔名，同名檔案隔天再送來是新的一筆，連時間一起比
  const replayed = [meta.ruleId || "-", meta.item?.createdAt, meta.ranAt].filter(Boolean).join("|");
  if (meta.item?.id && loadBridgeFeed().some(entry => entry.id === item.id && entry.replayed === replayed)) return { sessionId };

  // 非聊天動作補執行：僅對服務端真正執行過的條目重放（冷卻/無規則的存檔條不補），
  // 規則已刪則跳過
  const rule = meta.executed && meta.ruleId ? loadBridgeRules().find(r => r.id === meta.ruleId) : undefined;
  const ranAt = meta.ranAt || item.createdAt;
  const skipped = !rule ? ""
    : retracted ? "原訊息已收回，後面的動作沒有補做"
    : !rule.enabled ? `「${rule.name}」已停用，後面的動作沒有補做`
    : replayTargetChanged(rule, ranAt, meta.chat?.characterId) ? `「${rule.name}」的對象改過了，後面的動作沒有補做`
    : rule.process?.mode === "template" && !rule.process.template?.trim() ? `「${rule.name}」的句式沒有填，後面的動作沒有補做`
    : "";
  if (skipped) {
    actionNotes.push(skipped);
  } else if (rule) {
    // chat/notify/shortcut 服務端已執行過，補賬只重放剩餘動作
    const deferredRule: BridgeRule = {
      ...rule,
      actions: { ...rule.actions, chat: undefined, notify: undefined, shortcut: undefined },
    };
    try {
      actionNotes.push(...await runActions(deferredRule, item, text, meta.chat?.characterId, ranAt, written));
    } catch (err) {
      console.warn("[現實橋] 服務端事件補賬失敗", rule.name, err);
    }
  }
  if (meta.shortcutNote) actionNotes.push(meta.shortcutNote);
  if (meta.capped) actionNotes.push("已達當日服務端回覆上限，僅存檔");

  // 「允許自定義APP訂閱」總開關：服務端補賬的條目也照常廣播（規則動作已廣播過則不重複）
  if (!retracted && loadBridgeSettings().broadcastToApps && !actionNotes.includes(BROADCAST_ACTION_NOTE)) {
    broadcastBridgeItemToApps(item, text);
    actionNotes.push(BROADCAST_ACTION_NOTE);
  }

  appendBridgeFeed({
    id: item.id,
    type: item.type,
    payload: clipText(item.payload, 2000),
    processed: text !== item.payload ? clipText(text, 2000) : undefined,
    rules: rule ? [rule.name] : meta.ruleName ? [meta.ruleName] : [],
    actions: meta.feedNote ? [meta.feedNote, ...actionNotes] : actionNotes,
    receivedAt: new Date().toISOString(),
    replayed,
  });
  return { sessionId };
}

/** 這條規則跑起來會不會用到模型（記成 TA 自己說的就不會回話） */
const usesModel = (rule: BridgeRule): boolean => {
  const chat = rule.actions?.chat;
  return (rule.process?.mode === "ai" && Boolean(rule.process.prompt?.trim()))
    || Boolean(chat?.characterId && chat.requestReply && (chat.historyRole || chat.role) !== "assistant");
};

/** 訊號名剛好切在表情中間的舊規則也要對得上 */
const signalName = (value: string): string => String(value).replace(/[\uD800-\uDBFF]$/, "");

/**
 * 處理一條收件箱資料：匹配規則 → 加工 → 執行動作 → 記錄流水。
 * auto：自動收到的（不是她按同步）；全部暫停時，會用到模型的規則先留著，恢復後再跑。
 * only：只跑這幾條（把先前留著的補跑）。
 */
export async function processBridgeItem(item: BridgeItem, { auto = false, only }: { auto?: boolean; only?: readonly string[] } = {}): Promise<BridgeFeedEntry> {
  const candidates = loadBridgeRules().filter(rule =>
    (rule.matchType === "*" || signalName(rule.matchType) === signalName(item.type)) && (!only || only.includes(rule.id)));
  // 收下之後停用或改了對象的，不能送給新的對象
  const retargeted = candidates.filter(rule =>
    rule.enabled && item.targets?.[rule.id] !== undefined && item.targets[rule.id] !== bridgeTargets(rule.actions));
  const matched = candidates.filter(rule => rule.enabled && !retargeted.includes(rule));
  const skippedNotes = [
    ...retargeted.map(rule => `「${rule.name}」的對象改過了，先前收下的這一筆沒有送出`),
    ...(only ? candidates.filter(rule => !rule.enabled).map(rule => `「${rule.name}」已停用，先前收下的這一筆沒有處理`) : []),
  ];
  const waiting = auto && isAutoApiPaused() ? matched.filter(usesModel) : [];
  if (waiting.length > 0) {
    // 只有會交給角色的要記對象
    const targets = { ...Object.fromEntries(waiting.map(rule => [rule.id, bridgeTargets(rule.actions)]).filter(([, value]) => value)), ...item.targets };
    addBridgeWaiting({ item: Object.keys(targets).length > 0 ? { ...item, targets } : item, ruleIds: waiting.map(rule => rule.id) });
  }
  const rules = matched.filter(rule => !waiting.includes(rule));
  const entry: BridgeFeedEntry = {
    id: item.id,
    type: item.type,
    payload: clipText(item.payload, 2000),
    rules: matched.map(rule => rule.name),
    actions: [...skippedNotes, ...waiting.map(rule => `「${rule.name}」${BRIDGE_PAUSED_NOTE}`)],
    receivedAt: new Date().toISOString(),
  };
  let processFailed = false;
  let lastText: string | undefined;
  for (const rule of rules) {
    // 觸發間隔：間隔內再次收到同訊號，只存檔不執行（避免反覆開啟某 APP 時刷屏）
    const cooldownMs = Math.max(0, Number(rule.cooldownMinutes) || 0) * 60_000;
    if (cooldownMs > 0 && Date.now() - getBridgeRuleLastRunAt(rule.id) < cooldownMs) {
      entry.actions.push(`「${rule.name}」還在觸發間隔內，這次只存檔`);
      continue;
    }
    try {
      markBridgeRuleRun(rule.id);
      const { text, cut } = await processText(rule, item).catch(error => { processFailed = true; throw error; });
      lastText = text;
      if (text !== item.payload) entry.processed = clipText(text, 2000);
      // 半截的結果只留在歷史，不交給後面的動作和其他 App
      if (cut) { processFailed = true; entry.error = BRIDGE_AI_CUT; continue; }
      entry.actions.push(...await runActions(rule, item, text));
    } catch (err) {
      entry.error = err instanceof Error ? err.message : String(err);
      console.warn("[現實橋] 規則執行失敗", rule.name, err);
    }
  }
  // 「允許自定義APP訂閱」總開關：不管有沒有命中規則，每條資料都廣播一次
  // （規則動作已廣播過則不重複；加工文本取最後一次加工結果）
  if (!only && loadBridgeSettings().broadcastToApps && !entry.actions.includes(BROADCAST_ACTION_NOTE)) {
    // 加工失敗、或還在等 AI 加工時 processed 給空字串，不拿原文頂替
    const unprocessed = processFailed || (lastText === undefined && waiting.some(rule => rule.process?.mode === "ai"));
    broadcastBridgeItemToApps(item, unprocessed ? "" : lastText === undefined || lastText === item.payload ? item.payload : clipText(lastText, 2000));
    entry.actions.push(BROADCAST_ACTION_NOTE);
  }
  if (matched.length === 0 && entry.actions.length === 0) entry.actions.push("僅存檔（無匹配規則）");
  if (only) completeBridgeFeed(entry, candidates.map(rule => rule.name));
  else appendBridgeFeed(entry);
  return entry;
}
