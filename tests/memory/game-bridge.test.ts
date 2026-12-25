// 遊戲：等模型的時間要比引擎的逾時長，不然錢花了、寫好的內容卻被丟掉
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { gameBridgeTimeoutMs } from "../../lib/app-call-limiter";
import { DOUDIZHU_GAME_HTML } from "../../lib/game-builtin-html";

test("呼叫模型等得比引擎的 500 秒久，其他動作照舊 45 秒", () => {
    assert.ok(gameBridgeTimeoutMs("callLLM") > 500_000);
    assert.ok(gameBridgeTimeoutMs("callGlobalLLM") > 500_000);
    assert.equal(gameBridgeTimeoutMs("loadGame"), 45_000);
});

test("鬥地主：出牌編號回成字串也算數", () => {
    const line = /choice=typeof j\.choice.*?;/.exec(DOUDIZHU_GAME_HTML)?.[0] ?? "";
    const pick = (j: unknown) => new Function("j", `let choice=null;${line}return choice;`)(j);
    assert.equal(pick({ choice: "2" }), 2);
    assert.equal(pick({ choice: 0 }), 0);
    assert.equal(pick({ choice: "" }), "");
});
