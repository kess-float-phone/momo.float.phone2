// 兩個人平常的稱呼、超愛、講故事、糾正不丟事實：Even 看出來的五點。都走真的整理流程，只有模型是假的
process.env.TZ = "Asia/Taipei";
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { loadMemoryEntriesByType } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { runDigest } from "../../lib/memory-digest";
import { loadCognitionState } from "../../lib/memory-cognition";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { learnCalls } from "../../lib/memory-calls";
import { correctedText } from "../../lib/memory-correct";
import type { MemoryEntry } from "../../lib/memory-types";

type Line = ["她" | "他", string];
type Who = { persona?: string; bio?: string; gender?: string };
const PAD: Line[] = [["她", "我在搭捷運"], ["他", "喝水了沒"], ["她", "喝了"], ["他", "那就好"]];
function person({ persona, bio = "", gender = "女" }: Who = {}) {
  saveUserIdentities([{ id: "u1", name: "小滿", gender, bio } as never]);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "u1" } });
  return newChar(persona ? { persona } : {});
}
const talk = (sid: string, lines: Line[]) => lines.forEach(([who, content], i) => pushChatMessage({ sessionId: sid, role: who === "她" ? "user" : "assistant", content, createdAt: new Date(Date.now() - (90 - i) * 60_000).toISOString() } as never));
const summarize = async (id: string, items: object[]) => {
  setModel(p => kind(p) === "sum" ? JSON.stringify(items.map(item => ({ importance: 3, ...item }))) : "[]");
  const result = await runSummarizationPipeline(id, "阿澈");
  assert.equal(result.success, true, result.error);
  assert.equal(calls.filter(p => kind(p) === "sum").length, 1, "只打一次");
  return loadMemoryEntriesByType(id, "long_term");
};
/** 一句話整理成一條記憶，看有沒有存進去 */
const kept = async (said: Line[], claim: string, who: Who = {}, at = said.length) => {
  const { id, sid } = person(who); talk(sid, [...said, ...PAD]);
  const hers = said[at - 1][0] === "她";
  const about = /小滿|她/.test(claim);
  const saved = await summarize(id, [{ content: claim, about_user: about, ...(about && hers ? { proof: [[`T${at}`, said[at - 1][1]]] } : {}), without_user: "" }]);
  // 「昨天」後面會自己補上日期
  return saved.some(entry => entry.content.replace(/（\d[^）]*）/g, "") === claim);
};
const cog = async (id: string, output: object) => {
  setModel(p => kind(p) === "cog" ? JSON.stringify(output) : kind(p) === "core" ? "小滿和阿澈在一起" : "[]");
  const result = await runCoreMemoryPipeline(id, "阿澈", { force: true });
  assert.equal(result.success, true, result.error);
  return loadCognitionState(id);
};
const texts = (list: Array<{ text: string }>) => list.map(item => item.text);
const N = (text: string, from = "N1") => ({ text, from: [from] });
const check = async (rows: Array<[Line[], string, boolean, Who?]>) => {
  const bad: string[] = [];
  for (const [said, claim, ok, who] of rows) if (await kept(said, claim, who) !== ok) bad.push(`${said.map(line => line.join("：")).join(" / ")} → ${claim}（應該${ok ? "存" : "擋"}）`);
  assert.deepEqual(bad, []);
};

test("1 稱呼不是別人：聊天裡沒別的線索也不當成錯", () => check([
  [[["她", "哥哥昨天接我下班"]], "我昨天接小滿下班", true],
  [[["她", "哥哥我喜歡草莓蛋糕"]], "小滿喜歡草莓蛋糕", true],
  [[["他", "哥哥明天要飛去臨空市出任務"]], "我明天要飛去臨空市出任務", true],
  // 換三種說法
  [[["她", "昨天下班是哥哥來接我的"]], "我昨天接小滿下班", true],
  [[["她", "哥哥～我最喜歡草莓蛋糕了"]], "小滿喜歡草莓蛋糕", true],
  [[["他", "等哥哥後天從臨空市出任務回來"]], "我要去臨空市出任務", true],
  // 另一組稱呼
  [[["她", "寶貝昨天接我下班"]], "我昨天接小滿下班", true],
  [[["她", "寶貝我喜歡草莓蛋糕"]], "小滿喜歡草莓蛋糕", true],
  [[["他", "姊姊明天要飛去臨空市出任務"]], "我明天要飛去臨空市出任務", true],
  [[["她", "姊姊昨天陪我去看牙醫"]], "我昨天陪小滿去看牙醫", true],
]));

test("1 記憶裡用稱呼寫的，認知收得進去", async () => {
  for (const [who, word] of [[{}, "哥哥"], [{ persona: "小滿平常叫他寶貝" }, "寶貝"], [{ persona: "女性。自稱姊姊" }, "姊姊"]] as Array<[Who, string]>) {
    const source = `小滿說${word}不在的時候她會睡不好`;
    for (const claim of [source, "我不在的時候小滿會睡不好"]) {
      const { id } = person(who); await put(id, "m1", source);
      assert.deepEqual(texts((await cog(id, { user_now: [N(claim)] })).user_now), [claim], `${source} → ${claim}`);
    }
  }
});

test("1 知道是在叫誰的時候，真的反過來的照樣擋；每個角色各自算", async () => {
  const called: Line[] = [["她", "哥哥，你在幹嘛"], ["他", "在想妹妹"], ["他", "妹妹，你吃飯了沒"]];
  await check([
    [[...called, ["她", "哥哥昨天接我下班"]], "我昨天接小滿下班", true],
    [[...called, ["她", "哥哥昨天接我下班"]], "小滿昨天接我下班", false],
    [[...called, ["她", "哥哥喜歡抹茶蛋糕"]], "小滿喜歡抹茶蛋糕", false],
    [[...called, ["他", "妹妹昨天把花盆換土了"]], "我昨天把花盆換土了", false],
    [[["她", "姊姊昨天送我回家"]], "小滿昨天送我回家", false, { persona: "女性。小滿都叫她姊姊" }],
    [[["她", "寶貝昨天接我下班"]], "小滿昨天接我下班", false, { bio: "我都叫阿澈寶貝" }],
  ]);
  // 對這個角色來說，妹妹是他自己的稱呼；上一個角色的不會帶過來
  assert.equal(await kept([["她", "妹妹昨天接我下班"]], "我昨天接小滿下班", { persona: "女性。小滿叫她「妹妹」" }), true);
});

test("1 真的別人照舊算別人", () => check([
  [[["她", "我哥哥今天吃了火鍋"]], "小滿今天吃了火鍋", false],
  [[["她", "我哥哥昨天接我下班"]], "我昨天接小滿下班", false],
  [[["她", "我妹妹喜歡草莓蛋糕"]], "小滿喜歡草莓蛋糕", false],
  [[["她", "朋友的妹妹喜歡草莓蛋糕"]], "小滿喜歡草莓蛋糕", false],
  [[["她", "哥哥，我們見一面吧"], ["她", "我哥哥喜歡抹茶蛋糕"]], "小滿喜歡抹茶蛋糕", false],
  [[["她", "哥哥，我們見一面吧"], ["她", "我哥今天吃了火鍋"]], "我今天吃了火鍋", false],
  [[["她", "我朋友喜歡抹茶"]], "小滿喜歡抹茶", false],
  [[["她", "我哥哥今天吃了火鍋"]], "小滿的哥哥今天吃了火鍋", true],
]));

test("5 用稱呼開頭、沒有「我」的句子", () => check([
  [[["她", "妹妹想睡覺了"]], "小滿想睡覺了", true],
  [[["她", "哥哥今天吃了火鍋"]], "我今天吃了火鍋", true],
  [[["他", "哥哥今天吃了火鍋"]], "我今天吃了火鍋", true],
  // 換三種說法
  [[["她", "妹妹好想睡覺喔"]], "小滿想睡覺", true],
  [[["她", "妹妹要去睡覺了"]], "小滿要去睡覺了", true],
  [[["她", "妹妹今天不想睡覺"]], "小滿今天不想睡覺", true],
  // 另一組稱呼
  [[["她", "寶貝想睡覺了"]], "小滿想睡覺了", true],
  [[["她", "姊姊想睡覺了"]], "小滿想睡覺了", true],
  // 還沒看過這樣叫他：說他做得好
  [[["她", "哥哥煮的湯好好喝"]], "小滿說我煮的湯好好喝", true],
  [[["她", "哥哥唱歌好好聽"]], "小滿說我唱歌好好聽", true],
  [[["她", "姊姊唱歌好好聽"]], "小滿說我唱歌好好聽", true],
  [[["她", "我哥哥煮的湯好好喝"]], "小滿說我煮的湯好好喝", false],
  [[["她", "朋友煮的湯好好喝"]], "小滿說我煮的湯好好喝", false],
  // 哥哥不會是她
  [[["她", "哥哥今天吃了火鍋"]], "小滿今天吃了火鍋", false],
  [[["她", "妹妹今天不想睡覺"]], "小滿今天想睡覺", false],
]));

test("2 超愛、好愛、愛死也是明講喜歡；東西可以在前一小句", async () => {
  await check([
    [[["她", "布丁超好吃 我超愛"]], "小滿喜歡吃布丁", true],
    [[["她", "這家的布丁好好吃，好愛"]], "小滿喜歡吃布丁", true],
    [[["她", "我真的很愛布丁"]], "小滿喜歡布丁", true],
    [[["她", "布丁我愛死了"]], "小滿喜歡布丁", true],
    [[["她", "我愛上布丁了"]], "小滿喜歡布丁", true],
    [[["她", "寶貝 我超愛布丁"]], "小滿喜歡布丁", true],
    [[["她", "姊姊做的布丁超好吃 我超愛"]], "小滿喜歡吃布丁", true],
    // 說的是別的東西、別人、不愛
    [[["她", "布丁好貴喔 我超愛貓咪"]], "小滿喜歡吃布丁", false],
    [[["她", "布丁還好，天氣很好，貓咪好可愛 我超愛"]], "小滿喜歡吃布丁", false],
    [[["她", "布丁超好吃 我朋友超愛"]], "小滿喜歡吃布丁", false],
    [[["她", "布丁我沒有很愛"]], "小滿喜歡吃布丁", false],
    [[["她", "布丁我不愛"]], "小滿喜歡吃布丁", false],
    // 我愛你不是喜好
    [[["她", "布丁買好了 我愛你"]], "小滿喜歡吃布丁", false],
    [[["她", "布丁買好了 我超愛你"]], "小滿喜歡吃布丁", false],
    [[["她", "布丁買好了 我好愛哥哥"]], "小滿喜歡吃布丁", false],
  ]);
  // 分兩則傳
  const { id, sid } = person(); talk(sid, [["她", "布丁超好吃"], ["她", "我超愛"], ...PAD]);
  const saved = await summarize(id, [{ content: "小滿喜歡吃布丁", about_user: true, proof: [["T1", "布丁超好吃"], ["T2", "我超愛"]], without_user: "" }]);
  assert.deepEqual(saved.map(e => e.content), ["小滿喜歡吃布丁"]);
});

test("3 聽故事、講故事是真的事；故事裡的才是虛構", async () => {
  const taste = async (source: string, claim: string, metadata: object = {}) => {
    const { id } = person(); await put(id, "m1", source, { metadata } as Partial<MemoryEntry>);
    return texts((await cog(id, { user_likes: [N(claim)] })).user_likes).includes(claim);
  };
  for (const [source, claim] of [
    ["小滿說她喜歡聽我講故事", "小滿喜歡聽我講故事"], ["小滿說她很喜歡寫故事", "小滿喜歡寫故事"], ["小滿說她最喜歡看故事書", "小滿喜歡看故事書"],
    ["小滿說她喜歡睡前聽床邊故事", "小滿喜歡聽床邊故事"], ["小滿說她喜歡跟我討論電影劇情", "小滿喜歡討論電影劇情"], ["小滿說她喜歡玩角色扮演", "小滿喜歡玩角色扮演"],
    ["小滿說她喜歡聽我講昨晚做的夢", "小滿喜歡聽我講昨晚做的夢"], ["小滿說她怕做惡夢", "小滿怕做惡夢"],
  ]) assert.equal(await taste(source, claim), true, source);
  for (const [source, claim, meta] of [
    ["故事裡小滿喜歡養龍", "小滿喜歡養龍"], ["一起寫的故事裡（不是真的發生）：小滿喜歡養龍", "小滿喜歡養龍"], ["劇情裡小滿說她喜歡養龍", "小滿喜歡養龍"], ["我夢到小滿說她喜歡養龍", "小滿喜歡養龍"],
    ["扮演的時候小滿說她喜歡養龍", "小滿喜歡養龍"], ["小滿說她喜歡聽我講故事", "小滿喜歡聽我講故事", { fiction: true }], ["小滿說她喜歡養龍", "小滿喜歡養龍", { howKnown: "story" }],
  ] as Array<[string, string, object?]>) assert.equal(await taste(source, claim, meta), false, source);
  await check([
    [[["她", "我好喜歡聽你講故事"]], "小滿喜歡聽我講故事", true],
    [[["她", "昨晚做惡夢 沒睡好"]], "小滿昨晚沒睡好", true],
    [[["她", "我夢到我在海邊開咖啡店"]], "小滿在海邊開咖啡店", false],
  ]);
});

const correct = async (old: string, said: string, content: string, quote = said) => {
  const { id, sid } = person(); await put(id, "m1", old);
  talk(sid, [["她", said], ...PAD]);
  const saved = await summarize(id, [{ content, about_user: true, proof: [["T1", quote]], correct: "M1", without_user: "" }]);
  return { id, saved: saved.map(e => e.content), m1: saved.find(e => e.id === "m1")! };
};

test("4a 代號指錯：不相干的兩條都留", async () => {
  for (const [old, said, content] of [
    ["小滿喜歡吃海鮮，最愛生蠔", "我喜歡看恐怖電影", "小滿喜歡看恐怖電影"],
    ["小滿不喜歡下雨天", "我不喜歡吃香菜", "小滿不喜歡吃香菜"],
    ["小滿週五要去看牙醫", "我週六要去爬山", "小滿週六要去爬山"],
    ["小滿養了一隻貓叫豆豆", "我養了一盆仙人掌", "小滿養了一盆仙人掌"],
  ]) {
    const { saved } = await correct(old, said, content);
    assert.deepEqual([...saved].sort(), [old, content].sort(), old);
  }
});

test("4b 新的只寫一半：沒被取代的小句留著，錯的不留", async () => {
  for (const [old, said, content, keep, gone] of [
    ["小滿週五要去台中，順便幫媽媽拿藥", "我改成週六去台中", "小滿改成週六去台中", "幫媽媽拿藥", "週五"],
    ["小滿週五要去台中幫媽媽拿藥", "我改成週六去台中了", "小滿改成週六去台中", "幫媽媽拿藥", "週五"],
    ["小滿對蝦子過敏，出門會帶藥", "我不是對蝦子過敏啦 是對花生過敏", "小滿對花生過敏", "出門會帶藥", "蝦子"],
    ["小滿的生日是三月五號，想要一台相機", "我生日是三月八號啦 你記錯了", "小滿的生日是三月八號", "想要一台相機", "五號"],
  ]) {
    const { id, saved, m1 } = await correct(old, said, content);
    assert.equal(saved.length, 1, saved.join("／"));
    assert.ok(m1.content.includes(content) || m1.content.includes("週六"), m1.content);
    assert.ok(m1.content.includes(keep) && !m1.content.includes(gone), m1.content);
    // 留下的那句後面照樣用得到；改掉的不再送給模型、也寫不回來
    const state = await cog(id, { user_now: [N(`小滿要${keep.replace(/^要/, "")}`), N(old)] });
    assert.ok(calls.every(p => !p.includes(old.split("，")[0])), `還在送：${old}`);
    assert.ok(!texts(state.user_now).some(text => text.includes(gone)), texts(state.user_now).join("／"));
  }
});

test("4 真的在講同一件事、整條改掉的，照樣換成對的", async () => {
  for (const [old, said, content] of [
    ["小滿住在北港", "我記錯了 是住南港 不是北港", "小滿住在南港"],
    ["小滿喜歡吃香菜", "我其實不喜歡吃香菜", "小滿不喜歡吃香菜"],
    ["小滿最喜歡的顏色是藍色", "我最喜歡的顏色是綠色啦", "小滿最喜歡的顏色是綠色"],
  ]) {
    const { saved, m1 } = await correct(old, said, content);
    assert.deepEqual(saved, [content]); assert.equal(m1.metadata?.correctedFrom, old);
  }
});

test("消化也認得稱呼", async () => {
  const { id } = person({ persona: "小滿都叫他哥哥" });
  await put(id, "m1", "小滿說哥哥不在的時候她會睡不好"); await put(id, "m2", "哥哥昨天接小滿下班");
  setModel(p => kind(p) === "digest" ? JSON.stringify({ distill: [{ text: "小滿在我不在的時候會睡不好", block: "user_now", from: ["E1"] }, { text: "小滿昨天接我下班", block: "relationship", from: ["E2"] }], insight: "" }) : "[]");
  await runDigest(id, "阿澈", { force: true });
  const state = await loadCognitionState(id);
  assert.deepEqual([texts(state.user_now), texts(state.relationship)], [["小滿在我不在的時候會睡不好"], []]);
});

test("1 稱呼從角色卡、使用者資料、聊天看出來；別人叫的、回答「誰」的不算", () => {
  const who = { user: "小滿", char: "阿澈", gender: "女" };
  const card = (text: string) => learnCalls([{ text, owner: "C" }], [], who), chat = (...lines: Array<["user" | "me", string]>) => learnCalls([], lines.map(([by, text]) => ({ by, text })), who);
  const pick = ({ him, her }: { him: string[]; her: string[] }) => [him, her];
  assert.deepEqual(pick(card("小滿平常叫他寶貝")), [["寶貝"], []]);
  assert.deepEqual(pick(card("平常叫{{user}}寶貝或妹妹。自稱哥哥")), [["哥哥"], ["寶貝", "妹妹"]]);
  assert.deepEqual(pick(card("對{{user}}的稱呼是「小兔子」")), [[], ["小兔子"]]);
  for (const text of ["隊員都叫他老師", "不喜歡別人叫他弟弟", "他叫妹妹起床", "有一個妹妹叫小雨"]) assert.deepEqual(pick(card(text)), [[], []], text);
  assert.deepEqual(pick(learnCalls([{ text: "我都叫他哥哥，他叫我寶貝", owner: "U" }], [], who)), [["哥哥"], ["寶貝"]]);
  assert.deepEqual(pick(chat(["user", "哥哥你在幹嘛"], ["me", "怎麼了，寶貝？"])), [["哥哥"], ["寶貝"]]);
  assert.deepEqual(pick(chat(["me", "昨天誰接你"], ["user", "哥哥"])), [[], []]);
});

test("4 只說改了哪天的，只換日期；沒寫到的人和事都留著", () => {
  const fix = (old: string, next: string, said: string) => correctedText(old, next, [said], ["小滿", "阿澈", "她"]);
  assert.equal(fix("小滿週五要跟阿青去台中", "小滿改成週六去台中", "改週六了"), "小滿週六要跟阿青去台中");
  assert.equal(fix("小滿週五要去台中，順便幫媽媽拿藥", "小滿改成週六", "改週六"), "小滿週六要去台中，順便幫媽媽拿藥");
  assert.equal(fix("小滿有一個弟弟，在念高中", "小滿有一個妹妹", "我是有妹妹 不是弟弟"), "小滿有一個妹妹，在念高中");
  assert.equal(fix("小滿喜歡吃日本拉麵", "小滿喜歡看日本動畫", "我喜歡看日本動畫"), null);
  assert.equal(fix("小滿住台北，養了一隻貓", "小滿現在住高雄", "搬到高雄了"), "小滿現在住高雄，養了一隻貓");
  assert.equal(fix("小滿的媽媽住台北", "小滿住高雄", "我住高雄"), null);
});
