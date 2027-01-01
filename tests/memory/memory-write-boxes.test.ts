// 事件盒、核心記憶、常駐認知、消化：等模型的時候被改過或刪掉的不能被蓋回去
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { getLastCoreSummarizedTimestamp, loadMemoryEntries, patchMemoryEntry, saveMemoryEntry } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { loadCognitionState, saveCognitionBlock } from "../../lib/memory-cognition";
import { expandRecalledBoxes, isBox, planBoxes, recallPool } from "../../lib/memory-boxes";
import { integrateBox, placeIntoBoxes } from "../../lib/memory-box-runner";
import { runUnbox } from "../../lib/memory-unbox";
import { isMemoryBusy } from "../../lib/memory-busy";
import { deleteMemoryEntries } from "../../lib/memory-storage";
import { kvSet } from "../../lib/kv-db";
import { deleteWithBackup, loadDeleteRecords, restoreDeleted } from "../../lib/memory-delete-backup";
import { lastDigestRun, runDigest, undoLastDigest } from "../../lib/memory-digest";
import { addToCognitionBlock } from "../../lib/memory-digest";
import type { MemoryEntry } from "../../lib/memory-types";

const T = Date.now();
const iso = (ago: number) => new Date(T - ago).toISOString();
const chat = (sid: string, texts: string[], start: number) => texts.map((content, i) => pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content, createdAt: new Date(start + i * 1000).toISOString() } as never));
const code = (p: string, text: string) => p.match(new RegExp(`\\[(M\\d+)\\] [^\\n]*${text}`))?.[1];
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

test("B1 糾正過的舊記憶進不了核心記憶與常駐認知", async () => {
    const { id, sid } = newChar();
    await put(id, "a", "小美和我在一起，住在台北");
    setModel(p => kind(p) === "core" ? "小美住在台北" : JSON.stringify({ user_now: ["小美住在台北"] }));
    await runCoreMemoryPipeline(id, "阿澈");
    await wait(5);
    chat(sid, ["我搬到高雄了，不住台北", "嗯", "三", "四"], T);
    setModel(p => JSON.stringify([{ content: "小美現在住高雄", importance: 4, correct: code(p, "住在台北") }]));
    await runSummarizationPipeline(id, "阿澈");
    // 之後又有一條新記憶，觸發下一次核心整理
    await put(id, "new", "小美今天吃了麵", { createdAt: new Date().toISOString() });
    setModel(p => kind(p) === "core" ? "x" : "{}");
    await runCoreMemoryPipeline(id, "阿澈");
    assert.ok(calls.every(p => p.includes("高雄")));
});

test("B2 認知整理只回一部分區塊（或 {}）：沒提到的區塊整塊清空", async () => {
    const { id } = newChar();
    await saveCognitionBlock(id, "promises", [{ text: "答應小美跨年一起看煙火" }]);
    await saveCognitionBlock(id, "user_likes", [{ text: "小美對花生過敏" }]);
    await put(id, "a", "小美換工作了");
    setModel(p => kind(p) === "core" ? "核心" : JSON.stringify({ user_now: ["小美換工作了"] }));
    await runCoreMemoryPipeline(id, "阿澈");
    const s = await loadCognitionState(id);
    assert.equal(s.promises.length, 1); assert.equal(s.user_likes.length, 1);
});

test("B3 認知整理進行中，使用者手動加的條目：被蓋掉", async () => {
    const { id } = newChar();
    await put(id, "a", "小美換工作了");
    setModel(async p => {
        if (kind(p) === "core") return "核心";
        await saveCognitionBlock(id, "user_likes", [{ text: "絕對不要提她前男友", manual: true }]);
        return JSON.stringify({ user_now: ["小美換工作了"], user_likes: [] });
    });
    await runCoreMemoryPipeline(id, "阿澈");
    const s = await loadCognitionState(id);
    assert.ok(s.user_likes.some(i => i.manual));
});

test("B4 核心成功、認知那次失敗：這批記憶以後都不進常駐認知", async () => {
    const { id } = newChar();
    await put(id, "a", "我答應小美生日去看海");
    setModel(p => kind(p) === "core" ? "核心" : { status: 500 });
    const r1 = await runCoreMemoryPipeline(id, "阿澈");
    await put(id, "b", "小美吃了麵", { createdAt: new Date().toISOString() });
    setModel(p => kind(p) === "core" ? "核心2" : JSON.stringify({ user_now: ["吃了麵"] }));
    await runCoreMemoryPipeline(id, "阿澈");
    const cog = calls.find(p => kind(p) === "cog")!;
    assert.ok(cog.includes("看海"));
});

async function boxed(id: string, n = 5) {
    const ms: MemoryEntry[] = [];
    for (let i = 0; i < n; i++) ms.push(await put(id, `${id}_m${i}`, ["一起訂了墾丁", "搭高鐵去", "晚上看星星", "第三天下雨", "民宿老闆很親切"][i], { importance: i === 0 ? 0 : 0.5, metadata: { boxId: `${id}_box` } }));
    const box = await put(id, `${id}_box`, "我們訂了墾丁，搭高鐵去，看星星，隔天下雨。", { importance: 0.5, metadata: { origin: "box", rule: "same_event", title: "墾丁", memberIds: ms.map(m => m.id), integratedIds: ms.map(m => m.id), integratedMembers: n, integratedCount: 1 } });
    return { ms, box };
}

test("B5 盒裡那條被糾正：想起時仍是盒的舊經過", async () => {
    const { id, sid } = newChar();
    await boxed(id);
    chat(sid, ["我們訂的不是墾丁，是花蓮啦", "對，是花蓮", "三", "四"], T);
    setModel(p => kind(p) === "box" ? "新的經過：花蓮" : JSON.stringify([{ content: "訂的是花蓮，不是墾丁", importance: 1, correct: code(p, "一起訂了墾丁") }]));
    await runSummarizationPipeline(id, "阿澈");
    const all = (await loadMemoryEntries(id)).filter(e => e.type === "long_term");
    const shown = expandRecalledBoxes(recallPool(all), all, null, 3000, t => t.length).map(e => e.content.replace("\n", " / "));
    assert.ok(shown.some(c => c.includes("花蓮")));
});

test("B6 使用者編輯事件盒：盒變成普通記憶，成員全散掉、之後另開新盒", async () => {
    const { id } = newChar();
    const { box } = await boxed(id);
    // 與 memory-bank-page.tsx handleSaveManualMemory、memory-usage-sheet.tsx withUserEdit 寫的 metadata 一樣
    const origin = String(box.metadata?.origin ?? "");
    const manual = origin === "user_manual" || origin === "user_edited" || box.id.includes("_manual_");
    await saveMemoryEntry({ ...box, content: "我們去的是花蓮（我改的）", metadata: { ...box.metadata, origin: manual ? "user_manual" : "user_edited", editedByUser: true } });
    let all = await loadMemoryEntries(id);
    const pool = recallPool(all).map(e => e.content);
    const fresh = await put(id, "later", "後來收到墾丁的照片", { createdAt: new Date().toISOString(), metadata: { sameEventAs: `${id}_m1`, eventTitle: "墾丁" } });
    all = await loadMemoryEntries(id);
    let c = 0; const plan = planBoxes([fresh], all, T, () => `nb${++c}`);
    assert.ok(isBox(all.find(e => e.id === box.id)!));
});

test("B7 半夜 0～8 點的事：整合盒時日期寫成前一天（UTC）", async () => {
    const { id } = newChar({ timeZone: "Asia/Taipei" });
    const at = "2026-06-10T17:30:00.000Z"; // 台北 6/11 01:30
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) { ids.push(`${id}_${i}`); await put(id, `${id}_${i}`, `半夜的事${i}`, { createdAt: at, metadata: { timeSpan: `${at} ~ ${at}`, eventAt: at, ...(i ? { sameEventAs: `${id}_0` } : {}) } }); }
    const es = await loadMemoryEntries(id);
    setModel(() => "經過");
    await placeIntoBoxes(id, "阿澈", es.filter(e => e.id !== `${id}_0`));
    const line = calls[0].match(/- \d{4}-\d{2}-\d{2}：半夜的事0/)?.[0];
    assert.equal(line, "- 2026-06-11：半夜的事0");
});

test("B8 手動重新整合進行中拆盒：拆掉的盒又回來", async () => {
    const { id } = newChar();
    const { box } = await boxed(id);
    setModel(async () => { await runUnbox([box.id], { load: () => loadMemoryEntries(id), save: saveMemoryEntry, remove: deleteMemoryEntries, backup: async () => {} });  return "新的經過"; });
    await integrateBox(id, "阿澈", box.id);
    const all = await loadMemoryEntries(id);
    assert.ok(!all.some(e => e.id === box.id));
});

test("B9 消化進行中手動改同一條：被舊資料蓋掉", async () => {
    const { id } = newChar();
    const e = await put(id, "u", "還在氣他忘記生日", { importance: 0.5, metadata: { room: "unresolved", unresolvedState: "open" } });
    setModel(async () => {
        await saveMemoryEntry({ ...e, content: "其實是我記錯，他沒忘（我改的）", updatedAt: new Date().toISOString(), metadata: { ...e.metadata, origin: "user_edited" } });
        return JSON.stringify({ unresolved: [{ id: "A1", action: "deepen" }] });
    });
    const r = await runDigest(id, "阿澈", { force: true });
    const now = (await loadMemoryEntries(id)).find(x => x.id === "u")!;
    assert.ok(now.content.includes("我改的"));
});

test("B10 復原上次消化：把消化之後手動加的認知與之後整理的內容一起抹掉", async () => {
    const { id } = newChar();
    await put(id, "e", "一起看海", { createdAt: iso(3600000) });
    setModel(() => JSON.stringify({ distill: [{ text: "她怕寂寞", block: "impression", from: ["E1"] }] }));
    await runDigest(id, "阿澈", { force: true });
    await saveCognitionBlock(id, "impression", [...(await loadCognitionState(id)).impression, { text: "她嘴硬心軟", manual: true }]);
    await undoLastDigest(id);
    const s = await loadCognitionState(id);
    assert.ok(s.impression.some(i => i.manual));
});

test("糾正的日期照角色那邊的時區，用聊天發生的那天", async () => {
    const { id, sid } = newChar({ timeZone: "Asia/Taipei" });
    await put(id, "a", "小美住台北", { createdAt: "2026-12-01T00:00:00.000Z" });
    chat(sid, ["搬到高雄", "嗯", "三", "四"], Date.parse("2026-12-31T17:00:00.000Z")); // 台北 2027-01-01 01:00
    setModel(p => JSON.stringify([{ content: "現在住高雄", importance: 3, old: code(p, "小美住台北"), act: "update", was: "小美住台北", rest: [], proof: [["T1", "搬到高雄"]] }]));
    await runSummarizationPipeline(id, "阿澈");
    const fixed = (await loadMemoryEntries(id)).find(e => e.id === "a")!;
    assert.equal(fixed.content, "現在住高雄");
    const [note] = fixed.metadata!.corrections as Array<{ day: string; was: string }>;
    assert.deepEqual([note.day, note.was], ["2027-01-01", "小美住台北"]);
});

test("盒裡有記憶被刪掉：舊的經過不再拿出來講，重新整合也不把它帶回來", async () => {
    const { id } = newChar();
    const { box } = await boxed(id);
    await saveMemoryEntry({ ...box, content: "我們和阿凱訂了墾丁", metadata: { ...box.metadata, integratedAt: iso(1000) } });
    await deleteMemoryEntries([`${id}_m0`]);
    const all = await loadMemoryEntries(id);
    assert.ok(!recallPool(all).some(e => e.content.includes("阿凱")));
    assert.equal(recallPool(all).length, 4, "剩下的各自參與");
    setModel(() => "新的經過");
    assert.equal((await integrateBox(id, "阿澈", box.id)).success, true);
    assert.ok(!calls[0].includes("阿凱"));
    assert.deepEqual(recallPool(await loadMemoryEntries(id)).map(e => e.content), ["新的經過"]);
});

test("核心記憶清空後可以從現有的長期記憶重建", async () => {
    const { id } = newChar();
    await put(id, "a", "我們在一起了");
    setModel(p => kind(p) === "core" ? "核心" : "{}");
    await runCoreMemoryPipeline(id, "阿澈");
    await deleteMemoryEntries((await loadMemoryEntries(id)).filter(e => e.type === "core").map(e => e.id));
    assert.equal((await runCoreMemoryPipeline(id, "阿澈")).success, true);
});

test("兩個角色同時消化：各自的復原備份與紀錄都在", async () => {
    const a = newChar().id, first = loadCharacters(), b = newChar().id;
    saveCharacters([...first, ...loadCharacters()]); // newChar 會換掉整份名單；兩個都要在，不然會當成已經刪掉
    await put(a, "da", "一起看海", { createdAt: iso(3600000) }); await put(b, "db", "一起爬山", { createdAt: iso(3600000) });
    setModel(async p => { await wait(p.includes("看海") ? 5 : 30); return JSON.stringify({ distill: [{ text: "她怕寂寞", block: "impression", from: ["E1"] }] }); });
    await Promise.all([runDigest(a, "阿澈", { force: true }), runDigest(b, "阿澈", { force: true })]);
    assert.ok(lastDigestRun(a)); assert.ok(lastDigestRun(b));
});

test("復原消化：之後刪掉的不復活、之後改過的重要度不退", async () => {
    const { id } = newChar();
    const open = { metadata: { room: "unresolved", unresolvedState: "open" }, importance: 0.5 };
    await put(id, "x1", "還在氣他", open); await put(id, "x2", "放不下那次吵架", open);
    setModel(() => JSON.stringify({ unresolved: [{ id: "A1", action: "deepen" }, { id: "A2", action: "deepen" }] }));
    await runDigest(id, "阿澈", { force: true });
    await deleteMemoryEntries(["x1"]);
    await patchMemoryEntry("x2", e => ({ ...e, importance: 1 }));
    await undoLastDigest(id);
    const all = await loadMemoryEntries(id);
    assert.deepEqual(all.map(e => [e.id, e.importance]), [["x2", 1]]);
});

test("復原刪除時資料庫打不開：回報失敗、備份留著", async () => {
    const { id } = newChar();
    const write = async (key: string, value: string) => { kvSet(key, value); };
    const e = await put(id, "gone", "重要的事");
    await deleteWithBackup(id, [e], { remove: async () => {}, save: async () => true, write });
    await assert.rejects(restoreDeleted(id, { remove: async () => {}, save: async () => false, write }));
    assert.equal(loadDeleteRecords(id).length, 1);
});

test("B12 消化把新領悟塞進滿的區塊：擠掉的是排第一條，不是最舊的", () => {
    const next = addToCognitionBlock([{ text: "剛答應的約定", since: "2026-12-23T00:00:00Z" }, { text: "很久以前的約定", since: "2026-01-01T00:00:00Z" }], "新的", 2)!;
    assert.ok(next.some(i => i.text === "剛答應的約定"));
});

