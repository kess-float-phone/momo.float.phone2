// 全 App 提示詞體檢：各 App 附帶的私聊、舊搜尋結果、日程、世界書比對、用詞和「先不要提的事」照真的送出的字檢查。資料在 scripts/qa/prompt-health-setup.ts。
import "./helpers/env";
import "./helpers/kv-real";
import "../../lib/dwelling-storage"; // 先讀：棲所照「沒有資料庫」走，拿得到空房間
import "./helpers/fake-idb";
import test, { before } from "node:test";
import assert from "node:assert/strict";
import { setupHeavy } from "../../scripts/qa/prompt-health-setup";
import { entries, runEntry, type Sent } from "../../scripts/qa/prompt-health-entries";

const sent = new Map<string, Sent>();
const textOf = (key: string): string => {
  const one = sent.get(key);
  assert.ok(one?.calls.length, `${key} 有組出來：${one?.error ?? ""}`);
  return one.calls[0].map(m => typeof m.content === "string" ? m.content : (m.content as Array<{ text?: string }>).map(part => part.text ?? "").join("")).join("\n");
};
const count = (text: string, re: RegExp) => new Set(text.match(re) ?? []).size;

before(async () => {
  await setupHeavy();
  for (const entry of await entries()) { const one = await runEntry(entry); sent.set(`${one.group}・${one.name}`, one); }
});

test("每個入口都組得出來，世界書沒提到的、只在核心記憶、關係、日程裡出現的字不會叫出條目", () => {
  for (const [key, one] of sent) {
    assert.ok(one.calls.length, `${key}：${one.error ?? ""}`);
    assert.doesNotMatch(textOf(key), /【沒提到\d+】|【誤觸/, key);
  }
});

test("各 App 附帶的私聊：整理過的只留最近的，舊信全文、舊搜尋結果、整週日程都不帶", () => {
  for (const key of ["劇情・單人", "漫卷・續寫", "地圖冒險・角色回應", "在場・嘉賓回答", "查手機・電話", "小紅書・角色逛", "棲所・房間", "黑市・小劇場", "閱讀・批註", "小遊戲・角色包（完整）", "日記・寫日記", "朋友圈・發文"]) {
    const text = textOf(key);
    assert.ok(count(text, /〔話\d+〕/g) <= 30, `${key} 私聊 ${count(text, /〔話\d+〕/g)} 則`);
    assert.doesNotMatch(text, /〔信尾〕|〔搜尋尾〕/, key);
    assert.ok(count(text, /〔程\d-\d+〕/g) <= 34, `${key} 日程`);
  }
  assert.match(textOf("查手機・電話"), /陪小滿看日出〔手動〕/, "之後約好的事留著");
  assert.match(textOf("查手機・電話"), /今天這之後的時段還沒到/);
  assert.ok(count(textOf("私聊・打字"), /〔話\d+〕/g) > 90, "私聊本身照舊");
});

test("會寫出中文的都帶台灣用語和禁兒化音；關掉台灣用語就不帶", async () => {
  for (const key of sent.keys()) if (!["記憶・重新評分", "他的生活・心情判斷", "其他・助手", "私聊・回覆裡可以另外寫信", "自製 App・自己寫的對話"].includes(key)) assert.match(textOf(key), /兒化音/, key);
  const { withPlainTaiwan } = await import("../../lib/tone-rule");
  const store = await import("../../lib/chat-storage");
  assert.match(withPlainTaiwan("整理"), /^整理\n\n.*原話.*照原樣/);
  store.saveChatAppSettings({ ...store.loadChatAppSettings(), taiwanPhrasing: false });
  assert.equal(withPlainTaiwan("整理"), "整理");
  store.saveChatAppSettings({ ...store.loadChatAppSettings(), taiwanPhrasing: true });
});

test("冒險的旁白也帶隊友先不要提的事；回慢信看得到最近寫過的信", () => {
  for (const key of ["地圖冒險・事件開場", "地圖冒險・每輪裁定", "地圖冒險・結局"]) assert.match(textOf(key), /### 先不要提的事[\s\S]*黑傘/, key);
  assert.match(textOf("時光信・回慢信"), /你最近寫給小滿的信（這封禁止重複一樣的內容和開頭，開頭的稱呼和第一句的結構也要換）：\n- .*舊信題/);
});

test("卡片裡線下怎麼寫的那句，不會跑進私聊最後的提醒；寫小說的職業照留", async () => {
  const text = textOf("私聊・打字"), tail = text.slice(text.indexOf("【回話前的提醒】"));
  assert.match(tail, /口吻甲/);
  assert.doesNotMatch(tail, /線下以第三人稱|線下規則/);
  const { buildPersonaAnchor } = await import("../../lib/persona-anchor");
  const anchor = buildPersonaAnchor({ character: { id: "x", name: "許河", persona: "他是寫小說的，住在河邊。線下模式用第三人稱寫。話不多。" } as never, userName: "小滿", aiSelf: false });
  assert.match(anchor, /他是寫小說的，住在河邊。話不多。/);
  assert.doesNotMatch(anchor, /第三人稱/);
});
