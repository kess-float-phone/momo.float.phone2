// 角色之間一起做的事：認不認得出是一起、換週後還記得、取消的和使用者的不混進來、各個 App 都帶到、別人的日程不亂動。
process.env.TZ = "Asia/Taipei";
import "./helpers/env";
import test, { before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import "./helpers/fake-idb";
import { XIA, herHistory, installFakeNetwork, setupHer, textOf } from "./helpers/her-setup";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";
import type { CalendarScheduleItem } from "../../lib/calendar-types";
import { buildCalendarScheduleMarker, loadOwnerCalendarPlans, replaceCalendarWeekItems, upsertCalendarScheduleItem } from "../../lib/calendar-storage";
import { getWeekStartIso, parseIsoDate } from "../../lib/calendar-utils";
import { buildCalendarTriggerInstruction } from "../../lib/calendar-engine";
import { buildBatchMessages } from "../../lib/calendar-batch";
import { buildGroupMemberSchedule } from "../../lib/group-schedule";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { previewMomentsPostPrompt } from "../../lib/moments-engine";
import { previewDiaryEntryPromptPayload } from "../../lib/diary-entry-engine";
import { previewStoryPromptPayload } from "../../lib/story-engine";
import { createOrGetStorySession } from "../../lib/story-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadCharacterWorldGroups, saveCharacterWorldGroups } from "../../lib/character-world-storage";
import { buildRelatedScheduleLines, findUnsureCompanions, isTogetherItem, syncSharedSchedule } from "../../lib/schedule-relations";
import { buildRecentTogetherLines, TOGETHER_TITLE, withRecentTogether } from "../../lib/schedule-together";

const NOW = Date.parse("2026-12-21T20:00:00+08:00"); // 週一晚上
const SUN = "2026-12-20", SHEN = "c_0", QI = "c_1";
type Any = any;
let env: Awaited<ReturnType<typeof setupHer>>, n = 0, shen = "", qi = "", xia = "";
const all = (msgs: LLMMessage[]) => msgs.map(textOf).join("\n");
const put = (who: string, date: string, time: string, location: string, title: string, over: Partial<CalendarScheduleItem> = {}) => {
  const [startTime, endTime] = time.split("-"), id = `t${++n}`;
  upsertCalendarScheduleItem("character", who, getWeekStartIso(parseIsoDate(date)), { id, date, startTime, endTime, location, title, source: "generated", ...over } as Any);
  return loadOwnerCalendarPlans("character", who).flatMap(plan => plan.items).find(item => item.id === id)!;
};
const lines = (who: string, schedule = "", group?: { userName: string }) => buildRecentTogetherLines(who, schedule, new Date(Date.now()), group);
const clear = () => { for (const { id } of loadCharacters()) for (const plan of loadOwnerCalendarPlans("character", id)) replaceCalendarWeekItems("character", id, plan.weekStart, []); };

before(async () => {
  mock.timers.enable({ apis: ["Date"], now: NOW });
  installFakeNetwork([]);
  env = await setupHer(NOW);
  const name = (id: string) => loadCharacters().find(c => c.id === id)!.name;
  [xia, shen, qi] = [name(XIA), name(SHEN), name(QI)];
  const [world] = loadCharacterWorldGroups();
  saveCharacterWorldGroups([{ ...world, memberIds: loadCharacters().map(c => c.id), relations: [[XIA, SHEN], [XIA, QI], [SHEN, QI]].map(([a, b], i) => ({ id: `r${i}`, fromCharacterId: a, toCharacterId: b, label: "同事" })) } as Any]);
});
beforeEach(() => { clear(); mock.timers.setTime(NOW); });

test("週日一起吃飯，週一兩個人都記得；寫在細節裡也算", () => {
  put(XIA, SUN, "12:00-13:00", "餐廳", `和${shen}吃午餐`);
  put(SHEN, SUN, "12:00-13:00", "餐廳", "吃午餐", { detail: `跟${xia}一起` });
  assert.deepEqual(lines(XIA), [`- ${SUN} 週日，跟${shen}，在餐廳：和${shen}吃午餐`]);
  assert.deepEqual(lines(SHEN), [`- ${SUN} 週日，跟${xia}，在餐廳：吃午餐`]);
});

test("只有一邊寫名字：對方同時同地做同一類的事才一起記得；對方那時在別處忙就不寫", () => {
  put(XIA, SUN, "12:00-13:00", "餐廳", `和${shen}吃午餐`);
  put(SHEN, SUN, "12:00-13:00", "餐廳", "吃午餐");
  assert.equal(lines(XIA).length, 1); assert.equal(lines(SHEN).length, 1);
  clear();
  put(XIA, SUN, "12:00-13:00", "餐廳", `和${shen}吃午餐`);
  put(SHEN, SUN, "12:00-13:00", "北區診所", "看診", { availability: "dnd" });
  assert.deepEqual([lines(XIA), lines(SHEN)], [[], []]);
});

test("同場任務沒寫名字：時間重疊、具體地點和事項一樣才認得，而且要有關係", () => {
  put(XIA, SUN, "14:00-16:00", "北港三號碼頭", "護送補給船任務");
  put(SHEN, SUN, "14:30-16:30", "北港三號碼頭", "護送補給船");
  assert.equal(lines(XIA).length, 1); assert.equal(lines(SHEN).length, 1);
  const put2 = (time: string, place: string, title: string) => { clear(); put(XIA, SUN, "14:00-16:00", "北港三號碼頭", "護送補給船任務"); put(SHEN, SUN, time, place, title); return lines(XIA).length; };
  assert.equal(put2("15:50-18:00", "北港三號碼頭", "護送補給船"), 0, "只碰到十分鐘");
  assert.equal(put2("14:00-16:00", "南區倉庫", "護送補給船"), 0, "地方不同");
  assert.equal(put2("14:00-16:00", "北港三號碼頭", "修理起重機"), 0, "各做各的");
  assert.equal(put2("14:00-16:00", "北港三號碼頭", "值班任務"), 0, "只剩泛詞");
});

test("籠統的地方、自己過日子的事，沒寫名字就不會配成一起", () => {
  for (const [place, a, b] of [["住處", "煮咖哩", "煮咖哩"], ["基地餐廳", "吃午餐", "吃午餐"], ["基地三樓辦公室", "寫季度總結", "寫季度總結"], ["海景公寓", "睡覺", "睡覺"], ["住處→北港碼頭", "護送補給船", "護送補給船"], ["北港碼頭", "在補給站休息", "在補給站休息"]]) {
    clear(); put(XIA, SUN, "14:00-15:00", place, a); put(SHEN, SUN, "14:00-15:00", place, b);
    assert.deepEqual(lines(XIA), [], `${place} ${a}`);
  }
});

test("瞞著誰、想約還沒約、不跟誰去的，不算跟那個人一起；沒寫名字的比對也不能把它配回來", () => {
  for (const text of [`瞞著${shen}挑蛋糕`, `想約${shen}吃飯`, `問${shen}要不要一起看展`, `不跟${shen}吃飯`]) assert.equal(isTogetherItem(text, shen), false, text);
  assert.equal(isTogetherItem(`慰問${shen}，一起吃飯`, shen) || isTogetherItem(`和${shen}慰問傷患`, shen), true);
  put(XIA, SUN, "14:00-15:00", "月光花店", `挑向日葵花束，不讓${shen}知道`); put(SHEN, SUN, "14:00-15:00", "月光花店", "挑向日葵花束");
  assert.deepEqual([lines(XIA), lines(SHEN)], [[], []]);
});

test("三個人同場合成一條，只寫了其中一個名字也列得齊", () => {
  put(XIA, SUN, "18:00-20:00", "餐廳", `和${shen}、${qi}聚餐`);
  put(SHEN, SUN, "18:00-20:00", "餐廳", `和${xia}、${qi}聚餐`);
  put(QI, SUN, "18:00-20:00", "餐廳", `跟${shen}聚餐`);
  assert.equal(lines(XIA).length, 1); assert.match(lines(XIA)[0], new RegExp(`跟(?:${shen}、${qi}|${qi}、${shen})，`));
  assert.equal(lines(QI).length, 1); assert.ok(lines(QI)[0].includes(xia) && lines(QI)[0].includes(shen));
});

test("只記結束的、14 天內的、沒取消的；由新到舊，私聊最多六條、群聊四條", () => {
  for (let d = 5; d <= 20; d++) put(XIA, `2026-12-${String(d).padStart(2, "0")}`, "12:00-13:00", "餐廳", `和${shen}吃第${d}碗麵`);
  const got = lines(XIA); assert.equal(got.length, 6); assert.ok(got[0].includes("2026-12-20") && got[5].includes("2026-12-15"));
  assert.equal(lines(XIA, "", { userName: "小美" }).length, 4);
  clear(); put(XIA, "2026-12-06", "12:00-13:00", "餐廳", `和${shen}吃太久以前的`); assert.deepEqual(lines(XIA), []);
  clear(); put(XIA, "2026-12-21", "18:00-20:00", "餐廳", `和${shen}吃飯`); put(XIA, "2026-12-21", "20:10-21:00", "河堤", `和${shen}散步`);
  assert.equal(lines(XIA).length, 1, "剛好結束的算，還沒到的不算");
  clear(); put(XIA, SUN, "12:00-13:00", "餐廳", `和${shen}吃飯`);
  const week = loadOwnerCalendarPlans("character", XIA).find(p => p.items.length)!;
  replaceCalendarWeekItems("character", XIA, week.weekStart, week.items.map(item => ({ ...item, cancelled: { id: "m", at: "" } })));
  assert.deepEqual(lines(XIA), []);
  clear(); put(XIA, SUN, "12:00-13:00", "餐廳", `和${shen}吃飯`); put(SHEN, SUN, "12:00-13:00", "餐廳", `和${xia}吃飯`);
  const his = loadOwnerCalendarPlans("character", SHEN).find(p => p.items.length)!;
  replaceCalendarWeekItems("character", SHEN, his.weekStart, his.items.map(item => ({ ...item, cancelled: { id: "m", at: "" } })));
  assert.deepEqual(lines(XIA), [], "對方那邊取消了");
});

test("跟使用者約好的、要使用者一起的都不收；群聊不寫跟使用者有關的和瞞著人的", () => {
  put(XIA, SUN, "09:00-10:00", "餐廳", `和${shen}吃早餐`, { kind: "meetup" }); put(XIA, SUN, "10:00-11:00", "", `和${shen}打遊戲`, { agreed: true });
  put(XIA, SUN, "11:00-12:00", "美術館", "和小美看展"); put(XIA, SUN, "12:00-13:00", "美術館", `和小美、${shen}看展`);
  assert.deepEqual(lines(XIA), []);
  put(XIA, SUN, "14:00-15:00", "百貨", `和${shen}挑禮物給小美`); assert.equal(lines(XIA).length, 1);
  put(XIA, SUN, "16:00-17:00", "蛋糕店", `和${shen}訂蛋糕，瞞著${qi}`); assert.equal(lines(XIA).length, 2);
  assert.deepEqual(lines(XIA, "", { userName: "小美" }), []);
});

test("週二一起吃飯，週四日程已經不含週二：照樣記得；日程裡已經寫著跟誰的不重複", () => {
  put(XIA, "2026-12-22", "12:00-13:00", "餐廳", `和${shen}吃午餐`); put(XIA, "2026-12-22", "14:00-16:00", "北港碼頭", "護送補給船"); put(SHEN, "2026-12-22", "14:00-16:00", "北港碼頭", "護送補給船");
  mock.timers.setTime(Date.parse("2026-12-24T20:00:00+08:00"));
  assert.equal(lines(XIA, "你昨天和今天的日程：\n2026-12-23 週三：12:00-13:00 @餐廳 吃麵").length, 2);
  const week = lines(XIA, buildCalendarScheduleMarker("character", XIA, "2026-12-21"));
  assert.equal(week.length, 1, "整週日程看得到和誰吃飯；任務那條看不出跟誰，要留著"); assert.match(week[0], /護送補給船/);
  const short = buildGroupMemberSchedule(XIA, new Date(Date.now())); assert.ok(short.includes("這週其他約好的") && short.includes("吃午餐"));
  assert.doesNotMatch(lines(XIA, short).join("\n"), /吃午餐/);
});

test("私聊、線下、群聊、圍觀群、劇情、日記、朋友圈都帶，各帶一次用法；獨立劇本不帶", async () => {
  put(XIA, SUN, "12:00-13:00", "餐廳", `和${shen}吃午餐`); put(SHEN, SUN, "12:00-13:00", "餐廳", `和${xia}吃午餐`);
  const fact = `- ${SUN} 週日，跟${shen}，在餐廳：和${shen}吃午餐`, times = (text: string, part: string) => text.split(part).length - 1;
  const priv = async (tag: string) => all((await buildChatPromptMessages(env.priv as Any, herHistory(env.priv.id, NOW).slice(-4) as Any, { appTags: ["chat", tag] } as Any)).llmMessages);
  const group = async (tag: string, over = {}) => all((await previewGroupPromptRequestSnapshot({ ...(env.group as Any), ...over }, herHistory(env.group.id, NOW).slice(-4).map(m => m.role === "assistant" ? { ...m, senderCharacterId: SHEN } : m) as Any, { appTags: ["group_chat", tag] } as Any)).messages as Any);
  const story = async (independent: boolean) => { const session = createOrGetStorySession(XIA, { branchId: `b${independent}`, independentStory: independent } as Any); return all((await previewStoryPromptPayload(XIA, [{ id: `m${independent}`, sessionId: session.id, characterId: XIA, role: "user", content: "我推開門。", rawContent: "我推開門。", createdAt: new Date(NOW).toISOString() }] as Any) as Any).messages); };
  const texts: Array<[string, string, string]> = [
    ["私聊", await priv("text"), "禁止每次都主動提"], ["線下", await priv("offline"), "禁止每次都主動提"],
    ["群聊", await group("text"), "禁止每次都主動提"], ["群聊線下", await group("offline"), "禁止每次都主動提"], ["圍觀群", await group("text", { isSpectator: true }), "禁止每次都主動提"],
    ["劇情", await story(false), "禁止每次都主動提"],
    ["日記", all((await previewDiaryEntryPromptPayload(XIA, [])).messages), "禁止每篇照念"], ["朋友圈", all((await previewMomentsPostPrompt(XIA))!.messages), "禁止每篇照念"],
  ];
  for (const [name, text, how] of texts) {
    // 日記、朋友圈的日程本來就有昨天：已經寫著跟誰吃飯，不再重複
    const listed = name === "日記" || name === "朋友圈";
    assert.equal(times(text, fact), listed ? 0 : 1, name); if (listed) { assert.ok(text.includes(`和${shen}吃午餐`), name); continue; }
    assert.equal(times(text, how), 1, name); assert.equal(times(text, "聊天裡說過沒去、改期或換地方的，以聊過的為準"), 1, name);
  }
  mock.timers.setTime(NOW + 2 * 86_400_000);
  for (const text of [all((await previewDiaryEntryPromptPayload(XIA, [])).messages), all((await previewMomentsPostPrompt(XIA))!.messages)]) { assert.equal(times(text, fact), 1); assert.equal(times(text, "禁止每篇照念"), 1); }
  assert.ok(!(await story(true)).includes(TOGETHER_TITLE));
});

test("改期連動和「一起」同一套：兩邊都寫明的才改；沒把握的只提醒，別人的日程不動", () => {
  const sure = put(XIA, "2026-12-23", "12:00-13:00", "餐廳", `和${shen}吃午餐`); put(SHEN, "2026-12-23", "12:10-13:00", "餐廳", `和${xia}吃午餐`);
  const guess = put(XIA, "2026-12-23", "14:00-16:00", "北港碼頭", "護送補給船"); const his = put(SHEN, "2026-12-23", "14:00-16:00", "北港碼頭", "護送補給船");
  const oneSided = put(XIA, "2026-12-23", "18:00-19:00", "餐廳", `和${shen}吃晚餐`); const dinner = put(SHEN, "2026-12-23", "18:00-19:00", "餐廳", "吃晚餐");
  const ids = () => loadOwnerCalendarPlans("character", SHEN).flatMap(p => p.items).map(item => item.id);
  assert.deepEqual(findUnsureCompanions(XIA, sure), []); assert.deepEqual(syncSharedSchedule(XIA, sure, null), [shen]);
  for (const [mine, theirs] of [[guess, his], [oneSided, dinner]]) { assert.deepEqual(findUnsureCompanions(XIA, mine), [shen]); assert.deepEqual(syncSharedSchedule(XIA, mine, null), []); assert.ok(ids().includes(theirs.id)); }
});

test("排日程：別人寫了他的名字就補進來、沒寫清楚的只提醒；兩種排法都要寫出對方名字；一起重排的人不看舊的", () => {
  put(SHEN, "2026-12-23", "12:00-13:00", "餐廳", `和${xia}吃午餐`); put(XIA, "2026-12-23", "14:00-16:00", "北港碼頭", "護送補給船"); put(SHEN, "2026-12-23", "14:00-16:00", "北港碼頭", "護送補給船", { detail: "心裡還掛念著那封信", availability: "busy" });
  const text = buildRelatedScheduleLines(XIA, "2026-12-21", ["2026-12-23"]).join("\n");
  assert.match(text, /一起的事：\n[^\n]*吃午餐 @餐廳\n[^\n]*寫出對方的名字/); assert.match(text, /只是提醒）：\n2026-12-23 14:00-16:00 [^\n]*可能跟[^\n]*「護送補給船」同場/); assert.doesNotMatch(text, /那封信/);
  assert.deepEqual(buildRelatedScheduleLines(XIA, "2026-12-21", ["2026-12-23"], undefined, [SHEN]).filter(line => line.includes(shen)), []);
  const single = buildCalendarTriggerInstruction(xia, ["2026-12-23"]); assert.match(single, /要寫出對方的全名/); assert.match(single, /禁止改寫別人的日程/);
  const member = (id: string) => ({ character: loadCharacters().find(c => c.id === id)!, dates: ["2026-12-23"], today: "2026-12-21", nowMinute: 600, apiConfig: {}, preset: null, regexes: [], bookIds: [], worldKey: "w" });
  const both = all(buildBatchMessages({ members: [member(XIA), member(SHEN)] } as Any, "2026-12-21"));
  assert.match(both, /兩邊都要寫出對方的名字/); assert.doesNotMatch(both, /有[^\n]*一起的事：|可能跟/);
});

test("不同世界的不算；同一個世界有兩個同名的分不出是誰，不硬認", () => {
  put(XIA, SUN, "12:00-13:00", "餐廳", `和${shen}吃午餐`);
  const groups = loadCharacterWorldGroups(), chars = loadCharacters();
  saveCharacterWorldGroups([{ ...groups[0], memberIds: groups[0].memberIds.filter(id => id !== SHEN) }, { ...groups[0], id: "far", name: "別的世界", memberIds: [SHEN], relations: [] }]);
  assert.deepEqual(lines(XIA), []); saveCharacterWorldGroups(groups);
  saveCharacters([...chars, { ...chars.find(c => c.id === SHEN)!, id: "twin" }]); assert.deepEqual(lines(XIA), []); saveCharacters(chars);
  assert.equal(withRecentTogether(SHEN, "原本的日程"), "原本的日程", "沒有就原樣，不留空標題");
});
