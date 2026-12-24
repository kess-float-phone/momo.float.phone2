import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { currencyOfLabel, formatMoney, mainCurrency, parseMoneyLabel, sumMoneyLabels } from "../../lib/checkphone-money";

test("查手機金額：台幣、美元、人民幣、正負號與「萬」都讀得懂", () => {
  assert.equal(parseMoneyLabel("NT$ 86,000"), 86000);
  assert.equal(parseMoneyLabel("- $32"), -32);
  assert.equal(parseMoneyLabel("NT$ -1,200.5"), -1200.5);
  assert.equal(parseMoneyLabel("+NT$3.2 萬"), 32000);
  assert.equal(parseMoneyLabel("￥48"), 48);
  assert.equal(parseMoneyLabel("待確認"), 0);
});

test("查手機金額：幣別照內容，台幣只顯示 $，沒寫才用角色的幣別", () => {
  assert.equal(currencyOfLabel("NT$ 20"), "$");
  assert.equal(currencyOfLabel("￥20"), "¥");
  assert.equal(currencyOfLabel("20"), null);
  assert.equal(mainCurrency(["NT$ 1", "$2", "¥3"], "¥"), "$");
  assert.equal(mainCurrency(["1", "2"], "¥"), "¥");
});

test("查手機資產：合計不再是 0，不同幣別不混著加", () => {
  assert.equal(formatMoney(sumMoneyLabels(["$ 3,420", "NT$ 86,000"], "$"), "$"), "$89,420");
  assert.equal(sumMoneyLabels(["NT$ 100", "US$ 50", "30"], "$"), 130);
  assert.equal(formatMoney(-12.5, "$"), "-$12.50");
});
