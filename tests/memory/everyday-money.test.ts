// 平常的用法：傳了紅包、轉帳，他還沒收就把那段刪掉或重來。錢不能就這樣不見（只動 App 裡的虛擬餘額）
import { newChar } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { refundDeletedMoney, retractMessage, settleTransfer } from "../../lib/chat-money";
import * as chat from "../../lib/chat-storage";
import * as versions from "../../lib/reply-versions";
import { createDefaultWalletState, getWalletBalance, loadWalletState, payWithWalletBalance, saveWalletState } from "../../lib/wallet-storage";
import { localFn } from "./helpers/local-fn";

const nothing = () => { };
const balance = () => getWalletBalance(loadWalletState());
let id = "", sid = "", start = 0;
beforeEach(() => { ({ id, sid } = newChar()); saveWalletState(createDefaultWalletState()); start = balance(); });
const pay = (amount: number, mediaType: "transfer" | "red_packet" = "transfer", over: object = {}) => {
    const paid = payWithWalletBalance({ amount, title: "轉帳", detail: "", category: "聊天" } as never);
    return chat.pushChatMessage({ sessionId: sid, role: "user", content: "", mediaType, mediaData: { status: "pending", amount, walletTransactionId: paid.transaction!.id, ...over } });
};
const say = (role: "user" | "assistant", content: string) => chat.pushChatMessage({ sessionId: sid, role, content });
/** 聊天室裡真的那幾個處理函式；toasts 是跳出來的提示 */
const room = (name: string, over: Record<string, unknown> = {}) => {
    const toasts: string[] = [], session = chat.loadChatSessions().find(item => item.id === sid)!;
    const base = {
        ...chat, session, refundDeletedMoney, showChatToast: (text: string) => toasts.push(text), syncMessagesFromStorage: nothing, forgetRelated: async () => { },
        stopIfCauseDeleted: nothing, deleteWeixinCloudBeforeLocal: async (_: unknown, run: () => unknown) => { await run(); }, listChatMessagesToDelete: (from: string) => { const all = chat.loadChatMessages(sid); return all.slice(all.findIndex(item => item.id === from)); },
    };
    const returnDeletedMoney = localFn("components/chat/chat-room.tsx", "returnDeletedMoney", base);
    return { toasts, run: localFn("components/chat/chat-room.tsx", name, { ...base, returnDeletedMoney, ...over }) };
};

test("刪除以下：後面有還沒收的轉帳、領到一半的紅包，剩下的退回；已經收下的不退", async () => {
    const first = say("assistant", "好喔");
    pay(50); pay(30, "red_packet", { count: 3, claimedBy: ["林澄"], claimedAmounts: { 林澄: 10 } });
    settleTransfer(pay(7), true);
    assert.equal(balance(), start - 87);
    const { run, toasts } = room("runDeleteMessagesFrom");
    run(first.id); await new Promise(setImmediate);
    assert.deepEqual([chat.loadChatMessages(sid).length, balance(), toasts], [0, start - 17, ["沒領走的 70.00 元退回餘額"]]);
});

test("只刪那一則也退；收回過的不退第二次；同一筆在別的聊天室還在就先不退", async () => {
    const one = pay(50), { run } = room("runDeleteMessage");
    run(one.id); await new Promise(setImmediate); assert.equal(balance(), start);
    const back = pay(20); retractMessage(back); assert.equal(balance(), start);
    run(back.id); await new Promise(setImmediate); assert.equal(balance(), start);
    const copied = pay(5); chat.saveChatSessions([...chat.loadChatSessions(), { ...chat.loadChatSessions()[0], id: `${sid}b`, contactId: `${id}b` }]);
    chat.pushChatMessage({ sessionId: `${sid}b`, role: "user", content: "", mediaType: "transfer", mediaData: copied.mediaData });
    run(copied.id); await new Promise(setImmediate); assert.equal(balance(), start - 5);
});

test("從前面那則重來：換成新回覆才退，沒生成就原樣放回、錢不動", async () => {
    const retry = async (reply: boolean) => {
        const target = say("assistant", "第一版"), sent = pay(50);
        const { run, toasts } = room("handleRetry", { viewingPast: false, buildRewriteNote: () => "", rejectedReply: () => "", rewriteUserName: () => "", rewriteDraftsRef: { current: new Map() }, openRetryDialog() {},
            ...versions, withdrawHisLetters: () => [], loadFutureLetters: () => [], saveFutureLetters: nothing, retryNeedsConfirm: () => false, messages: chat.loadChatMessages(sid),
            flushReveal: async () => { }, activeGenerationRuns: new Set(), isBackgroundReplyGenerating: () => false, setActiveMessageId: nothing, cancelFollowUp: nothing, triggerReply: nothing,
            openReplyFailures: () => [], failedRetryRef: { current: null }, runManagedGeneration: async () => { if (reply) say("assistant", "新的"); },
        });
        await run(target.id, true);
        return [chat.loadChatMessages(sid).some(item => item.id === sent.id), balance() - start, toasts.length];
    };
    assert.deepEqual(await retry(false), [true, -50, 0]);
    chat.clearOnlineChatMessages(sid); saveWalletState(createDefaultWalletState());
    assert.deepEqual(await retry(true), [false, 0, 1]);
});
