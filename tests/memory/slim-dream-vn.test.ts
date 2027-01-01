// 夢境、漫卷：內建文風跟最後的文筆提醒講同一件事的只留一份；一條都沒少、她改過的行不動、她關掉時照舊、沒加新的。
// 對照表 docs/slim-talk/dream-vn.md，清單共用 lib/prompt-fold.ts。真的組出整包來看，不打真的 API。
import { newChar } from "./helpers/memory-kit";
import { bits, REWORDED } from "./helpers/prose-bits";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createBuiltinPreset } from "../../lib/builtin-preset";
import { loadChatAppSettings, saveChatAppSettings } from "../../lib/chat-storage";
import { buildDreamStoryMessages, newDreamStory, type DreamStoryAction } from "../../lib/dream-story";
import { houseProse, PROSE_DEFAULTS, PROSE_LINES, PROSE_NOT_FOR_USER, saveProse, titledProse } from "../../lib/house-prose";
import { assemblePromptPayload } from "../../lib/llm-prompt-assembler";
import { FOLD_TO_TURN, shippedLine } from "../../lib/prompt-fold";
import { DREAM_STYLE_FOCUS } from "../../lib/style-texts";
import { TONE_RULE } from "../../lib/tone-rule-text";
import { LONG_TURN_LINES, TURN_ANCHOR } from "../../lib/writing-habits";

type Any = any;
const times = (text: string, part: string) => text.split(part).length - 1;
const bans = (text: string) => (text.match(/禁止|不要|不得/g) ?? []).length;
afterEach(() => { const { houseProse: _off, houseProseText: _text, ...rest } = loadChatAppSettings() as Any; saveChatAppSettings(rest); });
const ACTIONS: DreamStoryAction[] = [{ kind: "start" }, { kind: "continue" }, { kind: "user", text: "我走過去" }, { kind: "wake" }];
const dream = (style = "inner", action = ACTIONS[1]) => buildDreamStoryMessages({ name: "周遠", userName: "小滿", realWorld: "", character: { id: "nobody", name: "周遠", persona: "修船的人。話少。", personality: "" }, identityLines: [], wakeReality: "### 你醒來的此刻" } as Any,
  { ...newDreamStory("nobody", "", style as Any, false), direction: "absurd", oddness: "wild", turns: action.kind === "start" ? [] : [{ role: "char", text: "周遠推開門，海水停在門檻外面。", at: 1 }] } as Any, action);
const all = (messages: ReadonlyArray<{ content: unknown }>) => messages.map(m => String(m.content)).join("\n\n");
const app = (...tags: string[]) => { newChar(); return all(assemblePromptPayload({ history: [], preset: createBuiltinPreset(), regexes: [], userName: "小滿", timeAware: false, appId: tags[0], appTags: tags, worldBooks: [], character: { id: "c1", name: "周遠", persona: "修船的人。" } } as Any) as Any); };
const lost = (was: string, text: string) => [...new Set(bits(was).filter(bit => !text.includes(bit) && !(REWORDED[bit] && text.includes(REWORDED[bit]))))];

test("夢境：內建文風和文筆提醒的每一句都還在，重複的只留內建文風那份，最後只點最常犯的", () => {
  for (const style of ["inner", "action", "hazy"]) for (const action of ACTIONS) {
    const messages = dream(style, action), text = all(messages), last = String(messages.at(-1)!.content), where = `${style} ${action.kind}`;
    const was = titledProse(houseProse("dream", [], { noThoughts: DREAM_STYLE_FOCUS[style as "action"].includes("禁止寫出他的念頭") }));
    // 說停、不代寫：最後那則本來就有自己的一條（dream-tidy 在對）；醒來那段她不在場。角色卡、世界書優先由夢境自己的那句講
    assert.deepEqual(lost([was, ...LONG_TURN_LINES.slice(2)].join("\n"), text).filter(bit => !/使用者|個性如此|已經發生的事/.test(bit) && !/一律停下|決定和沒說過|^角色卡和世界書寫明的說法除外|^世界書明寫了不同說法/.test(bit)), [], where);
    assert.equal(times(text, TURN_ANCHOR), 1, where); assert.equal(times(last, TURN_ANCHOR), 1, where);
    for (const { start, to } of FOLD_TO_TURN) {
      assert.equal(times(text, shippedLine(start)!), 0, `${where} ${start}`); assert.equal(times(String(messages[0].content), to), 1, `${where} ${start}`); assert.equal(times(text, to), 1, where);
    }
    assert.ok(bans(text) <= 85, `${where} ${bans(text)}`); assert.equal(times(text, "同一種身體反應換說法一直寫"), 1); assert.equal(times(text, TONE_RULE), 1);
    assert.equal(times(text, "前文寫錯過的從這一段起也停用"), 1); assert.doesNotMatch(text, /【敘事與收尾】/);
  }
});

test("漫卷：每一句都還在，收成一條、留在內建文風裡；不加原本沒有的", () => {
  const text = app("vn"), was = titledProse(houseProse("story"));
  assert.deepEqual(lost(was, text), []); assert.ok(bans(text) <= 81, String(bans(text)));
  for (const { start } of FOLD_TO_TURN) {
      // 段落長短照 2027-01-01 的重排留在【文風】，接在「重要的地方寫細」後面
      if (start === "- 段落長短要有變化") assert.match(text, /\n- 重要的地方寫細[^\n]*\n- 段落長短要有變化，禁止每段一樣長，禁止每段都照總說、分點、總結寫。\n/); else assert.equal(times(text, shippedLine(start)!), 0, start);
  }
  assert.equal(times(text, "### 【禁用 AI 腔】\n敘述和對白都一樣，每一條一律禁止"), 1);
  assert.equal(times(text, PROSE_NOT_FOR_USER), 1); assert.ok(text.includes(PROSE_LINES.wait), "沒有別處講不代寫，這兩句照舊");
  assert.doesNotMatch(text, /對方喊了幾聲|也停用、改回來|同一種身體反應換說法|下筆前核對/);
});

test("她改過、關掉的照舊；其他用內建文風的 App 沒動到", () => {
  const flip = shippedLine("- 禁止先否定再翻轉的句子")!, mine = `${flip}我加的`;
  saveProse("common", PROSE_DEFAULTS.common.replace(flip, mine));
  assert.equal(times(app("vn"), mine), 1); assert.equal(times(all(dream()), mine), 1); assert.ok(all(dream()).includes(LONG_TURN_LINES[3]), "夢境改過就整條照列");
  const head = PROSE_DEFAULTS.common.split("\n").find(line => line.startsWith("【禁用 AI 腔】"))!;
  saveProse("common", PROSE_DEFAULTS.common.replace(head, "【我的標題】")); assert.ok(app("vn").includes(flip), "標題被改掉就放不回去，整塊照原本的送");
  saveProse("common", null);
  assert.ok(app("black_market_theater").includes(titledProse(houseProse("story"))));
  saveChatAppSettings({ ...loadChatAppSettings(), houseProse: false });
  assert.doesNotMatch(app("vn"), /【內建文風】|【禁用 AI 腔】/); assert.equal(times(all(dream()), LONG_TURN_LINES[3]), 1);
});
