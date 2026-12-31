// lib/chat-line-notes.ts — 一則訊息在提示詞、短期紀錄和記憶整理裡要一致的幾件事：
// 誰說的、在回哪一句、有沒有送達、是不是只給使用者看的錯誤提示。純函式。
import { neutralCallEnd } from "./call-marker";
import type { ChatMessage, ChatMessageRole } from "./chat-storage";
import { withoutSecrets } from "./plain-error";
import { explainProviderError, settingsPageForMessage } from "./provider-error-text";

/** 這句在紀錄裡算誰說的：畫面上的樣子和角色記得的可以不同（現實橋、自訂 App） */
export function speakerRole(msg: Pick<ChatMessage, "role" | "mediaData">): ChatMessageRole {
  const role = msg.mediaData?.appHistoryRole;
  return role === "system" || role === "assistant" || role === "user" ? role : msg.role;
}

/** 「⚠️ 沒有收到回覆：…」這種：程式出錯時留給使用者看的，角色不會知道，也不是發生過的事 */
export function isTechnicalNotice(msg: Pick<ChatMessage, "role" | "content" | "mediaType">): boolean {
  return msg.role === "system" && (!msg.mediaType || msg.mediaType === "tool_notice") && /^\s*⚠️/.test(msg.content ?? "");
}

/** 沒收到回覆的那幾種。不含：收到一半的、動作沒做成的、會自己再試或自己發生的（追發、主動聯絡、經期關心…） */
const REPLY_FAILED = /^\s*⚠️\s*(?:回覆失敗|沒有收到回覆|傳送失敗|重試失敗|後臺回覆失敗|上次的回覆還沒收到|這次沒有收到他說的話|這次的回覆沒有一段對得上)/;
export const isReplyFailureLine = (content: string | undefined): boolean => REPLY_FAILED.test(content ?? "");
export const isReplyFailure = (msg: Pick<ChatMessage, "role"> & Partial<Pick<ChatMessage, "content" | "mediaType" | "toolExecutionId">>): boolean =>
  msg.role === "system" && (!msg.mediaType || msg.mediaType === "tool_notice") && !msg.toolExecutionId && isReplyFailureLine(msg.content);
/** 她自己排的定時訊息沒送成（見 timed-wake-failed） */
export const TIMED_NOTICE_HEAD = "⚠️ 定時訊息沒有送出";
export const isTimedNotice = (msg: Pick<ChatMessage, "role"> & Partial<Pick<ChatMessage, "content">>): boolean => msg.role === "system" && !!msg.content?.startsWith(TIMED_NOTICE_HEAD);
/** 沒回成留下的那行不算說過話：判斷她這次有沒有傳新訊息、最後一句是什麼時略過，重新生成才跟第一次一樣 */
export function lastRealMessage<T extends Parameters<typeof isReplyFailure>[0]>(history: readonly T[]): T | undefined {
  for (let i = history.length - 1; i >= 0; i -= 1) if (!isReplyFailure(history[i]) && !isTimedNotice(history[i])) return history[i];
  return undefined;
}

// ── 失敗說明在對話裡只剩一行小字（components/chat/chat-notice-line.tsx），存的字不動 ──
/** background：她沒按、自己發生的那幾種。現在不再寫進對話，以前留下的也不顯示 */
export type NoticeKind = "fail" | "partial" | "tool" | "background" | "timed";
const BACKGROUND_FAILED = /^\s*⚠️\s*(?:追發|主動聯絡|經期關心|群聊後私下找你|稍後主動聯絡|晚點來找你|隨機找你|定時主動訊息)失敗/;
export function noticeKind(content: string): NoticeKind {
  if (content.startsWith(TIMED_NOTICE_HEAD)) return "timed";
  if (BACKGROUND_FAILED.test(content)) return "background";
  if (CUT_NOTICE.test(content)) return "partial";
  return /^\s*⚠️\s*動作沒有完成/.test(content) ? "tool" : "fail";
}

/** 不處理就一直不能聊的：那一行直接寫原因，按了去設定 */
const BLOCKING: Array<[RegExp, string]> = [
  [/帳號額度用完|^額度不足|餘額不足/, "API 額度用完了"],
  [/API Key 不對|金鑰無效|金鑰不對/, "API 金鑰失效了"],
  [/不讓用：API Key/, "API 金鑰不能用"],
  [/還沒有可用的 API|還沒填 API Key|還沒填 Base URL|原本選的 API 已經刪掉/, "API 還沒設定好"],
  [/找不到這個模型/, "找不到這個模型"],
  [/^(?:Base URL 不對|這個網址回的不是)/, "API 網址不對"],
];
const PLAIN_LABEL = { fail: "沒收到回覆", partial: "只收到一半", tool: "動作沒做完", background: "沒收到回覆", timed: "定時訊息沒有送出" } as const;

export type NoticeView = { label: string; action: "去設定" | "重新生成" | "重新傳送"; /** 再來一次的那顆寫什麼 */ redo: "重新生成" | "重新傳送"; page: ReturnType<typeof settingsPageForMessage>; reason: string; detail: string };
export function noticeView(msg: { content: string; noticeDetail?: string }): NoticeView {
  const kind = noticeKind(msg.content);
  const body = msg.content.replace(/^\s*⚠️\s*/, "").trim();
  let reason = body.replace(/^(?:回覆失敗|沒有收到回覆|傳送失敗|重試失敗|後臺回覆失敗|動作沒有完成|定時訊息沒有送出)\s*[:：]\s*/, "");
  // 以前留下的可能還是原始代碼
  reason = explainProviderError(reason) ?? reason;
  const blocking = kind === "fail" ? BLOCKING.find(([pattern]) => pattern.test(reason))?.[1] : undefined;
  const page = blocking ? settingsPageForMessage(reason) ?? "api" : settingsPageForMessage(reason);
  const plain = /^(?:服務商拒絕了這次請求|請求被拒絕)/.test(reason) ? "模型那邊拒絕了這次請求"
    : !/[\u4e00-\u9fff]/.test(reason) ? "這次沒有成功，再試一次"
    : reason.replace(/（\d{3}）$/, "").replace("長按重試", "重新生成");
  const redo = kind === "timed" ? "重新傳送" : "重新生成";
  return { label: blocking ?? PLAIN_LABEL[kind], action: blocking ? "去設定" : redo, redo, page, reason: withoutSecrets(plain), detail: withoutSecrets(msg.noticeDetail || body) };
}

/**
 * 不顯示的失敗說明：同時最多一行（最新那行），後面已經有回覆蓋過去的、背景自己發生的都不顯示。資料不動。
 * 收到一半和動作沒做完的下面本來就有那次回覆，要她又聊過、或換了一輪才算蓋過
 */
export function staleNotices(messages: ReadonlyArray<Pick<ChatMessage, "id" | "role" | "content" | "mediaType" | "responseBatchId" | "responseRoundId">>): Set<string> {
  const stale = new Set<string>(), turns = new Set<string>();
  let replied = false, chattedOn = false, shown = false;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.role === "assistant" && !msg.mediaType?.startsWith("tool_")) {
      replied = true;
      const turn = msg.responseRoundId ?? msg.responseBatchId;
      if (turn) turns.add(turn);
    } else if (msg.role === "user") {
      chattedOn ||= replied;
    } else if (isTechnicalNotice(msg)) {
      const kind = noticeKind(msg.content);
      if (kind === "timed") continue; // 送成了才拿掉，不跟別的搶那一行
      if (shown || kind === "background" || (kind === "fail" ? replied : chattedOn || turns.size > 1)) stale.add(msg.id);
      else shown = true;
    }
  }
  return stale;
}

const REJECTED = "[系統標註：這條訊息已發出，但被對方拒收了]";
type MediaFields = Partial<Pick<ChatMessage, "mediaType" | "mediaUrl" | "mediaData">>;
export const isVideoMessage = (msg: MediaFields): boolean =>
  msg.mediaType === "video" || (msg.mediaType === "media_file" && msg.mediaData?.fileType === "video");
/** 她在「照片和影片」刪掉的：圖沒了、話還在，寫明現在看不到 */
export function withMediaDeletedNote(msg: MediaFields, body: string): string {
  if (!msg.mediaData?.mediaDeletedAt || msg.mediaUrl) return body;
  const note = `[系統標註：這${isVideoMessage(msg) ? "部影片" : "張照片"}已經刪掉，現在看不到了]`;
  return body.trim() ? `${body}\n${note}` : note;
}

/** 封鎖期間被拒收的那句：每次出現都要看得出沒送達；照片影片刪掉的也在這裡註明；通話結束寫成中性的 */
export function withDeliveryNote(msg: Pick<ChatMessage, "role" | "status"> & Partial<Pick<ChatMessage, "content">> & MediaFields, text: string): string {
  const body = withMediaDeletedNote(msg, neutralCallEnd(msg, text));
  if (msg.role !== "assistant" || msg.status !== "rejected") return body;
  return body.trim() ? `${body}\n${REJECTED}` : REJECTED;
}

const CUT_NOTICE = /^\s*⚠️[^\n]*收到一半[^\n]*下面/;
const CUT_WITHIN_MS = 10 * 60_000;
export const CUT_NOTE = "（這則只收到前半就斷了，後面說了什麼不知道）";
/** 只收到前半的那幾則：提示寫在前面，斷掉的是那次回覆的最後一則 */
export function cutReplyIds(messages: ReadonlyArray<Pick<ChatMessage, "id" | "role" | "content" | "mediaType" | "createdAt" | "responseBatchId" | "responseRoundId">>): Set<string> {
  const ids = new Set<string>();
  messages.forEach((notice, at) => {
    if (!isTechnicalNotice(notice) || !CUT_NOTICE.test(notice.content)) return;
    let last: (typeof messages)[number] | undefined;
    for (let i = at + 1; i < messages.length && messages[i].role !== "user"; i++) {
      const msg = messages[i];
      if (msg.role !== "assistant") continue;
      const turn = last?.responseRoundId ?? last?.responseBatchId;
      if (last && turn ? (msg.responseRoundId ?? msg.responseBatchId) !== turn : Date.parse(msg.createdAt) - Date.parse(notice.createdAt) > CUT_WITHIN_MS) break;
      last = msg;
    }
    if (last) ids.add(last.id);
  });
  return ids;
}

/** 模型把整則回覆包在程式碼框裡：只拿掉最外面那層；裡面還有別的框就不動 */
export function unfenceReply(msg: Pick<ChatMessage, "role">, body: string): string {
  if (msg.role !== "assistant") return body;
  const inner = /^\s*```(?:text|txt|plaintext|markdown|md)?[ \t]*\n([\s\S]*?)\n?```\s*$/.exec(body)?.[1];
  return inner !== undefined && !inner.includes("```") ? inner : body;
}

export const RETRACTED_PREVIEW = "已撤回的訊息";
export const DELETED_PREVIEW = "已刪除的訊息";
const QUOTE_HEAD = /^（回覆[^「）]*「([^」]*)」）\s*|^（回覆一則已收回的訊息）\s*/;

/** 引用回覆：寫明在回哪一句。只有「好」的時候，差在引用哪一句意思就相反 */
export function quoteHead(msg: Pick<ChatMessage, "mediaType" | "mediaData">, nameOf: (role: ChatMessageRole | undefined, id: string | undefined) => string): string {
  if (msg.mediaType !== "quote") return "";
  const preview = msg.mediaData?.quotePreview?.replace(/\s+/g, " ").trim();
  if (!preview) return "";
  if (preview === RETRACTED_PREVIEW) return "（回覆一則已收回的訊息）";
  if (preview === DELETED_PREVIEW) return "（回覆較早的一則訊息）";
  const who = nameOf(msg.mediaData?.quoteRole, msg.mediaData?.quoteMessageId);
  return `（回覆${who ? `${who}說的` : ""}「${preview.replace(/[「」]/g, "'")}」）`;
}
/** 拿掉「（回覆…）」，只留這個人自己說的 */
export const withoutQuoteHead = (text: string): string => text.replace(QUOTE_HEAD, "");
/** 被回覆的那句；不是引用就空的 */
export const quotedText = (text: string): string => QUOTE_HEAD.exec(text)?.[1] ?? "";

/** 她在那個地方用的是別的身分時寫明，不然「小雨：我是小晴」看起來像兩個人。同名或沒設就照現在的名字 */
export function userSpeaker(nameHere: string, nameThere: string | null | undefined, where: string): string {
  const there = nameThere?.trim();
  return !there || there === nameHere.trim() ? nameHere : `${nameHere}（在${where}用的名字是${there}）`;
}

const ACTED = /\[我(?=(?:向.+?)?(?:發起|发起)|向|結束|结束|挂断|掛斷|拒絕|拒绝|取消|拍了拍)/g;
/** 「[我向阿青發起了語音通話]」換成名字：別的 App 讀到時，「我」「你」分不出是誰 */
export const withActorName = (text: string, speaker: string): string => text.replace(ACTED, () => `[${speaker}`);
