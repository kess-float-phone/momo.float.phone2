import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { deleteVnMessagesFrom, loadVnMessages, loadVnMessagesFrom, pushVnMessage, restoreVnMessages } from "../../lib/vn-storage";
import { closeVnMarkup, parseVnResponse } from "../../lib/vn-parser";
import { splitVnEdit } from "../../lib/vn-edit";
import { generateVnCompletion } from "../../lib/vn-engine";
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

test("寫到一半被截斷：最後那一幕留得住，補上標籤後也能照常編輯", () => {
    const cut = `<content>\n<scene bg="海邊">阿澈|"走吧"</scene>\n<scene>風很大，他把外套脫下來`;
    const closed = closeVnMarkup(cut);
    assert.deepEqual(parseVnResponse(closed).frames.map(f => f.text), ["走吧", "風很大，他把外套脫下來"]);
    assert.equal(splitVnEdit(closed).length, 2);
    assert.deepEqual(parseVnResponse(closeVnMarkup("<content><scene>只有一幕 <sce")).frames.map(f => f.text), ["只有一幕"]);
    // 中間漏收尾、後面接選項
    const missing = parseVnResponse(closeVnMarkup(`<content><scene>一<scene>二<options>"走"|"留"</options></content>`));
    assert.deepEqual(missing.frames.map(f => f.text), ["一", "二"]);
    assert.deepEqual(missing.options?.choices, ["走", "留"]);
    // 完整的回覆一個字都不動
    const whole = `<content>\n<scene bg="海邊">阿澈|"走吧"</scene>\n<scene>他笑了 5 < 6</scene>\n<options>"好"</options>\n</content>`;
    assert.equal(closeVnMarkup(whole), whole);
    assert.equal(closeVnMarkup("沒有標籤的一段話。"), "沒有標籤的一段話。");
});

test("只有空標籤、空白、錯誤：丟出原因，只送一次，不存空的一段", async () => {
    const { id } = newChar();
    for (const bad of ["<content></content>", "<think>想</think>", "", { status: 500 }] as const) {
        setModel(() => bad);
        await assert.rejects(generateVnCompletion(id, []));
        assert.equal(calls.length, 1);
    }
    setModel(() => ({ truncated: "<content><scene>雨停了" }));
    const result = await generateVnCompletion(id, []);
    assert.deepEqual(result.frames.map(f => f.text), ["雨停了"]);
});
