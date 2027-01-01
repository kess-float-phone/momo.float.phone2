// 查錯報告剩下的幾項：叫他別再提醒、回覆對錯人、名字有符號、想的內容變成台詞、信問過還問、圍觀群發言…（假 API）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { askedToStop, reopensTopic, updateRestedTopics } from "../../lib/rested-topics";
import { extractScopedReplies, resolveScopedComment } from "../../lib/moments-reply-target";
import { getChatMessagePreview, type ChatMessage, type ChatSession } from "../../lib/chat-storage";
import { loadUserIdentities, saveUserIdentities } from "../../lib/settings-storage";
import { extractLLMContent } from "../../lib/api-helpers";
import { mentionsHisLetter } from "../../lib/letter-notices";
import { planXiaohongshuCommentIds } from "../../lib/xiaohongshu-comment-ids";
import { parseXiaohongshuNpcCommentReply, parseXiaohongshuNpcMoreComments } from "../../lib/xiaohongshu-engine";
import { createDefaultXiaohongshuState, saveXiaohongshuState } from "../../lib/xiaohongshu-storage";
import { groupSpeakBlock } from "../../lib/group-admin";
import { parseChatText } from "../../lib/chat-text-import";
import { pendingMemoryRequests } from "../../lib/memory-request-cards";

test("叫他別再提醒、別再叫她做某件事：記下的是那件事；否認說過的不算", () => {
  assert.equal(askedToStop("別再叫我喝水了", []), "喝水");
  assert.equal(askedToStop("你不要再提醒我喝水了", []), "喝水");
  assert.equal(askedToStop("不要一直催我睡覺", []), "睡覺");
  assert.equal(askedToStop("不要叫我起床", ["早點睡，明天叫妳起床"]), "起床");
  for (const text of ["我沒說不要再提搬家", "我沒有叫你不要再提搬家", "我不是說不要再提搬家"]) assert.equal(askedToStop(text, ["搬家"]), null, text);
  assert.equal(askedToStop("不要再叫我了", ["今天好冷"]), null);
  assert.equal(askedToStop("不要一直說猜燈謎", []), "猜燈謎");
});

test("同一句話裡不想聊這個、想聊那個：想聊的那件放行", () => {
  assert.equal(reopensTopic("我不想聊工作，想聊搬家", "搬家"), true);
  assert.equal(reopensTopic("我不想聊工作，想聊搬家", "工作"), false);
  assert.equal(reopensTopic("又在說搬家，煩死了", "搬家"), false);
  const line = (content: string, at: number) => ({ role: "user", content, createdAt: new Date(at).toISOString() }) as ChatMessage;
  const first = line("不要再提搬家了", 1e12);
  assert.deepEqual(updateRestedTopics(["rt1"], [first]).map(t => t.word), ["搬家"]);
  assert.deepEqual(updateRestedTopics(["rt1"], [first, line("我不想聊工作，想聊搬家", 1e12 + 1000)]).map(t => t.word), []);
});

test("朋友圈回覆：一模一樣的那則優先，換一種引號也對得到", () => {
  const c = (id: string, content: string, n: number) => ({ id, content, createdAt: `2026-01-0${n}` });
  const list = [c("ok", "好", 1), c("no", "不好", 2), c("q", "他說『改天』再約", 3)];
  assert.equal(resolveScopedComment("「好」", list, ["no"])?.id, "ok");
  assert.equal(resolveScopedComment("「不」", list)?.id, "no");
  assert.equal(resolveScopedComment("「他說「改天」再約」", list)?.id, "q");
  assert.equal(extractScopedReplies("[回覆 '不好']怎麼了[/回覆]", list).replies[0]?.comment.id, "no");
  assert.equal(extractScopedReplies("[回覆 ‘不好’]怎麼了[/回覆]", list).replies[0]?.comment.id, "no");
});

test("名字裡有括號、句點：清單預覽照常，只換掉她的名字", () => {
  const before = loadUserIdentities();
  const preview = (name: string) => {
    saveUserIdentities([{ ...(before[0] ?? {}), id: "me", name } as never]);
    return getChatMessagePreview({ id: "x", sessionId: "s", role: "system", mediaType: "accept_transfer", content: `阿澈已接收${name}的轉帳` } as ChatMessage);
  };
  try {
    assert.equal(preview("小雨("), "阿澈已接收你的轉帳");
    assert.equal(preview("."), "阿澈已接收你的轉帳");
    assert.equal(preview("小雨"), "阿澈已接收你的轉帳");
  } finally { saveUserIdentities(before); }
  assert.doesNotMatch(fs.readFileSync("components/chat/chat-room.tsx", "utf8"), /new RegExp\(userN/);
});

test("模型只想了一半就到長度：想的內容不當成他說的話；分段的正文照順序接起來", () => {
  const data = (message: object, finish_reason = "stop") => ({ choices: [{ message, finish_reason }] });
  assert.equal(extractLLMContent(data({ content: "", reasoning_content: "她應該是累了，我要先" }, "length")), null);
  assert.equal(extractLLMContent(data({ content: "", reasoning_content: "早點睡。" })), "早點睡。");
  assert.equal(extractLLMContent(data({ content: [{ type: "thinking", text: "想一下" }, { type: "text", text: "早點" }, { type: "text", text: "睡。" }] })), "早點睡。");
  assert.equal(extractLLMContent({ content: [{ type: "thinking", thinking: "想一下" }, { type: "text", text: "早點睡。" }] }), "早點睡。");
  assert.equal(extractLLMContent(data({ content: "早點睡。" }, "length")), "早點睡。");
});

test("他問過寄出去的東西就算問過；銀行、學校寄的信不算在說他的信", () => {
  for (const text of ["前幾天寄出去的東西，你有沒有看？", "我寄給妳的，拿到了沒", "妳收到了嗎"]) assert.ok(mentionsHisLetter(text, "character"), text);
  for (const text of ["今天好冷", "我去寄個包裹"]) assert.ok(!mentionsHisLetter(text, "character"), text);
  for (const text of ["我今天收到銀行寄的信", "學校寄了一封信來", "錄取通知信到了", "收到一封電子信件", "信件包裹都在樓下"]) assert.ok(!mentionsHisLetter(text, "user"), text);
  for (const text of ["你寄的信我收到了", "信我收到了"]) assert.ok(mentionsHisLetter(text, "user"), text);
});

test("小紅書：路人不能用她在站內的暱稱；回覆指到不存在的留言就回到這次的留言", () => {
  const base = createDefaultXiaohongshuState();
  saveXiaohongshuState({ ...base, profile: { ...base.profile, nickname: "烤布丁" } });
  const raw = "#評論回覆\n[評論1作者]烤布丁\n[評論1內容]我討厭下雨天\n[評論2作者]小河\n[評論2內容]我也喜歡";
  assert.deepEqual(parseXiaohongshuNpcCommentReply(raw, "n", "u1").comments.map(c => c.authorName), ["小河"]);
  assert.deepEqual(parseXiaohongshuNpcMoreComments(raw).comments.map(c => c.authorName), ["小河"]);
  assert.deepEqual(parseXiaohongshuNpcMoreComments(raw.replace(/烤布丁/g, "以前的名字"), ["以前的名字"]).comments.map(c => c.authorName), ["小河"]);
  const plan = planXiaohongshuCommentIds("n", ["u1", "u2"], [{ replyToCommentId: "missing" }, { replyToCommentId: "u2" }], "u1");
  assert.deepEqual(plan.map(p => p.replyToCommentId), ["u1", "u2"]);
  assert.equal(planXiaohongshuCommentIds("n", ["u1"], [{ replyToCommentId: "missing" }])[0].replyToCommentId, undefined);
});

test("圍觀群、被禁言：從哪裡進去都不能發言，並說明原因", () => {
  const group = (over: object) => ({ id: "g", isGroup: true, participantIds: ["a"], ...over }) as unknown as ChatSession;
  assert.match(groupSpeakBlock(group({ isSpectator: true })), /圍觀群不能發言/);
  assert.match(groupSpeakBlock(group({ groupMutes: { self: new Date(Date.now() + 600_000).toISOString() } })), /你已被禁言，剩餘10分鐘/);
  assert.equal(groupSpeakBlock(group({})), "");
  const story = fs.readFileSync("components/story/story-app-base.tsx", "utf8");
  assert.ok(story.indexOf("groupSpeakBlock(chatSession)") > 0 && story.indexOf("groupSpeakBlock(chatSession)") < story.indexOf('content: text, origin: "story_floating_phone"'), "先擋再存");
});

test("匯入：數字暱稱自己算一位；行裡的時間還是接在上一則", async () => {
  const { lines, speakers } = await parseChatText("阿青：帶傘嗎\n1234：我不帶傘\n阿青：好\n12:30 出發\n小雨：嗯");
  assert.deepEqual(speakers.map(s => [s.name, s.count]), [["阿青", 2], ["1234", 1], ["小雨", 1]]);
  assert.equal(lines[2].content, "好\n12:30 出發");
});

test("同一批兩位都想記：兩張確認卡都出現，各寫各的", () => {
  const ask = (characterId: string, content: string) => ({ pendingApproval: true, pendingRequest: { characterId, content } });
  assert.deepEqual(pendingMemoryRequests([ask("a", "甲"), { pendingApproval: false }, ask("b", "乙")] as never).map(r => [r.characterId, r.content]), [["a", "甲"], ["b", "乙"]]);
  assert.match(fs.readFileSync("components/chat/chat-room.tsx", "utf8"), /for \(const request of pendingMemoryRequests\(results\)\)/);
  assert.ok(newChar().id);
});

test("查詢聊天記錄：收回的只看得到收回了，搜原文也找不到", async () => {
  const { searchTextOf } = await import("../../lib/chat-search-text");
  const msg = { id: "r", sessionId: "s", role: "user", content: "其實我很想你", isRetracted: true } as ChatMessage;
  assert.equal(searchTextOf(msg), "你撤回了一條訊息");
  assert.equal(searchTextOf({ ...msg, isRetracted: false }), "其實我很想你");
});
