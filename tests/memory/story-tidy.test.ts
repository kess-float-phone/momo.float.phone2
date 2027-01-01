// 劇情、私聊線下、群聊線下送給模型的規則整理：每條禁止都還在、同一件事只講一次、跟文風重複時留文風那句、文風關掉或改過時外面照送。
// 內建文風和每輪那段逐句還在，由 slim-offline-story.test.ts 對。
// 對照表 fixtures/story-tidy-map.json 跟 docs/qa/prompt-tidy/story-offline.md 是同一份。真的組出整包來看，不打真的 API。
import { newChar, put } from "./helpers/memory-kit";
import test, { afterEach, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as chat from "../../lib/chat-storage";
import * as settings from "../../lib/settings-storage";
import * as storage from "../../lib/story-storage";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { previewStoryPromptPayload } from "../../lib/story-engine";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { houseProse, PROSE_DEFAULTS, saveProse } from "../../lib/house-prose";
import { NOT_FOR_USER_RULE, OFFLINE_PERSON_RULES } from "../../lib/chat-offline-bridge";
import { tidyOfflineMessages, tidyStoryMessages } from "../../lib/prompt-once";
import { storyLengthRule } from "../../lib/length-limits";

type Any = any;
type Kind = "私聊線下" | "群聊線下" | "圍觀" | "劇情" | "劇情多人";
type Step = "開場" | "繼續" | "送出";
const KINDS: Kind[] = ["私聊線下", "群聊線下", "圍觀", "劇情", "劇情多人"], STEPS: Step[] = ["開場", "繼續", "送出"], STYLES = ["inner", "action"] as const;
const times = (text: string, part: string) => text.split(part).length - 1;
let id = "", other = "", sid = "";
before(async () => {
  ({ id, sid } = newChar({ name: "周遠", persona: "修船的人。話少。", personality: "嘴硬心軟。" })); other = `${id}b`;
  const him = loadCharacters().find(item => item.id === id)!;
  saveCharacters([him, { ...him, id: other, name: "林澄", persona: "開麵攤。" }]);
  settings.saveUserIdentities([{ id: "me", name: "小滿", gender: "女" } as Any]);
  settings.saveBindingConfig({ ...settings.loadBindingConfig(), globalDefaults: { apiConfigId: "api1", userIdentityId: "me" } });
  await put(id, "m1", "小滿把圍巾忘在碼頭", { importance: 0.6, keywords: ["碼頭", "圍巾"] } as Any);
});
const reset = () => { const { houseProse: _off, houseProseText: _text, ...rest } = chat.loadChatAppSettings(); chat.saveChatAppSettings(rest); };
afterEach(reset);
const off = () => chat.saveChatAppSettings({ ...chat.loadChatAppSettings(), houseProse: false });

/** 真正送出的整包，只留 App 寫的（她寫的和前文不算） */
async function pack(kind: Kind, step: Step = "繼續", style: "inner" | "action" = "inner"): Promise<string> {
  const base = { unreadCount: 0, isPinned: false, updatedAt: "", offlineStyle: style };
  const solo = { ...base, id: sid, contactId: id, isGroup: false }, group = { ...base, id: `g${kind}`, contactId: `group:g${kind}`, isGroup: true, groupName: "河堤小隊", participantIds: [id, other], isSpectator: kind === "圍觀" };
  chat.saveChatSessions([solo, group] as Any);
  const said = ["我走到碼頭找圍巾", "<content>周遠把傘收起來，靠在門邊。\n\n「進來吧。」他說。</content>\n<summary>躲雨。</summary>", step === "繼續" ? "繼續" : "我把濕圍巾遞給他"].slice(0, step === "開場" ? 1 : 3);
  const talk = said.map((content, i) => ({ id: `t${i}`, sessionId: solo.id, role: i % 2 ? "assistant" : "user", content, status: "sent", createdAt: new Date(Date.now() - (9 - i) * 60_000).toISOString() }));
  let messages: Any[];
  if (kind === "私聊線下") messages = (await buildChatPromptMessages(solo as Any, talk as Any, { appTags: ["chat", "offline"], noLiveLocation: true } as Any)).llmMessages;
  else if (kind === "群聊線下" || kind === "圍觀") messages = (await previewGroupPromptRequestSnapshot(group as Any, talk as Any, { appTags: ["group_chat", "offline", ...(kind === "圍觀" ? ["spectator"] : [])] } as Any)).messages as Any[];
  else {
    const cast = kind === "劇情多人" ? [id, other] : [id];
    const session = storage.createOrGetStorySession(id, { ownerType: cast.length > 1 ? "group" : "single", ownerId: cast.length > 1 ? "duo" : id, participantIds: cast } as Any);
    storage.updateStorySession(session.id, { participantIds: cast, settings: { activeProseStyleSchemeId: `style-novel-${style}` } } as Any);
    messages = (await previewStoryPromptPayload(id, talk.map(m => ({ id: m.id, sessionId: session.id, role: m.role, rawContent: m.content, createdAt: m.createdAt })) as Any)).messages as Any[];
  }
  return messages.filter(m => m.role === "system").map(m => String(m.content)).join("\n\n");
}
const each = async (kinds: Kind[], run: (text: string, name: string, kind: Kind, step: Step, style: "inner" | "action") => void) => {
  for (const kind of kinds) for (const step of STEPS) for (const style of STYLES) run(await pack(kind, step, style), `${kind}・${style}・${step}`, kind, step, style);
};
const OFFLINE: Kind[] = ["私聊線下", "群聊線下"], STORY: Kind[] = ["劇情", "劇情多人"];

/** 每輪那段：內建文風整份有送時，禁止那條縮成「照上面的」 */
type Row = { when: string; old: string; to: string; keys: string[] };
const rows = JSON.parse(readFileSync(new URL("./fixtures/story-tidy-map.json", import.meta.url), "utf8")) as Row[];
test("原本每一條都有去處：對照表的關鍵字真的在送出去的整包裡", async () => {
  const main: Kind[] = [...OFFLINE, ...STORY];
  const of = async (kinds: Kind[], steps = STEPS, looks: readonly ("inner" | "action")[] = STYLES) => { const out: string[] = []; for (const kind of kinds) for (const step of steps) for (const style of looks) out.push(await pack(kind, step, style)); return out; };
  const texts: Record<string, () => Promise<string[]>> = {
    都有: () => of(main), 繼續: () => of(main, ["繼續"]), 送出: () => of(main, ["送出"]), 線下: () => of(OFFLINE), 線下內心: () => of(OFFLINE, STEPS, ["inner"]), 私聊線下: () => of(["私聊線下"]), 群聊線下: () => of(["群聊線下", "圍觀"]), 圍觀: () => of(["圍觀"]),
    劇情: () => of(["劇情"]), 劇情多人: () => of(["劇情多人"]), 關文風: () => { off(); return of(main); }, 關文風劇情: () => { off(); return of(["劇情"]); }, 關文風線下: () => { off(); return of(["私聊線下"]); },
  };
  assert.ok(rows.length > 45);
  for (const when of new Set(rows.map(row => row.when))) {
    reset();
    const sent = await texts[when]();
    for (const { old, keys } of rows.filter(row => row.when === when)) for (const key of keys) for (const text of sent) assert.ok(text.includes(key), `${when}：${old.slice(0, 24)} 少了「${key}」`);
  }
});

/** 同一件事的各種說法，扣掉內建文風那幾段（那邊一字不動），外面最多講一次 */
const ONCE: Record<string, RegExp> = {
  不代寫她: /禁止替小滿(?:寫|編)台詞/g, 替她決定: /替小滿[^。\n]{0,12}決定|代替使用者決定/g, 沒說沒做: /沒說、沒做、沒遇到/g, 只照她實際寫的: /只照小滿實際寫的|只採用小滿明寫的/g,
  第三人稱: /第三人稱(?:敘事|寫周遠|寫每個角色)|固定用第三人稱/g, 只當口吻參考: /只當說話口吻參考/g, 稱呼: /對白裡當面叫小滿/g, 段落分明: /段落分明/g, 四到七句: /4–7 句/g, 起點不是上限: /不是上限/g, 不硬湊: /不硬湊字數/g, 提早收尾: /不用提早收尾/g,
  寫到她回應就停: /寫到需要小滿回應|等小滿回應|可以接話或行動/g, 先寫足: /寫足這一段|這一段寫足/g, 補台詞: /不替小滿補台詞/g, 換句話: /描寫換句話/g, 起筆: /從角色的新反應/g, 說明文字: /以下是劇情回覆/g, 短訊息: /手機短訊息|一行一條的即時訊息/g,
  不平均出場: /平均出場|平均分配/g, 不硬寫: /硬寫/g, 逐個: /逐個安排|逐個交代/g, 不該知道: /不應知道|只想得到自己知道/g, 停在手機: /拿訊息代替見面/g, 旁白解釋情緒: /旁白替他們?解釋/g,
};
test("同一件事整包只講一次：私聊線下、群聊線下、圍觀群、劇情、多人劇情，內心動作，開場、繼續、送出", async () => {
  for (const change of [() => {}, off]) {
    reset(); change();
    await each(KINDS, (text, name, kind) => {
      const outside = text.replace(houseProse("story") || "\u0000", "").replace(houseProse("story", [], { noThoughts: true }) || "\u0000", "");
      for (const [what, rx] of Object.entries(ONCE)) {
        // 選的寫法（內心、動作）是負責人定稿，跟別處重複也照字送，不裁
        const said = outside.replace(/^- \*\*(?:內心|動作)\*\*：.*$|^正文文風方案【.*$/gm, "").match(rx) ?? [];
        assert.ok(said.length <= 1, `${name}：${what} 出現 ${said.length} 次 ${said.join("／")}`);
      }
    });
  }
});

test("跟文風重複的：文風有送就留那邊；關掉、清空、只改那一段，外面那句照送", async () => {
  const pairs: Array<[Kind, string, RegExp]> = [
    ["私聊線下", "開頭從他的新反應", /開頭從角色的新反應、動作或直接回話切進去/], ["私聊線下", "重要的地方寫細，過場", /把字數留給重要的地方寫細/],
    ["群聊線下", "這類需要使用者回應的時刻，寫到那裡就停", /寫到需要小滿回應的地方就停/], ["群聊線下", "禁止寫他不可能知道的事", /不要讓角色知道自己不應知道的資訊/],
    ["劇情", "禁止寫他不可能知道的事", /只能照自己看到、聽到、被告知的事行動/], ["劇情", "一次道歉就解開", /禁止一次道歉就全部沒事/], ["劇情", "第一次見面、第一次知道某件事", /這類第一次只有一次/],
  ];
  const section = (mark: string) => (PROSE_DEFAULTS.common.includes(mark) ? "common" : "fiction") as "common" | "fiction";
  for (const [kind, mark, outside] of pairs) {
    reset(); let text = await pack(kind);
    assert.ok(text.includes(mark) && !outside.test(text), `${kind} ${mark}：留文風那句`);
    const at = section(mark), cut = PROSE_DEFAULTS[at].split("\n").filter(line => !line.includes(mark)).join("\n");
    for (const [name, change] of [["關掉", off], ["清空", () => { saveProse("common", ""); saveProse("fiction", ""); }], ["她刪了那一行", () => saveProse(at, cut)], ["她改了那一行", () => saveProse(at, PROSE_DEFAULTS[at].replace(mark, `${mark.slice(0, 2)}（我改的）${mark.slice(2)}`))]] as Array<[string, () => void]>) {
      reset(); change(); text = await pack(kind);
      assert.match(text, outside, `${kind} ${mark}：${name}，外面照送`);
      if (name === "她改了那一行") assert.ok(text.includes("（我改的）"));
    }
  }
});

test("禁止替她決定或說話：文風關掉、清空、改過，線下和劇情每一步都還有一條；她改過格式、合併不了時，字數那句照送", async () => {
  for (const change of [() => {}, off, () => { saveProse("common", ""); saveProse("fiction", ""); }]) {
    reset(); change();
    await each(KINDS.filter(kind => kind !== "圍觀"), (text, name) => assert.match(text, /禁止替小滿(?:寫|編)台詞、動作/, name));
    await each(["劇情", "劇情多人"], (text, name) => assert.match(text, /禁止替小滿寫台詞、動作、表情、想法或決定|禁止替小滿決定或說話|禁止代寫使用者的想法、決定和沒說過的話/, name));
  }
  // 包裡沒有那條完整的「不代寫」：字數那句一個字都不拿
  const line = storyLengthRule(800, 1500, "小滿"), bare = [{ role: "system", content: `### 這一輪的寫法（劇情）\n${line}` }];
  tidyStoryMessages(bare as never, { char: "周遠", user: "小滿" }); assert.match(bare[0].content, /禁止替小滿決定或說話/);
});

test("她改過格式的行原樣留著，每輪那段也照舊；別人的字、對話紀錄不碰", () => {
  const names = { char: "周遠", user: "小滿" }, fill = (text: string) => text.split("{{char}}").join("周遠").split("{{user}}").join("小滿");
  const turn = ["### 這一輪的寫法（線下）", "- 第三人稱敘事：周遠用名字或他／她，不寫成「我」；小滿用名字。", "- 小滿的言行只照小滿實際寫的，禁止編小滿沒說、沒做、沒遇到的事；打電話、傳訊息過去，寫到等小滿接或回就停；開頭從角色的新反應、動作或直接回話切進去，禁止重播小滿剛做的動作、剛說的話，內心戲也禁止再翻譯一遍。"].join("\n");
  const mine = `<chat_offline_format>\n${fill(OFFLINE_PERSON_RULES[0])}我加的。\n${fill(NOT_FOR_USER_RULE)}還有我加的。\n</chat_offline_format>`;
  const history = { role: "system", content: fill(NOT_FOR_USER_RULE), _debugMeta: { _fromHistory: true } }, user = { role: "user", content: fill(NOT_FOR_USER_RULE) };
  const messages = [{ role: "system", content: mine }, history, user, { role: "system", content: turn }];
  tidyOfflineMessages(messages as never, names);
  assert.equal(messages[0].content, mine); assert.equal(messages[1].content, fill(NOT_FOR_USER_RULE)); assert.equal(messages[2].content, fill(NOT_FOR_USER_RULE));
  assert.match(messages[3].content, /小滿的言行只照小滿實際寫的，禁止編小滿沒說/);
  // 不是線下就完全不動
  const online = [{ role: "system", content: fill(NOT_FOR_USER_RULE) }]; tidyOfflineMessages(online as never, names); assert.equal(online[0].content, fill(NOT_FOR_USER_RULE));
});

test("原本打架的：圍觀群不送她在場才用得到的；劇情欄位數、人稱、多人寫誰；沒填名字也一樣整理", async () => {
  await each(["圍觀"], (text, name) => { assert.doesNotMatch(text, /分清小滿說的和寫的|當面叫小滿|寫到需要小滿回應|以 小滿 為中心|根據 小滿 的輸入/, name); assert.match(text, /小滿不在場：禁止寫小滿出現/); });
  await each(STORY, (text, name, kind) => {
    assert.doesNotMatch(text, /整段與前文都不換人稱|必須輸出兩個 XML 欄位：/, name);
    assert.equal(/只寫在場的角色和配角的話/.test(text), kind === "劇情多人", name);
  });
  settings.saveUserIdentities([]);
  try {
    const text = await pack("私聊線下");
    assert.equal((text.match(/禁止替[^\s，。]{1,4}寫台詞/g) ?? []).length, 1); assert.equal((text.match(/只當說話口吻參考/g) ?? []).length, 1);
  } finally { settings.saveUserIdentities([{ id: "me", name: "小滿", gender: "女" } as Any]); }
});
