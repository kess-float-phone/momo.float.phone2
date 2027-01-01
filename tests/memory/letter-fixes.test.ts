// 時光信查錯 LE01～LE66：信文不漏在聊天裡、刪掉和收回的不再送出、日子照她那邊算、壞掉的一封不擋別封。
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { setClock } from "./helpers/clock";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { kvSet } from "../../lib/kv-db";
import * as future from "../../lib/future-letters";
import * as his from "../../lib/his-letters";
import * as notices from "../../lib/letter-notices";
import * as tag from "../../lib/letter-tag";
import * as view from "../../lib/character-view";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadChatMessages, loadChatSessions, pushChatMessage, retractChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities, saveWorldBooks } from "../../lib/settings-storage";
import { REAL_WORLD_KEY } from "../../lib/real-world/types";
import { mountFile } from "./helpers/mount-file";
import { appendChatOfflineTurn, clearChatOfflineTurns } from "../../lib/chat-offline-storage";
import type { FutureLetter } from "../../lib/future-letters";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("寄達日：全形認得、多打一位不亂用、只有欄位名不寄");

const DAY = "2024-02-29T12:00:00+08:00", ARRIVED = "2024-02-28T02:00:00.000Z", at = (time: string) => setClock(Date.parse(time));
let a = "", sid = "";
beforeEach(() => {
  at(DAY); ({ id: a, sid } = newChar({ name: "阿生" })); future.saveFutureLetters([]); saveWorldBooks([]); kvSet(REAL_WORLD_KEY, JSON.stringify({ user: { timeZone: "Asia/Taipei" }, characters: {} })); saveUserIdentities([{ id: "u1", name: "小滿" } as never]);
  const binding = loadBindingConfig(); saveBindingConfig({ ...binding, globalDefaults: { ...binding.globalDefaults, userIdentityId: "u1", worldBookIds: ["mine"] } });
});
const make = (over: Partial<FutureLetter> = {}): FutureLetter => ({ id: "x", characterId: a, writtenAt: "2024-02-27T00:00:00.000Z", title: "信封", body: "想念", deliverOn: "2024-02-28", delivered: false, ...over });
const slow = (over: Partial<FutureLetter> = {}) => make({ from: "user", delivered: true, deliveredAt: ARRIVED, replyPending: true, ...over });
const said = (content: string, over: object = {}) => pushChatMessage({ sessionId: sid, role: "user", content, createdAt: "2024-02-29T02:00:00.000Z", ...over } as never);
const first = () => future.loadFutureLetters()[0], tick = () => new Promise(resolve => setTimeout(resolve, 5));
const letter = (days: string, title = "平安") => `標題：${title}\n幾天後寄到：${days}\n正文`;
const inChat = () => loadChatMessages(sid).map(m => m.content).join("\n");

test("他寫的天數和標題：看不懂的逗號不猜、正文裡的「標題」是正文", () => {
  const days = (text: string) => tag.parseLetterInReply(letter(text))?.days;
  assert.deepEqual([".5", "1,2", "1,000", "3 天", "3，大概", "-2", "２．９"].map(days), [1, undefined, 365, 3, 3, 1, 3]);
  assert.equal(tag.parseLetterInReply(`${letter("1")}\n標題：一首詩\n今天真好`)!.body, "正文\n標題：一首詩\n今天真好");
  assert.equal(tag.parseLetterInReply(letter("1", `${"字".repeat(59)}🐿`))!.title, "字".repeat(59));
});

test("信文不漏在聊天裡：短收尾、前面多一行說明、一次兩封；平常的話一字不動", () => {
  const strip = tag.stripLetterFromReply;
  assert.equal(strip(`你好\n${letter("2")}\n[/信]`), "你好"); assert.equal(strip(`你好\n[寄信]\n這是我的信\n${letter("3")}`), "你好"); assert.equal(strip(`好\n${letter("1")}[/寄信]\n中間\n${letter("2")}[/寄信]\n晚安`), "好\n\n中間\n\n晚安");
  assert.equal(tag.takeLetterFromReply(`好\n${letter("1", "一")}[/寄信]\n${letter("2", "二")}[/寄信]`).letter!.title, "一");
  for (const text of ["標題：今天的菜單\n一起煮嗎", "[/信] 這個記號是什麼", "我去寄信", "信封好了嗎"]) assert.equal(strip(text), text);
});

test("寄達日：全形認得、多打一位不亂用、只有欄位名不寄", () => {
  const read = (date: string) => future.parseLetterOutput(`寄達日：${date}\n標題：你好\n正文`)!.deliverOn;
  assert.deepEqual(["２０２４－０３－１０", "2024-03-123", "2024/3/10", "2024年3月10日"].map(read), ["2024-03-10", "2024-03-30", "2024-03-10", "2024-03-10"]);
  assert.equal(future.parseLetterOutput("寄\u8fbe日：2024-03-10\n\u6807\u9898：你好"), null); assert.equal(future.parseLetterOutput("寄\u8fbe日：2024-03-10\n\u6807\u9898：你好\n正文")!.title, "你好");
});

test("有沒有提到他的信：包裹不是、你寫給我的信件是；照真正的時刻比；群裡叫別人的不算他", () => {
  const user = (text: string) => notices.mentionsHisLetter(text, "user");
  assert.deepEqual(["你寄給我的包裹到了", "昨天已經讀完你寫給我的信件了", "你寫給我的信好長", "公司的信件還沒處理", "你看到我的信了嗎"].map(user), [false, true, true, false, false]);
  said("我看到那封信", { createdAt: "2024-02-28T23:00:00Z" }); assert.equal(notices.hisLetterCameUp(a, "2024-02-29T00:00:00+08:00"), true); assert.equal(notices.hisLetterCameUp(a, "2024-02-29T08:00:00+08:00"), false);
  const b = `${a}b`; saveCharacters([...loadCharacters(), { ...loadCharacters()[0], id: b, name: "阿明" }]); saveChatSessions([...loadChatSessions(), { id: "g", contactId: "g", isGroup: true, participantIds: [a, b], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  const since = "2024-02-29T03:00:00Z", later = "2024-02-29T03:30:00Z"; said("阿明，你的信收到了！", { sessionId: "g", createdAt: later }); assert.deepEqual([notices.hisLetterCameUp(a, since), notices.hisLetterCameUp(b, since)], [false, true]);
  said("你的信收到了", { sessionId: "g", createdAt: later }); assert.equal(notices.hisLetterCameUp(a, since), true);
});

test("叫他別問：信到之前說的、別問老闆的不算；真的叫他別問的算", () => {
  const told = (text: string, createdAt = "2024-02-29T03:00:00Z") => { const { id, sid } = newChar(); pushChatMessage({ sessionId: sid, role: "user", content: text, createdAt } as never); return notices.toldNotToAsk(id, "2024-02-29T02:00:00.000Z"); };
  assert.deepEqual(["記得不要問老闆薪水喔", "不要再問我了", "別問", "別一直問這個啦", "不要問了，好累"].map(text => told(text)), [false, true, true, true, true]); assert.equal(told("不要再問我", "2024-02-29T09:00:00+08:00"), false);
});

test("生日：ISO 和全形都認得；3-5 人不是日期", () => {
  const days = (text: string) => his.specialDaysAhead(a, "小滿", { his: text, hers: "" }).length;
  assert.deepEqual(["生日：1996-03-01", "1996-03-01 生日", "生日：３月１日", "生日：3月1日", "紀念日活動 3-5 人"].map(days), [1, 1, 1, 1, 0]);
});

test("重試那次回覆：照真正的時刻撤掉還沒寄到的", () => {
  future.saveFutureLetters([make({ own: true, writtenAt: "2024-02-28T23:30:00Z" })]); his.withdrawHisLetters(a, "2024-02-29T08:00:00+08:00"); assert.equal(future.loadFutureLetters().length, 1);
  his.withdrawHisLetters(a, "2024-02-29T00:00:00+08:00"); assert.equal(future.loadFutureLetters().length, 0);
});

test("等的時候刪掉角色、刪掉信、收回那句：不送、不留", async () => {
  const drop = () => saveCharacters([{ ...loadCharacters()[0], id: "別人" }]);
  setModel(() => { drop(); return "寄達日：2024-03-10\n標題：平安\n一路順風"; }); assert.equal((await future.writeFutureLetter(a)).ok, false); assert.equal(future.loadFutureLetters().length, 0);
  ({ id: a, sid } = newChar({ name: "阿生" })); setModel(() => "回信"); future.saveFutureLetters([slow()]); const writing = future.writeSlowLetterReply("x"); future.deleteFutureLetter("x"); await writing; assert.equal(calls.length, 0);
  future.saveFutureLetters([slow({ replyPending: false, reply: "第一行", replyCut: true })]); setModel(() => { drop(); return "第二句"; }); await future.finishSlowLetterReply("x"); assert.equal(first().reply, "第一行");
  ({ id: a, sid } = newChar({ name: "阿生" })); const secret = said("秘密約定地點"); said("早安"); setModel(() => "寄達日：2024-03-10\n標題：平安\n一路順風"); const asking = future.writeFutureLetter(a); retractChatMessage(secret.id); await asking;
  assert.equal(calls.length, 1); assert.doesNotMatch(calls[0], /秘密約定地點/);
});

test("世界書自己設了看最近幾則：寫信也照它", async () => {
  const book = (scanDepth?: number) => saveWorldBooks([{ id: "mine", name: "書", entries: [{ uid: 1, key: "藍莓", scanDepth, content: "喜歡藍莓蛋糕" }] } as never]);
  said("看見藍莓"); said("早安", { createdAt: "2024-02-29T02:01:00.000Z" }); setModel(() => "寄達日：2024-03-10\n標題：平安\n一路順風");
  book(1); await future.writeFutureLetter(a); book(2); await future.writeFutureLetter(a); book(); await future.writeFutureLetter(a);
  assert.deepEqual(calls.map(text => text.includes("喜歡藍莓蛋糕")), [false, true, true]);
});

test("回信先生成好的：到他寫信那一刻才在私聊記下，送到時照舊；存壞的送達時刻重新算", async () => {
  at(ARRIVED); setModel(() => "尚未寫的回覆"); future.saveFutureLetters([slow()]); await future.writeSlowLetterReply("x"); assert.ok(first().replyDraft); assert.doesNotMatch(inChat(), /尚未寫的回覆/);
  at("2024-02-28T03:15:00.000Z"); future.deliverDueFutureLetters(); assert.match(inChat(), /尚未寫的回覆/); assert.equal(first().reply, undefined); assert.equal(loadChatMessages(sid).filter(m => m.content.includes("尚未寫的回覆")).length, 1);
  at("2024-02-28T09:00:00.000Z"); future.deliverDueFutureLetters(); assert.equal(first().reply, "尚未寫的回覆");
  at(ARRIVED); future.saveFutureLetters([slow({ replyPending: false, replyDraft: "在途", replyDueAt: "broken" })]); assert.equal(future.postDueReplies(), 0); at("2024-02-28T09:00:00.000Z"); assert.equal(future.postDueReplies(), 1); assert.ok(Date.parse(first().replyAt!));
});

test("日子照她那邊：提示、慢信、跨過半夜都一樣；純日期不變前一天", async () => {
  kvSet(REAL_WORLD_KEY, JSON.stringify({ user: { timeZone: "America/Los_Angeles" }, characters: {} })); at("2024-03-01T00:30:00+08:00");
  setModel(() => "寄達日：2024-03-03\n標題：平安\n一路順風"); const written = await future.writeFutureLetter(a); assert.match(calls[0], /今天（小滿那邊）是 2024-02-29/); assert.equal(written.ok && written.letter.deliverOn, "2024-03-03");
  const sent = future.sendSlowLetter(a, "你好", 1); assert.equal(sent.ok && sent.letter.deliverOn, "2024-03-01");
  kvSet(REAL_WORLD_KEY, JSON.stringify({ user: { timeZone: "Asia/Taipei" }, characters: {} })); at("2024-02-29T23:59:58+08:00"); setModel(() => { at("2024-03-01T00:00:05+08:00"); return "寄達日：2024-03-03\n標題：平安\n一路順風"; });
  const late = await future.writeFutureLetter(a); assert.equal(late.ok && late.letter.deliverOn, "2024-03-03");
  const zone = process.env.TZ; try { process.env.TZ = "America/Los_Angeles"; assert.equal(future.formatWrittenDate("2024-02-29"), "2024-02-29"); } finally { process.env.TZ = zone ?? "Asia/Taipei"; }
});

test("寄達日壞掉的那封不送、不擋別封；沒拆的照真正先後", () => {
  future.saveFutureLetters([make({ deliverOn: "bad" }), make({ id: "好" })]); assert.equal(future.deliverDueFutureLetters(), 1); assert.deepEqual(future.loadFutureLetters().map(l => l.delivered), [false, true]); assert.equal(future.letterArrivalDay(first()), "bad");
  const unread = (id: string, deliveredAt: string) => make({ id, delivered: true, opened: false, deliveredAt }); future.saveFutureLetters([unread("後", "2024-02-28T08:01:00+08:00"), unread("先", "2024-02-27T23:30:00Z"), unread("最後", "2024-02-28T10:00:00+08:00")]);
  assert.deepEqual(future.listUnopenedEnvelopes().map(item => item.letter.id), ["先", "後", "最後"]);
});

// ── 畫面 ──
async function load(file: string, name: string, extra: Record<string, unknown> = {}) {
  const modules: Record<string, unknown> = {}, win = Object.assign(new EventTarget(), { setTimeout, clearTimeout, matchMedia: () => ({ matches: false }) });
  for (const [, path] of readFileSync(file, "utf8").matchAll(/from "@\/(lib\/[^"]+)"/g)) modules[`@/${path}`] = { ...await import(`../../${path}`) };
  Object.assign(modules, { "@/lib/mascot-events": {}, "./letter-labels": await import("../../components/letters/letter-labels"), "@/lib/use-generation-running": { useGenerationRunning: () => false, useGenerationFailure() {} }, "@/lib/use-page-draft": { useDraftOnHide() {}, takePageDraft: () => "" }, "./letter-scene": { preloadLetterScene() {}, preloadNewLetter: async () => {}, motionOff: () => true },
    "@/components/ui/use-character-view": { useCharacterView: () => JSON.stringify(view.hiddenIdsIn("letters")) } }, extra);
  const base = mountFile(file, name, { ...modules }, { window: win, document: { querySelector: () => null } }), listeners = (event: Event) => win.dispatchEvent(new Event(event.type)); window.addEventListener(future.FUTURE_LETTERS_UPDATED_EVENT, listeners);
  return { draw: base.render, end: () => window.removeEventListener(future.FUTURE_LETTERS_UPDATED_EVENT, listeners) };
}

test("信箱：打開的照最新的、別處刪掉就收起來；確認刪除時回信到了會說；隱藏的馬上不列", async () => {
  const app = await load("components/letters/letters-app.tsx", "LettersApp"), draw = () => { app.draw({ onClose() {} }); return app.draw({ onClose() {} }); }, press = (text: string) => draw().find(n => n.props.children === text)!.props.onClick();
  future.saveFutureLetters([slow({ replyPending: false, reply: "半篇", replyCut: true, replyOpened: false, replyAt: DAY })]); press("拆開回信"); setModel(() => "第二句"); await future.finishSlowLetterReply("x");
  const reader = () => draw().find(n => "closeLabel" in n.props); assert.match(reader()!.props.letter.reply, /第二句/); future.deleteFutureLetter("x"); assert.equal(reader(), undefined);
  future.saveFutureLetters([slow()]); draw().find(n => n.props.className === "letters-foot")!.props.children[2].props.onClick(); draw().find(n => n.props.className === "letters-trash")!.props.onClick();
  const ask = () => draw().find(n => n.props.variant === "danger")!.props; assert.doesNotMatch(ask().message, /回信/); future.saveFutureLetters([slow({ replyPending: false, reply: "想你", replyOpened: false })]); assert.match(ask().message, /回信會一起刪掉/); ask().onCancel(); assert.equal(future.loadFutureLetters().length, 1);
  view.setHiddenIn("letters", a, true); assert.ok(!draw().some(n => n.props.className === "letters-row")); view.setHiddenIn("letters", a, false); app.end();
});

test("信箱：在途的回信算進去；拆過的照畫面上的日期排", async () => {
  const counts = await load("components/letters/letters-app.tsx", "LetterCounts"), text = (letters: FutureLetter[]) => counts.draw({ letters }).map(n => [n.props.children].flat().join("")).join("|");
  assert.match(text([slow({ replyPending: false, replyDraft: "你好", replyDueAt: DAY })]), /1 封在途中/); assert.doesNotMatch(text([slow()]), /在途中/); assert.match(text([make({ deliverOn: "2024-03-10" })]), /1 封在途中/); counts.end();
  future.saveFutureLetters([slow({ replyPending: false, reply: "你好", replyOpened: true, replyDay: "2024-02-29", replyAt: DAY }), make({ id: "y", delivered: true, opened: true, deliveredAt: ARRIVED, writtenAt: ARRIVED })]);
  const app = await load("components/letters/letters-app.tsx", "LettersApp"), draw = () => { app.draw({ onClose() {} }); return app.draw({ onClose() {} }); }; draw().find(n => n.props.className === "letters-foot")!.props.children[1].props.onClick();
  assert.deepEqual(draw().filter(n => n.type === "time").map(n => String(n.props.dateTime).slice(0, 10)), ["2024-02-29", "2024-02-28"]); app.end();
});

test("桌面的信：時光信隱藏的人不跳，打開顯示又跳；寫信時切去寫自己的，不被拉走", async () => {
  future.saveFutureLetters([make({ delivered: true, opened: false, deliveredAt: ARRIVED })]); view.setHiddenIn("letters", a, true);
  const desk = await load("components/letters/letter-envelope.tsx", "DesktopLetterEnvelope"), shown = async () => { desk.draw(); desk.draw(); await tick(); return desk.draw().length > 0; };
  assert.equal(await shown(), false); view.setHiddenIn("letters", a, false); assert.equal(await shown(), true); desk.end();
  const sealed: unknown[] = [], paper = await load("components/letters/letter-write.tsx", "LetterWrite"), draw = () => paper.draw({ characterId: a, name: "阿生", initialMode: "his", onSealed: (v: unknown) => sealed.push(v) });
  setModel(() => "寄達日：2024-03-10\n標題：平安\n一路順風"); draw(); const go = () => draw().find(n => n.props.className === "letter-pill")!.props.onClick(), tab = (i: number) => draw().filter(n => n.props.role === "tab")[i].props.onClick();
  go(); await tick(); await tick(); await tick(); assert.equal(sealed.length, 1); go(); tab(0); draw(); await tick(); await tick(); await tick(); assert.equal(sealed.length, 1); assert.equal(future.loadFutureLetters().length, 3); paper.end();
});

test("TX01、TX02 群裡線下叫別人、名字只有一個字：都不算提到他的信；叫他的、沒叫誰的照算", () => {
  const b = `${a}b`; saveCharacters([...loadCharacters(), { ...loadCharacters()[0], id: b, name: "阿明" }]); saveChatSessions([...loadChatSessions(), { id: "g2", contactId: "g2", isGroup: true, participantIds: [a, b], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  const since = "2024-02-01T00:00:00Z", heard = () => [notices.hisLetterCameUp(a, since), notices.hisLetterCameUp(b, since)];
  const meet = (userContent: string) => { clearChatOfflineTurns("g2"); appendChatOfflineTurn({ sessionId: "g2", userContent, assistantContent: "他笑了笑。", summary: "", summaryTag: "" }); return heard(); };
  assert.deepEqual(meet("阿明，你的信收到了！"), [false, true]); assert.deepEqual(meet("你的信收到了"), [true, true]); clearChatOfflineTurns("g2");
  saveCharacters(loadCharacters().map(c => c.id === b ? { ...c, name: "晴" } : c));
  const say = (text: string) => { const m = said(text, { sessionId: "g2", createdAt: "2024-02-29T03:30:00Z" }), got = heard(); retractChatMessage(m.id); return got; };
  assert.deepEqual(say("晴，你的信收到了！"), [false, true]); assert.deepEqual(say("今天晴天，你的信收到了"), [true, true]);
});

test("TX03 叫他別問別的事（薪水）：信還是可以問；別再問、別問收到沒的照算", () => {
  const told = (text: string) => { const { id, sid } = newChar(); pushChatMessage({ sessionId: sid, role: "user", content: text, createdAt: "2024-02-29T03:00:00Z" } as never); return notices.toldNotToAsk(id, "2024-02-29T02:00:00.000Z"); };
  assert.deepEqual(["別問我薪水了", "別問我了", "不要一直問我收到沒", "別問我信的事", "別再問我東問西"].map(told), [false, true, true, true, true]);
});
