import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { addsDiaryTimerCalls, applyDiaryTimerPatch, describeDiaryTimerCalls, planDiaryTimer, resolveDiaryTimerIds } from "../../lib/diary-entry-timer-plan";
import type { DiaryEntryTimerSettings } from "../../lib/diary-entry-types";

const H = 3600_000;
const NOW = Date.parse("2026-12-25T12:00:00.000Z");
const ago = (hours: number) => new Date(NOW - hours * H).toISOString();
const ALL = ["a", "b", "c"];
const make = (patch: Partial<DiaryEntryTimerSettings> = {}): DiaryEntryTimerSettings =>
    ({ enabled: false, intervalHours: 24, characterIds: [], lastRunAtByCharacter: {}, ...patch });

test("開啟當下不寫，第一個間隔到了才寫；沒選的角色不會寫", () => {
    const on = applyDiaryTimerPatch(make({ lastRunAtByCharacter: { a: ago(500) } }), { enabled: true, characterIds: ["a", "b"] }, ALL, NOW);
    assert.deepEqual(planDiaryTimer(on, ALL, NOW), { due: [], unstarted: [] });
    assert.deepEqual(planDiaryTimer(on, ALL, NOW + 24 * H - 1).due, []);
    assert.deepEqual(planDiaryTimer(on, ALL, NOW + 24 * H).due, ["a", "b"]);
});

test("已開著的舊設定照原本排程：沒選角色＝全部，沒計時過的只開始計時", () => {
    const old = make({ enabled: true, lastRunAtByCharacter: { a: ago(25), b: ago(3) } });
    assert.deepEqual(planDiaryTimer(old, ALL, NOW), { due: ["a"], unstarted: ["c"] });
    assert.deepEqual(planDiaryTimer({ ...old, enabled: false }, ALL, NOW), { due: [], unstarted: [] });
});

test("加角色、縮短間隔都不會立刻寫；沒受影響的人維持原本時間", () => {
    const on = make({ enabled: true, characterIds: ["a", "b"], lastRunAtByCharacter: { a: ago(10), b: ago(2), c: ago(99) } });
    const added = applyDiaryTimerPatch(on, { characterIds: ALL }, ALL, NOW);
    assert.deepEqual(planDiaryTimer(added, ALL, NOW).due, []);
    assert.equal(added.lastRunAtByCharacter.a, ago(10));
    const shorter = applyDiaryTimerPatch(on, { intervalHours: 6 }, ALL, NOW);
    assert.deepEqual(planDiaryTimer(shorter, ALL, NOW).due, []);
    assert.equal(shorter.lastRunAtByCharacter.a, ago(0));
    assert.equal(shorter.lastRunAtByCharacter.b, ago(2));
});

test("原本就到期的人，改設定不會把他這次往後延", () => {
    const on = make({ enabled: true, characterIds: ["a", "b"], lastRunAtByCharacter: { a: ago(30), b: ago(2) } });
    assert.deepEqual(planDiaryTimer(applyDiaryTimerPatch(on, { characterIds: ["a"] }, ALL, NOW), ALL, NOW).due, ["a"]);
});

test("只有會增加呼叫的變更要確認", () => {
    const on = make({ enabled: true, characterIds: ["a", "b"] });
    assert.equal(addsDiaryTimerCalls(make(), { enabled: true, characterIds: ["a"] }, ALL), true);
    assert.equal(addsDiaryTimerCalls(on, { characterIds: ALL }, ALL), true);
    assert.equal(addsDiaryTimerCalls(on, { intervalHours: 12 }, ALL), true);
    assert.equal(addsDiaryTimerCalls(on, { characterIds: ["a"] }, ALL), false);
    assert.equal(addsDiaryTimerCalls(on, { intervalHours: 48 }, ALL), false);
    assert.equal(addsDiaryTimerCalls(on, { enabled: false }, ALL), false);
    assert.equal(addsDiaryTimerCalls(make(), { intervalHours: 1, characterIds: ALL }, ALL), false);
    // 舊設定的「全部」取消其中一位，剩下的不算增加
    assert.equal(addsDiaryTimerCalls(make({ enabled: true }), { characterIds: ["a", "b"] }, ALL), false);
});

test("次數說明、已刪除的角色不算", () => {
    assert.equal(describeDiaryTimerCalls(24, 2), "每 24 小時一次、2 位角色，每次呼叫模型 2 次（一天約 2 次）");
    assert.match(describeDiaryTimerCalls(6, 3), /一天約 12 次/);
    assert.match(describeDiaryTimerCalls(72, 1), /30 天約 10 次/);
    assert.deepEqual(resolveDiaryTimerIds(make({ characterIds: ["a", "gone", "a"] }), ALL), ["a"]);
});
