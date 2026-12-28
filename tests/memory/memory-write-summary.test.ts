// 聊天 → 總結 → 入庫：用假模型跑完整條，守住 2026-12-24 查到會漏記、蓋掉、日期錯的情況
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage, upsertImportedChatMessage, retractChatMessage, saveChatSessions, updateChatMessage } from "../../lib/chat-storage";
import { getLastSummarizedTimestamp, loadMemoryEntries, saveMemoryEntry, deleteMemoryEntry, loadMemoryConfig, saveMemoryConfig, setLastSummarizedTimestamp } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { parseSummaryItems } from "../../lib/memory-scoring";
import { memoryEventTime } from "../../lib/memory-event-time";
import { clearLateMessages, lateMessageIds } from "../../lib/late-messages";
import { prepareShortTermContext } from "../../lib/short-term-assembler";
import { memoryDateLabel } from "../../lib/memory-injector";

const chat = (sid: string, texts: string[], start: number, step = 60000) => texts.map((content, i) => pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content, createdAt: new Date(start + i * step).toISOString() } as never));
const T = Date.now();
const items = (...list: object[]) => JSON.stringify(list.map(x => ({ importance: 2, category: "daily", tags: [], room: "about_you", ...x })));
const mCode = (p: string, text: string) => p.match(new RegExp(`\\[(M\\d+)\\] [^\\n]*${text}`))?.[1];

test("A1 糾正對象是手動記憶：新的事實整條不見", async () => {
    const { id, sid } = newChar();
    await put(id, "mem_lt_manual_1", "小美住台北", { metadata: { origin: "user_manual" } });
    chat(sid, ["我上週搬到高雄了，以後住高雄，不住台北", "嗯，記住了", "新家很大", "好"], T - 600000);
    setModel(p => items({ content: "小美搬家了，現在住高雄", correct: mCode(p, "小美住台北") }));
    const r = await runSummarizationPipeline(id, "阿澈");
    const all = (await loadMemoryEntries(id)).map(e => e.content);
    assert.ok(all.some(c => c.includes("高雄")), "高雄應留在某條記憶裡");
});

test("A1b 一批第 3 條糾正、代號對不上：同樣整條不見", async () => {
    const { id, sid } = newChar();
    await put(id, "a", "小美住台北"); await put(id, "b", "小美養貓"); await put(id, "c", "小美在銀行上班");
    chat(sid, ["搬到高雄", "嗯", "貓送人了，也離職了", "好"], T - 600000);
    setModel(p => items({ content: "現在住高雄", correct: mCode(p, "小美住台北") }, { content: "貓送人了", correct: mCode(p, "小美養貓") }, { content: "已經離職，不在銀行了", correct: mCode(p, "小美在銀行上班") }));
    await runSummarizationPipeline(id, "阿澈");
    const all = (await loadMemoryEntries(id)).map(e => e.content);
    assert.ok(all.some(c => c.includes("離職")));
});

test("A2 整理中手動改／刪同一條：被舊資料蓋掉、刪掉的復活", async () => {
    const { id, sid } = newChar();
    const e1 = await put(id, "a", "小美喜歡咖啡"); await put(id, "b", "小美怕狗");
    chat(sid, ["我喜歡咖啡", "嗯", "我怕狗", "好"], T - 600000);
    setModel(async () => {
        await saveMemoryEntry({ ...e1, content: "小美只喝無糖拿鐵（我自己改的）", updatedAt: new Date().toISOString(), metadata: { origin: "user_edited" } });
        await deleteMemoryEntry("b");
        return items({ content: "小美喜歡咖啡" }, { content: "小美怕狗" });
    });
    await runSummarizationPipeline(id, "阿澈");
    const all = (await loadMemoryEntries(id)).map(e => [e.id, e.content, e.metadata?.origin]);
    assert.ok(all.some(x => String(x[1]).includes("無糖拿鐵")), "手動改的要在");
    assert.ok(!all.some(x => x[0] === "b"), "刪掉的不該回來");
});

test("A3 進度之後才同步進來、但時間比進度早的訊息：永遠沒整理", async () => {
    const { id, sid } = newChar();
    chat(sid, ["一", "二", "三", "四"], T - 60000, 1000);
    setModel(() => "[]");
    await runSummarizationPipeline(id, "阿澈");
    for (let i = 0; i < 6; i++) upsertImportedChatMessage({ id: `wx${i}`, sessionId: sid, role: "user", content: `微信裡說的事 ${i}`, status: "sent", createdAt: new Date(T - 3600000 + i * 1000).toISOString() } as never);
    chat(sid, ["五", "六", "七", "八"], T - 10000, 1000);
    calls.length = 0;
    await runSummarizationPipeline(id, "阿澈");
    assert.ok(calls.some(p => p.includes("微信裡說的事")));
});

test("A4 同一毫秒的訊息剛好切在兩批中間，第二批失敗：第二批那幾則被跳過", async () => {
    const { id, sid } = newChar();
    const same = T - 100000;
    for (let i = 0; i < 160; i++) pushChatMessage({ sessionId: sid, role: "user", content: `訊息${i}號`, createdAt: new Date(i < 148 ? T - 900000 + i * 1000 : same + Math.max(0, i - 153) * 1000).toISOString() } as never);
    let c = 0;
    const summarized: string[] = [];
    setModel(p => { if (++c > 1) return { status: 500 }; summarized.push(p); return "[]"; });
    await runSummarizationPipeline(id, "阿澈");
    setModel(p => { summarized.push(p); return "[]"; });
    await runSummarizationPipeline(id, "阿澈");
    const seen = [150, 151, 152, 153, 154].filter(i => summarized.some(p => p.includes(`訊息${i}號`)));
    assert.deepEqual(seen, [150, 151, 152, 153, 154]);
});

test("A5 補整理三個月前的聊天：考試便利貼從今天算起", async () => {
    const { id, sid } = newChar();
    const old = T - 90 * 86400000;
    chat(sid, ["後天要期末考", "加油", "好緊張", "會過的"], old);
    setModel(() => items({ content: "小美後天期末考", pin_days: 3 }));
    await runSummarizationPipeline(id, "阿澈");
    const e = (await loadMemoryEntries(id))[0];
    assert.ok(!e.metadata?.pinnedUntil || Date.parse(String(e.metadata.pinnedUntil)) < T, "早就過期的不該再貼");
});

test("A6 補整理舊聊天，模型沒寫 date 或寫的早於這批：算成今天剛發生", async () => {
    const { id, sid } = newChar();
    const old = new Date(2026, 8, 20, 12).getTime();
    chat(sid, ["上週六去看牙醫了", "痛嗎", "還好", "嗯"], old);
    setModel(() => items({ content: "小美去看牙醫", date: "2026-09-12" }, { content: "小美不太怕痛" }));
    await runSummarizationPipeline(id, "阿澈");
    const es = await loadMemoryEntries(id);
    for (const e of es) assert.ok(memoryEventTime(e) <= old + 86400000, e.content);
});

test("A7 角色在東京、手機在台北：跨天批次的日期晚一天", async () => {
    const { id, sid } = newChar({ timeZone: "Asia/Tokyo" });
    const day = (d: number, h: number) => Date.UTC(2026, 5, d, h);
    chat(sid, ["六月九號", "嗯"], day(9, 3)); chat(sid, ["今天去水族館", "嗯"], day(10, 3)); chat(sid, ["十二號", "嗯"], day(12, 3));
    setModel(p => { return items({ content: "一起去水族館", date: "2026-06-10" }); });
    await runSummarizationPipeline(id, "阿澈");
    const e = (await loadMemoryEntries(id))[0];
    const label = memoryDateLabel(e, day(20, 3), "Asia/Tokyo");
    assert.match(label, /6\/10/);
});

test("A8 自訂提示詞（沒寫 JSON）收到壞掉的 JSON：整段原始碼存成記憶", async () => {
    const { id, sid } = newChar();
    saveMemoryConfig({ ...loadMemoryConfig(), summarizationPrompt: "把 {{events}} 寫成日記。" });
    chat(sid, ["一", "二", "三", "四"], T - 600000);
    setModel(() => '[{"content":"她說"好累"就睡了","importance":3,"category":"daily","tags":["累"]}]');
    const r = await runSummarizationPipeline(id, "阿澈");
    const all = (await loadMemoryEntries(id)).map(e => [e.content, e.importance]);
    const { DEFAULT_SUMMARIZATION_PROMPT } = await import("../../lib/memory-types");
    saveMemoryConfig({ ...loadMemoryConfig(), summarizationPrompt: DEFAULT_SUMMARIZATION_PROMPT });
    assert.ok(!all.some(x => String(x[0]).startsWith("[{")));
});

test("A9 重要度夾一個 null 或 3.5：整批變最重要", () => {
    const nul = parseSummaryItems('[{"content":"吃了拉麵","importance":1},{"content":"看了電影","importance":2},{"content":"睡了","importance":null}]')!.map(i => i.importance);
    const half = parseSummaryItems('[{"content":"吃了拉麵","importance":1},{"content":"看了電影","importance":3.5}]')!.map(i => i.importance);
    assert.deepEqual(nul.slice(0, 2), [0, 0.25]);
    assert.equal(half[0], 0);
});

test("A10 中間一條空白被略過：#序號指到別件事", () => {
    const r = parseSummaryItems(JSON.stringify([{ content: "", importance: 2 }, { content: "海邊扭到腳", importance: 2 }, { content: "公司聚餐", importance: 2 }, { content: "腳看了醫生", importance: 2, same_event: "#2", event: "扭到腳" }]))!;
    const target = r[r[2].sameEventNew! - 1].content;
    assert.equal(target, "海邊扭到腳");
});

test("A11 角色卡裡的 {{user}} 被換成整份使用者資料；$ 符號", async () => {
    const { id, sid } = newChar({ persona: "阿澈很在意{{user}}，每天等{{user}}下班" });
    const { saveUserIdentities } = await import("../../lib/settings-storage");
    saveUserIdentities([{ id: "u1", name: "小美", bio: "大學生怕打雷", gender: "女", age: "21" } as never]);
    chat(sid, ["轉你 $$100 跟 $& 喔", "嗯", "三", "四"], T - 600000);
    setModel(() => "[]");
    await runSummarizationPipeline(id, "阿澈");
    assert.ok(calls[0].includes("轉你 $$100 跟 $& 喔"));
    assert.equal(calls[0].split("大學生怕打雷").length - 1, 1);
});

test("晚到的訊息：整理前原文照送，整理過就不再特別送", async () => {
    const { id, sid } = newChar();
    setLastSummarizedTimestamp(id, new Date(T).toISOString());
    upsertImportedChatMessage({ id: "late1", sessionId: sid, role: "user", content: "微信晚到", status: "sent", createdAt: new Date(T - 3600000).toISOString() } as never);
    upsertImportedChatMessage({ id: "onTime", sessionId: sid, role: "user", content: "剛到", status: "sent", createdAt: new Date(T + 1000).toISOString() } as never);
    assert.deepEqual([...lateMessageIds(id)], ["late1"]);
    const history = Array.from({ length: 260 }, (_, i) => ({ id: i === 0 ? "late1" : i === 1 ? "old" : `h${i}`, sessionId: sid, role: "user", content: `句${i}`, status: "sent", createdAt: new Date(i < 2 ? T - 3600000 + i : T - 1000 + i).toISOString() }));
    const sent = prepareShortTermContext(id, "chat", { history: history as never }).truncatedHistory.map(m => m.id);
    assert.ok(sent.includes("late1"), "還沒整理過的原文要送");
    assert.ok(!sent.includes("old"), "真的整理過的照舊不送");
    clearLateMessages(id, ["late1"]);
    assert.equal(lateMessageIds(id).size, 0);
});

test("OK 群聊：每則帶發言者名字，兩個成員各自整理；編輯過的用新內容", async () => {
    const { id, sid } = newChar();
    const g = "gz";
    saveChatSessions([{ id: sid, contactId: id, isGroup: false } as never, { id: g, contactId: "group_gz", isGroup: true, groupName: "三人群", participantIds: [id, "other"], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
    const p = (role: string, content: string, senderName: string | undefined, i: number) => pushChatMessage({ sessionId: g, role, content, senderName, createdAt: new Date(T - 50000 + i).toISOString() } as never);
    p("user", "我明天考試", undefined, 0); p("assistant", "我陪你", "阿澈", 1); const m = p("assistant", "我去買咖啡", "小林", 2); p("user", "好", undefined, 3);
    updateChatMessage(m.id, { content: "我去買奶茶" } as never);
    setModel(() => "[]");
    await runSummarizationPipeline(id, "阿澈"); await runSummarizationPipeline("other", "小林");
    for (const c of calls) { assert.ok(/阿澈: 我陪你/.test(c)); assert.ok(/小林: 我去買奶茶/.test(c)); }
    assert.equal(calls.length, 2);
});

test("OK 跨年：昨天補日期、date 收進去年", async () => {
    const { id, sid } = newChar({ timeZone: "Asia/Taipei" });
    chat(sid, ["昨天跨年好好玩", "嗯", "三", "四"], Date.parse("2026-01-01T10:00:00+08:00"));
    setModel(() => items({ content: "昨天一起跨年", date: "2025-12-31" }));
    await runSummarizationPipeline(id, "阿澈");
    const e = (await loadMemoryEntries(id))[0];
    assert.match(e.content, /12\/31/);
    assert.match(String(e.metadata?.timeSpan), /2025-12-31/);
});

test("OK 截斷／壞 JSON／寫入失敗不推進；收回的不進；鎖", async () => {
    const { id, sid } = newChar();
    const ms = chat(sid, ["一", "二", "三", "四", "收回的話"], T - 600000);
    retractChatMessage(ms[4].id);
    setModel(() => ({ truncated: '[{"content":"半' }));
    assert.equal((await runSummarizationPipeline(id, "阿澈")).success, false);
    assert.equal(getLastSummarizedTimestamp(id), null);
    setModel(() => "[]");
    const [a, b] = await Promise.all([runSummarizationPipeline(id, "阿澈"), runSummarizationPipeline(id, "阿澈")]);
    assert.deepEqual([a.success, b.success], [true, false]);
    assert.ok(!calls.some(p => p.includes("收回的話")));
});
