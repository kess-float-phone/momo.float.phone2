import "../memory/helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {extractScopedReplies as extract,resolveScopedComment as find} from "../../lib/moments-reply-target";
import {localFn} from "./extract";
const canSee=localFn("lib/character-world-storage.ts","canCharacterSeeMomentPost");
const comments=[{id:"a",content:"好",createdAt:"2025-01-01T00:01:00+08:00"},{id:"b",content:"好",createdAt:"2024-12-31T23:30:00Z"}];
test("control 可見名單、空白、刪除目標及優先編號",()=>{
 const userPost={authorType:"user",visibility:["a"]};assert.ok(canSee(userPost,"a"));assert.ok(!canSee(userPost,"b"));
 assert.equal(find("好",[]),null);assert.equal(find("   ",comments),null);assert.equal(find("好",comments,["b"])?.id,"b");
 assert.equal(extract("[回覆 「好」]🙂[/回覆]",comments).replies.length,1);
 assert.equal(extract("[回覆 c8]嗨[/回覆]",comments).dropped,1);
});
test("P01 雙層直角引號也能找到留言",()=>assert.equal(extract("[回覆 『好』]🙂[/回覆]",comments.slice(0,1)).replies.length,1));
test("P02 同字留言選絕對時間最新一筆",()=>assert.equal(find("好",comments)?.id,"b"));
