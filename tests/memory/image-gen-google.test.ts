// 帶參考圖生圖：Google 走原生 generateContent，其他服務商照舊走 edits；直連、伺服器轉發，每個入口，失敗說明
import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import Dexie from "dexie";
import { POST } from "../../app/api/image-generation/route";
import { saveChatImageToIndexedDB } from "../../lib/chat-asset-storage";
import { pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { generateDiaryPhoto } from "../../lib/diary-photo";
import type { DiaryEntry } from "../../lib/diary-entry-types";
import { saveDiaryEntries } from "../../lib/diary-entry-storage";
import { createPendingChatGeneratedImageData, generateAndApplyChatGeneratedImage, retryChatGeneratedImage, retryMomentGeneratedPhoto } from "../../lib/generated-image-retry";
import { googleAspectRatio, isGoogleImageBaseUrl } from "../../lib/google-image-api";
import { generateImageFromConfiguredApi } from "../../lib/image-generation-service";
import { kvRemove } from "../../lib/kv-db";
import { generateMomentPhotoUrl } from "../../lib/moments-engine";
import { loadMomentPosts, saveMomentPosts } from "../../lib/moments-storage";
import type { MomentPost } from "../../lib/moments-types";
import { explainProviderError } from "../../lib/provider-error-text";
import { loadImageGenerationSettings, saveBindingConfig, saveImageGenerationSettings } from "../../lib/settings-storage";
import type { ImageGenerationSettings, OpenAiImagePreset } from "../../lib/settings-types";
import "./helpers/fake-idb";

const table = Object.getPrototypeOf((new Dexie("stub") as unknown as { Table: { prototype: object } }).Table.prototype) as Record<string, unknown>;
table.put = async (row: { id: string }) => row.id;
table.delete = async () => undefined;
(globalThis as { FileReader?: unknown }).FileReader = class {
    result = "";
    onload?: () => void;
    async readAsDataURL(blob: Blob) { this.result = `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`; this.onload?.(); }
};

// 動圖不經過畫布，測試環境才存得進素材庫
const GIF = "R0lGODlhAQABAAAAACw=";
const KEY = "fake-google-key-0000";
const GOOGLE = "https://generativelanguage.googleapis.com/v1beta/openai/";
const NATIVE = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent";
type Call = { url: string; headers: Record<string, string>; body: BodyInit; from: "browser" | "server" };
/** 真的送到服務商的請求（跨來源被擋下的不算） */
let calls: Call[] = [];
let corsBlocked = false;
let serverStatus = 0;
let inRoute = false;
const image = (part: object) => Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: "好的" }, part] } }] });
const okay = (url: string) => url.includes(":generateContent")
    ? image({ inlineData: { mimeType: "image/gif", data: GIF } })
    : Response.json({ data: [{ b64_json: `data:image/gif;base64,${GIF}` }] });
let respond = okay;
globalThis.fetch = (async (input: string, init: RequestInit) => {
    const url = String(input);
    if (url === "/api/image-generation") {
        if (serverStatus) return new Response("Request Entity Too Large", { status: serverStatus, headers: { "content-type": "text/plain" } });
        inRoute = true;
        const res = await POST(new Request("http://localhost/api/image-generation", init) as never);
        const text = await res.text();
        inRoute = false;
        return new Response(text, { status: res.status, headers: res.headers });
    }
    if (corsBlocked && !inRoute) throw new TypeError("Failed to fetch");
    calls.push({ url, headers: init.headers as Record<string, string>, body: init.body as BodyInit, from: inRoute ? "server" : "browser" });
    return respond(url);
}) as typeof fetch;

const preset = (over: Partial<OpenAiImagePreset> = {}): OpenAiImagePreset => ({
    id: "one", name: "陸聞川", requestMode: "direct", apiKey: KEY, baseUrl: GOOGLE, model: "models/gemini-2.5-flash-image", size: "1024x1536", quality: "high", extraPrompt: "", ...over,
});
const use = (over: Partial<OpenAiImagePreset> = {}) => saveImageGenerationSettings({ ...loadImageGenerationSettings(), openaiPresets: [preset(over)], activeOpenAiPresetId: "one" });
const draw = (useReferenceImage = true) => generateImageFromConfiguredApi({ description: "窗邊的貓", characterId: "c_a", appId: "chat", useReferenceImage });
const say = (run: () => Promise<unknown>) => run().then(() => "", (error: Error) => error.message);
const json = (call: Call) => JSON.parse(String(call.body));

let refId = "";
beforeEach(async () => {
    calls = []; corsBlocked = false; serverStatus = 0; respond = okay;
    for (const key of ["ai_phone_image_generation_settings_v1", "ai_phone_bindings_v1"]) kvRemove(key);
    saveBindingConfig({ globalDefaults: {}, appDefaults: {}, characterBindings: [] });
    refId ||= await saveChatImageToIndexedDB(new Blob([Buffer.from(GIF, "base64")], { type: "image/gif" }));
    const reference = { assetId: refId, updatedAt: 1, enabled: true };
    saveImageGenerationSettings({ enabled: true, characterReferences: { c_a: reference, c_b: reference } } as unknown as ImageGenerationSettings);
    saveChatSessions([
        { id: "s_one", contactId: "c_a", unreadCount: 0, updatedAt: "", isPinned: false },
        { id: "s_group", contactId: "group:s_group", isGroup: true, groupName: "群", participantIds: ["c_a", "c_b"], unreadCount: 0, updatedAt: "", isPinned: false },
    ] as never);
});

/** 帶參考圖時，描述後面接參考圖說明 */
const checkGuide = (prompt: string) => assert.ok(prompt.startsWith("窗邊的貓\n\n【參考圖】\n第 1 張："), prompt);
/** 不帶圖：只送文字，沒有 inlineData */
const checkTextOnly = (call: Call, from: Call["from"], prompt = "窗邊的貓\n\n手機隨手實拍：現場光、自然色彩、手機原相機質感。") => {
    assert.equal(call.from, from);
    assert.equal(call.url, NATIVE);
    assert.deepEqual(call.headers, { "x-goog-api-key": KEY, "Content-Type": "application/json" });
    assert.deepEqual(json(call), { contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: "2:3" } } });
};
const checkNative = (call: Call, from: Call["from"]) => {
    assert.equal(call.from, from);
    assert.equal(call.url, NATIVE);
    assert.deepEqual(call.headers, { "x-goog-api-key": KEY, "Content-Type": "application/json" });
    const body = json(call);
    checkGuide(body.contents[0].parts[0].text);
    assert.deepEqual(body, {
        contents: [{ role: "user", parts: [{ text: body.contents[0].parts[0].text }, { inlineData: { mimeType: "image/gif", data: GIF } }] }],
        generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: "2:3" } },
    });
};

test("Google 帶參考圖：直連和伺服器轉發都走原生端點，一次只打一次，金鑰只在 header", async () => {
    use();
    const direct = await draw();
    assert.equal(direct?.usedReferenceImage, true);
    assert.equal(direct?.mimeType, "image/gif");
    use({ requestMode: "server" });
    await draw(); // 伺服器轉發會先試直連，通了就不經過伺服器
    corsBlocked = true;
    assert.equal((await draw())?.usedReferenceImage, true);
    assert.equal(calls.length, 3);
    checkNative(calls[0], "browser");
    checkNative(calls[1], "browser");
    checkNative(calls[2], "server");
});

test("Google 不帶圖也走原生，只送文字；其他服務商帶圖不帶圖都照舊", async () => {
    for (const mode of ["direct", "server"] as const) {
        corsBlocked = mode === "server";
        calls = [];
        use({ requestMode: mode });
        assert.equal((await draw(false))?.usedReferenceImage, false);
        use({ requestMode: mode, baseUrl: `https://other-${mode}.fake.local/v1`, model: "gpt-image-2" });
        await draw(false);
        assert.equal((await draw())?.usedReferenceImage, true);
        assert.deepEqual(calls.map(call => call.url), [
            NATIVE,
            `https://other-${mode}.fake.local/v1/images/generations`,
            `https://other-${mode}.fake.local/v1/images/edits`,
        ]);
        checkTextOnly(calls[0], mode === "server" ? "server" : "browser");
        for (const call of calls.slice(1)) assert.equal(call.headers.Authorization, `Bearer ${KEY}`);
        assert.deepEqual(json(calls[1]), { model: "gpt-image-2", prompt: "窗邊的貓\n\n手機隨手實拍：現場光、自然色彩、手機原相機質感。", size: "1024x1536", quality: "high" });
        const form = calls[2].body as FormData;
        assert.deepEqual([...form.keys()], ["model", "prompt", "size", "quality", "image"]);
        assert.deepEqual(["model", "size", "quality"].map(key => form.get(key)), ["gpt-image-2", "1024x1536", "high"]);
        checkGuide(String(form.get("prompt")));
        const file = form.get("image") as File;
        assert.deepEqual([file.name, file.type, Buffer.from(await file.arrayBuffer()).toString("base64")], ["reference.gif", "image/gif", GIF]);
    }
});

test("Base URL 各種寫法都換算到同一個原生網址；只認官方主機", async () => {
    for (const baseUrl of [GOOGLE, "https://generativelanguage.googleapis.com/v1beta/openai", "https://generativelanguage.googleapis.com/v1beta", "https://generativelanguage.googleapis.com", `${GOOGLE}images/generations`]) {
        calls = [];
        use({ baseUrl, model: "gemini-2.5-flash-image" });
        await draw();
        assert.deepEqual(calls.map(call => call.url), [NATIVE]);
    }
    assert.deepEqual(["https://generativelanguage.googleapis.com.evil.test/v1", "https://evil.test/generativelanguage.googleapis.com", "generativelanguage.googleapis.com", ""].map(isGoogleImageBaseUrl), [false, false, false, false]);
});

test("尺寸對應比例：三種選項、auto 不送、其他寫法取最接近的", async () => {
    assert.deepEqual(["1024x1024", "1024x1536", "1536x1024", "auto", "", undefined, "1792x1024", "0x5"].map(googleAspectRatio), ["1:1", "2:3", "3:2", undefined, undefined, undefined, "16:9", undefined]);
    use({ size: "auto" });
    await draw();
    assert.deepEqual(json(calls[0]).generationConfig, { responseModalities: ["TEXT", "IMAGE"] });
});

test("404：帶圖說不支援參考圖，不帶圖才說 Base URL；不重送、不偷換", async () => {
    respond = () => new Response("", { status: 404 });
    const noReference = "「OpenAI · 陸聞川」生圖失敗：這個服務不支援參考圖，到「影像生成 API」換一組支援的，或關掉這個角色的參考圖（404）";
    for (const mode of ["direct", "server"] as const) {
        corsBlocked = mode === "server";
        calls = [];
        use({ requestMode: mode, baseUrl: `https://gone-${mode}.fake.local/v1` });
        assert.equal(await say(() => draw()), noReference);
        assert.equal(calls.length, 1);
        assert.match(await say(() => draw(false)), /生圖失敗：Base URL 不對，到「影像生成 API」檢查，通常結尾是 \/v1（404）/);
        assert.equal(calls.length, 2);
    }
    corsBlocked = false;
    // Google 原生：網址是固定的，404 就是模型名稱不對；帶不帶圖、直連和伺服器都一樣，不重送
    for (const mode of ["direct", "server"] as const) for (const reference of [false, true]) {
        corsBlocked = mode === "server";
        calls = [];
        use({ requestMode: mode });
        assert.equal(await say(() => draw(reference)), "「OpenAI · 陸聞川」生圖失敗：找不到這個模型，到「影像生成 API」檢查模型名稱（404）");
        assert.equal(calls.length, 1);
    }
    corsBlocked = false;
    // Imagen 走的是相容端點，照舊說 Base URL
    use({ model: "imagen-4.0-generate-001" });
    assert.match(await say(() => draw(false)), /Base URL 不對.*Google 的結尾是 \/v1beta\/openai（404）/);
    use();
    // 服務商說得出是模型的問題，就說模型
    respond = () => Response.json({ error: { code: 404, message: "models/gemini-9 is not found for API version v1beta, or is not supported for generateContent." } }, { status: 404 });
    assert.match(await say(() => draw()), /生圖失敗：找不到這個模型，到「影像生成 API」檢查模型名稱（404）/);
    assert.equal(explainProviderError(new Error("API 錯誤 404: page not found")), "Base URL 不對，到「API 設定」檢查，通常結尾是 /v1（404）");
});

test("沒有給圖的回應：審查擋下、只有草圖、只有文字，各有說明，也不重試", async () => {
    use();
    const reply = async (body: object, status = 200) => { calls = []; respond = () => Response.json(body, { status }); const text = await say(() => draw()); assert.equal(calls.length, 1); return text; };
    assert.match(await reply({ candidates: [{ finishReason: "IMAGE_SAFETY", content: {} }] }), /生圖失敗：Google 的內容審查擋下了這張圖，換個畫面描述或參考圖再試（IMAGE_SAFETY）/);
    assert.match(await reply({ promptFeedback: { blockReason: "PROHIBITED_CONTENT" } }), /內容審查擋下.*（PROHIBITED_CONTENT）/);
    assert.match(await reply({ candidates: [{ finishReason: "STOP", content: { parts: [{ thought: true, inlineData: { mimeType: "image/png", data: "AAAA" } }] } }] }), /沒有給圖片，到「影像生成 API」/);
    assert.match(await reply({}), /沒有給圖片，到「影像生成 API」/);
    assert.match(await reply({ error: { message: "Request payload size exceeds the limit: 104857600 bytes." } }, 400), /參考圖太大/);
    respond = () => image({ inline_data: { mime_type: "image/gif", data: GIF } });
    assert.equal((await draw())?.mimeType, "image/gif");
    // 伺服器轉發時審查說明一樣帶得回來
    corsBlocked = true;
    use({ requestMode: "server" });
    respond = () => Response.json({ promptFeedback: { blockReason: "SAFETY" } });
    assert.match(await say(() => draw()), /內容審查擋下/);
    serverStatus = 413;
    assert.match(await say(() => draw()), /參考圖太大，送不出去/);
});

test("Imagen 不收參考圖：先說清楚，不送出去", async () => {
    for (const mode of ["direct", "server"] as const) {
        use({ requestMode: mode, model: "models/imagen-4.0-generate-001" });
        assert.equal(await say(() => draw()), "「OpenAI · 陸聞川」生圖失敗：「imagen-4.0-generate-001」不收參考圖，到「影像生成 API」換成 Gemini 的生圖模型，或關掉這個角色的參考圖");
    }
    assert.equal(calls.length, 0);
});

test("Imagen 不帶圖照舊走 /images/generations；模型名前面有沒有 models/ 都認得", async () => {
    for (const mode of ["direct", "server"] as const) for (const model of ["imagen-4.0-generate-001", "models/imagen-4.0-generate-001", " models/Imagen-4.0-generate-001"]) {
        corsBlocked = mode === "server";
        calls = [];
        use({ requestMode: mode, model });
        assert.equal((await draw(false))?.usedReferenceImage, false);
        assert.deepEqual(calls.map(call => call.url), ["https://generativelanguage.googleapis.com/v1beta/openai/images/generations"]);
        assert.equal(calls[0].headers.Authorization, `Bearer ${KEY}`);
        assert.equal(json(calls[0]).size, "1024x1536");
    }
});

test("設定頁的「測試生圖」：照存檔送，Google 不帶圖走原生；auto 不送比例", async () => {
    use({ model: "gemini-3.1-flash-image", size: "auto" });
    // 跟設定頁按下去時送的一樣：直接帶存檔、沒有角色
    const settings = { ...loadImageGenerationSettings(), enabled: true };
    const result = await generateImageFromConfiguredApi({ description: "一張放在桌面上的白色咖啡杯", useReferenceImage: false, settings });
    assert.equal(result?.usedReferenceImage, false);
    assert.deepEqual(calls.map(call => call.url), [NATIVE.replace("gemini-2.5-flash-image", "gemini-3.1-flash-image")]);
    assert.deepEqual(json(calls[0]), { contents: [{ role: "user", parts: [{ text: "一張放在桌面上的白色咖啡杯" }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"] } });
});

test("金鑰不出現在網址和錯誤訊息；直連不通時說得出改成伺服器轉發", async () => {
    const logged: string[] = [];
    const original = console.warn;
    console.warn = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
    use();
    respond = () => Response.json({ error: { message: `bad ${KEY}` } }, { status: 400 });
    const texts = [await say(() => draw()), await say(() => generateMomentPhotoUrl("貓", "c_a", true))];
    corsBlocked = true;
    texts.push(await say(() => draw()));
    assert.match(texts[2], /瀏覽器直連失敗.*改成「伺服器轉發」/);
    use({ requestMode: "server" });
    texts.push(await say(() => draw()));
    console.warn = original;
    assert.ok(calls.length >= 3);
    for (const text of [...texts, ...logged, ...calls.map(call => call.url)]) assert.ok(!text.includes(KEY), text);
});

const chatImage = (sessionId: string, senderCharacterId?: string) => pushChatMessage({
    sessionId, role: "assistant", content: "", mediaType: "image", senderCharacterId, mediaData: { ...createPendingChatGeneratedImageData(undefined, "窗邊的貓"), useReferenceImage: true },
});
const diary = { id: "d1", characterId: "c_a", characterName: "甲", title: "河堤", body: "走了一圈", blocks: [], tags: [], mood: "", weather: "" } as unknown as DiaryEntry;

test("每個入口：私聊、群聊、重新生成、朋友圈、日記，Google 和其他服務商、直連和伺服器", async () => {
    for (const google of [true, false]) for (const mode of ["direct", "server"] as const) {
        corsBlocked = mode === "server";
        calls = [];
        const baseUrl = google ? GOOGLE : `https://entry-${mode}.fake.local/v1`;
        use({ requestMode: mode, baseUrl });
        const own = await generateAndApplyChatGeneratedImage(chatImage("s_one"), "c_a");
        assert.equal(own.mediaData?.imageGenerationUsedReference, true);
        await retryChatGeneratedImage(own, "c_a");
        assert.equal((await retryChatGeneratedImage(own, "c_a", "窗邊的狗", false)).mediaData?.imageGenerationUsedReference, false);
        await generateAndApplyChatGeneratedImage(chatImage("s_group", "c_b"), "c_b");
        assert.match(await generateMomentPhotoUrl("窗邊的貓", "c_a", true), /^asset:\/\//);
        const post = { id: "m1", authorType: "character", authorId: "c_a", content: "", photoDescription: "貓", photoUseReferenceImage: true, photoGenerationStatus: "failed", likes: [], comments: [], createdAt: new Date().toISOString() } as unknown as MomentPost;
        saveMomentPosts([post]);
        await retryMomentGeneratedPhoto(post);
        assert.equal(loadMomentPosts()[0].photoGenerationStatus, "generated");
        saveDiaryEntries([diary]);
        assert.equal(await generateDiaryPhoto(diary), null);
        const kind = calls.map(call => call.url.includes(":generateContent") ? "native" : call.url.split("/").at(-1));
        const ref = google ? "native" : "edits", plain = google ? "native" : "generations";
        if (google) assert.deepEqual(calls.map(call => json(call).contents[0].parts.length), [2, 2, 1, 2, 2, 2, 1]);
        // 日記本來就不帶參考圖
        assert.deepEqual(kind, [ref, ref, plain, ref, ref, ref, plain]);
        assert.ok(calls.every(call => call.from === (mode === "server" ? "server" : "browser")));
    }
});
