// 自訂 App 的 chat.requestReply：App 給的情境存成系統指令（灰色小字），不再假裝是使用者說的話；
// 模型照樣在短期上下文看到這段情境，而且仍會發出回覆請求。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { createCharacter, loadCharacters, saveCharacters } from "../../lib/character-storage";
import { CHAT_REQUEST_REPLY_EVENT, isSystemInstructionMessage, loadChatMessages } from "../../lib/chat-storage";
import { requestCustomAppReply } from "../../lib/custom-app-host-api";
import { loadNativeTimeline } from "../../lib/short-term-assembler";
import type { InstalledCustomApp } from "../../lib/custom-app-types";

test("chat.requestReply：情境存成系統指令、送進提示詞、仍觸發回覆", async () => {
  const char = createCharacter({ name: "測試角色", persona: "測試" } as never);
  saveCharacters([...loadCharacters(), char]);
  const app = { id: "qa_app", name: "打卡" } as unknown as InstalledCustomApp;

  const got: { detail: { sessionId?: string; characterId?: string } | null } = { detail: null };
  const onRequest = (event: Event) => { got.detail = (event as CustomEvent).detail; };
  window.addEventListener(CHAT_REQUEST_REPLY_EVENT, onRequest);
  const result = await requestCustomAppReply(app, { characterId: char.id, context: "使用者完成了晨間打卡" });
  window.removeEventListener(CHAT_REQUEST_REPLY_EVENT, onRequest);

  const messages = loadChatMessages(result.sessionId);
  const last = messages[messages.length - 1];
  assert.equal(last.role, "system");
  assert.equal(isSystemInstructionMessage(last), true);
  assert.equal(last.content, "[打卡] 使用者完成了晨間打卡");
  assert.equal(last.origin, "custom_app");
  assert.equal(messages.some(m => m.role === "user"), false, "不再存成使用者訊息");

  assert.ok(got.detail, "仍發出回覆請求");
  assert.equal(got.detail.sessionId, result.sessionId);
  assert.equal(got.detail.characterId, char.id);

  const timeline = loadNativeTimeline(char.id, { userName: "我" });
  const entry = timeline.find(e => e.id === last.id);
  assert.ok(entry, "短期上下文看得到這段情境");
  assert.match(entry!.content, /\[系統指令\] \[打卡\] 使用者完成了晨間打卡/);
});
