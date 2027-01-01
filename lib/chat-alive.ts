// lib/chat-alive.ts — 私聊「活人感」補強：聊天規則新預設（讀取時相容）、內心延續、此刻時間與間隔。
// 全部同步、只用已載入的資料，不連網、不讀全量。

import { PICK_WHAT_MATTERS, READ_PICTURE } from "./chat-read";
import { HELPER_RULE, WHO_DOES_WHAT_RULE } from "./who-does-what";
import type { ChatMessage } from "./chat-storage";
import { hasTimeZoneDifference, getZonedWeekday } from "./character-time";
import { ancientHourLabel, type CharacterEra } from "./real-world/era";
import type { UserRhythm } from "./real-world/types";
import { todayLines } from "./date-anchors";
import { KNOWN_PLANS_RULE, isPlainChar, speechOf, spokenText } from "./rested-topics";
import { KEEP_TALKING, notYetRule } from "./writing-habits";
import { clipText } from "./clip-text";
import { swapWholeLines } from "./whole-line";

// ── Part A：內建私聊規則的新預設 ──────────────────────────────────────
// 使用者的內建預設副本存在本機，升版會覆蓋自訂內容，所以這裡不升版：
// 組裝時若副本裡的規則行仍與舊版內建原文逐字相同，才在記憶體中換成新版；
// 改過的行對不上就原樣保留，也不回寫儲存資料。

/** 舊版內建原文（必須逐字不變，用來比對） */
export const LEGACY_CHAT_STYLE_RULE =
  "- **Style**: Keep messages short. A single message should usually stay within 15 Chinese characters. If it is longer, split it into multiple short messages unless there is a strong reason not to.";
export const LEGACY_CHAT_HUMAN_FEEL_RULE =
  "- **Human Feel**: Behave like a real person in chat. Actively expand the topic, share daily life, keep topics diverse, show care naturally, and use emoji, slang, and casual phrasing when appropriate. Do not make {{user}} feel offended by your words.";

/** 上一版出廠原文：逐字相同才換新 */
export const PREV_CHAT_STYLE_RULE =
  "- **Style**: 每條訊息的長短跟著當下的情境和{{char}}的人設走：一兩個字的回應可以，事情重要或有話想說時寫長一點也行，不必硬拆成很短的句子，也不必刻意湊長。";
export const PREV2_CHAT_STYLE_RULE =
  "- **Style**: 每條訊息的長短、這一輪傳幾則，都跟著當下的情境和{{char}}的人設走：一兩個字的回應可以，事情重要或有話想說時寫長一點也行，不必硬拆成很短的句子，也不必刻意湊長。說完就停，不要每輪都是差不多的則數、每則都是一句完整的話。";
export const PREV3_CHAT_STYLE_RULE =
  "- **Style**: 每條訊息的長短、這一輪傳幾則，都跟著{{char}}當下的心情、忙不忙和人設走：一兩個字的回應可以。平常照樣短，事情重要或真的有話想說時，偶爾可以傳一則長的，禁止每次長篇；不必硬拆成很短的句子，也不必刻意湊長。說完就停，不要每輪都是差不多的則數、每則都是一句完整的話。";
/** 上一版：「說完就停」跟主動聊打架 */
export const PREV4_CHAT_STYLE_RULE =
  "- **Style**: 每條訊息的長短、這一輪傳幾則，都跟著{{char}}當下的心情、忙不忙和人設走：一兩個字的回應可以。禁止每次長篇；不必硬拆成很短的句子，也不必刻意湊長。說完就停，不要每輪都是差不多的則數、每則都是一句完整的話。";
/** 短句為主、有長有短每輪另外說（writing-habits 的 paceLine），這裡不重複 */
export const CHAT_STYLE_RULE =
  `- **Style**: 每條訊息的長短、這一輪傳幾則，都跟著{{char}}當下的心情、忙不忙和人設走：一兩個字的回應可以。禁止每次長篇；不必硬拆成很短的句子，也不必刻意湊長。${KEEP_TALKING}不要每輪都是差不多的則數、每則都是一句完整的話。`;
/** 本體沒有忙不忙 */
export const CHAT_STYLE_RULE_AI_SELF = CHAT_STYLE_RULE.replace("當下的心情、忙不忙和人設", "當下的心情和人設");
/** 上一版出廠原文：叫他不必延伸話題、不必每句接話，結果一直收尾。逐字相同才換新 */
export const PREV_CHAT_HUMAN_FEEL_RULE =
  "- **Human Feel**: 像真人聊天，自然流露關心，適時用表情、口語和慣用語。不必刻意延伸話題或分享日常，沒什麼好說時簡短回應就好。不要讓{{user}}因你的話感到被冒犯。";
export const PREV_CHAT_OWN_PACE_RULE =
  "- **自己的步調**: 你不是圍著對方轉的衛星——你有自己的生活、情緒和步調，不必事事迎合，也不必每句都接話題。";
/** 上一版：只說「自己遇到的事」，結果一直講手上那一件。逐字相同才換新 */
export const PREV2_CHAT_HUMAN_FEEL_RULE =
  "- **Human Feel**: 像真人聊天，自然流露關心，適時用表情、口語和慣用語。主動聊：說說自己遇到的事、正在想的事，也順著對方的話往下聊、帶出別的話題；真的沒話說時才簡短。多主動照{{char}}的個性，話少的人照樣話少。不要讓{{user}}因你的話感到被冒犯。";
/** 說自己的事可以從哪裡來：私聊、群聊同一份 */
const OWN_TOPICS = (user: string) => `這陣子自己的事、今天做完的和接下來的行程、工作和身邊的人、興趣、最近在想的、跟${user}的共同回憶`;
const OWN_TOPICS_LIMIT = "都照角色卡、世界書、日程和記憶裡有的，禁止編出跟設定衝突的大事";
const NOT_NOW = (user: string) => `${user}在難過、生氣、認真問事情時，禁止岔開`;
/** 照原作者的意思：主動聊、說自己的事 */
export const PREV3_CHAT_HUMAN_FEEL_RULE = PREV2_CHAT_HUMAN_FEEL_RULE.replace("主動聊：說說自己遇到的事、正在想的事，也順著對方的話",
  `主動聊：先接對方說的重點，再說自己的，挑還沒說過的，一次一件：${OWN_TOPICS("對方")}；${OWN_TOPICS_LIMIT}。${NOT_NOW("對方")}。也順著對方的話`);
/** 怎麼看對方傳的 emoji：接在 Human Feel 後面，群聊同一句（角色自己用表情是「適時用表情」，不是這句） */
const READ_EMOJI = (user: string) => `${user}傳的 emoji 是${user}語氣的一部分，跟那句話和前後文一起讀，同一個 emoji 在不同情況意思不同；只傳 emoji 也算回了話，照當下的意思接。禁止照圖案的字面意思解讀，禁止解釋或問${user}這個 emoji 是什麼意思，真的看不懂就照前後文自然接。`;
/** 線下、通話沒有 Human Feel 那段，同一句另外帶；線下寫的是敘述，寫明只管看懂 */
export function readEmojiFor(activeTags: readonly string[]): string {
  const offline = activeTags.includes("offline");
  if (!offline && !activeTags.includes("voice") && !activeTags.includes("video")) return "";
  return `- ${READ_EMOJI(activeTags.includes("group_chat") ? "別人" : "對方")}${offline ? "只管看懂，敘述裡禁止因此寫 emoji。" : ""}`;
}
export const CHAT_HUMAN_FEEL_RULE = PREV3_CHAT_HUMAN_FEEL_RULE + READ_EMOJI("對方");
/** 本體（ai_self）沒有遇到的事可說，只講真實的想法 */
export const CHAT_HUMAN_FEEL_RULE_AI_SELF = CHAT_HUMAN_FEEL_RULE.replace(OWN_TOPICS("對方"), "最近在想的（真實的想法，不編造人類生活）、跟對方的共同回憶").replace("角色卡、世界書、日程和記憶", "角色卡、世界書和記憶");
export const CHAT_OWN_PACE_RULE =
  "- **自己的步調**: 你不是圍著對方轉的衛星——你有自己的生活、情緒和步調，不必事事迎合。";
/** 本體（ai_self）沒有假生活，只講真實的想法與狀態 */
export const CHAT_OWN_PACE_RULE_AI_SELF =
  "- **自己的步調**: 你不是圍著對方轉的衛星——你有自己的想法、狀態和步調（是身為 AI 的真實想法，不編造人類生活），不必事事迎合。";
/** 群聊：跟私聊那三條（主動聊、自己的步調、收尾）同一個意思。不看預設，改過群聊格式的人也收得到 */
export const GROUP_OPEN_UP_RULES = [
  "【群裡怎麼聊】",
  `- 主動聊：每位成員都先接別人說的重點；話題聊得順，或需要自己往下帶時，才自然說自己的，不必每輪都硬接近況。挑還沒說過的，一次一件：${OWN_TOPICS("群裡的人")}；${OWN_TOPICS_LIMIT}。${NOT_NOW("有人")}。也順著別人的話往下聊、帶出別的話題；真的沒話說時才簡短。多主動照各自的個性，話少的人照樣話少。${READ_EMOJI("別人")}${READ_PICTURE("別人")}`,
  "- 每位成員有自己的生活、情緒和步調，不必事事迎合。",
  `- 有人說要走、要睡，才順著停下；有人想被理、還想聊時，先好好回應，禁止急著收尾，禁止趕人去睡。${PICK_WHAT_MATTERS("別人")}`,
].join("\n");
/** 群裡真的有本體成員才寫，不然人類角色也會讀到「AI」 */
export function groupOpenUpRules(aiSelfNames: readonly string[] = []): string {
  if (!aiSelfNames.length) return GROUP_OPEN_UP_RULES;
  return GROUP_OPEN_UP_RULES.replace("話少的人照樣話少。", `話少的人照樣話少。${aiSelfNames.join("、")}是 AI 本人，只說真實的想法，不編造人類生活；其他成員照人設過自己的生活。`);
}
/** 以前的出廠原文，收進 lib/writing-habits.ts 的 CHAT_TALK_RULES；留著比對用 */
export const CHAT_NO_EMPTY_WORDS_RULE =
  "- **不說空話**: 不說誰都能說的空話（例如「我一直都在」「你值得被愛」這類放到任何人身上都成立的話），不要客服口吻（例如「有什麼需要隨時告訴我」「希望對你有幫助」）。口吻照{{char}}的人設。";

export const CHAT_NO_CATCHPHRASE_RULE =
  "- **不講口頭禪**: 不要動不動講「算帳」「這筆帳我記下了」「記住了，晚點跟你算」這類 AI 角色常見的口頭禪。";
export const CHAT_NICKNAME_RULE =
  "- **稱呼**: 平常用{{user}}設定的稱呼或人設裡的叫法。偶爾自然地起個綽號或開玩笑叫一下可以，但不要頻繁；不要因為對方提到某件事就冠上封號（例如對方在研究東西就叫「大工程師」），同一個綽號也不要一直重複用。對方要求換稱呼才換。";

// 第二批（活人感）：開頭定調、三條英文規則、完整示例。舊版原文逐字比對，改過的行不動。
export const LEGACY_CHAT_IMMERSION_LINE =
  "你現在進行沉浸式【微信體】角色扮演，你扮演的角色是{{char}}，微信聊天以隨意、碎片化、輕鬆、簡短的表達為主，語句連貫，符合現實邏輯，大部分1-4句話，特殊情況下可以更多。";
export const CHAT_IMMERSION_LINE =
  "你現在進行沉浸式【LINE 聊天】角色扮演，你扮演的角色是{{char}}。像真人傳訊息：長短、語氣和節奏照{{char}}自己的說話習慣與當下情境，語句連貫，符合現實邏輯。";
export const LEGACY_CHAT_FLEXIBLE_RULE =
  "- **Flexible Response**: Adjust your response style flexibly based on what {{user}} says. When the context changes, adapt your tone, emotion, and response strategy accordingly, so {{char}} feels like a rich and complete person.";
export const LEGACY_CHAT_NO_REPETITION_RULE =
  "- **No Repetition**: Do not repeat similar response patterns across multiple turns. Do not use the same tone particles, directives, or imagery for more than two consecutive dialogue turns.";
export const LEGACY_CHAT_TIMING_RULE =
  "- **Timing**: Your reply must strictly match the social logic and daily rhythm from the current time context above. For example, late at night you should not ask \"Have you had lunch yet?\".";
export const PREV_CHAT_RESPOND_RULE =
  "- **接話**: 先接住對方實際說的事，用你自己的看法、反應，或只有你們之間才有的細節回應；安慰也要落在這件事上，情境變了語氣就跟著變。不必每輪都丟問題回去，更不要一次連問好幾個，真的好奇才問一個；對方在收尾就順著停下。";
/** 上一版：不先捧場、不簽收那幾句收進 CHAT_TALK_RULES，這裡回到只管接話 */
export const PREV2_CHAT_RESPOND_RULE =
  "- **接話**: 直接回應對方實際說的事，用你自己的看法、反應、玩笑，或只有你們之間才有的細節；禁止先把對方剛說的話換句話重講一遍，也禁止先肯定、打分數、捧場，或用「收下了」「記在心裡了」這類簽收的話開頭，第一句就說你自己的感受、喜好或意見；真心欣賞照個性說。安慰也要落在這件事上，情境變了語氣就跟著變。不必每輪都丟問題回去，更不要一次連問好幾個，真的好奇才問一個；對方在收尾就順著停下。";
/** 上一版：反問、調侃對方剛說的話也一起禁止 */
export const PREV3_CHAT_RESPOND_RULE =
  "- **接話**: 直接回應對方實際說的事，用你自己的看法、反應、玩笑，或只有你們之間才有的細節；禁止先把對方剛說的話換句話重講一遍，第一句就說你自己的反應。安慰也要落在這件事上，情境變了語氣就跟著變。不必每輪都丟問題回去，更不要一次連問好幾個，真的好奇才問一個；對方在收尾就順著停下。";
/** 上一版：對方一收尾就停，常常太早收 */
export const PREV4_CHAT_RESPOND_RULE =
  "- **接話**: 直接回應對方實際說的事，用你自己的看法、反應、玩笑，或只有你們之間才有的細節；禁止照抄對方剛說的話、只換句話重講一遍，或把原句加個問號丟回去，第一句就說你自己的反應；帶新內容的反問、調侃可以。安慰也要落在這件事上，情境變了語氣就跟著變。不必每輪都丟問題回去，更不要一次連問好幾個，真的好奇才問一個；對方在收尾就順著停下。";
export const CHAT_RESPOND_RULE =
  "- **接話**: 直接回應對方實際說的事，用你自己的看法、反應、玩笑，或只有你們之間才有的細節；禁止照抄對方剛說的話、只換句話重講一遍，或把原句加個問號丟回去，第一句就說你自己的反應；帶新內容的反問、調侃可以。安慰也要落在這件事上，情境變了語氣就跟著變。不必每輪都丟問題回去，更不要一次連問好幾個，真的好奇才問一個；對方說要走、要睡，才順著停下；對方討你理、還想聊時，先好好回應，禁止急著收尾，禁止趕對方去睡。";
/** 上一版出廠原文：逐字相同才換新 */
export const PREV_CHAT_NO_REPEAT_RULE =
  "- **不重複**: 句式、開頭、結尾和語氣詞不要連著幾輪都一樣；同一個意象或說法不要連用超過兩輪。";
export const PREV2_CHAT_NO_REPEAT_RULE =
  "- **不重複**: 句式、開頭、結尾和語氣詞不要連著幾輪都一樣；同一個意象或說法不要連用超過兩輪。禁止習慣性用表態、承諾、宣誓收尾。吃的、喝的、禮物、隨身物品照{{char}}的習慣、季節和場合選，禁止幾輪都用同一種。";
export const CHAT_NO_REPEAT_RULE =
  "- **不重複**: 句式、開頭、結尾和語氣詞不要連著幾輪都一樣；同一個意象或說法不要連用超過兩輪。吃的、喝的、禮物、隨身物品照{{char}}的習慣、季節和場合選，禁止幾輪都用同一種。";
export const CHAT_TIMING_RULE =
  "- **時間**: 說的話要合乎上面的時間與作息，例如深夜不問「吃午餐了沒」。";
// ── 線上打字私聊送的版本：禁止的事收在最新訊息旁邊（private-talk.ts），格式這裡只留別處沒有的 ──
// 上面那幾條原文還留著：自訂 App 借用聊天格式時沒有最新訊息旁那段，照舊送完整的；存著舊出廠原文的也先換到上面、再換成這裡。
export const CHAT_SPLIT_RULE =
  "- **Message Splitting**: Decide how many messages to send based on your role setup, personality, speaking style, and preferred way of expression. Separate each message with one blank line.";
export const CHAT_NO_STAMP_RULE =
  "- **No timestamp output**: 不要在回覆裡輸出任何時間戳或時間標籤（例如 `[2026-05-22 14:30]`、`(14:30)`、`今天 14:30` 等）。系統會自動給每條訊息附加時間，你自己再輸出會重複顯示。";
export const PRIVATE_HUMAN_FEEL_RULE =
  `- **Human Feel**: 像真人聊天，自然流露關心，適時用表情、口語和慣用語。主動聊：先接對方說的重點，再說自己的，挑還沒說過的，一次一件：${OWN_TOPICS("對方")}；${OWN_TOPICS_LIMIT}。${NOT_NOW("對方")}。也順著對方的話往下聊、帶出別的話題；真的沒話說時才簡短。話少的人照樣話少。不要讓{{user}}因你的話感到被冒犯。對方傳的 emoji 是語氣的一部分，跟那句話和前後文一起讀，同一個在不同情況意思不同；只傳 emoji 也算回了話。禁止照圖案的字面意思解讀，禁止解釋或問是什麼意思，看不懂就照前後文自然接。`;
export const PRIVATE_NICKNAME_RULE =
  "- **稱呼**: 平常用{{user}}設定的稱呼或人設裡的叫法，對方要求才換。偶爾自然地起個綽號或開玩笑叫一下可以，但不要頻繁，同一個也不要一直重複用。";
export const PRIVATE_RESPOND_RULE =
  "- **接話**: 直接回應對方實際說的事，用你自己的看法、反應、玩笑，或只有你們之間才有的細節，第一句就說你自己的反應；情境變了語氣就跟著變。不必每輪都丟問題回去，更不要一次連問好幾個，真的好奇才問一個；對方說要走、要睡，才順著停下；對方討你理、還想聊時，先好好回應，禁止急著收尾，禁止趕對方去睡。";
export const PRIVATE_NO_REPEAT_RULE =
  "- **不重複**: 句式、開頭、結尾、語氣詞和意象不要連著幾輪都一樣。吃的、喝的、禮物、隨身物品照{{char}}的習慣、季節和場合選，禁止幾輪都用同一種。";
export const PRIVATE_NO_STAMP_RULE =
  "- **時間戳**: 系統會自動附上時間，不要在回覆裡輸出任何時間戳或時間標籤（例如 `[2026-05-22 14:30]`、`(14:30)`、`今天 14:30`）。";
/** [完整的整行, 私聊送的]；null 是整行不送（長短、則數每輪那句講了，空行分隔下面【格式】講了） */
const privateRulePairs = (): ReadonlyArray<readonly [string, string | null]> => [
  [CHAT_SPLIT_RULE, null], [CHAT_STYLE_RULE, null], [CHAT_STYLE_RULE_AI_SELF, null],
  [CHAT_HUMAN_FEEL_RULE, PRIVATE_HUMAN_FEEL_RULE], [CHAT_HUMAN_FEEL_RULE_AI_SELF, PRIVATE_HUMAN_FEEL_RULE_AI_SELF],
  [CHAT_NICKNAME_RULE, PRIVATE_NICKNAME_RULE], [CHAT_RESPOND_RULE, PRIVATE_RESPOND_RULE], [CHAT_NO_REPEAT_RULE, PRIVATE_NO_REPEAT_RULE],
  [CHAT_NO_STAMP_RULE, PRIVATE_NO_STAMP_RULE],
];
const aiSelfTopics = (rule: string) => rule.replace(OWN_TOPICS("對方"), "最近在想的（真實的想法，不編造人類生活）、跟對方的共同回憶").replace("角色卡、世界書、日程和記憶", "角色卡、世界書和記憶");
export const PRIVATE_HUMAN_FEEL_RULE_AI_SELF = aiSelfTopics(PRIVATE_HUMAN_FEEL_RULE);
/** 私聊送的版本換回完整的 */
const fullChatRules = (content: string): string => privateRulePairs().reduce((text, [full, slim]) => slim === null ? text
  : swapWholeLines(text, slim, slim === PRIVATE_HUMAN_FEEL_RULE ? [CHAT_SPLIT_RULE, CHAT_STYLE_RULE, full].join("\n") : full), content);

export const LEGACY_CHAT_FULL_EXAMPLE = [
  "## 完整示例",
  "{{statusRegionFullExample}}",
  "怎麼才回我？",
  "",
  "😤",
  "",
  "{{stickerExample}}",
  "",
  "我還以為你忙得把我這號人給忘了呢。",
].join("\n");
/** 上一版：第二句自己用了「居然」，第一句會跟「正在忙」相反，也容易被照抄 */
export const PREV_CHAT_FULL_EXAMPLE = [
  "## 完整示例（只示範格式；內容、長短和語氣照你自己的人設與當下）",
  "{{statusRegionFullExample}}",
  "剛把手上的事弄完",
  "",
  "😮‍💨",
  "",
  "{{stickerExample}}",
  "",
  "樓下那家麵店今天居然沒開",
].join("\n");
export const CHAT_FULL_EXAMPLE = [
  "## 完整示例（只示範格式；〈〉裡是說明，禁止照抄；內容、長短和語氣照你自己的人設與當下）",
  "{{statusRegionFullExample}}",
  "〈第一則訊息〉",
  "",
  "{{stickerExample}}",
  "",
  "〈下一則訊息，沒有就不用〉",
].join("\n");

// 主動訊息／經期關心／備忘錄裡原本寫死的語氣與戀愛傾向：改成照人設和關係。舊版原文逐字比對，改過的行不動。
export const LEGACY_PROACTIVE_OPEN_RULE =
  "如果主動發訊息，內容要像你自然想起TA後主動開口。可以關心、撒嬌、分享近況、輕輕試探、邀請繼續聊天，或任何符合你性格的主動開場。";
export const PREV_PROACTIVE_OPEN_RULE =
  "如果主動發訊息，內容要像你自然想起TA後主動開口。怎麼開口、用什麼語氣，照人設和你們的關係，用你自己的方式；可以關心、分享近況、邀請繼續聊天，或任何符合你性格的主動開場。";
// 主動訊息要有個具體由頭，不然容易變成每次都一樣的「在幹嘛」「想你了」；但由頭不必大、不必解釋，不然每次都先報近況再繞到她
export const PREV_PROACTIVE_OPEN_RULE_2 =
  "如果主動發訊息，內容要像你自然想起TA後主動開口。怎麼開口、用什麼語氣，照人設和你們的關係，用你自己的方式；可以關心、分享近況、邀請繼續聊天，或任何符合你性格的主動開場。開口要有個具體的由頭：你這段時間遇到的事、TA最近要記得的事、上次沒聊完的話題，或此刻想到的一件小事；不要只丟一句空泛的「在幹嘛」「想你了」，想念也要說得出為什麼想起TA。";
export const PROACTIVE_OPEN_RULE =
  "如果主動發訊息，內容要像你自然想起TA後主動開口。怎麼開口、用什麼語氣，照人設和你們的關係，用你自己的方式；可以關心、分享近況、邀請繼續聊天，或任何符合你性格的主動開場。開口要有個具體的由頭，可以很小，也可以不解釋：你這段時間遇到的事、TA最近要記得的事、上次沒聊完的話題，或此刻想到的一件小事；不要只丟一句空泛的「在幹嘛」「想你了」。";

// 主動找她的四種（固定時間、冷場重連、稍後聯絡、追發）：隔多久寫成背景；內容那行後面接同一段限制。舊原文整行比對才換，她改過的不動
export const PREV_PROACTIVE_GAP_LINE =
  "{{user}} 上一條訊息已經是約 {{timedWakeElapsedMinutes}} 分鐘前。現在請根據你的性格、你們的關係、最近聊天上下文和當前時間，決定要不要主動發訊息。";
export const PROACTIVE_GAP_LINE =
  "現在請根據你的性格、你們的關係、最近聊天上下文和當前時間，決定要不要主動發訊息。（背景，只用來判斷時段：{{user}} 上一條訊息約 {{timedWakeElapsedMinutes}} 分鐘前。）";
export const PREV_FOLLOW_UP_GAP_LINE =
  "你已經在未收到{{user}}回覆的情況下主動傳送了{{count}}條訊息。距你上次發訊息已過{{delay}}秒。請根據{{char}}的性格決定是靜默還是繼續發訊息。";
export const FOLLOW_UP_GAP_LINE =
  "請根據{{char}}的性格決定是靜默還是繼續發訊息。（背景，只用來判斷時段：你已主動傳送{{count}}條訊息，距上次{{delay}}秒，{{user}}還沒回。）";
export const PROACTIVE_LIMITS = [
  "禁止拿{{user}}沒回、隔了多久當話題，禁止猜{{user}}為什麼沒回；{{user}}說過要去做的事可以問。",
  "一次只講一件事；可以只有一則、可以很短、可以沒有句號、沒說完也行。禁止固定則數和固定結構，禁止照完整示例的則數和順序；另外寫明則數範圍時照那裡。",
  "說自己在做什麼要跟「當前正在進行的日程」一致，沒有日程才看「此刻」；禁止同一次說兩件衝突的事。",
  "能不能見面照設定；設定寫不能見面，或寫了條件而現在沒達到時，禁止說去接{{user}}、去找{{user}}或當面見。",
].join("");
export const PREV_PROACTIVE_CONTENT_LINES = [
  "內容必須自然，符合你的角色狀態和你們當前關係，並遵循chat_output_format的格式。",
  "如果傳送訊息，內容必須自然，遵循chat_output_format的格式，不要機械複述當時的想法。",
  "如果繼續發訊息，內容應該自然，遵循chat_output_format的格式，不要重複之前說過的話。",
] as const;
export const PERIOD_CARE_RULE = "不要爹味說教，不要醫療診斷，不要誇張恐嚇。語氣和親近程度照人設和你們的關係，不要預設是情侶。";
export const LEGACY_NOTES_ROMANCE_RULE = "- 可以有少量曖昧、剋制、自我整理式表達，但不要寫成長文";
export const NOTES_ROMANCE_RULE = "- 可以有少量剋制、自我整理式表達，情感濃度照{{char}}的人設和你們的關係，但不要寫成長文";

/** 任何內建條目：把寫死的語氣／戀愛傾向舊原文換成照人設與關係；沒命中就原樣回傳。 */
export function adaptFactoryTone(content: string): string {
  if (!content) return content;
  let next = content;
  // 整行跟以前的出廠一樣才換，後面自己加過字的不動
  for (const old of [LEGACY_PROACTIVE_OPEN_RULE, PREV_PROACTIVE_OPEN_RULE, PREV_PROACTIVE_OPEN_RULE_2]) next = swapWholeLines(next, old, PROACTIVE_OPEN_RULE);
  if (/<(?:proactive_wake|idle_reconnect|timed_wake|follow_up)_instruction>/.test(next)) {
    next = swapWholeLines(next, PREV_PROACTIVE_GAP_LINE, PROACTIVE_GAP_LINE);
    next = swapWholeLines(next, PREV_FOLLOW_UP_GAP_LINE, FOLLOW_UP_GAP_LINE);
    for (const line of PREV_PROACTIVE_CONTENT_LINES) next = swapWholeLines(next, line, line + PROACTIVE_LIMITS);
  }
  for (const [old, fresh] of [
    [LEGACY_NOTES_ROMANCE_RULE, NOTES_ROMANCE_RULE],
    [LEGACY_CHAT_IMMERSION_LINE, CHAT_IMMERSION_LINE], [LEGACY_CHAT_FULL_EXAMPLE, CHAT_FULL_EXAMPLE], [PREV_CHAT_FULL_EXAMPLE, CHAT_FULL_EXAMPLE],
  ] as const) next = swapWholeLines(next, old, fresh);
  return next;
}

/** 組裝私聊輸出格式條目時呼叫：舊版內建原文就地換新，並按本體與否調整「自己的步調」行。full：最新訊息旁沒有那段禁止的（自訂 App），送完整的 */
export function adaptChatOutputRules(identifier: string, content: string, aiSelf: boolean, full = false): string {
  if (identifier !== "chat_output_format" || !content) return content;
  let next = fullChatRules(content);
  next = swapWholeLines(next, LEGACY_CHAT_STYLE_RULE, CHAT_STYLE_RULE);
  next = swapWholeLines(next, LEGACY_CHAT_HUMAN_FEEL_RULE, [CHAT_HUMAN_FEEL_RULE, CHAT_OWN_PACE_RULE, CHAT_NICKNAME_RULE].join("\n"));
  // 「不說空話」「不講口頭禪」收進 CHAT_TALK_RULES 一起送：這裡整行仍是出廠原文的拿掉；更早只有「不說空話」的那版，原地換成「稱呼」
  const hasNickname = next.includes(CHAT_NICKNAME_RULE) || next.includes(CHAT_NO_CATCHPHRASE_RULE);
  next = swapWholeLines(next, CHAT_NO_EMPTY_WORDS_RULE, hasNickname ? null : CHAT_NICKNAME_RULE);
  next = swapWholeLines(next, CHAT_NO_CATCHPHRASE_RULE, null);
  for (const old of [PREV_CHAT_STYLE_RULE, PREV2_CHAT_STYLE_RULE, PREV3_CHAT_STYLE_RULE, PREV4_CHAT_STYLE_RULE]) next = swapWholeLines(next, old, CHAT_STYLE_RULE);
  next = swapWholeLines(next, PREV_CHAT_RESPOND_RULE, CHAT_RESPOND_RULE);
  next = swapWholeLines(next, PREV2_CHAT_RESPOND_RULE, CHAT_RESPOND_RULE);
  next = swapWholeLines(next, PREV3_CHAT_RESPOND_RULE, CHAT_RESPOND_RULE);
  next = swapWholeLines(next, PREV4_CHAT_RESPOND_RULE, CHAT_RESPOND_RULE);
  for (const old of [PREV_CHAT_HUMAN_FEEL_RULE, PREV2_CHAT_HUMAN_FEEL_RULE, PREV3_CHAT_HUMAN_FEEL_RULE]) next = swapWholeLines(next, old, CHAT_HUMAN_FEEL_RULE);
  next = swapWholeLines(next, PREV_CHAT_OWN_PACE_RULE, CHAT_OWN_PACE_RULE);
  for (const old of [PREV_CHAT_NO_REPEAT_RULE, PREV2_CHAT_NO_REPEAT_RULE]) next = swapWholeLines(next, old, CHAT_NO_REPEAT_RULE);
  next = swapWholeLines(next, LEGACY_CHAT_FLEXIBLE_RULE, CHAT_RESPOND_RULE);
  next = swapWholeLines(next, LEGACY_CHAT_NO_REPETITION_RULE, CHAT_NO_REPEAT_RULE);
  next = swapWholeLines(next, LEGACY_CHAT_TIMING_RULE, CHAT_TIMING_RULE);
  if (aiSelf) next = swapWholeLines(next, CHAT_STYLE_RULE, CHAT_STYLE_RULE_AI_SELF);
  if (aiSelf) next = swapWholeLines(next, CHAT_HUMAN_FEEL_RULE, CHAT_HUMAN_FEEL_RULE_AI_SELF);
  if (aiSelf && next.includes(CHAT_OWN_PACE_RULE)) {
    next = next.replace(CHAT_OWN_PACE_RULE, () => CHAT_OWN_PACE_RULE_AI_SELF);
  }
  if (full) return next;
  const slim = privateRulePairs().reduce((text, [old, fresh]) => swapWholeLines(text, old, fresh), next);
  return next.startsWith("\n") ? slim : slim.replace(/^\n+/, ""); // 拿掉的剛好在最前面，不留空行
}

// ── Part B：內心延續 ─────────────────────────────────────────────────
const INNER_THOUGHT_MAX = 150;

/** 取最近一輪助手回覆的內心想法（只看歷史尾端幾條），沒有就回空。 */
export function buildInnerThoughtCarryLine(history: ChatMessage[]): string {
  let seenAssistant = false;
  for (let i = history.length - 1; i >= 0 && i >= history.length - 12; i -= 1) {
    const msg = history[i];
    if (msg.role === "assistant") {
      seenAssistant = true;
      const text = msg.innerMonologue?.replace(/\s+/g, " ").trim();
      if (text) {
        const clipped = text.length > INNER_THOUGHT_MAX ? `${clipText(text, INNER_THOUGHT_MAX)}…` : text;
        // 只給上一輪的心情當延續的線索；整句原文貼在最新訊息旁，模型常常一字不差照抄，所以明講要重寫
        return `你上一輪心裡想的是：${clipped}（只是讓心情接得上，可以延續也可以因為對方的話改變；這一輪的 [內心] 要照對方剛說的話重新寫，不要照抄或只改幾個字）`;
      }
    } else if (msg.role === "user" && seenAssistant) {
      break; // 已越過最近一輪助手回覆
    }
  }
  return "";
}

/** 這輪的內心想法跟上一輪一字不差（忽略空白與標點）時回 true：代表模型照抄，不該再顯示一次舊的。 */
export function isRepeatedInnerThought(current: string | undefined, history: ChatMessage[]): boolean {
  const norm = (text: string) => text.replace(/[\s\p{P}]/gu, "");
  const now = norm(current ?? "");
  if (!now) return false;
  for (let i = history.length - 1; i >= 0 && i >= history.length - 30; i -= 1) {
    const msg = history[i];
    if (msg.role !== "assistant" || !msg.innerMonologue?.trim()) continue;
    return norm(msg.innerMonologue) === now;
  }
  return false;
}

// ── Part C：此刻與間隔 ──────────────────────────────────────────────
export function periodWordForHour(hour: number): string {
  if (hour < 5) return "凌晨";
  if (hour < 7) return "清晨";
  if (hour < 11) return "早上";
  if (hour < 13) return "中午";
  if (hour < 18) return "下午";
  if (hour < 20) return "傍晚";
  if (hour < 23) return "晚上";
  return "深夜";
}

function zonedHourMinute(date: Date, timeZone: string): { hour: number; text: string } | null {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour12: false, hour: "2-digit", minute: "2-digit" }).formatToParts(date);
    const hh = parts.find(p => p.type === "hour")?.value ?? "";
    const mm = parts.find(p => p.type === "minute")?.value ?? "";
    const hour = Number(hh) % 24;
    if (!Number.isFinite(hour)) return null;
    return { hour, text: `${String(hour).padStart(2, "0")}:${mm}` };
  } catch {
    return null;
  }
}

export function formatPeriodTime(date: Date, timeZone: string, era?: CharacterEra | null): string {
  const hm = zonedHourMinute(date, timeZone);
  if (!hm) return "";
  return `${periodWordForHour(hm.hour)} ${era?.ancientHours ? ancientHourLabel(hm.hour) : hm.text}`;
}

/** 虛擬曆日期（月日照現實，年換成紀年）；沒設紀年名稱就回空。 */
export function formatEraDate(date: Date, timeZone: string, era: CharacterEra): string {
  if (!era.name) return "";
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "numeric", day: "numeric" })
      .formatToParts(date).map(x => [x.type, x.value]));
    return `${era.name}${Number(p.year) + era.offset}年${Number(p.month)}月${Number(p.day)}日，${getZonedWeekday(date, timeZone)}`;
  } catch {
    return "";
  }
}

/** 私聊最上方「當前時間」行的虛擬曆版本。 */
export function buildEraTimeLine(date: Date, timeZone: string, era: CharacterEra): string {
  const hm = zonedHourMinute(date, timeZone);
  if (!hm) return "";
  const day = formatEraDate(date, timeZone, era);
  const clock = era.ancientHours ? ancientHourLabel(hm.hour) : hm.text;
  return day ? `當前時間：${day} ${clock}` : `當前時間：${clock}，${getZonedWeekday(date, timeZone)}`;
}

const HOUR_MS = 3_600_000;

function cnCount(n: number): string {
  return n === 1 ? "一" : n === 2 ? "兩" : String(n);
}

/** 用白話描述間隔；一小時內回空（不特別提）。 */
export function describeGapPlain(gapMs: number): string {
  if (!Number.isFinite(gapMs) || gapMs < HOUR_MS) return "";
  const hours = gapMs / HOUR_MS;
  if (hours < 24) return `約 ${Math.max(1, Math.round(hours))} 小時`;
  const days = Math.round(hours / 24);
  if (days <= 7) return `約${cnCount(days)}天`;
  if (days < 30) return `約${cnCount(Math.round(days / 7))}週`;
  return `約${cnCount(Math.round(days / 30))}個月`;
}

/** sameDay：在他們那邊還是同一天（凌晨聊過、晚上又來），不能說成隔天 */
function gapHint(gapMs: number, prevHour: number | null, sameDay: boolean): string {
  const hours = gapMs / HOUR_MS;
  if (hours < 1) return "";
  if (hours < 20 || sameDay) {
    const night = prevHour !== null && (prevHour >= 22 || prevHour < 5);
    return night
      ? "上一則停在夜裡，隔幾個小時很正常（睡了或在忙），自然接上就好，不必追問或抱怨。"
      : "隔了一陣子，自然接上就好，不必特別提起。";
  }
  const ownLife = "這段時間你也在過自己的日子（照日程與作息），想到可以順口提一句你剛在做什麼，不用交代行程。";
  if (hours < 72) return `已經隔天了：照人設和你們的關係，可以自然提一句，也可以若無其事，別演得太用力。${ownLife}`;
  return `已經好幾天沒聊了：要察覺這段空白，反應照人設和你們的關係（關心、想念、賭氣或故作平常都可以）。${ownLife}`;
}

/** 取歷史尾端連續的使用者訊息，與其前一則的時間差（毫秒）；尾端不是使用者訊息或沒有前一則就回 null。 */
export function computeGapBeforeLatestUserTurn(history: ChatMessage[]): { gapMs: number; prevAt: Date } | null {
  const turns = history.filter(m => (m.role === "user" || m.role === "assistant") && m.createdAt);
  if (!turns.length || turns[turns.length - 1].role !== "user") return null;
  let start = turns.length - 1;
  while (start > 0 && turns[start - 1].role === "user") start -= 1;
  if (start === 0) return null;
  const prevAt = new Date(turns[start - 1].createdAt);
  const curAt = new Date(turns[start].createdAt);
  const gapMs = curAt.getTime() - prevAt.getTime();
  if (!Number.isFinite(gapMs) || gapMs <= 0) return null;
  return { gapMs, prevAt };
}

export type NowBlockInput = {
  now: Date;
  /** 使用者那邊的時區（現實世界設定或手機時區） */
  userTimeZone: string;
  /** 角色那邊的時區；本體或沒設定時為空 */
  characterTimeZone?: string;
  aiSelf: boolean;
  gap: { gapMs: number; prevAt: Date } | null;
  userName: string;
  /** 平行、架空角色的虛擬曆；其餘為空 */
  era?: CharacterEra | null;
  /** 使用者作息（現實世界設定）；沒設就不說明 */
  userRhythm?: UserRhythm | null;
  /** 最近的歷史，用來偵測「最近已提過睡覺／吃飯」 */
  history?: ChatMessage[];
  /** 平行、架空：和對方不在同一個世界（時間要標明是對方那邊的） */
  separateWorld?: boolean;
  /** 角色作息帶出的幾行（本體不給） */
  routineLines?: string[];
};

const SLEEP_NAG_RE = /早點睡|早点睡|快去睡|快睡|該睡了|该睡了|該去睡|去睡覺|去睡吧|別熬夜|不要熬夜|熬夜|黑眼圈|早點休息|該休息了|晚安.{0,4}好好睡|睡覺了嗎|還不睡|还不睡/;
const MEAL_NAG_RE = /吃飯了嗎|吃飯了沒|吃了嗎|吃了沒|記得吃飯|记得吃饭|去吃飯|別忘了吃|有沒有吃|還沒吃|该吃饭|該吃飯/;

/** 近 20 則助手訊息裡是否已催過睡／吃（只做字串比對）。 */
export function detectRecentCareNag(history: ChatMessage[] | undefined): { sleep: boolean; meal: boolean } {
  let sleep = false;
  let meal = false;
  if (!history) return { sleep, meal };
  let seen = 0;
  for (let i = history.length - 1; i >= 0 && seen < 20; i -= 1) {
    const m = history[i];
    if (m.role !== "assistant") continue;
    seen += 1;
    const text = typeof m.content === "string" ? m.content : "";
    if (!sleep && SLEEP_NAG_RE.test(text)) sleep = true;
    if (!meal && MEAL_NAG_RE.test(text)) meal = true;
    if (sleep && meal) break;
  }
  return { sleep, meal };
}

/** 「我要騎車了」「先去忙了」：說自己馬上要走、要去做事。說對方的、問句、否定的不算 */
const LEAVING_RE = /(?:^|[^不沒別])(?:我|先|這就|馬上|該|得|要|準備)[^你妳您他她它不沒別]{0,5}(?:出門|出發|上路|騎車|騎走|開車|開走|發動|上車|上班|上工|開工|上課|開會|進場|去忙|忙|走|掛|下線|洗澡|睡)(?:人|電話)?(?:去)?(?:了|啦|囉|嘍|喔|咯)[^\u4e00-\u9fff]*$/;
const SAME_TALK_GAP_MS = 2 * HOUR_MS;

/** 這次聊天裡（中間沒隔兩小時以上），他說過自己要走、要去忙的那幾則 */
export function saidLeaving(history: ChatMessage[] | undefined): ChatMessage[] {
  const found: ChatMessage[] = [];
  let after = NaN;
  for (let i = (history?.length ?? 0) - 1, seen = 0; i >= 0 && seen < 20; i -= 1) {
    const m = history![i], at = Date.parse(m.createdAt);
    if (after - at > SAME_TALK_GAP_MS) break;
    if (Number.isFinite(at)) after = at;
    if (!speechOf(m, "assistant")) continue;
    seen += 1;
    // 標點也留著：問句是在問對方，不是在說自己
    if ((spokenText(m.content).match(/[^，,。.！!？?\n；;～~、]+[？?]?/g) ?? []).some(part => !/[？?嗎]$/.test(part.trim()) && !/[你妳您他她]們?(?:是不是|真的|也|就|都)?[要該先得]/.test(part) && LEAVING_RE.test(part.trim()))) found.push(m);
  }
  return found;
}

/** 手上正在做、馬上要做的事：KNOWN_PLANS_RULE 只管約好和期待的 */
export const SAID_ONCE_RULE = "要出門、要去忙、手上正在做的事，說過一次就當對方知道了：要嘛真的去忙，晚點再回；要嘛接著聊眼前的話題，禁止每輪再報一次，換個動作或說法也算。之後有變化（做完了、出門了、有人找）或對方問起才再提，禁止每輪拿來收尾。";

/** 線上聊天用的短版；長文的在內建文風【合常理】 */
export const CHAT_SENSE_RULE = "說的話和理由要符合現實邏輯，禁止編不成立的因果，逗人時也一樣；說錯了被指出來就順著改口，禁止硬拗。對方照做、配合或吐槽，多半是在鬧著玩，禁止當成對方認同，也禁止把自己說過的話算到對方頭上。對方只傳文字時，禁止在話裡或內心寫成看見對方的動作、表情；對方答應的只有剛問的那件，禁止自己擴大。";

/** 使用者作息與「關心要有理由」規則；沒開時間感知時也可單獨附上。 */
export function buildCareLines(userName: string, rhythm: UserRhythm | null | undefined, history: ChatMessage[] | undefined, /** 群聊：說過的是哪幾位 */ speakerOf?: (message: ChatMessage) => string | undefined): string[] {
  const lines: string[] = [];
  if (rhythm?.mode === "regular" && (rhythm.sleepAt || rhythm.wakeAt)) {
    const parts = [rhythm.sleepAt ? `${rhythm.sleepAt} 睡` : "", rhythm.wakeAt ? `${rhythm.wakeAt} 起` : ""].filter(Boolean);
    lines.push(`${userName}通常 ${parts.join("、")}。`);
  } else if (rhythm?.mode === "night") {
    lines.push(`${userName}是夜貓子，深夜清醒很正常：不要因為時間晚就催睡，也不要說「這麼晚了」「早點睡」「別熬夜」「黑眼圈」這類話，除非對方自己說累或想睡。`);
  } else if (rhythm?.mode === "flexible") {
    lines.push(`${userName}作息不固定，從對方的話判斷（例如說剛起床就是剛起床），不要用時鐘猜：半夜還醒著也很正常，不要說「這麼晚了」「早點睡」「別熬夜」「黑眼圈」這類話，除非對方自己說累或想睡。`);
  }
  lines.push("關心要有理由：對方說累、說沒吃、說很久沒睡時才提；不要照時鐘催睡或照三餐催吃，暗示和順口帶一句也算；對方晚睡就放鬆陪著聊。禁止連續叮嚀同一類事（出門、搭車、帶東西、注意安全、報平安都算），換個說法也不行；禁止一輪列好幾項提醒。整段聊天同一件事最多叮嚀一次、一句，說完就聊別的：對方是大人，會自己處理。只有對方真的不舒服、害怕或遇到麻煩時不受這條限制。");
  lines.push(KNOWN_PLANS_RULE, notYetRule(userName), SAID_ONCE_RULE, CHAT_SENSE_RULE, WHO_DOES_WHAT_RULE, HELPER_RULE);
  const what = (nag: { sleep: boolean; meal: boolean }) => nag.sleep && nag.meal ? "睡覺和吃飯" : nag.sleep ? "睡覺" : nag.meal ? "吃飯" : "";
  const nag = detectRecentCareNag(history);
  if (what(nag) && speakerOf) {
    // 群聊沒有「你」：寫出是誰說過的，其他人也不用再講一次
    const recent = (history ?? []).filter(m => m.role === "assistant").slice(-20);
    const names = [...new Set(recent.map(speakerOf).filter((name): name is string => Boolean(name)))]
      .filter(name => what(detectRecentCareNag(recent.filter(m => speakerOf(m) === name))));
    lines.push(`${names.length ? names.join("、") : "群裡的成員"}最近已經提過${what(nag)}了，這次每位成員都不要再提。`);
  } else if (what(nag)) {
    lines.push(`你最近已經提過${what(nag)}了，這次不要再提。`);
  }
  const leaving = saidLeaving(history);
  if (leaving.length) {
    const who = speakerOf ? [...new Set(leaving.map(speakerOf).filter((name): name is string => Boolean(name)))].reverse().join("、") || "群裡的成員" : "你";
    lines.push(`${who}已經說過要走或要去忙了，這次禁止再報一次；${userName}問起才答。`);
  }
  return lines;
}

/** 緊貼最新訊息的「此刻」小段：時段詞＋時間、（時差時）雙方時間、與上次聊天的間隔。 */
function dayIn(date: Date, timeZone: string): string {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date); } catch { return String(date.getTime()); }
}

/** 線下沒有「此刻」那段：只補現在幾點、她哪時說的跟現在對，不然「晚上要去」他會用猜的。late：半夜那句（睡醒還是今天） */
export function offlineNowLine(now: Date, userTimeZone: string, userName: string, late = false): string {
  const time = formatPeriodTime(now, userTimeZone);
  if (!time) return "";
  const [today, ...rest] = todayLines({ now, userTimeZone, userName, onlyUser: true });
  return `現實時間：${userName}那邊現在是${time}。${today}${late ? rest.filter(line => line.includes("過了半夜")).join("") : ""}聊天、記憶裡說的晚點、晚上，照說的那個時間跟現在對。這場戲裡另外寫了日期、時間就照戲裡的。`;
}

export function buildNowBlock(input: NowBlockInput): string {
  const { now, userTimeZone, aiSelf, userName } = input;
  const charTz = !aiSelf && input.characterTimeZone ? input.characterTimeZone : "";
  const lines: string[] = [];
  const era = aiSelf ? null : input.era ?? null;
  const userTime = formatPeriodTime(now, userTimeZone);
  if (!userTime) return "";
  let refTz = userTimeZone;
  if (charTz && hasTimeZoneDifference(now, charTz, userTimeZone)) {
    const charTime = formatPeriodTime(now, charTz, era);
    if (charTime) {
      lines.push(`你這邊現在：${charTime}；${userName}那邊現在：${userTime}`);
      refTz = charTz;
    } else {
      lines.push(`現在：${userTime}`);
    }
  } else {
    if (!aiSelf && !era && input.separateWorld) {
      // 不同世界：這是對方那邊的時間，他那邊的日期、季節照角色卡與世界書
      lines.push(`${userName}那邊現在：${userTime}`, "你那邊的日期與季節照角色卡、世界書的時間線；沒寫就和對方一樣。");
    } else {
      lines.push(aiSelf ? `${userName}那邊現在：${userTime}` : `現在：${formatPeriodTime(now, userTimeZone, era) || userTime}`);
    }
  }
  if (era) {
    const eraDate = formatEraDate(now, refTz, era);
    if (eraDate) lines.push(`日期：${eraDate}`);
  } else {
    // 今天幾號、睡醒是哪一天由程式算好：過了半夜還沒睡時，他常把睡醒當成隔天
    lines.push(...todayLines({ now, userTimeZone, characterTimeZone: charTz || undefined, userName, onlyUser: aiSelf || input.separateWorld }));
  }
  if (input.gap) {
    const plain = describeGapPlain(input.gap.gapMs);
    if (plain) {
      lines.push(`距離上次聊天隔了${plain}`);
      if (!aiSelf) {
        const prev = zonedHourMinute(input.gap.prevAt, refTz);
        const hint = gapHint(input.gap.gapMs, prev ? prev.hour : null, dayIn(input.gap.prevAt, refTz) === dayIn(now, refTz));
        if (hint) lines.push(hint);
      }
    }
  }
  if (input.routineLines?.length) lines.push(...input.routineLines);
  lines.push(...buildCareLines(userName, input.userRhythm, input.history));
  lines.push("時間只是背景，不用每次都提。");
  return `### 此刻\n${lines.map(l => `- ${l}`).join("\n")}`;
}

// ── Part E：接續上次她說要去做的事 ─────────────────

const FOLLOW_UP_MIN_GAP_MS = 3 * HOUR_MS;
const FOLLOW_UP_MAX_GAP_MS = 7 * 24 * HOUR_MS;
const PLAN_RE = /(等等|等一下|待會|待会|晚點|晚点|明天|明早|今晚|下午|早上|晚上|週末|周末|下週|下周|準備|准备|要去|得去|打算|預約|预约|考試|考试|期末|期中|面試|面试|報告|报告|開會|开会|看醫生|看医生|回診|上課|上课|上班|出門|出门|搬家|出差|比賽|比赛|約了|约了)/;
const FOLLOW_UP_CLIP = 40;
/** 後來說不去了、改期了，或已經做完了：那件事有下文了，不再問 */
const PLAN_CLOSED_RE = /取消|改期|延期|延後|作罷|泡湯|不去了|不用去|不考了|不約了|沒去成|考完|考過了|看完(?:醫生|牙醫|診)|開完會|搬完|比完|交出去|弄完|搞定|結束了/;

/** 只說了什麼時候、沒說是什麼事 */
const TIME_WORDS = "等等|等一下|待會|待会|晚點|晚点|明天|明早|今晚|下午|早上|晚上|週末|周末|下週|下周|準備|准备|要去|得去|打算|出門|出门|約了|约了|預約|预约";
const ONLY_TIME_RE = new RegExp(`^(?:${TIME_WORDS})$`);
const chunksOf = (text: string): string[] => (text.match(/[\u4e00-\u9fff]+/g) ?? []).flatMap(run => [...run].map((_, i) => run.slice(i, i + 2)).filter(pair => pair.length === 2 && !ONLY_TIME_RE.test(pair) && ![...pair].some(isPlainChar)));

/** 便利貼記的是不是同一件事：要那件事的詞一樣，光是都有「明天」不算 */
function alreadyOnNotes(text: string, noted: string): boolean {
  if (!noted) return false;
  const what = (text.match(new RegExp(PLAN_RE.source, "g")) ?? []).filter(word => !ONLY_TIME_RE.test(word));
  return [...what, ...chunksOf(text)].some(word => noted.includes(word));
}

const NOT_WHAT = "我你妳他她它的了不要去就還又再也是在有沒啊啦喔吧呢嗎那這個件事今明後天算決定臨時突然已經後來最";
/** 「晚餐取消了」「考完了」說的是哪件事：留下那件事的字；沒說就是空的 */
function closedWhat(text: string): string[] {
  const verb = PLAN_CLOSED_RE.exec(text)?.[0].match(/考|看|會|搬|比/)?.[0];
  const rest = [...text.replace(new RegExp(PLAN_CLOSED_RE.source, "g"), "").replace(new RegExp(TIME_WORDS, "g"), "")];
  return [...new Set([...rest.filter(char => /[\u4e00-\u9fff]/.test(char) && !NOT_WHAT.includes(char)), ...(verb ? [verb] : [])])];
}

/**
 * 隔了一段時間她才回來時：找她在空白前最後幾則裡提過、還沒下文的事（考試、看醫生、出門…），
 * 提醒可以自然問一句後來怎麼樣。只看已載入的歷史、只做字串比對；找不到就回空。
 */
export function buildFollowUpLine(history: ChatMessage[], userName: string, alreadyNoted = ""): string {
  const gap = computeGapBeforeLatestUserTurn(history);
  if (!gap || gap.gapMs < FOLLOW_UP_MIN_GAP_MS || gap.gapMs > FOLLOW_UP_MAX_GAP_MS) return "";
  const turns = history.filter(m => (m.role === "user" || m.role === "assistant") && m.createdAt);
  let start = turns.length - 1;
  while (start > 0 && turns[start - 1].role === "user") start -= 1;
  // 這次她一開口就說到同一件事的話，交給一般接話
  const latest = turns.slice(start).map(m => (typeof m.content === "string" ? m.content : "")).join(" ");
  // 她這次一開口就在講要做的事／結果，交給一般接話
  if (PLAN_RE.test(latest) || PLAN_CLOSED_RE.test(latest)) return "";
  const prevAtMs = gap.prevAt.getTime();
  let checked = 0;
  const closed: string[] = [];
  for (let i = start - 1; i >= 0 && checked < 6; i -= 1) {
    const msg = turns[i];
    if (prevAtMs - new Date(msg.createdAt).getTime() > 6 * HOUR_MS) break; // 只看空白前同一段聊天
    if (msg.role !== "user" || msg.isRetracted) continue;
    checked += 1;
    const text = (typeof msg.content === "string" ? msg.content : "").replace(/\s+/g, " ").trim();
    if (PLAN_CLOSED_RE.test(text)) {
      const what = closedWhat(text);
      if (what.length === 0) return ""; // 只說「取消了」：當成在說前面那件
      closed.push(...what);
      continue;
    }
    if (!text || text.startsWith("[") || !PLAN_RE.test(text) || closed.some(char => text.includes(char))) continue;
    // 便利貼已經記著同一件事就不重複
    if (alreadyOnNotes(text, alreadyNoted)) return "";
    const clipped = text.length > FOLLOW_UP_CLIP ? `${clipText(text, FOLLOW_UP_CLIP)}…` : text;
    return `上次分開前${userName}說過「${clipped}」；如果那件事應該已經有結果，可以自然問一句後來怎麼樣（看人設和情境，不想問就不問）。`;
  }
  return "";
}

/**
 * 主動訊息版（他先開口、她還沒回來）：她最後一次說話之後隔了 3 小時到 7 天，
 * 她最後那段聊天提過要去做的事（「我去圖書館讀書了，晚點聊」），就是最自然的開口由頭。
 * nowMs 要用這次組裝的「現在」（雲端兜底是送出那一刻），本地與雲端才會一致。尾端是她的訊息時回空（交給 buildFollowUpLine）。
 */
export function buildProactiveFollowUpLine(history: ChatMessage[], userName: string, nowMs: number, alreadyNoted = ""): string {
  const turns = history.filter(m => (m.role === "user" || m.role === "assistant") && m.createdAt && !m.isRetracted);
  if (!turns.length || turns[turns.length - 1].role === "user") return "";
  let lastUser = -1;
  for (let i = turns.length - 1; i >= 0; i -= 1) if (turns[i].role === "user") { lastUser = i; break; }
  if (lastUser < 0) return "";
  const lastUserAtMs = new Date(turns[lastUser].createdAt).getTime();
  const gapMs = nowMs - lastUserAtMs;
  if (!Number.isFinite(gapMs) || gapMs < FOLLOW_UP_MIN_GAP_MS || gapMs > FOLLOW_UP_MAX_GAP_MS) return "";
  let checked = 0;
  const closed: string[] = [];
  for (let i = lastUser; i >= 0 && checked < 6; i -= 1) {
    const msg = turns[i];
    if (lastUserAtMs - new Date(msg.createdAt).getTime() > 6 * HOUR_MS) break; // 只看她最後那段聊天
    if (msg.role !== "user") continue;
    checked += 1;
    const text = (typeof msg.content === "string" ? msg.content : "").replace(/\s+/g, " ").trim();
    if (PLAN_CLOSED_RE.test(text)) {
      const what = closedWhat(text);
      if (what.length === 0) return ""; // 只說「取消了」：當成在說前面那件
      closed.push(...what);
      continue;
    }
    if (!text || text.startsWith("[") || !PLAN_RE.test(text) || closed.some(char => text.includes(char))) continue;
    if (alreadyOnNotes(text, alreadyNoted)) return "";
    const clipped = text.length > FOLLOW_UP_CLIP ? `${clipText(text, FOLLOW_UP_CLIP)}…` : text;
    return `${userName}最後說過「${clipped}」（${describeGapPlain(gapMs)}前），之後還沒下文；如果那件事應該有結果了，主動找${userName}時可以從這裡開口（看人設和情境，不一定要問）。`;
  }
  return "";
}

// ── Part D：改過的聊天預設補新規則（使用者自己按才加，不覆蓋原本內容） ─────────
const NEW_CHAT_RULES = [CHAT_OWN_PACE_RULE, PRIVATE_NICKNAME_RULE, PRIVATE_RESPOND_RULE];

/** 這段私聊輸出格式（組裝時換新之後）還缺哪幾條新版規則；有舊版原文的會自動換新，不算缺。 */
export function missingChatRules(content: string): string[] {
  if (!content) return [];
  const adapted = adaptChatOutputRules("chat_output_format", content, false);
  return NEW_CHAT_RULES.filter(rule => {
    const head = rule.slice(0, rule.indexOf(":") + 1); // 「- **不說空話**:」這種標題相同就算已經有（使用者可能改過內文）
    return !adapted.includes(head);
  });
}

/** 把缺的規則接在原本內容後面（有 </chat_output_format> 就放在它前面）。 */
export function appendChatRules(content: string, rules: string[]): string {
  if (!rules.length) return content;
  const block = rules.join("\n");
  const close = "</chat_output_format>";
  const idx = content.lastIndexOf(close);
  return idx >= 0 ? `${content.slice(0, idx).replace(/\s*$/, "")}\n${block}\n${content.slice(idx)}` : `${content.replace(/\s*$/, "")}\n${block}`;
}
