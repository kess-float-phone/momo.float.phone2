// 「自己傳語音」關掉後真的傳不出來：存進聊天、送到外面、雲端助手、便籤牆定時（假資料、假 API）
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { asksForVoice, partsAllowedToSend, setVoiceSometimesFor, setVoiceSometimesOn } from "../../lib/voice-sometimes";
import { SEND_RULES_EVENT, setAutoApiPaused } from "../../lib/auto-api-pause";
import { createGroupSession, createOrGetSession, loadChatMessages, pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { createCharacter, saveCharacters } from "../../lib/character-storage";
import { buildWeixinCloudPromptContext } from "../../lib/weixin-cloud-sync";
import { generateNoteWallCharacterNote, generateNoteWallCharacterReplies } from "../../lib/notewall-engine";
import { saveNoteWallTimerSettings, loadNoteWallTimerSettings } from "../../lib/notewall-local";
import { loadApiConfigs, loadBindingConfig, saveApiConfigs, saveBindingConfig } from "../../lib/settings-storage";
import { loadMemoryConfig } from "../../lib/memory-storage";
import { loadChatAppSettings } from "../../lib/chat-storage";
// @ts-expect-error 助手是純 mjs
import { guardVoiceReply, pollOnce, sendProactiveText } from "../../tools/weixin-local-assistant/assistant-core.mjs";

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

const NOT_ASKS = [
  "不要唸給我聽", "別傳語音", "不想聽你的聲音", "先不要傳語音，在開會", "語音就不用了", "打字就好",
  "外面有聲音", "你的語音好好聽", "剛剛的語音通話好好笑", "我剛傳語音給我媽", "他特別吵，聲音很大", "在嗎",
  "[語音]", "[LINE] [對方發來一段語音]", "[對方發來一條語音，暫時聽不了]", "語音訊息",
];
const ASKS = ["傳語音給我聽", "[LINE] 傳個語音", "想聽你的聲音", "可以用語音說嗎", "要不要傳語音給我", "唸給我聽", "語音！", "不要打字，傳語音給我", "特別想聽你的聲音"];

test("只認明說的要求；拒絕、無關的字、占位都不算", () => {
  for (const words of NOT_ASKS) assert.equal(asksForVoice([words]), false, words);
  for (const words of ASKS) assert.equal(asksForVoice([words]), true, words);
});

test("照時間順序，以最後一次明說的為準", () => {
  assert.equal(asksForVoice(["傳語音給我聽", "算了，不要傳語音"]), false);
  assert.equal(asksForVoice(["傳語音給我聽，啊還是別傳語音"]), false);
  assert.equal(asksForVoice(["別傳語音", "還是傳語音給我吧"]), true);
  assert.equal(asksForVoice(["傳語音給我聽", "快點"]), true);
  setVoiceSometimesOn(him.id, false);
  const sessionId = createOrGetSession(him.id).id;
  reply("嗯");
  pushChatMessage({ sessionId, role: "user", content: "傳語音給我聽" });
  pushChatMessage({ sessionId, role: "user", content: "不要唸給我聽" });
  assert.equal(reply(null, {}, sessionId).mediaType, undefined, "同一輪先要後拒");
});

test("撤回的要求不算", () => {
  setVoiceSometimesOn(him.id, false);
  const sessionId = createOrGetSession(him.id).id;
  reply("嗯");
  const asked = pushChatMessage({ sessionId, role: "user", content: "傳語音給我聽" });
  retractChatMessage(asked.id);
  assert.equal(reply("在嗎").mediaType, undefined);
});

test("她自己錄的語音：看逐字稿（mediaData.label），占位不算", () => {
  setVoiceSometimesOn(him.id, false);
  const say = (label: string) => { reply("嗯"); const sessionId = createOrGetSession(him.id).id; pushChatMessage({ sessionId, role: "user", content: "", mediaType: "audio", mediaData: { label } }); return reply(null, {}, sessionId).mediaType; };
  assert.equal(say("傳語音給我聽"), "audio");
  assert.equal(say("語音訊息"), undefined);
  assert.equal(say("別傳語音"), undefined);
});

test("小手機和微信助手用同一段判斷", () => {
  const block = (file: string) => { const text = readFileSync(file, "utf8").replace(/\r\n/g, "\n"); return text.slice(text.indexOf("// <voice-intent>"), text.indexOf("// </voice-intent>")); };
  const app = block("lib/voice-sometimes.ts");
  assert.ok(app.length > 500);
  assert.equal(block("tools/weixin-local-assistant/assistant-core.mjs"), app);
  const off = { promptContext: { voiceOnHisOwn: false } };
  for (const words of [...NOT_ASKS, ...ASKS]) assert.equal(guardVoiceReply(off, TAG, [words]) === TAG, asksForVoice([words]), words);
  assert.notEqual(guardVoiceReply(off, TAG, ["傳語音給我聽", "不要傳語音"]), TAG);
});

/** reply：模型回的字；indexRead：收訊後第幾次讀索引時雲端怎樣（"503"＝讀不到，布林＝開關改成這樣） */
type Cloud = { reply?: string; indexRead?: (n: number) => "503" | boolean | undefined };
/** 記憶體裡的假雲端：跑完整的 pollOnce。duringPoll 是收訊那段時間裡小手機做的事 */
async function weixinRound(botId: string, before: boolean, after: boolean, words = "在嗎", cloud: Cloud = {}) {
  const realFetch = globalThis.fetch, files = new Map<string, string>(), calls: string[] = [], sent: string[] = [];
  const pack = (voiceOnHisOwn: boolean, updatedAt: string) => {
    files.set(`rt-${botId}.json`, JSON.stringify({ bot: { id: botId, botToken: "token" }, character: { id: "c", name: "角色" }, session: { id: "s" }, apiConfig: { apiKey: "k", baseUrl: "https://llm.local/v1", defaultModel: "m" }, voiceConfig: { enableTTS: true, provider: "OpenAI", apiKey: "k", baseUrl: "https://tts.local/v1" }, promptContext: { voiceOnHisOwn, mediaReply: true, promptTemplate: { beforeMessages: [{ role: "system", content: "角色" }], afterMessages: [] } } }));
    files.set("index", JSON.stringify({ packages: [{ botId, characterId: "c", path: `rt-${botId}.json`, updatedAt }] }));
  };
  pack(before, "1");
  let polled = false, reads = 0;
  globalThis.fetch = (async (url: unknown, init?: { method?: string; body?: string }) => {
    const at = String(url), json = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
    if (at.startsWith("https://tts.local")) { calls.push("tts"); return new Response(new Uint8Array([1, 2, 3])); }
    if (at.startsWith("https://llm.local")) return json({ choices: [{ message: { content: cloud.reply ?? TAG } }] });
    if (at.includes("getupdates")) { polled = true; pack(after, "2"); return json({ msgs: [{ message_id: `${botId}-1`, from_user_id: "u", context_token: "t", item_list: [{ type: 1, text_item: { text: words } }] }] }); }
    if (at.includes("/ilink/")) { sent.push(String(init?.body)); return json(at.includes("getuploadurl") ? { upload_param: "p" } : {}); }
    if (at.includes("/object/list/")) { const prefix = JSON.parse(String(init?.body)).prefix as string; return json([...files.keys()].filter(key => key.startsWith(prefix)).map(key => ({ name: key.slice(prefix.length) }))); }
    const key = at.split("/object/")[1]?.replace(/^[^/]+\//, "");
    if (key !== undefined) {
      if (polled && key.endsWith("index.json") && !key.includes("messages") && init?.method !== "POST") {
        reads += 1;
        const now = cloud.indexRead?.(reads);
        if (now === "503") return new Response("", { status: 503 });
        if (now !== undefined) pack(now, `r${reads}`);
      }
      const name = key.endsWith("index.json") && !key.includes("messages") ? "index" : key;
      if (init?.method === "POST") { files.set(name, String(init.body)); return json({}); }
      return files.has(name) ? new Response(files.get(name)) : new Response("", { status: 404 });
    }
    if (at.includes("cdn")) return new Response("", { status: 200, headers: { "x-encrypted-param": "p" } });
    return json([]);
  }) as typeof fetch;
  try {
    await pollOnce({ SUPABASE_URL: "https://fake.local", SUPABASE_SERVICE_ROLE_KEY: "k" }, botId, { debug: true });
    const stored = [...files].filter(([key]) => key.includes("reply_")).map(([, body]) => JSON.parse(body).content as string);
    const texts = sent.flatMap(body => (JSON.parse(body).msg?.item_list ?? []).flatMap((item: { text_item?: { text: string } }) => item.text_item ? [item.text_item.text] : []));
    return { tts: calls.length, sent: sent.join("\n"), stored, texts };
  } finally { globalThis.fetch = realFetch; }
}

test("微信長輪詢期間切掉開關：不打語音合成、送出和存回的都是打字", async () => {
  const realLog = console.log; console.log = () => {};
  try {
    const off = await weixinRound("same-off", true, false);
    assert.equal(off.tts, 0);
    assert.deepEqual(off.stored, ["晚安"]);
    assert.ok(off.sent.includes("晚安") && !off.sent.includes("語音條"));
    const on = await weixinRound("same-on", true, true);
    assert.equal(on.tts, 1, "陽性對照");
    assert.deepEqual(on.stored, [TAG]);
    assert.equal((await weixinRound("turned-on", false, true)).tts, 1, "中途打開也照最新的");
    assert.equal((await weixinRound("asked", true, false, "傳語音給我聽")).tts, 1, "她開口要照傳");
  } finally { console.log = realLog; }
});

test("雲端讀包失敗：她明說要語音也不合成，送打字", async () => {
  const realLog = console.log, realWarn = console.warn; console.log = console.warn = () => {};
  try {
    const down = await weixinRound("down", true, true, "傳語音給我聽", { indexRead: () => "503" });
    assert.equal(down.tts, 0);
    assert.ok(down.sent.includes("晚安") && !down.sent.includes("語音條"));
    assert.deepEqual(down.stored, ["晚安"]);
    const back = await weixinRound("back", true, true, "傳語音給我聽", { indexRead: n => n === 1 ? "503" : undefined });
    assert.equal(back.tts, 0);
    assert.deepEqual(back.stored, ["晚安"], "合成前讀不到、之後恢復：存的還是打字");
  } finally { console.log = realLog; console.warn = realWarn; }
});

test("兩條之間切開關：存回的照每一條實際送出的", async () => {
  const realLog = console.log; console.log = () => {};
  try {
    const two = "[語音條:早安]\n\n[語音條:晚安]";
    const off = await weixinRound("mid-off", true, true, "在嗎", { reply: two, indexRead: n => n === 2 ? false : undefined });
    assert.equal(off.tts, 1);
    assert.deepEqual(off.stored, ["[語音條:早安]\n\n晚安"]);
    const on = await weixinRound("mid-on", false, false, "在嗎", { reply: two, indexRead: n => n === 2 ? true : undefined });
    assert.equal(on.tts, 1);
    assert.deepEqual(on.stored, ["早安\n\n[語音條:晚安]"]);
    const same = await weixinRound("mid-same", true, true, "在嗎", { reply: "[語音條:晚安]\n\n[語音條:晚安]", indexRead: n => n === 2 ? false : undefined });
    assert.deepEqual(same.stored, ["[語音條:晚安]\n\n晚安"], "兩條字一樣也照順序");
  } finally { console.log = realLog; }
});

test("改打字送出的字和存回雲端的完全一樣：不露語氣標記、雙語不漏譯文", async () => {
  const realLog = console.log, realWarn = console.warn; console.log = console.warn = () => {};
  try {
    for (const [name, tag, expected] of [
      ["tone", "[語音條:{輕聲}晚安]", "晚安"],
      ["bilingual", "[語音條:Good night|晚安]", "Good night|晚安"],
      ["both", "[語音條:{輕聲}Good night|晚安]", "Good night|晚安"],
    ]) {
      // 關掉開關、雲端讀不到：兩種退回打字都要一樣
      const off = await weixinRound(`same-${name}-off`, true, false, "在嗎", { reply: tag });
      const down = await weixinRound(`same-${name}-down`, true, true, "在嗎", { reply: tag, indexRead: () => "503" });
      for (const round of [off, down]) {
        assert.equal(round.tts, 0);
        assert.deepEqual(round.texts, [expected]);
        assert.deepEqual(round.stored, round.texts);
      }
    }
  } finally { console.log = realLog; console.warn = realWarn; }
});
