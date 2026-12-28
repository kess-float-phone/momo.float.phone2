// 生圖實際用哪一套：影像頁、全域規則、角色與 App 規則；失敗說明；影像頁的開關與數字欄位
import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import Dexie from "dexie";
import { loadChatMessages, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { generateDiaryPhoto, isDiaryImageReady } from "../../lib/diary-photo";
import type { DiaryEntry } from "../../lib/diary-entry-types";
import { createPendingChatGeneratedImageData, generateAndApplyChatGeneratedImage } from "../../lib/generated-image-retry";
import { explainImageGenerationGap, generateImageFromConfiguredApi } from "../../lib/image-generation-service";
import { kvRemove } from "../../lib/kv-db";
import { generateMomentPhotoUrl } from "../../lib/moments-engine";
import { settleNumberDraft } from "../../lib/number-draft";
import { settingsPageForMessage } from "../../lib/provider-error-text";
import {
    DEFAULT_NOVELAI_PRESET, ensureGlobalBindingDefaults, loadBindingConfig, loadImageGenerationSettings, saveBindingConfig, saveImageGenerationSettings,
} from "../../lib/settings-storage";
import type { ImageGenerationSettings, OpenAiImagePreset } from "../../lib/settings-types";
import "./helpers/fake-idb";

// 媒體快取走 Dexie，測試環境沒有，換成只回傳編號的替身
const table = Object.getPrototypeOf((new Dexie("stub") as unknown as { Table: { prototype: object } }).Table.prototype) as Record<string, unknown>;
table.put = async (row: { id: string }) => row.id;
table.delete = async () => undefined;

// 存成主題素材（朋友圈、日記）要先轉成 data URL
(globalThis as { FileReader?: unknown }).FileReader = class {
    result = "";
    onload?: () => void;
    async readAsDataURL(blob: Blob) { this.result = `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`; this.onload?.(); }
};

const PNG = "iVBORw0KGgo=";
const KEY = "fake-key-0000";
const calls: Array<{ url: string; key: string; body: string }> = [];
let respond: () => Response = () => Response.json({ data: [{ b64_json: PNG }] });
globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), key: String((init.headers as Record<string, string>).Authorization), body: String(init.body) });
    if (!String(url).includes("novelai.net")) return respond();
    return new Response(Uint8Array.from(atob(PNG), c => c.charCodeAt(0)), { headers: { "content-type": "image/png" } });
}) as typeof fetch;

const openai = (id: string, over: Partial<OpenAiImagePreset> = {}): OpenAiImagePreset => ({
    id, name: id, requestMode: "direct", apiKey: KEY, baseUrl: `https://${id}.fake.local/v1`, model: "gpt-image-2", size: "auto", quality: "auto", extraPrompt: "", ...over,
});
/** 影像頁存成這樣 */
const page = (over: Partial<ImageGenerationSettings>) => saveImageGenerationSettings({ ...loadImageGenerationSettings(), enabled: true, ...over });
const naiKey = (apiKey: string) => ({ apiKey, requestMode: "direct" as const, activePresetId: DEFAULT_NOVELAI_PRESET.id, presets: [DEFAULT_NOVELAI_PRESET] });
const NAI = `novelai:${DEFAULT_NOVELAI_PRESET.id}`;
/** 送到哪一家 */
const used = () => calls.map(call => new URL(call.url).hostname.split(".")[0] === "image" ? "novelai" : new URL(call.url).hostname.split(".")[0]);
const draw = (characterId?: string, appId = "chat") => generateImageFromConfiguredApi({ description: "窗邊的貓", characterId, appId });

beforeEach(() => {
    calls.length = 0;
    respond = () => Response.json({ data: [{ b64_json: PNG }] });
    for (const key of ["ai_phone_image_generation_settings_v1", "ai_phone_bindings_v1"]) kvRemove(key);
    saveBindingConfig({ globalDefaults: {}, appDefaults: {}, characterBindings: [] });
    saveImageGenerationSettings({ enabled: false } as ImageGenerationSettings);
    saveChatSessions([
        { id: "s_one", contactId: "c_a", unreadCount: 0, updatedAt: "", isPinned: false },
        { id: "s_group", contactId: "group:s_group", isGroup: true, groupName: "群", participantIds: ["c_a", "c_b"], unreadCount: 0, updatedAt: "", isPinned: false },
    ] as never);
});

test("全新環境：第一次啟動不寫死，影像頁選 OpenAI 之後就用 OpenAI", async () => {
    ensureGlobalBindingDefaults();
    assert.equal(loadBindingConfig().globalDefaults.imageConfigId, undefined);
    page({ openaiPresets: [openai("one")], activeOpenAiPresetId: "one" });
    ensureGlobalBindingDefaults();
    assert.ok(await draw("c_a"));
    assert.deepEqual(used(), ["one"]);
});

test("換提供方、換預設都跟著變", async () => {
    page({ openaiPresets: [openai("one"), openai("two")], activeOpenAiPresetId: "one", novelai: naiKey(KEY) });
    await draw("c_a");
    page({ activeOpenAiPresetId: "two" });
    await draw("c_a");
    page({ provider: "novelai" });
    await draw("c_a");
    page({ provider: "openai" });
    await draw("c_a");
    assert.deepEqual(used(), ["one", "two", "novelai", "two"]);
});

test("已經被寫死成 NovelAI 的舊資料：自動用影像頁填好的那套，存檔不動", async () => {
    saveBindingConfig({ globalDefaults: { imageConfigId: NAI }, characterBindings: [] });
    page({ openaiPresets: [openai("one")], activeOpenAiPresetId: "one" });
    const before = JSON.stringify(loadBindingConfig());
    ensureGlobalBindingDefaults();
    for (const app of ["chat", "moments", "diary", "dwelling"]) assert.ok(await draw("c_a", app));
    assert.deepEqual(used(), ["one", "one", "one", "one"]);
    assert.equal(JSON.stringify(loadBindingConfig().globalDefaults.imageConfigId), JSON.stringify(JSON.parse(before).globalDefaults.imageConfigId));
    // 指到的那套已經刪掉也一樣
    saveBindingConfig({ globalDefaults: { imageConfigId: "openai:gone" }, characterBindings: [] });
    await draw("c_a");
    assert.equal(used().at(-1), "one");
});

test("自己選過的規則照舊：全域選的、App 選的、角色單獨綁定的都不跟著影像頁換", async () => {
    page({ openaiPresets: [openai("one"), openai("two"), openai("three"), openai("empty", { apiKey: "" })], activeOpenAiPresetId: "one", novelai: naiKey(KEY) });
    saveBindingConfig({
        globalDefaults: { imageConfigId: "openai:two" },
        appDefaults: { moments: { imageConfigId: "openai:three" } },
        characterBindings: [
            { characterId: "c_b", defaults: { imageConfigId: NAI }, appOverrides: {} },
            { characterId: "c_c", defaults: { imageConfigId: "openai:empty" }, appOverrides: {} },
        ],
    });
    await draw("c_a");
    await draw("c_a", "moments");
    await draw("c_b");
    await draw("c_b", "moments");
    assert.deepEqual(used(), ["two", "three", "novelai", "novelai"]);
    // 角色單獨綁的那套缺 Key：不偷換，說清楚是誰、缺什麼
    assert.equal(await draw("c_c"), null);
    assert.equal(calls.length, 4);
    assert.equal(explainImageGenerationGap("c_c", "chat"), "這個角色指定的「OpenAI · empty」還沒填 API Key，到「影像生成 API」補上");
    // 全域自己選了缺 Key 的 NovelAI，影像頁也沒填：維持她選的，並指出是哪一套
    page({ openaiPresets: [openai("empty", { apiKey: "" })], activeOpenAiPresetId: "empty", novelai: naiKey("") });
    saveBindingConfig({ globalDefaults: { imageConfigId: NAI }, characterBindings: [] });
    assert.equal(explainImageGenerationGap("c_a", "chat"), "目前生圖用的「NovelAI · 預設動漫預設」還沒填 API Token，到「影像生成 API」補上");
});

const chatImage = (sessionId: string, senderCharacterId?: string) => pushChatMessage({
    sessionId, role: "assistant", content: "", mediaType: "image", senderCharacterId, mediaData: createPendingChatGeneratedImageData(undefined, "窗邊的貓"),
});
const diary = { id: "d1", characterId: "c_a", characterName: "甲", title: "河堤", body: "走了一圈", blocks: [], tags: [], mood: "", weather: "" } as unknown as DiaryEntry;

test("每個入口都走影像頁那套，一次只打一次：私聊、群聊、重新生成、朋友圈、日記", async () => {
    saveBindingConfig({ globalDefaults: { imageConfigId: NAI }, characterBindings: [] });
    page({ openaiPresets: [openai("one"), openai("two")], activeOpenAiPresetId: "one" });
    // 動圖不經過畫布，測試環境才存得進素材庫
    respond = () => Response.json({ data: [{ b64_json: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" }] });
    const own = await generateAndApplyChatGeneratedImage(chatImage("s_one"), "c_a");
    assert.equal(own.mediaData?.imageGenerationStatus, "generated");
    await generateAndApplyChatGeneratedImage(own, "c_a");
    await generateAndApplyChatGeneratedImage(chatImage("s_group", "c_b"), "c_b");
    assert.equal(calls.length, 3);
    assert.match(await generateMomentPhotoUrl("窗邊的貓", "c_a", false), /^asset:\/\//);
    assert.equal(isDiaryImageReady("c_a"), true);
    assert.equal(await generateDiaryPhoto(diary), null);
    assert.deepEqual(used(), Array(5).fill("one"));
    // 群聊自己選過規則就照群聊的，私聊不受影響
    saveBindingConfig({ globalDefaults: {}, appDefaults: { group_chat: { imageConfigId: "openai:two" } }, characterBindings: [] });
    await generateAndApplyChatGeneratedImage(chatImage("s_group", "c_b"), "c_b");
    await generateAndApplyChatGeneratedImage(chatImage("s_one"), "c_a");
    assert.deepEqual(used().slice(-2), ["two", "one"]);
});

test("失敗說明：哪一套、缺什麼，都能點去影像頁；不含金鑰，也不重試", async () => {
    page({ enabled: false });
    const off = await generateAndApplyChatGeneratedImage(chatImage("s_one"), "c_a").catch((error: Error) => error.message) as string;
    assert.equal(off, "自動生圖還沒打開，到「影像生成 API」打開「啟用自動生圖」");
    assert.equal(loadChatMessages("s_one").at(-1)?.mediaData?.imageGenerationError, off);
    page({ openaiPresets: [openai("one", { apiKey: "", model: "" })], activeOpenAiPresetId: "one" });
    const gap = "目前生圖用的「OpenAI · one」還沒填 API Key、模型名稱，到「影像生成 API」補上";
    await assert.rejects(generateMomentPhotoUrl("貓", "c_a", false), { message: gap });
    assert.equal(await generateDiaryPhoto(diary), gap);
    assert.equal(settingsPageForMessage(gap), "imageGeneration");
    assert.equal(calls.length, 0);

    page({ openaiPresets: [openai("one")], activeOpenAiPresetId: "one" });
    const say = async (response: () => Response) => { respond = response; return draw("c_a").then(() => "", (error: Error) => error.message); };
    const denied = await say(() => Response.json({ error: { message: `Incorrect API key provided: ${KEY}` } }, { status: 401 }));
    assert.equal(denied, "「OpenAI · one」生圖失敗：API Key 不對或已失效，到「影像生成 API」重貼一次（401）");
    const echoed = await say(() => Response.json({ error: { message: `bad request for ${KEY} sk-abc***xyz` } }, { status: 400 }));
    assert.ok(echoed.includes("（400）") && !echoed.includes(KEY) && !echoed.includes("sk-abc"), echoed);
    assert.match(await say(() => Response.json({ choices: [] })), /裡面沒有圖片，到「影像生成 API」/);
    assert.match(await say(() => new Response("<html>", { status: 200 })), /不是 API 資料，到「影像生成 API」/);
    assert.match(await say(() => { throw new TypeError("Failed to fetch"); }), /瀏覽器直連失敗.*到「影像生成 API」/);
    assert.match(await say(() => { throw new DOMException("The operation was aborted.", "AbortError"); }), /生圖失敗：等太久沒有回應/);
    assert.equal(calls.length, 6);
    // 圖直接放在 url 欄位裡的服務也讀得到
    respond = () => Response.json({ data: [{ url: `data:image/webp;base64,${PNG}` }] });
    assert.equal((await draw("c_a"))?.mimeType, "image/webp");
    // 自己停止的仍算中斷，不當成失敗
    const stop = new AbortController();
    respond = () => { stop.abort(); throw new DOMException("The operation was aborted.", "AbortError"); };
    await assert.rejects(generateImageFromConfiguredApi({ description: "貓", signal: stop.signal }), { name: "AbortError" });
});

test("NovelAI 專屬提示詞的開關存得住，生圖時也照開關", async () => {
    const ref = (on?: boolean) => ({ c_a: { updatedAt: 1, featurePrompt: "銀色短髮", ...(on === undefined ? {} : { novelAiFeaturePromptEnabled: on }) } });
    page({ provider: "novelai", novelai: naiKey(KEY), characterReferences: ref(false) });
    saveImageGenerationSettings(loadImageGenerationSettings());
    assert.equal(loadImageGenerationSettings().characterReferences.c_a.novelAiFeaturePromptEnabled, false);
    await draw("c_a");
    page({ characterReferences: ref(true) });
    await draw("c_a");
    page({ characterReferences: ref() });
    assert.ok(!("novelAiFeaturePromptEnabled" in loadImageGenerationSettings().characterReferences.c_a));
    await draw("c_a");
    assert.deepEqual(calls.map(call => call.body.includes("銀色短髮")), [false, true, true]);
});

test("數字欄位離開時才整理：空白保留原值，超出範圍才收回", () => {
    const steps = { min: 1, max: 50, integer: true };
    assert.deepEqual(["35", "", "  ", "abc", "2835", "0", "12.9"].map(text => settleNumberDraft(text, 28, steps)), [35, 28, 28, 28, 50, 1, 12]);
    assert.equal(settleNumberDraft("500", 900, { min: 64, max: 32768, integer: true }), 500);
    assert.equal(settleNumberDraft("6.5", 6, { min: 1, max: 30 }), 6.5);
});

test("圖做好了但網址下載不到：不自動再送一次生圖；她再按一次才改走伺服器", async () => {
    page({ openaiPresets: [openai("blocked", { requestMode: "server" })], activeOpenAiPresetId: "blocked" });
    const real = globalThis.fetch, sent: string[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
        if (init?.method !== "POST") throw new TypeError("Failed to fetch");
        sent.push(String(url));
        return Response.json({ data: [{ url: "https://cdn.fake.local/a.png" }] });
    }) as typeof fetch;
    try {
        const press = () => generateImageFromConfiguredApi({ description: "貓" }).then(() => "", (error: Error) => error.message);
        assert.match(await press(), /圖已經做好.*再按一次/);
        assert.equal(sent.length, 1);
        await press();
        assert.deepEqual([sent.length, sent[1].includes("/api/image-generation")], [2, true]);
    } finally { globalThis.fetch = real; }
});
