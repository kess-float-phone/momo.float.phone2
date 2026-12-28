// 夢境劇場：每場夢都不一樣。沒給主題就抽方向、相鄰不重複；最近的私聊只在「最近的回憶」和「白天的影子」才進得了夢；整場照同一個決定。
// 設 DREAM_DUMP=資料夾 會把實際送出的內容存成純文字。假回覆，不打真的 API。
import "./helpers/env";
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadBindingConfig, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import { createOrGetSession, pushChatMessage } from "../../lib/chat-storage";
import { loadRealWorldSettings, saveRealWorldSettings } from "../../lib/real-world/types";
import { kvSet } from "../../lib/kv-db";
import { generateDream, loadDreams, type Dream } from "../../lib/dream-theatre";
import { generateDreamStoryTurn, loadDreamStories, newDreamStory, saveDreamStory, type DreamStory } from "../../lib/dream-story";
import { DREAM_DIRECTIONS, dreamDirectionLabel, dreamDirectionLines, drawDreamPlan, recentDreamLines, type DreamDirection, type DreamPlan } from "../../lib/dream-variety";

type Msg = { role: string; content: string };
const CHAT = [
  "水族館的企鵝今天一直追著飼養員跑", "那隻最胖的走路還會跌倒", "回來路上買了烤地瓜", "地瓜分你一半你又不要",
  "小晴說的芒果冰店今天公休了好可惜", "那我們改天騎腳踏車再去一次芒果冰店", "腳踏車後輪好像沒氣了", "明天我拿打氣筒去樓下等你，順便把上次借走的那本舊相簿還你，裡面有一頁黏住了撕不開，你要小心一點翻才不會把照片弄破，翻到最後一頁記得告訴我",
];
const WAKE = "天剛亮，阿澈睜開眼睛，盯著天花板看了很久，剛才那些畫面一點一點散掉。他坐起來喝了半杯水，聽見樓下有人推開鐵門，才想起今天要出門。他把杯子放回桌上，慢慢折好被子，在窗邊多站了一會兒。";
const peekReply = (n: number) => `【詩】第${n}盞燈／往下走\n【字幕】票根是第${n}號\n【記憶】第${n}間屋子裡有潮水\n【留白】\n【字幕】阿澈：往這邊\n【詩】第${n}次關門\n【記憶】第${n}封信\n【字幕】燈熄了\n【醒來】茫然｜手心還是涼的\n【醒來後】\n${WAKE}`;

let made = 0;
function setup(t: TestContext) {
  made += 1;
  const c = createCharacter({ name: "阿澈", persona: "修鐘錶的人。話少，做事仔細，嘴硬心軟。", avatar: null, tags: [] } as never);
  saveCharacters([...loadCharacters(), c]);
  saveApiConfigs([{ id: "dv_api", name: "a", provider: "openai", baseUrl: "http://127.0.0.1:9/v1", apiKey: "k", defaultModel: "m" } as never]);
  const cfg = loadBindingConfig();
  cfg.globalDefaults = { ...cfg.globalDefaults, apiConfigId: "dv_api" };
  saveBindingConfig(cfg);
  const world = loadRealWorldSettings();
  saveRealWorldSettings({ ...world, characters: { ...world.characters, [c.id]: { ...world.characters[c.id], relations: ["戀人"] } } } as never);
  // 心情是從私聊評估來的：只能出現在醒來那段
  kvSet("float_char_mood_v1", JSON.stringify({ [c.id]: { enabled: true, baseline: -2, cooling: true, updatedAt: Date.now() } }));
  const session = createOrGetSession(c.id);
  CHAT.forEach((content, i) => pushChatMessage({ sessionId: session.id, role: i % 2 ? "assistant" : "user", content } as never));
  const state = { id: c.id, calls: 0, sent: [] as Msg[], reply: (() => "他推開門。") as () => string, finish: "stop", fail: false };
  t.mock.method(globalThis, "fetch", async (_u: unknown, init?: { body?: string }) => {
    state.calls += 1;
    state.sent = JSON.parse(String(init?.body)).messages;
    if (state.fail) return new Response("bad", { status: 400 });
    return new Response(JSON.stringify({ choices: [{ message: { content: state.reply() }, finish_reason: state.finish }] }), { status: 200 });
  });
  return state;
}
const all = (sent: Msg[]) => sent.map(m => m.content).join("\n");
/** 送出去的私聊跟抽到的決定對得上：沒有就一句都沒有；影子只有最後四則、每則很短、帶著禁止；回憶才有整段 */
function checkChat(sent: Msg[], plan: DreamPlan) {
  const text = all(sent);
  if (plan.direction === "memory") {
    assert.match(text, /【最近的私聊】[\s\S]*企鵝[\s\S]*打氣筒/);
    assert.match(text, /只挑一件最近真的發生過的事，寫成夢裡的一段故事，細節可以變[\s\S]*禁止照抄聊天裡的原句[\s\S]*禁止把聊天重演一遍/);
    assert.doesNotMatch(text, /【白天的影子】/);
  } else if (plan.shadow) {
    const block = /【白天的影子】\n([\s\S]*?)\n這幾句只是白天留下的影子：整場最多化成一個一閃而過的物件或畫面[^\n]*禁止變成主題、劇情或對白/.exec(text);
    assert.ok(block, "影子帶著禁止");
    const lines = block![1].split("\n");
    assert.equal(lines.length, 4);
    assert.ok(lines.every(line => line.length <= 70));
    assert.doesNotMatch(text, /企鵝|烤地瓜|【最近的私聊】|翻到最後一頁/);
  } else {
    assert.doesNotMatch(text, /企鵝|地瓜|芒果冰|腳踏車|打氣筒|【最近的私聊】|【白天的影子】/);
  }
}
/** 帶過私聊的（回憶或影子）不會連著來，加起來是少數 */
function assertChatIsMinor(plans: DreamPlan[]) {
  const memory = plans.map(p => p.direction === "memory");
  const shadow = plans.map(p => p.shadow === true);
  for (let i = 1; i < plans.length; i += 1) {
    assert.ok(!(memory[i] && memory[i - 1]), "最近的回憶不相鄰");
    assert.ok(!(shadow[i] && (shadow[i - 1] || memory[i - 1])), "影子不接著帶過私聊的那場");
  }
  assert.ok(memory.filter(Boolean).length <= plans.length / 4, "最近的回憶是少數");
}
const planName = (p: DreamPlan) => `${p.direction ? dreamDirectionLabel(p.direction) : "照她的主題"}${p.shadow ? "＋白天的影子" : ""}`;
const out = process.env.DREAM_DUMP;
function dump(name: string, sent: Msg[]) {
  if (!out) return;
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/${name}.txt`, sent.map((m, i) => `===== ${i + 1}. ${m.role} =====\n${m.content}`).join("\n\n"));
}
const directionBlock = (d: DreamDirection) => dreamDirectionLines({ direction: d }, { char: "阿澈", user: "使用者" }).join("\n");
function assertVaried(list: DreamDirection[], message: string) {
  // 最近四次抽過的不抽：任何連續五場都不重複
  for (let i = 1; i < list.length; i += 1) assert.ok(!list.slice(Math.max(0, i - 4), i).includes(list[i]), `${message}：${list.join()}`);
  assert.ok(new Set(list).size >= 5, message);
}
const sleep = () => new Promise(resolve => setTimeout(resolve, 2));

test("入夢：連開 20 場都換方向，整份提示詞照那個方向，私聊照抽到的決定，每場只送一次", async t => {
  const s = setup(t);
  const drawn: DreamDirection[] = [];
  const plans: DreamPlan[] = [];
  const dumped = new Set<string>();
  for (let i = 1; i <= 20; i += 1) {
    s.reply = () => peekReply(i);
    const dream = await generateDream(s.id, i % 2 ? "inner" : "action");
    assert.equal(s.calls, i, "一場只送一次");
    assert.ok(dream.direction && loadDreams()[0].direction === dream.direction, "方向存在那場夢裡");
    drawn.push(dream.direction!);
    plans.push({ direction: dream.direction, shadow: dream.shadow });
    checkChat(s.sent, dream);
    const memory = dream.direction === "memory";
    const system = s.sent[0].content;
    const [beforeWake, wakePart] = system.split("【醒來後】那段的寫法");
    assert.ok(beforeWake.includes(directionBlock(dream.direction!)));
    assert.doesNotMatch(system, /一律成年|一律是成年人/);
    assert.ok(s.sent[1].content.includes(`方向是「${dreamDirectionLabel(dream.direction!)}」`));
    // 每一種片段都不能把夢拉回聊過的事
    assert.match(beforeWake, memory ? /【記憶】[^\n]*出自這場夢圍著的那一件事[^\n]*禁止照抄原句/ : /【記憶】[^\n]*照這場夢的方向新編[^\n]*禁止從上面的記憶或你們聊過的事取材/);
    if (!memory) assert.match(beforeWake, /禁止拿你們聊過的事、記憶裡的事當整場的主題或情節/);
    assert.match(beforeWake, /【醒來】[^\n]*禁止提到你們聊過的內容/);
    assert.match(beforeWake, /【詩】需要才用[^\n]*出自這場夢的方向/);
    assert.match(beforeWake, /【字幕】[^\n]*這場夢裡正在發生的事/);
    assert.doesNotMatch(beforeWake, /從上面的記憶或對話取材|最近的心情一致/);
    // 心情、此刻只在醒來那段
    assert.doesNotMatch(beforeWake, /心情基調|冷下來|你醒來的時間/);
    assert.match(wakePart, /心情基調/);
    assert.match(wakePart, /醒來就不算數/);
    // 知道前幾場夢過什麼，最多四場
    if (i > 1) assert.ok(beforeWake.includes(`第${i - 1}盞燈／`) && /禁止重複上面這些夢的場景、身分和開場方式/.test(beforeWake));
    if (i > 5) assert.ok(!beforeWake.includes(`第${i - 5}盞燈／`));
    // 前三場不帶私聊的方向，加上第一場回憶、第一場影子
    const kind = memory ? "回憶" : dream.shadow ? "影子" : "方向";
    const times = [...dumped].filter(k => k.startsWith(kind)).length;
    if (times < (kind === "方向" ? 3 : 1)) { dumped.add(`${kind}${i}`); dump(`入夢-第${i}場-${planName(dream)}`, s.sent); }
    await sleep();
  }
  assertVaried(drawn, "入夢");
  assertChatIsMinor(plans);
  if (out) writeFileSync(`${out}/連開20場-入夢.txt`, plans.map((p, i) => `${i + 1}. ${planName(p)}`).join("\n"));
});

test("入夢：漏了醒來段另補的那次沒有私聊；心情那句照抄聊天就換掉；失敗不存、不算用過", async t => {
  const s = setup(t);
  s.fail = true;
  await assert.rejects(generateDream(s.id));
  assert.equal(loadDreams().filter(d => d.characterId === s.id).length, 0);
  s.fail = false;
  s.reply = () => peekReply(1).replace("手心還是涼的", CHAT[4]).split("【醒來後】")[0];
  const dream = await generateDream(s.id);
  checkChat(s.sent, {});
  assert.match(all(s.sent), /醒來就不算數/);
  assert.doesNotMatch(dream.wake.line, /芒果/);
});

test("寫一場夢：連開 20 場、跟入夢混著開，方向都不重複，也知道對方夢過什麼", async t => {
  const s = setup(t);
  s.reply = () => "他推開門。";
  const own: DreamDirection[] = [];
  const plans: DreamPlan[] = [];
  const dumped: string[] = [];
  for (let i = 0; i < 20; i += 1) {
    const story = await generateDreamStoryTurn(newDreamStory(s.id, i % 2 ? "" : "   "), { kind: "start" });
    own.push(story.direction!);
    plans.push({ direction: story.direction, shadow: story.shadow });
    checkChat(s.sent, story);
    const kind = story.direction === "memory" ? "回憶" : story.shadow ? "影子" : "方向";
    if (dumped.filter(k => k === kind).length < (kind === "方向" ? 3 : 1)) { dumped.push(kind); dump(`寫一場-第${i + 1}場-${planName(story)}`, s.sent); }
    await sleep();
  }
  assertVaried(own, "寫一場夢");
  assertChatIsMinor(plans);

  const m = setup(t);
  const mixed: DreamDirection[] = [];
  const mixedPlans: DreamPlan[] = [];
  for (let i = 1; i <= 20; i += 1) {
    const peek = i % 2 === 1;
    m.reply = () => (peek ? peekReply(i) : `第${i}條河在屋頂上流。`);
    const made = peek ? await generateDream(m.id) : await generateDreamStoryTurn(newDreamStory(m.id, ""), { kind: "start" });
    mixed.push(made.direction!);
    mixedPlans.push({ direction: made.direction, shadow: made.shadow });
    checkChat(m.sent, made);
    if (i > 1) assert.ok(m.sent[0].content.includes(peek ? `第${i - 1}條河` : `第${i - 1}盞燈／`), "互相知道");
    await sleep();
  }
  assertVaried(mixed, "混著開");
  assertChatIsMinor(mixedPlans);
  if (out) {
    const names = (list: DreamPlan[]) => list.map((p, i) => `${i + 1}. ${planName(p)}`).join("\n");
    writeFileSync(`${out}/連開20場-寫一場與混著開.txt`, `寫一場夢\n${names(plans)}\n\n混著開（單數入夢、雙數寫一場）\n${names(mixedPlans)}`);
  }
});

for (const plan of [{ direction: "timeline" }, { direction: "future", shadow: true }, { direction: "memory" }] as DreamPlan[]) test(`同一場夢（${planName(plan)}）：第 2、10 輪、斷線接著寫、失敗重試都照同一個決定；醒來回到原本的自己；每輪只送一次`, async t => {
  const s = setup(t);
  const { direction: _d, shadow: _s, ...blank } = newDreamStory(s.id, "", "inner", true);
  let story: DreamStory = { ...blank, ...plan, createdAt: Date.now() };
  const direction = plan.direction!;
  await sleep();
  const check = () => {
    checkChat(s.sent, plan);
    assert.doesNotMatch(all(s.sent), /後來才聊的/, "夢開始之後的私聊不會中途跑進來");
    assert.ok(s.sent[0].content.includes(directionBlock(direction)));
    assert.doesNotMatch(s.sent[0].content, /一律成年|一律是成年人/);
    assert.ok(s.sent[s.sent.length - 1].content.includes(`（這場夢的方向：${dreamDirectionLabel(direction)}。`));
    assert.doesNotMatch(all(s.sent), /心情基調|冷下來/);
  };
  for (let round = 1; round <= 10; round += 1) {
    s.reply = () => `第${round}段，他往前走了${round}步。`;
    story = await generateDreamStoryTurn(story, round === 1 ? { kind: "start" } : round % 3 === 2 ? { kind: "user", text: "我跟上去" } : { kind: "continue" });
    assert.equal(s.calls, round);
    assert.deepEqual([story.direction, story.shadow], [plan.direction, plan.shadow]);
    if (round === 1) pushChatMessage({ sessionId: createOrGetSession(s.id).id, role: "user", content: "後來才聊的新消息" } as never);
    check();
    assert.match(s.sent[0].content, /心裡有數/, "開場選項還在");
    if ([1, 2, 10].includes(round)) dump(`寫一場-同一場-${planName(plan)}-第${String(round).padStart(2, "0")}輪`, s.sent);
  }
  // 存檔讀回（備份還原也是這一份）方向還在
  story = loadDreamStories().find(x => x.id === story.id)!;
  // 失敗：不存；同一步重試照舊
  s.fail = true;
  await assert.rejects(generateDreamStoryTurn(story, { kind: "continue" }));
  s.fail = false;
  s.finish = "length";
  story = await generateDreamStoryTurn(story, { kind: "continue" });
  assert.equal(story.turns[story.turns.length - 1].cut, "length");
  check();
  s.finish = "stop";
  s.reply = () => "門後面是一條往下的樓梯。"; // 真的有接下去；只重複原句不算接上
  story = await generateDreamStoryTurn(story, { kind: "resume" });
  assert.deepEqual([story.direction, story.shadow], [plan.direction, plan.shadow]);
  check();
  // 醒來
  s.reply = () => WAKE;
  const calls = s.calls;
  story = await generateDreamStoryTurn(story, { kind: "wake" });
  assert.equal(s.calls, calls + 1);
  checkChat(s.sent, plan);
  const text = all(s.sent);
  assert.doesNotMatch(text, /【這場夢的方向】|這場夢的方向：|夢裡的人/);
  assert.match(text, /醒來就不算數：阿澈是角色設定裡的自己/);
  assert.doesNotMatch(text, /一律成年|一律是成年人/);
  dump(`寫一場-同一場-${planName(plan)}-醒來`, s.sent);
});

test("有給主題：照她寫的，不抽方向；影子跟其他場同一個規則", async t => {
  const s = setup(t);
  const story = newDreamStory(s.id, "我們在燈塔裡當守夜人");
  assert.equal(story.direction, undefined);
  for (const shadow of [undefined, true as const]) {
    const saved = await generateDreamStoryTurn({ ...story, id: `${story.id}${shadow}`, shadow }, { kind: "start" });
    checkChat(s.sent, { shadow });
    assert.equal(saved.shadow, shadow);
    dump(`寫一場-有主題${shadow ? "＋白天的影子" : ""}-第01輪`, s.sent);
  }
  assert.match(all(s.sent), /這場夢的主題或開頭：我們在燈塔裡當守夜人/);
  assert.match(s.sent[0].content, /以使用者寫的主題或開頭為準/);
  assert.doesNotMatch(s.sent[0].content, /一律成年|一律是成年人/);
  for (const d of DREAM_DIRECTIONS) assert.ok(!all(s.sent).includes(`【這場夢的方向】${dreamDirectionLabel(d)}`));
});

test("以前存的夢沒有方向：照樣能繼續、醒來，不會補上方向；認不得的方向當沒有", async t => {
  const s = setup(t);
  const { direction: _none, shadow: _no, ...rest } = newDreamStory(s.id, "");
  const old: DreamStory = { ...rest, createdAt: 1, turns: [{ role: "char", text: "海很安靜。", at: 1 }] };
  saveDreamStory(old);
  let next = await generateDreamStoryTurn(old, { kind: "continue" });
  assert.equal("direction" in next, false);
  assert.match(all(s.sent), /可以照這場夢的前文換/);
  assert.doesNotMatch(all(s.sent), /undefined|【這場夢的方向】|（這場夢的方向/);
  checkChat(s.sent, {});
  next = await generateDreamStoryTurn({ ...next, direction: "toString" as DreamDirection }, { kind: "user", text: "我坐下來" });
  assert.doesNotMatch(all(s.sent), /undefined|【這場夢的方向】/);
  s.reply = () => WAKE;
  await generateDreamStoryTurn(next, { kind: "wake" });
  checkChat(s.sent, {});

  const oldPeek = { id: "p1", characterId: s.id, createdAt: 2, fragments: [{ type: "poem", lines: ["舊燈塔"] }], wake: { label: "空", line: "忘了" } } as Dream;
  kvSet("float_dreams_v1", JSON.stringify([oldPeek, { characterId: s.id }, null]));
  assert.ok(recentDreamLines(s.id).includes("- 舊燈塔"));
});

test("抽籤：影子約三場一場、有給主題也一樣；沒有私聊就不抽回憶也沒有影子", () => {
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const run = (options: Parameters<typeof drawDreamPlan>[1]) => {
    const list: Array<Record<string, unknown>> = [];
    const plans: DreamPlan[] = [];
    for (let i = 1; i <= 1500; i += 1) {
      const plan = drawDreamPlan("lottery", { ...options, random });
      plans.push(plan);
      list.unshift({ id: `d${i}`, characterId: "lottery", createdAt: i, fragments: [], ...plan });
      kvSet("float_dreams_v1", JSON.stringify(list.slice(0, 8)));
    }
    kvSet("float_dreams_v1", "[]");
    return plans;
  };
  const rate = (plans: DreamPlan[], hit: (p: DreamPlan) => boolean) => plans.filter(hit).length / plans.length;
  const free = run({});
  assertChatIsMinor(free);
  assert.ok(Math.abs(rate(free, p => p.direction === "memory") - 1 / 8) < 0.03);
  const usual = free.filter(p => p.direction !== "memory");
  assert.ok(Math.abs(rate(usual, p => p.shadow === true) - 1 / 3) < 0.05, String(rate(usual, p => p.shadow === true)));
  const themed = run({ theme: true });
  assert.ok(themed.every(p => p.direction === undefined));
  assert.ok(Math.abs(rate(themed, p => p.shadow === true) - 1 / 3) < 0.05);
  const quiet = run({ hasChat: false });
  assert.ok(quiet.every(p => p.direction !== "memory" && !p.shadow));
});

test("所有方向都有內容、不放例子，夢到過去只指定年代和生活背景", () => {
  assert.equal(DREAM_DIRECTIONS.length, 8);
  for (const d of DREAM_DIRECTIONS) {
    const text = directionBlock(d);
    assert.doesNotMatch(text, /例如|比如|像是|[「『]/, d);
    assert.match(text, /禁止中途換掉/);
  }
  const past = directionBlock("past");
  assert.match(past, /生活、東西和規矩照那個年代/);
  assert.doesNotMatch(past, /成年人/);
});
