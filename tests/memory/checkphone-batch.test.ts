import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { splitCheckPhoneBatchOutput } from "../../lib/checkphone-batch-split";
import { applyTaggedFieldKeyAliases, upgradeLegacyCheckPhoneGuard } from "../../lib/checkphone-text-compat";
import {
  DEFAULT_CHECKPHONE_BILINGUAL_PROMPT,
  LEGACY_CHECKPHONE_BILINGUAL_PROMPT_EN,
  normalizeCheckPhoneBilingualPrompt,
} from "../../lib/bilingual-prompt-defaults";

const ids = ["notes", "email", "xiaohongshu"] as const;

test("查手機批次：全部段落完整時沒有截斷", () => {
  const raw = [
    "<<<APP:notes>>>", "#備忘錄1", "[標題]a", "<<<END_APP>>>",
    "<<<APP:email>>>", "#郵件1", "<<<END_APP>>>",
    "<<<APP:xiaohongshu>>>", "#首頁筆記1", "<<<END_APP>>>",
  ].join("\n");
  const split = splitCheckPhoneBatchOutput(raw, ids);
  assert.deepEqual(split.truncated, []);
  assert.deepEqual(split.missing, []);
  assert.equal(split.sections.get("notes")?.text, "#備忘錄1\n[標題]a");
  assert.equal(split.sections.get("email")?.complete, true);
});

test("查手機批次：最後一段沒收尾時保留截到的內容並標成截斷", () => {
  const raw = [
    "<<<APP:notes>>>", "#備忘錄1", "<<<END_APP>>>",
    "<<<APP:email>>>", "#郵件1", "<<<END_APP>>>",
    "<<<APP:xiaohongshu>>>", "#首頁筆記1", "[標題]被切", "[正文]寫到一半",
  ].join("\n");
  const split = splitCheckPhoneBatchOutput(raw, ids);
  assert.deepEqual(split.truncated, ["xiaohongshu"]);
  assert.deepEqual(split.missing, []);
  const section = split.sections.get("xiaohongshu");
  assert.equal(section?.complete, false);
  assert.match(section?.text ?? "", /寫到一半$/);
});

test("查手機批次：沒收尾的段落只切到下一個 APP 標記；完全沒出現的列為缺少", () => {
  const raw = ["<<<APP:notes>>>", "#備忘錄1", "<<<APP:email>>>", "#郵件1", "<<<END_APP>>>"].join("\n");
  const split = splitCheckPhoneBatchOutput(raw, ids);
  assert.equal(split.sections.get("notes")?.text, "#備忘錄1");
  assert.deepEqual(split.truncated, ["notes"]);
  assert.deepEqual(split.missing, ["xiaohongshu"]);
});

test("查手機批次：同一應用出現兩次時用完整的那段", () => {
  const raw = ["<<<APP:notes>>>", "完整", "<<<END_APP>>>", "<<<APP:notes>>>", "殘缺"].join("\n");
  const split = splitCheckPhoneBatchOutput(raw, ["notes"]);
  assert.equal(split.sections.get("notes")?.text, "完整");
  assert.deepEqual(split.truncated, []);
});

test("查手機標籤：新舊寫法都換到同一個內部鍵名", () => {
  assert.equal(applyTaggedFieldKeyAliases("類型"), "型別");
  assert.equal(applyTaggedFieldKeyAliases("型別"), "型別");
  assert.equal(applyTaggedFieldKeyAliases("評論2回覆對象"), "評論2回覆物件");
  assert.equal(applyTaggedFieldKeyAliases("評論2回覆物件"), "評論2回覆物件");
  assert.equal(applyTaggedFieldKeyAliases("訊息3類型"), "訊息3型別");
  assert.equal(applyTaggedFieldKeyAliases("傳送者"), "傳送人");
  assert.equal(applyTaggedFieldKeyAliases("對話串ID"), "執行緒ID");
  assert.equal(applyTaggedFieldKeyAliases("帳號"), "帳號");
  assert.equal(applyTaggedFieldKeyAliases("\u8CEC號"), "帳號");
  assert.equal(applyTaggedFieldKeyAliases("作者\u8CEC號"), "作者帳號");
});

test("查手機約束：舊版英文換成繁體，自訂內容不動", () => {
  const legacy = "Do not invent or fabricate any content related to 小美. Any part involving 小美 must be based only on established facts from the provided context, memories, user profile, character data, or existing records. If a user-related fact is not established, keep it vague or omit it instead of imagining specifics.";
  const upgraded = upgradeLegacyCheckPhoneGuard(`<g>\n${legacy}\n</g>`);
  assert.match(upgraded, /不要虛構和小美有關的內容/);
  assert.doesNotMatch(upgraded, /Do not invent/);
  const custom = "Do not invent anything about 小美.";
  assert.equal(upgradeLegacyCheckPhoneGuard(custom), custom);
});

test("查手機雙語：舊英文預設視為沒改過，自訂內容保留", () => {
  assert.equal(normalizeCheckPhoneBilingualPrompt(LEGACY_CHECKPHONE_BILINGUAL_PROMPT_EN), DEFAULT_CHECKPHONE_BILINGUAL_PROMPT);
  assert.equal(normalizeCheckPhoneBilingualPrompt(""), DEFAULT_CHECKPHONE_BILINGUAL_PROMPT);
  assert.equal(normalizeCheckPhoneBilingualPrompt("我自己的規則"), "我自己的規則");
});
