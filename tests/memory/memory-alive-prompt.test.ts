// 記得但不背資料、有時間感、收回的不主動講：看實際送出的提示詞（沒有用真的模型，只確認規則與資料有沒有放對）
process.env.TZ = "Asia/Taipei";
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { buildFollowUpLine, buildProactiveFollowUpLine } from "../../lib/chat-alive";
import { previewGroupPromptPayload } from "../../lib/group-chat-engine";
import { saveChatSessions, loadChatSessions, type ChatMessage } from "../../lib/chat-storage";
import "./helpers/fake-idb";
import { HOUR, MIN, herHistory, installFakeNetwork, setupHer, textOf } from "./helpers/her-setup";

const NOW = Date.now();
let env: Awaited<ReturnType<typeof setupHer>>;
before(async () => { installFakeNetwork([]); env = await setupHer(NOW); });

const msg = (id: string, role: "user" | "assistant", content: string, ago: number, extra: Record<string, unknown> = {}) => ({ id, sessionId: env.priv.id, role, content, status: "sent", createdAt: new Date(NOW - ago).toISOString(), ...extra }) as unknown as ChatMessage;
const priv = async (history: ChatMessage[], options: Record<string, unknown> = {}) => (await buildChatPromptMessages(env.priv as never, history as never, { now: NOW, noLiveLocation: true, appTags: ["chat", "text"], ...options } as never)).llmMessages.map(message => textOf(message)).join("\n\n");
const inGroup = async (history: ChatMessage[], over: Record<string, unknown> = {}) => (await previewGroupPromptPayload({ ...env.group, ...over } as never, history.map(item => ({ ...item, sessionId: "g1", ...(item.role === "assistant" ? { senderName: "夏以晝", senderCharacterId: "c_xia" } : {}) })) as never)).messages.map(message => textOf(message)).join("\n\n");
const base = () => herHistory(env.priv.id, NOW).slice(-12) as unknown as ChatMessage[];

test("想起的記憶每個場景都跟著用法：禁止條列、報日期、複述、老講同一件；分新舊；做完取消的不再催", async () => {
    const scenes = { 線上: {}, 語音: { appTags: ["chat", "voice"] }, 視訊: { appTags: ["chat", "video"] }, 線下: { appTags: ["chat", "offline"] }, 冷場主動: { appTags: ["chat", "text", "idle_wake"], timedWakeElapsedMinutes: 300 }, 追問: { appTags: ["chat", "text", "followup"], followUpCount: 1, followUpDelay: 60 } };
    for (const [name, options] of Object.entries(scenes)) {
        const text = await priv(base(), options);
        const block = text.slice(text.indexOf("<memoryLongTerm>"), text.indexOf("</memoryLongTerm>"));
        assert.match(block, /麻糬/, name);
        for (const rule of [/禁止條列、報日期、整段複述/, /禁止每次都拿同一件舊事/, /禁止把往事說成剛剛的事/, /取消了、已經做完的.*禁止再催、再約/]) assert.match(block, rule, name);
        // 分得出新舊：每條前面有多久以前
        assert.match(block, /昨天（|今天（/, name);
        assert.match(block, /[2-6] 天前（/, name);
        assert.equal(text.split("禁止條列、報日期、整段複述").length, 2, `${name} 只放一次`);
    }
});

test("群聊：用法整個群只放一次，各人的記憶只在自己的區塊，私下的事不能在群裡講", async () => {
    for (const over of [{}, { isSpectator: true }]) {
        const text = await inGroup(base(), over);
        assert.equal(text.split("### 各成員想起的事怎麼用").length, 2);
        assert.match(text, /只有那位成員自己知道：禁止讓別的成員知道/);
        const others = text.split('<member name="夏以晝">').map((part, i) => i ? part.slice(part.indexOf("</member>")) : part).join("");
        assert.ok(!others.includes("主管道歉"));
    }
});

test("收回的訊息：他還沒回話就收回，內容整個不送；看過也回過的留著，寫明禁止主動再提", async () => {
    const secret = "其實我偷看了你的日記";
    const photo = msg("p", "user", "", 3 * MIN, { isRetracted: true, mediaType: "image", mediaData: { label: "偷拍的照片" } });
    const unseen = [...base().slice(0, -1), msg("r", "user", secret, 2 * MIN, { isRetracted: true }), photo, msg("u", "user", "早安", MIN)];
    for (const text of [await priv(unseen), await priv(unseen, { appTags: ["chat", "offline"] }), await inGroup(unseen)]) {
        assert.ok(!text.includes(secret) && !text.includes("偷拍"));
        assert.match(text, /小美剛才傳了一則訊息又收回了，內容沒有看到。禁止猜內容/);
    }
    const seen = [...base().slice(0, -1), msg("r", "user", secret, 30 * MIN, { isRetracted: true }), msg("a", "assistant", "……妳看了多少？", 29 * MIN), msg("u", "user", "早安", MIN)];
    for (const text of [await priv(seen), await inGroup(seen)]) {
        assert.ok(text.includes(secret), "看過也回過，後面才接得起來");
        assert.match(text, /小美後來收回了上面這條訊息.*禁止主動再提或引用/);
    }
});

test("說不去了、改期了、考完了：不再拿來問後來怎麼樣；還沒下文的照問", () => {
    const talk = (...lines: string[]) => [...lines.map((line, i) => msg(`t${i}`, "user", line, 6 * HOUR + (lines.length - i) * MIN)), msg("a", "assistant", "好。", 6 * HOUR)];
    const back = msg("b", "user", "我回來了", MIN);
    for (const lines of [["明天要去看醫生", "算了不去了"], ["下午要開會", "會議取消了"], ["今天要考試", "我考完了"]]) {
        assert.equal(buildFollowUpLine([...talk(...lines), back], "小美"), "", lines.join("／"));
        assert.equal(buildProactiveFollowUpLine(talk(...lines), "小美", NOW), "", lines.join("／"));
    }
    assert.equal(buildFollowUpLine([...talk("明天要去看醫生"), msg("b", "user", "那個取消了", MIN)], "小美"), "");
    assert.match(buildFollowUpLine([...talk("明天要去看醫生"), back], "小美"), /看醫生/);
    assert.match(buildProactiveFollowUpLine(talk("明天要去看醫生"), "小美", NOW), /看醫生/);
});

test("通用規則沒有替每個角色寫死同一種口氣：親暱、溫柔這類字只會來自角色卡或世界書", async () => {
    const text = await priv(base());
    const group = await inGroup(base());
    for (const word of ["溫柔", "撒嬌", "寵溺", "甜蜜", "親愛的", "寶貝"]) {
        assert.ok(!text.includes(word), `私聊出現「${word}」`);
        assert.ok(!group.includes(word), `群聊出現「${word}」`);
    }
    assert.match(text, /照夏以晝自己的說話習慣/);
});

test("群聊沒有她說話：成員自己開話題，不等她、不編她說了什麼", async () => {
    saveChatSessions([...loadChatSessions()] as never);
    const text = await inGroup([...base().slice(0, -1), msg("a", "assistant", "我先去值勤。", 5 * HOUR)]);
    assert.match(text, /這一輪由群成員自己聊/);
    assert.match(text, /不必對著小美說，也不用等小美回/);
    assert.match(text, /誰開口、誰不出聲、說幾句、用什麼語氣.*照各自的人設/);
});
