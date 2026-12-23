// lib/dream-theatre.ts — 夢境劇場：偷看角色一場已經忘掉的夢。
// 一次模型呼叫，輸出固定的「行首標籤」純文字，再由寬鬆的解析器拆成片段。
// API／使用者身分／記憶的取法照 threads-reply-engine；只存本機，進備份（記憶模組）。
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import { createOrGetSession, loadChatMessages, getChatMessagePreview } from "./chat-storage";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { loadMemoryConfig } from "./memory-storage";
import { buildMoodPromptLine } from "./mood-tracker";
import { buildAppRealWorldBlock, resolveAiSelfModelName } from "./real-world/prompt";
import { loadApiConfigs, loadBindingConfig, loadWorldBooks, resolveAppBinding, resolveBinding, resolveUserIdentity } from "./settings-storage";
import { buildRelationshipLine } from "./real-world/relationship";
import { isWorldBookEntryActivated } from "./llm-prompt-assembler";
import { filterActiveWorldBooks } from "./worldbook-groups";
import { entryInScenes } from "./worldbook-scenes";
import { buildDreamWakeReality, dreamWakeRules, DREAM_WAKE_MAX_CHARS } from "./dream-wake";

export const DREAMS_KEY = "float_dreams_v1";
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
  /** 偷看時選的側重（舊的夢沒有） */
  style?: "inner" | "action";
};

/** 偷看一場夢的內心／動作：片段怎麼分配，醒來那段怎麼寫 */
export const DREAM_PEEK_STYLE_FOCUS: Record<"inner" | "action", string[]> = {
  inner: [
    "- **這場夢側重內心**：一半以上的片段是你心裡的東西——沒說出口的念頭、想說又吞回去的話、兩種情緒的拉扯、對自己的反問；【字幕】可以寫成內心獨白，用（ ）包住；【詩】寫心裡的感覺，不只寫景。",
  ],
  action: [
    "- **這場夢側重看得見的**：片段以畫面、動作、場景和夢裡的對白為主，內心獨白只佔一兩個片段，點到為止。",
  ],
};
const DREAM_PEEK_WAKE_FOCUS: Record<"inner" | "action", string> = {
  inner: "- 醒來這段側重內心：心理活動約佔一半，寫他剛醒的念頭、沒說出口的話、情緒的拉扯。",
  action: "- 醒來這段側重看得見的：起床的動作、房間裡的東西、天色和聲音為主，內心一兩句點到。",
};

const DEFAULT_WAKE: DreamWake = { label: "惆悵", line: "醒來時，什麼都記不清了。" };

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

const clip = (s: string, n = MAX_LINE_CHARS) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** 解析模型輸出；可用片段不足 3 個就丟出友善錯誤。 */
export function parseDreamOutput(raw: string): { fragments: DreamFragment[]; wake: DreamWake; wakeStory?: string } {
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
        current = sp ? { type: "subtitle", lines: [sp[2].trim()], speaker: sp[1].trim() } : { type: "subtitle", lines: body ? [body] : [] };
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

  const cleaned = fragments.slice(0, MAX_FRAGMENTS).map(f => ({
    ...f,
    lines: f.lines.slice(0, f.type === "poem" ? MAX_POEM_LINES : 1).map(l => clip(l)),
  }));
  // 留白是演出的一部分，但只有留白不算一場夢
  if (cleaned.filter(f => f.type !== "blank").length < MIN_FRAGMENTS) throw new Error(DREAM_FAIL_MESSAGE);
  const wakeStory = cleanWakeStory(wakeLines?.join("\n") ?? "");
  return { fragments: cleaned, wake: wake ?? DEFAULT_WAKE, ...(wakeStory ? { wakeStory } : {}) };
}

/** 醒來段落：去掉思考段與程式碼區塊，太短（不成一段）就當沒有；太長截在句號。 */
export function cleanWakeStory(raw: string): string {
  let text = String(raw ?? "").replace(/\r/g, "").replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "").replace(/```[a-zA-Z]*/g, "").trim();
  text = text.split("\n").map(l => l.trim()).filter(Boolean).join("\n");
  if (text.replace(/\s/g, "").length < 60) return "";
  const limit = Math.round(DREAM_WAKE_MAX_CHARS * 1.6);
  if (text.length > limit) {
    const cut = text.slice(0, limit);
    const end = Math.max(cut.lastIndexOf("。"), cut.lastIndexOf("」"), cut.lastIndexOf("！"), cut.lastIndexOf("？"));
    text = end > limit * 0.6 ? cut.slice(0, end + 1) : `${cut}…`;
  }
  return text;
}

export function loadDreams(): Dream[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = kvGet(DREAMS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as Dream[]) : [];
  } catch {
    return [];
  }
}

function saveDreams(dreams: Dream[]): void {
  kvSet(DREAMS_KEY, JSON.stringify(dreams.slice(0, DREAM_MAX_SAVED)));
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

/** 夢境用的那條世界設定規則：夢可以天馬行空，人物、關係與身分照設定。 */
/** 偷看與寫夢共用：聊天和記憶只是素材，夢裡不照抄原句。 */
export const DREAM_NO_QUOTE_RULE = "上面的私聊和記憶只是做夢的素材：夢會把它們變形、錯置、換成象徵和意象，不要照抄聊天裡的原句（連續八個字以上相同就算照抄），也不要把聊天重演一遍。";

const normQuote = (s: string) => s.replace(/[\s\p{P}\p{S}]/gu, "");

/** 夢裡這段是不是照抄了最近私聊的某一句（八個字以上的句子原封不動出現）。 */
export function quotesRecentChat(text: string, recent: string): boolean {
  const body = normQuote(text);
  if (body.length < 8) return false;
  for (const line of recent.split("\n")) {
    const said = line.replace(/^[^：]{1,20}：/, "");
    for (const piece of said.split(/[，。！？!?,.、；;～~…\n]+/)) {
      const p = normQuote(piece);
      if (p.length >= 8 && body.includes(p)) return true;
    }
  }
  return false;
}

export const DREAM_WORLD_SETTING_RULE = "夢的情節與意象可以天馬行空，但出現的人物、彼此的關係與身分要照上面的世界設定，不要換掉或另編。";

/**
 * 夢境劇場讀的世界書：夢境劇場自己的 App 綁定；沒另外設定就沿用棲所（棲所沒另綁就是角色預設，再沒有就是全域），
 * 停用的不讀、只在「其他 App」場合用的才算；常駐條目一律帶，關鍵字條目比對最近的私聊與記憶。
 */
export function buildDreamWorldSetting(characterId: string, scanText: string, names: { char: string; user: string }): string {
  const ids = resolveAppBinding(loadBindingConfig(), characterId, "dreams").worldBookIds ?? [];
  if (ids.length === 0) return "";
  const all = loadWorldBooks();
  const books = filterActiveWorldBooks(ids.map(id => all.find(b => b.id === id)).filter((b): b is NonNullable<typeof b> => Boolean(b)));
  const entries = books.flatMap(book => (book.entries || []).filter(entry =>
    !entry.disable && entryInScenes(entry, ["other_apps"]) && entry.content?.trim() && isWorldBookEntryActivated(entry, scanText)));
  return entries
    .sort((a, b) => (a.insertion_order ?? 50) - (b.insertion_order ?? 50))
    .map(entry => entry.content.trim().replace(/\{\{char\}\}/gi, names.char).replace(/\{\{user\}\}/gi, names.user))
    .join("\n\n");
}

/** 偷看與寫夢共用的素材：角色卡、身分、最近私聊、記憶、關係、心情、世界書、現實世界。只讀，不寫任何東西。 */
export type DreamContext = Awaited<ReturnType<typeof loadDreamContext>>;
/** extraScan：寫一場夢時正在寫的內容（主題、最近幾段、她這一步），一起拿去比對世界書關鍵字 */
export async function loadDreamContext(characterId: string, extraScan = "") {
  const character = loadCharacters().find(c => c.id === characterId);
  if (!character) throw new Error("找不到這個角色。");

  const slot = resolveBinding(loadBindingConfig(), character.id, "chat");
  if (!slot.apiConfigId) throw new Error("這個角色還沒綁定聊天 API，請先到綁定設定配置。");
  const apiConfig = loadApiConfigs().find(c => c.id === slot.apiConfigId);
  if (!apiConfig) throw new Error("綁定的 API 配置不存在。");

  // 跟私聊同一套：聊天沒另選身分時用預設身分（以前只認聊天綁定的身分，沒綁就寫「使用者」，記憶裡卻是她的名字）
  const identity = resolveUserIdentity(character.id, "chat") ?? undefined;
  const userName = identity?.name?.trim() || "使用者";
  const name = character.name?.trim() || "角色";

  const session = createOrGetSession(character.id);
  const recentMessages = loadChatMessages(session.id)
    .filter(m => (m.role === "user" || m.role === "assistant") && !m.isRetracted)
    .slice(-20);
  // 記憶照私聊逐則查（跟聊天同一套：點名、日期、接續）；寫一場夢時她正在寫的內容當最後一則
  const recallHistory = [
    ...recentMessages.map(m => ({ role: m.role, content: (getChatMessagePreview(m) || m.content || "").slice(0, 400) })),
    ...(extraScan.trim() ? [{ role: "user", content: extraScan.trim().slice(-600) }] : []),
  ];
  const recent = recentMessages
    .map(m => `${m.role === "user" ? userName : name}：${(getChatMessagePreview(m) || m.content || "").slice(0, 200)}`)
    .filter(l => l.trim().length > 0)
    .join("\n");

  const memoryConfig = loadMemoryConfig();
  let coreText = "";
  let longTermText = "";
  try {
    const [core, longTerm] = await Promise.all([
      retrieveCoreMemoriesForPrompt(character.id, memoryConfig),
      retrieveMemoriesForPrompt(character.id, recent.slice(-300) || extraScan.slice(-300) || "夢", memoryConfig,
        recallHistory.length ? { history: recallHistory, participantNames: [name, userName] } : undefined),
    ]);
    coreText = formatCoreMemories(core);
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
  // 世界設定：關鍵字比對最近的私聊與記憶（帶說話者名字，用角色名當鍵的條目也會中）
  const worldSetting = buildDreamWorldSetting(character.id, [recent, coreText, longTermText, extraScan].filter(Boolean).join("\n"), { char: name, user: userName });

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
  return { character, apiConfig, name, userName, identity, identityLines, recent, coreText, longTermText, relation, mood, worldSetting, realWorld };
}

/** 角色卡、世界書、身分、關係、記憶、最近私聊、心情：偷看與寫夢的提示詞共用這一段。 */
export function dreamMaterialLines(ctx: Awaited<ReturnType<typeof loadDreamContext>>): string[] {
  const { character, userName, identityLines, relation, coreText, longTermText, recent, mood, worldSetting } = ctx;
  return [
    `【你的角色設定】\n${character.persona?.trim() || "（暫無）"}`,
    ...(character.personality?.trim() ? ["", `【性格】\n${character.personality.trim()}`] : []),
    ...(worldSetting ? ["", `【世界設定（參考）】\n${worldSetting}`, DREAM_WORLD_SETTING_RULE] : []),
    ...(identityLines.length ? ["", `【${userName}的資料】\n${identityLines.join("\n")}`] : []),
    ...(relation ? ["", relation] : []),
    ...(coreText ? ["", `【你對${userName}的核心記憶】\n${coreText}`] : []),
    ...(longTermText ? ["", `【相關記憶】\n${longTermText}`] : []),
    ...(recent ? ["", `【最近的私聊】\n${recent}`, DREAM_NO_QUOTE_RULE] : []),
    ...(mood ? ["", mood] : []),
  ];
}

export async function generateDream(characterId: string, style: "inner" | "action" = "inner"): Promise<Dream> {
  const ctx = await loadDreamContext(characterId);
  const { character, apiConfig, name, userName, realWorld } = ctx;
  const wakeReality = buildDreamWakeReality({ characterId: character.id, name, userName, timeZone: character.timeZone });
  const wakeRules = [
    ...(wakeReality ? [wakeReality, ""] : []),
    ...dreamWakeRules({ char: name, user: userName }, false),
    "- 用小說筆法，貼近你的性格；這段不受上面「不要說夢裡、我夢到」的限制，可以寫他意識到那是一場夢。",
    DREAM_PEEK_WAKE_FOCUS[style],
  ];
  const systemPrompt = [
    `你是「${name}」。你剛做了一場夢，醒來就忘了，現在${userName}偷偷看到了這場夢的殘影。請以「${name}」的內心與你們的關係，寫出這場夢。`,
    ...(realWorld ? ["", realWorld] : []),
    "",
    ...dreamMaterialLines(ctx),
    "",
    "輸出格式（純文字，一行一個片段，每行以標籤開頭，不要 JSON、不要程式碼區塊、不要多餘說明）：",
    "【詩】一到四句短句，句與句之間用「／」隔開（拼貼詩，意象跳躍）",
    "【字幕】一句像電影字幕的話；若有人說話可寫成「名字：話」",
    "【記憶】一段被夢變形過的記憶碎片：從上面的記憶或對話取材，但要錯置、象徵化、換成畫面（例如一句玩笑變成一場拍賣、一個約定變成一扇打不開的門），不照抄原句；不要編造與記憶矛盾的共同經歷",
    "【留白】什麼都沒有的一拍，後面不加文字",
    "片段寫完後一行：【醒來】情緒標籤｜一句話（標籤四字以內，例如「惆悵」「有點想你」）",
    "最後：【醒來後】單獨一行，下面接一段小說，寫夢結束後你在現實裡醒來（這段不用標籤，可以分段）。",
    "",
    "要求：",
    "- 共 12 到 18 個片段，有開場、發展、轉折、醒來前的收尾；詩、旁白字幕、對白字幕、記憶交錯，不要同一種節奏到底；留白一到三次",
    "- 字幕可以是旁白（沒有名字）或對白（名字：話）；對白是夢裡的人說的新話，不是聊天紀錄的回放",
    "- 不提「聊天紀錄」「訊息」「前幾天的對話」，不用引號引用聊天原句；旁白不跳出來解說夢不合邏輯",
    "- 全部用台灣繁體中文，語氣貼近你的性格，不要說「夢裡」「我夢到」這類旁白",
    "- 情緒要和你們的關係與最近的心情一致",
    ...DREAM_PEEK_STYLE_FOCUS[style],
    "",
    "【醒來後】那段的寫法：",
    ...wakeRules,
  ].join("\n");

  const result = await simpleLLMCall(
    apiConfig,
    [
      { role: "system", content: systemPrompt },
      { role: "user", content: `請寫出${name}剛忘掉的那場夢。${style === "inner" ? "這場夢側重他的內心：一半以上的片段是他沒說出口的念頭和情緒拉扯。" : "這場夢側重看得見的畫面、動作與對白，內心只點到。"}` },
    ],
    { temperature: 1, label: `${name}・夢境劇場` },
  );
  if (result.error || !result.content) throw new Error(result.error || DREAM_FAIL_MESSAGE);
  const parsed = parseDreamOutput(result.content);
  // 模型漏寫醒來段：另外補一次（失敗就算了，夢本身照存）
  if (!parsed.wakeStory) {
    try {
      const dreamText = parsed.fragments.filter(f => f.type !== "blank").map(f => (f.speaker ? `${f.speaker}：` : "") + f.lines.join(" ")).join("\n");
      const extra = await simpleLLMCall(apiConfig, [
        { role: "system", content: [`你是「${name}」。`, ...(realWorld ? ["", realWorld] : []), "", `【你的角色設定】\n${character.persona?.trim() || "（暫無）"}`, "", "寫法：", ...wakeRules, "", "只輸出醒來這一段的正文：台灣繁體中文，不要標題、標籤或說明。"].join("\n") },
        { role: "user", content: `你剛做了這場夢（醒來後只剩殘影）：\n${dreamText}\n\n夢的情緒：${parsed.wake.label}\n請寫${name}醒來之後。` },
      ], { temperature: 0.95, label: `${name}・夢醒` });
      const story = extra.error ? "" : cleanWakeStory(extra.content || "");
      if (story) parsed.wakeStory = story;
    } catch { /* 補不到不擋 */ }
  }
  // 保險：照抄最近私聊原句的片段拿掉（剩太少就保留原樣，總比生成失敗好）
  if (ctx.recent) {
    const kept = parsed.fragments.filter(f => !quotesRecentChat(f.lines.join(" "), ctx.recent));
    if (kept.length >= MIN_FRAGMENTS + 3) parsed.fragments = kept;
  }

  const dream: Dream = {
    id: `dream_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    characterId: character.id,
    createdAt: Date.now(),
    fragments: parsed.fragments,
    wake: parsed.wake,
    ...(parsed.wakeStory ? { wakeStory: parsed.wakeStory } : {}),
    style,
  };
  saveDreams([dream, ...loadDreams()]);
  return dream;
}
