// 群聊來電按拒接：不叫模型、不留失敗那行，通話紀錄留著；私聊拒接和真的沒回成照舊
import { calls, newChar, setModel } from "./helpers/memory-kit";
import { localFn } from "./helpers/local-fn";
import { mountFile } from "./helpers/mount-file";
import test from "node:test";
import assert from "node:assert/strict";
import * as chat from "../../lib/chat-storage";
import { isCallCancelMarker } from "../../lib/call-marker";
import { replyToDeclinedCall } from "../../lib/declined-call-reply";

const DOWN = { status: 429 };
const texts = (sid: string) => chat.loadChatMessages(sid).map(m => m.content);
const events: string[] = [];
(globalThis as { window?: unknown }).window = { dispatchEvent: (e: { type: string }) => { events.push(e.type); return true; }, addEventListener() {}, removeEventListener() {} };

test("桌面橫幅拒接群聊來電：模型 0 次、沒有失敗那行、紀錄還在、開著的聊天室會重讀", async () => {
    const { id } = newChar(), sid = "g-desk";
    chat.saveChatSessions([...chat.loadChatSessions(), { id: sid, contactId: sid, isGroup: true, participantIds: [id], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
    for (const label of ["語音通話", "視訊通話"]) chat.pushChatMessage({ sessionId: sid, role: "user", content: `[我拒絕了${label}]` });
    setModel(() => DOWN); events.length = 0;
    await replyToDeclinedCall(sid);
    assert.equal(calls.length, 0);
    assert.deepEqual(texts(sid), ["[我拒絕了語音通話]", "[我拒絕了視訊通話]"]);
    assert.deepEqual(events, ["chat-messages-updated"]);
});

test("私聊拒接照舊叫一次模型；沒回成照舊留那一行", async () => {
    const { sid } = newChar();
    chat.pushChatMessage({ sessionId: sid, role: "user", content: "[我拒絕了語音通話]" });
    setModel(() => "好吧"); await replyToDeclinedCall(sid);
    assert.equal(calls.length, 1); assert.equal(texts(sid).at(-1), "好吧");
    setModel(() => DOWN); await replyToDeclinedCall(sid);
    assert.match(texts(sid).at(-1)!, /^⚠️ 回覆失敗：/);
});

function press(type: "voice" | "video", button: "ui-call-btn-danger" | "ui-call-btn-success") {
    const wrote: string[] = [], ended: unknown[] = [];
    const view = mountFile("components/chat/group-call-screen.tsx", "GroupCallScreen", {
        "@/lib/chat-storage": { loadChatMessages: () => [], pushChatMessage: (m: { content: string }) => { wrote.push(m.content); return { ...m, id: "m" }; }, resolveChatUserAvatar: () => null },
        "@/lib/settings-storage": { resolveUserIdentity: () => ({ name: "小晴" }) },
        "./voice-input-platform": { isIOSDevice: () => false, isAndroidBrowser: () => false },
        "./use-hold-to-talk": { useHoldToTalk: () => ({ recState: "idle", pressHandlers: {} }) },
        "@/lib/stt-cloud": { isCallRecordingSupported: () => false },
    }, { window: {}, navigator: {}, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {} });
    const nodes = view.render({ session: { id: "g", contactId: "g" }, characters: [{ id: "a", name: "甲" }], type, initiator: "character", initiatorName: "甲", onEnd: (declined?: boolean) => ended.push(declined) });
    nodes.find(n => String(n.props.className).includes(button))!.props.onClick();
    return { wrote, ended };
}

test("群通話畫面按拒接：紀錄照寫，告訴聊天室這通是拒接；接聽不結束", () => {
    for (const [type, label] of [["voice", "語音通話"], ["video", "視訊通話"]] as const) {
        const declined = press(type, "ui-call-btn-danger");
        assert.equal(declined.wrote.at(-1), `[我拒絕了群${label}]`);
        assert.deepEqual(declined.ended, [true]);
        assert.deepEqual(press(type, "ui-call-btn-success").ended, []);
    }
});

test("聊天室收通話畫面：拒接、沒接通就取消不送回覆，掛斷照舊送一次", () => {
    let replies = 0, synced = 0, hidden = 0, last = "[我結束通話了群語音通話](時長 00:03)";
    const back = localFn("components/chat/chat-room.tsx", "returnFromCall", {
        setCallMinimized() {}, needsInitialScrollRef: {}, prevMsgCountRef: {}, syncMessagesFromStorage: () => { synced += 1; }, triggerReply: () => { replies += 1; },
        session: { id: "s" }, isCallCancelMarker, loadChatMessages: () => [{ content: last }],
    });
    back(() => { hidden += 1; }, true);
    assert.deepEqual([replies, synced, hidden], [0, 1, 1]);
    back(() => {}); back(() => {}, false);
    assert.equal(replies, 2);
    last = "[我取消了群語音通話]"; back(() => {});
    assert.equal(replies, 2);
});
