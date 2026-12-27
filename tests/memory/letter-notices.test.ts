// 信的動靜在私聊裡的淡框：四種字、誰知道什麼、只出現一次；隔天起沒提過他可以問一次（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { askAboutLetter, deleteFutureLetter, deliverDueFutureLetters, letterArrivesAt, loadFutureLetters, markEnvelopeOpened, sendSlowLetter, userLetterZone, writeFutureLetter, type FutureLetter } from "../../lib/future-letters";
import { mentionsHisLetter } from "../../lib/letter-notices";
import { nextDay, zonedDay, zonedInstant } from "../../lib/letter-post";
import { clearChatSessionToolHistory, createOrGetSession, getChatMessagePreview, getLastVisibleSessionMessage, getSystemInstructionDisplayContent, loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions, setActiveChatSessionId } from "../../lib/chat-storage";
import { appendChatOfflineTurn } from "../../lib/chat-offline-storage";
import { loadNativeTimeline } from "../../lib/short-term-assembler";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { recentPrivateChatLines } from "../../lib/app-character-context";
import { isGenerationRunning } from "../../lib/generation-runs";
import { kvGet, kvSet } from "../../lib/kv-db";

const HOUR = 3_600_000, DAY = 24 * HOUR, KEY = "float_future_letters_v1";
const settle = async (id: string) => { for (let i = 0; i < 300 && isGenerationRunning(`letter-reply:${id}`); i += 1) await new Promise(resolve => setTimeout(resolve, 5)); };
const room = (id: string) => loadChatMessages(createOrGetSession(id).id);
const lines = (id: string) => room(id).filter(m => m.mediaData?.letterEvent !== "wrote").map(m => getSystemInstructionDisplayContent(m.content));
const prompt = async (id: string) => JSON.stringify((await buildChatPromptMessages(createOrGetSession(id) as never, room(id) as never, { appTags: ["chat", "text"], noLiveLocation: true } as never)).llmMessages);
const patch = (id: string, over: Partial<FutureLetter>) => kvSet(KEY, JSON.stringify(loadFutureLetters().map(l => l.id === id ? { ...l, ...over } : l)));
const BODY = "我把鑰匙放在向日葵底下。", REPLY = "鑰匙我收進抽屜了。";

test("她寄出：她看得到，他、記憶整理和其他 App 都不知道有這封信；送到後才知道", async () => {
  const { id } = newChar();
  pushChatMessage({ sessionId: createOrGetSession(id).id, role: "user", content: "晚點聊" } as never);
  const sent = sendSlowLetter(id, BODY, 3);
  assert.ok(sent.ok);
  assert.deepEqual(lines(id), ["晚點聊", "你寄出一封信給阿澈"]);
  assert.equal(getChatMessagePreview(getLastVisibleSessionMessage(createOrGetSession(id).id)!), "你寄出一封信給阿澈");
  for (const text of [await prompt(id), loadNativeTimeline(id).map(e => e.content).join("\n"), recentPrivateChatLines(id, { char: "阿澈", user: "她" }, 20)]) {
    assert.doesNotMatch(text, /寄出一封|鑰匙放在/);
  }
  assert.equal(clearChatSessionToolHistory(createOrGetSession(id).id).deletedMessages, 0, "清工具紀錄不會把信的小字清掉");
});

test("送到、回信、記憶：四種字各一次；他記得自己寫了什麼，但不知道她收到沒", async () => {
  const { id } = newChar();
  const sid = createOrGetSession(id).id;
  setActiveChatSessionId(null);
  setModel(() => REPLY);
  const sent = sendSlowLetter(id, BODY, 1, new Date(Date.now() - 5 * DAY));
  const letterId = sent.ok ? sent.letter.id : "";
  for (let i = 0; i < 3; i += 1) { deliverDueFutureLetters(); await settle(letterId); }
  assert.deepEqual(lines(id), ["你寄出一封信給阿澈", "阿澈收到你的信了", "阿澈回信了"]);
  assert.equal(calls.length, 1, "只有寫回信那一次");
  assert.equal(loadChatSessions().find(s => s.id === sid)!.unreadCount, 1, "只有他的回信算一則未讀");
  const seen = await prompt(id);
  assert.match(seen, /鑰匙放在向日葵/); assert.match(seen, /鑰匙我收進抽屜/);
  assert.match(seen, /收到沒、拆了沒、讀了沒，你都不知道，也禁止從日期推論/);
  assert.doesNotMatch(seen, /阿澈回信了/, "送到她手上這件事他讀不到");
  const timeline = loadNativeTimeline(id).map(e => e.content);
  assert.equal(timeline.filter(t => t.includes("鑰匙放在")).length, 1);
  assert.equal(timeline.filter(t => t.includes("鑰匙我收進")).length, 1);
  assert.match(timeline.join("\n"), /禁止寫[^\n]*已經收到或讀過/);
  assert.doesNotMatch(timeline.join("\n"), /阿澈回信了|寄出一封/);
  // 另一個分頁、還原備份：信的狀態退回送到之前再送一次，也不會多一行
  patch(letterId, { delivered: false, deliveredAt: undefined, reply: undefined, replyAt: undefined, replyPending: undefined, replyTries: undefined });
  window.localStorage.removeItem("float_letter_claims_v1");
  deliverDueFutureLetters(); await settle(letterId);
  assert.equal(lines(id).length, 3);
  // 看過回信之後再寫：寫「你回信了」；沒拆開就還是寄出一封
  assert.ok(sendSlowLetter(id, "再寫一封", 1).ok);
  assert.equal(lines(id).at(-1), "你寄出一封信給阿澈");
  markEnvelopeOpened(letterId, "reply");
  patch(loadFutureLetters().at(-1)!.id, { writtenAt: new Date(Date.now() - 9 * DAY).toISOString() });
  assert.ok(sendSlowLetter(id, "看完了", 1).ok);
  assert.equal(lines(id).at(-1), "你回信了");
  deleteFutureLetter(letterId);
  assert.equal(room(id).filter(m => m.mediaData?.letterId === letterId).length, 4, "信刪掉，小字還在");
});

test("他寫來的信：還沒到時畫面沒有字，送到寫「寄來一封信」", async () => {
  const { id } = newChar();
  setModel(() => "寄達日：2027-06-01\n標題：夏天\n等你一起去看海。");
  const his = await writeFutureLetter(id);
  assert.ok(his.ok);
  assert.deepEqual(lines(id), []);
  assert.equal(getLastVisibleSessionMessage(createOrGetSession(id).id), null, "清單不露出他寫好了");
  assert.match(await prompt(id), /你在 [^\n]* 寫了一封信寄給[^\n]*標題「夏天」[^]*等你一起去看海/);
  deliverDueFutureLetters(letterArrivesAt(his.letter).getTime() + 1000);
  assert.deepEqual(lines(id), ["阿澈寄來一封信"]);
});

/** 一封已經送到她手上的回信 */
function arrived(daysAgo: number, hourNow = 20) {
  const { id } = newChar();
  const zone = userLetterZone();
  const today = zonedDay(new Date(), zone);
  const at = zonedInstant(nextDay(today, -daysAgo), 11 * 60, zone).toISOString();
  const letter: FutureLetter = { id: `L${id}`, characterId: id, writtenAt: at, deliverOn: today, title: "慢信", body: BODY, delivered: true, deliveredAt: at, from: "user", reply: REPLY, replyAt: at, replyOpened: false, unspoken: true };
  kvSet(KEY, JSON.stringify([letter]));
  const now = zonedInstant(today, hourNow * 60, zone).getTime();
  const say = (role: string, content: string) => pushChatMessage({ sessionId: createOrGetSession(id).id, role, content, createdAt: new Date(Date.parse(at) + HOUR).toISOString() } as never);
  return { id, now, say, ask: () => askAboutLetter(id, "小滿", now) };
}

test("可以問的時機：當天不問，隔天和三天後可以；問過、提過、她又寄信就不再問；每封最多一次", () => {
  assert.equal(arrived(0).ask(), "");
  for (const days of [1, 3]) assert.match(arrived(days).ask(), /小滿一直沒提起[^\n]*順口問一次[^\n]*禁止追問/);
  const asked = arrived(2); asked.say("assistant", "我寄的信妳收到了嗎"); assert.equal(asked.ask(), "");
  assert.equal(loadFutureLetters()[0].unspoken, undefined, "記住了，聊天刪掉也不再問");
  const told = arrived(2); told.say("user", "你的信我看了"); assert.equal(told.ask(), "");
  const other = arrived(2); other.say("user", "我寄信給你了"); other.say("assistant", "妳的信我等著"); other.say("user", "我相信你，信用卡帳單來了"); assert.notEqual(other.ask(), "", "說的是她自己的信，不算提到他的");
  const back = arrived(2); assert.ok(sendSlowLetter(back.id, "回你", 1).ok); assert.equal(back.ask(), "");
  const offline = arrived(2); appendChatOfflineTurn({ sessionId: createOrGetSession(offline.id).id, userContent: "你寫的信我帶來了", assistantContent: "嗯。", summary: "", summaryTag: "summary" }); assert.equal(offline.ask(), "");
  const group = arrived(2); saveChatSessions([...loadChatSessions(), { id: "gx", contactId: "group:gx", isGroup: true, groupName: "群", participantIds: [group.id], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  pushChatMessage({ sessionId: "gx", role: "user", content: "他寄來的信好好笑" } as never); assert.equal(group.ask(), "");
  const stop = arrived(2); stop.say("user", "我不想再聽了，別再問。車票呢？"); assert.equal(stop.ask(), "", "她叫他別再問");
  const quiet = arrived(2); quiet.say("assistant", "今天好冷"); assert.notEqual(quiet.ask(), "", "這次沒提到就留到下次");
  assert.equal(askAboutLetter(quiet.id, "小滿", quiet.now) !== "", true);
});

test("兩封都沒提：一次只問一封，問了兩封都算問過；舊的信不會突然被問", () => {
  const { id, ask, say } = arrived(3);
  const [first] = loadFutureLetters();
  kvSet(KEY, JSON.stringify([first, { ...first, id: "L2", replyAt: new Date(Date.parse(first.replyAt!) - DAY).toISOString() }]));
  assert.equal(ask().match(/你之前寄給/g)?.length, 1);
  say("assistant", "那封信妳看了沒"); assert.equal(ask(), "");
  assert.ok(loadFutureLetters().every(l => !l.unspoken));
  const old = arrived(3); kvSet(KEY, JSON.stringify(loadFutureLetters().map(({ unspoken: _u, ...l }) => l))); assert.equal(old.ask(), "");
  assert.ok(id && kvGet(KEY));
});

test("認得出在說信、不把別的「信」算進去", () => {
  for (const text of ["你寫信給我了", "信我收到了", "你的信我看完了", "那封信好長", "回信好快", "你寄來的我看完了", "信紙好香"]) assert.ok(mentionsHisLetter(text, "user"), text);
  for (const text of ["我相信你", "信用卡", "你要有信心", "傳個簡訊", "微信", "我寄信給你了", "我的信到了嗎", "這信任感"]) assert.ok(!mentionsHisLetter(text, "user"), text);
  for (const text of ["我寫的信妳看了嗎", "信收到了嗎", "回信應該到了吧", "信有收到嗎？", "欸，信有沒有到", "我前幾天寄給妳的那封，妳拿到了嗎？", "妳信箱看了嗎，我那封信"]) assert.ok(mentionsHisLetter(text, "character"), text);
  for (const text of ["你的信我看了好幾遍", "妳寄來的信我收著", "別迷信", "信不信由妳", "我信妳", "不信妳問"]) assert.ok(!mentionsHisLetter(text, "character"), text);
});
