// 刪除前的確認：說出來的則數要和真的刪掉的一樣；重試最後一次回覆不多問。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import * as cs from "../../lib/chat-storage";
import { describeChatDelete, retryNeedsConfirm } from "../../lib/chat-delete-confirm";
import "./helpers/fake-idb";

const ids = (sessionId: string) => cs.loadChatMessages(sessionId).map(m => m.id);

function seed(sessionId: string): string[] {
    cs.saveChatSessions([
        { id: sessionId, contactId: "c1", isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" },
        { id: "other", contactId: "c2", isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" },
    ] as never);
    cs.pushChatMessage({ sessionId: "other", role: "user", content: "別的聊天" } as never);
    return [
        { role: "user", content: "一" },
        { role: "assistant", content: "", toolExecutionId: "t1" },
        { role: "assistant", content: "二", toolExecutionId: "t1" },
        { role: "user", content: "三" },
        { role: "assistant", content: "四" },
    ].map(m => (cs.pushChatMessage({ sessionId, ...m } as never) as unknown as { id: string }).id);
}

test("刪除以下：列出的就是真的刪掉的", () => {
    const all = seed("del_below");
    const before = ids("del_below");
    const listed = cs.listChatMessagesToDelete(all[2], true).map(m => m.id);
    assert.deepEqual(ids("del_below"), before, "只列出，不動資料");
    cs.deleteChatMessagesFrom(all[2]);
    const after = new Set(ids("del_below"));
    assert.deepEqual(new Set(listed), new Set(before.filter(id => !after.has(id))));
    assert.equal(listed.length, 4, "同一次工具執行的紀錄也算進去");
    assert.ok(ids("other").length > 0);
});

test("單則刪除：列出的就是真的刪掉的", () => {
    const all = seed("del_one");
    assert.deepEqual(cs.listChatMessagesToDelete(all[0], false).map(m => m.id), [all[0]]);
    const before = ids("del_one");
    const listed = cs.listChatMessagesToDelete(all[2], false).map(m => m.id);
    cs.deleteChatMessage(all[2]);
    const after = new Set(ids("del_one"));
    assert.deepEqual(new Set(listed), new Set(before.filter(id => !after.has(id))));
    assert.deepEqual(cs.listChatMessagesToDelete("沒有這則", true), []);
});

test("確認文字寫出則數和不能復原", () => {
    const below = describeChatDelete("below", 7, 2);
    assert.match(below.message, /7 則/);
    assert.match(below.message, /2 則畫面上看不到/);
    for (const kind of ["one", "below", "retry", "call", "offline-one", "offline-below", "offline-retry"] as const) {
        assert.match(describeChatDelete(kind, 3).message, /無法復原/);
    }
});

test("重試以下：最後一次回覆不問，後面還有自己的話才問", () => {
    const list = [{ id: "u1", role: "user" }, { id: "a1", role: "assistant" }, { id: "u2", role: "user" }, { id: "a2", role: "assistant" }, { id: "a3", role: "assistant" }];
    assert.equal(retryNeedsConfirm(list, "a1"), true);
    assert.equal(retryNeedsConfirm(list, "a2"), false);
    assert.equal(retryNeedsConfirm(list, "沒有"), false);
});
