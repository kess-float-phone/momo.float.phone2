// 記憶庫「核心」分頁：使用中排最上面、舊版本收起來可換回；核心只放關係、紀念日、里程碑
import { PAST_PROMPTS } from "../../lib/memory-prompt-history";
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import { idbFaults } from "./helpers/fake-idb";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import { realLibs, words } from "./helpers/real-libs";
import { mount, tick } from "./helpers/mini-mount";
import * as versions from "../../lib/core-memory-versions";
import * as types from "../../lib/memory-types";
import { pushChatMessage } from "../../lib/chat-storage";
import { retrieveCoreMemoriesForPrompt } from "../../lib/memory-service";
import { loadMemoryConfig } from "../../lib/memory-storage";
import { loadBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { restoreCoreVersion } from "../../lib/core-memory-restore";
import { maybeRunCoreMemoryPipeline, runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { getLastCoreSummarizedTimestamp, migrateMemoryConfig, loadMemoryEntries, saveMemoryEntry, setLastCoreSummarizedTimestamp } from "../../lib/memory-storage";
import { saveCognitionBlock } from "../../lib/memory-cognition";
import { CORE_RETRACTED_KEY, coreRetracted } from "../../lib/changed-messages";
import { kvSet } from "../../lib/kv-db";
import { currentVersionFirst } from "../../lib/character-version-storage";
import { saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import type { MemoryEntry } from "../../lib/memory-types";

afterEach(() => { idbFaults.op = undefined; });

const at = (day: number) => `2026-03-${String(day).padStart(2, "0")}T00:00:00.000Z`;
const core = (id: string, day: number, over: Partial<MemoryEntry> = {}): MemoryEntry =>
    ({ id, characterId: "x", sourceApp: "chat", type: "core", content: id, importance: 0.95, createdAt: at(day), updatedAt: at(day), ...over }) as MemoryEntry;
const version = (n: number, over: Partial<MemoryEntry> = {}) => core(`mem_core_v${n}`, n, { metadata: { coreVersion: n }, ...over });
const legacy = (name: string, day: number) => core(`mem_core_${name}`, day);
const manual = (name: string, day: number) => core(`mem_core_manual_${name}`, day, { metadata: { origin: "user_manual" } });
const split = (list: MemoryEntry[]) => {
    const got = versions.splitCoreEntries(list);
    return [got.active.map(entry => entry.id), got.previous.map(entry => entry.id)];
};

test("分組：只有自動版本", () => {
    assert.deepEqual(split([version(1), version(3), version(2)]), [["mem_core_v3"], ["mem_core_v2", "mem_core_v1"]]);
});

test("分組：只有手動加的，新到舊；都沒有就是空的", () => {
    assert.deepEqual(split([manual("a", 1), manual("b", 2)]), [["mem_core_manual_b", "mem_core_manual_a"], []]);
    assert.deepEqual(split([]), [[], []]);
});

test("分組：兩種都有，最新一版在最前、手動的接著（就算手動的比較新）", () => {
    assert.deepEqual(split([version(1), manual("a", 9), version(2), manual("b", 10)]),
        [["mem_core_v2", "mem_core_manual_b", "mem_core_manual_a"], ["mem_core_v1"]]);
});

test("分組：沒有版本號的舊核心，沒有新版時在使用中（新到舊、再手動）；有新版後收進之前的版本", () => {
    const old = [legacy("old1", 1), legacy("old2", 2), manual("a", 20)];
    assert.deepEqual(split(old), [["mem_core_old2", "mem_core_old1", "mem_core_manual_a"], []]);
    assert.deepEqual(split([...old, version(4), version(5)]),
        [["mem_core_v5", "mem_core_manual_a"], ["mem_core_v4", "mem_core_old2", "mem_core_old1"]]);
});

test("分組不改原本的清單，送給模型的順序照舊", () => {
    const list = [manual("a", 1), manual("b", 2), version(1), version(2)];
    const before = list.map(entry => entry.id);
    versions.splitCoreEntries(list);
    assert.deepEqual(list.map(entry => entry.id), before);
    assert.deepEqual(versions.selectActiveCoreEntries(list).map(entry => entry.id), ["mem_core_manual_a", "mem_core_manual_b", "mem_core_v2"]);
});

async function seed() {
    const { id } = newChar();
    const own = (entry: MemoryEntry) => ({ ...entry, id: `${entry.id}_${id}`, characterId: id });
    const list = [
        own(version(1, { content: "第一版", embedding: [1, 2], metadata: { coreVersion: 1, sourceSessionIds: ["s"], timeSpan: "a ~ b" } })),
        own(version(2, { content: "第二版" })),
        own(manual("m", 9)),
    ];
    for (const entry of list) await saveMemoryEntry(entry);
    await saveCognitionBlock(id, "promises", [{ text: "週末一起看電影" }]);
    setLastCoreSummarizedTimestamp(id, at(3));
    return { id, list };
}
const all = (id: string) => loadMemoryEntries(id);
const cores = async (id: string) => (await all(id)).filter(entry => entry.type === "core");

test("換回：存成新的一版，原本的都留著，只送換回那版，不叫模型、不動認知與整理進度", async () => {
    const { id, list } = await seed();
    const cognition = (await all(id)).filter(entry => entry.type === "cognition");
    assert.ok(cognition.length > 0);
    setModel(() => "不該被叫到");
    const result = await restoreCoreVersion(id, list[0].id);
    assert.equal(result.success, true);
    const after = await cores(id);
    assert.equal(after.length, 4);
    for (const entry of list) assert.deepEqual(after.find(item => item.id === entry.id), entry);
    const fresh = after.find(item => !list.some(entry => entry.id === item.id))!;
    assert.ok(versions.isAutoCoreEntry(fresh));
    assert.deepEqual([fresh.content, fresh.embedding, versions.coreVersionOf(fresh), fresh.metadata?.restoredFrom, fresh.metadata?.sourceSessionIds],
        ["第一版", [1, 2], 3, list[0].id, ["s"]]);
    assert.deepEqual(versions.selectActiveCoreEntries(after).map(entry => entry.content), [list[2].content, "第一版"]);
    assert.deepEqual(versions.splitCoreEntries(after).active.map(entry => entry.content), ["第一版", list[2].content]);
    assert.deepEqual(versions.splitCoreEntries(after).previous.map(entry => entry.content), ["第二版", "第一版"]);
    assert.equal(calls.length, 0);
    assert.deepEqual((await all(id)).filter(entry => entry.type === "cognition"), cognition);
    assert.equal(getLastCoreSummarizedTimestamp(id), at(3));
});

const takenBack = (id: string, ...befores: string[]) => kvSet(CORE_RETRACTED_KEY, JSON.stringify({ [id]: befores.map((before, i) => ({ id: `r${i}`, before, ...(i === 0 ? { coreDone: true } : {}) })) }));
const SECRET = "我其實偷偷辭掉了書店的工作", STAY = "四月十二日是兩人的紀念日。", OTHER = "第二件也不要記得養過鸚鵡";
async function seedRetracted(content: string) {
    const { id, list } = await seed();
    const old = { ...list[0], content };
    await saveMemoryEntry(old);
    const fresh = async () => (await cores(id)).find(entry => entry.metadata?.restoredFrom === old.id);
    return { id, old, fresh };
}
test("換回：收回過的不跟著回來（整理過的也算），其他一字不差，舊版不動，不叫模型", async () => {
    const { id, old, fresh } = await seedRetracted(`${STAY}小滿其實偷偷辭掉了書店的工作。兩人約好每年一起看海。`);
    takenBack(id, SECRET, OTHER);
    assert.equal((await restoreCoreVersion(id, old.id)).success, true);
    const entry = (await fresh())!;
    assert.equal(entry.content, `${STAY}兩人約好每年一起看海。`);
    assert.equal(entry.embedding, undefined, "字變了，舊向量不能沿用");
    assert.deepEqual((await cores(id)).find(item => item.id === old.id), old);
    assert.equal(calls.length, 0);
});
test("換回：沒有收回過的一字不差，向量照帶", async () => {
    const text = `## 關係\n- ${STAY}\n\n- 兩人約好每年一起看海 `;
    const { id, old, fresh } = await seedRetracted(text);
    takenBack(id, SECRET);
    assert.equal((await restoreCoreVersion(id, old.id)).success, true);
    assert.deepEqual([(await fresh())!.content, (await fresh())!.embedding], [text, old.embedding]);
});
test("換回：整份都是收回過的就不換，說明原因", async () => {
    const { id, old, fresh } = await seedRetracted("小滿其實偷偷辭掉了書店的工作。");
    takenBack(id, SECRET);
    const result = await restoreCoreVersion(id, old.id);
    assert.equal(result.success, false); assert.match(result.error ?? "", /收回/); assert.equal(await fresh(), undefined);
});

test("換回：選到使用中的就什麼都不做；不在了回報失敗", async () => {
    const { id, list } = await seed();
    assert.equal((await restoreCoreVersion(id, list[1].id)).success, true);
    assert.equal((await restoreCoreVersion(id, list[2].id)).success, true);
    assert.equal((await restoreCoreVersion(id, "沒有這條")).success, false);
    assert.equal((await cores(id)).length, 3);
});

test("換回：存不進去、資料庫打不開都回報失敗", async () => {
    const { id, list } = await seed();
    idbFaults.op = action => { if (action === "put") throw new DOMException("滿了", "QuotaExceededError"); };
    assert.equal((await restoreCoreVersion(id, list[0].id)).success, false);
    idbFaults.op = undefined;
    idbFaults.open = () => true;
    try { assert.equal((await restoreCoreVersion(id, list[0].id)).success, false); }
    finally { idbFaults.open = undefined; }
    assert.equal((await cores(id)).length, 3);
});

test("換回：正在提煉時回報稍後再試", async () => {
    const { id, list } = await seed();
    await put(id, `${id}_lt`, "她考上研究所", { createdAt: new Date().toISOString() });
    let during: Awaited<ReturnType<typeof restoreCoreVersion>> | undefined;
    setModel(async prompt => {
        if (kind(prompt) !== "core") return "{}";
        during = await restoreCoreVersion(id, list[0].id);
        return "新的核心";
    });
    assert.equal((await runCoreMemoryPipeline(id, "阿澈")).success, true);
    assert.deepEqual(during, { success: false, error: "正在提煉這個角色的核心記憶，請稍後再試" });
    assert.ok(!(await cores(id)).some(entry => entry.metadata?.restoredFrom));
});

test("提示詞：核心只放關係、紀念日、里程碑；自訂提示詞也有", async () => {
    for (const custom of ["", "你是一個核心記憶整理助手。把事情都寫下來：{{events}}"]) {
        const { id } = newChar({}, custom ? { coreMemoryPrompt: custom } : {});
        await put(id, `${id}_lt`, "她考上研究所");
        let prompt = "";
        setModel(p => { if (kind(p) === "core") { prompt = p; return "核心"; } return "{}"; });
        await runCoreMemoryPipeline(id, "阿澈");
        assert.match(prompt, /核心記憶只放關係、紀念日、重要里程碑/);
        assert.match(prompt, /遊戲卡池、節日活動、短期約定這類會過期的，禁止寫進核心記憶/);
        assert.match(prompt, /目前的核心記憶裡已經有這類的，這次拿掉/);
        assert.match(prompt, /每年會再來的紀念日要留著/);
    }
    assert.ok(!types.DEFAULT_CORE_MEMORY_PROMPT.includes("目前核心記憶裡仍然成立的內容"));
    for (const kept of ["普通日常聊天、一般情緒波動、暫時性的矛盾或曖昧、普通喜好", "任何不確定或推測的內容"]) assert.ok(types.DEFAULT_CORE_MEMORY_PROMPT.includes(kept));
});

/** 打開記憶庫的核心分頁 */
async function screen(entries: MemoryEntry[], openTab = "core") {
    const restored: string[] = [];
    let rows = entries;
    const draw = mount("components/memory/memory-bank-page.tsx", "MemoryBankPage", {
        "@/lib/memory-storage": {
            loadMemoryConfig: () => ({ ...types.DEFAULT_MEMORY_CONFIG, vectorRecallEnabled: false }), getAllCharacterIdsWithMemories: async () => [], getSummaryDoneAt: () => null, getLastSummarizedTimestamp: () => null, getLastCoreSummarizedTimestamp: () => null,
            loadMemoryEntriesByType: async (_: string, type: string) => type === "core" ? rows : [],
        },
        "@/lib/core-memory-versions": versions, "@/lib/core-retract-marks": await import("../../lib/core-retract-marks"), "@/lib/memory-types": types,
        "@/lib/core-memory-restore": { restoreCoreVersion: async (_: string, entryId: string) => { restored.push(entryId); rows = [...rows, version(7, { content: "【換回來的】" })]; return { success: true }; } },
        "@/lib/memory-links": await import("../../lib/memory-links"), "@/lib/memory-rooms": await import("../../lib/memory-rooms"), "@/lib/memory-date-edit": await import("../../lib/memory-date-edit"), "@/lib/memory-boxes": await import("../../lib/memory-boxes"), "@/lib/memory-how-known": await import("../../lib/memory-how-known"),
        "@/lib/character-storage": { loadCharacters: () => [{ id: "a", name: "甲" }] }, "@/lib/character-view": { visibleCharacters: (_: unknown, items: unknown[]) => items }, "@/lib/ui-accent-colors": { BINDING_ACCENTS: {} },
        "./embedding-api-row": { useEmbeddingSetup: () => ({ setup: null }) }, "@/lib/short-term-assembler": { loadNativeTimeline: () => [], filterTimelineByAllowedSources: () => [] }, "@/lib/memory-timeline-text": { withOldInnerThoughts: () => [] },
        "@/lib/chat-storage": { hydrateChatStorage: async () => { }, loadChatSessions: () => [] }, "@/lib/memory-dynamics": { loadRecallStats: () => ({}) }, "@/lib/character-time": { normalizeTimeZone: () => undefined, getSystemTimeZone: () => "Asia/Taipei" },
        "@/lib/memory-digest": { lastDigestRun: () => null, loadDigestReports: () => [], isDigestEntry: () => false }, "./memory-room-grid": { countByRoom: () => ({}), MemoryShowAll: "all" },
    });
    const show = () => draw({ selectedCharId: "a", openTab, view: "detail", onNotice: () => { }, onSelectChar: () => { } });
    show(); await tick(); show();
    const cards = () => show().filter(node => String(node.props.className ?? "").includes("memory-report-card"));
    const toggle = () => show().find(node => node.type === "button" && node.props["aria-expanded"] !== undefined && words(node).startsWith("之前的版本"));
    const button = (label: string) => show().filter(node => node.type === "button" && words(node) === label);
    const search = (value: string) => show().find(node => typeof node.props.onCommit === "function")!.props.onCommit(value);
    return { show, cards, toggle, button, search, restored };
}
const named = (entry: MemoryEntry) => ({ ...entry, content: `【${entry.id}】` });
const sample = () => [version(1), manual("a", 2), legacy("old", 3), version(2)].map(named);
/** 卡片上的字包含整段內容（【編號】），照畫面順序取出 */
const order = (page: Awaited<ReturnType<typeof screen>>) => page.cards().map(card => /【([^】]+)】/.exec(words(card))![1]);

test("畫面：平常只看使用中的；之前的版本收在最下面，展開才看得到、可換回", async () => {
    const page = await screen(sample());
    assert.deepEqual(order(page), ["mem_core_v2", "mem_core_manual_a"]);
    assert.equal(words(page.toggle()), "之前的版本（2）");
    assert.equal(page.toggle()!.props["aria-expanded"], false);
    assert.equal(page.button("換回這版").length, 0);
    page.toggle()!.props.onClick();
    assert.equal(page.toggle()!.props["aria-expanded"], true);
    assert.deepEqual(order(page), ["mem_core_v2", "mem_core_manual_a", "mem_core_v1", "mem_core_old"]);
    assert.equal(page.button("換回這版").length, 2);
    page.button("換回這版")[0].props.onClick({ stopPropagation() { } });
    for (let i = 0; i < 5; i++) await tick();
    assert.deepEqual(page.restored, ["mem_core_v1"]);
    assert.equal(order(page)[0], "換回來的", "清單立刻更新");
});

test("畫面：全選只選看得到的；收起來時舊版不留在選取裡", async () => {
    const page = await screen(sample());
    const count = () => page.show().map(words).find(text => /^已選 \d+ 條$/.test(text));
    page.button("多選")[0].props.onClick();
    page.button("全選")[0].props.onClick();
    assert.equal(count(), "已選 2 條");
    page.toggle()!.props.onClick();
    page.button("全選")[0].props.onClick();
    assert.equal(count(), "已選 4 條");
    page.toggle()!.props.onClick();
    page.show();
    assert.equal(count(), "已選 2 條");
    // 搜尋時選到舊版，清掉搜尋後它看不到了，也不留在選取裡
    page.search("mem_core_v1");
    page.button("全選")[0].props.onClick();
    page.search("");
    page.show();
    assert.equal(count(), "已選 2 條");
});

test("畫面：沒有舊版就沒有那一行；搜尋直接列出符合的，順序一樣", async () => {
    assert.equal((await screen([version(1), manual("a", 2)].map(named))).toggle(), undefined);
    for (const tab of ["core", "long"]) {
        const page = await screen(sample(), tab);
        page.search("mem_core");
        assert.deepEqual(order(page), ["mem_core_v2", "mem_core_manual_a", "mem_core_v1", "mem_core_old"]);
        assert.equal(page.toggle(), undefined);
    }
});

test("角色卡歷史版本：目前這版排最上面，其他照新到舊", () => {
    const list = [{ version: 5 }, { version: 4 }, { version: 2 }];
    assert.deepEqual(currentVersionFirst(list, 2).map(item => item.version), [2, 5, 4]);
    assert.deepEqual(currentVersionFirst(list, 9).map(item => item.version), [5, 4, 2]);
    assert.deepEqual(list.map(item => item.version), [5, 4, 2]);
});

test("API 設定：使用中的向量模型排最上面，存的清單不動", async () => {
    const api = (id: string) => ({ id, name: id, provider: "Custom", apiKey: "k", baseUrl: "https://v.example.com/v1", defaultModel: `text-embedding-${id}` });
    saveApiConfigs([api("甲"), api("乙")] as never);
    saveBindingConfig({ globalDefaults: {}, characterBindings: [], embeddingApiConfigId: "乙" } as never);
    const file = "components/settings/api-settings.tsx";
    const page = mountFile(file, "ApiSettings", await realLibs(file, { "../phone-settings-app": { SettingsContext: { val: { setSubpageRightAction() { } } } } }), { window: globalThis.window });
    page.render(); await tick();
    const rows = page.render().filter(node => node.props.className === "menu-desc truncate").map(words);
    assert.deepEqual(rows, ["使用中，text-embedding-乙", "text-embedding-甲"]);
});

test("換回舊版：她後來更正過的，照樣標成以前的說法（再換一次也一樣）", async () => {
    saveUserIdentities([{ id: "u9", name: "小滿", gender: "女" } as never]);
    const bound = loadBindingConfig(); saveBindingConfig({ ...bound, globalDefaults: { ...bound.globalDefaults, userIdentityId: "u9" } });
    const { id, sid } = newChar();
    const old = core(`mem_core_${id}_1`, 1, { characterId: id, content: "小滿養了一隻狗叫豆豆。小滿和阿澈三月開始交往。", metadata: { coreVersion: 1 } });
    await saveMemoryEntry(old);
    await saveMemoryEntry(core(`mem_core_${id}_2`, 2, { characterId: id, content: "小滿和阿澈三月開始交往。", metadata: { coreVersion: 2 } }));
    for (const content of ["豆豆是貓啦 不是狗", "我在搭捷運"]) pushChatMessage({ sessionId: sid, role: "user", content, createdAt: new Date(Date.now() - 60_000).toISOString() } as never);
    const sent = async () => (await retrieveCoreMemoriesForPrompt(id, loadMemoryConfig())).filter(entry => entry.type === "core").map(entry => entry.content).join("\n");
    for (const from of [old.id, `mem_core_${id}_2`, "again"]) {
        const target = from === "again" ? (await loadMemoryEntries(id)).find(entry => entry.metadata?.restoredFrom === old.id)!.id : from;
        assert.equal((await restoreCoreVersion(id, target)).success, true);
        if (from !== `mem_core_${id}_2`) assert.match(await sent(), /豆豆（這是以前的說法；小滿後來說「豆豆是貓啦 不是狗」/);
        await new Promise(done => setTimeout(done, 5));
    }
});

// ── 換回舊版的三個洞：收回的不跟著回來、中間的大事自己補回來、安全的事留著 ──
const recent = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const coreV = (id: string, n: number, minutes: number, content: string, metadata: Record<string, unknown> = {}) =>
    core(`mem_core_${id}_${n}`, 1, { characterId: id, content, createdAt: recent(minutes), updatedAt: recent(minutes), metadata: { coreVersion: n, ...metadata } });
const active = async (id: string) => versions.versionedAutoCores(await cores(id))[0];
const pause = () => new Promise(done => setTimeout(done, 5));
const COG = JSON.stringify({ user_likes: ["她喜歡貓"] });
const reply = (text: string) => setModel(p => kind(p) === "core" ? text : COG);

async function retractedRun() {
    const { id } = newChar();
    const v1 = coreV(id, 1, 300, `${STAY}小滿其實偷偷辭掉了書店的工作。兩人約好每年一起看海。`), v2 = coreV(id, 2, 200, `${STAY}小滿其實偷偷辭掉了書店的工作。`);
    const only = coreV(id, 3, 150, "小滿其實偷偷辭掉了書店的工作。"), none = { ...coreV(id, 9, 400, `小滿其實偷偷辭掉了書店的工作。${STAY}`), metadata: {} };
    for (const entry of [v1, v2, only, none]) await saveMemoryEntry(entry);
    setLastCoreSummarizedTimestamp(id, recent(100));
    kvSet(CORE_RETRACTED_KEY, JSON.stringify({ [id]: [{ id: "r0", before: SECRET }] }));
    await put(id, `${id}_n`, "她考上研究所", { createdAt: recent(1) });
    return { id, v1, v2, only, none };
}
test("收回：核心和認知都整理完、名單清掉後，換回舊版也不會回來；別的一句都沒少，不多打 API，也不另存原文", async () => {
    const { id, v1, v2, only, none } = await retractedRun();
    reply("兩人在一起。她考上研究所。");
    assert.equal((await runCoreMemoryPipeline(id, "阿澈")).success, true);
    assert.equal(calls.length, 2); assert.deepEqual(coreRetracted(id), [], "名單清掉了");
    const now = await cores(id), text = (one: MemoryEntry) => now.find(entry => entry.id === one.id)?.content;
    assert.equal(text(v2), STAY); assert.equal(text(none), STAY, "沒有版本號的舊核心也清"); assert.equal(text(only), "");
    assert.ok(!text(v1) || text(v1) === `${STAY}兩人約好每年一起看海。`);
    assert.ok(!JSON.stringify(await cores(id)).includes("書店"));
    assert.equal((await restoreCoreVersion(id, v2.id)).success, true); assert.equal((await active(id)).content, STAY);
    const empty = await restoreCoreVersion(id, only.id); assert.equal(empty.success, false); assert.match(empty.error ?? "", /收回/);
});
test("收回：別的記憶也講到的，舊版照留", async () => {
    const { id, v2 } = await retractedRun();
    await put(id, `${id}_other`, "小滿其實偷偷辭掉了書店的工作", { createdAt: recent(500) });
    reply("兩人在一起。"); await runCoreMemoryPipeline(id, "阿澈");
    assert.equal((await cores(id)).find(entry => entry.id === v2.id)!.content, v2.content);
});
test("收回：清舊版清到一半失敗，名單留著，下次補清", async () => {
    const { id, v2, none } = await retractedRun(); reply("兩人在一起。");
    let n = 0; idbFaults.op = (action, row) => { if (action === "put" && row?.type === "core" && String(row.content).includes("紀念日") && ++n === 2) throw new Error("寫不進去"); };
    assert.equal((await runCoreMemoryPipeline(id, "阿澈")).success, true); idbFaults.op = undefined;
    assert.equal(n, 2, "真的壞在第二版"); assert.equal(coreRetracted(id).length, 1, "名單還在");
    // 這時候換回也不會帶回來
    assert.equal((await restoreCoreVersion(id, v2.id)).success, true); assert.ok(!(await active(id)).content.includes("書店"));
    await pause(); await put(id, `${id}_n2`, "她買了新沙發", { createdAt: new Date().toISOString() }); reply("兩人在一起。");
    assert.equal((await runCoreMemoryPipeline(id, "阿澈")).success, true);
    assert.deepEqual(coreRetracted(id), []); assert.ok(!JSON.stringify(await cores(id)).includes("書店"));
    assert.equal((await cores(id)).find(entry => entry.id === none.id)!.content, STAY);
});

/** 舊版寫到 300 分鐘前；之後 200 分鐘前同居、100 分鐘前整理過第二版 */
async function gapped(meta: Record<string, unknown> = {}) {
    const { id } = newChar({}, { autoBuildCoreEnabled: true, coreSummarizationInterval: 2 });
    const v1 = coreV(id, 1, 300, "兩人三月開始交往。", meta), v2 = coreV(id, 2, 100, "兩人三月開始交往，五月同居。");
    await saveMemoryEntry(v1); await saveMemoryEntry(v2);
    await put(id, `${id}_old`, "兩人三月開始交往", { createdAt: recent(400) });
    await put(id, `${id}_gap`, "小滿和阿澈五月搬進同一間房子同居", { createdAt: recent(200) });
    setLastCoreSummarizedTimestamp(id, recent(100));
    return { id, v1, v2 };
}
const later = async (id: string, name: string) => { await pause(); await put(id, `${id}_${name}`, `她今天去了${name}`, { createdAt: new Date().toISOString() }); };
test("換回後，中間的大事下次自動整理會讀到：次數照舊、不提早、API 一樣兩次，認知不重算", async () => {
    for (const meta of [{}, { coveredUntil: recent(300) }]) {
        const { id, v1 } = await gapped(meta);
        assert.equal((await restoreCoreVersion(id, v1.id)).success, true);
        setModel(() => "不該被叫到"); await later(id, "書店"); await maybeRunCoreMemoryPipeline(id, "阿澈");
        assert.equal(calls.length, 0, "還沒到次數");
        await later(id, "海邊"); const seen: Record<string, string> = {};
        setModel(p => { seen[kind(p)] = p; return kind(p) === "core" ? "兩人三月開始交往，五月同居。" : COG; });
        await maybeRunCoreMemoryPipeline(id, "阿澈");
        assert.deepEqual(calls.map(kind), ["core", "cog"]);
        assert.match(seen.core, /五月搬進同一間房子同居/); assert.match(seen.core, /海邊/); assert.ok(!seen.core.includes("- 兩人三月開始交往\n"), "更早的不重讀");
        assert.doesNotMatch(seen.cog, /五月搬進同一間房子同居/); assert.match(seen.cog, /海邊/);
        // 補完了，下一次不再重讀
        await later(id, "山上"); await later(id, "夜市"); setModel(p => { seen[kind(p)] = p; return kind(p) === "core" ? "核心" : COG; });
        await maybeRunCoreMemoryPipeline(id, "阿澈"); assert.equal(calls.length, 2); assert.doesNotMatch(seen.core, /五月搬進同一間房子同居/);
    }
});
test("換回後一次讀不完的：下次接著讀，一條都不跳過；認知照自己的進度走", async () => {
    const { id, v1 } = await gapped(); const long = "很長的經過".repeat(2000);
    for (let i = 0; i < 4; i++) await put(id, `${id}_big${i}`, `大事${i}號${long}`, { createdAt: recent(190 - i) });
    assert.equal((await restoreCoreVersion(id, v1.id)).success, true);
    const read = new Set<string>(), cog = new Set<string>();
    for (let round = 0; round < 4; round++) {
        await later(id, `地方${round}甲`); await later(id, `地方${round}乙`);
        setModel(p => { for (const hit of p.matchAll(/大事\d號|地方\d[甲乙]|同居/g)) (kind(p) === "core" ? read : cog).add(hit[0]); return kind(p) === "core" ? "兩人三月開始交往。" : COG; });
        await maybeRunCoreMemoryPipeline(id, "阿澈"); assert.equal(calls.length, 2, `第 ${round + 1} 次`);
    }
    for (const want of ["同居", "大事0號", "大事1號", "大事2號", "大事3號", ...[0, 1, 2, 3].flatMap(i => [`地方${i}甲`, `地方${i}乙`])]) assert.ok(read.has(want), want);
    assert.ok(![...cog].some(item => /大事|同居/.test(item))); assert.equal(cog.size, 8);
});

test("安全的事留著：不管用哪份提示詞都寫明；存著上一版預設的換成新的，她自己改過的不動", async () => {
    const LINE = /核心記憶只放關係、紀念日、重要里程碑，和會影響安全的事（過敏、不能吃的、身體狀況）/;
    assert.match(types.DEFAULT_CORE_MEMORY_PROMPT, LINE);
    for (const custom of ["", "你是一個核心記憶整理助手。把事情都寫下來：{{events}}"]) {
        const { id } = newChar({}, custom ? { coreMemoryPrompt: custom } : {}); await put(id, `${id}_lt`, "她考上研究所"); await saveMemoryEntry(coreV(id, 1, 50, "小滿對花生過敏。兩人在一起。"));
        let prompt = ""; setModel(p => { if (kind(p) === "core") { prompt = p; return "小滿對花生過敏。兩人在一起。"; } return "{}"; });
        await runCoreMemoryPipeline(id, "阿澈", { force: true });
        assert.match(prompt.slice(prompt.indexOf("【核心記憶放什麼】")), LINE); assert.match((await active(id)).content, /花生過敏/);
    }
    const previous = PAST_PROMPTS.filter(item => item.kind === "core" && /仍然成立的內容；被新[^\n]*\n\n不要寫進來的/.test(item.text)).at(-1)!.text;
    assert.match(previous, /- 目前核心記憶裡仍然成立的內容；被新記憶推翻的要改成最新狀態\n\n不要寫進來的/);
    assert.equal(migrateMemoryConfig({ configVersion: 2, coreMemoryPrompt: previous }).coreMemoryPrompt, types.DEFAULT_CORE_MEMORY_PROMPT);
    const own = `${previous}\n她自己加的一句`;
    assert.equal(migrateMemoryConfig({ configVersion: 2, coreMemoryPrompt: own }).coreMemoryPrompt, own);
});
test("畫面：清完變空的舊版不給換回，寫明原因", async () => {
    const page = await screen([version(1, { content: "" }), version(2, { content: "【mem_core_v2】" })]);
    page.toggle()!.props.onClick();
    assert.equal(page.button("換回這版").length, 0); assert.ok(page.show().some(node => words(node) === "這一版的內容都來自收回過的訊息"));
});
test("畫面：有收回記號的舊版看得到、沒有換回的按鈕，寫明原因", async () => {
    const page = await screen([version(1, { content: "第一版的內容", metadata: { coreVersion: 1, retractedSources: ["x"] } }), version(2, { content: "【mem_core_v2】" })]);
    page.toggle()!.props.onClick();
    assert.equal(page.button("換回這版").length, 0);
    assert.ok(page.show().some(node => words(node) === "這版有你收回過的內容，不能換回")); assert.ok(page.show().some(node => words(node).includes("第一版的內容")));
});
