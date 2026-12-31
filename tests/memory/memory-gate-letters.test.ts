// 慢信進記憶：她在信裡寫的算她說的，他寫的不算；還沒送到的信他不能先知道
process.env.TZ = "Asia/Taipei";
import { calls, kind, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { pushLetterNotice, receivedLetterNote, writtenLetterNote } from "../../lib/letter-notices";
import { loadMemoryEntriesByType } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";

const BODY = "我最喜歡我們一起看星星那一段劇情，等你回信告訴我你最喜歡哪一段。";
function scene(letter: (id: string, when: Date) => void) {
  saveUserIdentities([{ id: "u1", name: "小滿", gender: "女", bio: "" } as never]);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "u1" } });
  const { id, sid } = newChar();
  letter(id, new Date(Date.now() - 100 * 60_000));
  for (const [i, [role, content]] of ([["user", "我在搭捷運"], ["assistant", "喝水了沒"], ["user", "喝了"], ["assistant", "那就好"]] as const).entries())
    pushChatMessage({ sessionId: sid, role, content, createdAt: new Date(Date.now() - (90 - i) * 60_000).toISOString() } as never);
  return id;
}
const run = async (id: string, items: (prompt: string) => object[]) => {
  setModel(p => kind(p) === "sum" ? JSON.stringify(items(p).map(item => ({ importance: 3, ...item }))) : "[]");
  const result = await runSummarizationPipeline(id, "阿澈"); assert.equal(result.success, true, result.error);
  return (await loadMemoryEntriesByType(id, "long_term")).map(entry => entry.content);
};
/** 提示詞裡這句話那一則的代號 */
const code = (prompt: string, words: string) => { const before = prompt.slice(0, prompt.lastIndexOf(words)); return [...before.matchAll(/\[(T\d+)\]/g)].at(-1)?.[1] ?? "T1"; };

test("她寄的慢信：信裡寫的算她說的，整條存得進去", async () => {
  const id = scene((id, at) => pushLetterNotice({ characterId: id, letterId: "a", event: "arrived", name: "阿澈", at, told: receivedLetterNote("小滿", BODY, "12月20日", "12月25日") }));
  const claim = "我收到小滿寄來的慢信，小滿最喜歡我們一起看星星那一段劇情，等我回信說最喜歡哪一段";
  const saved = await run(id, p => [{ content: claim, about_user: true, proof: [[code(p, BODY), "我最喜歡我們一起看星星那一段劇情"]], without_user: "我收到了慢信，等著聽最喜歡哪一段劇情" }]);
  assert.deepEqual(saved, [claim]);
});

test("他寫的信：信裡的話不算她說的", async () => {
  const body = "我最近很喜歡在河堤散步，想到你也會喜歡。";
  const id = scene((id, at) => pushLetterNotice({ characterId: id, letterId: "b", event: "wrote", name: "阿澈", at, told: writtenLetterNote("小滿", { body, reply: false, writtenOn: "12月20日" }) }));
  const saved = await run(id, p => [{ content: "小滿很喜歡在河堤散步", about_user: true, proof: [[code(p, body), "很喜歡在河堤散步"]], without_user: "" }]);
  assert.deepEqual(saved, []);
});

test("還沒送到的信、他的信到她手上沒：整理時都看不到", async () => {
  const id = scene((id, at) => {
    pushLetterNotice({ characterId: id, letterId: "c", event: "sent", name: "阿澈", at });
    pushLetterNotice({ characterId: id, letterId: "d", event: "letter", name: "阿澈", at });
  });
  await run(id, () => []);
  const prompt = calls.find(text => kind(text) === "sum")!;
  assert.ok(prompt.includes("我在搭捷運")); assert.doesNotMatch(prompt, /寄出一封信|寄來一封信/);
});
