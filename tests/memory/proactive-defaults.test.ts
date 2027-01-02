// 「主動功能」新角色預設全關：每一種新增方式進來都是關、現有角色更新前後一樣、舊設定是「全部」時也不算新的
import { calls, newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { listAutoApiFeatures } from "../../lib/auto-api";
import * as store from "../../lib/character-storage";
import { hydrateChatStorage } from "../../lib/chat-storage";
import * as worlds from "../../lib/character-world-storage";
import { loadDiaryEntryTimerSettings } from "../../lib/diary-entry-storage";
import { kvGet, kvRemove, kvSet } from "../../lib/kv-db";
import { loadMenstrualConfig, periodCareIds, saveMenstrualConfig } from "../../lib/menstrual-storage";
import { loadMomentsConfig } from "../../lib/moments-storage";
import { executeMascotToolCall } from "../../lib/mascot-tools";
import { materializeSupportingCharacter } from "../../lib/npc-generator";
import { PROACTIVE_SWITCH_KEYS as KEYS, needsSettling } from "../../lib/proactive-defaults";
import { settleProactiveSwitches } from "../../lib/proactive-settle";
import { loadInvitePrefs, setInviteInterval } from "../../lib/float-invites";
import { isAutoScheduleEnabled, setAutoScheduleEnabled } from "../../lib/auto-schedule";
import { isHisLettersOn, setHisLettersOn } from "../../lib/his-letters";
import { isSaidWakeOn, setSaidWakeOn } from "../../lib/said-wake-store";

type Rec = Record<string, any>;
const wipe = () => { for (const key of Object.values(KEYS)) kvRemove(key); };
const make = (name: string) => store.createCharacter({ name, persona: `${name}的設定`, avatar: null });
/** 每一項的值；主動約你、自動排行程要綁了 API 才列在畫面上，另外直接讀 */
const values = (id: string): Rec => ({
  ...Object.fromEntries(listAutoApiFeatures().flatMap(item => { const own = item.people?.find(person => person.id === id); return own ? [[item.id, own.value]] : []; })),
  invite: loadInvitePrefs()[id] ?? 5, schedule: isAutoScheduleEnabled(id) ? 1 : 0,
});
const EACH = ["aftertalk", "calls", "care", "diary", "invite", "letter", "moments", "mood", "random", "said", "schedule", "voice", "wallet"];
const allOff = (id: string, way: string) => assert.deepEqual(Object.entries(values(id)).sort(), EACH.map(key => [key, 0]), way);
/** 更新前就在的人：直接寫名單，不經過存角色 */
const oldPeople = (...people: Rec[]) => { kvSet("ai_phone_characters_v1", JSON.stringify(people)); store.saveCharacters(JSON.parse(kvGet("ai_phone_characters_v1")!)); };
const OPEN = () => {
  kvSet(KEYS.moments, JSON.stringify({ autoPostDefaultOn: true, autoPostDisabledCharacterIds: [] }));
  kvSet(KEYS.diary, JSON.stringify({ enabled: true, intervalHours: 24, characterIds: [], lastRunAtByCharacter: {} }));
};

test("新增一位、一次好幾位、生成配角、助手建立：每一項都是關，舊設定是「全部」也一樣", async () => {
  newChar(); await hydrateChatStorage();
  for (const old of [false, true]) {
    wipe(); if (old) OPEN();
    const first = make("小滿"); oldPeople(first);
    const before = values(first.id);
    const one = make("甲"); store.saveCharacters([...store.loadCharacters(), one]); allOff(one.id, "手動新增");
    const many = [make("乙"), make("丙")]; store.saveCharacters([...many, ...store.loadCharacters()]); many.forEach(item => allOff(item.id, "整包"));
    worlds.saveCharacterWorldGroups([{ id: "w", name: "港口", description: "", memberIds: [first.id], relations: [], createdAt: "", updatedAt: "" }]);
    allOff(materializeSupportingCharacter({ name: "丁", persona: "x" } as never, first.id).id, "生成配角");
    const made = await executeMascotToolCall({ name: "建立角色", args: { name: old ? "庚" : "己", persona: "x", personality: "y" } } as never, { pageContext: {}, history: [] } as never);
    assert.equal(made.success, true, String(made.error));
    allOff(store.loadCharacters().find(item => item.name === (old ? "庚" : "己"))!.id, "助手建立");
    assert.deepEqual(values(first.id), before, "原本那位不變");
    assert.deepEqual([before.moments, before.diary, before.said, before.letter > 0, before.schedule], [old ? 1 : 0, old ? 1 : 0, 1, true, 1]);
    // 寫明之後，兩邊都不變
    assert.equal(needsSettling(store.loadCharacters()), true);
    assert.equal(settleProactiveSwitches(), true);
    assert.deepEqual(values(first.id), before); allOff(one.id, "寫明之後");
    assert.equal(needsSettling(store.loadCharacters()), false, "只做一次");
    assert.equal(loadMomentsConfig().autoPostDefaultOn, false);
    if (old) assert.deepEqual(loadDiaryEntryTimerSettings().characterIds, [first.id]);
    const late = make("戊"); store.saveCharacters([...store.loadCharacters(), late]); allOff(late.id, "寫明之後才來的");
  }
  assert.equal(calls.length, 0);
});

test("一個角色都沒有、舊設定是「全部」：第一位也是關", () => {
  wipe(); OPEN(); kvSet("ai_phone_characters_v1", "[]");
  const one = make("甲"); store.saveCharacters([one]); allOff(one.id, "第一位");
  settleProactiveSwitches(); allOff(one.id, "寫明之後");
});

test("現有角色各種開關混著，更新前後一樣；覆蓋匯入、改名不動開關", () => {
  wipe();
  const [a, b, c] = [make("甲"), make("乙"), make("丙")]; oldPeople(a, b, c);
  kvSet(KEYS.invite, JSON.stringify({ [b.id]: 0, [c.id]: 9 }));
  kvSet(KEYS.letter, JSON.stringify({ [b.id]: { off: true, days: 12 }, [c.id]: { days: 20, lastAt: "2026-12-01T00:00:00Z" } }));
  kvSet(KEYS.said, JSON.stringify({ off: [c.id], done: [{ messageId: "m", sessionId: "s", at: 1 }] }));
  kvSet(KEYS.schedule, JSON.stringify({ [a.id]: false }));
  // 沒有 autoPostDefaultOn 的更舊設定：有停用過人，其他人都算開
  kvSet(KEYS.moments, JSON.stringify({ autoPostDisabledCharacterIds: [b.id], postIntervalMinHours: 24, postIntervalMaxHours: 48 }));
  kvSet(KEYS.diary, JSON.stringify({ enabled: true, intervalHours: 24, characterIds: [], skipIds: [a.id], lastRunAtByCharacter: { [b.id]: "2026-12-31T00:00:00Z" } }));
  const before = [a, b, c].map(item => values(item.id));
  assert.equal(settleProactiveSwitches(), true);
  assert.deepEqual([a, b, c].map(item => values(item.id)), before);
  assert.deepEqual(before.map(item => item.moments), [1, 0, 1]); assert.deepEqual(before.map(item => item.diary), [0, 1, 1]);
  assert.equal(JSON.parse(kvGet(KEYS.said)!).done.length, 1);
  assert.equal(JSON.parse(kvGet(KEYS.letter)!)[c.id].lastAt, "2026-12-01T00:00:00Z");
  assert.equal(loadDiaryEntryTimerSettings().lastRunAtByCharacter[b.id], "2026-12-31T00:00:00Z");
  store.saveCharacters(store.loadCharacters().map(item => ({ ...item, name: `${item.name}二`, persona: "新的卡" })));
  assert.deepEqual([a, b, c].map(item => values(item.id)), before);
});

test("其他項早就寫明、只缺「自己傳語音」的人：打開時照現在的樣子寫成開，其他項不動", () => {
  wipe(); const [a, b] = [make("甲"), make("乙")]; oldPeople(a); store.saveCharacters([a, b]); settleProactiveSwitches();
  kvRemove(KEYS.voice); // 這一項加進來之前
  const before = [a, b].map(item => values(item.id)); assert.deepEqual([before[0].voice, before[1].voice, before[1].said], [1, 1, 0]);
  assert.equal(needsSettling(store.loadCharacters()), true); assert.equal(settleProactiveSwitches(), true);
  assert.deepEqual([a, b].map(item => values(item.id)), before); assert.deepEqual(JSON.parse(kvGet(KEYS.voice)!), { [a.id]: true, [b.id]: true });
  assert.equal(needsSettling(store.loadCharacters()), false, "只做一次");
  const late = make("丙"); store.saveCharacters([...store.loadCharacters(), late]); allOff(late.id, "之後新增的");
});

test("開關照常能開能關", () => {
  wipe(); const one = make("甲"); oldPeople(); store.saveCharacters([one]);
  setHisLettersOn(one.id, true); setSaidWakeOn(one.id, true); setAutoScheduleEnabled(one.id, true); setInviteInterval(one.id, 5);
  assert.deepEqual([isHisLettersOn(one.id), isSaidWakeOn(one.id), isAutoScheduleEnabled(one.id)], [true, true, true]);
  setHisLettersOn(one.id, false); setSaidWakeOn(one.id, false);
  assert.deepEqual([isHisLettersOn(one.id), isSaidWakeOn(one.id)], [false, false]);
});

test("經期關心關掉：真的會關心的名單跟著少", () => {
  const config = { ...loadMenstrualConfig(), enabled: true, periodCareEnabled: true, periodCareCharacterIds: ["x", "y"] };
  assert.deepEqual(periodCareIds(saveMenstrualConfig(config)), ["x", "y"]);
  assert.deepEqual(periodCareIds(saveMenstrualConfig({ ...config, periodCareCharacterIds: ["y"] })), ["y"]);
  assert.deepEqual(periodCareIds(saveMenstrualConfig({ ...config, periodCareEnabled: false })), []);
});
