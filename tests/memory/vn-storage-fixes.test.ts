// 漫卷存檔：兩個分頁不互相蓋掉、訊息先後照實際時間、刪改之後章和預覽跟得上。
import "./helpers/env";
import { mountFile } from "./helpers/mount-file";
import test from "node:test";
import assert from "node:assert/strict";
import * as chapter from "../../lib/vn-chapter";
import * as health from "../../lib/storage-health";
import { AsyncLocalStorage } from "node:async_hooks";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const tick = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise<void>(done => setImmediate(done)); };

/** 同一支手機：資料庫和 localStorage 大家共用；每個 tab() 是一個分頁 */
function phone() {
    const data: Record<string, Map<string, Any>> = { sessions: new Map(), messages: new Map(), config: new Map() };
    const box = new Map<string, string>();
    const hold: { config?: Promise<void> } = {};
    class Table {
        constructor(readonly name: string) {}
        // 跟 IndexedDB 一樣照主鍵排
        async toArray() {
            const rows = [...data[this.name].entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([, row]) => structuredClone(row));
            if (this.name === "config" && hold.config) await hold.config;
            return rows;
        }
        async bulkPut(rows: Any[]) { for (const row of rows) data[this.name].set(row.id ?? row.key, structuredClone(row)); }
        async put(row: Any) { await this.bulkPut([row]); }
        async bulkDelete(ids: string[]) { for (const id of ids) data[this.name].delete(id); }
        async clear() { data[this.name].clear(); }
        where(field: string) {
            const pick = (match: (value: string) => boolean) => ({ toArray: async () => (await this.toArray()).filter(row => match(row[field])) });
            return { equals: (value: string) => pick(v => v === value), anyOf: (values: string[]) => pick(v => values.includes(v)) };
        }
    }
    // 跟 IndexedDB 一樣：交易照開的順序一個一個做
    let queue: Promise<unknown> = Promise.resolve();
    const inside = new AsyncLocalStorage<boolean>();
    class Dexie {
        constructor(readonly name: string) {}
        version() { return { stores: (list: object) => { for (const name of Object.keys(list)) (this as Any)[name] = new Table(name); } }; }
        transaction(...args: Any[]) {
            if (inside.getStore()) return args.at(-1)();
            const work = queue.then(() => inside.run(true, args.at(-1)));
            queue = work.catch(() => undefined);
            return work;
        }
        close() {}
    }
    const localStorage = {
        getItem: (key: string) => box.get(key) ?? null, key: (i: number) => [...box.keys()][i] ?? null, get length() { return box.size; },
        setItem: (key: string, value: string) => { box.set(key, value); }, removeItem: (key: string) => { box.delete(key); },
    };
    async function tab(wait = true) {
        const window: Any = new EventTarget(); window.localStorage = localStorage;
        const globals = { window, document: undefined, console: { ...console, warn() {} } };
        const durable = mountFile("lib/durable-table.ts", "DurableTable", { "./storage-health": { ...health, reportStorageFailure() {}, reportStorageRecovered() {} } }, globals).out;
        const deleted = mountFile("lib/vn-deleted.ts", "readVnDeleted", { "./durable-table": durable }, globals).out;
        const vn: Any = mountFile("lib/vn-storage.ts", "loadVnSessions", { dexie: { default: Dexie }, "./durable-table": durable, "./vn-deleted": deleted, "./vn-chapter": chapter, "./llm-prompt-assembler": { formatChatTimestamp: () => "昨天" } }, globals).out;
        if (wait) { await vn.hydrateVnStorage(); await tick(); }
        return vn;
    }
    return { tab, data, hold, box };
}

async function story(vn: Any, who = "甲") {
    const id = vn.createOrGetVnSession(who).id as string;
    vn.startNewChapter(id, "第一章"); await tick();
    return {
        id,
        say: async (rawContent: string, role = "user") => { const m = vn.pushVnMessage({ sessionId: id, role, rawContent, chapterIndex: 0 }); vn.updateChapterStartMessageId(id, 0, m.id); await tick(); return m; },
        ch: () => vn.createOrGetVnSession(who).chapters[0],
        session: () => vn.createOrGetVnSession(who),
    };
}
const texts = (vn: Any, id: string) => vn.loadVnMessages(id).map((m: Any) => m.rawContent);
const row = (sessionId: string, id: string, createdAt: string) => ({ sessionId, id, createdAt, rawContent: id, role: "user", chapterIndex: 0 });

test("同一毫秒寫下的重開後順序不變，刪除以下不誤刪前一句；舊資料照讀", async () => {
    const p = phone(), vn = await p.tab(), v = await story(vn), at = "2024-02-29T23:59:59.000Z";
    vn.restoreVnMessages([row(v.id, "z", at), row(v.id, "a", at)]); await tick();
    const again = await p.tab();
    assert.deepEqual(texts(again, v.id), ["z", "a"]);
    again.deleteVnMessagesFrom(v.id, "a"); assert.deepEqual(texts(again, v.id), ["z"]);
    // 舊資料沒記順序、時間寫壞的也不連累整份
    p.data.messages.clear();
    p.data.messages.set("b", row(v.id, "b", at)); p.data.messages.set("壞", { ...row(v.id, "壞", at), createdAt: undefined });
    assert.equal(texts(await p.tab(), v.id).length, 2);
});

test("不同時區寫法照實際時刻：排序、刪除以下、章末、記憶門檻", async () => {
    const early = "2025-01-01T00:01:00+08:00", late = "2024-12-31T23:30:00Z";
    const vn = await phone().tab(), v = await story(vn);
    vn.restoreVnMessages([row(v.id, "晚", late), row(v.id, "早", early)]);
    assert.deepEqual(texts(vn, v.id), ["早", "晚"]);
    assert.deepEqual(vn.loadVnMessagesForChapter(v.id, 0).map((m: Any) => m.id), ["早", "晚"]);
    vn.archiveChapter(v.id, 0); assert.equal(v.ch().endMessageId, "晚");
    vn.updateChapterSummary(v.id, 0, "經過");
    const after = (stamp: string, limit: string) => { v.ch().summaryTimestamp = stamp; return vn.loadVnProjectionEntries("甲", { afterTimestamp: limit }).length; };
    assert.deepEqual([after(early, late), after(late, early), after(late, late)], [0, 1, 0]);
    vn.deleteVnMessagesFrom(v.id, "晚"); assert.deepEqual(texts(vn, v.id), ["早"]);
});

test("刪改之後：章的起訖和預覽跟著走，改掉的那句語音拿掉", async () => {
    const vn = await phone().tab(), v = await story(vn);
    const first = await v.say("甲的地址"), last = await v.say("小滿的地址", "assistant");
    vn.updateVnMessageFrameAudio(last.id, 0, { synthesizedFromText: "小滿的地址", audioDataUrl: "data:a" });
    vn.updateVnMessageFrameAudio(last.id, 1, { synthesizedFromText: "翻譯過的唸法", audioDataUrl: "data:b" });
    vn.archiveChapter(v.id, 0);
    vn.editVnMessage(last.id, "再見");
    assert.equal(v.session().lastMessagePreview, "再見");
    // 對不上原文的那段無從判斷，留著
    assert.deepEqual(Object.keys(vn.loadVnMessages(v.id)[1].frameAudio), ["1"]);
    vn.deleteVnMessage(last.id);
    assert.deepEqual([v.ch().endMessageId, v.session().lastMessagePreview, v.session().lastMessageId], [first.id, "甲的地址", first.id]);
    vn.deleteVnMessage(first.id);
    assert.deepEqual([v.ch().startMessageId, v.ch().endMessageId, v.session().lastMessagePreview], ["", undefined, undefined]);
    const next = await v.say("重來");
    assert.equal(v.ch().startMessageId, next.id);
});

test("截字不切半個表情；摘要只拿掉真正的標籤", async () => {
    const vn = await phone().tab(), v = await story(vn);
    await v.say("花".repeat(63) + "🍒");
    assert.ok(v.session().lastMessagePreview.isWellFormed());
    vn.archiveChapter(v.id, 0);
    const memory = (text: string) => { vn.updateChapterSummary(v.id, 0, text); return vn.loadVnProjectionEntries("甲")[0].content.split("）")[1]; };
    assert.equal(memory("溫度 < 0 拒絕，溫度 > 10 可以去 <3"), "溫度 < 0 拒絕，溫度 > 10 可以去 <3");
    assert.equal(memory('<scene bg="海邊">風很大</scene><br/>回家'), "風很大 回家");
    assert.ok(memory("風".repeat(499) + "🍒").isWellFormed());
});

test("空白角色編號是同一份、空白章名不建、節拍超界停在最後一拍", async () => {
    const vn = await phone().tab(), v = await story(vn);
    assert.equal(vn.createOrGetVnSession(" 甲 ").id, v.id);
    assert.equal(vn.startNewChapter(v.id, "  "), null);
    vn.updateChapterBeats(v.id, 0, [{ id: "1", title: "起" }, { id: "2", title: "落" }]);
    vn.setActiveBeatIndex(v.id, 0, 1); assert.equal(vn.formatBeatsForPrompt(v.ch()).currentBeat, "落");
    vn.setActiveBeatIndex(v.id, 0, 5); assert.equal(v.ch().activeBeatIndex, 1);
    assert.equal(vn.formatBeatsForPrompt({ ...v.ch(), activeBeatIndex: 9 }).currentBeat, "落");
});

test("兩個分頁同時開第一章：重開後兩邊寫的都在", async () => {
    const p = phone(), one = await p.tab(), two = await p.tab();
    const a = await story(one), b = await story(two);
    // 隔一下再寫：同一毫秒寫的分不出先後
    await a.say("第一扇門"); await new Promise(done => setTimeout(done, 5)); await b.say("第二扇門");
    // 併章之後這一頁接著改也要算數
    two.updateChapterBeats(b.id, 0, [{ id: "1", title: "節拍" }]); await tick();
    const later = await p.tab();
    assert.equal(later.loadVnSessions().length, 1);
    assert.deepEqual(texts(later, later.loadVnSessions()[0].id), ["第一扇門", "第二扇門"]);
    assert.equal(later.loadVnSessions()[0].chapters.length, 1);
    assert.equal(later.loadVnSessions()[0].chapters[0].beats[0].title, "節拍");
});

test("舊分頁發言、加節拍不會取消歸檔或蓋掉摘要；自己改的照存", async () => {
    const p = phone(), one = await p.tab(), a = await story(one); await a.say("起");
    const two = await p.tab();
    one.archiveChapter(a.id, 0); one.updateChapterSummary(a.id, 0, "重要"); await tick();
    two.pushVnMessage({ sessionId: a.id, role: "user", chapterIndex: 0, rawContent: "晚安" }); await tick();
    two.updateChapterBeats(a.id, 0, [{ id: "1", title: "結局" }]); two.saveVnLayoutPrefs(a.id, { dialogueY: 7 }); await tick();
    const [session] = (await p.tab()).loadVnSessions();
    assert.deepEqual([session.chapters[0].archived, session.chapters[0].summaryContent, session.chapters[0].beats[0].title, session.layoutPrefs.dialogueY, session.lastMessagePreview], [true, "重要", "結局", 7, "晚安"]);
});

test("別的分頁刪掉的訊息，舊分頁補語音、改字都不會寫回來；沒刪的照存", async () => {
    const p = phone(), one = await p.tab(), a = await story(one);
    const gone = await a.say("私事", "assistant"), kept = await a.say("留著", "assistant");
    const two = await p.tab();
    one.deleteVnMessage(gone.id); one.editVnMessage(kept.id, "甲改過"); await tick();
    two.updateVnMessageFrameAudio(gone.id, 0, { synthesizedFromText: "私事", audioDataUrl: "data:x" });
    two.updateVnMessageFrameAudio(kept.id, 0, { synthesizedFromText: "留著", audioDataUrl: "data:y" }); await tick();
    assert.deepEqual(texts(two, a.id), ["甲改過"]);
    const later = (await p.tab()).loadVnMessages(a.id);
    assert.deepEqual(later.map((m: Any) => [m.rawContent, m.frameAudio?.[0]?.audioDataUrl]), [["甲改過", "data:y"]]);
});

test("剛寫下就刪：不會被還在路上的寫入帶回來；放回去也存得住", async () => {
    const p = phone(), vn = await p.tab(), v = await story(vn);
    const m = vn.pushVnMessage({ sessionId: v.id, role: "user", chapterIndex: 0, rawContent: "手滑" });
    vn.deleteVnMessage(m.id); await tick(); assert.equal(p.data.messages.size, 0);
    vn.restoreVnMessages([m]); await tick(); assert.equal(p.data.messages.size, 1);
});

test("舊資料裡同一角色有兩份：顯示最近那份，另一份不從存檔拿掉", async () => {
    const p = phone(), old = (id: string, updatedAt: string) => ({ id, characterId: "甲", updatedAt, chapters: [], activeChapterIndex: -1 });
    p.data.sessions.set("舊", old("舊", "2024-01-01T00:00:00.000Z")); p.data.sessions.set("新", old("新", "2025-01-01T00:00:00.000Z"));
    const vn = await p.tab();
    assert.deepEqual([vn.loadVnSessions().map((s: Any) => s.id), vn.createOrGetVnSession("甲").id, p.data.sessions.size], [["新"], "新", 2]);
});

test("設定讀得慢，這段時間改的不會被舊值蓋掉；沒改的照讀", async () => {
    const p = phone();
    p.data.config.set("theme", { key: "theme", value: "noir" }); p.data.config.set("other", { key: "other", value: "1" });
    let open!: () => void; p.hold.config = new Promise<void>(done => { open = done; });
    const vn = await p.tab(false); await tick();
    vn.saveVnConfig("theme", "moss"); await tick(); open(); await tick();
    assert.deepEqual([vn.loadVnConfig("theme"), vn.loadVnConfig("other")], ["moss", "1"]);
});

test("第一百章以後的自動章名寫得對，一百以前照舊", async () => {
  const { autoVnChapterTitle } = await import("../../lib/vn-chapter");
  const names = [1, 10, 11, 20, 21, 99, 100, 101, 110, 111, 120, 125, 200].map((n) => autoVnChapterTitle(n - 1).slice(1, -1));
  assert.deepEqual(names, ["一", "十", "十一", "二十", "二十一", "九十九", "一百", "一百零一", "一百一十", "一百一十一", "一百二十", "一百二十五", "二百"]);
});

// 還原備份：一筆一筆用備份的蓋上去，手機上多的留著；開始前會清掉刪除記號（ensureNoPendingWrites）
const backupOf = (p: Any) => structuredClone(p.data);
const restore = (p: Any, saved: Any) => { p.box.clear(); for (const name of Object.keys(saved)) for (const [id, item] of saved[name]) p.data[name].set(id, structuredClone(item)); };

test("開著的時候還原備份：之後寫的存得進去，還原前的舊內容不蓋回去", async () => {
    const p = phone(), vn = await p.tab(), v = await story(vn);
    const first = await v.say("一"), second = await v.say("二", "assistant");
    vn.archiveChapter(v.id, 0); vn.updateChapterSummary(v.id, 0, "備份時的總結"); await tick();
    const saved = backupOf(p);
    vn.updateChapterSummary(v.id, 0, "備份後的總結"); vn.editVnMessage(first.id, "一改"); await v.say("三"); await tick();
    restore(p, saved);
    await v.say("四"); vn.editVnMessage(second.id, "二還原後改"); await tick();
    const again = await p.tab();
    assert.deepEqual(texts(again, v.id), ["一", "二還原後改", "三", "四"]);
    assert.equal(again.createOrGetVnSession("甲").chapters[0].summaryContent, "備份時的總結");
});

test("刪掉整篇再還原備份：回來的不會又被刪，之後寫的也在", async () => {
    const p = phone(), vn = await p.tab(), v = await story(vn);
    await v.say("一"); const saved = backupOf(p);
    assert.equal(vn.deleteVnScope(await vn.readVnDeleteScope("甲")), true); await tick();
    assert.equal(p.data.messages.size, 0);
    restore(p, saved);
    const back = await p.tab(), id = back.createOrGetVnSession("甲").id;
    back.pushVnMessage({ sessionId: id, role: "user", rawContent: "二", chapterIndex: 0 }); await tick();
    assert.deepEqual(texts(await p.tab(), id), ["一", "二"]);
});

test("換手機先打開看過才還原：空的那份不擋住還原回來的漫卷", async () => {
    const p = phone(), vn = await p.tab();
    vn.createOrGetVnSession("甲"); await tick();
    p.data.sessions.set("舊", { id: "舊", characterId: "甲", updatedAt: "2024-01-01T00:00:00.000Z", activeChapterIndex: 0, chapters: [{ id: "c", index: 0, title: "第一章", startMessageId: "m", archived: false }] });
    p.data.messages.set("m", row("舊", "m", "2024-01-01T00:00:00.000Z"));
    const again = await p.tab();
    assert.equal(again.createOrGetVnSession("甲").id, "舊");
    assert.deepEqual(texts(again, "舊"), ["m"]);
});
