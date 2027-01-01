// 線上打字私聊的說話規則：同一條禁止只講一次、一條都沒少、群聊和通話用的那份沒動、有犯才提醒且最多三條、認真的話只多一句。
// 對照表 fixtures/slim-talk-map.json 跟 docs/slim-talk/map.md 是同一份。真的組出整包來看，不打真的 API。
import { newChar } from "./helpers/memory-kit";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as chat from "../../lib/chat-storage";
import * as settings from "../../lib/settings-storage";
import * as alive from "../../lib/chat-alive";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { currentPresetText } from "../../lib/preset-current";
import { needsAnswer } from "../../lib/chat-rhythm";
import { HINTS_MAX, isSerious, pickHints, SERIOUS_LINE, type HintKind } from "../../lib/private-hints";
import { PRIVATE_CALL_LINES, PRIVATE_LENGTH_LINE, PRIVATE_TURN_LINES, PRIVATE_TURN_LINES_AI_SELF } from "../../lib/private-talk";
import { reword } from "../../lib/prompt-wording";
import { CHAT_TALK_RULES, CHAT_TURN_LINES } from "../../lib/writing-habits";

type Any = any;
const times = (text: string, part: string) => text.split(part).length - 1;
const factory = createBuiltinPreset().prompts.find(item => item.identifier === "chat_output_format")!.content;
let id = "", sid = "";
before(() => {
  ({ id, sid } = newChar({ name: "周遠", persona: "修船的人。話少。", personality: "嘴硬心軟。" }));
  settings.saveUserIdentities([{ id: "me", name: "小滿", gender: "女", bio: "外婆前年過世。養過一隻狗叫阿福，去年走了，已經不在了。" } as Any]);
  settings.saveBindingConfig({ ...settings.loadBindingConfig(), globalDefaults: { apiConfigId: "api1", userIdentityId: "me" } });
});
/** 一輪一輪：[她說的, 他回的幾則]，最後一輪她說完還沒回 */
type Turn = [string, ...string[]];
const history = (...turns: Turn[]) => turns.flatMap(([hers, ...his], i) => {
  const at = (n: number) => new Date(Date.now() - (turns.length - i) * 5 * 60_000 + n * 1000).toISOString();
  return [{ id: `u${i}`, sessionId: sid, role: "user", content: hers, status: "sent", createdAt: at(0) },
    ...his.map((content, n) => ({ id: `a${i}${n}`, sessionId: sid, role: "assistant", content, responseBatchId: `b${i}`, status: "sent", createdAt: at(n + 1) }))];
}) as Any[];
async function sent(lines: Any[], tags = ["chat", "text"]): Promise<string> {
  return (await buildChatPromptMessages(chat.loadChatSessions().find(item => item.id === sid) as Any, lines, { appTags: tags, paceMarks: true, noLiveLocation: true } as Any)).llmMessages.filter(m => m.role === "system").map(m => String(m.content)).join("\n\n");
}

type Row = { rule: string; was: string[]; now: string; keys: string[] };
const rows = JSON.parse(readFileSync(new URL("./fixtures/slim-talk-map.json", import.meta.url), "utf8")) as Row[];
test("原本每一條禁止都還在：對照表的關鍵字真的在送出去的整包裡，寫在說好的那一處", async () => {
  const text = await sent(history(["在幹嘛"])), turn = PRIVATE_TURN_LINES.join("\n");
  assert.ok(rows.length >= 45);
  for (const { rule, now, keys } of rows) for (const key of keys) {
    assert.ok(text.includes(key.replaceAll("{{char}}", "周遠").replaceAll("{{user}}", "小滿")), `${rule} 少了「${key}」`);
    assert.ok((now.startsWith("每輪") ? turn : reword(factory)).includes(key), `${rule}：「${key}」不在${now}`);
  }
});

test("舊的兩份裡「：」後面列的每個例子，新的一個都沒少", () => {
  const now = PRIVATE_TURN_LINES.join("\n");
  const DROPPED = new Set(["不是……而是……。直接說是什麼"]);
  for (const line of CHAT_TALK_RULES.split("\n").slice(1).filter(item => /^- (?:也)?禁止[^，。]*：/.test(item))) {
    const list = line.slice(line.indexOf("：") + 1).split("。")[0].split(/[、，]/).map(item => item.replace(/（.*/, "").trim()).filter(item => item && !DROPPED.has(item));
    for (const word of list) {
      const core = word.replace(/^單獨一句|^拿|硬拗$|這類.*$|都算$|^放到|都成立的/g, "").trim();
      if (core.length > 1) assert.ok(now.includes(core.replace(/^也禁止/, "")) || /直接|平常|照個性|講給|第一句/.test(core), `少了「${core}」（${line.slice(0, 20)}）`);
    }
  }
});

test("同一條只講一次；私聊、通話都不再送【聊天怎麼說話】和群聊那份", async () => {
  const text = await sent(history(["在幹嘛"]));
  assert.equal(times(text, "【聊天怎麼說話】"), 0);
  for (const line of CHAT_TURN_LINES) assert.equal(times(text, line), 0);
  for (const line of PRIVATE_TURN_LINES) assert.equal(times(text, line), 1);
  for (const part of ["我一直都在", "客服口吻", "收下了", "加個問號", "算你贏", "原地超度", "大當家", "大工程師", "救贖", "小爺", "第幾次", "佔上風", "與其說", "到底是誰", "講道理", "說明書", "高冷", "好不好、行不行", "一律說成昨天", "剛好看到", "每次長篇", "15 個字", "接龍"]) assert.equal(times(text, part), 1, part);
  const call = await sent(history(["喂"]), ["chat", "voice"]);
  assert.doesNotMatch(call, /【聊天怎麼說話】/);
  for (const line of PRIVATE_CALL_LINES) assert.equal(times(call, line), 1);
  for (const line of PRIVATE_TURN_LINES.slice(0, -2)) assert.ok(PRIVATE_CALL_LINES.includes(line), "禁止跟打字那份一條不少");
});

test("三份合計比原本短、禁止類變少；長短只有一句", () => {
  const all = `${factory}${PRIVATE_TURN_LINES.join("\n")}`;
  assert.ok(all.length < 4360, String(all.length)); assert.ok((all.match(/禁止|不要/g) ?? []).length <= 63, String(all.match(/禁止|不要/g)?.length));
  assert.match(PRIVATE_LENGTH_LINE, /平常一則一句，大約 15 個字，太長就拆成幾則/); assert.match(PRIVATE_LENGTH_LINE, /真的有話想說時偶爾可以長/); assert.match(PRIVATE_LENGTH_LINE, /角色卡、世界書/);
  assert.match(PRIVATE_LENGTH_LINE, /字數只管打字，語音條照它自己那段的講法/);
  assert.doesNotMatch(factory, /\*\*Style\*\*|硬拆|Message Splitting/);
  assert.doesNotMatch(PRIVATE_TURN_LINES_AI_SELF.join("\n"), /忙/);
});

test("存著上一版出廠的換成新的；她改過的那行一個字不動；自訂 App 借用聊天格式時照舊送完整的", () => {
  const before = alive.adaptChatOutputRules("chat_output_format", factory, false, true);
  for (const rule of [alive.CHAT_SPLIT_RULE, alive.CHAT_STYLE_RULE, alive.CHAT_HUMAN_FEEL_RULE, alive.CHAT_NICKNAME_RULE, alive.CHAT_RESPOND_RULE, alive.CHAT_NO_REPEAT_RULE, alive.CHAT_NO_STAMP_RULE]) assert.equal(times(before, rule), 1);
  assert.equal(currentPresetText("chat_output_format", before), factory);
  const mine = `${alive.CHAT_STYLE_RULE}我喜歡長的`, hers = currentPresetText("chat_output_format", before.replace(alive.CHAT_STYLE_RULE, mine));
  assert.equal(times(hers, mine), 1); assert.equal(hers.replace(`${mine}\n`, ""), factory);
});

const STUCK = "先把外套掛起來";
test("有犯才提醒：上一輪沒再講就不送，還在講才送", async () => {
  const again = history(["我回來了", `嗯，${STUCK}`], ["買了豆漿", `豆漿放桌上，${STUCK}`], ["今天好多事", `${STUCK}再說`], ["那你呢", `在修船，${STUCK}`], ["嗯嗯"]);
  assert.match(await sent(again), /外套/);
  const stopped = history(["我回來了", `嗯，${STUCK}`], ["買了豆漿", `豆漿放桌上，${STUCK}`], ["今天好多事", `${STUCK}再說`], ["那你呢", "在修船。"], ["嗯嗯"]);
  assert.doesNotMatch((await sent(stopped)), /外套/);
});

test("他連四輪說同一句，對方說想念外婆：認真那一句和「別再說」都送", async () => {
  const text = await sent(history(["我回來了", `嗯，${STUCK}`], ["買了豆漿", `豆漿放桌上，${STUCK}`], ["今天好多事", `${STUCK}再說`], ["那你呢", `在修船，${STUCK}`], ["突然好想念外婆"]));
  assert.equal(times(text, SERIOUS_LINE), 1); assert.match(text, /你最近幾輪一直說到「[^」]*外套[^」]*」/);
});

test("一次最多三條、重要的先；她說過不要提的和更正不佔、一定送", async () => {
  const kinds: HintKind[] = ["others", "pace", "inner", "tired", "rhythm", "saying", "cooling", "states", "overused", "sharp", "stale", "callEnd"];
  assert.equal(HINTS_MAX, 3);
  assert.deepEqual(pickHints(kinds.map(kind => ({ kind, text: kind }))).map(item => item.kind), ["callEnd", "stale", "sharp"]);
  assert.deepEqual(pickHints(kinds.map(kind => ({ kind, text: kind })), true).map(item => item.kind), ["callEnd", "stale"]);
  assert.deepEqual(pickHints([{ kind: "others", text: "a" }, { kind: "pace", text: "b" }], true), []);
  assert.deepEqual(pickHints([{ kind: "saying", text: "a" }, { kind: "tired", text: "b" }, { kind: "rhythm", text: "c" }], true).map(item => item.kind), ["saying"], "認真的那一輪，一直說同一句照樣提醒");
  const long = "先把外套掛起來，外面風大，晚餐要吃什麼我都可以，你倒是敢不敢試試看";
  const busy = history(["不要再提圍巾了", "好，不提。"], ["嗯", long, long], ["喔", long, long], ["好", long, long], ["是喔", long, long], ["嗯嗯"]);
  const text = await sent(busy), block = text.slice(text.indexOf("### 先不要提的事"));
  assert.match(block, /說過不想再聽到「圍巾」/); assert.match(block, /禁止提到小滿叫你不要提/);
  const count = [/最近已經講過好幾次了/, /最近幾輪一直講到/, /最近幾輪一直說到/, /最近用過好幾次/, /輪都是 \d 則/, /每一則都(?:偏長|差不多長)/, /輪的第一句都用/, /前兩輪都在頂回去/, /要說自己的就換一件/, /今天已經主動提過了/].filter(rx => rx.test(text)).length;
  assert.ok(count > 0 && count <= HINTS_MAX, String(count));
});

test("認得出認真的話；玩笑、想吃的不算；過世的看角色卡和記憶", () => {
  const known = () => "小滿的外婆前年過世。她養過的阿福已經不在了。";
  const say = (content: string) => [{ role: "user", content }] as Any[];
  for (const text of ["忽然好想念外公", "昨天夢到我爺爺了", "我有點想念阿福", "好想念外婆煮的麵", "你當時是在躲我嗎", "那陣子你是不是在敷衍我", "你有在乎過我嗎", "我們還能繼續嗎", "我好難過", "為什麼不告訴我"]) assert.equal(isSerious(say(text), known), true, text);
  for (const text of ["想念你做的菜", "好想念你煮的湯", "想念阿姨做的菜", "好想喝奶茶", "想念樓下那間麵店", "想你了", "想死你了", "這個好吃到哭", "哈哈你是不是在躲我", "你騙我的吧", "你一直都很喜歡我", "在幹嘛", ""]) assert.equal(isSerious(say(text), known), false, text);
  assert.equal(isSerious(say("我有點想念阿福")), false, "沒寫過世的不猜");
  assert.equal(needsAnswer(say("忽然好想念外公")), false, "群聊用的判斷沒有動");
});

test("拿不準就不算認真：平常撒嬌、順口提到家人、一起做過的事", () => {
  const say = (content: string) => [{ role: "user", content }] as Any[];
  for (const text of ["你喜歡我嗎", "你愛我嗎", "你是不是不理我", "你是不是嫌棄我胖", "你在怪我嗎", "你是不是騙我", "你在乎我嗎", "你在不在乎我？", "以前那家店關了，你愛我嗎",
    "突然想起我媽叫我買醬油", "想起我爸說明天要來", "夢到妹妹變成貓", "夢到我媽了，她叫我買醬油", "夢到我媽了\n她叫我買醬油", "突然想到我姊姊的生日快到了", "我們是不是在一起吃過這個", "我們還可以繼續看那部嗎"]) assert.equal(isSerious(say(text)), false, text);
  for (const text of ["突然好想念奶奶", "是那時在逃避我嗎", "昨天夢到我爺爺了", "你有在乎過我嗎", "突然想起我媽", "昨天夢到爺爺了，好想他", "你是不是不在乎我", "你是不是在敷衍我", "你有沒有在躲我", "你是不是冷落我",
    "你那時喜歡我嗎", "當時你是不是嫌棄我", "你那次是不是騙我", "你以前愛我嗎", "那時候，你是不是不理我", "我們還能在一起嗎", "我們是不是分開比較好", "我們是不是回不去了"]) assert.equal(isSerious(say(text)), true, text);
});

test("想起、夢到家人又接著別的事：寫著過世的是這個人才算，同一句裡的別人不算", () => {
  const is = (content: string, known: string) => isSerious([{ role: "user", content }] as Any[], () => known);
  for (const [text, known] of [["突然想起我媽叫我買醬油", "母親三年前過世。"], ["想起我爸說明天要來", "爸爸和媽媽都過世了。"], ["夢到妹妹變成貓", "過世的妹妹叫小雨。"], ["夢到奶奶叫我吃飯", "奶奶走了三年。"], ["夢到阿福在跑", "養過一隻狗叫阿福，去年走了，已經不在了。"]]) assert.equal(is(text, known), true, text + known);
  for (const [text, known] of [["想起我爸說明天要來", "媽媽過世後跟爸爸住。"], ["想起我爸說明天要來", "媽媽過世的時候爸爸很難過。"], ["突然想起我媽叫我買醬油", "姑媽去年過世。"], ["夢到妹妹變成貓", "妹妹的狗過世了。"], ["想起去年還沒報稅", "外婆去年過世。"], ["想起我爸說明天要來", ""]]) assert.equal(is(text, known), false, text + known);
});

test("認真的那一輪只多送一句，不叫他聊別的；平常不送；通話、線下不送", async () => {
  const eat = "晚餐記得吃飯，肚子餓了就先吃";
  const turns = [["嗯", eat], ["喔", eat], ["好", eat]] as Turn[];
  const text = await sent(history(...turns, ["你那天是在躲我嗎"]));
  assert.equal(times(text, SERIOUS_LINE), 1); assert.doesNotMatch(text, /要說自己的就換一件/); assert.doesNotMatch(text, /接續上次|可以問後來怎麼樣/);
  assert.equal(times(await sent(history(...turns, ["嗯嗯"])), SERIOUS_LINE), 0);
  for (const kind of ["voice", "offline"]) assert.equal(times(await sent(history(...turns, ["你那天是在躲我嗎"]), ["chat", kind]), SERIOUS_LINE), 0, kind);
});
