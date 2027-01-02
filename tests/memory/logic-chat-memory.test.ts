// 小邏輯：中途離群、同名的群、清掉的草稿、收回的貼圖、「好累」不是答應、日期照日曆算（假 API）
import { kind, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { presenceIn, sawTopic } from "../../lib/group-membership";
import { findMemberGroupByName } from "../../lib/group-action-target";
import { installChatDraftKeeper, readChatDraft, saveChatDraft } from "../../lib/chat-draft-keeper";
import { formatChatUiTime, parseLooseDate } from "../../lib/chat-time";
import { answerOf } from "../../lib/memory-stance";
import { parseDateRanges } from "../../lib/memory-recall-query";
import { loadChatMessages, pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { getCheckPhoneRealChatText } from "../../lib/checkphone-engine";
import { loadMemoryEntriesByType } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";

const at = (n: number) => `2026-01-01T00:0${n}:00.000Z`;
test("群聊話題：中途離開過就不算看完；離開前、回來後各自完整的還是他的", () => {
  const group = { id: "g1", participantIds: ["a"], memberChanges: [{ id: "a", type: "leave" as const, at: at(2) }, { id: "a", type: "join" as const, at: at(5) }] };
  assert.equal(presenceIn(group, [], "a", "阿澈")(at(3)), false);
  const saw = (from: number, to: number) => sawTopic(group, "a", "阿澈", { from: at(from), to: at(to) });
  assert.deepEqual([saw(1, 7), saw(0, 1), saw(5, 7), saw(3, 7)], [false, true, true, false]);
  assert.equal(sawTopic({ id: "g2", participantIds: ["a"] }, "a", "阿澈", { from: at(1), to: at(7) }), true, "沒有進出紀錄的照舊");
});

test("同名的群分不出來就不送，跟清單順序無關；只有一個時照送", () => {
  const g = (id: string, groupName: string, participantIds = ["p"]) => ({ id, groupName, participantIds, isGroup: true });
  const a = g("a", "小組１"), b = g("b", "小組1"), other = g("c", "小組1", ["q"]);
  assert.equal(findMemberGroupByName([a, b], "p", "小組1"), null);
  assert.equal(findMemberGroupByName([b, a], "p", "小組1"), null);
  assert.equal(findMemberGroupByName([other, b], "p", " 小組1 ")?.id, "b", "他不在的那個不算撞名");
});

test("草稿：她自己清掉就不再跑回來；輸入列重掛才再放一次", async () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { value: new EventTarget(), configurable: true });
  const field = () => { let text = ""; return { getText: () => text, appendText: (s: string) => { text += s; }, clear: () => { text = ""; } }; };
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
  try {
    let box = field();
    saveChatDraft("c", false, "試寫");
    let stop = installChatDraftKeeper("c", false, () => box);
    assert.equal(box.getText(), "試寫"); box.clear(); await wait(260);
    assert.equal(box.getText(), ""); assert.equal(readChatDraft("c", false), "", "清掉的不留著，下次進來也不會冒出來"); stop();
    saveChatDraft("c", false, "試寫"); box = field();
    stop = installChatDraftKeeper("c", false, () => box); box = field(); await wait(260);
    assert.equal(box.getText(), "試寫"); stop();
    // 重畫後物件換新的（真的聊天室就是這樣）：靠輸入事件認出是自己清掉的
    saveChatDraft("c", false, "試寫"); let shared = "";
    const fresh = () => ({ getText: () => shared, appendText: (s: string) => { shared += s; } });
    installChatDraftKeeper("c", false, fresh)(); stop = installChatDraftKeeper("c", false, fresh); assert.equal(shared, "試寫", "重裝一次也只放一份");
    shared = ""; document.dispatchEvent(new Event("input")); await wait(450);
    assert.equal(shared, ""); assert.equal(readChatDraft("c", false), ""); stop();
  } finally { if (old) Object.defineProperty(globalThis, "document", old); else Reflect.deleteProperty(globalThis, "document"); }
});

test("短答：開頭像答應、說的是別的事，不算答應", () => {
  for (const text of ["好", "好啊", "好的", "好喔", "好那就這樣", "嗯", "可以", "要", "會", "想", "有", "對", "行", "是", "沒問題", "好沒問題", "好好好", "好噠", "好滴"]) assert.equal(answerOf(text), "yes", text);
  for (const text of ["好累", "好想睡", "好好睡", "好睏", "好煩", "好餓", "好痛", "好冷", "好無聊", "想睡", "想哭", "有點煩", "有事", "對不起", "要死了", "可惜", "可憐", "行李呢", "是誰"]) assert.equal(answerOf(text), "", text);
  for (const text of ["不要", "不行", "算了", "沒空"]) assert.equal(answerOf(text), "no", text);
});


test("日期照日曆算：換夏令時間那天、三位數天數、不存在的日期", t => {
  const old = process.env.TZ; process.env.TZ = "America/New_York";
  try {
    const now = Date.parse("2026-11-02T12:00:00-05:00"); t.mock.timers.enable({ apis: ["Date"], now });
    assert.equal(formatChatUiTime("2026-11-01T00:30:00-04:00"), "昨天 00:30");
    assert.equal(new Date(parseDateRanges("昨天", now)[0].start).toISOString(), "2026-11-01T04:00:00.000Z");
  } finally { t.mock.timers.reset(); if (old) process.env.TZ = old; else delete process.env.TZ; }
  const noon = +new Date(2026, 11, 28, 12), hits = (text: string, day: Date) => parseDateRanges(text, noon).some(r => r.start <= +day && r.end > +day);
  assert.ok(hits("123天前", new Date(2026, 11, 28 - 123, 12))); assert.ok(!hits("123天前", new Date(2026, 11, 5, 12)));
  assert.deepEqual(parseDateRanges("123週前", noon), []); assert.deepEqual(parseDateRanges("2025-02-29", noon), []);
  assert.ok(hits("2/29號", new Date(2024, 1, 29, 12)), "沒寫年份的閏日是最近有這天的那年");
  const leap = parseLooseDate("2/29 18:00", new Date(2025, 2, 2, 12)); assert.deepEqual([leap.getFullYear(), leap.getMonth(), leap.getDate()], [2024, 1, 29]);
  assert.ok(Number.isNaN(+parseLooseDate("2/30 18:00"))); assert.equal(formatChatUiTime("2/30 18:00"), "");
});

test("查手機：收回的貼圖看不到原本的名稱，沒收回的照舊", () => {
  const { sid } = newChar();
  const sticker = { sessionId: sid, role: "user", content: "[表情包:秘密]", mediaType: "sticker", mediaData: { label: "秘密" } } as never;
  const kept = pushChatMessage(sticker), gone = pushChatMessage(sticker);
  retractChatMessage(gone.id);
  const text = (id: string) => getCheckPhoneRealChatText(loadChatMessages(sid).find(m => m.id === id)!);
  assert.equal(text(kept.id), "[表情包:秘密]");
  assert.match(text(gone.id), /撤回了一條訊息/); assert.doesNotMatch(text(gone.id), /秘密/);
});
