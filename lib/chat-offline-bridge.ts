import { clipTail, clipText } from "./clip-text";
import { lengthLimitRule, storyLengthRule } from "./length-limits";
import { dropStoryDraft } from "./story-tail";
import { userPronouns } from "./user-pronouns";
import { swapWholeLines } from "./whole-line";
import { LONG_TURN_LINES, whoseFactRule } from "./writing-habits";
import { ACTION_TEXT, BRISK_TEXT, GROUP_ACTION_TEXT, GROUP_INNER_TEXT, GROUP_KNOWS_TEXT, INNER_TEXT, STYLE_NOTES, withoutThoughts } from "./style-texts";
export { userPronouns };
// lib/chat-offline-bridge.ts — 線上聊天與線下場景互通：
// 1) 線上私聊帶上最近一次線下的正文片段（限長），切回聊天的第一輪加一句提示；
// 2) 內建線下寫作規則的新預設（只換仍與舊版原文逐字相同的行，不升預設版本、不回寫儲存資料）。
// 全部同步，只讀已載入的資料與快取，不連網。

import { loadChatSessions, type ChatMessage } from "./chat-storage";
import { kvGet } from "./kv-db";
import { loadChatOfflineTurns, type ChatOfflineTurn } from "./chat-offline-storage";
import { loadRecentStorySceneForBridge } from "./story-storage";
import { buildOfflineRelationLines, buildRelationshipLine, getMeetMode, hasOwnMeetRule, meetsOffline, specialMeetNote } from "./real-world/relationship";
import { GROUP_OFFLINE_MET_LINE, OFFLINE_MET_LINE, GROUP_OFFLINE_OWN_MEET_LINE, GROUP_OFFLINE_WORLD_SETTING_LINE, OFFLINE_OWN_MEET_LINE, OFFLINE_WORLD_SETTING_LINE } from "./world-setting-priority";

// ── Part 2：線下寫作規則 ──────────────────────────────────────────────
export const LEGACY_OFFLINE_CONTENT_RULE =
  "- <content> 中寫本輪線下互動正文，可以是較長的連續段落，可以包含動作、環境、對話與心理描寫，但必須自然可讀。";
export const LEGACY_OFFLINE_NOT_WECHAT_RULE =
  "- 線下模式不是微信體，不要輸出聊天氣泡格式，不要拆成多條短訊息。";

export const OFFLINE_CONTENT_RULE =
  "- <content> 中寫本輪線下互動正文，一輪約 150–400 字：日常互動寫短一點，重要或情緒濃的場面可以寫長一點，但不超過 500 字，不要為了湊字數鋪陳。可以包含動作、環境、對話與心理描寫，但必須自然可讀。";
export const OFFLINE_WRITING_RULES = [
  "- **人稱**：固定用第三人稱寫{{char}}（用「{{char}}」或他／她稱呼，不寫成「我」），提到{{user}}時用「{{user}}」，整段與前文都不換人稱。",
  "- **不代寫{{user}}**：不替{{user}}寫台詞、動作、表情、想法或決定，只寫{{char}}自己的話、行動和內心，{{user}}的內心與行動只採用{{user}}明寫的；場景停在{{user}}可以接話或行動的地方。",
  "- **少套話**：避免「嘴角勾起一抹弧度」「心跳漏了一拍」「空氣彷彿凝固」「時間彷彿靜止」「眼底閃過一絲」「指尖微微顫抖」這類濫用的描寫，用具體的小動作和當下環境的細節代替。",
  "- **口吻**：說話方式、用詞和情緒反應照{{char}}的人設與你們目前的關係，不要變成通用的文藝腔。",
];

// ── 小說筆法（本體以外的角色）：篇幅長、光影場景動作交織。本體照原本的規則，不套用。 ──
export const OFFLINE_NOVEL_MARKER = "**小說筆法**";
/** 篇幅：1000 字是起點不是上限。提示詞裡有這幾個字，才表示篇幅照出廠的（使用者改過就沒有） */
export const OFFLINE_LENGTH_MARKER = "1000 字左右是起點，不是上限";
export const OFFLINE_LENGTH_TEXT = `${OFFLINE_LENGTH_MARKER}：場面有東西寫就盡量往下寫，寫多長都可以，不用提早收尾；寫到需要{{user}}回應的地方就停，禁止為了拉長替{{user}}說話、行動或決定。`;
/** 對白數量：線下跟著篇幅走；一段固定約 1000 字的（寫一場夢）用每輪幾句 */
const DIALOGUE_BY_LENGTH = "每一千字約 4–7 句";
const DIALOGUE_PER_TURN = "每輪約 4–7 句";
export const OFFLINE_CONTENT_RULE_NOVEL =
  `- <content> 中寫本輪線下互動正文，像小說裡的一段章節，分成幾個段落。${OFFLINE_LENGTH_TEXT}過場一兩句帶過，把字數留給重要的地方寫細，整段篇幅不因此變短；不重複前文、不硬湊字數。`;
/** 上一版的小說筆法：會把動作一筆一筆交代成流水帳。按過「加進去」的人存著這一行，組裝時換新 */
export const PREVIOUS_OFFLINE_NOVEL_RULE =
  `- ${OFFLINE_NOVEL_MARKER}：光影、聲音、溫度、場景裡的物件，和{{char}}的動作、神情、對白交織著寫。先寫清楚他做了什麼、往哪裡移動、現場因此有什麼改變，再挑一兩個最打動人的瞬間放慢，給光線、力道、溫度或聲音一個特寫。`;
export const OFFLINE_NOVEL_RULES = [
  `- ${OFFLINE_NOVEL_MARKER}：光影、聲音、溫度、場景裡的物件，和{{char}}的動作、神情、對白交織著寫。挑一兩個最打動人的瞬間放慢，給光線、力道、溫度或聲音一個特寫；其他動作讓人看得懂就好，換了位置要看得出來，禁止一步一步交代。`,
  "- **節奏**：動作用短句推，情緒落下時句子放長、停一拍；對白另起一段，不必每句都配動作或環境，不要整段只有對白或只有描寫。前文放下的杯子、沒關的窗、淋濕的外套會留在原處，直到有人動它。",
];
/** 上一版：每句對白前後都要隔開，會變成句句掛一個動作。按過「加進去」的人存著這一行 */
export const PREVIOUS_OFFLINE_RHYTHM_RULE = OFFLINE_NOVEL_RULES[1].replace("不必每句都配動作或環境，", "前後用動作或環境隔開，");
/** 線下寫法。存在會話的 offlineStyle；沒存過就是真的沒選過（只有按那顆按鈕、改設定才會寫），用「預設」 */
export type OfflineStyle = "plain" | "inner" | "action" | "brisk";
export const OFFLINE_STYLES: readonly OfflineStyle[] = ["plain", "inner", "action", "brisk"];
export const DEFAULT_OFFLINE_STYLE: OfflineStyle = "plain";
export const OFFLINE_STYLE_LABELS: Record<OfflineStyle, string> = { plain: "預設", inner: "內心", action: "動作", brisk: "輕快" };
export const OFFLINE_STYLE_NOTES: Record<OfflineStyle, string> = STYLE_NOTES;
export function normalizeOfflineStyle(value: unknown): OfflineStyle {
  return (OFFLINE_STYLES as readonly unknown[]).includes(value) ? value as OfflineStyle : DEFAULT_OFFLINE_STYLE;
}
/** 預設不加這一行，只有「小說筆法」；輕快不帶「小說筆法」 */
export const OFFLINE_STYLE_RULES: Record<OfflineStyle, string> = {
  plain: "",
  inner: `- **內心**：${INNER_TEXT}`,
  action: `- **動作**：${ACTION_TEXT}`,
  brisk: `- **輕快對白**：${BRISK_TEXT}`,
};
const novelRule = (style: OfflineStyle, rule: string): string[] => (normalizeOfflineStyle(style) === "brisk" ? [] : [rule]);
/** 這一包帶了我們的線下寫法：小說筆法，或選了輕快（它不帶小說筆法） */
export const hasOfflineWriting = (text: string): boolean => text.includes(OFFLINE_NOVEL_MARKER) || text.includes(BRISK_TEXT);

// ── 群聊線下：同一套小說筆法，主詞換成場上的角色們；寫法存在群聊會話上 ──
export const LEGACY_GROUP_OFFLINE_CONTENT_RULE =
  "- <content> 中寫本輪群成員互動正文，可以包含多個角色的動作、對話、環境和氛圍，但必須是連續線下敘事文本。";
export const GROUP_OFFLINE_CONTENT_RULE_NOVEL =
  `- <content> 中寫本輪群成員互動的連續線下敘事，像小說裡的一段章節，分成幾個段落。${OFFLINE_LENGTH_TEXT}不重複前文、不硬湊字數。`;
export const PREVIOUS_GROUP_OFFLINE_NOVEL_RULE =
  `- ${OFFLINE_NOVEL_MARKER}：光影、聲音、溫度、場景裡的物件，和角色們的動作、神情、對白交織著寫。先寫清楚誰做了什麼、往哪裡移動、現場因此有什麼改變，再挑一兩個最打動人的瞬間放慢，給光線、力道、溫度或聲音一個特寫。`;
export const GROUP_OFFLINE_NOVEL_RULE =
  `- ${OFFLINE_NOVEL_MARKER}：光影、聲音、溫度、場景裡的物件，和角色們的動作、神情、對白交織著寫。挑一兩個最打動人的瞬間放慢，給光線、力道、溫度或聲音一個特寫；其他動作讓人看得懂誰做了什麼就好，換了位置要看得出來，禁止一步一步交代。`;
export const GROUP_OFFLINE_STYLE_RULES: Record<OfflineStyle, string> = {
  plain: `- ${GROUP_KNOWS_TEXT}。`,
  inner: `- **內心**：${GROUP_INNER_TEXT}${GROUP_KNOWS_TEXT}。`,
  action: `- **動作**：${GROUP_ACTION_TEXT}${GROUP_KNOWS_TEXT}。`,
  brisk: `- **輕快對白**：${BRISK_TEXT}${GROUP_KNOWS_TEXT}。`,
};

// ── 小說體的共同寫法：人稱、稱呼、分段與對白、配角、換詞、只寫發生過的 ──
// 跟「內心／動作」那一行一起換（出廠格式與「加進去」的佔位都走這裡），改過的格式不碰。
/** 人稱與稱呼：出廠的「人稱」那一行換成這兩行（本體照原本） */
export const OFFLINE_PERSON_RULES = [
  "- **人稱**：整段用第三人稱敘事，{{char}}用名字或他／她，不寫成「我」；角色卡或世界書寫成第一人稱的，只當說話口吻參考。",
  "- **稱呼**：敘述裡{{user}}用名字，或照{{user}}的性別用她／他，不用「你」「妳」；對白裡當面叫{{user}}時，女性一律寫「妳」、其他寫「你」，前後不混用。",
];
export const GROUP_OFFLINE_PERSON_RULES = [
  "- **人稱**：整段用第三人稱敘事，每個角色用名字或他／她，不寫成「我」；角色卡或世界書寫成第一人稱的，只當說話口吻參考。",
  OFFLINE_PERSON_RULES[1],
];
/** {{user}}寫的內容：引號內才是說出口的話，引號外是她寫的動作、神情、場景（線下、群聊線下、劇情、寫一場夢共用） */
export const USER_SPEECH_RULE = "- **分清{{user}}說的和寫的**：{{user}}寫的內容裡，「」或引號內的才是{{user}}說出口的話；引號外是{{user}}寫的劇情，可能是動作、神情或場景描寫，整段沒有引號就全當描寫。角色只回應說出口的話；對動作和場景可以用看到、聽到、感覺到的自然反應，但不當成{{user}}說過的話來引用或回答，也不知道{{user}}沒說出口的心裡想法。{{user}}寫的動作照原樣，不改寫、不替{{user}}補台詞。";

export const HAPPENED_RULE = "- **只寫發生過的**：{{user}}的言行只照{{user}}實際寫的，不替{{user}}編台詞、動作、處境或沒發生過的事。";
/** 出廠的「不代寫」和「只寫發生過的」併成一條；以前那條寫「只寫{{char}}自己的」，跟配角可以說話、行動打架 */
export const NOT_FOR_USER_RULE = "- **不代寫{{user}}**：只寫發生過的，{{user}}的言行和內心只採用{{user}}明寫的；禁止替{{user}}寫台詞、動作、表情、想法或決定，禁止編{{user}}的處境或沒發生過的事。只寫{{char}}和場上配角的話、行動和內心；場景停在{{user}}可以接話或行動的地方。";
/** 「不代寫」那行仍是出廠原文才併；她改過就兩條照舊 */
export function foldUserRules(content: string): string {
  const next = swapWholeLines(content, OFFLINE_WRITING_RULES[1], NOT_FOR_USER_RULE);
  return next === content ? content : swapWholeLines(next, HAPPENED_RULE, null);
}
/** 線下、劇情每輪提醒共用；內建文風有寫，有送時不再送這條（house-prose 的 mergeTurnProse） */
export const TURN_SMALL_WORDS_RULE = "- 輕輕、微微、故意這類詞一輪最多一次，句型和前幾輪錯開，多寫此刻場景裡的細節。";

/** 分段、對白、配角、換詞、只寫發生過的；配角的心思：動作不寫、輕快點到為止、其他照常寫 */
export function offlineProseRules(style: OfflineStyle = DEFAULT_OFFLINE_STYLE, dialogue = DIALOGUE_BY_LENGTH): string[] {
  const picked = normalizeOfflineStyle(style);
  const minds = picked === "action" ? "，同樣只寫看得見的" : picked === "brisk" ? "，心思點到為止" : "，也可以寫出他們的心思（換到誰就另起一段、看得出是誰的感受；{{char}}禁止知道別人沒說出口的心思）";
  return [
    `- **分段與對白**：段落分明、標點正確；對白另起一段、用「」，${dialogue}，穿插在動作和場景之間。`,
    `- **配角**：場上{{user}}以外的配角可以說話、行動${minds}。`,
    "- **換著寫**：輕輕、微微、故意這類形容詞一輪最多用一次，句型和前幾輪錯開，多寫這個場景才有的細節。",
    HAPPENED_RULE,
    USER_SPEECH_RULE,
  ];
}
/** 「內心／動作」那一行連同共同寫法（不含人稱）：出廠格式用，人稱另由出廠那一行換 */
function offlineStyleBlock(style: OfflineStyle): string[] {
  return [OFFLINE_STYLE_RULES[normalizeOfflineStyle(style)], ...offlineProseRules(style)].filter(Boolean);
}
/** {{offlineStyleRule}} 佔位展開的內容：寫法＋人稱＋共同寫法（按過「加進去」的人自動拿到新版） */
export function offlineStyleTokenText(style: OfflineStyle = DEFAULT_OFFLINE_STYLE, group = false, dialogue = DIALOGUE_BY_LENGTH): string {
  const styleLine = (group ? GROUP_OFFLINE_STYLE_RULES : OFFLINE_STYLE_RULES)[normalizeOfflineStyle(style)];
  return [styleLine, ...(group ? GROUP_OFFLINE_PERSON_RULES : OFFLINE_PERSON_RULES), ...offlineProseRules(style, dialogue)].filter(Boolean).join("\n");
}
/** 寫一場夢用的共同寫法（選的寫法放在每輪最後，不在這裡）：一輪固定約 1000 字，對白照每輪算 */
export const dreamCommonRules = (noThoughts: boolean): string[] => [...OFFLINE_PERSON_RULES, ...offlineProseRules(noThoughts ? "action" : "plain", DIALOGUE_PER_TURN)];

/** 以儲存的會話為準（設定頁或線下輸入列切換後，手上的 session 物件可能還是舊的）；讀不到就用手上的。 */
export function resolveSessionOfflineStyle(session: { id: string; offlineStyle?: string }): OfflineStyle {
  let stored: string | undefined;
  try { stored = loadChatSessions().find(item => item.id === session.id)?.offlineStyle; } catch { stored = undefined; }
  return normalizeOfflineStyle(stored ?? session.offlineStyle);
}

/** 組裝群聊線下格式條目時呼叫：字數行仍是出廠原文才換成小說筆法；改過就整段不動。 */
export function adaptGroupOfflineFormatRules(identifier: string, content: string, style: OfflineStyle = DEFAULT_OFFLINE_STYLE, memberIds: readonly string[] = []): string {
  if (identifier !== "group_chat_offline_format" || !content) return content;
  return withGroupWorldSetting(adaptGroupOfflineWriting(content, style), memberIds.length > 0 && memberIds.every(id => meetsOffline(id)) ? GROUP_OFFLINE_MET_LINE : memberIds.some(hasOwnMeetRule) ? GROUP_OFFLINE_OWN_MEET_LINE : GROUP_OFFLINE_WORLD_SETTING_LINE);
}

function adaptGroupOfflineWriting(raw: string, style: OfflineStyle): string {
  const content = upgradeOptin(raw);
  // 改過格式、按了「加進去」的：寫法佔位換成目前選的寫法
  if (content.includes(OFFLINE_STYLE_TOKEN)) return withoutNovelRule(content, style, GROUP_OFFLINE_NOVEL_RULE).split(OFFLINE_STYLE_TOKEN).join(offlineStyleTokenText(style, true));
  if (!content.includes(LEGACY_GROUP_OFFLINE_CONTENT_RULE) || content.includes(OFFLINE_NOVEL_MARKER)) return content;
  return content.replace(LEGACY_GROUP_OFFLINE_CONTENT_RULE, () => [
    GROUP_OFFLINE_CONTENT_RULE_NOVEL,
    ...novelRule(style, GROUP_OFFLINE_NOVEL_RULE),
    offlineStyleTokenText(style, true),
    OFFLINE_NOVEL_RULES[1],
  ].join("\n"));
}

/** 按過「加進去」的人存著小說筆法那一行：選輕快時不送（她改過的對不上，照送） */
const withoutNovelRule = (content: string, style: OfflineStyle, rule: string): string => (normalizeOfflineStyle(style) === "brisk" ? swapWholeLines(content, rule, null) : content);

/** 設定優先那一行：組裝時接在結尾標籤前（不改存檔；使用者自己的文字原樣保留）。 */
function withGroupWorldSetting(content: string, line: string): string {
  if (content.includes(line)) return content;
  const close = "</group_chat_offline_format>";
  const at = content.lastIndexOf(close);
  return at >= 0 ? `${content.slice(0, at)}${line}\n${content.slice(at)}` : `${content}\n${line}`;
}

// ── 改過線下格式的人：按「加進去」才接上小說筆法（只限線下格式，線上聊天格式永遠不加） ──
/** 寫法佔位：組裝時換成目前的「內心／動作」那一行（只在兩個線下格式條目裡換） */
export const OFFLINE_STYLE_TOKEN = "{{offlineStyleRule}}";
export const OFFLINE_OPTIN_HEADING = "## 小說筆法（按「加進去」加的，不要可以整段刪掉）";
export const OFFLINE_OPTIN_LENGTH = `- **篇幅**：<content> 分成幾個段落。${OFFLINE_LENGTH_TEXT}不重複前文、不硬湊字數。`;
/** 以前按「加進去」存下的那一行：組裝時換成現在的，存檔不改；自己改過的對不上就不動 */
export const PREVIOUS_OFFLINE_OPTIN_LENGTH = "- **篇幅**：<content> 每輪以 1000 字左右為準，分成幾個段落，很重要的場面可以稍微超過一些；不重複前文、不硬湊字數。";
function upgradeOptin(content: string): string {
  const next = content.includes(PREVIOUS_OFFLINE_OPTIN_LENGTH) ? content.split(PREVIOUS_OFFLINE_OPTIN_LENGTH).join(OFFLINE_OPTIN_LENGTH) : content;
  return ([[PREVIOUS_OFFLINE_NOVEL_RULE, OFFLINE_NOVEL_RULES[0]], [PREVIOUS_GROUP_OFFLINE_NOVEL_RULE, GROUP_OFFLINE_NOVEL_RULE], [PREVIOUS_OFFLINE_RHYTHM_RULE, OFFLINE_NOVEL_RULES[1]]] as const)
    .reduce((text, [old, fresh]) => swapWholeLines(text, old, fresh), next);
}
const OFFLINE_OPTIN_TARGETS = { chat_offline_format: "</chat_offline_format>", group_chat_offline_format: "</group_chat_offline_format>" } as const;
export type OfflineOptinIdentifier = keyof typeof OFFLINE_OPTIN_TARGETS;

export function offlineOptinBlock(identifier: OfflineOptinIdentifier): string {
  return identifier === "group_chat_offline_format"
    ? [OFFLINE_OPTIN_HEADING, OFFLINE_OPTIN_LENGTH, GROUP_OFFLINE_NOVEL_RULE, OFFLINE_STYLE_TOKEN, OFFLINE_NOVEL_RULES[1]].join("\n")
    : [OFFLINE_OPTIN_HEADING, OFFLINE_OPTIN_LENGTH, OFFLINE_NOVEL_RULES[0], OFFLINE_STYLE_TOKEN, OFFLINE_NOVEL_RULES[1], OFFLINE_CONCRETE_RULE].join("\n");
}

/** 「加進去」加過的那段，現在的和以前存下的都認得；沒有或被改過就是 undefined */
export function findOfflineOptin(identifier: string, content: string): string | undefined {
  if (!(identifier in OFFLINE_OPTIN_TARGETS) || !content) return undefined;
  const block = offlineOptinBlock(identifier as OfflineOptinIdentifier);
  const older = block.replace(OFFLINE_NOVEL_RULES[0], () => PREVIOUS_OFFLINE_NOVEL_RULE).replace(GROUP_OFFLINE_NOVEL_RULE, () => PREVIOUS_GROUP_OFFLINE_NOVEL_RULE);
  return [block, older].flatMap(item => [item, item.replace(OFFLINE_NOVEL_RULES[1], () => PREVIOUS_OFFLINE_RHYTHM_RULE)]).flatMap(item => [item, item.replace(OFFLINE_OPTIN_LENGTH, () => PREVIOUS_OFFLINE_OPTIN_LENGTH)]).find(item => content.includes(item));
}

/** 這段線下格式需要按「加進去」嗎：只有兩個線下條目、自動換新換不到（改過）且還沒加過時才要 */
export function needsOfflineOptin(identifier: string, content: string): boolean {
  if (!(identifier in OFFLINE_OPTIN_TARGETS) || !content?.trim()) return false;
  if (content.includes(OFFLINE_NOVEL_MARKER) || content.includes(OFFLINE_STYLE_TOKEN)) return false;
  const adapted = identifier === "group_chat_offline_format"
    ? adaptGroupOfflineFormatRules(identifier, content)
    : adaptOfflineFormatRules(identifier, content, undefined, false);
  return !adapted.includes(OFFLINE_NOVEL_MARKER);
}

/** 把小說筆法整段接在使用者原本的線下格式後面（有結尾標籤就放在它前面）；原本的字一個都不改，重複按不會重複加。 */
export function appendOfflineOptin(identifier: string, content: string): string {
  if (!needsOfflineOptin(identifier, content)) return content;
  const id = identifier as OfflineOptinIdentifier;
  const block = offlineOptinBlock(id);
  const close = OFFLINE_OPTIN_TARGETS[id];
  const idx = content.lastIndexOf(close);
  if (idx < 0) return `${content}${content.endsWith("\n") ? "" : "\n"}${block}`;
  const head = content.slice(0, idx);
  return `${head}${head.endsWith("\n") || !head ? "" : "\n"}${block}\n${content.slice(idx)}`;
}

/** 復原：拿掉按「加進去」加的那段（使用者改過那段就找不到，原樣回傳） */
export function removeOfflineOptin(identifier: string, content: string): string {
  const block = findOfflineOptin(identifier, content);
  if (!block) return content;
  if (content.includes(`${block}\n`)) return content.replace(`${block}\n`, () => "");
  if (content.endsWith(`\n${block}`)) return content.slice(0, -(block.length + 1));
  return content.replace(block, () => "");
}

/** 小說筆法版取代「少套話」：用正面寫法，不列禁用句 */
export const OFFLINE_CONCRETE_RULE =
  "- **寫具體的**：用這個場景才有的細節帶情緒——手上正在做的事、碰到的東西、此刻的光和聲音——不用放到哪個場景都通用的形容和比喻。";

/** 輸出示例：舊版一句話示例（本體保留），小說筆法版改成分段示意 */
export const LEGACY_OFFLINE_EXAMPLE_CONTENT =
  "<content>{{char}}把手機扣在桌面上，抬眼看向{{user}}。窗外的雨聲把房間襯得很安靜，他停頓了片刻，終於把剛才沒有說出口的話慢慢講清楚。</content>";
export const OFFLINE_EXAMPLE_CONTENT_NOVEL = [
  "<content>{{char}}把手機扣在桌面上，螢幕的光跟著暗下去，房裡只剩檯燈那一圈暖黃。",
  "",
  "窗外的雨打在遮雨棚上，一陣密一陣疏。他的指腹沿著杯緣繞了一圈，茶早就涼了。",
  "",
  "「剛才那件事，」他抬眼看向{{user}}，「我想好好講清楚。」",
  "",
  "（示例只示意寫法，篇幅照上面的要求）</content>",
].join("\n");
export const LEGACY_OFFLINE_EXAMPLE_SUMMARY =
  "<{{offlineSummaryTag}}>{{char}}和{{user}}線上下談起剛才的沉默，氣氛緩和了一些。</{{offlineSummaryTag}}>";
/** 上一版出廠文字：替兩人下了「氣氛緩和」的結論 */
export const PREVIOUS_OFFLINE_EXAMPLE_SUMMARY =
  "<{{offlineSummaryTag}}>{{char}}和{{user}}見面時談起剛才的沉默，氣氛緩和了一些。</{{offlineSummaryTag}}>";
/** 只記發生過的事，不替兩人判斷心情或和好了沒 */
export const OFFLINE_EXAMPLE_SUMMARY =
  "<{{offlineSummaryTag}}>{{char}}和{{user}}見面時，{{char}}說想把剛才那件事講清楚，還在等{{user}}回答。</{{offlineSummaryTag}}>";

/** 線下每輪隨機給一個描寫切入點（本體不給），讓相鄰幾輪自然寫得不一樣。{char}/{user} 由呼叫端換成名字。 */
export const OFFLINE_FOCUS_HINTS = [
  "從光線下手：燈的顏色、窗外的天色或影子落的位置，讓它跟著這一段的情緒變。",
  "讓一個聲音進來：雨聲、遠處的車、水壺或時鐘，影響{char}說話的快慢和停頓。",
  "寫一點溫度或觸感：手的冷熱、杯子的燙、衣服的濕或吹進來的風，牽動{char}的下一個動作。",
  "讓場景裡一件具體的東西參與進來：被拿起、遞出、放下，或擋在兩人之間。",
  "從{char}對{user}剛才某個字、某個動作的反應寫起，讓那個反應成為這一段的起點。",
  "給{char}一個沒說出口的小動作，讓情緒從動作裡透出來。",
  "寫兩人之間的距離：站位、視線的高低、誰先靠近或退開。",
  "讓時間在場景裡走：天色變了、湯涼了、雨小了，給這一段一點流動感。",
];

/** 兩人站在一起、或要接使用者動作才寫得出來的切入點：不能見面、使用者不在場時不抽 */
const TOGETHER_HINT = /兩人之間|\{user\}/;

// 切入點照這段線下已經寫了幾段輪流，相鄰兩段不會一樣；同一段重寫時再避開剛用過的那個。不另外存東西
type OfflineFocusTurn = { at: number; last?: string };
const lastFocus = new Map<string, string>();
export function offlineFocusTurn(sessionId: string): OfflineFocusTurn {
  const start = Array.from(sessionId).reduce((sum, ch) => sum + (ch.codePointAt(0) ?? 0), 0);
  return { at: start + loadChatOfflineTurns(sessionId).length, last: lastFocus.get(sessionId) };
}
const FOCUS_LEAD = "- 切入點（換個角度寫，不用硬套）：";
/** 真的要送出時才記（預覽不記）：下一輪就不會再抽到同一個 */
export function noteOfflineFocus(sessionId: string, messages: ReadonlyArray<{ content: unknown }>, charName: string, userName: string): void {
  const line = messages.flatMap(m => (typeof m.content === "string" && m.content.includes(FOCUS_LEAD) ? m.content.split("\n") : [])).filter(x => x.startsWith(FOCUS_LEAD)).pop();
  const used = line && OFFLINE_FOCUS_HINTS.find(hint => line === FOCUS_LEAD + fillFocus(hint, charName, userName));
  if (used) lastFocus.set(sessionId, used);
}
const fillFocus = (hint: string, charName: string, userName: string) => hint.replace(/\{char\}/g, charName).replace(/\{user\}/g, userName);

function offlineFocusHintText(charName: string, userName: string, rand: () => number, apart = false, turn?: OfflineFocusTurn): string {
  const hints = apart ? OFFLINE_FOCUS_HINTS.filter(hint => !TOGETHER_HINT.test(hint)) : OFFLINE_FOCUS_HINTS;
  let idx = turn ? turn.at % hints.length : Math.min(hints.length - 1, Math.floor(rand() * hints.length));
  if (turn && hints[idx] === turn.last) idx = (idx + 1) % hints.length;
  return fillFocus(hints[Math.max(0, idx)], charName, userName);
}

export function pickOfflineFocusHint(charName: string, userName: string, rand: () => number = Math.random): string {
  return `這一輪的描寫切入點（換個角度寫，不用硬套）：${offlineFocusHintText(charName, userName, rand)}`;
}

/**
 * 線下每輪貼在最新訊息旁的寫法提醒（模型最看得到的位置，蓋過角色卡、世界書或前幾輪的第一人稱與短篇幅）。
 * 人稱、稱呼、只寫發生過的永遠帶；小說筆法在時（出廠格式或按過「加進去」）再帶篇幅、對白、換詞與切入點。
 * 稱呼照使用者人設的性別：女性 她／妳，男性 他／你，沒寫只用名字。
 */
export type OfflineTurnReminderInput = {
  charName: string;
  userName: string;
  userGender?: string | null;
  /** 小說筆法規則在（出廠或按過「加進去」） */
  novel: boolean;
  /** 篇幅照出廠的（預設）；使用者自己改過篇幅時是 false，這裡就不寫字數 */
  factoryLength?: boolean;
  /** 選了哪種寫法；沒給就是預設 */
  style?: OfflineStyle;
  /** 群聊線下：主詞是場上的角色們 */
  group?: boolean;
  /** 圍觀群：使用者不在場，也不會被感知 */
  userAbsent?: boolean;
  /** 不能見面：不給「兩人之間的距離」這類站在一起的切入點（特殊方式見得到，照給） */
  noMeeting?: boolean;
  /** 線下就是見到面的角色：私聊是他自己，群聊是哪幾位的名字；沒有就不帶 */
  met?: string;
  rand?: () => number;
  /** 輪到哪一個切入點（offlineFocusTurn）；沒給就隨機 */
  focus?: OfflineFocusTurn;
};

/** 開頭直接寫角色的反應：線下和劇情每輪的提醒共用 */
const noReplay = (userName: string): string => `開頭從角色的新反應、動作或直接回話切進去，禁止重播${userName}剛做的動作、剛說的話，內心戲也禁止再翻譯一遍`;

export function buildOfflineTurnReminder(input: OfflineTurnReminderInput): string {
  const { charName, userName, novel, group } = input;
  const { third, second } = userPronouns(input.userGender);
  const who = group ? "每個角色" : charName;
  const absent = input.userAbsent === true;
  const style = normalizeOfflineStyle(input.style);
  const lines = [
    "### 這一輪的寫法（線下）",
    absent
      ? `- 第三人稱敘事：${who}用名字或他／她，不寫成「我」；對白照成員平常怎麼稱呼彼此。`
      : `- 第三人稱敘事：${who}用名字或他／她，不寫成「我」；${userName}用名字${third ? `或「${third}」` : ""}，敘述裡不用「你」「妳」；對白裡當面叫${userName}時一律寫「${second}」。`,
  ];
  if (input.met && !absent) lines.push(`- 現在是線下，就是${group ? `${input.met}和${userName}` : ""}設定的見面方式裡見到面的時候：照那個方式開場、帶場景；平常靠手機，說的是線上聊天。${userName}自己寫了場景，或前一段還沒結束，就照那個接著寫。`);
  /** 設定裡填的字數；她這一輪講的（下一行）還是最優先 */
  const ownLength = lengthLimitRule("offline", "這一輪 <content> 裡的正文");
  // 她這一輪講了長短就照她的；沒講的時候跟以前一樣
  if (!absent) lines.push(`- 長短先看${userName}這一輪有沒有交代：寫明要多長、幾句或幾個字，就照那個寫，其他地方的篇幅和對白句數這一輪都不算，禁止補長；沒有交代，才照規定的篇幅。`);
  if (ownLength) lines.push(absent ? ownLength : ownLength.replace("- 篇幅：", "- 規定的篇幅（上一行沒有交代時才照這條）："));
  if (novel) {
    lines.push(
      ownLength
        ? "- 分成幾個段落；對白另起一段、用「」。"
        : input.factoryLength === false
        ? "- 篇幅照上面的規定，分成幾個段落；對白另起一段、用「」。"
        : `- 篇幅照世界書寫明的；世界書沒寫，${OFFLINE_LENGTH_MARKER}：有東西寫就盡量往下寫，分成幾個段落，不用提早收尾${absent ? "" : `；寫到需要${userName}回應的地方就停`}。對白${DIALOGUE_BY_LENGTH}，另起一段、用「」。`,
      TURN_SMALL_WORDS_RULE,
    );
  }
  lines.push(absent
    ? `- ${userName}不在場：禁止寫${userName}出現、說話或被誰察覺；鏡頭跟著在場的成員，寫他們彼此之間的事。`
    : `- ${userName}的言行只照${userName}實際寫的，禁止編${userName}沒說、沒做、沒遇到的事；打電話、傳訊息過去，寫到等${userName}接或回就停；${noReplay(userName)}。`);
  if (!absent) lines.push(`- ${userName}撒嬌、只是喊人，先好好回應，禁止當成心虛、有求於人或挑釁。一段最多帶一件舊事，跟眼前有關才提；${userName}正在問以前的事時不限。`);
  // 最常犯的毛病和前文糾偏：不管有沒有開內建文風、有沒有改過都帶
  lines.push(...LONG_TURN_LINES, `- ${whoseFactRule(group ? "一個角色" : charName, group ? `別的角色或${userName}` : userName)}`);
  // 切入點是放慢寫光線、聲音、觸感：輕快不做特寫，不給
  if (novel && style !== "brisk") lines.push(`${FOCUS_LEAD}${offlineFocusHintText(group ? "角色們" : charName, userName, input.rand ?? Math.random, absent || input.noMeeting === true, input.focus)}`);
  return lines.join("\n");
}

/** 組裝私聊線下格式條目時呼叫：舊版內建原文就地換新，改過的行對不上就原樣保留。
 *  aiSelf（本體）照原本的規則；其他角色把內建原文換成小說筆法。 */
export function adaptOfflineFormatRules(identifier: string, content: string, characterId?: string, aiSelf = false, style: OfflineStyle = DEFAULT_OFFLINE_STYLE): string {
  if (identifier !== "chat_offline_format" || !content) return content;
  let next = content;
  const optin = next.includes(OFFLINE_STYLE_TOKEN);
  // 改過格式、按了「加進去」的：本體拿掉整段（照原本規則），其他角色把寫法佔位換成目前選的寫法
  if (optin) {
    if (aiSelf) next = removeOfflineOptin("chat_offline_format", next).split(`${OFFLINE_STYLE_TOKEN}\n`).join("").split(OFFLINE_STYLE_TOKEN).join("");
    else next = withoutNovelRule(upgradeOptin(next), style, OFFLINE_NOVEL_RULES[0]).split(OFFLINE_STYLE_TOKEN).join(offlineStyleTokenText(style));
  }
  if (next.includes(LEGACY_OFFLINE_CONTENT_RULE)) {
    next = next.replace(LEGACY_OFFLINE_CONTENT_RULE, () => OFFLINE_CONTENT_RULE);
  }
  // 出廠內容已經帶寫作規則時不再補一次（以前會重複兩份）
  if (next.includes(LEGACY_OFFLINE_NOT_WECHAT_RULE) && !next.includes("**不代寫{{user}}**")) {
    next = next.replace(LEGACY_OFFLINE_NOT_WECHAT_RULE, () => [LEGACY_OFFLINE_NOT_WECHAT_RULE, ...OFFLINE_WRITING_RULES].join("\n"));
  }
  if (next.includes(LEGACY_OFFLINE_EXAMPLE_SUMMARY)) {
    next = next.replace(LEGACY_OFFLINE_EXAMPLE_SUMMARY, () => OFFLINE_EXAMPLE_SUMMARY);
  }
  if (next.includes(PREVIOUS_OFFLINE_EXAMPLE_SUMMARY)) {
    next = next.replace(PREVIOUS_OFFLINE_EXAMPLE_SUMMARY, () => OFFLINE_EXAMPLE_SUMMARY);
  }
  // 小說筆法：只換仍是出廠原文的行；字數行被改過就整段不動，保留使用者自己的篇幅與寫法
  if (!aiSelf && !optin && next.includes(OFFLINE_CONTENT_RULE) && !next.includes(OFFLINE_NOVEL_MARKER)) {
    const novelRules = [...novelRule(style, OFFLINE_NOVEL_RULES[0]), ...offlineStyleBlock(style), ...OFFLINE_NOVEL_RULES.slice(1)];
    // 出廠的「人稱」那一行換成人稱＋稱呼；改過就不動
    if (next.includes(OFFLINE_WRITING_RULES[0])) next = next.replace(OFFLINE_WRITING_RULES[0], () => OFFLINE_PERSON_RULES.join("\n"));
    // 寫法規則放在「線下模式規則」裡、取代「少套話」；那行被刪改過就接在字數行後面
    if (next.includes(OFFLINE_WRITING_RULES[2])) {
      next = next.replace(OFFLINE_CONTENT_RULE, () => OFFLINE_CONTENT_RULE_NOVEL);
      next = next.replace(OFFLINE_WRITING_RULES[2], () => [...novelRules, OFFLINE_CONCRETE_RULE].join("\n"));
    } else {
      next = next.replace(OFFLINE_CONTENT_RULE, () => [OFFLINE_CONTENT_RULE_NOVEL, ...novelRules].join("\n"));
    }
    if (next.includes(LEGACY_OFFLINE_EXAMPLE_CONTENT)) next = next.replace(LEGACY_OFFLINE_EXAMPLE_CONTENT, () => OFFLINE_EXAMPLE_CONTENT_NOVEL);
  }
  if (!aiSelf) next = foldUserRules(next);
  // 關係與能不能見面：每次組裝時帶上（沒設定就不加），插在結尾標籤前
  if (characterId) {
    try {
      const extra = buildOfflineRelationLines(characterId, "{{user}}");
      // 設定優先：寫法只決定怎麼寫，跨世界、不能見面時不能把兩人寫成真的見了面（本體另有規則）
      if (!aiSelf) extra.push(meetsOffline(characterId) ? OFFLINE_MET_LINE : hasOwnMeetRule(characterId) ? OFFLINE_OWN_MEET_LINE : OFFLINE_WORLD_SETTING_LINE);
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

/** 劇情 App 每輪貼在最後的寫法提醒：所有文風都套；稱呼{{user}}照劇情設定的視角，篇幅照劇情 App 自己的字數設定。 */
export type StoryTurnReminderInput = {
  charName: string;
  userName: string;
  userGender?: string | null;
  /** 劇情設定裡怎麼稱呼使用者，沒設是寫名字和她／他 */
  perspective?: "second" | "third" | "username";
  /** 文風允許寫內心（選「動作」，或文風自己寫明不用 *心聲* 時是 false） */
  allowInner: boolean;
  /** 多人劇情 */
  multi?: boolean;
  /** 劇情設定的字數 */
  length: { minChars: number; maxChars: number };
};

export function buildStoryTurnReminder(input: StoryTurnReminderInput): string {
  const { charName, userName, perspective, allowInner, multi } = input;
  const { third, second } = userPronouns(input.userGender);
  // 前文是用「妳」寫的，改了設定之後下一段就要換過來
  const switched = `前文如果用「你」「妳」寫${userName}，這一段直接改過來，禁止跟著前文寫。`;
  const userRef = perspective === "third"
    ? `- 敘述裡${userName}照劇情設定用「TA」稱呼；對白裡當面叫${userName}時寫「${second}」。${switched}`
    : perspective === "second"
      ? `- 照劇情設定用第二人稱稱呼${userName}，一律寫「${second}」，不混用「你」「妳」。`
      : `- 敘述裡${userName}用名字${third ? `或「${third}」` : ""}稱呼，禁止用「你」「妳」；對白裡當面叫${userName}時才寫「${second}」。${switched}`;
  return [
    "### 這一輪的寫法（劇情）",
    `- 第三人稱寫${multi ? "每個角色" : charName}：用名字或他／她，不寫成「我」；角色卡或世界書寫成第一人稱的，只當說話口吻參考。`,
    userRef,
    "- 段落分明、標點正確；對白另起一段、用「」，穿插在動作和場景之間。",
    `- 場上${userName}以外的配角可以說話、行動${allowInner ? "，也可以寫出他們的心思（換到誰就另起一段、看得出是誰的感受；角色禁止知道別人沒說出口的心思）" : "，同樣只寫看得見的"}。`,
    TURN_SMALL_WORDS_RULE,
    `- ${userName}的言行只照${userName}實際寫的，不編${userName}沒說、沒做、沒遇到的事；${noReplay(userName)}。`,
    USER_SPEECH_RULE.split("{{user}}").join(userName),
    ...LONG_TURN_LINES,
    `- ${whoseFactRule(multi ? "一個角色" : charName, multi ? `別的角色或${userName}` : userName)}`,
    // 字數放最後一條，整個請求只講這一次；夾在前面會被「寫到他說完就收」蓋過去，寫一半就停
    storyLengthRule(input.length.minChars, input.length.maxChars, userName),
  ].join("\n");
}

// ── 劇情（見面）App 的寫作規則：同樣只換仍與舊版原文逐字相同的行 ──
export const LEGACY_STORY_TONE_RULE = "- 語言風格必須符合 {{char}} 的人設和當前情境";
export const STORY_WRITING_RULES = [
  "- **人稱**：寫{{char}}時固定用第三人稱（用「{{char}}」或他／她稱呼，不寫成「我」），整段與前文都不換人稱；怎麼稱呼{{user}}照下方的劇情設定。",
  OFFLINE_WRITING_RULES[1],
  OFFLINE_WRITING_RULES[2],
  OFFLINE_WRITING_RULES[3],
];

// 劇情設定要的狀態列／小劇場放哪裡：解析器在哪都認得，但正文只取 <content>（線上線下互通也是），
// 放進 <content> 裡會被當成正文。出廠只說「兩個 XML 欄位」，劇情設定又說「在正文末尾」，沒講裡外。
export const STORY_XML_FIELDS_RULE = "- 回覆必須輸出兩個 XML 欄位：<content> 和 <summary>；<content> 裡只放故事，構思、分析、對設定的確認都禁止寫出來";
export const STORY_TAIL_PLACEMENT_RULE =
  "- 劇情設定要求的 <story_status>（狀態列）或 <story_theater>（小劇場）寫在 </content> 之後、<summary> 之前，不要放進 <content> 裡；沒要求就不寫";

/** 劇情路徑的標記：一起寫的故事、不是真的發生。見不見得到面另有一條（lib/story-meet.ts） */
export const STORY_NOT_REAL_LINE = "這是你們一起寫的故事，不是真的發生過的事；故事外禁止當成兩人真的見過面。";

/** 她自己寫了怎樣算見面時：劇情算不算照她寫的。劇情這份請求不帶見面設定，所以把她寫的方式接在後面 */
function storyRealLine(characterId: string): string {
  if (!hasOwnMeetRule(characterId)) return STORY_NOT_REAL_LINE;
  const note = specialMeetNote(characterId);
  return `${STORY_NOT_REAL_LINE.slice(0, -1)}；設定寫明劇情算真的見到的，照設定。${note ? `設定寫的見面方式（只用在{{char}}身上）：${note}` : ""}`;
}

export function adaptStoryFormatRules(identifier: string, content: string, characterId?: string): string {
  if (identifier !== "story_output_format" || !content) return content;
  let next = content;
  // 出廠那一行還在、還沒寫過放哪裡時，接在後面補一行；改過的不動
  if (next.includes(STORY_XML_FIELDS_RULE) && !next.includes(STORY_TAIL_PLACEMENT_RULE)) {
    next = next.replace(STORY_XML_FIELDS_RULE, () => `${STORY_XML_FIELDS_RULE}\n${STORY_TAIL_PLACEMENT_RULE}`);
  }
  if (next.includes(LEGACY_STORY_TONE_RULE) && !next.includes("**不代寫{{user}}**")) {
    next = next.replace(LEGACY_STORY_TONE_RULE, () => [LEGACY_STORY_TONE_RULE, ...STORY_WRITING_RULES].join("\n"));
  }
  next = foldUserRules(next);
  if (characterId) {
    try {
      // 劇情是一起寫的故事：只寫關係，不帶「能不能見面」（以前寫「不能實際見面…場景要符合這點」，跟見面劇情互相拉扯）
      const rel = buildRelationshipLine(characterId, "{{user}}");
      const extra = [rel, storyRealLine(characterId)].filter(Boolean);
      if (extra.length) {
        const close = "</story_output_format>";
        const at = next.lastIndexOf(close);
        if (at >= 0) next = `${next.slice(0, at)}${extra.join("\n")}\n${next.slice(at)}`;
      }
    } catch { /* 關係段落失敗不影響劇情生成 */ }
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
/** 劇情 App 是一起寫的故事：可以聊起，但不是真的發生過 */
export const BACK_TO_CHAT_HINT_STORY = "現在回到傳訊息：用聊天訊息說話，不要寫動作或旁白；剛剛的劇情是你們一起寫的故事，可以聊起，但不是真的發生過。";
/** 她自己寫了怎樣算見面的角色 */
export const BACK_TO_CHAT_HINT_STORY_OWN = `${BACK_TO_CHAT_HINT_STORY.slice(0, -1)}；設定寫明算真的見到的，照設定。`;

// 只在線下記錄的原始字串變動、或時間跨過下一則的時刻時才重新解析
const recentCache = new Map<string, { raw: string; turns: ChatOfflineTurn[]; from: number; until: number }>();
/** 最近幾輪；時間還沒到的（時鐘校正前留下的）不算 */
function recentOfflineTurns(sessionId: string, nowMs: number): ChatOfflineTurn[] {
  let raw = "";
  try { raw = kvGet(`ai_phone_chat_offline_turns:${sessionId}`) || ""; } catch { return []; }
  if (!raw) return [];
  const hit = recentCache.get(sessionId);
  if (hit && hit.raw === raw && !(nowMs < hit.from) && !(nowMs >= hit.until)) return hit.turns;
  const all = loadChatOfflineTurns(sessionId);
  const timeAt = (i: number) => Date.parse(all[i]?.createdAt ?? "");
  let end = all.length;
  while (end > 0 && timeAt(end - 1) > nowMs) end -= 1;
  const turns = all.slice(Math.max(0, end - TURNS_SCAN), end);
  recentCache.set(sessionId, { raw, turns, from: timeAt(end - 1), until: timeAt(end) });
  return turns;
}

function plain(text: string): string {
  return text
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 他最近一次說話的時間；從最新往回找到就停 */
function lastAssistantTime(history: ChatMessage[]): number {
  for (let i = history.length - 1; i >= 0; i -= 1) {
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
  /** 用來找最近一次劇情（見面）場景；沒給就只看聊天線下 */
  characterId?: string;
  history: ChatMessage[];
  now: Date;
  userName: string;
  charName: string;
  /** 本體、遠距離：沒有實體見面，不說「見面」 */
  noMeeting: boolean;
};

type SceneLine = { role: "user" | "assistant"; text: string };
type Scene = { at: number; source: "線下" | "劇情"; group: boolean; lines: SceneLine[] };

// 劇情訊息的正文：取 <content>，沒有就去掉摘要／思考／尾部標籤；結果快取在訊息物件上
const storyTextCache = new WeakMap<object, { raw: string; text: string }>();
const STORY_STRIP_TAGS = /<(summary|think|thinking|story_status|story_theater|status|theater)>[\s\S]*?<\/\1>/gi;
function storyProse(m: { rawContent: string; role: string }): string {
  const hit = storyTextCache.get(m);
  if (hit && hit.raw === m.rawContent) return hit.text;
  const said = m.role === "assistant" ? dropStoryDraft(m.rawContent) : m.rawContent;
  const inner = /<content>([\s\S]*?)<\/content>/i.exec(said);
  // 放進 <content> 裡的狀態列、小劇場也拿掉，不當成發生過的事
  const text = plain((inner ? inner[1] : said).replace(STORY_STRIP_TAGS, " "));
  storyTextCache.set(m, { raw: m.rawContent, text });
  return text;
}

function chatOfflineScene(sessionId: string, nowMs: number): Scene | null {
  const turns = recentOfflineTurns(sessionId, nowMs);
  if (!turns.length) return null;
  const at = new Date(turns[turns.length - 1].createdAt).getTime();
  if (!Number.isFinite(at)) return null;
  const lines: SceneLine[] = [];
  for (const t of turns) {
    lines.push({ role: "user", text: plain(t.userContent) }, { role: "assistant", text: plain(t.assistantContent) });
  }
  return { at, source: "線下", group: false, lines };
}

function storyScene(characterId: string | undefined, nowMs: number): Scene | null {
  if (!characterId) return null;
  const scene = loadRecentStorySceneForBridge(characterId, TURNS_SCAN * 2);
  if (!scene) return null;
  const messages = scene.messages.filter((m) => !(Date.parse(m.createdAt) > nowMs));
  if (!messages.length) return null;
  const at = new Date(messages[messages.length - 1].createdAt).getTime();
  if (!Number.isFinite(at)) return null;
  return { at, source: "劇情", group: scene.group, lines: messages.map((m) => ({ role: m.role, text: storyProse(m) })) };
}

/**
 * 最近一次聊天線下結束的時間；沒有回 0。此刻用來判斷是不是「剛見完面」。
 * 劇情 App 是一起寫的故事，不算真的見過面，不列入（characterId 保留給呼叫端相容）。
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function lastOfflineSceneAt(sessionId: string, characterId?: string): number {
  try {
    return chatOfflineScene(sessionId, Date.now())?.at ?? 0;
  } catch {
    return 0;
  }
}

/** 回傳要附在最新訊息附近的系統段落（0～2 段）。
 *  只取這個角色「最近一次」使用者也在場的見面場景（聊天線下或劇情 App，誰新用誰），同一段不重複注入。 */
export function buildOfflineBridgeMessages(input: OfflineBridgeInput): string[] {
  const a = chatOfflineScene(input.sessionId, input.now.getTime());
  const b = storyScene(input.characterId, input.now.getTime());
  const scene = a && b ? (b.at > a.at ? b : a) : (a || b);
  if (!scene) return [];
  const age = input.now.getTime() - scene.at;
  const switchedBack = scene.at > lastAssistantTime(input.history);
  if (age > RECENT_MS && !(switchedBack && age <= SWITCH_BACK_MAX_MS)) return [];

  // 從最新一句往回收，總長不超過上限，最新的優先保留
  const chunks: string[] = [];
  let used = 0;
  const charPrefix = scene.group ? "劇情：" : `${input.charName}：`;
  for (let i = scene.lines.length - 1; i >= 0 && used < PROSE_MAX_CHARS; i -= 1) {
    const { role, text } = scene.lines[i];
    if (!text) continue;
    let line: string;
    const room = PROSE_MAX_CHARS - used;
    if (role === "user") {
      const prefix = `${input.userName}：`;
      line = prefix + (text.length > USER_LINE_MAX ? `${clipText(text, USER_LINE_MAX)}…` : text);
      if (line.length > room) {
        if (room <= prefix.length + 20) break;
        line = `${prefix}${clipText(text, room - prefix.length - 1)}…`;
      }
    } else {
      if (charPrefix.length + text.length <= room) line = charPrefix + text;
      else if (room > charPrefix.length + 20) line = `${charPrefix}…${clipTail(text, room - charPrefix.length - 1)}`;
      else break;
    }
    chunks.unshift(line);
    used += line.length;
  }
  const out: string[] = [];
  const own = Boolean(input.characterId && hasOwnMeetRule(input.characterId));
  if (chunks.length) {
    const title = scene.source === "劇情"
      ? own ? "你們剛剛一起寫的劇情" : "你們剛剛一起寫的劇情（故事情節，不是真的發生）"
      : input.noMeeting ? "你們剛剛的互動（線下模式）" : "你們剛剛見面時發生的事（線下）";
    out.push(`### ${title}\n${chunks.join("\n")}`);
  }
  if (switchedBack) out.push(scene.source === "劇情" ? own ? BACK_TO_CHAT_HINT_STORY_OWN : BACK_TO_CHAT_HINT_STORY : input.noMeeting ? BACK_TO_CHAT_HINT_NO_MEET : BACK_TO_CHAT_HINT);
  return out;
}
