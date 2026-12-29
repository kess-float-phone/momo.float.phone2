// 冒險引擎：送錯人、收回的內容、刪掉的角色、空回覆、總結與一輪結算（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as e from "../../lib/map-rpg-engine";
import * as chat from "../../lib/chat-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadApiConfigs, loadBindingConfig, saveBindingConfig, saveUserIdentities, saveWorldBooks, loadWorldBooks } from "../../lib/settings-storage";
import { loadMemoryConfig, saveMemoryConfig } from "../../lib/memory-storage";
import { addAgentToSave, createInitialSave, deleteMapWorld, generateWorldId, loadAdventureSummary, saveAdventureSummary, saveMapWorld } from "../../lib/map-storage";
import { freeModeDeclarations, joinPlayerAction, settleRound, splitPlayerAction, FREE_MODE_STARTED_TEXT, type RoundResult } from "../../lib/map-round";
import { parseDmScene } from "../../lib/map-dm-parse";
import { generateMap } from "../../lib/map-engine";

const api = () => loadApiConfigs()[0];
// 共用替身只記第一則訊息；這裡要看整份送出的內容
let last = "";
const inner = globalThis.fetch;
globalThis.fetch = (async (url: string, init: { body: string }) => {
    last = (JSON.parse(init.body).messages as { content: string }[]).map(m => m.content).join("\n");
    return inner(url, init);
}) as typeof fetch;
const sent = () => last;
const log = (text: string, type = "player") => [{ id: "m", type, speaker: type === "player" ? "小滿" : undefined, text }] as never;
const scene = '{"narration":"燈亮了。","choices":["推門"]}';
const ctx = (more: Partial<e.DMContext> = {}) => ({ worldLore: "老村", currentLocation: "城", eventType: "talk", eventBrief: "", companionNames: [], recentJournal: [], keyChoices: [], gameTime: "清晨", ...more }) as e.DMContext;

function companion() {
    const made = newChar();
    saveUserIdentities([{ id: "u", name: "小滿", persona: "" } as never]);
    const config = loadMemoryConfig();
    saveMemoryConfig({ ...config, shortTermAllowedSources: { ...config.shortTermAllowedSources, chat: true } });
    const entry = (uid: string, key: string, content: string) => ({ uid, key, keysecondary: "", content, comment: "", use_regex: false, disable: false, constant: false, position: 1, depth: 4, probability: 100, useProbability: true, role: 0, insertion_order: 100, preventRecursion: false, scanDepth: 1 });
    saveWorldBooks([{ id: "wb-map", name: "設定", entries: [entry("a", "檸檬茶", "黃茶杯在窗邊"), entry("b", "舊車票", "車票夾在字典裡")] } as never]);
    const bindings = loadBindingConfig();
    saveBindingConfig({ ...bindings, globalDefaults: { ...bindings.globalDefaults, userIdentityId: "u", worldBookIds: ["wb-map"] } });
    return made.id;
}

test("掃描深度數到最後一句真話；玩家動作算玩家；存著的世界書不動", async () => {
    const id = companion();
    setModel(() => '{"speech":"好"}');
    await e.companionDeclare(id, api(), [...(log("舊車票") as never[]), ...(log("檸檬茶") as never[])]);
    assert.match(sent(), /黃茶杯在窗邊/);
    assert.doesNotMatch(sent(), /車票夾在字典裡/, "深度 1 不會連前一句一起掃");
    assert.equal((loadWorldBooks()[0].entries[0] as { scanDepth?: number }).scanDepth, 1);

    const preview = await e.previewAdventureCompanionPromptPayload(id, [...(log("小滿：推開窗戶", "narration") as never[]), ...(log("門外一片漆黑", "narration") as never[])]);
    const roleOf = (text: string) => preview.messages.find(m => String(m.content).includes(text))?.role;
    assert.equal(roleOf("推開窗戶"), "user");
    assert.equal(roleOf("門外一片漆黑"), "assistant");
    const typed = await e.previewAdventureCompanionPromptPayload(id, [{ id: "m", type: "narration", by: "player", text: "小滿走近井邊" }]);
    assert.equal(typed.messages.find(m => String(m.content).includes("走近井邊"))?.role, "user", "自己打的動作沒有冒號，也算玩家");
});

test("組裝期間收回的私聊不送出，沒收回的照送，都只打一次", async () => {
    for (const retract of [true, false]) {
        const id = companion();
        setModel(() => '{"speech":"好"}');
        const message = chat.pushChatMessage({ sessionId: chat.createOrGetSession(id).id, role: "user", content: "這是藍色圍巾" } as never);
        const pending = e.companionDeclare(id, api(), log("走吧"));
        for (let i = 0; i < 6; i++) await Promise.resolve();
        assert.equal(calls.length, 0);
        if (retract) chat.retractChatMessage(message.id);
        await pending;
        assert.equal(calls.length, 1);
        assert.equal(sent().includes("這是藍色圍巾"), !retract);
    }
});

test("角色刪掉後的遲到回覆丟掉，不標成可重試的失敗", async () => {
    const id = companion();
    setModel(() => { saveCharacters(loadCharacters().filter(c => c.id !== id).concat({ ...loadCharacters()[0], id: "other", name: "乙" })); return '{"speech":"好","affinity":2}'; });
    const late = await e.companionDeclare(id, api(), log("走吧"));
    assert.deepEqual([late.speech, late.gone, late.failed, late.affinityDelta], ["……", true, undefined, undefined]);
    const gone = await e.companionDeclare(id, api(), log("走吧"));
    assert.equal(gone.gone, true);
    assert.equal(calls.length, 1);
});

test("空回覆算沒回成；只有動作、數字、物件台詞照收", async () => {
    const id = companion();
    const ask = async (raw: string) => { setModel(() => raw); const got = await e.companionDeclare(id, api(), log("走吧")); assert.equal(calls.length, 1); return got; };
    for (const raw of ["{}", '{"speech":"   ","affinity":2}', "```\n \n```"]) assert.equal((await ask(raw)).failed, true, raw);
    assert.equal((await ask('{"speech":{"text":"別去"}}')).speech, "別去");
    assert.equal((await ask('{"speech":0}')).speech, "0");
    const nod = await ask('{"action":"點頭"}');
    assert.deepEqual([nod.speech, nod.action, nod.failed], ["……", "點頭", undefined]);
    const normal = await ask('{"speech":" 好 ","action":"轉身","affinity":2}');
    assert.deepEqual([normal.speech, normal.action, normal.affinityDelta], [" 好 ", "轉身", 2]);
    assert.doesNotMatch((await ask("哈".repeat(1499) + "🌸")).speech, /\p{Surrogate}/u);
});

test("主持人簡介按編號認人；手機職業照帶、只能靠手機那句不帶", async () => {
    const id = companion();
    const base = loadCharacters()[0];
    saveCharacters([{ ...base, id: "twin", briefPersona: "種紫色茄子。" }, { ...base, id, briefPersona: "手機維修技師。兩人只能透過手機聯絡。住在手機裡。" }]);
    setModel(() => scene);
    await e.dmScene(ctx({ companionNames: [base.name], companionIds: [id] }), api());
    assert.match(sent(), /手機維修技師/);
    assert.doesNotMatch(sent(), /紫色茄子|只能透過手機|住在手機裡/);
    await e.dmScene(ctx({ companionNames: [base.name] }), api());
    assert.doesNotMatch(sent(), /紫色茄子|維修技師/, "同名又沒有編號就不猜");
    saveCharacters([{ ...base, id, briefPersona: "手機維修技師。" }]);
    await e.dmScene(ctx({ companionNames: [base.name] }), api());
    assert.match(sent(), /手機維修技師/);
});

test("小地點標得出主線；階段序號不超過總數", async () => {
    companion();
    setModel(() => scene);
    await e.dmScene(ctx({
        richRegions: [{ l1_name_cn: "城", geography: "plains", l2_nodes: [], l3_nodes: [{ name: "小屋" }] }] as never,
        mainQuestNodeMap: { 0: "小屋" }, mainQuestSynopsis: "尋人", mainQuestStages: [{ brief: "去小屋" }],
        director: { mainArc: { currentStage: 1, stageResults: [] }, keyItems: [], keyNpcsMet: [], worldChanges: [], plantedClues: [] } as never,
    }), api());
    assert.match(sent(), /L3\]小屋: 主線第1階段/);
    assert.match(sent(), /主線第1階段（共1階段）/);
});

const world = (rivers: string, second = "a", stage = "1") => `[世界名]石城\n[世界觀]石頭\n#區域1\n[id]a\n[中文名]城\n[河流數]${rivers}\n[主城任務標題]找人\n##L2節點1\n[名稱]塔\n#區域2\n[id]${second}\n[中文名]港\n[主城任務標題]找船\n##L2節點1\n[名稱]  \n##L2節點2\n[名稱] \n[NPC名]老周\n#主線\n[標題]救人\n[階段${stage}地點]塔\n[階段${stage}簡介]問路`;

test("生成世界：數字、重複編號、空白地點、前導零", async () => {
    companion();
    const build = async (raw: string) => { setModel(() => raw); return e.generateWorldSkeleton("霧鎮", [], api()); };
    for (const [value, want] of [["1.5", 1], ["２", 2], ["-2", 0], ["1條", 1], ["", 0]] as const) assert.equal((await build(world(value))).mapInput.regions[0].river_count, want, value);
    const odd = await build(world("1", "a", "01"));
    assert.deepEqual(odd.mapInput.regions.map(r => r.id), ["a", "a_2"]);
    assert.equal(new Set(odd.sideQuests.map(q => q.id)).size, 2);
    assert.deepEqual(odd.mapInput.regions[1].l2_nodes, ["港角落1"]);
    assert.equal(odd.npcs[0].locationNode, "港角落1");
    assert.equal(odd.mainQuest.stages[0].locationHint, "塔");
    assert.deepEqual((await build(world("1", "b"))).mapInput.regions.map(r => r.id), ["a", "b"]);
});

function adventure(characterId: string) {
    const worldId = generateWorldId();
    saveMapWorld({ id: worldId, updatedAt: new Date().toISOString() } as never);
    return addAgentToSave(createInitialSave(worldId, "a"), characterId, "");
}

test("偶遇：給了地點就不抽別處專屬的；沒給照舊", () => {
    const pool = [{ id: "k", brief: "小屋", mood: "tense", locationTypes: ["plains"], locationNode: "小屋" }] as never;
    assert.equal(e.pickEncounter(pool, [], "plains", "古塔"), null);
    assert.equal(e.pickEncounter(pool, [], "plains", "小屋")?.id, "k");
    assert.equal(e.pickEncounter(pool, [], "plains")?.id, "k");
});

test("總結：回到舊路改走別條會重新整理；沒新事不重整", async () => {
    const save = adventure(companion());
    setModel(() => "甲上船了");
    await e.generateAdventureSummary(save, "石城", api());
    assert.equal(e.hasUnsummarizedJournal(save), false);
    const other = { ...save, journal: [{ ...save.journal[0], text: "拒絕上船" }] };
    assert.equal(e.hasUnsummarizedJournal(other), true);
    // 舊的總結沒有記號：看最後一則是不是總結之後才寫的
    saveAdventureSummary(save.worldId, { text: "舊", journalCount: 3, timestamp: "2026-01-02T00:00:00.000Z" });
    const at = (realTime: string) => ({ ...save, journal: [{ ...save.journal[0], realTime }] });
    assert.equal(e.hasUnsummarizedJournal(at("2026-01-01T00:00:00.000Z")), false);
    assert.equal(e.hasUnsummarizedJournal(at("2026-01-03T00:00:00.000Z")), true);
});

test("總結：世界刪了不寫回；空的不蓋掉原本那份", async () => {
    const save = adventure(companion());
    saveAdventureSummary(save.worldId, { text: "舊摘要", journalCount: 0, timestamp: new Date().toISOString() });
    setModel(() => "```\n \n```");
    await assert.rejects(e.generateAdventureSummary(save, "石城", api()), /空的/);
    assert.equal(loadAdventureSummary(save.worldId)?.text, "舊摘要");
    assert.equal(calls.length, 1);
    const gone = adventure(companion());
    setModel(() => { deleteMapWorld(gone.worldId); return "消失的村莊"; });
    await assert.rejects(e.generateAdventureSummary(gone, "石城", api()), /刪掉/);
    assert.equal(loadAdventureSummary(gone.worldId), null);
});

test("一輪結算：重複、沒有的東西、自己的名字、全形數字、末段", () => {
    const base = addAgentToSave(createInitialSave("w", "a"), "c", "");
    const settle = (ev: Partial<RoundResult>, save = base) => settleRound(save, { dialogues: [], ...ev } as RoundResult, { actionText: "走", mainQuestEvent: true, nodes: [], nameOf: () => "甲", playerName: "小滿", mainQuestStageCount: 1 });
    assert.equal(settle({ lost: ["小滿:HP-５"] }).save.hp, 95);
    assert.equal(settle({ lost: ["HP-10", "HP-10", "小滿:HP-10", "HP-5"] }).save.hp, 85);
    const mate = settle({ lost: ["甲:HP-3", "HP-3"] }).save;
    assert.deepEqual([mate.hp, mate.agents[0].hp], [97, 97]);
    assert.deepEqual(settle({ gained: ["鑰匙", "鑰匙"], lost: ["銀幣"] }).notes.map(n => n.text), ["獲得：鑰匙"]);
    const bag = { ...base, director: { ...base.director, keyItems: ["藥草 ", "繩子"] } };
    const used = settle({ lost: ["藥草"] }, bag);
    assert.deepEqual([used.save.director.keyItems, used.notes.map(n => n.text)], [["繩子"], ["失去：藥草 "]]);
    assert.deepEqual(settle({ lost: ["體質-5"] }, { ...base, playerStats: { ...base.playerStats, con: 2 } }).notes.map(n => n.text), ["體質 -1"]);
    const once = settle({ advanceMainQuest: true }).save;
    const twice = settle({ advanceMainQuest: true }, once).save;
    assert.deepEqual([once.mainQuestStage, twice.director.mainArc.currentStage, twice.director.mainArc.stageResults.length], [1, 1, 1]);
});

test("解析：清單、原文符號、沒收尾；正常格式照舊", () => {
    const parse = (more: object) => parseDmScene(JSON.stringify({ narration: "風鈴", ...more }));
    assert.deepEqual(parse({ gained: "藥草 、 水", lost: ["無"] }).gained, ["藥草", "水"]);
    assert.deepEqual(parse({ lost: ["無"] }).lost, []);
    assert.deepEqual(parse({ gained: "金幣1,000枚,繩子" }).gained, ["金幣1,000枚", "繩子"]);
    const quoted = "她說“走吧”，東經120°20′10″，輸入```json";
    assert.equal(parse({ narration: quoted }).narration, quoted);
    assert.deepEqual(parseDmScene('{"narration":"等等","move_to":{"甲":"塔"}').choices, [{ label: "繼續" }]);
    assert.deepEqual(parseDmScene('{"narration":"等等","move_to":{"甲":"塔"}}').choices, []);
    const action = "念出「走」\n做：轉身";
    assert.deepEqual(splitPlayerAction(joinPlayerAction("等等", action)), { speech: "等等", action });
    const said = freeModeDeclarations([{ type: "system", text: FREE_MODE_STARTED_TEXT }, { type: "player", speaker: "小滿", text: "等等" }, { type: "character", speaker: "甲", text: FREE_MODE_STARTED_TEXT }] as never, "小滿", ["甲"]);
    assert.equal(said[0].speech, "等等");
    assert.equal(e.advanceTime("morning", -1).time, "night");
    assert.equal(e.advanceTime("morning", 0.5).time, "morning");
});

test("地圖：幹道只存一次；沒有底圖時大地點不疊在一起；鄰接只算有路的", () => {
    const input = { seed: 1, map_settings: { title: "山", header: "圖" }, regions: ["a", "b", "c"].map((id, i) => ({ id, l1_name_cn: id, l1_name_en: id, river_count: 0, geography: "plains" as const, adjacent_to: i === 1 ? ["a", "c"] : ["b"], l2_nodes: ["塔"], l3_nodes: [] })) };
    const map = generateMap(input, { features: [] } as never);
    assert.equal(new Set(map.l1Nodes.map(n => `${n.x},${n.y}`)).size, 3);
    assert.equal(map.trunkRoutes.length, new Set(map.trunkRoutes.map(r => r.path)).size);
    assert.equal(e.getAdjacentNodeIds("a", map).length, map.edges.filter(edge => edge.includes("a")).length);
});

test("除錯記錄記回送出那一局，等回覆時換到別局也一樣", async () => {
    const one: string[] = [], two: string[] = [];
    setModel(() => { e.setDMDebugCallback((_, text) => two.push(text)); return scene; });
    e.setDMDebugCallback((_, text) => one.push(text));
    await e.dmScene(ctx(), api());
    e.setDMDebugCallback(null);
    assert.equal(one.length, 2);
    assert.equal(two.length, 0);
});

test("世界描述裡的 $ 照字面送出", async () => {
    setModel(() => "");
    await e.generateWorldSkeleton("x", [], api(), { tone: "$& $1 元" }).catch(() => undefined);
    assert.match(sent(), /風格基調：\$& \$1 元/);
});
