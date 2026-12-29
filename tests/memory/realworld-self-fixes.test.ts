// 現實世界：關係判斷、語氣範本、自我檔案、提示詞段落的查錯修正。
import "./helpers/env";
import "../../lib/chat-storage";
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeRealWorldSettings, saveRealWorldSettings, loadRealWorldSettings } from "../../lib/real-world/types";
import { isRomanticRelationship } from "../../lib/real-world/relationship";
import { addToneSample, buildToneSamplesBlock, getToneSamples, TONE_SAMPLE_CHARS } from "../../lib/real-world/tone-samples";
import { buildAiSelfProfileLine, saveAiSelfProfile } from "../../lib/real-world/self-profile";
import { recordAiSelfActualModel } from "../../lib/real-world/ai-self-model";
import { buildRealWorldGroupBlock, buildRealWorldPromptBlock } from "../../lib/real-world/prompt";
import { importWeatherAppData } from "../../lib/real-world/migration";
import { formatPromptEventLabel, stripPromptEventTimestamps } from "../../lib/prompt-time";
import { parseWttr } from "../../lib/real-world/weather";
import { kvSet } from "../../lib/kv-db";
import "./helpers/fake-idb";

const configure = (character: object = {}, other: object = {}) =>
    saveRealWorldSettings(normalizeRealWorldSettings({ characters: { a: character }, ...other }));
const wellFormed = (text: string) => !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(text);
const turn = (extra: object = {}) => buildRealWorldPromptBlock({ characterId: "a", characterName: "小禾", userName: "小滿", timeAware: true, ...extra });

test("寫明拒絕、分手、他另有對象的不算戀人；復合和「不過」照算", () => {
    const romantic = (relationNote: string) => { configure({ relations: ["朋友"], relationNote }); return isRomanticRelationship("a"); };
    for (const note of ["只是朋友，不會交往", "前男友，早已分手", "純同事，拒絕了他的告白", "不是男女朋友", "他有女朋友", "非情侶，不談戀愛"]) assert.equal(romantic(note), false, note);
    for (const note of ["前男友，最近復合了", "吵過架，不過交往中", "以前女朋友的朋友，現在是我男友", "不敢告白的暗戀"]) assert.equal(romantic(note), true, note);
});

test("長語氣範本標明節錄、不切壞表情；換行和空格視為同一句", () => {
    addToneSample("t", `${"字".repeat(197)}我願意才怪`);
    const [sample] = getToneSamples("t");
    assert.ok(sample.length <= TONE_SAMPLE_CHARS && sample.endsWith("…（節錄）"));
    addToneSample("u", `${"字".repeat(193)}😃${"字".repeat(20)}`);
    assert.ok(wellFormed(buildToneSamplesBlock("u")));
    assert.equal(addToneSample("v", "明天\n再去"), true);
    assert.equal(addToneSample("v", "明天 再去"), false);
    kvSet("float_tone_samples_v1", JSON.stringify({ old: ["甲".repeat(200)] }));
    assert.equal(addToneSample("old", "甲".repeat(250)), false, "舊存法的長訊息不重複加");
});

test("自我檔案截完整字；沒有檔案時換模型不叫他讀", () => {
    saveAiSelfProfile("a", `${"字".repeat(1199)}😃`);
    assert.ok(wellFormed(buildAiSelfProfileLine("a")));
    configure({ worldView: "ai_self" });
    saveAiSelfProfile("a", "");
    recordAiSelfActualModel("a", "舊");
    recordAiSelfActualModel("a", "新");
    assert.match(turn(), /你剛換了模型/);
    assert.doesNotMatch(turn(), /先讀你的自我檔案/);
});

test("帶入舊天氣資料不蓋掉已填的授權碼", () => {
    configure({}, { cwaAuthCode: "CWA-TEST-new" });
    importWeatherAppData({ found: true, cities: [], hasAuthCode: true, authCode: "CWA-TEST-old" });
    assert.equal(loadRealWorldSettings().cwaAuthCode, "CWA-TEST-new");
});

test("紀年名稱帶括號也清得掉時間", () => {
    const label = formatPromptEventLabel("私聊", "2026-01-01T16:00Z", true, { era: { name: "星(東)", offset: 26, ancientHours: false } });
    assert.equal(stripPromptEventTimestamps(label), "[私聊]");
});

test("天氣：過午夜不帶昨天的高低溫，未來時間的資料不用，群聊不寫 null", () => {
    const real = Date.now;
    const city = "臺北市";
    const entry = parseWttr({ current_condition: [{ temp_C: "25", weatherCode: "113" }], weather: [{ maxtempC: "31", mintempC: "15", hourly: [{ chanceofrain: "68" }] }] }, city, real())!;
    const cache = (patch: object) => kvSet("float_real_world_weather_cache_v1", JSON.stringify({ [city]: { ...entry, timezone: "Asia/Taipei", ...patch } }));
    const group = () => buildRealWorldGroupBlock([{ id: "a", name: "小禾" }], "小滿");
    configure({ city }, { user: { city }, weatherEnabled: true });
    try {
        Date.now = () => Date.parse("2027-01-01T00:01:00+08:00");
        cache({ fetchedAt: Date.now() - 120000 });
        assert.match(turn(), /25°C/);
        assert.doesNotMatch(turn(), /31°C|68%/);
        cache({ fetchedAt: Date.now() + 86400000 });
        assert.doesNotMatch(turn() + group(), /25°C/);
        cache({ fetchedAt: Date.now(), tempC: null });
        assert.doesNotMatch(group(), /null|NaN/);
        assert.match(group(), /天氣 /);
    } finally {
        Date.now = real;
    }
});

test("只分享位置、人在別的城市：填的城市寫成平常住的地方", () => {
    configure({}, { user: { city: "台北市" }, location: { enabled: true, share: { where: true } } });
    const text = turn({ includeLocation: true, location: { kind: "place", city: "台南市", district: "", country: "台灣", at: Date.now() } });
    assert.match(text, /小滿平常住在：台北市/);
    assert.doesNotMatch(text, /小滿所在地/);
});
