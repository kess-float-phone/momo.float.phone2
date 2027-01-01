// 提示詞檢視：開著向量和重排序，每個 App 按預覽都是 0 次連線、什麼都不存；真的送出照舊會用到它們
import { newChar, put } from "./helpers/memory-kit";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { kvEntries } from "../../lib/kv-db";
import * as settings from "../../lib/settings-storage";
import * as chat from "../../lib/chat-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadCharacterWorldGroups } from "../../lib/character-world-storage";
import { getEnabledTools } from "../../lib/tool-storage";
import { loadLinks } from "../../lib/memory-links";
import { loadMemoryConfig, loadMemoryEntries, saveMemoryConfig } from "../../lib/memory-storage";
import { addMomentPost, loadMomentPosts } from "../../lib/moments-storage";
import { loadVnSessions } from "../../lib/vn-storage";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { recallPreviewNote } from "../../lib/prompt-preview-recall";
import * as one from "../../lib/chat-engine";
import * as many from "../../lib/group-chat-engine";
import * as moments from "../../lib/moments-engine";
import * as calendar from "../../lib/calendar-engine";
import * as story from "../../lib/story-engine";
import * as vn from "../../lib/vn-engine";
import * as phone from "../../lib/checkphone-engine";
import * as reading from "../../lib/reading-engine";
import * as home from "../../lib/dwelling-engine";
import * as diary from "../../lib/diary-entry-engine";
import * as wall from "../../lib/notewall-engine";
import * as red from "../../lib/xiaohongshu-engine";
import * as write from "../../lib/cocreate-engine";
import { loadCoCreateSession } from "../../lib/cocreate-storage";
import * as shop from "../../lib/shopping-engine";
import * as talk from "../../lib/interview-magazine-engine";
import * as map from "../../lib/map-rpg-engine";

type Any = any;
const NOW = Date.parse("2026-12-30T12:34:00+08:00"), SECRET = "圍巾忘在燈塔";
const urls: string[] = [];
let sent = "";
(globalThis as Any).fetch = async (url: string, init?: { body?: string }) => {
    urls.push(String(url)); const body = JSON.parse(init?.body ?? "{}");
    if (/embeddings/.test(url)) return new Response(JSON.stringify({ data: [body.input].flat().map((_: unknown, index: number) => ({ index, embedding: [1, 0, 0] })) }));
    if (/rerank/.test(url)) return new Response(JSON.stringify({ results: (body.documents ?? []).map((_: unknown, index: number) => ({ index, relevance_score: 1 - index / 10 })) }));
    if (body.messages) sent ||= init!.body!;
    return new Response(JSON.stringify({ choices: [{ message: { content: "好" }, finish_reason: "stop" }] }));
};
const stored = (): Record<string, string | null> => Object.fromEntries([...kvEntries().map(({ key, value }) => [key, value]), ...Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map(key => [`本機 ${key}`, localStorage.getItem(key)])]);
const changed = (before: Record<string, string | null>) => { const now = stored(); return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter(key => before[key] !== now[key]); };
const rest = (ms = 60) => new Promise(done => setTimeout(done, ms));

async function setup() {
    mock.timers.reset(); mock.timers.enable({ apis: ["Date"], now: NOW }); Math.random = () => 0.4;
    const { id, sid } = newChar({ name: "周遠", persona: "{{char}}是燈塔管理員。" });
    const him = loadCharacters().find(item => item.id === id)!, other = `${id}b`;
    saveCharacters([him, { ...him, id: other, name: "林澄" }]);
    settings.saveUserIdentities([{ id: "me", name: "小晴" } as Any]);
    settings.saveApiConfigs([...settings.loadApiConfigs(), { id: "v", name: "向量", provider: "Custom", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "text-embedding-3-small" }] as Any);
    settings.saveBindingConfig({ ...settings.loadBindingConfig(), embeddingApiConfigId: "v", rerankApiConfigId: "v", globalDefaults: { apiConfigId: "api1", userIdentityId: "me" } });
    saveMemoryConfig({ ...loadMemoryConfig(), vectorRecallEnabled: true });
    chat.saveChatSessions([{ id: sid, contactId: id, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" }, { id: `g${id}`, contactId: `group:${id}`, isGroup: true, groupName: "河堤小隊", participantIds: [id, other], unreadCount: 0, isPinned: false, updatedAt: "" }] as Any);
    // 「不要再提」「取消了」這兩句真的送出時會改清單和行程，預覽不行
    for (const s of [sid, `g${id}`]) for (const [i, [role, content]] of ([["user", "今天去看了燈塔"], ["assistant", "一直講考試，你考試準備好了嗎"], ["user", "不要再提考試了"], ["user", `燈塔的圍巾呢 ${id}`]] as const).entries()) chat.pushChatMessage({ sessionId: s, role, content, ...(s !== sid && role === "assistant" ? { senderCharacterId: id, senderName: "周遠" } : {}), createdAt: new Date(NOW - (9 - i) * 60_000).toISOString() } as Any);
    for (const who of [id, other]) for (const [i, text] of [SECRET, "兩人約好冬天去河堤", "小晴怕黑，晚上要留燈"].entries()) await put(who, `m${who}${i}`, `小晴把${text}`, { importance: 0.6, createdAt: new Date(NOW - (i + 2) * 86_400_000).toISOString(), keywords: ["燈塔", "圍巾"] } as Any);
    addMomentPost({ authorType: "user", authorId: "me", content: `燈塔今天沒亮 ${id}`, images: [], visibility: [id, other], comments: [] } as Any);
    // 新角色的預設世界、工具清單第一次讀到時會補一份，跟預覽無關，先讓它們補完
    loadCharacterWorldGroups(); getEnabledTools("chat");
    return { id, sid, other, group: chat.loadChatSessions().find(item => item.isGroup)!, solo: chat.loadChatSessions().find(item => item.id === sid)! };
}
type World = Awaited<ReturnType<typeof setup>>;
const book = { id: "b", title: "河堤夜話", format: "txt", totalChapters: 1, createdAt: "" } as Any, chapter = { id: "b0", bookId: "b", index: 0, title: "第一章", paragraphs: ["燈塔亮了，圍巾還在。"] } as Any;
const place = { bookTitle: "", chapterTitle: "第一章", chapterContent: "燈塔亮了，圍巾還在。", annotations: [], paragraphIndexes: [0], marks: [], focusChapterIndex: 0 } as Any;
const note = { id: "n", title: "燈塔", body: "圍巾掉了", summary: "", authorType: "user", authorId: "me", authorName: "小晴", comments: [], tags: [], recentLikeNames: [], recentSaveNames: [], createdAt: new Date(NOW).toISOString() } as Any;
const lines = (id: string, chapterIndex?: number) => [{ id: "h1", sessionId: "none", role: "user", rawContent: "燈塔的圍巾", characterId: id, ...(chapterIndex === undefined ? {} : { chapterIndex }), createdAt: new Date(NOW - 1000).toISOString() }] as Any;
const step = [{ id: "s1", type: "player", text: "去燈塔找圍巾" }] as Any;
const post = () => loadMomentPosts()[0].id;

/** 每一種：預覽、真的送出（沒有的寫 null：本來就不會想起記憶，或真的那次從畫面才觸發得到） */
const APPS: [string, (w: World) => Promise<unknown>, ((w: World) => Promise<unknown>) | null][] = [
    ["私聊", w => one.previewPromptRequestSnapshot(w.solo, chat.loadChatMessages(w.sid), { appTags: ["chat", "text"], paceMarks: true }), w => one.generateChatCompletion(w.solo, chat.loadChatMessages(w.sid), { appTags: ["chat", "text"], paceMarks: true })],
    ["私聊追發", w => one.previewPromptRequestSnapshot(w.solo, chat.loadChatMessages(w.sid), { followUpAuto: true, appTags: ["chat", "text", "followup"], paceMarks: true }), null],
    ["私聊線下", w => one.previewPromptRequestSnapshot(w.solo, chat.loadChatMessages(w.sid), { appTags: ["chat", "offline"] }), null],
    ["群聊", w => many.previewGroupPromptRequestSnapshot(w.group, chat.loadChatMessages(w.group.id), { paceMarks: true }), w => many.generateGroupChatCompletion(w.group, chat.loadChatMessages(w.group.id), undefined, { paceMarks: true })],
    ["群聊線下", w => many.previewGroupPromptRequestSnapshot(w.group, chat.loadChatMessages(w.group.id), { appTags: ["group_chat", "offline"], disableTools: true }), null],
    ["朋友圈發文", w => moments.previewMomentsPostPrompt(w.id), async w => { moments.triggerImmediatePost(w.id); await rest(400); }],
    ["朋友圈留言", w => moments.previewMomentsCommentPrompt(w.id, post()), null],
    ["朋友圈配角", w => moments.previewMomentsNPCPrompt(w.id, post()), null],
    ["朋友圈回覆", w => moments.previewMomentsReplyPrompt(w.id, post()), null],
    ["日曆", w => calendar.previewCalendarPromptPayload("character", w.id, getWeekStartIso(new Date())), w => calendar.generateWeeklyCalendarSchedule("character", w.id, getWeekStartIso(new Date()))],
    ["劇情", w => story.previewStoryPromptPayload(w.id, lines(w.id)), w => story.generateStoryCompletion(w.id, lines(w.id), { participantIds: [w.id, w.other] })],
    ["漫卷", w => vn.previewVnPromptPayload(w.id, []), w => vn.generateVnCompletion(w.id, [])],
    ["查手機桌面", w => phone.previewCheckPhonePromptPayload(w.id, "manifest"), w => phone.generateCheckPhoneManifest(w.id)],
    ["查手機備忘錄", w => phone.previewCheckPhonePromptPayload(w.id, "notes"), w => phone.generateCheckPhoneAppBatch(w.id, ["notes"])],
    ["閱讀批註", w => reading.previewReadingAnnotationPrompt(book, chapter, [], w.id), w => reading.generateAnnotationBatch(book, "第一章", [{ chapterIndex: 0, paragraphIndex: 0, text: chapter.paragraphs[0] }], [], w.id)],
    ["閱讀一起聊", w => reading.previewReadingDiscussPrompt(w.solo, book, place, w.id), w => reading.generateReadingChat(w.solo, book, place, w.id)],
    ["棲所", w => home.previewDwellingPromptPayload(w.id, "full"), w => home.generateDwellingLayout(w.id)],
    ["棲所翻物品", w => home.previewDwellingPromptPayload(w.id, "explore"), null],
    ["日記", w => diary.previewDiaryEntryPromptPayload(w.id, []), w => diary.generateDiaryEntryForCharacter(w.id, [])],
    ["便籤", w => wall.previewNoteWallPromptPayload(w.id, "note", []), w => wall.generateNoteWallCharacterNote(w.id, [])],
    ["便籤回覆", w => wall.previewNoteWallPromptPayload(w.id, "reply", [], []), null],
    ["小紅書", w => red.previewXiaohongshuPromptPayload(w.id, "activity", [note]), w => red.generateXiaohongshuCharacterActivity(w.id, [note])],
    ["小紅書看筆記", w => red.previewXiaohongshuPromptPayload(w.id, "reaction", [note]), null],
    ["共創", w => write.previewCoCreatePromptPayload(loadCoCreateSession(w.id, true), "write"), w => write.generateCoCreateReply(loadCoCreateSession(w.id), "write")],
    ["購物", () => shop.previewShoppingPromptPayload("catalog"), null],
    ["在場", w => talk.previewInterviewMagazinePromptPayload({ theme: "燈塔", characterIds: [w.id], mode: "answer", question: "圍巾呢" }), w => talk.generateCharacterInterviewAnswer({ theme: "燈塔", question: "圍巾呢", characterIds: [w.id], characterId: w.id, transcript: [], round: 1 } as Any)],
    ["冒險", w => map.previewAdventureCompanionPromptPayload(w.id, step), w => map.companionDeclare(w.id, settings.loadApiConfigs()[0], step)],
];

test("開著向量和重排序：每一種預覽都是 0 次連線、不寫儲存、不算想起過、不幫他開新的一篇", async () => {
    for (const [name, look] of APPS) {
        const world = await setup(); await rest(); urls.length = 0;
        const before = stored(), links = JSON.stringify(loadLinks(world.id)), memories = JSON.stringify(await loadMemoryEntries(world.id)), books = loadVnSessions().length;
        const seen = await look(world); await rest(30);
        assert.ok(JSON.stringify(seen).length > 200, `${name}：要有內容`);
        assert.deepEqual(urls, [], `${name}：連線了`); assert.deepEqual(changed(before), [], `${name}：存了東西`);
        assert.equal(JSON.stringify(loadLinks(world.id)), links, name); assert.equal(JSON.stringify(await loadMemoryEntries(world.id)), memories, name); assert.equal(loadVnSessions().length, books, name);
    }
    await rest(1700); assert.deepEqual(urls, [], "晚一點才跑的也不行");
});

test("真的送出照舊：向量、重排序都有用到，想起的那幾條也有帶", async () => {
    for (const [name, , send] of APPS) {
        if (!send) continue;
        const world = await setup(); await rest(); urls.length = 0; sent = "";
        await send(world).catch(() => undefined);
        assert.ok(urls.some(url => /embeddings/.test(url)), `${name}：沒用到向量`); assert.ok(urls.some(url => /rerank/.test(url)), `${name}：沒用到重排序`);
        assert.ok(sent.includes(SECRET), `${name}：想起的沒帶`);
    }
});

test("沒開向量和重排序：預覽跟真的送出一樣想得起來；那句說明只在有開時出現", async () => {
    const world = await setup();
    assert.equal(recallPreviewNote(), "想起的記憶這裡先不放，會跟實際送出的略有不同");
    settings.saveBindingConfig({ ...settings.loadBindingConfig(), rerankApiConfigId: undefined });
    assert.equal(recallPreviewNote(), "想起的記憶可能跟實際送出的略有不同");
    saveMemoryConfig({ ...loadMemoryConfig(), vectorRecallEnabled: false }); assert.equal(recallPreviewNote(), "");
    for (const [name, look, send] of APPS) if (send) assert.ok(JSON.stringify(await look(world)).includes(SECRET), name);
});
