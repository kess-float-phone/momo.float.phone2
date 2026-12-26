import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { displayShoppingAmount, displayShoppingPrice } from "../../lib/shopping-price-display";
import { wrapTextToLines } from "../../lib/reading-line-wrap";
import { CHECKPHONE_APP_SPECS, checkPhoneUiLabel } from "../../lib/checkphone-config";

const wrap = (text: string, width: number, offset = 0) => wrapTextToLines(text, width, t => Array.from(t).length, offset);

test("購物價格：畫面統一 NT$，千分位跟合計一致", () => {
  assert.equal(displayShoppingPrice("¥1160"), "NT$1,160");
  assert.equal(displayShoppingPrice("￥ 99.5"), "NT$99.5");
  assert.equal(displayShoppingPrice("$290"), "NT$290");
  assert.equal(displayShoppingPrice("NT$290"), "NT$290");
  assert.equal(displayShoppingPrice("US$20"), "US$20");
  assert.equal(displayShoppingPrice("NT$12800.50"), "NT$12,800.50");
  assert.equal(displayShoppingPrice("NT$1,260"), "NT$1,260");
  assert.equal(displayShoppingPrice("US$1200"), "US$1,200");
  assert.equal(displayShoppingPrice("1260"), "1,260");
  assert.equal(displayShoppingPrice(undefined), "");
  assert.equal(displayShoppingAmount(1160), "NT$1,160");
  assert.equal(displayShoppingAmount(10000.5), "NT$10,000.5");
});

test("閱讀斷行：句讀不落行首、開引號不落行尾，字一個不少", () => {
  assert.deepEqual(wrap("一二三四五。六", 5), ["一二三四", "五。六"]);
  assert.deepEqual(wrap("一二三四。」六", 5), ["一二三", "四。」六"]);
  assert.deepEqual(wrap("一二三四「五六", 5), ["一二三四", "「五六"]);
  assert.deepEqual(wrap("一二三四五六", 5), ["一二三四五", "六"]);
  assert.deepEqual(wrap("一二三四五", 5, 2), ["一二三", "四五"]);
  assert.deepEqual(wrap("", 5), [""]);
  const long = "「妳又來了。」他沒有回頭，手上的布停了一下……「嗯。」，，，，，，，又繼續往下擦。";
  for (let w = 1; w < 12; w += 1) {
    const lines = wrap(long, w);
    assert.equal(lines.join(""), long);
    assert.ok(lines.every(l => Array.from(l).length <= Math.max(w, 1)));
  }
});

test("查手機用詞：只換畫面上的字，送進提示詞的 label 不動", () => {
  assert.equal(checkPhoneUiLabel(CHECKPHONE_APP_SPECS.messages.label), "訊息");
  assert.equal(checkPhoneUiLabel(CHECKPHONE_APP_SPECS.takeout.label), "外送");
  assert.equal(checkPhoneUiLabel(CHECKPHONE_APP_SPECS.email.label), "信箱");
  assert.equal(checkPhoneUiLabel(CHECKPHONE_APP_SPECS.chat.label), "聊天");
  assert.equal(CHECKPHONE_APP_SPECS.messages.label, "資訊");
});
