// 語音、視訊通話（私聊、群聊、圍觀群）的說話規則：同一條禁止只講一次、一條都沒少、沒加新的；沒再犯就不提醒、一次最多三條；自訂 App 借用時不變。
// 對照表 docs/slim-talk/call.md 跟私聊共用 fixtures/slim-talk-map.json。真的組出整包來看，不打真的 API。
import { newChar } from "./helpers/memory-kit";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as chat from "../../lib/chat-storage";
import * as settings from "../../lib/settings-storage";
import { GROUP_CALL_LINES, PRIVATE_CALL_LINES } from "../../lib/private-talk";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { TONE_RULE } from "../../lib/tone-rule-text";
import { CALL_TALK_RULES, CALL_TURN_LINES } from "../../lib/writing-habits";

type Any = any;
const times = (text: string, part: string) => text.split(part).length - 1;
const count = (text: string) => (text.match(/禁止|不要|不得/g) ?? []).length;
let id = "", other = "", sid = "";
before(() => {
  ({ id, sid } = newChar({ name: "周遠", persona: "修船的人。話少。", personality: "嘴硬心軟。" })); other = `${id}b`;
  const him = loadCharacters().find(item => item.id === id)!;
  saveCharacters([him, { ...him, id: other, name: "林澄", persona: "開麵攤。" }]);
  settings.saveUserIdentities([{ id: "me", name: "小滿", gender: "女" } as Any]);
  settings.saveBindingConfig({ ...settings.loadBindingConfig(), globalDefaults: { apiConfigId: "api1", userIdentityId: "me" } });
});
/** 一輪：她說的，再來是周遠說的；最後一輪還沒回 */
type Turn = [string, ...string[]];
type Where = "private" | "group" | "watch";
const WHERE: Where[] = ["private", "group", "watch"];
async function sent(where: Where, turns: Turn[], kind = "voice", options = {}): Promise<string> {
  const base = { unreadCount: 0, isPinned: false, updatedAt: "" }, home = where === "private" ? sid : "g1";
  const group = { ...base, id: "g1", contactId: "group:g1", isGroup: true, groupName: "河堤小隊", participantIds: [id, other], isSpectator: where === "watch" };
  const own = { ...base, id: sid, contactId: id, isGroup: false };
  chat.saveChatSessions([own, group] as Any);
  const history = turns.flatMap(([hers, ...his], i) => {
    const at = (n: number) => new Date(Date.now() - (turns.length - i) * 5 * 60_000 + n * 1000).toISOString();
    return [{ id: `u${i}`, sessionId: home, role: "user", content: hers, status: "sent", createdAt: at(0) },
      ...his.map((content, n) => ({ id: `a${i}${n}`, sessionId: home, role: "assistant", content, senderName: "周遠", senderCharacterId: id, responseBatchId: `b${i}`, status: "sent", createdAt: at(n + 1) }))];
  }) as Any[];
  const messages = where === "private" ? (await buildChatPromptMessages(own as Any, history, { appTags: ["chat", kind], noLiveLocation: true, ...options } as Any)).llmMessages
    : (await previewGroupPromptRequestSnapshot(group as Any, history, { appTags: ["group_chat", kind, ...(where === "watch" ? ["spectator"] : [])], ...options } as Any)).messages;
  return (messages as Any[]).filter(m => m.role === "system").map(m => String(m.content)).join("\n\n");
}

/** 打字才有的：長短、則數、心情快慢、忙不忙 */
const TYPED_ONLY = /長短|每次長篇|直接報告心情|忙|語音條/;
type Row = { rule: string; now: string; keys: string[] };
const rows = (JSON.parse(readFileSync(new URL("./fixtures/slim-talk-map.json", import.meta.url), "utf8")) as Row[]).filter(row => row.now.startsWith("每輪") && !TYPED_ONLY.test(row.rule));
test("原本每一條禁止都還在，三種通話都送到、只送一次", async () => {
  assert.ok(rows.length >= 30, String(rows.length));
  for (const where of WHERE) for (const kind of ["voice", "video"]) {
    const text = await sent(where, [["喂"]], kind);
    for (const { rule, keys } of rows) for (const key of keys.map(item => (where !== "private" && item === "禁止每個角色都同一種口氣" ? "每個角色照自己的設定說話，禁止大家都同一種口氣" : item))) if ((where === "private" ? PRIVATE_CALL_LINES : GROUP_CALL_LINES).join("\n").includes(key)) assert.equal(times(text, key), 1, `${where} ${kind} ${rule}「${key}」`); else assert.fail(`通話少了 ${rule}「${key}」`);
    for (const part of ["禁止因為對方提到某件事就冠封號，禁止無故叫大當家、老大、大科學家、大工程師、大小姐這類頭銜，原本的暱稱除外", "一次說幾句照上面的通話格式。禁止為了等對方接話硬補一句問句；還有別的想說就接著說，真的沒話才停。字數、則數、文風有設定就照設定，沒設定就照世界書寫明的。", "像平常講電話，口語，沒說完也行", "【感情不是買賣】", TONE_RULE]) assert.equal(times(text, part), 1, part.slice(0, 20));
  }
});

test("舊的【聊天怎麼說話】裡「：」後面列的每個例子，通話新的一個都沒少", () => {
  const now = PRIVATE_CALL_LINES.join("\n");
  for (const line of CALL_TALK_RULES.split("\n").slice(1).filter(item => /^- (?:也)?禁止[^，。]*：/.test(item))) {
    for (const word of line.slice(line.indexOf("：") + 1).split("。")[0].split(/[、，]/).map(item => item.replace(/（.*/, "").replace(/^單獨一句|^拿|硬拗$|這類.*$|都算$|^放到|都成立的/g, "").trim())) if (word.length > 1) assert.ok(now.includes(word), `少了「${word}」`);
  }
});

test("不再送舊的兩份；打字的長短、則數、忙不忙沒有帶進通話，也沒加原本沒有的", async () => {
  for (const where of WHERE) {
    const text = await sent(where, [["喂"]]);
    assert.equal(times(text, "【聊天怎麼說話】"), 0); for (const line of CALL_TURN_LINES) assert.equal(times(text, line), 0);
    assert.doesNotMatch(text, /15 個字|像平常傳簡訊|每輪都差不多幾則|忙不忙|這次是認真的/);
    assert.ok(count(text) < 92, `${where} ${count(text)}`);
  }
  assert.doesNotMatch(PRIVATE_CALL_LINES.join("\n"), /簡訊|打字|語音條|15 個字/);
  // 她說想念家人：打字會多一句「對方這次是認真的」，通話原本沒有，不加
  assert.doesNotMatch(await sent("private", [["突然好想念奶奶"]]), /這次是認真的/);
});

test("自訂 App 借用群聊通話：照舊送完整的", async () => {
  const text = await sent("group", [["喂"]], "voice", { promptProfile: { output: "plain_text" } });
  assert.equal(times(text, CALL_TALK_RULES), 1); for (const line of CALL_TURN_LINES) assert.equal(times(text, line), 1);
});

const AGAIN: Turn[] = [["我回來了", "等著迎親"], ["買了豆漿", "迎親的車"], ["今天好多事", "說好迎親"], ["好累", "迎親那天"]];
/** 一直講到同一件事的提醒 */
const HELD = /「迎親」[^\n]*最近已經講過好幾次了/;
test("有犯才提醒：上一輪沒再講就不送", async () => {
  for (const where of ["private", "group"] as const) {
    assert.match(await sent(where, [...AGAIN, ["嗯嗯"]]), HELD, where);
    assert.doesNotMatch(await sent(where, [...AGAIN, ["那你呢", "在修船。"], ["嗯嗯"]]), HELD, where);
    assert.doesNotMatch(await sent(where, [["在幹嘛", "修船。"], ["喔"]]), /### 這一輪先改掉|### 先不要提的事/, where);
  }
});

test("一次最多三條；她說過不要提的一定送，不佔三條", async () => {
  const long = "先把外套掛起來，外面風大，晚餐要吃什麼我都可以，你倒是敢不敢試試看";
  for (const where of ["private", "group"] as const) {
    const turns: Turn[] = [["不要再提圍巾了", "好，不提。"], ...["嗯", "喔", "好", "是喔"].map(hers => [hers, long, long] as Turn), ["嗯嗯"]];
    const text = await sent(where, turns);
    assert.match(text, /禁止再提「圍巾」/, where);
    const lines = text.split("### 先不要提的事").slice(1).concat(text.split("### 這一輪先改掉").slice(1)).flatMap(part => part.split("\n\n")[0].split("\n").slice(1)).filter(line => !/圍巾|禁止再提/.test(line));
    assert.ok(lines.length <= 3, `${where}\n${lines.join("\n")}`);
  }
});
