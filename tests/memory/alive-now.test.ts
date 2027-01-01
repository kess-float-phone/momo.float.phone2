// 此刻跟聊天對上、情緒有餘波：畫面那句有效才帶、過期就不帶；情緒跟著同一次回覆記、慢慢淡、不外洩。
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { buildChatPromptMessages, generateChatCompletion } from "../../lib/chat-engine";
import { previewDiaryEntryPromptPayload } from "../../lib/diary-entry-engine";
import { previewGroupPromptPayload } from "../../lib/group-chat-engine";
import { deleteChatMessage, loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { replaceCalendarWeekItems, upsertCalendarScheduleItem } from "../../lib/calendar-storage";
import { formatIsoDate, getWeekStartIso } from "../../lib/calendar-utils";
import { saveCharRoutine } from "../../lib/char-routine";
import { getNowMoment, NOW_CACHE_KEY, readLiveNowLine } from "../../lib/now-moment";
import { buildFeelingLine, buildFeelingRule, clearFeelingAftermath, currentFeeling, FEELING_AFTERMATH_KEY, keepFeeling } from "../../lib/feeling-aftermath";
import { readFeelingMark, stripFeelingMark } from "../../lib/feeling-mark";
import { clearDeletedCharacterRules } from "../../lib/character-delete-links";
import { cleanStreamText } from "../../lib/stream-preview";
import { parseAIResponse } from "../../lib/rich-message-parser";
import { DATA_MODULES } from "../../lib/data-management/modules";
import { kvGet, kvSet } from "../../lib/kv-db";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("此刻：過了 60 分鐘、日程換段、作息換段、線上的他說在做別的", "此刻：只給他本人");

const HOUR = 3_600_000, MIN = 60_000;
const LINE = "他坐在店裡吃關東煮，外套還沒脫。";
const sessionOf = (sid: string) => loadChatSessions().find(item => item.id === sid)!;
const start = (at = "2026-12-23T14:30:00+08:00") => mock.timers.enable({ apis: ["Date"], now: Date.parse(at) });
const go = (ms: number) => mock.timers.setTime(Date.now() + ms);
const say = (sid: string, role: "user" | "assistant", content: string, more: object = {}) => pushChatMessage({ sessionId: sid, role, content, createdAt: new Date().toISOString(), ...more } as never);
const textOf = (messages: Array<{ content: unknown }>) => messages.map(item => typeof item.content === "string" ? item.content : JSON.stringify(item.content)).join("\n");
const prompt = async (sid: string, options: object = {}, history = loadChatMessages(sid)) => textOf((await buildChatPromptMessages(sessionOf(sid), history, { appTags: ["chat", "text"], paceMarks: true, noLiveLocation: true, ...options } as never)).llmMessages);
const reply = async (sid: string, text: string, history = loadChatMessages(sid)) => {
    setModel(() => text);
    let got = "";
    await generateChatCompletion(sessionOf(sid), history, { appTags: ["chat", "text"], paceMarks: true }, { onTextPart: part => { got += part; } });
    assert.equal(calls.length, 1, "不多打 API");
    return got;
};
/** 她打開畫面看了一眼 */
const look = async (id: string, line = LINE) => { setModel(() => `此刻：${line}\n心情：還不錯`); const seen = await getNowMoment(id); calls.length = 0; return seen; };
const plan = (id: string, startTime: string, endTime: string, title: string) => {
    const date = formatIsoDate(new Date());
    upsertCalendarScheduleItem("character", id, getWeekStartIso(new Date()), { date, startTime, endTime, title, location: "", source: "generated", createdAt: new Date().toISOString() } as never);
};
afterEach(() => { mock.timers.reset(); });

test("此刻：畫面那句還有效，私聊和日記都看得到；沒看過就跟以前一樣，也不會為了它去生成", async () => {
    start();
    const { id, sid } = newChar();
    say(sid, "assistant", "早安"); go(20 * MIN);
    const history = [...loadChatMessages(sid)];
    const before = await prompt(sid);
    setModel(() => "不該叫");
    await prompt(sid); await previewDiaryEntryPromptPayload(id, []);
    assert.equal(calls.length, 0);
    assert.equal((await look(id)).line, LINE);
    const after = await prompt(sid, {}, history);
    const extra = after.split("\n").filter(line => !before.split("\n").includes(line));
    assert.equal(extra.length, 1, "只多一行");
    assert.ok(extra[0].includes(`「${LINE}」`) && extra[0].startsWith("- "));
    say(sid, "user", "在幹嘛");
    assert.ok((await prompt(sid)).includes(LINE), "她接著問也對得上");
    assert.ok(textOf((await previewDiaryEntryPromptPayload(id, [])).messages).includes(LINE), "日記");
    assert.ok(!(await prompt(sid, { snapshotForLater: true })).includes(LINE), "不知道幾點送的快照不帶");
});

test("此刻：過了 60 分鐘、日程換段、作息換段、線上的他說在做別的，都不帶", async () => {
    start();
    const { id, sid } = newChar();
    say(sid, "assistant", "嗯");
    await look(id);
    go(59 * MIN); assert.ok((await prompt(sid)).includes(LINE));
    go(2 * MIN); assert.ok(!(await prompt(sid)).includes(LINE), "過期");

    replaceCalendarWeekItems("character", id, getWeekStartIso(new Date()), []);
    plan(id, "15:00", "15:50", "吃點心"); plan(id, "15:50", "17:00", "練琴");
    await look(id); assert.equal(readLiveNowLine(id), LINE);
    go(25 * MIN); assert.equal(readLiveNowLine(id), "", "日程換到下一項");
    replaceCalendarWeekItems("character", id, getWeekStartIso(new Date()), []);

    saveCharRoutine(id, { sleepStart: "23:00", sleepEnd: "07:00", busy: [{ label: "上班", start: "09:00", end: "16:30", days: [] }], regularity: "normal" });
    await look(id); assert.equal(readLiveNowLine(id), LINE);
    go(40 * MIN); assert.equal(readLiveNowLine(id), "", "下班了");

    await look(id); say(sid, "user", "在幹嘛"); say(sid, "assistant", "想妳，妳到家了嗎");
    assert.equal(readLiveNowLine(id), LINE, "沒說到在做什麼：還算數");
    say(sid, "assistant", "[內心]還在吃[/內心]剛洗完澡，準備躺了");
    assert.equal(readLiveNowLine(id), "", "他說在做別的");
    // 畫面再打開就重寫，不叫模型接著舊的那句
    setModel(p => { assert.ok(!p.includes(LINE)); return "此刻：他擦著頭髮。\n心情：放鬆"; });
    const body = globalThis.fetch; let sent = "";
    globalThis.fetch = (async (url: string, init: { body: string }) => { sent = init.body; return body(url, init as never); }) as never;
    try { assert.equal((await getNowMoment(id)).line, "他擦著頭髮。"); } finally { globalThis.fetch = body; }
    assert.ok(!sent.includes(LINE));
});

test("此刻：聊了幾句再打開，請他接著同一件事寫；重新生成時拿掉的那則之後寫的不帶", async () => {
    start();
    const { id, sid } = newChar();
    say(sid, "user", "午安"); await look(id); say(sid, "user", "欸");
    const real = globalThis.fetch; let sent = "";
    globalThis.fetch = (async (url: string, init: { body: string }) => { sent = init.body; return real(url, init as never); }) as never;
    try { setModel(() => "此刻：他把湯喝完。"); await getNowMoment(id); } finally { globalThis.fetch = real; }
    assert.ok(sent.includes(LINE));
    const history = loadChatMessages(sid);
    say(sid, "assistant", "嗯嗯"); await look(id, "他在看著窗外。");
    assert.equal(readLiveNowLine(id, new Date(), loadChatMessages(sid)), "他在看著窗外。");
    assert.equal(readLiveNowLine(id, new Date(), history), "");
});

test("此刻：只給他本人，群聊看不到；睡著的樣子不叫醒著回話的他照答；本體沒有這句", async () => {
    start();
    const { id, sid } = newChar();
    const other = `${id}b`, gid = `${id}g`;
    saveCharacters([...loadCharacters(), { ...createCharacter({ name: "小滿", persona: "店長", avatar: null, tags: [] } as never), id: other } as never]);
    saveChatSessions([...loadChatSessions(), { id: gid, contactId: gid, isGroup: true, groupName: "晚餐", participantIds: [id, other], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
    say(sid, "user", "我們吵架了"); await look(id);
    keepFeeling(id, loadChatMessages(sid), { feeling: "很悶", why: "她忘了約好的事", weight: 3 });
    say(sid, "assistant", "嗯");
    say(gid, "user", "吃什麼");
    const priv = await prompt(sid);
    assert.ok(priv.includes(LINE) && priv.includes("她忘了約好的事"));
    const group = textOf((await previewGroupPromptPayload(sessionOf(gid) as never, loadChatMessages(gid) as never)).messages);
    assert.ok(!group.includes(LINE) && !group.includes("她忘了約好的事"));
    plan(id, "14:00", "16:00", "睡午覺"); await look(id, "他睡得很沉。");
    assert.ok(!(await prompt(sid)).includes("他睡得很沉"));
    kvSet(NOW_CACHE_KEY, JSON.stringify({ [id]: { line: "", mood: "平靜", schedule: "", fetchedAt: Date.now(), lastMsgId: "" } }));
    assert.equal(readLiveNowLine(id), "");
});

test("餘波：平常聊天不附規則、提示詞一字不差；吵起來才請他記，雲端和通話、線下都不附", async () => {
    start();
    const { id, sid } = newChar();
    say(sid, "user", "晚餐想吃麵"); say(sid, "assistant", "好啊"); say(sid, "user", "那七點");
    assert.doesNotMatch(await prompt(sid), /餘波|還留在你心裡/);
    assert.equal(buildFeelingRule(id, loadChatMessages(sid)), "");
    say(sid, "user", "你又忘了，我真的很失望");
    const with_ = (await buildChatPromptMessages(sessionOf(sid), loadChatMessages(sid), { appTags: ["chat", "text"], paceMarks: true, noLiveLocation: true } as never)).llmMessages.map(item => item.content);
    const without = (await buildChatPromptMessages(sessionOf(sid), loadChatMessages(sid), { appTags: ["chat", "text"], noLiveLocation: true } as never)).llmMessages.map(item => item.content);
    assert.equal(with_.filter(item => typeof item === "string" && item.includes("〔餘波")).length, 1);
    assert.equal(without.filter(item => typeof item === "string" && item.includes("〔餘波")).length, 0);
    for (const tag of ["offline", "voice", "video"]) assert.doesNotMatch(await prompt(sid, { appTags: ["chat", tag] }), /〔餘波/);
});

test("餘波：跟著同一次回覆記，標記不外露；隔幾小時還在、隔天只剩一點、再久就沒了", async () => {
    start();
    const { id, sid } = newChar();
    say(sid, "user", "你又忘了，我真的很失望");
    const got = await reply(sid, "我知道是我不對\n\n讓我想一下\n〔餘波：自責又悶｜忘了答應她的事｜2〕");
    assert.equal(got, "我知道是我不對\n\n讓我想一下");
    say(sid, "assistant", got);
    go(3 * HOUR); say(sid, "user", "晚餐吃麵好嗎");
    const later = await prompt(sid);
    assert.match(later, /約 3 小時前，因為「忘了答應她的事」，你的心情是「自責又悶」，現在還很明顯/);
    assert.match(later, /換了話題不會馬上歸零；但禁止每則都提/);
    assert.match(later, /禁止冷暴力、故意不回、搞失聯、情緒勒索、逼對方道歉/);
    assert.match(await prompt(sid, { appTags: ["chat", "text", "idle_wake"], timedWakeElapsedMinutes: 180 }), /自責又悶/, "主動訊息");
    go(10 * HOUR); assert.match(await prompt(sid), /現在消了一些/);
    go(9 * HOUR); assert.match(await prompt(sid), /現在只剩一點/);
    go(9 * HOUR); assert.doesNotMatch(await prompt(sid), /自責又悶/);
});

test("餘波：輕的幾小時就過、重的留兩三天；同一份心情又寫一次不會重新算起", () => {
    start();
    const { id, sid } = newChar();
    say(sid, "user", "一"); keepFeeling(id, loadChatMessages(sid), { feeling: "悶", why: "被兇", weight: 1 }); say(sid, "assistant", "嗯");
    go(5 * HOUR); assert.ok(currentFeeling(id, null));
    say(sid, "user", "二"); keepFeeling(id, loadChatMessages(sid), { feeling: "悶", why: "被兇", weight: 1 }); say(sid, "assistant", "嗯");
    go(2 * HOUR); assert.equal(currentFeeling(id, null), null);
    say(sid, "user", "三"); keepFeeling(id, loadChatMessages(sid), { feeling: "心寒", why: "被騙", weight: 3 }); say(sid, "assistant", "嗯");
    go(70 * HOUR); assert.ok(currentFeeling(id, null));
    go(3 * HOUR); assert.equal(currentFeeling(id, null), null);
});

test("餘波：和好就提早結束；重新生成換成新的那次，沒寫就沒有；刪掉那則也不算", async () => {
    start();
    const { id, sid } = newChar();
    say(sid, "user", "我們吵架了");
    const history = loadChatMessages(sid);
    await reply(sid, "嗯\n〔餘波：生氣｜她爽約｜3〕");
    const first = say(sid, "assistant", "嗯") as unknown as { id: string };
    assert.equal(currentFeeling(id, null)?.feeling, "生氣");
    // 重新生成：那一輪看不到自己上一版記的，這次沒寫就拿掉
    assert.doesNotMatch(await prompt(sid, {}, history), /她爽約/);
    if (first?.id) await deleteChatMessage(first.id);
    await reply(sid, "算了，先吃飯", history);
    say(sid, "assistant", "算了，先吃飯");
    assert.equal(currentFeeling(id, null), null);
    // 再記一次，然後和好
    say(sid, "user", "對不起"); await reply(sid, "嗯\n〔餘波：委屈｜她爽約｜2〕"); say(sid, "assistant", "嗯");
    go(HOUR); say(sid, "user", "和好好不好");
    assert.match(await prompt(sid), /〔餘波：放下〕/);
    const settled = loadChatMessages(sid);
    assert.equal(await reply(sid, "好\n〔餘波：放下〕"), "好"); say(sid, "assistant", "好");
    assert.equal(currentFeeling(id, null), null);
    // 和好那則重新生成：回到還沒和好
    assert.equal(currentFeeling(id, settled)?.feeling, "委屈");
    // 她那則被刪掉：那筆不算
    const asked = loadChatMessages(sid).find(item => item.content === "對不起")!;
    await deleteChatMessage(asked.id);
    assert.equal(currentFeeling(id, settled), null);
});

test("餘波：標記寫壞就當沒有，說的話一句不少；預覽、解析也看不到", () => {
    const broken = ["〔餘波：生氣〕", "〔餘波：生氣｜她爽約｜很重〕", "〔餘波：生氣｜她爽約｜5〕", "〔餘波〕", "〔餘波：生氣｜她爽約", "〔餘", "【餘波：生氣】", "餘波：生氣"];
    for (const bad of broken) assert.deepEqual(readFeelingMark(`好啦\n${bad}`, true), { text: "好啦", mark: null }, bad);
    for (const odd of ["〔餘波：生氣｜她爽約｜2〕", "〔餘波:生氣|她爽約|2】", "〔餘波：生氣｜她爽約｜２", "［餘波：生氣｜她爽約｜2］", "餘波：生氣｜她爽約｜2", "〔餘波：\n情緒：生氣\n為什麼：她爽約\n輕重：2〕"]) {
        assert.deepEqual(readFeelingMark(`好啦\n${odd}`, true), { text: "好啦", mark: { feeling: "生氣", why: "她爽約", weight: 2 } }, odd);
    }
    assert.equal(stripFeelingMark("好啦\n〔餘波：生氣｜她爽約｜2 走吧，吃飯"), "好啦\n 走吧，吃飯");
    assert.equal(stripFeelingMark("第一句\n〔餘波：悶｜累｜1〕\n第二句"), "第一句\n第二句");
    for (const same of ["餘波還在，地震好大", "他說〔你好〕", "[狀態] 好\n\n走"]) assert.equal(stripFeelingMark(same), same);
    for (let i = 1; i <= 14; i += 1) assert.ok(!cleanStreamText(`好啦\n${"〔餘波：生氣｜她爽約｜2〕".slice(0, i)}`).includes("〔"), `預覽第 ${i} 個字`);
    assert.deepEqual(parseAIResponse("好啦\n〔餘波：生氣｜她爽約｜2〕", []).parts.map(part => part.content), ["好啦"]);
});

test("餘波：她說不要再提的事不寫出來；壞掉的存檔當沒有", () => {
    start();
    const { id, sid } = newChar();
    say(sid, "user", "一"); keepFeeling(id, loadChatMessages(sid), { feeling: "悶", why: "前任的事", weight: 2 }); say(sid, "assistant", "嗯");
    const line = buildFeelingLine(id, "阿澈", loadChatMessages(sid), Date.now(), text => !text.includes("前任"));
    assert.ok(line.includes("「悶」") && !line.includes("前任"));
    for (const bad of ["壞", "[]", `{"${id}":"x"}`, `{"${id}":[null,{"after":"a"}]}`]) { kvSet(FEELING_AFTERMATH_KEY, bad); assert.equal(currentFeeling(id, null), null); }
});

test("餘波：每個角色各記各的；隨備份走，還原回來還在；刪角色只清他的", () => {
    start();
    const { id, sid } = newChar();
    say(sid, "user", "一"); keepFeeling(id, loadChatMessages(sid), { feeling: "悶", why: "累", weight: 2 }); say(sid, "assistant", "嗯");
    assert.equal(currentFeeling("別人", null), null);
    assert.ok(DATA_MODULES.some(module => module.id !== "cache" && module.sources.some(source => source.type === "kv" && source.keys?.includes(FEELING_AFTERMATH_KEY))));
    const saved = kvGet(FEELING_AFTERMATH_KEY)!;
    clearFeelingAftermath(id); assert.equal(currentFeeling(id, null), null);
    kvSet(FEELING_AFTERMATH_KEY, JSON.stringify({ ...JSON.parse(saved), 別人: [{ after: "x", at: 1, over: true }] }));
    assert.equal(currentFeeling(id, null)?.feeling, "悶");
    clearDeletedCharacterRules(id);
    const left = JSON.parse(kvGet(FEELING_AFTERMATH_KEY)!);
    assert.ok(!(id in left) && left["別人"].length === 1);
});
