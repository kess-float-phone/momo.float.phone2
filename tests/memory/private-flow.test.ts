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
import { loadProfile, saveProfile } from "../../lib/memory-cognition";
import { pickMoodMemories } from "../../lib/memory-mood-context";
import { forSharedScene, withoutIntimate } from "../../lib/memory-private-scale";
import { loadReviseRecords } from "../../lib/memory-revise";
import { undoRevision } from "../../lib/memory-revise-runner";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { loadMemoryConfig, loadMemoryEntries, loadMemoryEntriesByType, patchMemoryEntry, setLastCoreSummarizedTimestamp } from "../../lib/memory-storage";
import { userEditMeta } from "../../lib/memory-patch";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { previewReadingAnnotationPrompt } from "../../lib/reading-engine";
import type { MemoryEntry } from "../../lib/memory-types";

type Any = any;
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
        answer("我們在一起半年。她考上研究所。\n【兩個人私下】\n見面就想先拔門鈴。"); assert.equal((await runCoreMemoryPipeline(x.id, "周遠")).success, true);
        const sorted = await x.everywhere("在一起"); none(sorted, RING, "分好之後"); for (const where of ["群聊", "訪談", "遊戲", "陪讀", "App核心"]) assert.match(sorted[where], /在一起半年/, where);
        await tick(); await put(x.id, `${x.id}n3`, "她換了新工作", { createdAt: new Date().toISOString() }); answer("她換了新工作。\n【兩個人私下】\n無"); await runCoreMemoryPipeline(x.id, "周遠");
        assert.doesNotMatch(asked, /沒有分段，整份都是/, "分好了就不再附"); assert.equal((await core(x.id)).metadata?.privatePart, undefined, "真的沒有了才放開");
        for (const old of (await loadMemoryEntriesByType(x.id, "core")).filter(entry => RING.test(entry.content))) { await restoreCoreVersion(x.id, old.id); none(await x.everywhere("在一起"), RING, `換回 ${old.metadata?.coreVersion}`); }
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
    await x.hide(); assert.equal(pickBoxRide(await loadMemoryEntriesByType(x.id, "long_term"), new Set(), "Asia/Taipei"), null, "剩一條，不會重寫");
    calls.length = 0; assert.equal((await integrateBox(x.id, "周遠", x.box)).success, false); assert.equal(calls.length, 0);
    const views = await x.everywhere("燈塔"); none(views, /高樓層/, "過期後"); for (const where of ["群聊", "App長期", "App查詢", "App搜尋"]) assert.match(views[where], /去燈塔看了夜景/, where);
    // 先拿掉再截斷：只要一條時，過期的盒不占名額
    assert.match(await app({ limit: 1 }), /去燈塔看了夜景/);
    const mine = await app({ alone: true }); assert.match(mine, /訂了高樓層的房間/); assert.doesNotMatch(mine, /我們去燈塔看夜景/, "過期的經過，只有他一位也不拿來講");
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
