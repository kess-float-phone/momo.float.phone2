// 生圖帶誰的參考圖：照描述分出入鏡的人和拍攝者；每條送圖路徑的張數、順序、說明；發照片的預設說明
import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import Dexie from "dexie";
import { POST } from "../../app/api/image-generation/route";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { saveCharacters } from "../../lib/character-storage";
import type { Character } from "../../lib/character-types";
import { saveChatImageToIndexedDB } from "../../lib/chat-asset-storage";
import { pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { createPendingChatGeneratedImageData, generateAndApplyChatGeneratedImage, retryChatGeneratedImage, retryMomentGeneratedPhoto } from "../../lib/generated-image-retry";
import { generateImageFromConfiguredApi, hasCharacterReferenceImage } from "../../lib/image-generation-service";
import { createCssAssetFromGeneratedImage } from "../../lib/css-asset-tools";
import { generateDiaryPhoto } from "../../lib/diary-photo";
import { buildRoomImagePrompt } from "../../lib/dwelling-image";
import { describeForImage, detectPhotoShot, resolvePhotoCast } from "../../lib/image-photo-cast";
import { generateMomentPhotoUrl } from "../../lib/moments-engine";
import { saveMomentPosts } from "../../lib/moments-storage";
import type { MomentPost } from "../../lib/moments-types";
import { adaptPresetFactoryText } from "../../lib/preset-factory-compat";
import { currentPresetText } from "../../lib/preset-current";
import { loadImageGenerationSettings, saveBindingConfig, saveImageGenerationSettings, saveUserIdentities } from "../../lib/settings-storage";
import type { ImageGenerationSettings } from "../../lib/settings-types";
import "./helpers/fake-idb";

const table = Object.getPrototypeOf((new Dexie("stub") as unknown as { Table: { prototype: object } }).Table.prototype) as Record<string, unknown>;
table.put = async (row: { id: string }) => row.id;
(globalThis as { FileReader?: unknown }).FileReader = class {
    result = "";
    onload?: () => void;
    async readAsDataURL(blob: Blob) { this.result = `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`; this.onload?.(); }
};

const gif = (tag: string) => Buffer.concat([Buffer.from("R0lGODlhAQABAAAAACw=", "base64"), Buffer.from(tag)]);
const GOOGLE = "https://generativelanguage.googleapis.com/v1beta/openai/";
const OTHER = "https://images.fake.local/v1";
type Sent = { url: string; prompt: string; fields: string[]; who: string[]; raw: string };
let calls: Sent[] = [];
let corsBlocked = false;
let inRoute = false;
const whoIs = (bytes: Buffer) => bytes.subarray(14).toString();
async function read(url: string, body: BodyInit): Promise<Sent> {
    if (body instanceof FormData) {
        const files = [...body.entries()].filter((entry): entry is [string, File] => typeof entry[1] !== "string");
        const who = await Promise.all(files.map(async ([, file]) => whoIs(Buffer.from(await file.arrayBuffer()))));
        const raw = [...body.entries()].map(([key, value]) => `${key} = ${typeof value === "string" ? value : `<圖檔 ${value.name}，內容是「${who[files.findIndex(([, file]) => file === value)]}」的參考圖>`}`).join("\n");
        return { url, prompt: String(body.get("prompt")), fields: files.map(([key]) => key), who, raw };
    }
    const data = JSON.parse(String(body));
    const parts = data.contents?.[0].parts as Array<{ text?: string; inlineData?: { data: string } }> | undefined;
    const who = (parts ?? []).flatMap(part => part.inlineData ? [whoIs(Buffer.from(part.inlineData.data, "base64"))] : []);
    const raw = JSON.stringify(data, null, 2).replace(/"data": "([^"]+)"/g, (_, b64: string) => `"data": "<「${whoIs(Buffer.from(b64, "base64"))}」的參考圖>"`).split("\\n").join("\n");
    return { url, prompt: parts ? parts[0].text! : data.prompt ?? data.input, fields: [], who, raw };
}
globalThis.fetch = (async (input: string, init: RequestInit) => {
    const url = String(input);
    if (url === "/api/image-generation") {
        inRoute = true;
        const res = await POST(new Request("http://localhost/api/image-generation", init) as never);
        const text = await res.text();
        inRoute = false;
        return new Response(text, { status: res.status, headers: res.headers });
    }
    if (corsBlocked && !inRoute) throw new TypeError("Failed to fetch");
    calls.push(await read(url, init.body as BodyInit));
    if (url.includes("novelai")) return new Response(gif("out"), { headers: { "content-type": "image/gif" } });
    const data = gif("out").toString("base64");
    return url.includes(":generateContent")
        ? Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/gif", data } }] } }] })
        : Response.json({ data: [{ b64_json: `data:image/gif;base64,${data}` }] });
}) as typeof fetch;

const PEOPLE = [{ id: "c_zhou", name: "周遠" }, { id: "c_lin", name: "林澄" }, { id: "c_shen", name: "沈以安" }];
const FEATURES: Record<string, string> = { c_zhou: "銀色短髮，左眼下有痣", c_lin: "黑色長髮，琥珀色眼睛" };
let refs: ImageGenerationSettings["characterReferences"] | undefined;
beforeEach(async () => {
    calls = []; corsBlocked = false;
    saveBindingConfig({ globalDefaults: {}, appDefaults: {}, characterBindings: [] });
    saveCharacters(PEOPLE.map(person => ({ ...person, avatar: null, persona: "", createdAt: "", updatedAt: "" }) as Character));
    saveUserIdentities([{ id: "u1", name: "小晴" }] as never);
    // 沈以安沒有參考圖，也沒有特徵
    refs ??= Object.fromEntries(await Promise.all(PEOPLE.slice(0, 2).map(async ({ id, name }) => [id, {
        assetId: await saveChatImageToIndexedDB(new Blob([gif(name)], { type: "image/gif" })), updatedAt: 1, enabled: true, featurePrompt: FEATURES[id],
    }])));
    use();
    saveChatSessions([
        { id: "s_one", contactId: "c_zhou", unreadCount: 0, updatedAt: "", isPinned: false },
        { id: "s_group", contactId: "group:s_group", isGroup: true, groupName: "群", participantIds: ["c_zhou", "c_lin"], unreadCount: 0, updatedAt: "", isPinned: false },
    ] as never);
});
function use(over: Record<string, unknown> = {}, top: Record<string, unknown> = {}) {
    saveImageGenerationSettings({
        ...loadImageGenerationSettings(), enabled: true, provider: "openai", characterReferences: refs!, activeOpenAiPresetId: "one",
        openaiPresets: [{ id: "one", name: "一", requestMode: "direct", apiKey: "fake-key-0000", baseUrl: OTHER, model: "gpt-image-2", size: "1024x1536", quality: "auto", extraPrompt: "", ...over }],
        ...top,
    } as ImageGenerationSettings);
}
const draw = (description: string, useReferenceImage = true, characterId = "c_zhou") =>
    generateImageFromConfiguredApi({ description, characterId, appId: "chat", useReferenceImage });
const photo = (sessionId: string, senderCharacterId: string, label: string, useReferenceImage = true) => pushChatMessage({
    sessionId, role: "assistant", content: "", mediaType: "image", senderCharacterId,
    mediaData: { ...createPendingChatGeneratedImageData(undefined, label), useReferenceImage },
});
const OBJECT = "手機隨手實拍：現場光、自然色彩、手機原相機質感。";
const DUMP = process.env.IMGWHO_DUMP;
const dump = (name: string, note: string) => {
    if (!DUMP) return;
    mkdirSync(DUMP, { recursive: true });
    writeFileSync(`${DUMP}/${name}.txt`, `${note}\n共呼叫 ${calls.length} 次生圖 API\n\n${calls.map((call, index) => `── 第 ${index + 1} 次：POST ${call.url}\n參考圖：${call.who.map((who, at) => `第 ${at + 1} 張＝${who}`).join("、") || "沒有帶"}\n\n${call.raw}`).join("\n\n")}\n`);
};

test("描述分得出入鏡的人和拍攝者", () => {
    const people = [...PEOPLE, { id: "c_mountain", name: "周遠山" }, { id: "c_sky", name: "程天空" }, { id: "me", name: "小晴" }];
    const cases: Array<[string, string]> = [
        ["周遠拍林澄，林澄坐在窗邊看書", "c_lin|c_zhou"],
        ["林澄被周遠拍下，側臉", "c_lin|c_zhou"],
        ["幫林澄拍的照片，逆光", "c_lin|c_zhou"],
        ["周遠拿著手機，拍下林澄", "c_lin|c_zhou"],
        ["入鏡：林澄。拍攝者：周遠。河堤", "c_lin|c_zhou"],
        ["周遠的視角，林澄走在前面", "c_lin|c_zhou"],
        ["林澄趴在桌上睡著，周遠偷拍", "c_lin|c_zhou"],
        ["林澄幫周遠拍，周遠靠著欄杆", "c_zhou|c_lin"],
        ["林澄幫我拍，靠著欄杆", "c_zhou|c_lin"],
        ["照片是林澄拍的，坐在草地上的背影", "c_zhou|c_lin"],
        ["小晴幫周遠拍，周遠坐在階梯上", "c_zhou|me"],
        ["周遠拍小晴，小晴回頭笑", "me|c_zhou"],
        ["周遠自拍，手臂距離", "c_zhou|"],
        ["周遠拍下自己的影子", "c_zhou|"],
        ["自拍，林澄靠在肩膀上", "c_zhou,c_lin|"],
        ["周遠和林澄合照，海邊", "c_zhou,c_lin|"],
        ["和林澄的合照", "c_zhou,c_lin|"],
        ["路人幫周遠和林澄拍，並肩", "c_zhou,c_lin|"],
        ["周遠拍林澄和沈以安的合照", "c_lin,c_shen|c_zhou"],
        ["林澄拍了拍周遠的肩膀", "c_lin,c_zhou|"],
        ["林澄側身近拍特寫", "c_lin|"],
        // 名字互相包含、只寫名、名字也是日常用詞
        ["周遠山站在街口", "c_mountain|"],
        ["以安靠在車窗", "c_shen|"],
        ["傍晚的天空，粉色的雲", "unnamed"],
        // 只是提到
        ["周遠拿著小晴送的花，低頭笑", "c_zhou|"],
        ["林澄穿著周遠的外套坐在沙發上", "c_lin|"],
        ["招牌寫著「林澄」，周遠站在前面", "c_zhou|"],
        ["周遠沒有入鏡，林澄在台上唱歌", "c_lin|"],
        // 沒有人
        ["周遠拍窗外的晚霞，畫面裡沒有人", "none|c_zhou"],
        ["周遠拍的晚霞", "none|c_zhou"],
        ["周遠拍林澄的書桌，上面有檯燈", "none|c_zhou"],
        ["桌上的咖啡，畫面裡沒有人", "none|"],
        ["旁邊沒有其他人，周遠坐在長椅", "c_zhou|"],
        ["坐在窗邊的側臉，暖光", "unnamed"],
        // 「拍桌」是拍桌子，「拍桌上的」是拍照
        ["周遠拍桌上的咖啡", "none|c_zhou"],
        ["周遠定時拍，坐在窗邊看書", "c_zhou|"],
    ];
    for (const [description, expected] of cases) {
        const cast = resolvePhotoCast({ description, people, senderId: "c_zhou", userId: "me", useReferenceImage: true });
        const got = cast.kind === "unnamed" ? "unnamed" : `${cast.subjects.join(",") || "none"}|${cast.photographerId ?? ""}`;
        assert.equal(got, expected, description);
    }
});

test("群組拍別人：只帶被拍的人，發圖者的參考圖和特徵都不帶", async () => {
    await generateAndApplyChatGeneratedImage(photo("s_group", "c_zhou", "周遠拍林澄，林澄坐在窗邊低頭看書，午後陽光"), "c_zhou");
    dump("1-群組拍別人", "周遠在群組發照片，拍的是林澄");
    assert.equal(calls.length, 1);
    const [{ url, who, fields, prompt }] = calls;
    assert.ok(url.endsWith("/images/edits"));
    assert.deepEqual([who, fields], [["林澄"], ["image"]]);
    assert.match(prompt, /【角色固定外觀】林澄：黑色長髮/);
    assert.match(prompt, /第 1 張：林澄/);
    assert.ok(prompt.startsWith("林澄坐在窗邊低頭看書，午後陽光\n"));
    assert.match(prompt, /- 拍別人：.*畫面裡只有被拍的人/);
    assert.ok(!prompt.includes("周遠"), "不提拍攝者的名字");
    assert.ok(!prompt.includes("銀色短髮"));
});

test("自拍：帶自己的，附參考圖用法；使用者的額外提示詞放最後並優先", async () => {
    use({ extraPrompt: "水彩畫風" });
    await generateAndApplyChatGeneratedImage(photo("s_one", "c_zhou", "周遠自拍，操場看台，手臂距離，笑得瞇起眼"), "c_zhou");
    dump("2-自拍", "周遠在私聊發自拍，使用者填了額外提示詞「水彩畫風」");
    const [{ who, prompt }] = calls;
    assert.deepEqual(who, ["周遠"]);
    for (const rule of ["禁止照抄參考圖的姿勢、表情、視線、構圖、背景和打光", "- 前置自拍：手機鏡頭的視角，握手機的手在畫面外，畫面裡不出現手機", "自然放鬆的神情，真實皮膚紋理，手機原相機質感，現場光，背景大致清晰，手和物品比例正常", "描述有指定表情、姿勢、打光的，照描述", "沒有浮水印和相機介面", "像真人被手機拍到的照片。參考圖是插畫也一樣：五官、髮型仍要認得出是參考圖裡的人"]) assert.ok(prompt.includes(rule), rule);
    assert.doesNotMatch(prompt, /皺眉|噘嘴|缺手|多手指|比臉還大|塑膠感/, "負面詞反而會把那個樣子帶出來");
    assert.ok(prompt.endsWith("【優先要求】跟上面衝突時以這段為準，包括畫風：\n水彩畫風"));
});

test("兩人同框：兩張都帶，標號跟實際順序一致，只用一種畫風；直連、伺服器、Google 都一樣", async () => {
    const description = "周遠和林澄合照，別人幫忙拍，海邊並肩大笑";
    await draw(description);
    dump("3-兩人同框", "周遠和林澄合照，兩個人的參考圖畫風不同（OpenAI 相容）");
    const order = (sent: Sent) => { sent.who.forEach((name, index) => assert.match(sent.prompt, new RegExp(`第 ${index + 1} 張：${name}`))); return sent.who; };
    assert.deepEqual([order(calls[0]), calls[0].fields], [["周遠", "林澄"], ["image[]", "image[]"]]);
    assert.match(calls[0].prompt, /像真人被手機拍到的照片。.*每個人五官、髮型仍要認得出.*整張只用一套打光，禁止像拼貼/);
    use({ baseUrl: GOOGLE, model: "gemini-2.5-flash-image" });
    calls = [];
    await draw(description);
    dump("3b-兩人同框-Google", "同一張合照，走 Google 原生");
    assert.deepEqual(order(calls[0]), ["周遠", "林澄"]);
    corsBlocked = true;
    for (const baseUrl of [GOOGLE, "https://blocked.fake.local/v1"]) {
        use({ baseUrl, model: "gemini-2.5-flash-image", requestMode: "server" });
        calls = [];
        await draw(description);
        assert.equal(calls.length, 1);
        assert.deepEqual(order(calls[0]), ["周遠", "林澄"]);
    }
    // 只收一張的模型：送主角，另一個用文字補
    corsBlocked = false;
    use({ model: "dall-e-2" });
    calls = [];
    await draw(description);
    assert.deepEqual([calls[0].who, calls[0].fields], [["周遠"], ["image"]]);
    assert.match(calls[0].prompt, /林澄：黑色長髮/);
    assert.match(calls[0].prompt, /林澄也在畫面裡，但沒有參考圖/);
});

test("只拍景物：不帶任何人的參考圖和特徵", async () => {
    await draw("周遠拍窗外的晚霞，畫面裡沒有人");
    dump("4-只拍景物", "周遠拍晚霞，描述寫明沒有人");
    assert.ok(calls[0].url.endsWith("/images/generations"));
    assert.deepEqual(calls[0].who, []);
    assert.equal(calls[0].prompt, `窗外的晚霞\n\n${OBJECT}`);
});

test("沒寫名字：照舊用發圖者的；沒帶參考圖時只多一句手機實拍", async () => {
    await draw("坐在窗邊喝咖啡的側臉，柔和自然光");
    dump("5-沒寫名字", "周遠發照片，描述沒有寫名字");
    assert.deepEqual(calls[0].who, ["周遠"]);
    await draw("窗外的盤山公路", false);
    assert.equal(calls[1].prompt, `窗外的盤山公路\n\n【角色固定外觀】銀色短髮，左眼下有痣\n\n${OBJECT}`);
});

test("重新生成走同一套，照使用者選的開關；朋友圈也是", async () => {
    const first = await generateAndApplyChatGeneratedImage(photo("s_group", "c_zhou", "周遠自拍"), "c_zhou");
    const again = await retryChatGeneratedImage(first, "c_zhou", "周遠拍林澄，林澄站在燈塔前", true);
    await retryChatGeneratedImage(again, "c_zhou", undefined, false);
    dump("6-重新生成", "第 1 次是自拍；改描述成拍林澄、開著參考圖重生；再關掉參考圖重生");
    assert.deepEqual(calls.map(call => call.who), [["周遠"], ["林澄"], []]);
    assert.match(calls[2].prompt, /林澄：黑色長髮/);
    calls = [];
    await generateMomentPhotoUrl("周遠拍林澄，林澄在夜市", "c_zhou", true);
    const post = { id: "m1", authorType: "character", authorId: "c_zhou", content: "", photoDescription: "林澄幫周遠拍，周遠在夜市", photoUseReferenceImage: true, likes: [], comments: [], createdAt: new Date().toISOString() } as unknown as MomentPost;
    saveMomentPosts([post]);
    await retryMomentGeneratedPhoto(post);
    assert.deepEqual(calls.map(call => call.who), [["林澄"], ["周遠"]]);
});

test("沒有參考圖的人：使用者和沒設定的角色不會被套上別人的臉", async () => {
    await draw("周遠拍小晴，小晴回頭笑");
    assert.deepEqual(calls[0].who, []);
    assert.ok(!calls[0].prompt.includes("銀色短髮"));
    await draw("周遠和小晴合照");
    assert.deepEqual(calls[1].who, ["周遠"]);
    assert.match(calls[1].prompt, /小晴也在畫面裡，但沒有參考圖/);
    // 關掉的參考圖不送，特徵照帶
    use({}, { characterReferences: { ...refs, c_lin: { ...refs!.c_lin, enabled: false } } });
    await draw("周遠拍林澄，林澄在笑");
    assert.deepEqual(calls[2].who, []);
    assert.match(calls[2].prompt, /林澄：黑色長髮/);
    // 發圖者沒有參考圖、被拍的人有：重新生成時一樣有開關
    assert.equal(hasCharacterReferenceImage("c_shen"), false);
    assert.equal(hasCharacterReferenceImage("c_shen", "沈以安拍林澄"), true);
});

test("有人入鏡但沒有參考圖：也帶拍法和像真人；NovelAI 的描述說明不加長", async () => {
    await draw("周遠靠在欄杆上吃冰，朋友幫他拍", false);
    assert.match(calls[0].prompt, /【拍法】[\s\S]*【畫風】像真人被手機拍到的照片。/);
    assert.doesNotMatch(calls[0].prompt, /【參考圖】|參考圖是插畫/);
    const rule = createBuiltinPreset().prompts.map(item => item.content).find(text => text.includes("### 發照片"))!;
    assert.match(rule, /手在哪、看哪裡、拍得多近，禁止只寫一個名詞/);
    assert.match(currentPresetText("chat_output_format", rule), /手在哪、看哪裡/);
    saveImageGenerationSettings({ ...loadImageGenerationSettings(), provider: "novelai" });
    // 真的送出的那條路也要跟著換，不用重開
    for (const text of [adaptPresetFactoryText(rule), currentPresetText("chat_output_format", rule)]) {
        assert.doesNotMatch(text, /手在哪|看哪裡|拍得?多近/);
        assert.match(text, /禁止編出別人幫忙拍。\n/);
        assert.match(text, /\[照片:使用參考圖:（誰）（哪種拍法）（在哪）（光線）\]/);
    }
});

test("NovelAI：特徵跟著入鏡的人", async () => {
    const novelai = { apiKey: "pst-fake-0000", requestMode: "direct", activePresetId: "n", presets: [{ id: "n", name: "n", model: "nai-diffusion-4-5-full", resolution: "832x1216", steps: 28, scale: 5, sampler: "k_euler", positivePrompt: "best quality", negativePrompt: "" }] };
    use({}, { provider: "novelai", novelai });
    await draw("周遠拍林澄");
    await draw("周遠和林澄合照");
    await draw("周遠拍晚霞，畫面裡沒有人");
    await draw("1boy, smile");
    dump("7-NovelAI", "依序：拍別人、合照、只拍景物、沒寫名字");
    assert.deepEqual(calls.map(call => call.prompt), [
        "best quality, 黑色長髮，琥珀色眼睛, 林澄",
        "best quality, 周遠: 銀色短髮，左眼下有痣, 林澄: 黑色長髮，琥珀色眼睛, 周遠和林澄合照",
        "best quality, 晚霞",
        "best quality, 銀色短髮，左眼下有痣, 1boy, smile",
    ]);
});

test("發照片的說明：新預設寫明誰入鏡誰拍的；舊副本沒改過的換新，改過的不動", () => {
    const text = JSON.stringify(createBuiltinPreset());
    assert.equal(text.split("描述開頭寫清楚誰入鏡、誰拍的").length - 1, 5);
    const legacy = [
        "【格式】[照片:使用參考圖:描述] 或 [照片:不使用參考圖:描述]（生成{{char}}照片時必須使用參考圖，場景可不使用參考圖。）",
        "【格式】[角色名]: [照片:使用參考圖:描述] 或 [角色名]: [照片:不使用參考圖:描述]（生成角色本人照片時必須使用參考圖，場景可不使用參考圖。）",
        "- **照片中只要出現{{char}}本人，必須輸出[照片:使用參考圖:照片描述]；只有畫面完全不出現{{char}}、僅為景物、食物或物件時，才輸出[照片:不使用參考圖:照片描述]。**",
        "- 照片中只要出現{{char}}本人，必須使用參考圖；只有畫面完全不出現{{char}}、僅為景物、食物或物件時，才不使用參考圖。",
        "- 照片中只要出現發帖角色本人，必須使用參考圖；只有畫面完全不出現該角色、僅為景物、食物或物件時，才不使用參考圖。",
    ];
    for (const line of legacy) {
        const fresh = adaptPresetFactoryText(`前面\n${line}\n後面`);
        assert.match(fresh, /^前面\n[\s\S]*誰拍的[\s\S]*禁止寫成自己入鏡[\s\S]*\n後面$/);
        assert.ok(!text.includes(JSON.stringify(line).slice(1, -1)));
        assert.equal(adaptPresetFactoryText(fresh), fresh);
        assert.equal(adaptPresetFactoryText(`${line}我自己加的`), `${line}我自己加的`);
    }
});

test("手寫字條、便條、卡片：沒說有人就不附發圖者的長相；說了有人照舊", () => {
    const people = [{ id: "a", name: "周遠" }, { id: "b", name: "林澄" }];
    const cast = (description: string, extra = {}) => resolvePhotoCast({ description, people, senderId: "a", ...extra }).subjects;
    for (const text of ["只是林澄的手寫字條，寫著「周遠」", "一張手寫字條，上面寫著「早點睡」", "冰箱上的便利貼：記得吃飯", "桌上的便條紙", "手寫卡片，字有點歪"]) assert.deepEqual(cast(text), [], text);
    for (const text of ["拿著手寫字條，低頭笑", "字條旁邊露出我的手", "他舉著一張便條紙", "坐在窗邊寫字條", "窗邊的咖啡"]) assert.deepEqual(cast(text), ["a"], text);
    assert.deepEqual(cast("一張手寫字條", { useReferenceImage: true }), ["a"]);
    assert.deepEqual(cast("林澄拿著字條"), ["b"]);
});

test("五種拍法各只送自己那段；認不出來只送共用的", async () => {
    const RULES = { mirror: "- 對鏡自拍：", selfie: "- 前置自拍：", timer: "- 手機架著定時拍：", helper: "- 別人幫忙拍：", other: "- 拍別人：" };
    const cases: Array<[string, keyof typeof RULES | null]> = [
        ["周遠對鏡自拍，浴室，手機舉在胸前", "mirror"], ["周遠站在穿衣鏡前，右手拿著手機", "mirror"], ["鏡子裡的周遠，手機擋住半張臉", "mirror"],
        ["周遠自拍，操場看台", "selfie"], ["周遠對著鏡頭笑，前置自拍", "selfie"], ["周遠自拍，身後牆上有一面鏡子", "selfie"],
        ["周遠手機架著定時拍，正在流理台前切菜", "timer"], ["手機架著定時自拍，周遠靠在沙發上", "timer"], ["周遠對著鏡子刮鬍子，手機架在洗手台上定時拍", "timer"],
        ["路人幫周遠拍，周遠坐在階梯上", "helper"], ["林澄幫周遠拍，靠著欄杆", "helper"], ["不是自拍，朋友幫忙拍，周遠站在橋上", "helper"],
        ["周遠拍林澄，林澄在看書", "other"], ["周遠拍林澄照鏡子", "other"], ["周遠拍林澄自拍的樣子", "other"],
        ["周遠坐在便利商店前", null], ["周遠和林澄合照，海邊", null], ["路人在旁邊拍手，周遠在唱歌", null],
    ];
    for (const [description, shot] of cases) {
        calls = [];
        await draw(description);
        const { prompt } = calls[0];
        assert.deepEqual(Object.entries(RULES).filter(([, rule]) => prompt.includes(rule)).map(([key]) => key), shot ? [shot] : [], description);
        assert.match(prompt, /自然放鬆的神情/, description);
        if (shot === "mirror") assert.ok(!prompt.includes("畫面裡不出現手機"), description);
    }
});

test("送生圖的字拿掉拍攝者和「畫面裡沒有人」；認不出句型照原文；存著的描述不動", async () => {
    const people = [...PEOPLE, { id: "me", name: "小晴" }];
    const cases: Array<[string, string]> = [
        ["畫面裡沒有人，周遠拍窗邊的貓", "窗邊的貓"],
        ["周遠拍桌上的咖啡，畫面裡沒有人，暖光", "桌上的咖啡，暖光"],
        ["畫面裡沒有人，桌上的咖啡", "桌上的咖啡"],
        ["桌上的咖啡。畫面裡沒有人。窗外下雨", "桌上的咖啡。窗外下雨"],
        ["周遠拍的是窗外的晚霞（畫面裡沒有人）", "窗外的晚霞"],
        ["晚霞，周遠拍，畫面裡沒有人", "晚霞"],
        ["周遠拍給小晴看的晚餐，畫面裡沒有人", "晚餐"],
        ["周遠拍巷子，畫面裡沒有人影的角落", "巷子，畫面裡沒有人影的角落"],
        ["周遠拍林澄，林澄坐在窗邊", "林澄坐在窗邊"],
        ["周遠拿著手機，拍下林澄", "林澄"],
        ["林澄被周遠拍下，側臉", "林澄，側臉"],
        ["周遠的視角，林澄走在前面", "林澄走在前面"],
        ["入鏡：林澄。拍攝者：周遠。河堤", "入鏡：林澄。河堤"],
        ["林澄幫我拍，靠著欄杆", "周遠，靠著欄杆"],
        // 沒有拍攝者、或拍攝者自己也在裡面：不動
        ["周遠自拍，操場", "周遠自拍，操場"],
        ["周遠昨天拍壞的那盞燈還亮著，林澄蹲在旁邊", "周遠昨天拍壞的那盞燈還亮著，林澄蹲在旁邊"],
        ["林澄拍了拍周遠的肩膀", "林澄拍了拍周遠的肩膀"],
        ["路人幫周遠拍，周遠坐著", "路人幫周遠拍，周遠坐著"],
    ];
    for (const [description, expected] of cases) {
        const cast = resolvePhotoCast({ description, people, senderId: "c_zhou", userId: "me", useReferenceImage: true });
        assert.equal(describeForImage(description, cast, people), expected, description);
    }
    const label = "周遠拍桌上的咖啡，畫面裡沒有人";
    const saved = await generateAndApplyChatGeneratedImage(photo("s_one", "c_zhou", label, false), "c_zhou");
    assert.equal(calls[0].prompt, `桌上的咖啡\n\n${OBJECT}`);
    assert.equal(saved.mediaData?.label, label);
});

test("手機實拍只用在聊天、朋友圈、日記：棲所、素材、自裝 App 都不加", async () => {
    const at = (appId: string | undefined) => generateImageFromConfiguredApi({ description: "桌上的咖啡", characterId: "c_zhou", appId, useReferenceImage: false });
    for (const appId of ["chat", "group_chat", "moments", "diary"]) { calls = []; await at(appId); assert.ok(calls[0].prompt.endsWith(OBJECT), appId); }
    for (const appId of ["custom_app:x", "dwelling", undefined]) { calls = []; await at(appId); assert.doesNotMatch(calls[0].prompt, /手機|拍法/, String(appId)); }
    calls = [];
    await createCssAssetFromGeneratedImage({ description: "周遠自拍的貼紙", characterId: "c_zhou", useReferenceImage: true }).catch(() => undefined);
    assert.ok(calls[0].prompt.startsWith("周遠自拍的貼紙\n"));
    assert.match(calls[0].prompt, /參考圖只用來認五官和髮型/);
    assert.doesNotMatch(calls[0].prompt, /手機|拍法|畫風/);
    calls = [];
    await generateImageFromConfiguredApi({ description: buildRoomImagePrompt({ id: "r", name: "書房", en: "", description: "", imagePrompt: "周遠的書房，左邊是書桌", furniture: [] } as never), characterId: "c_zhou", appId: "dwelling" });
    assert.match(calls[0].prompt, /^周遠的書房，左邊是書桌。/);
    assert.doesNotMatch(calls[0].prompt, /手機|銀色短髮/);
});

test("日記：寫明誰入鏡才送參考圖；風景照不帶人，標題的人名拿掉；沒寫畫面不送正文", async () => {
    const entry = (id: string, over: object) => ({ id, characterId: "c_zhou", characterName: "周遠", title: "和林澄的河堤", dateLabel: "", mood: "平靜", weather: "晴", tags: [], body: "", blocks: [], trigger: "manual", createdAt: "", updatedAt: "", ...over }) as never;
    const send = async (id: string, over: object) => { calls = []; await generateDiaryPhoto(entry(id, over)).catch(() => undefined); assert.equal(calls.length, 1, id); return calls[0]; };
    const named = await send("d1", { blocks: [{ type: "image", description: "周遠坐在河堤上看水面", caption: "傍晚" }] });
    assert.deepEqual(named.who, ["周遠"]);
    assert.match(named.prompt, /【拍法】/);
    for (const description of ["橋下的水面，夕陽", "坐在窗邊的側臉，暖光", "周遠拍橋下的水面，畫面裡沒有人"]) {
        const { who, prompt } = await send(`d2${description}`, { blocks: [{ type: "image", description, caption: "林澄的河堤" }] });
        assert.deepEqual(who, [], description);
        assert.doesNotMatch(prompt, /林澄|周遠|銀色短髮|黑色長髮|拍法|沒有人/, description);
        assert.ok(prompt.includes("。河堤。"), prompt);
        assert.ok(prompt.endsWith(OBJECT));
    }
    const plain = await send("d3", { body: "今天跟林澄吵了一架。後來一個人走到海邊，吹了很久的風。" });
    assert.deepEqual(plain.who, []);
    assert.match(plain.prompt, /日記標題：河堤。天氣：晴。氣氛：平靜。畫面主體：海邊。/);
    assert.doesNotMatch(plain.prompt, /林澄|周遠|吵了一架|銀色短髮/);
});
