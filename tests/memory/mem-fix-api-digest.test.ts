// 向量、重新評分、記憶 API、使用紀錄、消化、記憶庫頁的回歸測試
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import { localFn } from "./helpers/local-fn";
import { mount, tick } from "./helpers/mini-mount";
import { generateEmbedding, generateEmbeddings, resetEmbeddingArraySupport } from "../../lib/memory-embedding";
import { embeddingCache, embeddingInflight } from "../../lib/embedding-cache";
import { runRescore, loadRescoreRuns, writeRescoreRuns, type RescoreRun } from "../../lib/memory-rescore";
import { undoLastRescore } from "../../lib/memory-rescore-runner";
import { missingInMemoryApiForm, planMemoryApiSave } from "../../lib/memory-api-slots";
import { findMemoryUsageForMessage, recordMemoryUsage } from "../../lib/memory-usage-log";
import { buildTrace } from "../../lib/memory-recall-trace";
import { takeWithinBudget } from "../../lib/memory-rerank";
import { formatLongTermMemories, memoryDateLabel } from "../../lib/memory-injector";
import { retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { addLinks, linkKey, loadLinks } from "../../lib/memory-links";
import { scheduleLinkBackfill } from "../../lib/memory-link-backfill";
import { loadCrossAppItems, loadListenTogetherRecords, recordHotNewsRead, recordListenTogether } from "../../lib/cross-app-timeline";
import { loadDigestReports, maybeRunDigest, parseDigestOutput, runDigest, undoLastDigest } from "../../lib/memory-digest";
import * as db from "../../lib/memory-storage";
import { idbFaults } from "./helpers/fake-idb";
import * as prompts from "../../lib/memory-prompts";
import * as types from "../../lib/memory-types";
import * as rooms from "../../lib/memory-rooms";
import * as boxes from "../../lib/memory-boxes";
import * as dates from "../../lib/memory-date-edit";
import * as patch from "../../lib/memory-patch";
import * as how from "../../lib/memory-how-known";
import * as links from "../../lib/memory-links";

const DAY = 86_400_000, iso = (ms: number) => new Date(ms).toISOString();
const api = { id: "vec", provider: "Custom", baseUrl: "https://api.test/v1", defaultModel: "embedding-1", apiKey: "fake" } as never as import("../../lib/settings-types").ApiConfig;
const entry = (id: string, over: Partial<types.MemoryEntry> = {}): types.MemoryEntry => ({ id, characterId: "x", sourceApp: "chat", type: "long_term", content: id, importance: 0.5, createdAt: iso(Date.now() - 1000), updatedAt: iso(Date.now() - 1000), ...over });

test("向量：重複的只送一次、不收陣列時同時最多五筆而且不多送、編號重複不亂配、不是數字不收、網址不重複接", async () => {
    const real = globalThis.fetch;
    const serve = (reply: (input: string | string[], url: string) => unknown) => {
        embeddingCache.clear(); embeddingInflight.clear(); resetEmbeddingArraySupport();
        globalThis.fetch = (async (url: string, init: { body: string }) => { const out = await reply(JSON.parse(init.body).input, String(url)); return out instanceof Response ? out : Response.json(out); }) as never;
    };
    try {
        let sent: string[] = [];
        serve(input => { sent.push(...[input].flat()); return { data: [input].flat().map((_, index) => ({ index, embedding: [index + 1] })) }; });
        assert.deepEqual(await generateEmbeddings(["甲", "甲", "乙"], api), [[1], [1], [2]]);
        assert.deepEqual(sent, ["甲", "乙"]);

        let busy = 0, peak = 0; sent = []; let arrays = 0;
        serve(async input => {
            if (Array.isArray(input)) { arrays += 1; return new Response(null, { status: 415 }); }
            sent.push(input); peak = Math.max(peak, ++busy); await tick(); busy -= 1; return { data: [{ embedding: [1] }] };
        });
        assert.equal((await generateEmbeddings(Array.from({ length: 50 }, (_, i) => `項目${i}`), api))?.length, 50);
        assert.ok(peak <= 5 && arrays <= 5, `${peak}/${arrays}`);
        assert.equal(sent.length, 50);

        serve(() => ({ data: [{ index: 0, embedding: [1] }, { index: 0, embedding: [2] }] }));
        assert.equal(await generateEmbeddings(["甲", "乙"], api), null);
        serve(() => ({ data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }] }));
        assert.deepEqual(await generateEmbeddings(["甲", "乙"], api), [[1], [2]]);
        serve(() => ({ data: [{ embedding: [1] }, { embedding: [2] }] })); // 沒給編號的照順序
        assert.deepEqual(await generateEmbeddings(["甲", "乙"], api), [[1], [2]]);
        serve(() => ({ data: [{ embedding: [null, "錯"] }] }));
        await assert.rejects(generateEmbedding("甲", api, { throwOnError: true }));
        const urls: string[] = [];
        for (const baseUrl of ["https://api.test/v1", "https://api.test/v1/", "https://api.test/v1/embeddings", "https://api.test/v1/embeddings/"]) {
            serve((_, url) => { urls.push(url); return { data: [{ embedding: [1] }] }; });
            await generateEmbedding("甲", { ...api, baseUrl });
        }
        assert.deepEqual([...new Set(urls)], ["https://api.test/v1/embeddings"]);
    } finally { globalThis.fetch = real; }
});

test("重新評分：她等的時候改過的不蓋；沒存進去的不算、下次還能評；復原失敗備份還在", async () => {
    const old = entry("a", { importance: 1, metadata: { batchId: "b" } });
    const go = async (load: () => types.MemoryEntry[], save: (item: types.MemoryEntry) => unknown) => {
        let runs: RescoreRun[] = [];
        const result = await runRescore("阿澈", { load: async () => load(), call: async () => ({ content: '[{"id":"R1","importance":1}]' }), save: async item => save(item), runs: () => runs, writeRuns: async next => { runs = next; }, recall: {} });
        return { result, runs };
    };
    let reads = 0; const saved: types.MemoryEntry[] = [];
    await go(() => [reads++ ? { ...old, importance: 0.7 } : old], item => { saved.push(item); });
    assert.equal(saved.length, 0);
    const failed = await go(() => [old], () => false);
    assert.deepEqual([failed.result.changed, failed.result.failed, failed.runs.length], [0, 1, 0]);
    const fine = await go(() => [old], () => true);
    assert.deepEqual([fine.result, fine.runs[0].checked], [{ checked: 1, changed: 1, failedBatches: 0 }, ["a"]]);

    const { id } = newChar();
    await put(id, `${id}r`, "散步", { importance: 0, metadata: { batchId: "b" } });
    await writeRescoreRuns(id, [{ id: "r", at: iso(0), checked: [`${id}r`], items: [{ id: `${id}r`, importance: 1, after: { importance: 0 } }] }]);
    idbFaults.op = kind => { if (kind === "put") throw new Error("滿了"); };
    try { await undoLastRescore(id).catch(() => undefined); } finally { delete idbFaults.op; }
    assert.equal(loadRescoreRuns(id).length, 1);
    assert.deepEqual(await undoLastRescore(id), { status: "done", restored: 1 });
    assert.equal(loadRescoreRuns(id).length, 0);
});

test("記憶 API：測試時那組被刪掉就另存一組；還在的照用；沒有主機的網址先擋", () => {
    const form = { baseUrl: "https://api.test/v1", model: "embedding-1", apiKey: "" };
    const plan = (configs: typeof api[]) => planMemoryApiSave("embeddingApiConfigId", form, api, form.baseUrl, configs, {} as never, "new");
    assert.deepEqual([plan([]).config.id, plan([]).configs.map(item => item.id)], ["new", ["new"]]);
    assert.deepEqual([plan([api]).config.id, plan([api]).configs.length], ["vec", 1]);
    const check = (baseUrl: string) => missingInMemoryApiForm("embeddingApiConfigId", { ...form, baseUrl, apiKey: "k" }, null, "");
    for (const url of ["https:///", "https:///v1", "https://?a"]) assert.ok(check(url), url);
    for (const url of ["https://api.test/v1", "http://localhost:8080", "http://192.168.0.2:3000/v1"]) assert.equal(check(url), null, url);
});

test("使用紀錄：這次沒用到不指到上一輪；晚寫的舊紀錄不擋；預覽不切半個表情", () => {
    const now = Date.now(), at = (ms: number) => iso(now + ms);
    recordMemoryUsage("s1", "u", [], [], now);
    assert.equal(findMemoryUsageForMessage("s1", at(10), "u"), null); // 從來沒用過的不佔紀錄
    recordMemoryUsage("s1", "u", [entry("a")], [], now + 1000); recordMemoryUsage("s1", "u", [], [], now + 2000);
    assert.equal(findMemoryUsageForMessage("s1", at(1500), "u")?.items[0].id, "a");
    assert.deepEqual(findMemoryUsageForMessage("s1", at(3000), "u")?.items, []);
    recordMemoryUsage("s1", "u", [entry("old")], [], now - DAY);
    assert.deepEqual(findMemoryUsageForMessage("s1", at(3000), "u")?.items, []);
    recordMemoryUsage("s2", "u", [entry("c", { content: "字".repeat(59) + "😀" })], [], now);
    assert.equal(findMemoryUsageForMessage("s2", at(1), "u")?.items[0].preview, "字".repeat(59) + "…");
});

test("沒帶上的原因：字數放不下和條數滿了分得開，挑到的不變", () => {
    const ordered = [{ id: "a", content: "多字" }, { id: "b", content: "字" }, { id: "c", content: "字" }], picked = takeWithinBudget(ordered, 1, 5, text => text.length);
    assert.deepEqual(picked.map(item => item.id), ["b"]);
    assert.deepEqual(buildTrace({ ordered, picked, limit: 1, pool: 3, by: "time", budget: 5 }).left, [["a", 1, "budget"], ["c", 3, "limit"]]);
});

test("日期標籤：還沒到的不叫今天，今天和昨天照舊；補寫的信不提前知道改口", async () => {
    const now = Date.parse("2027-01-01T04:00:00Z"), label = (timeSpan: string) => memoryDateLabel(entry("a", { metadata: { origin: "import", timeSpan } }), now, "Asia/Taipei");
    assert.deepEqual(["2027-02-01", "2027-01-01", "2026-12-31"].map(day => label(`${day} ~ ${day}`)), ["2/1", "今天（1/1）", "昨天（2026/12/31）"]);
    const { id } = newChar({}, { vectorRecallEnabled: false }), asOf = Date.now() - 2 * DAY;
    await put(id, `${id}p`, "我記得她喜歡咖啡", { metadata: { past: { id: "c", at: iso(asOf + DAY), said: "以後改喝茶", kind: "change", scope: "now" } } });
    const text = async (at?: number) => formatLongTermMemories(await retrieveMemoriesForPrompt(id, "", db.loadMemoryConfig(), at ? { asOf: at } : undefined), at ? { now: at } : {});
    assert.doesNotMatch(await text(asOf), /以後改喝茶/);
    assert.match(await text(), /以後改喝茶/);
});

test("補建連結：等的時候新增的留著，連到已刪掉的照清", () => {
    let run: () => void = () => { };
    const gone = linkKey("a", "gone"), fresh = linkKey("a", "b");
    addLinks("lazy1", { [gone]: { t: "time", s: 0.5 } });
    scheduleLinkBackfill("lazy1", [entry("a")], { scheduler: fn => { run = () => fn(); } });
    addLinks("lazy1", { [fresh]: { t: "time", s: 0.5 } }); run();
    assert.deepEqual(Object.keys(loadLinks("lazy1")), [fresh]);
});

test("跨 App：同名不同歌手分開記、空白不記、未來和整理過的不拿、同一刻兩則新聞編號不同", () => {
    const now = Date.now();
    for (const artist of ["甲", "乙", "乙", undefined]) recordListenTogether("duo", { title: "同名", artist }, iso(now));
    recordListenTogether("duo", { title: " \n " }, iso(now));
    assert.equal(loadListenTogetherRecords("duo").length, 2);
    recordHotNewsRead({ link: "a", title: "一" }, iso(now)); recordHotNewsRead({ link: "b", title: "二" }, iso(now)); recordHotNewsRead({ link: "c", title: "三" }, iso(now + DAY));
    const read = (afterTimestamp?: string) => loadCrossAppItems("u", { nowMs: now + 5, userName: "我", enabled: { hotnews: true }, afterTimestamp }).map(item => item.id);
    assert.deepEqual(read().sort(), [`hotnews_${iso(now)}`, `hotnews_${iso(now)}_b`]);
    assert.equal(read(iso(now - 1)).length, 2);
    assert.deepEqual(read(iso(now)), []);
});

const material = async (cfg: Record<string, unknown> = {}) => {
    const { id } = newChar({}, { vectorRecallEnabled: false, ...cfg });
    await put(id, `${id}a`, "看月亮", { metadata: { room: "recent" } }); await put(id, `${id}b`, "買書", { metadata: { room: "recent" } });
    return id;
};
test("消化：等的時候刪掉的事不進紀錄，沒刪的照寫", async () => {
    const id = await material();
    await put(id, `${id}x`, "私人秘密", { importance: 0.9, metadata: { room: "unresolved", unresolvedState: "open" } });
    await put(id, `${id}y`, "擔心考試", { importance: 0.5, metadata: { room: "unresolved", unresolvedState: "open" } });
    setModel(async () => { await db.deleteMemoryEntry(`${id}x`); return JSON.stringify({ unresolved: [{ id: "A1", action: "resolve" }, { id: "A2", action: "deepen" }, { id: "A2", action: "deepen" }], causes: [["E1", "E2"]] }); });
    assert.equal((await runDigest(id, "阿澈", { force: true })).success, true);
    assert.deepEqual(loadDigestReports(id)[0].changes, ["更放不下：擔心考試", "看出 1 組前因後果"]);
    assert.equal((await db.loadMemoryEntries(id)).find(item => item.id === `${id}y`)?.metadata?.deepenCount, 1);
});
test("消化：復原後手動可以再消化、因果一起退回；自動的不會因為復原就多跑", async () => {
    const id = await material({ digestEnabled: true }), key = linkKey(`${id}a`, `${id}b`), reply = () => JSON.stringify({ worry: [{ content: "怕下雨", from: ["E1"] }], causes: [["E1", "E2"]] });
    for (let i = 0; i < 12; i++) await put(id, `${id}m${i}`, `第 ${i} 天散步`, { createdAt: iso(Date.now() - 2 * DAY + i), metadata: { room: "recent" } });
    addLinks(id, { [key]: { t: "time", s: 0.4 } });
    setModel(reply);
    assert.equal((await runDigest(id, "阿澈", { force: true })).success, true);
    assert.equal(loadLinks(id)[key].t, "cause");
    assert.equal((await undoLastDigest(id)).success, true);
    assert.deepEqual(loadLinks(id)[key], { t: "time", s: 0.4 });
    calls.length = 0;
    await maybeRunDigest(id, "阿澈");
    assert.equal(calls.length, 0);
    assert.equal((await runDigest(id, "阿澈", { force: true })).success, true);
    assert.ok((await db.loadMemoryEntries(id)).some(item => item.content === "怕下雨"));
});
test("消化：錯誤訊息不算成功、沒有出處不新增、物件不當成字；有出處的照新增", async () => {
    const id = await material(), go = async (reply: unknown) => { setModel(() => JSON.stringify(reply)); return (await runDigest(id, "阿澈", { force: true })).success; };
    const has = async (text: string) => (await db.loadMemoryEntries(id)).some(item => item.content === text);
    assert.equal(await go({ error: "offline" }), false);
    assert.equal(await go({ worry: [{ content: "她要離開", from: ["E42"] }, { content: "怕她著涼", from: ["E1"] }] }), true);
    assert.deepEqual([await has("她要離開"), await has("怕她著涼")], [false, true]);
    assert.deepEqual(parseDigestOutput('{"worry":[{"content":{}},{"content":"怕冷","tags":[{},"天氣"]}]}')?.worry.map(item => [item.content, item.tags]), [["怕冷", ["天氣"]]]);
    assert.ok(parseDigestOutput("{}"));
});

const timeline = "components/memory/memory-timeline.tsx";
test("時間線：是不是自己說的看紀錄不比名字；名字帶冒號切對；跨時區照實際時刻分段；摘錄不切半個表情", () => {
    const read = localFn(timeline, "readEntry", { splitInner: (message: string) => ({ message }) });
    const group = { sourceApp: "chat", sourceDetail: "group", content: "[群聊「同事」 1/1 09:00] 阿禾: 下班" }, direct = { sourceApp: "chat", content: "[私聊 1/1 09:00] 舊名: 下班" };
    assert.equal(read(group, "阿禾").isUser, false);
    assert.deepEqual([read({ ...group, byUser: true }, "阿禾").isUser, read({ ...direct, byUser: true }, "新名").isUser, read(direct, "舊名").isUser], [true, true, false]);
    assert.deepEqual([read(direct, "x").sender, read(direct, "x").message], ["舊名", "下班"]);
    const odd = { sourceApp: "chat", content: "[私聊] 小名: 阿禾: 下班: 回家" };
    for (const got of [read({ ...odd, byUser: true }, "小名: 阿禾"), read(odd, "我", ["小名: 阿禾"])]) assert.deepEqual([got.sender, got.message], ["小名: 阿禾", "下班: 回家"]);
    const buildCluster = localFn(timeline, "buildCluster", { withoutStickerTags: (text: string) => text }), cluster = localFn(timeline, "clusterByTimeGap", { buildCluster, CLUSTER_GAP_MS: 1_800_000 });
    const said = (timestamp: string, message = "好") => ({ id: timestamp, timestamp, message, type: "chat" });
    assert.deepEqual(cluster([said("2026-12-31T23:59:00-08:00"), said("2027-01-01T00:01:00+00:00")]).map((item: { id: string }) => item.id), ["2026-12-31T23:59:00-08:00", "2027-01-01T00:01:00+00:00"]);
    assert.equal(buildCluster([said("2026-12-01", "字".repeat(34) + "😀好")]).excerpts[0], "字".repeat(34) + "...");
});

function bank(options: { original?: Record<string, unknown>; current?: Record<string, unknown>; load?: (id: string) => Promise<unknown[]>; props?: Record<string, unknown> } = {}) {
    const original = entry("m", { content: "初稿", createdAt: "2026-05-05T00:00:00.000Z", importance: 0.61, metadata: {}, ...options.original });
    const page = { characters: [{ id: "a", name: "甲" }, { id: "b", name: "乙" }], picked: [] as string[], notices: [] as string[], saved: [] as types.MemoryEntry[], config: { ...types.DEFAULT_MEMORY_CONFIG, vectorRecallEnabled: false }, props: { selectedCharId: "a", openTab: "long", view: "detail", ...options.props } as Record<string, unknown> };
    const draw = mount("components/memory/memory-bank-page.tsx", "MemoryBankPage", {
        "@/lib/memory-storage": {
            loadMemoryConfig: () => page.config, saveMemoryConfig: (next: typeof page.config) => { page.config = next; }, getAllCharacterIdsWithMemories: async () => [], getSummaryDoneAt: () => null, getLastSummarizedTimestamp: () => null, getLastCoreSummarizedTimestamp: () => null,
            loadMemoryEntriesByType: async (id: string, type: string) => type !== "long_term" ? [] : options.load ? options.load(id) : [original],
            saveMemoryEntry: async (item: types.MemoryEntry) => { page.saved.push(item); return true; },
            patchMemoryEntry: async (_: string, change: (item: types.MemoryEntry) => types.MemoryEntry) => { const next = change({ ...original, ...options.current } as types.MemoryEntry); page.saved.push(next); return next; },
        },
        "@/lib/memory-types": types, "@/lib/memory-prompts": prompts, "@/lib/memory-rooms": rooms, "@/lib/memory-date-edit": dates, "@/lib/memory-links": links, "@/lib/memory-boxes": boxes, "@/lib/memory-how-known": how, "@/lib/memory-patch": patch,
        "@/lib/character-storage": { loadCharacters: () => page.characters }, "@/lib/character-view": { visibleCharacters: (_: unknown, items: unknown[]) => items }, "@/lib/ui-accent-colors": { BINDING_ACCENTS: {} },
        "./embedding-api-row": { useEmbeddingSetup: () => ({ setup: null }) }, "@/lib/short-term-assembler": { loadNativeTimeline: () => [], filterTimelineByAllowedSources: () => [] }, "@/lib/memory-timeline-text": { withOldInnerThoughts: () => [] },
        "@/lib/chat-storage": { hydrateChatStorage: async () => { }, loadChatSessions: () => [] }, "@/lib/memory-dynamics": { loadRecallStats: () => ({}) }, "@/lib/character-time": { normalizeTimeZone: () => undefined, getSystemTimeZone: () => "Asia/Taipei" },
        "@/lib/memory-digest": { lastDigestRun: () => null, loadDigestReports: () => [], isDigestEntry: () => false }, "./memory-room-grid": { countByRoom: () => ({}), MemoryShowAll: "all" },
    });
    const show = () => draw({ ...page.props, onNotice: (text: string) => page.notices.push(text), onSelectChar: (id: string) => page.picked.push(id) });
    const find = (key: string, wanted: unknown) => show().find(node => node.props[key] === wanted)!.props;
    const open = async () => { show(); await tick(); show(); show().find(node => node.type === "all")!.props.onClick(); };
    const edit = async () => { await open(); find("title", "編輯").onClick({ stopPropagation() { } }); };
    const type = (value: string) => show().find(node => node.type === "textarea")!.props.onChange({ target: { value } });
    return { page, original, show, find, open, edit, type, save: () => find("children", "儲存記憶").onClick() };
}
test("編輯記憶：只寫有動的欄位；有動的照新的", async () => {
    const until = iso(Date.now() + 300_000);
    const one = bank({ original: { metadata: { pinnedUntil: until }, tags: ["舊"] }, current: { tags: ["舊", "背景加的"], importance: 0.8, category: "promise" } });
    await one.edit(); one.type("改字"); await one.save();
    const [saved] = one.page.saved;
    assert.deepEqual([saved.content, saved.importance, saved.tags, saved.category, saved.metadata?.pinnedUntil], ["改字", 0.8, ["舊", "背景加的"], "promise", until]);
    const two = bank({ original: { tags: ["舊"], category: "promise" } });
    await two.edit();
    const pick = (label: number, value: string) => two.show().filter(node => node.type === "select")[label].props.onChange({ target: { value } });
    pick(0, "5"); pick(1, ""); pick(3, "7"); two.show().find(node => node.props.value === "舊")!.props.onChange({ target: { value: "" } });
    await two.save();
    const next = two.page.saved[0];
    assert.deepEqual([next.importance, next.category, next.tags], [1, undefined, undefined]);
    assert.ok(Date.parse(String(next.metadata?.pinnedUntil)) > Date.now() + 6 * DAY);
});
test("編輯記憶：清空日期會提醒不存；連按兩次只存一次", async () => {
    const one = bank();
    await one.edit(); one.find("type", "date").onChange({ target: { value: "" } }); await one.save();
    assert.equal(one.page.saved.length, 0); assert.match(one.page.notices[0], /日期/);
    one.find("type", "date").onChange({ target: { value: "2026-05-06" } });
    const buttons = one.show().filter(node => node.props.onClick?.name === "handleSaveManualMemory");
    await Promise.all(buttons.map(node => node.props.onClick()));
    assert.equal(one.page.saved.length, 1); assert.match(String(one.page.saved[0].metadata?.timeSpan), /2026-05-06/);
});
test("切換角色：晚到的舊資料不放上來；切走再切回照樣看得到；選到已刪除的會提醒", async () => {
    const waits: Record<string, () => void> = {}, hold = new Promise<void>(resolve => { waits.a = resolve; });
    let first = true;
    const one = bank({ load: async id => { if (id === "a" && first) { first = false; await hold; } return [entry(id, { content: id === "a" ? "甲的密語" : "乙的事情" })]; } });
    const words = () => one.show().map(node => node.props.children).filter(text => typeof text === "string");
    one.show(); await tick(); one.page.props.selectedCharId = "b"; await one.open(); waits.a(); await tick();
    assert.ok(words().includes("乙的事情") && !words().includes("甲的密語"));
    one.page.props.selectedCharId = "a"; await one.open();
    assert.ok(words().includes("甲的密語") && !words().includes("乙的事情"));

    const list = bank({ props: { view: "list" } });
    list.show(); await tick(); list.find("className", "ui-chip").onClick();
    list.find("className", "ui-btn ui-btn-primary").onClick(); assert.deepEqual(list.page.picked, ["a"]);
    list.page.characters.shift(); list.find("className", "ui-btn ui-btn-primary").onClick();
    assert.equal(list.page.picked.length, 1); assert.match(list.page.notices[0], /重新選/);
});
test("提示詞空白不存，改過的照存", async () => {
    const one = bank({ props: { view: "settings", selectedCharId: undefined } });
    one.show(); await tick();
    one.show().filter(node => node.props.className === "menu-item settings-row settings-row-link").at(-1)!.props.onClick();
    const save = () => one.show().find(node => node.props.onClick?.name === "handleSavePrompt")!.props.onClick();
    const before = one.page.config.summarizationPrompt;
    one.type("  \n"); save(); assert.equal(one.page.config.summarizationPrompt, before); assert.match(one.page.notices[0], /不能是空的/);
    one.type("自己寫的"); save(); assert.equal(one.page.config.summarizationPrompt, "自己寫的");
});
test("用到的記憶：讀不到不寫成已刪除，可以再試；真的刪掉的照寫", async () => {
    let broken = true;
    const draw = mount("components/memory/memory-usage-sheet.tsx", "MemoryUsageSheet", { "@/lib/memory-storage": { loadMemoryEntries: async () => { if (broken) throw new Error("讀不到"); return []; } }, "@/lib/memory-usage-log": { isEditableUsageItem: () => true } });
    const show = () => draw({ record: { id: "r", at: 0, characterId: "u", items: [{ type: "long_term", id: "a", preview: "賞月" }] } }), has = (text: string) => show().some(node => node.props.children === text);
    show(); await tick(); assert.equal(has("已刪除"), false);
    broken = false; show().find(node => node.props.children === "再試一次")!.props.onClick(); show(); await tick();
    assert.equal(has("已刪除"), true); assert.equal(has("再試一次"), false);
});
