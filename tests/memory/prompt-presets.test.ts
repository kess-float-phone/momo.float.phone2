import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { findMemberGroupByName, normalizeGroupName } from "../../lib/group-action-target";
import {
  adaptPresetFactoryText,
  GROUP_FULL_EXAMPLE,
  GROUP_LENGTH_RULE,
  GROUP_TONE_RULE,
  LEGACY_MOMENTS_COMMENT_RELATION_LINE,
  LEGACY_MOMENTS_COMMENT_STRANGER_RULE,
  MOMENTS_COMMENT_RELATION_LINE,
} from "../../lib/preset-factory-compat";
import { adaptStoryFormatRules, STORY_TAIL_PLACEMENT_RULE, STORY_XML_FIELDS_RULE } from "../../lib/chat-offline-bridge";
import { createBuiltinPreset } from "../../lib/builtin-preset";

const factory = (id: string) => createBuiltinPreset().prompts.find(p => p.identifier === id)!.content;

// ── 群訊息只發進自己在的群 ──
const sessions = [
  { id: "g1", isGroup: true, groupName: "好友群", participantIds: ["a", "b"] },
  { id: "g2", isGroup: true, groupName: "艦隊群", participantIds: ["b", "c"] },
  { id: "g3", isGroup: true, groupName: "ＡＢ 小隊", participantIds: ["a"] },
  { id: "p1", isGroup: false, groupName: "好友群", participantIds: ["a"] },
];

test("群訊息：只找角色在的群、只認完整群名", () => {
  assert.equal(findMemberGroupByName(sessions, "a", "好友群")?.id, "g1");
  // 不在艦隊群：就算群名完全對也不發
  assert.equal(findMemberGroupByName(sessions, "a", "艦隊群"), null);
  assert.equal(findMemberGroupByName(sessions, "c", "艦隊群")?.id, "g2");
  // 不再用「包含」比對：半個群名、多打字都不算
  assert.equal(findMemberGroupByName(sessions, "b", "艦隊"), null);
  assert.equal(findMemberGroupByName(sessions, "b", "群"), null);
  assert.equal(findMemberGroupByName(sessions, "a", "好友群2"), null);
  // 私聊會話不算群
  assert.equal(findMemberGroupByName([sessions[3]], "a", "好友群"), null);
  // 沒給群名或角色
  assert.equal(findMemberGroupByName(sessions, "a", "  "), null);
  assert.equal(findMemberGroupByName(sessions, "", "好友群"), null);
});

test("群訊息：容許頭尾空白、引號與全形半形差異", () => {
  assert.equal(findMemberGroupByName(sessions, "a", "  好友群 ")?.id, "g1");
  assert.equal(findMemberGroupByName(sessions, "a", "「好友群」")?.id, "g1");
  assert.equal(findMemberGroupByName(sessions, "a", "AB 小隊")?.id, "g3");
  assert.equal(findMemberGroupByName(sessions, "a", "AB  小隊")?.id, "g3");
  assert.equal(normalizeGroupName("ＡＢ　小隊"), "AB 小隊");
});

// ── 出廠原文換新，改過的不動 ──
test("朋友圈留言：舊出廠的「是朋友、不認識」換成照關係；改過的不動", () => {
  const legacy = ["<moments_comment_instruction>", LEGACY_MOMENTS_COMMENT_RELATION_LINE, LEGACY_MOMENTS_COMMENT_STRANGER_RULE, "</moments_comment_instruction>"].join("\n");
  const out = adaptPresetFactoryText(legacy);
  assert.ok(out.includes(MOMENTS_COMMENT_RELATION_LINE));
  assert.ok(!out.includes("你不認識他們"));
  assert.match(out, /同一個群、同一個世界/);
  const custom = "<moments_comment_instruction>\n你和{{user}}是青梅竹馬，評論區的人你都認識。\n</moments_comment_instruction>";
  assert.equal(adaptPresetFactoryText(custom), custom);
  // 新出廠原文本身不會再被換
  assert.equal(adaptPresetFactoryText(factory("moments_comment")), factory("moments_comment"));
  assert.ok(!factory("moments_comment").includes("你不認識他們"));
});

test("群聊格式：舊英文規則與 15 字限制換成中文、照人設；改過的行留著", () => {
  const legacyStyle = "- **Style**: Messages should mainly use short sentences. A single message should usually stay within 15 Chinese characters. If longer, split it into multiple short messages unless there is a strong reason not to.";
  const legacy = [
    "## 規則",
    "- Unless there is a special reason, messages should stay short.",
    legacyStyle,
    "- 我自己加的規則：大家講話都很兇。",
    "- 輕鬆、幽默、有趣、有梗，碎片化、口語化",
  ].join("\n");
  const out = adaptPresetFactoryText(legacy);
  assert.equal(out, ["## 規則", GROUP_LENGTH_RULE, "- 我自己加的規則：大家講話都很兇。", GROUP_TONE_RULE].join("\n"));
  assert.ok(!out.includes("15"));
  // 只改了一個字的舊行對不上，原樣保留
  const edited = legacy.replace("有梗", "有哏");
  assert.ok(adaptPresetFactoryText(edited).includes("- 輕鬆、幽默、有趣、有哏，碎片化、口語化"));
  // 新出廠：規則全中文、示例不用群外的名字
  const fresh = factory("group_chat_format") + factory("group_chat_optional_actions");
  assert.equal(adaptPresetFactoryText(fresh), fresh);
  for (const name of ["蕭齊", "白羽", "Lucas", "15 Chinese", "Each character"]) assert.ok(!fresh.includes(name), name);
  assert.ok(factory("group_chat_optional_actions").includes(GROUP_FULL_EXAMPLE));
});

test("群聊完整示例：格式仍是 [名字]: 開頭、訊息間空一行", () => {
  const lines = GROUP_FULL_EXAMPLE.split("\n");
  const speakers = lines.filter(l => /^\[[ABC]\]: /.test(l)).map(l => l.slice(1, 2));
  assert.deepEqual(speakers, ["A", "B", "C", "A", "B"]);
  assert.match(lines[0], /換成 <group_roster> 裡的實際成員名/);
  // 兩則一般訊息之間空一行（同一人連發）
  assert.ok(GROUP_FULL_EXAMPLE.includes("你們今天誰有空？\n\n下午一起打球去 🏀"));
});

test("劇情格式：說清楚狀態列、小劇場放在 </content> 之後；只補一次、改過的不動", () => {
  const legacy = ["<story_output_format>", STORY_XML_FIELDS_RULE, "- <content> 中寫劇情正文", "</story_output_format>"].join("\n");
  const once = adaptStoryFormatRules("story_output_format", legacy);
  assert.ok(once.includes(`${STORY_XML_FIELDS_RULE}\n${STORY_TAIL_PLACEMENT_RULE}`));
  assert.equal(once.split(STORY_TAIL_PLACEMENT_RULE).length, 2);
  assert.equal(adaptStoryFormatRules("story_output_format", once), once);
  const fresh = factory("story_output_format");
  assert.equal(adaptStoryFormatRules("story_output_format", fresh).split(STORY_TAIL_PLACEMENT_RULE).length, 2);
  const custom = "<story_output_format>\n- 我只要 <content>\n</story_output_format>";
  assert.equal(adaptStoryFormatRules("story_output_format", custom), custom);
  assert.equal(adaptStoryFormatRules("chat_output_format", legacy), legacy);
});
