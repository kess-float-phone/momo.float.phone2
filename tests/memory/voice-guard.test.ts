// 「自己傳語音」關掉後真的傳不出來：存進聊天、送到外面、雲端助手、便籤牆定時（假資料、假 API）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { asksForVoice, partsAllowedToSend, setVoiceSometimesFor, setVoiceSometimesOn } from "../../lib/voice-sometimes";
import { SEND_RULES_EVENT, setAutoApiPaused } from "../../lib/auto-api-pause";
import { createGroupSession, createOrGetSession, loadChatMessages, pushChatMessage } from "../../lib/chat-storage";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import { buildWeixinCloudPromptContext } from "../../lib/weixin-cloud-sync";
import { generateNoteWallCharacterNote, generateNoteWallCharacterReplies } from "../../lib/notewall-engine";
import { saveNoteWallTimerSettings, loadNoteWallTimerSettings } from "../../lib/notewall-local";
import { loadApiConfigs, loadBindingConfig, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import { loadMemoryConfig } from "../../lib/memory-storage";
import { loadChatAppSettings } from "../../lib/chat-storage";
// @ts-expect-error 助手是純 mjs
import { guardVoiceReply, sendProactiveText } from "../../tools/weixin-local-assistant/assistant-core.mjs";

const TAG = "[語音條:{輕聲}晚安]";
const him = createCharacter({ name: "周遠", persona: "寡言" } as never), other = createCharacter({ name: "林澄", persona: "安靜" } as never);
saveCharacters([him, other]);

let turn = 0;
/** 一輪：她說一句，他回一條語音條（自訂提示詞教他傳的，回來長一樣） */
function reply(her: string | null, more: object = {}, sessionId = createOrGetSession(him.id).id) {
  turn += 1;
  if (her) pushChatMessage({ sessionId, role: "user", content: her });
  return pushChatMessage({ sessionId, role: "assistant", content: "", mediaType: "audio", mediaData: { label: "晚安" }, responseBatchId: `b${turn}`, rawResponseText: TAG, ...more });
}

test("存進聊天那一步：關著就改成打字（原文一起改），開著照舊", () => {
  setVoiceSometimesOn(him.id, true);
  assert.equal(reply("在嗎").mediaType, "audio", "陽性對照");
  setVoiceSometimesOn(him.id, false);
  const blocked = reply("在嗎");
  assert.deepEqual([blocked.mediaType, blocked.mediaData, blocked.content, blocked.rawResponseText], [undefined, undefined, "晚安", "晚安"]);
  assert.equal(loadChatMessages(blocked.sessionId).at(-1)!.mediaType, undefined, "落盤的也是打字");
  const text = reply("在嗎", { mediaType: undefined, mediaData: undefined, content: TAG });
  assert.equal(text.content, "晚安", "沒解析成語音條的字串也擋");
});

test("她開口要照樣傳；他自己接著傳、主動傳不算", () => {
  setVoiceSometimesOn(him.id, false);
  assert.equal(reply("傳語音給我聽").mediaType, "audio");
  assert.equal(reply(null).mediaType, undefined, "回過一輪了");
  assert.equal(reply("想聽你的聲音", { followUpIndex: 1 }).mediaType, undefined);
  assert.equal(reply("想聽你的聲音", { proactiveId: "p" }).mediaType, undefined);
  assert.equal(reply("不要傳語音").mediaType, undefined);
  assert.equal(asksForVoice(["剛剛的語音通話好好笑"]), false);
});

test("全部暫停時也擋，恢復照舊", () => {
  setVoiceSometimesOn(him.id, true); setAutoApiPaused(true);
  assert.equal(reply("在嗎").mediaType, undefined);
  setAutoApiPaused(false);
  assert.equal(reply("在嗎").mediaType, "audio");
});

test("群聊照各人的開關", () => {
  const group = createGroupSession("群", [him.id, other.id]);
  setVoiceSometimesOn(him.id, false); setVoiceSometimesOn(other.id, true);
  assert.equal(reply("大家在嗎", { senderCharacterId: other.id }, group.id).mediaType, "audio");
  assert.equal(reply(null, { senderCharacterId: him.id }, group.id).mediaType, undefined);
});

test("微信、LINE 送出前（本機橋）", () => {
  const parts = [{ content: "", mediaType: "audio", mediaData: { label: "晚安" } }];
  setVoiceSometimesOn(him.id, false);
  assert.deepEqual(partsAllowedToSend(parts, him.id, ["在嗎"]).map(p => [p.mediaType, p.content]), [[undefined, "晚安"]]);
  assert.equal(partsAllowedToSend(parts, him.id, ["傳語音"])[0].mediaType, "audio");
  setVoiceSometimesOn(him.id, true);
  assert.equal(partsAllowedToSend(parts, him.id, ["在嗎"])[0].mediaType, "audio");
});

test("批量開關只寫一次、發一次通知；執行包跟著新的開關", async () => {
  let events = 0; const count = () => { events += 1; };
  window.addEventListener(SEND_RULES_EVENT, count);
  setVoiceSometimesFor([him.id, other.id], false);
  assert.equal(events, 1);
  saveApiConfigs([{ id: "p", name: "p", provider: "Custom", apiKey: "x", baseUrl: "https://fake.local/v1", defaultModel: "m" }] as never);
  const context = () => buildWeixinCloudPromptContext({ character: him, session: createOrGetSession(him.id), messages: [], apiConfig: loadApiConfigs()[0], preset: null, worldBooks: [], regexes: [], userIdentity: null, memoryConfig: loadMemoryConfig(), chatAppSettings: loadChatAppSettings() } as never);
  assert.equal((await context()).voiceOnHisOwn, false);
  setVoiceSometimesOn(him.id, true);
  assert.equal(events, 2);
  assert.equal((await context()).voiceOnHisOwn, true);
  window.removeEventListener(SEND_RULES_EVENT, count);
});

test("雲端助手：執行包寫關就擋，她開口要照傳；開著一個字不動", () => {
  const off = { promptContext: { voiceOnHisOwn: false } }, on = { promptContext: { voiceOnHisOwn: true } };
  assert.equal(guardVoiceReply(off, `好\n${TAG}`, ["在嗎"]), "好\n晚安");
  assert.equal(guardVoiceReply(off, TAG, ["傳語音給我"]), TAG);
  assert.equal(guardVoiceReply(on, TAG, ["在嗎"]), TAG);
  assert.equal(guardVoiceReply({}, TAG), TAG, "舊執行包照舊");
});

test("已排好的雲端主動訊息：送出時讀最新的執行包，送出的和存回的都沒有語音條", async () => {
  const realFetch = globalThis.fetch;
  const run = async (botId: string, voiceOnHisOwn: boolean) => {
    const sent: string[] = [];
    globalThis.fetch = (async (url: unknown, init?: { method?: string; body?: string }) => {
      const at = String(url), json = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
      if (at.includes("sendmessage")) { sent.push(String(init?.body)); return json({}); }
      if (at.includes("/object/list/")) return json([{ name: "in.json" }]);
      if (at.endsWith("in.json")) return json({ format: "ai-phone-weixin-cloud-message", content: "嗯", direction: "inbound", createdAt: new Date().toISOString(), raw: { context_token: "t", from_user_id: "u" } });
      if (init?.method === "POST") { sent.push(String(init.body)); return json({}); }
      if (at.includes("rt-")) return json({ bot: { id: botId, botToken: "token" }, character: { id: "c", name: "角色" }, session: { id: "s" }, promptContext: { voiceOnHisOwn } });
      return json({ packages: [{ botId, path: `rt-${botId}.json`, updatedAt: botId }] });
    }) as typeof fetch;
    await sendProactiveText({ SUPABASE_URL: "https://fake.local", SUPABASE_SERVICE_ROLE_KEY: "k" }, botId, TAG);
    return sent.join("\n");
  };
  try {
    const off = await run("off-bot", false);
    assert.ok(off.includes("晚安") && !off.includes("語音條"), off);
    assert.ok((await run("on-bot", true)).includes("語音條"), "陽性對照");
  } finally { globalThis.fetch = realFetch; }
});

test("便籤牆定時：等發文時按暫停，回覆 API 一次都不打、回來的也不用", async () => {
  const binding = loadBindingConfig(); saveBindingConfig({ ...binding, globalDefaults: { ...binding.globalDefaults, apiConfigId: "p" } });
  const realFetch = globalThis.fetch;
  let calls = 0, during = () => {};
  globalThis.fetch = (async () => { calls += 1; during(); return new Response(JSON.stringify({ choices: [{ message: { content: "[便籤]\n摘要：早\n內容：早安" } }] }), { status: 200, headers: { "Content-Type": "application/json" } }); }) as typeof fetch;
  const notes = [{ id: "n", authorType: "user", authorId: "u", authorName: "她", summary: "早", body: "早安", createdAt: new Date().toISOString() }];
  const candidates = [{ note: notes[0], comments: [] }] as never;
  const enable = (enabled: boolean) => saveNoteWallTimerSettings({ ...loadNoteWallTimerSettings(), enabled });
  try {
    enable(true); setAutoApiPaused(false);
    assert.notEqual(await generateNoteWallCharacterNote(him.id, [], "timer"), null, "陽性對照");
    await generateNoteWallCharacterReplies(him.id, candidates, "timer");
    assert.equal(calls, 2);

    calls = 0; during = () => setAutoApiPaused(true);
    assert.equal(await generateNoteWallCharacterNote(him.id, [], "timer"), null, "等的時候暫停：回來的不貼");
    assert.deepEqual(await generateNoteWallCharacterReplies(him.id, candidates, "timer"), []);
    assert.equal(calls, 1, "只有暫停前那一次發文");

    calls = 0; during = () => {};
    await generateNoteWallCharacterReplies(him.id, candidates, "manual");
    assert.equal(calls, 1, "她自己按的照送");

    setAutoApiPaused(false); enable(false); calls = 0;
    assert.deepEqual(await generateNoteWallCharacterReplies(him.id, candidates, "timer"), []);
    assert.equal(calls, 0, "定時關掉也一樣");
  } finally { globalThis.fetch = realFetch; setAutoApiPaused(false); }
});
