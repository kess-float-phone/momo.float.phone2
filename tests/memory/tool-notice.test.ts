// 動作失敗那一行灰字：寫給模型看的話不給她看；她要處理的寫清楚。查天氣：手上有就不連網，虛擬地名不拿去搜；明天的天氣（假網路）
import "./helpers/env";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import { kvSet } from "../../lib/kv-db";
import { defaultRealWorldCharacter, defaultRealWorldSettings, saveRealWorldSettings } from "../../lib/real-world/types";
import { buildRealWorldPromptBlock } from "../../lib/real-world/prompt";
import { weatherInsteadOfSearch } from "../../lib/real-world/weather-lookup";
import { describeTomorrow, parseWttr, type WeatherEntry } from "../../lib/real-world/weather";
import { executeToolCalls } from "../../lib/tool-executor";
import { announceTools, toolCrashNotice, toolNotice, toolNotices } from "../../lib/tool-notice";

const failed = (name: string, error: string, userNotice?: string) => ({ name, success: false, error, ...(userNotice === undefined ? {} : { userNotice }) });
const LEAK = /HTTP|DuckDuckGo|Brave|請誠實|不要編造|禁止|使用者|https?:|query|JSON/i;

test("灰字：不帶代碼、搜尋引擎和給模型的話；她要處理的寫明", () => {
    assert.equal(toolNotice(failed("網頁搜尋", "搜尋「望海市 天氣」失敗或查無結果（DuckDuckGo Lite HTTP 403）。請誠實告訴使用者你查不到，請對方貼連結或截圖；不要編造沒看過的內容。")), "沒查到");
    assert.equal(toolNotice(failed("檢視網頁", "打開 https://a.test 失敗（HTTP 500），你沒有看到這個頁面。必須誠實告訴使用者")), "打不開那個網頁");
    for (const [error, want] of [["Brave 還沒填金鑰", "還沒填金鑰，到設定填好再試"], ["HTTP 401 Unauthorized", "金鑰不對或過期了，到設定檢查"], ["insufficient_quota", "額度用完了"], ["HTTP 429", "太頻繁了，晚點再試"], ["TypeError: Failed to fetch", "連不上，晚點再試"], ["缺少 query 參數", "沒有成功"], ["HTTP 503 <html>", "沒有成功"], ["找不到這首歌", "找不到這首歌"], ["", "沒有成功"]]) {
        const text = toolNotice(failed("查匯率", error)); assert.equal(text, `✗ 查匯率：${want}`); assert.doesNotMatch(text, LEAK);
    }
    // 本來就寫給她看的照用；夾著錯誤訊息的換掉；空的不寫
    assert.equal(toolNotice(failed("看便籤", "缺少 noteId 參數", "未找到這張便籤")), "未找到這張便籤");
    assert.doesNotMatch(toolNotice(failed("看便籤", "HTTP 500", "看便籤失敗：HTTP 500 https://x.test")), LEAK);
    assert.equal(toolNotices([{ name: "網頁搜尋", success: true, data: "x", userNotice: "" }, { name: "記事", success: true }]), "✓ 記事 執行成功");
    assert.equal(toolCrashNotice(new TypeError("Failed to fetch")), "⚠️ 動作沒有完成：連不上，晚點再試"); assert.doesNotMatch(toolCrashNotice(new Error("HTTP 500 at https://x.test")), LEAK);
});

test("私聊、群聊都走同一份；給模型的 error 沒改", () => {
    for (const file of ["lib/chat-engine.ts", "lib/group-chat-engine.ts"]) { const code = readFileSync(file, "utf8"); assert.doesNotMatch(code, /result\.error}|\br\.error}/); assert.equal(code.split("toolNotices(").length - 1, 2, file); }
    assert.match(readFileSync("lib/tool-executor.ts", "utf8"), /請誠實告訴使用者你查不到/);
});

const at = Date.now();
const entry = (city: string, over: Partial<WeatherEntry> = {}): WeatherEntry => ({ city, resolvedName: city, fetchedAt: at, tempC: 18, feelsC: 17, humidity: 70, text: "多雲", maxC: 21, minC: 15, rainChance: 20, timezone: "Asia/Taipei", tomorrow: { minC: 14, maxC: 19, rainChance: 60 }, ...over });
function world(on: boolean, cached = true) {
    saveCharacters([{ ...createCharacter({ name: "阿澈", persona: "站長", avatar: null, tags: [] } as never), id: "w1", timeZone: "Asia/Tokyo" } as never]);
    const base = defaultRealWorldSettings();
    saveRealWorldSettings({ ...base, weatherEnabled: on, user: { ...base.user, city: "臺中市" }, characters: { w1: { ...defaultRealWorldCharacter(), city: "東京", virtualName: "望海市", worldView: "parallel" } } });
    kvSet("float_real_world_weather_cache_v1", JSON.stringify(cached ? { 東京: entry("東京", { tempC: 9 }), 臺中市: entry("臺中市") } : {}));
}
let hits: string[] = [];
beforeEach(() => { hits = []; (globalThis as { fetch: unknown }).fetch = async (url: string) => { hits.push(String(url)); return new Response("", { status: 403 }); }; });
const search = async (query: string) => (await executeToolCalls([{ name: "網頁搜尋", args: { query } } as never], { characterId: "w1", appId: "chat" } as never))[0];

test("天氣手上有：直接給、不連網、不出灰字；虛擬地名用真實城市的數字，不說出真實城市", async () => {
    world(true);
    for (const query of ["望海市 天氣", "望海市明天會下雨嗎", "望海市 weather"]) {
        const result = await search(query); assert.ok(result.success, query); assert.equal(hits.length, 0); assert.equal(toolNotice(result), "");
        assert.match(result.data!, /你這邊（望海市）：多雲 9°C.*明天 14–19°C，最高降雨機率 60%/); assert.ok(!result.data!.includes("東京"));
    }
    assert.match((await search("台中天氣")).data!, /對方那邊（臺中市）/); assert.match((await search("明天天氣如何")).data!, /對方那邊/); assert.equal(hits.length, 0);
});

test("沒開天氣或還沒資料：虛擬地名不搜；真的城市、不是問天氣的照常搜", async () => {
    for (const [on, cached] of [[false, true], [true, false]] as const) {
        world(on, cached); hits = [];
        const result = await search("望海市 天氣"); assert.match(result.data!, /^「望海市」是你那邊的地方，網路上查不到。.*禁止寫氣溫、降雨機率這些數字/); assert.equal(hits.length, 0);
        assert.equal(weatherInsteadOfSearch("臺中市 天氣", "w1"), null);
    }
    world(true);
    for (const query of ["倫敦 天氣", "望海市 拉麵推薦", "小紅書 某帳號"]) assert.equal(weatherInsteadOfSearch(query, "w1"), null, query);
    const real = await search("倫敦 天氣"); assert.ok(hits.length > 0); assert.equal(real.success, false); assert.equal(toolNotice(real), "沒查到"); assert.match(real.error!, /請誠實告訴使用者/);
});

test("明天的天氣：同一次拿到就給他，沒有或已經過了那天就不寫", () => {
    world(true);
    const text = JSON.stringify(buildRealWorldPromptBlock({ characterId: "w1", characterName: "阿澈", userName: "小晴", characterTimeZone: "Asia/Tokyo" } as never));
    assert.match(text, /今天 15–21°C[^；]*；明天 14–19°C，最高降雨機率 60%/);
    assert.equal(describeTomorrow(entry("東京", { tomorrow: undefined }), at), ""); assert.equal(describeTomorrow(entry("東京"), at + 86_400_000), "");
    assert.equal(describeTomorrow(entry("東京", { tomorrow: { minC: 1, maxC: 3, rainChance: Number.NaN } }), at), "明天 1–3°C");
    const day = (min: string, max: string, rain: string[]) => ({ mintempC: min, maxtempC: max, hourly: rain.map(chanceofrain => ({ chanceofrain })) });
    const wttr = { current_condition: [{ temp_C: "10", FeelsLikeC: "9", humidity: "50", weatherCode: "113" }], weather: [day("8", "12", ["10", "30"]), day("5", "9", ["70", "20"])] };
    assert.deepEqual(parseWttr(wttr, "東京", at)!.tomorrow, { minC: 5, maxC: 9, rainChance: 70 }); assert.equal(parseWttr({ ...wttr, weather: wttr.weather.slice(0, 1) }, "東京", at)!.tomorrow, undefined);
});

test("查資料：查的時候只顯示「正在查…」，查到了不留、沒查到留一句；真的替她做了事的照舊", () => {
    const seen: string[] = [], callbacks = { onToolNotice: (text: string) => { seen.push(text); }, onLookup: () => { seen.push("〔查〕"); } };
    announceTools(callbacks, ["網頁搜尋"], names => `正在${names.join("、")}`);
    announceTools(callbacks, ["網頁搜尋", "記事"], names => `正在${names.join("、")}`);
    announceTools(callbacks, ["點歌"], names => `正在${names.join("、")}`);
    announceTools({ onToolNotice: callbacks.onToolNotice }, ["檢視網頁"], names => `正在${names.join("、")}`);
    assert.deepEqual(seen, ["〔查〕", "正在記事", "〔查〕", "正在點歌"]);
    assert.equal(toolNotices([{ name: "網頁搜尋", success: true, data: "x" }, { name: "檢視網頁", success: true, data: "x" }]), "");
    const room = readFileSync("components/chat/chat-room.tsx", "utf8");
    // 只放在畫面上，不寫進聊天；兩邊都接，停止生成就收
    assert.equal(room.split("onLookup: () =>").length - 1, 2);
    assert.doesNotMatch(room.slice(room.indexOf("const showLookup"), room.indexOf("const appendTransientMessage")), /pushChatMessage/);
    assert.match(room, /if \(!isGenerating\) hideLookup\(\)/);
});
