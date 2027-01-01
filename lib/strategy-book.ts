// lib/strategy-book.ts — 攻略本：反過來由他攻略你。三種玩法：小說、遊戲世界、你出題他三選一。
// 小說、遊戲世界從陌生人開始追，只帶角色設定，不帶私聊、記憶與她的資料；
// 出題（和改版前開的舊局）照舊：角色設定＋核心記憶＋相關記憶＋最近私聊。API 用角色的聊天繫結。
// 每一步都是「模型回來、解析成功」才寫進存檔，失敗不改心動值也不推進回合。

import { halfWidthDigits } from "./number-draft";
import { assertCharacterHere } from "./gone";
import { clipText } from "./clip-text";
import { compareTime } from "./time-order";
import { keepUnreadableSave, unreadableRows } from "./keep-unreadable";
import { toneAfter } from "./tone-rule";
import { recentPrivateChatLines } from "./app-character-context";
import { plainTalkAndRested } from "./rested-topics";
import { quietFor } from "./rested-text";
import { withBodyNumbers } from "./plain-talk";
import { houseProse, titledProse } from "./house-prose";
import { tidyStrategyMessages } from "./prompt-once";
import { appStyle, appStyleRule } from "./app-styles";
import { lengthDemandText, lengthTokenCap } from "./length-limits";
import { proseAnchor, whoseFactRule } from "./writing-habits";
import { OPTION_TIMELINE } from "./story-meet";
import { simpleLLMCall } from "./api-helpers";
import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";
import { kvGet, kvSet } from "./kv-db";
import { llmCutReason, llmResumeInstruction, type LlmCut } from "./llm-cut";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { memoriesFor } from "./memory-access";
import { loadMemoryConfig } from "./memory-storage";
import { recallForPreview, type PromptPreview, type RecallMemories } from "./prompt-preview-recall";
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
    /** 他目前相信、但不完全對的事（一兩句） */
    belief?: string;
    /** 使用者不在場時他那邊的片段：看得到，故事裡的人不知道 */
    hisSide?: string;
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
    /** 這局的寫法（lib/app-styles.ts）。改版前的局沒有這個，用預設；出題不帶 */
    style?: string;
    ending?: StrategyEnding;
    /** 結局之後接著寫：從第幾段開始算「之後的日子」 */
    afterFrom?: number;
    createdAt: string;
    updatedAt: string;
};

// ── 存檔 ──

const isGame = (g: unknown): g is StrategyGame => { const row = g as StrategyGame | null; return !!row && !!row.id && !!row.characterId && Array.isArray(row.rounds); };

export function loadStrategyGames(): StrategyGame[] {
    try {
        const parsed = JSON.parse(kvGet(STRATEGY_KEY) || "[]");
        if (!Array.isArray(parsed)) keepUnreadableSave(STRATEGY_KEY);
        return Array.isArray(parsed) ? parsed.filter(isGame) : [];
    } catch {
        keepUnreadableSave(STRATEGY_KEY);
        return [];
    }
}

function saveStrategyGames(games: StrategyGame[]): void {
    // 讀不懂的那幾筆原樣留著，不因為存新的就不見
    kvSet(STRATEGY_KEY, JSON.stringify([...games, ...unreadableRows(kvGet(STRATEGY_KEY), parsed => parsed, isGame)]));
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
    // 清單是最近動過的在前：時間一樣就先挑排在後面的
    const order = new Map(games.map((game, index) => [game, index]));
    return [...games].sort((a, b) => compareTime(a.updatedAt || "", b.updatedAt || "") || order.get(b)! - order.get(a)!).slice(0, extra);
}

/** 新的一局開成之後才刪她答應的那幾局：這段時間已經有空位、或她又去玩了那一局，就不刪 */
export function dropAgreedGames(agreed: readonly StrategyGame[]): void {
    for (const game of agreed) {
        const games = loadStrategyGames();
        if (games.length <= MAX_STRATEGY_GAMES) return;
        if (games.find(g => g.id === game.id)?.updatedAt === game.updatedAt) deleteStrategyGame(game.id);
    }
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
    const m = halfWidthDigits(raw).match(/[-+−]?\s*(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+(?:\.\d+)?|\.\d+)/);
    if (!m) return undefined;
    const n = Math.round(Number(m[0].replace(/[\s,]/g, "").replace(/−/g, "-")));
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) + 0 : undefined;
}

/** 每個選項各寫一個【選項A】【A】的，先換成一般編號 */
const plainOptionTags = (text: string): string => text.replace(
    /(?:\*\*)?[【［\[]\s*(?:[選选][項项]\s*([A-CＡ-Ｃ1-3１-３一二三])|([A-CＡ-Ｃ]))\s*[】］\]](?:\*\*)?[ \t]*[:：]?/g,
    (_, a?: string, b?: string) => `\n${a ?? b}. `,
);

function cleanOption(raw: string): string {
    const text = raw.replace(/\*\*|__/g, "").replace(/\s*\n\s*/g, "")
        .replace(/^(?:[\s:：.．、)）\]】>]|-(?!\d))+/, "").replace(/[\s；;|｜/／]+$/, "").trim(); // 「-10 度」的負號留著
    // 一個字都沒有（只剩標點）就當沒寫；只有表情的算
    return /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(text) ? text : "";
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
            // 中間漏了一個編號（A 後面直接 C）：後面的照樣分開，不黏在前一個裡
            if (!m && found.length) continue;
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
    const clean = canonTags(plainOptionTags(takeStrategyExtras(stripFences(text)).rest), SCENE_TAGS);
    const tagged = parseOptions(taggedSection(clean, "選項", SCENE_TAGS));
    return tagged.length ? tagged : markedOptions(clean)?.options ?? [];
}

export type ParsedScene = { delta?: number; move?: string; scene: string; options: string[]; belief?: string; hisSide?: string };

const EXTRA_BRACKET = /(?:^[ \t]*#+[ \t]*)?(?:\*\*|__)?[【［\[〔][ \t　]*(?:([^】］\]〕\n]{0,8}以[為为](?:的)?(?:事)?)|[^】］\]〕\n]{1,8}[那這这][邊边])[ \t　]*(?:[:：]([^】］\]〕\n]*))?[】］\]〕](?:\*\*|__)?[ \t　]*[:：]?/gm;
const EXTRA_BARE = /^[ \t　]*(?:\*\*|__)?(?:(他?以[為为](?:的)?)|他那[邊边])(?:\*\*|__)?[ \t]*[:：]/gm;
const KNOWN_TAG = /[【［\[〔][ \t　]*(?:心[動动]|[^】］\]〕\n]{0,3}招|[劇剧]情|正文|[^】］\]〕\n]{0,3}[選选](?:[項项]|[擇择])|[A-CＡ-Ｃ][ \t　]*[】］\]〕])/;
/** 沒寫括號、寫在行首的「選項：」這類 */
const BARE_TAG = (tags: string[]) => new RegExp(`^[ \\t　]*(?:#+[ \\t]*)?${BOLD}(?:${tags.map(tag => TAG_FORMS[tag]).join("|")})(?:${BOLD}[ \\t]*[:：]|${BOLD}[ \\t]*$)`, "m");
const BARE_OPTIONS = BARE_TAG(["選項"]);
/** 先出現的那個位置；都沒有就 -1 */
const firstOf = (...at: number[]): number => at.filter(n => n >= 0).sort((a, b) => a - b)[0] ?? -1;
const extraText = (raw: string): string => {
    const text = raw.replace(/\*\*|__/g, "").split("\n").map(line => line.trim()).filter(line => line && !/^[-=—*]{3,}$/.test(line)).join("\n").trim();
    return /^[（(「]?(?:無|无|沒有|没有|略|none)[）)」。.]*$/i.test(text) || !/[\p{L}\p{N}]/u.test(text) ? "" : text;
};

/** 先把【以為】【他那邊】拿走，剩下的照原本的規則讀：漏寫、寫錯都不影響正文和選項 */
export function takeStrategyExtras(text: string): { rest: string; belief?: string; hisSide?: string } {
    const src = text.replace(/\r\n?/g, "\n");
    const optionsAt = firstOf(src.search(/[【［\[〔][ \t　]*[^】］\]〕\n]{0,3}[選选](?:[項项]|[擇择])/), src.search(BARE_OPTIONS));
    const marks = [...src.matchAll(EXTRA_BRACKET),
        // 沒寫括號的只認選項後面的，劇情裡的「他那邊：」不算
        ...[...src.matchAll(EXTRA_BARE)].filter(m => optionsAt >= 0 && m.index > optionsAt)]
        .sort((a, b) => a.index - b.index);
    let rest = "";
    let at = 0;
    const out: { belief?: string; hisSide?: string } = {};
    marks.forEach((m, i) => {
        if (m.index < at) return;
        rest += src.slice(at, m.index);
        const from = m.index + m[0].length;
        const next = marks[i + 1]?.index ?? src.length;
        const after = src.slice(from, next), bare = after.indexOf("\n");
        const known = firstOf(after.search(KNOWN_TAG), bare < 0 ? -1 : (at => at < 0 ? -1 : bare + at)(after.slice(bare).search(BARE_OPTIONS)));
        at = known >= 0 ? from + known : next;
        const body = extraText(`${m[2] ?? ""}${src.slice(from, at)}`);
        if (body) out[m[1] ? "belief" : "hisSide"] ??= body;
        rest += "\n";
    });
    return { rest: rest + src.slice(at), ...out };
}

/** 模型沒寫故事，只回一句不能寫：不當成劇情存 */
const saysNo = (text: string): boolean => text.length <= 200 && /(?:無法|不能|沒辦法|没办法|无法)[^。！？\n]{0,10}(?:完成|協助|协助|提供|生成|滿足|满足|處理|处理|回應|回应|創作|创作)[^。！？\n]{0,12}(?:請求|请求|內容|内容|要求|題材|题材|問題|问题)/.test(text);

/** 斷在這裡的：留到最後一個完整的句子 */
const wholeSentences = (text: string): string => text.match(/^[\s\S]*[。！？!?…」]/)?.[0].trim() ?? "";

/** 小說／遊戲世界的一段：【心動】（可省）【招】（可省）【劇情】【選項】。沒有劇情就算失敗；選項沒寫齊由畫面提示她重試。 */
export function parseSceneOutput(text: string, maxGain = 15): ParsedScene | null {
    const { rest, ...extras } = takeStrategyExtras(stripFences(text));
    const clean = canonTags(plainOptionTags(rest), SCENE_TAGS);
    let options = parseOptions(taggedSection(clean, "選項", SCENE_TAGS));
    let scene = taggedSection(clean, "劇情", SCENE_TAGS);
    if (!scene) {
        // 模型沒寫標籤：整段去掉心動、招、選項後當劇情
        const body = clean.replace(/【(?:心動|招)】[^\n]*\n?/g, "").split("【選項】")[0].trim();
        scene = body.length >= 20 && !(options.length === 0 && saysNo(body)) ? body : null;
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
    const move = clipText(cleanOption((taggedSection(clean, "招", SCENE_TAGS) ?? "").split("\n")[0]), 40);
    return { delta: parseDelta(taggedSection(clean, "心動", SCENE_TAGS), -10, maxGain), ...(move ? { move } : {}), scene, options, ...extras };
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

export function parseQuizPick(raw: string): { picked: number; reason: string } | null {
    const clean = stripFences(raw), tags = ["選擇", "选择", "理由"];
    const text = (taggedSection(clean, "選擇", tags) ?? taggedSection(clean, "选择", tags) ?? "")
        // 全形字母當半形看：ＣＡＮＮＯＴ 是一個單字
        .replace(/[Ａ-Ｚａ-ｚ]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xFEE0));
    const letter = pickedLetter(text);
    return letter ? { picked: "ABC".indexOf(letter), reason: (taggedSection(clean, "理由", tags) ?? "").trim() } : null;
}

/** 他到底選了哪個：「不是 A，我選 B」是 B；「A、B 或 C」「A 或」還沒決定，不替他挑 */
function pickedLetter(raw: string): string | null {
    // 要是單獨的一個字母，英文單字裡的不算；大寫的先看（a 可能是冠詞）
    // 「不是 A，我選 b」：接在「選」後面的小寫也是選項
    const chosen = raw.replace(/((?:選|选|挑|答案是|答案：)\s*(?:了|的是|擇|择)?\s*)([a-c])(?![A-Za-z])/g, (_, before: string, char: string) => before + char.toUpperCase());
    const text = /(?:^|[^A-Za-z])[A-C](?![A-Za-z])/.test(chosen) ? chosen : chosen.replace(/(?<![A-Za-z])[a-c](?![A-Za-z])/g, char => char.toUpperCase());
    const rest = text.replace(/(?:不是|不(?:會|会|想|太想|該|该)?(?:選|选|挑)|[沒没]有?(?:選|选|挑)|不要|排除|而非)\s*[A-C](?![A-Za-z])/g, "")
        // 「原本想選 A，最後我選 B」：前面那個已經改掉了
        .replace(/(?:原本|本來|本来|一開始|一开始|起初|差點|差点)(?:是|會|会|想|要|打算)*\s*(?:選|选|挑)?\s*[A-C](?![A-Za-z])/g, "");
    const or = "\\s*(?:、|或者|或是|或|還是|还是|/|／)\\s*";
    const said = rest.match(new RegExp(`(?:選|选|挑|答案是|答案：)\\s*(?:了|的是|擇|择)?\\s*([A-C])(?![A-Za-z])(?!${or}(?:[A-C]|$))`));
    if (said) return said[1];
    if (new RegExp(`(?<![A-Za-z])[A-C]${or}(?:[A-C](?![A-Za-z])|$)`).test(rest.trim())) return null;
    return rest.match(/(?:^|[^A-Za-z])([A-C])(?![A-Za-z])/)?.[1] ?? null;
}

export function parseQuizDraft(text: string): { question: string; options: string[] } | null {
    const clean = stripFences(text);
    // 只有自己的標籤才算分段：題目裡的【台南】不會把題目切斷
    const tags = ["題目", "题目", "A", "B", "C"];
    const question = taggedSection(clean, "題目", tags) ?? taggedSection(clean, "题目", tags);
    const options = ["A", "B", "C"].map(k => (taggedSection(clean, k, tags) ?? "").split("\n")[0].trim());
    if (!question || options.some(o => !o)) return null;
    return { question: question.trim(), options };
}

// ── 角色背景 ──

/** 沒設定使用者名字時的代稱 */
const NO_NAME = "對方";

type Brief = { character: Character; apiConfig: ApiConfig; userName: string; userGender?: string; background: string; /** 感情不是買賣、先不要提的事 */ rules: string };

function briefBase(characterId: string): Omit<Brief, "background" | "rules"> & { bio: string } {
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
function buildZeroBrief(characterId: string, hers: readonly string[] = []): Brief {
    const { character, apiConfig, userName, userGender } = briefBase(characterId);
    const background = [
        `你是執筆的作者，這次寫的人是「${character.name}」。下面的設定只用來決定他是什麼樣的人、怎麼說話、怎麼做事。`,
        `【${character.name}的角色設定】\n${fillCardNames(character.persona, character.name, userName).trim() || "（暫無）"}`,
        character.personality?.trim() ? `【性格】\n${fillCardNames(character.personality, character.name, userName).trim()}` : "",
        inPersonRule(character.name, userName, false),
    ].filter(Boolean).join("\n\n");
    // 從零開始的局裡還不認識：不寫她以前說過什麼，只寫禁止提什麼
    return { character, apiConfig, userName, userGender, background, rules: plainTalkAndRested([character], userName, hers) };
}

/** hers：她這次寫的回應；前面選過、寫過的和她設的世界也算 */
async function briefFor(game: StrategyGame, query: string, said = "", recall?: RecallMemories): Promise<Brief> {
    const hers = [said, game.world ?? "", ...game.rounds.slice(-2).map(round => round.choice ?? "")];
    return game.fromZero ? buildZeroBrief(game.characterId, hers) : buildBrief(game.characterId, query, hers, recall);
}

async function buildBrief(characterId: string, query: string, hers: readonly string[] = [], recall: RecallMemories = memoriesFor(false).recall): Promise<Brief> {
    const { bio, ...base } = briefBase(characterId);
    const { character, apiConfig, userName } = base;

    const recent = recentPrivateChatLines(character.id, { char: character.name, user: userName }, 16, 160);

    let coreText = "";
    let longTermText = "";
    try {
        const config = loadMemoryConfig();
        const [core, longTerm] = await Promise.all([
            memoriesFor(false).core(character.id, config),
            recall(character.id, `${query}\n${recent.slice(-600)}`, config),
        ]);
        coreText = formatCoreMemories(core);
        longTermText = formatLongTermMemories(longTerm);
    } catch { /* 記憶讀不到不擋遊戲 */ }
    // 找記憶的時候她可能收回了訊息、關掉私聊分享：送出前再讀一次現在的
    const recentNow = quietFor(character.id)(recentPrivateChatLines(character.id, { char: character.name, user: userName }, 16, 160));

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
        recentNow ? `【你們最近的私聊】\n${recentNow}` : "",
        inPersonRule(character.name, userName, true),
    ];
    return { ...base, background: lines.filter(Boolean).join("\n\n"), rules: plainTalkAndRested(character.id, userName, hers) };
}

// 一段約 500～800 字加三個選項約 2000；思考型模型的思考也算在裡面，3500 可能在正文寫完、選項之前就用完。
// 按次計費，放寬不會變貴；字數由提示詞管。
const STORY_MAX_TOKENS = 8192;

type Reply = { content: string; cut?: LlmCut };

/** 這一次要問的：背景、規則、要寫什麼。真的送出和提示詞檢視都從這裡組 */
type Ask = { brief: Brief; system: string; user: string; maxTokens?: number; prose?: "scene" | "ending" | "none" };

function askMessages({ brief, system, user, prose = "scene" }: Ask) {
    // 攻略本不讀世界書，內建文風照送；出題不是長文，不帶
    const house = prose === "none" ? "" : titledProse(withBodyNumbers(houseProse("story", [], { canReply: prose === "scene" })));
    const messages = [
        { role: "system" as const, content: `${brief.background}\n\n${brief.rules}\n\n${house ? `${house}\n\n` : ""}${system}` },
        { role: "user" as const, content: toneAfter([user, proseAnchor(house)].filter(Boolean).join("\n\n")) },
    ];
    tidyStrategyMessages(messages, { char: brief.character.name, user: brief.userName });
    return messages;
}

async function call(ask: Ask): Promise<Reply> {
    const { brief, maxTokens = STORY_MAX_TOKENS, prose = "scene" } = ask;
    const result = await simpleLLMCall(
        brief.apiConfig,
        askMessages(ask),
        { temperature: 0.9, max_tokens: prose === "none" ? maxTokens : lengthTokenCap("strategy", maxTokens), label: `攻略本:${brief.character.name}` },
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
        `- 光影、聲音、溫度、場景裡的物件和${c}的動作、神情、對白交織著寫；挑一個瞬間放慢寫特寫，其他動作讓人看得懂就好，禁止一步一步交代。`,
        "- 段落分明、標點正確；對白另起一段、用「」。",
        `- 場上${u}以外的配角可以說話、行動。`,
        "- 輕輕、微微、故意這類詞一輪最多用一次，句型和前幾段錯開，多寫這個場景才有的細節。",
        `- ${u}的言行只照${u}實際選的、寫的，不替${u}說話、決定反應或編沒發生過的事。`,
        `- ${whoseFactRule(c, u, "這一局另外定了世界、身分的，以這一局為準")}`,
        "- 繁體中文（台灣用語）。",
    ];
}

/** 一回最多加多少：從 0 開始的局，回合少就放寬，每回都打動她才追得到滿 */
export function maxGainOf(game: Pick<StrategyGame, "fromZero" | "totalRounds" | "afterFrom">): number {
    return game.fromZero && game.afterFrom === undefined ? Math.max(15, Math.ceil(125 / Math.max(1, game.totalRounds))) : 15;
}

type People = Pick<Brief, "character" | "userName" | "userGender">;

/** 明確說不交往：分數再高也不算數 */
const refusalRule = ({ character: { name: c }, userName: u }: People): string =>
    `- ${u}明確說不想交往、要${c}別再追時，追求就到這裡結束，後面的階段都不算：之後只寫${c}怎麼接受、怎麼道別，禁止再出招；${u}自己改口才算數。`;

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
        `- 每一段先有一件兩人之間真的在發生的事：眼前的麻煩、工作、天氣、路人，或上一段留下的事。${c}的在意從他怎麼處理這件事裡露出來，可以很小，也可以他自己沒察覺。禁止只靠說好聽的話。`,
        `- 先回應${u}上一個舉動，再往下寫；那個舉動要真的影響他怎麼做。`,
        "- 禁止重複他做過的事；換個地點、換個說法但做同一件事也算重複。",
        "- 禁止為了撩人安排巧合或製造事件，禁止旁白點明他在出招、試探或另有打算。",
        "- 禁止每一段都收在一句漂亮話，禁止把相遇那件事的梗一直拿出來講。",
        `- ${u}冷淡、拒絕或躲開時，他這一段先退一步：停下來、留出距離、尊重${u}的意思，之後才換別的方式。禁止糾纏、逼問、強行碰觸、拿人情要求回報，禁止把拒絕當成害羞。`,
        refusalRule(brief),
        "寫法：",
    ];
}

/** 結局之後的日子：關係照結局，不再追一次 */
function afterRules(brief: People, game: Pick<StrategyGame, "mode" | "world" | "fromZero">): string[] {
    const c = brief.character.name;
    const u = brief.userName;
    return [
        `現在寫「攻略本」結局之後的日子：結局已經寫完，接著寫${c}和${u}後來怎麼過。${c}做的事要符合他的性格，禁止變成另一個人。`,
        game.mode === "world"
            ? `故事還在「${game.world || "都市"}」的遊戲世界，這個世界的規則和限制照舊。【劇情】第一行寫「地點・時間」，接著是場景與對白。`
            : "用細膩的小說筆法寫，時代和背景跟前面一樣。",
        `- 兩人的關係照結局寫定的：在一起就寫在一起之後怎麼相處；沒在一起就維持沒在一起，禁止悄悄寫成交往，也禁止退回陌生人。${u}自己改口才會變。`,
        refusalRule(brief),
        `- ${u}已經明確拒絕過的，只寫各自的生活和自然碰到面的時候，禁止重新追求。`,
        "- 每一段寫一件具體的小事，或前面沒說完的話；做過的、去過的、第一次有過的都算數，禁止再寫成第一次。",
        "- 禁止用意外、生病或惡毒女配推劇情。禁止再寫一次結局或總結這一局。",
        game.fromZero ? `- 這一局以外的過去都不存在：角色設定裡${c}和${u}的關係、舊稱呼、共同回憶，禁止提起或暗示。${u}在這一局沒說過名字的話，禁止${c}叫出來。` : "",
        "寫法：",
    ].filter(Boolean);
}

/** 他以為的、他那邊：跟正文同一次寫完 */
function extraRules({ character: { name: c }, userName: u }: People): string[] {
    return [
        `- ${c}只能照自己看到、聽到的行動，禁止說破或剛好猜中${u}沒說出口的事。以為錯的事就照他相信的做，等場景裡真的發生能讓他改觀的事才會變，禁止一次道歉就全部改觀。${u}明確拒絕時，禁止讓他以為${u}其實想答應。`,
        `- 【他那邊】寫${u}不在場的時間裡${c}實際做的事，第三人稱，60～150 字，不算進正文字數；這一段沒有這樣的時間就寫「無」。故事裡的${u}不知道，劇情和選項禁止讓${u}因此知道。`,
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

/** 認識只佔第一回；其餘回合平均分給試探、靠近、心動，最後一回一定是心動 */
export function courtshipStage(round: number, total: number): number {
    if (round <= 1) return 0;
    if (round >= total) return STAGES.length - 1;
    return 1 + Math.floor((round - 2) * (STAGES.length - 1) / (total - 1));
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
            `- ${c}和${u}第一次遇見，兩個人都在現場、面對面。禁止寫成投影、只聞其聲或夢裡相見。`, // 隔著手機、螢幕的，【兩人見得到面】已經禁止
            `- 地點：${place}。時段：${time}。遇上的起因：${cause}。`,
            `- 地點和${c}的身分${game.mode === "world" ? "或世界觀" : ""}對不上時，換成他會去、性質最接近的地方，時段和起因照舊。`,
            isCustomWorld(game) ? "- 世界觀寫了時段時，時段照世界觀，不用上面抽到的；起因需要說話才成立而世界觀不能說話時，改成看得見的動作。" : "",
            `- 起因需要有人先做什麼時，由${c}、旁人或環境來，禁止替${u}行動；${u}為什麼在場一句帶過就好，禁止替${u}編職業、背景或心情。`,
            recent.length ? `- 前幾局用過的相遇，禁止寫得相近：${recent.slice(0, 5).join("；")}。` : "",
        ].filter(Boolean).join("\n"),
        stageLines(brief, game, 1, 0),
    ].join("\n\n");
}

/** 設定裡填的字數；她在回應裡寫明長短時還是照她的。沒填回空字串 */
const strategyLength = (user: string): string => { const own = lengthDemandText("strategy"); return own ? `${user}這一輪寫明要多長就照${user}的，沒寫明每段【劇情】${own}${own.includes("禁止少於") ? "，先寫足再停" : ""}，禁止照前文的長短寫，禁止湊字` : ""; };
/** 結局的長短，順序跟每段劇情一樣；沒填就是原本的 300～500 字 */
export const strategyEndingLength = (user: string): string => { const own = lengthDemandText("strategy"); return own ? `長短先照${user}最後一次回應交代的（寫明要多長、幾句或幾個字），沒寫明就${own}` : "300～500 字"; };

/** 她自己寫的世界觀（不是內建那幾種） */
const isCustomWorld = (game: Pick<StrategyGame, "mode" | "world">): boolean => game.mode === "world" && !!game.world && !STRATEGY_WORLDS.includes(game.world);

/** 三個選項：她當下真的會有的反應，不是替她演 */
function choiceRules({ userName: u }: People, customWorld: boolean): string[] {
    return [
        `接著給${u}三個可能的反應，寫一般人在這個當下真的會說、會做的：`,
        `- 說出來的話要口語，像台灣人平常講話，用「」；可以只說話、只做一件事，或兩個都有。每個約 10～35 字，三個長短可以不同。${customWorld ? "世界觀不能說話時只寫動作，三個動作的意思要分得出來。" : ""}`,
        `- 三個的差別在${u}想怎麼做，看完能猜到接下來會不一樣。其中至少一個是普通、沒有曖昧的反應。`,
        `- 禁止文藝腔、雙關和機智的回嘴，禁止替${u}說出心動或寫${u}的內心，禁止每個都帶輕輕、微微、挑眉、抿唇這類動作，禁止三個其實是同一個意思。`,
        `- ${OPTION_TIMELINE}`,
        "- 稱呼照上面的規則。三個都要寫，禁止省略或留空。",
    ];
}

export function storyRules(brief: People, game: Pick<StrategyGame, "mode" | "world"> & Partial<Pick<StrategyGame, "fromZero" | "totalRounds" | "afterFrom">>): string {
    const c = brief.character.name;
    const u = brief.userName;
    const customWorld = isCustomWorld(game);
    return [
        ...(game.afterFrom !== undefined ? afterRules(brief, game) : game.fromZero ? fromZeroRules(brief, game) : [
            `現在一起玩「攻略本」：這次反過來，是${c}想攻略${u}，讓${u}心動。${c}主動出招，但做的事要符合他的性格，不要變成另一個人。`,
            refusalRule(brief),
            game.mode === "world"
                ? `故事發生在「${game.world || "都市"}」的遊戲世界，他們都是這個世界裡的人（身分可以照世界觀調整，性格和關係底色不變）。像戀愛遊戲那樣寫：【劇情】第一行寫「地點・時間」，接著是場景與對白。`
                : "用細膩的小說筆法寫。",
        ]),
        ...strategyNarrationRules(brief),
        // 自己寫的世界觀可能不能說話、不能寫字，或限定時段；內建的幾種照原本
        customWorld ? "- 這個世界觀先決定兩人能怎麼溝通、現在是什麼時段。世界觀寫了不能說話、不能出聲或不能寫字時，劇情和三個選項都照它，改用動作、表情、手勢，禁止寫出對白，下面的對白句數和「一句話」這時不適用。" : "",
        `- ${strategyLength(u) || "每段約 500～800 字"}；對白約 4–7 句。寫到一個等著對方回應的時刻就停。`,
        game.afterFrom !== undefined ? "" : "- 每一段結束時，兩人的處境或關係要有看得見的變化。上一段的場景寫完就往前走，可以直接到隔天、幾天後或下一次見面，用一句帶過。",
        "- 禁止整段停在同一個瞬間，禁止重講上一段，禁止用大段風景或心理拖時間。",
        ...choiceRules(brief, customWorld),
        ...extraRules(brief),
        "輸出格式嚴格如下，不要加其他說明：",
        `【心動】+數字或-數字（只在${u}剛回應過時寫：判斷這個回應代表${u}對${c}多心動，-10 到 +${maxGainOf({ fromZero: game.fromZero, totalRounds: game.totalRounds ?? 8, afterFrom: game.afterFrom })} 的整數；第一段不用寫）`,
        game.afterFrom !== undefined ? "【招】這一段寫的是哪件事，20 字以內" : game.fromZero ? `【招】這一段${c}做的事，20 字以內` : "",
        "【劇情】",
        "這一段",
        "【選項】",
        "A. 第一個",
        "B. 第二個",
        "C. 第三個",
        `【以為】一到兩句，${c}現在相信、但不完全對的事；只寫他相信的，禁止寫出真相，沒有就寫「無」`,
        "【他那邊】照上面的規則寫",
    ].filter(Boolean).join("\n");
}

/** 前情最多這麼多字：12 段全文約一萬字，平常碰不到；她自己寫很長時才會用上 */
export const TRANSCRIPT_LIMIT = 40000;
const SHORT_SCENE = 200;

/** 只留結尾幾句完整的 */
function sceneTail(scene: string): string {
    if (scene.length <= SHORT_SCENE) return scene;
    const tail = scene.slice(-SHORT_SCENE).replace(/^[\uDC00-\uDFFF]/, ""); // 開頭不留半個字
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
    // 段和段之間空一行也算
    let size = parts.reduce((n, p) => n + p.length, 2 * Math.max(0, parts.length - 1));
    for (let i = 0; i < parts.length - 1 && size > limit; i++) {
        const short = line(rounds[i], i, true);
        size -= parts[i].length - short.length;
        parts[i] = short;
    }
    // 結尾都只留幾句了還是太長：最舊的幾段整段略過，並寫明
    const skipped = (n: number) => n ? `（前面 ${n} 段太長，略過）\n\n` : "";
    let from = 0;
    while (from < parts.length - 1 && size + skipped(from).length > limit) {
        size -= parts[from].length + 2;
        from += 1;
    }
    return skipped(from) + parts.slice(from).join("\n\n");
}

/** 整局的前情；有「之後的日子」時結局放在中間，後面從第 1 段重新數 */
function gameTranscript(userName: string, game: Pick<StrategyGame, "rounds" | "ending" | "afterFrom">): string {
    if (game.afterFrom === undefined) return strategyTranscript(userName, game.rounds);
    const after = strategyTranscript(userName, game.rounds.slice(game.afterFrom), TRANSCRIPT_LIMIT / 2);
    return [
        strategyTranscript(userName, game.rounds.slice(0, game.afterFrom), TRANSCRIPT_LIMIT / 2),
        `【結局】${game.ending?.title ?? ""}\n${game.ending?.text ?? ""}`,
        after ? `【結局之後】\n${after}` : "",
    ].filter(Boolean).join("\n\n");
}

/** 他目前以為的：這段沒寫就沿用前面最近的 */
export function currentBelief(game: Pick<StrategyGame, "rounds">): string {
    return [...game.rounds].reverse().find(r => r.belief)?.belief ?? "";
}

/** 上一段記下來的「以為」和「他那邊」，讓下一段接得上 */
function innerLines({ character: { name: c }, userName: u }: People, game: StrategyGame): string {
    const belief = currentBelief(game);
    const side = game.rounds.slice(-2).map(r => r.hisSide).filter(Boolean).join("\n");
    return [belief ? `【${c}目前以為的】${belief}` : "", side ? `【${c}那邊最近的事，${u}不知道】${side}` : ""].filter(Boolean).join("\n");
}

/** 寫下一段（重寫也用這個）：前情；從零開始的局再加進度和用過的招 */
function nextPrompt(brief: Brief, game: StrategyGame, note = ""): string {
    const done = answeredRounds(game);
    const after = game.afterFrom !== undefined;
    const moves = game.fromZero || after ? usedMoves(game.rounds, brief.character.name) : [];
    return [
        `目前心動值 ${game.affection}/100，${after ? "結局已經寫完，現在是之後的日子" : `已經 ${done}/${game.totalRounds} 段`}。`,
        gameTranscript(brief.userName, game),
        innerLines(brief, game),
        game.fromZero && !after ? stageLines(brief, game, done + 1, game.affection) : "",
        moves.length ? `【${after ? "寫過的事" : "他做過的事"}，禁止重複】\n${moves.map(m => `- ${m}`).join("\n")}` : "",
        after && game.rounds.length === game.afterFrom
            ? `接著寫結局之後的第一段${note}。離結局過了多久由你決定，開頭帶到就好。這一段不用寫【心動】。`
            : `先評估${brief.userName}剛才的回應，再寫下一段${note}。`,
    ].filter(Boolean).join("\n\n");
}

const styleRule = (game: Pick<StrategyGame, "style">) => appStyleRule("strategy", appStyle("strategy", game.style));
/** 每一段的規則，加上這局選的寫法 */
const sceneSystem = (brief: Brief, game: StrategyGame) => `${storyRules(brief, game)}\n\n${styleRule(game)}`;

type Written = { delta: number; round: Omit<StrategyRound, "affectionAfter"> };

const sceneAsk = (brief: Brief, game: StrategyGame, user: string): Ask => ({ brief, system: sceneSystem(brief, game), user });

async function writeScene(brief: Brief, game: StrategyGame, user: string): Promise<Written> {
    const reply = await call(sceneAsk(brief, game, user));
    const out = parseSceneOutput(reply.content, maxGainOf(game));
    if (!out) throw new Error("這次沒寫成，再試一次");
    // 斷在選項後面的欄位裡：正文和選項都寫好了，不算沒寫完
    const extras = { belief: out.belief, hisSide: out.hisSide };
    const tailCut = !!reply.cut && !!(out.belief || out.hisSide);
    if (tailCut) {
        const last = out.hisSide ? "hisSide" as const : "belief" as const;
        extras[last] = wholeSentences(extras[last] ?? "") || undefined;
    }
    return {
        delta: out.delta ?? 0,
        round: {
            scene: out.scene, ...settleCut(out.options, tailCut ? undefined : reply.cut), ...(out.move ? { move: out.move } : {}),
            ...(extras.belief ? { belief: extras.belief } : {}), ...(extras.hisSide ? { hisSide: extras.hisSide } : {}),
        },
    };
}

/** 結算上一段、接上新的一段 */
function appendScene(game: StrategyGame, { delta, round }: Written): StrategyGame {
    const affection = clampAffection(game.affection + delta);
    const rounds = [...game.rounds];
    rounds[rounds.length - 1] = { ...rounds[rounds.length - 1], delta, affectionAfter: affection };
    rounds.push({ ...round, affectionAfter: affection });
    return { ...game, affection, rounds };
}

type NewGame = { characterId: string; mode: StrategyMode; world?: string; totalRounds: number; style?: string };

function newGame(input: NewGame): StrategyGame {
    const now = new Date().toISOString();
    return {
        id: `sg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId: input.characterId,
        mode: input.mode,
        world: input.mode === "world" ? (input.world?.trim() || "都市") : undefined,
        totalRounds: input.totalRounds,
        ...(input.mode === "quiz" ? {} : { style: appStyle("strategy", input.style).id }),
        affection: input.mode === "quiz" ? START_AFFECTION : 0,
        rounds: [],
        status: "playing",
        createdAt: now,
        updatedAt: now,
    };
}

/** 開新局的第一段：抽相遇、組要問的 */
function openingAsk(input: NewGame) {
    const recent = recentMeets();
    const game: StrategyGame = { ...newGame(input), fromZero: true, meet: pickMeet(input.mode, recent) };
    const brief = buildZeroBrief(input.characterId);
    return { game, brief, user: openingPrompt(brief, game, recent) };
}

export async function startStrategyGame(input: NewGame): Promise<StrategyGame> {
    if (input.mode === "quiz") return putGame(newGame(input));
    const { game, brief, user } = openingAsk(input);
    const { round } = await writeScene(brief, game, user);
    assertCharacterHere(input.characterId); // 等的時候他被刪掉了：不留一局沒有主人的
    return putGame({ ...game, rounds: [{ ...round, affectionAfter: game.affection }] });
}

/** 你回應目前這段：結算心動，寫下一段；最後一段回應完直接寫結局。 */
export async function answerStrategyScene(game: StrategyGame, choice: string): Promise<StrategyGame> {
    const answered = withChoice(game, choice);
    if (isLastAnswer(answered)) return finishStrategyGame(answered);
    const brief = await answerBrief(answered);
    return updateGame(appendScene(answered, await writeScene(brief, answered, nextPrompt(brief, answered))));
}

function withChoice(game: StrategyGame, choice: string): StrategyGame {
    const text = choice.trim();
    if (!text) throw new Error("先選一個或自己寫");
    const cur = game.rounds[game.rounds.length - 1];
    if (!cur || cur.choice !== undefined) throw new Error("這段已經回應過了");
    return { ...game, rounds: [...game.rounds.slice(0, -1), { ...cur, choice: text }] };
}
const isLastAnswer = (answered: StrategyGame): boolean => answered.afterFrom === undefined && answeredRounds(answered) >= answered.totalRounds;
/** 背景裡「她最近說過的」照回應之前的局算（最後一段還沒有回應），這次的回應另外給 */
function answerBrief(answered: StrategyGame, recall?: RecallMemories): Promise<Brief> {
    const { choice: text = "", ...cur } = answered.rounds[answered.rounds.length - 1];
    return briefFor({ ...answered, rounds: [...answered.rounds.slice(0, -1), cur] }, `${cur.scene ?? ""}\n${text}`, text, recall);
}

/** 結局之後的第一段：不結算心動，結局留著 */
async function writeAfterStart(game: StrategyGame, note = ""): Promise<StrategyGame> {
    const brief = await briefFor(game, `${game.ending?.title ?? ""}\n${(game.ending?.text ?? "").slice(-400)}`);
    const { round } = await writeScene(brief, game, nextPrompt(brief, game, note));
    return updateGame({ ...game, status: "playing", rounds: [...game.rounds, { ...round, affectionAfter: game.affection }] });
}

/** 接著寫之後的日子。停過又回來、那一段還沒回應的，直接打開，不再送一次 */
export async function continueStrategyGame(game: StrategyGame): Promise<StrategyGame> {
    if (game.mode === "quiz" || game.status !== "ended" || !game.ending) throw new Error("這一局還不能接著寫");
    if (game.afterFrom !== undefined) return updateGame({ ...game, status: "playing" });
    return writeAfterStart({ ...game, afterFrom: game.rounds.length });
}

/** 之後的日子先停在這裡：不送出，寫過的都留著 */
export function restStrategyGame(game: StrategyGame): StrategyGame {
    return game.afterFrom === undefined ? game : updateGame({ ...game, status: "ended" });
}

/** 重寫目前這段（還沒回應的那段）。上一段的心動結算一起重算。 */
export async function rerollStrategyScene(game: StrategyGame): Promise<StrategyGame> {
    const cur = game.rounds[game.rounds.length - 1];
    if (!cur || cur.choice !== undefined || game.status !== "playing") throw new Error("這段不能重寫");
    if (game.afterFrom === game.rounds.length - 1) return writeAfterStart({ ...game, rounds: game.rounds.slice(0, -1) }, "（換個寫法）");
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
    const reply = await call(sceneAsk(brief, game, [
        gameTranscript(brief.userName, game),
        resume
            ? `${llmResumeInstruction(scene)}\n這次只輸出【劇情】（只有接下去的部分）和【選項】，禁止寫其他標籤。`
            : "最後一段的正文已經寫好，只差選項。這次只輸出【選項】和 A、B、C 三個選項，接在那段的最後一刻，禁止重寫或接著寫劇情。選項照上面三個反應的規則寫。",
    ].join("\n\n")));
    const more = resume ? parseSceneOutput(reply.content) : null;
    // 正文停在半句、這次卻只給了選項：不當成寫完了，不然那半句就一直斷在那裡
    if (resume && !more) throw new Error("正文還沒接上，再試一次");
    const nextScene = !more ? scene : more.scene.startsWith(scene) ? more.scene : `${scene}${more.scene}`;
    const settled = settleCut(more?.options ?? parseOptionsOnly(reply.content), reply.cut);
    if (nextScene === scene && settled.options.length <= (cur.options?.length ?? 0)) throw new Error("選項這次沒寫出來，再試一次");
    return updateGame({ ...game, rounds: [...game.rounds.slice(0, -1), { ...cur, cut: undefined, scene: nextScene, ...settled }] });
}

// ── 出題 ──

async function quizDraftAsk(characterId: string, recall?: RecallMemories): Promise<Ask> {
    const brief = await buildBrief(characterId, "情境題 選擇", [], recall);
    return {
        brief,
        system: [
            `幫${brief.userName}出一道情境題，用來考你在某個情況下會怎麼做（跟你們的關係或日常有關，有點小心機更好）。三個選項要都說得通、方向不同。`,
            "輸出格式嚴格如下：",
            "【題目】一到兩句情境",
            "【A】選項一",
            "【B】選項二",
            "【C】選項三",
        ].join("\n"),
        user: "出一題。",
        maxTokens: 800,
        prose: "none",
    };
}

export async function draftStrategyQuiz(characterId: string): Promise<{ question: string; options: string[] }> {
    const { content: raw, cut } = await call(await quizDraftAsk(characterId));
    const out = parseQuizDraft(raw);
    // 停在最後一個選項的半路：不拿半句來用
    if (!out || (cut && !endsClean(raw))) throw new Error("這次沒出好，再試一次");
    return out;
}

export async function answerStrategyQuiz(game: StrategyGame, input: { question: string; options: QuizOption[]; guess?: number }): Promise<StrategyGame> {
    if (game.status === "ended") throw new Error("這局已經結束了");
    // 題目已經出滿（上次寫結局失敗）：直接補寫結局，不再多加一題
    if (answeredRounds(game) >= game.totalRounds) return finishStrategyGame(game);
    const question = input.question.trim();
    const options = input.options.map(o => ({ text: o.text.trim(), delta: Math.max(-20, Math.min(20, Math.round(Number(o.delta) || 0))) }));
    if (!question || options.length !== 3 || options.some(o => !o.text)) throw new Error("題目和三個選項都要寫");
    const brief = await buildBrief(game.characterId, `${question}\n${options.map(o => o.text).join("\n")}`, [question, ...options.map(o => o.text)]);
    const { content: raw } = await call({
        brief,
        system: [
            `${brief.userName}出了一道題考你。請完全照你的性格和你們的關係選一個，誠實選，不要為了討好。`,
            "輸出格式嚴格如下：",
            "【選擇】A、B 或 C",
            "【理由】一到三句，用你自己的口吻對著對方說",
        ].join("\n"),
        user: `【題目】${question}\nA. ${options[0].text}\nB. ${options[1].text}\nC. ${options[2].text}`,
        maxTokens: 600,
        prose: "none",
    });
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

/** 結局：先看有沒有明確拒絕，再看分數 */
const refusalEnding = ({ character: { name: c }, userName: u }: People): string =>
    `先看${u}最後的回應：明確拒絕交往時，不管幾分都沒有在一起，標題、正文、評語都禁止寫成在一起；分數只影響${c}的心情和怎麼道別。`;

/** 「拒絕跟你正式交往」中間夾的字 */
const HOW = "(?:正式|真的|認真|繼續|再|現在|就這樣|這樣|開始|馬上)*";
const TIES = "(?:在一起(?![的工吃住走待做玩看聊])|交往|談戀愛|談感情|當(?:情侶|男女朋友|戀人)|當你的(?:女朋友|男朋友|戀人|另一半))";
const REFUSALS = [
    new RegExp(`(?:不想|不要|不會|不能|不願意|不可能|沒辦法|無法|沒打算|拒絕)(?:再)?(?:跟|和|與)?(?:你|他|她|\u0001)?${HOW}${TIES}`),
    /(?:不要|別|停止|不准)(?:再(?:繼續)?追|(?:再)?(?:繼續)?(?:追求|糾纏|纏著?))(?:我|\u0002)/,
    /拒絕(?:了)?(?:你|他|她|\u0001)?(?:的)?(?:告白|追求|心意|感情|表白)/,
];
/** 「我不是在開玩笑」「沒騙你」是在說認真的 */
const MEANS_IT = /(?:不是|沒有|沒|別以為我|不)(?:在)?(?:跟你)?(?:開玩笑|騙你|逗你|鬧你|假裝|說反話)/g;
/** 玩笑、反話、撒嬌，或前面先否定掉：不算 */
const NOT_SERIOUS = /騙你|開玩笑|才怪|逗你|鬧你|反話|嘴硬|口是心非|假裝|哼|才(?:不|沒)|(?:換|該|輪到)我(?:來)?追/;
/** 句尾帶撒嬌的語氣：分不出認真還是鬧著玩 */
const TEASING_END = /[呢咧啦嘛喔哦齁][~～]*$|[~～]$/;
/** 「別再追了」後面接的是已經動心：是答應，不是拒絕 */
const ALREADY_WON = /(?:也|已經|早就)(?:很|好)?喜歡(?:上)?(?:你|他|她|\u0001)|追到(?:我|\u0002)?了|已經是(?:你|他|她|\u0001)的/;
const TURNED_ROUND = /(?:怎麼會|怎麼可能|誰說|哪有|以為|不是|沒說|沒有說|難道|如果|要是|假如|萬一)[^，。！？]*$/;
const SAYS_YES = /(?<!不|不能|不會|不想|不可能|沒|沒有|沒辦法|無法)答應你(?=的(?:告白|追求|交往|心意|感情)|[了吧啊呀]?\s*(?:[。！!，,～~…]|$)|[^。！？!?，,\n]{0,6}(?:在一起|交往|當))|(?<!不)願意(?:跟|和)你|(?<!不要|不想|不能|不會|不|別)(?:在一起|交往)吧|(?<!不會|不可能|不想|別|沒有)改變主意/;

/** 只是道謝、道歉，或答應一起做件事、當朋友：不是答應交往，也不算鬆口。「一起走下去」「一起生活」這類照舊算 */
const JUST_POLITE = /(?:謝謝|感謝|多謝|謝了?)(?:你|妳|您)?(?:這麼|那麼|一直|願意|曾經|也|都|過)*(?:喜歡|愛)過?(?:著)?(?:我|\u0002)|抱(?=歉|怨|憾)|願意(?:跟|和)[你妳您](?=(?:繼續)?[做當](?:一輩子的?|普通|一般|好|平常)*(?:的)?朋友(?!以上|以外|之外)|(?:一起|一塊)(?:搬(?!家|去|來|到|進|出)|吃飯|做(?:作業|報告|功課)|讀書|念書|工作|加班|打掃|整理|收拾))/g;

/** 使用者這個回應是不是明確拒絕交往。拿不準的當作不是，交給提示詞判斷 */
export function isClearRefusal(raw: string, charName = "", userName = ""): boolean {
    // 一句話中間換行：接回來再看（前後都沒有標點的才接）
    const text = raw.replace(JUST_POLITE, "").replace(/[妳您]/g, "你").replace(/([^\s。！？!?，,、；;…～~」』])[ \t]*\n[ \t]*(?=[^\s\n])/g, "$1");
    /** 「我不想跟他交往，我喜歡的是你」拒絕的是別人 */
    const someoneElse = /喜歡的(?:人)?(?:一直)?(?:都)?是你/.test(text);
    if (NOT_SERIOUS.test(text.replace(MEANS_IT, "")) || SAYS_YES.test(text)) return false;
    let plain = text;
    if (charName) plain = plain.split(charName).join("\u0001");
    if (userName) plain = plain.split(userName).join("\u0002");
    return (plain.match(/[^。！？!?\n「」『』；;]+[。！？!?]?/g) ?? []).some(sentence => {
        if (/[？?]$|嗎$/.test(sentence)) return false;
        const body = sentence.replace(/[。！!，、…\s]+$/, "").replace(/^[\s，、]+/, "");
        if (TEASING_END.test(body)) return false;
        return REFUSALS.some((rx, i) => { const hit = rx.exec(body); return !!hit && !(someoneElse && /[他她]/.test(hit[0]) && !/你/.test(hit[0])) && !TURNED_ROUND.test(body.slice(0, hit.index)) && !(i === 1 && ALREADY_WON.test(plain)); });
    });
}

/** 拒絕之後說的話有一點鬆動：不替她判斷，交給提示詞 */
const SOFTENED = /喜歡|愛你|在一起|交往|答應|願意|心動|改變主意|想你|捨不得|留下|別走|不要走|追我|情侶|抱|親|吻|牽/;

/** 走到最後，她的拒絕還算不算數：拒絕之後只有道別這類話，仍然是拒絕 */
export function refusalStands(choices: readonly string[], charName = "", userName = ""): boolean {
    for (let i = choices.length - 1; i >= 0; i -= 1) {
        if (isClearRefusal(choices[i], charName, userName)) return true;
        if (SOFTENED.test(choices[i].replace(JUST_POLITE, ""))) return false;
    }
    return false;
}

const TOGETHER = /(?<![收放擺疊綁堆靠擠站坐黏裝捆包塞混夾縫丟釘串])在一起了|(?:開始|正式)交往|交往了|(?:確定|確認)(?:了)?(?:關係|交往)|(?:他們|她們|兩人|兩個人|彼此)(?:就|已經|終於|從此|從今以後|現在|從今天起){0,2}是(?:情侶|戀人|男女朋友|一對)|成(?:為|了)(?:情侶|戀人|男女朋友|一對)|追到(?:你|妳|他|她)了/;
const NOT_TOGETHER = /沒|不|未|無法|別|如果|要是|假如|以為|想像|希望|原本|本來|差點|曾經|夢|若|差一點/;
/** 整句都不算數的：如果、希望、夢見這類 */
const NOT_REAL = /如果|要是|假如|以為|想像|希望|差點|曾經|夢|若|差一點/;
/** 句子裡說死在一起了。「沒」「不」只看同一個逗號內的：「不再猶豫，開始交往了」是在一起 */
/** 「大家都希望天晴，兩人交往了」：希望的是天氣，跟後半句無關 */
const WEATHER_WISH = /希望(?:明天|今天|這天|那天|晚上|早點|快點|趕快|會|能|可以)*(?:天晴|放晴|天氣(?:好|變好|晴朗)|出太陽|下雨|下雪|雨停|雨快停|別下雨|不要下雨)(?=[，,、；;])/g;
const claimsTogether = (sentence: string): boolean => !NOT_REAL.test(sentence.replace(WEATHER_WISH, "")) && sentence.split(/[，,、；;]/).some(clause => TOGETHER.test(clause) && !NOT_TOGETHER.test(clause.replace(/不再(?!在一起|交往)|忍不住|毫不|毫無|不禁|不由得|不知不覺|不約而同|不久(?=.*(?:在一起|交往|關係|情侶|戀人|男女朋友|一對|追到))/g, "")));
/** 結局有沒有寫成在一起：只認說死的句子，沒有、如果、希望這類不算 */
export function saysTogether(ending: Pick<StrategyEnding, "title" | "text" | "comment">): boolean {
    if (!NOT_TOGETHER.test(ending.title) && /^.{0,6}(?:在一起|交往|追到)(?:了|吧)?[。！!]?$/.test(ending.title.trim())) return true;
    return [ending.title, ending.text, ending.comment].some(part => (part.match(/[^。！？!?\n]+/g) ?? []).some(sentence => claimsTogether(sentence)));
}

/** 從零開始的局：結局老實照心動值，沒追到就是沒追到 */
function fromZeroEnding(brief: People, game: StrategyGame, pending: boolean): string[] {
    const c = brief.character.name;
    const u = brief.userName;
    const done = answeredRounds(game);
    return [
        `「攻略本」這一局結束了，由你來寫結局。這一局${c}和${u}從陌生人開始，${c}一路追求${u}。`,
        refusalEnding(brief),
        `沒有明確拒絕時，結局只看最後的心動值${pending ? `（目前的值加上你對${u}最後回應的評估）` : ""}，禁止為了圓滿而放寬：`,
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

/** 結局這一場怎麼寫：兩個人都在，用這局發生過的事收尾 */
function endingSceneRules({ character: { name: c }, userName: u }: People, game: Pick<StrategyGame, "mode">): string[] {
    return [
        `- 結局是一場兩個人都在場的戲，有真的互動和對話；禁止寫成${c}自己離開後的獨白或回想。`,
        game.mode === "quiz" ? "- 用這局出過的題和你們的答案收尾，禁止一題一題重講。" : `- ${u}最後的回應要真的影響這場戲怎麼走。用這局具體發生過的事收尾，禁止重述上一段。`,
        "- 沒在一起時，也要停在一個具體的東西、動作或約定上，禁止「只是時間早晚」這類空話。",
        `- ${u}說過、做過的只用這局裡${u}選的、寫的，禁止編新的。可以寫${u}在場；${u}的反應沒有依據時就留白，不寫${u}怎麼想。`,
    ];
}

/** 最後一段回應了、還沒結算心動 */
const endingPending = (game: StrategyGame): boolean => { const last = game.rounds[game.rounds.length - 1]; return game.mode !== "quiz" && last?.choice !== undefined && last.delta === undefined; };

async function endingAsk(game: StrategyGame, recall?: RecallMemories): Promise<Ask> {
    const brief = await briefFor(game, "結局 心動", "", recall);
    const u = brief.userName;
    const pendingStory = endingPending(game);
    const story = game.mode === "quiz"
        ? quizStory(u, game.rounds)
        : strategyTranscript(u, game.rounds);
    const maxGain = maxGainOf(game);
    return {
        brief,
        system: [
            ...(game.fromZero ? fromZeroEnding(brief, game, pendingStory) : [
                `「攻略本」這一局結束了，由你來寫結局。心動值高就圓滿一點，低就留點遺憾，但都要溫柔、像${brief.character.name}。`,
                game.mode === "quiz" ? "" : refusalEnding(brief),
            ]),
            game.mode === "world" ? `故事發生在「${game.world || "都市"}」的遊戲世界，這個世界的規則和限制到結局都照舊，禁止寫出違反的情節。` : "",
            // 她的言行：結局那條寫得更完整，不送兩次
            ...strategyNarrationRules(brief).filter(rule => !rule.startsWith(`- ${u}的言行只照`)),
            ...endingSceneRules(brief, game),
            game.mode === "quiz" ? "" : styleRule(game),
            pendingStory ? `先評估${u}最後的回應（-10 到 +${maxGain}）。` : "",
            "輸出格式嚴格如下：",
            pendingStory ? "【心動】+數字或-數字" : "",
            "【結局】一句短標題",
            `【正文】${strategyEndingLength(u)}的結局，分成幾個段落`,
            `【評語】一句${brief.character.name}對${u}說的真心話，用他自己的口吻，要接得上上面結局的情況`,
        ].filter(Boolean).join("\n"),
        user: `目前心動值 ${game.affection}/100。${game.mode === "quiz" ? `${u}猜你會選哪個：${quizTallyText(game)}。跳過的不算猜錯。` : ""}\n\n${story}`,
        maxTokens: STORY_MAX_TOKENS,
        prose: "ending",
    };
}

export async function finishStrategyGame(game: StrategyGame): Promise<StrategyGame> {
    if (game.status === "ended") return game;
    if (game.afterFrom !== undefined) return restStrategyGame(game);
    const ask = await endingAsk(game);
    const { brief } = ask;
    const u = brief.userName;
    const last = game.rounds[game.rounds.length - 1];
    const pendingStory = endingPending(game);
    const maxGain = maxGainOf(game);
    const { content: raw, cut } = await call(ask);
    const out = parseEndingOutput(raw, maxGain);
    if (!out) throw new Error("結局沒寫成，再試一次");
    // 停在半路的不當成結局：這一局照樣留著，可以再寫一次
    if (cut && !endsClean(out.comment)) throw new Error("結局沒收完整，這一局先留著，可以再寫一次");
    // 明確拒絕了還寫成在一起：不存，這一局留著（不自動重打）
    const answers = game.rounds.flatMap(r => r.choice === undefined ? [] : [r.choice]);
    if (game.mode !== "quiz" && refusalStands(answers, brief.character.name, u) && saysTogether(out)) throw new Error("你已經拒絕了，結局卻寫成在一起，所以沒有存。這一局先留著，可以再寫一次");
    let affection = game.affection;
    const rounds = [...game.rounds];
    if (pendingStory) {
        const delta = out.delta ?? 0;
        affection = clampAffection(affection + delta);
        rounds[rounds.length - 1] = { ...last, delta, affectionAfter: affection };
    }
    return updateGame({ ...game, affection, rounds, status: "ended", ending: { title: out.title, text: out.text, comment: out.comment } });
}

// ── 提示詞檢視 ──

export type StrategyPreviewKind = "novel" | "world" | "quiz" | "next";
/** 只組不送、不存。next：接著最近還在玩的那一局，沒寫回應就當她選第一個 */
export async function previewStrategyPrompt(characterId: string, kind: StrategyPreviewKind, choice = ""): Promise<PromptPreview> {
    const show = (ask: Ask, note?: string): PromptPreview => ({ messages: askMessages(ask), characterName: ask.brief.character.name, model: ask.brief.apiConfig.defaultModel, presetName: "", ...(note ? { note } : {}) });
    if (kind === "quiz") return show(await quizDraftAsk(characterId, recallForPreview));
    if (kind !== "next") {
        const { game, brief, user } = openingAsk({ characterId, mode: kind, totalRounds: 8 });
        return show(sceneAsk(brief, game, user), "每次開局都不一樣，這只是其中一種");
    }
    const game = loadStrategyGames().find(item => item.characterId === characterId && item.mode !== "quiz" && item.status === "playing");
    if (!game) throw new Error("他還沒有玩到一半的小說或遊戲世界");
    const answered = withChoice(game, choice.trim() || game.rounds.at(-1)?.options?.[0] || "");
    if (isLastAnswer(answered)) return show(await endingAsk(answered, recallForPreview));
    const brief = await answerBrief(answered, recallForPreview);
    return show(sceneAsk(brief, answered, nextPrompt(brief, answered)));
}
