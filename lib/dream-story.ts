// lib/dream-story.ts — 夢境劇場的「寫一場夢」：她給主題或開頭（也可以不給），角色接著寫，一輪一輪往下做夢。
// 寫法照私聊線下模式的小說筆法（第三人稱、分段、約 1000 字、內心／動作），規則全從 chat-offline-bridge 取。
// 素材（角色卡、世界書、核心記憶；私聊照抽到的決定）跟偷看一場夢同一套 loadDreamContext；沒給主題就抽一個方向（lib/dream-variety.ts）；夢只存在夢境劇場，不寫回聊天與記憶。
import { toneRule } from "./tone-rule";
import { assertCharacterHere } from "./gone";
import { PLAIN_TALK_RULE } from "./plain-talk";
import { houseProse, mergeHouseProse, sendsHouseBase } from "./house-prose";
import { appWorldBooks } from "./app-character-context";
import { lengthLimitText } from "./length-limits";
import { kvGet, kvReload, kvSet, registerKvMigration } from "./kv-db";
import { keepUnreadableSave, unreadableRows } from "./keep-unreadable";
import { simpleLLMCall } from "./api-helpers";
import { LLM_CUT_MESSAGES, llmCutReason, llmResumeInstruction, type LlmCut } from "./llm-cut";
import {
  DEFAULT_OFFLINE_STYLE,
  OFFLINE_NOVEL_RULES,
  OFFLINE_WRITING_RULES,
  normalizeOfflineStyle,
  dreamStyleTokenText,
  type OfflineStyle,
} from "./chat-offline-bridge";
import { buildDreamWakeReality, dreamWakeRules, dreamWakeLengthText } from "./dream-wake";
import { fitStoryTurns, storyAdvanceNote, storyFollowNote, storyJoinNote, usedPhrasesNote } from "./story-continuity";
import { DREAMS_UPDATED_EVENT, dreamMaterialLines, dreamKnownPeople, dreamNoQuoteRule, hasRecentPrivateChat, loadDreamContext, type DreamContext } from "./dream-theatre";
import {
  DREAM_STORIES_KEY,
  dreamChatUse,
  dreamDirectionLabel,
  dreamDirectionLines,
  dreamCastLines,
  dreamDirectionReminder,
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
  style: OfflineStyle;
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

/** 夢境劇場的內心／動作：偷看與新開的寫一場夢共用，記住上次選的（裝置狀態，不進備份） */
export const DREAM_STYLE_KEY = "float_dreams_style";
export function loadDreamStyle(): OfflineStyle {
  try { return normalizeOfflineStyle(typeof window === "undefined" ? undefined : window.localStorage.getItem(DREAM_STYLE_KEY)); } catch { return DEFAULT_OFFLINE_STYLE; }
}
export function saveDreamStyle(style: OfflineStyle): void {
  try { window.localStorage.setItem(DREAM_STYLE_KEY, normalizeOfflineStyle(style)); } catch { /* 存不了就算了 */ }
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
    return Array.isArray(parsed) ? (parsed as unknown[]).filter(isStory) : [];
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

export function newDreamStory(characterId: string, seed: string, style: OfflineStyle = DEFAULT_OFFLINE_STYLE, aware = false): DreamStory {
  const now = Date.now();
  const theme = seed.trim().slice(0, SEED_MAX);
  return {
    id: `dreamstory_${now}_${Math.random().toString(36).slice(2, 8)}`,
    characterId,
    createdAt: now,
    updatedAt: now,
    seed: theme,
    style: normalizeOfflineStyle(style),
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
  return line.length > 18 ? `${line.slice(0, 18)}…` : line;
}

const fill = (s: string, char: string, user: string) => s.replace(/\{\{char\}\}/gi, char).replace(/\{\{user\}\}/gi, user);

/** 寫夢的寫法：線下小說筆法的篇幅、筆法、內心／動作、人稱、分段，以及不代寫、少套話、口吻 */
/** 他知不知道這是夢：開場選的，這場夢內固定 */
export function dreamAwarenessLine(aware: boolean, name: string, odd = true): string {
  return aware
    ? `${name}心裡有數，知道眼前是什麼，所以可以比平常大膽、順著自己想做的去做。這只從他的舉動看得出來：整場最多用一個小動作或神情帶過一次，不說破；前文帶過就不再提，旁白也不解說。`
    : `對${name}來說，眼前的一切正在發生：他照著眼前的人和事反應，不追究原因。${odd ? "可以隱約覺得哪裡對不上、又說不上來，但不會因此停下來想通。" : ""}`;
}

/**
 * 夢的質感（Amber 要保留）：開場有對不上的地方、隱約覺得怪；之後不要每段重複。
 * 只列種類，不放具體例子，免得每場夢都照抄同一個。
 * 照這場抽到的程度：正常的不硬塞怪事、只有一處不對的就那一處、她給主題的照主題；稀奇古怪和舊的夢（沒抽過）照原本的寫法。
 */
export function dreamTextureRule(name: string, opening: boolean, basis: DreamBasis = {}, user = "使用者"): string {
  const link = "換場景時從上一段最後的狀態接過去，寫出兩人怎麼過去的，禁止沒有交代就跳到別的時間地點。";
  if (basis.seed) return `- **夢的質感**：照${user}寫的主題，主題怪才怪；主題沒寫到怪事就照正常的故事寫，禁止硬加不合邏輯的事。${opening ? "" : link}`;
  if (basis.oddness === "plain") {
    return opening
      ? `- **夢的質感**：這是一段正常的故事，開場就交代清楚誰在哪裡、正在做什麼，後面照因果往下走。禁止不合邏輯的事和無關的意象。`
      : `- **夢的質感**：照正常的故事往下寫，前後有因果。${link}禁止由你加進不合邏輯的事；${user}自己寫了怪事，就順著接。`;
  }
  if (basis.oddness === "one") {
    return opening
      ? `- **夢的質感**：照正常的故事寫，只有一處不對，開場就寫進具體的畫面；${name}可以隱約覺得哪裡怪，又說不上來。禁止再加別的怪事。`
      : `- **夢的質感**：照正常的故事往下寫，前文那一處不對還在，不要每段重提。${link}禁止由你再加別的怪事；${user}自己寫了怪事，就順著接。`;
  }
  return opening
    ? `- **夢的質感**：開場就有對不上的地方，從時間地點錯開相接、物件或空間不合常理、身體的感覺或記憶對不起來這幾種裡挑一兩樣，寫進具體的畫面；${name}可以隱約覺得哪裡怪，又說不上來。寫在開頭就好，後面不要每段重提。`
    : `- **夢的質感**：不可能的事照樣可以發生，也可以走到現在這裡到不了的地方；換場景時從上一段最後的狀態接過去，寫出兩人怎麼過去的，過去的方式可以不合常理，禁止沒有交代就跳到別的時間地點。開頭寫過的錯位感和${name}隱約覺得怪的心情，不要每段重提。`;
}

/** 說破的寫法一律不要：前文寫過也不延續。背景限制另外寫，用不會被抄進正文的說法。 */
export function dreamNoBreakRule(names: { char: string; user: string }): string {
  return `- **不說破**：旁白、內心、對白都不出現「現實」「這是夢」「像作夢」「虛幻」「醒來」這類字眼，不拿兩邊對比，也不為此感傷；前文如果寫過，從這一段起不要延續。${names.user}自己提起時，${names.char}順著回一句就帶過。`;
}

/** 夢就是夢：不提聊天、不引用原句、不跳出來解說。 */
export const DREAM_STORY_DREAMLIKE_RULES: readonly string[] = [
  "- 夢裡不提「聊天紀錄」「訊息」「前幾天的對話」，也不用『』或引號引用聊天裡說過的原句；畫面、物件和對白都照這場夢新寫。",
  "- 旁白不跳出來解說哪裡不合理、為什麼會這樣；照常寫下去，讓讀者自己感覺。",
];

/**
 * 寫一場夢的內心／動作側重：比線下那一行更具體（給比重和寫法），兩種寫出來要看得出差別。
 * 放在寫法最後，另外每一輪的最後一則訊息再提醒一次（世界書、角色卡都在前面，這一句離生成最近）。
 */
export const DREAM_STYLE_FOCUS: Record<OfflineStyle, string> = {
  inner: "- **這場夢側重內心**：鏡頭貼在{{char}}心裡，心理活動要佔全文一半左右：他當下在想什麼、想起什麼、想說卻沒說出口的話、想做又忍住的事、兩種情緒怎麼互相拉扯、他對自己的反應有什麼評價。每一個動作、每一句對白前後，都寫出他心裡的那一層（例如嘴上說的和心裡想的不一樣）。場景和光影只是點綴，夠交代在哪裡就好；上面「光影、聲音、溫度」那條在這場夢裡退到次要。",
  action: "- **這場夢側重看得見的**：以{{char}}的動作、表情、語氣、停頓、手邊的東西和場景變化為主，情緒從這些細節裡透出來；內心只佔一小部分（大約一兩成），用一兩句點到為止，不大段剖白。",
};

export function dreamStyleReminder(style: OfflineStyle, name: string, awake = false): string {
  // 醒來只有他一個人：不提對白
  if (awake) return normalizeOfflineStyle(style) === "inner"
    ? `（寫法提醒：這一段${name}獨處，側重內心：心理活動、沒說出口的念頭和情緒拉扯要佔一半左右，穿插在動作和感官裡。）`
    : `（寫法提醒：這一段${name}獨處，側重看得見的：動作、神情和場景為主，內心只用一兩句點到。）`;
  return normalizeOfflineStyle(style) === "inner"
    ? `（寫法提醒：這一段側重${name}的內心：心理活動、沒說出口的念頭和情緒拉扯要佔一半左右，每個動作與對白都帶出他心裡的那一層。）`
    : `（寫法提醒：這一段側重看得見的：動作、神情、語氣和場景為主，${name}的內心只用一兩句點到。）`;
}

/**
 * 每輪貼在最後的文筆提醒：世界書的文風規則離動筆的地方太遠，套話和前文的比喻還是會漏出來。
 * 只寫原則，不放例句（例句會被照抄）；醒來那段沒有夢裡進行中的事，只留文筆那兩句。
 */
export function dreamProseReminder(names: { char: string; user: string }, awake = false, house = false): string {
  return [
    "（文筆提醒：",
    // 內建文風已經寫過的不再送一份，只提醒照著寫
    ...(house ? [`- 照上面的【內建文風】寫，前文寫過的比喻、意象和${names.char}的職業、身體特徵，這一段不再拿出來講。`] : [
    "- 不用小說套話和 AI 腔；不用先否定再翻轉的句型，段落結尾不補一句點題或昇華，不用破折號製造停頓。",
    `- 前文用過的比喻、意象、形容，和${names.char}的職業、身體特徵，這一段不再拿出來講；每一段都要往下走，禁止換句話重說。`,
    ]),
    ...(awake ? [] : [`- 已經順著進行的事直接往下寫，${names.char}不反覆徵詢、不反覆猶豫；${names.user}說停或明顯抗拒時就停下來。`, "- 只寫眼前正在發生的事，不說破、不拿兩邊對比；前文這樣寫過也不延續。"]),
    "- 世界設定裡寫了文風規則就照著寫，跟這裡衝突時以世界設定為準。）",
  ].join("\n");
}

export function dreamStoryWritingRules(style: OfflineStyle, names: { char: string; user: string }, house = false): string[] {
  const rules = [
    lengthLimitText("dream")
      ? `- **篇幅**：${names.user}在主題或這一步寫明要多長、幾句，就照那個寫；沒有寫明，每輪寫${lengthLimitText("dream")}，分成幾個段落；不重複前文、不硬湊字數。`
      : "- **篇幅**：每輪以 1000 字左右為準，分成幾個段落，很重要的場面可以稍微超過一些；不重複前文、不硬湊字數。",
    ...OFFLINE_NOVEL_RULES,
    ...dreamStyleTokenText(style).split("\n"),
    ...OFFLINE_WRITING_RULES.slice(1),
    DREAM_STYLE_FOCUS[normalizeOfflineStyle(style)],
  ];
  return (house ? rules.map(mergeHouseProse).filter(Boolean) : rules).map(rule => fill(rule, names.char, names.user));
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
  const house = houseProse("dream", books);
  const merged = sendsHouseBase(books);
  const material = ctx.character ? dreamMaterialLines(ctx as DreamContext) : [];
  // 醒來那段照舊可以寫夢和現實；夢還在進行時，提示詞裡就不把兩邊擺在一起
  const awake = isWakeTurn(story, action);
  const names = { char: name, user: userName };
  const opened = story.turns.some(t => t.role === "char");
  const cast = normalizeDreamCast(story.cast);
  const basis: DreamBasis = { seed: story.seed, direction: normalizeDreamDirection(story.direction), oddness: normalizeDreamOddness(story.oddness), cast };
  // 正常的、只有一處不對的、照主題的：開頭那句不先說「什麼都可能發生」
  const loose = !basis.seed && (!basis.oddness || basis.oddness === "wild");
  const direction = awake ? [] : [dreamDirectionLines(basis, names), dreamOddnessLines(basis, names), dreamCastLines(basis, names)].filter(lines => lines.length).flatMap((lines, i) => (i ? ["", ...lines] : lines));
  // 進行到一半的舊夢沒有方向：照前文寫，不拿別場來要求它換
  const recentDreams = awake || (opened && !basis.seed && !basis.direction) ? [] : ctx.recentDreams ?? [];
  const system = [
    ...(awake
      ? [`你是「${name}」。你剛做完一場夢，夢裡有${userName}。那只是一場夢：現實什麼都沒有改變，也不必解釋夢的邏輯。`]
      : [
          `你是「${name}」。你要寫的是一場夢，${userName}也在裡面。這裡有自己的道理：隔得再遠的人也可以面對面，${loose ? `${opened ? "時間和地點可以用不合常理的方式相接，但前後的動作要連得起來" : "時間和地點可以隨意相接"}，平常不可能的事照樣會發生，而且不必解釋。` : "而且不必解釋；時間、地點和前後的動作要連得起來。"}`,
          dreamAwarenessLine(story.aware === true, name, loose || basis.oddness === "one"),
        ]),
    `請以「${name}」的內心與你們的關係，用小說的筆法把這場夢一段一段寫下去。`,
    ...(realWorld ? ["", ...(awake ? [] : ["（下面這段只是給你的背景說明，不要寫進正文）"]), realWorld] : []),
    ...(material.length ? ["", ...material] : []),
    ...(direction.length ? ["", ...direction] : []),
    ...(recentDreams.length ? ["", ...recentDreams] : []),
    "",
    PLAIN_TALK_RULE,
    ...(house ? ["", house] : []),
    "",
    "寫法：",
    ...dreamStoryWritingRules(story.style, { char: name, user: userName }, merged),
    ...(awake ? [] : [dreamTextureRule(name, !opened, basis, userName), dreamNoBreakRule(names)]),
    awake
      ? `- 人物、關係和身分照上面的設定；禁止編造${userName}以前做過或說過的事，也禁止把夢裡的情節當成你們有過的共同經歷。`
      : dreamIdentityRule(basis, names),
    ...(material.length ? [] : [`- ${dreamNoQuoteRule(userName, dreamChatUse(story))}`]),
    ...DREAM_STORY_DREAMLIKE_RULES,
    "",
    "只輸出這一段夢的正文：台灣繁體中文，不要標題、標籤、程式碼區塊或任何說明。",
  ].join("\n");

  const opening = story.seed
    ? `這場夢的主題或開頭：${story.seed}\n請從這裡開始寫這場夢。`
    : basis.direction
      ? `讓這場夢自己開始，方向是「${dreamDirectionLabel(basis.direction)}」，${userName}也在裡面。`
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
    ...dreamWakeRules({ char: name, user: userName }, story.aware === true, cast, true, ctx.lastWake),
    "- 筆法照上面的寫法（內心／動作側重、人稱、分段），但篇幅改照這裡說的長短。",
    "只輸出醒來這一段的正文。",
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
  const join = written.length ? storyJoinNote(written[written.length - 1]) : "";
  const withNotes = (...parts: string[]) => parts.filter(Boolean).join("\n\n");

  if (action.kind === "user") {
    const step = `${userName}：${action.text.trim()}\n接著${userName}這一步，寫${name}的反應和接下來的發展；不要替${userName}再多寫言行。`;
    const content = withNotes(used, join, written.length ? `${step}\n${storyFollowNote(names)}` : step);
    if (messages[messages.length - 1].role === "user") messages[messages.length - 1].content += `\n${content}`;
    else messages.push({ role: "user", content });
  } else if (action.kind === "wake") {
    const content = wakeInstruction(used);
    if (messages[messages.length - 1].role === "user") messages[messages.length - 1].content += `\n${content}`;
    else messages.push({ role: "user", content });
  } else if (action.kind === "resume") {
    const lastChar = [...story.turns].reverse().find(t => t.role === "char" || t.role === "wake");
    messages.push({ role: "user", content: `${llmResumeInstruction(lastChar?.text ?? "")}${lastChar?.role === "wake" ? `\n醒來這一整段（含已經寫好的）的長短照上面說的：${ctx.userName}寫明了就照${ctx.userName}的，沒寫明才總共 ${dreamWakeLengthText()}。` : ""}` });
  } else if (action.kind === "continue" && story.turns.length > 0) {
    // 最後連續幾段都是角色寫的＝她連續幾次沒打字
    let streak = 0;
    while (streak < story.turns.length && story.turns[story.turns.length - 1 - streak].role === "char") streak += 1;
    messages.push({ role: "user", content: withNotes("繼續這場夢，往下一步走。", used, join, storyAdvanceNote(names, Math.max(1, streak))) });
  }
  // 側重提醒放在最後一則（離生成最近，世界書與角色卡的寫作指示都在前面）
  const last = messages[messages.length - 1];
  const reminder = [awake ? "" : dreamDirectionReminder(basis, opened), merged ? mergeHouseProse(dreamStyleReminder(story.style, name, awake)) : dreamStyleReminder(story.style, name, awake), dreamProseReminder(names, awake, merged), toneRule()].filter(Boolean).join("\n");
  if (last.role === "user") last.content += `\n${reminder}`;
  else messages.push({ role: "user", content: reminder });
  return messages;
}

/** 去掉思考段、<content> 外框與程式碼區塊 */
export function cleanDreamStoryOutput(raw: string): string {
  let text = String(raw ?? "").replace(/\r/g, "");
  text = text.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "");
  const content = /<content>([\s\S]*?)(?:<\/content>|$)/i.exec(text);
  if (content) text = content[1];
  return text.replace(/```[a-zA-Z]*/g, "").trim();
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
  // 世界書關鍵字也比對這場夢正在寫的內容
  const dreamScan = [story.seed, ...story.turns.slice(-4).map(t => t.text), action.kind === "user" ? action.text : ""].filter(Boolean).join("\n");
  const ctx = await loadDreamContext(story.characterId, dreamScan, { direction: story.direction, shadow: story.shadow, before: story.createdAt });
  // 接著寫照按下「醒來」那時的狀態；以前沒存的，用那一段寫下的時間推
  const wakingResume = action.kind === "resume" && lastTurn?.role === "wake";
  const wakeReality = wakingResume && lastTurn.reality !== undefined
    ? lastTurn.reality
    : action.kind === "wake" || wakingResume
      ? buildDreamWakeReality({ characterId: story.characterId, name: ctx.name, userName: ctx.userName, timeZone: ctx.character.timeZone, ...(wakingResume ? { now: new Date(lastTurn.at) } : {}) })
      : undefined;
  const messages = buildDreamStoryMessages({ ...ctx, wakeReality, recentDreams: recentDreamLines(story.characterId, story), ...(action.kind === "wake" || wakingResume ? { lastWake: lastDreamWake(story.characterId, story) } : {}) }, story, action);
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
  const cut = dreamCutReason(result.finishReason);

  const now = Date.now();
  // 寫的時候刪掉了就不寫回來；這段時間改過的字、多出來的段落照存著的
  await kvReload(DREAM_STORIES_KEY);
  const stored = loadDreamStories().find(s => s.id === story.id);
  if (before && !stored) throw new Error(DREAM_GONE);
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
