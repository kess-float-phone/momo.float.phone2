// 轉帳的系統訊息改用「轉帳」後，新舊寫法都要認得（舊紀錄和給模型的格式仍是「轉賬」）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAIResponse } from "../../lib/rich-message-parser";
import { parseStateValues } from "../../lib/state-value-parser";

const typesOf = (text: string) => JSON.stringify(parseAIResponse(text, []));

for (const word of ["轉賬", "轉帳", "转账"]) {
  test(`${word}：發出、領取、拒收都認得`, () => {
    assert.match(typesOf(`[${word}:50:午餐]`), /"mediaType":"transfer"/);
    assert.match(typesOf(`[領取${word}]`), /accept_transfer/);
    assert.match(typesOf(`[拒收${word}]`), /decline_transfer/);
    assert.match(typesOf(`[小星領取了小美的${word}]`), /accept_transfer/);
    assert.match(typesOf(`[小星退回了小美的${word}]`), /decline_transfer/);
    assert.deepEqual(parseStateValues(`[${word}:50]`).stateValues, []);
  });
}
