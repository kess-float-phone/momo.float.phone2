// 生圖、語音、角色電腦的設定：等結果的時候改過、取消過、換過的，不能被舊結果蓋回去；金鑰不會跑到別家
import "./helpers/env";
import * as cloneLock from "../../lib/voice-clone-lock";
import test from "node:test";
import assert from "node:assert/strict";
import { mountFile } from "./helpers/mount-file";
import * as store from "../../lib/settings-storage";
import * as drafts from "../../lib/settings-drafts";
import * as voiceModels from "../../lib/voice-models";
import { synthesizeSpeech } from "../../lib/tts-service";
import * as nai from "../../lib/novelai-image-config";
import * as computer from "../../lib/agent-computer";
import { getActiveImageGenerationBindingId } from "../../lib/image-generation-binding";

type Node = { type: unknown; props: Record<string, any> };
const later = <T = any>() => { let done!: (value?: any) => void; const promise = new Promise<T>(resolve => { done = resolve; }); return { done, promise }; };
const words = (node: Node) => [node.props.children].flat(9).filter(kid => typeof kid === "string").map((kid: string) => kid.trim()).join("");
const inside = (node: Node): string => [node.props.children].flat(9).map((kid: any) => typeof kid === "string" ? kid : kid?.props ? inside(kid) : "").join("");
const button = (nodes: Node[], label: string) => nodes.find(node => node.props["aria-label"] === label || node.type === "button" && (words(node) === label || inside(node).trim() === label));
const input = (nodes: Node[], placeholder: string) => nodes.find(node => node.props.placeholder === placeholder && node.props.onChange)!.props;
const typed = (value: string) => ({ target: { value } });
const shows = (nodes: Node[], text: string) => nodes.some(node => words(node).includes(text));

// ── 生圖 ──
function picturePage(patch: Record<string, unknown> = {}, images: Record<string, string> = {}) {
    const base = store.DEFAULT_IMAGE_GENERATION_SETTINGS;
    store.saveImageGenerationSettings({ ...base, apiKey: "fixture", size: "auto", novelai: { ...base.novelai, apiKey: "fixture-2" }, ...patch } as any);
    const window = Object.assign(new EventTarget(), { requestAnimationFrame: () => 0, cancelAnimationFrame() {} });
    const decoding: any[] = [], pickers: any[] = [], calls: any[] = [], models = later<string[]>(), picture = later();
    const page = mountFile("components/settings/image-generation-settings.tsx", "ImageGenerationSettings", {
        "@/lib/settings-storage": store, "@/lib/novelai-image-config": nai, "@/lib/character-storage": { loadCharacters: () => [{ id: "a", name: "周遠" }, { id: "b", name: "林澄" }] }, "@/lib/character-view": { orderCharacters: (list: unknown) => list },
        "@/lib/chat-asset-storage": { getChatImageFromIndexedDB: async (id: string) => images[id] ?? null, saveChatImageToIndexedDB: async (file: any) => file.id },
        "@/lib/image-generation-service": { filterLikelyImageModels: (list: unknown) => list, fetchImageGenerationModels: () => models.promise, fetchNovelAiModels: () => models.promise, generateImageFromConfiguredApi: (args: unknown) => { calls.push(args); return picture.promise; }, redactImageSecrets: (text: string) => text },
        "@/lib/theme-storage": { deleteThemeAsset: async () => undefined, describeAssetSaveError: (error: Error) => error.message },
    }, { window, URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} }, HTMLElement: class {}, document: { createElement: (tag: string) => { const made: any = { click() {} }; (tag === "img" ? decoding : pickers).push(made); return made; } } });
    const draw = () => page.render(); draw(); draw();
    return {
        draw, calls, models, picture, decoding, read: store.loadImageGenerationSettings,
        upload(id: string) { (button(draw(), "選擇參考圖") ?? button(draw(), "更換參考圖"))!.props.onClick(); const picker = pickers.at(-1); picker.files = [{ id }]; return picker.onchange() as Promise<void>; },
        choose: (index: number) => draw().filter(node => String(node.props.className ?? "").startsWith("menu-item w-full text-left"))[index].props.onClick(),
        engine: (value: string) => draw().find(node => node.props.onChange && ["openai", "novelai"].includes(node.props.value))!.props.onChange(typed(value)),
    };
}

test("上傳參考圖要一會兒：這中間打的特徵、收回的圖床授權、別人的圖都還在", async () => {
    const page = picturePage({ imageHosting: { ...store.DEFAULT_IMAGE_GENERATION_SETTINGS.imageHosting, provider: "imgbb", allowMascotUpload: true } });
    const first = page.upload("甲圖");
    page.draw().find(node => String(node.props.placeholder ?? "").startsWith("例：黑色"))!.props.onChange(typed("粉紅色頭髮"));
    page.draw().find(node => node.props.label === "允許小卷上傳圖床")!.props.onChange(false);
    page.choose(1);
    const second = page.upload("乙圖"); page.decoding[1].onload(); await second;
    page.decoding[0].onload(); await first;
    const refs = page.read().characterReferences;
    assert.equal(refs.a.assetId, "甲圖"); assert.equal(refs.a.featurePrompt, "粉紅色頭髮"); assert.equal(refs.b.assetId, "乙圖");
    assert.equal(page.read().imageHosting.allowMascotUpload, false);
});

test("同一個人連選兩張：以後選的為準", async () => {
    const page = picturePage(); const first = page.upload("先"), second = page.upload("後");
    page.decoding[1].onload(); await second; page.decoding[0].onload(); await first;
    assert.equal(page.read().characterReferences.a.assetId, "後");
});

test("補充提示：刪掉的比例句不加回來；句子裡自己寫的不砍；換尺寸只換自動加的那行", () => {
    for (const extraPrompt of ["只畫小狗", "我想要【畫面比例】由畫家決定，旁邊加隻貓\n下雪"]) {
        const page = picturePage({ size: "1024x1024", extraPrompt }); assert.equal(page.read().extraPrompt, extraPrompt);
    }
    const page = picturePage({ size: "1024x1024", extraPrompt: "雪景" });
    const size = (value: string) => page.draw().find(node => node.props.onChange && ["auto", "1024x1024", "1024x1536"].includes(node.props.value))!.props.onChange(typed(value));
    size("1024x1536"); assert.match(page.read().extraPrompt, /^雪景\n【畫面比例】豎向/);
    size("1024x1024"); assert.match(page.read().extraPrompt, /^雪景\n【畫面比例】正方形[^\n]*$/);
    size("auto"); assert.equal(page.read().extraPrompt, "雪景");
});

test("補充提示：舊版自動加的那行打開設定就拿掉，每一組都清；她自己寫的一個字都不少", () => {
    // 舊版是簡體：用現在的字換回去，檔案裡不放簡體
    const old = (text: string) => [["畫", "\u753b"], ["構", "\u6784"], ["圖", "\u56fe"], ["豎", "\u7ad6"], ["橫", "\u6a2a"]].reduce((out, [from, to]) => out.split(from).join(to), text);
    const now = "【畫面比例】豎向 2:3 構圖，vertical portrait composition", was = old(now);
    const square = old("【畫面比例】正方形 1:1 構圖，square 1:1 composition"), wide = old("【畫面比例】橫向 3:2 構圖，horizontal landscape composition");
    for (const [before, after] of [
        [`${was}\n${now}`, now], [was, ""], [`雪景\n${was}`, "雪景"], [`${was}\n雪景，不要字`, "雪景，不要字"], [`雪景\n\n${was}\n  不要字\n${now}`, `雪景\n\n  不要字\n${now}`],
        [`${was}，暖色調`, "暖色調"], [`${square}\n${wide}\n雪景`, "雪景"],
        // 她自己寫的：不動
        [`我想要${was}`, `我想要${was}`], [old("【畫面比例】由畫家決定"), old("【畫面比例】由畫家決定")], [old("【畫面比例】豎向 2:3"), old("【畫面比例】豎向 2:3")], [old("豎向 2:3 構圖"), old("豎向 2:3 構圖")], ["雪景 \n", "雪景 \n"],
    ]) {
        const base = { id: "a", name: "甲", requestMode: "direct", apiKey: "fixture", baseUrl: "https://x.invalid/v1", model: "m", size: "1024x1536", quality: "auto", extraPrompt: before };
        const page = picturePage({ size: "1024x1536", extraPrompt: before, openaiPresets: [base, { ...base, id: "b", name: "乙" }], activeOpenAiPresetId: "a" });
        assert.deepEqual([page.read().extraPrompt, ...page.read().openaiPresets!.map(preset => preset.extraPrompt)], [after, after, after], before);
        assert.equal(page.read().openaiPresets![1].name, "乙");
    }
    // 換尺寸也認得，不會疊兩行
    const page = picturePage({ size: "1024x1536", extraPrompt: "雪景" });
    page.draw().find(node => node.props.onChange && node.props.value === "1024x1536")!.props.onChange(typed("1024x1024"));
    assert.equal(page.read().extraPrompt.split("\n").length, 2);
});

test("NovelAI 模型名稱不合規則：不拿別的模型去測，說清楚；合規則的照測", () => {
    const page = picturePage({ provider: "novelai" }), box = () => input(page.draw(), "nai-diffusion-4-curated-preview");
    box().onChange(typed("自訂 １２３")); button(page.draw(), "測試生圖")!.props.onClick();
    assert.equal(page.calls.length, 0); assert.ok(shows(page.draw(), "沒有「自訂 １２３」這種模型名稱"));
    box().onChange(typed("nai-diffusion-3")); button(page.draw(), "測試生圖")!.props.onClick();
    assert.equal(page.calls[0].settings.novelai.presets[0].model, "nai-diffusion-3");
});

test("抓模型、驗證時換了網址或清掉憑證：舊結果不算；沒換的照常顯示", async () => {
    const moved = picturePage(); const wait = button(moved.draw(), "抓取模型")!.props.onClick();
    input(moved.draw(), "https://api.example.com/v1").onChange(typed("https://second.invalid")); moved.models.done(["舊模型"]); await wait;
    assert.equal(shows(moved.draw(), "已抓取"), false);
    const token = picturePage({ provider: "novelai" }); const check = button(token.draw(), "驗證 Token")!.props.onClick();
    input(token.draw(), "pst-...").onChange(typed("")); token.models.done(["m"]); await check;
    assert.equal(shows(token.draw(), "Token 有效"), false);
    const same = picturePage(); const usual = button(same.draw(), "抓取模型")!.props.onClick(); same.models.done(["m"]); await usual;
    assert.ok(shows(same.draw(), "已抓取 1 個模型"));
});

test("測試途中換引擎：成功訊息寫明是換之前測的；NovelAI 方案失效不會變成 OpenAI 的", async () => {
    const page = picturePage(); const wait = button(page.draw(), "測試生圖")!.props.onClick(); page.engine("novelai"); page.picture.done({ blob: {} }); await wait;
    assert.ok(shows(page.draw(), "換引擎前測的：測試生圖成功"));
    const settings: any = picturePage({ provider: "novelai" }).read(); settings.novelai.activePresetId = "不見了";
    assert.equal(getActiveImageGenerationBindingId(settings), `novelai:${settings.novelai.presets[0].id}`);
});

// ── 語音 ──
const profile = { id: "v", name: "甲", provider: "Minimax", apiKey: "fixture-old", baseUrl: "https://api.minimaxi.com/v1", region: "", model: "speech-2.8-turbo", defaultVoice: "male-qn-qingse", enableSTT: true, enableTTS: true } as any;
function voicePage(list: any[] = [profile]) {
    store.saveVoiceConfigs(list);
    const speech = later(), reply = later<Response>(), models = later<string[]>(), alerts: string[] = [], players: any[] = [], posts: string[] = [], sent: any[] = [], urls = new Set<string>();
    class Audio { onended?: () => void; onerror?: () => void; playing = false; constructor() { players.push(this); } async play() { this.playing = true; } pause() { this.playing = false; } }
    const page = mountFile("components/settings/voice-settings.tsx", "VoiceSettings", {
        "@/lib/settings-storage": store, "@/lib/settings-drafts": drafts, "@/lib/settings-delete-notice": { describeDeleteImpact: () => "" },
        "@/lib/voice-clone-lock": cloneLock, "@/lib/voice-models": { ...voiceModels, fetchVoiceModels: () => models.promise }, "@/lib/tts-service": { synthesizeSpeech: (_: string, config: unknown) => { sent.push(config); return speech.promise; } },
        "../phone-settings-app": { SettingsContext: { val: { setSubpageRightAction() {} } } },
    }, { Audio, alert: (text: string) => alerts.push(text), URL: { createObjectURL: () => { urls.add("blob:x"); return "blob:x"; }, revokeObjectURL: (url: string) => urls.delete(url) }, fetch: async (url: string) => { posts.push(url); return url.endsWith("files/upload") ? Response.json({ file_id: 1 }) : reply.promise; } });
    const draw = () => page.render(), press = (label: string) => button(draw(), label)!.props.onClick();
    draw(); draw(); press("編輯 甲"); draw();
    return {
        draw, press, speech, reply, models, alerts, players, posts, sent, urls, leave: () => page.leave(), read: () => store.loadVoiceConfigs(),
        key: (value: string) => input(draw(), "輸入金鑰…").onChange(typed(value)), keyNow: () => input(draw(), "輸入金鑰…").value,
        provider: (value: string) => draw().find(node => node.type === "select" || (node.props.onChange && ["OpenAI", "MinimaxCN"].includes(node.props.value)))!.props.onChange(typed(value)),
        preview: () => draw().find(node => node.type === "button" && typeof node.props["data-active"] === "boolean")!.props.onClick(),
        clone(size = 1) { press("上傳複製音色"); input(draw(), "例：voice_xxx").onChange(typed("my_test_voice")); draw().find(node => node.props.onPick)!.props.onPick(new File([new Uint8Array(size)], "t.mp3")); return press("開始複製並寫入 Voice ID"); },
    };
}
const cloud = () => Response.json({ voices: [{ id: "new", name: "新音色" }] });

test("試填的金鑰同步到一半取消：別的帳戶的音色不寫進原本的方案；沒改金鑰的照樣收下", async () => {
    const page = voicePage(); page.key("fixture-new"); const wait = page.press("同步音色列表"); page.press("取消"); page.draw(); page.reply.done(cloud()); await wait;
    assert.equal(page.read()[0].customVoices, undefined);
    const usual = voicePage(); const sync = usual.press("同步音色列表"); usual.press("儲存"); usual.draw(); usual.reply.done(cloud()); await sync;
    assert.equal(usual.read()[0].customVoices?.[0].id, "new");
});

test("換服務商：上一家的金鑰不帶過去，換回來還在", async () => {
    const page = voicePage(); page.provider("OpenAI");
    assert.equal(page.keyNow(), ""); page.preview(); assert.equal(page.sent[0].apiKey, "");
    page.provider("MinimaxCN"); assert.equal(page.keyNow(), "fixture-old");
});

test("換金鑰後才到的模型清單不存進新的帳戶", async () => {
    const page = voicePage(); const wait = page.press("更新模型清單"); page.key("fixture-new"); page.draw(); page.models.done(["model-x"]); await wait; page.press("儲存");
    assert.equal(page.read()[0].customModels, undefined);
});

test("複製音色：回應讀不懂不換成預設，空檔不送出；成功的照樣換", async () => {
    const bad = voicePage(); bad.reply.done(new Response("不是 JSON")); await bad.clone(); bad.press("儲存"); assert.equal(bad.read()[0].defaultVoice, profile.defaultVoice);
    const empty = voicePage(); empty.reply.done(Response.json({})); await empty.clone(0); assert.equal(empty.posts.length, 0);
    const good = voicePage(); good.reply.done(Response.json({ base_resp: { status_code: 0 } })); await good.clone(); good.press("儲存"); assert.equal(good.read()[0].defaultVoice, "my_test_voice");
});

test("複製音色：送出途中連按、離開再回來都只送一次；人不在時複製好的，回來會提醒", async () => {
    const first = voicePage(), wait = first.clone(); await first.press("正在複製…"); first.leave();
    const back = voicePage(); assert.throws(() => back.clone()); await back.press("正在複製…"); assert.equal(back.posts.length, 0);
    first.reply.done(Response.json({ base_resp: { status_code: 0 } })); await wait; assert.equal(first.posts.length, 2, "上傳一次、複製一次");
    const again = voicePage(); again.press("上傳複製音色"); assert.ok(shows(again.draw(), "已經複製好了"));
});

test("打開語音頁、存方案：這一頁不認得的舊類型都還在", () => {
    const page = voicePage([profile, { ...profile, id: "old", provider: "Legacy" }]);
    assert.equal(page.read().length, 2); page.press("儲存"); assert.deepEqual(page.read().map(item => item.id), ["v", "old"]);
});

test("語音方案在別處刪掉：先說一聲再存", () => {
    const page = voicePage(); store.saveVoiceConfigs([]); page.press("儲存"); assert.equal(page.read().length, 0);
    assert.ok(shows(page.draw(), "已經在別的地方刪掉了")); page.press("儲存"); assert.equal(page.read().length, 1);
});

test("試聽：離開頁面就停、還在合成的回來也不播；播壞了只提示一次", async () => {
    const left = voicePage(); const wait = left.preview(); left.leave(); left.speech.done({}); await wait; assert.equal(left.players.length, 0);
    const playing = voicePage(); playing.speech.done({}); await playing.preview(); assert.equal(playing.players[0].playing, true); playing.leave(); assert.equal(playing.players[0].playing, false); assert.equal(playing.urls.size, 0);
    const broken = voicePage(); broken.speech.done({}); await broken.preview(); broken.players[0].onerror(); assert.equal(broken.alerts.length, 1);
});

// ── 角色電腦 ──
function computerPage() {
    computer.saveAgentComputerConfig({ endpoint: "https://test.invalid", token: "fixture", workshopEnabled: true });
    const status = later();
    const page = mountFile("components/settings/agent-computer-settings.tsx", "AgentComputerSettings", { "@/lib/agent-computer": { ...computer, testAgentComputer: () => status.promise }, "@/lib/internal-capability-storage": { getInternalCapability: () => undefined } });
    const draw = () => page.render({});
    const address = () => input(draw(), "https://ai-phone-agent-computer.xxx.workers.dev");
    return { draw, address, test: () => button(draw(), "連線測試並儲存")!.props.onClick(), finish: async () => { status.done({ ok: true, mode: "fs-only" }); await new Promise(done => setImmediate(done)); } };
}

test("角色電腦：測試中關掉的工坊、斷開的連線、正在打的地址，都不會被舊結果蓋回去", async () => {
    const off = computerPage(); off.draw().filter(node => typeof node.props.checked === "boolean").at(-1)!.props.onChange(false); off.test(); await off.finish();
    assert.equal(computer.loadAgentComputerConfig().workshopEnabled, false);
    const gone = computerPage(); gone.test(); button(gone.draw(), "斷開連線")!.props.onClick(); gone.draw().find(node => node.props.confirmLabel === "斷開")!.props.onConfirm(); await gone.finish();
    assert.equal(computer.isAgentComputerConfigured(), false);
    const typing = computerPage(); typing.test(); typing.address().onChange(typed("https://new.invalid")); await typing.finish();
    assert.equal(typing.address().value, "https://new.invalid"); assert.equal(shows(typing.draw(), "已連線："), false);
    const usual = computerPage(); usual.test(); await usual.finish(); assert.ok(shows(usual.draw(), "已連線：基礎模式"));
    usual.address().onChange(typed("")); assert.ok(button(usual.draw(), "斷開連線"));
});

test("語速能選 0.95：看得到兩位小數，存得住、重開還在，送給 MiniMax 的也是 0.95；其他設定不動", async () => {
    const page = voicePage([{ ...profile, speechSpeed: 1.1, speechPitch: -1 }]), slider = () => page.draw().find(node => node.props.type === "range" && node.props.max === 2)!.props;
    assert.equal(slider().step, 0.05); assert.equal(slider().value, 1.1); assert.ok(page.draw().some(node => inside(node) === "1.10×"));
    slider().onChange(typed("0.9500000001")); assert.ok(page.draw().some(node => inside(node) === "0.95×")); page.press("儲存");
    assert.equal(page.read()[0].speechSpeed, 0.95); assert.equal(page.read()[0].speechPitch, -1);
    const again = voicePage(page.read()); assert.equal(again.draw().find(node => node.props.type === "range" && node.props.max === 2)!.props.value, 0.95);
    const real = globalThis.fetch, bodies: any[] = [];
    globalThis.fetch = (async (_: string, init: { body: string }) => { bodies.push(JSON.parse(init.body)); return Response.json({ base_resp: { status_code: 0 }, data: { audio: "00" } }); }) as never;
    try { await synthesizeSpeech("早", page.read()[0]); } finally { globalThis.fetch = real; }
    assert.equal(bodies[0].voice_setting.speed, 0.95);
});
