// 等他回的時候刪掉他要回的那幾句：還沒寫完的取消，寫好的留著
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { askedMessageIds, isCauseDeleted } from "../../lib/generation-runs";
import { localFn } from "./helpers/local-fn";

const rows = [{ id: "1", role: "user" }, { id: "2", role: "assistant" }, { id: "3", role: "user" }, { id: "n", role: "system" }, { id: "4", role: "user" }];

test("要回的是最後連著的那幾句；全刪才算，留一句照樣回；他自己開口的沒有起因", () => {
    const asked = askedMessageIds(rows);
    assert.deepEqual(asked.sort(), ["3", "4"]);
    assert.equal(isCauseDeleted(asked, rows.filter(r => r.id !== "4")), false);
    assert.equal(isCauseDeleted(asked, rows.slice(0, 2)), true);
    assert.equal(isCauseDeleted(askedMessageIds(rows.slice(0, 2)), []), false);
    assert.equal(isCauseDeleted(undefined, []), false);
});

test("聊天室：全刪才停；字都收到、正在一則則出現的不丟", () => {
    const run = (left: typeof rows, revealing = false) => {
        let stopped = 0; const pending: boolean[] = [];
        localFn("components/chat/chat-room.tsx", "stopIfCauseDeleted", { session: { id: "s" }, isCauseDeleted, loadChatMessages: () => left, activeGenerationRuns: new Map([["s", { asked: ["3", "4"] }]]), isRevealing: () => revealing, clearStuckGeneration: () => { stopped++; }, setPendingGenerate: (on: boolean) => pending.push(on) })();
        return [stopped, pending];
    };
    assert.deepEqual(run(rows.slice(0, 2)), [1, [false]]);
    assert.deepEqual(run([...rows.slice(0, 2), { id: "5", role: "user" }]), [1, [true]], "她後來又說的那句還按得到生成");
    assert.deepEqual(run(rows.slice(0, 4)), [0, []]);
    assert.deepEqual(run(rows.slice(0, 2), true), [0, []]);
});
