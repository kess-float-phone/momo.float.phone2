// 提示詞盤點（日記、時光信、查手機、小紅書、脆，以及群通話與群聊線下的示例、群成員的目標與心情）：
// 用同一套她的假資料跑真正的組裝入口，檢查角色拿得到角色卡、世界書、記憶、最近的私聊、她的資料、關係與日程。
// 結果摘要見 docs/prompt-audit.md。
import "./helpers/env";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import "./helpers/fake-idb";
import { XIA, herHistory, installFakeNetwork, setupHer, textOf, type Captured } from "./helpers/her-setup";
import type { LLMMessage } from "../../lib/llm-prompt-assembler";
import { previewDiaryEntryPromptPayload } from "../../lib/diary-entry-engine";
import { buildCheckPhoneRelationLines, previewCheckPhonePromptPayload } from "../../lib/checkphone-engine";
import { previewXiaohongshuPromptPayload } from "../../lib/xiaohongshu-engine";
import { writeFutureLetter } from "../../lib/future-letters";
import { generateThreadsReply } from "../../lib/threads-reply-engine";
import { pushChatMessage } from "../../lib/chat-storage";
import { previewGroupPromptPayload } from "../../lib/group-chat-engine";
import { buildMemberDriveLine } from "../../lib/group-now";
import { kvSet } from "../../lib/kv-db";
import { MOOD_TRACK_KEY } from "../../lib/mood-tracker";
import {
  adaptPresetFactoryText,
  GROUP_OFFLINE_EXAMPLE,
  GROUP_VIDEO_CALL_EXAMPLE,
  GROUP_VOICE_CALL_EXAMPLE,
} from "../../lib/preset-factory-compat";
import { createBuiltinPreset } from "../../lib/builtin-preset";

const NOW = Date.now();
const sink: Captured[] = [];
let env: Awaited<ReturnType<typeof setupHer>>;
const all = (msgs: LLMMessage[]) => msgs.map(textOf).join("\n");

before(async () => {
  installFakeNetwork(sink);
  env = await setupHer(NOW);
  for (const m of herHistory(env.priv.id, NOW).slice(-30)) {
    pushChatMessage({ sessionId: env.priv.id, role: m.role as "user" | "assistant", content: String(m.content) } as never);
  }
});

// ── 日記 ──

test("日記：帶本週日程與自己的目標（以前沒帶，日記會自己編一天）；角色卡、世界書、記憶、最近私聊、她的資料、關係照舊", async () => {
  const text = all((await previewDiaryEntryPromptPayload(XIA, [])).messages);
  assert.ok(text.includes("艦隊會議"), "日程");
  assert.ok(text.includes("### 自己的近況") && text.includes("讓艦隊平安回到母港"), "目標");
  for (const s of ["【角色】夏以晝", "【世界觀】", "【核心】小美怕打雷", "豚骨拉麵", "我起床了", "怕打雷，愛吃拉麵", "曖昧", "不能實際見面"]) assert.ok(text.includes(s), s);
});

// ── 時光信 ──

test("時光信：帶她的資料、世界書、核心與想起的記憶，叫她的名字，不准編沒發生過的事", async () => {
  sink.length = 0;
  await writeFutureLetter(XIA, "期末考加油");
  const text = all(sink[0].messages);
  for (const s of ["小美的資料", "怕打雷，愛吃拉麵", "【世界觀】", "你對小美的核心記憶", "【核心】小美是夏以晝最在意的人", "相關記憶", "考完要用語音陪她慶祝", "不要編造沒發生過、和記憶矛盾的共同經歷", "最近的對話", "小美想跟你說的話：期末考加油"]) {
    assert.ok(text.includes(s), s);
  }
  assert.ok(text.includes("今天（小美那邊）是"));
});

// ── 脆 ──

test("脆：沒另綁身分也叫她的名字（以前叫「使用者」），帶世界書與最近的私聊", async () => {
  sink.length = 0;
  await generateThreadsReply({ id: "p1", text: "期末考前睡不著" } as never, XIA, []);
  const system = textOf(sink[0].messages[0]);
  assert.match(system, /回覆小美在脆（Threads）上發的一篇貼文/);
  for (const s of ["【小美的資料】", "【世界設定（參考）】", "【最近的私聊】", "小美：我起床了", "【你對小美的核心記憶】"]) assert.ok(system.includes(s), s);
  assert.equal(textOf(sink[0].messages[1]).split("\n")[0], "小美的貼文：");
});

// ── 查手機 ──

test("查手機：時間錨點後面寫關係與能不能見面（曖昧、不能見面的角色相簿裡不該有兩人出遊）", async () => {
  const text = all((await previewCheckPhonePromptPayload(XIA, "notes")).messages);
  assert.ok(text.includes("[你們的關係]"));
  assert.match(text, /你和小美的關係：曖昧；隔著平行世界的遠距離。手機裡和小美有關的內容照這個關係。/);
  assert.match(text, /你們能不能見面：不能實際見面.*照片、行程、紀錄要符合這點/);
  assert.ok(text.includes("艦隊會議") && text.includes("【世界觀】") && text.includes("【核心】"));
  // 沒設關係、可以見面的角色不寫
  assert.deepEqual(buildCheckPhoneRelationLines("c_0", "小美"), []);
});

// ── 小紅書 ──

test("小紅書角色：帶本週日程與現實世界段（關係、能不能見面），跟朋友圈發文一致", async () => {
  const text = all((await previewXiaohongshuPromptPayload(XIA, "activity", [])).messages);
  assert.ok(text.includes("艦隊會議"));
  assert.ok(text.includes("### 現實世界") && text.includes("你和小美的關係：曖昧"));
  assert.ok(text.includes("【世界觀】") && text.includes("【核心】"));
});

// ── 群聊：成員的目標與心情 ──

test("群聊：每位成員自己的區塊多一行目標與心情，別的成員區塊沒有", async () => {
  kvSet(MOOD_TRACK_KEY, JSON.stringify({ [XIA]: { enabled: true, baseline: -1, cooling: true, updatedAt: Date.now() } }));
  const msgs = (await previewGroupPromptPayload(env.group as never, herHistory(env.group.id, NOW).slice(-20) as never)).messages;
  const text = all(msgs);
  const line = buildMemberDriveLine(XIA);
  assert.equal(line, "【目標與心情】自己的目標（長期：讓艦隊平安回到母港；短期：這週把新兵訓練報告寫完）；這陣子的心情基調：有點悶，覺得對方最近有點冷淡。聊得順時可以主動提目標的進度和想法，說過的有新進展才再提；心情照人設決定要不要表現出來，禁止報告。");
  assert.equal(text.split(line).length - 1, 1, "只出現一次");
  const block = msgs.map(textOf).find(t => t.includes(line))!;
  const own = block.slice(block.lastIndexOf('<member name="', block.indexOf(line)), block.indexOf("</member>", block.indexOf(line)));
  assert.ok(own.startsWith('<member name="夏以晝">'), own.slice(0, 30));
  assert.equal(buildMemberDriveLine("c_0"), "", "沒設目標、沒開心情的成員不寫");
  kvSet(MOOD_TRACK_KEY, JSON.stringify({ [XIA]: { enabled: true, baseline: 2, updatedAt: Date.now() - 13 * 3_600_000 } }));
  assert.ok(!buildMemberDriveLine(XIA).includes("心情基調"), "心情太久沒更新不寫（跟私聊同一個判斷）");
  kvSet(MOOD_TRACK_KEY, "{}");
});

// ── 群通話、群聊線下示例：名字改 A、B ──

const factory = (id: string) => createBuiltinPreset().prompts.find(p => p.identifier === id)!.content;
const LEGACY_VOICE = [
  "## 正確示例",
  "[蕭齊]: 今天怎麼想起來給群裡打電話啦~怎麼了，是不是想我們了？",
  "",
  "[白羽]: 你別一上來就這麼會接話啊。",
  "",
  "[蕭齊]: 行，那我收斂一點，你先說。",
  "",
  "## 錯誤示例",
  "[蕭齊]: 今天怎麼想起來給群裡打電話啦~\\n怎麼了，是不是想我們了？",
].join("\n");
const LEGACY_VIDEO = LEGACY_VOICE
  .replace(/打電話/g, "打影片")
  .replace("你別一上來就這麼會接話啊。", "你這問題問得太快了，先讓她說完嘛。")
  .replace("行，那我收斂一點，你先說。", "好，那我先閉嘴兩秒。");
const LEGACY_OFFLINE = [
  "## 輸出示例",
  "<content>走廊盡頭的燈閃了一下，白羽先停住腳步，像是終於忍不住，把剛才在群裡壓下去的那句話低聲問了出來。蕭齊原本跟在後面，聽見這句後只是抬了抬眼，沒有立刻插話。氣氛一下子安靜下來，注意力自然落回了{{user}}身上。</content>",
  "<{{offlineSummaryTag}}>白羽線上下追問群裡未說透的話題，蕭齊暫時旁觀，氣氛變得緊張。</{{offlineSummaryTag}}>",
].join("\n");

test("群語音、群視訊、群聊線下：舊出廠示例換成 A、B 並註明照實際成員名；改過的不動", () => {
  const wrap = (tag: string, body: string) => `<${tag}>\n## 輸出格式\n- 每個發言塊必須以 [角色名]: 開頭\n\n${body}\n</${tag}>`;
  assert.equal(adaptPresetFactoryText(wrap("group_voice_call_format", LEGACY_VOICE)), wrap("group_voice_call_format", GROUP_VOICE_CALL_EXAMPLE));
  assert.equal(adaptPresetFactoryText(wrap("group_video_call_format", LEGACY_VIDEO)), wrap("group_video_call_format", GROUP_VIDEO_CALL_EXAMPLE));
  assert.equal(adaptPresetFactoryText(wrap("group_chat_offline_format", LEGACY_OFFLINE)), wrap("group_chat_offline_format", GROUP_OFFLINE_EXAMPLE));
  for (const ex of [GROUP_VOICE_CALL_EXAMPLE, GROUP_VIDEO_CALL_EXAMPLE, GROUP_OFFLINE_EXAMPLE]) {
    assert.ok(ex.includes("以下名字僅為格式示意，請用實際成員名"));
    assert.ok(!/蕭齊|白羽|Lucas/.test(ex));
  }
  // 她改過一個字：整段對不上，原樣保留
  const edited = LEGACY_VOICE.replace("你先說", "妳先說");
  assert.equal(adaptPresetFactoryText(edited), edited);
  // 新出廠原文：不再有群外的名字，也不會被再換一次
  for (const id of ["group_voice_call_format", "group_video_call_format", "group_chat_offline_format"]) {
    const fresh = factory(id);
    assert.ok(!/蕭齊|白羽|Lucas/.test(fresh), id);
    assert.equal(adaptPresetFactoryText(fresh), fresh, id);
  }
  assert.ok(factory("group_voice_call_format").includes(GROUP_VOICE_CALL_EXAMPLE));
  assert.ok(factory("group_chat_offline_format").includes(GROUP_OFFLINE_EXAMPLE));
});
