// 自裝 App、現實橋直接寫的記憶：日期記成觸發那天、一模一樣的不重複存、收回或改掉聊天那則時跟著處理；已經存著的不動
import { newChar, put, setModel, calls } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { applyServerBridgeEntry, processBridgeItem } from "../../lib/reality-bridge/engine";
import * as store from "../../lib/reality-bridge/storage";
import { addCustomAppMemory } from "../../lib/custom-app-host-api";
import { editChatMessage, loadChatMessages, pushChatMessage, retractChatMessage } from "../../lib/chat-storage";
import { coreRetracted } from "../../lib/changed-messages";
import { loadMemoryEntries, patchMemoryEntry, setLastSummarizedTimestamp } from "../../lib/memory-storage";
import { followBridgeMessage } from "../../lib/outside-memory";
import { formatLongTermMemories } from "../../lib/memory-injector";
import { undoRevision } from "../../lib/memory-revise-runner";
import { loadReviseRecords } from "../../lib/memory-revise";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";

type Any = any;
const DAY = 86_400_000, ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const rule = (actions: object, id = "r"): Any => ({ id, name: "收訊號", matchType: "跑步", enabled: true, createdAt: ago(9), process: { mode: "raw" }, actions });
const both = (who: string, type = "long_term") => ({ chat: { characterId: who, role: "user", requestReply: false }, memory: { characterId: who, type } });
let n = 0;
const fire = (payload: string, createdAt = new Date().toISOString()) => processBridgeItem({ id: `i${++n}`, type: "跑步", payload, createdAt });
const server = (who: string, payload: string, when: string, ruleId = "r") => applyServerBridgeEntry({ item: { id: `s${++n}`, type: "跑步", payload, createdAt: when }, executed: true, ruleId, ranAt: when, chat: { characterId: who, role: "user" } } as Any);
/** 收回、改字是背景做的：排在同一個隊伍後面，等它做完 */
const settled = (who: string) => followBridgeMessage(who, { id: "none", sessionId: "", createdAt: "" }, "", null, () => false);
const texts = async (who: string) => (await loadMemoryEntries(who)).map(entry => entry.content);

test("雲端補送的：記憶和時間線記成觸發那天，送出時也是那天；補進來比整理進度早的時間線，下次整理讀得到", async () => {
  const { id, sid } = newChar(); store.saveBridgeRules([rule({ memory: { characterId: id, type: "long_term" }, timeline: { characterId: id } })]);
  setLastSummarizedTimestamp(id, ago(0.5));
  await applyServerBridgeEntry({ item: { id: "late", type: "跑步", payload: "今天跑了五公里", createdAt: ago(2) }, executed: true, ruleId: "r", ranAt: ago(2) } as Any);
  const [entry] = await loadMemoryEntries(id);
  assert.equal(String(entry.metadata?.eventAt).slice(0, 10), ago(2).slice(0, 10));
  assert.match(formatLongTermMemories([entry]), /2 天前/);
  setModel(() => "[]");
  for (let i = 0; i < 4; i++) pushChatMessage({ sessionId: sid, role: "user", content: `早餐吃了第${i}種麵包` } as never);
  await runSummarizationPipeline(id, "阿澈");
  assert.match(calls[0].slice(calls[0].indexOf("事件記錄：")), /今天跑了五公里/);
});

test("一模一樣的不重複存：同一天、同時送來都只有一條；隔天又發生的長期記憶照存，核心不多一條；已經存著的一個字都沒動", async () => {
  const { id } = newChar(); store.saveBridgeRules([rule({ memory: { characterId: id, type: "long_term" } })]);
  const old = await put(id, "old", "跑了五公里", { createdAt: new Date().toISOString() });
  await Promise.all([fire("跑了五公里"), fire("跑了五公里"), fire("跑了六公里"), fire("跑了六公里")]);
  assert.deepEqual((await texts(id)).sort(), ["跑了五公里", "跑了六公里"].sort());
  assert.deepEqual((await loadMemoryEntries(id)).find(entry => entry.id === "old"), old);
  await fire("跑了五公里", ago(1)); assert.equal((await texts(id)).length, 3);
  store.saveBridgeRules([rule({ memory: { characterId: id, type: "core" } })]);
  await fire("怕打雷"); await fire("怕打雷", ago(1)); assert.equal((await texts(id)).filter(text => text === "怕打雷").length, 1);
});

test("自裝 App 重送一樣的：只有一條，也算成功；別位角色的不受影響；標成過去的不算已經有", async () => {
  const a = newChar().id, app = { id: "app1", name: "小本子" } as Any;
  for (let i = 0; i < 3; i++) assert.equal(await addCustomAppMemory(app, { characterId: a, content: "喜歡喝豆漿" }), true);
  assert.equal((await texts(a)).length, 1);
  await addCustomAppMemory(app, { characterId: `${a}x`, content: "喜歡喝豆漿" }); assert.equal((await texts(`${a}x`)).length, 1);
  const [entry] = await loadMemoryEntries(a); await patchMemoryEntry(entry.id, current => ({ ...current, metadata: { ...current.metadata, past: { at: ago(0) } } }));
  await addCustomAppMemory(app, { characterId: a, content: "喜歡喝豆漿" }); assert.equal((await texts(a)).length, 2);
});

test("收回那則聊天：長期和核心都拿掉、還沒整理到的也算，可以復原；別的記憶不動", async () => {
  for (const type of ["long_term", "core"]) for (const way of ["local", "server"]) {
    const { id, sid } = newChar(); store.saveBridgeRules([rule(both(id, type), `r${id}`)]); await put(id, `keep${id}`, "喜歡散步");
    await (way === "local" ? fire("跑了五公里") : server(id, "跑了五公里", new Date().toISOString(), `r${id}`));
    assert.equal((await texts(id)).length, 2);
    retractChatMessage(loadChatMessages(sid)[0].id); await settled(id);
    assert.deepEqual(await texts(id), ["喜歡散步"], `${type} ${way}`);
    assert.equal(coreRetracted(id)[0].before, "跑了五公里");
    assert.equal((await undoRevision(id, loadReviseRecords(id)[0].id)).success, true);
    assert.equal((await texts(id)).length, 2);
  }
});

test("改了那則聊天：記憶換成新的；她自己改過的不動；兩則說同一句只收回一則，記憶還在，都收回才拿掉", async () => {
  const { id, sid } = newChar(); store.saveBridgeRules([rule(both(id))]);
  await fire("跑了五公里"); const [message] = loadChatMessages(sid);
  editChatMessage(message.id, "跑了八公里"); await settled(id); assert.deepEqual(await texts(id), ["跑了八公里"]);
  const [entry] = await loadMemoryEntries(id); await patchMemoryEntry(entry.id, current => ({ ...current, metadata: { ...current.metadata, origin: "user_edited" } }));
  retractChatMessage(message.id); await settled(id); assert.deepEqual(await texts(id), ["跑了八公里"]);
  await fire("游了一千"); await fire("游了一千"); const two = loadChatMessages(sid).filter(item => item.content === "游了一千");
  assert.equal((await texts(id)).filter(text => text === "游了一千").length, 1);
  retractChatMessage(two[0].id); await settled(id); assert.ok((await texts(id)).includes("游了一千"));
  retractChatMessage(two[1].id); await settled(id); assert.ok(!(await texts(id)).includes("游了一千"));
});
