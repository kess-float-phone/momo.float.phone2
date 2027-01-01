// 聊天資訊的「隱藏思維鏈」開關是照旁邊那列的名字找位置插進去的：那列改名，開關就會不見
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CSS_LABELS } from "../../components/chat-reasoning-visibility-controller";

test("P274 「隱藏思維鏈」找的那一列，名字跟聊天資訊頁上寫的一樣", () => {
    const labels = [...readFileSync("components/chat/chat-settings-panel.tsx", "utf8").matchAll(/(?:className="menu-label">|label=")([^<{"]*CSS[^<{"]*)[<"]/g)].map(hit => hit[1].trim());
    assert.equal(labels.filter(label => CSS_LABELS.includes(label)).length, 1);
});
