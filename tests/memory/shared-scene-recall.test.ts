// 有別人在的場合，想起的長期記憶也不帶私下親密的：群聊、群聊線下、圍觀、在場嘉賓；真的送出和檢視器一樣；存著的不動
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import * as many from "../../lib/group-chat-engine";
import { generateCharacterInterviewAnswer, previewInterviewMagazinePromptPayload } from "../../lib/interview-magazine-engine";
import { previewPromptRequestSnapshot } from "../../lib/chat-engine";
import { forSharedScene } from "../../lib/memory-private-scale";
import { attachTrace, traceOf } from "../../lib/memory-recall-trace";
import { sentNoteOf, setSentNote } from "../../lib/memory-sent-notes";
import { kvGet } from "../../lib/kv-db";
import { loadMemoryEntries } from "../../lib/memory-storage";

type Any = any;
const KEEP = ["去燈塔看了日出", "對燈塔旁的海鮮過敏", "不要再提她在燈塔買內衣的事", "約好下次去燈塔挑情趣用品"];
const DROP = "在燈塔後面親熱";
async function world(watch = false) {
  const { id, sid } = newChar({ name: "周遠" }), other = `${id}b`, gid = `g${id}`;
  saveCharacters([...loadCharacters(), { ...createCharacter({ name: "林澄", persona: "畫家", avatar: null, tags: [] } as never), id: other } as never]);
  saveChatSessions([...loadChatSessions(), { id: gid, contactId: `group:${gid}`, isGroup: true, groupName: "河堤", participantIds: [id, other], isSpectator: watch, unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  for (const [i, text] of [...KEEP, `去燈塔野餐。${DROP}`, `${DROP}過`].entries()) await put(id, `${id}m${i}`, text);
  for (const s of [sid, gid]) pushChatMessage({ sessionId: s, role: watch && s === gid ? "assistant" : "user", content: "燈塔怎麼樣", ...(watch && s === gid ? { senderCharacterId: other, senderName: "林澄" } : {}) } as never);
  return { id, sid, gid, group: loadChatSessions().find(item => item.id === gid)!, solo: loadChatSessions().find(item => item.id === sid)! };
}
let wire = ""; const real = globalThis.fetch;
globalThis.fetch = (async (url: string, init: { body: string }) => { wire += init.body; return real(url, init as never); }) as never;
function check(text: string, where: string) {
  for (const part of [...KEEP, "去燈塔野餐"]) assert.ok(text.includes(part), `${where} 少了「${part}」`);
  assert.ok(!text.includes("親熱"), `${where} 帶了私下的`);
}

test("群聊、群聊線下、圍觀：私下親密的不帶，過敏、約定、不要提的照帶；送出的和檢視器一樣；私聊照舊；存著的沒動", async () => {
  for (const [where, appTags, watch] of [["群聊", ["group_chat", "text"], false], ["線下", ["group_chat", "offline"], false], ["圍觀", ["group_chat", "text", "spectator"], true]] as const) {
    const w = await world(watch), stored = JSON.stringify(await loadMemoryEntries(w.id)), history = loadChatMessages(w.gid);
    check(JSON.stringify(await many.previewGroupPromptRequestSnapshot(w.group, history, { appTags: [...appTags], disableTools: true })), `${where}檢視器`);
    setModel(() => "周遠：還不錯"); wire = "";
    await (where === "線下" ? many.generateGroupOfflineChatCompletion(w.group, history) : many.generateGroupChatCompletion(w.group, history, undefined, { appTags: [...appTags] })).catch(() => undefined);
    assert.ok(calls.length >= 1, where); check(wire, `${where}送出`);
    assert.equal(JSON.stringify((await loadMemoryEntries(w.id)).map(entry => entry.content)), JSON.stringify(JSON.parse(stored).map((entry: Any) => entry.content)));
    assert.ok(!String(kvGet("float_memory_usage_log_v1")).includes("親熱"), "用到的記憶也寫真的送出的");
    assert.match(JSON.stringify(await previewPromptRequestSnapshot(w.solo, loadChatMessages(w.sid), { appTags: ["chat", "text"] })), /親熱/);
  }
});

test("在場嘉賓的回答：一樣不帶；檢視器看得到照這一題想起的記憶", async () => {
  const { id } = await world(), ask = { theme: "燈塔", characterIds: [id], question: "燈塔怎麼樣" };
  check(JSON.stringify(await previewInterviewMagazinePromptPayload({ ...ask, mode: "answer" })), "檢視器");
  setModel(() => "還不錯"); wire = ""; await generateCharacterInterviewAnswer({ ...ask, characterId: id, transcript: [], round: 1 }); check(wire, "送出");
});

test("改過字的那份：後來改口的說明、想起的紀錄留著；事件盒標題也看；舊式糾正只看正確的那句", () => {
  const entry = (content: string, over: object = {}): Any => ({ id: content, characterId: "c", sourceApp: "chat", type: "long_term", content, importance: 0.5, createdAt: "2026-12-01T00:00:00Z", updatedAt: "", ...over });
  const mixed = entry(`去野餐。${DROP}`); setSentNote(mixed, { text: "（以前的說法）", from: ["m1"] });
  const list = attachTrace([mixed], { by: "keyword", limit: 1, budget: 1, pool: 1, left: [], held: [] }), out = forSharedScene(list);
  assert.equal(out[0].content, "去野餐。"); assert.equal(sentNoteOf(out[0])?.text, "（以前的說法）"); assert.ok(traceOf(out)); assert.match(mixed.content, /親熱/);
  const box = forSharedScene([entry("去了海邊", { metadata: { origin: "box", title: "第一次親熱" }, tags: ["親熱"] })]); assert.ok(!JSON.stringify(box).includes("\"第一次") && !JSON.stringify(box).includes("親熱"));
  assert.deepEqual(forSharedScene([entry(`沒有去過\n2026-12-02 糾正：${DROP}`, { metadata: { correctedFrom: "沒有去過" } })]), []);
  assert.deepEqual(forSharedScene([entry("約好一起親熱", { type: "core" })]), [], "常駐的照原本的規則");
});
