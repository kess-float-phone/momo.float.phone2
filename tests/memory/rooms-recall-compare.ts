import "./helpers/memory-kit";
import { installClock, rng, tick } from "./helpers/memory-sim";
import { writeFileSync } from "node:fs";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import { loadBindingConfig, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import { loadMemoryConfig, saveMemoryConfig, saveMemoryEntry, loadMemoryEntries } from "../../lib/memory-storage";
import { retrieveMemoriesForPrompt } from "../../lib/memory-service";
import { planConsolidation } from "../../lib/memory-consolidation";
import { roomOf } from "../../lib/memory-rooms";
import { kvSet } from "../../lib/kv-db";
import { RECALL_STATS_KEY } from "../../lib/memory-dynamics";
const DAY = 86_400_000, T0 = Date.parse("2026-12-20T04:00:00Z");
const vec = (t: string) => { const o = new Array(96).fill(0.01); for (let i = 0; i + 1 < t.length; i++) o[(t.charCodeAt(i) * 31 + t.charCodeAt(i + 1)) % 96] += 1; return o; };
const old = globalThis.fetch;
globalThis.fetch = (async (u: string, init: { body: string }) => { if (!String(u).includes("vec.test")) return old(u, init as never); const input = JSON.parse(init.body).input; const list = Array.isArray(input) ? input : [input]; return Response.json({ data: list.map((t: string, index: number) => ({ index, embedding: vec(t) })) }); }) as never;
const DAILY = ["中午吃了咖哩飯", "請客的菜單改成火鍋", "下班搭錯公車", "買了一盆薄荷", "洗衣機壞了叫人來修", "晚餐煮壞一鍋湯", "去超市補貨買牛奶", "換了新窗簾", "打翻咖啡弄髒桌子", "睡到中午才起床", "把鑰匙弄丟又找到", "整理書櫃一整個下午"];
const BIG: Record<string, string[]> = { relationship: ["第一次說喜歡我", "吵架之後在陽台和好", "答應以後生氣也不掛電話", "說我是她最信任的人", "一起看海時牽了手", "把家裡的備份鑰匙給我"], emotion: ["外婆過世哭了一整晚", "升遷沒過很沮喪", "被朋友誤會很委屈", "拿到錄取通知開心到發抖"], experience: ["一起去花蓮看日出", "陪她搬家到高雄", "她動了盲腸手術", "一起養了貓叫麻糬"], preference: ["不吃香菜", "怕打雷", "喜歡下雨天散步"], promise: ["約好春天去日本", "答應陪她去看牙醫"] };
const NAMES = ["小晴", "麻糬", "花蓮", "日本", "薄荷", "高雄"];
const SIZES = [26, 26, 60, 120, 180, 250, 320, 400];
(async () => {
  installClock(T0); const rand = rng(11); Math.random = rng(5); const pick = <T,>(l: readonly T[]) => l[Math.floor(rand() * l.length)];
  const ids = SIZES.map((_, i) => `cmp${i}`);
  saveCharacters(ids.map(id => ({ ...createCharacter({ name: "阿澈", persona: "艦長", avatar: null, tags: [] } as never), id })) as never);
  saveApiConfigs([{ id: "api1", name: "a", baseUrl: "http://llm.test/v1", apiKey: "k", defaultModel: "m" }, { id: "vec", name: "v", baseUrl: "http://vec.test/v1", apiKey: "k", defaultModel: "text-embedding-3-small" }] as never);
  const b = loadBindingConfig(); b.globalDefaults = { ...b.globalDefaults, apiConfigId: "api1" }; saveMemoryConfig({ ...loadMemoryConfig(), digestEnabled: false });
  const stats: Record<string, Record<string, object>> = {}, all: Record<string, any[]> = {};
  ids.forEach((id, c) => { stats[id] = {}; all[id] = []; for (let i = 0; i < SIZES[c]; i++) {
    const daily = rand() < 0.65, cat = daily ? "daily" : pick(Object.keys(BIG)), base = daily ? pick(DAILY) : pick(BIG[cat]);
    const age = Math.pow(rand(), 1.6) * (SIZES[c] < 100 ? 40 : 300), who = rand() < 0.2 ? `和${pick(NAMES)}` : "", imp = daily ? pick([0.25, 0.25, 0.5, 0.5, 0.5, 0.75]) : pick([0.25, 0.5, 0.5, 0.75, 0.75, 1]);
    const at = new Date(T0 - age * DAY).toISOString(), content = `她${who}${base}${rand() < 0.5 ? "，" + pick(["那天下著雨", "後來笑了很久", "還拍了照片", "說下次再來", "累得馬上睡著"]) : ""}（第${i}件）`;
    const days = Math.floor(rand() * 5), room = cat === "daily" || cat === "experience" ? "recent" : undefined;
    const moved = room && (imp >= 0.75 || (imp >= 0.5 && age > 1) || days >= 3);
    if (days) stats[id][`${id}_${i}`] = { days, lastDay: "2026-12-10", last: T0 - Math.min(age, rand() * 20) * DAY };
    all[id].push({ id: `${id}_${i}`, characterId: id, sourceApp: "chat", type: "long_term", content, importance: imp, category: cat, createdAt: at, updatedAt: at, embedding: c % 2 ? vec(content) : undefined, sourceSessionIds: [], metadata: room ? moved ? { room: "bond", roomFrom: "recent", roomMovedAt: at } : { room } : {} });
  } });
  kvSet(RECALL_STATS_KEY, JSON.stringify(stats)); const out: any[] = [], rooms: any = {};
  for (const [c, id] of ids.entries()) {
    (b as any).embeddingApiConfigId = c % 2 ? "vec" : undefined; saveBindingConfig(b);
    const { updates } = planConsolidation(all[id], stats[id] as never, T0); const map = new Map(updates.map(e => [e.id, e]));
    for (const e of all[id]) await saveMemoryEntry(map.get(e.id) ?? e);
    const list = await loadMemoryEntries(id); rooms[id] = { n: list.length, bond: list.filter(e => roomOf(e) === "bond").length, recent: list.filter(e => roomOf(e) === "recent").length, bondDaily: list.filter(e => roomOf(e) === "bond" && e.category === "daily").length, dormant: list.filter(e => e.metadata?.dormant).length };
    const qs: [string, string][] = [];
    for (let i = 0; i < 20; i++) qs.push(["日期", pick(["昨天", "前天", "上週", "三天前", "12/5", "上個月", "11月", "這週", "五天前", "12月10日"]) + pick(["我們做了什麼？", "發生的事你還記得嗎", "我吃了什麼來著", "我心情是不是很差"])]);
    for (let i = 0; i < 20; i++) qs.push(["點名", pick(NAMES) + pick(["最近怎麼樣", "那次你還記得嗎", "的事後來呢", "我今天又想到了"])]);
    for (let i = 0; i < 10; i++) qs.push(["短答", pick(["嗯", "好", "晚安", "哈哈", "是喔"])]);
    for (let i = 0; i < 10; i++) qs.push(["一般", pick(["你還記得我們吵架和好那次嗎", "我好累喔想哭", "晚餐要吃什麼好", "你覺得我最怕什麼", "下雨了想出門走走", "以後會不會離開我", "幫我想請客要煮什麼", "我升遷又沒過"])]);
    for (const [kind, q] of qs) {
      Math.random = rng(q.length * 7 + c); // 每題固定亂數
      const got = await retrieveMemoriesForPrompt(id, q, loadMemoryConfig(), { history: [{ role: "assistant", content: "在忙嗎？" }, { role: "user", content: q }], answeringNow: true, participantNames: ["阿澈"] });
      out.push({ id, n: SIZES[c], kind, q, got: got.map(e => e.id) });
    }
  }
  writeFileSync(process.argv[2], JSON.stringify({ out, rooms, info: Object.fromEntries(Object.values(all).flat().map((e: any) => [e.id, { t: e.content, i: e.importance, c: e.category, age: Math.round((T0 - Date.parse(e.createdAt)) / DAY) }])) }));
  process.exit(0);
})();
