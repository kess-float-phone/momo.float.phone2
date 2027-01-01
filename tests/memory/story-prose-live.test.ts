// 2026-12-31：線下、劇情的寫法選項換成負責人定稿（tests/memory/style-options.test.ts 逐字鎖住），這裡不再鎖那幾句；五段內建文風和 LONG_TURN_LINES 照舊一字不變，
// 只有選「動作」時念頭那一條少了正面那半句：下面把它換回去，要跟 c2df1102 一字不差。
// 2026-12-31 另一位開發在「只發生一次」那條後面加了「她的安排還沒到」一句：比的時候拿掉那一句，其他照舊一字不差。
// 劇情、線下送出去的文風維持線上 c2df1102 的原樣（負責人比過三段劇情選定的）：整理夢境不能動到，一字都不能變。
// 整包只鎖文風的段落（五段內建文風、每輪那段 LONG_TURN_LINES、劇情選的文風方案）；其他重複的規則可以整理，見 lib/prompt-once.ts 和 docs/qa/prompt-tidy/story-offline.md。
// fixtures/story-prose-live.json 是在 c2df1102 上跑出來的。真的要改劇情或線下的文風，先問過她，再用 UPDATE_STORY_PROSE=1 重寫。
// 2026-12-31：另一位開發要求加的「身高、體重…」那一行也先拿掉再比，其他一字不差。
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { beforeReorder } from "./helpers/prose-order";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import * as bridge from "../../lib/chat-offline-bridge";
import * as chat from "../../lib/chat-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { houseProse, mergeTurnProse, PROSE_DEFAULTS, saveProse, type HouseProseKind } from "../../lib/house-prose";
import { previewStoryPromptPayload } from "../../lib/story-engine";
import { BODY_NUMBERS_RULE } from "../../lib/plain-talk";
import { LONG_TURN_LINES, notYetRule } from "../../lib/writing-habits";

const FILE = new URL("./fixtures/story-prose-live.json", import.meta.url);
const textOf = (messages: ReadonlyArray<{ role?: unknown; content: unknown }>) => messages.map(m => `${String(m.role)}\n${String(m.content)}`).join("\n\n");
/** 從真正送出的整包挑出文風的段落；多一次、少一次都會對不上 */
const proseOf = (text: string) => [...text.matchAll(/【內建文風】[\s\S]*?(?=\n\n)|- 下筆前核對角色設定[\s\S]*?深情的樣板。|正文文風方案【[^\n]*/g)].map(hit => hit[0]).join("\n\n");
const MIND = PROSE_DEFAULTS.fiction.split("\n").find(line => line.startsWith("- 念頭混在"))!, ACTION_MIND = "- 禁止每隔幾句插一段心理分析。禁止接著反省或講道理，禁止拿過去的創傷解釋現在的反應。";
/** 劇情沒選過的現在是「預設」；換回當時的「小說・內心」那一行，其他要一字不差 */
const OLD_INNER = "側重內心：貼近角色寫，寫他心裡真的冒出來的念頭（可以用 *心聲*），用他自己的想法和口氣，禁止旁白替他解釋是什麼情緒；跟動作、場景交錯，不要整段停在獨白裡；動作和神情照常寫，只是比重少一些。";
const withOldScheme = (text: string) => text.replace(/正文文風方案【預設】[^\n]*/, line => line.replace("【預設】", "【小說・內心】") + OLD_INNER);
/** 2027-01-01 要改的兩處用字（docs/qa/prompt-tidy/gemini-0101.md）：換回去再比，其他一字不差 */
const QUIET = /- 角色話少或當下沉默時，對白可以比規定的少，用動作(?:、場景和心情|和場景)把篇幅寫足，禁止為了湊句數逼他開口。\n/g;
const beforeGemini = (text: string) => text.replaceAll("明寫了不同做法，或使用者在對話中直接提出要求時，", "明寫了不同做法時，")
  .replaceAll("下筆前核對角色設定、誰先說了什麼和已經發生的事；", "先在心裡對一次角色設定和已經發生的事再寫；").replace(QUIET, "")
  // 同一天照第三、四份清單改的
  .replaceAll("像台灣出版的小說", "像台灣出版的小說或散文").replaceAll("拆吃入腹", "吞拆入腹").replaceAll("解說心事或動機的旁白", "解說心事的旁白")
  .replaceAll("禁止每隔幾句插一段心理分析。", "禁止每隔幾句插一段心理分析，禁止旁白解釋動機。")
  .replaceAll("靠事情往前走、具體的動作、對白和眼前場景的細節，禁止拿同一種情緒或環境來回寫。", "靠場景、動作、對白、心情和這一刻的變化。");
const reset = () => { const { houseProse: _off, houseProseText: _text, ...rest } = chat.loadChatAppSettings(); chat.saveChatAppSettings(rest); };

test("劇情、線下和其他長文組出來的文風，跟線上 c2df1102 一字不差", async t => {
  const now = Date.parse("2026-12-31T04:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  t.mock.method(Math, "random", () => 0.5);
  const { id, sid } = newChar({ name: "周遠", persona: "修船的人。話少。" });
  const session = chat.loadChatSessions().find(item => item.id === sid)!;
  const talk = ["我走過去", "他收起傘。", "我看著他"].map((content, i) => ({ id: `t${i}`, sessionId: sid, role: i % 2 ? "assistant" : "user", content, status: "sent", createdAt: new Date(now - (9 - i) * 60_000).toISOString() }));
  const names = { charName: "周遠", userName: "小滿", rand: () => 0 };
  const out: Record<string, string> = {};
  const put = (key: string, raw: string) => { const text = beforeGemini(beforeReorder(raw)).replaceAll(notYetRule("使用者"), "").split(`${BODY_NUMBERS_RULE}\n`).join(""); assert.ok(text.length > 0 || /清空|關掉/.test(key), key); out[key] = `${text.length} ${createHash("sha256").update(text.split(id).join("ID").split(sid).join("SID")).digest("hex").slice(0, 24)}`; };
  const states: Array<[string, () => void]> = [
    ["出廠", () => {}], ["關掉", () => chat.saveChatAppSettings({ ...chat.loadChatAppSettings(), houseProse: false })], ["清空", () => { saveProse("common", ""); saveProse("fiction", ""); }],
    ["改過共用", () => saveProse("common", `${PROSE_DEFAULTS.common}\n- 我自己加的。`)], ["改過線下", () => saveProse("fiction", `${PROSE_DEFAULTS.fiction}\n- 我自己加的。`)],
  ];
  try {
    put("出廠五段", Object.values(PROSE_DEFAULTS).join("\n\n")); put("每輪長文", LONG_TURN_LINES.join("\n"));
    for (const [state, change] of states) {
      reset(); change();
      for (const kind of ["story", "base", "first", "diary", "interview", "cocreate"] as HouseProseKind[]) for (const canReply of [true, false]) put(`${state}・內建文風・${kind}・${canReply}`, houseProse(kind, [], { canReply }));
      for (const style of bridge.OFFLINE_STYLES) {
        const own = { ...session, offlineStyle: style }; chat.saveChatSessions(chat.loadChatSessions().map(item => (item.id === sid ? own : item)));
        const sent = proseOf(textOf((await buildChatPromptMessages(own as never, talk as never, { appTags: ["chat", "offline"], noLiveLocation: true } as never)).llmMessages));
        if (style === "action" && !/出廠|改過/.test(state)) { assert.equal(sent.split(ACTION_MIND).length - 1, 0, state); }
        // 四種寫法送的內建文風都一樣，跟當時的「內心」同一個指紋
        const print = sent.split(ACTION_MIND).join(MIND); put(`${state}・線下整包的文風・inner`, print);
      }
      put(`${state}・線下每輪`, bridge.buildOfflineTurnReminder({ ...names, novel: true })); put(`${state}・群聊線下每輪`, bridge.buildOfflineTurnReminder({ ...names, novel: true, group: true }));
      put(`${state}・劇情每輪`, bridge.buildStoryTurnReminder({ ...names, allowInner: true, length: { minChars: 800, maxChars: 1500 } }));
      put(`${state}・劇情整包的文風`, withOldScheme(proseOf(textOf((await previewStoryPromptPayload(id, talk.map(m => ({ id: m.id, sessionId: "st", role: m.role, rawContent: m.content, createdAt: m.createdAt })) as never)).messages))));
    }
  } finally { reset(); }
  if (process.env.UPDATE_STORY_PROSE) writeFileSync(FILE, `${JSON.stringify(out, null, 1)}\n`);
  assert.ok(existsSync(FILE));
  // 沒有重寫存檔：當時的指紋原封不動，只略過已經換成定稿的寫法那幾句，和跟「內心」同一份的「動作」
  const saved = JSON.parse(readFileSync(FILE, "utf8")) as Record<string, string>;
  for (const state of states.map(([name]) => name)) assert.equal(saved[`${state}・線下整包的文風・action`], saved[`${state}・線下整包的文風・inner`]);
  // 2026-12-31 她要求合併重複：線下、劇情整包裡的內建文風和每輪那段合成一份，逐句還在由 slim-offline-story.test.ts 對；沒送內建文風的照舊一字不差
  const folded = (key: string) => /^(?:出廠|改過).*整包的文風/.test(key), keep = (all: Record<string, string>) => Object.fromEntries(Object.entries(all).filter(([key]) => !folded(key) && !/線下寫法・|整包的文風・action/.test(key)));
  assert.deepEqual(keep(out), keep(saved));
});
