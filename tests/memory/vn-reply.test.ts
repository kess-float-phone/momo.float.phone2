import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { deleteVnMessagesFrom, loadVnMessages, loadVnMessagesFrom, pushVnMessage, restoreVnMessages } from "../../lib/vn-storage";
import { beginVnReply, endVnReply, isAwaitingVnReply } from "../../lib/vn-reply-tracker";

test("同一章同時只送一次：寫完才能再送", () => {
    assert.equal(beginVnReply("s:0"), true);
    assert.equal(beginVnReply("s:0"), false);
    assert.equal(beginVnReply("s:1"), true);
    endVnReply("s:0");
    assert.equal(beginVnReply("s:0"), true);
});

test("最後一則是使用者寫的才算還沒回應", () => {
    assert.equal(isAwaitingVnReply([]), false);
    assert.equal(isAwaitingVnReply([{ role: "assistant" }, { role: "user" }]), true);
    assert.equal(isAwaitingVnReply([{ role: "user" }, { role: "assistant" }]), false);
});

test("重寫失敗：拿掉的訊息原樣放回，不會變兩份", async () => {
    const push = async (role: "user" | "assistant", rawContent: string) => {
        await new Promise(resolve => setTimeout(resolve, 3));
        return pushVnMessage({ sessionId: "vs1", role, rawContent, chapterIndex: 0 });
    };
    await push("user", "一");
    const second = await push("assistant", "二");
    await push("user", "三");
    const before = loadVnMessages("vs1");
    const removed = loadVnMessagesFrom("vs1", second.id);
    assert.deepEqual(removed.map(m => m.rawContent), ["二", "三"]);
    deleteVnMessagesFrom("vs1", second.id);
    assert.equal(loadVnMessages("vs1").length, 1);
    restoreVnMessages(removed);
    restoreVnMessages(removed);
    assert.deepEqual(loadVnMessages("vs1"), before);
});
