import { test } from "node:test";
import assert from "node:assert/strict";
import { USER_SPEECH_RULE, offlineStyleTokenText, buildStoryTurnReminder } from "../../lib/chat-offline-bridge";
import { buildDreamStoryMessages, dreamAwarenessLine, newDreamStory } from "../../lib/dream-story";

test("線下、群聊線下、劇情：引號內才是她說出口的話，引號外是她寫的劇情", () => {
  assert.match(USER_SPEECH_RULE, /引號內的才是\{\{user\}\}說出口的話/);
  assert.match(USER_SPEECH_RULE, /整段沒有引號就全當描寫/);
  assert.match(USER_SPEECH_RULE, /不替\{\{user\}\}補台詞/);
  for (const style of ["inner", "action"] as const) {
    assert.ok(offlineStyleTokenText(style).includes("分清{{user}}說的和寫的"));
    assert.ok(offlineStyleTokenText(style, true).includes("分清{{user}}說的和寫的"));
  }
  const story = buildStoryTurnReminder({ length: { minChars: 800, maxChars: 1500 }, charName: "陸聞川", userName: "小美", perspective: "username", allowInner: true, multi: false } as Parameters<typeof buildStoryTurnReminder>[0]);
  assert.ok(story.includes("分清小美說的和寫的") && !story.includes("{{user}}"));
});

test("寫一場夢：預設他以為是真的；選了才知道是夢；這場夢內固定", () => {
  const unaware = newDreamStory("c1", "海邊");
  assert.equal(unaware.aware, false);
  const sys = (s: ReturnType<typeof newDreamStory>) => buildDreamStoryMessages({ name: "陸聞川", userName: "小美", realWorld: "" }, s, { kind: "start" })[0].content;
  assert.ok(sys(unaware).includes(dreamAwarenessLine(false, "陸聞川")));
  assert.match(sys(unaware), /眼前的一切正在發生/);
  assert.match(sys(unaware), /分清小美說的和寫的/);
  const aware = newDreamStory("c1", "海邊", "inner", true);
  assert.match(sys(aware), /心裡有數/);
  assert.match(buildDreamStoryMessages({ name: "陸聞川", userName: "小美", realWorld: "" }, aware, { kind: "start" }).at(-1)!.content, /陸聞川知道但不說破[\s\S]*旁白不跳出來解說/);
});
