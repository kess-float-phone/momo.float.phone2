import assert from "node:assert/strict";
import test from "node:test";
import { stripInnerTags } from "../../lib/hidden-blocks";
import { kvSet } from "../../lib/kv-db";
import { findMemorySticker, splitStickerTags, withOldInnerThoughts, withoutStickerTags } from "../../lib/memory-timeline-text";
import type { NativeTimelineEntry } from "../../lib/short-term-assembler";

test("記憶庫：內心的標籤拿掉，字留著", () => {
    assert.equal(stripInnerTags("[內心]有點累了。[/內心]\n早點睡"), "有點累了。\n早點睡");
    assert.equal(stripInnerTags("[內心]\n有點累了。\n[/內心]\n早點睡"), "有點累了。\n早點睡");
    assert.equal(stripInnerTags("[內心]有點累了。\n早點睡"), "有點累了。\n早點睡");
    assert.equal(stripInnerTags("[内心]：有點累了。[/内心]早點睡"), "有點累了。\n早點睡");
    assert.equal(stripInnerTags("早點睡 [內心：有點累了。]"), "早點睡 有點累了。");
    assert.equal(stripInnerTags("【內心】想她[/]好"), "想她\n好");
    assert.equal(stripInnerTags("[內心]給妳[表情包:貓貓][/內心]"), "給妳[表情包:貓貓]");
    for (const text of ["", "我內心其實很開心", "[照片:內心小劇場]", "第一行\n\n第二行"]) assert.equal(stripInnerTags(text), text);
});

test("記憶庫：貼圖標記拆得出來，其餘照原文", () => {
    assert.deepEqual(splitStickerTags("過來[表情包:貓貓抱抱]給妳"), ["過來", { sticker: "貓貓抱抱" }, "給妳"]);
    assert.deepEqual(splitStickerTags("[表情：西瓜][表情包: wx_1 ]"), [{ sticker: "西瓜" }, { sticker: "wx_1" }]);
    assert.deepEqual(splitStickerTags("[表情包:]"), [{ sticker: "" }]);
    assert.deepEqual(splitStickerTags("[照片:她的表情包:很多]"), ["[照片:她的表情包:很多]"]);
    assert.deepEqual(splitStickerTags(""), [""]);
    assert.equal(withoutStickerTags("好[表情包:x]啊[表情:y]"), "好啊");
});

test("記憶庫：貼圖先找說話的人的圖集，再找其他圖集，最後找內建", () => {
    const old = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window ??= globalThis;
    try {
        const sticker = (id: string, name: string) => ({ id, name, assetId: `asset_${id}` });
        kvSet("ai_phone_sticker_packs_v1", JSON.stringify([
            { id: "p1", name: "甲", createdAt: "", stickers: [sticker("a", "貓貓"), sticker("w", "西瓜")] },
            { id: "p2", name: "乙", createdAt: "", stickers: [sticker("b", "貓貓")] },
        ]));
        kvSet("ai_phone_sticker_assign_v1", JSON.stringify({ p1: ["c1"], p2: ["c2"] }));
        assert.equal(findMemorySticker("貓貓", ["c2", "c1"])?.custom?.id, "b");
        assert.equal(findMemorySticker("貓貓", [undefined, "c1"])?.custom?.id, "a");
        assert.equal(findMemorySticker("貓貓", [undefined])?.custom?.id, "a", "她自己傳的：沒有角色也找得到");
        assert.equal(findMemorySticker("西瓜", ["c2"])?.custom?.id, "w");
        assert.equal(findMemorySticker("骷髏", ["c1"])?.emoji, "💀");
        assert.equal(findMemorySticker("wx_8f3a2c", ["c1"]), null);
        assert.equal(findMemorySticker("", ["c1"]), null);
    } finally { (globalThis as { window?: unknown }).window = old; }
});

test("記憶庫：舊訊息的內心接在那一則後面，其他則和原本的物件不動", () => {
    const entry = (id: string, sourceDetail: string, content: string) => ({ id, sourceApp: "chat", sourceDetail, timestamp: "2026-01-01T00:00:00.000Z", content }) as NativeTimelineEntry;
    const events = [entry("m1", "direct", "[私聊] 周遠: 早點睡"), entry("m2", "group", "[群聊「燈塔」] 林澄: 好"), entry("m3", "direct", "[私聊] 我: 晚安")];
    const before = JSON.stringify(events);
    const shown = withOldInnerThoughts(events, [
        { id: "m1", role: "assistant", content: "[內心]她累了\n早點睡" },
        { id: "m2", role: "assistant", content: "[內心]又來了[/內心]\n好" },
        { id: "m3", role: "user", content: "[內心]自己打的[/內心]晚安" },
    ]);
    assert.equal(shown[0].content, "[私聊] 周遠: 早點睡\n（內心：她累了）");
    assert.equal(shown[1].content, "[群聊「燈塔」] 林澄: 好\n（內心：又來了）");
    assert.equal(shown[2], events[2]);
    assert.equal(JSON.stringify(events), before);
    assert.equal(withOldInnerThoughts(events, [{ id: "m1", role: "assistant", content: "早點睡" }]), events);
});
