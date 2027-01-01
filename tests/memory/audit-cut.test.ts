// 查錯 47～60：寫到一半不當成完成、不存成記憶；提示詞前後不打架（假 API）
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import { formatIsoDate, getWeekStartIso } from "../../lib/calendar-utils";

const HALF = { truncated: "他們說好星期天去碼頭找" };
const SCENE = "碼頭的風很大，他把圍巾遞過來，兩個人沿著欄杆走了很久，誰也沒有先開口。";

test("攻略本：停在半路的結局不算完結，這一局留著；收完整的才完結", async () => {
    const { id } = newChar();
    const sb = await import("../../lib/strategy-book");
    setModel(() => `【劇情】\n${SCENE}\n【選項】\nA. 好。\nB. 不要。\nC. 看著他。`);
    const game = await sb.startStrategyGame({ characterId: id, mode: "novel", totalRounds: 5 } as never);
    setModel(() => ({ truncated: `【心動】+5\n【結局】燈亮了\n【正文】${SCENE}我朝他招手，和他一起登上了` }));
    await assert.rejects(sb.finishStrategyGame(game), /沒收完整/);
    assert.equal(sb.loadStrategyGames().find(item => item.id === game.id)?.status, "playing");
    assert.equal(calls.length, 1, "沒有自動多送");
    setModel(() => `【結局】燈亮了\n【正文】${SCENE}${SCENE}\n【評語】好。`);
    assert.equal((await sb.finishStrategyGame(game)).status, "ended");
});

test("攻略本：沒設定名字時旁白用「對方」，有名字照舊用名字", async () => {
    const { strategyNarrationRules } = await import("../../lib/strategy-book");
    const rule = (userName: string) => strategyNarrationRules({ character: { name: "阿澈" }, userName } as never)[0];
    assert.match(rule("對方"), /旁白提到對方就寫「對方」/);
    assert.doesNotMatch(rule("對方"), /對方用名字/);
    assert.match(rule("小晴"), /小晴用名字/);
    assert.match(rule("對方"), /敘述裡不用「你」「妳」/);
});

test("漫卷、共創、簡介：沒收完整就丟錯，不存；收完整照舊", async () => {
    const { id } = newChar();
    const { summarizeVnChapter } = await import("../../lib/vn-engine");
    const cc = await import("../../lib/cocreate-engine");
    const { generateBriefPersonaText } = await import("../../lib/brief-persona");
    const vn = () => summarizeVnChapter(id, [{ role: "user", rawContent: "走吧" }] as never);
    const session = { id: "c", title: "海邊", partnerCharacterId: id, chapters: [], messages: [1, 2, 3].map(i => ({ id: `m${i}`, role: i % 2 ? "user" : "assistant", mode: "discuss", content: `第${i}句`, createdAt: `2026-01-0${i}` })) } as never;
    const memory = () => cc.generateCoCreateSessionMemory(session);
    const chapter = { id: "ch", num: "01", title: "起點", titleEn: "", content: SCENE, words: 30 } as never;
    const archive = () => cc.generateCoCreateChapterAutoArchive(session, chapter);
    setModel(() => HALF);
    await assert.rejects(vn(), /沒收完整/);
    await assert.rejects(memory(), /沒收完整/);
    await assert.rejects(generateBriefPersonaText({ id, name: "阿澈", persona: "站長" } as never), /沒收完整/);
    setModel(() => ({ truncated: "<chapter_summary>他們走到" }));
    await assert.rejects(archive(), cc.CoCreateCutError);
    setModel(() => ({ truncated: "<chapter_summary>他們走到碼頭。</chapter_summary><archive_note>看得" }));
    assert.equal((await archive())?.summary, "他們走到碼頭。");
    setModel(() => "他們說好星期天去碼頭。");
    assert.equal(await vn(), "他們說好星期天去碼頭。");
    assert.equal((await memory())?.memory, "他們說好星期天去碼頭。");
});

test("黑市小劇場：沒收完整不結束也不寫記憶；外框拆掉", async () => {
    const { id } = newChar();
    const bs = await import("../../lib/black-market-storage");
    const { summarizeAndRecordBlackMarketScene } = await import("../../lib/black-market-scene-engine");
    bs.copyBlackMarketTheaterToVault(bs.getBlackMarketCatalog()[0]);
    const theater = bs.getOwnedBlackMarketTheaters()[0];
    const { session } = bs.startBlackMarketSceneSession({ localTheaterId: theater.localId, characterId: id, characterName: "阿澈", userName: "小晴" });
    bs.appendBlackMarketSceneMessage(session!.id, "user", "那班船開了嗎？");
    setModel(() => HALF);
    await assert.rejects(summarizeAndRecordBlackMarketScene(session!.id), /沒收完整/);
    assert.equal(bs.getBlackMarketSceneSession(session!.id)?.status, "active");
    assert.equal(bs.loadAllBlackMarketTheaterProjectionEntries().length, 0);
    setModel(() => "```\n阿澈說在等船。\n```");
    assert.equal((await summarizeAndRecordBlackMarketScene(session!.id)).summary, "阿澈說在等船。");
});

test("核心記憶：外框拆掉再入庫；只剩空框就留舊版", async () => {
    const { id } = newChar();
    const { runCoreMemoryPipeline } = await import("../../lib/core-memory-builder");
    const { loadMemoryEntries } = await import("../../lib/memory-storage");
    const cores = async () => (await loadMemoryEntries(id)).filter(entry => entry.type === "core").map(entry => entry.content);
    await put(id, `lt_${id}`, "他們在六月一起搬家。");
    setModel(() => "```\n\n```");
    await runCoreMemoryPipeline(id, "阿澈");
    assert.deepEqual(await cores(), []);
    setModel(() => "```\n他們在六月一起搬家。\n```");
    await runCoreMemoryPipeline(id, "阿澈");
    assert.deepEqual(await cores(), ["他們在六月一起搬家。"]);
});

test("冒險：故事裡只說原因和重試；總結沒收完整留著原本的，也不會每一步重送", async () => {
    newChar();
    const map = await import("../../lib/map-rpg-engine");
    assert.equal(map.emptyReason("LLM 返回了空內容；model=x；finishReason=stop"), "這一輪沒有收到內容，再試一次。");
    assert.equal(map.emptyReason("內容被服務商的安全過濾擋下，換個說法再試"), "內容被服務商的安全過濾擋下，換個說法再試");
    const { loadAdventureSummary, loadAdventureSummaryConfig, saveAdventureSummaryConfig } = await import("../../lib/map-storage");
    saveAdventureSummaryConfig({ ...loadAdventureSummaryConfig(), interval: 2 });
    const save = (count: number) => ({ worldId: "w1", gameDay: 1, agents: [], journal: Array.from({ length: count }, (_, i) => ({ timestamp: "", locationName: "港口", text: `第${i}件事` })) }) as never;
    const { loadApiConfigs } = await import("../../lib/settings-storage");
    setModel(() => HALF);
    assert.equal(map.shouldAutoSummarize(save(2)), true);
    await assert.rejects(map.generateAdventureSummary(save(2), "海邊", loadApiConfigs()[0]), /沒收完整/);
    assert.equal(loadAdventureSummary("w1"), null);
    assert.deepEqual([map.shouldAutoSummarize(save(3)), map.shouldAutoSummarize(save(4))], [false, true]);
    setModel(() => ({ truncated: '{"paragraphs":["港口的燈亮了。","他們' }));
    await assert.rejects(map.generateEnding({ worldLore: "", recentJournal: [], companionNames: [], partyStatus: null } as never, loadApiConfigs()[0]), /沒收完整/);
});

test("工坊：便籤牆關著就不列進功能，並說明沒有入口", async () => {
    const { QA_BASE_KNOWLEDGE_MD } = await import("../../lib/qa-knowledge");
    const { QA_FAQ_DOC_MD } = await import("../../lib/qa-faq");
    const { NOTE_WALL_UI_ENABLED } = await import("../../lib/feature-flags");
    assert.equal(NOTE_WALL_UI_ENABLED, false);
    assert.deepEqual(QA_BASE_KNOWLEDGE_MD.split("\n").filter(line => line.includes("便籤牆")).length, 1);
    assert.match(QA_BASE_KNOWLEDGE_MD, /沒有入口的：便籤牆/);
    assert.doesNotMatch(QA_FAQ_DOC_MD, /便籤牆/);
});

test("一起排：今天從現在排的人，例子和條數跟剩下的時段一致；整天的照舊", async () => {
    newChar();
    saveCharacters(["甲甲", "乙乙"].map((name, i) => ({ ...createCharacter({ name, persona: "人設", avatar: null, tags: [] } as never), id: `d${i}` })) as never);
    const { buildBatchMessages, planScheduleBatches } = await import("../../lib/calendar-batch");
    const today = formatIsoDate(new Date()), week = getWeekStartIso(new Date());
    const [plan] = planScheduleBatches(["d0", "d1"], week);
    const text = (nowMinute: number) => {
        for (const member of plan.members) Object.assign(member, { today, nowMinute, dates: [today] });
        return buildBatchMessages(plan, week).map(message => String(message.content)).join("\n");
    };
    const late = text(16 * 60 + 48);
    assert.match(late, /今天從 16:48 之後開始排/);
    assert.match(late, /\|16:50\|17:20\|/);
    assert.match(late, /今天只從那個時間排到睡覺/);
    assert.doesNotMatch(late, /每個人每一天排 8～14 條|07:10/);
    assert.match(text(23 * 60 + 58), /\|23:40\|23:59\|/);
    const early = text(5 * 60);
    assert.match(early, /07:10\|07:40/);
    assert.match(early, /每個人每一天排 8～14 條（含吃飯與移動），從起床到睡覺；最後一個人/);
});
