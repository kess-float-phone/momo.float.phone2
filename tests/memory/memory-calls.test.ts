// 兩個人平常的稱呼、超愛、講故事、糾正不丟事實：Even 看出來的五點。都走真的整理流程，只有模型是假的
process.env.TZ = "Asia/Taipei";
import { calls, kind, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { loadMemoryEntriesByType } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { runCoreMemoryPipeline } from "../../lib/core-memory-builder";
import { runDigest } from "../../lib/memory-digest";
import { loadCognitionState } from "../../lib/memory-cognition";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { learnCalls } from "../../lib/memory-calls";
import type { MemoryEntry } from "../../lib/memory-types";

type Line = ["她" | "他", string];
type Who = { persona?: string; bio?: string; gender?: string };
const PAD: Line[] = [["她", "我在搭捷運"], ["他", "喝水了沒"], ["她", "喝了"], ["他", "那就好"]];
function person({ persona, bio = "", gender = "女" }: Who = {}) {
  saveUserIdentities([{ id: "u1", name: "小滿", gender, bio } as never]);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "u1" } });
  return newChar(persona ? { persona } : {});
}
const talk = (sid: string, lines: Line[]) => lines.forEach(([who, content], i) => pushChatMessage({ sessionId: sid, role: who === "她" ? "user" : "assistant", content, createdAt: new Date(Date.now() - (90 - i) * 60_000).toISOString() } as never));
const summarize = async (id: string, items: object[]) => {
  setModel(p => kind(p) === "sum" ? JSON.stringify(items.map(item => ({ importance: 3, ...item }))) : "[]");
  const result = await runSummarizationPipeline(id, "阿澈");
  assert.equal(result.success, true, result.error);
  assert.equal(calls.filter(p => kind(p) === "sum").length, 1, "只打一次");
  return loadMemoryEntriesByType(id, "long_term");
};
/** 一句話整理成一條記憶，看有沒有存進去 */
const kept = async (said: Line[], claim: string, who: Who = {}, at = said.length) => {
  const { id, sid } = person(who); talk(sid, [...said, ...PAD]);
  const hers = said[at - 1][0] === "她";
  const about = /小滿|她/.test(claim);
  const saved = await summarize(id, [{ content: claim, about_user: about, ...(about && hers ? { proof: [[`T${at}`, said[at - 1][1]]] } : {}), without_user: "" }]);
  // 「昨天」後面會自己補上日期
  return saved.some(entry => entry.content.replace(/（\d[^）]*）/g, "") === claim);
};
const cog = async (id: string, output: object) => {
  setModel(p => kind(p) === "cog" ? JSON.stringify(output) : kind(p) === "core" ? "小滿和阿澈在一起" : "[]");
  const result = await runCoreMemoryPipeline(id, "阿澈", { force: true });
  assert.equal(result.success, true, result.error);
  return loadCognitionState(id);
};
const texts = (list: Array<{ text: string }>) => list.map(item => item.text);
const N = (text: string, from = "N1") => ({ text, from: [from] });
const check = async (rows: Array<[Line[], string, boolean, Who?]>) => {
  const bad: string[] = [];
  for (const [said, claim, ok, who] of rows) if (await kept(said, claim, who) !== ok) bad.push(`${said.map(line => line.join("：")).join(" / ")} → ${claim}（應該${ok ? "存" : "擋"}）`);
  assert.deepEqual(bad, []);
};





const correct = async (old: string, said: string, content: string, quote = said) => {
  const { id, sid } = person(); await put(id, "m1", old);
  talk(sid, [["她", said], ...PAD]);
  const saved = await summarize(id, [{ content, about_user: true, proof: [["T1", quote]], correct: "M1", without_user: "" }]);
  return { id, saved: saved.map(e => e.content), m1: saved.find(e => e.id === "m1")! };
};





test("1 稱呼從角色卡、使用者資料、聊天看出來；別人叫的、回答「誰」的不算", () => {
  const who = { user: "小滿", char: "阿澈", gender: "女" };
  const card = (text: string) => learnCalls([{ text, owner: "C" }], [], who), chat = (...lines: Array<["user" | "me", string]>) => learnCalls([], lines.map(([by, text]) => ({ by, text })), who);
  const pick = ({ him, her }: { him: string[]; her: string[] }) => [him, her];
  assert.deepEqual(pick(card("小滿平常叫他寶貝")), [["寶貝"], []]);
  assert.deepEqual(pick(card("平常叫{{user}}寶貝或妹妹。自稱哥哥")), [["哥哥"], ["寶貝", "妹妹"]]);
  assert.deepEqual(pick(card("對{{user}}的稱呼是「小兔子」")), [[], ["小兔子"]]);
  for (const text of ["隊員都叫他老師", "不喜歡別人叫他弟弟", "他叫妹妹起床", "有一個妹妹叫小雨"]) assert.deepEqual(pick(card(text)), [[], []], text);
  assert.deepEqual(pick(learnCalls([{ text: "我都叫他哥哥，他叫我寶貝", owner: "U" }], [], who)), [["哥哥"], ["寶貝"]]);
  assert.deepEqual(pick(chat(["user", "哥哥你在幹嘛"], ["me", "怎麼了，寶貝？"])), [["哥哥"], ["寶貝"]]);
  assert.deepEqual(pick(chat(["me", "昨天誰接你"], ["user", "哥哥"])), [[], []]);
});

