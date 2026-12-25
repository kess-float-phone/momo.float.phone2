// 冒險：DM 回的東西缺欄位、型別錯、被截斷都收得下；失敗說得出原因、不自己重送（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { parseDmScene, parseEnding } from "../../lib/map-dm-parse";
import { companionDeclare, dmScene, generateAdventureSummary, generateWorldSkeleton, type DMContext } from "../../lib/map-rpg-engine";
import { loadApiConfigs } from "../../lib/settings-storage";
import { createInitialSave } from "../../lib/map-storage";

test("型別錯、缺欄位：能用的都留著，不丟例外", () => {
    const scene = parseDmScene(`好的：\n\`\`\`json\n${JSON.stringify({
        narration: ["門開了。", "裡面很暗。"], npc_lines: { speaker: "老闆", text: "誰？" }, situation: 3,
        choices: ["進去", { label: "偷看", stat_check: "DEX" }, { label: "", stat_check: {} }, null, { label: 9, stat_check: { stat: "力氣" }, requires: "鑰匙" }],
        journal: { a: 1 }, gained: "火把、繩子", lost: null, advance: "true", ending: "false", move_to: { 阿澈: "鐘塔", 你: 5 }, world_events: "遠方起霧",
    })}\n\`\`\`\n希望你喜歡`);
    assert.equal(scene.narration, "門開了。\n\n裡面很暗。");
    assert.deepEqual(scene.npcLines, [{ speaker: "老闆", text: "誰？" }]);
    assert.deepEqual(scene.choices, [{ label: "進去" }, { label: "偷看", statCheck: { stat: "dex" } }, { label: "9", requires: "鑰匙" }]);
    assert.equal(scene.journal, "");
    assert.deepEqual(scene.gained, ["火把", "繩子"]);
    assert.deepEqual(scene.lost, []);
    assert.equal(scene.advance, true);
    assert.equal(scene.ending, false);
    assert.deepEqual(scene.moveTo, { 阿澈: "鐘塔" });
    assert.deepEqual(scene.worldEvents, ["遠方起霧"]);
});

test("寫到一半被截斷：已經寫的劇情留得住", () => {
    const whole = JSON.stringify({ narration: "雨越下越大，你們躲進廢棄的車站。牆上還留著去年的時刻表。", npc_lines: [{ speaker: "站長", text: "末班車走了。" }], choices: [{ label: "等天亮" }] });
    for (let cut = 40; cut < whole.length; cut += 1) {
        const scene = parseDmScene(whole.slice(0, cut));
        assert.match(scene.narration, /^雨越下越大/);
    }
    assert.deepEqual(parseDmScene(whole.slice(0, 40), true).choices, [{ label: "繼續" }]);
    for (const bad of ["", "我不能這樣寫", "[]", "null", "{}", "{\"narration\":\"\",\"choices\":[]}"]) assert.throws(() => parseDmScene(bad), bad);
});

test("結局：格式壞掉時整段文字就是結局", () => {
    assert.deepEqual(parseEnding('{"paragraphs":"只有一段"}'), { paragraphs: ["只有一段"], closing: "故事到此結束。" });
    assert.deepEqual(parseEnding('{"paragraphs":["一",null,"二"],"closing":7}'), { paragraphs: ["一", "二"], closing: "7" });
    const plain = `${"天亮以後，鎮上的人才發現鐘塔的燈是亮的。".repeat(2)}\n\n${"他把鑰匙留在桌上，沒有回頭。"}`;
    assert.equal(parseEnding(plain).paragraphs.length, 2);
    assert.throws(() => parseEnding("抱歉"));
});

const ctx = { worldLore: "霧鎮", currentLocation: "車站", eventType: "talk", eventBrief: "", companionNames: [], recentJournal: [], keyChoices: [], gameTime: "" } as unknown as DMContext;

test("錯誤、空白各只送一次，角色沒回成也帶著原因", async () => {
    const { id } = newChar();
    const api = loadApiConfigs()[0];
    for (const bad of ["", "{}", { status: 429 }, { status: 500 }] as const) {
        setModel(() => bad);
        await assert.rejects(dmScene(ctx, api));
        assert.equal(calls.length, 1);
        setModel(() => bad);
        await assert.rejects(generateWorldSkeleton("霧鎮", [], api));
        assert.equal(calls.length, 1);
    }
    setModel(() => ({ status: 429 }));
    const decl = await companionDeclare(id, api);
    assert.equal(decl.failed, true);
    assert.match(decl.failReason ?? "", /429/);
    setModel(() => JSON.stringify({ speech: { a: 1 }, action: 3, affinity: "2" }));
    const odd = await companionDeclare(id, api);
    assert.equal(typeof odd.speech, "string");
    assert.equal(odd.action, "跟隨隊伍");
    assert.equal(odd.affinityDelta, 2);
});

test("總結連按兩下只送一次；世界截斷時原文與「被截斷」都傳得出來", async () => {
    newChar();
    const api = loadApiConfigs()[0];
    const save = createInitialSave("w1", "l1_0");
    let open: (v: string) => void = () => undefined;
    setModel(() => new Promise<string>(resolve => { open = resolve; }));
    const first = generateAdventureSummary(save, "霧鎮", api);
    await assert.rejects(generateAdventureSummary(save, "霧鎮", api));
    while (calls.length === 0) await new Promise(resolve => setTimeout(resolve, 5));
    open("他們在霧裡走了三天。");
    assert.equal(await first, "他們在霧裡走了三天。");
    assert.equal(calls.length, 1);
    const seen: unknown[] = [];
    setModel(() => ({ truncated: "[世界名]霧鎮\n#區域1\n[id]r1\n[中文名]港口\n## L2節點1\n[名稱]碼" }));
    const world = await generateWorldSkeleton("霧鎮", [], api, undefined, (raw, cut) => seen.push(raw.length > 0, cut));
    assert.deepEqual(seen, [true, true]);
    assert.equal(world.world.name, "霧鎮");
});
