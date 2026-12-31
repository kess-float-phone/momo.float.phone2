// 重新生成留舊版本：連續重來、切換、接著聊、動作、記憶、餘波、刪除、停掉、備份
import { newChar, setModel, calls } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_REPLY_VERSIONS, beginRegenerate, finishRegenerate, replyVersionFor, replyVersionView, settleInterruptedRegenerations, switchReplyVersion } from "../../lib/reply-versions";
import { REPLY_VERSIONS_PREFIX, noteReplyAction, readReplyVersions } from "../../lib/reply-versions-store";
import { clearOnlineChatMessages, deleteChatMessage, deleteChatSession, editChatMessage, getLatestCharacterStateValues, loadChatMessages, loadChatSessions, pushChatMessage, retractChatMessage, saveChatSessions, updateMessageMediaData, type ChatMessage } from "../../lib/chat-storage";
import { buildChatPromptMessages, generateChatCompletion } from "../../lib/chat-engine";
import { parseAndSaveResponse, requestBackgroundChatReply } from "../../lib/follow-up-service";
import { currentFeeling, keepFeeling } from "../../lib/feeling-aftermath";
import { searchHaystackOf } from "../../lib/chat-search-text";
import { DELETED_PREVIEW } from "../../lib/chat-line-notes";
import { kvGet, kvSet } from "../../lib/kv-db";
import { setLastSummarizedTimestamp } from "../../lib/memory-storage";
import { changedMessages } from "../../lib/changed-messages";
import { lateMessageIds } from "../../lib/late-messages";
import { DATA_MODULES } from "../../lib/data-management/modules";

const texts = (sid: string) => loadChatMessages(sid).map(item => item.content);
const last = (sid: string) => loadChatMessages(sid).at(-1)!;
const tick = () => new Promise(resolve => setTimeout(resolve, 3));
async function ask(sid: string, text = "你在嗎") { const saved = pushChatMessage({ sessionId: sid, role: "user", content: text }); await tick(); return saved; }
async function answer(sid: string, text: string) { await parseAndSaveResponse(text, sid, 0, undefined, loadChatMessages(sid)); await tick(); }
/** 重新生成一次；reply 是 null 就是沒生出來 */
async function again(sid: string, reply: string | null, id?: string) {
    const target = id ?? loadChatMessages(sid).filter(item => item.role === "assistant").at(-1)!.id;
    const started = beginRegenerate(sid, target)!;
    await tick();
    if (reply !== null) await answer(sid, reply);
    return { ended: finishRegenerate(sid), history: started.history.map(item => item.content) };
}
const prompt = async (sid: string) => JSON.stringify((await buildChatPromptMessages(loadChatSessions().find(item => item.id === sid)!, loadChatMessages(sid), { appTags: ["chat", "text"], noLiveLocation: true } as never)).llmMessages);

test("連續重新生成：一次好幾則整組換，切換不打 API，清單、搜尋、提示詞、匯出只看選中的", async () => {
    const { sid } = newChar();
    await ask(sid);
    await answer(sid, "第一版甲\n\n第一版乙");
    assert.equal(replyVersionView(sid), null, "只有一版不顯示");
    const first = loadChatMessages(sid).filter(item => item.role === "assistant");
    assert.deepEqual((await again(sid, "第二版", first[1].id)), { ended: "new", history: ["你在嗎", "第一版甲"] }, "從第二則重來，前面那則照舊送出去");
    assert.deepEqual(texts(sid), ["你在嗎", "第一版甲", "第二版"]);
    await again(sid, "第三版甲\n\n第三版乙", loadChatMessages(sid)[1].id);
    assert.deepEqual([texts(sid), replyVersionView(sid)], [["你在嗎", "第三版甲", "第三版乙"], { index: 2, count: 3 }]);
    calls.length = 0;
    assert.equal(switchReplyVersion(sid, 0), true);
    assert.deepEqual([texts(sid), replyVersionView(sid), calls.length], [["你在嗎", "第一版甲", "第一版乙"], { index: 0, count: 3 }, 0]);
    assert.deepEqual(loadChatMessages(sid).slice(1).map(item => item.id), first.map(item => item.id), "還是原本那幾則");
    assert.equal(loadChatSessions().find(item => item.id === sid)!.lastMessagePreview, "第一版乙");
    const sent = await prompt(sid);
    assert.match(sent, /第一版乙/); assert.doesNotMatch(sent, /第二版|第三版/);
    assert.ok(!loadChatMessages(sid).some(item => /第[二三]版/.test(searchHaystackOf(item))));
    switchReplyVersion(sid, 1);
    assert.deepEqual(texts(sid), ["你在嗎", "第一版甲", "第二版"]);
    switchReplyVersion(sid, 2);
    assert.deepEqual(texts(sid), ["你在嗎", "第三版甲", "第三版乙"]);
    assert.equal(switchReplyVersion(sid, 3), false);
});

test("長按哪幾則有「換版本」：最後那一輪的每一則都有，前面的、只有一版、接著聊之後都沒有", async () => {
    const { sid } = newChar();
    await ask(sid); await answer(sid, "上一輪"); await ask(sid, "再問"); await answer(sid, "舊");
    assert.equal(replyVersionFor(sid, last(sid).id), null, "只有一版");
    await again(sid, "新甲\n\n新乙");
    assert.deepEqual(loadChatMessages(sid).map(item => replyVersionFor(sid, item.id)?.count ?? 0), [0, 0, 0, 2, 2]);
    await ask(sid, "接著聊");
    assert.ok(loadChatMessages(sid).every(item => replyVersionFor(sid, item.id) === null));
});

test("切完接著聊：順序對、舊的那輪固定；把後來那則刪掉又可以切；下一輪重來只留新的那輪", async () => {
    const { sid } = newChar();
    await ask(sid); await answer(sid, "舊"); await again(sid, "新");
    switchReplyVersion(sid, 0);
    const mine = await ask(sid, "那去吃火鍋");
    assert.deepEqual([texts(sid), replyVersionView(sid), switchReplyVersion(sid, 1)], [["你在嗎", "舊", "那去吃火鍋"], null, false]);
    deleteChatMessage(mine.id);
    assert.deepEqual(replyVersionView(sid), { index: 0, count: 2 });
    await ask(sid, "那去吃火鍋"); await answer(sid, "好"); await again(sid, "不要");
    assert.deepEqual([texts(sid), readReplyVersions(sid)!.versions.map(item => item.messages.map(m => m.content))], [["你在嗎", "舊", "那去吃火鍋", "不要"], [["好"], ["不要"]]]);
    // 他自己又傳了一則：也算往下走了
    await answer(sid, "還在嗎");
    assert.equal(replyVersionView(sid), null);
});

test("從比較早的那則重來：她後面說的照原本的規則拿掉，切回去只回那次的回覆", async () => {
    const { sid } = newChar();
    await ask(sid); await answer(sid, "舊"); await ask(sid, "後來說的"); await answer(sid, "後來回的");
    await again(sid, "新", loadChatMessages(sid)[1].id);
    assert.deepEqual(texts(sid), ["你在嗎", "新"]);
    switchReplyVersion(sid, 0);
    assert.deepEqual(texts(sid), ["你在嗎", "舊"]);
});

test("沒生出來、中途停掉：原本那版原封不動；中途清空就不會又冒出來", async () => {
    const { sid } = newChar();
    await ask(sid); await answer(sid, "舊甲\n\n舊乙");
    const before = JSON.stringify(loadChatMessages(sid));
    assert.equal((await again(sid, null)).ended, "restored");
    assert.deepEqual([JSON.stringify(loadChatMessages(sid)), replyVersionView(sid), kvGet(REPLY_VERSIONS_PREFIX + sid)], [before, null, null]);
    await again(sid, "新");
    assert.equal((await again(sid, null)).ended, "restored");
    assert.deepEqual([texts(sid), replyVersionView(sid)], [["你在嗎", "舊甲", "新"], { index: 1, count: 2 }]);
    beginRegenerate(sid, last(sid).id);
    pushChatMessage({ sessionId: sid, role: "assistant", content: "", nativeToolCalls: [{ id: "c", name: "x", args: {} }] } as never);
    assert.equal(finishRegenerate(sid), "restored", "只叫了工具、還沒說話就停掉");
    assert.ok(texts(sid).includes("新"));
    beginRegenerate(sid, loadChatMessages(sid)[1].id);
    clearOnlineChatMessages(sid);
    assert.deepEqual([finishRegenerate(sid), texts(sid)], ["gone", []]);
});

test("重新生成到一半 App 被關掉：下次打開放回去；收到了就算新的一版", async () => {
    const { sid } = newChar();
    await ask(sid); await answer(sid, "舊");
    beginRegenerate(sid, last(sid).id);
    assert.deepEqual(texts(sid), ["你在嗎"]);
    assert.equal(replyVersionView(sid), null);
    await settleInterruptedRegenerations();
    assert.deepEqual(texts(sid), ["你在嗎", "舊"]);
    beginRegenerate(sid, last(sid).id);
    await tick(); await answer(sid, "接回來的");
    await settleInterruptedRegenerations();
    assert.deepEqual([texts(sid), replyVersionView(sid)], [["你在嗎", "接回來的"], { index: 1, count: 2 }]);
});

test("刪掉那則：其他版本一起刪；聊天室刪掉也一起刪", async () => {
    const { sid } = newChar();
    await ask(sid); await answer(sid, "舊"); await again(sid, "新甲\n\n新乙");
    deleteChatMessage(last(sid).id);
    assert.deepEqual([texts(sid), kvGet(REPLY_VERSIONS_PREFIX + sid)], [["你在嗎", "新甲"], null]);
    await again(sid, "再新");
    assert.ok(kvGet(REPLY_VERSIONS_PREFIX + sid));
    try { deleteChatSession(sid); } catch { /* 測試環境沒有資料庫，聊天室本身刪不掉 */ }
    assert.equal(kvGet(REPLY_VERSIONS_PREFIX + sid), null);
});

test("版本有上限，丟最舊的；舊訊息（沒有回覆編號）也能重來、能切", async () => {
    const { sid } = newChar();
    pushChatMessage({ sessionId: sid, role: "user", content: "問" });
    pushChatMessage({ sessionId: sid, role: "assistant", content: "很舊的" });
    for (let i = 1; i <= 6; i += 1) await again(sid, `第${i}次`);
    assert.deepEqual(replyVersionView(sid), { index: MAX_REPLY_VERSIONS - 1, count: MAX_REPLY_VERSIONS });
    switchReplyVersion(sid, 0);
    assert.deepEqual(texts(sid), ["問", "第2次"]);
    const other = newChar();
    pushChatMessage({ sessionId: other.sid, role: "user", content: "問" });
    pushChatMessage({ sessionId: other.sid, role: "assistant", content: "很舊的" });
    await again(other.sid, "新");
    switchReplyVersion(other.sid, 0);
    assert.deepEqual(texts(other.sid), ["問", "很舊的"]);
});

test("紅包：還沒動過可以切、換回來是同一筆；收過就不能切；他收了她的錢也不能切，不會再收一次", async () => {
    const { sid } = newChar();
    await ask(sid); await answer(sid, "給你\n\n[紅包:52:買杯熱的]");
    const packet = loadChatMessages(sid).find(item => item.mediaType === "red_packet")!;
    assert.ok(packet, "有紅包");
    await again(sid, "不給了", loadChatMessages(sid)[1].id);
    assert.deepEqual(replyVersionView(sid), { index: 1, count: 2 });
    switchReplyVersion(sid, 0);
    assert.equal(loadChatMessages(sid).filter(item => item.mediaType === "red_packet").map(item => item.id).join(), packet.id);
    updateMessageMediaData(packet.id, { ...packet.mediaData, status: "opened" });
    assert.deepEqual([replyVersionView(sid)!.lock, switchReplyVersion(sid, 1)], ["action", false]);

    const b = newChar();
    pushChatMessage({ sessionId: b.sid, role: "user", content: "", mediaType: "transfer", mediaData: { amount: 100, status: "pending", label: "車錢" } });
    await tick(); await answer(b.sid, "收到\n\n[領取轉賬]");
    const paid = () => loadChatMessages(b.sid)[0].mediaData!.status;
    assert.equal(paid(), "received");
    const wallet = kvGet("float_char_wallet_v1");
    await again(b.sid, "謝謝");
    assert.deepEqual([replyVersionView(b.sid), switchReplyVersion(b.sid, 0), paid(), kvGet("float_char_wallet_v1")], [{ index: 1, count: 2, lock: "action" }, false, "received", wallet]);
});

test("用過工具、發過朋友圈、改過備註、打過電話、寄過禮物：不給切；斷線的提示不算", async () => {
    const make = async (extra: (sid: string) => void) => {
        const { sid } = newChar();
        await ask(sid); extra(sid); await answer(sid, "好"); await again(sid, "新");
        return replyVersionView(sid)!.lock;
    };
    const put = (over: Partial<ChatMessage>) => (sid: string) => { pushChatMessage({ sessionId: sid, role: "assistant", content: "", responseBatchId: "b", ...over } as never); };
    assert.equal(await make(() => {}), undefined);
    assert.equal(await make(sid => noteReplyAction(sid)), "action");
    const raw = async (text: string, over: Partial<ChatMessage> = {}) => {
        const { sid } = newChar();
        await ask(sid); put({ content: "好", rawResponseText: text, ...over })(sid); await tick(); await again(sid, "新");
        return replyVersionView(sid)!.lock;
    };
    assert.equal(await raw("好\n\n[我向小晴發起了語音通話]"), "action");
    assert.equal(await raw("好[接受頭像推薦]"), "action");
    assert.equal(await raw("好", { toolExecutionId: "t" }), "action");
    assert.equal(await raw("好", { mediaType: "gift" }), "action");
    assert.equal(await raw("好"), undefined);
    const { sid } = newChar();
    await ask(sid); pushChatMessage({ sessionId: sid, role: "system", content: "⚠️ 收到一半斷線了", mediaType: "tool_notice" }); await answer(sid, "好"); await again(sid, "新");
    assert.equal(replyVersionView(sid)!.lock, undefined);
});

test("引擎做了別的事（朋友圈）會記到這個聊天室", async () => {
    const { sid } = newChar();
    await ask(sid);
    setModel(() => "好啊\n\n[朋友圈]今天風很大[/朋友圈]");
    assert.deepEqual(await requestBackgroundChatReply(sid), { ok: true });
    setModel(() => "嗯"); await tick();
    await again(sid, "新的");
    assert.equal(replyVersionView(sid)!.lock, "action");
});

test("記憶：整理過的那輪不給切，沒選中的那版下次整理會拿掉；沒整理過的，切回去不會漏掉", async () => {
    const { sid, id } = newChar();
    await ask(sid); await answer(sid, "我買了藍色雨傘");
    const old = last(sid);
    setLastSummarizedTimestamp(id, old.createdAt); await tick();
    await again(sid, "我沒買");
    assert.deepEqual([replyVersionView(sid)!.lock, changedMessages(id).map(item => [item.id, item.before, item.after])], ["memory", [[old.id, "我買了藍色雨傘", null]]]);

    const b = newChar();
    await ask(b.sid); await answer(b.sid, "甲");
    const a = last(b.sid);
    await again(b.sid, "乙");
    assert.deepEqual(changedMessages(b.id), []);
    // 別的地方先整理到甲和乙中間：切回甲要記得它還沒讀過
    setLastSummarizedTimestamp(b.id, new Date(Date.parse(a.createdAt) + 1).toISOString());
    assert.equal(switchReplyVersion(b.sid, 0), true);
    assert.ok(lateMessageIds(b.id).has(a.id));
    assert.deepEqual(replyVersionView(b.sid), { index: 0, count: 2 });
    setLastSummarizedTimestamp(b.id, new Date(Date.now() + 1000).toISOString());
});

test("狀態值、情緒餘波：每一版各自帶著，沒選中的進不了提示詞；沒生出來也放回來", async () => {
    const { sid, id } = newChar();
    const asked = await ask(sid, "我好難過");
    await answer(sid, "[內心]煩[/內心]\n別哭");
    keepFeeling(id, [asked], { feeling: "心疼", why: "她哭了", weight: 2 });
    assert.equal(currentFeeling(id, null)?.feeling, "心疼");
    const states = getLatestCharacterStateValues(id);
    assert.equal((await again(sid, null)).ended, "restored");
    assert.equal(currentFeeling(id, null)?.feeling, "心疼");
    // 這次沒記
    beginRegenerate(sid, last(sid).id); await tick();
    await answer(sid, "嗯"); keepFeeling(id, [asked], null); finishRegenerate(sid);
    assert.equal(currentFeeling(id, null), null);
    assert.doesNotMatch(await prompt(sid), /心疼/);
    // 這次記了別的
    beginRegenerate(sid, last(sid).id); await tick();
    await answer(sid, "隨便你"); keepFeeling(id, [asked], { feeling: "生氣", why: "她又熬夜", weight: 1 }); finishRegenerate(sid);
    const shown: (string | undefined)[] = [];
    for (const to of [0, 1, 2, 0]) { switchReplyVersion(sid, to); shown.push(currentFeeling(id, null)?.feeling); }
    assert.deepEqual(shown, ["心疼", undefined, "生氣", "心疼"]);
    const sent = await prompt(sid);
    assert.match(sent, /心疼/); assert.doesNotMatch(sent.replaceAll("在難過、生氣、認真問事情時", ""), /生氣|又熬夜/);
    assert.deepEqual(getLatestCharacterStateValues(id), states);
});

test("群聊：一輪好幾個人整組換；群裡的記憶看每個成員", async () => {
    const { id } = newChar();
    const gid = `${id}-g`;
    saveChatSessions([...loadChatSessions(), { id: gid, contactId: gid, isGroup: true, groupName: "晚餐", participantIds: [id, `${id}b`], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
    const round = (n: number, lines: [string, string][]) => lines.forEach(([who, content], i) => pushChatMessage({ sessionId: gid, role: "assistant", content, senderCharacterId: who, senderName: who, responseBatchId: `b${n}${i}`, responseRoundId: `r${n}` }));
    await ask(gid, "吃什麼");
    round(1, [[id, "火鍋"], [`${id}b`, "都可以"]]); await tick();
    beginRegenerate(gid, last(gid).id); await tick(); // 從第二個人那則重來
    assert.deepEqual(texts(gid), ["吃什麼", "火鍋"]);
    round(2, [[`${id}b`, "拉麵"]]); finishRegenerate(gid);
    assert.deepEqual([texts(gid), replyVersionView(gid)], [["吃什麼", "火鍋", "拉麵"], { index: 1, count: 2 }]);
    switchReplyVersion(gid, 0);
    assert.deepEqual(texts(gid), ["吃什麼", "火鍋", "都可以"]);
    setLastSummarizedTimestamp(`${id}b`, new Date(Date.now() + 1000).toISOString());
    assert.equal(replyVersionView(gid)!.lock, "memory");
});

test("真的叫模型重來一次：送出去的只有前面那段，一次呼叫", async () => {
    const { sid } = newChar();
    await ask(sid); await answer(sid, "舊的回覆");
    setModel(() => "新的回覆");
    const started = beginRegenerate(sid, last(sid).id)!;
    const got: string[] = [];
    await generateChatCompletion(loadChatSessions().find(item => item.id === sid)!, started.history, { appTags: ["chat", "text"], paceMarks: true }, { onTextPart: text => { got.push(text); } });
    assert.equal(calls.length, 1);
    assert.ok(!calls[0].includes("舊的回覆"));
    await answer(sid, got[0]); finishRegenerate(sid);
    assert.deepEqual(texts(sid), ["你在嗎", "新的回覆"]);
});

test("舊版本引用過的話後來收回、刪掉、改掉：切回去也看不到原文", async () => {
    for (const [change, shown] of [[retractChatMessage, "已撤回的訊息"], [deleteChatMessage, DELETED_PREVIEW], [(id: string) => editChatMessage(id, "改過的"), "改過的"]] as const) {
        const { sid } = newChar();
        const secret = await ask(sid, "不想讓人看到的話");
        await ask(sid, "在嗎");
        pushChatMessage({ sessionId: sid, role: "assistant", content: "我看到了", mediaData: { quoteMessageId: secret.id, quotePreview: "不想讓人看到的話" } as never });
        await tick(); await again(sid, "新");
        change(secret.id);
        assert.doesNotMatch(kvGet(REPLY_VERSIONS_PREFIX + sid)!, /不想讓人看到/);
        assert.equal(switchReplyVersion(sid, 0), true);
        assert.deepEqual([last(sid).content, last(sid).mediaData!.quotePreview], ["我看到了", shown]);
    }
    // 同一版裡後一則引用前一則：重新生成又沒成功，引用照舊
    const { sid } = newChar();
    await ask(sid);
    const one = pushChatMessage({ sessionId: sid, role: "assistant", content: "甲", responseBatchId: "q" });
    pushChatMessage({ sessionId: sid, role: "assistant", content: "乙", responseBatchId: "q", mediaData: { quoteMessageId: one.id, quotePreview: "甲" } as never });
    await tick(); await again(sid, null, one.id);
    assert.equal(last(sid).mediaData!.quotePreview, "甲");
});

test("備份：在聊天資料那一份裡；還原後照樣能切；壞掉的當作沒有", async () => {
    const chat = JSON.stringify(DATA_MODULES.find(item => item.id === "chat"));
    assert.ok(chat.includes(REPLY_VERSIONS_PREFIX));
    const { sid } = newChar();
    await ask(sid); await answer(sid, "舊"); await again(sid, "新");
    const saved = kvGet(REPLY_VERSIONS_PREFIX + sid)!;
    kvSet(REPLY_VERSIONS_PREFIX + sid, "{壞");
    assert.equal(replyVersionView(sid), null);
    kvSet(REPLY_VERSIONS_PREFIX + sid, saved);
    assert.equal(switchReplyVersion(sid, 0), true);
    assert.deepEqual(texts(sid), ["你在嗎", "舊"]);
});
