// lib/future-letters.ts — 寫給未來的信：角色自己挑寄達日，到那天以私聊訊息送到。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { createOrGetSession, loadChatMessages, pushChatMessage, getChatMessagePreview } from "./chat-storage";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { buildAiSelfIdentityLines, isAiSelfCharacter, resolveAiSelfModelName } from "./real-world/prompt";

export const FUTURE_LETTERS_KEY = "float_future_letters_v1";
export const FUTURE_LETTERS_UPDATED_EVENT = "future-letters-updated";
registerKvMigration(FUTURE_LETTERS_KEY);

export type FutureLetter = {
  id: string;
  characterId: string;
  writtenAt: string; // ISO
  deliverOn: string; // YYYY-MM-DD（本機日期）
  title: string;
  body: string;
  delivered: boolean;
  deliveredAt?: string;
  /** 使用者已偷看過內文 */
  peeked?: boolean;
};

const MIN_DAYS = 3;
const MAX_DAYS = 365;
const DEFAULT_DAYS = 30;

export function loadFutureLetters(): FutureLetter[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(FUTURE_LETTERS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as FutureLetter[]) : [];
  } catch {
    return [];
  }
}

function saveFutureLetters(letters: FutureLetter[]): void {
  kvSet(FUTURE_LETTERS_KEY, JSON.stringify(letters));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(FUTURE_LETTERS_UPDATED_EVENT));
}

/** 本機日期 YYYY-MM-DD */
export function localDateString(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

function parseLocalDate(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return null;
  return d;
}

/** 解析模型輸出：日期缺漏或無效預設 +30 天，並夾在 3 天～1 年內。 */
export function parseLetterOutput(text: string, now: Date = new Date()): { deliverOn: string; title: string; body: string } | null {
  const lines = text.replace(/\r/g, "").split("\n");
  let dateIdx = -1;
  let titleIdx = -1;
  let rawDate = "";
  let title = "";
  for (let i = 0; i < Math.min(lines.length, 8); i += 1) {
    const line = lines[i].trim();
    const dm = /^[【\[]?\s*寄達日\s*[】\]]?\s*[:：]\s*(.*)$/.exec(line);
    if (dm && dateIdx < 0) { dateIdx = i; rawDate = dm[1]; continue; }
    const tm = /^[【\[]?\s*標題\s*[】\]]?\s*[:：]\s*(.*)$/.exec(line);
    if (tm && titleIdx < 0) { titleIdx = i; title = tm[1].trim(); }
  }
  const bodyStart = Math.max(dateIdx, titleIdx) + 1;
  const body = lines.slice(bodyStart).join("\n").trim();
  if (!body) return null;

  const dm = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(rawDate);
  const parsed = dm ? parseLocalDate(`${dm[1]}-${dm[2].padStart(2, "0")}-${dm[3].padStart(2, "0")}`) : null;
  const min = addDays(now, MIN_DAYS);
  const max = addDays(now, MAX_DAYS);
  let target = parsed ?? addDays(now, DEFAULT_DAYS);
  if (target < min) target = min;
  if (target > max) target = max;
  return { deliverOn: localDateString(target), title: title.replace(/^[「『"]|[」』"]$/g, "").trim() || "給未來的信", body };
}

export type WriteLetterResult = { ok: true; letter: FutureLetter } | { ok: false; error: string };

export async function writeFutureLetter(characterId: string, userNote?: string): Promise<WriteLetterResult> {
  const character = loadCharacters().find(c => c.id === characterId);
  if (!character) return { ok: false, error: "找不到這個角色" };

  const slot = resolveBinding(loadBindingConfig(), characterId, "chat");
  const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
  if (!apiConfig) return { ok: false, error: "請先替這個角色綁定私聊 API" };

  const userName = resolveUserIdentity(characterId, "chat")?.name?.trim() || "對方";
  const session = createOrGetSession(characterId);
  const recent = loadChatMessages(session.id)
    .filter(m => (m.role === "user" || m.role === "assistant") && !m.isRetracted)
    .slice(-20)
    .map(m => `${m.role === "user" ? userName : character.name}：${(getChatMessagePreview(m) || m.content || "").slice(0, 200)}`)
    .filter(line => line.trim().length > 0)
    .join("\n");

  const today = localDateString();
  const systemLines: string[] = [];
  if (isAiSelfCharacter(characterId)) {
    systemLines.push(...buildAiSelfIdentityLines(resolveAiSelfModelName(characterId), userName));
  }
  systemLines.push(
    `你是「${character.name}」。`,
    character.persona ? `人設：\n${character.persona}` : "",
    character.personality ? `性格：\n${character.personality}` : "",
    `現在你要寫一封信，寄給未來的${userName}（也是寫給你們之後的關係）。用你自己的口吻，繁體中文（台灣用語），150～500 字。`,
    `今天是 ${today}。請依信的內容自己挑一個寄達日，必須在今天起 3 天到 1 年之間，挑得有道理（例如一個之後的節點、或剛好想起這封信的時候）。`,
    "輸出格式嚴格如下，不要加任何其他說明或程式碼框：",
    "第一行：寄達日：YYYY-MM-DD",
    "第二行：標題：（一句短標題）",
    "第三行起：信的正文。",
  );

  const userParts = [recent ? `最近的對話：\n${recent}` : "（最近沒有對話）"];
  if (userNote?.trim()) userParts.push(`${userName}想跟你說的話：${userNote.trim()}`);
  userParts.push("請開始寫信。");

  const result = await simpleLLMCall(
    apiConfig,
    [
      { role: "system", content: systemLines.filter(Boolean).join("\n") },
      { role: "user", content: userParts.join("\n\n") },
    ],
    { temperature: 0.9, max_tokens: 1500, label: character.name },
  );
  if (!result.content) return { ok: false, error: result.error || "這次沒寫成，晚點再試" };
  const parsed = parseLetterOutput(result.content);
  if (!parsed) return { ok: false, error: "這次沒寫成，晚點再試" };

  const letter: FutureLetter = {
    id: `fl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    characterId,
    writtenAt: new Date().toISOString(),
    deliverOn: parsed.deliverOn,
    title: parsed.title,
    body: parsed.body,
    delivered: false,
  };
  saveFutureLetters([...loadFutureLetters(), letter]);
  return { ok: true, letter };
}

export function deleteFutureLetter(id: string): void {
  saveFutureLetters(loadFutureLetters().filter(l => l.id !== id));
}

export function markFutureLetterPeeked(id: string): void {
  const all = loadFutureLetters();
  const target = all.find(l => l.id === id);
  if (!target || target.peeked) return;
  target.peeked = true;
  saveFutureLetters(all);
}

function formatWrittenDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 10) : localDateString(d);
}

let delivering = false;

/** 送出到期的信。先標記已送達再推訊息；每封都重新讀一次，避免兩個分頁重複送。 */
export function deliverDueFutureLetters(): number {
  if (typeof window === "undefined" || delivering) return 0;
  delivering = true;
  let count = 0;
  try {
    const today = localDateString();
    const knownIds = new Set(loadCharacters().map(c => c.id));
    const dueIds = loadFutureLetters()
      .filter(l => !l.delivered && l.deliverOn <= today && knownIds.has(l.characterId))
      .map(l => l.id);
    for (const id of dueIds) {
      const all = loadFutureLetters();
      const letter = all.find(l => l.id === id);
      if (!letter || letter.delivered) continue;
      letter.delivered = true;
      letter.deliveredAt = new Date().toISOString();
      saveFutureLetters(all);
      try {
        const session = createOrGetSession(letter.characterId);
        pushChatMessage({
          sessionId: session.id,
          role: "assistant",
          content: `📮 一封寄給未來的信（${formatWrittenDate(letter.writtenAt)} 寫的）\n${letter.title}\n\n${letter.body}`,
        });
        count += 1;
      } catch (err) {
        console.warn("[future-letters] deliver failed", err);
      }
    }
  } finally {
    delivering = false;
  }
  return count;
}
