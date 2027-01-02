// 日曆「那天的回憶」：照日期和來源分四類、全文、重要經歷不動記憶和召回、每個角色的私聊各歸各的
import { newChar, put } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as calendarUtils from "../../lib/calendar-utils";
import * as dayMemories from "../../lib/day-memories";
import { importSource, keepLocalExtras } from "../../lib/data-management/idb";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";
import { mountFile } from "./helpers/mount-file";
import { createGroupSession, pushChatMessage } from "../../lib/chat-storage";
import { offlineEntryId } from "../../lib/chat-offline-storage";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { DAY_MEMORY_MILESTONES_KEY, dayMemoriesOn, loadDayMemories, loadMilestones, setMilestone } from "../../lib/day-memories";
import { retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { loadMemoryConfig, loadMemoryEntries } from "../../lib/memory-storage";

const DAY = "2026-12-20", AT = `${DAY}T12:00:00+08:00`;
const on = (over: Record<string, unknown> = {}) => ({ createdAt: AT, ...over });
const from = (...ids: string[]) => ({ metadata: { sourceMessageIds: ids } });
const texts = (list: { content: string }[]) => list.map(item => item.content).sort();

test("照那一天彙整，私聊、群聊、劇情、線下各歸各的，別天和別的來源不混進來", async () => {
    // 寫明他的時區：日期照他的算，跟跑測試的機器在哪裡無關（newChar 只留最後建的那位的資料，他要後建）
    const b = newChar(), a = newChar({ timeZone: "Asia/Taipei" });
    const group = createGroupSession("三人群", [a.id, b.id]);
    const said = pushChatMessage({ sessionId: group.id, role: "user", content: "週末去海邊" } as never);
    const direct = pushChatMessage({ sessionId: a.sid, role: "user", content: "我到家了" } as never);
    await put(a.id, "d1", "私下說到家了", on(from(direct.id)));
    await put(a.id, "d2", "她自己加的一條", on());
    await put(a.id, "g1", "群裡約了海邊", on(from(said.id)));
    await put(a.id, "g2", "群裡聊過的話題", on({ sourceApp: "group_chat" }));
    await put(a.id, "s1", "故事裡的燈塔", on({ sourceApp: "story" }));
    await put(a.id, "o1", "一起喝了咖啡", on(from(offlineEntryId("t1"), offlineEntryId("t2"), direct.id)));
    // 照他的時區：UTC 前一天晚上，台北已經是那天
    await put(a.id, "tz", "剛過半夜的事", { createdAt: "2026-12-19T16:30:00Z" });
    await put(a.id, "next", "隔天的事", { createdAt: "2026-12-21T12:00:00+08:00" });
    await put(a.id, "moved", "後來才整理到的事", { createdAt: "2026-12-25T12:00:00+08:00", metadata: { eventAt: AT } });
    await put(a.id, "post", "朋友圈的事", on({ sourceApp: "moments" }));
    await put(a.id, "bridge_1", "現實橋記的事", on());
    await put(a.id, "core", "核心記憶", on({ type: "core" }));

    const day = dayMemoriesOn(await loadDayMemories([a.id]), DAY);
    assert.deepEqual(texts(day.direct), texts([{ content: "私下說到家了" }, { content: "她自己加的一條" }, { content: "剛過半夜的事" }, { content: "後來才整理到的事" }]));
    assert.deepEqual(texts(day.group), texts([{ content: "群裡約了海邊" }, { content: "群裡聊過的話題" }]));
    assert.deepEqual(texts(day.story), ["故事裡的燈塔"]);
    assert.deepEqual(texts(day.offline), ["一起喝了咖啡"]);

    // 反過來：他在紐約的話，同一刻還是前一天
    const away = newChar({ timeZone: "America/New_York" });
    await put(away.id, "ny", "剛過半夜的事", { createdAt: "2026-12-19T16:30:00Z" });
    const theirs = await loadDayMemories([away.id]);
    assert.deepEqual(texts(dayMemoriesOn(theirs, "2026-12-19").direct), ["剛過半夜的事"]);
    assert.deepEqual(dayMemoriesOn(theirs, DAY).direct, []);
});

test("看得到全文；標記、取消重要經歷會留著，記憶原文和召回不變，不呼叫任何 API", async t => {
    const a = newChar();
    // 從讀取之前就數：任何對外請求都算
    let requests = 0;
    const before = globalThis.fetch;
    globalThis.fetch = (...args) => { requests += 1; return before(...args); };
    t.after(() => { globalThis.fetch = before; });
    const long = "那天在海邊走了很久。".repeat(40);
    await put(a.id, "m1", long, on({ importance: 0.5 }));
    await put(a.id, "m2", "海邊撿到的貝殼", on({ importance: 0.5 }));
    const [first] = (await loadDayMemories([a.id])).filter(item => item.id === "m1");
    assert.equal(first.content, long);

    const recall = async () => (await retrieveMemoriesForPrompt(a.id, "海邊", loadMemoryConfig())).map(entry => entry.id);
    const stored = await loadMemoryEntries(a.id), ranked = await recall();
    const untouched = (entries: typeof stored) => entries.map(({ id, content, importance, updatedAt, metadata }) => ({ id, content, importance, updatedAt, milestone: Object.keys(metadata ?? {}).filter(key => /milestone/i.test(key)) }));
    assert.equal(loadMilestones().has("m1"), false);
    setMilestone("m1", true);
    assert.equal(loadMilestones().has("m1"), true, "重讀還在");
    assert.equal(loadMilestones().has("m2"), false);
    assert.deepEqual(untouched(await loadMemoryEntries(a.id)), untouched(stored));
    assert.deepEqual(await recall(), ranked);
    setMilestone("m1", false);
    assert.equal(loadMilestones().has("m1"), false);
    await loadDayMemories([a.id]);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(requests, 0);
    assert.ok(JSON.stringify(DATA_MODULES.find(item => item.id === "memory")).includes(DAY_MEMORY_MILESTONES_KEY), "跟著備份");
});

test("每個角色的私聊記憶各歸各的：看一個人不會帶到別人的", async () => {
    const a = newChar(), b = newChar();
    await put(a.id, "pa", "只跟第一位說的秘密", on({ metadata: { private: true } }));
    await put(b.id, "pb", "只跟第二位說的秘密", on({ metadata: { private: true } }));
    const onlyA = await loadDayMemories([a.id]);
    assert.deepEqual(onlyA.map(item => [item.characterId, item.content]), [[a.id, "只跟第一位說的秘密"]]);
    const both = await loadDayMemories([a.id, b.id]);
    assert.deepEqual(both.map(item => `${item.characterId}:${item.id}`).sort(), [`${a.id}:pa`, `${b.id}:pb`].sort());
    // 看過不會寫進對方那邊
    assert.deepEqual((await loadMemoryEntries(b.id)).map(entry => entry.id), ["pb"]);
});

test("角色編號裡有換行：畫面照原樣傳，不會切成兩個角色讀到別人的私聊", async () => {
    // 每個 newChar 會換掉角色名單，這裡只看記憶，不需要名單
    const a = newChar(), b = newChar(), odd = `${a.id}\n${b.id}`;
    // 這裡的角色沒寫時區：用 UTC 中午，在哪個時區跑都是同一天
    const noon = `${DAY}T12:00:00Z`;
    await put(a.id, "ha", "第一位的私事", { createdAt: noon, metadata: { private: true } });
    await put(b.id, "hb", "第二位的私事", { createdAt: noon, metadata: { private: true } });
    await put(odd, "ho", "編號有換行那位的", { createdAt: noon });
    const app = mountFile("components/calendar/day-memories.tsx", "CalendarDayMemories", { "@/lib/day-memories": dayMemories, "@/lib/calendar-utils": calendarUtils });
    const draw = () => app.render({ characters: [{ id: odd, name: "阿怪" }], date: DAY, showNames: false, onOpen() {} });
    draw().find(node => node.props.className === "calendar-memories-toggle")!.props.onClick();
    const shown = () => draw().filter(node => node.props.className === "calendar-memories-row").map(node => JSON.stringify(node.props.children)).join("");
    let text = "";
    for (let i = 0; i < 200 && !text; i += 1) { await new Promise(resolve => setTimeout(resolve, 5)); text = shown(); }
    assert.ok(text.includes("編號有換行那位的"), text);
    assert.ok(!text.includes("私事"), text);
});

test("重要經歷的備份還原：空的手機接得回來，合併和雲端恢復兩邊標的都留著", async () => {
    const restore = (value: string, overwrite = false, cloud = false) => importSource({ type: "kv", records: [{ key: DAY_MEMORY_MILESTONES_KEY, value }] } as never, overwrite, undefined, undefined, false, cloud);
    const marks = () => [...loadMilestones()].sort();
    const mark = (...ids: string[]) => { kvRemove(DAY_MEMORY_MILESTONES_KEY); for (const id of ids) setMilestone(id, true); return kvGet(DAY_MEMORY_MILESTONES_KEY) ?? "[]"; };
    const backup = mark("theirs", "both");

    kvRemove(DAY_MEMORY_MILESTONES_KEY);
    await restore(backup);
    assert.deepEqual(marks(), ["both", "theirs"], "沒有這個鍵");
    mark("x"); setMilestone("x", false);
    await restore(backup);
    assert.deepEqual(marks(), ["both", "theirs"], "全部取消過、剩空清單");

    for (const [mode, overwrite, cloud] of [["合併", false, false], ["雲端保留手機上多的", true, true]] as const) {
        mark("mine", "both");
        await restore(backup, overwrite, cloud);
        assert.deepEqual(marks(), ["both", "mine", "theirs"], mode);
        mark("mine");
        await restore("[]", overwrite, cloud);
        assert.deepEqual(marks(), ["mine"], `${mode}：備份是空的`);
    }
    assert.deepEqual(JSON.parse(keepLocalExtras(DAY_MEMORY_MILESTONES_KEY, mark("mine"), backup)).map((item: { id: string }) => item.id).sort(), ["both", "mine", "theirs"]);
    // 只認 { id }：其他形狀的項目略過
    kvSet(DAY_MEMORY_MILESTONES_KEY, '["bare",null,{"id":1},{"id":"kept"}]');
    assert.deepEqual(marks(), ["kept"]);
});
