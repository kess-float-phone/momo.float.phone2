// 他自己的事：從目標延伸、跟著日程一起寫、到了那天才算、改日程跟著改、說過的不改（假資料）
import { newChar } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { addCharGoal, CHAR_GOALS_KEY, loadCharGoals, writeCharGoals } from "../../lib/char-goals";
import { buildLifePromptLine, buildLifeScheduleLines, completeGoalWithLife, LIFE_ONGOING_MAX, lifeForDisplay, lifeWall, loadLife, parseLifeLines, removeGoalWithLife, removeLifeEvent, snapshotLife } from "../../lib/char-life";
import { buildBatchMessages, planScheduleBatches, recoverBatchText, splitBatchOutput } from "../../lib/calendar-batch";
import { buildCalendarTriggerInstruction, saveScheduleText } from "../../lib/calendar-engine";
import { deleteCalendarScheduleItem, loadCalendarWeekPlan, upsertCalendarScheduleItem } from "../../lib/calendar-storage";
import { getWeekDates, getWeekStartIso, parseIsoDate } from "../../lib/calendar-utils";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadChatSessions, pushChatMessage } from "../../lib/chat-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewDiaryEntryPromptPayload } from "../../lib/diary-entry-engine";
import { buildMomentsNowBlock } from "../../lib/moments-now";
import { previewCheckPhonePromptPayload } from "../../lib/checkphone-engine";
import { createBackupBlob, importBackupBlob } from "../../lib/data-management/backup";
import { kvGet, kvRemove } from "../../lib/kv-db";
import { defaultRealWorldCharacter, loadRealWorldSettings, saveRealWorldSettings } from "../../lib/real-world/types";

const DAY = 86_400_000;
let id = "", sid = "";
const day = (offset: number) => lifeWall(id, Date.now() + offset * DAY).date;
const week = (date: string) => getWeekStartIso(parseIsoDate(date));
const line = (date: string, start: string, end: string, title: string) => `${date}|週一|${start}|${end}|家|🍳|${title}|空閒|細節`;
const plan = (date: string) => loadCalendarWeekPlan("character", id, week(date))!.items;
/** 直接放一條日程和綁著它的一步 */
function put(offset: number, title: string, text: string, state = "progress", what = "學做菜", goalId?: string) {
  const date = day(offset);
  upsertCalendarScheduleItem("character", id, week(date), { date, startTime: "10:00", endTime: "11:00", location: "家", title, source: "generated" });
  const item = plan(date).find(entry => entry.title === title && entry.date === date)!;
  const cur = loadCharGoals(id), events = [...(cur.events ?? [])];
  let event = events.find(entry => entry.what === what);
  if (!event) { event = { id: `l${events.length}`, what, steps: [], createdAt: 1, ...(goalId ? { goalId } : {}) }; events.push(event); }
  event.steps = [...event.steps, { id: `s${title}`, date, startTime: "10:00", endTime: "11:00", state: state as never, text, itemId: item.id, itemTitle: title }];
  writeCharGoals(id, { ...cur, events });
  return item;
}
const says = (content: string, at = Date.now()) => pushChatMessage({ sessionId: sid, role: "assistant", content, createdAt: new Date(at).toISOString() } as never);
beforeEach(() => { ({ id, sid } = newChar({ persona: "站長" })); });

test("那天到了才算發生：還沒到的，聊天、朋友圈、日記、查手機都看不到", async () => {
  put(-3, "買食材", "買齊了調味料"); put(-1, "第一次煮", "湯煮到燒乾", "fail"); put(2, "再煮一次", "這次成功端上桌", "done");
  const session = loadChatSessions().find(item => item.id === sid)!;
  const history = [{ id: "m", sessionId: sid, role: "user", content: "嗨", createdAt: new Date().toISOString() }];
  const places: Record<string, string> = {
    聊天: JSON.stringify((await buildChatPromptMessages(session, history as never)).llmMessages),
    朋友圈: buildMomentsNowBlock({ characterId: id, timeZone: "Asia/Taipei" }),
    日記: JSON.stringify(await previewDiaryEntryPromptPayload(id, [])),
    查手機: JSON.stringify(await previewCheckPhonePromptPayload(id, "manifest" as never)),
  };
  const rules = new Set<string>();
  for (const [place, text] of Object.entries(places)) {
    assert.ok(text.includes("湯煮到燒乾（失敗）") && text.includes("買齊了調味料"), place);
    assert.ok(!text.includes("這次成功端上桌"), `${place} 提早講了`);
    rules.add(/沒列出的進展就是還沒發生，禁止說成做過。(.{12})/.exec(text)![1]);
  }
  assert.equal(rules.size, 4, "每個地方各有自己的寫法");
  assert.equal(lifeForDisplay(id)[0].steps.length, 2);
});

test("同一天：那一條結束的時間過了才算", () => {
  put(0, "煮湯", "湯很鹹", "fail");
  const at = (hm: string) => { for (let t = Date.now() - DAY; ; t += 60_000) { const w = lifeWall(id, t); if (w.date === day(0) && w.time === hm) return t; } };
  assert.equal(buildLifePromptLine(id, "chat", at("10:59")), "");
  assert.match(buildLifePromptLine(id, "chat", at("11:00")), /湯很鹹/);
});

test("跨時區：照他那邊的時間，不是手機的時間", () => {
  saveCharacters(loadCharacters().map(c => (c.id === id ? { ...c, timeZone: "Pacific/Kiritimati" } : c)));
  const east = lifeWall(id, Date.UTC(2026, 4, 1, 12)); assert.deepEqual(east, { date: "2026-05-02", time: "02:00" });
  saveCharacters(loadCharacters().map(c => (c.id === id ? { ...c, timeZone: "Pacific/Honolulu" } : c)));
  assert.deepEqual(lifeWall(id, Date.UTC(2026, 4, 1, 5)), { date: "2026-04-30", time: "19:00" });
});

test("說過的記得說過，沒說過的寫明對方不知道；只提到名稱、使用者自己說的、收回的都不算", () => {
  put(-2, "第一次煮", "番茄湯煮到燒乾", "fail");
  says("最近在學做菜"); pushChatMessage({ sessionId: sid, role: "user", content: "番茄湯燒乾了嗎" } as never);
  assert.match(buildLifePromptLine(id, "chat"), /還沒跟對方說過］/);
  says("昨天那鍋番茄湯整個燒乾了");
  assert.match(buildLifePromptLine(id, "chat"), /［跟對方說過］/);
  assert.ok(loadCharGoals(id).events![0].steps[0].toldAt);
});

test("別的角色讀不到；群聊只放在他自己那一塊，寫明別人不知道", () => {
  put(-1, "煮", "湯燒乾", "fail");
  assert.equal(buildLifePromptLine("別人", "chat"), "");
  assert.match(buildLifePromptLine(id, "group"), /只有你自己知道/);
});

test("改日程：改期跟著改、刪掉或換成別的事就沒有這一步；說過的不改；跨到下一週也找得到", () => {
  const a = put(-2, "買食材", "買齊調味料"), b = put(-1, "煮湯", "番茄湯燒乾", "fail"), c = put(1, "再煮", "會了", "done");
  says("番茄湯整個燒乾了");
  loadLife(id);
  deleteCalendarScheduleItem("character", id, week(b.date), b.id);
  deleteCalendarScheduleItem("character", id, week(a.date), a.id);
  assert.deepEqual(loadLife(id).events[0].steps.map(s => s.text), ["番茄湯燒乾", "會了"], "說過的留著，沒說過的拿掉");
  const moved = day(6);
  deleteCalendarScheduleItem("character", id, week(c.date), c.id);
  upsertCalendarScheduleItem("character", id, week(moved), { ...c, date: moved });
  assert.equal(loadLife(id).events[0].steps.at(-1)!.date, moved);
  upsertCalendarScheduleItem("character", id, week(moved), { ...c, date: moved, title: "開會" });
  assert.equal(loadLife(id).events[0].steps.length, 1);
});

test("剛說完還沒記下來，日程就被刪掉：照樣算說過", () => {
  const a = put(-1, "煮湯", "番茄湯燒乾", "fail"); says("番茄湯整個燒乾了");
  deleteCalendarScheduleItem("character", id, week(a.date), a.id);
  assert.equal(loadLife(id).events[0].steps.length, 1);
});

test("刪目標：只留說過的，不再往下走；標記做到：發生過的都留；自己按刪除就整件不見", () => {
  addCharGoal(id, "short", "學會煮湯"); const goal = loadCharGoals(id).goals[0].id;
  put(-2, "買食材", "買齊調味料", "progress", "學做菜", goal); put(-1, "煮湯", "番茄湯燒乾", "fail"); put(2, "再煮", "會了", "done");
  const saved = loadCharGoals(id);
  says("番茄湯整個燒乾了");
  removeGoalWithLife(id, goal);
  assert.deepEqual(loadCharGoals(id).events!.map(e => [e.closed, e.steps.map(s => s.text)]), [[true, ["番茄湯燒乾"]]]);
  assert.match(buildLifePromptLine(id, "chat"), /後來沒再繼續/);
  writeCharGoals(id, saved); completeGoalWithLife(id, goal);
  assert.equal(loadCharGoals(id).events![0].steps.length, 2); assert.equal(loadCharGoals(id).achieved.length, 1);
  removeLifeEvent(id, "l0"); assert.equal(lifeForDisplay(id).length, 0);
});

const next = () => getWeekDates(week(day(7)));
test("排整週時一起存；對不到日程、格式不對、第三件、寫到使用者的都不收", () => {
  addCharGoal(id, "short", "學做菜"); const [d1, d2, d3, d4] = next();
  const raw = [
    line(d1, "10:00", "11:00", "買鍋子"), `進展：目標1：學做菜|${d1}|10:00|有進展|買到一個鐵鍋`,
    line(d2, "10:00", "11:00", "煮湯"), line(d2, "13:00", "14:00", "練琴"), `進展：目標1：學做菜|${d2}|10:00|失敗|湯燒乾了`, `進展：新：練琴|${d2}|13:00|卡住|左手跟不上`,
    line(d3, "10:00", "11:00", "跑步"), `進展：新：跑步|${d3}|10:00|有進展|跑了三公里`, `進展：新：練琴|${d3}|23:00|完成|會了`,
    line(d4, "10:00", "11:00", "再煮"), `進展：目標1：學做菜|${d4}|10:00|完成|使用者說好喝`, `進展：目標1：學做菜|${d4}|10:00|很好|好`, "【排完】",
  ].join("\n");
  const { items } = saveScheduleText(id, week(d1), [d1, d2, d3, d4], raw, false);
  assert.equal(items.length, 5, "進展行不會變成日程");
  const events = loadLife(id).events;
  assert.deepEqual(events.map(e => [e.what, e.steps.map(s => s.text)]), [["學做菜", ["買到一個鐵鍋", "湯燒乾了"]], ["練琴", ["左手跟不上"]]]);
  assert.equal(events.length, LIFE_ONGOING_MAX); assert.equal(events[0].goalId, loadCharGoals(id).goals[0].id);
  assert.equal(buildLifePromptLine(id, "chat"), "", "下週的事現在不能說");
  // 重新生成那一週：沒發生的整批換新
  saveScheduleText(id, week(d1), [d1, d2], [line(d1, "10:00", "11:00", "看食譜"), `進展：事1|${d1}|10:00|放棄|覺得不適合自己`, line(d2, "10:00", "11:00", "睡覺"), "【排完】"].join("\n"), false);
  assert.deepEqual(loadLife(id).events.map(e => [e.what, e.steps.map(s => s.text)]), [["學做菜", ["覺得不適合自己"]]]);
});

test("重新生成包含已經過去的那天：發生過的接到新的那一條，沒說過也留著；細排一天沒寫進展時照舊", () => {
  put(-1, "煮湯", "湯燒乾", "fail"); const y = day(-1);
  saveScheduleText(id, week(y), [y], line(y, "10:00", "11:00", "煮湯") + "\n【排完】", false);
  assert.equal(loadLife(id).events[0].steps.length, 1); assert.equal(loadLife(id).events[0].steps[0].itemId, plan(y).find(i => i.title === "煮湯" && i.date === y)!.id);
  put(3, "再煮", "會了", "done"); const f = day(3);
  saveScheduleText(id, week(f), [f], line(f, "10:30", "11:30", "再煮") + "\n【排完】", false);
  assert.deepEqual(loadLife(id).events[0].steps.at(-1)!.startTime, "10:30");
});

test("等模型的時候刪掉一件：代號照寫提示詞那時的，不會接到另一件上", () => {
  put(-2, "煮湯", "湯燒乾", "fail"); put(-2, "練琴", "左手跟不上", "stuck", "學琴");
  const refs = snapshotLife(id); removeLifeEvent(id, "l0"); const [d1] = next();
  saveScheduleText(id, week(d1), [d1], [line(d1, "10:00", "11:00", "煮湯"), `進展：事1|${d1}|10:00|完成|會煮了`, "【排完】"].join("\n"), false, refs);
  assert.deepEqual(loadLife(id).events.map(e => [e.what, e.steps.length]), [["學琴", 1]]);
});

test("提示詞：兩件都在進行就禁止開新的；要重排那幾天的舊安排不給看；規則沒有台詞", () => {
  addCharGoal(id, "mid", "考執照"); put(-1, "煮湯", "湯燒乾", "fail"); put(2, "再煮", "提早知道的結果", "done");
  const one = buildLifeScheduleLines(id, [day(2)]);
  assert.match(one, /事1：學做菜/); assert.match(one, /目標1 考執照/); assert.ok(!one.includes("提早知道的結果"));
  put(-1, "練琴", "左手跟不上", "stuck", "學琴");
  assert.match(buildLifeScheduleLines(id, []), /禁止再開始新的/);
  const all = buildCalendarTriggerInstruction("他", ["2026-05-04"], undefined);
  assert.ok(all.includes("禁止先寫好還沒發生的結果"), "原本的禁止還在");
});

test("一起排：各自的事只放在自己那段、不帶目標；寫回來也各存各的", () => {
  const first = loadCharacters().find(c => c.id === id)!, b = `${id}b`;
  saveCharacters([first, { ...first, id: b, name: "小北" }]);
  addCharGoal(id, "short", "祕密目標"); put(-1, "煮湯", "湯燒乾", "fail");
  const [d1] = next(), [p] = planScheduleBatches([id, b], week(d1));
  assert.equal(p.members.length, 2);
  {
    const system = String(buildBatchMessages(p, week(d1))[0].content), cut = system.indexOf("【B】");
    assert.ok(system.slice(0, cut).includes("湯燒乾") && !system.slice(cut).includes("湯燒乾") && !system.includes("祕密目標"));
  }
  const raw = [`A|${line(d1, "10:00", "11:00", "煮湯")}`, `A|進展：事1|${d1}|10:00|有進展|這次有味道`, `B|${line(d1, "10:00", "11:00", "釣魚")}`, `B|進展：新：學釣魚|${d1}|10:00|失敗|一條都沒有`, "【排完】"].join("\n");
  assert.match(splitBatchOutput(raw, 2)[1], /進展：新：學釣魚/);
  const today = day(0); recoverBatchText([{ id, dates: [d1], today, nowMinute: 0 }, { id: b, dates: [d1], today, nowMinute: 0 }], week(d1), raw);
  assert.equal(loadLife(id).events[0].steps.length, 2); assert.deepEqual(loadLife(b).events.map(e => e.what), ["學釣魚"]);
});

test("本體角色不編生活：不寫、不存、不列目標", () => {
  put(-1, "煮湯", "湯燒乾", "fail");
  const real = loadRealWorldSettings();
  saveRealWorldSettings({ ...real, characters: { ...real.characters, [id]: { ...defaultRealWorldCharacter(), worldView: "ai_self" } } } as never);
  assert.equal(buildLifePromptLine(id, "chat"), ""); assert.equal(buildLifeScheduleLines(id, []), ""); assert.equal(lifeForDisplay(id).length, 0);
  saveRealWorldSettings(real);
});

test("舊資料沒有這一欄：讀寫照舊，提示詞沒有多字；備份還原帶著；只還原聊天、日程不在時紀錄留著", async () => {
  addCharGoal(id, "long", "開店"); assert.equal(loadCharGoals(id).events, undefined);
  assert.equal(buildLifePromptLine(id, "chat"), ""); loadLife(id); assert.equal("events" in JSON.parse(kvGet(CHAR_GOALS_KEY)!)[id], false);
  put(-1, "煮湯", "湯燒乾", "fail");
  (globalThis as { FileReader?: unknown }).FileReader ??= class { onload: ((e: { target: { result: ArrayBuffer } }) => void) | null = null; readAsArrayBuffer(b: Blob) { void b.arrayBuffer().then(result => this.onload?.({ target: { result } })); } };
  (window as { location?: unknown }).location ??= { origin: "http://test" };
  const { blob } = await createBackupBlob(["chat"]); kvRemove(CHAR_GOALS_KEY); kvRemove("ai_phone_calendar_plans_v1");
  await importBackupBlob(blob, ["chat"], { overwrite: true });
  assert.match(buildLifePromptLine(id, "chat"), /湯燒乾/);
});

test("進展行的寫法放寬一點也讀得懂，缺欄位就不要", () => {
  assert.equal(parseLifeLines("- 進展：事1｜2026-05-04｜9:00｜失敗｜沒成").length, 1);
  assert.equal(parseLifeLines("進展：事1|2026-05-04|09:00|失敗").length, 0);
  assert.equal(parseLifeLines("進展：某事|2026-05-04|09:00|失敗|x").length, 0);
});

const toldBy = (what: string, text: string, state: string, message: string) => {
  ({ id, sid } = newChar({ persona: "站長" }));
  put(-1, "忙自己的", text, state, what); says(message);
  return !!loadLife(id).events[0].steps[0].toldAt;
};
const SOUP = ["學做菜", "湯煮到燒乾，鍋底刷了很久", "fail"] as const, POT = ["學做菜", "買齊了鍋子和調味料", "progress"] as const;
const CAMERA = ["修舊相機", "快門卡住，零件缺一個", "stuck"] as const, FISH = ["學釣魚", "坐了三小時一條都沒釣到", "fail"] as const;
test("自然的講法也認得出說過了", () => {
  const cases: Array<readonly [string, string, string, string]> = [
    [...SOUP, "昨天的湯被我煮到燒乾了"], [...SOUP, "我那鍋湯燒乾了"], [...POT, "鍋子我買好了"],
    [...CAMERA, "那台舊相機我拆了，缺零件"], [...FISH, "去釣魚，三小時一條都沒有"], [...FISH, "今天釣魚沒收穫"],
    [...SOUP, "鍋底刷到手痠，都怪那鍋湯"], [...CAMERA, "快門卡住了，還在想辦法"],
  ];
  assert.deepEqual(cases.filter(item => !toldBy(...item)).map(item => item[3]), []);
});
test("聊別的事、只提到名稱、還沒做的打算，都不算說過", () => {
  const cases: Array<readonly [string, string, string, string]> = [
    [...SOUP, "最近在學做菜"], [...SOUP, "晚上想喝湯嗎"], [...SOUP, "煮湯給你喝好不好"], [...SOUP, "鍋底料理很好吃"], [...SOUP, "外面太陽大，衣服很快就乾了"],
    [...POT, "鍋子洗好了。我去買牛奶"], [...POT, "鍋子還沒買"], [...POT, "明天去買鍋子"], [...POT, "你買了什麼"],
    [...CAMERA, "那台舊相機是朋友送的"], [...CAMERA, "修舊相機很有趣"], [...FISH, "我在學釣魚"], [...FISH, "等我三小時"], [...FISH, "週末要不要一起去釣魚"], [...FISH, "這條魚好大"], [...FISH, "一條路走到底就到了"],
  ];
  assert.deepEqual(cases.filter(item => toldBy(...item)).map(item => item[3]), []);
});
test("已經排好結局但還沒到的，還是算進行中：只重排中間一天不會多出第三件", () => {
  put(1, "練琴", "左手跟不上", "stuck", "學琴"); put(5, "端湯上桌", "會煮了", "done");
  const mid = day(3), run = (date: string, name: string) => saveScheduleText(id, week(date), [date], [line(date, "10:00", "11:00", name), `進展：新：${name}|${date}|10:00|有進展|有一點樣子`, "【排完】"].join("\n"), false);
  run(mid, "跑步"); assert.deepEqual(loadLife(id).events.map(e => e.what).sort(), ["學做菜", "學琴"].sort());
  run(day(6), "跑步"); assert.equal(loadLife(id).events.length, 3, "結局那天過了之後才開始的可以");
});
