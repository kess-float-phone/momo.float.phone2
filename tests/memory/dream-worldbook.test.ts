// 夢境劇場讀世界書：跟小屋同一份綁定；常駐一律帶、關鍵字比對核心記憶與夢裡寫的（不比對私聊）；停用不帶；夢只存在夢境劇場，不寫回聊天與記憶。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";

const wbEntry = (over: Record<string, unknown>) => ({
    uid: String(Math.random()), key: "", content: "", comment: "", use_regex: false, disable: false, constant: false,
    position: 1, depth: 4, probability: 100, useProbability: false, role: 0, insertion_order: 50, ...over,
});

test("夢境劇場：世界書照小屋綁定帶進提示詞（常駐一律帶，私聊打到的關鍵字不帶），夢不寫回聊天紀錄", async (t) => {
    const { createCharacter, saveCharacters, loadCharacters } = await import("../../lib/character-storage");
    const { saveApiConfigs, saveBindingConfig, loadBindingConfig, saveWorldBooks } = await import("../../lib/settings-storage");
    const { createOrGetSession, loadChatMessages, pushChatMessage } = await import("../../lib/chat-storage");
    const { generateDream, loadDreams } = await import("../../lib/dream-theatre");

    const c = createCharacter({ name: "陸聞川", persona: "站長。", avatar: null, tags: [] } as never);
    saveCharacters([...loadCharacters(), c]);
    saveApiConfigs([{ id: "dream_api", name: "a", provider: "openai", baseUrl: "http://127.0.0.1:9/v1", apiKey: "k", defaultModel: "m" } as never]);
    saveWorldBooks([
        { id: "wb_default", name: "角色預設", createdAt: "", updatedAt: "", entries: [
            wbEntry({ constant: true, content: "【預設書】{{char}}和{{user}}是青梅竹馬。" }),
        ] },
        { id: "wb_dwelling", name: "小屋專屬", createdAt: "", updatedAt: "", entries: [
            wbEntry({ constant: true, insertion_order: 1, content: "【常駐】北岸燈塔所在的世界。" }),
            wbEntry({ key: "燈室", insertion_order: 2, content: "【私聊打到】不該出現。" }),
            wbEntry({ key: "使用者", insertion_order: 3, content: "【關鍵字】用名字當鍵的設定。" }),
            wbEntry({ key: "古董", content: "【沒打到】不該出現。" }),
            wbEntry({ constant: true, disable: true, content: "【停用】不該出現。" }),
        ] },
    ] as never);
    const cfg = loadBindingConfig();
    cfg.globalDefaults = { ...cfg.globalDefaults, apiConfigId: "dream_api" };
    cfg.characterBindings = [{ characterId: c.id, defaults: { worldBookIds: ["wb_default"] }, appOverrides: { dwelling: { worldBookIds: ["wb_dwelling"], worldBookMode: "append" } } }];
    saveBindingConfig(cfg);
    const session = createOrGetSession(c.id);
    pushChatMessage({ sessionId: session.id, role: "user", content: "你今天在燈室嗎" } as never);
    const before = loadChatMessages(session.id).length;

    let systemPrompt = "";
    t.mock.method(globalThis, "fetch", async (_url: unknown, init?: { body?: string }) => {
        const body = JSON.parse(String(init?.body ?? "{}"));
        // 只看偷看那一次（漏了醒來段時另補的「夢醒」呼叫不算）
        const sys = body.messages?.[0]?.content ?? "";
        if (sys.includes("偷偷看到")) systemPrompt = sys;
        const content = "【詩】海／燈\n【記憶】燈室的燈\n【字幕】別走\n【留白】\n【醒來】惆悵｜想你";
        return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    // 固定抽到「最近的回憶」以外的方向（那個方向才會拿私聊比對關鍵字）
    t.mock.method(Math, "random", () => 0);
    const dream = await generateDream(c.id);
    assert.ok(systemPrompt.includes("【世界設定（參考）】"), "有世界設定段");
    assert.match(systemPrompt, /性格、說話方式、情緒反應和對使用者的感情照上面的設定/);
    assert.ok(systemPrompt.includes("【預設書】陸聞川和使用者是青梅竹馬。"), "小屋設成加掛：角色預設的書照讀，{{char}}／{{user}} 換成名字");
    assert.ok(systemPrompt.includes("【常駐】") && systemPrompt.includes("【關鍵字】"));
    assert.ok(systemPrompt.indexOf("【常駐】") < systemPrompt.indexOf("【關鍵字】"), "依 insertion_order");
    assert.ok(!systemPrompt.includes("【沒打到】") && !systemPrompt.includes("【停用】") && !systemPrompt.includes("【私聊打到】"));
    assert.equal(loadDreams()[0].id, dream.id, "夢只存在夢境劇場");
    assert.equal(loadChatMessages(session.id).length, before, "夢不寫回聊天紀錄");

    // 小屋沒另綁：讀角色預設
    cfg.characterBindings[0].appOverrides = {};
    saveBindingConfig(cfg);
    await generateDream(c.id);
    assert.ok(systemPrompt.includes("【預設書】") && !systemPrompt.includes("【常駐】"));
});
