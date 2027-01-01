// lib/dream-theatre.ts — 夢境劇場：偷看角色一場已經忘掉的夢。
// 一次模型呼叫，輸出固定的「行首標籤」純文字，再由寬鬆的解析器拆成片段。
// API／使用者身分／記憶的取法照 threads-reply-engine；只存本機，進備份（記憶模組）。
import { clipText } from "./clip-text";
import { toneAfter, toneRule } from "./tone-rule";
import { assertCharacterHere } from "./gone";
import { plainTalkAndRested } from "./rested-topics";
import { quietFor } from "./rested-text";
import { withBodyNumbers } from "./plain-talk";
import { houseProse, titledProse } from "./house-prose";
import { foldProseInline } from "./prompt-fold";
import { bansThoughts, DEFAULT_DREAM_STYLE, DREAM_STYLE_FOCUS, DREAM_WAKE_STYLE_FOCUS, type DreamStyle } from "./style-texts";
import { appWorldBooks, recentPrivateChat, recentPrivateChatLines } from "./app-character-context";
import { keepUnreadableSave, unreadableRows } from "./keep-unreadable";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { isPinsDigestEntry, retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { recallForPreview, type PromptPreview, type RecallMemories } from "./prompt-preview-recall";
import { loadMemoryConfig } from "./memory-storage";
import { buildMoodPromptLine } from "./mood-tracker";
import { buildAppRealWorldBlock, buildHomesLine, resolveAiSelfModelName } from "./real-world/prompt";
import { whoseFactRule } from "./writing-habits";
import { loadApiConfigs, loadBindingConfig, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { buildRelationshipLine } from "./real-world/relationship";
import { buildAppWorldSetting } from "./app-character-context";
import { buildDreamWakeReality, DREAM_PEEK_WAKE_MAX_CHARS, dreamWakeRules } from "./dream-wake";
import { fillCardNames } from "./user-macro";
import { loadCharacterWorldGroups } from "./character-world-storage";
import { LLM_CUT_MESSAGES, llmCutReason } from "./llm-cut";
import { DREAMS_KEY, dreamCastLines, dreamOddnessLines, dreamDirectionLabel, dreamDirectionLines, dreamIdentityRule, drawDreamPlan, dreamChatUse, lastDreamWake, recentDreamLines, type DreamCast, type DreamChatUse, type DreamDirection, type DreamOddness, type DreamPlan } from "./dream-variety";
import { BOUND_API_GONE_MESSAGE, NO_API_MESSAGE } from "./provider-error-text";

export { DREAMS_KEY };
export const DREAMS_UPDATED_EVENT = "float-dreams-updated";
registerKvMigration(DREAMS_KEY);

export const DREAM_MAX_SAVED = 60;
const MAX_FRAGMENTS = 20;
const MIN_FRAGMENTS = 3;
const MAX_POEM_LINES = 4;
const MAX_LINE_CHARS = 60;
export const DREAM_FAIL_MESSAGE = "這場夢沒抓住，再試一次";

export type DreamFragmentType = "poem" | "subtitle" | "memory" | "blank";

export type DreamFragment = {
  type: DreamFragmentType;
  /** 拼貼詩：數行；字幕／記憶：一行；留白：空陣列 */
  lines: string[];
  /** 電影字幕的說話者（可無） */
  speaker?: string;
};

export type DreamWake = { label: string; line: string };

export type Dream = {
  id: string;
  characterId: string;
  createdAt: number;
  fragments: DreamFragment[];
  wake: DreamWake;
  /** 夢結束後他在現實裡醒來的那一段（舊的夢沒有） */
  wakeStory?: string;
  /** 偷看時選的寫法（舊的夢沒有） */
  style?: DreamStyle;
  /** 程式替這場夢抽的方向（舊的夢沒有） */
  direction?: DreamDirection;
  /** 這場有「白天的影子」：帶了幾句最近的私聊，只能一閃而過 */
  shadow?: true;
  /** 這場有多怪、夢裡的其他人：跟方向一起抽（舊的夢沒有） */
  oddness?: DreamOddness;
  cast?: DreamCast;
};

/** 偷看一場夢選的寫法：字跟寫一場夢同一份。內心多一句片段裡怎麼標 */
export const DREAM_PEEK_STYLE_FOCUS: Record<DreamStyle, string[]> = {
  inner: [DREAM_STYLE_FOCUS.inner, "- 念頭寫成【字幕】，用（ ）包住。動作和對白已經看得出來的心思，禁止再用內心話說一遍。片段和醒來那段都一樣。"],
  action: [DREAM_STYLE_FOCUS.action],
  hazy: [DREAM_STYLE_FOCUS.hazy],
};

/** 模型沒寫心情時：不替他判斷是哪一種 */
const DEFAULT_WAKE: DreamWake = { label: "說不上來", line: "醒來時，什麼都記不清了。" };

const TAGS: Record<string, DreamFragmentType | "wake" | "wakeStory"> = {
  詩: "poem",
  拼貼詩: "poem",
  字幕: "subtitle",
  電影字幕: "subtitle",
  記憶: "memory",
  碎片記憶: "memory",
  留白: "blank",
  醒來: "wake",
  情緒: "wake",
  醒來後: "wakeStory",
};

const clip = (s: string, n = MAX_LINE_CHARS) => (s.length > n ? `${clipText(s, n)}…` : s);

const TAG_LINE = new RegExp(`^[【\\[]\\s*(${Object.keys(TAGS).join("|")})\\s*[】\\]]`);
const SENTENCE_END = /[。！？!?…」』）)]$/;

/** 逐行拆標籤，不判斷夠不夠一場夢 */
function collectDream(raw: string): { fragments: DreamFragment[]; wake: DreamWake | null; wakeLines: string[] | null } {
  const text = String(raw ?? "").replace(/\r/g, "").replace(/```[a-zA-Z]*/g, "");
  const fragments: DreamFragment[] = [];
  let wake: DreamWake | null = null;
  let current: DreamFragment | null = null;
  // 【醒來後】之後的每一行都是醒來那段小說
  let wakeLines: string[] | null = null;

  const finishCurrent = () => {
    if (current && (current.type === "blank" || current.lines.length > 0)) fragments.push(current);
    current = null;
  };

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (wakeLines) {
      if (/^[【\[]\s*(醒來|情緒)\s*[】\]]/.test(line) && !wake) {
        // 情緒標籤寫在醒來段之後也收
      } else {
        wakeLines.push(line);
        continue;
      }
    }
    const m = /^[【\[]\s*([^】\]\s]{1,6})\s*[】\]]\s*[:：]?\s*(.*)$/.exec(line);
    const kind = m ? TAGS[m[1]] : undefined;
    if (m && kind) {
      finishCurrent();
      const body = m[2].trim();
      if (kind === "wakeStory") {
        wakeLines = body ? [body] : [];
        continue;
      }
      if (kind === "wake") {
        const parts = body.split(/[｜|]/);
        const label = (parts[0] ?? "").trim().replace(/^[「『]|[」』]$/g, "");
        const sentence = parts.slice(1).join("｜").trim();
        if (label) wake = { label: clip(label, 8), line: clip(sentence || DEFAULT_WAKE.line, 80) };
        continue;
      }
      if (kind === "blank") {
        current = { type: "blank", lines: [] };
      } else if (kind === "poem") {
        current = { type: "poem", lines: body.split(/[／/｜|]/).map(s => s.trim()).filter(Boolean) };
      } else if (kind === "subtitle") {
        const sp = /^([^：:「『]{1,10})[:：]\s*(.+)$/.exec(body);
        // 「12:30，門開了」是時間，不是名字
        const clock = /^[^：:]*\d[:：]\d/.test(body);
        current = sp && !clock ? { type: "subtitle", lines: [sp[2].trim()], speaker: sp[1].trim() } : { type: "subtitle", lines: body ? [body] : [] };
      } else {
        current = { type: "memory", lines: body ? [body] : [] };
      }
      continue;
    }
    if (m && !kind) continue; // 未知標籤行：忽略
    // 沒有標籤的續行：併進前一個片段（詩變下一行，其餘接在同一行）
    if (current && current.type !== "blank") {
      if (current.type === "poem") current.lines.push(line);
      else if (current.lines.length) current.lines[0] = `${current.lines[0]} ${line}`;
      else current.lines.push(line);
    }
  }
  finishCurrent();
  return { fragments, wake, wakeLines };
}

const tidyFragments = (fragments: DreamFragment[], max = MAX_FRAGMENTS) => fragments.slice(0, max).map(f => ({
  ...f,
  lines: f.lines.slice(0, f.type === "poem" ? MAX_POEM_LINES : 1).map(l => clip(l)),
}));

/**
 * 解析模型輸出；可用片段不足 3 個就丟出友善錯誤。
 * cut：這次回覆中途停了。斷在片段就拿掉那半個（unfinished，之後補收尾），斷在醒來那段就停在最後一個完整的句子。
 * moodMissing：沒有寫完整的心情，wake 是不下判斷的預設。
 */
export function parseDreamOutput(raw: string, cut = false): { fragments: DreamFragment[]; wake: DreamWake; wakeStory?: string; moodMissing?: true; unfinished?: true } {
  const { fragments, wake: written, wakeLines } = collectDream(raw);
  // 斷在心情那一行：那一行可能只有一半，不採用
  const wake = cut && !wakeLines ? null : written;
  const last = fragments[fragments.length - 1];
  // 沒說斷掉，但醒來什麼都沒有、最後一句也沒有收住：一樣當成沒寫完
  const stopped = !written && !wakeLines && (cut || Boolean(last && last.type !== "blank" && !SENTENCE_END.test(last.lines[last.lines.length - 1])));
  const whole = stopped ? fragments.slice(0, -1) : fragments;
  const enough = whole.filter(f => f.type !== "blank").length >= MIN_FRAGMENTS;
  const cleaned = tidyFragments(enough || cut ? whole : fragments);
  // 留白是演出的一部分，但只有留白不算一場夢
  if (cleaned.filter(f => f.type !== "blank").length < MIN_FRAGMENTS) throw new Error(DREAM_FAIL_MESSAGE);
  const wakeStory = cleanWakeStory(wakeLines?.join("\n") ?? "", cut);
  return { fragments: cleaned, wake: wake ?? DEFAULT_WAKE, ...(wakeStory ? { wakeStory } : {}), ...(wake ? {} : { moodMissing: true as const }), ...(stopped ? { unfinished: true as const } : {}) };
}

/**
 * 醒來段落：去掉思考段與程式碼區塊，太短（不成一段）就當沒有，短但有寫完就留；太長截在句號。
 * 又回了一次整場夢的格式時，只取【醒來後】後面的正文；認不出正文就當沒有，標籤不會播出來。
 */
export function cleanWakeStory(raw: string, cut = false): string {
  let text = String(raw ?? "").replace(/\r/g, "").replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "").replace(/```[a-zA-Z]*/g, "").trim();
  // 還在思考就被切斷：沒收尾的思考不是正文（寫完了只是忘了收尾、後面有【醒來後】的照取）
  if (cut || !/[【\[]\s*醒來後\s*[】\]]/.test(text)) text = text.replace(/<think(?:ing)?>[\s\S]*$/i, "").trim();
  const marks = [...text.matchAll(/[【\[]\s*醒來後\s*[】\]]\s*[:：]?/g)];
  const mark = marks[marks.length - 1];
  if (mark) text = text.slice(mark.index + mark[0].length);
  const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
  const tagOf = (line: string) => TAGS[TAG_LINE.exec(line)?.[1] ?? ""];
  if (!mark && lines.some(l => tagOf(l) && tagOf(l) !== "wake")) return "";
  text = lines.filter(l => !tagOf(l)).join("\n");
  if (cut && !SENTENCE_END.test(text)) text = text.replace(/[^。！？!?…」』）)]*$/, "");
  const length = text.replace(/\s/g, "").length;
  if (length < 20 || (length < 60 && !SENTENCE_END.test(text))) return "";
  const limit = Math.round(DREAM_PEEK_WAKE_MAX_CHARS * 1.6);
  if (text.length > limit) {
    const cut = clipText(text, limit);
    const end = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("」"), cut.lastIndexOf("！"), cut.lastIndexOf("？"));
    text = end > limit * 0.6 ? cut.slice(0, end + 1) : `${cut}…`;
  }
  return text;
}

const isDream = (d: unknown): d is Dream => Boolean(d) && Array.isArray((d as Dream).fragments) && Boolean((d as Dream).wake);

export function loadDreams(): Dream[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(DREAMS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) return parsed.filter(isDream);
  } catch { /* 下面把原文留一份 */ }
  // 讀不懂：原文另外留著，之後存新的夢才不會蓋掉
  keepUnreadableSave(DREAMS_KEY);
  return [];
}

function saveDreams(dreams: Dream[]): void {
  // 讀不懂的那幾場原樣留著
  const kept = unreadableRows(kvGet(DREAMS_KEY), parsed => parsed, isDream);
  kvSet(DREAMS_KEY, JSON.stringify([...dreams.slice(0, DREAM_MAX_SAVED), ...kept]));
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(DREAMS_UPDATED_EVENT));
}

export function deleteDream(id: string): void {
  saveDreams(loadDreams().filter(d => d.id !== id));
}

/** 單場夢的播放時長（毫秒）：留白約 2 秒，其餘依字數 2.5～4 秒。 */
export function dreamFragmentDuration(f: DreamFragment): number {
  if (f.type === "blank") return 2000;
  const chars = f.lines.join("").length;
  return Math.max(2500, Math.min(4000, 2200 + chars * 80));
}

const NO_QUOTE = "禁止照抄聊天裡的原句（連續八個字以上相同就算照抄，用『』或引號引用也算），禁止把聊天重演一遍，也不提「聊天紀錄」「訊息」「前幾天的對話」；畫面、物件和對白都照這場夢新寫。";
/** 偷看與寫夢共用：抽到「最近的回憶」才圍著聊過的事；其他的夢，記憶只用來認得他是誰，不是題目。都不照抄原句。 */
export const dreamNoQuoteRule = (userName: string, use?: DreamChatUse) => use === "memory"
  ? `上面的私聊和記憶是這場夢的素材：只挑一件最近真的發生過的事，寫成夢裡的一段故事，細節可以變。${NO_QUOTE}`
  : `上面的資料和記憶只用來知道你是誰、怎麼對${userName}。禁止拿你們聊過的事、記憶裡的事當整場的主題或情節（${userName}自己寫進夢裡的除外）。${NO_QUOTE}`;
/** 白天的影子：最後幾句私聊，只准一閃而過 */
const DREAM_SHADOW_RULE = "這幾句只是白天留下的影子：整場最多化成一個一閃而過的物件或畫面，出現過就不再提，也可以不用。禁止變成主題、劇情或對白。";
const SHADOW_MESSAGES = 4;
const SHADOW_CHARS = 60;

const normQuote = (s: string) => s.replace(/[\s\p{P}\p{S}]/gu, "");

const QUOTE_RUN = 8;
/** 夢裡這段是不是照抄了最近私聊：跟某一則連續八個字以上相同就算，只改了句尾也算。 */
export function quotesRecentChat(text: string, recent: string): boolean {
  const body = normQuote(text);
  for (const line of recent.split("\n")) {
    const said = normQuote(line.replace(/^[^：]{1,20}：/, ""));
    for (let i = 0; i + QUOTE_RUN <= said.length; i += 1) if (body.includes(said.slice(i, i + QUOTE_RUN))) return true;
  }
  return false;
}
/** 拿掉照抄私聊的句子（引號裡的整句話算在同一句），其餘照留 */
export function dropQuotedSentences(text: string, recent: string): string {
  const sentences = text.match(/(?:「[^」\n]*」|『[^』\n]*』|[^。！？!?\n])+[。！？!?…]*|\n/g) ?? [];
  return sentences.filter(s => !quotesRecentChat(s, recent)).join("");
}

/**
 * 夢境劇場讀的世界書：夢境劇場自己的 App 綁定；沒另外設定就沿用棲所（棲所沒另綁就是角色預設，再沒有就是全域），
 * 停用的不讀、只在「其他 App」場合用的才算；常駐條目照勾選的觸發機率，關鍵字條目只比對兩人名字、夢的主題與這場夢寫過的內容（不比對記憶、私聊）。
 */
export function buildDreamWorldSetting(characterId: string, scanText: string, names: { char: string; user: string }, segments: readonly string[] = []): string {
  // 條目自己設了「看最近幾則」：在夢裡一段算一則；偷看沒有段落，照原本比對全部
  return buildAppWorldSetting(characterId, "dreams", scanText, names, { chain: true, ...(segments.length ? { recent: (depth: number) => segments.slice(-depth).join("\n") } : {}) });
}

/** 他認識的人：設定過的角色關係，只取名字和關係；沒設定就是空的 */
export function dreamKnownPeople(characterId: string): Array<{ name: string; relation: string }> {
  const nameOf = new Map(loadCharacters().map(c => [c.id, c.name?.trim() ?? ""]));
  const people = new Map<string, { name: string; relation: string }>();
  for (const group of loadCharacterWorldGroups()) {
    for (const { fromCharacterId: from, toCharacterId: to, label } of group.relations) {
      if (from !== characterId && to !== characterId) continue;
      const other = from === characterId ? to : from;
      const [name, fromName, toName] = [nameOf.get(other), nameOf.get(from), nameOf.get(to)];
      if (!name || !fromName || !toName) continue;
      const line = `${fromName}是${toName}的${label}`;
      const known = people.get(other);
      people.set(other, { name, relation: known ? `${known.relation}、${line}` : line });
    }
  }
  return [...people.values()];
}

/** 這個角色最近有沒有私聊（沒有就不抽「最近的回憶」與影子） */
export function hasRecentPrivateChat(characterId: string): boolean {
  // 跟真的取材同一套條件：只剩工具紀錄、撤回的不算聊過
  return recentPrivateChat(characterId, { char: "角色", user: "使用者" }, 1).length > 0;
}

/** 偷看與寫夢共用的素材：角色卡、身分、核心記憶、關係、世界書、現實世界。只讀，不寫任何東西；最近的私聊照 source 決定放不放。 */
export type DreamContext = Awaited<ReturnType<typeof loadDreamContext>>;
/**
 * extraScan：寫一場夢時正在寫的內容（主題、最近幾段、她這一步），只拿去比對世界書關鍵字。
 * source：這場夢抽到的方向與影子；before＝夢開始的時間，之後才聊的不帶進來，每一輪看到的才一樣。
 */
export async function loadDreamContext(characterId: string, extraScan = "", source: DreamPlan & { before?: number; /** 寫到現在的每一段（含她這一步） */ segments?: readonly string[]; /** 會寫到醒來之後：兩人住哪裡也拿去比對 */ atHome?: boolean } = {}, /** 提示詞檢視用不花錢的那份 */ recall: RecallMemories = retrieveMemoriesForPrompt) {
  const character = loadCharacters().find(c => c.id === characterId);
  if (!character) throw new Error("找不到這個角色。");

  const slot = resolveBinding(loadBindingConfig(), character.id, "chat");
  if (!slot.apiConfigId) throw new Error(NO_API_MESSAGE);
  const apiConfig = loadApiConfigs().find(c => c.id === slot.apiConfigId);
  if (!apiConfig) throw new Error(BOUND_API_GONE_MESSAGE);

  // 跟私聊同一套：聊天沒另選身分時用預設身分（以前只認聊天綁定的身分，沒綁就寫「使用者」，記憶裡卻是她的名字）
  const identity = resolveUserIdentity(character.id, "chat") ?? undefined;
  const userName = identity?.name?.trim() || "使用者";
  const name = character.name?.trim() || "角色";

  const chatUse = dreamChatUse(source);
  const lines = { char: name, user: userName };
  const said = (count: number, max: number) => recentPrivateChatLines(character.id, lines, count, max, source.before);
  // 收到夢之後拿來挑掉照抄的片段（quotesRecentChat）；送給模型的是下面的 chat
  const recentMessages = recentPrivateChat(character.id, lines, 20, 400, source.before);
  const recent = said(20, 200);
  const chat = chatUse === "memory" ? recent : chatUse === "shadow" ? said(SHADOW_MESSAGES, SHADOW_CHARS) : "";

  // 想起的長期記憶和「近期要記得」都是聊過的事：抽到「最近的回憶」才帶，不然每場夢都會繞著它們轉
  const memoryConfig = loadMemoryConfig();
  let coreText = "";
  let longTermText = "";
  try {
    const recallHistory = recentMessages.map(m => ({ role: m.role, content: m.text }));
    const [core, longTerm] = await Promise.all([
      retrieveCoreMemoriesForPrompt(character.id, memoryConfig),
      chatUse === "memory" && recent ? recall(character.id, recent.slice(-300), memoryConfig, { history: recallHistory, participantNames: [name, userName] }) : [],
    ]);
    coreText = formatCoreMemories(chatUse === "memory" ? core : core.filter(entry => !isPinsDigestEntry(entry)));
    longTermText = formatLongTermMemories(longTerm);
  } catch {
    // 記憶讀不到不擋生成
  }

  const identityLines = identity
    ? [
        `名字：${userName}`,
        identity.gender ? `性別：${identity.gender}` : "",
        identity.age ? `年齡：${identity.age}` : "",
        identity.occupation ? `職業：${identity.occupation}` : "",
        identity.bio ? `簡介：${identity.bio}` : "",
        identity.customSettings?.trim() ? `其他：${identity.customSettings.trim()}` : "",
      ].filter(Boolean)
    : [];
  // 「情緒要和你們的關係一致」：把設定的關係寫出來（只要關係，見面規則跟夢無關）
  let relation = "";
  try { relation = buildRelationshipLine(character.id, userName).replace(/照這個關係互動。$/, "").trim(); } catch { /* 沒設關係不擋 */ }
  const mood = buildMoodPromptLine(character.id);
  // 兩個人各自住哪裡。寫到醒來時地名也拿去比對世界書：那邊寫得清楚、但要提到地名才會帶進來
  const homes = buildHomesLine(character.id, name, userName);
  // 世界設定：關鍵字只比對這場夢的主題和寫過的內容（帶兩人名字，用角色名當鍵的條目也會中）。核心記憶、長期記憶、私聊都不掃，不然會拉進一堆無關的條目
  const worldSetting = buildDreamWorldSetting(character.id, [name, userName, source.atHome ? homes : "", extraScan].filter(Boolean).join("\n"), { char: name, user: userName }, source.segments?.length ? source.segments : []);

  // 現實世界（世界觀、所在地、天氣；本體角色的身分說明也在裡面）
  const realWorld = buildAppRealWorldBlock({
    characterId: character.id,
    characterName: name,
    characterTimeZone: character.timeZone,
    userName,
    modelName: resolveAiSelfModelName(character.id) || apiConfig.defaultModel,
    // 夢境是想像：本體角色不套本體規則，改說明這是一起想像的
    imaginative: true,
  });
  return { character, apiConfig, name, userName, identity, identityLines, recent, chat: quietFor(character.id)(chat), chatUse, coreText, longTermText, relation, mood, homes, worldSetting, realWorld };
}

/** 角色卡、世界書、身分、關係、記憶：偷看與寫夢的提示詞共用這一段。私聊只有「最近的回憶」和「白天的影子」才放；跟著私聊走的心情只給醒來那段。 */
export function dreamMaterialLines(ctx: Awaited<ReturnType<typeof loadDreamContext>>): string[] {
  const { character, userName, identityLines, relation, homes, coreText, longTermText, chat, chatUse, worldSetting } = ctx;
  return [
    `【你的角色設定】\n${fillCardNames(character.persona, ctx.name, userName).trim() || "（暫無）"}`,
    ...(character.personality?.trim() ? ["", `【性格】\n${fillCardNames(character.personality, ctx.name, userName).trim()}`] : []),
    ...(worldSetting ? ["", `【世界設定（參考）】\n${worldSetting}`] : []),
    ...(identityLines.length ? ["", `【${userName}的資料】\n${identityLines.join("\n")}`] : []),
    ...(relation ? ["", relation] : []),
    ...(homes ? ["", `【平常各自住的地方】\n${homes}。夢裡另外定了地方就照夢裡的。`] : []),
    ...(coreText ? ["", `【你對${userName}的核心記憶】\n${coreText}`] : []),
    ...(longTermText ? ["", `【相關記憶】\n${longTermText}`] : []),
    ...(chat && chatUse === "memory" ? ["", `【最近的私聊】\n${chat}`] : []),
    "",
    dreamNoQuoteRule(userName, chatUse),
    ...(chat && chatUse === "shadow" ? ["", `【白天的影子】\n${chat}`, DREAM_SHADOW_RULE] : []),
  ];
}

const drawPeekPlan = (characterId: string) => drawDreamPlan(characterId, { hasChat: hasRecentPrivateChat(characterId), known: dreamKnownPeople(characterId) });

/** 組「偷看一場夢」要送的內容：真的送出和提示詞檢視都用這一份 */
async function buildDreamRequest(characterId: string, style: DreamStyle, plan: DreamPlan, recall?: RecallMemories) {
  const direction = plan.direction!;
  const remembering = direction === "memory";
  const ctx = await loadDreamContext(characterId, "", { ...plan, atHome: true }, recall);
  const { character, apiConfig, name, userName, realWorld } = ctx;
  const wakeReality = buildDreamWakeReality({ characterId: character.id, name, userName, timeZone: character.timeZone });
  const names = { char: name, user: userName };
  const house = titledProse(foldProseInline(withBodyNumbers(houseProse("dream", appWorldBooks(characterId, "dreams"), { scenes: ["other_apps"], noThoughts: bansThoughts(DREAM_STYLE_FOCUS[style]) })), Boolean(toneRule())));
  // alone：另外補寫的那次請求沒有前面那些共用的禁止，自己帶
  const planLines = (alone = false) => [...dreamDirectionLines(plan, names, { alone }), "", ...dreamOddnessLines(plan, names), "", ...dreamCastLines(plan, names)];
  const recentDreams = recentDreamLines(character.id);
  const wakeRules = (alone = false) => [
    ...(wakeReality ? [wakeReality, ""] : []),
    ...(ctx.mood ? [ctx.mood, ""] : []),
    ...dreamWakeRules({ char: name, user: userName }, false, plan.cast, false, lastDreamWake(character.id), alone, bansThoughts(DREAM_STYLE_FOCUS[style])),
    "- 用小說筆法，貼近你的性格；這段不受上面「不要說夢裡、我夢到」的限制，可以寫他意識到那是一場夢。",
    // 整場一起寫時最後一則講過；另外補寫的那次請求沒有，自己帶
    ...(alone && DREAM_WAKE_STYLE_FOCUS[style] ? [DREAM_WAKE_STYLE_FOCUS[style]] : []),
  ];
  const systemPrompt = [
    `你是「${name}」。你剛做了一場夢，醒來就忘了，現在${userName}偷偷看到了這場夢的殘影。請以「${name}」${bansThoughts(DREAM_STYLE_FOCUS[style]) ? "當下的表現" : "的內心"}與你們的關係，寫出這場夢。`,
    ...(realWorld ? ["", realWorld] : []),
    "",
    ...dreamMaterialLines(ctx),
    "",
    plainTalkAndRested(character.id, userName),
    ...(house ? ["", house] : []),
    "",
    ...planLines(),
    ...(recentDreams.length ? ["", ...recentDreams] : []),
    "",
    "輸出格式（純文字，一行一個片段，每行以標籤開頭，不要 JSON、不要程式碼區塊、不要多餘說明）：",
    "【字幕】故事的主體，六十字以內：一句敘述（旁白，不寫名字），講這場夢裡正在發生的事；或一句對白，寫成「名字：話」，說的是夢裡那個人會說的話",
    "【詩】需要才用：一到四句短句，句與句之間用「／」隔開；意象出自這場夢的方向，接得上前後的故事",
    remembering
      ? "【記憶】需要才用：夢裡想起的一個畫面，出自這場夢圍著的那一件事，接得上前後的故事"
      : "【記憶】需要才用：夢裡那個人想起的一個畫面，照這場夢的方向新編，屬於這場夢的世界、身分和年代，接得上前後的故事；禁止從上面的記憶或你們聊過的事取材",
    "【留白】什麼都沒有的一拍，後面不加文字",
    "片段寫完後一行：【醒來】情緒標籤｜一句話（標籤四字以內；這句只寫這場夢留下的心情，禁止提到你們聊過的內容）",
    "最後：【醒來後】單獨一行，下面接一段小說，寫夢結束後你在現實裡醒來（這段不用標籤，可以分段）。",
    "",
    "要求：",
    "- 共 12 到 18 個片段，有開場、發展、轉折、醒來前的收尾；以【字幕】的敘述和對白為主，照順序連起來讀就是這場夢的故事；【詩】和【記憶】可以沒有，禁止各超過兩個；留白一到三次",
    "- 所有片段都在同一場夢裡；怪不怪、怪到哪裡，照上面【這場夢有多怪】",
    dreamIdentityRule({ direction }, names),
    "- 全部用台灣繁體中文；旁白不要說「夢裡」「我夢到」，也不跳出來解說夢不合邏輯",
    "",
    "【醒來後】那段的寫法（下面的時間、日程、所在地和心情只給這一段用，禁止寫進夢的片段）：",
    ...wakeRules(),
  ].join("\n");

  const messages = [
      { role: "system" as const, content: systemPrompt },
      // 選的寫法放在最後一則，離輸出最近；整包只講這一次
      { role: "user" as const, content: toneAfter([
        `請寫出${name}剛忘掉的那場夢，方向是「${dreamDirectionLabel(direction)}」，每個片段都照這個方向。`,
        ...DREAM_PEEK_STYLE_FOCUS[style],
        whoseFactRule(name, userName, "夢的方向另外定了世界、身分的，以夢為準"),
      ].join("\n")) },
  ];
  return { ctx, messages, wakeRules, planLines, house, names };
}

/** 提示詞檢視：方向另外抽一次，只看不存，跟下一場真的夢抽到的不會一樣 */
export async function previewDreamPrompt(characterId: string, style: DreamStyle = DEFAULT_DREAM_STYLE): Promise<PromptPreview> {
  const { ctx, messages } = await buildDreamRequest(characterId, style, drawPeekPlan(characterId), recallForPreview);
  return { messages, characterName: ctx.name, model: ctx.apiConfig.defaultModel, presetName: "", note: "每次的夢都不一樣，這只是其中一種" };
}

export async function generateDream(characterId: string, style: DreamStyle = DEFAULT_DREAM_STYLE): Promise<Dream> {
  const plan = drawPeekPlan(characterId);
  const { ctx, messages, wakeRules, planLines, house, names } = await buildDreamRequest(characterId, style, plan);
  const { character, apiConfig, name, userName, realWorld } = ctx;
  const result = await simpleLLMCall(apiConfig, messages, { temperature: 1, label: `${name}・夢境劇場` });
  assertCharacterHere(character.id);
  if (result.error || !result.content) throw new Error(result.error || DREAM_FAIL_MESSAGE);
  const cut = llmCutReason(result.finishReason);
  let parsed: ReturnType<typeof parseDreamOutput>;
  try {
    parsed = parseDreamOutput(result.content, Boolean(cut));
  } catch (error) {
    throw cut ? new Error(`${LLM_CUT_MESSAGES[cut]}，再試一次`) : error;
  }
  // 照抄最近私聊的先拿掉，再補寫醒來：補寫只看得到畫面上真的會播的片段（片段剩太少就保留原樣，總比生成失敗好）
  const quoted = (f: DreamFragment) => quotesRecentChat(f.lines.join(" "), ctx.recent);
  const unquoted = (story: string) => cleanWakeStory(dropQuotedSentences(story, ctx.recent));
  const kept = parsed.fragments.filter(f => !quoted(f));
  if (kept.filter(f => f.type !== "blank").length >= MIN_FRAGMENTS) parsed.fragments = kept;
  if (quotesRecentChat(parsed.wake.line, ctx.recent)) parsed.wake.line = DEFAULT_WAKE.line;
  let wakeStory = unquoted(parsed.wakeStory ?? "");
  // 沒有醒來段（漏寫，或夢寫到一半就停了）：另外補一次，夢的收尾和缺的心情也在同一次補（失敗就算了，夢本身照存）
  if (!wakeStory) {
    try {
      const { unfinished, moodMissing } = parsed;
      const dreamText = parsed.fragments.filter(f => f.type !== "blank").map(f => (f.speaker ? `${f.speaker}：` : "") + f.lines.join(" ")).join("\n");
      const output = unfinished || moodMissing
        ? [
            "輸出格式（純文字，每行以標籤開頭，不要其他標籤或說明，台灣繁體中文）：",
            ...(unfinished ? ["【字幕】接著最後一個片段往下寫，一到四個，一行一個，把這場夢收住；一句敘述，或一句對白寫成「名字：話」。禁止重寫前面的片段，禁止把上面的時間、日程、所在地寫進夢裡"] : []),
            "【醒來】情緒標籤｜一句話（標籤四字以內；這句只寫這場夢留下的心情）",
            "【醒來後】單獨一行，下面接醒來這一段的正文",
          ]
        : ["只輸出醒來這一段的正文：台灣繁體中文，不要標題、標籤或說明。"];
      const extra = await simpleLLMCall(apiConfig, [
        { role: "system", content: [`你是「${name}」。`, ...(realWorld ? ["", realWorld] : []), "", `【你的角色設定】\n${fillCardNames(character.persona, name, userName).trim() || "（暫無）"}`, ...(character.personality?.trim() ? ["", `【性格】\n${fillCardNames(character.personality, name, userName).trim()}`] : []), ...(ctx.worldSetting ? ["", `【世界設定（參考）】\n${ctx.worldSetting}`] : []), "", plainTalkAndRested(character.id, userName), ...(house ? ["", house] : []), ...(unfinished ? ["", ...planLines(true), "", dreamIdentityRule(plan, names)] : []), "", "醒來那段的寫法：", ...wakeRules(true), "", ...output].join("\n") },
        { role: "user", content: toneAfter(`你剛做了這場夢（醒來後只剩殘影）${unfinished ? "，結尾還沒寫完" : ""}：\n${dreamText}\n\n${moodMissing ? "" : `夢的情緒：${parsed.wake.label}\n`}請${unfinished ? "把夢收住，再" : ""}寫${name}醒來之後。`) },
      ], { temperature: 0.95, label: `${name}・夢醒` });
      if (!extra.error && extra.content) {
        const extraCut = Boolean(llmCutReason(extra.finishReason));
        const more = collectDream(extra.content);
        if (unfinished) {
          const ending = extraCut && !more.wake && !more.wakeLines ? more.fragments.slice(0, -1) : more.fragments;
          parsed.fragments = [...parsed.fragments, ...tidyFragments(ending.filter(f => !quoted(f)), 4)].slice(0, MAX_FRAGMENTS);
        }
        if (moodMissing && more.wake && !(extraCut && !more.wakeLines)) {
          parsed.wake = quotesRecentChat(more.wake.line, ctx.recent) ? { ...more.wake, line: DEFAULT_WAKE.line } : more.wake;
        }
        wakeStory = unquoted(cleanWakeStory(extra.content, extraCut));
      }
    } catch { /* 補不到不擋 */ }
  }

  assertCharacterHere(character.id); // 補寫醒來的時候他被刪了：這場夢不存
  const dream: Dream = {
    id: `dream_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    characterId: character.id,
    createdAt: Date.now(),
    fragments: parsed.fragments,
    wake: parsed.wake,
    ...(wakeStory ? { wakeStory } : {}),
    style,
    ...plan,
  };
  saveDreams([dream, ...loadDreams()]);
  return dream;
}
