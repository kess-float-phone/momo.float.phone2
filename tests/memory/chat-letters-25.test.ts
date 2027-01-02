// 25 項的聊天和信：停題、重複詞、補寫的信、核心記憶的日期、群聊、排程說明、邀約泡泡（假模型、假資料）
import { newChar, put } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { reopensTopic, repeatedWords, updateRestedTopics } from "../../lib/rested-topics";
import { formatCoreMemories } from "../../lib/memory-injector";
import { loadAppMemories } from "../../lib/app-character-context";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { createOrGetSession, loadChatMessages, pushChatMessage } from "../../lib/chat-storage";
import { CHAT_SENSE_RULE } from "../../lib/chat-alive";
import { GROUP_SHARED_PAST_RULE } from "../../lib/group-private-gap";
import { GROUP_WHO_SPEAKS_RULE } from "../../lib/preset-factory-compat";
import { FLOAT_INVITES_KEY, inviteBubbleText } from "../../lib/float-invites";
import { pushLetterNotice } from "../../lib/letter-notices";
import { kvSet } from "../../lib/kv-db";
import type { MemoryEntry } from "../../lib/memory-types";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("285 核心記憶的明天");

const T0 = Date.now() - 3_600_000;
const line = (i: number, role: string, content: string) => ({ role, content, createdAt: new Date(T0 + i * 1000).toISOString() }) as never;

test("325 抱怨、引用、反問都不算又想聊；她自己開口要聊才解除", () => {
  const words = (list: Array<[string, string]>) => updateRestedTopics([newChar().id], list.map(([role, text], i) => line(i, role, text))).map(item => item.word);
  const base: Array<[string, string]> = [["assistant", "到時候揭蓋頭我來"], ["user", "不要一直說揭蓋頭"], ["assistant", "好"]];
  for (const text of ["你怎麼又在講揭蓋頭？我不想聽。", "我不是說過不要提揭蓋頭嗎", "揭蓋頭？", "你剛剛說「揭蓋頭」幹嘛", "為什麼一直提揭蓋頭"]) {
    assert.deepEqual(words([...base, ["user", text], ["user", "說別的吧"]]), ["揭蓋頭"], text);
  }
  assert.deepEqual(words([...base, ["user", "現在可以談揭蓋頭了"]]), []);
  assert.ok(reopensTopic("揭蓋頭是什麼時候", "揭蓋頭")); assert.ok(reopensTopic("我們來準備揭蓋頭的東西", "揭蓋頭"));
  assert.equal(reopensTopic("今天好累", "揭蓋頭"), false);
});

test("326 重複偵測只留一件事的名字，不留半句", () => {
  const turns = [["車票幫我收進抽屜，收好就能下班"], ["那兩張我收進抽屜了，收好就能下班"], ["票放在抽屜，收好就能下班"], ["抽屜鎖好了，車票放在抽屜裡"], ["車票都在抽屜"]];
  for (const word of repeatedWords(turns, 3)) assert.ok(["抽屜", "車票"].includes(word), `半句：${word}`);
  assert.deepEqual(repeatedWords([["等著揭蓋頭"], ["揭蓋頭那天"], ["想到揭蓋頭"]], 3), ["揭蓋頭"]);
});

test("285 核心記憶的明天：有可信日期附真正的日期，說不準的寫明時間不明；沒說到日子的一字不動", () => {
  const now = Date.parse("2026-12-29T12:00:00+08:00");
  const entry = (over: Partial<MemoryEntry>) => ({ id: "c1", characterId: "x", sourceApp: "chat", type: "core", content: "明天遊戲開卡池", importance: 1, createdAt: "2026-12-28T12:00:00+08:00", updatedAt: "2026-12-28T12:00:00+08:00", ...over }) as MemoryEntry;
  assert.match(formatCoreMemories([entry({ metadata: { origin: "user_manual" } })], now), /12\/29 週二，就是今天/);
  assert.match(formatCoreMemories([entry({})], now), /時間不明，禁止當成從今天算/);
  assert.equal(formatCoreMemories([entry({ content: "她怕打雷" })], now), "- 她怕打雷");
});

test("324 補寫以前的信：之後才記下、才發生、才改過的都不帶；倒數從寫信那天算；平常照舊", async () => {
  const { id } = newChar();
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const pinned = { pinnedUntil: day(-5) };
  await put(id, "early", "約好三天後的遊戲時間", { createdAt: day(3), metadata: { ...pinned } });
  await put(id, "late", "決定換工作，代號海棠", { createdAt: day(1), metadata: { ...pinned } });
  await put(id, "edited", "約定改到海邊", { createdAt: day(4), metadata: { contentEditedAt: day(1) } });
  const then = await loadAppMemories(id, "工作 約定 遊戲", Date.parse(day(2)));
  const text = `${then.core}\n${then.recalled}`;
  assert.match(text, /遊戲時間/); assert.doesNotMatch(text, /海棠|海邊/);
  const today = await loadAppMemories(id, "工作 約定 遊戲");
  assert.match(`${today.core}\n${today.recalled}`, /海棠/);
});

test("331 排程那段寫明不是她說的；一般回覆沒有這句。330 兩個標記寫明可用。353、351、329 規則在", async () => {
  const { id } = newChar(); const session = createOrGetSession(id);
  pushChatMessage({ sessionId: session.id, role: "user", content: "晚點聊" } as never);
  const prompt = async (appTags: string[]) => JSON.stringify((await buildChatPromptMessages(session, loadChatMessages(session.id), { appTags, timedWakeIntent: "問她吃了沒", timedWakeElapsedMinutes: 30, noLiveLocation: true } as never)).llmMessages);
  assert.match(await prompt(["chat", "text", "timed_wake"]), /系統排程，不是[^\n]*說的話/);
  const usual = JSON.stringify((await buildChatPromptMessages(session, loadChatMessages(session.id), { appTags: ["chat", "text"], noLiveLocation: true })).llmMessages);
  assert.doesNotMatch(usual, /系統排程/);
  assert.match(usual, /給使用者備註:新備註[\s\S]*正式可用的標記/);
  assert.ok(usual.includes(CHAT_SENSE_RULE)); assert.match(CHAT_SENSE_RULE, /禁止在話裡或內心寫成看見對方的動作/); assert.match(CHAT_SENSE_RULE, /禁止硬拗/);
  assert.match(GROUP_SHARED_PAST_RULE, /禁止替兩個成員編沒寫過的舊事/); assert.match(GROUP_WHO_SPEAKS_RULE, /不必每人只講一次/);
});

test("322 信的小字出現時會通知正開著的聊天室；他寫好信那行是藏著的，不通知", () => {
  const { id } = newChar(); let told = 0;
  const count = () => { told += 1; };
  window.addEventListener("chat-messages-updated", count);
  const notice = (event: "wrote" | "reply") => pushLetterNotice({ characterId: id, letterId: "L", event, name: "阿澈", at: new Date() });
  notice("wrote"); assert.equal(told, 0); notice("reply"); assert.equal(told, 1);
  window.removeEventListener("chat-messages-updated", count);
});

test("主動約你：泡泡只留他說的話；卡片找不到就整句留著；她自己打的字不動", () => {
  kvSet(FLOAT_INVITES_KEY, JSON.stringify([{ id: "i1", characterId: "x", place: "河堤", date: "2026-12-30", time: "19:00", message: "", createdAt: "", status: "pending" }]));
  const text = "要不要去走走？\n📍 河堤・2026-12-30 19:00";
  assert.equal(inviteBubbleText(text, "i1"), "要不要去走走？");
  assert.equal(inviteBubbleText("一起看嗎\n💻 視訊看電影・2026-12-30 9:00", "i1"), "一起看嗎");
  assert.equal(inviteBubbleText(text, "gone"), text); assert.equal(inviteBubbleText(text, undefined), text);
  assert.equal(inviteBubbleText("📍 河堤", "i1"), "📍 河堤");
});
