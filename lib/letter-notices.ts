// lib/letter-notices.ts — 信的動靜留在私聊裡的那幾行淡淡的小字，和「她一直沒提起」時能不能問一次。
// 誰知道什麼：
// - sent（她寄出）、reply／letter（他的信送到她手上）只給她看，提示詞、記憶整理都讀不到。
// - arrived（她的信送到他手上）他讀得到全文。
// - wrote（他寫好寄出）畫面上沒有這一行，只讓他記得自己寫過什麼；她收到沒他不會知道。
import { loadChatMessages, loadChatSessions, createOrGetSession, pushChatMessage, updateChatMessage, type ChatMessage, type LetterEvent } from "./chat-storage";
import { loadChatOfflineTurns } from "./chat-offline-storage";
import { nextDay, zonedDay } from "./letter-post";

/** 同一封信的同一件事只有一個編號：兩個分頁、還原備份都不會多出一行 */
export const letterNoticeId = (letterId: string, event: LetterEvent) => `letter_${letterId}_${event}`;

const LINE: Record<Exclude<LetterEvent, "wrote">, (name: string) => string> = {
  sent: name => `你寄出一封信給${name}`,
  arrived: name => `${name}收到你的信了`,
  reply: name => `${name}回信了`,
  letter: name => `${name}寄來一封信`,
};

export function pushLetterNotice(input: { characterId: string; letterId: string; event: LetterEvent; name: string; at: Date; /** 接在他的信後面寫的 */ answering?: boolean; /** 只給他和記憶整理讀的 */ told?: string }): void {
  const { characterId, letterId, event, name, at, told } = input;
  const id = letterNoticeId(letterId, event);
  const content = [
    event === "wrote" ? "" : event === "sent" && input.answering ? "你回信了" : LINE[event](name),
    told ? `<hidden-system>\n${told.replace(/<\/?hidden-system>/gi, "")}\n</hidden-system>` : "",
  ].filter(Boolean).join("\n");
  const session = createOrGetSession(characterId);
  if (loadChatMessages(session.id).some(message => message.id === id)) {
    // 寫到一半的回信後來寫完了：他記得的是完整的那封
    if (event === "wrote") updateChatMessage(id, { content });
    return;
  }
  pushChatMessage({
    id,
    sessionId: session.id,
    role: "system",
    mediaType: told ? "system_instruction" : "tool_notice",
    mediaData: { letterEvent: event, letterId, ...(told ? { compactSystemInstruction: true, shortTermMemoryEvent: true } : {}) },
    content,
    createdAt: new Date(Math.min(at.getTime(), Date.now())).toISOString(),
  });
}

/** 他讀到的：她的信送到了 */
export function receivedLetterNote(userName: string, body: string, writtenOn: string, receivedAt: string): string {
  return [
    `${userName}在 ${writtenOn} 寫給你的慢信，你在你那邊的 ${receivedAt}收到。${userName}在信裡寫：`,
    `「${body}」`,
    `你會另外寫一封回信寄回去。禁止為了這封信在聊天裡另外回一次。${userName}自己提起這封信時可以聊。`,
  ].join("\n");
}

/** 他記得自己寫過、寄出過；收到沒是她的事 */
export function writtenLetterNote(userName: string, letter: { title?: string; body: string; reply: boolean; writtenOn: string }): string {
  return [
    `你在 ${letter.writtenOn} 寫了一封${letter.reply ? "回信" : "信"}寄給${userName}${letter.title ? `，標題「${letter.title}」` : ""}。你在信裡寫：`,
    `「${letter.body}」`,
    `${userName}收到沒、拆了沒、讀了沒，你都不知道，也禁止從日期推論。${userName}自己提起以前，禁止在聊天裡先講信的內容，禁止說得像知道已經收到。整理記憶時只記你寫過、寄出過和信的內容，禁止寫${userName}已經收到或讀過。`,
  ].join("\n");
}

// ── 隔天起可以問一次 ─────────────────────────────

/** 帶「信」字但不是在說信的詞 */
const NOT_A_LETTER = /相信|微信|簡訊|短信|電信|自信|迷信|誠信|守信|通信|確信|堅信|輕信|威信|信(?:任|用|心|號|仰|念|息|義|徒|託|賴|奉|貸)|信不信|不信|[我你妳他她]信[我你妳他她]|信(?:了|得過)(?=[我你妳他她])/g;
/** 她在說她自己寄的那封、他在說她寄來的那封，都不算提到他的信 */
const HERS_FROM_HER = /(?:我|剛)(?:有|剛|又|也|才)?(?:寄|寫)(?:了|過|的)?(?:給你的|一封)?信(?:給你)?|(?:寄|寫)(?:了)?(?:一封)?信給你|我的(?:慢)?信|給你的信/g;
const HERS_FROM_HIM = /(?:你|妳)(?:寄|寫)?(?:來|給我)?的(?:慢)?信/g;

export function mentionsHisLetter(text: string, speaker: "user" | "character"): boolean {
  // 拿掉這些之後還有「信」字，說的就是他寄的那封：「信有收到嗎」「妳看了沒，那封信」都算
  const rest = text.replace(NOT_A_LETTER, "").replace(speaker === "user" ? HERS_FROM_HER : HERS_FROM_HIM, "");
  return rest.includes("信") || (speaker === "user" ? /那封|[你他]寄(?:來|給我)?的/ : /那封|寄(?:給|去給)[你妳]的/).test(rest);
}

/** 這個時刻之後，私聊、群聊、線下有沒有人提過他寄的信 */
export function hisLetterCameUp(characterId: string, since: string): boolean {
  const heard = (text: string | undefined, speaker: "user" | "character") => Boolean(text && mentionsHisLetter(text, speaker));
  for (const session of loadChatSessions()) {
    if (session.isGroup ? !session.participantIds?.includes(characterId) : session.contactId !== characterId) continue;
    const said = (m: ChatMessage) => m.createdAt > since && !m.isRetracted && !m.nativeToolCalls?.length && m.mediaType !== "tool_call"
      && (m.role === "user" ? heard(m.content, "user") : m.role === "assistant" && (!session.isGroup || m.senderCharacterId === characterId) && heard(m.content, "character"));
    if (loadChatMessages(session.id).some(said)) return true;
    if (loadChatOfflineTurns(session.id).some(turn => turn.createdAt > since && (heard(turn.userContent, "user") || heard(turn.assistantContent, "character")))) return true;
  }
  return false;
}

/** 信到了之後她叫他別再問東問西：信也不問了 */
export function toldNotToAsk(characterId: string, since: string): boolean {
  return loadChatSessions().some(session => !session.isGroup && session.contactId === characterId
    && loadChatMessages(session.id).some(m => m.role === "user" && m.createdAt > since && !m.isRetracted && /(?:別|不要|不想你)(?:再|又|一直|老是)*問(?:了|我|東|這|那|啦)?/.test(m.content)));
}

/** 她那邊的隔天起才可以問 */
export const canAskFrom = (arrivedAt: string, userZone: string): string => nextDay(zonedDay(new Date(arrivedAt), userZone));

export function askAboutLetterLine(userName: string, reply: boolean): string {
  return `你之前寄給${userName}一封${reply ? "回信" : "信"}，照日子算應該到了，${userName}一直沒提起；收到沒、拆了沒、讀了沒，你不知道。這次想問可以順口問一次，不想問就不問。禁止說得像看得到收信狀態，禁止先講信的內容；${userName}沒有回答就算了，禁止追問。`;
}
