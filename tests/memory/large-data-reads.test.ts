// 資料很多時的讀寫加速：分批讀記憶、只數條數、日程解析快取、呼叫紀錄切接，
// 結果都要跟「整份讀出來再處理」一模一樣。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { getAllCharacterIdsWithMemories, getMemoryCount, getMemoryCountByType, loadMemoryConfig, loadMemoryEntries, loadMemoryEntriesByType, saveMemoryEntry } from "../../lib/memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { deleteCalendarScheduleItem, loadCalendarWeekPlan, loadOwnerCalendarPlans, saveCalendarWeekPlan, upsertCalendarScheduleItem } from "../../lib/calendar-storage";
import { getApiLogs, pushApiLog, type DebugInfo } from "../../lib/api-log-store";
import { kvGet, kvSet } from "../../lib/kv-db";
import type { MemoryEntry } from "../../lib/memory-types";
import "./helpers/fake-idb";

const all: MemoryEntry[] = [];
async function add(id: string, characterId: string, type: MemoryEntry["type"], createdAt: string | undefined) {
    const entry = {
        id, characterId, type, createdAt, updatedAt: createdAt, sourceApp: "chat", content: `內容 ${id}`,
        importance: 0.5, embedding: [id.length, 1], metadata: { timeSpan: createdAt },
    } as unknown as MemoryEntry;
    all.push(entry);
    await saveMemoryEntry(entry);
}
/** 以前的做法：主鍵順序讀出這個角色全部，再依建立時間穩定排序 */
function expected(characterId: string, type?: string): MemoryEntry[] {
    return structuredClone(all)
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .filter(entry => entry.characterId === characterId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .filter(entry => !type || entry.type === type);
}
const at = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();

test("分批讀記憶：順序、內容跟一次讀完相同（含幾百條同一個時間、id 順序跟時間相反）", async () => {
    for (let i = 0; i < 250; i++) await add(`m${String(999 - i)}`, "z_first", i % 50 ? "long_term" : "core", at(i));
    for (let i = 0; i < 330; i++) await add(`n${String((i * 7) % 330).padStart(3, "0")}`, "same_time", "long_term", at(5));
    for (let i = 0; i < 100; i++) await add(`p${i}`, "exact_page", i % 10 ? "long_term" : "cognition", at(i));
    await add("a_early", "late_name", "core", at(900));
    for (const id of ["z_first", "same_time", "exact_page", "late_name", "nobody"]) {
        assert.deepEqual(await loadMemoryEntries(id), expected(id), id);
        for (const type of ["long_term", "core", "cognition"] as const) {
            assert.deepEqual(await loadMemoryEntriesByType(id, type), expected(id, type), `${id} ${type}`);
            assert.equal(await getMemoryCountByType(id, type), expected(id, type).length);
        }
        assert.equal(await getMemoryCount(id), expected(id).length);
    }
});

test("列出有記憶的角色：順序跟整庫讀出來再列相同", async () => {
    const order = [...new Set([...all].sort((a, b) => (a.id < b.id ? -1 : 1)).map(entry => entry.characterId))];
    assert.deepEqual(await getAllCharacterIdsWithMemories(), order);
});

test("組提示詞時兩種記憶共用一次讀取：結果跟分開查相同，下一刻寫入的看得到", async () => {
    const config = { ...loadMemoryConfig(), vectorRecallEnabled: false };
    const random = Math.random;
    Math.random = () => 0.99;
    try {
        const core = await retrieveCoreMemoriesForPrompt("z_first", config);
        const long = await retrieveMemoriesForPrompt("z_first", "內容", config);
        const [long2, core2] = await Promise.all([
            retrieveMemoriesForPrompt("z_first", "內容", config),
            retrieveCoreMemoriesForPrompt("z_first", config),
        ]);
        assert.ok(core.length > 0 && long.length > 0);
        assert.deepEqual(core2, core);
        assert.deepEqual(long2.map(entry => entry.id), long.map(entry => entry.id));
        await add("m_new", "z_first", "core", at(2000));
        assert.ok((await retrieveCoreMemoriesForPrompt("z_first", config)).some(entry => entry.id === "m_new"));
    } finally {
        Math.random = random;
    }
});

test("有記憶沒有建立時間（進不了時間索引）：退回一次讀完，不會少讀", async () => {
    await add("q1", "broken", "long_term", at(1));
    await add("q2", "broken", "long_term", undefined);
    await assert.rejects(loadMemoryEntries("broken"), /localeCompare/); // 跟以前一樣會在排序時丟錯，而不是默默少一條
    assert.equal(await getMemoryCount("broken"), 2);
});

const item = (id: string, date: string) => ({ id, date, weekday: "", startTime: "09:00", endTime: "10:00", location: "家", title: "看書", colorKey: "blue", source: "manual", createdAt: "", updatedAt: "" });

test("日程快取：拿到的那份改了不會影響下次讀；存檔、外部改寫後讀到新的", () => {
    const plan = { id: "p1", ownerType: "character", ownerId: "c", weekStart: "2026-01-05", updatedAt: "", items: [item("i1", "2026-01-05")] };
    saveCalendarWeekPlan(plan as never);
    const first = loadCalendarWeekPlan("character", "c", "2026-01-05")!;
    const snapshot = structuredClone(first);
    first.items[0].title = "被改掉";
    first.items.push(item("i2", "2026-01-06") as never);
    loadOwnerCalendarPlans("character", "c")[0].items.length = 0;
    assert.deepEqual(loadCalendarWeekPlan("character", "c", "2026-01-05"), snapshot);
    const saved = saveCalendarWeekPlan({ ...snapshot, items: [...snapshot.items, item("i3", "2026-01-07") as never] });
    saved.items.length = 0;
    assert.deepEqual(loadCalendarWeekPlan("character", "c", "2026-01-05")!.items.map(entry => entry.id), ["i1", "i3"]);
    kvSet("ai_phone_calendar_plans_v1", JSON.stringify({ plans: [] }));
    assert.equal(loadCalendarWeekPlan("character", "c", "2026-01-05"), null);
});

test("呼叫紀錄：切接字串的結果跟整份解析再序列化逐字相同（條數上限、字元預算、非原樣內容）", () => {
    const KEY = "ai_phone_api_logs_v1";
    const old = (raw: string | null, added: DebugInfo, max: number, budget: number): string => {
        const list = [...(raw ? JSON.parse(raw) as DebugInfo[] : []), added].slice(-max);
        const kept: DebugInfo[] = [];
        let chars = 2;
        for (let i = list.length - 1; i >= 0; i--) {
            const size = JSON.stringify(list[i]).length + (kept.length ? 1 : 0);
            if (chars + size > budget) break;
            kept.unshift(list[i]);
            chars += size;
        }
        return JSON.stringify(kept);
    };
    const push = (n: number, chars: number) => {
        const before = kvGet(KEY);
        pushApiLog({ characterName: `角色"${n}`, model: undefined, messages: [{ role: "user", content: `第 ${n} 次\n"引號"\\${"字".repeat(chars)}` }], rawResponse: "好" } as never);
        const added = getApiLogs().at(-1)!;
        assert.equal(kvGet(KEY), old(before, added, 150, 8 * 1024 * 1024), `第 ${n} 次`);
    };
    for (let i = 0; i < 160; i++) push(i, i % 9);
    assert.equal(getApiLogs().length, 150);
    // 內容被換成有空白、不是原樣的 JSON（例如還原來的）
    kvSet(KEY, JSON.stringify(getApiLogs().slice(-3), null, 2));
    push(1000, 3);
    kvSet(KEY, "壞掉的內容");
    pushApiLog({ messages: [], rawResponse: "好" } as never);
    assert.equal(getApiLogs().length, 1);
    // 塞到超過字元預算：從最舊的開始丟
    const big = { id: "b", timestamp: "", messages: [{ role: "user", content: "大".repeat(3 * 1024 * 1024) }], rawResponse: "" };
    kvSet(KEY, JSON.stringify([{ ...big, id: "b1" }, { ...big, id: "b2" }, { ...big, id: "b3" }]));
    push(1002, 3);
    assert.deepEqual(getApiLogs().map(log => log.id).slice(0, 2), ["b2", "b3"]);
});

test("日程存完沿用沒動到的週：讀回來跟整份重新解析一樣，改回傳的物件也不會弄髒", () => {
    const KEY = "ai_phone_calendar_plans_v1";
    kvSet(KEY, JSON.stringify({ plans: [] }));
    const item = (id: string, date: string) => ({ id, date, startTime: "09:00", endTime: "10:00", location: "家", title: `事 ${id}`, emoji: undefined, source: "manual" as const });
    const check = (label: string) => {
        const cached = loadOwnerCalendarPlans("character", "c");
        kvSet(KEY, `${kvGet(KEY)} `); // 內容相同、字串不同：強迫重新解析
        assert.deepEqual(cached, loadOwnerCalendarPlans("character", "c"), label);
    };
    for (let i = 0; i < 6; i++) {
        upsertCalendarScheduleItem("character", "c", i % 2 ? "2026-01-05" : "2026-01-12", item(`i${i}`, i % 2 ? "2026-01-06" : "2026-01-13"));
        check(`新增 ${i}`);
    }
    const saved = upsertCalendarScheduleItem("character", "c", "2026-01-05", item("i1", "2026-01-07"));
    saved.items.length = 0;
    assert.equal(loadCalendarWeekPlan("character", "c", "2026-01-05")?.items.length, 3);
    deleteCalendarScheduleItem("character", "c", "2026-01-05", "i1");
    check("刪除");
    assert.equal(loadCalendarWeekPlan("character", "c", "2026-01-05")?.items.length, 2);
});
