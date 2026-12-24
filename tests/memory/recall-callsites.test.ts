import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// 這些 App 的長期記憶要逐則／逐件查（點名、日期、標籤加分），不能只丟一段文字
const SITES: Array<[string, RegExp]> = [
    ["lib/dwelling-engine.ts", /\{ events: recallEvents \}/],
    ["lib/calendar-engine.ts", /\{ events: prepared\.recallEvents \}/],
    ["lib/game-engine.ts", /\{ events: shortTerm\.recallEvents \}/],
    ["lib/dream-theatre.ts", /\{ history: recallHistory/],
    ["lib/story-engine.ts", /\{ events: historyMessages\.slice\(-6\)/],
    ["lib/vn-engine.ts", /\{ events: historyMessages\.slice\(-6\)/],
    ["lib/cocreate-engine.ts", /\{ events: history\.slice\(-6\)/],
    ["lib/map-rpg-engine.ts", /\{ history: pastHistory \}/],
    ["lib/black-market-scene-engine.ts", /\{ history \}/],
];

test("各 App 的記憶查法不退回只丟一段文字", () => {
    for (const [file, pattern] of SITES) {
        assert.match(readFileSync(file, "utf8"), pattern, file);
    }
});
