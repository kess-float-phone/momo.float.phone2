// lib/prompt-once.ts — 劇情、線下、攻略本、線上打字聊天送出前的最後一道：同一件事整包只講一次。
// 整包是好幾塊拼的（輸出格式、內建文風、故事檔案、接續提醒、這一輪的寫法），各寫各的時候會重複或互相打架。
// 這裡只看「這一包真的有什麼」：
//   - 出廠格式裡的行，整行一字不差才動；使用者改過的對不上，原樣留著。
//   - 跟內建文風重複的只留一份。線下、劇情：整條搬到最後「這一輪的寫法」（lib/prompt-fold.ts）；攻略本：留文風那句。文風關掉、清空、改過時包裡沒有那句，外面這句就照送。
//   - 每輪最後那段（私聊 private-talk、群聊 group-talk）、感情不是買賣、台灣用語不動；群聊只在關心那段講過「說過一次就別再報」時少那半句。
//   - 其他的留在最後「這一輪的寫法」，離輸出最近。
// 只動 App 自己寫的系統訊息，不碰對話紀錄；存著的預設也不回寫。純字串比對，不打 API。
import { foldProseIntoTurn } from "./prompt-fold";
import { pack, type Message, type Names, type Pack } from "./prompt-pack";
import {
  GROUP_OFFLINE_CONTENT_RULE_NOVEL, GROUP_OFFLINE_PERSON_RULES, HAPPENED_RULE, LEGACY_STORY_TONE_RULE, NOT_FOR_USER_RULE, OFFLINE_CONTENT_RULE_NOVEL,
  OFFLINE_EXAMPLE_CONTENT_NOVEL, OFFLINE_LENGTH_MARKER, OFFLINE_LENGTH_TEXT, OFFLINE_OPTIN_LENGTH, OFFLINE_PERSON_RULES, OFFLINE_WRITING_RULES, offlineProseRules, STORY_TAIL_PLACEMENT_RULE, STORY_WRITING_RULES, STORY_XML_FIELDS_RULE, USER_SPEECH_RULE,
} from "./chat-offline-bridge";
import { SAID_ONCE_RULE, CHAT_RESPOND_RULE, CHAT_NO_REPEAT_RULE, CHAT_STYLE_RULE, CHAT_STYLE_RULE_AI_SELF } from "./chat-alive";
import { PROSE_LINES } from "./house-prose";
import { BRISK_TEXT, STORY_DAILY_MARK } from "./style-texts";
import { GROUP_DRIFT_RULE, GROUP_EACH_OTHER_RULE, GROUP_LENGTH_RULE, GROUP_PERSONA_RULE, GROUP_QUESTION_RULE, GROUP_REALISTIC_RULE, GROUP_WHO_SPEAKS_RULE } from "./preset-factory-compat";
import { GROUP_TURN_HEAD } from "./group-talk";
import { PHOTO_SEE_ABOVE } from "./prompt-slim";
import { PRIVATE_LENGTH_LINE } from "./private-talk";
import { CHAT_TALK_RULES, KEEP_TALKING, LONG_TURN_LINES } from "./writing-habits";

const OFFLINE_TURN = "### 這一輪的寫法（線下）", STORY_TURN = "### 這一輪的寫法（劇情）", JOIN = "【從這裡接】", STORY_FILE = "# 劇情怎麼走", STORY_SETTINGS = "# 當前劇情 APP 專屬生成設定", STORY_CAST = "# 多人見面劇情";


const LONG_BANS = LONG_TURN_LINES[2];
/** 「不代寫」那條去掉標題的內容 */
const notForUserBody = () => NOT_FOR_USER_RULE.slice(NOT_FOR_USER_RULE.indexOf("只寫發生過的"));
const KEEP_TO_USER = "打電話、傳訊息過去，寫到等{{user}}接或回就停";

/** 選了「動作」：每輪那段的不代寫不提誰的內心可以寫 */
function noThoughtTurn(p: Pack, head: string): void {
  if (!p.has("禁止寫出他的念頭和心裡的獨白")) return;
  p.turn(head, "配角的話、行動和內心；", "配角的話和行動；");
  p.line("- 允許動作描寫、環境描寫、神態描寫、情緒變化和心理活動", "- 允許動作、環境、神態和情緒變化的描寫");
}

/** 選了「輕快」：對白不限句數，也不叫他多寫場景來湊篇幅。話少的角色照樣可以少說 */
function quickTurn(p: Pack, head: string): void {
  if (!p.has(BRISK_TEXT) && !p.has(STORY_DAILY_MARK)) return;
  const [layout, , small] = offlineProseRules(), count = "每一千字約 4–7 句";
  p.line(layout, layout.replace(count, "不限句數"));
  p.line(small, small.replace("，多寫這個場景才有的細節", ""));
  p.turn(head, count, "不限句數");
  p.turn(head, "，多寫此刻場景裡的細節", "");
  p.turn(head, "對白可以比規定的少，用動作、場景和心情把篇幅寫足", "對白可以少，用動作、神情和場上的變化把篇幅寫足");
  p.turn(head, "具體的動作、對白和眼前場景的細節", "具體的動作和對白");
}

/** 接續提醒、分清她說的和寫的：不代寫只留最完整的那條 */
function tidyShared(p: Pack, head: string): void {
  // 分清她說的和寫的：不替她補台詞，前面那條已經講了
  const speech = USER_SPEECH_RULE.replace("，不改寫、不替{{user}}補台詞。", "，不改寫。");
  const guarded = p.has("禁止替{{user}}寫台詞") || p.has("禁止替{{user}}編台詞");
  if (guarded) { p.line(USER_SPEECH_RULE, speech); p.turn(head, USER_SPEECH_RULE, speech); }
  if (guarded || p.has(PROSE_LINES.notForUser)) p.turn(JOIN, "禁止替{{user}}決定動作、說話或答應；", "");
  if (p.has(LONG_BANS)) p.turn(JOIN, "禁止只把上一段的描寫換句話再說一次；", "");
  if (p.has(PROSE_LINES.wants)) for (const char of ["{{char}}", "在場的角色", "在場的成員"]) p.turn(JOIN, `先想此刻想要什麼、在意什麼、打算怎麼做，再照${char}的個性、彼此的關係和眼前的情況，主動往那個方向去做、去說、去要。`, "先想打算怎麼做，再照彼此的關係和眼前的情況，主動往那個方向走。");
  // 開頭怎麼起筆：內建文風有就用那條完整的（接著由 foldProseIntoTurn 放到最後那段）
  if (p.has(PROSE_LINES.opening)) p.turn(head, "開頭從角色的新反應、動作或直接回話切進去，禁止重播", "禁止重播");
  foldProseIntoTurn(p, head);
}

// ── 線下（私聊、群聊、圍觀群）──

/** 內建預設裡的群像敘事和避免流水帳：十一行講的是四件事 */
const GROUP_SCENE_OLD = [
  "- 群聊線下模式不是多人平均出場，也不是群成員輪流彙報，而是以 {{user}} 為中心、有鏡頭焦點的群像小說片段。",
  "- 每輪先根據 {{user}} 的輸入、當前衝突、關係張力和上一輪場景，判斷本輪的主要出場角色；通常只需要 1-2 個角色承擔主要互動。",
  "- 主要角色負責推動動作、對話和情緒變化；次要角色只在必要時給出短暫反應、背景存在或一句插話。",
  "- 不要為了覆蓋所有群成員而逐個安排動作或臺詞。沒有推動場景作用的角色可以沉默、旁觀、暫時離開鏡頭，甚至完全不出現在本輪正文裡。",
  "- 多人同時在場時也要有主次：鏡頭可以跟隨 {{user}} 和當前最相關的角色，不需要平均分配篇幅。",
  "- 敘事應按因果、動作承接和情緒流動推進，而不是按角色名單逐個交代。",
  "",
  "## 避免流水賬",
  "- 避免寫成「A 做了什麼，B 做了什麼，C 又做了什麼」的平鋪列表。",
  "- 避免給每個角色都分配無意義動作，比如看了看、點點頭、沉默了一下、站在旁邊。",
  "- 如果一個角色本輪沒有戲劇作用，就不要硬寫他。",
].join("\n");
const GROUP_SCENE = [
  "- 不是多人平均出場，也不是輪流彙報，而是以 {{user}} 為中心、有鏡頭焦點的群像小說片段：先看 {{user}} 的輸入、當前衝突、關係張力和上一輪場景，決定這一輪主要寫誰，通常 1-2 個；鏡頭跟著 {{user}} 和當前最相關的角色。",
  "- 主要角色推動動作、對話和情緒變化；次要角色只在必要時給出短暫反應、背景存在或一句插話。沒有推動場景作用的角色可以沉默、旁觀、暫時離開鏡頭，甚至完全不出現，不要硬寫。",
  "- 按因果、動作承接和情緒流動推進，不要按角色名單逐個安排動作或臺詞，避免寫成「A 做了什麼，B 做了什麼，C 又做了什麼」的平鋪列表。",
  "- 避免給每個角色都分配無意義動作，比如看了看、點點頭、沉默了一下、站在旁邊。",
].join("\n");
/** 圍觀群：跟 preset-factory-compat 的 SPECTATOR_OFFLINE_WORDS 換過的一樣 */
const spectator = (text: string) => text
  .replace("而是以 {{user}} 為中心、有鏡頭焦點", "而是以群成員之間的互動為中心、有鏡頭焦點")
  .replace("- 每輪先根據 {{user}} 的輸入、當前衝突", "- 每輪先根據當前衝突").replace("先看 {{user}} 的輸入、當前衝突", "先看當前衝突")
  .replace("鏡頭可以跟隨 {{user}} 和當前最相關", "鏡頭可以跟隨當前最相關").replace("鏡頭跟著 {{user}} 和當前最相關", "鏡頭跟著當前最相關");

export function tidyOfflineMessages(messages: Message[], names: Names, { group = false, absent = false }: { group?: boolean; absent?: boolean } = {}): void {
  const p = pack(messages, names);
  if (!p.has(OFFLINE_TURN)) return;

  // 人稱、稱呼：每輪那行照她的性別寫好了，格式裡的不再送
  if (p.line((group ? GROUP_OFFLINE_PERSON_RULES : OFFLINE_PERSON_RULES)[0], null)) p.turn(OFFLINE_TURN, "用名字或他／她，不寫成「我」；", "用名字或他／她，不寫成「我」，角色卡或世界書寫成第一人稱的，只當說話口吻參考；");
  p.line(OFFLINE_PERSON_RULES[1], null);

  // 不代寫：併進每輪那行。圍觀群她不在場，由「不在場」那條管
  const told = `- {{user}}的言行只照{{user}}實際寫的，禁止編{{user}}沒說、沒做、沒遇到的事；${KEEP_TO_USER}；`;
  let full = false;
  if (absent) {
    for (const rule of [HAPPENED_RULE, USER_SPEECH_RULE]) p.line(rule, null);
    // 她不在場：沒有「她的新輸入」；不寫她出現、不被察覺，每輪那條講完整了
    p.line("assistant是之前線下模式返回給系統的正文，user是{{user}}的新輸入。", "assistant是之前線下模式返回給系統的正文；{{user}}不在場，這一輪由群成員自己往下演。");
    p.line("- 若當前處於群聊線下模式：以第三人稱旁觀鏡頭描寫群成員之間的線下互動，{{user}}不得出現在場景中，也不得被角色感知。", "- 若當前處於群聊線下模式：以第三人稱旁觀鏡頭描寫群成員之間的線下互動。");
  } else if (p.hasLine(NOT_FOR_USER_RULE)) {
    const body = notForUserBody().replace("禁止編{{user}}的處境或沒發生過的事。", "禁止編{{user}}的處境，或{{user}}沒說、沒做、沒遇到的事。").replace(/。$/, "");
    full = p.turn(OFFLINE_TURN, told, `- **不代寫{{user}}**：${body}；${KEEP_TO_USER}。\n- `);
    if (full) p.line(NOT_FOR_USER_RULE, null);
  } else if (p.hasLine(HAPPENED_RULE) && p.turn(OFFLINE_TURN, told, `- **只寫發生過的**：{{user}}的言行只照{{user}}實際寫的，禁止替{{user}}編台詞、動作、處境，或{{user}}沒說、沒做、沒遇到的事；${KEEP_TO_USER}。\n- `)) {
    p.line(HAPPENED_RULE, null);
  }

  // 篇幅：格式裡只說像一段章節，寫多長、停在哪裡都在每輪那行
  const waits = full || absent || p.has(PROSE_LINES.wait, PROSE_LINES.notForUser);
  const brief = p.has(PROSE_LINES.weight) ? "過場短，整段篇幅不因此變短。" : "過場一兩句帶過，把字數留給重要的地方寫細，整段篇幅不因此變短。";
  const short = [
    p.line(OFFLINE_CONTENT_RULE_NOVEL, `- <content> 中寫本輪線下互動正文，像小說裡的一段章節，長短照最後「這一輪的寫法」。${brief}`),
    p.line(GROUP_OFFLINE_CONTENT_RULE_NOVEL, "- <content> 中寫本輪群成員互動的連續線下敘事，像小說裡的一段章節，長短照最後「這一輪的寫法」。"),
    p.line(OFFLINE_OPTIN_LENGTH, null),
  ].some(Boolean);
  if (short) {
    const stop = waits ? "" : "；寫到需要{{user}}回應的地方就停，禁止為了拉長替{{user}}說話、行動或決定";
    p.turn(OFFLINE_TURN, `${OFFLINE_LENGTH_MARKER}：有東西寫就盡量往下寫，分成幾個段落，不用提早收尾${absent ? "" : "；寫到需要{{user}}回應的地方就停"}。`,
      `${OFFLINE_LENGTH_MARKER}：場面有東西寫就盡量往下寫，寫多長都可以，不用提早收尾；不重複前文、不硬湊字數${stop}。`);
    p.line(OFFLINE_EXAMPLE_CONTENT_NOVEL, OFFLINE_EXAMPLE_CONTENT_NOVEL.replace("照上面的要求", "照最後「這一輪的寫法」"));
    p.line("<content>〈這一輪的正文：A、B 的動作、對白和場景，分成幾個段落，篇幅照上面的要求〉</content>", "<content>〈這一輪的正文：A、B 的動作、對白和場景，分成幾個段落，篇幅照最後「這一輪的寫法」〉</content>");
  }

  // 分段和對白：每輪那行講完整
  const layout = offlineProseRules()[0].replace("- **分段與對白**：", "");
  if (p.hasLine(offlineProseRules()[0]) && [["對白每一千字約 4–7 句，另起一段、用「」。", layout], ["- 分成幾個段落；對白另起一段、用「」。", `- ${layout}`]].map(([from, to]) => p.turn(OFFLINE_TURN, from, to)).some(Boolean)) {
    p.line(offlineProseRules()[0], null);
    if (p.has(PROSE_LINES.breaks)) p.turn(OFFLINE_TURN, "對白另起一段、用「」", "對白用「」");
  }

  if (group) {
    // 「內心」「動作」那一行是 Amber 定稿，跟別處重複也原樣送
    const knows = p.has(PROSE_LINES.knows);
    if (knows) p.line("- 每個角色的語氣、行為和資訊邊界必須符合各自人設。不要讓角色知道自己不應知道的資訊。", "- 每個角色的語氣、行為和資訊邊界必須符合各自人設。");
    const [from, to] = absent ? [spectator(GROUP_SCENE_OLD), spectator(GROUP_SCENE)] : [GROUP_SCENE_OLD, GROUP_SCENE];
    if (p.line(from, to)) p.line("- 不需要每個成員都發言；根據情境自然決定誰參與、誰旁觀、誰沉默。", null);
  } else {
    // 開頭已經說了不是即時通訊聊天
    if (p.has("【線下模式】角色扮演，不是即時通訊聊天。")) p.line("- 線下模式不是 LINE 聊天，不要輸出聊天氣泡格式，不要拆成多條短訊息。", "- 不要輸出聊天氣泡格式，不要拆成多條短訊息。");
    // 想起的事怎麼用，記憶那段講了
    if (p.has("沒關係就不要提。")) p.turn(OFFLINE_TURN, "一段最多帶一件舊事，跟眼前有關才提；", "一段最多帶一件舊事；");
  }
  noThoughtTurn(p, OFFLINE_TURN);
  quickTurn(p, OFFLINE_TURN);
  tidyShared(p, OFFLINE_TURN);
}

// ── 線上打字聊天（私聊、群聊、圍觀群）──

const INVITE = "[邀請見面] 是正式可用的標記";
const talkLine = (start: string) => CHAT_TALK_RULES.split("\n").find(line => line.startsWith(start)) ?? "\u0000";

/**
 * 主動聊、自己的步調、收尾、短句為主、語音條、撥電話、只限語音的意思都不動，只拿掉別處講過的那半句。
 * 「真的沒話才停」「不必每輪都丟問題回去」「禁止為了輪到自己硬接話」照舊各留在原處。
 */
export function tidyChatMessages(messages: Message[], names: Names, { group = false, absent = false }: { group?: boolean; absent?: boolean } = {}): void {
  const p = pack(messages, names);
  // 長短、則數跟著心情、忙不忙和個性走，每輪最後那條講完整
  // 打字的群聊改用 private-talk 那一份，同樣的意思換了句子
  const near = p.has(PRIVATE_LENGTH_LINE);
  const paced = near || (p.has("這一輪的長短、則數、快慢跟著當下的心情") && p.has("短句為主，有長有短，禁止每次長篇。") && p.has("一兩個字、沒說完都行"));
  if (paced) {
    const style = `- **Style**: 不必硬拆成很短的句子，也不必刻意湊長。${KEEP_TALKING}不要每輪都是差不多的則數、每則都是一句完整的話。`;
    for (const rule of [CHAT_STYLE_RULE, CHAT_STYLE_RULE_AI_SELF]) p.line(rule, style);
    // 打字群聊的長短照私聊那句，「不必硬拆、不必湊長」跟它打架，不送
    p.line(GROUP_LENGTH_RULE, near ? null : "- 群聊裡短訊息常見；不必硬拆成很短的句子，也不必刻意湊長。");
    if (p.has("可發多條訊息，每條訊息之間用一個【空行】分隔")) p.line("- **Message Splitting**: Decide how many messages to send based on your role setup, personality, speaking style, and preferred way of expression. Separate each message with one blank line.", null);
  }
  // 照抄、換句話、加問號丟回去，和安慰落在這件事上：【聊天怎麼說話】各有一條
  if (near || p.has(talkLine("- 禁止照抄對方剛說的話"), talkLine("- 禁止空話和安慰範本"))) p.line(CHAT_RESPOND_RULE, CHAT_RESPOND_RULE
    .replace("禁止照抄對方剛說的話、只換句話重講一遍，或把原句加個問號丟回去，第一句就說你自己的反應；帶新內容的反問、調侃可以。安慰也要落在這件事上，情境變了", "第一句就說你自己的反應。情境變了"));
  // 「說法不要連用超過兩輪」和「上一輪用過的說法這一輪禁止再用」打架：留禁止那句
  if (near || p.has(talkLine("- 禁止照抄對方剛說的話"))) p.line(CHAT_NO_REPEAT_RULE, CHAT_NO_REPEAT_RULE.replace("句式、開頭、結尾和語氣詞不要連著幾輪都一樣；同一個意象或說法不要連用超過兩輪。", "句式、開頭、結尾、語氣詞和意象不要連著幾輪都一樣。"));
  if (p.has("[內心] 寫你這一刻真實在想什麼")) p.line("【邏輯】反映角色在回覆前的真實心理活動、潛臺詞或情緒波動。", null);
  // 邀請卡：什麼時候給、一輪一張，出廠契約第一句講了（她改過契約就照舊）
  if (p.has("當你確實希望與使用者線下見面時，才輸出一張邀請卡片；不要機械邀請，不要頻繁邀請，每輪最多一次。")) {
    p.turn(INVITE, "只有當你確實想見面時，才把契約要求的欄位完整輸出，並用", "把契約要求的欄位完整輸出，並用");
    p.turn(INVITE, "不要解釋標籤，每輪最多輸出一張邀請卡片。", "不要解釋標籤。");
  }
  // 朋友圈的照片：什麼時候用參考圖，「發照片」那段講了
  if (p.has("畫面裡有任何角色入鏡就使用參考圖")) p.line(`- 照片裡有任何角色入鏡，必須使用參考圖；只有景物、食物或物件時，才不使用參考圖。\n${PHOTO_SEE_ABOVE}`, "- 照片要不要用參考圖、描述怎麼寫，都照上面「發照片」的寫法。");
  // 說明文字用台灣說法；標籤名（[評論 …]、[/評論]）不動
  for (const line of ['[評論 "帖子原文片段"]評論內容[/評論]', "【要求】只在需要評論已有朋友圈時使用；引號內片段必須足夠獨特，能定位具體帖子；評論短、自然。",
    '["角色名"評論 "帖子原文片段"]評論內容[/評論]', "【要求】角色名必須是當前群聊成員；只能評論{{user}}發的帖子；原文片段必須足夠獨特，能定位具體帖子；評論短、自然。"]) p.line(line, line.split("帖子").join("貼文"));
  if (!group) return;

  // 說過一次就別再報：關心那段講了（圍觀群沒有那段，照留）
  if (near && p.has(SAID_ONCE_RULE)) p.turn(GROUP_TURN_HEAD, "禁止每輪都報在忙或要走、忙起來", "禁止忙起來");
  if (near || p.has("- 每個角色照自己的設定說話，禁止大家都同一種口氣")) p.line(GROUP_PERSONA_RULE, GROUP_PERSONA_RULE.replace("每個角色的語氣和用詞照各自的人設。", ""));
  if (near || p.has(talkLine("- 禁止套霸總"))) p.line(GROUP_REALISTIC_RULE, GROUP_REALISTIC_RULE.replace("不要油膩霸總、", ""));
  if (near || p.has("照真人傳簡訊、講電話那樣：口語")) p.line("- 口語化、可以碎片化；幽默或嚴肅、話多或寡言，照各自的人設和當下話題，不要每個人都在搞笑接梗", "- 幽默或嚴肅、話多或寡言，照各自的人設和當下話題，不要每個人都在搞笑接梗");
  if (p.hasLine(GROUP_WHO_SPEAKS_RULE)) {
    p.line(GROUP_DRIFT_RULE, GROUP_DRIFT_RULE.replace("一句就答得完的問題或邀約除外，答了就好。", ""));
    p.line(GROUP_QUESTION_RULE, absent ? null : GROUP_QUESTION_RULE.replace("不要所有人都回應；誰回、誰接話、誰不出聲，照各自的人設和彼此的關係。", "不要所有人都回應。"));
  }
  if (absent) {
    // 她不在群裡：沒有「回應她」這回事
    p.line(GROUP_EACH_OTHER_RULE, "- 互相之間應該接話、展開話題；真的有話接才接");
    p.line("## 線下模式\n- 若當前處於群聊線下模式：以第三人稱旁觀鏡頭描寫群成員之間的線下互動，{{user}}不得出現在場景中，也不得被角色感知。", null);
  }
}

// ── 攻略本 ──

const STRATEGY = "攻略本」";

/** 跟內建文風重複的留文風那句；攻略本自己的規則（怎麼追、階段、選項、欄位）不動 */
export function tidyStrategyMessages(messages: Message[], names: Names): void {
  const p = pack(messages, names), cut = (from: string, to: string) => p.turn(STRATEGY, from, to);
  if (p.has(PROSE_LINES.breaks)) cut("對白另起一段、用「」。", "對白用「」。");
  if (p.has(PROSE_LINES.adverbs, PROSE_LINES.repeat, PROSE_LINES.detail)) cut("- 輕輕、微微、故意這類詞一輪最多用一次，句型和前幾段錯開，多寫這個場景才有的細節。\n", "");
  if (p.has(PROSE_LINES.notForUser)) cut("的，不替{{user}}說話、決定反應或編沒發生過的事。", "的，不編沒發生過的事。");
  if (p.has(PROSE_LINES.mold)) cut("要符合他的性格，禁止變成另一個人。", "要符合他的性格。");
  if (p.has(PROSE_LINES.knows)) cut("- {{char}}只能照自己看到、聽到的行動，禁止說破", "- 禁止說破");
  if (p.has(PROSE_LINES.slow)) cut("改觀的事才會變，禁止一次道歉就全部改觀。", "改觀的事才會變。");
  if (p.has(PROSE_LINES.forward)) { cut("禁止重講上一段，", ""); cut("收尾，禁止重述上一段。", "收尾。"); }
  if (p.has(PROSE_LINES.once)) cut("做過的、去過的、第一次有過的都算數，禁止再寫成第一次。", "做過的、去過的都算數。");
}

// ── 劇情 ──

export function tidyStoryMessages(messages: Message[], names: Names, { multi = false }: { multi?: boolean } = {}): void {
  const p = pack(messages, names), who = multi ? "在場的角色" : "{{char}}";
  if (!p.has(STORY_TURN)) return;

  // 人稱：格式說「前文都不換」，每輪那行又說前文寫錯的直接改過來；留每輪那行
  if (p.line(STORY_WRITING_RULES[0], null)) p.turn(STORY_TURN, "用名字或他／她，不寫成「我」；", "用名字或他／她，不寫成「我」，整段不換人稱；");

  // 不代寫：併進每輪那行；故事檔案、字數、多人那段各自附的那半句拿掉
  const told = "- {{user}}的言行只照{{user}}實際寫的，不編{{user}}沒說、沒做、沒遇到的事；";
  if (p.hasLine(NOT_FOR_USER_RULE)) {
    const body = notForUserBody().replace("禁止編{{user}}的處境或沒發生過的事。", "禁止編{{user}}的處境，或{{user}}沒說、沒做、沒遇到的事。").replace("只寫{{char}}和場上配角的", multi ? "只寫在場的角色和配角的" : "只寫{{char}}和場上配角的");
    if (p.turn(STORY_TURN, told, `- **不代寫{{user}}**：${body}\n- `)) p.line(NOT_FOR_USER_RULE, null);
  }
  if (p.has("禁止替{{user}}寫台詞、動作、表情、想法或決定")) {
    p.turn(STORY_TURN, "禁止湊字，禁止重複，禁止替{{user}}決定或說話。", "禁止湊字，禁止重複。");
    p.turn(STORY_FILE, "等{{user}}回應。禁止替{{user}}決定、說話或答應。", "等{{user}}回應。");
    p.turn(STORY_CAST, "；不要把多人合併成同一個說話者，也不要代替使用者決定行動。", "；不要把多人合併成同一個說話者。");
  }

  // 故事怎麼走：內建文風有寫的留那邊，這裡只留它沒寫到的
  if (p.has("要停下來等{{user}}之前，先把這一段寫足")) p.turn(STORY_FILE, "先照規定的字數寫足這一段，寫到", "寫到");
  if (p.has(PROSE_LINES.wait) || p.has("場景停在{{user}}可以接話或行動的地方")) p.turn(STORY_FILE, `- 需要{{user}}決定的時刻，寫到${who}說完或停下就收，等{{user}}回應。\n`, "");
  if (p.has(PROSE_LINES.knows)) p.turn(STORY_FILE, `- ${who}只能照自己看到、聽到、被告知的事行動。禁止說破`, "- 禁止說破");
  if (p.has(PROSE_LINES.slow)) p.turn(STORY_FILE, "改觀的事才會變。禁止一次道歉就全部沒事。", "改觀的事才會變。");
  if (p.has(PROSE_LINES.once)) p.turn(STORY_FILE, "- 牽手、告白、親吻這類第一次只有一次。前文、記憶或故事檔案裡有過的，禁止再寫成第一次。", "- 牽手、告白、親吻這類也算第一次；記憶或故事檔案裡有過的，禁止再寫成第一次。");
  if (p.has("禁止把兩人的互動寫成隔著手機、螢幕或訊息")) p.turn(STORY_FILE, "故事裡沒有就不用，見得到面時禁止拿訊息代替見面。", "故事裡沒有就不用。");

  // 分段和對白：引號怎麼用，正文格式那段講了
  if (p.has("你輸出的角色對白一律使用「」")) p.turn(STORY_TURN, "對白另起一段、用「」，穿插", "對白另起一段，穿插");
  if (p.has(PROSE_LINES.breaks)) p.turn(STORY_TURN, "對白另起一段，穿插", "對白穿插");

  // 輸出格式：同一件事寫兩行的併成一行
  p.line(STORY_XML_FIELDS_RULE, "- 回覆必須輸出 <content> 和 <summary> 兩個 XML 欄位；下面另外要求的欄位，照各自寫的位置加；<content> 裡只放故事，構思、分析、對設定的確認都禁止寫出來");
  if (p.has("- 禁止把回覆寫成手機聊天那種一行一條的即時訊息格式")) p.line("- <content> 中寫劇情正文，不要拆成多條手機短訊息", "- <content> 中寫劇情正文");
  if (p.has("- 禁止在開頭加說明文字，例如「以下是劇情回覆」") && p.line("- 僅輸出 XML 本體，不要附加額外說明", "- 僅輸出 XML 本體，不要附加額外說明，例如開頭的「以下是劇情回覆」")) p.line("- 禁止在開頭加說明文字，例如「以下是劇情回覆」", null);
  if (p.has("- 段落分明、標點正確；")) p.line("- <content> 保留正常段落結構", null);
  if (p.has(JOIN)) p.line("- 回覆要承接上一輪劇情，推動場景繼續向前發展", null);
  if (p.has(OFFLINE_WRITING_RULES[3])) p.line(LEGACY_STORY_TONE_RULE, null);
  // 狀態列、小劇場兩樣都開：放哪裡，方案和欄位順序已經寫了（只開一樣時照舊，那行還管「沒要求就不寫」）
  if (p.has("→ <story_status> → <story_theater> → <summary> →")) p.line(STORY_TAIL_PLACEMENT_RULE, null);
  noThoughtTurn(p, STORY_TURN);
  quickTurn(p, STORY_TURN);
  tidyShared(p, STORY_TURN);
}
