// Even 第二次對過後的四點：改好的又標成過去、「不是 B 是 A」、別人的事、鬧脾氣。走真的整理流程，只有模型是假的
process.env.TZ = "Asia/Taipei";
import { kind, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { pushChatMessage } from "../../lib/chat-storage";
import { loadMemoryEntriesByType } from "../../lib/memory-storage";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { attachPastNotes } from "../../lib/her-corrections";
import { sentNoteOf } from "../../lib/memory-sent-notes";
import { isPinned } from "../../lib/memory-rooms";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import type { MemoryEntry } from "../../lib/memory-types";

type Line = ["她" | "他", string];
const PAD: Line[] = [["她", "我在搭捷運"], ["他", "喝水了沒"], ["她", "喝了"], ["他", "那就好"]];
let clock = 0;
function person() {
  saveUserIdentities([{ id: "u1", name: "小滿", gender: "女" } as never]);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "u1" } });
  return newChar();
}
const talk = (sid: string, lines: Line[]) => { for (const [who, content] of lines) pushChatMessage({ sessionId: sid, role: who === "她" ? "user" : "assistant", content, createdAt: new Date(Date.now() - 90 * 60_000 + (clock += 1000)).toISOString() } as never); };
const item = (content: string, proof: string[][], over: object = {}) => ({ content, about_user: true, importance: 3, without_user: "", proof, ...over });
const summarize = async (id: string, items: object[]) => {
  setModel(p => kind(p) === "sum" ? JSON.stringify(items).replace("看牙那條", /\[(M\d+)\][^\n]*看牙醫/.exec(p)?.[1] ?? "") : "[]");
  const result = await runSummarizationPipeline(id, "阿澈");
  assert.equal(result.success, true, result.error);
  return loadMemoryEntriesByType(id, "long_term");
};
const plain = (list: MemoryEntry[]) => list.map(entry => entry.content.replace(/（[^）]*）/g, "")).sort();
/** 送給模型時這條後面接的說明 */
const note = (id: string, entry: MemoryEntry, all: MemoryEntry[]) => { attachPastNotes(id, [entry], all); return sentNoteOf(entry)?.text ?? ""; };
/** 她說一句，模型照 content 寫；old 有給就指著它更正 */
const say = async (words: string, content: string, { old, more = [], meta, ...over }: { old?: string; more?: Line[]; meta?: Partial<MemoryEntry> } & Record<string, unknown> = {}) => {
  const { id, sid } = person();
  if (old) await put(id, "m1", old, meta);
  talk(sid, [["她", words], ...more, ...PAD]);
  const all = await summarize(id, [item(content, [["T1", words]], { ...(old ? { correct: "M1" } : {}), ...over })]);
  return { id, sid, all, m1: all.find(entry => entry.id === "m1")! };
};

test("1 照她改好的那條，不會再被同一句標成過去", async () => {
  for (const [old, words, content] of [
    ["小滿喜歡吃香菜", "你記錯了 我不吃香菜", "小滿不吃香菜"],
    ["小滿喝咖啡要加糖", "我喝咖啡不加糖", "小滿喝咖啡不加糖"],
    ["小滿喜歡喝手搖飲", "我現在不喝手搖了", "小滿現在不喝手搖了"],
    ["小滿很怕狗", "說錯了，我不怕狗", "小滿不怕狗"],
    ["小滿週五要去看電影", "電影改到週六了", "小滿週六要去看電影"],
  ]) {
    const { id, all, m1 } = await say(words, content, { old });
    assert.deepEqual(plain(all), [content], words);
    assert.equal(m1.metadata?.past, undefined, words);
    assert.equal(note(id, m1, all), "", words);
  }
});







test("3 看名字：認得出別人，常見的詞和食物不誤認", async () => {
  const { otherName } = await import("../../lib/memory-calls"), { toldByOthers } = await import("../../lib/memory-stance");
  for (const text of "阿凱養了一隻狗|怡君不吃牛|志明搬到台南|林小美離職了|Kevin很喜歡吃牛肉|圓圓姐不怕打雷|聽說佩佩懷孕了|雅婷的貓不吃罐頭|豆豆不吃罐頭|柏翰還是單身|諾諾對塵蟎過敏".split("|")) assert.ok(otherName(text), text);
  for (const text of "超愛草莓|最近迷上爬山|常常失眠|晚上睡不著|小時候住台中|小孩都很怕|老是忘記帶傘|香菜不吃|芋頭不吃|義大利麵不吃|英文不好|剛剛才到家|明年想去日本|家人都在台中|頭髮剛剪|剛睡醒|好想吃火鍋".split("|")) assert.equal(otherName(text), "", text);
  assert.equal(otherName("小滿超愛草莓", ["小滿"]), "");
  for (const text of ["我媽跟親戚說我在醫院上班", "同事都以為我單身", "佩佩說我很會煮"]) assert.ok(toldByOthers(text), text);
  for (const text of ["昨天跟同事說我要離職", "我跟我媽說我在醫院上班", "老師說我可以免考", "我媽說我小時候怕狗"]) assert.ok(!toldByOthers(text), text);
});


