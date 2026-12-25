// 遊戲玩到一半離開：已經送出去的那次收完，不多叫、不重送
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {
    createGameCallDesk, GAME_CALL_MAX_MS, GAME_HELD_MAX_MS, GAME_HELD_SETTLE_MS, GAME_PAUSE_JS,
    gameActionAllowedWhileAway, heldGamesToDrop, isAcknowledgedGameFailure, type GameCallControl,
} from "../../lib/game-leave";
import { DOUDIZHU_GAME_HTML, TRUTH_OR_DARE_GAME_HTML } from "../../lib/game-builtin-html";

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

/** 假模型：每次叫都記下來，由測試決定何時送出、回覆或失敗 */
function fakeModel() {
    const calls: { control: GameCallControl; ok: (text: string) => void; bad: (error: Error) => void }[] = [];
    const task = (control: GameCallControl) => new Promise<string>((ok, bad) => { calls.push({ control, ok, bad }); });
    return { calls, task };
}

test("離開時已經送出去的收得到結果；接著要叫的停到回來才送", async () => {
    const desk = createGameCallDesk();
    const { calls, task } = fakeModel();
    const first = desk.run(task);
    calls[0].control.markSent();
    assert.equal(desk.leave(), true);
    calls[0].ok("出牌");
    assert.equal(await first, "出牌");
    assert.equal(desk.isWriting(), false);
    const second = desk.run(task);
    await tick();
    assert.equal(calls.length, 1, "不在的時候不能再叫模型");
    desk.comeBack();
    assert.equal(calls.length, 2);
    calls[1].ok("下一手");
    assert.equal(await second, "下一手");
});

test("還沒送出去就離開：取消，不留著", async () => {
    const desk = createGameCallDesk();
    const { calls, task } = fakeModel();
    void desk.run(task);
    assert.equal(desk.leave(), false);
    assert.equal(calls[0].control.signal.aborted, true);
    calls[0].control.markSent();
    assert.equal(desk.isWriting(), false, "取消之後才說送出不算");
});

test("一個送出、一個還在準備：準備中的退回去停著，回來才做", async () => {
    const desk = createGameCallDesk();
    const { calls, task } = fakeModel();
    const sent = desk.run(task);
    calls[0].control.markSent();
    const waiting = desk.run(task);
    assert.equal(desk.leave(), true);
    assert.equal(calls[1].control.signal.aborted, true);
    calls[1].bad(new Error("aborted"));
    calls[0].ok("a");
    assert.equal(await sent, "a");
    assert.deepEqual(desk.failures(), []);
    desk.comeBack();
    calls[2].ok("b");
    assert.equal(await waiting, "b");
});

test("不在的時候失敗：先留著原因，按重試才再送一次", async () => {
    const desk = createGameCallDesk();
    const { calls, task } = fakeModel();
    let rearmed = 0;
    const result = desk.run(task, () => { rearmed += 1; });
    calls[0].control.markSent();
    desk.leave();
    calls[0].bad(new Error("額度用完"));
    await tick();
    assert.deepEqual(desk.failures(), ["額度用完"]);
    desk.comeBack();
    assert.equal(calls.length, 1, "回來不會自動重送");
    desk.retryFailed();
    assert.equal(calls.length, 2);
    assert.equal(rearmed, 1);
    calls[1].ok("好了");
    assert.equal(await result, "好了");
});

test("不重試：遊戲收到失敗，而且不用再跳一次原因；人在的時候失敗照舊馬上告訴遊戲", async () => {
    const desk = createGameCallDesk();
    const { calls, task } = fakeModel();
    const left = desk.run(task);
    calls[0].control.markSent();
    desk.leave();
    calls[0].bad(new Error("x"));
    await tick();
    desk.comeBack();
    desk.acceptFailed();
    await assert.rejects(left, error => isAcknowledgedGameFailure(error));
    const here = desk.run(task);
    calls[1].bad(new Error("y"));
    await assert.rejects(here, error => !isAcknowledgedGameFailure(error));
});

test("寫超過上限當作失敗，晚到的結果不算", async () => {
    let now = 0;
    const desk = createGameCallDesk(() => {}, () => now);
    const { calls, task } = fakeModel();
    void desk.run(task);
    calls[0].control.markSent();
    desk.leave();
    now = GAME_CALL_MAX_MS - 1;
    desk.expire();
    assert.equal(desk.isWriting(), true);
    now = GAME_CALL_MAX_MS;
    desk.expire();
    assert.equal(desk.isWriting(), false);
    calls[0].ok("太晚了");
    await tick();
    assert.equal(desk.failures().length, 1);
});

test("收掉以後：結果不理、新的不叫", async () => {
    const desk = createGameCallDesk();
    const { calls, task } = fakeModel();
    let got = false;
    void desk.run(task).then(() => { got = true; });
    calls[0].control.markSent();
    desk.leave();
    desk.close();
    calls[0].ok("a");
    void desk.run(task);
    await tick();
    assert.equal(got, false);
    assert.equal(calls.length, 1);
});

test("不在的時候只能存讀檔這類，叫模型、讀角色包、連線房間都要等", () => {
    for (const action of ["saveGame", "loadGame", "recordGameEvent", "cloud.put"]) assert.equal(gameActionAllowedWhileAway(action), true);
    for (const action of ["callLLM", "callGlobalLLM", "getRolePackage", "submitRoleAssignments", "room.send"]) assert.equal(gameActionAllowedWhileAway(action), false);
});

test("藏著的局：還在寫的不收；寫完只留最近一局，最多半小時", () => {
    const now = 10_000_000;
    const held = [
        { key: "writing", writing: true, settledAt: 0 },
        { key: "older", writing: false, settledAt: now - GAME_HELD_SETTLE_MS },
        { key: "latest", writing: false, settledAt: now - 1000 },
    ];
    assert.deepEqual(heldGamesToDrop(held, now), ["older"]);
    assert.deepEqual(heldGamesToDrop([held[1]], now), []);
    assert.deepEqual(heldGamesToDrop([{ key: "old", writing: false, settledAt: now - GAME_HELD_MAX_MS }], now), ["old"]);
});

test("停住：計時從剩下的時間接著走，停著的時候清掉也算數", async () => {
    const frames: ((time: number) => void)[] = [];
    const W = {
        setTimeout: (cb: () => void, ms: number) => setTimeout(cb, ms),
        clearTimeout: (id: never) => clearTimeout(id),
        setInterval: (cb: () => void, ms: number) => setInterval(cb, ms),
        clearInterval: (id: never) => clearInterval(id),
        requestAnimationFrame: (cb: (time: number) => void) => frames.push(cb),
        cancelAnimationFrame: (id: number) => { delete frames[id - 1]; },
    } as unknown as { setTimeout: (cb: unknown, ms?: number, ...args: unknown[]) => number; clearTimeout: (id: number) => void; setInterval: (cb: () => void, ms: number) => number; requestAnimationFrame: (cb: () => void) => number };
    const setPaused = new Function("window", `${GAME_PAUSE_JS}; return setPaused;`)(W) as (paused: boolean) => void;
    const log: string[] = [];
    const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    W.setTimeout((word: string) => log.push(word), 20, "a");
    const every = W.setInterval(() => log.push("i"), 10);
    W.requestAnimationFrame(() => log.push("f"));
    setPaused(true);
    W.setTimeout(() => log.push("b"), 0);
    const dropped = W.setTimeout(() => log.push("x"), 0);
    W.clearTimeout(dropped);
    await wait(60);
    assert.deepEqual(log, []);
    assert.equal(frames.filter(Boolean).length, 0);
    setPaused(false);
    W.clearTimeout(every);
    assert.equal(frames.filter(Boolean).length, 1);
    await wait(60);
    assert.deepEqual(log, ["b", "a"]);
});

test("鬥地主讀檔：剛出過牌的那位不會再出一次", () => {
    const line = /if\(G\.lastMove\) G\.turn=\(G\.turn\+1\)%3;/.exec(DOUDIZHU_GAME_HTML)?.[0] ?? "";
    const next = (G: { lastMove: unknown; turn: number }) => new Function("G", `${line}return G.turn;`)(G);
    assert.equal(next({ lastMove: { type: "single" }, turn: 2 }), 0);
    assert.equal(next({ lastMove: null, turn: 1 }), 1, "剛發完牌、還沒人出過");
});

test("真心話大冒險：寫好的題目、回答、接話都進存檔", () => {
    assert.match(TRUTH_OR_DARE_GAME_HTML, /pending:S\.pending, v:1/);
    assert.equal(TRUTH_OR_DARE_GAME_HTML.split("persist();").length - 1 >= 8, true);
    for (const html of [DOUDIZHU_GAME_HTML, TRUTH_OR_DARE_GAME_HTML]) {
        for (const [, code] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new Function(code));
    }
});
