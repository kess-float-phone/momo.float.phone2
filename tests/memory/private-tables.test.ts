// 同一張桌子、同一本書、替他生配角：有別的角色看得到時，兩個人私下親密的不帶；只有他一位時照舊
import { calls, newChar, put, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildGameRolePackage } from "../../lib/game-engine";
import { isAloneAtTable } from "../../lib/game-access";
import { generateAnnotations, previewReadingAnnotationPrompt, previewReadingDiscussPrompt } from "../../lib/reading-engine";
import { generateSupportingCharacters } from "../../lib/npc-generator";
import { loadChatSessions } from "../../lib/chat-storage";

type Any = any;
const PLAN = "約好下次去燈塔看流星", ALLERGY = "對燈塔旁的海鮮過敏", DATE = "約好下次去燈塔挑情趣用品", CORE = "上次在燈塔後面親熱";
async function someone() {
  const { id, sid } = newChar({ name: "周遠" });
  for (const [i, text] of [PLAN, ALLERGY, DATE].entries()) await put(id, `${id}m${i}`, text, /約好/.test(text) ? { category: "promise" } : {});
  await put(id, `${id}core`, CORE, { type: "core" });
  return { id, sid };
}
function check(text: string, where: string, alone = false) {
  for (const part of [PLAN, ALLERGY]) assert.ok(text.includes(part), `${where} 少了「${part}」`);
  for (const part of ["情趣", "親熱"]) assert.equal(text.includes(part), alone, `${where}：${part}`);
}

test("小遊戲角色包：同桌有別人或不確定時不帶，只有他一位才帶；輕量、完整都一樣", async () => {
  const { id } = await someone();
  for (const mode of ["light", "full"] as const) {
    const pack = async (alone?: boolean) => JSON.stringify(await buildGameRolePackage({ characterId: id, mode, recent: mode === "light", activationContext: "燈塔", alone }));
    check(await pack(), `${mode} 沒說`); check(await pack(false), `${mode} 有別人`); check(await pack(true), `${mode} 只有他`, true);
  }
});

test("是不是只有一位：選了兩位、一次要兩位、連線、不知道還有誰，都當作有別人", () => {
  const at = (over: object) => isAloneAtTable({ said: false, chosenIds: [], requestedIds: ["a"], online: false, ...over });
  assert.equal(at({}), false); assert.equal(at({ said: true }), true); assert.equal(at({ chosenIds: ["a"] }), true);
  for (const over of [{ chosenIds: ["a", "b"] }, { chosenIds: ["a", "b"], said: true }, { chosenIds: ["b"], said: true }, { requestedIds: ["a", "b"], said: true }, { said: true, online: true }, { chosenIds: ["a"], online: true }]) assert.equal(at(over), false, JSON.stringify(over));
});

test("內建遊戲：真心話只有一位角色時才說 alone，鬥地主三家永遠不說", () => {
  const truth = fs.readFileSync("public/game-builtins/truth-or-dare.html", "utf8"), cards = fs.readFileSync("public/game-builtins/doudizhu.html", "utf8");
  assert.match(truth, /API\.lightPkg\(id, S\.seats\.filter\(s=>s\.type==="char"\)\.length===1\)/); assert.doesNotMatch(cards, /alone/);
});

test("陪讀：批註會留在書裡，第一位寫的時候還沒有別人也不帶；討論附了其他角色的批註才不帶", async () => {
  const { id, sid } = await someone(), book = { id: "b", title: "燈塔", author: "" } as Any, chapter = { index: 0, title: "燈塔", paragraphs: ["他們走到燈塔。"] } as Any;
  const note = (characterId: string) => ({ id: characterId, bookId: "b", chapterIndex: 0, paragraphIndex: 0, characterId, characterName: "某人", content: "風很大" }) as Any;
  const session = loadChatSessions().find(item => item.id === sid)!;
  check(JSON.stringify((await previewReadingAnnotationPrompt(book, chapter, [], id)).messages), "第一位寫批註");
  setModel(() => "[批註:1]風很大[/批註]"); calls.length = 0;
  await generateAnnotations(book, chapter, [], id); assert.ok(calls.length); check(JSON.stringify(calls), "第一位真的送出");
  for (const [who, alone] of [["other", false], [id, true]] as const) {
    check(JSON.stringify((await previewReadingAnnotationPrompt(book, chapter, [note(who)], id)).messages), `批註 ${who}`);
    check(JSON.stringify((await previewReadingDiscussPrompt(session, book, { chapterTitle: "燈塔", chapterContent: "他們走到燈塔。", focusChapterIndex: 0, paragraphIndexes: [0], annotations: [note(who)] } as Any, id)).messages), `討論 ${who}`, alone);
  }
});

test("生配角：配角是另一個人，不寫進兩個人私下的事", async () => {
  const { id } = await someone(); setModel(() => "[配角]\n名字：林澄\n人設：畫家\n[/配角]");
  await generateSupportingCharacters(id, "燈塔的人", 1).catch(() => undefined);
  assert.ok(calls.length); check(JSON.stringify(calls), "生配角");
});
