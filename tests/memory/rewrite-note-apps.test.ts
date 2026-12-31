// 漫卷、共創、黑市、獨家特調、棲所的「說哪裡不對」：原因真的送到模型，只在最後一份；沒寫就跟以前一模一樣（假 API）
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildRewriteNote, buildRoomsRewriteNote } from "../../lib/rewrite-note";
import { loadBindingConfig, saveBindingConfig, saveUserIdentities } from "../../lib/settings-storage";
import { createOrGetVnSession, loadVnMessages, pushVnMessage } from "../../lib/vn-storage";
import { generateVnCompletion } from "../../lib/vn-engine";
import * as cocreate from "../../lib/cocreate-storage";
import { generateCoCreateReply } from "../../lib/cocreate-engine";
import { BLACK_MARKET_BUILTIN_THEATERS } from "../../lib/black-market-builtins";
import * as market from "../../lib/black-market-storage";
import { generateBlackMarketSceneReply } from "../../lib/black-market-scene-engine";
import * as mixDb from "../../lib/mixology/storage";
import { rerollMixReply, startMixSession } from "../../lib/mixology/engine";
import { generateDwellingLayout } from "../../lib/dwelling-engine";
import { saveDwellingLayout } from "../../lib/dwelling-storage";
import { hisLetterOffer, setHisLettersOn } from "../../lib/his-letters";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const TITLE = "### 這次要重寫", WHY = "他不會這樣說";
let answer = "", bodies: string[][] = [];
(globalThis as Any).fetch = async (_: string, init: { body: string }) => {
  const body = JSON.parse(init.body);
  bodies.push(body.messages.map((m: Any) => typeof m.content === "string" ? m.content : JSON.stringify(m.content)));
  if (body.stream) return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
  return Response.json({ choices: [{ message: { content: answer }, finish_reason: "stop" }] });
};
const start = () => {
  saveUserIdentities([{ id: "me", name: "小晴" } as Any]);
  const { id } = newChar(), b = loadBindingConfig();
  saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, userIdentityId: "me" } });
  return id;
};
/** 沒寫原因、寫了原因各送一次：都只打一次，後者只多了最後那一則 */
async function both(send: (reason: string) => Promise<unknown>, reply: string, has: string[]) {
  const seen: string[][] = [];
  for (const reason of ["", WHY]) { bodies = []; answer = reply; await send(reason); assert.equal(bodies.length, 1, "一次一個請求"); seen.push(bodies[0]); }
  const [plain, told] = seen;
  assert.ok(!plain.join("\n").includes(TITLE), "沒寫原因不送");
  assert.equal(told.join("\n").split(TITLE).length, 2, "只有一份");
  const last = told.slice(-1)[0];
  for (const part of [TITLE, `「${WHY}」`, "小晴", ...has]) assert.ok(last.includes(part), `最後一則要有：${part}`);
  return last;
}

test("漫卷：送出原因和被退回的那段，標籤不帶", async () => {
  const id = start(), session = createOrGetVnSession(id);
  pushVnMessage({ sessionId: session.id, role: "user", rawContent: "推門", chapterIndex: 0 });
  const history = loadVnMessages(session.id);
  const last = await both(reason => generateVnCompletion(id, history, reason ? { reason, rejected: "<content><scene bg=\"海邊\">他笑得很大聲。</scene></content>" } : undefined), "<content><scene>他沒說話。</scene></content>", ["他笑得很大聲。", "這一段"]);
  assert.doesNotMatch(last, /<scene/);
});

test("共創：正文交代已存進章節的改那裡；討論用回覆的說法", async () => {
  const id = start(), made = cocreate.createCoCreateSession("試寫", id);
  for (const mode of ["write", "discuss"] as const) {
    const say = (role: string, content: string, over = {}) => ({ ...cocreate.createCoCreateMessage(role as Any, mode, content, "x", made.activeChapterId), ...over });
    const draft = { ...made, messages: [say("user", "他推開門。")] } as Any;
    const replaced = [say("assistant", "門後是海。"), say("assistant", "看不到的紀錄", { promptHidden: true }), say("user", "海上有船。"), say("assistant", "船上沒有人。")] as Any;
    const last = await both(reason => generateCoCreateReply(draft, mode, undefined, { replaced, reason }), "門後是一條街。", ["門後是海。"]);
    assert.doesNotMatch(last, /看不到的紀錄|船上沒有人/);
    assert.equal(last.includes("已經存進章節"), mode === "write");
  }
});

test("黑市：被退回的那則帶上，畫布程式碼不帶", async () => {
  const id = start();
  const owned = market.copyBlackMarketTheaterToVault({ ...BLACK_MARKET_BUILTIN_THEATERS[0], source: "community", id: "play", title: "夜班", authorId: "seller", price: 0 } as Any).ownedTheater!;
  await both(async reason => {
    const s = market.startBlackMarketSceneSession({ localTheaterId: owned.localId, characterId: id, characterName: "阿澈", userName: "小晴" }).session!;
    market.appendBlackMarketSceneMessage(s.id, "user", "推門");
    const target = market.appendBlackMarketSceneMessage(s.id, "assistant", "他笑得很大聲。\n```html\n<b>畫布</b>\n```")!.messages.at(-1)!.id;
    await generateBlackMarketSceneReply(s.id, "推門", { replaceFrom: target, reason });
    market.discardBlackMarketSceneSession(s.id);
  }, "他沒說話。", ["他笑得很大聲。"]).then(last => assert.doesNotMatch(last, /畫布/));
});

test("獨家特調：重說才帶原因和原本那條", async () => {
  start();
  mixDb.saveMixMaterial({ id: "c", kind: "character", name: "甲", charName: "甲", openings: ["嗨"], createdAt: 1, updatedAt: 1 } as Any);
  await both(async reason => {
    const s = startMixSession({ id: "r", name: "r", createdAt: 1, updatedAt: 1, slots: { character: [{ materialId: "c" }] } } as Any, { userName: "小晴" });
    mixDb.saveMixSession({ ...s, turns: [...s.turns, { id: "u", role: "user", text: "喝茶", createdAt: 1 }, { id: "a", role: "assistant", text: "他笑得很大聲。", createdAt: 2 }] });
    await rerollMixReply(s.id, undefined, undefined, reason);
    assert.equal(mixDb.getMixSession(s.id)!.turns.at(-1)!.text, "他沒說話。");
    assert.ok(!JSON.stringify(mixDb.getMixSession(s.id)).includes(WHY), "原因不存進對局");
  }, "他沒說話。", ["他笑得很大聲。"]);
});

test("棲所：兩種重新整理都送，現在的房間不重複附一次", async () => {
  const id = start(), rooms = [{ id: "room", name: "臥室", description: "", furniture: [{ id: "desk", label: "書桌", icon: "", position: "center", items: [{ id: "a", name: "粉紅色抱枕", preview: "很軟" }] }] }] as Any;
  for (const mode of ["full", "items"] as const) {
    await saveDwellingLayout(id, { rooms } as Any);
    const last = await both(reason => generateDwellingLayout(id, mode, reason), JSON.stringify({ rooms }), [mode === "full" ? "重新佈置" : "更新物品"]);
    assert.doesNotMatch(last, /退回的內容|抱枕/);
  }
});

test("各 App 的說法：沒寫是空的；共創以外不提章節；房間的意見禁止寫進物品", () => {
  assert.equal(buildRoomsRewriteNote({ reason: " \n", user: "小晴", items: false }), "");
  assert.doesNotMatch(buildRewriteNote({ reason: WHY, rejected: "", user: "小晴", kind: "prose" }), /章節/);
  assert.match(buildRewriteNote({ reason: "太短", rejected: "", user: "小晴", kind: "cocreate" }), /寫完整、寫細/);
  assert.match(buildRoomsRewriteNote({ reason: WHY, user: "小晴", items: true }), /禁止寫進房間/);
});

test("原因不存：五個畫面都只放記憶體", () => {
  for (const file of ["vn/vn-player", "cocreate/cocreate-app", "shopping/black-market-app", "mixology/mixology-game", "dwelling/dwelling-app"]) {
    const text = readFileSync(new URL(`../../components/${file}.tsx`, import.meta.url), "utf8");
    assert.ok(text.includes("<RewriteReason"), file);
    assert.doesNotMatch(text, /(?:kvSet|localStorage\.setItem|persistSession|saveMixSession|saveDwellingLayout|pushVnMessage|appendBlackMarketSceneMessage)\([^;]*rewrite(?:Reason|Draft)/, file);
  }
});

test("他夾在聊天裡寫的信：也禁止替她決定或說話", () => {
  const id = start(); setHisLettersOn(id, true);
  assert.equal(hisLetterOffer(id, "小晴", { his: "", hers: "" }).split("禁止替小晴決定或說話").length, 2);
});
