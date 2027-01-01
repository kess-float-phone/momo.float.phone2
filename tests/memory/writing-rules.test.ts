// 像人說話的寫法規則：每種請求真的帶到、各只一次；綁了文風世界書也帶得到；以前存的出廠原文換新、她改過的不動
import { GROUP_TURN_LINES, PRIVATE_TURN_LINES } from "../../lib/private-talk";
import { newChar, setModel } from "./helpers/memory-kit";
import { timesSent } from "./helpers/folded";
import { beforeReorder } from "./helpers/prose-order";
import { TURN_BANS_HEAD } from "../../lib/prompt-fold";
import { GROUP_CALL_LINES, PRIVATE_CALL_LINES } from "../../lib/private-talk";
import test from "node:test";
import assert from "node:assert/strict";
import * as alive from "../../lib/chat-alive";
import * as factory from "../../lib/preset-factory-compat";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { houseProse, PROSE_BOOK_ID, PROSE_DEFAULTS, saveProse } from "../../lib/house-prose";
import { assembleGroupPromptPayload, assemblePromptPayload } from "../../lib/llm-prompt-assembler";
import { storyJoinNote } from "../../lib/story-continuity";
import * as bridge from "../../lib/chat-offline-bridge";
import { readFileSync } from "node:fs";
import * as chat from "../../lib/chat-storage";
import * as settings from "../../lib/settings-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { generateGroupOfflineChatCompletion, generateGroupRawCompletion } from "../../lib/group-chat-engine";
import { previewStoryPromptPayload } from "../../lib/story-engine";
import { CALL_TALK_RULES, CHAT_TALK_RULES, CHAT_TURN_LINES, LONG_TURN_LINES, SHORT_TALK_RULE } from "../../lib/writing-habits";
import { CONFLICT_ANCHOR_LINE } from "../../lib/persona-anchor";
import { STORY_NOVEL_PROSE_STYLE_SCHEMES, upgradeStoryProsePrompt } from "../../lib/story-storage";
import { strategyNarrationRules } from "../../lib/strategy-book";

const BOOK = [{ id: PROSE_BOOK_ID, name: "20-文風校正", entries: [] }];
const LONG = [["chat", "offline"], ["story"], ["vn"], ["black_market_theater"], ["diary", "entries"], ["interview_magazine", "answer"], ["cocreate", "write"]];
const textOf = (messages: ReadonlyArray<{ content: unknown }>) => messages.map(m => String(m.content)).join("\n");
const args = (tags: string[], books: unknown[], preset = createBuiltinPreset()) => ({ history: [], preset, regexes: [], userName: "小滿", timeAware: false, appId: tags[0], appTags: tags, worldBooks: books });
const one = (tags: string[], books: unknown[] = [], preset?: ReturnType<typeof createBuiltinPreset>) => { newChar(); return textOf(assemblePromptPayload({ ...args(tags, books, preset), character: { id: "c1", name: "阿澈", persona: "船長" } } as never)); };
const group = (tags: string[], books: unknown[] = []) => { newChar(); return textOf(assembleGroupPromptPayload({ ...args(tags, books), groupName: "群", members: [{ character: { id: "c1", name: "阿澈", persona: "船長" }, worldBooks: books }] } as never)); };
const times = (text: string, rule: RegExp | string) => text.split(rule).length - 1;
/** 內建文風收成一條的（prompt-fold）：標題寫了一律禁止，行首就不再寫一次「禁止」 */
const banned = (rest: string) => new RegExp(`(?:禁止|\\n- )${rest}`);

test("不先肯定、打分數、捧場，也不簽收：私聊、群聊、通話和每種長文各一次，綁了文風世界書也有", () => {
  const rule = banned("先肯定、打分數、捧場");
  for (const tags of [["chat", "text"], ["chat", "voice"], ["chat", "video"], ...LONG]) for (const books of [[], BOOK]) assert.equal(times(one(tags, books), rule), 1, `${tags.join("/")} ${books.length}`);
  for (const tags of [["group_chat", "text"], ["group_chat", "voice"], ["group_chat", "video"], ["group_chat", "offline"]]) for (const books of [[], BOOK]) assert.equal(times(group(tags, books), rule), 1, tags.join("/"));
  for (const tags of [["checkphone"], ["moments", "post"], ["calendar"]]) assert.equal(times(one(tags), rule), 0, tags.join("/"));
});

test("旁白不硬湊對比、姿勢接著上一刻、吃的用的不老是同一種：長文都有，綁了書也有", () => {
  for (const tags of LONG) for (const books of [[], BOOK]) {
    const text = one(tags, books), where = `${tags.join("/")} ${books.length}`;
    assert.equal(times(text, banned("硬湊對比來評角色")), 1, where); assert.equal(times(text, "禁止幾輪都用同一種"), 1, where);
    assert.equal(times(text, "朝向、姿勢、手上拿的東西接著上一刻"), /diary|interview|cocreate/.test(tags[0]) ? 0 : 1, where);
  }
  for (const text of [one(["chat", "text"]), group(["group_chat", "text"])]) assert.equal(times(text, "禁止幾輪都用同一種"), 1);
  assert.match(storyJoinNote("他坐下。"), /位置、朝向、姿勢、手上的東西[\s\S]*禁止沒有交代就變成另一種狀態/);
});

test("以前存的出廠原文換成新的；自己改過的那一行一個字不動", () => {
  const swap = (id: string, text: string) => factory.adaptPresetFactoryText(alive.adaptChatOutputRules(id, text, false));
  const chat = swap("chat_output_format", [alive.PREV2_CHAT_RESPOND_RULE, alive.PREV_CHAT_NO_REPEAT_RULE].join("\n"));
  assert.equal(chat, [alive.PRIVATE_RESPOND_RULE, alive.PRIVATE_NO_REPEAT_RULE].join("\n"));
  assert.equal(swap("chat_output_format", chat), chat, "換過的不再變");
  // 收進共用那份的兩條：整行仍是出廠原文的拿掉，她改過的留著
  const old = [alive.CHAT_OWN_PACE_RULE, alive.CHAT_NO_EMPTY_WORDS_RULE, alive.CHAT_NO_CATCHPHRASE_RULE, alive.CHAT_NICKNAME_RULE, alive.CHAT_TIMING_RULE];
  assert.equal(swap("chat_output_format", old.join("\n")), [alive.CHAT_OWN_PACE_RULE, alive.PRIVATE_NICKNAME_RULE, alive.CHAT_TIMING_RULE].join("\n"));
  assert.equal(swap("chat_output_format", [alive.CHAT_OWN_PACE_RULE, alive.CHAT_NO_EMPTY_WORDS_RULE].join("\n")), [alive.CHAT_OWN_PACE_RULE, alive.PRIVATE_NICKNAME_RULE].join("\n"), "更早的版本補上稱呼");
  assert.ok(swap("chat_output_format", `${alive.CHAT_NO_CATCHPHRASE_RULE}我加的`).includes("我加的"));
  const mine = `${alive.PREV2_CHAT_RESPOND_RULE}還有我加的。`;
  assert.equal(swap("chat_output_format", mine), mine);
  const call = "<voice_call_format>\n- 必須符合 {{char}} 當下的心情、所處時段和情境；禁止先肯定、打分數、捧場或用簽收的話開頭，直接說自己的感受或意見\n</voice_call_format>";
  assert.equal(swap("chat_voice_format", call), `<voice_call_format>\n${factory.VOICE_CALL_MOOD_RULE}\n</voice_call_format>`);
  assert.equal(swap("x", "- 口語化、可以碎片化；幽默或嚴肅、話多或寡言，照各自的人設和當下話題，不要每個人都在搞笑接梗"), factory.GROUP_TONE_RULE);
});

test("改過內建文風的人：沒動過的舊原文送出時換新，自己寫的留著；自己刪掉新規則就不再塞回去", () => {
  const OLD = "- 禁止「不是……，而是……」「與其說……不如說……」這種先否定再翻轉的句子，直接寫是什麼。";
  const LAST = "- 禁止「不是……，而是……」「與其說……不如說……」這種先否定再翻轉的句子，也禁止旁白硬湊對比來評角色（嘴上……倒是……、剛才還……這會兒……、更……的是……）。直接寫是什麼、說了什麼、做了什麼。";
  const fresh = PROSE_DEFAULTS.common.split("\n").filter(line => /禁止先肯定|先否定再翻轉的句子|硬湊對比|硬做轉折/.test(line)), [reply] = fresh, contrast = fresh.slice(1).join("\n");
  assert.equal(fresh.length, 4);
  const before = PROSE_DEFAULTS.common.replace(`${reply}\n${contrast}`, OLD).replace("禁止每段一樣濃", "我自己改的");
  try {
    saveProse("common", before);
    assert.match(houseProse("story"), /我自己改的/); assert.ok(houseProse("story").includes(`${reply}\n${contrast}`)); assert.ok(!houseProse("story").includes(OLD));
    assert.equal(houseProse("diary").includes("使用者可以拒絕、沉默"), false, "日記照樣只帶前半");
    saveProse("common", before.replace(OLD, LAST)); assert.ok(houseProse("story").includes(contrast), "上一版也換"); assert.ok(!houseProse("story").includes(LAST));
    saveProse("common", before.replace(OLD, `${OLD.slice(0, -1)}，我改過。`));
    assert.ok(houseProse("story").includes("我改過。")); assert.ok(!houseProse("story").includes(reply));
    saveProse("common", PROSE_DEFAULTS.common.replace(`${reply}\n`, ""));
    assert.ok(!houseProse("story").includes(reply)); assert.ok(!houseProse("story", [{ id: PROSE_BOOK_ID }]).includes(reply), "綁了書也不塞");
  } finally { saveProse("common", null); }
});

// ── B ──
test("長文：第一句不下結論、不宣誓收尾、動作只留有用的、配角和巧合；綁了文風世界書也有，各一次", () => {
  for (const tags of LONG) for (const books of [[], BOOK]) {
    const text = one(tags, books), where = `${tags.join("/")} ${books.length}`, fiction = !/diary|interview|cocreate/.test(tags[0]);
    for (const rule of [banned("第一句先替整段下結論"), banned("習慣性用表態、承諾、宣誓"), "拿掉也不影響的景物不寫"]) assert.equal(times(text, rule), 1, `${where} ${rule}`);
    for (const rule of ["禁止為了回到兩人世界", "剛好路過、剛好聽見", "像諮商師分析雙方", "約好的時間還沒到，禁止自己跳過去"]) assert.equal(times(text, rule), fiction ? 1 : 0, `${where} ${rule}`);
    assert.equal(times(text, "禁止一律說成昨天"), tags[0] === "cocreate" ? 0 : 1, where);
  }
  for (const books of [[], BOOK]) assert.doesNotMatch(houseProse("dream", books), /約好的時間還沒到|禁止一律說成昨天/, "夢境照原本的規矩");
});

test("線下和劇情：開頭不重播她的動作和話，切入點也不叫他接著重寫；筆法不再要他逐步交代", () => {
  const story = bridge.buildStoryTurnReminder({ charName: "阿澈", userName: "小滿", allowInner: true, length: { minChars: 800, maxChars: 1500 } });
  const offline = bridge.buildOfflineTurnReminder({ charName: "阿澈", userName: "小滿", novel: true });
  for (const text of [story, offline]) assert.equal(times(text, "禁止重播小滿剛做的動作、剛說的話，內心戲也禁止再翻譯一遍"), 1);
  assert.doesNotMatch(bridge.buildOfflineTurnReminder({ charName: "阿澈", userName: "小滿", novel: true, userAbsent: true }), /重播/);
  assert.doesNotMatch(bridge.OFFLINE_FOCUS_HINTS.join(), /一個動作接起/);
  for (const text of [one(["chat", "offline"]), group(["group_chat", "offline"]), one(["story"]), strategyNarrationRules({ character: { name: "阿澈" }, userName: "小滿" } as never).join()]) assert.doesNotMatch(text, /先寫清楚(?:他|誰)做了什麼/);
  assert.match(one(["chat", "offline"]), /光影、聲音、溫度[\s\S]*一個特寫[\s\S]*禁止一步一步交代/);
  assert.match(one(["chat", "offline"]), /1000 字左右是起點，不是上限/, "篇幅沒動");
});

test("線上聊天那一份：私聊、主動、通話、群聊、圍觀都送、只送一次；長文和其他 App 沒有；散在別處的同義規則沒有第二份", () => {
  for (const tags of [["chat", "text"], ["chat", "text", "followup"], ["chat", "text", "proactive_wake"], ["chat", "voice"], ["chat", "video"]]) assert.equal(times(one(tags), /voice|video/.test(tags[1]) ? CALL_TALK_RULES : CHAT_TALK_RULES), 1, tags.join("/"));
  for (const tags of [["group_chat", "text"], ["group_chat", "voice"], ["group_chat", "video"], ["group_chat", "spectator"]]) assert.equal(times(group(tags), /voice|video/.test(tags[1]) ? CALL_TALK_RULES : CHAT_TALK_RULES), 1, tags.join("/"));
  for (const tags of [...LONG, ["moments", "comment"], ["checkphone"], ["calendar"]]) assert.equal(times(one(tags), CHAT_TALK_RULES), 0, tags.join("/"));
  assert.equal(times(group(["group_chat", "offline"]), CHAT_TALK_RULES), 0);
  for (const text of [one(["chat", "text"]), group(["group_chat", "text"])]) for (const rule of ["禁止習慣性用表態、承諾、宣誓收尾", "客服口吻", "這筆帳我記下了", "不是……而是……", "禁止一律說成昨天"]) assert.equal(times(text, rule), 1, rule);
  assert.match(CONFLICT_ANCHOR_LINE, /不要連發認錯[\s\S]*不要卑微討好/); assert.doesNotMatch(CONFLICT_ANCHOR_LINE, /講道理/);
  // 每一條都要有「禁止」，也都不是整句台詞
  for (const line of CHAT_TALK_RULES.split("\n").slice(1)) assert.match(line, /禁止/);
  assert.doesNotMatch([CHAT_TALK_RULES, ...CHAT_TURN_LINES, ...LONG_TURN_LINES].join(), /「[^「」]{16,}」/);
});

// ── 她的文風世界書 ──
const bookEntry = (content: string, over: object = {}) => ({ uid: `e${content.length}`, key: "", content, comment: "", constant: true, disable: false, use_regex: false, position: 1, insertion_order: 50, ...over });
/** 照她真的會做的：匯入檔案 → 存 → 綁給角色 → 組請求 */
async function withImported(name: string, entries: object[], over: { bookOff?: boolean; bind?: boolean } = {}) {
  const { id, sid } = newChar({ name: "阿澈" });
  const book = settings.parseWorldBookFromJson(JSON.stringify({ id: PROSE_BOOK_ID, name, entries }))!;
  assert.notEqual(book.id, PROSE_BOOK_ID, "匯入會重給 id");
  if (over.bookOff) book.enabled = false;
  settings.saveWorldBooks([book]);
  const binding = settings.loadBindingConfig();
  settings.saveBindingConfig({ ...binding, characterBindings: [{ characterId: id, defaults: { worldBookIds: over.bind === false ? [] : [book.id] }, appOverrides: {} }], globalDefaults: { ...binding.globalDefaults, worldBookIds: [] } } as never);
  const talk = ["我走過去", "他收起傘。", "我看著他"].map((content, i) => ({ id: `o${i}`, sessionId: sid, role: i % 2 ? "assistant" : "user", content, status: "sent", createdAt: new Date(Date.now() - (9 - i) * 60_000).toISOString() }));
  const messages = (await buildChatPromptMessages(chat.loadChatSessions().find(item => item.id === sid)!, talk as never, { appTags: ["chat", "offline"], noLiveLocation: true } as never)).llmMessages;
  return { messages, text: textOf(messages) };
}
const HOUSE_RULES = () => beforeReorder(houseProse("story")).split("\n").filter(line => line.startsWith("- "));

test("文風世界書用真的匯入流程認得出來：書裡一字不差的不送第二次，沒寫到的一條都不少；改號、換符號都認", async () => {
  const inBook = HOUSE_RULES().filter((_, i) => i % 2 === 0);
  for (const name of ["20-文風校正", "7. 文風校正", "【３】文風校正", "文風校正"]) {
    const { text } = await withImported(name, [bookEntry(inBook.join("\n"))]);
    for (const rule of HOUSE_RULES()) assert.equal(timesSent(text, rule), 1, `${name}：${rule.slice(0, 20)}`);
    assert.equal(times(text, "【內建文風】角色設定"), 1);
  }
  // 整份都在書裡：內建只剩開頭以外沒有的；書改得只剩一句，內建整份照送
  for (const content of ["我自己寫的文風。", "禁止"]) { const { text } = await withImported("20-文風校正", [bookEntry(content)]); for (const rule of HOUSE_RULES()) assert.equal(timesSent(text, rule), 1); }
});

test("新的文風書（22、23 或以後再改號）條目只勾線下和其他 App：真的匯入、存檔再讀，線下認得出來、各一次", async () => {
  const scenes = ["offline", "other_apps"], inBook = HOUSE_RULES().filter((_, i) => i % 2 === 0);
  for (const name of ["22-文風校正", "23-文風校正", "101-文風校正"]) {
    const { text } = await withImported(name, [bookEntry(inBook.join("\n"), { scenes })]);
    assert.deepEqual(settings.loadWorldBooks()[0].entries[0].scenes, scenes, "場合有存下來");
    for (const rule of HOUSE_RULES()) assert.equal(timesSent(text, rule), 1, `${name}：${rule.slice(0, 20)}`);
  }
});

test("文風世界書不算的情況：書停用、條目停用、沒綁這個角色、要關鍵字或抽機率、不是這個場合、別本同樣內容的書", async () => {
  const all = HOUSE_RULES().join("\n");
  const cases: [string, () => Promise<{ text: string }>, number][] = [
    ["書停用", () => withImported("20-文風校正", [bookEntry(all)], { bookOff: true }), 1], ["條目停用", () => withImported("20-文風校正", [bookEntry(all, { disable: true })]), 1], ["沒綁", () => withImported("20-文風校正", [bookEntry(all)], { bind: false }), 1],
    ["關鍵字沒觸發", () => withImported("20-文風校正", [bookEntry(all, { constant: false, key: "沒說過的詞" })]), 1], ["機率 0", () => withImported("20-文風校正", [bookEntry(all, { useProbability: true, probability: 0 })]), 1], ["只給私聊", () => withImported("20-文風校正", [bookEntry(all, { scenes: ["private"] })]), 1],
    ["別本書", () => withImported("我的文風校正筆記", [bookEntry(all)]), 2],
  ];
  for (const [name, build, count] of cases) { const { text } = await build(); for (const rule of HOUSE_RULES()) assert.equal(timesSent(text, rule), count, `${name}：${rule.slice(0, 20)}`); }
});

test("群聊線下：每位都綁了才算；只有一位綁，內建整份照送", () => {
  const all = [{ id: "x", name: "20-文風校正", entries: [bookEntry(HOUSE_RULES().join("\n"))] }], people = (books: unknown[][]) => { newChar(); return textOf(assembleGroupPromptPayload({ ...args(["group_chat", "offline"], []), groupName: "群", members: books.map((worldBooks, i) => ({ character: { id: `c${i}`, name: ["阿澈", "林澄"][i], persona: "船長" }, worldBooks })) } as never)); };
  const rule = HOUSE_RULES().find(line => line.includes("先否定再翻轉"))!;
  assert.equal(times(people([all, all]), rule), 1); assert.equal(times(people([all, []]), rule), 2, "那本書只在他那一段，另一位靠內建那份");
});

test("文風書插在最新訊息附近（深度 1、2）：順序固定，每輪那段在最後；書和它各一次", async () => {
  const near = [bookEntry("書的深度一。", { position: 4, depth: 1 }), bookEntry("書的深度二，寫長句。", { position: 4, depth: 2 })];
  const orders: number[][] = [];
  for (let round = 0; round < 2; round += 1) orders.push(await (async () => { const { messages, text } = await withImported("20-文風校正", near); const at = (mark: string) => messages.findIndex(m => String(m.content).includes(mark)); assert.equal(times(text, "書的深度一。"), 1); return ["書的深度二", "書的深度一", "我看著他", "【內建文風】", TURN_BANS_HEAD].map(at); })());
  assert.deepEqual(orders[0], [...orders[0]].sort((a, b) => a - b)); assert.ok(orders[0].every(at => at >= 0)); assert.deepEqual(orders[0], orders[1]);
  assert.match(LONG_TURN_LINES[2], /世界書明寫了不同說法或做法時，只有那一條照它們/, "兩邊寫法不同時照書");
});

test("會開口的其他地方：朋友圈（留言、路人）、小紅書、共讀、桌遊、冒險、共創討論、脆都有短的那份，一次；不寫死個性", () => {
  for (const tags of [["moments", "comment"], ["moments", "npc"], ["moments", "npc_reply"], ["xiaohongshu", "comment"], ["reading", "discuss"], ["game"], ["adventure"], ["cocreate", "discuss"]]) assert.equal(times(one(tags), SHORT_TALK_RULE), 1, tags.join("/"));
  for (const tags of [["chat", "text"], ["calendar"], ["checkphone"], ...LONG]) assert.equal(times(one(tags), SHORT_TALK_RULE), 0, tags.join("/"));
  assert.equal(readFileSync("lib/xiaohongshu-engine.ts", "utf8").split("    SHORT_TALK_RULE,").length - 1, 5);
  for (const file of ["companion-line", "float-invites", "focus", "threads-reply-engine"]) assert.match(readFileSync(`lib/${file}.ts`, "utf8"), /shortTalkAndRested\(/, file);
  for (const text of [CHAT_TALK_RULES, CHAT_TURN_LINES.join(), LONG_TURN_LINES.join(), SHORT_TALK_RULE]) assert.match(text, /照自己的設定[\s\S]*同一種口氣/);
});

test("每輪最後那段：私聊、主動、通話、線下、群聊、群聊線下、劇情都有，各一次；關掉、改過文風或綁書照樣送", async () => {
  const { id, sid } = newChar({ name: "阿澈" }), session = chat.loadChatSessions().find(item => item.id === sid)!;
  const at = (i: number) => new Date(Date.now() - (9 - i) * 60_000).toISOString();
  const talk = ["在嗎", "在", "吃了沒"].map((content, i) => ({ id: `m${i}`, sessionId: sid, role: i % 2 ? "assistant" : "user", content, status: "sent", createdAt: at(i) }));
  const priv = async (options: object) => (await buildChatPromptMessages(session, talk as never, { noLiveLocation: true, ...options } as never)).llmMessages;
  const last = (messages: ReadonlyArray<{ content: unknown }>, lines: readonly string[]) => { assert.equal(times(textOf(messages), lines.join("\n")), 1); return textOf(messages).length - textOf(messages).indexOf(lines[2]); };
  for (const [name, options] of [["私聊", { appTags: ["chat", "text"] }], ["追發", { appTags: ["chat", "text", "followup"], followUpCount: 1 }], ["通話", { appTags: ["chat", "voice"] }]] as const) assert.ok(last(await priv(options), name === "通話" ? PRIVATE_CALL_LINES : PRIVATE_TURN_LINES) < 2200, name);
  const gid = chat.createGroupSession("港口群", [id]).id, group = chat.loadChatSessions().find(item => item.id === gid)!;
  const real = globalThis.fetch; let sent: { content: unknown }[] = [];
  globalThis.fetch = (async (url: string, init: { body: string }) => { if (!sent.length) sent = JSON.parse(init.body).messages; return real(url, init as never); }) as never;
  const catching = async (go: () => Promise<unknown>) => { sent = []; setModel(() => "[阿澈]: 好"); await go().catch(() => undefined); return sent; };
  const inGroup = talk.map(m => ({ ...m, sessionId: gid })) as never;
  const rows = talk.map(m => ({ id: m.id, sessionId: "st", role: m.role, rawContent: m.content, createdAt: m.createdAt })) as never;
  const appSettings = chat.loadChatAppSettings();
  try {
    for (const spectator of [false, true]) for (const kind of ["text", "voice"]) assert.ok(last(await catching(() => generateGroupRawCompletion({ ...group, isSpectator: spectator }, inGroup, { appTags: ["group_chat", kind] } as never)), kind === "voice" ? GROUP_CALL_LINES : spectator ? GROUP_TURN_LINES : GROUP_TURN_LINES.map(line => line.replace("禁止每輪都報在忙或要走、忙起來", "禁止忙起來"))) < 2300, `群聊${kind}`);
    for (const change of [() => {}, () => chat.saveChatAppSettings({ ...appSettings, houseProse: false } as never), () => { chat.saveChatAppSettings(appSettings); saveProse("common", ""); saveProse("fiction", "我自己的"); }]) {
      change();
      // 內建文風照出廠送時，跟它重複的合成一條放在最後那段（slim-offline-story.test.ts 逐句對）
      const long = (messages: ReadonlyArray<{ content: unknown }>) => { const text = textOf(messages); return text.includes(TURN_BANS_HEAD) ? text.length - text.indexOf(TURN_BANS_HEAD) < 3100 : last(messages, LONG_TURN_LINES) < 1200; };
      assert.ok(long(await priv({ appTags: ["chat", "offline"] })), "線下");
      assert.ok(long(await catching(() => generateGroupOfflineChatCompletion(group, inGroup))), "群聊線下");
      assert.ok(long((await previewStoryPromptPayload(id, rows)).messages), "劇情");
    }
  } finally { globalThis.fetch = real; chat.saveChatAppSettings(appSettings); saveProse("common", null); saveProse("fiction", null); }
});

test("長文：每個毛病自己一條，綁了文風世界書補得到；日記、信、專訪不送當面對話那兩條；夢境不送「外面的事進來」", () => {
  const rules = [banned("先否定再翻轉的句子"), banned("拿倒是、反倒、偏偏、居然硬做轉折"), banned("用現成的身體反應起筆"), "好不好、行不行收尾", "禁止套霸總、高冷、深情的通用樣板", "同一層意思換句話講好幾遍", "或顯得複雜，替角色添加"];
  for (const tags of LONG) for (const books of [[], BOOK]) {
    const text = one(tags, books), alone = /diary|interview/.test(tags[0]), where = `${tags.join("/")} ${books.length}`;
    for (const rule of rules) assert.equal(times(text, rule), 1, `${where} ${rule}`);
    for (const rule of [/對白(?:禁止)?像說明書/, "逼人承認"]) assert.equal(times(text, rule), alone ? 0 : 1, `${where} ${rule}`);
    assert.equal(times(text, "發生過的事禁止當成沒發生"), tags[0] === "cocreate" ? 0 : 1, where);
  }
  for (const books of [[], BOOK]) { assert.match(houseProse("story", books), /原地打轉時[^\n]*禁止固定隔幾輪來一次/); assert.doesNotMatch(houseProse("dream", books), /原地打轉時/); assert.doesNotMatch(houseProse("first", books), /逼人承認/); }
  assert.equal(times(one(["chat", "offline"]), "輕輕、微微、故意"), 1, "收進內建文風後，線下格式那條不再重複");
});

test("按過「加進去」的、存著出廠小說筆法的：送出時換成現在的，認得出也拿得掉；自己改過的不動", () => {
  for (const id of ["chat_offline_format", "group_chat_offline_format"] as const) {
    const now = bridge.offlineOptinBlock(id), old = now.replace(bridge.OFFLINE_NOVEL_RULES[0], bridge.PREVIOUS_OFFLINE_NOVEL_RULE).replace(bridge.GROUP_OFFLINE_NOVEL_RULE, bridge.PREVIOUS_GROUP_OFFLINE_NOVEL_RULE);
    const mine = `<${id}>\n我自己的格式\n${old}\n</${id}>`, adapt = (text: string) => id === "chat_offline_format" ? bridge.adaptOfflineFormatRules(id, text) : bridge.adaptGroupOfflineFormatRules(id, text);
    assert.notEqual(old, now); assert.match(adapt(mine), /我自己的格式[\s\S]*禁止一步一步交代/); assert.doesNotMatch(adapt(mine), /先寫清楚/);
    assert.equal(bridge.findOfflineOptin(id, mine), old); assert.equal(bridge.removeOfflineOptin(id, mine), `<${id}>\n我自己的格式\n</${id}>`);
    assert.match(adapt(mine.replace("先寫清楚", "我要先寫清楚")), /我要先寫清楚/);
  }
  const [inner] = STORY_NOVEL_PROSE_STYLE_SCHEMES, tail = "側重內心：貼近角色寫，寫他心裡真的冒出來的念頭（可以用 *心聲*），用他自己的想法和口氣，禁止旁白替他解釋是什麼情緒；跟動作、場景交錯，不要整段停在獨白裡；動作和神情照常寫，只是比重少一些。";
  const old = `細膩優美、像小說：光影、聲音、溫度、場景裡的物件和角色的動作、神情、對白交織著寫；先寫清楚誰做了什麼、現場因此有什麼改變，再挑一兩個最打動人的瞬間放慢，給光線、力道、溫度或聲音一個特寫。${tail}`;
  assert.equal(upgradeStoryProsePrompt(old), inner.prompt); assert.equal(upgradeStoryProsePrompt(inner.prompt), inner.prompt);
  assert.equal(upgradeStoryProsePrompt(`${old}多寫雨。`), `${old}多寫雨。`);
});

test("補進來的禁止：長文每種 App 各一次；線上只有「我在」、要命；每輪那段沒變長；舊出廠原文換新，改過的不動", () => {
  const words = ["囚籠、牢籠", "拆吃入腹", "拿「女人」代稱使用者", "單獨一句「我在」", "無時無刻不在提醒他", "他不知道的是", "拿網、火焰、潮水、電流當通用比喻", "連續三段寫同一種東西", "交代力道和分寸", "倍兒"], fiction = ["禁止接著反省或講道理"];
  for (const tags of LONG) { const text = one(tags), story = !/diary|interview|cocreate/.test(tags[0]); for (const word of words) assert.equal(times(text, word), 1, `${tags.join("/")} ${word}`); for (const word of fiction) assert.equal(times(text, word), story ? 1 : 0, `${tags.join("/")} ${word}`); }
  for (const word of ["單獨一句「我在」", "要命"]) assert.equal(times(CHAT_TALK_RULES, word), 1, word);
  assert.doesNotMatch(CHAT_TALK_RULES, /囚籠|女人|五感/); assert.match(SHORT_TALK_RULE, /霸總套話/); assert.doesNotMatch([...CHAT_TURN_LINES, ...LONG_TURN_LINES].join(), /囚籠|實詞|乖乖/);
  const now = "- 同一個比喻、意象、句型，同一篇和前幾輪只用一次。", old = `${now}同一個實詞在一段回覆裡禁止重複用，也禁止沿用前幾輪的；名字、代稱、虛詞、劇情一直在用的東西不算，禁止為了避開就硬換詞。`;
  try {
    saveProse("common", `【比喻與重複】\n${old}\n- 我自己的一條。`); let sent = houseProse("base"); assert.equal(times(sent, "同一個實詞"), 0); assert.equal(times(sent, now), 1); assert.match(sent, /我自己的一條/);
    saveProse("common", `【比喻與重複】\n${old}我加的。`); sent = houseProse("base"); assert.ok(sent.includes(`${old}我加的。`));
    const wasPose = "- 同一個動作可以延續好幾段，朝向、姿勢、手上拿的東西接著上一刻。", pose = PROSE_DEFAULTS.fiction.split("\n").find(line => /同一個動作可以延續[^\n]*朝向、姿勢、手上拿的東西接著上一刻。/.test(line))!, knows = "- 只寫他此刻看得到、聽得到、碰得到、想得到的。禁止寫他不可能知道的事，也禁止用剛好路過、剛好聽見這類巧合讓他知道。";
    saveProse("fiction", `${wasPose}禁止每一段都換新動作；要換，得是他想換，也要寫出怎麼換過去。\n${knows}直接寫那樣東西，禁止標「他感覺到」「她聽見」，少用「他看見」開頭。\n- 我自己的一條。`);
    sent = houseProse("story"); assert.doesNotMatch(sent, /換新動作|他感覺到/); assert.ok(sent.includes(pose) && sent.includes(knows) && sent.includes("- 我自己的一條。"));
  } finally { saveProse("common", null); saveProse("fiction", null); }
});
