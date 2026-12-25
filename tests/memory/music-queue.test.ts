import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { buildPlayQueue } from "../../lib/music-queue";
import { clampFloatPos } from "../../lib/float-position";
import type { MusicTrack } from "../../lib/music-storage";

const track = (id: string, title = id): MusicTrack => ({ id, title, artist: "a", duration: 1, liked: false, addedAt: "" });
const ids = (list: MusicTrack[]) => list.map(t => t.id);

test("播放佇列：照畫面清單的順序，點的那首用新資料", () => {
  const queue = buildPlayQueue([track("a"), track("b"), track("c")], track("b", "新歌名"));
  assert.deepEqual(ids(queue), ["a", "b", "c"]);
  assert.equal(queue[1].title, "新歌名");
});

test("播放佇列：重複只留一筆；清單裡沒有的歌放最前面", () => {
  assert.deepEqual(ids(buildPlayQueue([track("a"), track("b"), track("a")], track("b"))), ["a", "b"]);
  assert.deepEqual(ids(buildPlayQueue([track("a")], track("x"))), ["x", "a"]);
});

test("播放佇列：超過上限時仍包含點的那首，後面接得下去", () => {
  const list = Array.from({ length: 10 }, (_, i) => track(String(i)));
  assert.deepEqual(ids(buildPlayQueue(list, track("1"), 4)), ["1", "2", "3", "4"]);
  assert.deepEqual(ids(buildPlayQueue(list, track("9"), 4)), ["6", "7", "8", "9"]);
});

test("懸浮播放器：預設位置展開後整張卡片留在畫面內，收合位置不變", () => {
  const screen = { width: 402, height: 874 };
  assert.deepEqual(clampFloatPos({ x: 310, y: 680 }, { width: 260, height: 84 }, screen), { x: 142, y: 680 });
  assert.deepEqual(clampFloatPos({ x: 310, y: 680 }, { width: 72, height: 72 }, screen), { x: 310, y: 680 });
  assert.deepEqual(clampFloatPos({ x: -5, y: 900 }, { width: 260, height: 84 }, screen), { x: 0, y: 790 });
});
