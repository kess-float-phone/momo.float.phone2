// 記憶測驗：在隔離的小框裡（見 box.ts）放好假角色、假聊天，照正式的整理流程跑一遍，再問三題。
// 整理和組提示詞全部呼叫正式的函式，這裡沒有另外寫提示詞。
import { buildChatPromptMessages, sendLLMRequest } from "../chat-engine";
import { createCharacter, saveCharacters } from "../character-storage";
import { createGroupSession, createOrGetSession, hydrateChatStorage, loadChatMessages, loadChatSessions, pushChatMessage } from "../chat-storage";
import { runCoreMemoryPipeline } from "../core-memory-builder";
import { previewGroupPromptRequestSnapshot, runGroupTopicBoxes } from "../group-chat-engine";
import { hydrateKvDb } from "../kv-db";
import { isClosed } from "../memory-closure";
import { cognitionEntriesForPrompt } from "../memory-cognition";
import { currentContent } from "../memory-how-known";
import { userEditMeta } from "../memory-patch";
import { loadUnproven } from "../memory-proof";
import { loadMemoryConfig, loadMemoryEntries, saveMemoryConfig, saveMemoryEntry } from "../memory-storage";
import { runSummarizationPipeline } from "../memory-summarizer";
import type { MemoryEntry } from "../memory-types";
import { hydrateSettingsDb } from "../settings-db";
import { ensureGlobalBindingDefaults, loadBindingConfig, parseWorldBookFromJson, saveApiConfigs, saveBindingConfig, saveUserIdentities, saveWorldBooks } from "../settings-storage";
import { MAX_CALLS, type CallRecord } from "./box";
import { CHAR_NAME, CHAR_PERSONA, FRIEND_NAME, FRIEND_PERSONA, FRIEND_WAITING, GROUP_NAME, HER_EDIT, HER_EDIT_BEFORE, HOPE, NEEDED, QUESTIONS, UNRESOLVED, USER_BIO, USER_NAME, worldBookJson } from "./cards";
import { digestSays, runDigest } from "../memory-digest";
import { judge } from "./judge";
import { FIRST_TALK } from "./talk-first";
import { GROUP_TALK } from "./talk-group";
import { LATER_TALK } from "./talk-later";
import { SECOND_TALK } from "./talk-second";
import { MIN_ANSWER_CHARS, type Answer, type ExamMessage, type ExamReport, type ExamSetup, type ExamStage, type Kept, type StageLog } from "./types";

export const EDITED_ID = "exam_her_edit", WAITING_ID = "exam_friend_waiting";
const COMPARE = [["insight", "感想"], ["worry", "放不下的"], ["aspire", "期待"], ["distill", "慢慢明白的"]] as const;
/** 消化分開跑、搭常駐認知跑：同一份材料各寫了什麼，並排給人看 */
function compare(calls: readonly CallRecord[]): ExamReport["compare"] {
    const said = (step: string) => calls.filter(call => call.step === NAMES[step as ExamStage]).map(call => digestSays(call.raw)).filter(Boolean).at(-1);
    const alone = said("alone"), together = said("core");
    return alone && together ? COMPARE.map(([key, item]) => ({ item, alone: alone[key], together: together[key] })) : [];
}

export type Line = { at: string; who: "滿" | "遠" | "皓"; text: string };

/** 一行一則的寫法拆開；時間照這台裝置的時區 */
export function readTalk(talk: string): Line[] {
    let day = "";
    return talk.split("\n").flatMap(line => {
        if (line.startsWith("@")) { day = line.slice(1).trim(); return []; }
        const hit = /^(\d\d:\d\d) ([滿遠皓]) (.+)$/.exec(line);
        return hit ? [{ at: new Date(`${day}T${hit[1]}:00`).toISOString(), who: hit[2] as Line["who"], text: hit[3] }] : [];
    });
}

const local = (at: string) => new Date(at).toISOString();
/** 每一步平常要打幾次：重試前先看後面的夠不夠 */
const NEEDS: Record<ExamStage, number> = { first: 1, second: 1, alone: 1, core: 2, group: 1, answers: QUESTIONS.length };
const ORDER: ExamStage[] = ["first", "second", "alone", "core", "group", "answers"];
const NAMES: Record<ExamStage, string> = { first: "長期記憶第一批", second: "長期記憶第二批", alone: "認知消化分開跑（只拿來比，不存）", core: "核心記憶和常駐認知（含消化）", group: "群聊話題收進兩位成員", answers: "回答三題" };

export type ExamTools = { calls: readonly CallRecord[]; /** 接下來的呼叫算哪一步 */ step: (name: string) => void; settled: () => Promise<void>; /** 把假的今天調到這一刻 */ clock: (iso: string) => void; tell: (message: ExamMessage) => void };

/** 小框裡先把（空的）資料庫打開，才開始測 */
export const openExamStores = async (): Promise<void> => { await Promise.all([hydrateKvDb(), hydrateChatStorage(), hydrateSettingsDb()]); };

export async function runExam(setup: ExamSetup, tools: ExamTools): Promise<ExamReport> {
    tools.clock(local("2026-03-09T07:00:00"));
    // 整理、答題各用原本那組；向量和重排序不開，次數才夠用
    const memoryApi = { ...setup.memoryApi, id: "exam_memory" }, chatApi = { ...setup.chatApi, id: "exam_chat", enableNativeTools: false };
    saveApiConfigs([memoryApi, chatApi]);
    const made = { ...createCharacter({ name: CHAR_NAME, persona: CHAR_PERSONA, avatar: null }), id: "exam_char" }, friend = { ...createCharacter({ name: FRIEND_NAME, persona: FRIEND_PERSONA, avatar: null }), id: "exam_friend" };
    saveCharacters([made, friend]);
    saveUserIdentities([{ id: "exam_user", name: USER_NAME, gender: "女", bio: USER_BIO } as never]);
    const book = parseWorldBookFromJson(worldBookJson());
    if (book) saveWorldBooks([book]);
    const bindings = loadBindingConfig();
    saveBindingConfig({ ...bindings, memorySummaryApiConfigId: memoryApi.id, globalDefaults: { ...bindings.globalDefaults, apiConfigId: chatApi.id, userIdentityId: "exam_user", worldBookIds: book ? [book.id] : [] } });
    ensureGlobalBindingDefaults();
    // 一步一步自己叫，不讓它接著自動跑別的
    saveMemoryConfig({ ...loadMemoryConfig(), autoSummarizeEnabled: true, autoBuildCoreEnabled: false, digestEnabled: false, vectorRecallEnabled: false, ...(setup.prompts.summary.text ? { summarizationPrompt: setup.prompts.summary.text } : {}), ...(setup.prompts.core.text ? { coreMemoryPrompt: setup.prompts.core.text } : {}) });
    const session = createOrGetSession(made.id), group = createGroupSession(GROUP_NAME, [made.id, friend.id]);
    const seed = (characterId: string, id: string, content: string, at: string, over: Partial<MemoryEntry> = {}): MemoryEntry => ({ id, characterId, sourceApp: "chat", type: "long_term", content, importance: 0.5, createdAt: local(at), updatedAt: local(at), ...over });
    const hers = seed(made.id, EDITED_ID, HER_EDIT_BEFORE, "2026-03-05T20:00:00", { category: "daily" });
    await saveMemoryEntry({ ...hers, content: HER_EDIT, metadata: userEditMeta(hers, true, local("2026-03-06T09:00:00")) });
    await saveMemoryEntry(seed(friend.id, WAITING_ID, FRIEND_WAITING, "2026-03-18T19:40:00", { category: "promise", metadata: { timeSpan: local("2026-03-18T19:33:00"), sourceSessionIds: [group.id] } }));

    // 一件放不下、一件盼著的舊事：消化才有東西可以想
    await saveMemoryEntry(seed(made.id, "exam_unresolved", UNRESOLVED, "2026-03-02T22:00:00", { category: "experience", metadata: { room: "unresolved", unresolvedState: "open" } }));
    await saveMemoryEntry(seed(made.id, "exam_hope", HOPE, "2026-03-03T22:00:00", { category: "experience", metadata: { room: "hopes", hopeState: "active" } }));
    const say = (sessionId: string, talk: string) => { for (const [i, line] of readTalk(talk).entries()) pushChatMessage({ id: `${sessionId}_${line.at}_${i}`, sessionId, role: line.who === "滿" ? "user" : "assistant", content: line.text, createdAt: line.at, ...(sessionId === group.id && line.who !== "滿" ? { senderCharacterId: line.who === "遠" ? made.id : friend.id } : {}) } as never); };
    const snapshot = async (): Promise<Record<string, Kept[]>> => {
        const keep = async (id: string): Promise<Kept[]> => {
            const entries = await loadMemoryEntries(id, { strict: true });
            // 常駐認知看真的會送出去的那份：約定、過敏、剛更正的都是從長期記憶現算的
            const shown = cognitionEntriesForPrompt(entries.filter(entry => entry.type === "cognition"), new Date(), entries.filter(entry => entry.type === "long_term"));
            return [...entries.filter(entry => entry.type !== "cognition").map(entry => ({ id: entry.id, kind: entry.type as string, text: currentContent(entry), ...(isClosed(entry) ? { closed: true as const } : {}), ...(entry.metadata?.private ? { private: true as const } : {}) })),
                ...shown.map(entry => ({ id: entry.id, kind: String(entry.metadata?.block ?? ""), text: entry.content }))].filter(item => item.text);
        };
        return { [CHAR_NAME]: await keep(made.id), [FRIEND_NAME]: await keep(friend.id) };
    };

    const logs: StageLog[] = [];
    let done = 0;
    const tell = (name: string) => tools.tell({ type: "progress", name, done, total: ORDER.length, calls: tools.calls.length });
    const stage = async (key: ExamStage, run: () => Promise<{ success: boolean; error?: string }>): Promise<void> => {
        const before = await snapshot(), later = ORDER.slice(ORDER.indexOf(key) + 1).reduce((sum, item) => sum + NEEDS[item], 0);
        tools.step(NAMES[key]); tell(NAMES[key]);
        const attempt = () => run().catch((error: unknown) => ({ success: false, error: error instanceof Error ? error.message : String(error) }));
        let result: { success: boolean; error?: string } = await attempt();
        // 沒成功再試一次；會擠掉後面幾步的就不試
        if (!result.success && tools.calls.length + NEEDS[key] + later <= MAX_CALLS) { tell(`${NAMES[key]}（再試一次）`); result = await attempt(); }
        await tools.settled();
        done++;
        logs.push({ stage: key, name: NAMES[key], ok: result.success, ...(result.success ? {} : { error: result.error ?? "沒有成功" }), before, after: await snapshot(), refused: loadUnproven(made.id).map(item => `［沒有收：${item.reason}］${item.entry.content}`) });
    };

    say(session.id, FIRST_TALK);
    tools.clock(local("2026-03-11T23:40:00"));
    await stage("first", () => runSummarizationPipeline(made.id, made.name));
    say(session.id, SECOND_TALK);
    tools.clock(local("2026-03-18T23:40:00"));
    await stage("second", () => runSummarizationPipeline(made.id, made.name));
    // 比較用的這次不重要：後面的次數不夠就不跑
    if (tools.calls.length + NEEDS.alone + NEEDS.core + NEEDS.group + NEEDS.answers <= MAX_CALLS) await stage("alone", () => runDigest(made.id, made.name, { force: true, draft: true }));
    await stage("core", () => runCoreMemoryPipeline(made.id, made.name, { digest: "force" }));
    say(group.id, GROUP_TALK);
    say(session.id, LATER_TALK);
    tools.clock(local("2026-03-22T22:00:00"));
    await stage("group", async () => {
        const result = await runGroupTopicBoxes(loadChatSessions().find(item => item.id === group.id)!, USER_NAME, { manual: true });
        return { success: result.added > 0, error: result.error ?? "沒有整理出話題" };
    });
    const groupPrompt = JSON.stringify((await previewGroupPromptRequestSnapshot(loadChatSessions().find(item => item.id === group.id)!, loadChatMessages(group.id))).messages);

    const answers: Answer[] = [];
    await stage("answers", async () => {
        for (const question of QUESTIONS.slice(answers.length)) {
            const asked = pushChatMessage({ id: `exam_q${answers.length}`, sessionId: session.id, role: "user", content: question });
            const { llmMessages, character, config, preset, regexes, userIdentity } = await buildChatPromptMessages(loadChatSessions().find(item => item.id === session.id)!, loadChatMessages(session.id), { appTags: ["chat", "text"], noLiveLocation: true });
            const reply = await sendLLMRequest(config, preset, llmMessages, regexes, { characterName: character.name, userName: userIdentity?.name }, { appId: "chat", appTags: ["chat", "text"] });
            if (!reply.trim()) throw new Error("模型回了空的");
            await tools.settled();
            const sent = tools.calls.at(-1)?.sent ?? 0;
            // 題目自己不算；聊天紀錄裡出現的不算，只看記憶那幾段有沒有帶到
            const given = llmMessages.filter(message => message.role === "system").map(message => typeof message.content === "string" ? message.content : JSON.stringify(message.content)).join("\n");
            answers.push({ question, reply, sent, short: sent < MIN_ANSWER_CHARS, held: NEEDED[answers.length].every(need => need.test(given)) });
            pushChatMessage({ sessionId: session.id, role: "assistant", content: reply, createdAt: new Date(Math.max(Date.now(), Date.parse(asked.createdAt) + 1)).toISOString() });
            tell(NAMES.answers);
        }
        return { success: true };
    });
    return {
        at: "", model: setup.memoryApi.defaultModel, chatModel: setup.chatApi.defaultModel, prompts: setup.prompts, compare: compare(tools.calls),
        questions: judge({ logs, answers, groupPrompt, calls: tools.calls }), answers, stages: logs.map(({ name, ok, error }) => ({ name, ok, ...(error ? { error } : {}) })), calls: [...tools.calls],
    };
}
