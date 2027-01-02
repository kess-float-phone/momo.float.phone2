// 檢視器抓到的四件：說話方式抓對節、線上世界書只掃對話、舊的查詢結果縮短、提前醒
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { foldOldToolResults } from "../../lib/old-tool-results";
import { buildPersonaAnchor } from "../../lib/persona-anchor";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { buildRoutineNowLines } from "../../lib/char-routine";
import { onTaipeiDevice } from "./helpers/taipei";
onTaipeiDevice("日記的日程");

const styleOf = (persona: string) => /說話方式：(.*)/.exec(buildPersonaAnchor({ character: { id: "x", name: "周遠", persona, personality: "" } as never, userName: "小滿", aiSelf: false }))?.[1] ?? "";

test("說話方式：有專門一節就照那節；線下怎麼敘事的不拿；卡片用「你」叫角色自己時不當成對使用者說", () => {
  const card = "這張卡裡，「你」是周遠，另一個人一律寫{{user}}。\n\n對使用者使用第二人稱「你」。（線下劇情一律用第三人稱敘事，稱呼寫成「他」。）\n• 做菜：你自稱「免費大廚」。\n____\n十一、你怎麼說話\n自然、口語、靈活。\n• 不說教。\n____\n十二、別的\n愛用的口頭禪是別的。";
  assert.equal(styleOf(card), "自然、口語、靈活。不說教。");
  assert.doesNotMatch(styleOf("你是周遠。\n\n線下劇情的語氣用第三人稱。\n說話慢，語氣很淡。"), /第三人稱/);
});

test("舊的查詢結果：剛查完那幾輪原樣，之後縮成一行；原本那份不動", () => {
  const long = `以下是系統處理結果：\n<action_result name="網頁搜尋">以下是「豆漿」的實際搜尋結果（來源：Brave API）：\n${"https://example.com/abc 說明 ".repeat(40)}</action_result>\n請基於以上結果，繼續`;
  const turn = (n: number) => [{ id: `u${n}`, role: "user", content: "嗯" }, { id: `a${n}`, role: "assistant", content: "好" }];
  const at = (after: number) => [{ id: "u", role: "user", content: "查豆漿" }, { id: "t", role: "tool", mediaType: "tool_result", content: long }, { id: "a", role: "assistant", content: "查到了" }, ...Array.from({ length: after }, (_, i) => turn(i)).flat()] as never[];
  assert.equal(foldOldToolResults(at(2))[1].content, long);
  const history = at(3);
  assert.equal(foldOldToolResults(history)[1].content, "[已搜尋：豆漿]");
  assert.equal((history[1] as { content: string }).content, long);
  const native = [{ id: "t", role: "tool", mediaType: "tool_result", content: "x".repeat(500), nativeToolResult: { toolCallId: "c1", name: "檢視網頁", content: "x".repeat(500) } }, ...turn(1), ...turn(2), ...turn(3)] as never[];
  assert.deepEqual([foldOldToolResults(native)[0].nativeToolResult?.toolCallId, foldOldToolResults(native)[0].nativeToolResult!.content.length < 120], ["c1", true]);
});

test("提前醒：昨晚睡過了，日程還排著睡覺時不寫「還沒睡」", () => {
  const now = new Date("2026-12-22T00:00:00Z"); // 台北 08:00
  const history = [{ id: "u", role: "user", content: "晚安", createdAt: "2026-12-21T17:50:00Z" }, { id: "a", role: "assistant", content: "晚安", createdAt: "2026-12-21T17:51:00Z" }] as never[];
  const lines = buildRoutineNowLines({ sleepStart: "23:30", sleepEnd: "06:30", busy: [], regularity: "normal" } as never, history, now, "Asia/Taipei", { sleepWindows: [[420, 540]] } as never, "reply").join("\n");
  if (lines.includes("昨晚聊到")) assert.doesNotMatch(lines, /還沒睡/);
});

test("朋友圈：最早那版簡體雙語規則換成現在的，自己寫的不動；發文前看得到自己發過的，已經在裡面的不重列", async () => {
  const { DEFAULT_MOMENTS_BILINGUAL_PROMPT: now, normalizeStoredBilingualPrompt } = await import("../../lib/bilingual-prompt-defaults");
  assert.equal(normalizeStoredBilingualPrompt("【朋友圈双语规则（仅非中文角色使用，中文角色忽略此规则)】\n- 对应的简体中文译文", now), now);
  assert.equal(normalizeStoredBilingualPrompt("我自己寫的規則", now), "我自己寫的規則");
  assert.equal(normalizeStoredBilingualPrompt(`${now}\n我加的`, now), `${now}\n我加的`);
  const { addMomentPost } = await import("../../lib/moments-storage");
  const { ownRecentPostsBlock } = await import("../../lib/moments-engine");
  const { id } = newChar({ name: "周遠" });
  for (const content of ["碼頭的風很大", "修好一艘舊船"]) addMomentPost({ authorType: "character", authorId: id, content, visibility: [id] } as never);
  assert.match(ownRecentPostsBlock(id, []), /碼頭的風很大/);
  assert.doesNotMatch(ownRecentPostsBlock(id, [{ content: "動態：碼頭的風很大" }]), /碼頭/);
  assert.equal(ownRecentPostsBlock("別人", []), "");
});

test("日記的日程：只帶昨天、今天和之後約好的", async () => {
  const { saveCalendarWeekPlan } = await import("../../lib/calendar-storage"), { buildRecentDaysSchedule } = await import("../../lib/group-schedule");
  const { getWeekStartIso } = await import("../../lib/calendar-utils");
  const { id } = newChar({ name: "周遠" });
  const now = new Date("2026-12-23T00:09:00Z"), zone = "Asia/Taipei"; // 星期三 08:09
  const item = (n: number, date: string, title: string, more = {}) => ({ id: `i${n}`, date, weekday: "", startTime: "14:00", endTime: "15:00", location: "碼頭", title, colorKey: "blue", source: "generated", createdAt: "", updatedAt: "", ...more });
  saveCalendarWeekPlan({ ownerType: "character", ownerId: id, weekStart: getWeekStartIso(new Date(2026, 11, 23)), items: [item(1, "2026-12-21", "前天的事"), item(2, "2026-12-22", "昨天的事"), item(3, "2026-12-23", "今天下午的事"), item(4, "2026-12-25", "後天的瑣事"), item(5, "2026-12-26", "約好看船", { kind: "meetup", agreed: true })] } as never);
  const text = buildRecentDaysSchedule(id, now);
  assert.ok(text.includes("昨天的事") && text.includes("今天下午的事"), text);
  assert.ok(text.includes("約好看船"), text);
  assert.ok(!text.includes("前天的事") && !text.includes("後天的瑣事"), text);
});
