// lib/chat-offline-bridge.ts — 線上聊天與線下場景互通：
// 1) 線上私聊帶上最近一次線下的正文片段（限長），切回聊天的第一輪加一句提示；
// 2) 內建線下寫作規則的新預設（只換仍與舊版原文逐字相同的行，不升預設版本、不回寫儲存資料）。
// 全部同步，只讀已載入的資料與快取，不連網。

import type { ChatMessage } from "./chat-storage";
import { kvGet } from "./kv-db";
import { loadChatOfflineTurns, type ChatOfflineTurn } from "./chat-offline-storage";
import { buildOfflineRelationLines, getMeetMode } from "./real-world/relationship";

// ── Part 2：線下寫作規則 ──────────────────────────────────────────────
export const LEGACY_OFFLINE_CONTENT_RULE =
  "- <content> 中寫本輪線下互動正文，可以是較長的連續段落，可以包含動作、環境、對話與心理描寫，但必須自然可讀。";
export const LEGACY_OFFLINE_NOT_WECHAT_RULE =
  "- 線下模式不是微信體，不要輸出聊天氣泡格式，不要拆成多條短訊息。";

export const OFFLINE_CONTENT_RULE =
  "- <content> 中寫本輪線下互動正文，一輪約 150–400 字：日常互動寫短一點，重要或情緒濃的場面可以寫長一點，但不超過 500 字，不要為了湊字數鋪陳。可以包含動作、環境、對話與心理描寫，但必須自然可讀。";
export const OFFLINE_WRITING_RULES = [
  "- **人稱**：固定用第三人稱寫{{char}}（用「{{char}}」或他／她稱呼，不寫成「我」），提到{{user}}時用「{{user}}」，整段與前文都不換人稱。",
  "- **不代寫{{user}}**：不替{{user}}寫台詞、動作、表情、想法或決定，只寫{{char}}自己說的話、做的事和能被觀察到的反應；場景停在{{user}}可以接話或行動的地方。",
  "- **少套話**：避免「嘴角勾起一抹弧度」「心跳漏了一拍」「空氣彷彿凝固」「時間彷彿靜止」「眼底閃過一絲」「指尖微微顫抖」這類濫用的描寫，用具體的小動作和當下環境的細節代替。",
  "- **口吻**：說話方式、用詞和情緒反應照{{char}}的人設與你們目前的關係，不要變成通用的文藝腔。",
];

/** 組裝私聊線下格式條目時呼叫：舊版內建原文就地換新，改過的行對不上就原樣保留。 */
export function adaptOfflineFormatRules(identifier: string, content: string, characterId?: string): string {
  if (identifier !== "chat_offline_format" || !content) return content;
  let next = content;
  if (next.includes(LEGACY_OFFLINE_CONTENT_RULE)) {
    next = next.replace(LEGACY_OFFLINE_CONTENT_RULE, () => OFFLINE_CONTENT_RULE);
  }
  if (next.includes(LEGACY_OFFLINE_NOT_WECHAT_RULE)) {
    next = next.replace(LEGACY_OFFLINE_NOT_WECHAT_RULE, () => [LEGACY_OFFLINE_NOT_WECHAT_RULE, ...OFFLINE_WRITING_RULES].join("\n"));
  }
  // 關係與能不能見面：每次組裝時帶上（沒設定就不加），插在結尾標籤前
  if (characterId) {
    try {
      const extra = buildOfflineRelationLines(characterId, "{{user}}");
      if (extra.length) {
        const block = extra.join("\n");
        const close = "</chat_offline_format>";
        const at = next.lastIndexOf(close);
        next = at >= 0 ? `${next.slice(0, at)}${block}\n${next.slice(at)}` : `${next}\n${block}`;
      }
    } catch { /* 關係段落失敗不影響線下生成 */ }
  }
  return next;
}

/** 線下銜接：不能見面（含本體）時不說「見面」。 */
export function offlineNoMeeting(characterId: string): boolean {
  const m = getMeetMode(characterId);
  return m.mode === "no" || m.mode === "sometimes" || (m.mode === "special" && !!m.note);
}

// ── Part 1：線上帶入最近一次線下 ───────────────────────────────────────
const RECENT_MS = 24 * 3_600_000; // 一般情況下，線下結束 24 小時內才帶
const SWITCH_BACK_MAX_MS = 72 * 3_600_000; // 切回聊天後還沒回覆時放寬到 72 小時
const PROSE_MAX_CHARS = 1200;
const USER_LINE_MAX = 120;
const TURNS_SCAN = 6;

export const BACK_TO_CHAT_HINT = "現在回到傳訊息：用聊天訊息說話，不要寫動作或旁白；你記得剛剛見過面。";
export const BACK_TO_CHAT_HINT_NO_MEET = "現在回到傳訊息：用聊天訊息說話，不要寫動作或旁白；你記得剛剛的互動。";

// 只在線下記錄的原始字串變動時才重新解析
const recentCache = new Map<string, { raw: string; turns: ChatOfflineTurn[] }>();
function recentOfflineTurns(sessionId: string): ChatOfflineTurn[] {
  let raw = "";
  try { raw = kvGet(`ai_phone_chat_offline_turns:${sessionId}`) || ""; } catch { return []; }
  if (!raw) return [];
  const hit = recentCache.get(sessionId);
  if (hit && hit.raw === raw) return hit.turns;
  const turns = loadChatOfflineTurns(sessionId).slice(-TURNS_SCAN);
  recentCache.set(sessionId, { raw, turns });
  return turns;
}

function plain(text: string): string {
  return text
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function lastAssistantTime(history: ChatMessage[]): number {
  for (let i = history.length - 1; i >= 0 && i >= history.length - 40; i -= 1) {
    const m = history[i];
    if (m.role === "assistant" && m.createdAt) {
      const t = new Date(m.createdAt).getTime();
      if (Number.isFinite(t)) return t;
    }
  }
  return 0;
}

export type OfflineBridgeInput = {
  sessionId: string;
  history: ChatMessage[];
  now: Date;
  userName: string;
  charName: string;
  /** 本體、遠距離：沒有實體見面，不說「見面」 */
  noMeeting: boolean;
};

/** 回傳要附在最新訊息附近的系統段落（0～2 段）。 */
export function buildOfflineBridgeMessages(input: OfflineBridgeInput): string[] {
  const turns = recentOfflineTurns(input.sessionId);
  if (!turns.length) return [];
  const last = turns[turns.length - 1];
  const lastAt = new Date(last.createdAt).getTime();
  if (!Number.isFinite(lastAt)) return [];
  const age = input.now.getTime() - lastAt;
  const switchedBack = lastAt > lastAssistantTime(input.history);
  if (age > RECENT_MS && !(switchedBack && age <= SWITCH_BACK_MAX_MS)) return [];

  // 從最新一輪往回收，總長不超過上限，最新的優先保留
  const chunks: string[] = [];
  let used = 0;
  for (let i = turns.length - 1; i >= 0 && used < PROSE_MAX_CHARS; i -= 1) {
    const t = turns[i];
    const userText = plain(t.userContent);
    const charText = plain(t.assistantContent);
    const userLine = userText ? `${input.userName}：${userText.length > USER_LINE_MAX ? `${userText.slice(0, USER_LINE_MAX)}…` : userText}` : "";
    const charPrefix = `${input.charName}：`;
    let charLine = charText ? charPrefix + charText : "";
    const room = PROSE_MAX_CHARS - used - userLine.length;
    if (charLine && charLine.length > room) {
      charLine = room > charPrefix.length + 20 ? `${charPrefix}…${charText.slice(-(room - charPrefix.length - 1))}` : "";
    }
    const piece = [userLine, charLine].filter(Boolean).join("\n");
    if (!piece) continue;
    chunks.unshift(piece);
    used += piece.length;
  }
  const out: string[] = [];
  if (chunks.length) {
    const title = input.noMeeting ? "你們剛剛的互動（線下模式）" : "你們剛剛見面時發生的事（線下）";
    out.push(`### ${title}\n${chunks.join("\n")}`);
  }
  if (switchedBack) out.push(input.noMeeting ? BACK_TO_CHAT_HINT_NO_MEET : BACK_TO_CHAT_HINT);
  return out;
}
