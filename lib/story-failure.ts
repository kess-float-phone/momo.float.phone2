// 劇情生成失敗的那一行（系統訊息）。小手機接回來的線上聊天也是系統訊息，但那是內容，不算。
import type { StoryMessage } from "./story-storage";

type StoryRow = Pick<StoryMessage, "id" | "role" | "rawContent">;

export const STORY_PHONE_TRANSCRIPT_PREFIX = "【線上聊天";

export function isStoryFailureNotice(message: Pick<StoryMessage, "role" | "rawContent">): boolean {
  return message.role === "system" && !message.rawContent.startsWith(STORY_PHONE_TRANSCRIPT_PREFIX);
}

/** 最後停在失敗訊息、前面是使用者寫的那段：回傳那段的 id，重試就是替它再寫一次回應，不會多一句 */
export function storyRetryMessageId(messages: StoryRow[]): string | null {
  const last = messages[messages.length - 1];
  if (!last || !isStoryFailureNotice(last)) return null;
  const before = [...messages].reverse().find(message => !isStoryFailureNotice(message));
  return before?.role === "user" ? before.id : null;
}
