// 小紅書：生成的時候按的讚、刪的筆記、改的設定不會被蓋掉；正文換行寫的不會只剩第一行（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { applyNpcMoreComments, generateXiaohongshuNpcFeed, parseXiaohongshuCharacterActivity, parseXiaohongshuNpcDmReply, parseXiaohongshuNpcFeed, parseXiaohongshuNpcMoreComments, parseXiaohongshuNpcReaction } from "../../lib/xiaohongshu-engine";
import { mergeXiaohongshuGenerated } from "../../lib/xiaohongshu-merge";
import { createDefaultXiaohongshuState, loadXiaohongshuState, saveXiaohongshuState } from "../../lib/xiaohongshu-storage";
import type { XiaohongshuState } from "../../lib/xiaohongshu-types";

const FEED = "#首頁筆記1\n[作者]小河\n[標題]下雨天\n[正文]第一行\n第二行\n\n第三行\n[點贊]1.2萬\n[評論1作者]阿土\n[評論1內容]好美\n#首頁筆記2\n[作者]小山\n[標題]爬山\n[正文]走了三小時";

test("正文直接換行寫：每一行都留著，別的欄位不受影響", () => {
    const [note] = parseXiaohongshuNpcFeed(`好的，以下是內容：\n\`\`\`\n${FEED}\n\`\`\``).homeNotes;
    assert.equal(note.body, "第一行\n第二行\n第三行");
    assert.equal(note.likeCount, 12000);
    assert.equal(note.comments[0].text, "好美");
});

test("生成中按讚、刪筆記、改設定、留言：都算數，生成的也都在", () => {
    const [a, b] = parseXiaohongshuNpcFeed(FEED).homeNotes;
    const base: XiaohongshuState = saveXiaohongshuState({ ...createDefaultXiaohongshuState(), notes: [a, b] });
    const more = applyNpcMoreComments(a, parseXiaohongshuNpcMoreComments("#更多評論\n[評論1作者]路人\n[評論1內容]想去"));
    const [fresh] = parseXiaohongshuNpcFeed(FEED).homeNotes;
    const next: XiaohongshuState = { ...base, notes: [fresh, more, b] };
    const latest: XiaohongshuState = {
        ...base,
        settings: { ...base.settings, sendToCharacterProbability: 77 },
        userInteractions: { ...base.userInteractions, likedNoteIds: [a.id] },
        notes: [{ ...a, liked: true, likeCount: a.likeCount + 1 }],
    };
    const merged = mergeXiaohongshuGenerated(base, next, latest);
    assert.deepEqual(merged.notes.map(note => note.id), [fresh.id, a.id]); // 刪掉的 b 沒有跑回來
    assert.equal(merged.notes[1].liked, true);
    assert.equal(merged.notes[1].likeCount, a.likeCount + 1);
    assert.deepEqual(merged.notes[1].comments.map(comment => comment.text), ["好美", "想去"]);
    assert.equal(merged.notes[1].commentCount, a.commentCount + 1);
    assert.equal(merged.settings.sendToCharacterProbability, 77);
    assert.deepEqual(merged.userInteractions.likedNoteIds, [a.id]);
    // 沒有人動過：等於直接存 next
    assert.deepEqual(mergeXiaohongshuGenerated(base, next, base).notes.map(note => [note.id, note.comments.length]), next.notes.map(note => [note.id, note.comments.length]));
    assert.equal(loadXiaohongshuState().notes.length, 2);
});

test("亂七八糟的回覆：不丟例外、不存空筆記；認不得時只送一次並留原文", async () => {
    for (const raw of ["", "{}", "[1,2", "#", "[正文]", "#首頁筆記1\n[標題", "null", "<html></html>", "#評論1\n[筆記ID]沒有這篇\n[內容]哈"]) {
        assert.ok(parseXiaohongshuNpcFeed(raw));
        assert.ok(parseXiaohongshuNpcReaction(raw, "n"));
        assert.ok(parseXiaohongshuNpcDmReply(raw));
        assert.deepEqual(parseXiaohongshuCharacterActivity(raw, ["n1"]).comments, []);
    }
    newChar();
    for (const bad of ["我不能這樣寫", "", { status: 500 }, { status: 429 }] as const) {
        setModel(() => bad);
        await assert.rejects(generateXiaohongshuNpcFeed(createDefaultXiaohongshuState().settings));
        assert.equal(calls.length, 1);
    }
});
