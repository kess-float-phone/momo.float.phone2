// 私聊刪除：只刪確認過的那些；刪掉的聊天室不會被等到的回覆又寫回來
import { calls, newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import * as storage from "../../lib/chat-storage";
import { DELETED_PREVIEW } from "../../lib/chat-line-notes";
import { removeChatSessionCompletely } from "../../lib/chat-session-remove";
import { parseAndSaveResponse } from "../../lib/follow-up-service";
import { chatDb } from "../../lib/chat-db";
import { localFn } from "./helpers/local-fn";

for (const table of [chatDb.messages, chatDb.sessions]) Object.assign(table, { bulkDelete: async () => undefined, delete: async () => undefined, bulkPut: async () => undefined, where: () => ({ equals: () => ({ delete: async () => 0 }) }) });
const ROOM = "components/chat/chat-room.tsx";
const say = (sessionId: string, content: string, over: Partial<storage.ChatMessage> = {}) => storage.pushChatMessage({ sessionId, role: "user", content, ...over });
const texts = (sid: string) => storage.loadChatMessages(sid).map(m => m.content);

test("刪除以下：等雲端的時候又傳來的留著；確認時列出的（含同一次工具的紀錄）都刪掉", async () => {
    const { sid } = newChar();
    say(sid, "留著");
    say(sid, "", { role: "assistant", toolExecutionId: "t1" });
    const from = say(sid, "刪我", { role: "assistant", toolExecutionId: "t1" });
    let release = () => {}, told: storage.ChatMessage[] = [];
    const gate = new Promise<void>(resolve => { release = resolve; });
    let done: Promise<void> | undefined;
    localFn(ROOM, "runDeleteMessagesFrom", {
        ...storage, session: { id: sid }, syncMessagesFromStorage() {}, stopIfCauseDeleted() {}, returnDeletedMoney() {}, forgetRelated: async () => {},
        deleteWeixinCloudBeforeLocal: (rows: storage.ChatMessage[], local: () => Promise<void>) => { told = rows; done = gate.then(local); return done; },
    })(from.id);
    say(sid, "新到");
    release(); await done;
    assert.deepEqual(told.map(m => m.content), ["刪我"]);
    assert.deepEqual(texts(sid), ["留著", "新到"]);
});

test("多選：通話前後各選一則，不會連整段通話一起刪；中間真的看不到的紀錄照樣一起刪", () => {
    const { sid } = newChar();
    const pick = (rows: storage.ChatMessage[], left: storage.ChatMessage, right: storage.ChatMessage, inCall: storage.ChatMessage[], hearts: storage.ChatMessage[]) => localFn(ROOM, { has: "if (selectedMessageIds.size === 0) return [];" }, {
        ...storage, session: { id: sid }, selectedMessageIds: new Set([left.id, right.id]), visibleSelectableMessageIds: [left.id, right.id],
        projectedMessages: rows, callHearts: { beside: new Map([["call", hearts]]) }, voiceCallGroups: { memberSet: new Set(inCall.map(m => rows.indexOf(m))) },
    })() as string[];
    const left = say(sid, "前");
    // 放到膠囊旁邊的愛心看得到，一樣不跟著刪
    const heart = say(sid, "", { role: "assistant", innerMonologue: "想聽聽聲音" });
    const call = [say(sid, "[我發起了語音通話]", { role: "system" }), say(sid, "通話裡說的"), say(sid, "[我結束通話了語音通話]", { role: "system" })];
    const hidden = say(sid, "", { role: "assistant", mediaType: "tool_call" });
    const right = say(sid, "後");
    assert.deepEqual(new Set(pick(storage.loadChatMessages(sid), left, right, call, [heart])), new Set([left.id, right.id, hidden.id]));
});

test("聊天室刪掉後才等到的回覆：不寫回來、不跳來電、不去生圖，也不會讓聊天室又出現", async () => {
    const { sid } = newChar();
    const other = newChar();
    storage.saveChatSessions([...storage.loadChatSessions(), { id: sid, contactId: other.id, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
    say(sid, "在嗎");
    removeChatSessionCompletely(sid);
    const events: string[] = [];
    const note = (e: Event) => { events.push(e.type); };
    for (const name of ["ai-call-trigger", "followup-message-saved"]) window.addEventListener(name, note);
    let ended = 0;
    calls.length = 0;
    for (const silent of [true, false]) {
        const result = await parseAndSaveResponse("回來了\n\n[圖片:海邊]\n\n[語音通話]", sid, 0, undefined, [], { silent, kept: { saved: true, end: () => { ended += 1; } } });
        assert.equal(result.hasVisible, false);
    }
    for (const name of ["ai-call-trigger", "followup-message-saved"]) window.removeEventListener(name, note);
    assert.deepEqual([texts(sid), events, ended, calls.length], [[], [], 2, 0]);
    assert.ok(!storage.loadChatSessions().some(s => s.id === sid));
});

test("只刪一則：引用它的訊息也不再留著原文（跟一次刪好幾則一樣）", () => {
    const { sid } = newChar();
    const first = say(sid, "這句我想刪掉");
    const reply = say(sid, "回覆", { mediaType: "quote", mediaData: { quoteMessageId: first.id, quotePreview: first.content } });
    storage.deleteChatMessage(first.id);
    assert.equal(storage.loadChatMessages(sid).find(m => m.id === reply.id)?.mediaData?.quotePreview, DELETED_PREVIEW);
});
