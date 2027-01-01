// 線上私聊、群聊、攻略本送給模型的規則整理：每條都還在、同一件事只講一次、剛上線和負責人定案的字一個都沒動、她改過的不動。
// 對照表 fixtures/chat-tidy-map.json 跟 docs/qa/prompt-tidy/chat.md、strategy.md 是同一份。真的組出整包來看，不打真的 API。
import { newChar, put, setModel } from "./helpers/memory-kit";
import test, { afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as chat from "../../lib/chat-storage";
import * as settings from "../../lib/settings-storage";
import * as alive from "../../lib/chat-alive";
import * as factory from "../../lib/preset-factory-compat";
import * as strategy from "../../lib/strategy-book";
import { callLines } from "../../lib/char-calls";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { houseProse, titledProse } from "../../lib/house-prose";
import { PLAIN_TALK_RULE } from "../../lib/plain-talk";
import { tidyChatMessages } from "../../lib/prompt-once";
import { GROUP_TURN_LINES, PRIVATE_TURN_LINES } from "../../lib/private-talk";
import { TONE_RULE } from "../../lib/tone-rule-text";
import { reword } from "../../lib/prompt-wording";
import { CHAT_TALK_RULES, CHAT_TURN_LINES } from "../../lib/writing-habits";

type Any = any;
const times = (text: string, part: string) => text.split(part).length - 1;
let id = "", other = "", sid = "", sent: Any[] = [];
before(async () => {
  ({ id, sid } = newChar({ name: "周遠", persona: "修船的人。話少。", personality: "嘴硬心軟。" })); other = `${id}b`;
  const him = loadCharacters().find(item => item.id === id)!;
  saveCharacters([him, { ...him, id: other, name: "林澄", persona: "開麵攤。" }]);
  settings.saveUserIdentities([{ id: "me", name: "小滿", gender: "女" } as Any]);
  settings.saveBindingConfig({ ...settings.loadBindingConfig(), globalDefaults: { apiConfigId: "api1", userIdentityId: "me" } });
  await put(id, "m1", "小滿把圍巾忘在碼頭", { importance: 0.6, keywords: ["碼頭", "圍巾"] } as Any);
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { body: string }) => { sent = JSON.parse(init.body).messages; return real(url, init as never); }) as never;
});
const reset = () => { const { houseProse: _off, houseProseText: _text, meetingInviteCard: _card, ...rest } = chat.loadChatAppSettings() as Any; chat.saveChatAppSettings(rest); };
afterEach(reset);
const off = () => chat.saveChatAppSettings({ ...chat.loadChatAppSettings(), houseProse: false });

type Kind = "私聊" | "一般群" | "圍觀";
async function online(kind: Kind): Promise<string> {
  const base = { unreadCount: 0, isPinned: false, updatedAt: "" }, solo = { ...base, id: sid, contactId: id, isGroup: false }, group = { ...base, id: `g${kind}`, contactId: `group:g${kind}`, isGroup: true, groupName: "河堤小隊", participantIds: [id, other], isSpectator: kind === "圍觀" };
  chat.saveChatSessions([solo, group] as Any);
  const talk = [["user", "今天好累"], ["assistant", "去坐著。"], ["user", "碼頭的圍巾找到了嗎"]].map(([role, content], i) => ({ id: `t${i}`, sessionId: sid, role, content, status: "sent", createdAt: new Date(Date.now() - (9 - i) * 60_000).toISOString(), ...(role === "assistant" ? { senderCharacterId: id, senderName: "周遠" } : {}) }));
  const messages: Any[] = kind === "私聊"
    ? (await buildChatPromptMessages(solo as Any, talk as Any, { appTags: ["chat", "text"], paceMarks: true } as Any)).llmMessages
    : (await previewGroupPromptRequestSnapshot(group as Any, talk as Any, { appTags: ["group_chat", "text", ...(kind === "圍觀" ? ["spectator"] : [])], paceMarks: true } as Any)).messages as Any[];
  return messages.filter(m => m.role === "system").map(m => String(m.content)).join("\n\n");
}
const SCENE = `【劇情】${"周遠把傘收起來，靠在門邊。「進來吧。」他說。".repeat(20)}\n【選項】\nA. 跟他進去。\nB. 站在外面。\nC. 把圍巾給他。`;
/** 小說和遊戲世界各玩一局：開局、下一回、結局、之後 */
async function played(): Promise<Record<"開局" | "下一回" | "結局" | "之後", string[]>> {
  const out = { 開局: [], 下一回: [], 結局: [], 之後: [] } as Record<"開局" | "下一回" | "結局" | "之後", string[]>;
  const keep = (at: keyof typeof out) => out[at].push(sent.map(m => m.content).join("\n\n"));
  for (const mode of ["novel", "world"] as const) {
    setModel(() => SCENE); let game = await strategy.startStrategyGame({ characterId: id, mode, world: "校園", totalRounds: 2 }); keep("開局");
    game = await strategy.answerStrategyScene(game, "跟他進去"); keep("下一回");
    setModel(() => `【心動】3\n【結局】雨停了\n【正文】${"周遠把傘收起來，靠在門邊。".repeat(20)}\n【評語】下次再來。`); game = await strategy.answerStrategyScene(game, "把圍巾給他"); keep("結局");
    setModel(() => SCENE); await strategy.continueStrategyGame(game); keep("之後");
  }
  return out;
}

type Row = { when: string; old: string; to: string; keys: string[] };
const rows = JSON.parse(readFileSync(new URL("./fixtures/chat-tidy-map.json", import.meta.url), "utf8")) as Row[];
test("原本每一條都有去處：對照表的關鍵字真的在送出去的整包裡", async () => {
  const [solo, group, watch] = [await online("私聊"), await online("一般群"), await online("圍觀")], on = await played();
  off(); const plain = await played();
  const texts: Record<string, string[]> = {
    線上: [solo, group, watch], 私聊: [solo], 群聊: [group, watch], 一般群: [group], 圍觀: [watch],
    攻略本: Object.values(on).flat(), 攻略本段落: [...on.開局, ...on.下一回, ...on.之後], 開局: on.開局, 之後: on.之後, 結局: on.結局, 關文風段落: [...plain.開局, ...plain.下一回, ...plain.之後], 關文風結局: plain.結局,
  };
  assert.ok(rows.length > 38);
  for (const { when, old, keys } of rows) for (const key of keys) { assert.ok(texts[when]?.length, when); for (const text of texts[when]) assert.ok(text.includes(key), `${when}：${old.slice(0, 24)} 少了「${key}」`); }
});

test("同一件事只講一次：私聊、群聊、圍觀群", async () => {
  const ONCE: Record<string, RegExp> = {
    則數長短跟著心情: /(?:長短|則數)[^。\n]{0,20}(?:跟著|照)[^。\n]{0,14}心情/g, 每次長篇: /禁止每次長篇/g, 硬拆: /硬拆/g, 空行分隔: /Separate each message|每條訊息之間用一個【空行】/g, 照抄對方: /禁止照抄對方/g, 加問號: /原句加個問號丟回去/g, 安慰: /安慰(?:也)?要落在/g,
    說法幾輪: /說法不要連用|用過的說法，這一輪禁止/g, 參考圖: /入鏡就使用參考圖|必須使用參考圖/g, 邀請一張: /每輪最多(?:一次|輸出一張)/g, 霸總: /不要油膩霸總|禁止套霸總/g, 碎片化: /碎片化/g, 答了就好: /答了就好/g, 真實內心: /真實心理活動|真實在想什麼/g,
  };
  for (const kind of ["私聊", "一般群", "圍觀"] as const) {
    const text = await online(kind);
    for (const [what, rx] of Object.entries(ONCE)) assert.ok((text.match(rx) ?? []).length <= 1, `${kind}：${what} ${(text.match(rx) ?? []).join("／")}`);
  }
});

test("定案的、剛上線的一個字都沒動，各一次", async () => {
  const fill = (text: string) => text.split("{{char}}").join("周遠").split("{{user}}").join("小滿");
  const people = [{ id, name: "周遠" }], call = callLines({ people, history: [], userName: "小滿", place: "ring" });
  const solo = await online("私聊");
  for (const part of [PLAIN_TALK_RULE, TONE_RULE, PRIVATE_TURN_LINES.join("\n"), fill(reword(alive.PRIVATE_HUMAN_FEEL_RULE)), fill(alive.PRIVATE_RESPOND_RULE), fill(alive.CHAT_OWN_PACE_RULE), alive.SAID_ONCE_RULE, call]) assert.equal(times(solo, part), 1, part.slice(0, 30));
  assert.equal(times(solo, "【格式】[語音條:語音內容文字]"), 1);
  for (const kind of ["一般群", "圍觀"] as const) {
    const text = await online(kind);
    for (const part of [CHAT_TALK_RULES, ...CHAT_TURN_LINES]) assert.equal(times(text, part), 0, kind);
    for (const part of [PLAIN_TALK_RULE, TONE_RULE, ...GROUP_TURN_LINES.slice(0, -2), GROUP_TURN_LINES.at(-1)!, alive.GROUP_OPEN_UP_RULES, fill(factory.GROUP_WHO_SPEAKS_RULE)]) assert.equal(times(text, part), 1, `${kind} ${part.slice(0, 30)}`);
  }
});

test("她改過的行、改過的邀請卡契約原樣留著；別處沒講的就照送；通話不碰", async () => {
  const names = { char: "周遠", user: "小滿" }, talk = `${CHAT_TALK_RULES}\n${CHAT_TURN_LINES.join("\n")}`;
  const mine = `<chat_output_format>\n${alive.CHAT_RESPOND_RULE}我加的。\n${alive.CHAT_NO_REPEAT_RULE}也是我加的。\n</chat_output_format>\n${talk}`, edited = [{ role: "system", content: mine }];
  tidyChatMessages(edited as never, names); assert.equal(edited[0].content, mine);
  // 沒有【聊天怎麼說話】和每輪那段：格式裡的整行照舊
  const alone = `<chat_output_format>\n${alive.CHAT_STYLE_RULE.replace("{{char}}", "周遠")}\n${alive.CHAT_RESPOND_RULE}\n${alive.CHAT_NO_REPEAT_RULE.replace("{{char}}", "周遠")}\n</chat_output_format>`, bare = [{ role: "system", content: alone }];
  tidyChatMessages(bare as never, names); assert.equal(bare[0].content, alone);
  chat.saveChatAppSettings({ ...chat.loadChatAppSettings(), meetingInviteCard: { ...chat.resolveMeetingInviteCardConfig(chat.loadChatAppSettings()), contract: "我自己寫的契約" } } as Any);
  const text = await online("私聊");
  if (text.includes("我自己寫的契約")) assert.match(text, /只有當你確實想見面時，才把契約要求的欄位完整輸出[\s\S]*每輪最多輸出一張邀請卡片/);
  else assert.fail("契約沒有帶到");
  const call = (await buildChatPromptMessages(chat.loadChatSessions().find(item => item.id === sid) as Any, [{ id: "u", sessionId: sid, role: "user", content: "喂", status: "sent", createdAt: new Date().toISOString() }] as Any, { appTags: ["chat", "voice"] } as Any)).llmMessages.map(m => String(m.content)).join("\n");
  assert.match(call, /一次說幾句照上面的通話格式/);
});

test("攻略本：內建文風整段一字不差；不說兩次的、她的言行、隔著手機各一次", async () => {
  const on = await played();
  for (const [step, list] of Object.entries(on)) for (const text of list) {
    assert.equal(times(text, titledProse(houseProse("story", [], { canReply: step !== "結局" }))), 1, step);
    const outside = text.replace(titledProse(houseProse("story", [], { canReply: step !== "結局" })), "");
    for (const [what, rx] of Object.entries({ 輕輕微微: /輕輕、微微、故意/g, 她的言行: /的言行只照|做過的只用這局/g, 另起一段: /另起一段/g, 另一個人: /變成另一個人/g, 一次道歉: /一次道歉/g, 上一段: /禁止重(?:講|述)上一段/g, 隔著手機: /隔著手機、隔著螢幕|禁止寫成打電話/g, 寫無: /沒有這樣的時間就寫|沒有就寫「無」\n*$/g })) assert.ok((outside.match(rx) ?? []).length <= 1, `${step}：${what} ${(outside.match(rx) ?? []).join("／")}`);
  }
});
