// 角色記得一起看過的書：看書沒聊天，回私聊他也知道；沒讀到的批註不帶；整理時寫明是書；群聊看不到；刪了就跟著不見。
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { setClock } from "./helpers/clock";
import { idbFaults } from "./helpers/fake-idb";
import { mountFile } from "./helpers/mount-file";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import Dexie from "dexie";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { isReadingDiscussMessage, loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { loadCharacters } from "../../lib/character-storage";
import { removeCharacterChatReferences } from "../../lib/character-chat-cleanup";
import { importSource } from "../../lib/data-management/idb";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";
import { countPendingEvents } from "../../lib/memory-pending";
import { getLastSummarizedTimestamp, loadMemoryConfig, saveMemoryConfig } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { deleteAnnotation, deleteBook, saveAnnotation } from "../../lib/reading-storage";
import { prepareGroupShortTermContext, prepareShortTermContext } from "../../lib/short-term-assembler";
import {
    loadReadingTogether, MAX_NOTES, MAX_NOTES_CHARS, pageSpot, pdfSpot, readingTogetherRule, READING_SUMMARY_RULE, READING_TOGETHER_KEY,
    forgetReadingBook, forgetReadingCharacter, isReadingCompanionPicked, pickReadingCompanion, READING_PICKED_KEY,
    ReadingSession, readingTogetherText, recordReadingTogether, scrollSpot, type ReadingSpot,
} from "../../lib/reading-together";
import type { ReadingAnnotation } from "../../lib/reading-types";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("邊看邊更新只有一筆");

const at = (text: string) => setClock(Date.parse(`${text}+08:00`));
beforeEach(() => { at("2026-12-29T20:00:00"); kvRemove(READING_TOGETHER_KEY); });
const say = (sid: string, role: "user" | "assistant", content: string) => pushChatMessage({ sessionId: sid, role, content, createdAt: new Date().toISOString() } as never);
const book = { id: "b1", title: "潮聲" };
const chapters = [{ index: 0, title: "第一章 港口" }, { index: 1, title: "第二章 燈塔" }, { index: 2, title: "第三章 退潮" }];
const note = (characterId: string, id: string, chapterIndex: number, paragraphIndex: number, content: string, over: Partial<ReadingAnnotation> = {}): ReadingAnnotation =>
    ({ id, bookId: "b1", chapterIndex, paragraphIndex, characterId, characterName: "阿澈", content, createdAt: new Date(Date.now() - 1000).toISOString(), ...over });
const spot = (key: string, chapterIndex: number, ...paragraphs: number[]): ReadingSpot => ({ key, chapterIndex, ends: paragraphs.map(paragraphIndex => ({ chapterIndex, paragraphIndex })) });
/** 照順序在每個位置停幾秒，看完記一次 */
const read = (characterId: string, stops: [ReadingSpot, number][], annotations: ReadingAnnotation[], which = book) => {
    const session = new ReadingSession({ characterId, bookId: which.id });
    for (const [where, seconds] of stops) for (let i = 0; i < seconds; i++) session.tick(where);
    const update = session.update(which.title, chapters, annotations);
    if (update) recordReadingTogether(update);
    return update;
};
const privatePrompt = async (sid: string) => (await buildChatPromptMessages(loadChatSessions().find(item => item.id === sid)!, loadChatMessages(sid), { appTags: ["chat", "text"], noLiveLocation: true } as never)).llmMessages
    .map(item => typeof item.content === "string" ? item.content : JSON.stringify(item.content)).join("\n");
const notesOf = (id: string) => loadReadingTogether(id).flatMap(item => item.notes.map(entry => entry.id));

test("看書沒聊天，回私聊時帶到書名、章節和他寫在讀過段落的批註；沒讀到的不在", async () => {
    const { id, sid } = newChar();
    say(sid, "user", "晚點聊");
    at("2026-12-29T21:00:00");
    read(id, [[spot("a", 1, 0, 1), 10], [spot("b", 1, 2, 3), 20]], [
        note(id, "n1", 1, 1, "這盞燈像在等人"), note(id, "n2", 1, 4, "還沒翻到的那段"), note(id, "n3", 2, 0, "下一章的事"), note("別人", "n4", 1, 1, "別人寫的"),
    ]);
    at("2026-12-29T21:30:00");
    say(sid, "user", "我回來了");
    const prompt = await privatePrompt(sid);
    assert.match(prompt, /\[共讀紀錄[^\]]*\] [^\n]*和阿澈一起看書《潮聲》，看到「第二章 燈塔」\n阿澈寫在書上的批註：\n・（第二章 燈塔）這盞燈像在等人/);
    for (const hidden of ["還沒翻到的那段", "下一章的事", "別人寫的"]) assert.ok(!prompt.includes(hidden), hidden);
    assert.equal(prompt.split("禁止說看過還沒看到的章節").length, 2, "規則只放一次");
    if (process.env.SHOW) process.stdout.write(prompt.match(/\[共讀紀錄[\s\S]*?章節。）/)![0] + "\n");
});

test("打開就關掉不記；翻頁看滿 15 秒、或停一分鐘才記；沒停滿 2 秒的頁不算讀過", () => {
    const { id } = newChar();
    assert.equal(read(id, [[spot("a", 0, 0), 14]], []), null);
    assert.equal(read(id, [[spot("a", 0, 0), 59]], []), null, "停著沒動，不到一分鐘");
    assert.equal(read(id, [[spot("a", 0, 0), 1], [spot("b", 0, 1), 1], [spot("c", 0, 2), 30]], []), null, "快速翻過去的頁不算翻頁");
    assert.equal(loadReadingTogether(id).length, 0);
    assert.ok(read(id, [[spot("a", 0, 0), 60]], []));
    kvRemove(READING_TOGETHER_KEY);
    read(id, [[spot("a", 0, 0), 5], [spot("skip", 0, 1), 1], [spot("c", 0, 2), 10]], [note(id, "n1", 0, 0, "甲"), note(id, "n2", 0, 1, "乙"), note(id, "n3", 0, 2, "丙")]);
    assert.deepEqual(notesOf(id), ["n1", "n3"]);
});

test("看到哪一章：跳去別章瞄一下不算；中間跳過的章節，批註不帶", () => {
    const { id } = newChar();
    read(id, [[spot("a", 0, 0), 20], [spot("z", 2, 0), 5]], [note(id, "n1", 1, 0, "跳過的那章")]);
    assert.equal(loadReadingTogether(id)[0].chapter, "第一章 港口");
    assert.deepEqual(notesOf(id), []);
});

test("翻頁、上下捲、直排、PDF：整段結尾看得到才算讀到", () => {
    const item = (paragraphIndex: number) => ({ chapterIndex: 1, paragraphIndex });
    const pages = [[item(0), item(0), item(1), item(2)], [item(2), item(3)]];
    const keys = (value: ReadingSpot | null) => value!.ends.map(end => `${end.chapterIndex}:${end.paragraphIndex}`);
    assert.deepEqual(keys(pageSpot(1, 0, pages)), ["1:0", "1:1"], "接到下一頁的那段還沒讀完");
    assert.deepEqual(keys(pageSpot(1, 1, pages)), ["1:2", "1:3"]);
    assert.equal(pageSpot(1, 9, pages), null);
    // 上下捲：每段高 100，畫面看得到 150～450
    const down = Array.from({ length: 8 }, (_, i) => ({ chapterIndex: i < 6 ? 1 : 2, paragraphIndex: i < 6 ? i : i - 6, rect: () => ({ left: 0, bottom: (i + 1) * 100 }) }));
    assert.deepEqual(keys(scrollSpot(down, { left: 0, right: 300, top: 150, bottom: 450 }, false)), ["1:1", "1:2", "1:3"]);
    // 下一章的開頭剛露出來，還是算在上一章
    const edge = scrollSpot(down, { left: 0, right: 300, top: 250, bottom: 650 }, false)!;
    assert.equal(edge.chapterIndex, 1);
    // 直排從右往左：第一段在最右邊，畫面左緣 0、右緣 300
    const left = Array.from({ length: 5 }, (_, i) => ({ chapterIndex: 1, paragraphIndex: i, rect: () => ({ left: 200 - i * 120, bottom: 500 }) }));
    assert.deepEqual(keys(scrollSpot(left, { left: 0, right: 300, top: 0, bottom: 500 }, true)), ["1:0", "1:1"]);
    // 一段比整個畫面長：還沒看到結尾，不算
    assert.deepEqual(keys(scrollSpot([{ chapterIndex: 1, paragraphIndex: 0, rect: () => ({ left: 0, bottom: 900 }) }], { left: 0, right: 300, top: 0, bottom: 450 }, false)), []);
    const pdf = [{ index: 0, paragraphPages: [1, 1, 2] }, { index: 1, paragraphPages: [3] }];
    assert.deepEqual(keys(pdfSpot(0, 2, pdf)), ["0:2"]);
    const { id } = newChar();
    read(id, [[pdfSpot(0, 1, pdf), 6], [pdfSpot(0, 2, pdf), 12]], [note(id, "p1", 0, 0, "停不夠久"), note(id, "p2", 0, 2, "看過的頁"), note(id, "p3", 1, 0, "後面的頁")]);
    assert.deepEqual(notesOf(id), ["p2"]);
});

test("邊看邊更新只有一筆；換書、換陪讀角色各自一筆；跨午夜是新的一天", () => {
    const a = newChar(), stops: [ReadingSpot, number][] = [[spot("a", 0, 0), 10], [spot("b", 0, 1), 20]];
    const notes = [note(a.id, "n1", 0, 0, "甲")];
    at("2026-12-29T23:30:00"); read(a.id, stops, notes);
    at("2026-12-29T23:50:00"); read(a.id, [[spot("c", 1, 0), 20], [spot("d", 1, 1), 5]], notes);
    assert.equal(loadReadingTogether(a.id).length, 1);
    assert.equal(loadReadingTogether(a.id)[0].chapter, "第二章 燈塔");
    read(a.id, stops, [], { id: "b2", title: "山裡的信" });
    read("另一位", stops, notes);
    assert.deepEqual(loadReadingTogether(a.id).map(item => item.title).sort(), ["山裡的信", "潮聲"].sort());
    assert.deepEqual(notesOf("另一位"), [], "別人的批註不算他的");
    const session = new ReadingSession({ characterId: a.id, bookId: "b1" });
    assert.ok(session.matches(a.id, "b1"));
    at("2026-12-30T00:10:00");
    assert.ok(!session.matches(a.id, "b1"), "跨到隔天重新算");
    read(a.id, stops, notes);
    const days = loadReadingTogether(a.id).filter(item => item.bookId === "b1");
    assert.deepEqual(days.map(item => item.day), ["2026-12-29", "2026-12-30"]);
    assert.deepEqual(days[1].notes, [], "昨天記過的同一則不重複");
});

test("批註則數和字數有上限，留最近讀到的", () => {
    const { id } = newChar();
    const session = new ReadingSession({ characterId: id, bookId: "b1" });
    const notes = Array.from({ length: 12 }, (_, i) => note(id, `n${String(i).padStart(2, "0")}`, 0, i, `${i}`.padEnd(200, "字")));
    for (let p = 0; p < 12; p++) { for (let i = 0; i < 3; i++) session.tick(spot(`p${p}`, 0, p)); const update = session.update("潮聲", chapters, notes); if (update) recordReadingTogether(update); }
    const kept = loadReadingTogether(id)[0].notes;
    assert.ok(kept.length <= MAX_NOTES && kept.reduce((sum, item) => sum + item.text.length, 0) <= MAX_NOTES_CHARS);
    assert.equal(kept.at(-1)!.id, "n11");
    const raw = kvGet(READING_TOGETHER_KEY);
    for (let i = 0; i < 5; i++) recordReadingTogether(session.update("潮聲", chapters, notes)!);
    assert.equal(kvGet(READING_TOGETHER_KEY), raw, "沒有新的就不重寫，也不會換來換去");
});

test("整理：跟平常的聊天一起送、寫明是書；沒有多一次呼叫，也不會因為共讀提早整理", async () => {
    const { id, sid } = newChar();
    for (let i = 0; i < 3; i++) { at(`2026-12-29T18:0${i}:00`); say(sid, i % 2 ? "assistant" : "user", `閒聊第 ${i} 句`); }
    const pending = countPendingEvents(id);
    at("2026-12-29T19:00:00");
    read(id, [[spot("a", 1, 0), 10], [spot("b", 1, 1), 20]], [note(id, "n1", 1, 0, "這盞燈像在等人")]);
    assert.equal(countPendingEvents(id), pending, "自動整理的則數不變");
    setModel(() => "[]");
    assert.equal((await runSummarizationPipeline(id, "阿澈")).success, false, "聊天不足 4 則，共讀不湊數");
    assert.equal(calls.length, 0);
    at("2026-12-29T19:30:00"); say(sid, "user", "晚安");
    const last = loadChatMessages(sid).at(-1)!.createdAt;
    await runSummarizationPipeline(id, "阿澈");
    assert.equal(calls.length, 1);
    assert.match(calls[0], /- \[T4\] \[共讀紀錄[^\]]*\] [^\n]*和阿澈一起看書《潮聲》，看到「第二章 燈塔」\n阿澈寫在書上的批註：\n・（第二章 燈塔）這盞燈像在等人/);
    assert.ok(calls[0].includes(READING_SUMMARY_RULE));
    for (const text of ["閒聊第 0 句", "閒聊第 2 句", "晚安"]) assert.ok(calls[0].includes(text), "聊天都還在");
    assert.equal(getLastSummarizedTimestamp(id), last, "進度照聊天走");
    if (process.env.SHOW) process.stdout.write(calls[0].match(/- \[T4\][^・]*・[^\n]*/)![0] + "\n" + READING_SUMMARY_RULE + "\n");
    // 整理過了：私聊不再送，也不再整理一次
    assert.ok(!(await privatePrompt(sid)).includes("一起看書《潮聲》"));
});

test("沒有共讀紀錄時，私聊和整理送出的字跟原本一樣", async () => {
    const { id, sid } = newChar();
    for (let i = 0; i < 4; i++) say(sid, i % 2 ? "assistant" : "user", `閒聊第 ${i} 句`);
    assert.ok(!(await privatePrompt(sid)).includes("共讀紀錄"));
    setModel(() => "[]");
    await runSummarizationPipeline(id, "阿澈");
    assert.ok(!calls[0].includes("共讀紀錄"));
});

test("邊看邊聊：整理跑在中間，之前讀到的批註這次帶、之後的下次帶，不漏也不重複", async () => {
    const { id, sid } = newChar();
    const chat = (from: string) => { for (let i = 0; i < 4; i++) { at(`2026-12-29T${from}:0${i}`); say(sid, i % 2 ? "assistant" : "user", `${from} 第 ${i} 句`); } };
    at("2026-12-29T18:00:00"); read(id, [[spot("a", 0, 0), 10], [spot("b", 0, 1), 20]], [note(id, "n1", 0, 0, "先讀到的")]);
    chat("18:30");
    at("2026-12-29T19:00:00"); read(id, [[spot("c", 1, 0), 10], [spot("d", 1, 1), 20]], [note(id, "n2", 1, 0, "後讀到的")]);
    setModel(() => "[]");
    await runSummarizationPipeline(id, "阿澈");
    assert.ok(calls[0].includes("先讀到的") && !calls[0].includes("後讀到的"));
    assert.match(await privatePrompt(sid), /後讀到的/);
    chat("19:30");
    await runSummarizationPipeline(id, "阿澈");
    assert.ok(calls[1].includes("後讀到的") && !calls[1].includes("先讀到的"));
});

test("寫進長期記憶：看了哪本書有根據；他自己的批註不能當成她說的話", async () => {
    const { id, sid } = newChar();
    at("2026-12-29T18:00:00"); read(id, [[spot("a", 1, 0), 10], [spot("b", 1, 1), 20]], [note(id, "n1", 1, 0, "想要搬去海邊住")]);
    for (let i = 0; i < 4; i++) { at(`2026-12-29T18:3${i}:00`); say(sid, i % 2 ? "assistant" : "user", `閒聊第 ${i} 句`); }
    const { loadMemoryEntries } = await import("../../lib/memory-storage");
    setModel(prompt => {
        const user = prompt.match(/\] ([^\s\]]+)和阿澈一起看書/)![1];
        return JSON.stringify([
            { content: `${user}和我一起看書《潮聲》，看到第二章燈塔`, importance: 3, category: "daily", tags: ["潮聲"], about_user: true, proof: [["T1", "一起看書《潮聲》"]], without_user: "" },
            { content: `${user}想要搬去海邊住`, importance: 3, category: "daily", tags: ["海邊"], about_user: true, proof: [["T1", "想要搬去海邊住"]], without_user: "" },
        ]);
    });
    assert.equal((await runSummarizationPipeline(id, "阿澈")).success, true);
    const saved = (await loadMemoryEntries(id)).map(entry => entry.content).join("\n");
    assert.match(saved, /看書《潮聲》/);
    assert.ok(!saved.includes("搬去海邊"), saved);
});

test("群聊看不到；其他 App 不帶；關掉聊天來源就不帶", async () => {
    const a = newChar(), base = { unreadCount: 0, updatedAt: "", isPinned: false };
    saveChatSessions([{ ...base, id: "g1", contactId: "g1", isGroup: true, groupName: "三人", participantIds: [a.id] } as never, { ...base, id: a.sid, contactId: a.id, isGroup: false } as never]);
    read(a.id, [[spot("a", 1, 0), 10], [spot("b", 1, 1), 20]], [note(a.id, "n1", 1, 0, "這盞燈像在等人")]);
    const group = JSON.stringify(prepareGroupShortTermContext([a.id], [], { currentGroupSessionId: "g1", excludeGroupSessionId: "g1" }));
    assert.ok(!group.includes("潮聲") && !group.includes("這盞燈"));
    assert.ok(!JSON.stringify(prepareShortTermContext(a.id, "diary", { history: [] })).includes("潮聲"));
    const own = () => JSON.stringify(prepareShortTermContext(a.id, "chat", { history: [], includeReading: true }));
    assert.ok(own().includes("潮聲"));
    const config = loadMemoryConfig();
    saveMemoryConfig({ ...config, shortTermAllowedSources: { ...config.shortTermAllowedSources, chat: false } });
    assert.ok(!own().includes("潮聲"));
    saveMemoryConfig(config);
});

test("短期額度很小時聊天照樣留同樣幾則，不被共讀擠掉", () => {
    const { id, sid } = newChar({}, { shortTermTokenBudget: 200 });
    for (let i = 0; i < 20; i++) say(sid, i % 2 ? "assistant" : "user", `第 ${i} 句，說了一些話`);
    const kept = (includeReading: boolean) => prepareShortTermContext(id, "chat", { history: loadChatMessages(sid), includeReading });
    const before = kept(true).truncatedHistory.length;
    read(id, [[spot("a", 1, 0), 10], [spot("b", 1, 1), 20]], [note(id, "n1", 1, 0, "這盞燈像在等人")]);
    const after = kept(true);
    assert.equal(after.truncatedHistory.length, before);
    assert.deepEqual([after.recallEvents, after.wbActivationContext], [kept(false).recallEvents, kept(false).wbActivationContext], "記憶召回和世界書觸發不變");
});

test("備份帶得到、還原得回來；沒有這一項的舊備份照樣讀得進來", async () => {
    const { id } = newChar();
    read(id, [[spot("a", 1, 0), 10], [spot("b", 1, 1), 20]], [note(id, "n1", 1, 0, "這盞燈像在等人")]);
    const source = DATA_MODULES.flatMap(item => item.sources).find(item => item.type === "kv" && item.keys?.includes(READING_TOGETHER_KEY))!;
    assert.ok(source, "登記進備份清單");
    const saved = kvGet(READING_TOGETHER_KEY)!;
    const backup = { type: "kv", records: [{ key: READING_TOGETHER_KEY, value: saved }] } as Parameters<typeof importSource>[0];
    kvRemove(READING_TOGETHER_KEY);
    assert.deepEqual((await importSource(backup, false)).errors, []);
    assert.deepEqual(notesOf(id), ["n1"]);
    assert.deepEqual((await importSource({ type: "kv", records: [] } as never, true)).errors, []);
    assert.deepEqual(notesOf(id), ["n1"], "舊備份沒有這項，現有的不動");
    kvSet(READING_TOGETHER_KEY, "{壞掉");
    read(id, [[spot("a", 1, 0), 10], [spot("b", 1, 1), 20]], []);
    assert.equal(kvGet(READING_TOGETHER_KEY), "{壞掉", "讀不出來的不蓋掉");
    assert.deepEqual(loadReadingTogether(id), []);
});

test("刪批註、改批註、刪書、刪角色：還沒整理的紀錄跟著更新", async () => {
    const probe = new Dexie("probe");
    probe.version(1).stores({ t: "id" });
    let proto = Object.getPrototypeOf(probe.table("t"));
    while (!Object.prototype.hasOwnProperty.call(proto, "where")) proto = Object.getPrototypeOf(proto);
    const { id } = newChar();
    const rows = new Map([note(id, "n1", 0, 0, "甲"), note(id, "n2", 0, 1, "乙")].map(item => [item.id, item]));
    const gone = { delete: async () => 0, toArray: async () => [] };
    Object.assign(Dexie.prototype, { transaction: async (...args: unknown[]) => (args.at(-1) as () => unknown)() });
    Object.assign(proto, { get: async (key: string) => rows.get(key) ?? (key === "b1" ? { id: "b1" } : undefined), toArray: async () => [], delete: async () => {}, where: () => ({ equals: () => gone, between: () => gone }), orderBy: () => ({ reverse: () => gone }) });
    read(id, [[spot("a", 0, 0), 10], [spot("b", 0, 1), 20]], [...rows.values()]);
    read(id, [[spot("a", 0, 0), 10], [spot("b", 0, 1), 20]], [], { id: "b2", title: "山裡的信" });
    await deleteAnnotation("n1");
    assert.deepEqual(notesOf(id), ["n2"]);
    await saveAnnotation({ ...rows.get("n2")!, content: "乙改過" });
    assert.equal(loadReadingTogether(id).flatMap(item => item.notes)[0].text, "乙改過");
    idbFaults.open = () => true;
    await deleteBook("b1");
    idbFaults.open = undefined;
    assert.deepEqual(loadReadingTogether(id).map(item => item.title), ["山裡的信"]);
    read("留著的人", [[spot("a", 0, 0), 10], [spot("b", 0, 1), 20]], []);
    await removeCharacterChatReferences(id);
    assert.deepEqual(loadReadingTogether(id), []);
    assert.equal(loadReadingTogether("留著的人").length, 1);
});

test("看書畫面：有陪讀角色才計時；回到書架、螢幕關掉不算；換人重新算", () => {
    const { id } = newChar();
    let tick = () => {}, hidden = false, away = false;
    pickReadingCompanion(id, "b1");
    const lib = { isReadingCompanionPicked, pageSpot, pdfSpot, ReadingSession, recordReadingTogether, scrollSpot };
    const view = mountFile("components/reading/use-reading-together.ts", "useReadingTogether",
        { "@/lib/reading-together": lib, "@/lib/chat-storage": { isReadingDiscussMessage, loadChatMessages, loadChatSessions }, "@/lib/reading-storage": { hasAnnotationBy: async () => false, loadBooks: () => [] }, "@/lib/gone": { isCharacterGone: (who: string) => !loadCharacters().some(item => item.id === who) } },
        { window: { setInterval: (fn: () => void) => { tick = fn; return 1; }, clearInterval: () => { tick = () => {}; } }, document: { get hidden() { return hidden; } } });
    const body = { current: { clientHeight: 500, closest: () => away ? {} : null } };
    const pages = [[{ chapterIndex: 1, paragraphIndex: 0 }], [{ chapterIndex: 1, paragraphIndex: 1 }], [{ chapterIndex: 1, paragraphIndex: 2 }]];
    const place = { book, chapters, chapterIndex: 1, annotations: [note(id, "n1", 1, 0, "甲"), note(id, "n3", 1, 2, "丙")], body, mode: "page", pdfPage: 1, page: 0, pages };
    const wait = (seconds: number) => { for (let i = 0; i < seconds; i++) tick(); };
    view.render({ ...place, companionId: null }); wait(100);
    assert.equal(kvGet(READING_TOGETHER_KEY) ?? null, null, "沒選陪讀角色不記");
    view.render({ ...place, companionId: id }); hidden = true; wait(100); hidden = false; away = true; wait(100); away = false;
    assert.equal(loadReadingTogether(id).length, 0);
    wait(10); view.render({ ...place, companionId: id, page: 1 }); wait(20);
    assert.deepEqual(notesOf(id), ["n1"], "還沒翻到的那頁不帶");
    view.render({ ...place, companionId: "不在的人" }); wait(100);
    assert.equal(loadReadingTogether("不在的人").length, 0);
    view.leave();
});

test("自動帶上的角色不記；親手選過、在陪讀聊過這本、或他寫過批註，才開始記", async () => {
    const run = async (setup: (id: string, sid: string) => void | Partial<{ annotations: ReadingAnnotation[]; stored: boolean }>) => {
        kvRemove(READING_TOGETHER_KEY); kvRemove(READING_PICKED_KEY);
        const { id, sid } = newChar(), over = setup(id, sid) || {};
        let tick = () => {};
        const view = mountFile("components/reading/use-reading-together.ts", "useReadingTogether",
            { "@/lib/reading-together": { isReadingCompanionPicked, pageSpot, pdfSpot, ReadingSession, recordReadingTogether, scrollSpot }, "@/lib/gone": { isCharacterGone: () => false },
                "@/lib/chat-storage": { isReadingDiscussMessage, loadChatMessages, loadChatSessions }, "@/lib/reading-storage": { hasAnnotationBy: async () => over.stored ?? false, loadBooks: () => [] } },
            { window: { setInterval: (fn: () => void) => { tick = fn; return 1; }, clearInterval: () => {} }, document: { hidden: false } });
        view.render({ book, chapters, chapterIndex: 1, companionId: id, annotations: over.annotations?.map(item => ({ ...item, characterId: item.characterId || id })) ?? [], body: { current: { clientHeight: 500, closest: () => null } }, mode: "page", pdfPage: 1, page: 0, pages: [[{ chapterIndex: 1, paragraphIndex: 0 }]] });
        const wait = (seconds: number) => { for (let i = 0; i < seconds; i++) tick(); };
        wait(100); await new Promise(resolve => setImmediate(resolve)); const early = loadReadingTogether(id).length;
        return { id, sid, wait, early, count: () => { wait(100); return loadReadingTogether(id).length; } };
    };
    const talk = (sid: string, title: string) => pushChatMessage({ sessionId: sid, role: "user", content: "這段好美", origin: "reading_discuss", mediaData: { readingBookTitle: title }, createdAt: new Date().toISOString() } as never);
    const auto = await run(() => {});
    assert.equal(auto.count(), 0, "只是自動帶上");
    pickReadingCompanion(auto.id, "b1");
    auto.wait(59); assert.equal(loadReadingTogether(auto.id).length, 0, "選了才開始算時間");
    auto.wait(2); assert.equal(loadReadingTogether(auto.id).length, 1);
    assert.equal((await run((_, sid) => { talk(sid, "潮聲"); })).early, 1, "聊過這本");
    const other = await run((id, sid) => { talk(sid, "山裡的信"); pickReadingCompanion(id, "b2"); say(sid, "user", "《潮聲》好看嗎"); });
    assert.equal(other.count(), 0, "別本書聊過、選過，或一般私聊提到，都不算");
    talk(other.sid, "潮聲");
    assert.equal(other.count(), 1, "看到一半開始聊");
    assert.equal((await run(() => ({ annotations: [note("", "n1", 1, 0, "甲")] }))).early, 1, "他寫過批註");
    assert.equal((await run(() => ({ annotations: [note("別人", "n1", 1, 0, "甲")] }))).count(), 0, "別人寫的不算");
    const old = await run(() => ({ stored: true }));
    assert.equal(old.count(), 1, "批註在別章也算");
    kvRemove(READING_PICKED_KEY);
    pickReadingCompanion("甲", "b1"); pickReadingCompanion("甲", "b2"); pickReadingCompanion("乙", "b2");
    forgetReadingBook("b1"); assert.ok(!isReadingCompanionPicked("甲", "b1") && isReadingCompanionPicked("甲", "b2"));
    forgetReadingCharacter("甲"); assert.ok(!isReadingCompanionPicked("甲", "b2") && isReadingCompanionPicked("乙", "b2"));
    assert.ok(DATA_MODULES.flatMap(item => item.sources).some(item => item.type === "kv" && item.keys?.includes(READING_PICKED_KEY)));
});

test("畫面上親手點角色會記下是她選的", async () => {
    const { readFileSync } = await import("node:fs");
    assert.match(readFileSync("components/reading/reading-viewer.tsx", "utf8"), /setCompanionId\(c\.characterId\); pickReadingCompanion\(c\.characterId, book\.id\)/);
});

test("送出的規則只用「禁止」，不放範例句", () => {
    for (const rule of [readingTogetherRule({ user: "小滿", character: "阿澈" }), READING_SUMMARY_RULE]) {
        assert.match(rule, /禁止把書裡的情節、人物做的事當成/);
        assert.doesNotMatch(rule, /例如|比如|像是|不要|不可以|不能/);
    }
});

test("QZ07 整理只到那時候：之後才看到的章名不說；那時已經看到的照說；舊紀錄照讀", () => {
    const { id } = newChar(), until = (text: string) => new Date(Date.parse("2026-12-29T" + text + "+08:00")).toISOString();
    const text = (time?: string) => readingTogetherText(loadReadingTogether(id, undefined, time && until(time))[0], { user: "小滿", character: "阿澈" });
    at("2026-12-29T18:00:00"); read(id, [[spot("a", 0, 0), 60]], []);
    at("2026-12-29T19:00:00"); read(id, [[spot("a", 0, 0), 60]], [note(id, "n1", 0, 0, "序的感想")]);
    assert.match(text("18:30:00"), /看到「第一章 港口」/, "還在同一章，停在中間也說得出來");
    at("2026-12-29T19:10:00"); read(id, [[spot("c", 2, 0), 60]], []);
    at("2026-12-29T20:00:00");
    assert.doesNotMatch(text("19:05:00"), /第三章/); assert.match(text("19:05:00"), /看到「第一章 港口」\n/);
    assert.doesNotMatch(text("18:30:00"), /看到|第三章/); assert.match(text(), /看到「第三章 退潮」/);
    // 以前存的沒有記到這一章的時間：不確定就不說
    const list = JSON.parse(kvGet(READING_TOGETHER_KEY)!); for (const item of list) delete item.chapterAt; kvSet(READING_TOGETHER_KEY, JSON.stringify(list));
    assert.match(text(), /看到「第三章 退潮」/); assert.doesNotMatch(text("18:30:00"), /第三章/);
});

test("QZ13、QZ14 收回的問句、同名的另一本書，都不算她選過他陪這本", () => {
    const run = (which: { id: string; title: string; createdAt?: string }, others: unknown[], media: object, over: object = {}) => {
        kvRemove(READING_TOGETHER_KEY); kvRemove(READING_PICKED_KEY);
        const { id, sid } = newChar(); let tick = () => {};
        const line = pushChatMessage({ sessionId: sid, role: "user", content: "這段好美", origin: "reading_discuss", mediaData: { readingBookTitle: "潮聲", ...media } } as never);
        const view = mountFile("components/reading/use-reading-together.ts", "useReadingTogether",
            { "@/lib/reading-together": { isReadingCompanionPicked, pageSpot, pdfSpot, ReadingSession, recordReadingTogether, scrollSpot }, "@/lib/gone": { isCharacterGone: () => false },
                "@/lib/chat-storage": { isReadingDiscussMessage, loadChatSessions, loadChatMessages: () => [{ ...line, ...over }] }, "@/lib/reading-storage": { hasAnnotationBy: async () => false, loadBooks: () => [which, ...others] } },
            { window: { setInterval: (fn: () => void) => { tick = fn; return 1; }, clearInterval: () => {} }, document: { hidden: false } });
        view.render({ book: which, chapters, chapterIndex: 1, companionId: id, annotations: [], marks: [], body: { current: { clientHeight: 500, closest: () => null } }, mode: "page", pdfPage: 1, page: 0, pages: [[{ chapterIndex: 1, paragraphIndex: 0 }]] });
        for (let i = 0; i < 100; i++) tick();
        return loadReadingTogether(id).length;
    };
    const old = { ...book, createdAt: "2026-01-01T00:00:00.000Z" }, twin = { ...old, id: "b9" };
    assert.equal(run(old, [], {}), 1, "以前只記書名的，書架上只有這本：照舊算");
    assert.equal(run(old, [], {}, { isRetracted: true, retractedUnseen: true }), 0, "收回了");
    assert.equal(run(old, [twin], {}), 0, "舊訊息、兩本同名：分不出來就不算");
    assert.equal(run({ ...old, createdAt: "2027-01-01T00:00:00.000Z" }, [], {}), 0, "聊的時候這本還沒匯入");
    assert.equal(run(old, [twin], { readingBookId: "b1" }), 1, "新訊息記得是哪一本");
    assert.equal(run(old, [twin], { readingBookId: "b9" }), 0, "是另一本");
});

test("QZ09 每一章都沒停滿 15 秒：記停最久的那章，不記最後閃過的結局", () => {
    const { id } = newChar();
    read(id, [[spot("a", 0, 0), 10], [spot("b", 0, 1), 4], [spot("end", 2, 0), 1]], []);
    assert.equal(loadReadingTogether(id)[0].chapter, "第一章 港口");
});
