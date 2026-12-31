// 選「迷離」時開頭那句不要求時間、地點連得起來；其他寫法和舊的夢照原本
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { newChar } from "./helpers/memory-kit";
import { buildDreamStoryMessages, newDreamStory, type DreamStory } from "../../lib/dream-story";
import { DREAM_STYLE_FOCUS, type DreamStyle } from "../../lib/style-texts";

const FULL = "時間、地點和前後的動作要連得起來。", LOOSE = "前後的動作要連得起來。", BAN = "禁止沒有交代就跳到別的時間地點";
const send = (style: DreamStyle | undefined, oddness: DreamStory["oddness"]) => {
    const story = { ...newDreamStory(newChar().id, "", style), oddness, style } as DreamStory;
    const messages = buildDreamStoryMessages({ name: "阿澈", userName: "小滿", realWorld: "" } as never, story, { kind: "start" });
    return messages.map(m => m.content).join("\n");
};

test("三種寫法各配三種夢和舊的夢：只有迷離不送「時間、地點和」", () => {
    for (const oddness of ["plain", "one", "wild", undefined] as const) for (const style of ["inner", "action", "hazy", undefined] as const) {
        const sent = send(style, oddness), first = sent.split("\n")[0], where = `${style}/${oddness}`;
        assert.ok(first.includes(LOOSE), where);
        assert.equal(first.includes(FULL), style !== "hazy" && oddness !== "wild" && oddness !== undefined, where);
        if (style === "hazy") assert.ok(sent.includes(DREAM_STYLE_FOCUS.hazy.split("{{")[0].slice(0, 30)), where);
    }
});

test("迷離：寫法文字不動，接著寫時照樣禁止沒有交代就跳走", () => {
    const next = (style: DreamStyle, oddness: DreamStory["oddness"]) => {
        const story = { ...newDreamStory(newChar().id, "", style), oddness, turns: [{ id: "t", role: "char", text: "船靠了岸。", at: 1 }] } as unknown as DreamStory;
        return buildDreamStoryMessages({ name: "阿澈", userName: "小滿", realWorld: "" } as never, story, { kind: "user", text: "我走上岸。" } as never).map(m => m.content).join("\n");
    };
    assert.ok(next("hazy", "wild").includes(BAN));
    assert.ok(next("hazy", "plain").includes(DREAM_STYLE_FOCUS.hazy.split("{{")[0].slice(0, 30)));
});

test("迷離最後補的那句：只有選迷離、只在最後一則、只送一次；醒來不送", () => {
    const LINE = "每一段的寫法和長短不要一樣，感想混在動作裡，不要每段停下來講。", count = (text: string) => text.split(LINE).length - 1;
    for (const style of ["inner", "action", "hazy", undefined] as const) for (const step of [{ kind: "user", text: "我走上岸。" }, { kind: "continue" }, { kind: "wake" }] as const) {
        const story = { ...newDreamStory(newChar().id, "", style), turns: [{ id: "t", role: "char", text: "船靠了岸。", at: 1 }] } as unknown as DreamStory;
        const sent = buildDreamStoryMessages({ name: "阿澈", userName: "小滿", realWorld: "" } as never, story, step as never).map(m => String(m.content)), want = style === "hazy" && step.kind !== "wake" ? 1 : 0;
        assert.equal(count(sent.at(-1)!), want, `${style} ${step.kind}`);
        assert.equal(count(sent.join("\n")), want, `${style} ${step.kind}`);
    }
});
