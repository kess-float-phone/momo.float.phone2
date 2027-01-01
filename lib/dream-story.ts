// lib/dream-story.ts — 夢境劇場的「寫一場夢」：她給主題或開頭（也可以不給），角色接著寫，一輪一輪往下做夢。
// 寫法照私聊線下模式的小說筆法（第三人稱、分段、約 1000 字、內心／動作），規則全從 chat-offline-bridge 取。
// 素材（角色卡、世界書、核心記憶；私聊照抽到的決定）跟偷看一場夢同一套 loadDreamContext；沒給主題就抽一個方向（lib/dream-variety.ts）；夢只存在夢境劇場，不寫回聊天與記憶。
import { clipText } from "./clip-text";
import { recallForPreview, type PromptPreview, type RecallMemories } from "./prompt-preview-recall";
import { toneRule } from "./tone-rule";
import { assertCharacterHere } from "./gone";
import { plainTalkAndRested } from "./rested-topics";
import { withBodyNumbers } from "./plain-talk";
import { houseProse, houseProseAsShipped, houseProseEnabled, mergeHouseProse, PROSE_NOT_FOR_USER, PROSE_STOP, titledProse } from "./house-prose";
import { appWorldBooks } from "./app-character-context";
import { dreamLengthRule, lengthLimitText } from "./length-limits";
import { kvGet, kvReload, kvSet, registerKvMigration } from "./kv-db";
import { keepUnreadableSave, unreadableRows } from "./keep-unreadable";
import { simpleLLMCall } from "./api-helpers";
import { LLM_CUT_MESSAGES, llmCutReason, llmStoppedShort, llmResumeInstruction, type LlmCut } from "./llm-cut";
import {
  NOT_FOR_USER_RULE,
  OFFLINE_NOVEL_RULES,
  OFFLINE_WRITING_RULES,
  dreamCommonRules,
} from "./chat-offline-bridge";
import { buildDreamWakeReality, dreamWakeRules, dreamWakeLengthText } from "./dream-wake";
import { foldDreamProse, shortJoin } from "./prompt-fold";
import { dreamTurnLines, whoseFactRule } from "./writing-habits";
import { bansThoughts, DEFAULT_DREAM_STYLE, DREAM_STYLE_FOCUS, DREAM_WAKE_STYLE_FOCUS, normalizeDreamStyle, withoutThoughts, type DreamStyle } from "./style-texts";
import { fitStoryTurns, storyAdvanceNote, storyFollowNote, storyJoinNote, usedPhrasesNote } from "./story-continuity";
import { DREAMS_UPDATED_EVENT, dreamMaterialLines, dreamKnownPeople, dreamNoQuoteRule, hasRecentPrivateChat, loadDreamContext, type DreamContext } from "./dream-theatre";
import {
  DREAM_STORIES_KEY,
  dreamChatUse,
  dreamDirectionLines,
  dreamCastLines,
  dreamIdentityRule,
  dreamOddnessLines,
  normalizeDreamCast,
  normalizeDreamOddness,
  drawDreamPlan,
  normalizeDreamDirection,
  lastDreamWake,
  recentDreamLines,
  type DreamBasis,
  type DreamCast,
  type DreamDirection,
  type DreamOddness,
} from "./dream-variety";

export { DREAM_STORIES_KEY };
registerKvMigration(DREAM_STORIES_KEY);

export const DREAM_STORY_MAX_SAVED = 60;
const SEED_MAX = 300;
export const DREAM_STORY_FAIL_MESSAGE = "這段夢沒接上，再試一次";

/** wake：夢結束後他在現實裡醒來的那一段（最後一段，有它就表示這場夢結束了） */
/** cut：模型在這一段中途停了（length 長度上限、safety 安全過濾、other 其他），可以「接著寫」 */
export type DreamCut = LlmCut;
export type DreamStoryTurn = { role: "user" | "char" | "wake"; text: string; at: number; cut?: DreamCut; /** 醒來那段：按下「醒來」當時的現實狀態，接著寫時照同一份 */ reality?: string };

export const dreamCutReason = llmCutReason;
export const DREAM_CUT_MESSAGES = LLM_CUT_MESSAGES;

/** 等太久就放棄（連線卡住時不會一直顯示「夢正在往下走」） */
export const DREAM_STORY_TIMEOUT_MS = 180_000;

export type DreamStory = {
  id: string;
  characterId: string;
  createdAt: number;
  updatedAt: number;
  /** 她給的主題或開頭；空字串表示讓角色自己做夢 */
  seed: string;
  style: DreamStyle;
  /** 他知不知道這是夢（開場選，這場夢內固定）；沒有＝以為是真的 */
  aware?: boolean;
  /** 沒給主題時程式抽的方向，整場照同一個；給了主題的、舊的夢沒有 */
  direction?: DreamDirection;
  /** 這場有「白天的影子」（給了主題也可能有）；開場決定，整場一樣 */
  shadow?: true;
  /** 這場有多怪、夢裡的其他人：跟方向一起抽；給了主題的、舊的夢沒有 */
  oddness?: DreamOddness;
  cast?: DreamCast;
  turns: DreamStoryTurn[];
};

/** 這一輪要怎麼往下：開場、她寫了自己的動作或台詞、或讓夢自己繼續 */
export type DreamStoryAction = { kind: "start" } | { kind: "user"; text: string } | { kind: "continue" } | { kind: "wake" } | { kind: "resume" };

/** 夢境劇場的寫法：偷看與新開的寫一場夢共用，記住上次選的（裝置狀態，不進備份） */
export const DREAM_STYLE_KEY = "float_dreams_style";
export function loadDreamStyle(): DreamStyle {
  try { return normalizeDreamStyle(typeof window === "undefined" ? undefined : window.localStorage.getItem(DREAM_STYLE_KEY)); } catch { return DEFAULT_DREAM_STYLE; }
}
export function saveDreamStyle(style: DreamStyle): void {
  try { window.localStorage.setItem(DREAM_STYLE_KEY, normalizeDreamStyle(style)); } catch { /* 存不了就算了 */ }
}

/** 這場夢醒了沒（醒了就不能再往下寫） */
export function isDreamStoryEnded(story: DreamStory | null | undefined): boolean {
  return Boolean(story?.turns.some(t => t.role === "wake"));
}

const isStory = (s: unknown): s is DreamStory => Boolean(s) && Array.isArray((s as DreamStory).turns);

export function loadDreamStories(): DreamStory[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(DREAM_STORIES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    // 壞掉的一段略過，其餘照讀
    return Array.isArray(parsed) ? (parsed as unknown[]).filter(isStory).map(s => (s.turns.every(Boolean) ? s : { ...s, turns: s.turns.filter(Boolean) })) : [];
  } catch {
    keepUnreadableSave(DREAM_STORIES_KEY);
    return [];
  }
}

function writeDreamStories(stories: DreamStory[]): void {
  // 讀不懂的那幾場原樣留著
  const kept = unreadableRows(kvGet(DREAM_STORIES_KEY), parsed => parsed, isStory);
  kvSet(DREAM_STORIES_KEY, JSON.stringify([...stories.slice(0, DREAM_STORY_MAX_SAVED), ...kept]));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(DREAMS_UPDATED_EVENT));
}

/** 存一場夢（同 id 取代，並移到最前面） */
export function saveDreamStory(story: DreamStory): void {
  writeDreamStories([story, ...loadDreamStories().filter(s => s.id !== story.id)]);
}

/** 改一場已經存著的夢：從最新的存檔改起，不拿畫面手上的舊整份蓋回去；已經刪掉就不寫回來，回 null */
export function patchDreamStory(id: string, patch: (story: DreamStory) => DreamStory): DreamStory | null {
  const stored = loadDreamStories().find(s => s.id === id);
  if (!stored) return null;
  const next = patch(stored);
  saveDreamStory(next);
  return next;
}

const DREAM_GONE = "這場夢已經刪掉了";

/**
 * 改一段夢（她寫的或角色寫的都可以）：之後的生成、「接著寫」都以改過的為準。
 * 空白不存；斷點標記保留（改完仍可從改過的結尾接著寫）。
 */
export function editDreamStoryTurn(story: DreamStory, index: number, text: string): DreamStory {
  const next = text.replace(/\r/g, "").trim();
  if (!next) throw new Error("內容不能是空的");
  if (!story.turns[index]) throw new Error("找不到這一段");
  if (story.turns[index].text === next) return story;
  const updated = patchDreamStory(story.id, stored => {
    if (!stored.turns[index]) throw new Error("找不到這一段");
    return { ...stored, turns: stored.turns.map((t, i) => (i === index ? { ...t, text: next } : t)), updatedAt: Date.now() };
  });
  if (!updated) throw new Error(DREAM_GONE);
  return updated;
}

export function deleteDreamStory(id: string): void {
  writeDreamStories(loadDreamStories().filter(s => s.id !== id));
}

export function newDreamStory(characterId: string, seed: string, style: DreamStyle = DEFAULT_DREAM_STYLE, aware = false): DreamStory {
  const now = Date.now();
  const theme = clipText(seed.trim(), SEED_MAX);
  return {
    id: `dreamstory_${now}_${Math.random().toString(36).slice(2, 8)}`,
    characterId,
    createdAt: now,
    updatedAt: now,
    seed: theme,
    style: normalizeDreamStyle(style),
    aware,
    ...drawDreamPlan(characterId, { theme: Boolean(theme), hasChat: hasRecentPrivateChat(characterId), known: theme ? [] : dreamKnownPeople(characterId) }),
    turns: [],
  };
}

/** 清單上顯示的標題：主題，或第一段夢的開頭 */
export function dreamStoryTitle(story: DreamStory): string {
  const base = story.seed || story.turns.find(t => t.role === "char")?.text || "";
  const line = base.replace(/\s+/g, " ").trim();
  if (!line) return "一場夢";
  return line.length > 18 ? `${clipText(line, 18)}…` : line;
}

const fill = (s: string, char: string, user: string) => s.replace(/\{\{char\}\}/gi, char).replace(/\{\{user\}\}/gi, user);

// ── 送給模型的規則 ──
// 同一件事一次請求只講一次，留最靠近輸出的那句。分兩個地方放：
//   system：整場不變的（角色、素材、內建文風、寫法），每輪一字不差，不會因為寫到第幾輪就換字；
//   最後一則：這一輪要照做的（這場夢抽到什麼、側重、常犯的毛病、長短、不代寫、不說破）。

/** 他知不知道這是夢：開場選的，這場夢內固定。說不說破、可不可以覺得怪，在最後一則講（dreamSceneNote） */
export function dreamAwarenessLine(aware: boolean, name: string): string {
  return aware
    ? `${name}心裡有數，知道眼前是什麼，所以可以比平常大膽、順著自己想做的去做。這只從他的舉動看得出來：整場最多用一個小動作或神情帶過一次，前文帶過就不再提。`
    : `對${name}來說，眼前的一切正在發生：他照著眼前的人和事反應，不追究原因，也不會停下來想通。`;
}

/** 開頭可以隱約覺得怪的：稀奇古怪、只有一處不對、舊的夢；正常的和照主題的不加 */
const isOdd = (basis: DreamBasis) => !basis.seed && basis.oddness !== "plain";
const isLoose = (basis: DreamBasis) => isOdd(basis) && basis.oddness !== "one";

/**
 * 夢的質感（負責人要保留）：開場有對不上的地方；之後不要每段重複。
 * 只列種類，不放具體例子，免得每場夢都照抄同一個。
 * 接在【這場夢有多怪】後面，只寫那段沒寫的；舊的夢（沒抽過）沒有那段，自己帶標題。
 */
export function dreamTextureLines(basis: DreamBasis, opening: boolean, user = "使用者"): string[] {
  const move = "換場景時從上一段最後的狀態接過去，寫出兩人怎麼過去的";
  const noJump = "禁止沒有交代就跳到別的時間地點。";
  if (basis.seed) return opening ? [] : [`${move}，${noJump}`];
  const own = `${user}自己寫了怪事，就順著接。`;
  if (basis.oddness === "plain") return [opening ? "開場就交代清楚誰在哪裡、正在做什麼。" : `${move}。${own}`];
  if (basis.oddness === "one") return [opening ? "那一處不對，開場就寫進具體的畫面。" : `前文那一處不對還在，不要每段重提。${move}。${own}`];
  const wild = opening
    ? "時間和地點可以隨意相接。開場就有對不上的地方，從時間地點錯開相接、物件或空間不合常理、身體的感覺或記憶對不起來這幾種裡挑一兩樣，寫進具體的畫面；寫在開頭就好，後面不要每段重提。"
    : `也可以走到現在這裡到不了的地方；${move}，過去的方式可以不合常理，${noJump}開頭寫過的錯位感不要每段重提。`;
  return basis.oddness ? [wild] : [`【夢的質感】不可能的事照樣可以發生，${wild}`];
}

/** 這場夢抽到的：方向、多怪、其他人。整段放在最後一則，離生成最近，寫幾輪也不會滑回平常的樣子 */
export function dreamPlanNote(basis: DreamBasis, names: { char: string; user: string }, opened: boolean): string {
  return [
    dreamDirectionLines(basis, names, { opened }),
    [...dreamOddnessLines(basis, names), ...dreamTextureLines(basis, !opened, names.user)],
    dreamCastLines(basis, names),
  ].filter(lines => lines.length).map(lines => lines.join("\n")).join("\n\n");
}

/** 說破的寫法一律不要。背景限制另外寫，用不會被抄進正文的說法。 */
export function dreamNoBreakRule(names: { char: string; user: string }): string {
  return `旁白、內心、對白都不出現「現實」「這是夢」「像作夢」「虛幻」「醒來」這類字眼，不拿兩邊對比，也不為此感傷；旁白不跳出來解說哪裡不合理、為什麼會這樣，讓讀者自己感覺。${names.user}自己提起時，${names.char}順著回一句就帶過。`;
}

export { DREAM_STYLE_FOCUS, DREAM_WAKE_STYLE_FOCUS };
export const dreamStyleReminder = (style: DreamStyle, awake = false): string => (awake ? DREAM_WAKE_STYLE_FOCUS : DREAM_STYLE_FOCUS)[normalizeDreamStyle(style)];

/** 出廠寫法「少套話」那行列的例子：夢境併進最後的「小說套話和 AI 腔」。用到才讀：兩個檔互相間接引用，一載入就讀會讀不到 */
const stockExamples = () => /避免(.*)這類/.exec(OFFLINE_WRITING_RULES[2])?.[1] ?? "";

/**
 * 每輪貼在最後的文筆提醒：前面的規則離動筆的地方太遠，套話和前文的比喻還是會漏出來。
 * folded：完整的禁止收在內建文風裡（prompt-fold），這裡只點最常犯的。
 * house：內建文風整份照出廠的送了（houseProseAsShipped），那邊寫過的只提醒照著寫；關掉或改過就整條列出來。
 * 醒來那段沒有夢裡進行中的事，只留文筆。
 */
export function dreamProseReminder(names: { char: string; user: string }, awake = false, house = false, enabled = house, folded?: { bans: string[]; voice: string }): string {
  const { char, user } = names;
  const { check, bans, voice } = dreamTurnLines(house, awake);
  const stop = house ? `${user}說停或明顯抗拒時就停下來，明確說不要也一樣，禁止用「個性如此」當理由。` : `${user}說停或明顯抗拒時就停下來。`;
  return [
    "（文筆提醒，每一段都照做：",
    folded ? check.replace("，禁止把檢查過程", "，或把檢查過程") : check,
    ...(folded ? ["- 照上面的【內建文風】寫，那裡的每一條禁止都算，破折號也是：要停就斷句，禁止用破折號。", ...folded.bans] : [house
      ? `- 照上面的【內建文風】寫，那裡的每一條禁止都算，破折號也是：要停就斷句，禁止用破折號。另外一律禁止：${bans}。`
      : `- ${enabled ? "照上面的【內建文風】寫。" : ""}一律禁止：${bans}、前文用過的比喻、意象、形容又拿出來講。不用小說套話和 AI 腔（${stockExamples()}這類都算），用具體的小動作和當下環境的細節代替；不用破折號製造停頓。`]),
    folded ? folded.voice : voice,
    ...(awake ? (house ? [] : ["- 每一段都要往下走。"]) : [`- ${house ? "" : "每一段都要往下走，"}只順著眼前正在發生的事直接往下寫，${char}不反覆徵詢、不反覆猶豫；${stop}`]),
    "- 角色固定的口頭禪除外；角色卡、世界設定裡寫了文風規則或不同的說法、做法就照著寫，跟這裡衝突時，只有那一條以世界設定為準。）",
  ].join("\n");
}

/** 內心：光影聲音只留給特寫，不放進「交織著寫」；場景當背景由寫法那條講 */
const innerNovelRule = () => OFFLINE_NOVEL_RULES[0].replace("光影、聲音、溫度、場景裡的物件，和{{char}}的動作、神情、對白交織著寫。", "{{char}}的念頭、動作、神情、對白交織著寫。");

/** 寫夢的寫法（system 裡那段）：線下小說筆法的筆法、人稱、分段、配角、分清她說的和寫的。選的寫法、不代寫、長短都在最後一則。 */
export function dreamStoryWritingRules(style: DreamStyle, names: { char: string; user: string }, house = false, awake = false): string[] {
  const picked = normalizeDreamStyle(style), inner = picked === "inner";
  // 「只寫發生過的」併在最後那段的不代寫裡
  const shared = dreamCommonRules(picked === "action").filter(rule => !rule.startsWith("- **只寫發生過的**") && !(awake && rule.startsWith("- **配角**")))
    .map(rule => rule.replace("，不改寫、不替{{user}}補台詞。", "，不改寫。"));
  const rules = [
    // 填了字數就只在最後講；醒來另外有自己的長短
    ...(lengthLimitText("dream") || awake ? [] : ["- **篇幅**：每輪以 1000 字左右為準，分成幾個段落，很重要的場面可以稍微超過一些；不重複前文、不硬湊字數。"]),
    inner ? innerNovelRule() : OFFLINE_NOVEL_RULES[0],
    OFFLINE_NOVEL_RULES[1],
    // 對白幾句寫在最後一則：開場她還沒開口，給了 4–7 句他就替她把對話演完
    ...shared.map(rule => rule.replace("，每輪約 4–7 句", "")),
    // 夢常有獨處或她只按繼續的時候：句數不能逼他自言自語
    ...(awake ? [] : ["- 角色獨處、話少或對方還沒開口時，對白可以比規定的少，禁止為了湊句數自言自語或替對方接話。"]),
    // 夢還在進行時併在「夢裡的人」
    ...(awake ? [OFFLINE_WRITING_RULES[3]] : []),
  ];
  return (house ? rules.map(mergeHouseProse).filter(Boolean) : rules).map(rule => fill(rule, names.char, names.user));
}

/**
 * 不代寫、不說破：整包各只講這一次，放在最後一則。醒來那段不送：那段本來就要寫發現是夢，她也不在場，由醒來的規則管。
 * 開場的怪要留著：禁止的只有猜這是不是夢，隱約覺得怪照樣可以寫。
 */
export function dreamSceneNote(names: { char: string; user: string }, { aware, basis = {}, opened }: { aware: boolean; basis?: DreamBasis; opened: boolean }): string {
  const { char, user } = names;
  const notForUser = fill(NOT_FOR_USER_RULE, char, user).replace("或沒發生過的事。", `或沒發生過的事（${user}在夢裡是什麼人除外，那可以由這場夢決定）。`);
  const uneasy = !isOdd(basis) || (aware && opened) ? "" : `；隱約覺得哪裡怪、又說不上來的感覺可以寫${isLoose(basis) && opened ? "，但不要每段重提" : ""}`;
  const guess = aware
    ? `- **${char}知道但不說破**：禁止用懷疑、否認、假設或反問是不是夢的句子點破${uneasy}。`
    : `- **不說破**：禁止${char}在內心、旁白、對白裡懷疑、否認或推敲這是不是夢，肯定、否定、假設、反問都算${uneasy}。`;
  return `${notForUser}\n${guess}${dreamNoBreakRule(names)}`;
}

/**
 * 整包請求的最後一小段：長短（有填才講）、誰的事就是誰的，最後一句管整包：前文寫錯的也不跟著寫。
 * 放這裡離動筆最近，前面的規則和前文都蓋不過去；併成一段，不另外列一串。
 */
export function dreamFinalNote(names: { char: string; user: string }, { awake, written, opening = false, inner = false }: { awake: boolean; written: number; opening?: boolean; inner?: boolean }): string {
  const { char, user } = names;
  // 開場：字數不能靠替她演來湊。這一條離動筆最近
  const start = opening ? `這是開場，${user}還沒說話也還沒動：對白 0～2 句就好，篇幅靠${char}自己的觀察、動作${inner ? "和念頭（禁止寫成整段動作）" : ""}寫足；停在第一個要等${user}開口或行動的地方，禁止一口氣換好幾個場景、季節或時間。` : awake ? "" : "對白約 4–7 句。";
  const notForUser = awake ? "" : `禁止替${user}寫任何一句台詞、動作、表情、反應、睡著或想法，${user}自己寫的才算，禁止為了湊字數或對白替${user}演。`;
  return `（最後，這一段照做：${dreamLengthRule(names.user, { written, wake: awake })}${start}${notForUser}${whoseFactRule(names.char, names.user, awake ? "" : "夢的主題或方向另外定了世界、身分的，以夢為準")}上面每一條，前文寫錯過的從這一段起也停用、改回來，禁止跟著前文寫。）`;
}

/** 這一輪寫的是不是醒來之後（按醒來，或醒來那段寫到一半接著寫） */
function isWakeTurn(story: DreamStory, action: DreamStoryAction): boolean {
  return action.kind === "wake" || (action.kind === "resume" && story.turns[story.turns.length - 1]?.role === "wake");
}

/** 組裝一輪的訊息（純函式，方便測試）。整場夢都帶上，真的太長才從最舊的縮；這一輪她寫的內容放在最後一則。 */
export function buildDreamStoryMessages(
  ctx: Pick<DreamContext, "name" | "userName" | "realWorld"> & Partial<DreamContext> & { wakeReality?: string; recentDreams?: string[]; lastWake?: string },
  story: DreamStory,
  action: DreamStoryAction,
): Array<{ role: "system" | "user" | "assistant"; content: string }> {
  const { name, userName, realWorld } = ctx;
  const books = appWorldBooks(story.characterId, "dreams");
  // 醒來那段照舊可以寫夢和現實；夢還在進行時，提示詞裡就不把兩邊擺在一起
  const awake = isWakeTurn(story, action);
  // 不代寫、說停就停：最後一則有更完整的一條（醒來那段不講說停，照送）
  const noThoughts = bansThoughts(DREAM_STYLE_FOCUS[normalizeDreamStyle(story.style)]), calm = noThoughts ? withoutThoughts : (text: string) => text;
  const prose = withBodyNumbers(houseProse("dream", books, { scenes: ["other_apps"], elsewhere: awake ? [PROSE_NOT_FOR_USER] : [PROSE_NOT_FOR_USER, PROSE_STOP], noThoughts }));
  const merged = houseProseEnabled(), shipped = houseProseAsShipped();
  // 完整的禁止只留內建文風那一份，最後的文筆提醒點最常犯的；她改過、關掉就照舊
  const folded = shipped ? foldDreamProse(prose, Boolean(toneRule())) : undefined, house = titledProse(folded?.prose ?? prose);
  const names = { char: name, user: userName };
  const opened = story.turns.some(t => t.role === "char");
  const cast = normalizeDreamCast(story.cast);
  const basis: DreamBasis = { seed: story.seed, direction: normalizeDreamDirection(story.direction), oddness: normalizeDreamOddness(story.oddness), cast };
  const material = ctx.character ? dreamMaterialLines(ctx as DreamContext) : [];
  // 進行到一半的舊夢沒有方向：照前文寫，不拿別場來要求它換
  const recentDreams = awake || (opened && !basis.seed && !basis.direction) ? [] : ctx.recentDreams ?? [];
  const system = [
    ...(awake
      ? [`你是「${name}」。你剛做完一場夢，夢裡有${userName}。那只是一場夢：旁白不跳出來解說哪裡不合理、為什麼會這樣。`, `請以「${name}」${noThoughts ? "當下的表現" : "的內心"}與你們的關係，用小說的筆法寫他醒來之後。`]
      : [
          `你是「${name}」。你要寫的是一場夢，${userName}也在裡面：隔得再遠的人也可以面對面，而且不必解釋；${isLoose(basis) || normalizeDreamStyle(story.style) === "hazy" ? "" : "時間、地點和"}前後的動作要連得起來。`,
          dreamAwarenessLine(story.aware === true, name),
          `請以「${name}」${noThoughts ? "當下的表現" : "的內心"}與你們的關係，用小說的筆法把這場夢一段一段寫下去。`,
        ]),
    ...(realWorld ? ["", ...(awake ? [] : ["（下面這段只是給你的背景說明，不要寫進正文）"]), realWorld] : []),
    ...(material.length ? ["", ...material] : []),
    ...(recentDreams.length ? ["", ...recentDreams] : []),
    "",
    plainTalkAndRested(story.characterId, userName, [story.seed ?? "", ...story.turns.filter(t => t.role === "user").slice(-3).map(t => t.text), action.kind === "user" ? action.text : ""]),
    ...(house ? ["", house] : []),
    "",
    "寫法：",
    ...dreamStoryWritingRules(story.style, { char: name, user: userName }, merged, awake),
    awake
      ? `- 禁止編造${userName}的處境、想法和決定，或${userName}以前做過、說過的事。`
      : dreamIdentityRule(basis, names, true),
    ...(material.length ? [] : [`- ${dreamNoQuoteRule(userName, dreamChatUse(story))}`]),
    "",
    `只輸出${awake ? "醒來這一段" : "這一段夢"}的正文：台灣繁體中文，不要標題、標籤、程式碼區塊或任何說明。`,
  ].join("\n");

  const opening = story.seed
    ? `這場夢的主題或開頭：${story.seed}\n請從這裡開始寫這場夢。`
    : basis.direction
      ? "讓這場夢自己開始。"
      : `讓這場夢自己開始：${name}夢到什麼都可以，但要跟你們有關。`;

  const texts = fitStoryTurns(story.turns.map(t => t.text));
  const trimmed = texts.some((text, i) => text !== story.turns[i].text);
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [{ role: "system", content: system }];
  const wakeInstruction = (used = "") => [
    ...(used ? [used, ""] : []),
    `這場夢到這裡結束了。接下來寫${name}醒來之後（不再是夢）：`,
    ...(ctx.wakeReality ? ["", ctx.wakeReality] : []),
    ...(ctx.mood ? ["", ctx.mood] : []),
    "",
    ...dreamWakeRules({ char: name, user: userName }, story.aware === true, cast, true, ctx.lastWake, false, story.style === "action"),
  ].join("\n");
  messages.push({ role: "user", content: trimmed ? `${opening}\n（這場夢很長，最早的幾段只留結尾，接著下面最近的段落寫。）` : opening });
  for (const [index, turn] of story.turns.entries()) {
    const text = texts[index];
    if (text === null) continue;
    if (turn.role === "wake" && action.kind !== "resume") continue;
    if (turn.role === "char" || turn.role === "wake") {
      // 醒來那段接著寫：夢和醒來之間放回當時的醒來要求，不是繼續做夢
      if (turn.role === "wake") {
        if (messages[messages.length - 1].role === "user") messages[messages.length - 1].content += `\n${wakeInstruction()}`;
        else messages.push({ role: "user", content: wakeInstruction() });
      }
      // 連續兩段角色的夢（中間按了繼續）之間補一句，讓訊息仍是一問一答
      if (messages[messages.length - 1].role === "assistant") messages.push({ role: "user", content: "繼續這場夢。" });
      messages.push({ role: "assistant", content: text });
    } else {
      const content = `${userName}：${text}`;
      if (messages[messages.length - 1].role === "user") messages[messages.length - 1].content += `\n${content}`;
      else messages.push({ role: "user", content });
    }
  }

  // 每輪最後附上：前文用過的描述不再寫、從上一段的結尾接（開場沒有前文；斷在半路的那段有自己的接法）
  const written = story.turns.filter(t => t.role === "char").map(t => t.text);
  const used = action.kind === "resume" ? "" : usedPhrasesNote({
    texts: written,
    names,
    persona: [ctx.character?.persona, ctx.character?.personality].filter(Boolean).join("\n"),
    latest: action.kind === "user" ? action.text : "",
    userTexts: [story.seed, ...story.turns.filter(t => t.role === "user").map(t => t.text)],
  });
  const joined = written.length ? storyJoinNote(written[written.length - 1]) : "", join = folded ? shortJoin(joined) : joined;
  // 不替她決定、不換句話重說：最後那段和內建文風（關掉時是文筆提醒）已經講了
  const advance = (streak: number) => calm(storyAdvanceNote(names, streak)).replace(`禁止替${userName}決定動作、說話或答應；`, "").replace("禁止只把上一段的描寫換句話再說一次；", "");
  const withNotes = (...parts: string[]) => parts.filter(Boolean).join("\n\n");

  if (action.kind === "user") {
    const step = `${userName}：${action.text.trim()}\n接著${userName}這一步，寫${name}的反應和接下來的發展。`;
    const content = withNotes(used, join, written.length ? `${step}\n${storyFollowNote(names)}` : step);
    if (messages[messages.length - 1].role === "user") messages[messages.length - 1].content += `\n${content}`;
    else messages.push({ role: "user", content });
  } else if (action.kind === "wake") {
    const content = wakeInstruction(used);
    if (messages[messages.length - 1].role === "user") messages[messages.length - 1].content += `\n${content}`;
    else messages.push({ role: "user", content });
  } else if (action.kind === "resume") {
    const lastChar = [...story.turns].reverse().find(t => t.role === "char" || t.role === "wake");
    messages.push({ role: "user", content: `${llmResumeInstruction(lastChar?.text ?? "")}${lastChar?.role === "wake" ? `\n醒來這一整段（含已經寫好的）的長短照上面說的：${ctx.userName}寫明了就照${ctx.userName}的，沒寫明${lengthLimitText("dream") ? "就照最後那段寫的" : `才總共 ${dreamWakeLengthText()}`}。` : ""}` });
  } else if (action.kind === "continue" && story.turns.length > 0) {
    // 最後連續幾段都是角色寫的＝她連續幾次沒打字
    let streak = 0;
    while (streak < story.turns.length && story.turns[story.turns.length - 1 - streak].role === "char") streak += 1;
    messages.push({ role: "user", content: withNotes("繼續這場夢，往下一步走。", used, join, advance(Math.max(1, streak))) });
  }
  // 這一輪要照做的全放在最後一則（離生成最近，世界書與角色卡的寫作指示都在前面）
  const last = messages[messages.length - 1];
  const focus = dreamStyleReminder(story.style, awake);
  const reminder = [
    awake ? "" : `\n${dreamPlanNote(basis, names, opened)}\n`,
    focus,
    awake ? "" : calm(dreamSceneNote(names, { aware: story.aware === true, basis, opened })),
    dreamProseReminder(names, awake, shipped, merged, folded),
    toneRule(),
    dreamFinalNote(names, { awake, written: action.kind === "resume" ? (story.turns.at(-1)?.text ?? "").replace(/\s/g, "").length : 0, opening: !awake && !opened && action.kind !== "user", inner: normalizeDreamStyle(story.style) === "inner" }),
  ].filter(Boolean).join("\n");
  if (last.role === "user") last.content += `\n${reminder}`;
  else messages.push({ role: "user", content: reminder });
  return messages;
}

/** 去掉思考段、<content> 外框與程式碼區塊 */
export function cleanDreamStoryOutput(raw: string): string {
  let text = String(raw ?? "").replace(/\r/g, "");
  text = text.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "");
  const content = /<content>([\s\S]*?)(?:<\/content>|$)/i.exec(text);
  // 還在思考就被切斷：沒收尾的思考不是正文
  text = content ? content[1] : text.replace(/<think(?:ing)?>[\s\S]*$/i, "");
  return text.replace(/```[a-zA-Z]*/g, "").trim();
}

/** 組這一段要送的內容：真的送出和提示詞檢視都用這一份 */
async function buildDreamStoryRequest(story: DreamStory, action: DreamStoryAction, recall?: RecallMemories) {
  const lastTurn = story.turns[story.turns.length - 1];
  // 世界書關鍵字也比對這場夢正在寫的內容
  const dreamScan = [story.seed, ...story.turns.slice(-4).map(t => t.text), action.kind === "user" ? action.text : ""].filter(Boolean).join("\n");
  const ctx = await loadDreamContext(story.characterId, dreamScan, { direction: story.direction, shadow: story.shadow, before: story.createdAt, atHome: isWakeTurn(story, action), segments: [story.seed, ...story.turns.map(t => t.text), action.kind === "user" ? action.text : ""].filter(Boolean) }, recall);
  // 接著寫照按下「醒來」那時的狀態；以前沒存的，用那一段寫下的時間推
  const wakingResume = action.kind === "resume" && lastTurn?.role === "wake";
  const wakeReality = wakingResume && lastTurn.reality !== undefined
    ? lastTurn.reality
    : action.kind === "wake" || wakingResume
      ? buildDreamWakeReality({ characterId: story.characterId, name: ctx.name, userName: ctx.userName, timeZone: ctx.character.timeZone, ...(wakingResume ? { now: new Date(lastTurn.at) } : {}) })
      : undefined;
  const messages = buildDreamStoryMessages({ ...ctx, wakeReality, recentDreams: recentDreamLines(story.characterId, story), ...(action.kind === "wake" || wakingResume ? { lastWake: lastDreamWake(story.characterId, story) } : {}) }, story, action);
  return { ctx, messages, wakeReality };
}

/** 提示詞檢視：新的一場從頭寫，或接著寫那一場。只組不送，不存 */
export async function previewDreamStoryPrompt(characterId: string, story?: DreamStory, step = ""): Promise<PromptPreview> {
  const page = story ?? newDreamStory(characterId, step, loadDreamStyle());
  if (isDreamStoryEnded(page)) throw new Error("這場夢已經醒了");
  const { ctx, messages } = await buildDreamStoryRequest(page, !story ? { kind: "start" } : step.trim() ? { kind: "user", text: step } : { kind: "continue" }, recallForPreview);
  return { messages, characterName: ctx.name, model: ctx.apiConfig.defaultModel, presetName: "", ...(story ? {} : { note: "每次的夢都不一樣，這只是其中一種" }) };
}

/**
 * 寫下一段夢：成功才存（她這輪寫的內容和角色的回應一起存），失敗不留半截。
 * 只寫夢境劇場自己的鍵，不碰聊天紀錄與記憶。
 */
export async function generateDreamStoryTurn(page: DreamStory, action: DreamStoryAction): Promise<DreamStory> {
  // 別的頁面可能改過、寫過或刪過這場：從最新的存檔往下寫，不拿畫面手上的舊整份蓋回去
  await kvReload(DREAM_STORIES_KEY);
  const before = loadDreamStories().find(s => s.id === page.id);
  if (page.turns.length > 0 && !before) throw new Error(DREAM_GONE);
  const story: DreamStory = before ? { ...before, style: page.style } : page;
  if (action.kind === "user" && !action.text.trim()) throw new Error("先寫下在夢裡要做什麼、說什麼");
  const lastTurn = story.turns[story.turns.length - 1];
  if (action.kind === "resume" && !lastTurn?.cut) throw new Error("這段沒有斷掉");
  if (isDreamStoryEnded(story) && action.kind !== "resume") throw new Error("這場夢已經醒了");
  if (action.kind === "wake" && !story.turns.some(t => t.role === "char")) throw new Error("夢還沒開始");
  const { ctx, messages, wakeReality } = await buildDreamStoryRequest(story, action);
  // 不設輸出上限（跟私聊一樣交給 API 自己的上限）：Gemini 等會把思考算進上限，設 4096 時內心寫得多就會寫到一半被切
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), DREAM_STORY_TIMEOUT_MS);
  let result: Awaited<ReturnType<typeof simpleLLMCall>>;
  try {
    result = await simpleLLMCall(ctx.apiConfig, messages, { temperature: 0.95, signal: timeout.signal, label: `${ctx.name}・寫一場夢` });
  } finally {
    clearTimeout(timer);
  }
  assertCharacterHere(story.characterId);
  if (timeout.signal.aborted) throw new Error("等太久沒有回應，再試一次");
  if (result.error || !result.content) throw new Error(result.error || DREAM_STORY_FAIL_MESSAGE);
  const text = cleanDreamStoryOutput(result.content);
  if (!text) throw new Error(DREAM_STORY_FAIL_MESSAGE);
  const cut = llmStoppedShort(result.finishReason, text);

  const now = Date.now();
  // 寫的時候刪掉了就不寫回來；這段時間改過的字、多出來的段落照存著的
  await kvReload(DREAM_STORIES_KEY);
  const stored = loadDreamStories().find(s => s.id === story.id);
  if (before && !stored) throw new Error(DREAM_GONE);
  // 等的時候別的分頁已經醒了、或那段已經補完：不接在後面，免得醒了又繼續夢、結尾寫兩次
  if (stored && action.kind !== "resume" && isDreamStoryEnded(stored) && !isDreamStoryEnded(story)) throw new Error("這場夢已經醒了，這次寫的沒有放進去");
  if (stored && action.kind === "resume" && story.turns.at(-1)?.cut && !stored.turns[story.turns.length - 1]?.cut) throw new Error("這一段已經補完了，這次寫的沒有放進去");
  const turns: DreamStoryTurn[] = [...(stored ?? story).turns];
  if (action.kind === "resume") {
    // 接在斷掉的那段後面（同一段），斷點的標記換成這次的結果
    const at = story.turns.length - 1;
    const prev = turns[at];
    if (!prev) throw new Error("要接的那一段已經刪掉了");
    // 只補了標點不算寫完：原本的斷點留著，她可以再按一次
    if (!/[\p{L}\p{N}]/u.test(resumeAddition(prev.text, text))) throw new Error("這次只補了標點，斷點還在，可以再按一次「接著寫」");
    turns[at] = { ...prev, text: joinResume(prev.text, text), at: now, ...(prev.role === "wake" ? { reality: wakeReality } : {}), ...(cut ? { cut } : { cut: undefined }) };
    if (!cut) delete turns[at].cut;
    const next: DreamStory = { ...story, turns, updatedAt: now };
    saveDreamStory(next);
    return next;
  }
  if (action.kind === "user") turns.push({ role: "user", text: action.text.trim(), at: now });
  turns.push({ role: action.kind === "wake" ? "wake" : "char", text, at: now, ...(action.kind === "wake" ? { reality: wakeReality } : {}), ...(cut ? { cut } : {}) });
  const next: DreamStory = { ...story, turns, updatedAt: now };
  saveDreamStory(next);
  return next;
}

/** 去掉模型重複的斷點前幾個字之後，真正新寫的部分 */
export function resumeAddition(prev: string, more: string): string {
  const a = prev.replace(/\s+$/, "");
  const b = more.replace(/^\s+/, "");
  for (let n = Math.min(20, a.length, b.length); n >= 2; n--) {
    if (a.endsWith(b.slice(0, n))) return b.slice(n);
  }
  return b;
}

/** 續寫接回原段：模型重複了斷點前的幾個字就去掉；斷在句中直接接，斷在段落結尾就換段 */
export function joinResume(prev: string, more: string): string {
  const a = prev.replace(/\s+$/, "");
  const b = resumeAddition(prev, more);
  return /[。！？」』…]$/.test(a) ? `${a}\n${b}` : `${a}${b}`;
}
