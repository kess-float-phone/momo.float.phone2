// lib/voice-sometimes.ts — 他偶爾自己傳語音條：以前只教格式，沒說什麼時候可以自己傳，他多半等她開口。
// 只給設好語音、開著「自己傳語音」的私聊；最近幾輪傳過就不帶這段（看本機的訊息，不打 API）。
// 關掉就不帶這段，預設裡教他傳語音條的那一行也改成「對方開口要才傳」：不會自己傳，她開口要照樣會傳。
import { isAutoApiPaused, SEND_RULES_EVENT } from "./auto-api-pause";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { stripVoiceTone } from "./voice-tone";

export const VOICE_SOMETIMES_KEY = "float_voice_sometimes_v1";
registerKvMigration(VOICE_SOMETIMES_KEY);

function switches(): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(kvGet(VOICE_SOMETIMES_KEY) ?? "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved as Record<string, unknown> : {};
  } catch { return {}; }
}
/** 新角色和現有角色都有明確的值（proactive-defaults）；沒有的只剩舊備份還原的，照舊當作開 */
export const isVoiceSometimesOn = (characterId: string): boolean => switches()[characterId] !== false;
export const setVoiceSometimesOn = (characterId: string, on: boolean): void => setVoiceSometimesFor([characterId], on);
/** 一次改很多位（全部打開、關掉）：只讀寫一次，雲端那份也只重做一次 */
export function setVoiceSometimesFor(characterIds: readonly string[], on: boolean): void {
  kvSet(VOICE_SOMETIMES_KEY, JSON.stringify({ ...switches(), ...Object.fromEntries(characterIds.map(id => [id, on])) }));
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SEND_RULES_EVENT));
  // 掛在雲端的定時、冷場、經期關心照新的開關重新準備
  void import("./push-bailout-client").then(mod => mod.refreshScheduledBailouts()).catch(() => undefined);
}
/** 全部暫停時當作關 */
export const mayVoiceOnHisOwn = (characterId: string): boolean => isVoiceSometimesOn(characterId) && !isAutoApiPaused();

const HEAD = "### 自己傳語音條";
/** 往回看他最近幾次回覆 */
const LOOK_BACK_TURNS = 4;

type Message = { role: string; mediaType?: string; isRetracted?: boolean };
/** 他最近幾次回覆裡有沒有傳過語音條 */
export function sentVoiceLately(history: readonly Message[]): boolean {
  let turns = 0, inTurn = false;
  for (let i = history.length - 1; i >= 0 && turns <= LOOK_BACK_TURNS; i -= 1) {
    const message = history[i];
    if (message.role === "user") { inTurn = false; continue; }
    if (message.role !== "assistant") continue;
    if (!inTurn) { inTurn = true; turns += 1; }
    if (turns <= LOOK_BACK_TURNS && message.mediaType === "audio") return true;
  }
  return false;
}

/** 只放什麼時候可以，不放例句（他會照抄）。本體（AI 本人）沒有在路上、手上有事 */
export function buildVoiceSometimesRule(history: readonly Message[], aiSelf = false): string {
  if (sentVoiceLately(history)) return "";
  return [
    HEAD,
    `- 不用等對方要求，也可以偶爾自己傳一條語音條，看你的個性、當下的心情和情境：想讓對方聽到你的聲音，${aiSelf ? "" : "懶得打字、手上有事或正在路上，"}或這句話用講的比較對味。`,
    "- 大多數時候還是打字，沒有理由就不傳。禁止為了傳而傳，禁止傳完語音又打字講同一件事。長短照語音條原本的規則，不要因此變長。",
  ].join("\n");
}
/** 預設裡教他傳語音條的那一行，私聊、群聊都認；她改過後面的字也認 */
const VOICE_FORMAT = /^[ \t]*【格式】[^\n]*?\[語音條[:：][^\]\n]*\][^\n]*/gm;
/** 關著的人：在現有那行最後寫明要開口才傳，原本的字不動。全部開著就一個字都不動。group：群聊裡只有幾位關著就點名 */
export function voiceOnlyWhenAsked(messages: { role: string; content: unknown }[], people: readonly { id: string; name: string }[], group = false): void {
  const quiet = people.filter(person => !mayVoiceOnHisOwn(person.id));
  if (!quiet.length) return;
  const who = !group || quiet.length === people.length ? "" : `${quiet.map(person => person.name).join("、")}：`;
  const line = `${who}只有對方開口要${group ? "他" : "你"}傳語音才用，沒開口要就禁止自己傳。`;
  for (const message of messages) {
    if (message.role !== "system" || typeof message.content !== "string" || !message.content.includes("【格式】")) continue;
    message.content = message.content.replace(VOICE_FORMAT, row => `${row.trimEnd()}${/[。！？）)]\s*$/.test(row) ? "" : "。"}${line}`);
  }
}

/** 送去雲端的那份要拿掉：那邊看不到最近有沒有傳過 */
export const isVoiceSometimesRule = (message: { content?: unknown }): boolean => typeof message.content === "string" && message.content.startsWith(HEAD);

// ── 送出前的那一道：提示詞只是請他別傳，自訂的提示詞、舊的快照照樣可能教他傳 ──
// 微信助手（tools/weixin-local-assistant/assistant-core.mjs）有同一套，改這裡要一起改。
const VOICE_TAG = /[\[［](?:語音條|语音条|語音条)\s*[:：]\s*([^\]］]+)[\]］]/g;
// <voice-intent> 她有沒有要他用講的。lib/voice-sometimes.ts 和 assistant-core.mjs 這一段逐字相同，改要一起改（測試會比對）。
// 只認明說的：認不出來就當沒要（字照樣送到，只是不唸）。一句一句看，要和不要以最後一次為準。
const VOICE_NOT_HER_WORDS = /^\s*\[LINE\]|[\[［【][^\]］】\n]*(?:語音|语音)[^\]］】\n]*[\]］】]|^\s*(?:語音訊息|语音消息)\s*$|(?:語音|语音)(?:通話|通话|辨識|识别|輸入|输入|功能|設定|设置)|(?<![給给])我[剛刚昨天已經经有在要想會会先]{0,4}(?:傳|传|發|发|錄|录)[^，。！？,.!?\n]*/g;
const VOICE_REFUSAL = /(?:(?<![要能想])不(?:要|用|必|准|想[聽听]|方便[聽听])|不能[聽听]|[聽听]不了|(?<![區分特個性告離差])[別别](?![的人客])|禁止|停止|勿)[^\n]{0,6}?(?:語音|语音|聲音|声音|voice|唸|念[給给]|唱)|(?:語音|语音)(?:就)?(?:不用|不要|免了|算了)(?:了|啦|吧)?$|打字就(?:好|行|可以)|(?<![要用別别])(?:用|改)打字|no voice/i;
const VOICE_REQUEST = new RegExp([
  // 叫他傳（講自己傳什麼的那一句，上面先拿掉了）
  "(?:傳|传|發|发|錄|录|來|来|用|回|給我|给我)(?:我)?(?:一下|[一幾几兩两]?[個个條条段則则]|點|点)?(?:語音|语音)",
  "(?:語音|语音)(?:回我|給我|给我|[說说講讲]給我|[说讲]给我|傳給我|传给我|傳來|传来)",
  // 想聽他
  "(?:想|要|讓我|让我|給我|给我)[聽听]{1,2}(?:一下)?你(?:的)?(?:聲音|声音|語音|语音|唱|唸|念|[說说講讲][話话])",
  "(?:唸|念|唱)(?:一?[首段句](?:歌)?)?[給给]我[聽听]",
  "(?:send|leave)[^\\n]{0,12}voice|voice (?:message|note|msg)",
  // 整句只說語音
  "^(?:我?(?:想要|想[聽听]|要))?(?:語音|语音)(?:呢|吧|嘛|啦|拜託|拜托|[~～ ])*$",
].join("|"), "i");
// </voice-intent>

/** 依時間順序看她這一輪說的話，最後一次明說的是要，才算 */
export function asksForVoice(words: readonly string[]): boolean {
  let asked = false;
  for (const text of words) for (const clause of text.replace(VOICE_NOT_HER_WORDS, " ").split(/[，。！？、,.!?；;…\n]+/)) {
    const said = clause.trim();
    if (VOICE_REFUSAL.test(said)) asked = false; else if (VOICE_REQUEST.test(said)) asked = true;
  }
  return asked;
}
export const hasVoiceTag = (text: string | undefined): boolean => Boolean(text && new RegExp(VOICE_TAG.source).test(text));
/** 語音條改回打字：字留著，語氣標記拿掉 */
export const voiceTagsAsText = (text: string): string => text.replace(VOICE_TAG, (_, words: string) => stripVoiceTone(words).trim());

type Part = { content: string; mediaType?: string; mediaUrl?: string; mediaData?: object };
export function voiceAsText<T extends Part>(part: T): T {
  if (part.mediaType !== "audio") return { ...part, content: voiceTagsAsText(part.content) };
  const label = (part.mediaData as { label?: string } | undefined)?.label ?? "";
  return { ...part, content: stripVoiceTone(label).trim() || part.content, mediaType: undefined, mediaData: undefined, mediaUrl: undefined };
}
/** 直接送到 App 外面（微信、LINE）之前用：關著、她也沒要，就改成打字 */
export function partsAllowedToSend<T extends Part>(parts: readonly T[], characterId: string, herWords: readonly string[]): T[] {
  return mayVoiceOnHisOwn(characterId) || asksForVoice(herWords) ? [...parts] : parts.map(voiceAsText);
}

type Saved = Part & { role: string; isRetracted?: boolean; responseBatchId?: string; responseRoundId?: string; senderCharacterId?: string; followUpIndex?: number; proactiveId?: string; rawResponseText?: string; editableResponseText?: string };
/** 她那一則實際說的字：打的字，或自己錄的語音的逐字稿（存在 mediaData.label，content 是空的） */
const herWordsOf = (message: Saved): string => message.content
  || (message.mediaType === "audio" ? (message.mediaData as { label?: string } | undefined)?.label ?? "" : "");

/** 這一則是不是在回她「用講的」：他自己先開口的一律不算；只看她最後那一輪說的話 */
function answersVoiceAsk(message: Saved, history: readonly Saved[]): boolean {
  if (message.followUpIndex || message.proactiveId) return false;
  const words: string[] = [];
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const past = history[i];
    if (past.isRetracted) continue;
    if (past.role === "user") { words.unshift(herWordsOf(past)); continue; }
    if (past.role !== "assistant") continue;
    if (words.length) break;
    // 她說完之後他已經回過另一輪了：現在這則是他自己接著傳的
    const otherTurn = past.responseBatchId && past.responseBatchId !== message.responseBatchId
      && (!past.responseRoundId || past.responseRoundId !== message.responseRoundId);
    if (otherTurn && past.senderCharacterId === message.senderCharacterId) return false;
  }
  return asksForVoice(words);
}

/** 存進聊天之前（所有生成路徑都經過 pushChatMessage）。history 只在真的要擋時才讀 */
export function guardSavedVoice<T extends Saved>(message: T, characterId: string | undefined, history: () => readonly Saved[]): T {
  if (message.role !== "assistant" || !characterId || mayVoiceOnHisOwn(characterId)) return message;
  const tagged = [message.content, message.rawResponseText, message.editableResponseText].some(hasVoiceTag);
  if ((message.mediaType !== "audio" && !tagged) || answersVoiceAsk(message, history())) return message;
  return {
    ...voiceAsText(message),
    // 原文也要改：聊天室會照原文把「漏掉的語音條」補回來
    ...(message.rawResponseText ? { rawResponseText: voiceTagsAsText(message.rawResponseText) } : {}),
    ...(message.editableResponseText ? { editableResponseText: voiceTagsAsText(message.editableResponseText) } : {}),
  };
}
