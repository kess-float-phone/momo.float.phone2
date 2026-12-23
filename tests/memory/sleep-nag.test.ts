import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { buildCareLines } from "../../lib/chat-alive";
import type { ChatMessage } from "../../lib/chat-storage";

const a = (content: string) => ({ id: content, sessionId: "s", role: "assistant", content, createdAt: "2026-12-23T15:40:00.000Z" } as ChatMessage);

test("作息不固定、夜貓子：明講半夜醒著正常，不說這麼晚了／早點睡／黑眼圈", () => {
  for (const mode of ["flexible", "night"] as const) {
    const text = buildCareLines("小美", { mode, sleepAt: "", wakeAt: "" }, []).join("\n");
    assert.match(text, /不要說「這麼晚了」「早點睡」「別熬夜」「黑眼圈」/);
    assert.match(text, /除非對方自己說累或想睡/);
  }
});

test("上一輪已經用「熬夜」「黑眼圈」這類說法催睡，也算提過，這次不再提", () => {
  const text = buildCareLines("小美", { mode: "flexible", sleepAt: "", wakeAt: "" }, [a("怕某個準新娘興奮過頭熬出黑眼圈")]).join("\n");
  assert.match(text, /你最近已經提過睡覺了，這次不要再提/);
});
