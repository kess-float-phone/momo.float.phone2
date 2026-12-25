// lib/strategy-book.ts — 攻略本：反過來由他攻略你。三種玩法：小說、遊戲世界、你出題他三選一。
// 提示詞跟脆回覆同一套做法：角色設定＋核心記憶＋相關記憶＋最近私聊，API 用角色的聊天繫結。
// 每一步都是「模型回來、解析成功」才寫進存檔，失敗不改心動值也不推進回合。

import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";
import { createOrGetSession, loadChatMessages, getChatMessagePreview } from "./chat-storage";
import { kvGet, kvSet } from "./kv-db";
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

function parseDelta(raw: string | null, min: number, max: number): number | undefined {
    if (!raw) return undefined;
    // 連字號放最前面：放中間會被當成字元範圍，半形負號就讀不到
    const m = raw.match(/[-+＋－−]?\s*\d+/);
    if (!m) return undefined;
    const n = Number(m[0].replace(/[＋\s]/g, "").replace(/[－−]/g, "-"));
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : undefined;
}

export function parseOptions(raw: string | null): string[] {
    if (!raw) return [];
    return raw.split("\n")
        .map(line => line.trim().replace(/^[（(]?[A-Ca-cＡ-Ｃ1-3][)）.、．:：]\s*/, "").trim())
        .filter(line => line.length > 0)
        .slice(0, 3);
}

export type ParsedScene = { delta?: number; scene: string; options: string[] };

/** 小說／遊戲世界的一段：【心動】（可省）【劇情】【選項】。沒有劇情就算失敗。 */
export function parseSceneOutput(text: string): ParsedScene | null {
    const clean = stripFences(text);
    let scene = section(clean, "劇情") ?? section(clean, "剧情");
    const options = parseOptions(section(clean, "選項") ?? section(clean, "选项"));
    if (!scene) {
        // 模型沒寫標籤：整段去掉心動、選項後當劇情
        const body = clean.replace(/【心動】[^\n]*\n?/, "").split(/【選項】|【选项】/)[0].trim();
        scene = body.length >= 20 ? body : null;
    }
    if (!scene) return null;
    return { delta: parseDelta(section(clean, "心動"), -10, 15), scene, options };
}

export function parseEndingOutput(text: string): (StrategyEnding & { delta?: number }) | null {
    const clean = stripFences(text);
    let body = section(clean, "正文");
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
        delta: parseDelta(section(clean, "心動"), -10, 15),
        title: (section(clean, "結局") ?? "").split("\n")[0].trim() || "這一局",
        text: body,
        comment: (section(clean, "評語") ?? "").trim(),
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

type Brief = { character: Character; apiConfig: ApiConfig; userName: string; userGender?: string; background: string };

async function buildBrief(characterId: string, query: string): Promise<Brief> {
    const character = loadCharacters().find(c => c.id === characterId);
    if (!character) throw new Error("找不到這個角色");
    const slot = resolveAppBinding(loadBindingConfig(), character.id, "strategy");
    const apiConfig = slot.apiConfigId ? loadApiConfigs().find(c => c.id === slot.apiConfigId) : undefined;
    if (!apiConfig) throw new Error(NO_API_MESSAGE);
    const identity = resolveUserIdentity(character.id, "chat");
    // 沒設定使用者名字時叫「對方」：用「你」會和角色自稱的「你」混在一起（例如「你想攻略你」）
    const userName = identity?.name?.trim() || "對方";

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
        identity?.bio?.trim() ? `【${userName}的資料】\n${identity.bio.trim()}` : "",
        coreText ? `【你對${userName}的核心記憶】\n${coreText}` : "",
        longTermText ? `【可能相關的記憶】\n${longTermText}` : "",
        recent ? `【你們最近的私聊】\n${recent}` : "",
    ];
    return { character, apiConfig, userName, userGender: identity?.gender, background: lines.filter(Boolean).join("\n\n") };
}

// 一段約 500～800 字加三個選項：2000 不夠（思考型模型還會先用掉一些），放寬到 3500
async function call(brief: Brief, system: string, user: string, maxTokens = 3500): Promise<string> {
    const result = await simpleLLMCall(
        brief.apiConfig,
        [
            { role: "system", content: `${brief.background}\n\n${system}` },
            { role: "user", content: user },
        ],
        { temperature: 0.9, max_tokens: maxTokens, label: `攻略本:${brief.character.name}` },
    );
    if (!result.content) throw new Error(result.error || "這次沒寫成，再試一次");
    return result.content;
}

// ── 小說／遊戲世界 ──

/** 小說體的寫法（劇情與結局共用）：第三人稱、稱呼一致、分段對白、配角、換詞、只寫發生過的 */
export function strategyNarrationRules(brief: Pick<Brief, "character" | "userName" | "userGender">): string[] {
    const c = brief.character.name;
    const u = brief.userName;
    const { third, second } = userPronouns(brief.userGender);
    return [
        `- 第三人稱敘事：你是執筆的作者，${c}用名字或他／她，不寫成「我」；${u}用名字${third ? `或「${third}」` : ""}，敘述裡不用「你」「妳」；對白裡${c}當面叫${u}時一律寫「${second}」。`,
        `- 光影、聲音、溫度、場景裡的物件和${c}的動作、神情、對白交織著寫；先寫清楚他做了什麼、現場因此有什麼改變，再挑一個瞬間放慢寫特寫。`,
        "- 段落分明、標點正確；對白另起一段、用「」。",
        `- 場上${u}以外的配角可以說話、行動。`,
        "- 輕輕、微微、故意這類詞一段最多用一次，句型和前幾段錯開，多寫這個場景才有的細節。",
        `- ${u}的言行只照${u}實際選的、寫的，不替${u}說話、決定反應或編沒發生過的事。`,
        "- 繁體中文（台灣用語）。",
    ];
}

export function storyRules(brief: Pick<Brief, "character" | "userName" | "userGender">, game: Pick<StrategyGame, "mode" | "world">): string {
    const c = brief.character.name;
    const u = brief.userName;
    return [
        `現在一起玩「攻略本」：這次反過來，是${c}想攻略${u}，讓${u}心動。${c}主動出招，但做的事要符合他的性格，不要變成另一個人。`,
        game.mode === "world"
            ? `故事發生在「${game.world || "都市"}」的遊戲世界，他們都是這個世界裡的人（身分可以照世界觀調整，性格和關係底色不變）。像戀愛遊戲那樣寫：【劇情】第一行寫「地點・時間」，接著是場景與對白。`
            : "用細膩的小說筆法寫。",
        ...strategyNarrationRules(brief),
        "- 每段約 500～800 字，分成幾個段落；對白約 4–7 句。寫到一個等著對方回應的時刻就停。",
        `接著給${u}三個可能的反應，走向要不同（例如接受、試探、閃躲）。每個 25～60 字：${u}的一個具體動作加一句話（話用「」），稱呼照上面的規則。`,
        "輸出格式嚴格如下，不要加其他說明：",
        `【心動】+數字或-數字（只在${u}剛回應過時寫：判斷這個回應代表${u}對${c}多心動，-10 到 +15 的整數；第一段不用寫）`,
        "【劇情】",
        "這一段",
        "【選項】",
        "A. 第一個",
        "B. 第二個",
        "C. 第三個",
    ].join("\n");
}

function transcript(brief: Brief, game: StrategyGame): string {
    const keepFull = 4;
    return game.rounds.map((r, i) => {
        const full = i >= game.rounds.length - keepFull;
        const scene = r.scene ? (full ? r.scene : `${r.scene.slice(0, 80)}…`) : "";
        return [`第 ${i + 1} 段：${scene}`, r.choice !== undefined ? `${brief.userName}的回應：${r.choice}` : ""].filter(Boolean).join("\n");
    }).join("\n\n");
}

export async function startStrategyGame(input: { characterId: string; mode: StrategyMode; world?: string; totalRounds: number }): Promise<StrategyGame> {
    const now = new Date().toISOString();
    const base: StrategyGame = {
        id: `sg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId: input.characterId,
        mode: input.mode,
        world: input.mode === "world" ? (input.world?.trim() || "都市") : undefined,
        totalRounds: input.totalRounds,
        affection: START_AFFECTION,
        rounds: [],
        status: "playing",
        createdAt: now,
        updatedAt: now,
    };
    if (input.mode === "quiz") return putGame(base);
    const brief = await buildBrief(input.characterId, "攻略 約會 心動");
    const out = parseSceneOutput(await call(brief, storyRules(brief, base), `開始第一段。這局共 ${base.totalRounds} 段，心動值從 ${START_AFFECTION}/100 開始。`));
    if (!out) throw new Error("這次沒寫成，再試一次");
    return putGame({ ...base, rounds: [{ scene: out.scene, options: out.options, affectionAfter: base.affection }] });
}

/** 你回應目前這段：結算心動，寫下一段；最後一段回應完直接寫結局。 */
export async function answerStrategyScene(game: StrategyGame, choice: string): Promise<StrategyGame> {
    const text = choice.trim();
    if (!text) throw new Error("先選一個或自己寫");
    const cur = game.rounds[game.rounds.length - 1];
    if (!cur || cur.choice !== undefined) throw new Error("這段已經回應過了");
    const answered: StrategyGame = { ...game, rounds: [...game.rounds.slice(0, -1), { ...cur, choice: text }] };
    if (answeredRounds(answered) >= game.totalRounds) return finishStrategyGame(answered);

    const brief = await buildBrief(game.characterId, `${cur.scene ?? ""}\n${text}`);
    const out = parseSceneOutput(await call(
        brief,
        storyRules(brief, game),
        `目前心動值 ${game.affection}/100，已經 ${answeredRounds(answered)}/${game.totalRounds} 段。\n\n${transcript(brief, answered)}\n\n先評估${brief.userName}剛才的回應，再寫下一段。`,
    ));
    if (!out) throw new Error("這次沒寫成，再試一次");
    const delta = out.delta ?? 0;
    const affection = clampAffection(game.affection + delta);
    const rounds = [...answered.rounds];
    rounds[rounds.length - 1] = { ...rounds[rounds.length - 1], delta, affectionAfter: affection };
    rounds.push({ scene: out.scene, options: out.options, affectionAfter: affection });
    return updateGame({ ...answered, affection, rounds });
}

/** 重寫目前這段（還沒回應的那段）。上一段的心動結算一起重算。 */
export async function rerollStrategyScene(game: StrategyGame): Promise<StrategyGame> {
    const cur = game.rounds[game.rounds.length - 1];
    if (!cur || cur.choice !== undefined || game.status !== "playing") throw new Error("這段不能重寫");
    const prev = game.rounds[game.rounds.length - 2];
    if (!prev) {
        const brief = await buildBrief(game.characterId, "攻略 約會 心動");
        const out = parseSceneOutput(await call(brief, storyRules(brief, game), `開始第一段。這局共 ${game.totalRounds} 段，心動值從 ${START_AFFECTION}/100 開始。換一個開場。`));
        if (!out) throw new Error("這次沒寫成，再試一次");
        return updateGame({ ...game, rounds: [{ scene: out.scene, options: out.options, affectionAfter: game.affection }] });
    }
    const before = clampAffection(game.affection - (prev.delta ?? 0));
    const rewound: StrategyGame = { ...game, affection: before, rounds: game.rounds.slice(0, -1) };
    rewound.rounds[rewound.rounds.length - 1] = { ...prev, delta: undefined, affectionAfter: before };
    const brief = await buildBrief(game.characterId, `${prev.scene ?? ""}\n${prev.choice ?? ""}`);
    const out = parseSceneOutput(await call(
        brief,
        storyRules(brief, game),
        `目前心動值 ${before}/100，已經 ${answeredRounds(rewound)}/${game.totalRounds} 段。\n\n${transcript(brief, rewound)}\n\n先評估${brief.userName}剛才的回應，再寫下一段（換個寫法）。`,
    ));
    if (!out) throw new Error("這次沒寫成，再試一次");
    const delta = out.delta ?? 0;
    const affection = clampAffection(before + delta);
    const rounds = [...rewound.rounds];
    rounds[rounds.length - 1] = { ...rounds[rounds.length - 1], delta, affectionAfter: affection };
    rounds.push({ scene: out.scene, options: out.options, affectionAfter: affection });
    return updateGame({ ...rewound, affection, rounds });
}

// ── 出題 ──

export async function draftStrategyQuiz(characterId: string): Promise<{ question: string; options: string[] }> {
    const brief = await buildBrief(characterId, "情境題 選擇");
    const raw = await call(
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
    const raw = await call(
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

/** 這局猜中幾題 */
export function quizHits(game: StrategyGame): number {
    return game.rounds.filter(r => r.guess !== undefined && r.guess === r.picked).length;
}

// ── 結局 ──

export async function finishStrategyGame(game: StrategyGame): Promise<StrategyGame> {
    if (game.status === "ended") return game;
    const brief = await buildBrief(game.characterId, "結局 心動");
    const u = brief.userName;
    const last = game.rounds[game.rounds.length - 1];
    const pendingStory = game.mode !== "quiz" && last?.choice !== undefined && last.delta === undefined;
    const story = game.mode === "quiz"
        ? game.rounds.map((r, i) => `第 ${i + 1} 題：${r.question}\n你選了：${r.quizOptions?.[r.picked ?? 0]?.text ?? ""}（${r.reason ?? ""}）`).join("\n\n")
        : transcript(brief, game);
    const raw = await call(
        brief,
        [
            `「攻略本」這一局結束了，由你來寫結局。心動值高就圓滿一點，低就留點遺憾，但都要溫柔、像${brief.character.name}。`,
            ...strategyNarrationRules(brief),
            pendingStory ? `先評估${u}最後的回應（-10 到 +15）。` : "",
            "輸出格式嚴格如下：",
            pendingStory ? "【心動】+數字或-數字" : "",
            "【結局】一句短標題",
            "【正文】300～500 字的結局，分成幾個段落",
            `【評語】一句${brief.character.name}對這局的真心話（用他自己的口吻對${u}說）`,
        ].filter(Boolean).join("\n"),
        `目前心動值 ${game.affection}/100。${game.mode === "quiz" ? `${u}猜中 ${quizHits(game)} 題。` : ""}\n\n${story}`,
        2000,
    );
    const out = parseEndingOutput(raw);
    if (!out) throw new Error("結局沒寫成，再試一次");
    let affection = game.affection;
    const rounds = [...game.rounds];
    if (pendingStory) {
        const delta = out.delta ?? 0;
        affection = clampAffection(affection + delta);
        rounds[rounds.length - 1] = { ...last, delta, affectionAfter: affection };
    }
    return updateGame({ ...game, affection, rounds, status: "ended", ending: { title: out.title, text: out.text, comment: out.comment } });
}
