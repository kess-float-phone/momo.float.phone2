// 角色簽名圖與筆跡：跟著角色卡備份、還原、匯出、刪除；舊資料照常；不進提示詞
import "./helpers/env";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { XIA, herHistory, setupHer } from "./helpers/her-setup";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptPayload } from "../../lib/group-chat-engine";
import { previewMomentsPostPrompt } from "../../lib/moments-engine";
import { previewDiaryEntryPromptPayload } from "../../lib/diary-entry-engine";
import { createCharacter, loadCharacters, parseCharacterFromJson, saveCharacters } from "../../lib/character-storage";
import { backupCharacterVersion, clearCharacterVersions, loadCharacterVersions } from "../../lib/character-version-storage";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { deserializeValue, serializeValue } from "../../lib/data-management/serializers";
import { keepExistingMediaInString } from "../../lib/data-management/keep-media";
import { characterHandwritingFamily, handwritingFontFamily, HANDWRITINGS, resolveHandwriting } from "../../lib/handwriting";
import { withoutSignature } from "../../lib/local-data-fs";
import { kvGet, kvSet } from "../../lib/kv-db";
import { measureInk, readSignatureImage, signatureAspect } from "../../lib/signature-image";

const KEY = "ai_phone_characters_v1";
// 假的簽名：只有 PNG 檔頭（300×100），後面補到會被備份抽成媒體檔的長度
const header = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 1, 44, 0, 0, 0, 100, 8, 6, 0, 0, 0];
const SIGNATURE = `data:image/png;base64,${Buffer.from([...header, ...Array.from({ length: 3000 }, (_, i) => i % 251)]).toString("base64")}`;
const make = (name: string, extra = {}) => createCharacter({ name, persona: "冷靜", avatar: null, ...extra });

test("備份帶著走、還原一模一樣；沒有新欄位的舊角色照常", async () => {
    const signed = make("甲", { signatureImage: SIGNATURE, handwriting: "luoyan" });
    const old = make("乙");
    saveCharacters([signed, old]);
    const source = DATA_MODULES.find(module => module.id === "characters")!.sources[0];
    assert.ok(source.type === "kv" && source.keys?.includes(KEY));
    const media = new Map<string, Blob>();
    const packed = await serializeValue(JSON.parse(kvGet(KEY)!), { add: async blob => { media.set("m1", blob); return "m1"; } });
    assert.equal(media.size, 1, "簽名圖跟頭像一樣抽成媒體檔");
    assert.ok(!JSON.stringify(packed).includes(SIGNATURE));
    const back = await deserializeValue(packed, async ref => media.get(ref) ?? null);
    kvSet(KEY, "[]");
    saveCharacters(back as never);
    assert.equal(loadCharacters()[0].signatureImage, SIGNATURE);
    assert.equal(loadCharacters()[0].handwriting, "luoyan");
    assert.ok(!("signatureImage" in loadCharacters()[1]) && !("handwriting" in loadCharacters()[1]));
    // 還原的是還沒有這兩個欄位的舊備份：照備份，不報錯
    const legacy = JSON.stringify([{ ...old, id: signed.id }]);
    assert.equal(keepExistingMediaInString(legacy, JSON.stringify([signed])), legacy);
});

test("單一角色匯入：讀回簽名和筆跡；舊卡不帶空欄位；不是圖的不收", () => {
    const card = (extra: object) => JSON.stringify({ schema: "ai_phone_character", name: "甲", description: "x", ...extra });
    const signed = parseCharacterFromJson(card({ signatureImage: SIGNATURE, handwriting: "luoyan" }))!;
    assert.equal(signed.signatureImage, SIGNATURE);
    assert.equal(signed.handwriting, "luoyan");
    const old = parseCharacterFromJson(card({}))!;
    assert.ok(!("signatureImage" in old) && !("handwriting" in old), "帶 undefined 會在覆蓋匯入時洗掉原有的簽名");
    for (const bad of ["https://example.com/a.png", "data:image/svg+xml;base64,PHN2Zz4=", "data:image/png;base64,AA\") url(x", 3, null]) {
        assert.ok(!("signatureImage" in parseCharacterFromJson(card({ signatureImage: bad }))!));
        assert.equal(readSignatureImage(bad), null);
    }
});

test("刪除角色：角色資料和歷史版本裡的簽名都不留", () => {
    const char = make("甲", { signatureImage: SIGNATURE });
    const other = make("乙");
    saveCharacters([char, other]);
    backupCharacterVersion(char, "manual");
    assert.equal(loadCharacterVersions(char.id)[0].data.signatureImage, SIGNATURE, "歷史版本切回去還有簽名");
    clearCharacterVersions(char.id);
    saveCharacters(loadCharacters().filter(item => item.id !== char.id));
    for (const key of [KEY, "ai_phone_character_versions_v1"]) assert.ok(!kvGet(key)?.includes(SIGNATURE));
});

test("不進提示詞：私聊、群聊、朋友圈、日記，有沒有簽名都一個字不差", async () => {
    const NOW = new Date("2026-12-20T14:00:00+08:00").getTime();
    mock.timers.enable({ apis: ["Date"], now: NOW });
    mock.method(Math, "random", () => 0.42);
    try {
        const env = await setupHer(NOW);
        const history = herHistory(env.priv.id, NOW).slice(-6);
        const build = async () => JSON.stringify([
            (await buildChatPromptMessages(env.priv as never, history as never, { appTags: ["chat", "text"] } as never)).llmMessages,
            (await previewGroupPromptPayload(env.group as never, history as never)).messages,
            (await previewMomentsPostPrompt(XIA))!.messages,
            (await previewDiaryEntryPromptPayload(XIA, [])).messages,
        ]);
        await build();
        const before = await build();
        assert.ok(before.length > 1000);
        saveCharacters(loadCharacters().map(char => ({ ...char, signatureImage: SIGNATURE, handwriting: "luoyan" })));
        assert.ok(loadCharacters().some(char => char.id === XIA && char.signatureImage));
        assert.equal(await build(), before);
    } finally {
        mock.timers.reset();
        mock.restoreAll();
    }
});

test("模型用資料檔案工具也讀不到：角色資料和歷史版本都拿掉，其他照舊", () => {
    const signed = make("甲", { signatureImage: SIGNATURE, handwriting: "luoyan" });
    const { signatureImage: _image, handwriting: _hand, ...plain } = signed;
    assert.deepEqual(JSON.parse(withoutSignature({ key: KEY, value: JSON.stringify([signed]) }).value), [plain]);
    const versions = withoutSignature({ key: "ai_phone_character_versions_v1", value: JSON.stringify({ x: { versions: [{ data: signed }] } }) });
    assert.deepEqual(JSON.parse(versions.value).x.versions[0].data, plain);
    const other = { key: "別的資料", value: '{"handwriting":"x"}' };
    assert.equal(withoutSignature(other), other);
});

test("筆跡：不認得、沒設定都退回預設；清單第一套是落雁體", () => {
    assert.equal(HANDWRITINGS[0].name, "落雁體");
    for (const id of [undefined, null, "", "以後才有的"]) assert.equal(resolveHandwriting(id), HANDWRITINGS[0]);
    saveCharacters([make("甲", { handwriting: "以後才有的" })]);
    assert.equal(characterHandwritingFamily(loadCharacters()[0].id), handwritingFontFamily());
    assert.equal(characterHandwritingFamily("不存在"), handwritingFontFamily());
    const css = readFileSync(resolve(__dirname, "../../styles/handwriting-tc.css"), "utf8");
    assert.ok(css.includes(`font-family: ${HANDWRITINGS[0].family}`));
});

test("圖的判斷：裁到有墨水的範圍；去背的上色、不透明的照原圖；全空白要說", () => {
    const paint = (width: number, height: number, ink: (x: number, y: number) => boolean) => {
        const rgba = new Uint8ClampedArray(width * height * 4);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (ink(x, y)) rgba[(y * width + x) * 4 + 3] = 255;
        return measureInk(rgba, width, height);
    };
    assert.deepEqual(paint(20, 10, (x, y) => x >= 4 && x < 14 && y >= 2 && y < 8 && (x === 4 || x === 13 || y === 2 || y === 7)), { x: 4, y: 2, width: 10, height: 6, transparent: true });
    assert.equal(paint(20, 10, () => true)?.transparent, false);
    assert.equal(paint(40, 40, (x, y) => (x - 19.5) ** 2 + (y - 19.5) ** 2 <= 400)?.transparent, false, "圓形裁切的照片不是簽名");
    assert.equal(paint(4, 4, () => false), null);
    assert.equal(signatureAspect(SIGNATURE), 3);
});
