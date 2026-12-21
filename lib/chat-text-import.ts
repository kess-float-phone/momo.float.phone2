// 匯入其他平台的對話：把「名字：內容」逐行文字轉成私聊訊息。
// 解析與組裝分塊進行並讓出主執行緒，最後走既有的批次落庫（bulkUpsertImportedMessages），
// 不逐條寫庫、不逐條發事件。未對應的說話者一律略過。

import {
  CHAT_MESSAGE_PUSHED_EVENT,
  bulkUpsertImportedMessages,
  loadChatMessages,
  type ChatMessage,
  type ChatSession,
} from "./chat-storage";

export type ParsedChatLine = {
  speaker: string;
  content: string;
  /** 行首可解析的時間（毫秒），沒有則為 null */
  time: number | null;
};

export type ChatTextSpeaker = { name: string; count: number };

export type ChatTextParseResult = {
  lines: ParsedChatLine[];
  speakers: ChatTextSpeaker[];
};

export type ChatTextRole = "me" | "character" | "skip";

const CHUNK_SIZE = 500;
// 行首時間：可選方括號，需含年月日與時分
const TIME_PREFIX = /^\[?(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\]?\s*/;
// 說話者：20 字內、不含冒號；全數字視為時間而非名字
const SPEAKER_LINE = /^([^：:\s][^：:]{0,19})[：:][ \u3000]?(.*)$/;

const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve));

function parseLine(raw: string): ParsedChatLine | null {
  let rest = raw;
  let time: number | null = null;
  const t = TIME_PREFIX.exec(rest);
  if (t) {
    const ms = new Date(+t[1], +t[2] - 1, +t[3], +t[4], +t[5], t[6] ? +t[6] : 0).getTime();
    if (Number.isFinite(ms)) {
      time = ms;
      rest = rest.slice(t[0].length);
    }
  }
  const m = SPEAKER_LINE.exec(rest);
  if (!m) return null;
  const speaker = m[1].trim();
  if (!speaker || /^\d+$/.test(speaker)) return null;
  return { speaker, content: m[2], time };
}

/** 逐行解析；沒有說話者前綴的行接在上一則訊息後面（以換行相連）。 */
export async function parseChatText(
  text: string,
  onProgress?: (done: number, total: number) => void,
): Promise<ChatTextParseResult> {
  const rawLines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const lines: ParsedChatLine[] = [];
  const counts = new Map<string, number>();
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    if (raw.trim()) {
      const parsed = parseLine(raw);
      if (parsed) {
        lines.push(parsed);
        counts.set(parsed.speaker, (counts.get(parsed.speaker) || 0) + 1);
      } else if (lines.length > 0) {
        lines[lines.length - 1].content += `\n${raw.trim()}`;
      }
    }
    if ((i + 1) % CHUNK_SIZE === 0) {
      onProgress?.(i + 1, rawLines.length);
      await yieldToUi();
    }
  }
  const speakers = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
  return { lines, speakers };
}

export async function importChatTextLines(
  lines: ParsedChatLine[],
  roleBySpeaker: Record<string, ChatTextRole>,
  session: ChatSession,
  onProgress?: (done: number, total: number) => void,
): Promise<{ inserted: number; skipped: number }> {
  const kept = lines.filter((line) => {
    const role = roleBySpeaker[line.speaker];
    return (role === "me" || role === "character") && line.content.trim();
  });
  const total = kept.length;
  const now = Date.now();
  const baseOrder = loadChatMessages(session.id).length;
  const stamp = now;
  const prepared: ChatMessage[] = [];
  for (let i = 0; i < kept.length; i++) {
    const line = kept[i];
    // 沒有時間的行：依序排在「現在」之前，每則相隔 1 秒
    const ms = line.time ?? now - (total - i) * 1000;
    prepared.push({
      id: `txtimp_${session.id}_${stamp}_${i}`,
      sessionId: session.id,
      role: roleBySpeaker[line.speaker] === "me" ? "user" : "assistant",
      content: line.content.trim(),
      status: "sent",
      createdAt: new Date(ms).toISOString(),
      order: baseOrder + i,
    });
    if ((i + 1) % CHUNK_SIZE === 0) {
      onProgress?.(i + 1, total);
      await yieldToUi();
    }
  }
  onProgress?.(total, total);
  const result = await bulkUpsertImportedMessages(prepared);
  if (result.insertedCount > 0 && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: session.id } }));
    window.dispatchEvent(new CustomEvent(CHAT_MESSAGE_PUSHED_EVENT, { detail: { imported: true, sessionId: session.id } }));
  }
  return {
    inserted: result.insertedCount,
    skipped: lines.length - kept.length + result.skippedCount,
  };
}
