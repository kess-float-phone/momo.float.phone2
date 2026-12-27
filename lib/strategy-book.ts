// lib/strategy-book.ts — 攻略本：反過來由他攻略你。三種玩法：小說、遊戲世界、你出題他三選一。
// 小說、遊戲世界從陌生人開始追，只帶角色設定，不帶私聊、記憶與她的資料；
// 出題（和改版前開的舊局）照舊：角色設定＋核心記憶＋相關記憶＋最近私聊。API 用角色的聊天繫結。
// 每一步都是「模型回來、解析成功」才寫進存檔，失敗不改心動值也不推進回合。

import { lengthLimitText, lengthTokenCap } from "./length-limits";
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";
import { createOrGetSession, loadChatMessages, getChatMessagePreview } from "./chat-storage";
import { kvGet, kvSet } from "./kv-db";
import { llmCutReason, llmResumeInstruction, type LlmCut } from "./llm-cut";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { loadMemoryConfig } from "./memory-storage";
import { buildAppRealWorldBlock, resolveAiSelfModelName } from "./real-world/prompt";
import { loadApiConfigs, loadBindingConfig, resolveAppBinding, resolveUserIdentity } from "./settings-storage";
import type { ApiConfig } from "./settings-types";
import { userPronouns } from "./chat-offline-bridge";
import { fillCardNames } from "./user-macro";
import { NO_API_MESSAGE } from "./provider-error-text";

export const STRATEGY_KEY = "float_strategy_games_v1";
export const STRATEGY_UPDATED_EVENT = "float-strategy-updated";
/** 留這麼多局；滿了要先問過她才刪最舊的，這裡不自己刪 */
export const MAX_STRATEGY_GAMES = 50;
/** 出題，以及改版前開的小說／遊戲世界；新開的小說／遊戲世界從 0 開始 */
export const START_AFFECTION = 30;

export type StrategyMode = "novel" | "world" | "quiz";

export const STRATEGY_MODES: { id: StrategyMode; label: string; desc: string }[] = [
    { id: "novel", label: "小說", desc: "他寫一段，你選怎麼回應" },
    { id: "world", label: "遊戲世界", desc: "換個世界觀，像戀愛遊戲一樣走" },
    { id: "quiz", label: "出題", desc: "你出三選一，猜他會選哪個" },
];

export const STRATEGY_WORLDS = ["校園", "都市", "奇幻", "古風", "末日"];

export type QuizOption = { text: string; delta: number };

export type StrategyRound = {
    /** 小說／遊戲世界：他寫的這段與給你的選項 */
    scene?: string;
    options?: string[];
    /** 這段他用的招（一句話），之後拿來避免重複 */
    move?: string;
    /** 模型寫到一半停了、選項沒寫齊的原因 */
    cut?: LlmCut;
    /** 你的回應（選項原文或自己打的） */
    choice?: string;
    /** 你回應之後，這回合結算的心動變化 */
    delta?: number;
    /** 出題 */
    question?: string;
    quizOptions?: QuizOption[];
    guess?: number;
    picked?: number;
    reason?: string;
    affectionAfter: number;
};

export type StrategyEnding = { title: string; text: string; comment: string };

export type StrategyGame = {
    id: string;
    characterId: string;
    mode: StrategyMode;
    world?: string;
    totalRounds: number;
    affection: number;
    rounds: StrategyRound[];
    status: "playing" | "ended";
    /** 從陌生人開始追、心動從 0 起。改版前的局沒有這個，照原本的規則玩完 */
    fromZero?: boolean;
    /** 這局的相遇（地點・時段・起因），開新局時用來避開最近用過的 */
    meet?: string;
    ending?: StrategyEnding;
    createdAt: string;
    updatedAt: string;
};

// ── 存檔 ──

export function loadStrategyGames(): StrategyGame[] {
    try {
        const parsed = JSON.parse(kvGet(STRATEGY_KEY) || "[]");
        return Array.isArray(parsed) ? parsed.filter(g => g && g.id && g.characterId && Array.isArray(g.rounds)) : [];
    } catch {
        return [];
    }
}

function saveStrategyGames(games: StrategyGame[]): void {
    kvSet(STRATEGY_KEY, JSON.stringify(games));
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(STRATEGY_UPDATED_EVENT));
}

function putGame(game: StrategyGame): StrategyGame {
    const next = { ...game, updatedAt: new Date().toISOString() };
    saveStrategyGames([next, ...loadStrategyGames().filter(g => g.id !== game.id)]);
    return next;
}

/** 寫完一步存回去；等的時候這局已經被刪掉就不要讓它跑回來 */
function updateGame(game: StrategyGame): StrategyGame {
    return loadStrategyGames().some(g => g.id === game.id) ? putGame(game) : game;
}

export function deleteStrategyGame(id: string): void {
    saveStrategyGames(loadStrategyGames().filter(g => g.id !== id));
}

/** 開新的一局前要讓出來的那幾局（最久沒動的）；還沒滿就是空的 */
export function gamesToDropForNew(games: StrategyGame[]): StrategyGame[] {
    const extra = games.length - (MAX_STRATEGY_GAMES - 1);
    if (extra <= 0) return [];
    return [...games].sort((a, b) => (a.updatedAt || "").localeCompare(b.updatedAt || "")).slice(0, extra);
}

export function clampAffection(n: number): number {
    return Math.max(0, Math.min(100, Math.round(n)));
}

/** 這局已經答完幾回合（出題：已選；小說／世界：已回應） */
export function answeredRounds(game: StrategyGame): number {
    return game.rounds.filter(r => game.mode === "quiz" ? r.picked !== undefined : r.choice !== undefined).length;
}

// ── 解析（純函式，單獨測） ──

function stripFences(text: string): string {
    return text.replace(/```[a-z]*\n?/gi, "").replace(/```/g, "").trim();
}

/** 取【標籤】後面的內容，到下一個【標籤】為止 */
function section(text: string, tag: string): string | null {
    const re = new RegExp(`【${tag}】([\\s\\S]*?)(?=\\n?【[^】]{1,6}】|$)`);
    const m = text.match(re);
    return m ? m[1].trim() : null;
}

/** 模型會把標籤寫成簡體、半形、粗體、標題或「選項：」，先統一成【標籤】 */
const TAG_FORMS: Record<string, string> = {
    心動: "心[動动](?:值|變化|变化)?",
    招: "(?:[這这]一?招|出招|招式|招)",
    劇情: "(?:[劇剧]情(?:正文)?|正文)",
    選項: "(?:你的|[三3][個个]|可[選选]的?)?[選选](?:[項项]|[擇择])(?:列表)?",
    結局: "(?:結局|结局)",
    正文: "正文",
    評語: "(?:評語|评语)",
};
const SCENE_TAGS = ["心動", "招", "劇情", "選項"];
const ENDING_TAGS = ["心動", "結局", "正文", "評語"];
const BOLD = "(?:\\*\\*|__)?";

function canonTags(text: string, tags: string[]): string {
    let out = text.replace(/\r\n?/g, "\n");
    for (const tag of tags) {
        const form = TAG_FORMS[tag];
        // 有括號：【選項】［選項］[選項]、**【選項】**、【心動：+5】，跟別的字寫在同一行也算
        const bracketed = new RegExp(`(?:^[ \\t]*#+[ \\t]*)?${BOLD}[【［\\[〔][ \\t　]*${form}[ \\t　]*(?:[:：]([^】］\\]〕\\n]*))?[】］\\]〕]${BOLD}[ \\t　]*[:：]?`, "gm");
        // 沒有括號：要在行首，後面接冒號，或整行只有這個標籤
        const bare = new RegExp(`^[ \\t　]*(?:#+[ \\t]*)?${BOLD}${form}(?:${BOLD}[ \\t]*[:：]${BOLD}|${BOLD}[ \\t]*$)`, "gm");
        out = out.replace(bracketed, (_, inner?: string) => `\n【${tag}】${inner ?? ""}`).replace(bare, `【${tag}】`);
    }
    return out.trim();
}

/** 只有認得的標籤才算分段：劇情裡自己出現的【系統提示】這類字不會把正文切斷 */
function taggedSection(text: string, tag: string, tags: string[]): string | null {
    const m = text.match(new RegExp(`【${tag}】([\\s\\S]*?)(?=【(?:${tags.join("|")})】|$)`));
    return m ? m[1].trim() : null;
}

function parseDelta(raw: string | null, min: number, max: number): number | undefined {
    if (!raw) return undefined;
    // 連字號放最前面：放中間會被當成字元範圍，半形負號就讀不到
    const m = raw.match(/[-+＋－−]?\s*\d+/);
    if (!m) return undefined;
    const n = Number(m[0].replace(/[＋\s]/g, "").replace(/[－−]/g, "-"));
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : undefined;
}

/** 每個選項各寫一個【選項A】【A】的，先換成一般編號 */
const plainOptionTags = (text: string): string => text.replace(
    /(?:\*\*)?[【［\[]\s*(?:[選选][項项]\s*([A-CＡ-Ｃ1-3１-３一二三])|([A-CＡ-Ｃ]))\s*[】］\]](?:\*\*)?[ \t]*[:：]?/g,
    (_, a?: string, b?: string) => `\n${a ?? b}. `,
);

function cleanOption(raw: string): string {
    const text = raw.replace(/\*\*|__/g, "").replace(/\s*\n\s*/g, "")
        .replace(/^[\s:：.．、)）\]】>-]+/, "").replace(/[\s；;|｜/／]+$/, "").trim();
    // 一個字都沒有（只剩標點）就當沒寫
    return /[\p{L}\p{N}]/u.test(text) ? text : "";
}

const OPTION_MARKS = [
    { chars: ["AaＡａ", "BbＢｂ", "CcＣｃ"], bare: "[ \\t]*" },
    { chars: ["1１", "2２", "3３"], bare: "[ \\t]+" },
    { chars: ["①", "②", "③"], bare: "[ \\t]*" },
    // 「一」在內文太常見，只認行首加標點
    { chars: ["一", "二", "三"], bare: "" },
];

/** 找 A／B／C（或 1／2／3、①②③、一二三）依序出現的位置；寫在同一行也認得 */
function markedOptions(raw: string, lineStartOnly = false): { start: number; options: string[] } | null {
    const open = `${BOLD}[（(【［\\[]?[ \\t]*(?:(?:選項|选项)[ \\t]*)?`;
    const close = `[ \\t]*${BOLD}[)）】］\\].．、:：,，](?!\\d)`;
    let best: { start: number; options: string[] } | null = null;
    for (const { chars: marks, bare } of OPTION_MARKS) {
        const found: { at: number; end: number }[] = [];
        for (const chars of marks) {
            const noPunct = bare ? `|${BOLD}${bare}(?=[\\p{Script=Han}「（])` : "";
            const line = `(^|\\n)[ \\t　>*•·-]*${open}[${chars}](?:${close}${noPunct})`;
            const inline = `([\\s；;。！？」）|｜/／])${open}[${chars}]${chars === "①" || chars === "②" || chars === "③" ? "" : close}`;
            const re = new RegExp(lineStartOnly || !bare ? line : `${line}|${inline}`, "gu");
            re.lastIndex = found.length ? found[found.length - 1].end : 0;
            const m = re.exec(raw);
            if (!m) break;
            // 前面那個字（換行、」、。）是上一個選項的，不算進標號
            found.push({ at: m.index + (m[1] ?? m[2] ?? "").length, end: m.index + m[0].length });
        }
        if (!found.length || (best && found.length <= best.options.length)) continue;
        const options = found.map((f, i) => {
            const text = raw.slice(f.end, found[i + 1]?.at ?? raw.length);
            // 最後一個後面隔一行的附註不算
            return cleanOption(i === found.length - 1 ? text.trim().split(/\n\s*\n|\n\s*[-=*]{3,}/)[0] : text);
        }).filter(Boolean);
        if (options.length) best = { start: found[0].at, options };
    }
    return best;
}

export function parseOptions(raw: string | null): string[] {
    if (!raw?.trim()) return [];
    const marked = markedOptions(raw);
    if (marked) return marked.options;
    return raw.split("\n")
        .map(line => line.trim())
        // 沒有編號：一行一個；「你可以：」這種引言不算
        .filter(line => !/[:：]$/.test(line))
        .map(line => cleanOption(line.replace(/^[-*•·>]+\s*/, "")))
        .filter(Boolean)
        .slice(0, 3);
}

/** 只要選項的回覆：有【選項】就拿那段，沒有就整段找編號 */
export function parseOptionsOnly(text: string): string[] {
    const clean = canonTags(plainOptionTags(stripFences(text)), SCENE_TAGS);
    const tagged = parseOptions(taggedSection(clean, "選項", SCENE_TAGS));
    return tagged.length ? tagged : markedOptions(clean)?.options ?? [];
}

export type ParsedScene = { delta?: number; move?: string; scene: string; options: string[] };

/** 小說／遊戲世界的一段：【心動】（可省）【招】（可省）【劇情】【選項】。沒有劇情就算失敗；選項沒寫齊由畫面提示她重試。 */
export function parseSceneOutput(text: string, maxGain = 15): ParsedScene | null {
    const clean = canonTags(plainOptionTags(stripFences(text)), SCENE_TAGS);
    let options = parseOptions(taggedSection(clean, "選項", SCENE_TAGS));
    let scene = taggedSection(clean, "劇情", SCENE_TAGS);
    if (!scene) {
        // 模型沒寫標籤：整段去掉心動、招、選項後當劇情
        const body = clean.replace(/【(?:心動|招)】[^\n]*\n?/g, "").split("【選項】")[0].trim();
        scene = body.length >= 20 ? body : null;
    }
    if (!scene) return null;
    if (!options.length) {
        // 選項有寫、只是漏了【選項】標籤：從劇情尾巴拿出來（數字條列可能是劇情自己的，要三個才算）
        const tail = markedOptions(scene, true);
        const need = tail && /[A-CＡ-Ｃ]/i.test(scene.slice(tail.start, tail.start + 6)) ? 2 : 3;
        if (tail && tail.options.length >= need && scene.slice(0, tail.start).trim().length >= 20) {
            options = tail.options;
            scene = scene.slice(0, tail.start).trim();
        }
    }
    // 標籤寫到一半就斷：不要把「【選」留在正文
    scene = scene.replace(/\s*(?:\*\*)?[【［][^】］\n]{0,4}$/, "").trim();
    if (!scene) return null;
    const move = cleanOption((taggedSection(clean, "招", SCENE_TAGS) ?? "").split("\n")[0]).slice(0, 40);
    return { delta: parseDelta(taggedSection(clean, "心動", SCENE_TAGS), -10, maxGain), ...(move ? { move } : {}), scene, options };
}

export function parseEndingOutput(text: string, maxGain = 15): (StrategyEnding & { delta?: number }) | null {
    const clean = canonTags(stripFences(text), ENDING_TAGS);
    let body = taggedSection(clean, "正文", ENDING_TAGS);
    if (!body) {
        // 模型沒寫【正文】標籤：去掉其他欄位後還有一整段就當結局，已經收到的字不丟
        const rest = clean
            .replace(/【心動】[^\n]*\n?/, "")
            .replace(/【結局】[^\n]*\n?/, "")
            .replace(/【評語】[\s\S]*$/, "")
            .trim();
        body = rest.length >= 40 ? rest : null;
    }
    if (!body) return null;
    return {
        delta: parseDelta(taggedSection(clean, "心動", ENDING_TAGS), -10, maxGain),
        title: (taggedSection(clean, "結局", ENDING_TAGS) ?? "").split("\n")[0].trim() || "這一局",
        text: body,
        comment: (taggedSection(clean, "評語", ENDING_TAGS) ?? "").trim(),
    };
}

export function parseQuizPick(text: string): { picked: number; reason: string } | null {
    const clean = stripFences(text);
    const pick = (section(clean, "選擇") ?? section(clean, "选择") ?? "").match(/[A-CＡ-Ｃa-c]/);
    if (!pick) return null;
    const letter = pick[0].toUpperCase().replace("Ａ", "A").replace("Ｂ", "B").replace("Ｃ", "C");
    const picked = "ABC".indexOf(letter);
    if (picked < 0) return null;
    return { picked, reason: (section(clean, "理由") ?? "").trim() };
}

export function parseQuizDraft(text: string): { question: string; options: string[] } | null {
    const clean = stripFences(text);
    const question = section(clean, "題目") ?? section(clean, "题目");
    const options = ["A", "B", "C"].map(k => (section(clean, k) ?? "").split("\n")[0].trim());
    if (!question || options.some(o => !o)) return null;
    return { question: question.trim(), options };
}

// ── 角色背景 ──

/** 沒設定使用者名字時的代稱 */
const NO_NAME = "對方";

type Brief = { character: Character; apiConfig: ApiConfig; userName: string; userGender?: string; background: string };

function briefBase(characterId: string): Omit<Brief, "background"> & { bio: string } {
    const character = loadCharacters().find(c => c.id === characterId);
    if (!character) throw new Error("找不到這個角色");
    const slot = resolveAppBinding(loadBindingConfig(), character.id, "strategy");
    const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
    if (!apiConfig) throw new Error(NO_API_MESSAGE);
    const identity = resolveUserIdentity(character.id, "chat");
    // 沒設定使用者名字時叫「對方」：用「你」會和角色自稱的「你」混在一起（例如「你想攻略你」）
    const userName = identity?.name?.trim() || NO_NAME;
    return { character, apiConfig, userName, userGender: identity?.gender, bio: identity?.bio?.trim() ?? "" };
}

/** 攻略本裡兩人一律見得到面，跟角色的世界觀設定無關。放在背景的最後，每一種送出（含出題、補選項、結局、舊局）都會帶到 */
function inPersonRule(charName: string, userName: string, hasPast: boolean): string {
    return [
        "【兩人見得到面】這一條優先於上面和之後所有關於「能不能見面」的內容（角色設定、世界觀、世界書、記憶、對話），其他設定照舊。",
        `- ${charName}和${userName}就在同一個地方，可以面對面、碰得到彼此。設定裡若寫${charName}沒有實體、活在另一個世界、相隔兩地或只能靠手機聯絡，在這裡都不算數。`,
        "- 禁止寫成隔著手機、隔著螢幕、跨世界或無法見面；也禁止解釋或驚訝為什麼能見面，直接當成本來就這樣。",
        hasPast ? "- 前面的段落或私聊若是隔著手機的，從這一次起直接寫成當面相處，禁止補說明；其他前情照舊承接。" : "",
    ].filter(Boolean).join("\n");
}

/** 從零開始的局：只帶他是什麼樣的人。私聊、記憶、她的資料、現實世界那段都不帶，免得寫成早就認識 */
function buildZeroBrief(characterId: string): Brief {
    const { character, apiConfig, userName, userGender } = briefBase(characterId);
    const background = [
        `你是執筆的作者，這次寫的人是「${character.name}」。下面的設定只用來決定他是什麼樣的人、怎麼說話、怎麼做事。`,
        `【${character.name}的角色設定】\n${fillCardNames(character.persona, character.name, userName).trim() || "（暫無）"}`,
        character.personality?.trim() ? `【性格】\n${fillCardNames(character.personality, character.name, userName).trim()}` : "",
        inPersonRule(character.name, userName, false),
    ].filter(Boolean).join("\n\n");
    return { character, apiConfig, userName, userGender, background };
}

async function briefFor(game: StrategyGame, query: string): Promise<Brief> {
    return game.fromZero ? buildZeroBrief(game.characterId) : buildBrief(game.characterId, query);
}

async function buildBrief(characterId: string, query: string): Promise<Brief> {
    const { bio, ...base } = briefBase(characterId);
    const { character, apiConfig, userName } = base;

    const session = createOrGetSession(character.id);
    const recent = loadChatMessages(session.id)
        .filter(m => (m.role === "user" || m.role === "assistant") && !m.isRetracted)
        .slice(-16)
        .map(m => `${m.role === "user" ? userName : character.name}：${(getChatMessagePreview(m) || m.content || "").slice(0, 160)}`)
        .filter(line => line.trim().length > 0)
        .join("\n");

    let coreText = "";
    let longTermText = "";
    try {
        const config = loadMemoryConfig();
        const [core, longTerm] = await Promise.all([
            retrieveCoreMemoriesForPrompt(character.id, config),
            retrieveMemoriesForPrompt(character.id, `${query}\n${recent.slice(-600)}`, config),
        ]);
        coreText = formatCoreMemories(core);
        longTermText = formatLongTermMemories(longTerm);
    } catch { /* 記憶讀不到不擋遊戲 */ }

    const lines = [
        `你是「${character.name}」。`,
        // 現實世界（世界觀、所在地、天氣；本體角色的身分說明也在裡面）
        buildAppRealWorldBlock({
            characterId: character.id,
            characterName: character.name,
            characterTimeZone: character.timeZone,
            userName,
            modelName: resolveAiSelfModelName(character.id) || apiConfig.defaultModel,
            // 攻略本是想像：本體角色不套本體規則，改說明這是一起想像的
            imaginative: true,
        }),
        `【你的角色設定】\n${fillCardNames(character.persona, character.name, userName).trim() || "（暫無）"}`,
        character.personality?.trim() ? `【性格】\n${fillCardNames(character.personality, character.name, userName).trim()}` : "",
        bio ? `【${userName}的資料】\n${bio}` : "",
        coreText ? `【你對${userName}的核心記憶】\n${coreText}` : "",
        longTermText ? `【可能相關的記憶】\n${longTermText}` : "",
        recent ? `【你們最近的私聊】\n${recent}` : "",
        inPersonRule(character.name, userName, true),
    ];
    return { ...base, background: lines.filter(Boolean).join("\n\n") };
}

// 一段約 500～800 字加三個選項約 2000；思考型模型的思考也算在裡面，3500 可能在正文寫完、選項之前就用完。
// 按次計費，放寬不會變貴；字數由提示詞管。
const STORY_MAX_TOKENS = 8192;

type Reply = { content: string; cut?: LlmCut };

async function call(brief: Brief, system: string, user: string, maxTokens = lengthTokenCap("strategy", STORY_MAX_TOKENS)): Promise<Reply> {
    const result = await simpleLLMCall(
        brief.apiConfig,
        [
            { role: "system", content: `${brief.background}\n\n${system}` },
            { role: "user", content: user },
        ],
        { temperature: 0.9, max_tokens: maxTokens, label: `攻略本:${brief.character.name}` },
    );
    if (!result.content) throw new Error(result.error || "這次沒寫成，再試一次");
    return { content: result.content, cut: llmCutReason(result.finishReason) };
}

const OPTION_COUNT = 3;
const endsClean = (text: string) => /[。！？!?…～~—」』”"）)】.]$/.test(text.trim());

/** 模型中途停了：最後一個選項可能只有半句，不留；選項沒寫齊才記下原因 */
function settleCut(options: string[], cut?: LlmCut): { options: string[]; cut?: LlmCut } {
    const kept = cut && options.length && !endsClean(options[options.length - 1]) ? options.slice(0, -1) : options;
    return cut && kept.length < OPTION_COUNT ? { options: kept, cut } : { options: kept };
}

/** 這一段的選項沒寫齊（含改版前存下來的） */
export function sceneUnfinished(round: StrategyRound | undefined): boolean {
    return !!round?.scene && round.choice === undefined && (round.options?.length ?? 0) < OPTION_COUNT;
}

/** 連正文都停在半句 */
export function sceneCutMidway(round: StrategyRound | undefined): boolean {
    return sceneUnfinished(round) && !round?.options?.length && !endsClean(round?.scene ?? "");
}

// ── 小說／遊戲世界 ──

/** 小說體的寫法（劇情與結局共用）：第三人稱、稱呼一致、分段對白、配角、換詞、只寫發生過的 */
export function strategyNarrationRules(brief: Pick<Brief, "character" | "userName" | "userGender">): string[] {
    const c = brief.character.name;
    const u = brief.userName;
    const { third, second } = userPronouns(brief.userGender);
    return [
        `- 第三人稱敘事：你是執筆的作者，${c}用名字或他／她，不寫成「我」；${u === NO_NAME ? `旁白提到${u}就寫「${u}」` : `${u}用名字`}${third ? `或「${third}」` : ""}，敘述裡不用「你」「妳」；對白裡${c}當面叫${u}時一律寫「${second}」。`,
        `- 光影、聲音、溫度、場景裡的物件和${c}的動作、神情、對白交織著寫；先寫清楚他做了什麼、現場因此有什麼改變，再挑一個瞬間放慢寫特寫。`,
        "- 段落分明、標點正確；對白另起一段、用「」。",
        `- 場上${u}以外的配角可以說話、行動。`,
        "- 輕輕、微微、故意這類詞一段最多用一次，句型和前幾段錯開，多寫這個場景才有的細節。",
        `- ${u}的言行只照${u}實際選的、寫的，不替${u}說話、決定反應或編沒發生過的事。`,
        "- 繁體中文（台灣用語）。",
    ];
}

/** 一回最多加多少：從 0 開始的局，回合少就放寬，每回都打動她才追得到滿 */
export function maxGainOf(game: Pick<StrategyGame, "fromZero" | "totalRounds">): number {
    return game.fromZero ? Math.max(15, Math.ceil(125 / Math.max(1, game.totalRounds))) : 15;
}

type People = Pick<Brief, "character" | "userName" | "userGender">;

/** 從零開始追：陌生人、不能提的過去、怎麼出招。小說與遊戲世界共用 */
function fromZeroRules(brief: People, game: Pick<StrategyGame, "mode" | "world">): string[] {
    const c = brief.character.name;
    const u = brief.userName;
    return [
        `現在寫「攻略本」：這一局從零開始，${c}第一次遇見${u}，被勾起興趣，然後一步一步主動追求${u}，讓${u}心動。${c}做的事要符合他的性格，禁止變成另一個人。`,
        game.mode === "world"
            ? `故事發生在「${game.world || "都市"}」的遊戲世界，兩人都是這個世界裡的人（身分照世界觀調整，性格不變）。像戀愛遊戲那樣寫：【劇情】第一行寫「地點・時間」，接著是場景與對白。`
            : "用細膩的小說筆法寫，時代和背景照角色設定。",
        "從陌生人開始：",
        `- 這一局之前兩人素不相識。角色設定裡若寫到${c}和${u}的過去、親屬或戀愛關係、舊稱呼、約定、共同回憶，這一局全部不存在：禁止提起，禁止拿來稱呼，禁止暗示早就認識、似曾相識或一直在找${u}。`,
        u === NO_NAME
            ? `- 還不知道${u}叫什麼名字：禁止替${u}編名字。`
            : `- 「${u}」這個名字是給執筆用的，旁白可以寫。${u}親口說出名字、或現場有合理的線索之前，禁止${c}叫出來。`,
        `- ${u}也還不認識${c}：${c}說出自己的名字之前，選項的對白禁止叫他的名字。`,
        `- ${c}只知道這一局裡看到、聽到的事，禁止說出${u}沒透露過的背景、習慣或喜好。`,
        `${c}怎麼追：`,
        "- 每一段用一個具體的招：一個看得見的行動，從他的性格、身分和眼前的場景長出來，讓兩人的關係比上一段往前一點。禁止只靠說好聽的話。",
        `- 先接住${u}上一個回應，再出這一段的招；那個回應要真的影響他怎麼做。`,
        "- 禁止重複用過的招；換個地點、換個說法但做同一件事也算重複。",
        `- ${u}冷淡、拒絕或躲開時，他這一段先退一步：停下來、留出距離、尊重${u}的意思，之後才換別的方式。禁止糾纏、逼問、強行碰觸、拿人情要求回報，禁止把拒絕當成害羞。`,
        "寫法：",
    ];
}

const STAGES = [
    { name: "認識", rule: "他只是被勾起好奇：搭上話、一起處理眼前的事、讓對方記得他。禁止調情、告白、曖昧的觸碰和承諾，禁止一見面就認定對方。" },
    { name: "試探", rule: "他找得到理由再靠近一次，確認對方願不願意讓他待在旁邊；可以有一點只對對方才有的不同。禁止告白、擁抱、親吻。" },
    { name: "靠近", rule: "兩人有了單獨相處、一起做一件事的時間，他讓對方看見平常不給別人看的一面；對方願意時才可以有很短的觸碰。禁止說破心意。" },
    { name: "心動", rule: "他用自己的方式讓心意藏不住，也認真問對方的意思；對方有回應才更親近，決定權留給對方。" },
];
/** 低於這個值就算進度落後，親近程度往回收 */
const STAGE_FLOOR = [0, 8, 25, 45];

/** 依總回合數分成四個階段；第一回一定是認識，最後一回一定是心動 */
export function courtshipStage(round: number, total: number): number {
    if (round <= 1) return 0;
    if (round >= total) return STAGES.length - 1;
    return Math.max(0, Math.ceil(round / total * STAGES.length) - 1);
}

function stageLines(brief: People, game: Pick<StrategyGame, "totalRounds">, round: number, affection: number): string {
    const c = brief.character.name;
    const stage = courtshipStage(round, game.totalRounds);
    return [
        `【這一段的進度】第 ${round}/${game.totalRounds} 段，階段：${STAGES[stage].name}。${STAGES[stage].rule}`,
        affection < STAGE_FLOOR[stage] ? `心動值還低：${c}的心意可以走到這個階段，兩人的親近程度要照對方的態度往回收，禁止寫成已經很親密。` : "",
        round >= game.totalRounds && round > 1 ? `這是最後一段：${c}把最想讓對方知道的事好好說出來或做出來，停在等對方回答的時刻，禁止先寫出結果。` : "",
    ].filter(Boolean).join("\n");
}

/** 他用過的招：模型自己標的優先，沒標就拿那段最後一句寫到他的話 */
export function usedMoves(rounds: StrategyRound[], name: string): string[] {
    return rounds.slice(-12).map(r => {
        if (r.move) return r.move;
        const sentences = (r.scene ?? "").match(/[^。！？\n]+[。！？]」?/g) ?? [];
        return ([...sentences].reverse().find(x => x.includes(name)) ?? "").trim().slice(0, 60);
    }).filter(Boolean);
}

// 相遇的變化由程式抽：模型自己想，每次都會想到差不多的
const MEET_PLACES = ["便利商店", "書店", "候診區", "捷運月台", "自助洗衣店", "美術館", "大樓頂樓", "河堤", "傳統市場", "機場候機室", "花店", "深夜食堂", "圖書館", "計程車招呼站", "陶藝教室", "動物醫院", "電影院", "登山步道", "郵局", "天橋", "二手唱片行", "咖啡店", "海邊", "老社區巷口", "故障的電梯", "展覽撤場的現場"];
const MEET_WORLD_PLACES = ["出入口", "人多的集會場所", "交通工具或轉運的地方", "高處", "水邊", "存放書或舊物的地方", "吃東西的地方", "製作或修理東西的地方", "醫治的地方", "長廊或通道", "買賣東西的地方", "臨時避難的地方", "偏僻的小路", "正在辦活動的場地", "很久沒人用的地方", "種滿植物的地方"];
const MEET_TIMES = ["清晨", "上午", "正午", "午後", "傍晚", "入夜", "深夜"];
const MEET_CAUSES = ["拿錯東西", "其中一人需要幫忙", "想要同一樣東西", "被同一件意外困住", "臨時被湊在一起做事", "對同一件事看法相反", "其中一人走錯地方", "其中一人正在躲開某件事", "一起目擊一件事", "被旁人誤會成一起的", "遺落的東西被撿到", "先後順序出了差錯", "一人在工作、另一人來辦事", "為了照顧同一隻動物", "一起幫一個陌生人"];

/** 抽這局的相遇；最近用過的地點和起因先避開 */
export function pickMeet(mode: StrategyMode, recent: string[], rand: () => number = Math.random): string {
    const used = new Set(recent.slice(0, 10).flatMap(m => m.split("・")));
    const pick = (list: string[]) => {
        const fresh = list.filter(x => !used.has(x));
        const from = fresh.length ? fresh : list;
        return from[Math.min(from.length - 1, Math.floor(rand() * from.length))];
    };
    const time = MEET_TIMES[Math.min(MEET_TIMES.length - 1, Math.floor(rand() * MEET_TIMES.length))];
    return [pick(mode === "world" ? MEET_WORLD_PLACES : MEET_PLACES), time, pick(MEET_CAUSES)].join("・");
}

const recentMeets = (): string[] => loadStrategyGames().map(g => g.meet).filter((m): m is string => !!m);

/** 第一段：第一次遇見，人在同一個地方 */
function openingPrompt(brief: People, game: StrategyGame, recent: string[]): string {
    const c = brief.character.name;
    const u = brief.userName;
    const [place, time, cause] = (game.meet ?? "").split("・");
    return [
        `開始第一段。這局共 ${game.totalRounds} 段，心動值從 0/100 開始。`,
        [
            "【這一局的相遇】",
            `- ${c}和${u}第一次遇見，兩個人都在現場、面對面。禁止寫成打電話、傳訊息、視訊、投影、只聞其聲或夢裡相見。`,
            `- 地點：${place}。時段：${time}。遇上的起因：${cause}。`,
            `- 地點和${c}的身分${game.mode === "world" ? "或世界觀" : ""}對不上時，換成他會去、性質最接近的地方，時段和起因照舊。`,
            isCustomWorld(game) ? "- 世界觀寫了時段時，時段照世界觀，不用上面抽到的；起因需要說話才成立而世界觀不能說話時，改成看得見的動作。" : "",
            `- 起因需要有人先做什麼時，由${c}、旁人或環境來，禁止替${u}行動；${u}為什麼在場一句帶過就好，禁止替${u}編職業、背景或心情。`,
            recent.length ? `- 前幾局用過的相遇，禁止寫得相近：${recent.slice(0, 5).join("；")}。` : "",
        ].filter(Boolean).join("\n"),
        stageLines(brief, game, 1, 0),
    ].join("\n\n");
}

/** 她自己寫的世界觀（不是內建那幾種） */
const isCustomWorld = (game: Pick<StrategyGame, "mode" | "world">): boolean => game.mode === "world" && !!game.world && !STRATEGY_WORLDS.includes(game.world);

export function storyRules(brief: People, game: Pick<StrategyGame, "mode" | "world"> & Partial<Pick<StrategyGame, "fromZero" | "totalRounds">>): string {
    const c = brief.character.name;
    const u = brief.userName;
    const customWorld = isCustomWorld(game);
    return [
        ...(game.fromZero ? fromZeroRules(brief, game) : [
            `現在一起玩「攻略本」：這次反過來，是${c}想攻略${u}，讓${u}心動。${c}主動出招，但做的事要符合他的性格，不要變成另一個人。`,
            game.mode === "world"
                ? `故事發生在「${game.world || "都市"}」的遊戲世界，他們都是這個世界裡的人（身分可以照世界觀調整，性格和關係底色不變）。像戀愛遊戲那樣寫：【劇情】第一行寫「地點・時間」，接著是場景與對白。`
                : "用細膩的小說筆法寫。",
        ]),
        ...strategyNarrationRules(brief),
        // 自己寫的世界觀可能不能說話、不能寫字，或限定時段；內建的幾種照原本
        customWorld ? "- 這個世界觀先決定兩人能怎麼溝通、現在是什麼時段。世界觀寫了不能說話、不能出聲或不能寫字時，劇情和三個選項都照它，改用動作、表情、手勢，禁止寫出對白，下面的對白句數和「一句話」這時不適用。" : "",
        `- 每段${lengthLimitText("strategy") || "約 500～800 字"}，分成幾個段落；對白約 4–7 句。寫到一個等著對方回應的時刻就停。`,
        `接著給${u}三個可能的反應，走向要不同（例如接受、試探、閃躲）。每個 25～60 字：${u}的一個具體動作加一句話（話用「」）${customWorld ? "；世界觀不能說話時只寫動作，三個動作的意思要分得出來" : ""}，稱呼照上面的規則。三個都要寫，禁止省略或留空。`,
        "輸出格式嚴格如下，不要加其他說明：",
        `【心動】+數字或-數字（只在${u}剛回應過時寫：判斷這個回應代表${u}對${c}多心動，-10 到 +${maxGainOf({ fromZero: game.fromZero, totalRounds: game.totalRounds ?? 8 })} 的整數；第一段不用寫）`,
        game.fromZero ? `【招】這一段${c}用的招，20 字以內` : "",
        "【劇情】",
        "這一段",
        "【選項】",
        "A. 第一個",
        "B. 第二個",
        "C. 第三個",
    ].filter(Boolean).join("\n");
}

/** 前情最多這麼多字：12 段全文約一萬字，平常碰不到；她自己寫很長時才會用上 */
export const TRANSCRIPT_LIMIT = 40000;
const SHORT_SCENE = 200;

/** 只留結尾幾句完整的 */
function sceneTail(scene: string): string {
    if (scene.length <= SHORT_SCENE) return scene;
    const tail = scene.slice(-SHORT_SCENE);
    const at = tail.search(/[。！？\n]/);
    return `（前面略）${(at >= 0 ? tail.slice(at + 1).replace(/^[」』\s]+/, "") : "") || tail}`;
}

/** 整局都帶，每段到結尾都完整；真的太長才從最舊的開始只留結尾 */
export function strategyTranscript(userName: string, rounds: StrategyRound[], limit = TRANSCRIPT_LIMIT): string {
    const line = (r: StrategyRound, i: number, short: boolean) => [
        `第 ${i + 1} 段：${short ? sceneTail(r.scene ?? "") : r.scene ?? ""}`,
        r.choice !== undefined ? `${userName}的回應：${r.choice}` : "",
    ].filter(Boolean).join("\n");
    const parts = rounds.map((r, i) => line(r, i, false));
    let size = parts.reduce((n, p) => n + p.length, 0);
    for (let i = 0; i < parts.length - 1 && size > limit; i++) {
        const short = line(rounds[i], i, true);
        size -= parts[i].length - short.length;
        parts[i] = short;
    }
    return parts.join("\n\n");
}

/** 寫下一段（重寫也用這個）：前情；從零開始的局再加進度和用過的招 */
function nextPrompt(brief: Brief, game: StrategyGame, note = ""): string {
    const done = answeredRounds(game);
    const moves = game.fromZero ? usedMoves(game.rounds, brief.character.name) : [];
    return [
        `目前心動值 ${game.affection}/100，已經 ${done}/${game.totalRounds} 段。`,
        strategyTranscript(brief.userName, game.rounds),
        game.fromZero ? stageLines(brief, game, done + 1, game.affection) : "",
        moves.length ? `【用過的招，禁止重複】\n${moves.map(m => `- ${m}`).join("\n")}` : "",
        `先評估${brief.userName}剛才的回應，再寫下一段${note}。`,
    ].filter(Boolean).join("\n\n");
}

type Written = { delta: number; round: Omit<StrategyRound, "affectionAfter"> };

async function writeScene(brief: Brief, game: StrategyGame, user: string): Promise<Written> {
    const reply = await call(brief, storyRules(brief, game), user);
    const out = parseSceneOutput(reply.content, maxGainOf(game));
    if (!out) throw new Error("這次沒寫成，再試一次");
    return { delta: out.delta ?? 0, round: { scene: out.scene, ...settleCut(out.options, reply.cut), ...(out.move ? { move: out.move } : {}) } };
}

/** 結算上一段、接上新的一段 */
function appendScene(game: StrategyGame, { delta, round }: Written): StrategyGame {
    const affection = clampAffection(game.affection + delta);
    const rounds = [...game.rounds];
    rounds[rounds.length - 1] = { ...rounds[rounds.length - 1], delta, affectionAfter: affection };
    rounds.push({ ...round, affectionAfter: affection });
    return { ...game, affection, rounds };
}

export async function startStrategyGame(input: { characterId: string; mode: StrategyMode; world?: string; totalRounds: number }): Promise<StrategyGame> {
    const now = new Date().toISOString();
    const base: StrategyGame = {
        id: `sg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId: input.characterId,
        mode: input.mode,
        world: input.mode === "world" ? (input.world?.trim() || "都市") : undefined,
        totalRounds: input.totalRounds,
        affection: input.mode === "quiz" ? START_AFFECTION : 0,
        rounds: [],
        status: "playing",
        createdAt: now,
        updatedAt: now,
    };
    if (input.mode === "quiz") return putGame(base);
    const recent = recentMeets();
    const game: StrategyGame = { ...base, fromZero: true, meet: pickMeet(input.mode, recent) };
    const brief = buildZeroBrief(input.characterId);
    const { round } = await writeScene(brief, game, openingPrompt(brief, game, recent));
    return putGame({ ...game, rounds: [{ ...round, affectionAfter: game.affection }] });
}

/** 你回應目前這段：結算心動，寫下一段；最後一段回應完直接寫結局。 */
export async function answerStrategyScene(game: StrategyGame, choice: string): Promise<StrategyGame> {
    const text = choice.trim();
    if (!text) throw new Error("先選一個或自己寫");
    const cur = game.rounds[game.rounds.length - 1];
    if (!cur || cur.choice !== undefined) throw new Error("這段已經回應過了");
    const answered: StrategyGame = { ...game, rounds: [...game.rounds.slice(0, -1), { ...cur, choice: text }] };
    if (answeredRounds(answered) >= game.totalRounds) return finishStrategyGame(answered);

    const brief = await briefFor(game, `${cur.scene ?? ""}\n${text}`);
    return updateGame(appendScene(answered, await writeScene(brief, answered, nextPrompt(brief, answered))));
}

/** 重寫目前這段（還沒回應的那段）。上一段的心動結算一起重算。 */
export async function rerollStrategyScene(game: StrategyGame): Promise<StrategyGame> {
    const cur = game.rounds[game.rounds.length - 1];
    if (!cur || cur.choice !== undefined || game.status !== "playing") throw new Error("這段不能重寫");
    const prev = game.rounds[game.rounds.length - 2];
    if (!prev) {
        const brief = await briefFor(game, "攻略 約會 心動");
        // 換一個開場：從零開始的局重抽一次相遇（這局原本那個也在避開的清單裡）
        const recent = recentMeets();
        const next = game.fromZero ? { ...game, meet: pickMeet(game.mode, [game.meet ?? "", ...recent]) } : game;
        const { round } = await writeScene(brief, next, next.fromZero
            ? openingPrompt(brief, next, recent)
            : `開始第一段。這局共 ${game.totalRounds} 段，心動值從 ${START_AFFECTION}/100 開始。換一個開場。`);
        return updateGame({ ...next, rounds: [{ ...round, affectionAfter: game.affection }] });
    }
    // 結算前的值看再前一段記下來的：心動碰到 0 或 100 時，用加減倒推會算錯
    const before = game.rounds[game.rounds.length - 3]?.affectionAfter ?? (game.fromZero ? 0 : START_AFFECTION);
    const rewound: StrategyGame = { ...game, affection: before, rounds: game.rounds.slice(0, -1) };
    rewound.rounds[rewound.rounds.length - 1] = { ...prev, delta: undefined, affectionAfter: before };
    const brief = await briefFor(game, `${prev.scene ?? ""}\n${prev.choice ?? ""}`);
    return updateGame(appendScene(rewound, await writeScene(brief, rewound, nextPrompt(brief, rewound, "（換個寫法）"))));
}

/** 選項沒寫齊時她按「重試」：正文留著只補選項；正文停在半句就從斷點接著寫完再補。 */
export async function retryStrategyOptions(game: StrategyGame): Promise<StrategyGame> {
    const cur = game.rounds[game.rounds.length - 1];
    if (!cur || game.status !== "playing" || !sceneUnfinished(cur)) throw new Error("這段已經寫完了");
    const resume = sceneCutMidway(cur);
    const scene = cur.scene ?? "";
    const brief = await briefFor(game, scene);
    const reply = await call(brief, storyRules(brief, game), [
        strategyTranscript(brief.userName, game.rounds),
        resume
            ? `${llmResumeInstruction(scene)}\n這次只輸出【劇情】（只有接下去的部分）和【選項】，禁止寫其他標籤。`
            : "最後一段的正文已經寫好，只差選項。這次只輸出【選項】和 A、B、C 三個選項，接在那段的最後一刻，禁止重寫或接著寫劇情。",
    ].join("\n\n"));
    const more = resume ? parseSceneOutput(reply.content) : null;
    const nextScene = !more ? scene : more.scene.startsWith(scene) ? more.scene : `${scene}${more.scene}`;
    const settled = settleCut(more?.options ?? parseOptionsOnly(reply.content), reply.cut);
    if (nextScene === scene && settled.options.length <= (cur.options?.length ?? 0)) throw new Error("選項這次沒寫出來，再試一次");
    return updateGame({ ...game, rounds: [...game.rounds.slice(0, -1), { ...cur, cut: undefined, scene: nextScene, ...settled }] });
}

// ── 出題 ──

export async function draftStrategyQuiz(characterId: string): Promise<{ question: string; options: string[] }> {
    const brief = await buildBrief(characterId, "情境題 選擇");
    const { content: raw } = await call(
        brief,
        [
            `幫${brief.userName}出一道情境題，用來考你在某個情況下會怎麼做（跟你們的關係或日常有關，有點小心機更好）。三個選項要都說得通、方向不同。`,
            "輸出格式嚴格如下：",
            "【題目】一到兩句情境",
            "【A】選項一",
            "【B】選項二",
            "【C】選項三",
        ].join("\n"),
        "出一題。",
        800,
    );
    const out = parseQuizDraft(raw);
    if (!out) throw new Error("這次沒出好，再試一次");
    return out;
}

export async function answerStrategyQuiz(game: StrategyGame, input: { question: string; options: QuizOption[]; guess?: number }): Promise<StrategyGame> {
    if (game.status === "ended") throw new Error("這局已經結束了");
    // 題目已經出滿（上次寫結局失敗）：直接補寫結局，不再多加一題
    if (answeredRounds(game) >= game.totalRounds) return finishStrategyGame(game);
    const question = input.question.trim();
    const options = input.options.map(o => ({ text: o.text.trim(), delta: Math.max(-20, Math.min(20, Math.round(Number(o.delta) || 0))) }));
    if (!question || options.length !== 3 || options.some(o => !o.text)) throw new Error("題目和三個選項都要寫");
    const brief = await buildBrief(game.characterId, `${question}\n${options.map(o => o.text).join("\n")}`);
    const { content: raw } = await call(
        brief,
        [
            `${brief.userName}出了一道題考你。請完全照你的性格和你們的關係選一個，誠實選，不要為了討好。`,
            "輸出格式嚴格如下：",
            "【選擇】A、B 或 C",
            "【理由】一到三句，用你自己的口吻對著對方說",
        ].join("\n"),
        `【題目】${question}\nA. ${options[0].text}\nB. ${options[1].text}\nC. ${options[2].text}`,
        600,
    );
    const pick = parseQuizPick(raw);
    if (!pick) throw new Error("他這次沒選好，再試一次");
    const affection = clampAffection(game.affection + options[pick.picked].delta);
    const round: StrategyRound = { question, quizOptions: options, guess: input.guess, picked: pick.picked, reason: pick.reason, affectionAfter: affection };
    const next = updateGame({ ...game, affection, rounds: [...game.rounds, round] });
    return answeredRounds(next) >= next.totalRounds ? finishStrategyGame(next) : next;
}

/** 這局猜中、猜錯、跳過沒猜各幾題；畫面和結局都用這一份 */
export function quizTally(game: Pick<StrategyGame, "rounds">): { hits: number; misses: number; skips: number } {
    const answered = game.rounds.filter(r => r.picked !== undefined);
    const guessed = answered.filter(r => r.guess !== undefined && r.guess !== null);
    const hits = guessed.filter(r => r.guess === r.picked).length;
    return { hits, misses: guessed.length - hits, skips: answered.length - guessed.length };
}

export function quizTallyText(game: Pick<StrategyGame, "rounds">): string {
    const { hits, misses, skips } = quizTally(game);
    return `猜中 ${hits}・猜錯 ${misses}・跳過 ${skips}`;
}

const letterOf = (index: number) => "ABC"[index] ?? "";

/** 結局用的題目紀錄：她猜了什麼一起寫 */
function quizStory(u: string, rounds: StrategyRound[]): string {
    return rounds.map((r, i) => {
        const guess = r.guess === undefined || r.guess === null ? `${u}這題跳過沒猜`
            : r.guess === r.picked ? `${u}猜中了`
                : `${u}猜 ${letterOf(r.guess)}「${r.quizOptions?.[r.guess]?.text ?? ""}」，沒猜中`;
        return `第 ${i + 1} 題：${r.question}\n你選了：${r.quizOptions?.[r.picked ?? 0]?.text ?? ""}（${r.reason ?? ""}）\n${guess}`;
    }).join("\n\n");
}

// ── 結局 ──

/** 從零開始的局：結局老實照心動值，沒追到就是沒追到 */
function fromZeroEnding(brief: People, game: StrategyGame, pending: boolean): string[] {
    const c = brief.character.name;
    const u = brief.userName;
    const done = answeredRounds(game);
    return [
        `「攻略本」這一局結束了，由你來寫結局。這一局${c}和${u}從陌生人開始，${c}一路追求${u}。`,
        `結局只看最後的心動值${pending ? `（目前的值加上你對${u}最後回應的評估）` : ""}，禁止為了圓滿而放寬：`,
        `- 80 以上：追到了，${u}一路的回應已經足以讓兩人在一起。`,
        "- 50～79：還沒在一起，但彼此有好感，留下明確的下一次。",
        "- 20～49：沒追到，兩人停在認識的人或朋友，他接受這個結果。",
        "- 19 以下：沒追到，兩人各自回到原本的生活。",
        `沒追到時禁止寫成在一起、禁止暗示${u}其實動心，也禁止責怪${u}；語氣可以溫柔，要像${c}。`,
        done < game.totalRounds ? `這局提前結束，只走了 ${done}/${game.totalRounds} 段：收在目前走到的地方，禁止補寫沒發生的進展。` : "",
        `這一局以外的過去都不存在：角色設定裡${c}和${u}的關係、舊稱呼、共同回憶，禁止提起或暗示。${u}在這一局沒說過名字的話，禁止${c}叫出來。`,
        "寫法：",
    ];
}

export async function finishStrategyGame(game: StrategyGame): Promise<StrategyGame> {
    if (game.status === "ended") return game;
    const brief = await briefFor(game, "結局 心動");
    const u = brief.userName;
    const last = game.rounds[game.rounds.length - 1];
    const pendingStory = game.mode !== "quiz" && last?.choice !== undefined && last.delta === undefined;
    const story = game.mode === "quiz"
        ? quizStory(u, game.rounds)
        : strategyTranscript(u, game.rounds);
    const maxGain = maxGainOf(game);
    const { content: raw, cut } = await call(
        brief,
        [
            ...(game.fromZero ? fromZeroEnding(brief, game, pendingStory) : [
                `「攻略本」這一局結束了，由你來寫結局。心動值高就圓滿一點，低就留點遺憾，但都要溫柔、像${brief.character.name}。`,
            ]),
            game.mode === "world" ? `故事發生在「${game.world || "都市"}」的遊戲世界，這個世界的規則和限制到結局都照舊，禁止寫出違反的情節。` : "",
            ...strategyNarrationRules(brief),
            pendingStory ? `先評估${u}最後的回應（-10 到 +${maxGain}）。` : "",
            "輸出格式嚴格如下：",
            pendingStory ? "【心動】+數字或-數字" : "",
            "【結局】一句短標題",
            "【正文】300～500 字的結局，分成幾個段落",
            `【評語】一句${brief.character.name}對這局的真心話（用他自己的口吻對${u}說）`,
        ].filter(Boolean).join("\n"),
        `目前心動值 ${game.affection}/100。${game.mode === "quiz" ? `${u}猜你會選哪個：${quizTallyText(game)}。跳過的不算猜錯。` : ""}\n\n${story}`,
    );
    const out = parseEndingOutput(raw, maxGain);
    if (!out) throw new Error("結局沒寫成，再試一次");
    // 停在半路的不當成結局：這一局照樣留著，可以再寫一次
    if (cut && !endsClean(out.comment)) throw new Error("結局沒收完整，這一局先留著，可以再寫一次");
    let affection = game.affection;
    const rounds = [...game.rounds];
    if (pendingStory) {
        const delta = out.delta ?? 0;
        affection = clampAffection(affection + delta);
        rounds[rounds.length - 1] = { ...last, delta, affectionAfter: affection };
    }
    return updateGame({ ...game, affection, rounds, status: "ended", ending: { title: out.title, text: out.text, comment: out.comment } });
}
