// 長文文筆規則整理：原本每一條的關鍵意思都還在；出廠過的每一版存檔都就地換新，她改過、刪掉、清空的不碰
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as bridge from "../../lib/chat-offline-bridge";
import * as chat from "../../lib/chat-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { withBodyNumbers } from "../../lib/plain-talk";
import { houseProse, PROSE_DEFAULTS, saveProse } from "../../lib/house-prose";
import { previewStoryPromptPayload } from "../../lib/story-engine";
import { STORY_NOVEL_PROSE_STYLE_SCHEMES, upgradeStoryProsePrompt } from "../../lib/story-storage";
import { TURN_BANS_HEAD } from "../../lib/prompt-fold";
import { LONG_TURN_LINES } from "../../lib/writing-habits";
import { buildDreamStoryMessages, newDreamStory } from "../../lib/dream-story";
import { proseParts } from "./helpers/prose-parts";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const times = (text: string, part: string) => text.split(part).length - 1;
const textOf = (messages: ReadonlyArray<{ content: unknown }>) => messages.map(m => String(m.content)).join("\n");
const reset = () => { const { houseProse: _off, houseProseText: _text, ...rest } = chat.loadChatAppSettings(); chat.saveChatAppSettings(rest); };

test("原本每一條都有去處：對照表寫的關鍵字真的在新文裡", () => {
  const rows = fixture("prose-tidy-map.json") as Array<{ from: string; old: string; to: string; keys: string[] }>, parts = proseParts();
  assert.ok(rows.length > 150);
  for (const { from, old, to, keys } of rows) {
    assert.ok(keys.length > 0 && keys.every(key => key.length > 1), `${from}：${old.slice(0, 20)} 沒有關鍵字`);
    for (const key of keys) assert.ok(parts[to].includes(key), `${from}：${old.slice(0, 20)} → ${to} 少了「${key}」`);
  }
});

type History = { lines: string[]; versions: Array<{ commit: string; common: number[]; fiction: number[] }> };
const history = fixture("house-prose-history.json") as History;
const textAt = (version: History["versions"][number], section: "common" | "fiction") => version[section].map(i => history.lines[i]).join("\n");
/** 這次動到的每一條 */
const CHANGED = ["- 用這一刻才有的細節", "- 內容要往下走", "- 別人的心情只能從", "- 佔有、霸總：", "- 身體反應：", "- 眼神、聲音、外貌：", "- 氣氛、感嘆：", "- 禁止習慣性用表態", "- 禁止用破折號", "- 禁止對仗宣言", "- 禁止沉默蔓延", "- 同一個動作可以延續", "- 一句話單獨成段", "- 油膩樣板", "- 極端的深情話", "- 「不A不B」", "- 塑料詞", "- 貼標籤", "- 旁白和對白都禁止一直強調", "- 解剖詞", "- 禁止連著否定", "- 禁止翻譯腔", "- 禁止寫他沒有做什麼", "- 燒水", "- 禁止搬出角色", "- 情緒濃的時候", "- 禁止沒道理的擺拍", "- 禁止連續堆", "- 換段看時機", "- 禁止寫成碎行"].map(head => `${PROSE_DEFAULTS.common}\n${PROSE_DEFAULTS.fiction}`.split("\n").find(line => line.startsWith(head))!);

test("出廠過的每一版（最早到上一版）存著、又加了自己一句的：這次動到的都換新、各一次，自己那句還在", () => {
  newChar();
  try {
    assert.equal(history.versions.length, 16);
    for (const version of history.versions) {
      saveProse("common", `${textAt(version, "common")}\n- 我自己加的共用。`); saveProse("fiction", `${textAt(version, "fiction")}\n- 我自己加的線下。`);
      const sent = houseProse("story"), where = version.commit;
      for (const line of CHANGED) assert.equal(times(sent, line), 1, `${where} ${line.slice(0, 12)}`);
      assert.doesNotMatch(sent, /沒有新東西就往下寫|一場最多一次|場景需要換到別人的視角時/, where);
      assert.match(sent, /我自己加的共用/); assert.match(sent, /我自己加的線下/);
    }
    // 上一版整份：換完就跟現在的一樣，一條不多一條不少
    const last = history.versions.at(-1)!;
    saveProse("common", `${textAt(last, "common")}\n`); saveProse("fiction", `${textAt(last, "fiction")}\n`);
    // 身高體重那條是後來加的：存舊版的由送出前那一步補（tests/memory/no-deal-talk.test.ts）
    const saved = withBodyNumbers(houseProse("story")); reset();
    // 她存的順序照舊，沒有【敘事與收尾】那個小標；其他一樣
    const sorted = (text: string) => text.split("\n").filter(line => line && !line.startsWith("【敘事與收尾】")).sort();
    assert.deepEqual(sorted(saved), sorted(houseProse("story")));
  } finally { reset(); }
});

test("禁用詞拆小組：逐詞比對，一個都沒少、沒重複；多的只有負責人要加的那幾個", () => {
  // 只看清單那幾行：套話、不容、副詞、身體反應、網文腔、大陸用語；組名和「改寫……」那半句不算詞
  const wordsOf = (text: string) => { const lines = text.split("\n"), from = lines.findIndex(line => line.startsWith("【禁用套話】")), listed = lines.filter((line, i) => i > from && /^- (?:嘴角勾起|佔有、霸總：|身體反應：|眼神、聲音、外貌：|氣氛、感嘆：|油膩樣板：|極端的深情話：|塑料詞：|貼標籤：|解剖詞：|「不容拒絕」|猛地|禁止用現成的身體反應|禁止網文腔|禁止大陸用語)/.test(line));
    return listed.flatMap(line => line.slice(2).replace(/^(?:佔有、霸總|身體反應|眼神、聲音、外貌|氣氛、感嘆|油膩樣板|極端的深情話|塑料詞|貼標籤|解剖詞)：/, "").replace(/。(?:改寫|要表現|要親近|情緒再重|寫看得到|寫這個人|寫外表)[^。]*。$/, "").replace(/。$/, "").split(/[、；：]/)).map(word => word.trim()).sort(); };
  const before = wordsOf(textAt(history.versions.at(-1)!, "common").replace("吞拆入腹", "拆吃入腹")), now = wordsOf(PROSE_DEFAULTS.common);
  assert.ok(before.length > 90, String(before.length)); 
  const left = [...now]; for (const word of before.filter(word => !["不輕不重", "不偏不倚"].includes(word))) { const at = left.indexOf(word); assert.ok(at >= 0, word); left.splice(at, 1); }
  const triple = PROSE_DEFAULTS.common.split("\n").find(line => line.startsWith("- 「不A不B」"))!; assert.match(triple, /不輕不重、不偏不倚、不急不慢、不慌不忙都算/);
  assert.deepEqual(left, ["壁咚", "捏下巴", "湊在耳邊低語（貼著耳朵說", "氣息拂過耳邊都算）", "邪魅一笑", "禁慾系美感", "霸道氣場", "把命都給他", "把命都給你", "怎麼這麼招人，敘述和對白都算", "古井無波", "深不見底", "幾不可聞", "毫不拖泥帶水", "「無奈」禁止當套話用", "敘述禁止用初戀臉，或地域", "群體的標籤代替描寫，角色自己說的話不算", "前臂肌腱", "咬肌", "骨骼橫截面", "神經纖維", "「神經」禁止當套話用，角色設定有寫的照寫"].sort());
});

test("改過其中幾行的：改過的留她的，沒改的換新；併成一條的兩行只剩一行或改過一行，兩行都照她的", () => {
  newChar();
  const last = history.versions.at(-1)!, common = textAt(last, "common"), fiction = textAt(last, "fiction");
  const mood = "- 別人的心情只能從說的話、表情、動作看出來。他可以猜，也可以猜錯，禁止旁白替他確認答案。", view = fiction.split("\n").find(line => line.startsWith("- 場景需要換到別人"))!;
  try {
    saveProse("common", common.replace("沒有新東西就往下寫。", "沒有新東西就停。")); let sent = houseProse("story");
    assert.match(sent, /沒有新東西就停。/); assert.ok(!sent.includes(CHANGED[1])); assert.ok(sent.includes(CHANGED[0]));
    saveProse("fiction", fiction.replace(`${mood}\n`, "")); sent = houseProse("story");
    assert.ok(sent.includes(view) && !sent.includes(mood) && !sent.includes(CHANGED[2]), "刪掉的不補回");
    saveProse("fiction", fiction.replace(mood, `${mood}我加的。`)); sent = houseProse("story");
    assert.ok(sent.includes(`${mood}我加的。`) && sent.includes(view) && !sent.includes(CHANGED[2]));
    saveProse("common", ""); saveProse("fiction", ""); assert.equal(houseProse("story"), "", "清空的照樣不送");
    // 上一版把後來加的幾行全刪掉的，拆小組之後也不會塞回去
    const added = PROSE_DEFAULTS.common.split("\n").filter(line => /^- (?:段落長短要有變化|禁止給角色加設定沒有|禁止把平常的相處|普通的回答可以普通|禁止先否定再翻轉|禁止拿倒是)/.test(line)); assert.equal(added.length, 6);
    reset(); saveProse("common", common.split("\n").filter(line => !added.includes(line)).join("\n")); sent = houseProse("story");
    for (const line of added) assert.ok(!sent.includes(line)); assert.match(sent, /- 佔有、霸總：/);
  } finally { reset(); }
});

test("每輪那段：內建文風有寫的不送第二次；關掉、清空或改過共用段，線下和劇情都照樣收得到", async () => {
  const { id, sid } = newChar({ name: "周遠" }), session = chat.loadChatSessions().find(item => item.id === sid)!;
  const talk = ["我走過去", "他收起傘。", "我看著他"].map((content, i) => ({ id: `t${i}`, sessionId: sid, role: i % 2 ? "assistant" : "user", content, status: "sent", createdAt: new Date(Date.now() - (9 - i) * 60_000).toISOString() }));
  const offline = async () => textOf((await buildChatPromptMessages(session, talk as never, { appTags: ["chat", "offline"], noLiveLocation: true } as never)).llmMessages);
  const story = async () => textOf((await previewStoryPromptPayload(id, talk.map(m => ({ id: m.id, sessionId: "st", role: m.role, rawContent: m.content, createdAt: m.createdAt })) as never)).messages);
  const see = "看得出是誰的感受";
  try {
    for (const build of [offline, story]) {
      reset(); let text = await build();
      assert.equal(times(text, "輕輕、微微、故意"), 1); assert.equal(times(text, see), 1); assert.equal(times(text, "禁止知道別人沒說出口的心思"), 1);
      assert.equal(times(text, TURN_BANS_HEAD), 1);
      for (const change of [() => { reset(); chat.saveChatAppSettings({ ...chat.loadChatAppSettings(), houseProse: false }); }, () => { reset(); saveProse("common", ""); saveProse("fiction", ""); }, () => { reset(); saveProse("common", "【文風】我自己的。"); saveProse("fiction", "我自己的。"); }]) {
        change(); text = await build();
        assert.match(text, /輕輕、微微、故意這類詞一輪最多一次，句型和前幾輪錯開/); assert.match(text, /看得出是誰的感受；[^）]*禁止知道別人沒說出口的心思/); assert.ok(text.includes(LONG_TURN_LINES.join("\n")));
      }
    }
  } finally { reset(); }
});

test("不代寫和只寫發生過的併成一條；她改過不代寫那行就兩條照舊；本體照原本", () => {
  const old = bridge.OFFLINE_WRITING_RULES[1], format = `<chat_offline_format>\n${[bridge.OFFLINE_CONTENT_RULE, ...bridge.OFFLINE_WRITING_RULES].join("\n")}\n</chat_offline_format>`;
  const adapt = (text: string, self = false) => bridge.adaptOfflineFormatRules("chat_offline_format", text, undefined, self);
  assert.equal(times(adapt(format), bridge.NOT_FOR_USER_RULE), 1); assert.doesNotMatch(adapt(format), /\*\*只寫發生過的\*\*/);
  assert.equal(adapt(adapt(format)), adapt(format), "再套一次不變");
  const mine = adapt(format.replace(old, `${old}我加的。`));
  assert.ok(mine.includes(`${old}我加的。`)); assert.match(mine, /\*\*只寫發生過的\*\*/); assert.ok(!mine.includes(bridge.NOT_FOR_USER_RULE));
  assert.ok(adapt(format, true).includes(old));
  assert.match(bridge.adaptGroupOfflineFormatRules("group_chat_offline_format", bridge.LEGACY_GROUP_OFFLINE_CONTENT_RULE), /\*\*只寫發生過的\*\*/, "群聊沒有不代寫那行，照舊");
});

test("自己改過內建文風的，照她的、不蓋掉：16 版舊存檔裡每一條會換新的行，逐行各改一次、刪一次；整段重寫；清空", () => {
  newChar();
  try {
    // 會換新的行才有可能把她的蓋掉，所以只逐行試這些
    const swapped = (line: string) => !`${PROSE_DEFAULTS.common}\n${PROSE_DEFAULTS.fiction}`.split("\n").includes(line) && line.startsWith("- ");
    let edited = 0;
    for (const version of history.versions) for (const section of ["common", "fiction"] as const) {
      const text = textAt(version, section), lines = text.split("\n");
      for (const line of lines.filter(swapped)) {
        const mine = `${line}這句是我改的。`; saveProse(section, lines.map(item => item === line ? mine : item).join("\n"));
        assert.equal(houseProse("story").split("\n").filter(item => item === mine).length, 1, `${version.commit} ${mine.slice(0, 20)}`);
        assert.equal(chat.loadChatAppSettings().houseProseText?.[section]?.includes(mine), true, "存檔不改寫"); edited += 1;
        saveProse(section, lines.filter(item => item !== line).join("\n")); assert.ok(!houseProse("story").split("\n").includes(line), `${version.commit} 刪掉的又出現`);
      }
      reset();
    }
    assert.ok(edited > 60, String(edited));
    // 整段重寫：一個字都不多
    saveProse("common", "【文風】短句。\n- 只有我寫的共用。"); saveProse("fiction", "【貼著人寫】只有我寫的。\n- 只有我寫的線下。");
    assert.deepEqual(houseProse("story").split("\n").slice(1), ["【文風】短句。", "- 只有我寫的共用。", "【貼著人寫】只有我寫的。", "- 只有我寫的線下。"]);
    saveProse("common", ""); saveProse("fiction", ""); assert.equal(houseProse("story"), "");
  } finally { reset(); }
});

test("這一版存著、自己刪掉幾條新加的：不補回；換段那幾條日記、信、專訪、共創不送", () => {
  newChar();
  try {
    const drop = (text: string, head: string) => text.split("\n").filter(line => !line.startsWith(head)).join("\n");
    saveProse("common", drop(PROSE_DEFAULTS.common, "- 禁止連著否定")); saveProse("fiction", drop(PROSE_DEFAULTS.fiction, "- 換段看時機"));
    const sent = houseProse("story"); assert.doesNotMatch(sent, /禁止連著否定|換段看時機/); assert.match(sent, /禁止翻譯腔/); assert.match(sent, /禁止寫成碎行現代詩/);
    reset(); for (const kind of ["first", "diary", "interview", "cocreate", "base"] as const) { assert.doesNotMatch(houseProse(kind), /換段看時機/); assert.match(houseProse(kind), /禁止連著否定/); }
    assert.match(houseProse("dream"), /換段看時機/);
    assert.match(LONG_TURN_LINES.join("\n"), /「沒有……也沒有……」這類連著否定（「不A不B」套話也算）、寫他沒有做什麼/);
    assert.doesNotMatch(bridge.OFFLINE_EXAMPLE_CONTENT_NOVEL, /沒急著/, "示例自己也不寫他沒有做什麼");
  } finally { reset(); }
});

test("身體反應：不限次數，禁止的是同一種換說法一直寫", () => {
  const text = LONG_TURN_LINES.join("\n");
  assert.match(text, /同一種身體反應換說法一直寫（真的有變化才再寫；不同的反應、情緒一路加重都可以）/); assert.doesNotMatch(text, /一段寫超過一次/);
});

test("內心：劇情、寫一場夢、偷看一場夢都叫他寫自己的念頭、禁止旁白解釋情緒；劇情每一種舊出廠都換新，改過的不動", () => {
  const [inner, action] = STORY_NOVEL_PROSE_STYLE_SCHEMES.map(item => item.prompt), base = inner.slice(0, inner.indexOf("緊貼他的腦子"));
  const oldBase = base.replace("挑一兩個", "先寫清楚誰做了什麼、現場因此有什麼改變，再挑一兩個").replace("一個特寫；其他動作讓人看得懂就好，禁止一步一步交代。", "一個特寫。");
  const last = "側重內心：貼近角色寫，把他當下的念頭、感受和心裡的拉扯寫出來（可以用 *心聲*），跟動作、場景交錯，不要整段停在獨白裡；動作和神情照常寫，只是比重少一些。", first = "貼近角色寫，把他當下的念頭、感受和心裡的拉扯寫出來（可以用 *心聲*），跟動作、場景交錯，不要整段停在獨白裡。";
  for (const old of [base + last, oldBase + last, base + first, oldBase + first, inner]) assert.equal(upgradeStoryProsePrompt(old), inner);
  assert.equal(upgradeStoryProsePrompt(action), action);
  for (const mine of [`${base}${last}多寫雨。`, `${base}${last.replace("比重少一些", "少很多")}`, `不要寫成「${last}」這樣。`]) assert.equal(upgradeStoryProsePrompt(mine), mine);
  const parts = proseParts();
  for (const part of ["劇情文風", "夢境側重"]) { assert.doesNotMatch(parts[part], /情緒(?:的|怎麼互相)?拉扯|心裡的拉扯/); assert.match(parts[part], /當下冒出來的念頭[\s\S]*禁止旁白替他解釋是什麼情緒/); }
  const dream = textOf(buildDreamStoryMessages({ name: "周遠", userName: "小滿", realWorld: "" }, { ...newDreamStory("nobody", ""), style: "inner", turns: [{ role: "char", text: "他推開門。", at: 1 }] }, { kind: "continue" }));
  for (const once of ["輕輕、微微、故意", "看得出是誰的感受", "**不代寫小滿**"]) assert.equal(times(dream, once), 1, once);
});
