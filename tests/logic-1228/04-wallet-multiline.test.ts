import "../memory/helpers/env";
import assert from "node:assert/strict";
import test from "node:test";
import {parseMoneyInput} from "../../lib/chat-money";
test("WX01 兩筆金額不可拼成一筆 12 元",()=>{
  assert.equal(parseMoneyInput("1\n2").amount,0);
});
