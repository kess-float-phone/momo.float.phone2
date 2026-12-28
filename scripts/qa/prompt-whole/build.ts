// 把「他回一則訊息」真的要送出去的整包內容存成檔案：走正式的生成入口，攔在送出前，不連網、不打模型。
// 用法：npx tsx scripts/qa/prompt-whole/build.ts <情況> <誰> <輸出.json>
//   情況：daily（平常私聊）sad（難過）cuddle（撒嬌）group（三人群）offline（私聊線下，私聊剛整理完）
//         offline-late（同樣線下，但私聊最後 60 則還沒整理）
//   誰：zhou（冷淡話少）lin（熱情黏人）；群聊固定三個人都在
import "../../../tests/memory/helpers/memory-kit";
import { writeFileSync } from "node:fs";
import { createCharacter, saveCharacters } from "../../../lib/character-storage";
import { loadBindingConfig, parseWorldBookFromJson, saveApiConfigs, saveBindingConfig, saveUserIdentities, saveWorldBooks } from "../../../lib/settings-storage";
import { createGroupSession, createOrGetSession, loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions, type ChatMessage } from "../../../lib/chat-storage";
import { DEFAULT_MEMORY_CONFIG } from "../../../lib/memory-types";
import { saveMemoryConfig, saveMemoryEntry, setLastSummarizedTimestamp } from "../../../lib/memory-storage";
import { saveCognitionBlock } from "../../../lib/memory-cognition";
import { defaultRealWorldCharacter, defaultRealWorldSettings, saveRealWorldSettings } from "../../../lib/real-world/types";
import { saveCharRoutine } from "../../../lib/char-routine";
import { addCharGoal, loadCharGoals } from "../../../lib/char-goals";
import { upsertCalendarScheduleItem } from "../../../lib/calendar-storage";
import { getWeekStartIso } from "../../../lib/calendar-utils";
import { buildOfflinePromptHistory } from "../../../lib/offline-prompt-builder";
import { generateChatCompletion, generateOfflineChatCompletion } from "../../../lib/chat-engine";
import { generateGroupChatCompletion } from "../../../lib/group-chat-engine";
import { kvSet } from "../../../lib/kv-db";
import * as D from "./data";

/** 不設＝OpenAI 相容；PWC_API=anthropic／google 看原生格式怎麼排（一樣不連網） */
const api = process.env.PWC_API;
const [scene = "daily", who = "zhou", out = "prompt.json"] = process.argv.slice(2);
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** 固定時鐘：週一晚上 9:40；抽籤也固定，重跑一模一樣 */
const RealDate = Date, NOW = RealDate.parse("2026-12-28T21:40:00+08:00");
let tick = 0;
(globalThis as { Date: unknown }).Date = class extends RealDate {
  constructor(...args: unknown[]) { if (args.length) super(...(args as [number])); else super(NOW); }
  static now() { return NOW; }
};
Math.random = () => (tick = (tick * 9301 + 49297) % 233280) / 233280;

const person = (id: string, name: string, persona: string, exampleDialogue?: string) =>
  ({ ...createCharacter({ name, persona, exampleDialogue, avatar: null, tags: [] } as never), id, timeZone: "Asia/Taipei" });
const zhou = person("c_zhou", D.ZHOU, D.ZHOU_PERSONA, D.ZHOU_DIALOGUE), lin = person("c_lin", D.LIN, D.LIN_PERSONA, D.LIN_DIALOGUE), che = person("c_che", D.CHE, D.CHE_PERSONA);
const me = who === "lin" ? lin : zhou;
/** 記憶、世界書寫的是周遠；換人那次把名字換掉，其他完全一樣 */
const named = (text: string) => who === "lin" ? text.replaceAll(D.ZHOU, D.LIN) : text;

async function setup() {
  saveCharacters([zhou, lin, che] as never);
  // 跟新使用者填完 API 一樣：原生工具沒有關、圖片辨識關、其他都是預設
  saveApiConfigs([{ id: "api1", name: "a", provider: api === "anthropic" ? "Anthropic" : api === "google" ? "Google" : "Custom", ...(api ? {} : { baseUrl: "http://llm.test/v1" }), apiKey: "k", defaultModel: "m", enableImageRecognition: false, enableImageGeneration: false } as never]);
  const book = (id: string, name: string, entries: typeof D.BOOK_A) => parseWorldBookFromJson(JSON.stringify({ id, name, description: "", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", entries: entries.map((e, i) => ({ uid: i + 1, key: e.key ?? "", keysecondary: "", content: named(e.content), comment: e.comment, use_regex: false, disable: false, constant: e.constant === true, position: e.position ?? 1, depth: e.depth ?? 4, probability: 100, useProbability: true, role: 0, insertion_order: 10 * (i + 1) })) }), `${name}.json`)!;
  const books = [book("wb_a", "城市", D.BOOK_A), book("wb_b", "他們", D.BOOK_B)];
  saveWorldBooks(books);
  const binding = loadBindingConfig();
  binding.globalDefaults = { ...binding.globalDefaults, apiConfigId: "api1", worldBookIds: books.map(b => b.id) };
  saveBindingConfig(binding);
  saveUserIdentities([{ id: "u1", name: D.USER, bio: D.USER_BIO, gender: "女", age: "27", occupation: "編輯", customSettings: D.USER_CUSTOM } as never]);
  saveMemoryConfig({ ...DEFAULT_MEMORY_CONFIG });

  const world = defaultRealWorldSettings();
  world.user = { city: "臺中市", virtualName: "", timeZone: "Asia/Taipei", rhythm: { mode: "regular", sleepAt: "00:30", wakeAt: "07:30" } };
  world.weatherEnabled = true; world.holidaysEnabled = true;
  const real = (relations: string[], relationNote: string) => ({ ...defaultRealWorldCharacter(), city: "臺中市", worldView: "same" as const, meetMode: "yes" as const, relations, relationNote });
  world.characters.c_zhou = real(["交往"], who === "zhou" || scene === "group" ? "交往一年四個月" : "");
  world.characters.c_lin = real([scene === "group" ? "朋友" : "交往"], scene === "group" ? "" : "交往八個月");
  world.characters.c_che = real(["朋友"], "");
  saveRealWorldSettings(world);
  kvSet("float_real_world_weather_cache_v1", JSON.stringify({ 臺中市: { city: "臺中市", resolvedName: "臺中市", fetchedAt: NOW - 300_000, tempC: 16, feelsC: 14, humidity: 78, text: "小雨", maxC: 19, minC: 14, rainChance: 70, timezone: "Asia/Taipei" } }));

  const wall = new Date(NOW), today = "2026-12-28";
  for (const c of [zhou, lin, che]) {
    const id = c.id, work = c === zhou ? "修復室" : c === lin ? "寵物店" : "電台";
    saveCharRoutine(id, { sleepStart: c === che ? "04:00" : "00:00", sleepEnd: c === che ? "12:00" : "06:50", busy: [{ label: work, start: c === che ? "22:00" : "09:00", end: c === che ? "02:00" : "18:30", days: [] }], regularity: "normal" });
    addCharGoal(id, "long", c === zhou ? "把那批受潮的家書全部修完" : c === lin ? "找到可以養老狗的房子" : "做滿三年節目");
    addCharGoal(id, "short", c === zhou ? "修好家裡的收音機" : c === lin ? "學會做一道不是麵的菜" : "整理聽眾寄來的信");
    for (const [date, startTime, endTime, title, location] of [[today, "09:00", "18:30", `在${work}工作`, work], [today, "19:30", "20:30", "晚餐", "家"], ["2026-12-29", "14:00", "15:00", "見客人", work], ["2026-12-30", "19:00", "21:00", "跟朋友吃飯", "老城區"]])
      upsertCalendarScheduleItem("character", id, getWeekStartIso(wall), { date, startTime, endTime, location, title, source: "manual" } as never);
  }
  // 他自己的事（12/28 才有的功能，舊版沒有這一份就不寫）
  try {
    const { writeCharGoals } = await import("../../../lib/char-goals") as { writeCharGoals?: (id: string, goals: unknown) => void };
    const step = (id: string, date: string, state: string, text: string) => ({ id, date, startTime: "19:00", endTime: "20:00", state, text, itemId: id, itemTitle: "修收音機" });
    writeCharGoals?.(me.id, { ...loadCharGoals(me.id), events: [{ id: "e1", what: who === "lin" ? "找房子" : "修收音機", createdAt: NOW - 6 * DAY, steps: [step("s1", "2026-12-24", "stuck", "少一個電容，先放著"), step("s2", "2026-12-27", "progress", "零件寄到了，聲音出來一點")] }] });
  } catch { /* 舊版沒有 */ }

  const owners = scene === "group" ? [zhou, lin, che] : [me];
  for (const c of owners) {
    const own = (text: string) => text.replaceAll(D.ZHOU, c.name);
    const friend = scene === "group" && c !== zhou;
    for (const [i, content] of (friend ? D.FRIEND_MEMORIES(c.name) : D.CORE_MEMORIES).entries()) await saveMemoryEntry({ id: `core_${c.id}_${i}`, characterId: c.id, sourceApp: "chat", type: "core", content: friend ? content : own(content), importance: 0.9, createdAt: new Date(NOW - (30 + i) * DAY).toISOString(), updatedAt: new Date(NOW - (30 + i) * DAY).toISOString(), metadata: {} } as never);
    const since = new Date(NOW - 9 * DAY).toISOString(), item = (text: string) => ({ text: own(text), manual: false, since });
    await saveCognitionBlock(c.id, "user_now", [item(D.COGNITION[2])]);
    await saveCognitionBlock(c.id, "user_likes", [item(D.COGNITION[0]), item(D.COGNITION[1])]);
    if (!friend) await saveCognitionBlock(c.id, "promises", [item(D.COGNITION[3])]);
    for (const [i, m] of D.LONG_MEMORIES.entries()) {
      const at = new Date(NOW - (3 + i * 1.6) * DAY).toISOString();
      await saveMemoryEntry({ id: `m_${c.id}_${i}`, characterId: c.id, sourceApp: "chat", type: "long_term", category: m.category, content: own(m.content), importance: 0.4 + (i % 5) / 10, createdAt: at, updatedAt: at, metadata: { timeSpan: at } } as never);
    }
  }
}

/** 私聊存進聊天室：他的每一輪第一則帶內心和狀態值，跟平常存的一樣 */
function talk(sessionId: string, count: number, last?: string): ChatMessage[] {
  const lines = D.privateLines(count - (last ? 1 : 0), NOW - (last ? 6 * 60_000 : scene === "group" ? 26 * HOUR : 2 * HOUR));
  let turn = 0;
  lines.forEach((line, i) => {
    const first = !line.user && (i === 0 || lines[i - 1].user);
    pushChatMessage({ sessionId, role: line.user ? "user" : "assistant", content: named(line.text), createdAt: new Date(line.at).toISOString(), ...(first ? { innerMonologue: D.INNER[turn % 3], stateValues: [{ name: "好感度", value: 82 }, { name: "佔有慾", value: 35 }, { name: "焦慮值", value: 20 + (turn++ % 4) * 3 }] } : {}) } as never);
  });
  if (last) pushChatMessage({ sessionId, role: "user", content: last, createdAt: new Date(NOW - 20_000).toISOString() } as never);
  return loadChatMessages(sessionId);
}

const sent: Array<{ url: string; body: unknown }> = [];
(globalThis as { fetch: unknown }).fetch = async (url: string, init?: { body?: string }) => {
  if (!/llm\.test|api\.anthropic\.com|generativelanguage/.test(String(url))) return new Response("{}", { status: 503 });
  sent.push({ url: String(url), body: JSON.parse(init?.body ?? "{}") });
  return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: scene === "group" ? `[${D.ZHOU}]: 去。` : scene.startsWith("offline") ? "<content>好。</content>\n<summary>好。</summary>" : "嗯。" } }] }), { status: 200, headers: { "content-type": "application/json" } });
};

async function main() {
  await setup();
  // 記憶已經整理到最新那則的前一則：真的送出的應該剛好是最近 200 則（加上新的這一則）
  const settled = (messages: ChatMessage[], ids: string[]) => ids.forEach(id => setLastSummarizedTimestamp(id, messages.at(-1)!.createdAt));
  const session = createOrGetSession(me.id);
  const id = session.id;
  if (scene === "group") {
    for (const [i, c] of [lin, che].entries()) { saveChatSessions([...loadChatSessions(), { id: `s_${c.id}`, contactId: c.id, isGroup: false, unreadCount: 0, isPinned: false, updatedAt: "" }] as never); talk(`s_${c.id}`, 30 + i * 10); }
    talk(id, 120);
    const group = createGroupSession("禮拜二吃飯", [zhou.id, lin.id, che.id]);
    const lines = D.groupLines(319, NOW - 4 * 60_000), idOf: Record<string, string> = { [D.ZHOU]: zhou.id, [D.LIN]: lin.id, [D.CHE]: che.id };
    for (const line of lines) pushChatMessage({ sessionId: group.id, role: line.who === "u" ? "user" : "assistant", content: line.text, createdAt: new Date(line.at).toISOString(), ...(line.who === "u" ? {} : { senderCharacterId: idOf[line.who], senderName: line.who }) } as never);
    pushChatMessage({ sessionId: group.id, role: "user", content: D.LATEST.group, createdAt: new Date(NOW - 20_000).toISOString() } as never);
    const messages = loadChatMessages(group.id);
    settled(messages, [zhou.id, lin.id, che.id]);
    // 跟 chat-room.tsx 送出時一樣
    await generateGroupChatCompletion(group, messages, {}, { appTags: undefined, paceMarks: true } as never);
  } else if (scene.startsWith("offline")) {
    const before = talk(id, 320);
    settled(scene === "offline-late" ? before.slice(0, -60) : before, [me.id]);
    const turns = D.OFFLINE_TURNS.map((t, i) => ({ id: `o${i}`, sessionId: id, userContent: t.user, assistantContent: named(t.body), summary: named(t.summary), summaryTag: "summary", rawText: named(`<content>\n${t.body}\n</content>\n<summary>\n${t.summary}\n</summary>`), createdAt: new Date(NOW - (70 - i * 10) * 60_000).toISOString() }));
    const { saveChatOfflineTurns } = await import("../../../lib/chat-offline-storage");
    saveChatOfflineTurns(id, turns);
    await generateOfflineChatCompletion(session, buildOfflinePromptHistory(session, turns, D.LATEST.offline), {});
  } else {
    const messages = talk(id, 320, D.LATEST[scene as "daily"]);
    settled(messages, [me.id]);
    // 昨天有過一點情緒，還沒完全淡掉
    const yesterday = messages.filter((m, i) => m.role === "user" && messages[i + 1]?.role === "assistant" && Date.parse(m.createdAt) < NOW - 10 * HOUR).at(-1)!;
    kvSet("float_feeling_aftermath_v1", JSON.stringify({ [me.id]: [{ after: yesterday.id, at: Date.parse(yesterday.createdAt) + 60_000, feeling: "有點擔心", why: "她說截稿前又要熬夜", weight: 2 }] }));
    await generateChatCompletion(session, messages, { appTags: ["chat", "text"], mayWriteLetter: true, paceMarks: true } as never, {});
  }
}
function save() {
  writeFileSync(out, JSON.stringify({ scene, who, requests: sent.length, url: sent[0]?.url, body: sent[0]?.body, others: sent.slice(1).map(item => item.body) }, null, 1));
  process.stdout.write(`${scene}/${who} 送出 ${sent.length} 次，第一次 ${(sent[0]?.body as { messages?: unknown[] })?.messages?.length ?? "?"} 則\n`);
  process.exit(0);
}
// 原生格式認不得假回覆會丟錯；要看的那包已經攔到了就照存
main().then(save, err => {
  if (sent.length) return save();
  process.stderr.write(`${err?.stack ?? err}\n`); process.exit(1); });
