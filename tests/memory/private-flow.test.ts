// 兩個人私下的事走完整條路都不外流：寫進去、整理、收回、退回上一版、盒過期、換地方讀、復原。過敏、身體狀況和普通的事照樣在。句子都是編的。
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadChatMessages, loadChatSessions, pushChatMessage, retractChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { restoreCoreVersion } from "../../lib/core-memory-restore";
import { versionedAutoCores } from "../../lib/core-memory-versions";
import { readCustomAppCoreMemory, readCustomAppLongTermMemory, searchCustomAppMemory } from "../../lib/custom-app-host-api";
import { buildGameRolePackage } from "../../lib/game-engine";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { previewInterviewMagazinePromptPayload } from "../../lib/interview-magazine-engine";
import { integrateBox, pickBoxRide } from "../../lib/memory-box-runner";
import { loadCognitionState, loadProfile, saveCognitionBlock, saveProfile } from "../../lib/memory-cognition";
import { pickMoodMemories } from "../../lib/memory-mood-context";
import { forSharedScene, withoutIntimate } from "../../lib/memory-private-scale";
import { loadReviseRecords } from "../../lib/memory-revise";
import { undoRevision } from "../../lib/memory-revise-runner";
import { assessMood, setMoodTrackEnabled } from "../../lib/mood-tracker";
import { previewAdventureCompanionPromptPayload } from "../../lib/map-rpg-engine";
import { previewMomentsPostPrompt } from "../../lib/moments-engine";
import { previewNoteWallPromptPayload } from "../../lib/notewall-engine";
import { previewThreadsReplyPrompt } from "../../lib/threads-reply-engine";
import { previewXiaohongshuPromptPayload } from "../../lib/xiaohongshu-engine";
import { groupPlans } from "../../lib/group-topic-share-runner";
import { planImportRemoval } from "../../lib/memory-import";
import { mergeDuplicates } from "../../lib/memory-duplicates-runner";
import { planTextMergeUndo, loadTextMergeRecords } from "../../lib/memory-text-dedupe";
import { previewPromptRequestSnapshot } from "../../lib/chat-engine";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { loadMemoryConfig, saveMemoryConfig, deleteMemoryEntry, loadMemoryEntries, loadMemoryEntriesByType, patchMemoryEntry, saveMemoryBatch, setLastCoreSummarizedTimestamp } from "../../lib/memory-storage";
import { userEditMeta } from "../../lib/memory-patch";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { discussNote, generateAnnotationBatch, generateReadingChat, parseReadingDiscussResponse, previewReadingAnnotationPrompt, previewReadingDiscussPrompt } from "../../lib/reading-engine";
import { loadReadingTogether, ReadingSession, recordReadingTogether, refreshReadingNote } from "../../lib/reading-together";
import type { MemoryEntry } from "../../lib/memory-types";

type Any = any;
/** 真的送出去的整包（calls 只有第一則） */
const bodies: string[] = [], innerFetch = globalThis.fetch;
globalThis.fetch = (async (url: string, init: { body: string }) => { bodies.push(init.body); return innerFetch(url, init); }) as unknown as typeof fetch;
const HOUR = 3_600_000, ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString(), tick = () => new Promise(done => setTimeout(done, 5));

/** 一個角色、一個有別人在的群；每個看得到的地方各拿一份真的會送出去的字 */
function place() {
    const { id, sid } = newChar({ name: "周遠" }), gid = `g${id}`, other = `${id}b`;
    saveCharacters([...loadCharacters(), { ...createCharacter({ name: "林澄", persona: "畫家", avatar: null, tags: [] } as never), id: other } as never]);
    saveChatSessions([...loadChatSessions(), { id: gid, contactId: `group:${gid}`, isGroup: true, groupName: "河堤", participantIds: [id, other], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
    const everywhere = async (about: string): Promise<Record<string, string>> => {
        pushChatMessage({ sessionId: gid, role: "user", content: about } as never);
        const group = loadChatSessions().find(item => item.id === gid)!, ask = { characterId: id }, chapter = { index: 0, title: about, paragraphs: [about] } as Any;
        return {
            群聊: JSON.stringify(await previewGroupPromptRequestSnapshot(group, loadChatMessages(gid), { appTags: ["group_chat", "text"], disableTools: true })),
            訪談: JSON.stringify(await previewInterviewMagazinePromptPayload({ theme: about, characterIds: [id], question: about, mode: "answer" })),
            遊戲: JSON.stringify(await buildGameRolePackage({ characterId: id, mode: "full", recent: false, activationContext: about })),
            陪讀: JSON.stringify((await previewReadingAnnotationPrompt({ id: "b", title: about, author: "" } as Any, chapter, [], id)).messages),
            App核心: JSON.stringify(await readCustomAppCoreMemory(ask)), App長期: JSON.stringify(await readCustomAppLongTermMemory(ask)),
            App查詢: JSON.stringify(await readCustomAppLongTermMemory({ ...ask, query: about })), App搜尋: JSON.stringify(await searchCustomAppMemory({ ...ask, query: about.split(" ")[0] })),
            朋友圈: JSON.stringify(await previewMomentsPostPrompt(id)), 便籤牆: JSON.stringify(await previewNoteWallPromptPayload(id, "note", [])), 小紅書: JSON.stringify(await previewXiaohongshuPromptPayload(id, "activity", [])),
            脆: JSON.stringify(await previewThreadsReplyPrompt({ id: "t", text: about } as Any, id, [])), 有同伴的冒險: JSON.stringify(await previewAdventureCompanionPromptPayload(id, [{ id: "l", type: "player", by: "player", text: about }] as Any, null)),
        };
    };
    const alone = async (about: string) => [...await retrieveCoreMemoriesForPrompt(id, loadMemoryConfig()), ...await retrieveMemoriesForPrompt(id, about, loadMemoryConfig())].map(entry => entry.content).join("\n");
    return { id, sid, everywhere, alone };
}
function none(views: Record<string, string>, secret: RegExp, when: string) { for (const [where, text] of Object.entries(views)) assert.doesNotMatch(text, secret, `${when}：${where}`); }

// ── 一、核心退回上一版 ──
const core = async (id: string) => versionedAutoCores(await loadMemoryEntriesByType(id, "core"))[0];
const PET = "我小時候養過一隻倉鼠叫麻糬";
/** 整份私下、沒有分段的舊核心，裡面還有一件普通的事；她收回普通的那句 */
async function oldCore(content: string, over: Record<string, unknown> = { privatePart: true }) {
    const x = place();
    const [said] = [PET, "今天好累", "想睡了", "晚安"].map((text, i) => pushChatMessage({ sessionId: x.sid, role: "user", content: text, createdAt: new Date(Date.now() - HOUR + i * 1000).toISOString() } as never)!.id);
    setModel(() => JSON.stringify([{ content: "她小時候養過一隻倉鼠叫麻糬", importance: 3 }])); await runSummarizationPipeline(x.id, "周遠");
    await put(x.id, `mem_core_1_${x.id}`, content, { type: "core", createdAt: ago(0), metadata: { coreVersion: 1, ...over } });
    setLastCoreSummarizedTimestamp(x.id, new Date().toISOString()); await tick();
    retractChatMessage(said);
    for (let i = 0; i < 4; i += 1) pushChatMessage({ sessionId: x.sid, role: "user", content: `晚點再說${i}` } as never);
    setModel(() => "[]"); await runSummarizationPipeline(x.id, "周遠"); await tick();
    await put(x.id, `${x.id}new`, "她考上研究所", { createdAt: new Date().toISOString() });
    return x;
}
const OLD = "我們在一起半年，見面就想先拔門鈴。她小時候養過一隻倉鼠叫麻糬。", RING = /門鈴/;
let asked = ""; const answer = (text: string) => setModel(prompt => { if (kind(prompt) !== "core") return JSON.stringify({ user_likes: ["她喜歡散步"] }); asked = prompt; return text; });

for (const [name, reply] of [["只回收回的那句、說沒有私下的", "她小時候養過一隻倉鼠叫麻糬。\n【兩個人私下】\n無"], ["整份照抄、說沒有私下的", `${OLD}\n【兩個人私下】\n無`]] as const)
    test(`核心：${name}。留下來的還是舊的那份，照樣整份不給別人看；復原、換回舊版也一樣`, async () => {
        const x = await oldCore(OLD); none(await x.everywhere("在一起"), RING, "收回前");
        answer(reply); assert.equal((await runCoreMemoryPipeline(x.id, "周遠")).success, true);
        none(await x.everywhere("在一起"), RING, "收回後");
        assert.match(asked, /沒有分段，整份都是兩個人私下的/, "告訴它目前這份整份都是私下的");
        const kept = await core(x.id); assert.match(kept.content, RING); assert.doesNotMatch(kept.content, /倉鼠/); assert.equal(kept.metadata?.privatePart, true);
        assert.match(await x.alone("在一起"), RING, "他和她單獨聊照樣記得");
        const record = loadReviseRecords(x.id).find(item => item.from?.kind === "core")!; assert.equal((await undoRevision(x.id, record.id)).success, true);
        assert.match((await core(x.id)).content, /倉鼠/); none(await x.everywhere("在一起"), RING, "復原後"); assert.match(await x.alone("在一起"), /倉鼠/);
        // 下一輪分開寫好了：普通的別人看得到，私下的還是看不到
        await tick(); await put(x.id, `${x.id}n2`, "她買了新沙發", { createdAt: new Date().toISOString() });
        // 整份私下的那份裡的句子，要有一條普通的記憶也這樣說，才放給別人看（沒有的見下面第八段）
        await put(x.id, `${x.id}n2b`, "我們在一起半年了", { createdAt: new Date().toISOString() });
        answer("我們在一起半年。她考上研究所。\n【兩個人私下】\n見面就想先拔門鈴。"); assert.equal((await runCoreMemoryPipeline(x.id, "周遠")).success, true);
        const sorted = await x.everywhere("在一起"); none(sorted, RING, "分好之後"); for (const where of ["群聊", "訪談", "遊戲", "陪讀", "App核心"]) assert.match(sorted[where], /在一起半年/, where);
        await tick(); await put(x.id, `${x.id}n3`, "她換了新工作", { createdAt: new Date().toISOString() }); answer("她換了新工作。\n【兩個人私下】\n無"); await runCoreMemoryPipeline(x.id, "周遠");
        assert.doesNotMatch(asked, /沒有分段，整份都是/, "分好了就不再附"); assert.equal((await core(x.id)).metadata?.privatePart, undefined, "真的沒有了才放開");
        const restored: boolean[] = [];
        for (const old of (await loadMemoryEntriesByType(x.id, "core")).filter(entry => RING.test(entry.content))) { const back = await restoreCoreVersion(x.id, old.id); restored.push(back.success); if (back.success) { assert.equal((await core(x.id)).metadata?.privatePart, true); assert.match(await x.alone("在一起"), RING); } else assert.match(back.error ?? "", /收回/); none(await x.everywhere("在一起"), RING, `換回 ${old.metadata?.coreVersion}`); }
        assert.ok(restored.includes(true), "至少有一版真的換回來了，不是全部被擋下");
    });

test("核心：分了段的舊版退回來也照舊分段；沒有私下的事的，退回來、更舊的版本有過私下的，都不誤擋", async () => {
    const sorted = await oldCore("我們在一起半年。她小時候養過一隻倉鼠叫麻糬。\n【兩個人私下】\n見面就想先拔門鈴。");
    answer("她小時候養過一隻倉鼠叫麻糬。\n【兩個人私下】\n無"); await runCoreMemoryPipeline(sorted.id, "周遠");
    const views = await sorted.everywhere("在一起"); none(views, RING, "分段的"); assert.match(views.群聊, /在一起半年/); assert.match(await sorted.alone("在一起"), RING);
    const plain = await oldCore("我們在一起半年。她小時候養過一隻倉鼠叫麻糬。", {});
    await put(plain.id, `mem_core_0_${plain.id}`, "見面就想先拔門鈴。", { type: "core", metadata: { coreVersion: 0.5, privatePart: true } });
    answer("她小時候養過一隻倉鼠叫麻糬。"); await runCoreMemoryPipeline(plain.id, "周遠");
    assert.equal((await core(plain.id)).metadata?.privatePart, undefined); assert.match((await plain.everywhere("在一起")).群聊, /在一起半年/);
});

test("側寫：私下寫的那欄拿掉收回的一大半，剩下的還是私下的；普通的那欄照帶", async () => {
    const x = await oldCore("我們在一起半年。", {});
    await saveProfile(x.id, { emotions: "見面想先拔門鈴，她小時候養過一隻倉鼠叫麻糬", habits: "每天早起" }, { secret: new Set(["emotions"]) });
    answer("我們在一起半年。"); await runCoreMemoryPipeline(x.id, "周遠");
    assert.equal((await loadProfile(x.id)).profile.emotions, "見面想先拔門鈴");
    const views = await x.everywhere("在一起"); none(views, RING, "側寫"); assert.match(views.群聊, /每天早起/); assert.match(await x.alone("在一起"), RING);
});

// ── 二、整句私下、裡面有過敏和身體狀況 ──
test("整條私下的：過敏、身體狀況只用名稱重寫，同一小句裡的其他字一個都不帶；每個地方都一樣", async () => {
    for (const [text, keep, secret] of [
        ["她被我綁在椅子上時氣喘發作，我抱著她等她緩過來", /她要注意的過敏、身體狀況：氣喘/, /椅子|緩過來|抱著她/],
        ["她蒙著眼睛那晚才說她對蝦過敏", /她對蝦過敏/, /蒙著|那晚才/],
        ["我們關燈以後她低血糖，門鈴也拔了", /她要注意的過敏、身體狀況：低血糖/, /關燈|門鈴/],
    ] as const) for (const type of ["long_term", "core"] as const) {
        const x = place(); await put(x.id, `${x.id}s`, text, { type, metadata: type === "core" ? { privatePart: true, coreVersion: 1 } : { private: true, keep: true } }); await put(x.id, `${x.id}p`, "她喜歡去河堤散步");
        const views = await x.everywhere("河堤"); none(views, secret, text);
        for (const where of ["群聊", "訪談", "遊戲", "陪讀", "App核心"]) assert.match(views[where], keep, `${where} 少了要注意的`);
        for (const where of ["群聊", "App長期", "App搜尋"]) assert.match(views[where], /河堤散步/, where);
        assert.match(await x.alone("河堤"), secret); assert.ok((await loadMemoryEntries(x.id)).some(entry => entry.content === text), "存著的不動");
    }
});

test("整句私下的重寫：說得出是誰、哪一樣、後來好了；分不出是誰就不猜；不是過敏的不帶", () => {
    newChar({ name: "周遠" });
    for (const [text, left] of [
        ["她對乳膠過敏", "她對乳膠過敏"], ["那晚沒睡，周遠對花生、芒果都過敏。", "周遠對花生、芒果過敏。"], ["她對奇亞籽過敏，抱著我哭", "她對奇亞籽過敏"], ["對蝦過敏", "對蝦過敏"],
        ["吃了蝦，抱著我，過敏起疹子", "我要注意的過敏、身體狀況：蝦"], ["她不能吃芒果，燈關了", "她要注意的過敏、身體狀況：芒果"], ["她對他抹的花生醬過敏", "她對花生過敏"],
        ["她現在對花生不過敏了，留下來過夜", "她花生過敏的事後來有變，照比較新的說法"], ["她抱著我氣喘發作", "有人要注意的過敏、身體狀況：氣喘"], ["她朋友對蝦過敏", "有人對蝦過敏"],
        ["那晚綁完手腕過敏", "有人有過敏要注意，是什麼不方便在這裡說"], ["她不能碰腰", ""], ["【關燈以後】她對蝦過敏", "她對蝦過敏"], ["她拔掉門鈴等我", ""],
        ["不要再提鋼琴比賽", "不要再提鋼琴比賽"], ["那天在旅館沒做完的事不要提", "兩個人私下的事，不要提"],
    ]) assert.equal(withoutIntimate(text, true), left, text);
    assert.equal(withoutIntimate("親熱時綁手過敏"), "有過敏要注意，是什麼不方便在這裡說", "看字認出來的那一小句也不照抄");
});

// ── 三、過期的事件盒 ──
/** 兩條寫成一段經過的盒，之後第二條變成私下的 */
async function staleBox(over: Record<string, unknown> = {}) {
    const x = place(), ids = ["a", "b"].map(part => `${x.id}${part}`), box = `${x.id}box`;
    await put(x.id, ids[0], "去燈塔看了夜景", { createdAt: ago(48), metadata: { boxId: box } }); await put(x.id, ids[1], "在燈塔訂了高樓層的房間", { createdAt: ago(47), metadata: { boxId: box } });
    await put(x.id, box, "", { createdAt: ago(46), metadata: { origin: "box", title: "燈塔", memberIds: ids, integratedCount: 0 } });
    setModel(() => "我們去燈塔看夜景，訂了高樓層的房間。"); assert.equal((await integrateBox(x.id, "周遠", box)).success, true);
    if (Object.keys(over).length) await patchMemoryEntry(box, entry => ({ ...entry, metadata: { ...entry.metadata, ...over } }));
    return { ...x, ids, box, hide: () => patchMemoryEntry(ids[1], entry => ({ ...entry, metadata: { ...entry.metadata, private: true } })) };
}
test("事件盒：一條變成私下的、剩下的不夠重寫，舊的經過哪裡都讀不到；沒過期的盒和普通的那條照給", async () => {
    const x = await staleBox(), app = async (over: object = {}) => JSON.stringify([await readCustomAppLongTermMemory({ characterId: x.id, ...over }), await searchCustomAppMemory({ characterId: x.id, query: "燈塔", ...over })]);
    assert.match((await x.everywhere("燈塔")).App長期, /我們去燈塔看夜景/, "還沒過期照給"); assert.match((await x.everywhere("燈塔")).App搜尋, /我們去燈塔看夜景/);
    const fresh = await loadMemoryEntriesByType(x.id, "long_term");
    await x.hide(); assert.equal(pickBoxRide(await loadMemoryEntriesByType(x.id, "long_term"), new Set(), "Asia/Taipei"), null, "剩一條，不會重寫");
    calls.length = 0; assert.equal((await integrateBox(x.id, "周遠", x.box)).success, false); assert.equal(calls.length, 0);
    const views = await x.everywhere("燈塔"); none(views, /高樓層/, "過期後"); for (const where of ["群聊", "App長期", "App查詢", "App搜尋"]) assert.match(views[where], /去燈塔看了夜景/, where);
    // 先拿掉再截斷：只要一條時，過期的盒不占名額
    assert.match(await app({ limit: 1 }), /去燈塔看了夜景/);
    const mine = await app({ alone: true }); assert.match(mine, /訂了高樓層的房間/); assert.doesNotMatch(mine, /我們去燈塔看夜景/, "過期的經過，只有他一位也不拿來講");
    assert.ok(pickMoodMemories(fresh, "夜景").some(text => text.includes("我們去燈塔看夜景")), "還沒過期時真的選得到，下面那條才算數"); assert.ok(!pickMoodMemories(await loadMemoryEntriesByType(x.id, "long_term"), "夜景").some(text => text.includes("我們去燈塔看夜景")));
    assert.ok(!pickMoodMemories(await loadMemoryEntriesByType(x.id, "long_term"), "燈塔").some(text => text.includes("我們去燈塔看夜景")));
    // 標錯了、改回來：經過又算數
    await patchMemoryEntry(x.ids[1], entry => ({ ...entry, metadata: { ...entry.metadata, private: undefined } })); assert.match(await app(), /我們去燈塔看夜景/);
});
test("事件盒：她親手改過的經過，裡面有一條後來變成私下的，只有單獨聊才講", async () => {
    const x = await staleBox(); await tick();
    await patchMemoryEntry(x.box, entry => ({ ...entry, content: "我們在燈塔訂了高樓層，看夜景看到天亮。", metadata: { ...entry.metadata, ...userEditMeta(entry, true, new Date().toISOString()) } })); await x.hide();
    none(await x.everywhere("燈塔"), /高樓層/, "她改過的"); assert.match(await x.alone("燈塔"), /看到天亮/);
});
test("事件盒：收回的訊息牽涉到其中一條，App 也不拿舊的經過", async () => {
    const x = await staleBox(), [said] = ["在燈塔訂了高樓層的房間", "嗯", "好", "晚安"].map(content => pushChatMessage({ sessionId: x.sid, role: "user", content } as never)!.id);
    setModel(() => "[]"); await runSummarizationPipeline(x.id, "周遠"); assert.match(JSON.stringify(await readCustomAppLongTermMemory({ characterId: x.id })), /我們去燈塔看夜景/);
    await patchMemoryEntry(x.ids[1], entry => ({ ...entry, metadata: { ...entry.metadata, sourceMessageIds: [said] } })); retractChatMessage(said);
    assert.doesNotMatch(JSON.stringify(await readCustomAppLongTermMemory({ characterId: x.id })), /我們去燈塔看夜景/);
});

test("想起時掛上的改口原話：整條私下的只說有變", async () => {
    const { setSentNote, sentNoteOf } = await import("../../lib/memory-sent-notes"), entry = { id: "a", characterId: "c", sourceApp: "chat", type: "long_term", content: "她對蝦過敏，門鈴拔了", importance: 0.5, createdAt: ago(1), updatedAt: "", metadata: { private: true } } as MemoryEntry;
    setSentNote(entry, { text: "（這是以前的說法；小滿後來說「那晚拔門鈴的事改天」，以後來的為準）", from: ["m"] });
    const [out] = forSharedScene([entry]); assert.equal(out.content, "她對蝦過敏"); assert.doesNotMatch(sentNoteOf(out)!.text, /門鈴/); assert.match(sentNoteOf(out)!.text, /後來有新的說法/);
});

// ── 四、記號跟著來源走：模型漏標、只差標點、換了位置，都不算公開 ──
const cog = (profile: Record<string, string>, more: object = {}) => JSON.stringify({ user_likes: ["她喜歡散步"], profile, ...more });
test("核心：模型自己拿掉收回的、私下的原樣留著卻說沒有；分了段的把私下那句寫到前面：都還是私下的", async () => {
    const whole = await oldCore(OLD); answer("我們在一起半年，見面就想先拔門鈴。\n【兩個人私下】\n無"); assert.equal((await runCoreMemoryPipeline(whole.id, "周遠")).success, true);
    none(await whole.everywhere("在一起"), RING, "整份的"); assert.match(await whole.alone("在一起"), RING); assert.equal((await core(whole.id)).metadata?.privatePart, true);
    const sorted = await oldCore("我們在一起半年。她小時候養過一隻倉鼠叫麻糬。\n【兩個人私下】\n見面就想先拔門鈴。");
    for (const [n, reply] of ["我們在一起半年。見面就想先拔門鈴！\n【兩個人私下】\n無", "我們在一起半年，她見面就想先拔門鈴。\n【兩個人私下】\n她怕打雷。"].entries()) {
        await tick(); await put(sorted.id, `${sorted.id}more${n}`, `她買了第${n}盆花`, { createdAt: new Date().toISOString() });
        answer(reply); assert.equal((await runCoreMemoryPipeline(sorted.id, "周遠")).success, true);
        const views = await sorted.everywhere("在一起"); none(views, RING, reply); for (const where of ["群聊", "App核心", "朋友圈"]) assert.match(views[where], /在一起半年/, `${where}：普通的那句照給`); assert.match(await sorted.alone("在一起"), RING);
    }
});
test("核心：標成私下的記憶，模型寫到前面也搬回去，過敏留在前面；整份私下的，每句都找得到普通來源才放開", async () => {
    const x = place(); await put(x.id, `${x.id}s`, "見面就想先拔門鈴", { metadata: { private: true } }); await put(x.id, `${x.id}p`, "她考上研究所"); await put(x.id, `${x.id}a`, "她對蝦過敏，見面先拔門鈴再說", { metadata: { private: true } });
    answer("她考上研究所。她對蝦過敏。見面就想先拔門鈴。\n【兩個人私下】\n無"); assert.equal((await runCoreMemoryPipeline(x.id, "周遠", { force: true })).success, true);
    const views = await x.everywhere("研究所"); none(views, RING, "寫到前面的"); for (const where of ["群聊", "App核心"]) { assert.match(views[where], /考上研究所/); assert.match(views[where], /對蝦過敏/); } assert.match(await x.alone("研究所"), RING);
    const y = await oldCore(OLD); answer("她考上研究所。\n【兩個人私下】\n無"); await runCoreMemoryPipeline(y.id, "周遠");
    assert.equal((await core(y.id)).metadata?.privatePart, undefined); assert.match((await y.everywhere("研究所")).App核心, /考上研究所/);
});
test("側寫：只多一個句號、換了語序、夾進別的話，都還是私下的；真的換成別的事才放開；換回舊版也帶著", async () => {
    for (const text of ["見面想先拔門鈴，她小時候養過一隻倉鼠叫麻糬。", "她小時候養過一隻倉鼠叫麻糬，見面想先拔門鈴。", "她考上研究所，見面想先拔門鈴"]) {
        const x = await oldCore("我們在一起半年。", {});
        await saveProfile(x.id, { emotions: "見面想先拔門鈴，她小時候養過一隻倉鼠叫麻糬", habits: "每天早起" }, { secret: new Set(["emotions"]) });
        setModel(prompt => kind(prompt) === "core" ? "我們在一起半年。" : cog({ emotions: text, habits: "每天早起" })); await runCoreMemoryPipeline(x.id, "周遠");
        const now = (await loadProfile(x.id)).profile.emotions ?? ""; assert.match(now, RING, text); assert.doesNotMatch(now, /倉鼠/);
        const views = await x.everywhere("在一起"); none(views, RING, text); assert.match(views.群聊, /每天早起/); assert.match(await x.alone("在一起"), RING);
    }
    const x = place(); await saveProfile(x.id, { emotions: "見面想先拔門鈴" }, { secret: new Set(["emotions"]) }); await put(x.id, `${x.id}n`, "她最近加班很晚，心情悶");
    setModel(prompt => kind(prompt) === "core" ? "她最近加班很晚。" : cog({ emotions: "最近加班很晚，心情悶" })); await runCoreMemoryPipeline(x.id, "周遠", { force: true });
    assert.match((await x.everywhere("加班")).群聊, /情緒模式：最近加班很晚/, "換成普通的事就照給");
    await saveProfile(x.id, { emotions: "見面想先拔門鈴" }, { restore: true }); none(await x.everywhere("加班"), RING, "換回舊的那句"); assert.match(await x.alone("加班"), RING);
});
test("清單：根據的那條私下的記憶被刪掉，寫出來的那句還是不給別人看；來源還在、是普通的照給", async () => {
    const x = place(); for (const [n, over] of [{ private: true }, {}].entries()) await put(x.id, `${x.id}c${n}`, n ? "她喜歡喝無糖茶" : "她喜歡見面先拔門鈴", { metadata: over });
    await saveCognitionBlock(x.id, "user_likes", [{ text: "喜歡見面先拔門鈴", from: [`${x.id}c0`] }, { text: "喜歡喝無糖茶", from: [`${x.id}c1`] }]);
    none(await x.everywhere("茶"), RING, "還在時"); await deleteMemoryEntry(`${x.id}c0`);
    const views = await x.everywhere("茶"); none(views, RING, "刪掉後"); for (const where of ["群聊", "App核心"]) assert.match(views[where], /喜歡喝無糖茶/); assert.match(await x.alone("茶"), RING);
});

// ── 五、同一句裡有要注意的、也有私下的 ──
test("要注意的和私下的寫在同一句：每個地方都先照來源隔開，只留名稱，人和東西不會配錯", async () => {
    for (const [text, keep, secret] of [
        ["她有氣喘所以見面先拔門鈴，之後親熱", /她要注意的過敏、身體狀況：氣喘/, /門鈴|親熱/],
        ["她不能喝酒卻愛親熱，門鈴要先拔", /她要注意的過敏、身體狀況：酒(?!卻)/, /親熱|門鈴/],
        ["她對花生過敏但周遠對蝦過敏，關燈拔門鈴", /她對花生過敏，周遠對蝦過敏/, /關燈|門鈴/],
    ] as const) {
        const x = place(); await put(x.id, `${x.id}s`, text, { metadata: { private: true, keep: true } }); await put(x.id, `${x.id}p`, "她不能吃芒果", { metadata: { keep: true } });
        const views = await x.everywhere("芒果"); none(views, secret, text);
        for (const where of ["群聊", "訪談", "遊戲", "陪讀", "App核心", "朋友圈", "便籤牆", "小紅書", "脆", "有同伴的冒險"]) { assert.match(views[where], keep, `${where} 少了要注意的：${text}`); assert.match(views[where], /不能吃芒果/, `${where} 少了普通的`); }
        assert.match(await x.alone("芒果"), secret);
    }
});
test("便利貼、約定清單：私下的那張不給，旁邊普通的那張照給，條目裡有分號也一樣", async () => {
    const x = place(), until = new Date(Date.now() + 48 * HOUR).toISOString();
    await put(x.id, `${x.id}a`, "週末先吃飯；再拔門鈴", { category: "promise", metadata: { private: true, pinnedUntil: until } }); await put(x.id, `${x.id}b`, "幫她帶雨傘；記得還書", { metadata: { pinnedUntil: until } });
    const views = await x.everywhere("週末"); none(views, /門鈴|先吃飯/, "便利貼"); for (const where of ["群聊", "App核心"]) assert.match(views[where], /帶雨傘；記得還書/); assert.match(await x.alone("週末"), RING);
});
test("重寫的每一種說法：對象各自算、轉折後面的不吸進名稱、前面有別句時「別提」不說是哪件", () => {
    newChar({ name: "周遠" });
    for (const [text, left] of [
        ["她對花生過敏但他對蝦過敏", "她對花生過敏，他對蝦過敏"], ["她對花生過敏他對蝦過敏", "她對花生過敏，他對蝦過敏"], ["她對蝦過敏但可以喝酒", "她對蝦過敏"],
        ["她不能喝酒卻愛親熱", "她要注意的過敏、身體狀況：酒"], ["她不能喝酒愛拔門鈴", "她有不能吃的要注意，是什麼不方便在這裡說"], ["她對親熱過敏", "她有過敏要注意，是什麼不方便在這裡說"],
        ["她以前對花生過敏但現在不過敏了", "她花生過敏的事後來有變，照比較新的說法"], ["她對花生過敏但他不過敏", "她對花生過敏"], ["她吃了蝦所以過敏", "她對蝦過敏"],
        ["她哭了，別提那晚拔門鈴的事", "兩個人私下的事，別提"], ["她哭了。別提那晚拔門鈴的事。", "兩個人私下的事，別提。"], ["別跟她拔門鈴的事說，她哭了", "別跟她拔門鈴的事說"],
        ["不要再提鋼琴比賽。她對蝦過敏。", "不要再提鋼琴比賽。她對蝦過敏。"],
    ]) assert.equal(withoutIntimate(text, true), left, text);
    for (const [text, left] of [
        ["她對花生過敏但他對蝦過敏之後親熱", "她要注意的過敏、身體狀況：花生，他要注意的過敏、身體狀況：蝦"], ["上次親熱，別提那晚拔門鈴的事", "兩個人私下的事，別提"], ["不要再提鋼琴比賽，上次親熱", "不要再提鋼琴比賽"],
    ]) assert.equal(withoutIntimate(text), left, text);
});

// ── 六、手改過的事件盒 ──
const editBox = (box: string, content = "我們在燈塔訂了高樓層，看夜景看到天亮。") => patchMemoryEntry(box, entry => ({ ...entry, content, metadata: { ...entry.metadata, ...userEditMeta(entry, true, new Date().toISOString()) } }));
test("手改的盒：私下那條刪掉、整批搬家移除、沒記是哪幾條寫的，都不給別人看；來源都在、都普通的照給", async () => {
    const open = await staleBox(); await tick(); await editBox(open.box); const shown = await open.everywhere("燈塔"); for (const where of ["群聊", "App長期", "App查詢", "App搜尋"]) assert.match(shown[where], /看到天亮/, `${where}：沒有私下的事，照給`);
    for (const [how, act] of [
        ["刪掉", async (x: Any) => { await x.hide(); await deleteMemoryEntry(x.ids[1]); }], ["先刪再改", async (x: Any) => { await x.hide(); await deleteMemoryEntry(x.ids[1]); await tick(); await editBox(x.box); }],
        ["移除搬家", async (x: Any) => { await patchMemoryEntry(x.ids[1], entry => ({ ...entry, metadata: { ...entry.metadata, origin: "import", importId: "i", private: true } })); const plan = planImportRemoval(await loadMemoryEntries(x.id), "i"); assert.deepEqual(plan.deleteIds, [x.ids[1]]); for (const id of plan.deleteIds) await deleteMemoryEntry(id); await saveMemoryBatch(plan.boxUpdates, []); }],
        ["沒有紀錄", async (x: Any) => { await patchMemoryEntry(x.box, entry => ({ ...entry, metadata: { ...entry.metadata, integratedIds: [], integratedMembers: 2 } })); }],
    ] as const) {
        const x = await staleBox(); await tick(); await editBox(x.box); await act(x);
        const views = await x.everywhere("燈塔"); none(views, /看到天亮/, how); if (how !== "沒有紀錄") none(views, /高樓層/, how); const box = (await loadMemoryEntries(x.id)).find(entry => entry.id === x.box)!; assert.match(box.content, /看到天亮/, "她寫的字不動"); assert.match(await x.alone("燈塔"), /看到天亮/, `${how}：單獨聊照講`);
    }
});
test("手改的盒：接著她那段重新整合，寫出來的還是私下的；沒有接著寫、只用普通的幾條，就照給", async () => {
    const x = await staleBox(); await put(x.id, `${x.id}c`, "在燈塔買了明信片", { createdAt: ago(40), metadata: { boxId: x.box } }); await patchMemoryEntry(x.box, entry => ({ ...entry, metadata: { ...entry.metadata, memberIds: [...x.ids, `${x.id}c`] } }));
    await tick(); await editBox(x.box); await x.hide(); setModel(() => "我們去燈塔看夜景，住高樓層，還買了明信片。"); assert.equal((await integrateBox(x.id, "周遠", x.box)).success, true); assert.match(calls[0], /看到天亮/, "有接著她那段寫");
    none(await x.everywhere("燈塔"), /高樓層/, "重新整合"); assert.match(await x.alone("燈塔"), /還買了明信片/);
    await tick(); await patchMemoryEntry(x.ids[0], entry => ({ ...entry, content: "去燈塔看了日落", metadata: { ...entry.metadata, contentEditedAt: new Date().toISOString() } })); setModel(() => "我們去燈塔看日落，買了明信片。"); assert.equal((await integrateBox(x.id, "周遠", x.box)).success, true); assert.doesNotMatch(calls[0], /高樓層/);
    assert.match((await x.everywhere("燈塔")).App長期, /看日落，買了明信片/);
});
test("併在一起又分開：私下的那條回來還是私下的，以前沒記到的也是", async () => {
    const x = place(); await put(x.id, `${x.id}a`, "約好週末去河堤先拔門鈴"); await put(x.id, `${x.id}b`, "約好週末去河堤，先拔門鈴", { metadata: { private: true } });
    const all = await loadMemoryEntriesByType(x.id, "long_term"); assert.equal((await mergeDuplicates(x.id, all)).status, "ok");
    none(await x.everywhere("河堤"), RING, "併在一起");
    const [record] = loadTextMergeRecords(x.id), [now] = await loadMemoryEntriesByType(x.id, "long_term"), { mergedEntry: _entry, ...old } = record; old.merged = { ...old.merged, private: undefined };
    const before = { ...old, targetBefore: { ...old.targetBefore, metadata: {} } };
    assert.equal(planTextMergeUndo(before, { ...now, metadata: { ...now.metadata, private: true } }, x.id, Date.now()).revived.metadata?.private, true);
    assert.equal(planTextMergeUndo(before, { ...now, metadata: {} }, x.id, Date.now()).revived.metadata?.private, undefined, "沒有私下的就不亂標");
});

// ── 七、只有他一位的地方：收回的、過期的也不拿 ──
test("心情評估：真的送出去的舊事裡，還沒過期的盒選得到；牽涉的訊息收回後就不再出現，普通的那條照帶", async () => {
    const x = await staleBox(), said = ["在燈塔訂了高樓層的房間", "嗯", "好", "晚安"].map(content => pushChatMessage({ sessionId: x.sid, role: "user", content } as never)!.id);
    setModel(() => "[]"); await runSummarizationPipeline(x.id, "周遠"); await patchMemoryEntry(x.ids[1], entry => ({ ...entry, metadata: { ...entry.metadata, sourceMessageIds: [said[0]] } })); setMoodTrackEnabled(x.id, true);
    const mood = async (text: string) => { pushChatMessage({ sessionId: x.sid, role: "user", content: text } as never); pushChatMessage({ sessionId: x.sid, role: "assistant", content: "好啊" } as never); setModel(() => "基調：0\n冷淡：無"); await assessMood(x.id, x.sid); assert.equal(calls.length, 1); return calls[0].split("【他記得的相關舊事】")[1] ?? ""; };
    assert.match(await mood("想看夜景"), /我們去燈塔看夜景/, "陽性對照"); retractChatMessage(said[0]);
    const after = await mood("還是想看夜景"); assert.doesNotMatch(after, /高樓層/); assert.match(after, /去燈塔看了夜景/);
    for (const over of [{}, { alone: true }]) assert.doesNotMatch(JSON.stringify([await readCustomAppLongTermMemory({ characterId: x.id, ...over }), await searchCustomAppMemory({ characterId: x.id, query: "燈塔", ...over })]), /高樓層/, "App 直接列的也不拿收回的那條");
});
test("群聊整理列的約定：在群裡說的照列，整條標成私下的不列", async () => {
    const x = place(), gid = `g${x.id}`; for (const [n, over] of [{}, { private: true }].entries()) await put(x.id, `${x.id}g${n}`, n ? "約好週末先拔門鈴" : "約好週末去吃火鍋", { category: "promise", createdAt: ago(3), metadata: { ...over, groupId: gid } });
    assert.deepEqual((await groupPlans(gid, [x.id, `${x.id}b`])).map(plan => plan.text), ["約好週末去吃火鍋"]);
});
test("單獨聊的提示詞：私下的、手改的盒、普通的都照給，過濾只擋有別人在的地方", async () => {
    // 真的有一個手改過的盒：裡面有一條後來變成私下的
    const x = await staleBox(); await tick(); await editBox(x.box); await x.hide();
    await put(x.id, `${x.id}s`, "在河堤說好見面先拔門鈴", { metadata: { private: true } }); await put(x.id, `${x.id}p`, "去河堤散步");
    pushChatMessage({ sessionId: x.sid, role: "user", content: "河堤 燈塔" } as never); const solo = JSON.stringify(await previewPromptRequestSnapshot(loadChatSessions().find(item => item.id === x.sid)!, loadChatMessages(x.sid), { appTags: ["chat", "text"] }));
    assert.match(solo, RING); assert.match(solo, /河堤散步/); assert.match(solo, /看到天亮/, "手改的盒單獨聊照給"); const views = await x.everywhere("河堤 燈塔"); none(views, RING, "有別人在"); none(views, /看到天亮/, "有別人在：手改的盒"); assert.match(views.群聊, /河堤散步/);
});

// ── 八、從結構封死的：每一條都看真的送出的字，旁邊放一條普通的確定沒有誤擋 ──
const PUBLIC = ["群聊", "訪談", "遊戲", "陪讀", "App核心"];
test("核心：沒分段的舊核心，模型另外寫了私下那段也要整份對過；前面留下的、對調的、只有三個字的都搬走", async () => {
    for (const [old, reply, secret] of [
        [OLD, "我們在一起半年，見面就想先拔門鈴。她考上研究所。\n【兩個人私下】\n她怕打雷。", RING], [OLD, "見面就想先拔門鈴。她考上研究所。\n【兩個人私下】\n我們在一起半年。", RING],
        ["我們在一起半年。拔門鈴。她小時候養過一隻倉鼠叫麻糬。", "她考上研究所，先拔門鈴。\n【兩個人私下】\n我們在一起半年。", RING], ["拔門鈴。她小時候養過一隻倉鼠叫麻糬。", "她考上研究所。拔門鈴。\n【兩個人私下】\n她怕打雷。", RING],
        [OLD, "我們在一起半年。她考上研究所。\n【兩個人私下】\n見面就想先拔門鈴。", /在一起半年|門鈴/],
    ] as const) {
        const x = await oldCore(old); answer(reply); assert.equal((await runCoreMemoryPipeline(x.id, "周遠")).success, true);
        const views = await x.everywhere("研究所"); none(views, secret, reply); for (const where of PUBLIC) assert.match(views[where], /考上研究所/, `${where}：普通的照給`);
        assert.match(await x.alone("研究所"), RING, "一個字都沒有不見"); assert.match(await x.alone("研究所"), /考上研究所/);
    }
    // 沒有版本號的舊核心有兩份，一份分了段、一份整份私下
    const two = await oldCore("她喜歡河堤。\n【兩個人私下】\n她怕打雷。", {}); await put(two.id, `mem_core_1_${two.id}`, "她喜歡河堤。\n【兩個人私下】\n她怕打雷。", { type: "core", createdAt: ago(3), metadata: {} }); await put(two.id, `mem_core_2_${two.id}`, "見面就想先拔門鈴。", { type: "core", createdAt: ago(2), metadata: { privatePart: true } });
    answer("她喜歡河堤。見面就想先拔門鈴。她考上研究所。\n【兩個人私下】\n她怕打雷。"); assert.equal((await runCoreMemoryPipeline(two.id, "周遠")).success, true);
    const views = await two.everywhere("研究所"); none(views, RING, "兩份舊核心"); assert.match(views.群聊, /考上研究所/); assert.match(await two.alone("研究所"), RING);
    // 三個字的私下記憶，普通的記憶剛好也說過才算公開
    for (const told of [false, true]) { const y = place(); await put(y.id, `${y.id}s`, "拔門鈴", { metadata: { private: true } }); await put(y.id, `${y.id}p`, "她考上研究所"); if (told) await put(y.id, `${y.id}q`, "師傅來家裡拔門鈴換新的"); answer("她考上研究所。師傅來家裡拔門鈴換新的。\n【兩個人私下】\n無"); await runCoreMemoryPipeline(y.id, "周遠", { force: true }); const out = (await y.everywhere("研究所")).App核心; assert.match(out, /考上研究所/); if (told) assert.match(out, RING); else assert.doesNotMatch(out, RING); }
});
test("側寫：來源後來標成私下又刪掉，接著收回同一欄的另一句：剩下的、復原的、換回舊版的都不給別人看", async () => {
    const x = await oldCore("我們在一起半年。", {}), source = `${x.id}m`; await put(x.id, source, "見面想先拔門鈴", { createdAt: ago(5) });
    await saveProfile(x.id, { emotions: "見面想先拔門鈴，她小時候養過一隻倉鼠叫麻糬", habits: "每天早起" }, { sources: { emotions: [source] } });
    for (const where of PUBLIC) assert.match((await x.everywhere("在一起"))[where], RING, `${where}：來源還是普通的時候照給`);
    await patchMemoryEntry(source, entry => ({ ...entry, metadata: { ...entry.metadata, private: true } })); none(await x.everywhere("在一起"), RING, "標成私下"); await deleteMemoryEntry(source);
    answer("我們在一起半年。"); await runCoreMemoryPipeline(x.id, "周遠"); assert.equal((await loadProfile(x.id)).profile.emotions, "見面想先拔門鈴");
    const views = await x.everywhere("在一起"); none(views, RING, "收回另一句之後"); for (const where of PUBLIC) assert.match(views[where], /每天早起/, where); assert.match(await x.alone("在一起"), RING);
    const saved = (await loadMemoryEntriesByType(x.id, "cognition")).find(entry => entry.metadata?.profile)!; assert.deepEqual(saved.metadata?.privateFields, ["emotions"], "存成記號"); assert.deepEqual((saved.metadata?.history as Any[]).at(-1).privateFields, ["emotions"], "舊的那版也記著");
    const record = loadReviseRecords(x.id).find(item => item.from?.kind === "profile")!; assert.equal(record.from?.private, true); assert.equal((await undoRevision(x.id, record.id)).success, true);
    assert.match((await loadProfile(x.id)).profile.emotions ?? "", /倉鼠/); none(await x.everywhere("在一起"), RING, "復原後");
    await saveProfile(x.id, { habits: "每天早起" }, { restore: true }); await saveProfile(x.id, { emotions: "見面想先拔門鈴", habits: "每天早起" }, { restore: true }); none(await x.everywhere("在一起"), RING, "換回舊版");
});
test("側寫、清單：整句被拿掉時來源還是普通的；復原之後來源才變成私下、刪掉，一樣認得出來", async () => {
    const x = await oldCore("我們在一起半年。", {}), source = `${x.id}m`; await put(x.id, source, "她喜歡散步", { createdAt: ago(5) });
    await saveProfile(x.id, { emotions: "她小時候養過一隻倉鼠叫麻糬", habits: "每天早起" }, { sources: { emotions: [source] } }); await saveCognitionBlock(x.id, "user_likes", [{ text: "她小時候養過一隻倉鼠叫麻糬", from: [source], since: ago(9) }, { text: "喜歡喝無糖茶", since: ago(9) }]);
    setModel(prompt => kind(prompt) === "core" ? "我們在一起半年。" : "{}"); setModel(prompt => kind(prompt) === "core" ? "我們在一起半年。" : cog({}, { user_likes: ["喜歡喝無糖茶"] })); await runCoreMemoryPipeline(x.id, "周遠");
    assert.equal((await loadProfile(x.id)).profile.emotions, undefined); assert.ok(!(await loadCognitionState(x.id)).user_likes.some(item => /倉鼠/.test(item.text)));
    for (const record of loadReviseRecords(x.id).filter(item => item.from && item.from.kind !== "core")) assert.equal((await undoRevision(x.id, record.id)).success, true);
    assert.match((await loadProfile(x.id)).profile.emotions ?? "", /倉鼠/); assert.ok((await loadCognitionState(x.id)).user_likes.some(item => /倉鼠/.test(item.text))); assert.match((await x.everywhere("倉鼠")).App核心, /情緒模式：[^；]*倉鼠/, "來源是普通的照給"); assert.match((await x.everywhere("倉鼠")).App核心, /倉鼠/);
    await patchMemoryEntry(source, entry => ({ ...entry, metadata: { ...entry.metadata, private: true } })); await deleteMemoryEntry(source);
    const views = await x.everywhere("無糖茶"); none(views, /養過一隻倉鼠/, "來源不見之後"); for (const where of PUBLIC) assert.match(views[where], /無糖茶/, where); assert.match(await x.alone("倉鼠"), /倉鼠/);
});
test("手改的盒：來源一條一條都要對得上；重複、多出來、少了、收回的只有單獨聊才講；結案的、剛好對上的照給", async () => {
    const meta = (x: Any, over: object) => patchMemoryEntry(x.box, entry => ({ ...entry, metadata: { ...entry.metadata, ...over } }));
    for (const [how, act, open] of [
        ["剛好對上", async () => undefined, true], ["有一條結案了", async (x: Any) => patchMemoryEntry(x.ids[0], entry => ({ ...entry, metadata: { ...entry.metadata, closedBy: "done", closedAt: ago(0) } })), true],
        ["同一條記了兩次", async (x: Any) => meta(x, { integratedIds: [x.ids[0], x.ids[0]] }), false], ["比當時記的多", async (x: Any) => { await put(x.id, `${x.id}c`, "在燈塔買了明信片"); await meta(x, { integratedIds: [...x.ids, `${x.id}c`] }); }, false],
        ["比當時記的少", async (x: Any) => meta(x, { integratedIds: [x.ids[0]] }), false], ["多的那條不存在", async (x: Any) => meta(x, { integratedIds: [...x.ids, "gone"], integratedMembers: 3 }), false],
        ["有一條的訊息收回了", async (x: Any) => { const [said] = ["在燈塔訂了高樓層的房間", "嗯", "好", "晚安"].map(content => pushChatMessage({ sessionId: x.sid, role: "user", content } as never)!.id); setModel(() => "[]"); await runSummarizationPipeline(x.id, "周遠"); await patchMemoryEntry(x.ids[1], entry => ({ ...entry, metadata: { ...entry.metadata, sourceMessageIds: [said] } })); for (const where of ["群聊", "App長期"]) assert.match((await x.everywhere("燈塔"))[where], /看到天亮/, `收回前 ${where}`); retractChatMessage(said); }, false],
    ] as Array<[string, (x: Any) => Promise<unknown>, boolean]>) {
        const x = await staleBox(); await tick(); await editBox(x.box); await put(x.id, `${x.id}p`, "去燈塔餵貓"); await act(x);
        const views = await x.everywhere("燈塔"); if (open) for (const where of ["群聊", "App長期", "App搜尋"]) assert.match(views[where], /看到天亮/, `${how} ${where}`); else none(views, /看到天亮/, how);
        for (const where of ["群聊", "App長期", "App搜尋"]) assert.match(views[where], /去燈塔餵貓/, `${how} ${where}：普通的照給`); assert.match(await x.alone("燈塔"), /看到天亮/, `${how}：單獨聊照講`);
    }
});
test("過敏一個人一樣分開算：同一樣東西兩個人都有、只有一個人好了、認不出來的那樣，每個地方都說得對", async () => {
    newChar({ name: "周遠" });
    for (const [text, left] of [
        ["她對花生過敏，他也對花生過敏", "她對花生過敏，他對花生過敏"], ["她和他都對花生過敏", "她對花生過敏，他對花生過敏"], ["她、他都對花生過敏", "她對花生過敏，他對花生過敏"], ["她對花生過敏他也是", "她對花生過敏，他對花生過敏"], ["她對花生過敏，阿明也對花生過敏", "她對花生過敏，有人對花生過敏"],
        ["她氣喘他也氣喘", "她要注意的過敏、身體狀況：氣喘，他要注意的過敏、身體狀況：氣喘"], ["她不能喝酒，他也是", "她要注意的過敏、身體狀況：酒，他要注意的過敏、身體狀況：酒"],
        ["她對花生過敏，他對蝦過敏，她好了", "她花生過敏的事後來有變，照比較新的說法，他對蝦過敏"], ["她和他對花生過敏，關燈以後她好了", "她花生過敏的事後來有變，照比較新的說法，他對花生過敏"], ["她對花生過敏，對蝦也過敏，花生好了", "她花生過敏的事後來有變，照比較新的說法，她對蝦過敏"],
        ["她對花生過敏，他對蝦過敏，後來都好了", "她花生過敏的事後來有變，照比較新的說法，他蝦過敏的事後來有變，照比較新的說法"], ["她對蝦過敏，燈關好了", "她對蝦過敏"], ["她對蝦過敏，可以喝酒了", "她對蝦過敏"], ["她有氣喘，後來好了", "她氣喘的事後來有變，照比較新的說法"], ["她花生過敏好了，現在又對花生過敏", "她對花生過敏"],
        ["她對拔門鈴過敏", "她有過敏要注意，是什麼不方便在這裡說"], ["她對花生過敏，對拔門鈴過敏", "她對花生過敏，她有過敏要注意，是什麼不方便在這裡說"], ["她對花生過敏，他對拔門鈴過敏", "她對花生過敏，他有過敏要注意，是什麼不方便在這裡說"], ["她對蝦和拔門鈴過敏", "她對蝦過敏，她有過敏要注意，是什麼不方便在這裡說"],
        ["她不能吃蝦，不能喝拔門鈴", "她要注意的過敏、身體狀況：蝦，她有不能吃的要注意，是什麼不方便在這裡說"],
    ]) assert.equal(withoutIntimate(text, true), left, text);
    for (const [text, left] of [["上次親熱，她對拔門鈴過敏", "她有過敏要注意，是什麼不方便在這裡說"], ["親熱以後她對花生過敏，他對花生過敏", "他對花生過敏，她要注意的過敏、身體狀況：花生"]]) assert.equal(withoutIntimate(text), left, text);
    for (const [text, keep] of [["她對花生過敏，他也對花生過敏，關燈拔門鈴", /她對花生過敏，他對花生過敏/], ["她對花生過敏，他對蝦過敏，關燈以後她好了", /她花生過敏的事後來有變，照比較新的說法，他對蝦過敏/], ["她對花生過敏，他對拔門鈴過敏，關燈", /她對花生過敏，他有過敏要注意/]] as const) {
        const x = place(); await put(x.id, `${x.id}s`, text, { metadata: { private: true, keep: true } }); const views = await x.everywhere("河堤");
        none(views, /門鈴|關燈/, text); for (const where of [...PUBLIC, "朋友圈", "便籤牆", "小紅書", "脆", "有同伴的冒險"]) assert.match(views[where], keep, `${where}：${text}`); assert.match(await x.alone("河堤"), /關燈/);
    }
});
test("便利貼：額度很小、要先拿掉附的原話時，私下的那張不見，其他十一張一張都沒少", async () => {
    const x = place(), until = new Date(Date.now() + 48 * HOUR).toISOString(), things = ["雨傘", "圍巾", "水壺", "相機", "地圖", "手套", "帽子", "藥盒", "車票", "耳機", "筆記"], before = loadMemoryConfig();
    const said = (n: number, text: string) => n === 11 ? "那件事你要記得喔，到的時候不要又忘記了" : `${text}，不要又忘記了`;
    for (const [n, text] of [...things.map(thing => `記得幫她帶${thing}，出門以前先放進玄關那個袋子裡`), "見面記得先拔門鈴"].entries()) {
        const from = pushChatMessage({ sessionId: x.sid, role: "user", content: said(n, text) } as never)!.id;
        await put(x.id, `${x.id}n${String(n).padStart(2, "0")}`, text, { metadata: { pinnedUntil: until, proof: [{ id: from, quote: said(n, text) }], ...(n === 11 ? { private: true } : {}) } });
    }
    assert.match(await x.alone("週末"), /原話/, "額度夠的時候有附原話");
    saveMemoryConfig({ ...before, coreMemoryTokenBudget: 400 });
    try {
        const mine = await x.alone("週末"); assert.match(mine, /近期要記得/); assert.doesNotMatch(mine, /近期要記得[^\n]*原話/, "真的走到先拿掉原話那條路"); assert.match(mine, RING);
        const views = await x.everywhere("週末"); none(views, RING, "額度很小"); for (const where of PUBLIC) for (const thing of things) assert.ok(views[where].includes(`記得幫她帶${thing}`), `${where} 少了${thing}`);
    } finally { saveMemoryConfig(before); }
});
test("陪讀：單獨聊照樣想起私下的事；那次寫進書裡的批註，換一位角色、寫給大家看的都讀不到；沒帶私下的事的照給", async () => {
    for (const secret of [true, false]) {
        const x = place(), other = `${x.id}b`, book = { id: `bk${x.id}`, title: "河堤夜話", format: "txt", totalChapters: 1, createdAt: "" } as Any, chapter = { index: 0, title: "一", paragraphs: ["河堤的燈亮了。"] } as Any; const notes: Any[] = [];
        await put(x.id, `${x.id}s`, "在河堤說好見面先拔門鈴", { metadata: secret ? { private: true } : {} }); await put(x.id, `${x.id}p`, "去河堤散步");
        const session = loadChatSessions().find(item => item.id === x.sid)!, context = () => ({ chapterTitle: "一", chapterContent: "[1] 河堤的燈亮了。", annotations: notes, marks: [], focusChapterIndex: 0, paragraphIndexes: [0] }) as Any;
        /** 照畫面那樣：問一次、照他寫的存進書裡 */
        const talk = async (reply: string, old?: Any) => { let onlyUs = true; pushChatMessage({ sessionId: x.sid, role: "user", content: "河堤這段好美" } as never); setModel(() => reply); const raw = await generateReadingChat(session, book, context(), x.id, told => { onlyUs = told; }), [action] = parseReadingDiscussResponse(raw!).actions as Any[]; const sent = bodies.at(-1)!; const note = discussNote({ ...(old ?? { id: `n${Math.random()}`, bookId: book.id, chapterIndex: 0, paragraphIndex: 0, characterId: x.id, characterName: "周遠", createdAt: new Date().toISOString() }), content: action.content }, onlyUs); notes.splice(0, notes.length, ...notes.filter(item => item.id !== note.id), note); refreshReadingNote(note); return sent; };
        const seen = async (who: string) => { setModel(() => "[批註:1]燈很亮[/批註]"); await generateAnnotationBatch(book, "一", [{ chapterIndex: 0, paragraphIndex: 0, text: "河堤的燈亮了。" }], notes, who); return { 批註: bodies.at(-1)!, 批註檢視: JSON.stringify((await previewReadingAnnotationPrompt(book, chapter, notes, who)).messages), 聊天檢視: JSON.stringify((await previewReadingDiscussPrompt(session, book, context(), who)).messages) }; };
        assert.match(await talk("好美。\n【新增批註 段落=1】像我們說好先拔門鈴的那盞燈"), /河堤說好見面先拔門鈴/, "單獨陪讀照樣想得起來");
        const second = await seen(other); if (secret) none(second, RING, "第二位角色"); else for (const [where, text] of Object.entries(second)) assert.match(text, /拔門鈴的那盞燈/, `${where}：沒有私下的事，別的角色照樣看得到`);
        const own = await seen(x.id); assert.match(own.聊天檢視, /拔門鈴的那盞燈/, "他自己單獨陪讀時看得到、改得了"); if (secret) { assert.doesNotMatch(own.批註, RING, "寫給大家看的那次不附，免得抄出去"); assert.doesNotMatch(own.批註檢視, RING); }
        // 她一起看書的紀錄別的地方也會帶：私下的那則不記
        const together = new ReadingSession({ characterId: x.id, bookId: book.id }); for (let i = 0; i < 70; i += 1) together.tick({ key: "a", chapterIndex: 0, ends: [{ chapterIndex: 0, paragraphIndex: 0 }] });
        recordReadingTogether(together.update(book.title, [chapter], notes)!); assert.equal(JSON.stringify(loadReadingTogether(x.id)).includes("門鈴"), !secret); none(secret ? await x.everywhere("河堤") : {}, RING, "共讀紀錄");
        if (!secret) continue;
        // 私下的記憶不在了，改同一則還是只有兩個人看得到
        await deleteMemoryEntry(`${x.id}s`); const [note] = notes; await talk(`好。\n【修改批註 ID=${note.id}】說好先拔門鈴`, note); none(await seen(other), RING, "改過之後"); assert.equal(notes[0].private, true);
    }
});
