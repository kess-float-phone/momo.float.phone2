// 聊天錢包、紅包、轉帳的幣別：照所在地（現實世界設定的城市／國家），沒設就是新台幣；只換符號不換算。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {
  currencyIconFontRatio,
  formatCardAmount,
  DEFAULT_CURRENCY,
  currencyForCountryCode,
  currencyForPlace,
  formatCurrencyAmount,
  resolveCharacterCurrency,
  resolveSessionCurrency,
  resolveUserCurrency,
} from "../../lib/currency";
import { defaultRealWorldCharacter, defaultRealWorldSettings, saveRealWorldSettings } from "../../lib/real-world/types";
import { formatWalletAmount } from "../../lib/wallet-storage";

test("幣別：國碼優先，看不出來或沒設就是 NT$", () => {
  assert.equal(currencyForCountryCode("tw").symbol, "NT$");
  assert.equal(currencyForCountryCode("JP").symbol, "¥");
  assert.equal(currencyForCountryCode("CN").code, "CNY");
  assert.equal(currencyForCountryCode("FR").symbol, "€");
  assert.equal(currencyForCountryCode("ZZ"), DEFAULT_CURRENCY);
  assert.equal(currencyForCountryCode(""), DEFAULT_CURRENCY);
  // 國碼勝過地名
  assert.equal(currencyForPlace("台北", "KR").code, "KRW");
  assert.equal(currencyForPlace("", null), DEFAULT_CURRENCY);
  assert.equal(currencyForPlace("不知名小鎮", null), DEFAULT_CURRENCY);
});

test("幣別：地名看得出國家時照地名", () => {
  assert.equal(currencyForPlace("臺北市").code, "TWD");
  assert.equal(currencyForPlace("東京").code, "JPY");
  assert.equal(currencyForPlace("上海").code, "CNY");
  assert.equal(currencyForPlace("香港").symbol, "HK$");
  assert.equal(currencyForPlace("首爾").symbol, "₩");
  assert.equal(currencyForPlace("New York").symbol, "$");
  assert.equal(currencyForPlace("倫敦").symbol, "£");
});

test("幣別：角色照自己的城市、使用者照自己的城市、群聊照使用者", () => {
  const s = defaultRealWorldSettings();
  s.user.city = "";
  s.characters.c_tokyo = { ...defaultRealWorldCharacter(), city: "東京" };
  s.characters.c_none = { ...defaultRealWorldCharacter(), city: "" };
  saveRealWorldSettings(s);
  assert.equal(resolveCharacterCurrency("c_tokyo").code, "JPY");
  assert.equal(resolveCharacterCurrency("c_none"), DEFAULT_CURRENCY);
  assert.equal(resolveCharacterCurrency("missing"), DEFAULT_CURRENCY);
  assert.equal(resolveCharacterCurrency(undefined), DEFAULT_CURRENCY);
  assert.equal(resolveUserCurrency(), DEFAULT_CURRENCY);
  assert.equal(resolveSessionCurrency({ isGroup: false, contactId: "c_tokyo" }).code, "JPY");
  assert.equal(resolveSessionCurrency({ isGroup: true, contactId: "c_tokyo" }), DEFAULT_CURRENCY);

  s.user.city = "香港";
  saveRealWorldSettings(s);
  assert.equal(resolveUserCurrency().code, "HKD");
  assert.equal(resolveSessionCurrency({ isGroup: true }).code, "HKD");
});

test("微信橋接卡片金額：照幣別、不是數字回空字串；長符號縮小字級", () => {
  assert.equal(formatCardAmount(520, DEFAULT_CURRENCY), "NT$520");
  assert.equal(formatCardAmount(13.14, currencyForCountryCode("CN")), "¥13.14");
  assert.equal(formatCardAmount(undefined, DEFAULT_CURRENCY), "");
  assert.equal(formatCardAmount(Number.NaN, DEFAULT_CURRENCY), "");
  assert.equal(currencyIconFontRatio("¥"), 0.47);
  assert.ok(currencyIconFontRatio("NT$") < currencyIconFontRatio("HK"));
});

test("金額顯示只換符號：不換算、保留原數字", () => {
  assert.equal(formatCurrencyAmount(1234.5, DEFAULT_CURRENCY, 2), "NT$1,234.50");
  assert.equal(formatCurrencyAmount(-20, currencyForCountryCode("JP")), "-¥20");
  assert.equal(formatWalletAmount(88, DEFAULT_CURRENCY), "NT$88.00");
});
