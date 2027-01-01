// 線上打字群聊、圍觀群的說話規則：同一條禁止只講一次、一條都沒少、沒加新的；有犯才提醒、全群最多三條；線下、自訂 App 不變（通話在 slim-call）。
// 對照表 docs/slim-talk/group.md 跟私聊共用 fixtures/slim-talk-map.json。真的組出整包來看，不打真的 API。
import { newChar } from "./helpers/memory-kit";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as chat from "../../lib/chat-storage";
import * as settings from "../../lib/settings-storage";
import * as alive from "../../lib/chat-alive";
import { previewGroupPromptRequestSnapshot } from "../../lib/group-chat-engine";
import { pickGroupHints, type GroupHint } from "../../lib/group-talk";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { GROUP_LENGTH_RULE } from "../../lib/preset-factory-compat";
import { PLAIN_TALK_RULE } from "../../lib/plain-talk";
import { GROUP_TURN_LINES, PRIVATE_LENGTH_LINE } from "../../lib/private-talk";
import { tidyChatMessages } from "../../lib/prompt-once";
import { TONE_RULE } from "../../lib/tone-rule-text";
import { CHAT_TALK_RULES, CHAT_TURN_LINES } from "../../lib/writing-habits";
import { setVoiceSometimesOn } from "../../lib/voice-sometimes";

type Any = any;
const times = (text: string, part: string) => text.split(part).length - 1;
let id = "", other = "", sid = "";
before(() => {
  ({ id, sid } = newChar({ name: "周遠", persona: "修船的人。話少。", personality: "嘴硬心軟。" })); other = `${id}b`;
  const him = loadCharacters().find(item => item.id === id)!;
  saveCharacters([him, { ...him, id: other, name: "林澄", persona: "開麵攤。" }]);
  for (const who of [id, other]) setVoiceSometimesOn(who, true); // 早就在的人，新角色才預設關
  settings.saveUserIdentities([{ id: "me", name: "小滿", gender: "女" } as Any]);
  settings.saveBindingConfig({ ...settings.loadBindingConfig(), globalDefaults: { apiConfigId: "api1", userIdentityId: "me" } });
});
/** 一輪：她說的，再來是 [誰, 說什麼]；最後一輪還沒人回 */
type Turn = [string, ...Array<["周遠" | "林澄", string]>];
async function sent(turns: Turn[], { kind = "text", watch = false, options = {} }: { kind?: string; watch?: boolean; options?: object } = {}): Promise<string> {
  const base = { unreadCount: 0, isPinned: false, updatedAt: "" };
  const group = { ...base, id: "g1", contactId: "group:g1", isGroup: true, groupName: "河堤小隊", participantIds: [id, other], isSpectator: watch };
  chat.saveChatSessions([{ ...base, id: sid, contactId: id, isGroup: false }, group] as Any);
  const history = turns.flatMap(([hers, ...said], i) => {
    const at = (n: number) => new Date(Date.now() - (turns.length - i) * 5 * 60_000 + n * 1000).toISOString();
    return [{ id: `u${i}`, sessionId: "g1", role: "user", content: hers, status: "sent", createdAt: at(0) },
      ...said.map(([who, content], n) => ({ id: `a${i}${n}`, sessionId: "g1", role: "assistant", content, senderName: who, senderCharacterId: who === "周遠" ? id : other, responseBatchId: `b${i}${who}`, status: "sent", createdAt: at(n + 1) }))];
  });
  const { messages } = await previewGroupPromptRequestSnapshot(group as Any, history as Any, { appTags: ["group_chat", kind, ...(watch ? ["spectator"] : [])], paceMarks: true, ...options } as Any);
  return (messages as Any[]).filter(m => m.role === "system").map(m => String(m.content)).join("\n\n");
}

type Row = { rule: string; now: string; keys: string[] };
const rows = (JSON.parse(readFileSync(new URL("./fixtures/slim-talk-map.json", import.meta.url), "utf8")) as Row[]).filter(row => row.now.startsWith("每輪"));
/** 群聊跟私聊寫法不同的 */
const GROUP_KEYS: Record<string, string> = {
  "禁止每個角色都同一種口氣": "每個角色照自己的設定說話，禁止大家都同一種口氣",
  "禁止每輪都報在忙或要走、忙起來永遠同一種反應、不能分心卻聊開、編出跟此刻、作息、日程衝突的忙、拿忙敷衍要緊的事": "忙起來永遠同一種反應、不能分心卻聊開、編出跟此刻、作息、日程衝突的忙、拿忙敷衍要緊的事",
};
test("原本每一條禁止都還在，群聊和圍觀群都送到", async () => {
  assert.ok(rows.length >= 38);
  for (const watch of [false, true]) {
    const text = await sent([["在幹嘛"]], { watch });
    for (const { rule, keys } of rows) for (const key of keys.map(item => GROUP_KEYS[item] ?? item)) assert.equal(times(text, key), 1, `${watch ? "圍觀" : "群聊"} ${rule}「${key}」`);
    for (const part of [PLAIN_TALK_RULE, TONE_RULE, alive.GROUP_OPEN_UP_RULES, PRIVATE_LENGTH_LINE]) assert.equal(times(text, part), 1, part.slice(0, 20));
    assert.match(text, /不要生硬做作/); assert.match(text, /幽默或嚴肅[^\n]*不要每個人都在搞笑接梗/); assert.match(text, /不要用全知視角/);
    // 忙、要走說過一次：群聊由關心那段講，圍觀群沒有那段就留在每輪那條
    assert.equal(times(text, alive.SAID_ONCE_RULE), watch ? 0 : 1); assert.equal(times(text, "禁止每輪都報在忙或要走"), watch ? 1 : 0);
  }
});

test("舊的【聊天怎麼說話】裡「：」後面列的每個例子，群聊新的一個都沒少", () => {
  const now = GROUP_TURN_LINES.join("\n");
  for (const line of CHAT_TALK_RULES.split("\n").slice(1).filter(item => /^- (?:也)?禁止[^，。]*：/.test(item))) {
    for (const word of line.slice(line.indexOf("：") + 1).split("。")[0].split(/[、，]/).map(item => item.replace(/（.*/, "").replace(/^單獨一句|^拿|硬拗$|這類.*$|都算$|^放到|都成立的/g, "").trim())) if (word.length > 1) assert.ok(now.includes(word), `少了「${word}」`);
  }
});

test("不再送舊的兩份，長短只有一句", async () => {
  for (const watch of [false, true]) {
    const text = await sent([["在幹嘛"]], { watch });
    assert.equal(times(text, "【聊天怎麼說話】"), 0); for (const line of CHAT_TURN_LINES) assert.equal(times(text, line), 0);
    assert.doesNotMatch(text, /硬拆|刻意湊長|可以碎片化|短訊息常見|這次是認真的/); assert.equal(times(text, "15 個字"), 1);
    assert.ok((text.match(/禁止|不要|不得/g) ?? []).length < (watch ? 110 : 131), String(text.match(/禁止|不要|不得/g)?.length));
  }
});

test("她改過的那行不動；沒有新的那份時照舊", () => {
  const names = { char: "角色們", user: "小滿" }, mine = `${GROUP_LENGTH_RULE}我喜歡長的`;
  const run = (body: string) => { const list = [{ role: "system", content: body }]; tidyChatMessages(list as never, names, { group: true }); return list[0].content; };
  assert.ok(run(`<group_chat_format>\n${mine}\n</group_chat_format>\n${GROUP_TURN_LINES.join("\n")}`).includes(mine));
  assert.ok(!run(`${GROUP_LENGTH_RULE}\n別的\n${GROUP_TURN_LINES.join("\n")}`).includes("湊長"));
  assert.ok(run(`${GROUP_LENGTH_RULE}\n別的`).includes(GROUP_LENGTH_RULE));
});

test("自訂 App 借用群聊時照舊送完整的", async () => {
  const app = await sent([["在幹嘛"]], { options: { promptProfile: { output: "plain_text" } } });
  assert.equal(times(app, CHAT_TALK_RULES), 1); assert.equal(times(app, CHAT_TURN_LINES.at(-1)!), 1);
});

const STUCK = "先把外套掛起來";
test("有犯才提醒：兩個人犯同一個併成一條；上一輪沒再講就不送", async () => {
  const again = await sent([["我回來了", ["周遠", `嗯，${STUCK}`], ["林澄", `麵好了，${STUCK}`]], ["買了豆漿", ["周遠", `豆漿放桌上，${STUCK}`], ["林澄", `留一口，${STUCK}`]], ["今天好多事", ["周遠", `${STUCK}再說`], ["林澄", `${STUCK}啦`]], ["嗯嗯"]]);
  assert.equal(times(again, "最近幾輪一直說到"), 1); assert.match(again, /- 周遠、林澄最近幾輪一直說到「[^」]*外套/);
  const one = await sent([["我回來了", ["周遠", `嗯，${STUCK}`], ["林澄", `麵好了，${STUCK}`]], ["買了豆漿", ["周遠", `豆漿放桌上，${STUCK}`], ["林澄", `留一口，${STUCK}`]], ["今天好多事", ["周遠", `${STUCK}再說`], ["林澄", `${STUCK}啦`]], ["那你們呢", ["周遠", "在修船。"], ["林澄", `煮麵，${STUCK}`]], ["嗯嗯"]]);
  assert.match(one, /- 林澄最近幾輪一直說到/); assert.doesNotMatch(one, /周遠[^\n]*最近幾輪一直說到/);
  assert.doesNotMatch(await sent([["在幹嘛", ["周遠", "修船。"]], ["喔"]]), /### 這一輪先改掉/);
});

test("全群最多三條、重要的先；還有空位才算改聊什麼", () => {
  const hint = (kind: GroupHint["kind"], who?: string): GroupHint => ({ kind, who, text: `${who ?? ""}${kind}` });
  let asked = 0; const others = () => { asked += 1; return [hint("others", "周遠")]; };
  assert.deepEqual(pickGroupHints([hint("pace", "周遠"), hint("saying", "周遠"), hint("sharp", "林澄"), hint("callEnd")], others).map(item => item.kind), ["callEnd", "sharp", "saying"]); assert.equal(asked, 0);
  assert.deepEqual(pickGroupHints([hint("pace", "周遠"), hint("pace", "林澄")], others).map(item => item.text), ["周遠、林澄pace", "周遠others"]); assert.equal(asked, 1);
  assert.deepEqual(pickGroupHints([], () => []), []);
});

test("她說過不要提的一定送，不佔三條", async () => {
  const long = "先把外套掛起來，外面風大，晚餐要吃什麼我都可以，你倒是敢不敢試試看";
  const text = await sent([["不要再提圍巾了", ["周遠", "好，不提。"]], ...["嗯", "喔", "好", "是喔"].map(hers => [hers, ["周遠", long], ["周遠", long], ["林澄", long], ["林澄", long]] as Turn), ["嗯嗯"]]);
  assert.match(text, /群裡所有成員都禁止再提「圍巾」/); assert.match(text, /寫了「禁止再提」的事/);
  const block = text.slice(text.indexOf("### 這一輪先改掉")).split("\n\n")[0].split("\n").slice(1); assert.ok(block.length > 0 && block.length <= 3, block.join("\n"));
});
