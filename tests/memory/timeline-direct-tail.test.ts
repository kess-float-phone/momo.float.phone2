// 私聊這一輪、群聊成員的短期時間軸：私聊條目只產生尾端幾筆（不再整段歷史逐則格式化），
// 時間軸尾端（世界書觸發、想起記憶用的）、群聊成員的私聊素材與空窗期、其他來源的條目，都要和全部產生時一模一樣。
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import * as cs from "../../lib/chat-storage";
import {
    excludePrivateChatEntries, lastPrivateChatAt, loadNativeTimeline, pickMemberPrivateEntries, prepareShortTermContext,
    MEMBER_PRIVATE_ENTRY_LIMIT,
} from "../../lib/short-term-assembler";
import "./helpers/fake-idb";
import { MIN, XIA, installFakeNetwork, setupHer, type Captured } from "./helpers/her-setup";

const NOW = Date.parse("2026-12-20T12:00:00.000Z");
let privId = "";
let groupId = "";

before(async () => {
    const sink: Captured[] = [];
    installFakeNetwork(sink);
    const env = await setupHer(NOW);
    privId = env.priv.id;
    groupId = env.group.id;
    const warn = console.warn;
    console.warn = () => {};
    // 私聊 400 則，尾端混著系統備註、空白訊息、撤回、工具通知（這些有的不產生條目）
    for (let k = 0; k < 400; k++) {
        const at = new Date(NOW - (400 - k) * 3 * MIN).toISOString();
        const tailKind = k >= 385 ? k % 5 : -1;
        if (tailKind === 0) cs.pushChatMessage({ sessionId: privId, role: "system", content: `系統備註 ${k}`, createdAt: at } as never);
        else if (tailKind === 1) cs.pushChatMessage({ sessionId: privId, role: "assistant", content: "   ", createdAt: at } as never);
        else if (tailKind === 2) cs.pushChatMessage({ sessionId: privId, role: "user", content: `撤回的 ${k}`, isRetracted: true, createdAt: at } as never);
        else if (tailKind === 3) cs.pushChatMessage({ sessionId: privId, role: "system", content: "工具", mediaType: "tool_notice", createdAt: at } as never);
        else cs.pushChatMessage({ sessionId: privId, role: k % 2 ? "assistant" : "user", content: `第 ${k} 句`, createdAt: at } as never);
    }
    // 群聊跟私聊時間交錯，讓時間軸尾端兩邊混在一起
    for (let k = 0; k < 30; k++) {
        cs.pushChatMessage({ sessionId: groupId, role: k % 2 ? "assistant" : "user", senderName: "沈星回", content: `群聊 ${k}`, createdAt: new Date(NOW - (30 - k) * 7 * MIN + 30_000).toISOString() } as never);
    }
    console.warn = warn;
});

const directIds = () => new Set(cs.loadChatMessages(privId).map(m => m.id));

test("只取私聊尾端：時間軸最後 10 筆與其他來源條目完全相同", () => {
    const full = loadNativeTimeline(XIA, { appId: "chat" });
    const tail = loadNativeTimeline(XIA, { appId: "chat", directChatTail: 10 });
    const ids = directIds();
    const isDirect = (e: { id: string }) => ids.has(e.id);
    assert.ok(full.filter(isDirect).length > 300, "全部產生時有整段私聊");
    const kept = tail.filter(isDirect);
    assert.ok(kept.length >= 10 && kept.length < 20, `只產生尾端（${kept.length} 筆）`);
    assert.deepEqual(kept, full.filter(isDirect).slice(-kept.length), "私聊條目＝全部產生時的最後幾筆");
    assert.deepEqual(tail.filter(e => !isDirect(e)), full.filter(e => !isDirect(e)), "其他來源一筆不差");
    for (const n of [1, 2, 5, 10]) assert.deepEqual(tail.slice(-n), full.slice(-n), `時間軸最後 ${n} 筆相同`);
});

test("私聊短期上下文：尾端與區塊和全部產生時相同", () => {
    const history = cs.loadChatMessages(privId).slice(-40);
    const a = prepareShortTermContext(XIA, "chat", { history });
    // 線下（要私聊條目）的路徑不受影響
    const b = prepareShortTermContext(XIA, "chat", { history, includeDirectChatEntries: true });
    assert.equal(a.wbActivationContext, b.wbActivationContext);
    assert.deepEqual(a.recallEvents, b.recallEvents);
    assert.equal(a.wbCrossAppContext, b.wbCrossAppContext);
});

function assertGroupEquivalent(step: string) {
    const opts = { appId: "group_chat" as const, excludeGroupSessionId: groupId };
    const full = loadNativeTimeline(XIA, opts);
    const tail = loadNativeTimeline(XIA, { ...opts, directChatTail: MEMBER_PRIVATE_ENTRY_LIMIT, directChatNeedsLastUser: true });
    assert.ok(tail.length < full.length, `${step}：有少產生`);
    assert.equal(lastPrivateChatAt(tail), lastPrivateChatAt(full), `${step}：使用者最後私聊時間`);
    for (const [limit, cap] of [[MEMBER_PRIVATE_ENTRY_LIMIT, 800], [MEMBER_PRIVATE_ENTRY_LIMIT, 60], [5, 800]] as const) {
        assert.deepEqual(pickMemberPrivateEntries(tail, limit, cap), pickMemberPrivateEntries(full, limit, cap), `${step}：私聊素材 ${limit}/${cap}`);
    }
    assert.deepEqual(excludePrivateChatEntries(tail), excludePrivateChatEntries(full), `${step}：共用上下文`);
    const a = prepareShortTermContext(XIA, "group_chat", { excludeGroupSessionId: groupId, activationOnly: true });
    const b = prepareShortTermContext(XIA, "group_chat", { excludeGroupSessionId: groupId });
    assert.equal(a.wbActivationContext, b.wbActivationContext, `${step}：群聊成員的世界書觸發`);
}

test("群聊成員：私聊素材、空窗期、共用上下文與世界書觸發和全部產生時相同", () => {
    assertGroupEquivalent("一般");
    // 尾端全是角色連發：使用者最後一則私聊在很前面，也要往回找到
    const warn = console.warn;
    console.warn = () => {};
    for (let k = 0; k < 30; k++) cs.pushChatMessage({ sessionId: privId, role: "assistant", content: `連發 ${k}`, createdAt: new Date(NOW + (k + 1) * MIN).toISOString() } as never);
    console.warn = warn;
    assertGroupEquivalent("尾端角色連發");
    const full = loadNativeTimeline(XIA, { appId: "chat" });
    const tail = loadNativeTimeline(XIA, { appId: "chat", directChatTail: 10 });
    assert.deepEqual(tail.slice(-10), full.slice(-10), "私聊尾端仍相同");
});

test("訊息時間沒排好或格式不一時照舊全部產生", () => {
    const warn = console.warn;
    console.warn = () => {};
    // 一則時間比前一則早（例如匯入的舊訊息排在後面），另一則帶時區位移
    cs.pushChatMessage({ sessionId: privId, role: "user", content: "時間倒退的一則", createdAt: new Date(NOW - 10 * 24 * 60 * MIN).toISOString() } as never);
    console.warn = warn;
    const full = loadNativeTimeline(XIA, { appId: "chat" });
    const tail = loadNativeTimeline(XIA, { appId: "chat", directChatTail: 10 });
    assert.deepEqual(tail, full);
});
