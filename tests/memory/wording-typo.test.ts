// 錯字「輪迴復」改「輪回覆」：沒改過的舊副本讀取時跟著新版走，也不會被當成改過；她改過的原樣保留。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_PRESET_VERSION, createBuiltinPreset } from "../../lib/builtin-preset";
import { adaptPresetFactoryText, TURN_TYPO_FIXED_LINES } from "../../lib/preset-factory-compat";
import { DEFAULT_CHAT_BILINGUAL_PROMPT, normalizeStoredBilingualPrompt } from "../../lib/bilingual-prompt-defaults";

const old = (text: string) => text.split("輪回覆").join("輪迴復");
const fixed = createBuiltinPreset().prompts.filter(p => p.content.includes("輪回覆"));

test("出廠內容沒有錯字，相容表和出廠原文逐行對得上", () => {
    const lines = new Set(createBuiltinPreset().prompts.flatMap(p => p.content.split("\n")));
    assert.ok([...lines].every(line => !line.includes("輪迴復")));
    for (const line of TURN_TYPO_FIXED_LINES) assert.ok(lines.has(line), line.slice(0, 40));
    assert.deepEqual([...lines].filter(line => line.includes("輪回覆")).filter(line => !TURN_TYPO_FIXED_LINES.includes(line)), []);
});

test("沒改過的舊預設副本組裝時換成新字；不升版，所以不會整份重寫", () => {
    assert.ok(fixed.length > 0);
    for (const prompt of fixed) assert.equal(adaptPresetFactoryText(old(prompt.content)), adaptPresetFactoryText(prompt.content), prompt.identifier);
    assert.equal(BUILTIN_PRESET_VERSION, 266);
});

test("她改過的那行連錯字一起保留，同一則裡沒改的行照樣換", () => {
    const line = old(TURN_TYPO_FIXED_LINES[0]);
    const mine = `${line}，但我想要慢一點`;
    assert.equal(adaptPresetFactoryText(`${mine}\n${old(TURN_TYPO_FIXED_LINES[1])}`), `${mine}\n${TURN_TYPO_FIXED_LINES[1]}`);
    assert.equal(adaptPresetFactoryText("我自己寫的：每輪迴復都要短"), "我自己寫的：每輪迴復都要短");
});

test("雙語提示詞：舊出廠版（含更早的簡體譯文版）視為預設，改過的不動", () => {
    const fresh = DEFAULT_CHAT_BILINGUAL_PROMPT;
    const simplified = (text: string) => text.split("繁體中文").join("簡體中文");
    for (const stored of [fresh, old(fresh), simplified(fresh), old(simplified(fresh))]) assert.equal(normalizeStoredBilingualPrompt(stored, fresh), fresh);
    const mine = `${old(fresh)}\n- 譯文短一點`;
    assert.equal(normalizeStoredBilingualPrompt(mine, fresh), mine);
});
