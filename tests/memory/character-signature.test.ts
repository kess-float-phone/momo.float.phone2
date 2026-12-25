// 角色簽名圖與筆跡：跟著角色卡備份、還原、刪除；簽名圖不隨單張角色卡或外掛離開裝置；舊資料照常；不進提示詞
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
import { createCharacter, exportCharacterAsJson, exportCharacterAsPng, loadCharacters, parseCharacterFromJson, saveCharacters, withoutSignatureImage } from "../../lib/character-storage";
import type { Character } from "../../lib/character-types";
import { backupCharacterVersion, clearCharacterVersions, loadCharacterVersions } from "../../lib/character-version-storage";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { deserializeValue, serializeValue } from "../../lib/data-management/serializers";
import { keepExistingMediaInString } from "../../lib/data-management/keep-media";
import { HAND_FONTS_KEY, isOwnHandFontId, loadOwnHandFonts, readFontType, removeOwnHandFont } from "../../lib/hand-fonts";
import { characterHandwritingFamily, handwritingFontFamily, HANDWRITING_SAMPLE, HANDWRITINGS, listHandwritings, resolveHandwriting } from "../../lib/handwriting";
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

/** 攔下匯出時寫進檔案的內容；圖片那段要畫布，測試環境沒有，在那之前資料已經寫好 */
async function cardTexts(char: Character): Promise<string[]> {
    const out: string[] = [];
    const g = globalThis as { Blob: typeof Blob; btoa: typeof btoa };
    const real = { Blob: g.Blob, btoa: g.btoa };
    g.Blob = class extends real.Blob { constructor(parts?: BlobPart[], options?: BlobPropertyBag) { super(parts, options); out.push(String(parts?.[0])); throw new Error("內容拿到了，不真的下載"); } } as typeof Blob;
    try { assert.throws(() => exportCharacterAsJson(char), /內容拿到了/); } finally { g.Blob = real.Blob; }
    g.btoa = text => { out.push(decodeURIComponent(escape(text))); return real.btoa(text); };
    try { await exportCharacterAsPng(char).catch(() => {}); } finally { g.btoa = real.btoa; }
    return out;
}

test("單一角色匯出（JSON、PNG）：不帶簽名圖，筆跡 id 照帶", async () => {
    const texts = await cardTexts(make("甲", { signatureImage: SIGNATURE, handwriting: "luoyan" }));
    assert.equal(texts.length, 2);
    for (const text of texts) {
        assert.equal(JSON.parse(text).name, "甲");
        assert.equal(JSON.parse(text).handwriting, "luoyan");
        assert.ok(!text.includes("signatureImage") && !text.includes(SIGNATURE));
    }
});

test("匯入角色卡：別人卡裡的簽名圖不收；覆蓋匯入不洗掉原有的簽名", () => {
    const old = make("甲", { signatureImage: SIGNATURE, handwriting: "luoyan" });
    const card = (extra: object) => parseCharacterFromJson(JSON.stringify({ schema: "ai_phone_character", name: "甲", description: "x", ...extra }))!;
    const theirs = card({ signatureImage: "data:image/png;base64,AAAA", handwriting: "luoyan" });
    assert.ok(!("signatureImage" in theirs));
    assert.equal(theirs.handwriting, "luoyan");
    assert.ok(!("handwriting" in card({})), "帶 undefined 會洗掉原有的筆跡");
    for (const parsed of [theirs, card({})]) {
        const merged = { ...old, ...parsed };
        assert.equal(merged.signatureImage, SIGNATURE);
        assert.equal(merged.handwriting, "luoyan");
    }
    for (const bad of ["https://example.com/a.png", "data:image/svg+xml;base64,PHN2Zz4=", "data:image/png;base64,AA\") url(x", 3, null]) assert.equal(readSignatureImage(bad), null);
});

test("把整個角色交出去的地方（聊天外掛、小應用、微信雲端執行包）都先拿掉簽名圖", () => {
    const signed = make("甲", { signatureImage: SIGNATURE, handwriting: "luoyan" });
    assert.ok(!("signatureImage" in withoutSignatureImage(signed)));
    assert.equal(signed.signatureImage, SIGNATURE, "不改到原本的角色");
    const read = (path: string) => readFileSync(resolve(__dirname, "../..", path), "utf8");
    const plugin = read("lib/chat-plugin-runtime.ts");
    // 執行包會把整個角色物件上傳；組裝要讀真的資料庫，這裡只能看取用的那一行
    assert.match(read("lib/weixin-cloud-sync.ts"), /const character = loadCharacters\(\)\.map\(withoutSignatureImage\)\.find\(item => item\.id === bot\.characterId\)/);
    const app = read("components/app-market/custom-app-runner.tsx");
    assert.equal(plugin.match(/loadCharacters\(\)/g)?.length, plugin.match(/loadCharacters\(\)\.map\(withoutSignatureImage\)/g)?.length);
    assert.match(app, /"characters\.get"\) \{\s+requirePermission\("characters\.read"\);\s+return loadCharacters\(\)\.map\(withoutSignatureImage\)/);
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

const read = (path: string) => readFileSync(resolve(__dirname, "../..", path), "utf8");

test("內建三套：沒設定的跟以前一字不差；每套的字都在，示範句有自己的小片，缺字退回落雁體", () => {
    assert.equal(handwritingFontFamily(), '"Float Hand TC", var(--float-heading, serif)');
    assert.equal(HANDWRITINGS.length, 3);
    assert.equal(new Set(HANDWRITINGS.map(item => item.id)).size, 3);
    const samples = read("public/fonts/handwriting/sets/samples.css");
    assert.match(read("scripts/split-handwriting.cjs"), new RegExp(`SAMPLE="${HANDWRITING_SAMPLE}"`));
    const covers = (css: string, char: string) => [...css.matchAll(/unicode-range: ([^;]+);/g)].some(([, list]) => list.split(",").some(part => {
        const [from, to] = part.trim().slice(2).split("-").map(hex => parseInt(hex, 16));
        const code = char.codePointAt(0)!;
        return code >= from && code <= (to ?? from);
    }));
    for (const hand of HANDWRITINGS) {
        assert.ok(samples.includes(`${hand.family.slice(0, -1)} Sample"`), hand.name);
        const css = read(hand.sheet ? `public/fonts/handwriting/sets/${hand.sheet}.css` : "styles/handwriting-tc.css");
        assert.ok(css.includes(`font-family: ${hand.family}`));
        for (const char of "妳我他這個們說話會時後來學國愛寫讀書貓傘窗邊晚點風燈聽見歡喜難過覺得謝謝，。「」！？0Aa") assert.ok(covers(css, char), `${hand.name}缺「${char}」`);
        for (const [, file] of css.matchAll(/url\("([^"]+)"\)/g)) assert.doesNotThrow(() => readFileSync(resolve(__dirname, "../../public" + file)));
        if (hand.sheet) assert.equal(handwritingFontFamily(hand.id), `${hand.family}, "Float Hand TC", var(--float-heading, serif)`);
    }
});

test("自己匯入的筆跡：認得、移除後退回落雁體；別人的卡和外掛都拿不到編號", async () => {
    const id = "own_abc123";
    const list = JSON.stringify([{ id, name: "她的字", assetId: "font_1" }, { id: "壞的" }, null]);
    kvSet(HAND_FONTS_KEY, list);
    assert.deepEqual(loadOwnHandFonts().map(font => font.id), [id]);
    assert.equal(listHandwritings().length, HANDWRITINGS.length + 1);
    const char = make("甲", { handwriting: id });
    const other = make("乙", { handwriting: "iansui" });
    saveCharacters([char, other]);
    assert.equal(characterHandwritingFamily(char.id), `"Float Own Hand ${id}", "Float Hand TC", var(--float-heading, serif)`);
    assert.ok(!("handwriting" in withoutSignatureImage(char)));
    assert.equal(withoutSignatureImage(other), other);
    for (const text of await cardTexts(char)) assert.ok(!text.includes(id));
    assert.ok(!("handwriting" in parseCharacterFromJson(JSON.stringify({ schema: "ai_phone_character", name: "丙", description: "x", handwriting: id }))!));
    await removeOwnHandFont(id);
    assert.equal(loadOwnHandFonts().length, 0);
    assert.equal(characterHandwritingFamily(char.id), handwritingFontFamily());
    assert.equal(characterHandwritingFamily(other.id), handwritingFontFamily("iansui"), "別的角色不受影響");
    kvSet(HAND_FONTS_KEY, "{壞掉");
    assert.deepEqual(loadOwnHandFonts(), []);
    kvSet(HAND_FONTS_KEY, "");
});

test("匯入的字型跟著備份：清單和素材庫在同一個備份模組，檔案抽成媒體後還原一樣", async () => {
    const theme = DATA_MODULES.find(module => module.sources.some(source => source.type === "kv" && source.keys?.includes(HAND_FONTS_KEY)))!;
    assert.ok(theme.sources.some(source => source.type === "indexeddb" && source.dbName === "ai_phone_theme_db_v1"));
    const record = { id: "font_1", type: "font", mimeType: "font/ttf", dataUrl: `data:font/ttf;base64,${Buffer.alloc(4000, 7).toString("base64")}` };
    const media = new Map<string, Blob>();
    const packed = await serializeValue(record, { add: async blob => { media.set("m", blob); return "m"; } });
    assert.equal(media.size, 1);
    assert.deepEqual(await deserializeValue(packed, async ref => media.get(ref) ?? null), record);
});

test("模型的資料檔案工具看不到匯入的字型：清單整筆不給，檔案內容不給", () => {
    const source = read("lib/local-data-fs.ts");
    assert.match(source, /record\.key !== HAND_FONTS_KEY && matchesKey/);
    assert.match(source, /\^data:\(image\|audio\|video\|application\|font\)/);
});

test("檔案檢查：看檔頭不看副檔名，壞檔用白話說明", () => {
    const head = (text: string) => Uint8Array.from(text, char => char.charCodeAt(0));
    assert.equal(readFontType(head("\x00\x01\x00\x00")), "font/ttf");
    assert.equal(readFontType(head("OTTO")), "font/otf");
    assert.equal(readFontType(head("wOF2")), "font/woff2");
    assert.throws(() => readFontType(head("ttcf")), /單一字型/);
    assert.throws(() => readFontType(head("PK\x03\x04")), /先解開/);
    assert.throws(() => readFontType(head("<htm")), /不是字型檔/);
    assert.throws(() => readFontType(head("")), /不是字型檔/);
    for (const bad of ["luoyan", 'own_"}', "own_A", 3, null]) assert.equal(isOwnHandFontId(bad), false);
});

test("選過已經拿掉的筆跡：回到落雁體，不會留下空白或壞掉的字族", () => {
  for (const id of ["naikai", "jason6"]) assert.equal(handwritingFontFamily(id), handwritingFontFamily());
});
