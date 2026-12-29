// 冒險大廳、地圖存檔與地圖畫面：刪掉的不回來、兩個分頁不互相蓋、不送錯人也不多打 API。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { mountFile } from "./helpers/mount-file";
import { tick } from "./helpers/mini-mount";
import * as durable from "../../lib/durable-table";
import * as timeOrder from "../../lib/time-order";
import * as clip from "../../lib/clip-text";
import * as assembler from "../../lib/llm-prompt-assembler";
import * as compat from "../../lib/map-prompt-compat";
import * as kv from "../../lib/kv-db";
import * as ink from "../../lib/map-ink";
import * as labels from "../../lib/map-label-layout";

/* eslint-disable @typescript-eslint/no-explicit-any */

// ── 兩個分頁共用一份資料的最小資料庫 ──

const disks = new Map<string, Record<string, Map<string, any>>>();
const rows = (db: string, table: string) => ((disks.get(db) ?? disks.set(db, {}).get(db)!)[table] ??= new Map<string, any>());

function fakeDexie(db: string) {
    return class {
        name = db;
        private cache: Record<string, any> = {};
        version() { return { stores: (schema: Record<string, string>) => { for (const name of Object.keys(schema)) (this as any)[name] = this.table(name); } }; }
        table(name: string) {
            const data = () => rows(db, name);
            return this.cache[name] ??= {
                name,
                toArray: async () => [...data().values()].map(v => structuredClone(v)),
                get: async (id: string) => structuredClone(data().get(id)),
                put: async (v: any) => { data().set(v.id, structuredClone(v)); },
                bulkPut: async (list: any[]) => { for (const v of list) data().set(v.id, structuredClone(v)); },
                bulkDelete: async (ids: string[]) => { for (const id of ids) data().delete(id); },
                where: (field: string) => ({ equals: (value: string) => ({ delete: async () => { for (const [id, v] of data()) if (v[field] === value) data().delete(id); } }) }),
            };
        }
        async transaction(_mode: string, _table: unknown, work: () => Promise<unknown>) { return work(); }
        close() { }
    };
}

const settle = async () => { for (let i = 0; i < 5; i++) await tick(); await durable.waitForWrites(); };

/** 一個分頁；hold＝整庫讀完先不套用，等 release */
function tab(db: string, hold = false) {
    let release = () => { }, read = () => { };
    const gate = new Promise<void>(done => { release = done; }), got = new Promise<void>(done => { read = done; });
    let reads = 0;
    const imports: Record<string, unknown> = {
        dexie: { default: fakeDexie(db) }, "./time-order": timeOrder, "./llm-prompt-assembler": assembler, "./map-prompt-compat": compat, "./kv-db": kv,
        "./durable-table": { ...durable, readWithReopen: async (_db: unknown, work: () => Promise<unknown>) => { reads++; const value = await work(); read(); if (hold) await gate; return value; } },
        "./bilingual-prompt-defaults": {},
    };
    const js = ts.transpileModule(readFileSync("lib/map-storage.ts", "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const out: any = {};
    Function("exports", "require", js)(out, (id: string) => imports[id] ?? {});
    return Object.assign(out as typeof import("../../lib/map-storage"), { release: () => release(), got, reads: () => reads, ready: () => out.hydrateMapStorage() as Promise<void> });
}

const world = (id: string, more: Record<string, unknown> = {}) => ({ id, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", ...more }) as any;
async function seeded(db: string, id = "w") {
    const a = tab(db);
    await a.ready();
    a.saveMapWorld(world(id));
    const save = a.addAgentToSave(a.createInitialSave(id, "a"), "甲", "");
    a.saveGame(save);
    await settle();
    return { a, save };
}

test("存檔：慢讀不蓋掉剛寫的、不讓刪掉的回來；平常照常讀回", async () => {
    const slow = tab("slow", true);
    await slow.got;
    slow.saveMapWorld(world("新"));
    slow.release();
    await settle();
    assert.ok(slow.getMapWorld("新"));

    const { a, save } = await seeded("late");
    const b = tab("late", true);
    await b.got;
    assert.equal(a.getLatestSave("w")!.id, save.id);
    a.deleteMapWorld("w");
    await settle();
    b.release();
    await settle();
    assert.equal(b.getMapWorld("w"), null);
    assert.equal(b.getLatestSave("w"), null);
});

test("存檔：另一個分頁刪掉的世界不再出現、晚寫也不存回去，再進不整庫重讀", async () => {
    const { a, save } = await seeded("two");
    const b = tab("two");
    await b.ready();
    assert.ok(b.getMapWorld("w"));
    a.deleteMapWorld("w");
    await settle();
    await b.ready();
    assert.equal(b.reads(), 1);
    assert.equal(b.getMapWorld("w"), null);
    b.saveGame({ ...save, hp: 70 });
    b.saveMapWorld(world("w"));
    await settle();
    assert.equal(rows("two", "worlds").size, 0);
    assert.equal(rows("two", "saves").size, 0);
    // 對照：別的世界照常存
    b.saveMapWorld(world("另一個"));
    await settle();
    assert.ok(rows("two", "worlds").has("另一個"));
});

test("存檔：舊分頁只套上自己改過的欄位，完成的世界不被標成失敗；只有一頁時整筆照存", async () => {
    const { a, save } = await seeded("merge");
    a.saveMapWorld(world("gen", { status: "generating" }));
    await settle();
    const b = tab("merge");
    await b.ready();
    a.saveGame({ ...save, mainQuestStage: 2 });
    a.saveMapWorld(world("gen", { renderedMap: "畫好了" }));
    await settle();
    b.saveGame({ ...b.getLatestSave("w")!, hp: 70 });
    b.saveMapWorld({ ...b.getMapWorld("gen")!, status: "failed" });
    await settle();
    const stored = rows("merge", "saves").get(save.id);
    assert.deepEqual([stored.hp, stored.mainQuestStage], [70, 2]);
    assert.equal(rows("merge", "worlds").get("gen").status, undefined);
    assert.equal(b.getMapWorld("gen")!.status, undefined);

    const { a: solo, save: mine } = await seeded("solo");
    const next = { ...mine, hp: 10, checkpoint: "點" };
    solo.saveGame(next);
    solo.saveGame({ ...next, checkpoint: undefined, hp: 90 });
    await settle();
    assert.deepEqual([rows("solo", "saves").get(mine.id).hp, rows("solo", "saves").get(mine.id).checkpoint], [90, undefined]);
});

test("存檔：刪世界一併清掉字型與版面，別的世界保留", async () => {
    const { a } = await seeded("fonts", "刪");
    a.saveWorldTheme("刪", { customFont: "字型甲", fontScale: 1.4 });
    a.saveWorldTheme("留", { customFont: "字型乙" });
    await settle();
    // 寫入排在刪除後面的字型（IDB 那一步）不能再冒出來
    rows("fonts", "themeBlobs").set("theme_blob_刪", { id: "theme_blob_刪", worldId: "刪", customFont: "字型甲" });
    a.deleteMapWorld("刪");
    await settle();
    assert.deepEqual(a.loadWorldTheme("刪"), { customFont: undefined });
    assert.deepEqual([...rows("fonts", "themeBlobs").values()].map(v => v.worldId).filter(id => id === "刪"), []);
    assert.equal(a.loadWorldTheme("留").customFont, "字型乙");
});

test("存檔：時間照實際時刻排，同一時刻後存的在前", async () => {
    const { a, save } = await seeded("time");
    a.saveMapWorld(world("早", { updatedAt: "2027-01-01T00:30:00+08:00" }));
    a.saveMapWorld(world("晚", { updatedAt: "2026-12-31T17:00:00Z" }));
    assert.equal(a.loadMapWorlds()[0].id, "晚");
    a.saveAdventureSummary("w", { text: "港口", timestamp: "2026-02-28T17:10:00Z", journalCount: 1 });
    assert.equal(a.loadMapProjectionEntries("甲", { afterTimestamp: "2026-03-01T01:00:00+08:00" }).length, 1);
    assert.equal(a.loadMapProjectionEntries("甲", { afterTimestamp: "2026-02-28T17:10:00Z" }).length, 0);
    a.saveGame({ ...save, id: "同時" });
    assert.equal(a.getLatestSave("w")!.id, "同時");
});

// ── 大廳 ──

const LAND = { features: [{ geometry: { type: "Polygon", coordinates: [Array.from({ length: 30 }, (_, i) => [i, i % 3])] } }] };
const skeleton = { world: { name: "城", lore: "霧" }, mapInput: {} };
const rendered = { l1Nodes: [{ id: "a", nameCn: "城" }], l2Nodes: [], l3Nodes: [] };

function lobby() {
    const worlds = new Map<string, any>(), saves = new Map<string, any>(), ticks: Array<() => void> = [];
    const state = {
        people: [{ id: "A", name: "甲" }, { id: "B", name: "乙" }], hidden: [] as string[],
        geo: async (): Promise<any> => ({ ok: true, json: async () => LAND }), calls: [] as any[][], summary: { interval: 20, prompt: "" },
    };
    const page = mountFile("components/map/map-lobby.tsx", "MapLobby", {
        "@/lib/map-storage": {
            hydrateMapStorage: async () => { }, loadMapWorlds: () => [...worlds.values()], getMapWorld: (id: string) => worlds.get(id) ?? null,
            saveMapWorld: (w: any) => worlds.set(w.id, w), deleteMapWorld: (id: string) => worlds.delete(id), generateWorldId: () => `w${worlds.size}`,
            loadSavesForWorld: (id: string) => saves.has(id) ? [saves.get(id)] : [], saveGame: (s: any) => saves.set(s.worldId, s),
            createInitialSave: (worldId: string) => ({ worldId, agents: [], journal: [{}], currentNodeId: "a", gameDay: 1 }), addAgentToSave: (s: any, id: string) => ({ ...s, agents: [...s.agents, id] }),
            loadDMPrompts: () => ({ scene: "自訂場景", resolve: "", worldGen: "", ending: "" }), loadDMTokenConfig: () => ({}), loadAdventureSummaryConfig: () => state.summary,
            loadAdventureInteractionConfig: () => ({}), DEFAULT_ADVENTURE_INTERACTION_CONFIG: {},
        },
        "@/lib/map-rpg-engine": { generateWorldSkeleton: async (...args: any[]) => { state.calls.push(args); return skeleton; }, DEFAULT_ADVENTURE_SUMMARY_PROMPT: "預設總結", DEFAULT_DM_SCENE_PROMPT: "預設場景" },
        "@/lib/map-engine": { generateMap: () => rendered },
        "@/lib/character-storage": { loadCharacters: () => state.people },
        "@/lib/gone": { isCharacterGone: () => false }, "@/lib/clip-text": clip,
        "@/components/ui/use-character-view": { useVisibleCharacters: () => state.people.filter(p => !state.hidden.includes(p.id)) },
        "@/lib/settings-storage": {
            loadApiConfigs: () => ["global", "A-chat", "B-adventure"].map(id => ({ id, apiKey: "k" })), loadBindingConfig: () => ({}),
            resolveBinding: (_: unknown, id: string | undefined, app: string) => ({ apiConfigId: app === "chat" ? "A-chat" : id === "B" ? "B-adventure" : "global" }),
        },
        "@/lib/generation-runs": { runGenerationOnce: (_: string, work: () => Promise<unknown>) => work(), isGenerationRunning: () => false, claimAcrossTabs: async () => null },
        "./map-renderer": { goalOf: () => undefined },
    }, { fetch: () => state.geo(), setInterval: (fn: () => void) => { ticks.push(fn); return fn; }, clearInterval: (fn: () => void) => { ticks.splice(ticks.indexOf(fn), 1); } });
    // 右上角的按鈕放在 PageShell 的屬性裡
    const draw = () => page.render({ onClose: () => { }, onStartGame: () => { } }).flatMap(n => n.props.rightAction ? [n, ...[n.props.rightAction.props.children].flat().filter(Boolean)] : [n]) as any[];
    const find = (test: (n: any) => boolean) => draw().find(test)!.props;
    const label = (name: string) => find(n => n.props["aria-label"] === name);
    const button = (name: string) => find(n => n.type === "button" && [n.props.children].flat(3).some((c: any) => c === name || c?.props?.children === name));
    const open = () => { label("建立冒險世界").onClick(); draw(); };
    const create = (text: string) => { open(); find(n => n.type === "textarea").onChange({ target: { value: text } }); draw(); };
    const submit = async () => { await find(n => n.props.className === "adv-main").onClick(); draw(); };
    draw();
    return { state, worlds, saves, ticks, draw, find, label, button, create, open, submit };
}

test("大廳：只帶同行者的冒險綁定，獨行用全域；隱藏與刪掉的不送也不建隊", async () => {
    const solo = lobby();
    solo.state.hidden = ["A"];
    solo.create("小屋");
    await solo.submit();
    assert.equal(solo.state.calls[0][2].id, "global");

    const one = lobby();
    one.create("小屋");
    one.button("乙").onClick();
    await one.submit();
    assert.deepEqual([one.state.calls[0][2].id, one.state.calls[0][1]], ["B-adventure", ["乙"]]);
    assert.deepEqual([...one.saves.values()][0].agents, ["B"]);
    // 下一次建立是空白表單
    one.open();
    assert.equal(one.find(n => n.type === "textarea").value, "");

    for (const gone of ["刪除", "隱藏"]) {
        const r = lobby();
        r.create("小屋");
        r.button("甲").onClick();
        r.button("乙").onClick();
        if (gone === "隱藏") r.state.hidden = ["B"];
        else r.state.geo = async () => { r.state.people = r.state.people.slice(0, 1); return { ok: true, json: async () => LAND }; };
        await r.submit();
        assert.deepEqual(r.state.calls[0][1], ["甲"], gone);
        assert.deepEqual([...r.saves.values()][0].agents, ["A"], gone);
    }
});

test("大廳：下載時刪掉世界、地圖沒有地形都不叫模型；失敗時表單放回去", async () => {
    const r = lobby();
    r.state.geo = async () => { r.worlds.clear(); return { ok: true, json: async () => LAND }; };
    r.create("小屋");
    await r.submit();
    assert.deepEqual([r.state.calls.length, r.worlds.size], [0, 0]);

    const empty = lobby();
    empty.state.geo = async () => ({ ok: true, json: async () => ({ features: [] }) });
    empty.create(" " + "天".repeat(18) + "🌸 ");
    await empty.submit();
    assert.equal(empty.state.calls.length, 0);
    const failed = [...empty.worlds.values()][0];
    assert.equal(failed.status, "failed");
    assert.ok(failed.skeleton.world.name.isWellFormed());
    empty.open();
    assert.equal(empty.find(n => n.type === "textarea").value, failed.skeleton.world.lore);
});

test("大廳：世界清掉、換掉、有新進度都會重畫", async () => {
    const r = lobby();
    const title = () => r.draw().find(n => n.type === "h2")!.props.children;
    const run = () => { r.draw(); for (const fn of [...r.ticks]) fn(); r.draw(); };
    const made = (name: string, updatedAt: string) => ({ id: name, updatedAt, skeleton: { world: { name, lore: "" } }, renderedMap: rendered });
    r.worlds.set("甲地", made("甲地", "2026-02-01T00:00:00Z"));
    r.worlds.set("乙地", made("乙地", "2026-01-01T00:00:00Z"));
    run();
    assert.equal(title(), "甲地");
    r.saves.set("乙地", { worldId: "乙地", timestamp: "2026-03-01T00:00:00Z", gameDay: 1, currentNodeId: "a" });
    run();
    assert.equal(title(), "乙地");
    r.worlds.clear();
    run();
    assert.equal(title(), "還沒有冒險世界");
});

test("大廳設定：沒展開不重置、清空不馬上填回、重開讀存著的值", async () => {
    const r = lobby();
    const openSettings = () => { r.label("冒險設定").onClick(); r.draw(); };
    openSettings();
    assert.equal(r.button("重置目前提示詞").disabled, true);
    r.button("總結提示詞").onClick();
    assert.equal(r.label("總結提示詞").value, "預設總結");
    r.label("總結提示詞").onChange({ target: { value: "" } });
    assert.equal(r.label("總結提示詞").value, "");
    r.button("重置目前提示詞").onClick();
    assert.equal(r.label("總結提示詞").value, "預設總結");
    r.label("自動總結間隔").onChange({ target: { value: "5" } });
    r.state.summary = { interval: 0, prompt: "" };
    // 返回大廳（沒按儲存）再打開
    r.find(n => !!n.props.onBack).onBack();
    r.draw();
    openSettings();
    assert.equal(r.label("自動總結間隔").value, 0);
});

// ── 地圖畫面 ──

test("地圖：點擊範圍重疊時算最近的地點；表情名字不切半", () => {
    const view = mountFile("components/map/map-ink-art.tsx", "InkMap", { "@/lib/map-ink": ink, "@/lib/map-label-layout": labels, "@/lib/map-ink-stamps": { INK_STAMPS: {} } });
    let picked = "";
    const props = {
        world: { id: "w", createdAt: "x", renderedMap: { gridWidth: 10, gridHeight: 10, scale: 10, l1Nodes: [{ id: "here", x: 50, y: 50, nameCn: "城" }], l2Nodes: [], l3Nodes: [{ name: "屋", x: 80, y: 50 }], trunkRoutes: [], branchL2Routes: [], branchL3Routes: [] }, skeleton: { mapInput: { regions: [] } } },
        view: { cx: 50, cy: 50, k: 1 }, frame: { w: 100, h: 100, text: 1 }, currentNodeId: "here", detail: "full", label: "圖", people: [{ nodeId: "here", name: "🌸桃" }], onNodeClick: (id: string) => { picked = id; },
    };
    const nodes = view.render(props);
    const spots = nodes.filter(n => n.type === "g" && n.props.className === "ink-spot");
    const svg = { ownerSVGElement: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) } };
    // 最上層是小屋；手指在所在地中心
    const tap = (x: number) => spots.at(-1)!.props.onClick({ clientX: x, clientY: 50, currentTarget: svg });
    tap(50);
    assert.equal(picked, "here");
    tap(80);
    assert.equal(picked, "l3_0");
    assert.equal(nodes.find(n => n.props.className === "ink-initial")!.props.children, "🌸");
});

test("地圖：只改字級也重量一次", () => {
    const watched: Array<() => void> = [];
    let scale = "1";
    const frame = mountFile("components/map/map-ink-art.tsx", "useInkFrame", {}, {
        ResizeObserver: class { observe() { } disconnect() { } },
        MutationObserver: class { constructor(fn: () => void) { watched.push(fn); } observe() { } disconnect() { } },
        getComputedStyle: () => ({ getPropertyValue: () => scale }),
    });
    const ref = { current: { clientWidth: 100, clientHeight: 80, parentElement: {} } };
    const read = () => { let value: any; const hook = frame.out.useInkFrame; frame.out.useInkFrame = (r: any) => { value = hook(r); return null; }; frame.render(ref as any); frame.out.useInkFrame = hook; return value; };
    read();
    assert.equal(read().text, 1);
    scale = "1.5";
    watched[0]();
    assert.equal(read().text, 1.5);
});

test("對話串：紀錄變短後，下一則照樣捲到新段開頭", async () => {
    const frames: Array<() => void> = [];
    const view = mountFile("components/map/map-text-stream.tsx", "MapTextStream", {}, { requestAnimationFrame: (fn: () => void) => frames.push(fn), setTimeout: () => 0, clearTimeout: () => { } });
    const node = { scrollTop: 0, scrollHeight: 900, children: Array.from({ length: 40 }, (_, i) => ({ getBoundingClientRect: () => ({ top: i * 20 }) })), getBoundingClientRect: () => ({ top: 0 }) };
    const draw = (count: number) => {
        const tree = view.render({ messages: Array.from({ length: count }, (_, i) => ({ id: String(i), type: "character", speaker: "🌸桃", text: "話" })) });
        frames.splice(0).forEach(fn => fn());
        return tree;
    };
    draw(1)[0].props.ref.current = node;
    draw(30);
    draw(12);
    node.scrollTop = 0;
    const tree = draw(13);
    assert.equal(node.scrollTop, 12 * 20 - 16);
    const item = tree.find(n => typeof n.type === "function" && n.props.msg)!;
    const rendered = (item.type as (p: any) => any)(item.props);
    assert.equal(rendered.props.children[0].props.children[0].props.fallback, "🌸");
});
