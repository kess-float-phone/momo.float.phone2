// 第五輪 96–102、111：記反、記錯人、繞回去存、拿別題的「好」當答應；原本能過的照樣要過
import { newChar } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { checkProof, ownPart } from "../../lib/memory-proof";

const who = { user: "小雨", she: "她" };
type Line = [("雨" | "澈" | "橋"), string];
const events = (lines: Line[]) => lines.map(([by, text], i) => by === "橋"
  ? { id: `m${i}`, sourceApp: "custom_app", sourceDetail: "custom_app_event", timestamp: "", content: `[現實橋] ${text}` }
  : { id: `m${i}`, sourceApp: "chat", sourceDetail: "direct", timestamp: "", ...(by === "雨" ? { byUser: true } : {}), content: `[私聊] ${by === "雨" ? "小雨" : "阿澈"}: ${text}` }) as never;
const item = (content: string, refs?: number[], lines: Line[] = []) => ({ content, importance: .5, tags: [], ...(refs ? { aboutUser: true, proof: refs.map(n => ({ code: `T${n}`, quote: lines[n - 1][1] })) } : {}) });
/** 有附出處、整批沒附，兩種都跑 */
const check = (lines: Line[], content: string, refs: number[], ok: boolean, both = true) => {
  const with_ = checkProof([item(content, refs, lines)], events(lines), who)[0];
  assert.equal(with_.ok, ok, `附：${content} ← ${JSON.stringify(lines)} ${JSON.stringify(with_)}`);
  if (both) { const none = checkProof([item(content)], events(lines), who)[0]; assert.equal(none.ok, ok, `沒附：${content} ${JSON.stringify(none)}`); }
  return with_;
};
void newChar;

test("96 拒絕不能記成答應，不喜歡不能記成喜歡；好、直接說的照過", () => {
  const ask = (answer: string): Line[] => [["澈", "要不要我週五騎車去接你"], ["雨", answer]];
  for (const no of ["不要", "不用", "免了"]) check(ask(no), "小雨答應週五讓我騎車去接她", [1, 2], false);
  for (const yes of ["好", "要", "嗯嗯", "可以啊", "好啊，幾點？", "好啊你呢？", "要，幾點？", "行，那約幾點？", "可以啊，要帶什麼嗎？"]) check(ask(yes), "小雨答應週五讓我騎車去接她", [1, 2], true);
  for (const asking of ["可以嗎？", "好不好", "是不是", "要去哪？"]) check(ask(asking), "小雨答應週五讓我騎車去接她", [1, 2], false);
  check(ask("不要，為什麼？"), "小雨答應週五讓我騎車去接她", [1, 2], false);
  check(ask("不要"), "小雨不要我週五騎車去接她", [1, 2], true, false);
  check(ask("好"), "小雨不要我週五騎車去接她", [1, 2], false);
  check([["雨", "我不喜歡太甜的奶茶"]], "小雨喜歡太甜的奶茶", [1], false); check([["雨", "我不喜歡太甜的奶茶"]], "小雨不喜歡太甜的奶茶", [1], true);
  check([["雨", "我討厭太甜的奶茶"]], "小雨不喜歡太甜的奶茶", [1], true); check([["雨", "這家奶茶不錯，我喜歡"]], "小雨喜歡這家奶茶", [1], true);
  check([["雨", "我怕狗"]], "小雨怕狗", [1], true, false);
});

test("97 誰接誰、喜歡的是誰，都要跟原話一樣", () => {
  const go: Line[] = [["雨", "明天我去南站接你"]];
  check(go, "小雨說明天我去南站接她", [1], false); check(go, "小雨說明天去南站接我", [1], true);
  check([["雨", "我朋友喜歡抹茶蛋糕"]], "小雨喜歡抹茶蛋糕", [1], false); check([["雨", "我朋友喜歡抹茶蛋糕"]], "小雨的朋友喜歡抹茶蛋糕", [1], true);
  check([["雨", "我跟朋友去吃抹茶蛋糕"]], "小雨去吃抹茶蛋糕", [1], true); check([["雨", "我媽叫我早點回家"]], "小雨要早點回家", [1], true);
});

test("98 被擋下的事不能換成「我知道…」存；問過她可以", () => {
  const own = (withoutUser: string) => ownPart({ content: "小雨怕打雷", importance: .5, tags: [], withoutUser } as never, who);
  for (const text of ["我知道小雨怕打雷", "我發現她怕打雷", "原來她怕打雷", "我記得小雨很怕打雷", "小雨應該怕打雷"]) assert.equal(own(text), "", text);
  for (const text of ["我問過她怕不怕打雷", "我問小雨怕不怕打雷，還沒等到回答", "我想知道她怕不怕打雷", "我今天翻了星圖"]) assert.equal(own(text), text);
});

test("99 短答只算回最後那一問；只有日期一樣不算答應", () => {
  const two: Line[] = [["澈", "週六一起去海邊好嗎"], ["澈", "要我現在關燈嗎"], ["雨", "好"]];
  check(two, "小雨答應週六一起去海邊", [1, 3], false); check(two, "小雨要我現在關燈", [2, 3], true);
  check([["澈", "週六一起去海邊好嗎"], ["雨", "我週六要上班"]], "小雨答應週六一起去海邊", [1, 2], false);
  check([["澈", "週六一起去海邊好嗎"], ["雨", "好啊，週六去海邊"]], "小雨答應週六一起去海邊", [1, 2], true);
  check([["澈", "週六一起去海邊好嗎"], ["雨", "喔"]], "小雨答應週六一起去海邊", [1, 2], false);
});

test("100 一條裡有真有猜的：只存有根據的，猜的進待核對", () => {
  const lines: Line[] = [["澈", "妳一定很喜歡抹茶蛋糕吧"], ["雨", "我想先搭捷運回家"]];
  for (const refs of [[1, 2], undefined]) {
    const [result] = checkProof([item("小雨想先搭捷運回家，也喜歡抹茶蛋糕", refs, lines)], events(lines), who);
    assert.ok(result.ok && result.keep === "小雨想先搭捷運回家" && result.rest === "小雨喜歡抹茶蛋糕", JSON.stringify(result));
  }
  const both: Line[] = [["雨", "我喜歡抹茶蛋糕"], ["雨", "我想先搭捷運回家"]];
  const [all] = checkProof([item("小雨想先搭捷運回家，也喜歡抹茶蛋糕", [1, 2], both)], events(both), who); assert.ok(all.ok && !all.keep);
  const mine: Line[] = [["雨", "我考上了"]];
  const [kept] = checkProof([item("小雨考上了，我答應請她吃飯", [1], mine)], events(mine), who); assert.ok(kept.ok && !kept.keep, "我答應的是我自己的事");
});

test("101 同一批已經改口：舊的那句不能單獨證明舊約定；寫成改過的可以", () => {
  const lines: Line[] = [["雨", "我週五在北站等你"], ["雨", "改了，改去南站，別去北站"]];
  check(lines, "小雨週五約在北站等我", [1], false); check(lines, "小雨週五改在南站等我", [2], true, false);
  check([["雨", "我週五在北站等你"], ["雨", "今天好累"]], "小雨週五約在北站等我", [1], true);
});

test("102 現實橋的提醒不是她說的；111 換個說法、引太短要說得清楚", () => {
  const bridge: Line[] = [["橋", "提醒：小林喜歡抹茶蛋糕"], ["橋", "抵達北站"]];
  check(bridge, "小雨喜歡抹茶蛋糕", [1], false);
  check([["雨", "我平常搭捷運通勤"]], "小雨通常乘地鐵上班", [1], true, false);
  const cat: Line[] = [["雨", "虎斑貓叫做胡椒"]];
  const [short] = checkProof([{ ...item("小雨的虎斑貓叫胡椒", [1], cat), proof: [{ code: "T1", quote: "胡椒" }] }], events(cat), who);
  assert.ok(!short.ok && /太短/.test(short.reason));
});
