// 讓他像真人一樣想起事情：聊過才算、沒接的放幾天、小事只剩大概、偶爾自己想起一件。全部假資料，不打 API。
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import "./helpers/memory-kit";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { saveUserIdentities } from "../../lib/settings-storage";
import { kvRemove, kvSet } from "../../lib/kv-db";
import { loadMemoryConfig, saveMemoryEntry } from "../../lib/memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { formatLongTermMemories } from "../../lib/memory-injector";
import { loadRecallStats, recordRecall } from "../../lib/memory-dynamics";
import { recordAppRecall, recordMemoryUsage } from "../../lib/memory-usage-log";
import { effectiveImportance } from "../../lib/memory-scoring";
import { FADED_NOTE, LIFELIKE, MEMORY_TALK_KEY, REST_DAYS, SPARK_EVERY_DAYS, gistOf, onThisDay, pickSpark, settleTalk, shouldFade, sparkCandidates } from "../../lib/memory-lifelike";
import type { MemoryEntry } from "../../lib/memory-types";

const DAY = 86_400_000, ZONE = "Asia/Taipei";
const iso = (at: number) => new Date(at).toISOString();
let seq = 0;
const newChar = () => {
    const id = `life_${++seq}`;
    saveCharacters([...loadCharacters(), { ...createCharacter({ name: "周遠", persona: "畫家", avatar: null, tags: [] } as never), id, timeZone: ZONE }] as never);
    return id;
};
const mem = (characterId: string, id: string, content: string, over: Partial<MemoryEntry> = {}, ago = 40): MemoryEntry => ({
    id: `${characterId}_${id}`, characterId, sourceApp: "chat", type: "long_term", content, importance: 0.5, category: "experience", tags: [],
    createdAt: iso(Date.now() - ago * DAY), updatedAt: iso(Date.now() - ago * DAY), ...over,
});
const line = (role: "user" | "assistant", content: string, at: number) => ({ role, content, createdAt: iso(at) }) as never;
const recall = (id: string, history: unknown[]) => retrieveMemoriesForPrompt(id, "", loadMemoryConfig(), { history: history as never });

beforeEach(() => {
    Object.assign(LIFELIKE, { talkedCounts: true, restUnanswered: true, fadeSmall: true, randomRecall: true });
    kvRemove(MEMORY_TALK_KEY);
    saveUserIdentities([{ id: "u1", name: "小晴" } as never]);
});

test("每天放進提示詞、沒人聊：30 天後分數沒有變高；關掉開關就跟以前一樣", () => {
    const who = newChar(), entry = mem(who, "a", "一起去陶藝教室捏了歪掉的花瓶"), now = Date.now();
    const before = effectiveImportance(entry, undefined, now);
    const daily = () => { for (let d = 30; d >= 0; d -= 1) recordMemoryUsage("s", who, [entry], [], now - d * DAY, { history: [line("assistant", "早安", now - d * DAY + 1000), line("user", "早", now - d * DAY + 2000)] }); };
    daily(); recordAppRecall(who, [entry], now);
    assert.equal(loadRecallStats(who)[entry.id], undefined);
    assert.equal(effectiveImportance(entry, loadRecallStats(who)[entry.id], now), before);
    LIFELIKE.talkedCounts = false;
    daily();
    assert.ok(effectiveImportance(entry, loadRecallStats(who)[entry.id], now) > before);
});

test("他講到、她接著聊才算；她先問起的也算；只有他講、她換話題的不算", () => {
    const now = Date.now(), pot = "一起去陶藝教室捏了歪掉的花瓶";
    const run = (before: string, his: string, answer: string) => {
        const who = newChar(), entry = mem(who, "a", pot);
        const start = [line("user", before, now - 5000)];
        assert.deepEqual(settleTalk({ characterId: who, sessionId: "s", history: start, memories: [entry], now: now - 4000 }), []);
        return settleTalk({ characterId: who, sessionId: "s", history: [...start, line("assistant", his, now - 3000), line("user", answer, now - 1000)], memories: [entry], now }).length;
    };
    assert.equal(run("晚餐吃什麼", "想到那次陶藝教室", "花瓶還在我桌上"), 1);
    assert.equal(run("晚餐吃什麼", "想到那次陶藝教室", "然後呢"), 1);
    assert.equal(run("陶藝教室好玩嗎", "陶藝教室啊，手很髒", "嗯"), 1);
    assert.equal(run("晚餐吃什麼", "想到那次陶藝教室", "我想吃拉麵"), 0);
    assert.equal(run("晚餐吃什麼", "拉麵吧", "好"), 0);
});

test("以前累積的天數不動；之後真的聊到的另外記，分得出來", () => {
    const who = newChar(), now = Date.now();
    recordRecall(who, ["old"], now - 3 * DAY); recordRecall(who, ["old"], now - 2 * DAY);
    recordRecall(who, ["old"], now, true); recordRecall(who, ["old"], now, true);
    const stat = loadRecallStats(who).old;
    assert.deepEqual([stat.days, stat.talk, stat.lastTalk], [3, 1, now]);
});

test("他提過、她沒接：隔天不再出現；同一件事的另一條也是；她問起就出現；放滿天數回來", async () => {
    const who = newChar(), now = Date.now();
    const pot = mem(who, "pot", "一起去陶藝教室捏了歪掉的花瓶"), twin = mem(who, "twin", "在陶藝教室把花瓶送去燒"), sea = mem(who, "sea", "颱風前一天去海堤撿貝殼");
    for (const entry of [pot, twin, sea]) await saveMemoryEntry(entry);
    const said = now - DAY, history = [line("user", "晚餐吃什麼", said - 2000), line("assistant", "想到那次陶藝教室的花瓶", said), line("user", "我想吃拉麵", said + 1000)];
    settleTalk({ characterId: who, sessionId: "s", history: history.slice(0, 1), memories: [pot], now: said - 1000 });
    settleTalk({ characterId: who, sessionId: "s", history, memories: [], now: said + 2000 });
    const ids = async (last: string) => (await recall(who, [...history, line("user", last, now)])).map(entry => entry.id.split("_").pop()).sort();
    assert.deepEqual(await ids("今天好累，想出去走走"), ["sea"]);
    assert.deepEqual(await ids("那個花瓶你收在哪"), ["pot", "sea", "twin"]);
    LIFELIKE.restUnanswered = false;
    assert.deepEqual(await ids("今天好累，想出去走走"), ["pot", "sea", "twin"]);
    LIFELIKE.restUnanswered = true;
    kvSet(MEMORY_TALK_KEY, JSON.stringify({ [who]: { rests: [{ id: pot.id, words: ["陶藝", "花瓶"], at: now - (REST_DAYS + 0.1) * DAY }] } }));
    assert.deepEqual(await ids("今天好累，想出去走走"), ["pot", "sea", "twin"]);
});

test("約定、喜好、身體、重要日子，提了沒接也照常在", async () => {
    const who = newChar(), now = Date.now();
    const kept = [mem(who, "p", "約好一起去陶藝教室", { category: "promise" }), mem(who, "l", "她喜歡陶藝教室的味道", { category: "preference" }), mem(who, "b", "她在陶藝教室過敏", {}), mem(who, "d", "生日那天在陶藝教室過的", {})];
    for (const entry of kept) await saveMemoryEntry(entry);
    kvSet(MEMORY_TALK_KEY, JSON.stringify({ [who]: { rests: kept.map(entry => ({ id: entry.id, words: ["陶藝教室", "教室"], at: now - DAY })) } }));
    // 過敏那類固定列在核心那邊，想起的記憶不再重複；兩邊合起來一條都不少
    const sent = [...await recall(who, [line("user", "今天好累，想出去走走", now)]), ...await retrieveCoreMemoriesForPrompt(who, loadMemoryConfig())].map(entry => entry.content).join("\n");
    for (const entry of kept) assert.ok(sent.includes(entry.content), entry.content);
});

test("滿半年的小事只剩大概：重要的、約定、喜好、身體、重要日子、常駐、看不出幾分的都照原文；改過錯字的小事一樣看分數", () => {
    const now = Date.now(), fade = (over: Partial<MemoryEntry>, content = "晚餐煮了咖哩飯，馬鈴薯沒有熟", ago = 200) => shouldFade(mem("x", "a", content, { importance: 0.25, category: "daily", ...over }, ago), now, ZONE);
    assert.deepEqual([fade({}), fade({ importance: 0 }), fade({ metadata: { origin: "user_edited" } })], [true, true, true]);
    for (const over of [{ importance: 0.5 }, { importance: 0.75 }, { importance: undefined as never }, { category: "promise" as const }, { category: "preference" as const }, { type: "core" as const }, { metadata: { pinnedUntil: iso(now + 9 * DAY) } }]) assert.equal(fade(over), false, JSON.stringify(over));
    for (const text of ["她對花生過敏，那天吃錯了", "生日那天吃了蛋糕", "她不喜歡香菜，挑出來了", "回診完去買豆花"]) assert.equal(fade({}, text), false, text);
    assert.equal(fade({}, undefined, 179), false);
    assert.equal(fade({ metadata: { talked: { first: iso(now - 200 * DAY), last: iso(now - 20 * DAY), days: 2 } } }), false);
});

test("模糊的那行：不寫確切日期、不改寫一個字、沒有多出人名；她在問就給原文；存著的沒動", async () => {
    const who = newChar(), now = Date.now(), text = "下雨天在巷口等公車，林澄把傘借給我們，6 點半才到家";
    const small = mem(who, "s", text, { importance: 0.25, category: "daily" }, 200), big = mem(who, "b", "在天文台看到土星環，兩個人都沒說話", { importance: 0.75 }, 200);
    await saveMemoryEntry(small); await saveMemoryEntry(big);
    const show = async (last: string) => formatLongTermMemories(await recall(who, [line("user", last, now)]), { now, timeZone: ZONE });
    const vague = (await show("今天好累，想出去走走")).split("\n");
    const row = vague.find(item => item.includes(FADED_NOTE))!;
    assert.match(row, /大概半年前 下雨天在巷口等公車……/);
    assert.doesNotMatch(row, /林澄|\d/);
    assert.ok(vague.some(item => item.includes("在天文台看到土星環，兩個人都沒說話") && !item.includes(FADED_NOTE)));
    for (const ask of ["你還記得下雨那次嗎", "剛剛公車好擠"]) assert.ok((await show(ask)).includes(text), ask);
    LIFELIKE.fadeSmall = false;
    assert.ok((await show("今天好累，想出去走走")).includes(text));
});

test("取大概時不會斷在意思相反的地方", () => {
    assert.equal(gistOf("本來要去爬山，結果下大雨，就在家看電影，還烤了餅乾"), "本來要去爬山，結果下大雨，就在家看電影……");
    assert.equal(gistOf("雖然很想去看展，但是票賣完了"), "雖然很想去看展，但是票賣完了");
    assert.equal(gistOf("睡過頭了"), "睡過頭了");
});

test("偶爾自己想起一件：剛開始不馬上來、兩次至少隔 10 天、挑往年這幾天的、講過就收起來", async () => {
    const who = newChar(), start = Date.parse("2026-12-30T12:00:00Z");
    const old = (id: string, content: string, at: string, over: Partial<MemoryEntry> = {}) => mem(who, id, content, { createdAt: at, updatedAt: at, metadata: { mood: "happy" }, ...over });
    const year = old("y", "在河堤放天燈，許了一樣的願", "2025-12-29T12:00:00Z"), other = old("o", "半夜去看流星雨", "2026-08-12T12:00:00Z");
    const load = async () => [year, other];
    const at = (now: number, rng = () => 0) => pickSpark({ characterId: who, history: [line("user", "晚餐吃什麼", now)], now, load, rng });
    assert.equal(await at(start), null);
    assert.equal(await at(start + 0.5 * DAY), null);
    assert.equal((await at(start + 1.1 * DAY))?.id, year.id);
    const later = start + 1.1 * DAY + 3_600_000;
    assert.equal((await at(later))?.id, year.id);
    settleTalk({ characterId: who, sessionId: "s", history: [], memories: [year], now: later });
    settleTalk({ characterId: who, sessionId: "s", history: [line("assistant", "想起那次河堤放天燈", later + 1000), line("user", "我想吃拉麵", later + 2000)], memories: [], now: later + 3000 });
    const seen: number[] = [];
    for (let d = 0; d < 40; d += 1) { const now = later + 4000 + d * DAY; if (await at(now)) seen.push(d); }
    assert.ok(seen.length >= 2 && seen[0] >= SPARK_EVERY_DAYS - 1);
    seen.forEach((d, i) => { if (i) assert.ok(d - seen[i - 1] >= SPARK_EVERY_DAYS, String(seen)); });
    LIFELIKE.randomRecall = false;
    assert.equal(await at(start + 90 * DAY), null);
});

test("想起的只挑真的發生過的好事；她難過時不提", async () => {
    const who = newChar(), now = Date.now(), one = (id: string, content: string, over: Partial<MemoryEntry> = {}, ago = 120) => mem(who, id, content, over, ago);
    const good = one("good", "在河堤放天燈，許了一樣的願", { metadata: { mood: "happy", howKnown: "self" } });
    const bad = [one("1", "吵架之後冷戰兩天"), one("2", "在故事裡一起逃出城堡"), one("3", "夢見一起搬到海邊", { metadata: { howKnown: "story" } }), one("4", "去看煙火", { metadata: { mood: "sad" } }), one("5", "約好去看煙火", { category: "promise" }), one("6", "買了新拖鞋", { importance: 0.25 }), one("7", "上週去看煙火", {}, 7), one("8", "可能去過那間店", { metadata: { howKnown: "guess" } }), one("9", "以前去過的海邊", { metadata: { origin: "import" } })];
    assert.deepEqual(sparkCandidates(who, [good, ...bad], now).map(entry => entry.id), [good.id]);
    kvSet(MEMORY_TALK_KEY, JSON.stringify({ [who]: { spark: { next: now - DAY } } }));
    assert.equal(await pickSpark({ characterId: who, history: [line("user", "今天好難過", now)], now, load: async () => [good] }), null);
    assert.equal((await pickSpark({ characterId: who, history: [line("user", "今天吃拉麵", now)], now, load: async () => [good] }))?.id, good.id);
});

test("往年的這幾天：跨年也算，今年的不算", () => {
    const now = Date.parse("2027-01-01T12:00:00Z"), on = (at: string) => onThisDay(mem("x", "a", "看煙火", { createdAt: at }), now, ZONE);
    assert.deepEqual([on("2025-12-30T12:00:00Z"), on("2026-01-03T12:00:00Z"), on("2026-12-30T12:00:00Z"), on("2025-06-01T12:00:00Z")], [true, true, false, false]);
});
