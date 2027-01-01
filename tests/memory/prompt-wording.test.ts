// 送出前最後換字：出廠的句子換成現在的寫法；她改過的、聊天紀錄、會被解析的標籤都不動
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { currentPresetText } from "../../lib/preset-current";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import * as chat from "../../lib/chat-storage";
import { NATIVE_STATUS_REGION_SECTION, resolveStatusRegionSection, SENT_STATUS_REGION_SECTION } from "../../lib/chat-status-region";
import { MacroEngine, postProcessTrim } from "../../lib/macro-engine";
import { npcBlock } from "../../lib/moments-engine";
import { reword, tidyWording, WORDING } from "../../lib/prompt-wording";

const names = { char: "周遠", user: "小滿" };
const run = (content: string, role = "system", _debugMeta?: object) => { const m = [{ role, content, _debugMeta }]; tidyWording(m as never, names); return m[0].content; };
const factory = createBuiltinPreset().prompts.map(p => currentPresetText(p.identifier, p.content));

test("換字不碰會被解析的標籤：每個條目換完，方括號、角括號、井號標題都跟原本一樣", () => {
  // 群聊範例和路人範例換的是裡面的句子，標籤照舊
  const tags = (text: string) => (text.match(/\[[^\]\n]{1,24}\]|<\/?[a-z_]+>|^#[^\s#].*$/gm) ?? []).join("|");
  for (const text of factory) assert.equal(tags(reword(text)), tags(text.replaceAll("[摳鼻]、[吃瓜]、[捂臉]", "").replace("[吃瓜]", "").replace("- 點贊用逗號分隔", "- [NPC點贊] 裡的暱稱用逗號分隔").replace("[回覆 \"羨慕，下次帶我~\"]", "[回覆 \"評論中的原文片段\"]").replace("#發訊息/私信:", "#發訊息/私訊:"))); // 這幾行特地換過：補標籤原字、範例引用的評論改成說明、小標題不是標籤
  assert.ok(!WORDING.some(([from]) => /\[(?:領取轉賬|轉賬|NPC點贊|發帖時間)/.test(from)));
});

test("禁止一條都沒變少：換完的禁止只會一樣多或更多", () => {
  const count = (text: string) => (text.match(/禁止|不要|不得|嚴禁/g) ?? []).length;
  for (const [from, to] of WORDING) if (count(from) > count(to)) assert.match(from, /被冒犯|成明顯的散文|不要寫成散文/, from);
});

test("路人點讚：標籤寫成 [NPC點讚] 也收得到", () => {
  assert.equal(npcBlock("[NPC點讚]\n阿海, 小林\n[/NPC點讚]\n[NPC評論]\n阿海: 好看\n[/NPC評論]", "點贊"), "阿海, 小林");
  assert.equal(npcBlock("[NPC點贊]\n阿海\n[/NPC點贊]", "點贊"), "阿海");
});

test("出廠整行才換；她在後面加過字的、聊天紀錄、她打的字都不動", () => {
  const line = "- 如果不想回復，輸出：[不回覆]";
  assert.equal(run(line), "- 如果不想回覆，輸出：[不回覆]");
  for (const same of [run(`${line}我加的`), run(line, "system", { _fromHistory: true }), run(line, "user")]) assert.match(same, /不想回復/);
});

test("主動找她那段也換：用她的名字，不寫 TA", async () => {
  const { sid } = newChar({ name: "周遠" }), session = chat.loadChatSessions().find(item => item.id === sid)!;
  const talk = [{ id: "a", sessionId: sid, role: "user", content: "晚點聊", status: "sent", createdAt: new Date(Date.now() - 9e6).toISOString() }];
  const text = (await buildChatPromptMessages(session, talk as never, { appTags: ["chat", "text", "timed_wake"], noLiveLocation: true } as never)).llmMessages.map(m => String(m.content)).join("\n");
  assert.doesNotMatch(text, /想起TA|TA最近|邀請繼續聊天/);
});

test("雙語沒開：那行拿掉，前後兩行不會黏在一起", () => {
  const engine = new MacroEngine("周遠", "小滿");
  assert.equal(postProcessTrim(engine.expand("- 第一行\n\n{{chatBilingualInstruction}}\n- 第二行")), "- 第一行\n- 第二行");
});

test("狀態數值：送出的沒有範例數字，格式照舊；自訂契約、舊預設比對用的原文不動", () => {
  assert.equal(resolveStatusRegionSection({ mode: "native", contract: "", renderHtml: "" } as never), SENT_STATUS_REGION_SECTION);
  assert.match(SENT_STATUS_REGION_SECTION, /【格式】\[好感度:X\]\[佔有慾:X\]\[焦慮值:X\]/); assert.doesNotMatch(SENT_STATUS_REGION_SECTION, /佔有慾:60/);
  assert.match(NATIVE_STATUS_REGION_SECTION, /佔有慾:60/);
});

test("範例和場合：不催睡、不討好、不帶原本的句子；圍觀群不送「照她剛寫的」；夢境側重動作不叫他寫內心", async () => {
  const all = factory.map(reword).join("\n");
  for (const gone of ["這麼晚還不睡", "寶寶我錯了", "好嘞", "不肯放過人的網", "玩笑整蠱", "戲劇鋪墊", "安靜下來的書", "臺詞"]) assert.ok(!all.includes(gone), gone);
  const { storyTurnNotes } = await import("../../lib/story-continuity");
  const turns = [{ role: "user", content: "走吧" }, { role: "assistant", content: "他坐下。" }, { role: "user", content: "我站起來" }] as never;
  const note = (userAbsent: boolean) => storyTurnNotes({ turns, names: { char: "周遠", user: "小滿" }, who: "周遠", userAbsent } as never);
  assert.match(note(false), /剛寫的這一步為準/); assert.doesNotMatch(note(true), /剛寫的這一步為準/);
  const { plainTalkFor, BODY_NUMBERS_RULE } = await import("../../lib/plain-talk");
  assert.ok(plainTalkFor(["chat"]).includes(BODY_NUMBERS_RULE)); for (const tag of ["checkphone", "xiaohongshu", "moments", "add_friend"]) assert.ok(!plainTalkFor([tag]).includes(BODY_NUMBERS_RULE), tag);
  const { buildDreamStoryMessages, newDreamStory } = await import("../../lib/dream-story");
  const dream = (style: string) => buildDreamStoryMessages({ name: "周遠", userName: "小滿", realWorld: "", wakeReality: "" } as never, { ...newDreamStory("c1", "海邊"), style } as never, { kind: "continue" } as never).map(m => String(m.content)).join("\n");
  assert.match(dream("action"), /當下的表現與你們的關係/); assert.match(dream("inner"), /的內心與你們的關係/);
});

test("照片和梗圖分開看、閒聊不逐點回：打字的私聊、群聊各一次；說明文字裡沒有「接住」", async () => {
  const { GROUP_OPEN_UP_RULES } = await import("../../lib/chat-alive");
  const chatFormat = reword(currentPresetText("chat_output_format", createBuiltinPreset().prompts.find(p => p.identifier === "chat_output_format")!.content));
  for (const text of [chatFormat, GROUP_OPEN_UP_RULES]) for (const part of ["先分清真實照片和表情包／梗圖", "不用像核對清單一樣"]) assert.equal(text.split(part).length, 2, part);
  for (const text of factory) assert.doesNotMatch(reword(text), /接住(?!你)/);
  const { normalizeXiaohongshuSettings } = await import("../../lib/xiaohongshu-storage");
  const { DEFAULT_XIAOHONGSHU_SETTINGS: now } = await import("../../lib/xiaohongshu-types");
  const old = now.npcCommentReplyPrompt.replace("針對對方那句話自然", "接住對方的具體那句話自然");
  assert.notEqual(old, now.npcCommentReplyPrompt); assert.equal(normalizeXiaohongshuSettings({ npcCommentReplyPrompt: old }).npcCommentReplyPrompt, now.npcCommentReplyPrompt);
});

test("小紅書網友提示詞：存著上一版出廠的換成現在的字，自己加的行不動", async () => {
  const { normalizeXiaohongshuSettings } = await import("../../lib/xiaohongshu-storage");
  const now = normalizeXiaohongshuSettings({}).npcCommentReplyPrompt;
  const before = now.replace("不寫長篇大論", "不寫小作文").replace("、小小吐槽、離題", "、輕懟、跑題").replace("吹捧原PO", "吹捧樓主");
  assert.notEqual(before, now);
  assert.equal(normalizeXiaohongshuSettings({ npcCommentReplyPrompt: before }).npcCommentReplyPrompt, now);
  assert.match(normalizeXiaohongshuSettings({ npcCommentReplyPrompt: `${before}\n我自己寫的跑題` }).npcCommentReplyPrompt, /我自己寫的跑題$/);
});

test("存著的舊預設跟現在的出廠差幾個字：格式說明裡照樣一句一句換；角色卡和聊天紀錄不動", async () => {
  const { tidyWording } = await import("../../lib/prompt-wording");
  const old = "- **Human Feel**: 我改過這行。不要讓小滿因你的話感到被冒犯。";
  const messages = [
    { role: "system", content: `<charDescription>\n${old}\n</charDescription>\n<chat_output_format>\n${old}\n- 在私聊里拉黑\n</chat_output_format>` },
    { role: "user", content: `<chat_output_format>${old}</chat_output_format>` },
  ] as never[];
  tidyWording(messages, { char: "阿澈", user: "小滿" });
  const [system, user] = (messages as unknown as Array<{ content: string }>).map(m => m.content);
  const [card, format] = system.split("<chat_output_format>");
  assert.ok(card.includes("被冒犯") && user.includes("被冒犯"));
  assert.ok(!format.includes("被冒犯") && format.includes("照阿澈的分寸說話") && format.includes("我改過這行。") && format.includes("在私聊裡拉黑"));
});

test("跑幾次都一樣：接在原句後面的那幾句只會有一份", async () => {
  for (const text of [...factory, ...WORDING.map(([from]) => from)]) assert.equal(reword(reword(text)), reword(text), text.slice(0, 40));
  const count = (text: string, part: string) => text.split(part).length - 1;
  const message = [{ role: "system", content: currentPresetText("chat_output_format", createBuiltinPreset().prompts.find(p => p.identifier === "chat_output_format")!.content).replaceAll("{{char}}", names.char).replaceAll("{{user}}", names.user) }];
  for (let i = 0; i < 3; i++) {
    tidyWording(message as never, names);
    for (const part of ["先分清真實照片和表情包／梗圖", "不用像核對清單一樣"]) assert.equal(count(message[0].content, part), 1, `第 ${i + 1} 次：${part}`);
  }
  const { sid } = newChar({ name: "周遠" }), session = chat.loadChatSessions().find(item => item.id === sid)!;
  const sent = (await buildChatPromptMessages(session, [] as never, { appTags: ["chat", "text"], noLiveLocation: true } as never)).llmMessages.map(m => String(m.content)).join("\n");
  assert.equal(count(sent, "先分清真實照片和表情包／梗圖"), 1);
});
