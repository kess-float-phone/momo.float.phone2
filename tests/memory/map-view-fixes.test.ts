import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as db from "../../lib/map-storage";
import * as engine from "../../lib/map-rpg-engine";
import * as types from "../../lib/map-types";
import * as round from "../../lib/map-round";
import * as runs from "../../lib/generation-runs";

/* eslint-disable @typescript-eslint/no-explicit-any */
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const wait = () => { let finish!: (value?: any) => void; const pending = new Promise<any>(r => { finish = r; }); return { finish, pending }; };

// 整個冒險畫面載進來跑，只換掉模型和瀏覽器
function mountView(modules: Record<string, any>, globals: Record<string, any>) {
    const slots: any[] = [], queue: (() => void)[] = [];
    let at = 0;
    const same = (a?: any[], b?: any[]) => !!a && !!b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
    const useEffect = (fn: any, deps?: any[]) => { const i = at++; if (slots[i] && same(deps, slots[i].deps)) return; queue.push(() => { slots[i]?.end?.(); slots[i] = { deps, end: fn() }; }); };
    const react: any = {
        useState: (init: any) => { const i = at++; if (!(i in slots)) slots[i] = typeof init === "function" ? init() : init; return [slots[i], (v: any) => { slots[i] = typeof v === "function" ? v(slots[i]) : v; }]; },
        useRef: (current: any) => slots[at++] ??= { current },
        useMemo: (make: any, deps: any[]) => { const i = at++; if (!slots[i] || !same(deps, slots[i].deps)) slots[i] = { deps, value: make() }; return slots[i].value; },
        useEffect,
    };
    react.useCallback = (fn: any, deps: any[]) => react.useMemo(() => fn, deps);
    react.default = react;
    const jsx = (type: any, props: any) => ({ type, props });
    const known: Record<string, any> = { react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" }, ...modules };
    const blank = new Proxy({}, { get: () => () => undefined });
    const js = ts.transpileModule(readFileSync("components/map/map-view.tsx", "utf8"), { fileName: "map-view.tsx", compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const out: any = {};
    Function("exports", "require", ...Object.keys(globals), js)(out, (id: string) => known[id] ?? blank, ...Object.values(globals));
    const flat = (tree: any): any[] => Array.isArray(tree) ? tree.flatMap(flat) : tree?.props ? [tree, ...flat(tree.props.children)] : [];
    return {
        render(props: any) { at = 0; const tree = out.default(props); for (const run of queue.splice(0)) run(); return flat(tree); },
        leave() { for (const slot of slots) slot?.end?.(); },
    };
}

const scene = (patch: any = {}) => ({ dialogues: [{ speaker: "narrator", text: "有腳步聲" }], choices: [{ label: "轉身" }], ...patch });
const fail = async () => { throw new Error("斷線"); };
const npc = (name: string, locationNode: string, locationRegion = "r1") => ({ name, id: `npc_${name}_${locationNode}`, locationNode, locationRegion, personality: `${name}的個性` });

function rig(options: any = {}) {
    const id = db.generateWorldId();
    const regions = [{ id: "r1", geography: "plains", l2_nodes: [], l3_nodes: [] }, { id: "r2", geography: "plains", l2_nodes: [], l3_nodes: [] }];
    const skeleton = {
        world: { name: "霧鎮", lore: "森林" }, richRegions: regions, mapInput: { regions }, sideQuests: [], npcs: [],
        encounterPool: [{ id: "k", locationTypes: ["plains"], brief: "路上的影子" }],
        mainQuest: { id: "mq", title: "鎮魂", synopsis: "救人", stages: [{ locationHint: "石城", brief: "開門" }, { locationHint: "西城", brief: "收尾" }] },
        ...options.skeleton,
    };
    const l2 = options.l2 ?? [{ name: "古塔", regionIdx: 0 }];
    const world: any = { id, skeleton, updatedAt: new Date().toISOString(), renderedMap: { l1Nodes: [{ id: "a", nameCn: "石城" }, { id: "z", nameCn: "西城" }], l2Nodes: l2, l3Nodes: [], edges: [["a", "z"], ...l2.map((_: any, i: number) => ["a", `l2_${i}`])] } };
    db.saveMapWorld(world);
    const people = options.people ?? [{ id: "A", name: "甲" }, { id: "B", name: "乙" }];
    let save: any = db.createInitialSave(id, "a");
    for (const who of options.team ?? []) save = db.addAgentToSave(save, who, "");
    save = { ...save, playerStats: { ...save.playerStats, str: 60 }, discoveredNodes: ["a", "z", ...l2.map((_: any, i: number) => `l2_${i}`)], ...options.save };
    if (options.pending) save.pendingEvent = { inEvent: true, eventMeta: { type: "main_quest" }, eventContext: JSON.stringify({ worldLore: "森林", recentJournal: [], companionNames: [], keyChoices: [], pacing: "normal", style: "old" }), choices: [{ label: "轉身" }], ...options.pending };
    if (options.remote) save.agents.at(-1).currentNodeId = "z";
    db.saveGame(save);

    const sent: any[] = [], judged: any[] = [], declared: any[] = [], summaries: any[] = [], ends: any[] = [], files: any[] = [], themes: any[] = [{}], writes: any[] = [];
    const timers = new Map<any, number>();
    const drafts = new Map<string, string>();
    const mock: any = {
        open: async () => scene(), resolve: async () => scene({ choices: [], journalEntry: "已轉身" }),
        talk: async (who: string) => ({ speaker: people.find((p: any) => p.id === who)?.name, speech: `好${who}`, action: "跟隨隊伍", affinityDelta: 1 }),
        encounter: false, auto: false,
    };
    const api = { id: "api", apiKey: "stub", defaultModel: "m" };
    const math = Object.create(Math); math.random = () => 0.999;
    const ui = mountView({
        // 刪世界只換成查不到：這裡沒有 IndexedDB，不走真的刪除
        "@/lib/map-storage": { ...db, getMapWorld: (key: string) => mock.deleted ? null : db.getMapWorld(key), saveGame: (v: any) => { writes.push(v); db.saveGame(v); }, loadWorldTheme: () => themes.at(-1), saveWorldTheme: (_: any, t: any) => themes.push(t) },
        "@/lib/map-round": round, "@/lib/map-types": types, "@/lib/generation-runs": runs,
        "@/lib/character-storage": { loadCharacters: () => people },
        "@/lib/app-styles": { appStyle: (_: string, s: string) => ({ id: s || "old" }) },
        "@/lib/use-page-draft": { usePageDraft: (key: string, empty: string) => [drafts.get(key) ?? empty, (v: string) => drafts.set(key, v)] },
        "@/lib/settings-storage": { resolveBinding: () => ({}), loadApiConfigs: () => [api], loadBindingConfig: () => ({}), resolveUserIdentity: () => ({ name: "小滿" }), resolveAuxiliaryApiConfig: () => api },
        "./map-text-stream": { ADVENTURE_THEMES: [{ name: "白" }] },
        "@/lib/map-rpg-engine": {
            ...engine, rollD100: () => ({ level: "success", roll: 60 }), shouldTriggerEncounter: () => mock.encounter,
            expandEvent: (ctx: any) => { sent.push(ctx); return mock.open(ctx); },
            resolveRound: (ctx: any, ds: any) => { judged.push({ ctx, ds }); return mock.resolve(); },
            companionDeclare: (who: string, _: any, history: any) => { declared.push({ who, history }); return mock.talk(who); },
            shouldAutoSummarize: () => mock.auto, generateAdventureSummary: async (v: any) => { summaries.push(v); },
            generateEnding: async (ctx: any) => { ends.push(ctx); return { paragraphs: ["散場"], closing: "再會" }; },
        },
    }, {
        Math: math, FileReader: class { readAsDataURL() { files.push(this); } }, window: {}, document: {},
        setTimeout: (fn: any, ms: number) => { timers.set(fn, ms); return fn; }, clearTimeout: (fn: any) => timers.delete(fn),
        setInterval: () => 0, clearInterval: () => { },
    });
    let backs = 0;
    const view = () => ui.render({ world, save, onSaveUpdate: (s: any) => { save = s; }, onBack: () => backs++ });
    const settle = async () => { for (let i = 0; i < 4; i++) { view(); await tick(); } view(); };
    const clock = async (ms: number) => { for (const [fn, delay] of [...timers]) if (delay === ms) { timers.delete(fn); fn(); } await settle(); };
    const text = (node: any): string => [node.props.children].flat(3).map((c: any) => typeof c === "string" ? c : c?.props ? text(c) : "").join("");
    const button = (label: string) => view().find(n => n.type === "button" && text(n) === label)?.props;
    const aria = (label: string) => view().find(n => n.props["aria-label"] === label)?.props;
    const cls = (name: string) => view().find(n => n.props.className === name)?.props;
    const press = (label: string) => button(label).onClick();
    const type = (value: string, box = "說") => aria(box).onChange({ target: { value } });
    const say = (value: string) => { type(value); aria("傳送行動").onClick(); };
    const menu = (label: string) => { aria("更多冒險操作").onClick(); press(label); };
    const free = () => { aria("開啟事件操作").onClick(); cls("adv-option").onClick(); };
    const select = (node: string) => { aria("打開地圖").onClick(); view().find(n => n.props.onNodeClick)!.props.onNodeClick(node); };
    const move = (node = "z") => { select(node); press("前往"); };
    const choose = () => view().find(n => n.props["data-missing"] !== undefined)!.props.onClick();
    const stream = () => view().find(n => n.props.messages)!.props.messages as any[];
    view(); view(); view();
    return { ui, world, mock, view, settle, clock, button, aria, cls, press, type, say, menu, free, select, move, choose, stream, sent, judged, declared, summaries, ends, files, writes, theme: () => themes.at(-1), save: () => save, backs: () => backs };
}

test("開場的物品、扣血、推進、移動、結束和裁決走同一份結算", async () => {
    const r = rig();
    r.mock.open = async () => scene({ gained: ["鑰匙"], choices: [{ label: "開門", requires: "鑰匙" }], lost: ["HP-15"], advanceMainQuest: true, moveTo: "西城", journalEntry: "拿到鑰匙" });
    r.press("主線：鎮魂"); await r.settle();
    assert.deepEqual([r.save().hp, r.save().mainQuestStage, r.save().currentNodeId, r.save().journal.at(-1).text], [85, 1, "z", "拿到鑰匙"]);
    assert.equal(r.view().find(n => n.props["data-missing"] !== undefined)!.props["data-missing"], false);
    const end = rig();
    end.mock.open = async () => scene({ choices: [], ending: true });
    end.press("主線：鎮魂"); await end.settle();
    assert.equal(end.save().completed, true);
    const plain = rig();
    plain.press("主線：鎮魂"); await plain.settle();
    assert.deepEqual([plain.save().hp, plain.save().currentNodeId, !!plain.button("轉身")], [100, "a", true]);
});

test("搜尋寫成了才計次", async () => {
    const r = rig({ save: { searchedNodes: { a: 2 } } });
    r.mock.open = fail; r.press("搜尋周圍"); await r.settle();
    assert.equal(r.save().searchedNodes.a, 2);
    r.mock.open = async () => scene({ choices: [], journalEntry: "找到信" });
    r.cls("adv-retry").onClick(); await r.settle();
    assert.deepEqual([r.save().searchedNodes.a, r.save().journal.at(-1).text, r.button("搜尋周圍")], [3, "找到信", undefined]);
});

test("偶遇用移動後的位置，寫成了才算用過，離開就取消，等待中不另開一份", async () => {
    const r = rig(); r.mock.encounter = true;
    r.move(); r.press("搜尋周圍"); await r.clock(300);
    assert.deepEqual([r.sent.length, r.sent[0].currentLocation, r.save().currentNodeId, r.save().usedEncounterIds], [1, "西城", "z", ["k"]]);
    const broken = rig(); broken.mock.encounter = true; broken.mock.open = fail;
    broken.move(); await broken.clock(300);
    assert.deepEqual(broken.save().usedEncounterIds, []);
    const gone = rig(); gone.mock.encounter = true;
    gone.move(); gone.aria("返回").onClick(); gone.press("儲存並離開"); await gone.clock(300);
    assert.equal(gone.sent.length, 0);
});

test("事件外打的話生成失敗，離開再進來還能重試", async () => {
    const r = rig(); r.mock.open = fail;
    r.say("先不要進城"); await r.settle();
    const again = rig({ save: db.getLatestSave(r.world.id) });
    again.cls("adv-retry").onClick(); await again.settle();
    assert.match(again.sent[0].eventBrief, /先不要進城/);
    assert.equal(again.save().pendingEvent.failedEvent, undefined);
});

test("同伴補回覆：好感和宣告都不漏；改口就重新回；不在場的聽不到", async () => {
    const r = rig({ team: ["A", "B"], pending: {} }), ok = r.mock.talk;
    r.mock.talk = async (who: string) => who === "A" ? ok(who) : { speaker: "乙", failed: true };
    r.choose(); await r.settle();
    assert.equal(r.save().agents[0].affinity, 16);
    // 重新整理後再重試
    const again = rig({ team: ["A", "B"], save: { ...r.save() } });
    again.cls("adv-retry").onClick(); await again.settle();
    assert.deepEqual(again.declared.map(d => d.who), ["B"]);
    assert.deepEqual(again.judged[0].ds.map((d: any) => d.speaker), ["小滿", "甲", "乙"]);
    assert.deepEqual(again.save().agents.map((a: any) => a.affinity), [16, 16]);

    const changed = rig({ team: ["A"], pending: {} });
    changed.mock.resolve = fail; changed.say("帶我去古塔"); await changed.settle();
    changed.say("我不去了"); await changed.settle();
    assert.equal(changed.declared.length, 2);

    const split = rig({ team: ["A", "B"], remote: true, pending: {}, people: [{ id: "A", name: "小月" }, { id: "B", name: "小月" }] });
    split.say("石城密語"); await split.settle();
    assert.deepEqual(split.declared.map(d => d.who), ["A"]);
    assert.deepEqual(split.save().agents.map((a: any) => a.affinity), [16, 15]);
});

test("角色卡刪掉的同伴不算進這一輪，也不擋裁決", async () => {
    const r = rig({ team: ["A", "B"], pending: {} }), ok = r.mock.talk;
    r.mock.talk = async (who: string) => who === "A" ? { speaker: "甲", speech: "……", action: "沉默不動", gone: true } : ok(who);
    r.choose(); await r.settle();
    assert.deepEqual(r.judged[0].ds.map((d: any) => d.speaker), ["小滿", "乙"]);
});

test("摘要只在裁決成功後做；缺物品、組字中不送出", async () => {
    const r = rig({ pending: { choices: [{ label: "開門", requires: "鑰匙" }] } });
    r.choose(); r.type("ㄅ"); r.aria("說").onKeyDown({ key: "Enter", nativeEvent: { isComposing: true } }); await r.settle();
    assert.equal(r.judged.length, 0);
    r.mock.auto = true; r.mock.resolve = fail;
    r.aria("說").onKeyDown({ key: "Enter", nativeEvent: { isComposing: false } }); await r.settle();
    assert.deepEqual([r.judged.length, r.summaries.length], [1, 0]);
    r.mock.resolve = async () => scene(); r.cls("adv-retry").onClick(); await r.settle();
    assert.equal(r.summaries.length, 1);
});

test("自由交流：等回覆才能裁決，好感照算，裁決失敗可以再按，節奏寫法用最新的", async () => {
    const r = rig({ team: ["A"], pending: {} }), d = wait(), ok = r.mock.talk;
    r.mock.talk = () => d.pending;
    r.free(); r.say("一起去嗎"); r.press("甲甲"); await r.settle();
    assert.equal(r.button("裁決").disabled, true);
    r.button("裁決").onClick(); await r.settle();
    assert.equal(r.judged.length, 0);
    d.finish(await ok("A")); await r.settle();
    assert.equal(r.save().agents[0].affinity, 16);
    r.aria("開啟冒險工具欄").onClick(); r.press("狀態"); r.press("緊湊"); r.aria("回到故事").onClick();
    r.mock.resolve = fail; r.press("裁決"); await r.settle();
    r.mock.auto = true; r.mock.resolve = async () => scene();
    r.press("裁決"); await r.settle();
    assert.deepEqual([r.judged.length, r.judged[1].ctx.pacing, r.judged[1].ds[1].speech, r.summaries.length], [2, "fast", "好A", 1]);
});

test("裁決失敗：原地有「重新生成」，連按只送一次、送的跟上次一樣；離開再進來也還在", async () => {
    const r = rig({ team: ["A"], pending: {} });
    r.free(); r.say("一起去嗎"); r.press("甲甲"); await r.settle();
    r.mock.resolve = fail; r.press("裁決"); await r.settle();
    const failures = () => r.stream().filter((m: any) => m.text.startsWith("裁決失敗：")).length;
    // 人還留在自由交流，兩種再按一次的方式都在
    assert.ok(r.button("重新生成") && r.button("裁決") && !r.button("裁決").disabled);
    assert.equal(failures(), 1);
    // 同伴正在回的時候不給按
    const d = wait(), ok = r.mock.talk; r.mock.talk = () => d.pending;
    r.press("甲甲"); await r.settle(); assert.equal(r.button("重新生成"), undefined);
    d.finish({ ...(await ok("A")), speech: "……" }); await r.settle();
    const again = r.button("重新生成"), w = wait();
    r.mock.resolve = () => w.pending; again.onClick(); again.onClick(); await r.settle();
    assert.equal(r.judged.length, 2); assert.equal(r.button("重新生成"), undefined); assert.equal(failures(), 0);
    assert.deepEqual(r.judged[1].ds, r.judged[0].ds);
    assert.equal(r.judged[1].ctx.previousDialogue, r.judged[0].ctx.previousDialogue);
    w.finish(scene()); await r.settle();
    assert.equal(r.stream().filter((m: any) => m.text === "—— DM 裁決中 ——").length, 1);

    // 重開：自由交流沒存，失敗那行在，鈕也在
    const back = rig({ pending: {}, save: { streamLog: [{ id: "s", type: "player", speaker: "小滿", text: "走吧" }, { id: "f", type: "system", text: "裁決失敗：斷線" }] } });
    assert.ok(back.button("重新生成"));
});

test("回到存檔點後，晚到的結果和快訊都不留；刪掉的世界不再寫入", async () => {
    const r = rig({ team: ["A"], pending: {} }), d = wait();
    r.menu("存檔管理"); r.press("儲存");
    r.mock.resolve = async () => scene({ worldEvents: ["沉船"] }); r.choose(); await r.settle();
    assert.ok(r.cls("adv-news"));
    r.mock.resolve = () => d.pending; r.choose(); await r.settle();
    r.free(); r.menu("存檔管理"); r.press("回到存檔點"); await r.settle();
    assert.ok(r.button("轉身") && !r.button("轉身").disabled && !r.cls("adv-news"));
    d.finish(scene({ journalEntry: "不該出現" })); await r.settle();
    assert.ok(!r.save().journal.some((j: any) => j.text === "不該出現"));

    const gone = rig({ team: ["A", "B"], pending: {} }), e = wait();
    gone.mock.talk = () => e.pending; gone.choose(); await gone.settle();
    gone.mock.deleted = true;
    const written = gone.writes.length;
    e.finish({ speaker: "甲", speech: "好" }); await gone.settle();
    assert.equal(gone.writes.length, written);
    assert.deepEqual([gone.declared.length, gone.judged.length], [1, 0]);
});

test("倒下後重進仍要處理；存檔點壞掉不關視窗；平常不跳", async () => {
    const r = rig({ save: { hp: 0, checkpoint: "{" } });
    r.press("回到存檔點"); await r.settle();
    assert.ok(r.button("放棄冒險"));
    assert.equal(rig().button("放棄冒險"), undefined);
});

test("結局帶到最後一幕；完結後不能移動；只有選項也照樣顯示", async () => {
    const r = rig({ pending: {} });
    r.mock.resolve = async () => scene({ ending: true, choices: [], dialogues: [{ speaker: "narrator", text: "最後一人沒有上船" }] });
    r.choose(); await r.settle();
    assert.match(r.ends[0].previousDialogue, /最後一人沒有上船/);
    r.select("z");
    assert.equal(r.button("前往"), undefined);
    const only = rig({ pending: {} });
    only.mock.resolve = async () => scene({ dialogues: [], choices: [{ label: "開門" }] });
    only.choose(); await only.settle();
    assert.ok(only.button("開門"));
});

test("檢定成功的屬性在事件結束時成長", async () => {
    const r = rig({ pending: { choices: [{ label: "推門", statCheck: { stat: "str", who: "小滿" } }] } });
    r.choose(); r.press("擲骰子"); await r.settle();
    // 骰子動畫的兩段計時器
    await r.clock(1000); await r.clock(1200);
    assert.equal(r.save().playerStats.str, 70);
});

test("交談認完整名字和所在區域；第十一個相連地點也能去", async () => {
    const r = rig({ skeleton: { npcs: [npc("月", "古塔"), npc("小月", "石城"), npc("魚", "石城", "r2")] } });
    assert.equal(r.button("和魚交談"), undefined);
    r.press("和小月交談"); await r.settle();
    assert.equal(r.sent[0].npcName, "小月");
    const far = rig({ l2: Array.from({ length: 11 }, (_, i) => ({ name: `塔${i}`, regionIdx: 0 })) });
    far.select("l2_10");
    assert.ok(far.button("前往"));
});

test("字型讀得慢不蓋掉剛調的大小和較新的選擇", async () => {
    const r = rig();
    r.menu("主題設定");
    const pick = (name: string) => r.view().find(n => n.props.type === "file")!.props.onChange({ target: { files: [{ name }] } });
    pick("a.ttf"); pick("b.ttf");
    r.aria("文字大小").onChange({ target: { value: "1.5" } });
    for (const i of [1, 0]) { r.files[i].result = `${i}`; r.files[i].onload(); }
    assert.deepEqual([r.theme().customFontName, r.theme().fontScale], ["b.ttf", 1.5]);
});

test("收掉別一局，不影響目前這一局的除錯記錄", () => {
    const src = readFileSync("components/map/map-view.tsx", "utf8");
    assert.doesNotMatch(src, /setDMDebugCallback\(null\)/);
});

test("支線只在寫明的地點出現；地圖上沒有那個地點就整區都行", () => {
    const quest = (spot: string) => ({ skeleton: { sideQuests: [{ id: "q", title: "找書", type: "side", synopsis: "", triggerRegion: "r1", stages: [{ locationHint: spot, brief: "" }] }] } });
    assert.equal(rig(quest("古塔")).button("支線：找書"), undefined);
    assert.ok(rig(quest("石城")).button("支線：找書"));
    assert.ok(rig(quest("沒畫出來的地方")).button("支線：找書"));
});
