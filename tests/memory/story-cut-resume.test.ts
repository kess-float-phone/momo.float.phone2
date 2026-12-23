import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { llmCutReason, llmResumeInstruction } from "../../lib/llm-cut";

test("寫到一半停了：長度、安全過濾、其他；正常結束不算", () => {
  assert.equal(llmCutReason("MAX_TOKENS"), "length");
  assert.equal(llmCutReason("length"), "length");
  assert.equal(llmCutReason("SAFETY"), "gemini_safety");
  assert.equal(llmCutReason("content_filter"), "safety");
  assert.equal(llmCutReason("RECITATION"), "other");
  assert.equal(llmCutReason("STOP"), undefined);
  assert.equal(llmCutReason("end_turn"), undefined);
  assert.equal(llmCutReason(undefined), undefined);
  assert.match(llmResumeInstruction("<p>他伸手連同她那</p>"), /「他伸手連同她那」就斷了/);
});

test("劇情 App：記下結束原因，被切的最後一段下方有「接著寫」，從斷點接", () => {
  assert.match(readFileSync("lib/chat-engine.ts", "utf8"), /options\?\.onFinishReason\?\.\(extractFinishReason\(data\)\)/);
  const engine = readFileSync("lib/story-engine.ts", "utf8");
  assert.match(engine, /onFinishReason: reason => \{ finishReason = reason; \}/);
  const ui = readFileSync("components/story/story-app-base.tsx", "utf8");
  assert.equal((ui.match(/\.\.\.\(result\.cut \? \{ cut: result\.cut \} : \{\}\)/g) || []).length, 3, "三條生成路徑都存下斷點");
  assert.match(ui, /handleStoryRetry\(message\.id, true, true\)/);
  assert.match(ui, /llmResumeInstruction\(/);
  // 夢境共用同一套
  assert.match(readFileSync("lib/dream-story.ts", "utf8"), /from "\.\/llm-cut"/);
});
