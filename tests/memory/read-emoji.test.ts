// 角色看得懂她傳的 emoji：送給模型的一顆都不少、不切成半個；只傳 emoji 也有送；規則各送一次
process.env.TZ = "Asia/Taipei";
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { adaptChatOutputRules, buildFollowUpLine, buildProactiveFollowUpLine, CHAT_HUMAN_FEEL_RULE, CHAT_HUMAN_FEEL_RULE_AI_SELF, PREV3_CHAT_HUMAN_FEEL_RULE } from "../../lib/chat-alive";
import { clipTail, clipText } from "../../lib/clip-text";

const WHOLE = ["👋🏽", "👨‍👩‍👧‍👦", "🇹🇼", "❤️‍🔥", "1️⃣", "🥹"];
const RULE = /emoji 是[^。]*語氣的一部分，跟那句話和前後文一起讀，同一個 emoji 在不同情況意思不同；只傳 emoji 也算回了話，照當下的意思接。禁止照圖案的字面意思解讀，禁止解釋或問[^。]*這個 emoji 是什麼意思，真的看不懂就照前後文自然接/g;
const now = Date.now();
const say = (sid: string, contents: string[], extra: object = {}) => contents.forEach((content, i) => pushChatMessage({ sessionId: sid, role: "user", content, createdAt: new Date(now - (contents.length - i) * 60_000).toISOString(), ...extra } as never));
const textOf = (messages: ReadonlyArray<{ content: unknown }>) => messages.map(m => typeof m.content === "string" ? m.content : JSON.stringify(m.content)).join("\n");
const solo = async (contents: string[], tags: string[], extra: object = {}) => {
  const { sid } = newChar(); say(sid, contents, extra);
  return (await buildChatPromptMessages(loadChatSessions().find(s => s.id === sid)!, loadChatMessages(sid), { appTags: tags, noLiveLocation: true } as never)).llmMessages;
};
const group = async (contents: string[], tags: string[]) => {
  const { id } = newChar(), gid = `g_${Math.random()}`;
  saveChatSessions([...loadChatSessions(), { id: gid, contactId: `group:${gid}`, isGroup: true, groupName: "群", participantIds: [id], unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  say(gid, contents);
  return (await previewGroupPromptRequestSnapshot(loadChatSessions().find(s => s.id === gid) as never, loadChatMessages(gid) as never, { appTags: tags } as never)).messages as Array<{ content: unknown }>;
};

test("私聊、線下、語音和視訊通話打字、主動、群聊、群聊線下：夾在話裡和只傳一顆，都原封不動送出", async () => {
  const lines = [`笑死${WHOLE.join("")}你看`, ...WHOLE];
  for (const tags of [["chat", "text"], ["chat", "offline"], ["chat", "voice"], ["chat", "video"], ["chat", "text", "followup"]]) {
    const text = textOf(await solo(lines, tags)); assert.ok(text.includes(lines[0]), tags.join("/"));
    for (const one of WHOLE) assert.ok(text.split(one).length > 2, `${tags.join("/")} ${one}`);
    assert.doesNotMatch(text, /\p{Surrogate}/u);
    assert.ok(textOf(await solo([WHOLE[0]], tags)).includes(WHOLE[0]), "整個聊天只有一顆也有送");
  }
  for (const tags of [["group_chat"], ["group_chat", "offline"]]) { const text = textOf(await group(lines, tags)); assert.ok(text.includes(lines[0])); for (const one of WHOLE) assert.ok(text.split(one).length > 2, one); }
});

test("引用她那句：預覽和送出的都完整", async () => {
  const text = textOf(await solo(["好喔"], ["chat", "text"], { mediaType: "quote", mediaData: { quotePreview: WHOLE.join("") } }));
  assert.ok(text.includes(WHOLE.join("")));
});

test("截短：不管切在哪，最後一顆不是完整就是不在；不會變成別的圖", () => {
  for (const one of WHOLE) for (let pad = 0; pad < 14; pad += 1) {
    const text = `${"字".repeat(pad)}${one}${"尾".repeat(14)}`, back = `${"頭".repeat(14)}${one}${"字".repeat(pad)}`;
    const head = clipText(text, 13), tail = clipTail(back, 13);
    assert.match(head.replace(one, ""), /^[字尾]*$/u, `${one} ${pad} ${head}`); assert.match(tail.replace(one, ""), /^[字頭]*$/u, `${one} ${pad} ${tail}`);
    assert.ok(head.length <= 13 && tail.length <= 13);
  }
  assert.equal(clipText("🇹🇼🇯🇵🇹🇼", 6), "🇹🇼"); assert.equal(clipText("短", 5), "短");
});

test("上次說要做的事那一句：長話剛好切在 emoji 上也不會剩半個", () => {
  for (const one of WHOLE) for (let pad = 20; pad < 90; pad += 1) {
    const said = `晚點去看展${"很".repeat(pad)}${one}${"好".repeat(80)}`, at = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
    const lines = [
      buildFollowUpLine([{ role: "user", content: said, createdAt: at(9) }, { role: "assistant", content: "好", createdAt: at(8.9) }, { role: "user", content: "嗨", createdAt: at(0) }] as never, "小滿"),
      buildProactiveFollowUpLine([{ role: "user", content: said, createdAt: at(9) }, { role: "assistant", content: "好", createdAt: at(8.9) }] as never, "小滿", now)];
    for (const line of lines) { assert.match(line, /晚點去看展/); assert.match(line.replace(one, "").match(/「(.*?)…?」/u)![1], /^晚點去看展很*好*$/u, `${one} ${pad} ${line}`); }
  }
});

test("怎麼看她的 emoji：私聊、本體、主動、群聊各一次；他自己適時用表情照舊；出廠原文會換新，她改過的不動", async () => {
  for (const rule of [CHAT_HUMAN_FEEL_RULE, CHAT_HUMAN_FEEL_RULE_AI_SELF]) { assert.equal(rule.match(RULE)?.length, 1); assert.match(rule, /適時用表情、口語和慣用語/); }
  for (const tags of [["chat", "text"], ["chat", "text", "followup"]]) assert.equal(textOf(await solo(["🥹"], tags)).match(RULE)?.length, 1, tags.join("/"));
  assert.equal(textOf(await group(["🥹"], ["group_chat"])).match(RULE)?.length, 1);
  assert.equal(adaptChatOutputRules("chat_output_format", PREV3_CHAT_HUMAN_FEEL_RULE, false), CHAT_HUMAN_FEEL_RULE);
  assert.equal(adaptChatOutputRules("chat_output_format", `${PREV3_CHAT_HUMAN_FEEL_RULE}我加的`, false), `${PREV3_CHAT_HUMAN_FEEL_RULE}我加的`);
});

test("線下、語音和視訊通話、群聊線下和群通話：同一句也送到，只送一次；線下敘述照舊不寫 emoji", async () => {
  const KEEP = "只管看懂，敘述裡禁止因此寫 emoji。";
  for (const [send, scenes] of [[solo, [["chat", "offline"], ["chat", "voice"], ["chat", "video"]]], [group, [["group_chat", "offline"], ["group_chat", "voice"], ["group_chat", "video"]]]] as const) for (const tags of scenes) {
    const text = textOf(await send(["🥹"], [...tags]));
    assert.equal(text.match(RULE)?.length, 1, tags.join("/"));
    assert.equal(text.split(KEEP).length - 1, tags[1] === "offline" ? 1 : 0, tags.join("/"));
  }
  for (const tags of [["chat", "text"], ["chat", "text", "followup"]]) assert.ok(!textOf(await solo(["🥹"], tags)).includes(KEEP));
});
