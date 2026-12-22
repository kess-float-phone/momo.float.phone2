import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import type { MemoryEntry } from "../../lib/memory-types";
import { KEYWORD_WEIGHT, STALE_RECENCY, VECTOR_WEIGHT, hybridRelevance, linkedExtraCount, putGuaranteedFirst, rankLongTermMemories, roomWeightedScore, spreadLinkedMemories } from "../../lib/memory-scoring";
import { LINK_TYPE_QUOTA, MAX_PERSON_LINKS_PER_ENTRY, MEMORY_LINKS_KEY, MEMORY_LINKS_PREFIX, STYLE_MULTIPLIER, addLinks, buildAutoLinks, linkGeneration, linkKey, loadLinkBackfillCursor, loadLinks, mergeLinks, moodLinkStrength, resetAllLinkBackfill, resetLinkBackfill, type LinkMap } from "../../lib/memory-links";
import { LINK_BACKFILL_VERSION, needsLinkBackfill, planLinkBackfill, prepareBackfill, scheduleLinkBackfill } from "../../lib/memory-link-backfill";
import { MAX_ENTITY_GUARANTEED, currentUserBurst, entityGuaranteeCap, extractEntitySignals, lookupEntityCandidates } from "../../lib/memory-entity-recall";
import { BOX_MATCH_THRESHOLD, CONTINUATION_THRESHOLD, analyzeContinuation, buildBoxLightIndex, cachedBoxIndexIds, continuationFloor, getBoxLightIndex, lookupBoxCandidates } from "../../lib/memory-event-continuation";
import { kvGet, kvSet } from "../../lib/kv-db";
import { DAY, HOUR, NOW, mem } from "./helpers/factory";

const estimate = (text: string) => text.length;
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
const settle = () => new Promise(resolve => setImmediate(resolve));

// ── 1. 房間權重 ───────────────────────────────────────

test("房間權重：相關度＝向量 85%＋關鍵字 15%，再照房間的三個權重合成", () => {
    assert.equal(VECTOR_WEIGHT, 0.85);
    assert.equal(KEYWORD_WEIGHT, 0.15);
    close(hybridRelevance(1, 0), 0.85);
    close(hybridRelevance(0, 1), 0.15);
    close(hybridRelevance(0.6, 0.5), 0.85 * 0.6 + 0.15 * 0.5);
    // 心裡：0.6／0.1／0.3
    close(roomWeightedScore("bond", 0.8, 0.5, 0.4), 0.6 * 0.8 + 0.1 * 0.5 + 0.3 * 0.4);
    // 近況：0.5／0.3／0.2
    close(roomWeightedScore("recent", 0.8, 0.5, 0.4), 0.5 * 0.8 + 0.3 * 0.5 + 0.2 * 0.4);
    // 放不下：不看時近
    close(roomWeightedScore("unresolved", 0.8, 1, 0.4), 0.7 * 0.8 + 0.3 * 0.4);
});

test("房間權重：時近低於 0.1 時，那份權重平分給相關度與重要度", () => {
    const stale = STALE_RECENCY / 2;
    close(roomWeightedScore("recent", 0.8, stale, 0.4), (0.5 + 0.15) * 0.8 + (0.2 + 0.15) * 0.4);
    close(roomWeightedScore("bond", 0.8, stale, 0.4), (0.6 + 0.05) * 0.8 + (0.3 + 0.05) * 0.4);
    // 剛好 0.1 不算舊
    close(roomWeightedScore("recent", 0.8, STALE_RECENCY, 0.4), 0.5 * 0.8 + 0.3 * STALE_RECENCY + 0.2 * 0.4);
});

test("房間權重：沒有向量時（只靠關鍵字）也照房間算，舊而重要的放不下排過剛發生的瑣事", () => {
    const fresh = mem({ ageDays: 0.1, content: "海邊煙火很好看", importance: 0.2, meta: { room: "recent" } });
    const old = mem({ ageDays: 200, content: "海邊煙火那晚吵架", importance: 0.9, meta: { room: "unresolved" } });
    const ranked = rankLongTermMemories([fresh, old], {
        queryEmbedding: null, queryText: "海邊煙火", now: NOW, limit: 2, tokenBudget: 1000, estimateTokens: estimate,
    });
    assert.deepEqual(ranked.map(entry => entry.id), [old.id, fresh.id]);
});

test("房間權重：有向量時相似度一樣，心裡的重要記憶排過近況", () => {
    const embedding = [1, 0, 0];
    const recent = mem({ ageDays: 1, importance: 0.3, embedding, meta: { room: "recent" } });
    const bond = mem({ ageDays: 1, importance: 0.9, embedding, meta: { room: "bond" } });
    const ranked = rankLongTermMemories([recent, bond], {
        queryEmbedding: embedding, now: NOW, limit: 2, tokenBudget: 1000, estimateTokens: estimate,
    });
    assert.equal(ranked[0].id, bond.id);
});

// ── 2. 連結 ───────────────────────────────────────────

test("連結：24 小時內建時間連結，越近越強", () => {
    const a = mem({ ageDays: 0 });
    const b = mem({ ageDays: 0.5 });
    const c = mem({ ageDays: 3 });
    const links = buildAutoLinks([a], [b, c]);
    close(links[linkKey(a.id, b.id)].s, 0.5 - 0.2 * 0.5);
    assert.equal(links[linkKey(a.id, b.id)].t, "time");
    assert.equal(links[linkKey(a.id, c.id)], undefined);
});

test("連結：心情在情緒平面上夠近才連，越近越強；太平淡或太遠不連", () => {
    close(moodLinkStrength(mem({ meta: { mood: "sad" } }), mem({ meta: { mood: "sad" } })), 0.55);
    const sadLonely = moodLinkStrength(mem({ meta: { mood: "sad" } }), mem({ meta: { mood: "lonely" } }));
    close(sadLonely, 0.25 + 0.3 * (1 - Math.hypot(0.1, 0.1) / 0.35));
    assert.equal(moodLinkStrength(mem({ meta: { mood: "happy" } }), mem({ meta: { mood: "sad" } })), 0);
    assert.equal(moodLinkStrength(mem({ meta: { mood: "happy" } }), mem({})), 0);
    const fresh = mem({ ageDays: 0, meta: { mood: "sad" } });
    const far = mem({ ageDays: 20, meta: { mood: "lonely" } });
    const happy = mem({ ageDays: 10, meta: { mood: "happy" } });
    const links = buildAutoLinks([fresh], [far, happy]);
    assert.equal(links[linkKey(fresh.id, far.id)].t, "mood");
    assert.equal(links[linkKey(fresh.id, happy.id)], undefined);
});

test("連結：少見的標籤建人事連結，很多記憶都有的標籤不算", () => {
    const common = Array.from({ length: 6 }, (_, i) => mem({ ageDays: 40 + i, tags: ["我們"] }));
    const friend = mem({ ageDays: 60, tags: ["阿哲"] });
    const fresh = mem({ ageDays: 0, tags: ["阿哲", "我們"] });
    const links = buildAutoLinks([fresh], [...common, friend]);
    assert.deepEqual(links[linkKey(fresh.id, friend.id)], { t: "person", s: 0.6 });
    assert.ok(common.every(entry => !links[linkKey(fresh.id, entry.id)]));
});

test("連結：人事連結每條最多 8 條（時間最近的），標籤超過 15 條記憶就不算少見", () => {
    // 2000 條記憶裡 12 條有「阿哲」：少見，但只連最近的 8 條
    const filler = Array.from({ length: 1988 }, (_, i) => mem({ ageDays: 100 + i }));
    const friends = Array.from({ length: 12 }, (_, i) => mem({ ageDays: 5 + i * 3, tags: ["阿哲"] }));
    const fresh = mem({ ageDays: 0, tags: ["阿哲"] });
    const links = buildAutoLinks([fresh], [...filler, ...friends]);
    const person = friends.filter(entry => links[linkKey(fresh.id, entry.id)]?.t === "person");
    assert.equal(person.length, MAX_PERSON_LINKS_PER_ENTRY);
    assert.deepEqual(person.map(entry => entry.id), friends.slice(0, 8).map(entry => entry.id));
    // 同一個標籤有 20 條（5% 是 100，但絕對上限 15）：不建人事連結
    const crowd = Array.from({ length: 20 }, (_, i) => mem({ ageDays: 5 + i * 3, tags: ["小澄"] }));
    const other = mem({ ageDays: 0, tags: ["小澄"] });
    const crowdLinks = buildAutoLinks([other], [...filler, ...crowd]);
    assert.ok(!Object.values(crowdLinks).some(link => link.t === "person"));
});

test("連結：超過總上限時每一類照配額留，人事連結再多也擠不掉時間和心情", () => {
    const added: LinkMap = {};
    for (let i = 0; i < 7000; i++) added[`p${i}|q${i}`] = { t: "person", s: 0.6 };
    for (let i = 0; i < 500; i++) added[`t${i}|u${i}`] = { t: "time", s: 0.3 };
    for (let i = 0; i < 300; i++) added[`m${i}|n${i}`] = { t: "mood", s: 0.3 };
    const merged = mergeLinks({}, added);
    const count = (t: string) => Object.values(merged).filter(link => link.t === t).length;
    assert.equal(Object.keys(merged).length, 6000);
    assert.equal(count("time"), 500);
    assert.equal(count("mood"), 300);
    assert.equal(count("person"), 5200);
    assert.ok(count("person") > LINK_TYPE_QUOTA.person);
});

test("連結：一條新記憶的時間／心情連結最多 8 條，取時間最近的", () => {
    const others = Array.from({ length: 12 }, (_, i) => mem({ ageDays: (i + 1) / 24 }));
    const fresh = mem({ ageDays: 0 });
    const links = buildAutoLinks([fresh], others);
    const linked = others.filter(entry => links[linkKey(fresh.id, entry.id)]);
    assert.equal(linked.length, 8);
    assert.deepEqual(linked.map(entry => entry.id), others.slice(0, 8).map(entry => entry.id));
});

test("連結擴散：扣掉點名名額後的三分之一、最多 5 條", () => {
    assert.equal(linkedExtraCount(15), 5);
    assert.equal(linkedExtraCount(12), 4);
    assert.equal(linkedExtraCount(12, 6), 2);
    assert.equal(linkedExtraCount(2), 0);
    const seeds = [mem({}), mem({}), mem({})];
    const neighbors = Array.from({ length: 8 }, () => mem({}));
    const filler = Array.from({ length: 4 }, () => mem({}));
    const links: LinkMap = {};
    neighbors.forEach((entry, i) => { links[linkKey(seeds[0].id, entry.id)] = { t: "time", s: 0.9 - i * 0.01 }; });
    const ordered = [...seeds, ...filler, ...neighbors];
    const spread = spreadLinkedMemories(ordered, 3, linkedExtraCount(15), links, STYLE_MULTIPLIER.story);
    assert.deepEqual(spread.slice(3, 8).map(entry => entry.id), neighbors.slice(0, 5).map(entry => entry.id));
    assert.deepEqual(spread.slice(8, 12).map(entry => entry.id), filler.map(entry => entry.id));
    assert.equal(spread.length, ordered.length);
});

test("連結擴散：點名占掉的名額越多，順著連結帶出的越少", () => {
    const embedding = [1, 0];
    const seeds = Array.from({ length: 3 }, () => mem({ importance: 0.9, embedding }));
    const named = Array.from({ length: 6 }, () => mem({ importance: 0.1, embedding: [0, 1], ageDays: 100 }));
    const linked = Array.from({ length: 6 }, () => mem({ importance: 0.1, embedding: [0, 1], ageDays: 200 }));
    const links: LinkMap = {};
    linked.forEach(entry => { links[linkKey(seeds[0].id, entry.id)] = { t: "time", s: 0.9 }; });
    const ranked = rankLongTermMemories([...seeds, ...named, ...linked], {
        queryEmbedding: embedding, now: NOW, limit: 12, tokenBudget: 10_000, estimateTokens: estimate,
        links, linkWeights: STYLE_MULTIPLIER.story, guaranteed: named.map(entry => entry.id), guaranteedCap: 6,
    });
    // 6 條點名、3 條種子，連結只帶 floor((12-6)/3) = 2 條往前
    assert.deepEqual(ranked.slice(0, 6).map(entry => entry.id).sort(), named.map(entry => entry.id).sort());
    assert.deepEqual(ranked.slice(6, 9).map(entry => entry.id), seeds.map(entry => entry.id));
    assert.equal(ranked.slice(9, 11).filter(entry => linked.some(l => l.id === entry.id)).length, 2);
});

test("聯想方式：敘事型順著時間想，感性型順著心情想", () => {
    const seed = mem({});
    const byTime = mem({});
    const byMood = mem({});
    const other = mem({});
    const links: LinkMap = {
        [linkKey(seed.id, byTime.id)]: { t: "time", s: 0.5 },
        [linkKey(seed.id, byMood.id)]: { t: "mood", s: 0.5 },
    };
    const ordered = [seed, other, byTime, byMood];
    const story = spreadLinkedMemories(ordered, 1, 1, links, STYLE_MULTIPLIER.story);
    assert.equal(story[1].id, byTime.id);
    const feeling = spreadLinkedMemories(ordered, 1, 1, links, STYLE_MULTIPLIER.feeling);
    assert.equal(feeling[1].id, byMood.id);
    const logic = spreadLinkedMemories(ordered, 1, 1, links, STYLE_MULTIPLIER.logic);
    // 分析型：時間與心情都不夠強，不往前帶
    assert.deepEqual(logic.map(entry => entry.id), ordered.map(entry => entry.id));
});

test("連結存放：每個角色自己一個 key；舊版共用的那份一定合併進來，確定寫進資料庫前不刪舊的", async () => {
    const legacy = { cLegacy: { "a|b": { t: "time", s: 0.4 } }, cOther: { "c|d": { t: "mood", s: 0.3 } } };
    kvSet(MEMORY_LINKS_KEY, JSON.stringify(legacy));
    // 自己的 key 已經有東西：舊的照樣合併進來
    kvSet(MEMORY_LINKS_PREFIX + "cLegacy", JSON.stringify({ v: 2, links: { "a|e": { t: "person", s: 0.6 } } }));
    assert.deepEqual(Object.keys(loadLinks("cLegacy")).sort(), ["a|b", "a|e"]);
    addLinks("cLegacy", { "a|f": { t: "time", s: 0.3 } });
    const own = JSON.parse(kvGet(MEMORY_LINKS_PREFIX + "cLegacy")!);
    assert.deepEqual(Object.keys(own.links).sort(), ["a|b", "a|e", "a|f"]);
    // 測試環境沒有 IndexedDB，新的那份沒能確定寫進資料庫：舊的不刪
    await settle();
    assert.deepEqual(Object.keys(JSON.parse(kvGet(MEMORY_LINKS_KEY)!)).sort(), ["cLegacy", "cOther"]);
    assert.deepEqual(loadLinks("cOther"), legacy.cOther);
    // kv 被換掉（例如還原備份）會重新讀
    kvSet(MEMORY_LINKS_KEY, JSON.stringify({}));
    kvSet(MEMORY_LINKS_PREFIX + "cLegacy", JSON.stringify({ v: 2, links: { "x|y": { t: "cause", s: 0.7 } } }));
    assert.deepEqual(Object.keys(loadLinks("cLegacy")), ["x|y"]);
});

// ── 3. 點名必到 ───────────────────────────────────────

test("點名：從「還記得 X 嗎」「有個朋友叫 X」「X 之前」、少見標籤認出名字", () => {
    assert.deepEqual(extractEntitySignals("你還記得小澄嗎").map(s => s.key), ["小澄"]);
    assert.ok(extractEntitySignals("我有個朋友叫阿哲，你記得嗎").some(s => s.key === "阿哲"));
    assert.deepEqual(extractEntitySignals("阿哲之前說要搬家").map(s => s.key), ["阿哲"]);
    assert.deepEqual(extractEntitySignals("你記得「霧嵐」嗎").map(s => s.key).includes("霧嵐"), true);
    // 代名詞、泛稱不算
    assert.deepEqual(extractEntitySignals("你還記得我們嗎"), []);
    // 剛好是某條記憶的少見標籤
    const entries = [mem({ tags: ["淡水老街"] }), ...Array.from({ length: 5 }, () => mem({ tags: ["日常"] }))];
    assert.deepEqual(extractEntitySignals("週末想再去淡水老街走走", entries).map(s => s.key), ["淡水老街"]);
    assert.ok(!extractEntitySignals("今天的日常", entries).some(s => s.key === "日常"));
});

test("點名：時間、日常用語、稱呼、叮嚀、叫外賣都不算名字", () => {
    for (const text of ["工作又出問題了", "明天也要上班", "真的呢", "記得吃藥！", "叫外賣，好餓", "早上又下雨了", "老公又加班", "記得帶傘喔"]) {
        assert.deepEqual(extractEntitySignals(text), [], text);
    }
});

test("點名：角色、使用者、群成員的名字不算", () => {
    assert.deepEqual(extractEntitySignals("夏以晝之前說過", [], ["夏以晝", "小雨"]), []);
    assert.deepEqual(extractEntitySignals("你還記得小雨嗎", [], ["夏以晝", "小雨"]), []);
    assert.deepEqual(extractEntitySignals("你還記得小澄嗎", [], ["夏以晝", "小雨"]).map(s => s.key), ["小澄"]);
});

test("點名：只靠標籤認出的最多 2 個", () => {
    const entries = ["淡水", "九份", "平溪", "猴硐"].map(tag => mem({ tags: [tag] }));
    const filler = Array.from({ length: 40 }, () => mem({ tags: ["日常"] }));
    const signals = extractEntitySignals("想去淡水、九份、平溪、猴硐", [...entries, ...filler]);
    assert.equal(signals.filter(s => s.source === "tag").length, 2);
});

test("點名：只看使用者最後連續說的幾則；最後一則是角色說的就不點名", () => {
    const history = [
        { role: "user", content: "你還記得小澄嗎" },
        { role: "assistant", content: "記得啊" },
    ];
    assert.equal(currentUserBurst(history), "");
    assert.equal(currentUserBurst([...history, { role: "user", content: "她最近" }, { role: "user", content: "好嗎" }]), "她最近\n好嗎");
});

test("點名：對得上的記憶保留名額，分數再低也入選；反芻不會把它換掉", () => {
    const embedding = [1, 0];
    const strong = Array.from({ length: 5 }, () => mem({ importance: 0.9, embedding, content: "很相關的事" }));
    const named = mem({ ageDays: 300, importance: 0.1, embedding: [0, 1], content: "和小澄去看海", tags: ["小澄"] });
    const unresolved = mem({ importance: 1, content: "還放不下的事", meta: { room: "unresolved" } });
    const all = [...strong, named, unresolved];
    const signals = extractEntitySignals("你還記得小澄嗎", all);
    const guaranteed = lookupEntityCandidates(signals, all, all, entityGuaranteeCap(3)).map(c => c.entry.id);
    assert.deepEqual(guaranteed, [named.id]);
    const base = { queryEmbedding: embedding, now: NOW, limit: 3, tokenBudget: 1000, estimateTokens: estimate };
    assert.ok(!rankLongTermMemories(all, base).some(entry => entry.id === named.id));
    const ranked = rankLongTermMemories(all, { ...base, guaranteed, guaranteedCap: 2, rng: () => 0, ruminationChance: 1 });
    assert.equal(ranked[0].id, named.id);
    assert.ok(ranked.some(entry => entry.id === unresolved.id));
    assert.equal(ranked.length, 3);
    // 重排序之後也排最前面
    assert.equal(putGuaranteedFirst([...strong, named], guaranteed)[0].id, named.id);
});

test("點名：候選比名額多時，照這次的排序分數取，不是照重要度", () => {
    const embedding = [1, 0];
    const relevant = mem({ importance: 0.1, embedding, content: "和小澄聊工作", tags: ["小澄"] });
    const important = mem({ importance: 1, embedding: [0, 1], content: "小澄生日", tags: ["小澄"] });
    const filler = Array.from({ length: 60 }, () => mem({ importance: 0.5, embedding, content: "別的事" }));
    const all = [relevant, important, ...filler];
    const candidates = lookupEntityCandidates(extractEntitySignals("你還記得小澄嗎", all), all, all, 4).map(c => c.entry.id);
    assert.deepEqual(candidates, [important.id, relevant.id]);
    const ranked = rankLongTermMemories(all, {
        queryEmbedding: embedding, now: NOW, limit: 3, tokenBudget: 10_000, estimateTokens: estimate, guaranteed: candidates, guaranteedCap: 1,
    });
    assert.equal(ranked[0].id, relevant.id);
    assert.ok(!ranked.some(entry => entry.id === important.id) || ranked.indexOf(important) > 0);
    assert.deepEqual(putGuaranteedFirst([...filler.slice(0, 2), relevant, important], candidates, 1)[0].id, relevant.id);
});

test("點名：最多 6 條、不超過總條數一半；同一個名字對上太多條（標籤或內文）就不保證", () => {
    assert.equal(MAX_ENTITY_GUARANTEED, 6);
    assert.equal(entityGuaranteeCap(12), 6);
    assert.equal(entityGuaranteeCap(4), 2);
    assert.equal(entityGuaranteeCap(30), 6);
    const filler = Array.from({ length: 190 }, () => mem({ content: "別的事" }));
    const tagged = Array.from({ length: 10 }, (_, i) => mem({ importance: i / 10, tags: ["小澄"] }));
    const corpus = [...tagged, ...filler];
    const signals = extractEntitySignals("你還記得小澄嗎");
    const hits = lookupEntityCandidates(signals, corpus, corpus, entityGuaranteeCap(12));
    assert.equal(hits.length, 6);
    assert.equal(lookupEntityCandidates(signals, corpus, corpus, entityGuaranteeCap(4)).length, 2);
    // 標籤對上太多條（10 條 > 8% 與 3 條的較大者）：不保證
    assert.equal(lookupEntityCandidates(signals, tagged, tagged).length, 0);
    // 只在內文出現、而且出現在很多條裡：不保證
    const crowd = Array.from({ length: 20 }, () => mem({ content: "小澄今天也很可愛" }));
    assert.equal(lookupEntityCandidates(signals, crowd, crowd).length, 0);
    const few = [mem({ content: "小澄說想養貓" }), ...Array.from({ length: 20 }, () => mem({ content: "別的事" }))];
    assert.equal(lookupEntityCandidates(signals, few, few)[0].source, "content");
    // 只靠句首認出的中文名字不看內文
    assert.equal(lookupEntityCandidates(extractEntitySignals("小澄呢"), few, few).length, 0);
});

test("點名：收進整合過事件盒的記憶由那一盒代表", () => {
    const member = mem({ content: "跟小澄在海邊放煙火", tags: ["小澄"] });
    const box = mem({ content: "那年夏天在海邊的整段經過", meta: { origin: "box", memberIds: [member.id], integratedCount: 1, integratedIds: [member.id], title: "海邊煙火" } });
    const pool = [box];
    const hits = lookupEntityCandidates(extractEntitySignals("你還記得小澄嗎"), pool, [box, member]);
    assert.deepEqual(hits.map(h => h.entry.id), [box.id]);
    const byTitle = lookupEntityCandidates(extractEntitySignals("你記得「海邊煙火」嗎"), pool, [box, member]);
    assert.equal(byTitle[0].source, "box_title");
});

// ── 4. 接著說之前的事 ─────────────────────────────────

const user = (content: string) => ({ role: "user", content });
const assistant = (content: string) => ({ role: "assistant", content });

test("接著說：短句、報結果、有指代、前面幾則也沒說是什麼 → 算接著說", () => {
    const yes = analyzeContinuation([assistant("晚安"), user("那個考試過了！")]);
    assert.ok(yes.score >= CONTINUATION_THRESHOLD, String(yes.score));
    assert.equal(yes.continuing, true);
    assert.deepEqual(yes.queries[0], { text: "考試", weight: 1 });
    // 整句太短（4 個字以內）不拿來查
    assert.ok(analyzeContinuation([user("考試過了！")]).queries.every(q => q.text === "考試"));
    // 完整的句子不算
    assert.equal(analyzeContinuation([user("我今天下午去公園散步，天氣很好，還看到一隻貓")]).continuing, false);
    // 前面幾則已經說了是什麼：主模型看得到，不用查盒
    assert.equal(analyzeContinuation([user("明天要考駕照"), assistant("加油"), user("那個過了！")]).continuing, false);
    // 最後一則不是使用者
    assert.equal(analyzeContinuation([user("那個過了！"), assistant("恭喜")]).continuing, false);
});

test("接著說：只有結果詞（好了、到了、我到了、來了、走了、沒了）不算；只有指代沒東西可查也不查", () => {
    const ctx = [user("今天好累"), assistant("辛苦了，早點休息吧")];
    for (const text of ["好了", "到了", "我到了", "來了", "走了", "沒了", "嗯嗯好了", "他呢"]) {
        const r = analyzeContinuation([...ctx, user(text)]);
        assert.equal(r.continuing, false, text);
        assert.deepEqual(r.queries, [], text);
    }
});

function integratedBox(title: string, story: string, members: MemoryEntry[]): MemoryEntry {
    return mem({ content: story, meta: { origin: "box", title, memberIds: members.map(m => m.id), integratedCount: 1, integratedIds: members.map(m => m.id) } });
}

test("接著說：輕量索引只收分數過門檻的盒，墊高的分數照公式", () => {
    const examMember = mem({ content: "期末考前一直熬夜念書", tags: ["期末考試"] });
    const exam = integratedBox("期末考試", "期末考那陣子每天熬夜，最後一科考完鬆了一口氣", [examMember]);
    const moveMember = mem({ content: "週末搬到新家", tags: ["搬家"] });
    const move = integratedBox("搬家", "搬到新家的整個過程", [moveMember]);
    const entries = [exam, examMember, move, moveMember];
    const index = buildBoxLightIndex(entries);
    const hits = lookupBoxCandidates(index, [{ text: "考試", weight: 1 }]);
    assert.deepEqual(hits.map(h => h.boxId), [exam.id]);
    assert.ok(hits[0].score >= BOX_MATCH_THRESHOLD);
    close(continuationFloor(hits[0], 0.8), 0.7 + 0.4 * hits[0].score * 1 * (0.75 + 0.25 * 0.8));
    // 只沾到一點邊（覆蓋不到 45%）不收
    assert.deepEqual(lookupBoxCandidates(index, [{ text: "考慮一下晚餐吃什麼好呢", weight: 1 }]), []);
    // 墊高後排進名額（沒有任何查詢線索時，其餘照時間）
    const others = Array.from({ length: 4 }, () => mem({ importance: 0.6, content: "別的事" }));
    const floors = { [exam.id]: continuationFloor(hits[0], 0.8) };
    const ranked = rankLongTermMemories([...others, exam, move], {
        queryEmbedding: null, queryText: "", now: NOW, limit: 2, tokenBudget: 10_000, estimateTokens: estimate, floors,
    });
    assert.equal(ranked[0].id, exam.id);
    const plain = rankLongTermMemories([...others, exam, move], {
        queryEmbedding: null, queryText: "", now: NOW, limit: 6, tokenBudget: 10_000, estimateTokens: estimate,
    });
    const floored = rankLongTermMemories([...others, exam, move], {
        queryEmbedding: null, queryText: "", now: NOW, limit: 6, tokenBudget: 10_000, estimateTokens: estimate, floors,
    });
    assert.deepEqual(floored.slice(1).map(e => e.id), plain.filter(e => e.id !== exam.id).map(e => e.id));
});

test("接著說：成員內文要對上至少 2 組字；結果詞不拿去比", () => {
    const member = mem({ content: "我們終於到了海邊，看到了日出" });
    const other = mem({ content: "那天搬家搬到很晚" });
    const box = mem({ content: "", meta: { origin: "box", memberIds: [member.id, other.id], title: "夏天旅行" } });
    const index = buildBoxLightIndex([box, member, other]);
    assert.deepEqual(lookupBoxCandidates(index, [{ text: "到了", weight: 0.7 }]), []);
    assert.deepEqual(lookupBoxCandidates(index, [{ text: "日出", weight: 1 }]), []);
    assert.equal(lookupBoxCandidates(index, [{ text: "終於到了海邊", weight: 1 }])[0]?.source, "member_content");
});

test("接著說：索引在閒置時建、回覆時不當場建；盒沒變沿用，最多記住 2 個角色", () => {
    const member = mem({ content: "面試準備", tags: ["面試"] });
    const box = integratedBox("面試", "面試的經過", [member]);
    const jobs: Array<() => void> = [];
    const later = (run: () => void) => { jobs.push(run); };
    assert.equal(getBoxLightIndex("cIdx", [box, member], later), null);
    assert.equal(jobs.length, 1);
    // 還在建：不重複排
    assert.equal(getBoxLightIndex("cIdx", [box, member], later), null);
    assert.equal(jobs.length, 1);
    jobs.shift()!();
    const first = getBoxLightIndex("cIdx", [box, member], later);
    assert.ok(first);
    assert.equal(getBoxLightIndex("cIdx", [box, member], later), first);
    const edited = { ...member, updatedAt: new Date(NOW + HOUR).toISOString() };
    assert.equal(getBoxLightIndex("cIdx", [box, edited], later), null);
    jobs.shift()!();
    for (const id of ["cIdx2", "cIdx3"]) {
        getBoxLightIndex(id, [box, member], later);
        jobs.shift()!();
    }
    assert.deepEqual(cachedBoxIndexIds(), ["cIdx2", "cIdx3"]);
});

// ── 5. 補建舊記憶的連結 ───────────────────────────────

function deepFreeze<T>(value: T): T {
    if (value && typeof value === "object") {
        Object.freeze(value);
        for (const item of Object.values(value as Record<string, unknown>)) deepFreeze(item);
    }
    return value;
}

test("補建：一小批一小批往前推，最後補完；記憶本身完全不變", () => {
    const entries = Array.from({ length: 95 }, (_, i) => mem({
        ageDays: i / 6,
        content: `舊記憶 ${i}`,
        tags: i % 40 === 0 ? ["阿哲"] : [],
        embedding: [i, 1],
        meta: { mood: i % 2 ? "sad" : "lonely", room: "bond" },
    }));
    const snapshot = JSON.stringify(entries);
    deepFreeze(entries);
    const prep = prepareBackfill(entries);
    let cursor = undefined as ReturnType<typeof planLinkBackfill>["cursor"] | undefined;
    let steps = 0;
    let total = 0;
    const links: LinkMap = {};
    for (;;) {
        const step = planLinkBackfill(entries, cursor, 40, prep);
        if (step.processed === 0) break;
        Object.assign(links, step.added);
        total += step.processed;
        cursor = step.cursor;
        steps++;
        if (step.done) break;
    }
    assert.equal(steps, 3);
    assert.equal(total, 95);
    assert.equal(cursor!.ver, LINK_BACKFILL_VERSION);
    assert.ok(Object.keys(links).length > 0);
    assert.ok(Object.values(links).some(link => link.t === "person"));
    assert.equal(needsLinkBackfill(entries, cursor), false);
    assert.equal(planLinkBackfill(entries, cursor).processed, 0);
    assert.equal(JSON.stringify(entries), snapshot);
    // 版本不同就從頭來
    assert.equal(needsLinkBackfill(entries, { ver: LINK_BACKFILL_VERSION + 1, after: cursor!.after }), true);
});

test("補建：進度的排序與比對用同一種比法（大小寫、符號也一致）", () => {
    const at = new Date(NOW).toISOString();
    const entries = ["B", "a", "_", "Z"].map(id => ({ ...mem({ content: "x" }), id, createdAt: at }));
    let cursor = undefined as ReturnType<typeof planLinkBackfill>["cursor"] | undefined;
    const seen: number[] = [];
    for (let i = 0; i < 5; i++) {
        const step = planLinkBackfill(entries, cursor, 1);
        if (step.processed === 0) break;
        seen.push(step.processed);
        cursor = step.cursor;
    }
    assert.equal(seen.length, 4);
    assert.equal(needsLinkBackfill(entries, cursor), false);
});

test("補建：排在閒置時跑、只寫連結；剛補過不重跑，清掉進度會從頭再補", async () => {
    const entries = Array.from({ length: 30 }, (_, i) => mem({ characterId: "cFill", ageDays: i / 4, content: `事 ${i}` }));
    const snapshot = JSON.stringify(entries);
    deepFreeze(entries);
    const runs: Array<() => void> = [];
    const scheduler = (run: () => void) => { runs.push(run); };
    assert.equal(scheduleLinkBackfill("cFill", entries, { scheduler, now: NOW }), true);
    // 還沒跑完不會再排
    assert.equal(scheduleLinkBackfill("cFill", entries, { scheduler, now: NOW + DAY }), false);
    await settle();
    runs.shift()!();
    assert.ok(Object.keys(loadLinks("cFill")).length > 0);
    assert.equal(loadLinkBackfillCursor("cFill")?.ver, LINK_BACKFILL_VERSION);
    assert.equal(needsLinkBackfill(entries, loadLinkBackfillCursor("cFill")), false);
    // 都補完了：不排
    assert.equal(scheduleLinkBackfill("cFill", entries, { scheduler, now: NOW + 2 * DAY }), false);
    resetLinkBackfill("cFill");
    assert.equal(loadLinkBackfillCursor("cFill"), undefined);
    assert.ok(Object.keys(loadLinks("cFill")).length > 0);
    assert.equal(scheduleLinkBackfill("cFill", entries, { scheduler, now: NOW + 3 * DAY }), true);
    await settle();
    runs.shift()!();
    assert.equal(JSON.stringify(entries), snapshot);
});

test("補建：跑之前重讀記憶，連到已刪記憶的連結清掉；還原備份後正在跑的放棄", async () => {
    const entries = Array.from({ length: 10 }, (_, i) => mem({ characterId: "cGen", ageDays: i / 4, content: `事 ${i}` }));
    addLinks("cGen", { [linkKey(entries[0].id, "gone")]: { t: "time", s: 0.4 } });
    const runs: Array<() => void> = [];
    const scheduler = (run: () => void) => { runs.push(run); };
    assert.equal(scheduleLinkBackfill("cGen", entries, { scheduler, now: NOW, reload: async () => entries }), true);
    await settle();
    runs.shift()!();
    assert.ok(!Object.keys(loadLinks("cGen")).some(key => key.includes("gone")));
    // 還原備份：進度清掉、世代加一；排好但還沒跑的補建放棄
    resetLinkBackfill("cGen");
    assert.equal(scheduleLinkBackfill("cGen", entries, { scheduler, now: NOW + DAY, reload: async () => entries }), true);
    const before = linkGeneration();
    resetAllLinkBackfill();
    assert.equal(linkGeneration(), before + 1);
    await settle();
    if (runs.length) runs.shift()!();
    assert.equal(loadLinkBackfillCursor("cGen"), undefined);
});
