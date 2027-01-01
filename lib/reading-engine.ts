// lib/reading-engine.ts — LLM integration for Reading feature.
// All prompts go through the preset system via assemblePromptPayload. No extra message push.

import { foldOldToolResults } from "./old-tool-results";
import { NO_API_MESSAGE } from "./provider-error-text";
import { unwrapModelFence } from "./model-wrap";
import { marksForPrompt } from "./reading-marks";
import type { Book, BookChapter, ReadingAnnotation, ReadingMark } from "./reading-types";
import type { ChatSession } from "./chat-storage";
import { loadChatMessages } from "./chat-storage";
import { clipText } from "./clip-text";
import { loadCharacters } from "./character-storage";
import { loadReadingInteractionConfig } from "./reading-storage";
import {
    resolveBinding,
    loadBindingConfig,
    loadApiConfigs,
    loadPresets,
    loadWorldBooks,
    loadRegexes,
    loadUserIdentities,
} from "./settings-storage";
import {
    assemblePromptPayload,
    type AssemblerInput,
    type LLMMessage,
} from "./llm-prompt-assembler";
import type { ApiConfig, PresetConfig, RegexConfig } from "./settings-types";
import { loadMemoryConfig } from "./memory-storage";
import { memoriesFor } from "./memory-access";
import { recallForPreview, type RecallMemories } from "./prompt-preview-recall";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { prepareShortTermContext } from "./short-term-assembler";
import { previewMessagesForApi, sendLLMRequest } from "./chat-engine";
import { llmCutReason, noticeLlmCut } from "./llm-cut";
import { DEFAULT_READING_BILINGUAL_PROMPT, resolveBilingualPrompt } from "./bilingual-prompt-defaults";

export type ReadingDiscussAction =
    | { type: "add_annotation"; paragraphIndex: number; content: string }
    | { type: "delete_annotation"; annotationId: string }
    | { type: "update_annotation"; annotationId: string; content: string };

export type AnnotationTarget = {
    chapterIndex: number;
    paragraphIndex: number;
    text: string;
};

export type ReadingDiscussContext = {
    chapterTitle: string;
    chapterContent: string;
    annotations: ReadingAnnotation[];
    /** 她自己在這本書劃的線、寫的批註；送的時候只留這次給他看的段落 */
    marks?: ReadingMark[];
    /** 這次討論實際聚焦的章節（PDF 一頁可能跨章，不一定是畫面上的章節）。 */
    focusChapterIndex?: number;
    /** 這次真的給他看的段落（章節內的編號，從 0 起）。新增批註只限這些。 */
    paragraphIndexes: number[];
};

function buildReadingBilingualInstruction(enabled: boolean, customPrompt?: string): string {
    return resolveBilingualPrompt(enabled, customPrompt, DEFAULT_READING_BILINGUAL_PROMPT);
}

// ── Resolve assembler input for reading context ──

async function resolveReadingInput(
    characterId: string,
    appTags: string[],
    options: {
        bookTitle: string;
        chapterTitle: string;
        chapterContent: string;
        /** 已經寫在書上的；her：她自己劃的、寫的，等查到她的身分名才寫得出來 */
        annotationHistory: string;
        her?: (userName: string) => string;
        /** 陪讀聊天的會話；歷史等記憶查好了才讀，這中間收回的就不會送出去 */
        sessionId?: string;
        /** 附了其他角色的批註，或寫的東西之後其他角色讀得到：兩個人私下親密的不帶 */
        others?: boolean;
    },
    /** 提示詞檢視用不連線的那份 */ recall?: RecallMemories,
): Promise<{ input: AssemblerInput; apiConfig: ApiConfig | null; preset: PresetConfig | null; /** 這次帶了兩個人私下的事：寫出來的批註只有他們看得到 */ onlyUs: boolean } | null> {
    const chars = loadCharacters();
    if (!chars.some(c => c.id === characterId)) return null;
    // 沒綁 API 就不用查記憶
    if (!loadApiConfigs().some(c => c.id === resolveBinding(loadBindingConfig(), characterId, "reading").apiConfigId)) return null;

    // Memory
    const memConfig = loadMemoryConfig();
    const memory = memoriesFor(options.others === true, recall);
    const coreMemories = await memory.core(characterId, memConfig);
    // 召回用最新的那句話（討論）或正在看的段落（批註），書名只當補充；只用書名會撈不到使用者提到的往事。
    const latestUserText = (options.sessionId ? loadChatMessages(options.sessionId) : [])
        .reduce<string>((latest, message) => message.role === "user" && !message.isRetracted && String(message.content ?? "").trim() ? String(message.content) : latest, "");
    const recallQuery = [
        latestUserText ? clipText(latestUserText, 800) : clipText(options.chapterContent, 1500),
        options.chapterTitle,
        options.bookTitle,
    ].filter(Boolean).join("\n");
    const longTermMemories = await memory.recall(characterId, recallQuery, memConfig);

    // 查記憶要一會兒：角色、綁定、世界書、對話都用現在的，剛解除或收回的不送
    const history = options.sessionId ? foldOldToolResults(loadChatMessages(options.sessionId)) : undefined;
    const identities = loadUserIdentities();
    const character = loadCharacters().find(c => c.id === characterId);
    if (!character) return null;
    const bindings = loadBindingConfig();
    const slot = resolveBinding(bindings, characterId, "reading");

    const apiConfigId = slot.apiConfigId;
    const presetId = slot.presetId;
    const worldBookIds = slot.worldBookIds || [];
    const regexIds = slot.regexIds || [];
    const userIdentityId = slot.userIdentityId;

    let apiConfig: ApiConfig | null = null;
    if (apiConfigId) {
        apiConfig = loadApiConfigs().find(c => c.id === apiConfigId) ?? null;
    }
    if (!apiConfig) return null;

    const presets = loadPresets();
    let preset: PresetConfig | null = presetId
        ? presets.find(p => p.id === presetId) ?? null
        : null;
    if (!preset) preset = presets.find(p => p.builtIn) ?? presets[0] ?? null;

    const worldBooks = loadWorldBooks().filter(wb => worldBookIds.includes(wb.id));
    const regexes = loadRegexes().filter(r => regexIds.includes(r.id));

    const userIdentity = userIdentityId
        ? identities.find(i => i.id === userIdentityId) || identities[0]
        : identities[0] || null;

    // Short-term context
    const { recentBlocks, truncatedHistory, unifiedRecentItems } = prepareShortTermContext(characterId, "chat", {
        history,
        readingRoom: true,
        userName: userIdentity?.name ?? "使用者",
        // 批註沒有對話紀錄，最近的私聊要從時間軸帶；陪讀聊天的紀錄就是同一個私聊，再帶一次同一句話會送兩遍
        includeDirectChatEntries: !history?.length,
    });
    const readingConfig = loadReadingInteractionConfig();

    const input: AssemblerInput = {
        character,
        history: truncatedHistory,
        preset,
        worldBooks,
        regexes,
        userIdentity,
        appId: "reading",
        appTags,
        coreMemories: formatCoreMemories(coreMemories),
        longTermMemories: formatLongTermMemories(longTermMemories),
        recentBlocks,
        unifiedRecentItems,
        bookTitle: options.bookTitle,
        chapterTitle: options.chapterTitle,
        chapterContent: options.chapterContent,
        // 她在書上劃的、寫的，和陪讀時最新那句
        hers: [options.her?.(userIdentity?.name || "使用者") ?? "", latestUserText],
        annotationHistory: [options.annotationHistory, options.her?.(userIdentity?.name || "使用者")].filter(Boolean).join("\n\n"),
        chatBilingualInstruction: buildReadingBilingualInstruction(
            readingConfig.bilingualTranslationEnabled === true,
            readingConfig.bilingualTranslationPrompt,
        ),
    };

    return { input, apiConfig, preset, onlyUs: memory.gavePrivate() };
}

async function callReadingLLM(
    config: ApiConfig,
    preset: PresetConfig | null,
    messages: LLMMessage[],
    characterName: string,
    regexes?: RegexConfig[],
    appTags?: string[],
    userName?: string,
    onCut?: () => void,
    signal?: AbortSignal,
): Promise<string> {
    return sendLLMRequest(
        config,
        preset,
        messages,
        regexes ?? [],
        { characterName, userName },
        { appId: "reading", appTags, signal, ...(onCut ? { onFinishReason: (reason: string | undefined) => { noticeLlmCut(reason, "reading"); if (llmCutReason(reason)) onCut(); } } : {}) },
    );
}

// ── Format helpers ──

function formatChapterContent(paragraphs: string[]): string {
    return paragraphs.map((p, i) => `[${i + 1}] ${p}`).join("\n\n");
}

function formatAnnotationHistory(annotations: ReadingAnnotation[]): string {
    if (annotations.length === 0) return "（暫無批註）";
    return annotations.map(a => `[批註:${a.paragraphIndex + 1}] ${a.content}`).join("\n");
}

function formatBatchChapterContent(targets: AnnotationTarget[]): string {
    return targets.map((target, index) => `[${index + 1}] ${target.text}`).join("\n\n");
}

function formatBatchAnnotationHistory(annotations: ReadingAnnotation[], targets: AnnotationTarget[]): string {
    if (annotations.length === 0) return "（暫無批註）";

    const targetIndexMap = new Map<string, number>();
    targets.forEach((target, index) => {
        targetIndexMap.set(`${target.chapterIndex}:${target.paragraphIndex}`, index + 1);
    });

    const lines = annotations.flatMap((annotation) => {
        const relativeIndex = targetIndexMap.get(`${annotation.chapterIndex}:${annotation.paragraphIndex}`);
        if (!relativeIndex) return [];
        return [`第 ${relativeIndex} 段，${annotation.characterName}寫過：${annotation.content}`];
    });

    return lines.length > 0 ? `${lines.join("\n")}\n（以上是已經寫過的，不要重複同樣的內容）` : "（暫無批註）";
}

/** 她在這一批段落劃的、寫的；編號跟這次正文一樣從 1 起 */
const herBatchMarks = (marks: readonly ReadingMark[] | undefined, targets: AnnotationTarget[]) => {
    const numbers = new Map(targets.map((target, index) => [`${target.chapterIndex}:${target.paragraphIndex}`, index + 1]));
    return (userName: string) => marksForPrompt(marks ?? [], userName, (chapterIndex, paragraphIndex) => numbers.get(`${chapterIndex}:${paragraphIndex}`) ?? 0);
};
const herDiscussMarks = (context: ReadingDiscussContext) => {
    const shown = new Set(context.paragraphIndexes);
    return (userName: string) => marksForPrompt(context.marks ?? [], userName, (chapterIndex, paragraphIndex) =>
        chapterIndex === context.focusChapterIndex && shown.has(paragraphIndex) ? paragraphIndex + 1 : 0);
};

/** 這次能讀的批註：別人單獨陪讀時寫的讀不到；要寫給大家看的（everyone）連自己的那種也不附，免得又抄出去 */
const readableNotes = (annotations: ReadingAnnotation[], characterId: string, everyone = false) => annotations.filter((annotation) => !annotation.private || (!everyone && annotation.characterId === characterId));
/** 陪讀聊天寫、改的批註。onlyUs 見 generateReadingChat；本來就只有兩個人看得到的，改了也一樣 */
export const discussNote = (annotation: ReadingAnnotation, onlyUs: boolean): ReadingAnnotation => onlyUs || annotation.private ? { ...annotation, private: true } : annotation;

const byOthers = (annotations: ReadingAnnotation[], characterId: string) => annotations.some((annotation) => annotation.characterId !== characterId);

/** 自己寫的附 ID，可以改、可以刪；別人寫的不給 ID，只能看 */
export function formatAnnotationActionContext(annotations: ReadingAnnotation[], characterId: string): string {
    if (annotations.length === 0) return "（當前範圍暫無批註）";
    const line = (annotation: ReadingAnnotation) => `段落=${annotation.paragraphIndex + 1} | 角色=${annotation.characterName} | 內容=${annotation.content}`;
    const mine = annotations.filter((annotation) => annotation.characterId === characterId);
    const others = annotations.filter((annotation) => annotation.characterId !== characterId);
    return [
        mine.length ? `你寫的（可以修改、刪除）：\n${mine.map((annotation) => `- ID=${annotation.id} | ${line(annotation)}`).join("\n")}` : "",
        others.length ? `別人寫的（只能看，禁止修改或刪除）：\n${others.map((annotation) => `- ${line(annotation)}`).join("\n")}` : "",
    ].filter(Boolean).join("\n");
}

/** 陪讀只能動自己寫的、這次給他看過的批註；新增只限這次給他看的段落 */
export function allowedDiscussActions(
    actions: ReadingDiscussAction[],
    context: Pick<ReadingDiscussContext, "annotations" | "paragraphIndexes">,
    characterId: string,
): ReadingDiscussAction[] {
    const paragraphs = new Set(context.paragraphIndexes);
    const mine = new Set(context.annotations.filter((annotation) => annotation.characterId === characterId).map((annotation) => annotation.id));
    return actions.filter((action) => action.type === "add_annotation" ? paragraphs.has(action.paragraphIndex) : mine.has(action.annotationId));
}

/** 任何以【新增/刪除/修改批註開頭的行都當動作行：認得的就執行，認不得的也不留在聊天泡泡裡。 */
function isDiscussActionLine(line: string): boolean {
    return /^【\s*(?:新增|刪除|修改)批註/.test(line);
}

// 容許全形冒號、等號、「第 3 段」等寫法。
const ADD_ACTION_RE = /^【\s*新增批註\s*(?:段落)?\s*[:：=]?\s*第?\s*(\d+)\s*段?\s*】([\s\S]+)$/;
const DELETE_ACTION_RE = /^【\s*刪除批註\s*(?:ID|id)?\s*[:：=]?\s*([^\s】]+)\s*】\s*$/;
const UPDATE_ACTION_RE = /^【\s*修改批註\s*(?:ID|id)?\s*[:：=]?\s*([^\s】]+)\s*】([\s\S]+)$/;

/** 批註動作各自成一行：寫在話後面、前面有項目符號或粗體、內容換行寫、改用 [批註:N]…[/批註] 的都認得 */
function tidyDiscussActions(text: string): string {
    return text
        .replace(/[\[【]\s*批註\s*[:：]\s*第?\s*(\d+)\s*段?\s*[\]】]([\s\S]*?)[\[【]\s*[/／]\s*批註\s*[\]】]/g, (all, no: string, body: string, at: number, whole: string) =>
            // 同一行前面說是舉例的，照原樣留在話裡
            EXAMPLE_LEAD_RE.test(whole.slice(whole.lastIndexOf("\n", at - 1) + 1, at)) ? all : `\n【新增批註 段落=${no}】${cleanAnnotationText(body).replace(/\s*\n\s*/g, " ")}\n`)
        .replace(/[ \t]*(?:[-•·][ \t]*)?(?:\*\*)?(【\s*(?:新增|刪除|修改)批註[^】\n]*】)(?:\*\*)?/g, "\n$1")
        .replace(/(【\s*(?:新增|修改)批註[^】\n]*】)[ \t]*\n(?:[ \t]*\n)?(?=[^\s【])/g, "$1");
}

/** 批註內容：學前文寫的 [角色:名字] 和外層的 ``` 不是內容 */
export function cleanAnnotationText(text: string): string {
    return text.replace(/^\s*[\[【]\s*角色\s*[:：][^\]】\n]*[\]】]\s*/, "").replace(/\s*```\s*$/, "").trim();
}

/** 說明怎麼寫的例句不是動作：先換成佔位字，解析完再換回來，照樣留在他說的話裡 */
const QUOTED = "\uE0A2";
const ACTION_HEAD_RE = /【(?=\s*(?:新增|刪除|修改)批註)/g;
const EXAMPLE_LEAD_RE = /(?:例如|比如|譬如|舉例|範例|像這樣|格式|寫法|寫成)[^。！？!?\n【】]{0,12}$/;
/** 刪除、修改多擋一層：前面說不要、不會的也不動。新增不擋，免得他真的寫的批註不見 */
const REFUSED_LEAD_RE = /(?:像是|不要|別|不用|不會|不能)[^。！？!?\n【】]{0,12}$|(?:不想|不願意?|捨不得|不該|不打算|沒打算|沒有要)[^。！？!?，,\n【】]{0,6}[刪改動][^。！？!?，,\n【】]{0,8}$/;
/** 刪除、修改自己一行時看上一行：例句或拒絕寫完接冒號，下一行才是示範。講「改寫成：」「不要了：」是真的要動，不擋 */
const LEAD_ABOVE_RE = /(?:例如|比如|譬如|舉例|範例|示範|像這樣|格式)[^。！？!?\n【】]{0,12}[:：]$|(?:例如|比如|譬如|像這樣)[，,]?$|(?:不要|(?:^|[^特個分差區級性類])別|不會|不想|不願意?|捨不得|不該|不打算|沒打算|沒有要)[^。！？!?，,\n【】]{0,6}(?:刪|改|動|這樣寫|那樣寫)[^。！？!?，,\n【】]{0,6}[:：]$/;

function setAsideExamples(text: string): string {
    // 圍起來的整塊是範例；新增批註偶爾會被他包在裡面，照舊收，刪除和修改不收
    const fenced = text.replace(/(```|~~~)[\s\S]*?(?:\1|$)/g, (block) => block.replace(/【(?=\s*(?:刪除|修改)批註)/g, QUOTED));
    const lineStart = (at: number) => fenced.lastIndexOf("\n", at - 1) + 1;
    // 最近一個當成例句的在哪一行；asideAlone：那一行開頭就是例句
    let asideLine = -1, asideAlone = -1;
    return fenced.replace(ACTION_HEAD_RE, (head, at: number) => {
        const start = lineStart(at), before = fenced.slice(start, at);
        const adding = /^【\s*新增/.test(fenced.slice(at, at + 12));
        const alone = /^[\s\-•·*]*$/.test(before);
        let aside = EXAMPLE_LEAD_RE.test(before) || (!adding && REFUSED_LEAD_RE.test(before));
        if (!aside && !adding) {
            // 緊接在例句後面的是同一組：中間沒有另起一句，或上一行整行就是例句
            if (asideLine === start) aside = !/[。！？!?，,]/.test(before.slice(before.lastIndexOf("】") + 1));
            else if (alone) {
                const above = fenced.slice(0, start).trimEnd();
                aside = (asideAlone >= 0 && asideAlone === lineStart(above.length)) || LEAD_ABOVE_RE.test(above.replace(/\*+$/, ""));
            }
        }
        if (aside) { asideLine = start; if (alone) asideAlone = start; }
        return aside ? QUOTED : head;
    });
}

export function parseReadingDiscussResponse(raw: string): {
    reply: string;
    actions: ReadingDiscussAction[];
} {
    const spoken = unwrapModelFence(raw.replace(/\r\n/g, "\n").replace(/<(think|thinking)>[\s\S]*?<\/\1>/gi, ""));
    const normalized = tidyDiscussActions(setAsideExamples(spoken)
        .replace(/【\s*(?:新增|刪除|修改)批註[^】\n]*】/g, (head) => head.replace(/[０-９＝]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0)))).trimEnd();
    const speak = (text: string) => text.replaceAll(QUOTED, "【").trim();
    if (!normalized) return { reply: "", actions: [] };

    const lines = normalized.split("\n");
    const actionLines: string[] = [];
    const replyLines: string[] = [];
    // 刪除、修改只認寫在最後面的；後面還有話就是他在說明，不動批註
    const lastSpoken = lines.reduce((last, line, index) => line.trim() && !/^(?:```|~~~)\w*$/.test(line.trim()) && !isDiscussActionLine(line.trim()) ? index : last, -1);
    lines.forEach((line, index) => {
        const trimmed = line.trim();
        if (!isDiscussActionLine(trimmed)) replyLines.push(line);
        else if (index > lastSpoken || /^【\s*新增/.test(trimmed)) actionLines.push(trimmed);
    });

    if (actionLines.length === 0) return { reply: speak(replyLines.join("\n").replace(/\n{3,}/g, "\n\n")), actions: [] };

    const actions: ReadingDiscussAction[] = [];
    for (const line of actionLines) {
        let match = line.match(ADD_ACTION_RE);
        if (match) {
            const paragraphIndex = Number(match[1]) - 1;
            const content = match[2].trim();
            if (Number.isInteger(paragraphIndex) && paragraphIndex >= 0 && content
                && !actions.some((action) => action.type === "add_annotation" && action.paragraphIndex === paragraphIndex && action.content === content)) {
                actions.push({ type: "add_annotation", paragraphIndex, content });
            }
            continue;
        }

        match = line.match(DELETE_ACTION_RE);
        if (match) {
            actions.push({ type: "delete_annotation", annotationId: match[1] });
            continue;
        }

        match = line.match(UPDATE_ACTION_RE);
        if (match) {
            const content = match[2].trim();
            if (content) {
                actions.push({ type: "update_annotation", annotationId: match[1], content });
            }
        }
    }

    return { reply: speak(replyLines.join("\n").replace(/\n{3,}/g, "\n\n")), actions };
}

// ── Public API ──

/** Generate annotations for a chapter. */
export async function generateAnnotations(
    book: Book,
    chapter: BookChapter,
    existingAnnotations: ReadingAnnotation[],
    characterId: string,
): Promise<ReadingAnnotation[]> {
    return generateAnnotationBatch(
        book,
        chapter.title,
        chapter.paragraphs.map((text, paragraphIndex) => ({
            chapterIndex: chapter.index,
            paragraphIndex,
            text,
        })),
        existingAnnotations,
        characterId,
    );
}

export const READING_ANNOTATION_RE = /[\[【]\s*批[註注]\s*[:：]\s*第?\s*(\d+)\s*段?\s*[\]】]([\s\S]*?)(?=[\[【]\s*(?:[/／]\s*批[註注]|批[註注]\s*[:：])|$)/g;

export async function generateAnnotationBatch(
    book: Book,
    batchTitle: string,
    targets: AnnotationTarget[],
    existingAnnotations: ReadingAnnotation[],
    characterId: string,
    /** marks：她在書上劃的、寫的；skip：她刪過批註的段落（「章:段」），寫了也不收 */
    options: { marks?: readonly ReadingMark[]; skip?: ReadonlySet<string> } = {},
): Promise<ReadingAnnotation[]> {
    const character = loadCharacters().find(c => c.id === characterId);
    if (!character) throw new Error("角色不存在");
    if (targets.length === 0) return [];
    const skipped = targets.flatMap((target, index) => options.skip?.has(`${target.chapterIndex}:${target.paragraphIndex}`) ? [index + 1] : []);

    const resolved = await resolveReadingInput(characterId, ["reading", "annotate"], {
        bookTitle: book.title,
        chapterTitle: batchTitle,
        chapterContent: formatBatchChapterContent(targets),
        annotationHistory: [
            formatBatchAnnotationHistory(readableNotes(existingAnnotations, characterId, true), targets),
            skipped.length ? `第 ${skipped.join("、")} 段不收批註，禁止寫這幾段。` : "",
        ].filter(Boolean).join("\n"),
        her: herBatchMarks(options.marks, targets),
        others: true, // 批註存進書裡，之後換別的角色陪讀也讀得到
    });
    if (!resolved) throw new Error("未找到 API 設定，請在設定中綁定 API");

    const { input, apiConfig, preset } = resolved;
    const llmMessages = assemblePromptPayload(input);
    let cut = false;
    const responseText = await callReadingLLM(
        apiConfig!,
        preset,
        llmMessages,
        character.name,
        input.regexes,
        input.appTags,
        input.userIdentity?.name,
        () => { cut = true; },
    );
    if (!responseText) throw new Error("API 返回空內容");
    // 等的時候角色刪掉了：這些批註沒有主人，不收
    if (!loadCharacters().some(c => c.id === characterId)) throw new Error("角色不存在");

    // Parse [批註:N]...[/批註]；漏寫收尾就到下一則批註為止
    const pattern = READING_ANNOTATION_RE;
    pattern.lastIndex = 0;
    const results: ReadingAnnotation[] = [];
    let match;
    while ((match = pattern.exec(responseText)) !== null) {
        const relativeIndex = parseInt(match[1], 10) - 1;
        const content = cleanAnnotationText(match[2]);
        const target = targets[relativeIndex];
        // 寫到長度上限才停：最後那則沒收尾、話也沒說完的不留（只有這一則時照留，不為了它再送一次）
        if (cut && results.length > 0 && pattern.lastIndex >= responseText.trimEnd().length && !/[。！？!?…～~」』）)]$/.test(content)) continue;
        const repeated = results.some(item => item.content === content && item.chapterIndex === target?.chapterIndex && item.paragraphIndex === target?.paragraphIndex);
        if (content && target && !repeated && !skipped.includes(relativeIndex + 1)) {
            results.push({
                id: `ra_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                bookId: book.id,
                chapterIndex: target.chapterIndex,
                paragraphIndex: target.paragraphIndex,
                characterId,
                characterName: character.name,
                content,
                createdAt: new Date().toISOString(),
            });
        }
    }
    return results;
}

export async function previewReadingAnnotationPrompt(
    book: Book,
    chapter: BookChapter,
    existingAnnotations: ReadingAnnotation[],
    characterId: string,
    marks: readonly ReadingMark[] = [],
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
    const character = loadCharacters().find(c => c.id === characterId);
    if (!character) throw new Error("角色不存在");

    const targets = chapter.paragraphs.map((text, paragraphIndex) => ({
        chapterIndex: chapter.index,
        paragraphIndex,
        text,
    }));
    const resolved = await resolveReadingInput(characterId, ["reading", "annotate"], {
        bookTitle: book.title,
        chapterTitle: chapter.title,
        chapterContent: formatBatchChapterContent(targets),
        annotationHistory: formatBatchAnnotationHistory(readableNotes(existingAnnotations, characterId, true), targets),
        her: herBatchMarks(marks, targets),
        others: true, // 批註存進書裡，之後換別的角色陪讀也讀得到
    }, recallForPreview);
    if (!resolved?.apiConfig) throw new Error("未找到 API 設定，請在設定中綁定 API");

    const llmMessages = assemblePromptPayload(resolved.input);
    return {
        messages: previewMessagesForApi(resolved.apiConfig, resolved.preset, llmMessages),
        characterName: `閱讀:${character.name}`,
        model: resolved.apiConfig.defaultModel,
        presetName: resolved.preset?.name ?? "內建預設",
    };
}

export async function previewReadingDiscussPrompt(
    session: ChatSession,
    book: Book,
    context: ReadingDiscussContext,
    characterId: string,
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
    const character = loadCharacters().find(c => c.id === characterId);
    if (!character) throw new Error("角色不存在");

    const shown = readableNotes(context.annotations, characterId);
    const resolved = await resolveReadingInput(characterId, ["reading", "discuss"], {
        bookTitle: book.title,
        chapterTitle: context.chapterTitle,
        chapterContent: context.chapterContent,
        annotationHistory: formatAnnotationActionContext(shown, characterId),
        her: herDiscussMarks(context),
        others: byOthers(shown, characterId),
        sessionId: session.id,
    }, recallForPreview);
    if (!resolved?.apiConfig) throw new Error("未找到 API 設定，請在設定中綁定 API");

    const llmMessages = assemblePromptPayload(resolved.input);
    return {
        messages: previewMessagesForApi(resolved.apiConfig, resolved.preset, llmMessages),
        characterName: `閱讀對話:${character.name}`,
        model: resolved.apiConfig.defaultModel,
        presetName: resolved.preset?.name ?? "內建預設",
    };
}

/** Generate a chat response in reading discuss mode. */
export async function generateReadingChat(
    session: ChatSession,
    book: Book,
    context: ReadingDiscussContext,
    characterId: string,
    /** 有回覆時告訴叫的那邊：這次帶了兩個人私下的事，寫的批註要用 discussNote 標起來 */
    onReply?: (onlyUs: boolean) => void,
    signal?: AbortSignal,
): Promise<string | null> {
    const character = loadCharacters().find(c => c.id === characterId);
    if (!character) return null;

    const shown = readableNotes(context.annotations, characterId);
    const resolved = await resolveReadingInput(characterId, ["reading", "discuss"], {
        bookTitle: book.title,
        chapterTitle: context.chapterTitle,
        chapterContent: context.chapterContent,
        annotationHistory: formatAnnotationActionContext(shown, characterId),
        her: herDiscussMarks(context),
        others: byOthers(shown, characterId),
        sessionId: session.id,
    });
    if (!resolved) throw new Error(NO_API_MESSAGE);

    const { input, apiConfig, preset } = resolved;
    // 找記憶的時候她就刪掉了：不送
    if (signal?.aborted) return null;
    const llmMessages = assemblePromptPayload(input);
    const responseText = await callReadingLLM(
        apiConfig!,
        preset,
        llmMessages,
        character.name,
        input.regexes,
        input.appTags,
        input.userIdentity?.name,
        undefined,
        signal,
    );
    if (!responseText) throw new Error("這次沒有收到回覆");
    if (!loadCharacters().some(c => c.id === characterId)) throw new Error("角色不存在");

    onReply?.(resolved.onlyUs || shown.some((annotation) => annotation.private));
    // Return raw text — caller is responsible for parsing and saving (like chat-room's splitAndSaveAIMessages)
    return responseText;
}
