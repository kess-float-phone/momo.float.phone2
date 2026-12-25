import test from "node:test";
import assert from "node:assert/strict";
import { isPhotoInView, openingBoardView, viewForNewPhoto } from "../../lib/character-board-view";
import { readableMoneyTags } from "../../lib/chat-tag-display";

const size = { width: 402, height: 640 };

test("兩位角色一打開就整張看得到", () => {
  const points = [{ x: 60, y: 60 }, { x: 290, y: 75 }];
  const view = openingBoardView(size, points);
  for (const p of points) assert.ok(isPhotoInView(size, view, p));
});

test("角色很多：不縮到看不清楚，從最上面看起", () => {
  const points = Array.from({ length: 20 }, (_, i) => ({ x: i % 2 ? 230 : 30, y: 60 + Math.floor(i / 2) * 200 }));
  const view = openingBoardView(size, points);
  assert.ok(view.zoom >= 0.6);
  assert.ok(isPhotoInView(size, view, points[0]) && isPhotoInView(size, view, points[1]));
});

test("沒有角色：原點", () => assert.deepEqual(openingBoardView(size, []), { x: 0, y: 0, zoom: 1 }));

test("新照片：看得到就不動，看不到才移過去", () => {
  const view = { x: 0, y: 0, zoom: 1 };
  assert.equal(viewForNewPhoto(size, view, [], { x: 8, y: 16 }), view);
  const near = { x: 8, y: 400 };
  const together = viewForNewPhoto(size, view, [{ x: 20, y: 60 }, { x: 220, y: 60 }], near);
  assert.ok(isPhotoInView(size, together, near) && isPhotoInView(size, together, { x: 20, y: 60 }));
  const far = { x: 8, y: 5000 };
  assert.ok(isPhotoInView(size, viewForNewPhoto(size, view, [{ x: 20, y: 60 }], far), far));
});

test("紅包、轉帳標記換成看得懂的字，其他內容不動", () => {
  assert.equal(readableMoneyTags("[紅包:100:3:奶茶錢]"), "紅包 100（3 個）：奶茶錢");
  assert.equal(readableMoneyTags("給你 [紅包:5.2:愛你]"), "給你 紅包 5.2：愛你");
  assert.equal(readableMoneyTags("[轉賬:50:午餐:周遠:林澄]"), "轉帳 50：午餐（周遠 → 林澄）");
  assert.equal(readableMoneyTags("[轉賬:50:轉賬]"), "轉帳 50");
  assert.equal(readableMoneyTags("[領取紅包] 早點睡"), "[領取紅包] 早點睡");
});
