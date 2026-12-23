import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GEMINI_SAFETY_OPTIONS, geminiSafetySettings, isGeminiSafetyReason, normalizeGeminiSafetyThreshold } from "../../lib/gemini-safety";
import { llmCutReason, LLM_CUT_MESSAGES } from "../../lib/llm-cut";

test("Gemini safetySettings：只用官方五個門檻，四個可調類別同一個值", () => {
  assert.deepEqual(GEMINI_SAFETY_OPTIONS.map(o => o.value), ["OFF", "BLOCK_NONE", "BLOCK_ONLY_HIGH", "BLOCK_MEDIUM_AND_ABOVE", "BLOCK_LOW_AND_ABOVE"]);
  const s = geminiSafetySettings({ geminiSafetyThreshold: "OFF" }, "BLOCK_NONE")!;
  assert.equal(s.length, 4);
  assert.ok(s.every(x => x.threshold === "OFF"));
  assert.deepEqual(s.map(x => x.category), ["HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT"]);
  assert.equal(normalizeGeminiSafetyThreshold("BLOCK_EVERYTHING"), undefined);
});

test("沒選就維持現狀：聊天照舊 BLOCK_NONE，簡單呼叫照舊不送", () => {
  assert.ok(geminiSafetySettings({}, "BLOCK_NONE")!.every(x => x.threshold === "BLOCK_NONE"));
  assert.equal(geminiSafetySettings({}, undefined), undefined);
  assert.match(readFileSync("lib/llm-provider-adapter.ts", "utf8"), /safetySettings: geminiSafetySettings\(config, "BLOCK_NONE"\)/);
  assert.match(readFileSync("lib/api-helpers.ts", "utf8"), /geminiSafetySettings\(config, undefined\)/);
});

test("被 Gemini 安全過濾擋下：提示寫明是 Gemini", () => {
  for (const r of ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII"]) {
    assert.equal(isGeminiSafetyReason(r), true);
    assert.equal(llmCutReason(r), "gemini_safety");
  }
  assert.equal(llmCutReason("content_filter"), "safety");
  assert.match(LLM_CUT_MESSAGES.gemini_safety, /Gemini 的安全過濾/);
  assert.match(readFileSync("lib/chat-engine.ts", "utf8"), /geminiBlockedMessage\(String\(geminiBlock\)\)/);
});

test("API 設定：服務商選 Google 才出現門檻選單，不加任何提示詞", () => {
  const ui = readFileSync("components/settings/api-settings.tsx", "utf8");
  assert.match(ui, /config\.provider === "Google" && \(\s*<div className="flex flex-col gap-1 mt-2">\s*<label[^>]*>Gemini 安全過濾門檻/);
  assert.doesNotMatch(readFileSync("lib/gemini-safety.ts", "utf8"), /role: "system"/);
});
