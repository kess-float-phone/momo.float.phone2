// 專注查錯 FO01～FO31：到點就算做完、存不進去這一輪還在、刪掉的角色不重建私聊、補記照做完的時刻、半句和內心不當台詞。
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { setClock } from "./helpers/clock";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import * as focus from "../../lib/focus";
import * as kv from "../../lib/kv-db";
import { cleanupDeletedCharacter } from "../../lib/character-delete";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadChatMessages, loadChatSessions, saveChatSessions } from "../../lib/chat-storage";
import { localDateString } from "../../lib/future-letters";
import { loadApiConfigs, saveApiConfigs } from "../../lib/settings-storage";
import { mountFile } from "./helpers/mount-file";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("隔天才打開", "暫停著跨過午夜", "七天內超過兩百輪一筆都不少");

const START = Date.parse("2024-02-29T23:35:00+08:00"), MIN = 60_000;
let id = "", sid = "";
beforeEach(() => { setClock(START); ({ id, sid } = newChar()); focus.saveFocusSession(null); kv.kvRemove(focus.FOCUS_HISTORY_KEY); setModel(() => "慢慢來。"); });
const history = () => focus.loadFocusHistory(), notes = () => loadChatMessages(sid).filter(m => m.role === "system");
const settle = () => new Promise(resolve => setTimeout(resolve, 10));

function page(over: object = {}) {
  const ticks: (() => void)[] = [];
  const app = mountFile("components/focus/focus-app.tsx", "FocusApp", {
    "@/lib/focus": { ...focus, ...over }, "@/lib/character-storage": { loadCharacters }, "@/lib/future-letters": { localDateString },
    "@/lib/character-view": { visibleCharacters: (_: string, list: unknown[]) => list }, "@/components/ui/use-character-view": { useVisibleCharacters: (_: string, list: unknown[]) => list },
    "@/lib/recent-character": { pickDefaultCharacterId: (list: { id: string }[]) => list[0]?.id ?? "" },
    "@/lib/use-visible-timer": { useVisibleInterval: (run: () => void) => { ticks[0] = run; } },
  }, { console: { ...console, warn: () => {} } });
  const show = () => app.render();
  show();
  const button = (label: string) => show().filter(n => n.type === "button").find(n => JSON.stringify(n.props.children).includes(`"${label}"`))!.props;
  return { show, press: (label: string) => button(label).onClick(), has: (label: string) => show().some(n => n.type === "button" && JSON.stringify(n.props.children).includes(`"${label}"`)), pulse: () => show().find(n => n.props.onTick)!.props.onTick(), minute: () => ticks[0](), stats: () => show().find(n => n.props.className === "fcs-stats")!.props["aria-label"] as string };
}

test("到點之後才按暫停、放棄：算做完，只記一次；還沒到點照常暫停、放棄", () => {
  for (const label of ["暫停", "放棄"]) {
    setClock(START); kv.kvRemove(focus.FOCUS_HISTORY_KEY);
    const ui = page();
    ui.press("開始"); setClock(START + 25 * MIN + 1000); ui.press(label);
    assert.equal(history().length, 1, label); assert.equal(focus.loadFocusSession(), null, label);
  }
  setClock(START); kv.kvRemove(focus.FOCUS_HISTORY_KEY);
  const ui = page();
  ui.press("開始"); setClock(START + 10 * MIN); ui.press("暫停");
  assert.equal(Math.round(focus.remainingMs(focus.loadFocusSession()!) / MIN), 15);
  setClock(START + 60 * MIN); ui.press("繼續"); setClock(START + 62 * MIN); ui.press("放棄");
  assert.equal(focus.loadFocusSession(), null); assert.equal(history().length, 0);
});

test("隔天才打開：歷史照做完的那一刻，私聊的備註寫明什麼時候做完；當下做完的不多寫", () => {
  const s = focus.startFocusSession(id, 25);
  setClock(START + 86_400_000 * 2); focus.completeFocusSession(s.id, s.endAt!);
  assert.equal(history()[0].endedAt, new Date(s.endAt!).toISOString()); assert.equal(notes()[0].content, "一起專注了 25 分鐘（3/1 00:00 做完）");
  const now = focus.startFocusSession(id, 15); setClock(now.endAt!); focus.completeFocusSession(now.id, now.endAt!);
  assert.equal(notes()[1].content, "一起專注了 15 分鐘");
});

test("暫停著跨過午夜：每分鐘或回前景看一次，「今天」照新的一天", () => {
  kv.kvSet(focus.FOCUS_HISTORY_KEY, JSON.stringify([{ id: "a", characterId: id, minutes: 25, endedAt: new Date(START).toISOString() }]));
  const ui = page();
  ui.press("開始"); ui.press("暫停"); assert.match(ui.stats(), /今天 25 分鐘/);
  setClock(START + 30 * MIN); ui.minute(); assert.match(ui.stats(), /今天 0 分鐘，最近 7 天 25 分鐘/);
});

test("刪掉的角色：分鐘數照記，不重建私聊，等著的那句不寫回、不再送", async () => {
  const kept = loadCharacters()[0], s = focus.startFocusSession(id, 25);
  let answer!: (text: string) => void;
  setModel(() => new Promise(resolve => { answer = resolve; }));
  const waiting = focus.fireFocusMoment(s.id, "start"); await settle();
  await cleanupDeletedCharacter(kept, false, { cleanup: async () => saveChatSessions([]) } as never); saveCharacters([]);
  answer("刪掉的人說的話"); await waiting;
  assert.notEqual(focus.loadFocusSession()!.lines.start, "刪掉的人說的話");
  calls.length = 0;
  const done = focus.completeFocusSession(s.id, s.endAt!)!;
  assert.equal(history().length, 1); assert.ok(!loadChatSessions().some(item => item.contactId === id));
  assert.ok(await focus.sayFocusEnd(done)); assert.equal(calls.length, 0);
});

test("歷史存不進去：這一輪還在，下次再結算；存成功後不會重複記", () => {
  const s = focus.startFocusSession(id, 25), real = JSON.stringify;
  const full = page({ completeFocusSession: () => { throw new Error("已滿"); } });
  setClock(s.endAt! + 1); assert.doesNotThrow(() => full.pulse()); assert.ok(focus.loadFocusSession());
  JSON.stringify = ((value: unknown) => { if (Array.isArray(value)) throw new Error("已滿"); return real(value); }) as typeof JSON.stringify;
  try { assert.throws(() => focus.completeFocusSession(s.id, s.endAt!), /已滿/); } finally { JSON.stringify = real; }
  assert.ok(focus.loadFocusSession(), "進度還在");
  assert.ok(focus.completeFocusSession(s.id, s.endAt!)); assert.equal(history().length, 1);
  // 記過歷史、進度沒清掉：再結算不多記一筆
  focus.saveFocusSession(s); focus.completeFocusSession(s.id, s.endAt!); assert.equal(history().length, 1);
});

test("沒填金鑰沒送出去：不算在三次裡；斷線有送出去的照算", async () => {
  const s = focus.startFocusSession(id, 25);
  saveApiConfigs(loadApiConfigs().map(item => ({ ...item, apiKey: "" }))); setModel(() => "好");
  await focus.fireFocusMoment(s.id, "start");
  assert.equal(calls.length, 0); assert.equal(focus.loadFocusSession()!.calls, 0); assert.ok(focus.loadFocusSession()!.lines.start);
  saveApiConfigs(loadApiConfigs().map(item => ({ ...item, apiKey: "k" }))); setModel(() => ({ status: 500 }));
  await focus.fireFocusMoment(s.id, "half");
  assert.equal(calls.length, 1); assert.equal(focus.loadFocusSession()!.calls, 1);
});

test("陪伴句：半句、內心不當台詞，表情不切壞；說完的一句照用", async () => {
  const say = async (reply: Parameters<typeof setModel>[0]) => { setModel(reply); return focus.sayFocusEnd({ ...focus.startFocusSession(id, 25), calls: 0 }); };
  assert.notEqual(await say(() => ({ truncated: "你要不要先把" })), "你要不要先把");
  assert.equal(await say(() => ({ truncated: "辛苦了，去喝水。" })), "辛苦了，去喝水。");
  assert.equal(await say(() => "[內心]別給她看[/內心]\n加油"), "加油");
  assert.equal(await say(() => "「1,000」 \n後文"), "1,000");
  assert.doesNotMatch(await say(() => `${"中".repeat(38)}🍬好`), /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  assert.equal((await say(() => "字".repeat(500))).length, 40);
});

test("七天內超過兩百輪一筆都不少；更早的照舊只留兩百筆", () => {
  let at = START - 43_200_000;
  for (let i = 0; i < 201; i++) { at = START - 43_200_000 + Math.floor(i / 32) * 86_400_000 + (i % 32) * 16 * MIN; const s = focus.startFocusSession(id, 15, "focus", at); focus.completeFocusSession(s.id, s.endAt!); }
  assert.equal(focus.summarizeFocus(history(), new Date(at + 15 * MIN)).days.reduce((n, d) => n + d.minutes, 0), 201 * 15);
  const later = focus.startFocusSession(id, 15, "focus", at + 60 * 86_400_000); focus.completeFocusSession(later.id, later.endAt!);
  assert.equal(history().length, 200);
});

test("FZ06 做完了一直存不進去：說一次，不每秒說", () => {
  const said: string[] = [], on = (e: Event) => said.push((e as CustomEvent).detail); window.addEventListener("global-notice", on);
  const s = focus.startFocusSession(id, 25), full = page({ completeFocusSession: () => { throw new Error("已滿"); } });
  setClock(s.endAt! + 1); for (let i = 0; i < 4; i += 1) full.pulse(); window.removeEventListener("global-notice", on);
  assert.equal(said.length, 1); assert.match(said[0], /還沒存進手機/); assert.ok(focus.loadFocusSession());
});

test("FZ02 還沒送出去就出錯：不算在三次裡，照樣有一句可以看", async () => {
  const s = focus.startFocusSession(id, 25), [mine] = loadCharacters(), broken = { ...mine, get personality(): string { throw new Error("讀不到"); } };
  saveCharacters([mine]); Object.defineProperty(loadCharacters()[0], "personality", Object.getOwnPropertyDescriptor(broken, "personality") ?? {});
  await focus.fireFocusMoment(s.id, "half"); assert.equal(calls.length, 0); assert.equal(focus.loadFocusSession()!.calls, 0); assert.ok(focus.loadFocusSession()!.lines.half);
});
