import { test } from "node:test";
import assert from "node:assert/strict";
import { canSendRealMoney, crossWorldMoneyLine } from "../../lib/real-world/money";
import { currencyForPlace } from "../../lib/currency";
import type { RealWorldSettings } from "../../lib/real-world/types";

const ch = (extra: Record<string, unknown>) => ({ city: "", virtualName: "", worldView: "default", meetMode: "", meetNote: "", relations: [], ...extra });
const settings = {
  weatherEnabled: false,
  user: { city: "台北", virtualName: "" },
  characters: {
    same: ch({ worldView: "same" }),
    far: ch({ worldView: "same_far" }),
    sameNo: ch({ worldView: "same", meetMode: "no" }),
    parallel: ch({ worldView: "parallel", virtualName: "衛島", city: "上海" }),
    fiction: ch({ worldView: "aware_fiction" }),
    self: ch({ worldView: "ai_self" }),
    special: ch({ worldView: "parallel", meetMode: "special" }),
  },
} as unknown as RealWorldSettings;

test("隔著世界給不了真的錢：平行、架空、本體、不能見面都擋；同世界與遠距離照舊", () => {
  assert.equal(canSendRealMoney("same", settings), true);
  assert.equal(canSendRealMoney("far", settings), true);
  assert.equal(canSendRealMoney("unset", settings), true);
  assert.equal(canSendRealMoney("sameNo", settings), false);
  assert.equal(canSendRealMoney("parallel", settings), false);
  assert.equal(canSendRealMoney("fiction", settings), false);
  assert.equal(canSendRealMoney("self", settings), false);
  assert.equal(canSendRealMoney("special", settings), false);
});

test("提示詞：不發轉帳紅包代付、不提共用帳戶密碼，改用話語與約定", () => {
  const line = crossWorldMoneyLine("小美");
  for (const k of ["[轉賬]", "[紅包]", "[代付請求]", "密碼", "約定"]) assert.ok(line.includes(k), k);
});

test("虛構地名（衛島）認不出國家就是新台幣", () => {
  assert.equal(currencyForPlace("衛島").symbol, "NT$");
});
