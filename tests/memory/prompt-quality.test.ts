// 回覆品質巡檢：各 App 真的送出去的提示詞裡，名字要換好、規則不打架、設定不被切斷、她不在的場合不會寫成在場。
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import "./helpers/fake-idb";
import { HOUR, MIN, USER_NAME, XIA, herHistory, installFakeNetwork, setupHer, textOf, type Captured } from "./helpers/her-setup";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { generateGroupOfflineChatCompletion, previewGroupPromptPayload } from "../../lib/group-chat-engine";
import { adaptPresetFactoryText, LEGACY_MOMENTS_DM_EXAMPLE, MOMENTS_DM_EXAMPLE } from "../../lib/preset-factory-compat";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { buildBatchMessages, planScheduleBatches } from "../../lib/calendar-batch";
import { characterWeekStart, generateCharRoutine } from "../../lib/char-routine";
import { suggestCharGoals } from "../../lib/char-goals";
import { buildWalletPromptLine, setCharWalletBalance, setCharWalletEnabled } from "../../lib/char-wallet";
import { formatCharacterRelationsForPrompt, saveCharacterWorldGroups } from "../../lib/character-world-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadChatMessages, pushChatMessage, saveChatSessions, loadChatSessions } from "../../lib/chat-storage";
import { dayNote } from "../../lib/date-anchors";
import { getSystemTimeZone } from "../../lib/character-time";
import { deliverDueFutureLetters, sendSlowLetter, writeFutureLetter } from "../../lib/future-letters";
import { generateDream } from "../../lib/dream-theatre";
import { generateThreadsReply } from "../../lib/threads-reply-engine";
import { generateCompanionText } from "../../lib/companion-line";
import { pinTextForPrompt } from "../../lib/memory-service";
import { buildOfflineTurnReminder } from "../../lib/chat-offline-bridge";
import { loadWorldBooks, saveWorldBooks } from "../../lib/settings-storage";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("便利貼");

const NOW = Date.now();
const sink: Captured[] = [];
let env: Awaited<ReturnType<typeof setupHer>>;
const all = (msgs: LLMMessage[]) => msgs.map(textOf).join("\n");
const TAIL = "【結尾】從小和{{user}}一起長大，{{char}}不吃香菜。";
const TAIL_FILLED = `【結尾】從小和${USER_NAME}一起長大，夏以晝不吃香菜。`;

before(async () => {
    installFakeNetwork(sink);
    env = await setupHer(NOW);
    // 她的角色卡很長（約 1.3 萬字），最後一句寫了 {{user}}
    saveCharacters(loadCharacters().map(c => c.id === XIA ? { ...c, persona: `${c.persona}\n${TAIL}` } : c));
});

const sentBy = async (run: () => Promise<unknown>): Promise<string> => {
    sink.length = 0;
    await run().catch(() => undefined);
    assert.ok(sink.length > 0, "有送出請求");
    return all(sink[0].messages);
};

test("自己拼提示詞的 App：角色卡裡的 {{user}}、{{char}} 換成名字，整張都在", async () => {
    const runs: Record<string, () => Promise<unknown>> = {
        時光信: () => writeFutureLetter(XIA),
        偷看夢境: () => generateDream(XIA),
        脆: () => generateThreadsReply({ id: "p", text: "睡不著" } as never, XIA, []),
        記帳短句: () => generateCompanionText(XIA, () => "記了一筆", "說一句", 40, 100),
        作息: () => generateCharRoutine(loadCharacters().find(c => c.id === XIA)!),
    };
    for (const [name, run] of Object.entries(runs)) {
        const text = await sentBy(run);
        assert.ok(text.includes(TAIL_FILLED), `${name}：角色卡結尾完整、名字換好`);
        assert.ok(!/\{\{\s*(user|char)\s*\}\}/i.test(text), `${name}：沒有沒換掉的名字`);
    }
});

test("補目標：長角色卡不從中間切掉（以前只送前 2000 字）", async () => {
    // her-setup 已有長期、短期目標，還缺中期，會送一次
    assert.ok((await sentBy(() => suggestCharGoals(XIA))).includes(TAIL_FILLED));
});

test("日曆出廠指令：跟每次的要求打架的行（最多 5 條、7 欄）換新；改過的行不動", () => {
    const legacy = [
        "<calendar_generation_instruction>",
        "你正在為{{char}}生成一週日程安排。",
        "- 必須嚴格使用這個格式：YYYY-MM-DD|周幾|開始時間|結束時間|地點|emoji|事項",
        "- 每一天最多 5 條日程，寧缺毋濫",
        "- 地點不確定時寫“無”",
        "示例：",
        "2026-03-16|週一|09:00|11:30|公司會議室|💼|部門週會",
        "2026-03-17|週二|19:00|21:00|家裡|🎬|整理書櫃並看電影",
        "</calendar_generation_instruction>",
    ].join("\n");
    const next = adaptPresetFactoryText(legacy);
    assert.ok(!next.includes("最多 5 條") && !next.includes("一週日程安排"));
    assert.ok(next.includes("|事項|狀態|細節"));
    assert.ok(!next.includes("部門週會|") && next.endsWith("</calendar_generation_instruction>"));
    const mine = legacy.replace("寧缺毋濫", "寧缺毋濫，週末可以多一點");
    assert.ok(adaptPresetFactoryText(mine).includes("- 每一天最多 5 條日程，寧缺毋濫，週末可以多一點"), "她改過的那行照舊");
    const factory = createBuiltinPreset().prompts.find(p => p.identifier === "calendar_plan_generation")!.content;
    assert.equal(adaptPresetFactoryText(factory), factory, "新原文不會再被換一次");
    assert.ok(!factory.includes("最多 5 條"));
});

test("朋友圈私信示例：不再寫實際城市、要過去找人；改過的不動", () => {
    assert.equal(adaptPresetFactoryText(`x\n${LEGACY_MOMENTS_DM_EXAMPLE}\ny`), `x\n${MOMENTS_DM_EXAMPLE}\ny`);
    const mine = LEGACY_MOMENTS_DM_EXAMPLE.replace("杭州", "台南");
    assert.equal(adaptPresetFactoryText(mine), mine);
});

test("一起排日程：共用世界書換好名字；寫到 {{char}} 的條目各放各的", () => {
    const books = loadWorldBooks();
    const entry = (uid: number, content: string) => ({ ...books[0].entries[0], uid, constant: true, key: "", content });
    saveWorldBooks([{ ...books[0], entries: [entry(1, "【共用】{{user}}討厭被說教。"), entry(2, "【自己】{{char}}搭艦上的小艇。")] }] as never);
    try {
        const plan = planScheduleBatches(["c_0", "c_1"], getWeekStartIso(new Date(NOW + 7 * 24 * HOUR)));
        const text = plan.map(p => all(buildBatchMessages(p, getWeekStartIso(new Date(NOW + 7 * 24 * HOUR))) as LLMMessage[])).join("\n");
        assert.ok(!text.includes("{{"));
        assert.ok(text.includes(`【共用】${USER_NAME}討厭被說教。`));
        assert.ok(text.includes("【自己】沈星回搭艦上的小艇。") && text.includes("【自己】黎深搭艦上的小艇。"));
    } finally {
        saveWorldBooks(books);
    }
});

test("錢包：隔著世界不提發紅包、轉帳（現實世界段寫了不能），同世界照舊", () => {
    for (const id of [XIA, "c_0"]) { setCharWalletEnabled(id, true); setCharWalletBalance(id, 12000); }
    assert.ok(!/紅包|轉帳/.test(buildWalletPromptLine(XIA)));
    assert.match(buildWalletPromptLine("c_0"), /發紅包或轉帳/);
});

test("同世界角色不把自己也列進去", () => {
    saveCharacterWorldGroups([{ id: "w", name: "臨空", description: "臨空市", memberIds: ["c_0", "c_1"], relations: [], createdAt: "", updatedAt: "" }] as never);
    assert.match(formatCharacterRelationsForPrompt("c_0"), /同世界角色：黎深/);
    assert.ok(!formatCharacterRelationsForPrompt("c_0").includes("沈星回"));
});

test("便利貼：寫「下週三」又沒寫日期的，隔天起附上記下的日子；說到將來的日子附上算好的日期", () => {
    const at = new Date(NOW - 2 * 24 * HOUR);
    const pin = (content: string, createdAt = at) => pinTextForPrompt({ content, createdAt: createdAt.toISOString() } as never, NOW);
    assert.equal(pin("下週三期末考"), `下週三期末考（${at.getMonth() + 1}/${at.getDate()} 記的）`.replace("）", `；${dayNote("下週三", at, new Date(NOW), getSystemTimeZone()).slice(1)}`));
    assert.match(pin("今天很累"), /^今天很累（\d+\/\d+ 記的）$/);
    assert.equal(pin("對花生過敏"), "對花生過敏");
    // 白天說的才是這句；凌晨說的「明天」另有寫法，所以固定用下午兩點
    const day = new Date(NOW); day.setHours(14, 0, 0, 0);
    assert.match(pinTextForPrompt({ content: "明天考試", createdAt: day.toISOString() } as never, day.getTime()), /^明天考試（說的「明天」是 [^；]+，明天，還有 1 天）$/);
});

test("語音、視訊通話：不帶備註標記與邀請卡，內心照帶；文字聊天全帶", async () => {
    const history = herHistory(env.priv.id, NOW).slice(-20);
    const build = async (tag: string) => all((await buildChatPromptMessages(env.priv as never, history as never, { appTags: ["chat", tag], noLiveLocation: true })).llmMessages);
    for (const tag of ["voice", "video"]) {
        const text = await build(tag);
        assert.ok(text.includes("[內心] 寫你這一刻") && !text.includes("[給使用者備註:"), tag);
        assert.ok(text.includes("### 此刻") && text.includes("【回話前的提醒】"), `${tag}：此刻與人設提醒照舊`);
    }
    const chat = await build("text");
    assert.ok(chat.includes("[內心] 寫你這一刻") && chat.includes("[給使用者備註:"));
});

test("圍觀群：不帶「對她的關心」；線下寫明她不在場、不接「只回一句」；其他地方標出她不在這個群", async () => {
    const { loadApiConfigs, saveApiConfigs } = await import("../../lib/settings-storage");
    saveApiConfigs(loadApiConfigs().map(c => ({ ...c, preventEmptyGenerateRambling: true })));
    const spect = { ...env.group, id: "g_spect", contactId: "group_spect", groupName: "男生群", isSpectator: true };
    saveChatSessions([...loadChatSessions(), spect] as never);
    const line = { sessionId: spect.id, role: "assistant", content: "流浪體處理完了。", senderCharacterId: "c_0", senderName: "沈星回", status: "sent", createdAt: new Date(NOW - 5 * MIN).toISOString() };
    pushChatMessage(line as never);
    const online = all((await previewGroupPromptPayload(spect as never, loadChatMessages(spect.id) as never)).messages);
    assert.ok(!online.includes("關心要有理由"));
    assert.match(online, /一對一私聊裡的原話，禁止在群裡說出來/);

    const early = { id: "u0", sessionId: spect.id, role: "user", content: "開始", status: "sent", createdAt: new Date(NOW - 9 * MIN).toISOString() };
    const off = await sentBy(() => generateGroupOfflineChatCompletion(spect as never, [early, { ...line, id: "a0" }] as never, {}));
    assert.ok(off.includes(`${USER_NAME}不在場：禁止寫${USER_NAME}出現`));
    assert.ok(!off.includes("繼續回覆一句自然簡短的話"));

    const priv = all((await buildChatPromptMessages(env.priv as never, herHistory(env.priv.id, NOW).slice(-6) as never, { appTags: ["chat", "text"], noLiveLocation: true })).llmMessages);
    assert.ok(priv.includes(`[群聊「男生群・${USER_NAME}不在這個群」`), "私聊裡看得出她沒看到那個群的話");
});

test("線下切入點：不能見面、她不在場時，不抽「兩人之間的距離」這類", () => {
    for (let i = 0; i < 40; i++) {
        const text = buildOfflineTurnReminder({ charName: "夏以晝", userName: "小美", novel: true, noMeeting: true, rand: () => i / 40 });
        assert.ok(!text.includes("兩人之間") && !text.includes("從小美剛才"));
    }
});

test("慢信寄到：聊天裡那則由她送出，不寫「你寄的」（他讀到會以為是自己寄的）", () => {
    sendSlowLetter("c_4", "最近好累。", 1, new Date(NOW - 3 * 24 * HOUR));
    deliverDueFutureLetters();
    const session = loadChatSessions().find(s => !s.isGroup && s.contactId === "c_4")!;
    const letter = loadChatMessages(session.id).find(m => m.content.includes("最近好累。"))!;
    assert.equal(letter.role, "system");
    assert.ok(letter.content.includes("收到你的信了") && letter.content.includes("寫給你的慢信"));
});

test("本週日程照他那邊的日期：台北週一早上，倫敦還是週日，看的是上一週", () => {
    saveCharacters(loadCharacters().map(c => c.id === "c_1" ? { ...c, timeZone: "Europe/London" } : c));
    const mondayMorning = new Date("2026-12-21T02:00:00+08:00");
    assert.equal(characterWeekStart(XIA, mondayMorning), "2026-12-21");
    assert.equal(characterWeekStart("c_1", mondayMorning), "2026-12-14");
});
