// 有別人在的場合，想起的長期記憶也不帶私下親密的：群聊、群聊線下、圍觀、在場嘉賓；真的送出和檢視器一樣；存著的不動
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { loadChatMessages, loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import * as many from "../../lib/group-chat-engine";
import { generateStoryCompletion } from "../../lib/story-engine";
import { generateCharacterInterviewAnswer, previewInterviewMagazinePromptPayload } from "../../lib/interview-magazine-engine";
import { previewPromptRequestSnapshot } from "../../lib/chat-engine";
import { forSharedScene } from "../../lib/memory-private-scale";
import { attachTrace, traceOf } from "../../lib/memory-recall-trace";
import { sentNoteOf, setSentNote } from "../../lib/memory-sent-notes";
import { previewMomentsPostPrompt } from "../../lib/moments-engine";
import { previewNoteWallPromptPayload } from "../../lib/notewall-engine";
import { previewXiaohongshuPromptPayload } from "../../lib/xiaohongshu-engine";
import { previewThreadsReplyPrompt } from "../../lib/threads-reply-engine";
import { previewAdventureCompanionPromptPayload } from "../../lib/map-rpg-engine";
import { kvGet } from "../../lib/kv-db";
import { loadMemoryEntries } from "../../lib/memory-storage";

type Any = any;
const KEEP = ["去燈塔看了日出", "對燈塔旁的海鮮過敏", "不要再提她在燈塔買內衣的事", "約好下次去燈塔看流星"];
const DROP = "在燈塔後面親熱";
/** 親密的約定：私密優先，不因為是約定就放行 */
const DATE = "約好下次去燈塔挑情趣用品";
async function world(watch = false) {
  const { id, sid } = newChar({ name: "周遠" }), other = `${id}b`, gid = `g${id}`;
  saveCharacters([...loadCharacters(), { ...createCharacter({ name: "林澄", persona: "畫家", avatar: null, tags: [] } as never), id: other } as never]);
  saveChatSessions([...loadChatSessions(), { id: gid, contactId: `group:${gid}`, isGroup: true, groupName: "河堤", participantIds: [id, other], isSpectator: watch, unreadCount: 0, isPinned: false, updatedAt: "" } as never]);
  for (const [i, text] of [...KEEP, `去燈塔野餐。${DROP}`, `${DROP}過`, DATE].entries()) await put(id, `${id}m${i}`, text, /約好/.test(text) ? { category: "promise" } : {});
  for (const s of [sid, gid]) pushChatMessage({ sessionId: s, role: watch && s === gid ? "assistant" : "user", content: "燈塔怎麼樣", ...(watch && s === gid ? { senderCharacterId: other, senderName: "林澄" } : {}) } as never);
  return { id, sid, gid, group: loadChatSessions().find(item => item.id === gid)!, solo: loadChatSessions().find(item => item.id === sid)! };
}
let wire = ""; const real = globalThis.fetch;
globalThis.fetch = (async (url: string, init: { body: string }) => { wire += init.body; return real(url, init as never); }) as never;
function check(text: string, where: string) {
  for (const part of [...KEEP, "去燈塔野餐"]) assert.ok(text.includes(part), `${where} 少了「${part}」`);
  for (const part of ["親熱", "情趣"]) assert.ok(!text.includes(part), `${where} 帶了私下的${part}`);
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

test("多人劇情：有其他角色在場，主角和其他人私下的都不帶；只有兩個人的劇情照舊", async () => {
  const { id } = await world(), other = `${id}b`; await put(other, `${other}m`, "約好下次在燈塔幫她脫掉衣服", { category: "promise" }); await put(other, `${other}n`, "約好去燈塔餵貓", { category: "promise" });
  const play = async (participantIds: string[]) => { setModel(() => "他推開門。"); wire = ""; await generateStoryCompletion(id, [{ id: "h", sessionId: "none", role: "user", rawContent: "走到燈塔", characterId: id, createdAt: new Date().toISOString() }] as never, { participantIds }).catch(() => undefined); return wire; };
  const many = await play([id, other]); check(many, "多人劇情"); assert.ok(many.includes("餵貓")); assert.ok(!many.includes("脫掉衣服"));
  assert.match(await play([id]), /情趣/);
});

test("同一條裡有私下的也有普通的：私下的拿掉，普通約定、過敏、不要提的留著", () => {
  const see = (content: string, metadata: object = {}) => forSharedScene([{ id: "a", characterId: "c", sourceApp: "chat", type: "long_term", category: "promise", content, importance: 0.5, createdAt: "2026-12-01T00:00:00Z", updatedAt: "", metadata } as Any])[0]?.content ?? "";
  for (const [text, left] of [
    ["約好下次親熱。也約好 1/9 去看海。", "也約好 1/9 去看海。"],
    ["約好 1/9 去看海，晚上回來親熱。", "約好 1/9 去看海。"],
    ["約好去看海，晚上親熱。", "約好去看海。"], ["約好看電影，回家親熱", "約好看電影"], ["1/9 一起去看海，晚上回來親熱。", "1/9 一起去看海。"],
    ["說好下次親熱，慢慢來，也約好 1/9 看海。", "也約好 1/9 看海。"],
    ["我答應她下次舌吻久一點", ""], ["約好了，下次親熱", ""], ["我們約好下次，親熱久一點", ""],
    ["她對蝦過敏，上次親熱時吃到起疹子", "她對蝦過敏"],
    ["約好親熱時避開花生，她會過敏。", "她要注意的過敏、身體狀況：花生。"], ["親熱前她吃了蝦，過敏起疹子。", "她要注意的過敏、身體狀況：蝦。"],
    ["上次親熱後吃了花生，結果過敏送醫。", "結果過敏送醫，要注意的過敏、身體狀況：花生。"], ["她買內衣時提到，花生、蝦、芒果都過敏。", "花生、蝦、芒果都過敏。"], ["她上次親熱時對乳膠過敏", "她要注意的過敏、身體狀況：乳膠"],
    ["親熱時吃花生沒事，她現在不過敏了", "她花生過敏的事後來有變，照比較新的說法"],
    ["不要再提上次親熱的事", "不要再提上次親熱的事"], ["上次親熱被打斷，不要再提這件事。", "兩個人私下的事，不要再提這件事。"],
    ["約好下次親熱時不要說話", "兩個人私下的事，不要說"], ["答應不再聊內衣的事，不要提。", "兩個人私下的事，不要提。"], ["上次親熱的事不要再提。", "兩個人私下的事，不要再提。"],
    ["約好 1/9 一起去買牛乳糖。", "約好 1/9 一起去買牛乳糖。"],
  ]) assert.equal(see(text), left, text);
  // 沒有半個明顯的字，靠整理時標的
  assert.match(see("說好下次把那天沒做完的做完"), /沒做完/); assert.equal(see("說好下次把那天沒做完的做完", { private: true }), "");
  assert.equal(see("說好下次把那天沒做完的做完，她對乳膠過敏", { private: true, keep: true }), "她對乳膠過敏");
});

test("別人看得到的地方：朋友圈、便籤牆、小紅書、脆、有其他同伴的冒險，私下的都不帶；兩個人的冒險照舊", async () => {
  const { id } = await world();
  const log = [{ id: "l", type: "player", by: "player", text: "走到燈塔" }] as Any;
  const places: Array<[string, () => Promise<unknown>]> = [
    ["朋友圈", () => previewMomentsPostPrompt(id)], ["便籤牆", () => previewNoteWallPromptPayload(id, "note", [])],
    ["小紅書", () => previewXiaohongshuPromptPayload(id, "activity", [])],
    ["脆", () => previewThreadsReplyPrompt({ id: "t", text: "燈塔怎麼樣" } as Any, id, [])], ["冒險", () => previewAdventureCompanionPromptPayload(id, log, null)],
  ];
  for (const [where, run] of places) { const text = JSON.stringify(await run()); assert.ok(text.includes("約好下次去燈塔看流星"), `${where} 少了普通約定`); for (const part of ["親熱", "情趣"]) assert.ok(!text.includes(`燈塔後面${part}`) && !text.includes(`燈塔挑${part}`), `${where} 帶了${part}`); }
  assert.match(JSON.stringify(await previewAdventureCompanionPromptPayload(id, log)), /燈塔挑情趣/);
});

test("別人看得到的地方：朋友圈、便籤牆、小紅書、脆、有其他同伴的冒險，私下的都不帶；兩個人的冒險照舊", async () => {
  const { id } = await world();
  const log = [{ id: "l", type: "player", by: "player", text: "走到燈塔" }] as Any;
  const places: Array<[string, () => Promise<unknown>]> = [
    ["朋友圈", () => previewMomentsPostPrompt(id)], ["便籤牆", () => previewNoteWallPromptPayload(id, "note", [])],
    ["小紅書", () => previewXiaohongshuPromptPayload(id, "activity", [])],
    ["脆", () => previewThreadsReplyPrompt({ id: "t", text: "燈塔怎麼樣" } as Any, id, [])], ["冒險", () => previewAdventureCompanionPromptPayload(id, log, null)],
  ];
  for (const [where, run] of places) { const text = JSON.stringify(await run()); assert.ok(text.includes("約好下次去燈塔看流星"), `${where} 少了普通約定`); for (const part of ["親熱", "情趣"]) assert.ok(!text.includes(`燈塔後面${part}`) && !text.includes(`燈塔挑${part}`), `${where} 帶了${part}`); }
  assert.match(JSON.stringify(await previewAdventureCompanionPromptPayload(id, log)), /燈塔挑情趣/);
});
