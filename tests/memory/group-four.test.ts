// 群聊：叫一個人別提的全群都不提；沒設作息的成員看日程；同世界的關係清單只放一份
import "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { buildGroupNowBlock } from "../../lib/group-now";
import { NO_ROUTINE } from "../../lib/char-routine";
import { restedForAll, sameForAll } from "../../lib/rested-topics";
import { formatCharacterRelationsForPrompt, formatSharedRelationsForPrompt, saveCharacterWorldGroups } from "../../lib/character-world-storage";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { assembleGroupPromptPayload } from "../../lib/llm-prompt-assembler";
import { createBuiltinPreset } from "../../lib/builtin-preset";

const rest = (word: string) => ({ word, said: `不要再提${word}`, at: "" });

test("叫其中一個人別提的：全群都禁止，同一個詞只寫一次", () => {
    const lines = restedForAll(sameForAll([rest("猜燈謎"), rest("猜燈謎"), rest("搬家")]), "小雨", "群裡所有成員");
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^群裡所有成員都禁止再提「猜燈謎」/);
    assert.ok(lines.every(line => line.includes("直到小雨自己再提起")));
});

test("此刻：沒設作息的看今天日程，日程這時沒排就不列", () => {
    const now = new Date("2026-12-22T18:30:00Z"), base = { timeZone: "Asia/Taipei", routine: NO_ROUTINE, scheduleOnly: true };
    const block = buildGroupNowBlock({ now, history: [], members: [
        { id: "a", name: "甲", ...base, hints: { sleepWindows: [[0, 420]], firstStartMin: null, awake: [] } },
        { id: "b", name: "張鵬", ...base, hints: { sleepWindows: [], firstStartMin: 600, awake: [{ start: 600, end: 660, title: "開會", availability: "busy" }] } },
    ] });
    assert.match(block, /甲：照日程在睡覺，到約 07:00/);
    assert.doesNotMatch(block, /張鵬/);
});

test("同世界的關係清單：一份給全部，各自只留自己的簡介", () => {
    const people = ["夏", "蔣", "張"].map((name, i) => ({ id: `w${i}`, name, persona: `${name}的人設`, personality: "", briefPersona: `${name}的簡介` }));
    saveCharacters([...loadCharacters().filter(c => !c.id.startsWith("w")), ...people] as never);
    saveCharacterWorldGroups([{ id: "sky", name: "望海", description: "望海市", memberIds: ["w0", "w1", "w2"], relations: [{ id: "r", fromCharacterId: "w1", toCharacterId: "w0", label: "戰友" }], createdAt: "", updatedAt: "" }] as never);
    const { text, sharedIds } = formatSharedRelationsForPrompt(["w0", "w1", "w2"]);
    assert.equal(sharedIds.size, 3);
    assert.match(text, /同世界角色：夏、蔣、張。/);
    assert.match(text, /蔣是夏的戰友。/);
    assert.equal(formatSharedRelationsForPrompt(["w0"]).text, "");
    assert.match(formatCharacterRelationsForPrompt("w0"), /同世界角色：蔣、張。/);
    const sent = assembleGroupPromptPayload({ members: people.map(character => ({ character, worldBooks: [] })), history: [], preset: createBuiltinPreset(), regexes: [], userName: "小雨", groupName: "群", memberNames: "夏、蔣、張", appTags: ["group_chat", "text"] } as never).map(m => String(m.content)).join("\n");
    assert.equal(sent.split("同世界角色：").length - 1, 1);
    assert.equal(sent.split("蔣是夏的戰友。").length - 1, 1);
    assert.match(sent, /夏的簡介/);
    assert.match(sent, /蔣的簡介/);
    assert.match(sent, /夏的人設/);
});
