// 聊天訊息的會話索引快取：一連串新增、編輯、撤回、刪除、插入、匯入之後，
// 每個會話的訊息順序、最後一則可見訊息、會話列表預覽，都要和「每次把全部訊息掃一遍再排序」的舊算法一模一樣。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as cs from "../../lib/chat-storage";
import type { ChatMessage } from "../../lib/chat-storage";
import "./helpers/fake-idb";

const SESSIONS = ["s_a", "s_b", "s_c", "s_d"];

function naiveSorted(sessionId: string): ChatMessage[] {
    return cs.__chatSessionIndexTestHooks.allMessages()
        .filter(m => m.sessionId === sessionId)
        .sort(cs.compareChatMessages);
}

function snapshot() {
    return {
        bySession: SESSIONS.map(id => cs.loadChatMessages(id).map(m => m.id)),
        limited: SESSIONS.map(id => cs.loadChatMessages(id, 3).map(m => m.id)),
        last: SESSIONS.map(id => cs.getLastVisibleSessionMessage(id)?.id ?? null),
        sessions: cs.loadChatSessions().map(s => [s.id, s.lastMessageId ?? null, s.lastMessagePreview ?? "", s.updatedAt]),
    };
}

function check(step: string) {
    const cached = snapshot();
    // 舊算法：直接對整份訊息 filter + sort
    assert.deepEqual(cached.bySession, SESSIONS.map(id => naiveSorted(id).map(m => m.id)), `${step}：訊息順序`);
    // 丟掉快取重算一次，結果必須相同（證明每種改動都有讓快取失效）
    cs.__chatSessionIndexTestHooks.dropIndex();
    assert.deepEqual(snapshot(), cached, `${step}：快取與重算一致`);
}

test("會話索引快取：各種改動後與逐次重算結果相同", () => {
    const warn = console.warn;
    console.warn = () => {};
    try {
        cs.saveChatSessions(SESSIONS.map(id => ({ id, contactId: `c_${id}`, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" })) as never);
        const base = Date.parse("2026-12-01T00:00:00Z");
        const pushed: ChatMessage[] = [];
        // 時間故意打亂、有幾則沒有 order，排序要靠 order／時間／id 的規則
        for (let k = 0; k < 60; k++) {
            const sessionId = SESSIONS[k % SESSIONS.length];
            pushed.push(cs.pushChatMessage({
                sessionId,
                role: k % 3 === 0 ? "assistant" : "user",
                content: k % 7 === 0 ? "" : `第 ${k} 句`,
                createdAt: new Date(base + ((k * 37) % 60) * 60_000).toISOString(),
            } as never));
            if (k % 10 === 9) check(`新增第 ${k} 則`);
        }
        check("新增完");

        cs.editChatMessage(pushed[5].id, "改過的內容");
        check("編輯");
        cs.retractChatMessage(pushed[58].id);
        check("撤回");
        cs.updateMessageMediaUrl(pushed[57].id, "https://example.test/a.png");
        check("改媒體網址");
        cs.updateChatMessage(pushed[56].id, { content: "" });
        check("清空內容");
        cs.deleteChatMessage(pushed[59].id);
        check("刪除一則");
        cs.deleteChatMessagesByIds("s_b", [pushed[1].id, pushed[5].id]);
        check("批次刪除");
        cs.replaceMessageWithParts(pushed[54].id, [{ content: "拆成" }, { content: "兩則" }]);
        check("拆成多則");
        cs.upsertImportedChatMessage({ id: "imp_1", sessionId: "s_d", role: "user", content: "匯入的", status: "sent", createdAt: new Date(base - 60_000).toISOString() } as ChatMessage);
        check("匯入一則（沒有 order、時間最早）");
        cs.upsertImportedChatMessage({ id: "imp_2", sessionId: "s_d", role: "tool", content: "工具結果", status: "sent", createdAt: new Date(base + 99 * 60_000).toISOString() } as ChatMessage);
        check("匯入工具訊息（不算可見）");
        cs.deleteChatMessagesFrom(pushed[40].id);
        check("從某則起刪除");
        // clearChatSessionMessages 會同步碰 IndexedDB（測試環境沒有），改用逐則刪光同一個會話
        cs.deleteChatMessagesByIds("s_c", cs.loadChatMessages("s_c").map(m => m.id));
        check("刪光一個會話");
        assert.deepEqual(cs.loadChatMessages("s_c"), []);
        assert.equal(cs.getLastVisibleSessionMessage("s_c"), null);
        assert.equal(cs.getLastVisibleSessionMessage("不存在"), null);
    } finally {
        console.warn = warn;
    }
});

test("會話索引快取：交出去的陣列改了也不影響下次讀取", () => {
    const first = cs.loadChatMessages("s_a");
    const ids = first.map(m => m.id);
    first.reverse();
    first.push({ id: "外面塞的" } as ChatMessage);
    assert.deepEqual(cs.loadChatMessages("s_a").map(m => m.id), ids);
});
