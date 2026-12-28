// 夢境劇場：這場夢有多怪、夢裡的其他人；寫到一半斷掉、重複回格式、照抄私聊時怎麼收。假回覆，不打真的 API。
// 設 DREAM_DUMP=資料夾 會把實際送出的內容存成純文字。
import "./helpers/env";
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadCharacterWorldGroups, saveCharacterWorldGroups } from "../../lib/character-world-storage";
import { loadBindingConfig, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import { createOrGetSession, pushChatMessage } from "../../lib/chat-storage";
import { kvSet } from "../../lib/kv-db";
import { cleanWakeStory, dreamKnownPeople, dropQuotedSentences, generateDream, loadDreams, quotesRecentChat } from "../../lib/dream-theatre";
import { buildDreamStoryMessages, generateDreamStoryTurn, loadDreamStories, newDreamStory, type DreamStory, type DreamStoryAction } from "../../lib/dream-story";
import { drawDreamPlan, normalizeDreamCast, normalizeDreamOddness, type DreamPlan } from "../../lib/dream-variety";

type Msg = { role: string; content: string };
type Reply = { text: string; finish?: string };
const WAKE = "天剛亮，阿澈睜開眼睛，盯著天花板看了很久，剛才那些畫面一點一點散掉。他坐起來喝了半杯水，聽見樓下有人推開鐵門，才想起今天要出門。他把杯子放回桌上，在窗邊多站了一會兒。";
const FRAGMENTS = "【字幕】他把船靠岸。\n【字幕】阿澈：上來吧。\n【字幕】燈塔的門開著。\n【留白】\n【字幕】兩個人一起往上走。";
const FULL = `${FRAGMENTS}\n【醒來】安心｜手心還是暖的\n【醒來後】\n${WAKE}`;

function setup(t: TestContext, replies: Reply[], chat: string[] = []) {
  const me = createCharacter({ name: "阿澈", persona: "修鐘錶的人。話少。", avatar: null, tags: [] } as never);
  const friend = createCharacter({ name: "小晴", persona: "只有小晴的設定才有的祕密字句", avatar: null, tags: [] } as never);
  saveCharacters([...loadCharacters(), me, friend]);
  saveApiConfigs([{ id: "od_api", name: "a", provider: "openai", baseUrl: "http://127.0.0.1:9/v1", apiKey: "k", defaultModel: "m" } as never]);
  const cfg = loadBindingConfig();
  cfg.globalDefaults = { ...cfg.globalDefaults, apiConfigId: "od_api" };
  saveBindingConfig(cfg);
  const session = createOrGetSession(me.id);
  chat.forEach((content, i) => pushChatMessage({ sessionId: session.id, role: i % 2 ? "assistant" : "user", content } as never));
  pushChatMessage({ sessionId: createOrGetSession(friend.id).id, role: "user", content: "只跟小晴說過的私聊" } as never);
  const sent: Msg[][] = [];
  t.mock.method(globalThis, "fetch", async (_u: unknown, init?: { body?: string }) => {
    sent.push(JSON.parse(String(init?.body)).messages);
    const reply = replies[Math.min(sent.length, replies.length) - 1];
    return new Response(JSON.stringify({ choices: [{ message: { content: reply.text }, finish_reason: reply.finish ?? "stop" }] }), { status: 200 });
  });
  return { id: me.id, friendId: friend.id, sent };
}
function relate(from: string, to: string, label: string) {
  const [group, ...rest] = loadCharacterWorldGroups();
  saveCharacterWorldGroups([{ ...group, memberIds: [...new Set([...group.memberIds, from, to])], relations: [...group.relations, { id: `r_${from}`, fromCharacterId: from, toCharacterId: to, label, createdAt: new Date().toISOString() } as never] }, ...rest]);
}
/** 依序給定的亂數，讓抽籤抽到想要的那一種 */
function rolls(t: TestContext, values: number[]) {
  let i = 0;
  t.mock.method(Math, "random", () => values[i++] ?? 0.99);
}
const text = (messages: Msg[]) => messages.map(m => m.content).join("\n");
function dump(name: string, messages: Msg[]) {
  const out = process.env.DREAM_DUMP;
  if (!out) return;
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/${name}.txt`, messages.map(m => `===== ${m.role} =====\n${m.content}`).join("\n\n"));
}
const ODD_OPENING = /開場就有不合邏輯|意象跳躍|錯置、象徵化|都對不上|變形、錯置/;

test("抽一千次：約六成正常、三成一處不對、一成稀奇古怪；稀奇古怪和有一處不對的方向一定配得上；其他人不是每場都有", () => {
  let seed = 11;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const draw = (known: Array<{ name: string; relation: string }>) => {
    const list: Array<Record<string, unknown>> = [];
    const plans: DreamPlan[] = [];
    for (let i = 1; i <= 1000; i += 1) {
      const plan = drawDreamPlan("odd", { known, random });
      plans.push(plan);
      list.unshift({ id: `o${i}`, characterId: "odd", createdAt: i, fragments: [], ...plan });
      kvSet("float_dreams_v1", JSON.stringify(list.slice(0, 8)));
    }
    kvSet("float_dreams_v1", "[]");
    return plans;
  };
  const plans = draw([{ name: "小晴", relation: "小晴是阿澈的同事" }]);
  const rate = (hit: (p: DreamPlan) => boolean) => plans.filter(hit).length / plans.length;
  assert.ok(Math.abs(rate(p => p.oddness === "plain") - 0.6) < 0.05);
  assert.ok(Math.abs(rate(p => p.oddness === "one") - 0.3) < 0.05);
  assert.ok(Math.abs(rate(p => p.oddness === "wild") - 0.1) < 0.04);
  assert.ok(plans.every(p => p.direction !== "absurd" || p.oddness === "wild"));
  assert.ok(plans.every(p => p.direction !== "offkey" || p.oddness === "one"));
  assert.equal(new Set(plans.map(p => p.direction)).size, 8, "八個方向都抽得到");
  assert.ok(Math.abs(rate(p => p.cast?.kind === "friend") - 0.2) < 0.05);
  assert.ok(Math.abs(rate(p => p.cast?.kind === "known") - 0.25) < 0.05);
  assert.ok(rate(p => !p.cast) > 0.45);
  assert.ok(draw([]).every(p => p.cast?.kind !== "known"), "沒設定關係就不抽他認識的人");
  assert.deepEqual([normalizeDreamOddness("x"), normalizeDreamCast({ kind: "known", name: "" }), normalizeDreamCast(null)], [undefined, undefined, undefined]);
});

// 亂數順序：多怪、（一處不對／稀奇古怪時）用不用自己的方向、方向、其他人、影子
const PEEKS: Array<[string, number[], DreamPlan]> = [
  ["正常＋別的世界", [0.1, 0, 0.9, 0.99], { direction: "world", oddness: "plain" }],
  ["正常＋最近的回憶", [0.1, 0.99, 0.9, 0.99], { direction: "memory", oddness: "plain" }],
  ["一處不對＋普通日常", [0.7, 0.1, 0.9, 0.99], { direction: "offkey", oddness: "one" }],
  ["一處不對＋別的世界", [0.7, 0.9, 0, 0.9, 0.99], { direction: "world", oddness: "one" }],
  ["稀奇古怪", [0.95, 0.1, 0.9, 0.99], { direction: "absurd", oddness: "wild" }],
  ["稀奇古怪＋別的世界", [0.95, 0.9, 0, 0.9, 0.99], { direction: "world", oddness: "wild" }],
];
for (const [name, random, plan] of PEEKS) for (const style of ["inner", "action"] as const) test(`入夢（${name}，${style}）：送出的規則不打架，只送一次`, async t => {
  const s = setup(t, [{ text: FULL }], ["今天下雨了"]);
  rolls(t, random);
  const dream = await generateDream(s.id, style);
  assert.deepEqual({ direction: dream.direction, oddness: dream.oddness, cast: dream.cast }, { ...plan, cast: undefined });
  assert.equal(loadDreams()[0].oddness, plan.oddness, "跟夢一起存");
  assert.equal(s.sent.length, 1);
  const all = text(s.sent[0]);
  dump(`入夢-${name}-${style}`, s.sent[0]);
  assert.doesNotMatch(all, ODD_OPENING);
  assert.match(all, /以【字幕】的敘述和對白為主/);
  assert.match(all, /【詩】和【記憶】可以沒有，禁止各超過兩個/);
  assert.match(all, /沒有特別安排，故事放在阿澈和使用者身上/);
  const banned = /禁止不合邏輯的事/.test(all), single = /禁止再加別的怪事/.test(all), free = /這場可以不合常理/.test(all);
  assert.deepEqual([banned, single, free], [plan.oddness === "plain", plan.oddness === "one", plan.oddness === "wild"]);
  if (style === "inner") assert.match(all, /動作和對白已經看得出來的心思，禁止再用內心話說一遍/);
});

test("有關係：帶名字和關係，不帶對方的設定和私聊；沒關係抽不到；陌生的熟朋友是新編的、醒來不當真", async t => {
  const s = setup(t, [{ text: FULL }]);
  assert.deepEqual(dreamKnownPeople(s.id), []);
  relate(s.friendId, s.id, "同事");
  assert.deepEqual(dreamKnownPeople(s.id), [{ name: "小晴", relation: "小晴是阿澈的同事" }]);

  rolls(t, [0.1, 0, 0.3, 0, 0.99]);
  const known = await generateDream(s.id);
  assert.deepEqual(known.cast, { kind: "known", name: "小晴", relation: "小晴是阿澈的同事" });
  let all = text(s.sent[0]);
  dump("入夢-他認識的人", s.sent[0]);
  assert.match(all, /【夢裡的其他人】小晴（小晴是阿澈的同事）/);
  assert.match(all, /可以是別的身分[\s\S]*禁止寫出小晴的私事、秘密/);
  assert.match(all, /禁止當成小晴真的做過或說過夢裡的事/);
  assert.doesNotMatch(all, /祕密字句|只跟小晴說過/);
  t.mock.restoreAll();

  const f = setup(t, [{ text: FULL }]);
  const before = loadCharacters().length;
  rolls(t, [0.1, 0, 0.1, 0.99]);
  const friend = await generateDream(f.id);
  assert.deepEqual(friend.cast, { kind: "friend" });
  all = text(f.sent[0]);
  dump("入夢-新編的熟朋友", f.sent[0]);
  assert.match(all, /這個人是為這場夢新編的[\s\S]*覺得理所當然/);
  assert.match(all, /醒來可以想不起那是誰，禁止說成真的認識的人/);
  assert.equal(loadCharacters().length, before, "不建角色");
  assert.deepEqual(dreamKnownPeople(f.id), [], "不進關係");
});

test("寫一場夢：每一輪都照開場抽到的；正常的不硬塞怪事；有主題照主題；舊的夢照原本的寫法", async t => {
  const s = setup(t, [{ text: "他推開門。" }]);
  const { direction: _d, shadow: _s, oddness: _o, cast: _c, ...blank } = newDreamStory(s.id, "");
  const plan: DreamPlan = { direction: "past", oddness: "plain", cast: { kind: "friend" } };
  let story: DreamStory = { ...blank, ...plan };
  const steps: DreamStoryAction[] = [{ kind: "start" }, { kind: "continue" }, { kind: "user", text: "我跟上去" }];
  for (const step of steps) {
    story = await generateDreamStoryTurn(story, step);
    const all = text(s.sent[s.sent.length - 1]);
    dump(`寫一場-正常-${step.kind}`, s.sent[s.sent.length - 1]);
    assert.match(all, /【這場夢有多怪】正常的故事/);
    assert.match(all, /【夢裡的其他人】一個很熟的朋友/);
    assert.doesNotMatch(all, /平常不可能的事照樣會發生|不可能的事照樣可以發生|不合常理|隱約覺得/);
    assert.match(s.sent[s.sent.length - 1].at(-1)!.content, /這是正常的故事，前後有因果，禁止不合邏輯的事/);
  }
  const saved = loadDreamStories().find(x => x.id === story.id)!;
  assert.deepEqual([saved.oddness, saved.cast], [plan.oddness, plan.cast], "存檔讀回還在");
  await generateDreamStoryTurn(saved, { kind: "wake" });
  assert.match(text(s.sent[s.sent.length - 1]), /醒來可以想不起那是誰/);

  const build = (st: DreamStory, action: DreamStoryAction) => text(buildDreamStoryMessages({ name: "阿澈", userName: "小滿", realWorld: "" }, st, action));
  const one = build({ ...blank, direction: "offkey", oddness: "one" }, { kind: "start" });
  assert.match(one, /只有一處不對，開場就寫進具體的畫面/);
  assert.doesNotMatch(one, /平常不可能的事照樣會發生|挑一兩樣/);
  const seeded = newDreamStory(s.id, "我們在燈塔裡當守夜人");
  assert.deepEqual([seeded.oddness, seeded.cast, seeded.direction], [undefined, undefined, undefined]);
  const themed = build(seeded, { kind: "start" });
  assert.match(themed, /主題寫了怪事才怪/);
  assert.doesNotMatch(themed, /平常不可能的事照樣會發生|開場就有對不上的地方|【夢裡的其他人】/);
  const old = build({ ...blank, turns: [{ role: "char", text: "海很安靜。", at: 1 }] }, { kind: "continue" });
  assert.match(old, /不可能的事照樣可以發生/);
  assert.doesNotMatch(old, /【這場夢有多怪】|【夢裡的其他人】|undefined/);
});

test("醒來的長短：她寫明了就照她的，沒寫明才 300～500 字；入夢照原本", async t => {
  const s = setup(t, [{ text: "他推開門。", }, { text: "天亮了。", finish: "length" }, { text: "他坐起來。" }]);
  let story = await generateDreamStoryTurn(newDreamStory(s.id, "窗邊的車票。醒來後只寫一句，十字以內。"), { kind: "start" });
  story = await generateDreamStoryTurn(story, { kind: "wake" });
  assert.match(text(s.sent[1]), /寫明醒來要多長、幾句，就照那個寫，禁止湊到下面的字數[^\n]*沒有寫明才是 300～500 字/);
  assert.doesNotMatch(text(s.sent[1]), /醒來：300～500 字|篇幅改照這裡的字數/);
  assert.equal(story.turns.at(-1)!.text, "天亮了。", "短的照收");
  await generateDreamStoryTurn(story, { kind: "resume" });
  assert.match(s.sent[2].at(-1)!.content, /寫明了就照[^\n]*沒寫明才總共 300～500 字/);
  t.mock.restoreAll();
  const p = setup(t, [{ text: FULL }]);
  await generateDream(p.id);
  assert.match(text(p.sent[0]), /第三人稱。300～500 字，分成幾段/);
});

test("補寫醒來又回了一次整場夢的格式：只取正文，認不出就不顯示；短但寫完的留著", async t => {
  const start = `${FRAGMENTS}\n【醒來】安心｜手心還是暖的\n【醒來後】\n醒了。`;
  const s = setup(t, [{ text: start }, { text: FULL }]);
  const dream = await generateDream(s.id);
  assert.equal(s.sent.length, 2);
  assert.equal(dream.wakeStory, WAKE);
  assert.equal(dream.fragments.length, 5, "沒斷掉就不加片段");
  t.mock.restoreAll();

  const b = setup(t, [{ text: start }, { text: FRAGMENTS }]);
  assert.equal((await generateDream(b.id)).wakeStory, undefined);
  assert.equal(b.sent.length, 2, "不再多送");
  t.mock.restoreAll();

  const short = "他睜開眼睛，窗外還暗著。他翻了個身，把被子拉高，沒有再睡。";
  const c = setup(t, [{ text: start.replace("醒了。", short) }]);
  assert.equal((await generateDream(c.id)).wakeStory, short);
  assert.equal(c.sent.length, 1);
  assert.equal(cleanWakeStory(`${WAKE}他又把手伸`, true), WAKE);
});

test("夢寫到一半就停：半句不存，收尾、心情、醒來在同一次補好；補不到也不替他判斷心情", async t => {
  const half = { text: `${FRAGMENTS}\n【字幕】他又把另一隻手伸`, finish: "length" };
  const s = setup(t, [half, { text: `【字幕】他把手收回來，笑了。\n【醒來】好笑｜嘴角還沒放下\n【醒來後】\n${WAKE}` }]);
  const dream = await generateDream(s.id);
  assert.equal(s.sent.length, 2);
  dump("入夢-斷掉後補寫", s.sent[1]);
  assert.match(text(s.sent[1]), /結尾還沒寫完[\s\S]*把夢收住/);
  assert.doesNotMatch(text(s.sent[1]), /另一隻手伸|夢的情緒：/);
  assert.doesNotMatch(text(s.sent[1]), /一律成年|一律是成年人/);
  assert.deepEqual(dream.fragments.at(-1)!.lines, ["他把手收回來，笑了。"]);
  assert.equal(dream.fragments.length, 6);
  assert.deepEqual(dream.wake, { label: "好笑", line: "嘴角還沒放下" });
  assert.equal(dream.wakeStory, WAKE);
  t.mock.restoreAll();

  const f = setup(t, [half, { text: "" }]);
  const kept = await generateDream(f.id);
  assert.ok(kept.fragments.every(x => !x.lines.join("").includes("另一隻手伸")));
  assert.equal(kept.wake.label, "說不上來");
  t.mock.restoreAll();

  const few = setup(t, [{ text: "【字幕】他推開門。\n【字幕】他又", finish: "length" }]);
  await assert.rejects(generateDream(few.id), /長度上限/);
});

test("照抄私聊：改了句尾也認得；拿掉之後才補寫醒來，醒來正文也檢查", async t => {
  const secret = "請把青銅鑰匙藏在向日葵底下。";
  assert.equal(quotesRecentChat("請把青銅鑰匙藏在花盆裡。", `使用者：${secret}`), true);
  assert.equal(dropQuotedSentences(`他坐起來。「${secret}」他說。窗外很亮。`, `使用者：${secret}`), "他坐起來。窗外很亮。");
  const s = setup(t, [
    { text: `【字幕】阿澈：請把青銅鑰匙藏在花盆裡。\n【字幕】${secret}\n${FRAGMENTS}\n【醒來】安心｜手心還是暖的` },
    { text: `${WAKE}他想起那句「${secret}」` },
  ], [secret]);
  rolls(t, [0.1, 0, 0.9, 0.99]);
  const dream = await generateDream(s.id, "action");
  assert.doesNotMatch(JSON.stringify(dream), /青銅鑰匙/);
  assert.doesNotMatch(text(s.sent[1]), /青銅鑰匙/);
  assert.equal(dream.wakeStory, WAKE);
  assert.equal(s.sent.length, 2);
});
