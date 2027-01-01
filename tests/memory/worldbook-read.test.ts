import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { buildWorldBookScan, isWorldBookEntryActivated, splitWorldBookKeys } from "../../lib/llm-prompt-assembler";
import { convertSillyTavernWorldBook, toSillyTavernWorldBook } from "../../lib/sillytavern-worldbook";
import type { WorldBookConfig, WorldBookEntry } from "../../lib/settings-types";

const entry = (over: Partial<WorldBookEntry>): WorldBookEntry => ({
    uid: "e", key: "", content: "內容", comment: "", use_regex: false, disable: false, constant: false,
    position: 4, depth: 4, probability: 100, useProbability: false, role: 0, insertion_order: 50, ...over,
});

test("世界書關鍵字：半形逗號、全形逗號、頓號都算分隔；正規式只認括號外的半形逗號", () => {
    assert.deepEqual(splitWorldBookKeys("醫院,手術，夜班、值班"), ["醫院", "手術", "夜班", "值班"]);
    assert.deepEqual(splitWorldBookKeys("a{1,3}b，c", true), ["a{1,3}b，c"]);
    const hit = (key: string, text: string) => isWorldBookEntryActivated(entry({ key }), text);
    assert.ok(hit("生日，4月12日", "下週是你生日"), "全形逗號分開的第一把");
    assert.ok(hit("夜班、值班", "今天又要值班嗎"), "頓號分開的第二把");
    assert.ok(hit("医院", "醫院今天很忙"), "簡體鍵比繁體聊天");
    assert.ok(hit("醫院", "医院今天很忙"), "繁體鍵比簡體聊天");
    assert.ok(hit("4月12日", "４月１２日見"), "全形數字也算");
    assert.ok(hit("DAA", "ｄａａ的同事"), "全形英文與大小寫");
    assert.ok(!hit("北岸燈塔", "今天值班"));
});

test("世界書掃描帶說話者名字：用角色名當關鍵字的條目會觸發（照酒館）", () => {
    const history = [{ role: "user", content: "在嗎" }, { role: "assistant", content: "在。" }];
    const { context, scoped } = buildWorldBookScan({}, history, { char: "陸聞川", user: "小美" });
    assert.ok(isWorldBookEntryActivated(entry({ key: "陸聞川" }), context, scoped));
    assert.ok(isWorldBookEntryActivated(entry({ key: "小美" }), context, scoped));
    // scanDepth 只看最近一則（角色說的）：使用者名字不在範圍內
    assert.ok(!isWorldBookEntryActivated(entry({ key: "小美", scanDepth: 1 }), context, scoped));
    // 沒給名字時維持原樣
    assert.ok(!isWorldBookEntryActivated(entry({ key: "陸聞川" }), buildWorldBookScan({}, history).context));
});

test("酒館匯入：字串關鍵字也拆全形逗號、頓號；Float 自家的 use_regex 會保留", () => {
    const book = convertSillyTavernWorldBook(
        { entries: { 0: { uid: 0, key: "陸聞川，生日、4月12日", content: "c", constant: false, position: 1, depth: 4, order: 3 }, 1: { uid: 1, key: "北岸.*燈塔", use_regex: true, content: "r", disable: true } } },
        "t", (name) => ({ id: "b", name, entries: [], createdAt: "", updatedAt: "" } as unknown as WorldBookConfig), () => "u",
    )!;
    assert.equal(book.entries[0].key, "陸聞川,生日,4月12日");
    assert.equal(book.entries[0].position, 1);
    assert.equal(book.entries[0].insertion_order, 3);
    assert.equal(book.entries[1].use_regex, true);
    assert.equal(book.entries[1].disable, true);
    const st = toSillyTavernWorldBook({ ...book, entries: [{ ...book.entries[0], key: "陸聞川、生日" }] }) as { entries: Record<string, { key: string[] }> };
    assert.deepEqual(st.entries["0"].key, ["陸聞川", "生日"]);
});

test("按深度插入的系統條目包上 worldInfo 標籤（轉成 user 訊息時也認得出是設定）；user 角色的條目原樣", async () => {
    const { assemblePromptPayload } = await import("../../lib/llm-prompt-assembler");
    const { createBuiltinPreset } = await import("../../lib/builtin-preset");
    const history = Array.from({ length: 8 }, (_, i) => ({ id: `m${i}`, sessionId: "s", role: i % 2 ? "assistant" : "user", content: `第${i}則`, status: "sent", createdAt: new Date(2026, 0, 1, 10, i).toISOString() }));
    const out = assemblePromptPayload({
        character: { id: "c1", name: "陸聞川", persona: "人設" } as never,
        history: history as never,
        preset: createBuiltinPreset(),
        regexes: [],
        userName: "小美",
        worldBooks: [{ id: "w", name: "w", entries: [
            entry({ uid: "a", constant: true, content: "【世界觀】不同世界。" }),
            entry({ uid: "b", constant: true, content: "（旁白）", role: 1 }),
        ], createdAt: "", updatedAt: "" }] as never,
    } as unknown as Parameters<typeof assemblePromptPayload>[0]);
    const texts = out.map(m => typeof m.content === "string" ? m.content : "");
    assert.ok(texts.some(t => t.includes("<worldInfo>\n【世界觀】不同世界。\n</worldInfo>")));
    assert.ok(texts.some(t => t.includes("（旁白）")));
    assert.ok(!texts.some(t => t.includes("<worldInfo>\n（旁白）")));
});

test("見面邀請卡與此刻：不能見面、平行／架空沒另選見面方式時不附邀請；平行的此刻標明是對方那邊的時間", async () => {
    const { kvSet } = await import("../../lib/kv-db");
    const { REAL_WORLD_KEY } = await import("../../lib/real-world/types");
    const { agreedMeetingCounts, meetingInviteAllowed, isSeparateWorld } = await import("../../lib/world-setting-priority");
    const { buildNowBlock } = await import("../../lib/chat-alive");
    kvSet(REAL_WORLD_KEY, JSON.stringify({
        user: { city: "", timeZone: "Asia/Taipei" },
        characters: {
            par: { worldView: "parallel" }, parYes: { worldView: "parallel", meetMode: "yes" },
            far: { worldView: "same_far" }, no: { worldView: "default", meetMode: "no" }, def: { worldView: "default" },
        },
    }));
    assert.equal(meetingInviteAllowed("par"), false);
    assert.equal(meetingInviteAllowed("parYes"), true, "使用者明確選了可以見面");
    assert.equal(meetingInviteAllowed("far"), false, "遠距離不主動發邀請"); assert.equal(agreedMeetingCounts("far"), true, "說好的見面照算");
    assert.equal(meetingInviteAllowed("no"), false);
    assert.equal(meetingInviteAllowed("def"), true);
    assert.equal(meetingInviteAllowed("unknown"), true);
    assert.ok(isSeparateWorld("par") && !isSeparateWorld("far"));
    const now = new Date("2026-12-23T04:30:00Z");
    const sep = buildNowBlock({ now, userTimeZone: "Asia/Taipei", aiSelf: false, gap: null, userName: "小美", separateWorld: true });
    assert.match(sep, /小美那邊現在：/);
    assert.match(sep, /你那邊的日期與季節照角色卡、世界書的時間線/);
    const same = buildNowBlock({ now, userTimeZone: "Asia/Taipei", aiSelf: false, gap: null, userName: "小美" });
    assert.match(same, /- 現在：/);
    assert.ok(!same.includes("世界書的時間線"));
});

test("回話前提醒：設定優先、舊身分當過去（本體不加）", async () => {
    const { buildPersonaAnchor } = await import("../../lib/persona-anchor");
    const { WORLD_SETTING_PRIORITY_LINE } = await import("../../lib/world-setting-priority");
    const char = { id: "def", name: "陸聞川", persona: "人設" } as never;
    assert.ok(buildPersonaAnchor({ character: char, userName: "小美", aiSelf: false }).includes(WORLD_SETTING_PRIORITY_LINE));
    assert.ok(!buildPersonaAnchor({ character: char, userName: "小美", aiSelf: true }).includes(WORLD_SETTING_PRIORITY_LINE));
});

test("線下小說筆法：私聊出廠、改過的格式都帶「設定優先」；本體不帶；群聊線下也帶", async () => {
    const { adaptOfflineFormatRules, adaptGroupOfflineFormatRules, appendOfflineOptin } = await import("../../lib/chat-offline-bridge");
    const { OFFLINE_WORLD_SETTING_LINE, GROUP_OFFLINE_WORLD_SETTING_LINE } = await import("../../lib/world-setting-priority");
    const { createBuiltinPreset } = await import("../../lib/builtin-preset");
    const factory = (id: string) => createBuiltinPreset().prompts.find(p => p.identifier === id)!.content;
    const raw = factory("chat_offline_format");
    for (const style of ["inner", "action"] as const) {
        const out = adaptOfflineFormatRules("chat_offline_format", raw, "def", false, style);
        assert.ok(out.includes(OFFLINE_WORLD_SETTING_LINE), style);
        assert.ok(out.indexOf(OFFLINE_WORLD_SETTING_LINE) < out.lastIndexOf("</chat_offline_format>"));
    }
    const custom = "<chat_offline_format>\n- <content> 我自己的寫法。\n</chat_offline_format>";
    const optedIn = appendOfflineOptin("chat_offline_format", custom);
    assert.ok(adaptOfflineFormatRules("chat_offline_format", optedIn, "def", false, "action").includes(OFFLINE_WORLD_SETTING_LINE));
    const keptCustom = adaptOfflineFormatRules("chat_offline_format", custom, "def", false);
    assert.ok(keptCustom.includes("- <content> 我自己的寫法。") && keptCustom.includes(OFFLINE_WORLD_SETTING_LINE));
    assert.ok(!adaptOfflineFormatRules("chat_offline_format", raw, "def", true).includes(OFFLINE_WORLD_SETTING_LINE));
    const group = adaptGroupOfflineFormatRules("group_chat_offline_format", factory("group_chat_offline_format"), "action");
    assert.ok(group.includes(GROUP_OFFLINE_WORLD_SETTING_LINE));
    assert.equal(adaptGroupOfflineFormatRules("group_chat_offline_format", group, "action"), group, "不重複加");
});

test("劇情 App 回到聊天：標成一起寫的故事，不說見過面；此刻的「剛見完面」不算劇情", async () => {
    const { BACK_TO_CHAT_HINT_STORY } = await import("../../lib/chat-offline-bridge");
    assert.match(BACK_TO_CHAT_HINT_STORY, /不是真的發生過/);
    const { formatStoredPromptEventContent, stripPromptEventTimestamps } = await import("../../lib/prompt-time");
    const content = "[劇情 (2026-12-23 12:27)] （故事情節，不是真的發生）去了海邊";
    assert.equal(stripPromptEventTimestamps(content), "[劇情] （故事情節，不是真的發生）去了海邊");
    assert.match(formatStoredPromptEventContent(content, { label: "劇情", timestamp: "2026-12-23T04:27:00Z", timeAware: true }), /^\[劇情 /);
});

test("此刻旁白：剛結束線下時，不能見面的角色用中性說法，不寫成實際見完面", async () => {
    const { kvSet } = await import("../../lib/kv-db");
    const { REAL_WORLD_KEY } = await import("../../lib/real-world/types");
    const { resolveAfterOffline, afterOfflineModeLine } = await import("../../lib/now-moment");
    kvSet(REAL_WORLD_KEY, JSON.stringify({
        user: { city: "", timeZone: "Asia/Taipei" },
        characters: {
            def: { worldView: "default" }, par: { worldView: "parallel" }, parYes: { worldView: "parallel", meetMode: "yes" },
            fic: { worldView: "aware_fiction" }, no: { worldView: "default", meetMode: "no" }, self: { worldView: "ai_self" },
        },
    }));
    const nowMs = Date.UTC(2026, 11, 23, 12);
    const at = (characterId: string, extra: Partial<{ texting: boolean; offlineAt: number; lastAt: number }> = {}) =>
        resolveAfterOffline({ characterId, texting: false, offlineAt: nowMs - 10 * 60_000, lastAt: nowMs - 30 * 60_000, nowMs, ...extra });
    assert.equal(at("def"), "meet");
    assert.equal(at("parYes"), "meet");
    for (const id of ["par", "fic", "no", "self"]) assert.equal(at(id), "together", id);
    assert.equal(at("def", { texting: true }), null);
    assert.equal(at("def", { offlineAt: nowMs - 2 * 3600_000 }), null, "超過 1 小時");
    assert.equal(at("def", { lastAt: nowMs }), null, "線下之後又傳過訊息");
    assert.match(afterOfflineModeLine("meet", 10), /實際見完面/);
    const neutral = afterOfflineModeLine("together", 10);
    assert.match(neutral, /剛結束和對方一起的那段/);
    assert.ok(!neutral.includes("實際見完面"));
});
