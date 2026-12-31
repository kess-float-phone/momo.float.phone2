// 沒回成的地方看得到原因、按得到「重新生成」：朋友圈、好友申請、桌面拒接、私聊那行、劇情小手機。按了只送一次，不多一則
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as chat from "../../lib/chat-storage";
import * as moments from "../../lib/moments-engine";
import * as wall from "../../lib/moments-storage";
import * as friends from "../../lib/friend-request-engine";
import { getFailedReactions, loadFriendRequests } from "../../lib/friend-request-storage";
import { replyToDeclinedCall } from "../../lib/declined-call-reply";
import { failureToRetry, isReplyFailureLine, openReplyFailures, pushReplyFailure } from "../../lib/reply-failure";
import { generateChatCompletion } from "../../lib/chat-engine";
import { isGroupContinuation } from "../../lib/group-continue";
import { mountFile } from "./helpers/mount-file";
import { againOf, fakePage, realLibs, RETRY_PARTS, settle } from "./helpers/real-libs";

const DOWN = { status: 429 };
const texts = (sid: string) => chat.loadChatMessages(sid).map(m => [m.role, m.content] as const);
const due = () => wall.savePendingReactions(wall.loadPendingReactions().map(task => ({ ...task, fireAt: 1 })));
const poll = async () => { due(); moments.startMomentsService(); await settle(200); moments.stopMomentsService(); };

test("朋友圈：她留言後沒回成，貼文下面有原因；不自己重送，按一次送一次，回成就收掉、只多一則", async () => {
    const { id } = newChar(); chat.addChatContact(id);
    wall.savePendingReactions([]);
    const post = wall.addMomentPost({ authorType: "character", authorId: id, authorName: "阿澈", content: "今天下雨", visibility: [], images: [] } as never) as { id: string };
    const mine = wall.addMomentComment({ postId: post.id, authorType: "user", authorId: "me", authorName: "小滿", content: "帶傘了嗎" } as never) as { id: string };
    setModel(() => DOWN);
    moments.onUserComment(post.id, mine.id);
    await poll();
    const [failed] = moments.failedMomentReactions(post.id);
    assert.equal(failed.who, "阿澈"); assert.equal(failed.text, "沒回成你的留言"); assert.match(failed.reason, /429|太多|額度/);
    const sent = calls.length; assert.ok(sent >= 1);
    await poll(); assert.equal(calls.length, sent, "不自己重送");
    setModel(() => "[回覆 \"帶傘了嗎\"]帶了，放心。[/回覆]");
    await Promise.all([moments.retryMomentReaction(failed.id), moments.retryMomentReaction(failed.id)]);
    assert.equal(calls.length, 1, "連按也只送一次");
    assert.deepEqual(wall.loadMomentComments(post.id).map(c => c.content), ["帶傘了嗎", "帶了，放心。"]);
    assert.equal(moments.failedMomentReactions(post.id).length, 0); assert.equal(wall.loadPendingReactions().length, 0);
});

test("朋友圈：她發的文沒人留言成也看得到；那則留言刪了就不列", async () => {
    const { id } = newChar(); chat.addChatContact(id);
    const post = wall.addMomentPost({ authorType: "user", authorId: "me", authorName: "小滿", content: "搬家了", visibility: [], images: [] } as never) as { id: string };
    wall.savePendingReactions([{ id: "r1", type: "ai_comment", postId: post.id, characterId: id, fireAt: 1 }]);
    setModel(() => DOWN); await poll();
    assert.equal(moments.failedMomentReactions(post.id)[0].text, "的留言沒寫成");
    wall.savePendingReactions([{ id: "r2", type: "character_reply", postId: post.id, characterId: id, fireAt: 1, triggeringCommentIds: ["沒了"], failed: "x" }]);
    assert.equal(moments.failedMomentReactions(post.id).length, 0);
    wall.savePendingReactions([]);
});

test("刪好友、拒絕申請後沒收到反應：留在新的朋友；重新生成不再記一次刪除，成功就換成申請", async () => {
    const { id, sid } = newChar(); chat.removeChatContact(id);
    setModel(() => DOWN);
    await friends.triggerDeleteFriendReaction(id);
    assert.equal(getFailedReactions().filter(r => r.characterId === id).length, 1);
    assert.ok(calls.length); const first = calls.length, logged = texts(sid).length;
    await friends.retryFriendReaction(id);
    assert.equal(calls.length, first * 2); assert.equal(texts(sid).length, logged);
    assert.equal(getFailedReactions().filter(r => r.characterId === id).length, 1, "只留最新的一筆");

    const file = "components/chat/chat-contacts-list.tsx";
    const page = mountFile(file, "ChatContactsList", { ...await realLibs(file), ...RETRY_PARTS, "pinyin-pro": { pinyin: () => "a" } }, { window: fakePage(), document: fakePage(), React: {} });
    const props = { onSelectSession() {}, onBack() {}, onSelectMascot() {}, onOpenCharacter() {} };
    page.render(props); let nodes = page.render(props);
    nodes.find(n => n.props.className === "minimal-list-item" && JSON.stringify(n.props.children).includes("新的朋友"))!.props.onClick();
    nodes = page.render(props);
    assert.equal(againOf(nodes).length, 1);
    page.leave();

    setModel(() => "[新增好友]再聊聊？[/新增好友]");
    await Promise.all([friends.retryFriendReaction(id), friends.retryFriendReaction(id)]);
    assert.equal(calls.length, 1);
    assert.deepEqual(loadFriendRequests().filter(r => r.characterId === id).map(r => [r.status, r.message, r.round]), [["pending", "再聊聊？", 1]]);
});

test("桌面拒接後沒回成：留一行一樣的失敗說明；聊天刪了就不留", async () => {
    const { sid } = newChar(); (globalThis as { window?: unknown }).window ??= fakePage();
    chat.pushChatMessage({ sessionId: sid, role: "user", content: "[我拒絕了語音通話]" });
    setModel(() => DOWN); await replyToDeclinedCall(sid);
    const rows = texts(sid); assert.equal(rows.length, 2); assert.match(rows[1][1], /^⚠️ 回覆失敗：/);
    await replyToDeclinedCall(sid); assert.equal(texts(sid).length, 2, "換掉舊的那行");
    chat.saveChatSessions([]); await replyToDeclinedCall(sid);
});

test("私聊失敗那行：只留最新的；後面有人說話就不放鈕；會自動重試的、收到一半的不算", () => {
    const { sid } = newChar();
    chat.pushChatMessage({ sessionId: sid, role: "user", content: "在嗎" });
    pushReplyFailure(sid, "⚠️ 回覆失敗：請求過多（429）");
    pushReplyFailure(sid, "⚠️ 沒有收到回覆：模型回傳空白");
    assert.deepEqual(texts(sid).map(r => r[1]), ["在嗎", "⚠️ 沒有收到回覆：模型回傳空白"]);
    assert.equal(failureToRetry(chat.loadChatMessages(sid))?.content, "⚠️ 沒有收到回覆：模型回傳空白");
    chat.pushChatMessage({ sessionId: sid, role: "assistant", content: "在" });
    assert.equal(failureToRetry(chat.loadChatMessages(sid)), null);
    assert.deepEqual(openReplyFailures(sid), [], "以前的不動");
    pushReplyFailure(sid, "⚠️ 回覆失敗：x");
    assert.equal(chat.loadChatMessages(sid).length, 4, "他回過之後的才換，以前的留著");
    for (const line of ["⚠️ 追發失敗：x", "⚠️ 主動聯絡失敗：x（稍後會自動重試，不再重複提示）", "⚠️ 收到一半斷線了，下面只有前面那段", "⚠️ 動作執行失敗: x", "⚠️ 動作沒有完成：沒有成功"]) assert.equal(isReplyFailureLine(line), false, line);
});

test("重新生成送出去的跟第一次一樣：失敗那行不會被當成她沒傳新訊息；她真的沒說話就照舊是接著說", async () => {
    const { sid } = newChar(), ask = async () => { const seen: string[] = []; const real = globalThis.fetch; globalThis.fetch = (async (u: string, i: { body: string }) => { seen.push(JSON.stringify(JSON.parse(i.body).messages)); return real(u, i as never); }) as never; try { await generateChatCompletion(chat.findChatSessionById(sid)!, chat.loadChatMessages(sid), { appTags: ["chat", "text"] }); } finally { globalThis.fetch = real; } return seen[0]; };
    setModel(() => "在");
    chat.pushChatMessage({ sessionId: sid, role: "user", content: "在嗎" });
    const first = await ask();
    pushReplyFailure(sid, "⚠️ 回覆失敗：請求過多（429）");
    const again = await ask();
    assert.doesNotMatch(first, /未輸入新訊息/); assert.doesNotMatch(again, /未輸入新訊息|回覆失敗/); assert.equal(again.length, first.length);
    chat.pushChatMessage({ sessionId: sid, role: "assistant", content: "在" }); pushReplyFailure(sid, "⚠️ 回覆失敗：x");
    assert.match(await ask(), /未輸入新訊息/);
    const at = "2026-01-01T00:00:00Z", failed = { role: "system", content: "⚠️ 回覆失敗：x", createdAt: at } as const;
    assert.equal(isGroupContinuation([{ role: "user", content: "在嗎", createdAt: at }, failed]), false);
    assert.equal(isGroupContinuation([{ role: "assistant", content: "在", createdAt: at }, failed]), true);
});

test("聊天室：失敗那行的鈕等於「請對方回覆」，生成中不放", () => {
    const room = readFileSync("components/chat/chat-room.tsx", "utf8").replace(/\r\n/g, "\n");
    assert.match(room, /const failedLine = isGenerating \|\| revealState \? null : failureToRetry\(projectedMessages\)/);
    assert.match(room, /const canRegenerate = !!notice && !isGenerating && !revealState;/);
    assert.match(room, /onRedo=\{canRegenerate \? \(\) => rowEvents\.regenerateFailed\(msg\.id\) : undefined\}/);
    assert.match(room, /bypassReplyHoldOnce\(session\.id\);\n        void triggerAIResponse\(\);\n    \};/);
    assert.equal(room.match(/clearReplyFailures\(failedBefore\)/g)?.length, 2);
    assert.doesNotMatch(room, /content: `⚠️ \$\{(?:errorPrefix|formatFailureLine)/);
});
