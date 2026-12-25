import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { isStoryFailureNotice, storyRetryMessageId } from "../../lib/story-failure";
import { joinVnEdit, splitVnEdit } from "../../lib/vn-edit";
import { packageMultiActions, packageUserInput, parseVnResponse } from "../../lib/vn-parser";
import { loadDiaryEntryFontScale, saveDiaryEntryFontScale } from "../../lib/diary-entry-storage";

const row = (id: string, role: "user" | "assistant" | "system", rawContent = "x") => ({ id, role, rawContent });

test("劇情失敗：重試的是使用者最後寫的那段；小手機聊天不算失敗", () => {
    assert.equal(storyRetryMessageId([row("u", "user"), row("e", "system")]), "u");
    assert.equal(storyRetryMessageId([row("u", "user"), row("e1", "system"), row("e2", "system")]), "u");
    assert.equal(storyRetryMessageId([row("u", "user"), row("a", "assistant"), row("e", "system")]), null);
    assert.equal(storyRetryMessageId([row("u", "user")]), null);
    assert.equal(isStoryFailureNotice(row("p", "system", "【線上聊天 · 12/25】\n我：嗨")), false);
});

const RAW = `<content><scene bg="河堤" sprite="笑">風從河面吹過來 &amp; 停了。</scene>
<scene bg="橋"></scene>
<scene>周遠|"妳怎麼知道？"</scene>
<options>"好啊"|"先說"</options></content>`;

test("漫卷編輯：只露出字，沒改就一字不差", () => {
    assert.deepEqual(splitVnEdit(RAW), [{ text: "風從河面吹過來 & 停了。" }, { speaker: "周遠", text: "妳怎麼知道？" }]);
    assert.equal(joinVnEdit(RAW, splitVnEdit(RAW).map(part => part.text)), RAW);
});

test("漫卷編輯：改字後標籤、場景、立繪、選項都還在", () => {
    const next = joinVnEdit(RAW, ["雨 < 風", "走吧\n快點"]);
    const parsed = parseVnResponse(next);
    assert.deepEqual(parsed.frames.map(f => [f.bg, f.sprite, f.speaker, f.text]), [
        ["河堤", "笑", undefined, "雨 < 風"], ["橋", "笑", undefined, ""], ["橋", "笑", "周遠", "走吧 快點"],
    ]);
    assert.deepEqual(parsed.options?.choices, ["好啊", "先說"]);
    assert.deepEqual(parseVnResponse(joinVnEdit(RAW, ["", "嗯"])).frames.filter(f => f.text).map(f => f.text), ["嗯"]);
});

test("漫卷編輯：自己送出的訊息也能還原；認不出格式就交回原文", () => {
    const mine = packageMultiActions([{ type: "dialogue", text: "你在等誰？" }, { type: "scene_switch", text: "橋" }, { type: "narration", text: "坐下" }], "我");
    assert.deepEqual(splitVnEdit(mine), [{ speaker: "我", text: "你在等誰？" }, { text: "坐下" }]);
    assert.equal(joinVnEdit(packageUserInput("甲", "dialogue"), ["乙"]), packageUserInput("乙", "dialogue"));
    assert.deepEqual(splitVnEdit("沒有標籤的一段話"), []);
});

test("日記字級：沒調過是 100%，調過的照存的", () => {
    assert.equal(loadDiaryEntryFontScale(), 1);
    saveDiaryEntryFontScale(0.85);
    assert.equal(loadDiaryEntryFontScale(), 0.85);
    saveDiaryEntryFontScale(1);
    assert.equal(loadDiaryEntryFontScale(), 1);
});
