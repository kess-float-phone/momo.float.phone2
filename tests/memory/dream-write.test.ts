// 夢境劇場「寫一場夢」：寫法照線下小說筆法（第三人稱、約 1000 字、內心／動作），她這輪寫的會帶進去；
// 世界書、記憶跟偷看一場夢同一套；夢只存在夢境劇場（自己的鍵、進備份），不寫回聊天與記憶。
import { mergeHouseProse } from "../../lib/house-prose";
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const wbEntry = (over: Record<string, unknown>) => ({
    uid: String(Math.random()), key: "", content: "", comment: "", use_regex: false, disable: false, constant: false,
    position: 1, depth: 4, probability: 100, useProbability: false, role: 0, insertion_order: 50, ...over,
});

test("寫一場夢：提示詞有線下寫法、世界書與她這輪的動作；只存在夢境劇場，不寫聊天", async (t) => {
    const { createCharacter, saveCharacters, loadCharacters } = await import("../../lib/character-storage");
    const { saveApiConfigs, saveBindingConfig, loadBindingConfig, saveWorldBooks } = await import("../../lib/settings-storage");
    const { createOrGetSession, loadChatMessages, loadChatSessions, pushChatMessage } = await import("../../lib/chat-storage");
    const { OFFLINE_NOVEL_RULES } = await import("../../lib/chat-offline-bridge");
    const { DREAM_STYLE_FOCUS, generateDreamStoryTurn, newDreamStory, loadDreamStories, DREAM_STORIES_KEY } = await import("../../lib/dream-story");

    const c = createCharacter({ name: "陸聞川", persona: "站長。", avatar: null, tags: [] } as never);
    saveCharacters([...loadCharacters(), c]);
    saveApiConfigs([{ id: "dw_api", name: "a", provider: "openai", baseUrl: "http://127.0.0.1:9/v1", apiKey: "k", defaultModel: "m" } as never]);
    saveWorldBooks([
        { id: "wb_c", name: "角色預設", createdAt: "", updatedAt: "", entries: [wbEntry({ constant: true, content: "【預設書】{{char}}和{{user}}是青梅竹馬。" })] },
        { id: "wb_dw", name: "小屋加掛", createdAt: "", updatedAt: "", entries: [wbEntry({ constant: true, content: "【加掛】北岸燈塔的世界。" })] },
    ] as never);
    const cfg = loadBindingConfig();
    cfg.globalDefaults = { ...cfg.globalDefaults, apiConfigId: "dw_api" };
    cfg.characterBindings = [{ characterId: c.id, defaults: { worldBookIds: ["wb_c"] }, appOverrides: { dwelling: { worldBookIds: ["wb_dw"], worldBookMode: "append" } } }];
    saveBindingConfig(cfg);
    const session = createOrGetSession(c.id);
    pushChatMessage({ sessionId: session.id, role: "user", content: "晚安" } as never);
    const chatBefore = JSON.stringify(loadChatMessages(session.id));
    const sessionsBefore = JSON.stringify(loadChatSessions());

    let sent: Array<{ role: string; content: string }> = [];
    let reply = "陸聞川站在燈室上，窗外是一整片會游泳的星星。\n\n他回頭，看見使用者赤腳踩在水面上。";
    t.mock.method(globalThis, "fetch", async (_url: unknown, init?: { body?: string }) => {
        sent = JSON.parse(String(init?.body ?? "{}")).messages ?? [];
        return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: `<content>${reply}</content>` }, finish_reason: "stop" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    // 開場：有主題
    let story = await generateDreamStoryTurn(newDreamStory(c.id, "在海底的燈室", "action"), { kind: "start" });
    const sys = sent[0].content;
    assert.ok(sys.includes("第三人稱"), "人稱規則");
    assert.ok(sys.includes("1000 字"), "篇幅照線下小說筆法");
    assert.ok(sys.includes(mergeHouseProse(OFFLINE_NOVEL_RULES[1]).slice(0, 12)), "小說筆法節奏（和內建文風合併後）");
    const last = () => sent[sent.length - 1].content;
    assert.ok(last().includes(DREAM_STYLE_FOCUS.action.replace(/\{\{char\}\}/g, "陸聞川")), "選了動作寫法");
    assert.doesNotMatch(sent.map(m => m.content).join("\n"), /\{\{(?:char|user)\}\}/, "佔位都換成名字");
    assert.match(last(), /只寫發生過的[^\n]*禁止替使用者寫台詞、動作、表情、想法或決定/, "不代寫、不編她的言行");
    assert.ok(sys.includes("【預設書】陸聞川和使用者是青梅竹馬。") && sys.includes("【加掛】"), "世界書含小屋加掛");
    assert.ok(sys.includes("你要寫的是一場夢"));
    assert.ok(sent[sent.length - 1].content.includes("在海底的燈室"), "主題帶進去");
    assert.equal(story.turns.length, 1);
    assert.ok(!story.turns[0].text.includes("<content>"), "去掉外框");

    // 她寫一步
    reply = "陸聞川愣了一下，伸手接住那顆星。";
    story = await generateDreamStoryTurn(story, { kind: "user", text: "把一顆星星丟給他" });
    assert.ok(sent[sent.length - 1].content.includes("使用者：把一顆星星丟給他"), "她這輪的動作在最後一則");
    assert.equal(sent.filter(m => m.role === "assistant").length, 1, "上一段夢在歷史裡");
    assert.deepEqual(story.turns.map(x => x.role), ["char", "user", "char"]);

    // 繼續
    story = await generateDreamStoryTurn({ ...story, style: "inner" }, { kind: "continue" });
    assert.ok(last().includes(DREAM_STYLE_FOCUS.inner.replace(/\{\{char\}\}/g, "陸聞川").slice(0, 20)), "中途換成內心寫法");
    assert.match(sent[sent.length - 1].content, /繼續/);
    assert.equal(story.turns.length, 4);

    // 失敗不留半截
    t.mock.method(globalThis, "fetch", async () => new Response("bad", { status: 500 }));
    await assert.rejects(generateDreamStoryTurn(story, { kind: "user", text: "抱住他" }));
    assert.equal(loadDreamStories().find(s => s.id === story.id)?.turns.length, 4);

    // 只存在夢境劇場
    assert.equal(loadDreamStories()[0].id, story.id);
    assert.equal(JSON.stringify(loadChatMessages(session.id)), chatBefore, "不寫聊天紀錄");
    assert.equal(JSON.stringify(loadChatSessions()), sessionsBefore, "不動會話");
    const src = readFileSync(new URL("../../lib/dream-story.ts", import.meta.url), "utf8");
    assert.ok(!/chat-storage|memory-service|memory-storage|memory-db|addMemor|saveMemor/.test(src), "寫夢模組不碰聊天與記憶的寫入");
    const modulesSrc = readFileSync(new URL("../../lib/data-management/modules.ts", import.meta.url), "utf8");
    assert.ok(modulesSrc.includes(`"${DREAM_STORIES_KEY}"`) && modulesSrc.includes(`"float_dreams_v1"`), "跟偷看的夢一起進備份");
});

test("寫一場夢：存取來回、刪除、歷史整場都帶", async () => {
    const { saveDreamStory, loadDreamStories, deleteDreamStory, newDreamStory, buildDreamStoryMessages, dreamStoryTitle } = await import("../../lib/dream-story");
    const s = newDreamStory("char_x", "  ", "inner");
    assert.equal(s.seed, "");
    s.turns = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? "user" as const : "char" as const, text: `第${i}段`, at: i }));
    saveDreamStory(s);
    const back = loadDreamStories().find(x => x.id === s.id)!;
    assert.deepEqual(back, s, "原樣讀回");
    assert.equal(dreamStoryTitle(back), "第0段");

    const msgs = buildDreamStoryMessages({ name: "甲", userName: "乙", realWorld: "" }, back, { kind: "user", text: "握手" });
    const body = msgs.slice(1).map(m => m.content).join("\n");
    assert.ok(Array.from({ length: 20 }, (_, i) => `第${i}段`).every(x => body.includes(x)), "整場都帶");
    assert.ok(!body.includes("只留結尾"));
    assert.ok(msgs[msgs.length - 1].content.includes("乙：握手"));
    assert.ok(msgs[1].content.includes("讓這場夢自己開始"), "沒給主題就讓角色自己夢");
    for (let i = 1; i < msgs.length; i++) assert.notEqual(msgs[i].role, msgs[i - 1].role, "一問一答交替");

    deleteDreamStory(s.id);
    assert.equal(loadDreamStories().some(x => x.id === s.id), false);
});

test("夢境劇場獨立成 App：桌面有圖示；世界書沒另設就沿用棲所，自己設了就用自己的", async () => {
    const { ICONS, PAGE_4_DEFAULT } = await import("../../lib/desktop-config");
    const { APP_BINDING_FALLBACKS } = await import("../../lib/settings-storage");
    const { CONTENT_APP_IDS } = await import("../../lib/settings-types");
    assert.equal(ICONS.dreams.label, "夢境劇場");
    assert.ok(PAGE_4_DEFAULT.includes("dreams"), "舊佈局缺的預設圖示會補到空位，不重排");
    assert.ok(CONTENT_APP_IDS.includes("dreams"), "綁定設定裡有自己的一欄");
    assert.equal(APP_BINDING_FALLBACKS.dreams, "dwelling");

    const { createCharacter, saveCharacters, loadCharacters } = await import("../../lib/character-storage");
    const { saveBindingConfig, loadBindingConfig, saveWorldBooks } = await import("../../lib/settings-storage");
    const { buildDreamWorldSetting } = await import("../../lib/dream-theatre");
    const c = createCharacter({ name: "程朗", persona: "醫生。", avatar: null, tags: [] } as never);
    saveCharacters([...loadCharacters(), c]);
    saveWorldBooks([
        { id: "wb_dwell", name: "棲所", createdAt: "", updatedAt: "", entries: [wbEntry({ constant: true, content: "【棲所書】" })] },
        { id: "wb_dream", name: "夢", createdAt: "", updatedAt: "", entries: [wbEntry({ constant: true, content: "【夢境書】" })] },
    ] as never);
    const cfg = loadBindingConfig();
    cfg.characterBindings = [{ characterId: c.id, defaults: {}, appOverrides: { dwelling: { worldBookIds: ["wb_dwell"] } } }];
    saveBindingConfig(cfg);
    const names = { char: "程朗", user: "她" };
    assert.equal(buildDreamWorldSetting(c.id, "", names), "【棲所書】", "沒另設：沿用棲所");
    cfg.characterBindings[0].appOverrides.dreams = { worldBookIds: ["wb_dream"] };
    saveBindingConfig(cfg);
    assert.equal(buildDreamWorldSetting(c.id, "", names), "【夢境書】", "自己設了：用自己的");
});
