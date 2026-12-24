import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import { chainWorldBookEntries, WORLD_BOOK_CHAIN_LIMIT } from "../../lib/worldbook-chain";
import { isWorldBookEntryActivated, assemblePromptPayload } from "../../lib/llm-prompt-assembler";
import { buildDreamWorldSetting } from "../../lib/dream-theatre";
import { buildAppWorldSetting } from "../../lib/app-character-context";
import { MacroEngine } from "../../lib/macro-engine";
import { loadBindingConfig, saveBindingConfig, saveWorldBooks } from "../../lib/settings-storage";
import { convertSillyTavernWorldBook, toSillyTavernWorldBook } from "../../lib/sillytavern-worldbook";
import type { WorldBookEntry } from "../../lib/settings-types";
import { measureDreamReadPosition, resolveDreamReadPosition, saveDreamReadPosition } from "../../lib/dream-read-position";

const entry = (over: Partial<WorldBookEntry>): WorldBookEntry => ({
  uid: String(Math.random()), key: "", content: "", comment: "", use_regex: false, disable: false, constant: false, position: 0, insertion_order: 50, ...over,
});
const weather = entry({ constant: true, content: "今天天氣：{{random::雨天::雨天}}，{{char}}在家", insertion_order: 1 });
const rain = entry({ key: "雨天", content: "雨天時路面會積水" });
const plain = entry({ constant: true, content: "這裡只是提到雪地" });
const snow = entry({ key: "雪地", content: "雪地很滑" });
const engine = new MacroEngine("甲", "乙");
const run = (all: WorldBookEntry[]) => chainWorldBookEntries(all.filter(e => e.constant), all, engine, isWorldBookEntryActivated).map(e => e.content);

test("抽到的詞會帶出以它為關鍵字的條目；抽選結果只定一次", () => {
  assert.deepEqual(run([weather, rain]), ["今天天氣：雨天，甲在家", "雨天時路面會積水"]);
});

test("舊匯入的書沒有欄位：一般內容不連鎖；有明寫的照欄位", () => {
  assert.deepEqual(run([plain, snow]), ["這裡只是提到雪地"]);
  assert.equal(run([{ ...plain, preventRecursion: false }, snow]).length, 2);
  assert.equal(run([{ ...weather, preventRecursion: true }, rain]).length, 1);
  assert.equal(run([weather, { ...rain, excludeRecursion: true }]).length, 1);
});

test("一輪最多帶出固定條數，不會整本進來", () => {
  const many = Array.from({ length: 40 }, (_, i) => entry({ key: "雨天", content: `第${i}條` }));
  assert.equal(run([weather, ...many]).length, 1 + WORLD_BOOK_CHAIN_LIMIT);
});

test("夢境：{{random}} 會展開也會連鎖；信件等其他 App 只展開不連鎖", () => {
  saveWorldBooks([{ id: "wb", name: "書", entries: [weather, rain] }] as never);
  const b = loadBindingConfig();
  saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, worldBookIds: ["wb"] } } as never);
  const dream = buildDreamWorldSetting("c", "", { char: "甲", user: "乙" });
  assert.equal(dream, "今天天氣：雨天，甲在家\n\n雨天時路面會積水");
  assert.equal(buildAppWorldSetting("c", "letters", "", { char: "甲", user: "乙" }), "今天天氣：雨天，甲在家");
});

test("劇情與線下會連鎖，線上聊天維持原樣", () => {
  const build = (appTags: string[]) => JSON.stringify(assemblePromptPayload({
    character: { id: "c", name: "甲", persona: "" }, history: [{ id: "1", role: "user", content: "嗨", createdAt: new Date().toISOString() }], preset: { id: "p", name: "p", prompts: [{ identifier: "worldInfoBefore", name: "w", role: "system", content: "", marker: true, enabled: true }, { identifier: "chatHistory", name: "h", role: "system", content: "", marker: true, enabled: true }] },
    worldBooks: [{ id: "wb", name: "書", entries: [weather, rain] }], regexes: [], userIdentity: null, appId: appTags[0], appTags,
  } as never));
  assert.match(build(["story"]), /路面會積水/);
  assert.match(build(["chat", "offline"]), /路面會積水/);
  assert.doesNotMatch(build(["chat", "text"]), /路面會積水/);
});

test("酒館匯入匯出保留兩個連鎖欄位", () => {
  const src = { name: "書", entries: { 0: { uid: 0, key: ["雨天"], content: "x", excludeRecursion: true, preventRecursion: false } } };
  const make = (name: string) => ({ id: "n", name, entries: [] }) as never;
  const book = convertSillyTavernWorldBook(src, "f", make, () => "u")!;
  assert.equal(book.entries[0].excludeRecursion, true);
  assert.equal(book.entries[0].preventRecursion, false);
  const again = convertSillyTavernWorldBook(JSON.parse(JSON.stringify(toSillyTavernWorldBook(book))), "f", make, () => "u")!;
  assert.deepEqual([again.entries[0].excludeRecursion, again.entries[0].preventRecursion], [true, false]);
});

test("夢讀到哪裡：記段落與比例，沒有紀錄停在最新一段開頭", () => {
  const turns = [{ top: 0, height: 1000 }, { top: 1000, height: 400 }, { top: 1400, height: 1000 }];
  assert.deepEqual(measureDreamReadPosition(turns, 484), { turn: 0, ratio: 0.5 });
  assert.equal(measureDreamReadPosition(turns, 1384)?.turn, 2);
  assert.deepEqual(resolveDreamReadPosition("d1", 3), { turn: 2, ratio: 0 });
  saveDreamReadPosition("d1", { turn: 1, ratio: 0.25 });
  assert.deepEqual(resolveDreamReadPosition("d1", 3), { turn: 1, ratio: 0.25 });
  assert.deepEqual(resolveDreamReadPosition("d1", 1), { turn: 0, ratio: 0 }, "那段已經不在就停在最新一段");
});
