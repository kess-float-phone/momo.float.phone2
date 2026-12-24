// 沒打字就生成的群聊、叮嚀與接話規則（Amber 12/24）
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { previewGroupPromptPayload } from "../../lib/group-chat-engine";
import { buildGroupContinuationPrompt, isGroupContinuation } from "../../lib/group-continue";
import { adaptChatOutputRules, buildCareLines, CHAT_RESPOND_RULE, CHAT_STYLE_RULE, PREV_CHAT_RESPOND_RULE, PREV_CHAT_STYLE_RULE } from "../../lib/chat-alive";
import { adaptGroupChatFactoryText, GROUP_QUESTION_RULE, GROUP_TENSION_RULE, PREV_GROUP_QUESTION_RULE, PREV_GROUP_TENSION_RULE } from "../../lib/preset-factory-compat";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { loadApiConfigs, saveApiConfigs } from "../../lib/settings-storage";
import "./helpers/fake-idb";
import { HOUR, MIN, XIA, installFakeNetwork, setupHer, textOf, type Captured } from "./helpers/her-setup";

const NOW = Date.now();
let env: Awaited<ReturnType<typeof setupHer>>;
before(async () => { const sink: Captured[] = []; installFakeNetwork(sink); env = await setupHer(NOW); });

const msg = (role: string, agoMs: number, content = "嗯") => ({ id: `${role}${agoMs}`, sessionId: env?.group.id ?? "g", role, content, status: "sent", createdAt: new Date(NOW - agoMs).toISOString(), ...(role === "assistant" ? { senderCharacterId: XIA, senderName: "夏以晝" } : {}) });
const last = async (session: unknown, history: unknown[]) => {
    const msgs = (await previewGroupPromptPayload(session as never, history as never)).messages;
    return textOf(msgs[msgs.length - 1]);
};

test("隔 19 小時沒打字生成：重新開口、成員自己聊、私聊不能進群；開關開或關都一樣", async () => {
    for (const on of [true, false]) {
        saveApiConfigs(loadApiConfigs().map(config => ({ ...config, preventEmptyGenerateRambling: on })));
        const text = await last(env.group, [msg("user", 19 * HOUR + MIN), msg("assistant", 19 * HOUR)]);
        assert.match(text, /^### 這一輪/);
        assert.match(text, /隔了約 19 小時.*重新開口/);
        assert.match(text, /成員可以自己開話題、彼此接話/);
        assert.match(text, /禁止在群裡說出或暗示.*私聊的內容/);
        assert.doesNotMatch(text, /不要開啟新事件|繼續回覆一句/);
    }
});

test("剛生成過又按一次：接著往下聊，不重複催", () => {
    const text = buildGroupContinuationPrompt({ history: [msg("assistant", 8 * MIN)] as never, now: new Date(NOW), userName: "小美" });
    assert.match(text, /成員自己剛剛說的：接著往下聊/);
    assert.doesNotMatch(text, /重新開口/);
});

test("她有傳新訊息就不帶這段；工具流程中段也不帶", async () => {
    assert.ok(!(await last(env.group, [msg("assistant", HOUR), msg("user", MIN)])).startsWith("### 這一輪"));
    assert.equal(isGroupContinuation([{ role: "system", createdAt: "", mediaType: "tool_result" } as never]), false);
});

test("圍觀群：知道隔多久、能開新話題，不提使用者", () => {
    const text = buildGroupContinuationPrompt({ history: [msg("assistant", 19 * HOUR)] as never, now: new Date(NOW), userName: "小美", isSpectator: true });
    assert.match(text, /約 19 小時/);
    assert.ok(!text.includes("小美"));
});

test("不替任何群定語氣：沒有吐槽、鬥嘴、熱絡這類字，只說照人設和關係", () => {
    const text = buildGroupContinuationPrompt({ history: [msg("assistant", HOUR * 2)] as never, now: new Date(NOW), userName: "小美" });
    assert.doesNotMatch(text, /吐槽|鬥嘴|調侃|諷刺|熱絡/);
    assert.match(text, /照各自的人設和他們之間的關係/);
    const factory = createBuiltinPreset().prompts.map(prompt => prompt.content).join("\n");
    assert.ok(!factory.includes("接話/諷刺/調侃/捧場") && factory.includes(GROUP_TENSION_RULE));
});

test("上一版出廠原文換新，換兩次結果一樣；她自己改過的不動", () => {
    const once = adaptGroupChatFactoryText(`${PREV_GROUP_TENSION_RULE}\n${PREV_GROUP_QUESTION_RULE}\n- 我自己寫的`);
    assert.equal(once, `${GROUP_TENSION_RULE}\n${GROUP_QUESTION_RULE}\n- 我自己寫的`);
    assert.equal(adaptGroupChatFactoryText(once), once);
    const mine = PREV_CHAT_RESPOND_RULE.replace("用你自己的看法", "用你獨特的看法");
    const chat = adaptChatOutputRules("chat_output_format", `${PREV_CHAT_STYLE_RULE}\n${PREV_CHAT_RESPOND_RULE}\n${mine}`, false);
    assert.equal(chat, `${CHAT_STYLE_RULE}\n${CHAT_RESPOND_RULE}\n${mine}`);
});

test("叮嚀：所有種類同一件事最多一次，真的有事不受限", () => {
    const text = buildCareLines("小美", null, []).join("\n");
    assert.match(text, /出門、搭車、帶東西、注意安全、報平安都算/);
    assert.match(text, /禁止連續叮嚀同一類事.*最多叮嚀一次/);
    assert.match(text, /真的不舒服、害怕或遇到麻煩時不受這條限制/);
});
