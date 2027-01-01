// 世界書兩個開關：「每個地方都有效」（線上也連鎖）、「他還不知道」（任何入口都不送，書名也不當提示）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { appWorldBooks, buildAppWorldSetting } from "../../lib/app-character-context";
import { buildBatchMessages, planScheduleBatches } from "../../lib/calendar-batch";
import { getWeekStartIso } from "../../lib/calendar-utils";
import { buildChatPromptMessages } from "../../lib/chat-engine";
import { loadCharacters, saveCharacters } from "../../lib/character-storage";
import { collectCharacterWorldBooks, readCardWorldBooks, restoreCharacterWorldBooks } from "../../lib/character-worldbook-transfer";
import { loadChatSessions, pushChatMessage, saveChatSessions } from "../../lib/chat-storage";
import { readCustomAppWorld, writeCustomAppWorld } from "../../lib/custom-app-host-api";
import { previewDiaryEntryPromptPayload } from "../../lib/diary-entry-engine";
import { buildDreamWorldSetting } from "../../lib/dream-theatre";
import { generateGroupRawCompletion } from "../../lib/group-chat-engine";
import { loadInterviewContext, previewInterviewMagazinePromptPayload } from "../../lib/interview-magazine-engine";
import { runSummarizationPipeline } from "../../lib/memory-summarizer";
import { createWorldBook, loadBindingConfig, loadWorldBooks, parseWorldBookFromJson, saveBindingConfig, saveWorldBooks } from "../../lib/settings-storage";
import { toSillyTavernWorldBook } from "../../lib/sillytavern-worldbook";
import type { WorldBookEntry } from "../../lib/settings-types";
import { WORLD_BOOK_CHAIN_EVERYWHERE_CHARS, WORLD_BOOK_CHAIN_LIMIT } from "../../lib/worldbook-chain";
import { HIDDEN_ENTRIES_CHANGED_EVENT, filterActiveWorldBooks } from "../../lib/worldbook-groups";

const entry = (over: Partial<WorldBookEntry>): WorldBookEntry => ({ uid: Math.random().toString(36).slice(2), key: "", content: "", comment: "", use_regex: false, disable: false, constant: false, position: 0, insertion_order: 50, ...over });
const NAMES = { char: "阿澈", user: "小滿" }, ALL = ["private", "proactive", "group", "offline", "other_apps", "memory"] as WorldBookEntry["scenes"];
let id = "", sid = "";
beforeEach(() => {
  ({ id, sid } = newChar({ persona: "站長" }));
  pushChatMessage({ sessionId: sid, role: "user", content: "今天去碼頭" } as never);
  setModel(() => "好");
});
function book(entries: Partial<WorldBookEntry>[], name = "海邊小鎮") {
  saveWorldBooks([{ ...createWorldBook(name), id: "wb", entries: entries.map(e => entry({ scenes: ALL, ...e })) }]);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, globalDefaults: { ...b.globalDefaults, worldBookIds: ["wb"] } } as never);
}
const chat = async (options: Record<string, unknown> = {}) => {
  const session = loadChatSessions().find(s => s.id === sid)!;
  return JSON.stringify((await buildChatPromptMessages(session, [{ id: "m", sessionId: sid, role: "user", content: "今天去碼頭", createdAt: new Date().toISOString() }] as never, options as never)).llmMessages);
};
const group = async () => {
  const first = loadCharacters().find(c => c.id === id)!, b = `${id}b`;
  saveCharacters([first, { ...first, id: b, name: "小北" }]);
  const session = { id: `g${id}`, contactId: `g${id}`, isGroup: true, groupName: "群", participantIds: [id, b], unreadCount: 0, isPinned: false, updatedAt: "" } as never;
  saveChatSessions([...loadChatSessions(), session]);
  const seen: string[] = [], real = globalThis.fetch;
  globalThis.fetch = (async (_u: string, init: { body: string }) => { seen.push(init.body); return new Response(JSON.stringify({ choices: [{ message: { content: "[阿澈]: 好" } }] }), { status: 200 }); }) as never;
  try { await generateGroupRawCompletion(session, [{ id: "g1", sessionId: `g${id}`, role: "user", content: "今天去碼頭", createdAt: new Date().toISOString() }] as never); } finally { globalThis.fetch = real; }
  assert.ok(seen.length); return seen.join("");
};
/** 每個入口真的組出來要送的文字 */
const PLACES: Record<string, () => Promise<string>> = {
  私聊: () => chat(), 追問: () => chat({ appTags: ["chat", "text", "followup"], followUpCount: 1 }), 線下: () => chat({ appTags: ["chat", "offline"] }),
  小應用全部放進來: () => chat({ appId: "custom_app:x", appTags: ["custom_app"], extraWorldBookIds: ["wb"], activateAllWorldBooks: true }),
  群聊: group,
  日記: async () => JSON.stringify(await previewDiaryEntryPromptPayload(id, [])),
  信件等其他App: async () => buildAppWorldSetting(id, "letters", "今天去碼頭", NAMES),
  夢境: async () => buildDreamWorldSetting(id, "今天去碼頭", NAMES),
  整週日程: async () => { const next = new Date(); next.setDate(next.getDate() + 7); const week = getWeekStartIso(next); const [plan] = planScheduleBatches([id], week); assert.ok(plan); return JSON.stringify(buildBatchMessages(plan, week)); },
  訪談: async () => { let out = ""; for (const mode of ["opening", "host", "answer", "article"] as const) out += JSON.stringify((await previewInterviewMagazinePromptPayload({ characterIds: id, theme: "碼頭", question: "碼頭", mode })).messages); return out; },
  整理記憶: async () => { setModel(() => "[]"); for (let i = 0; i < 30; i++) pushChatMessage({ sessionId: sid, role: i % 2 ? "assistant" : "user", content: `今天去碼頭${i}` } as never); await runSummarizationPipeline(id, "阿澈"); return calls.join(""); },
};

test("常駐條目勾了觸發機率：每個入口都跟私聊一樣抽；沒勾的照舊一律帶；整理記憶照舊不抽", async t => {
  let roll = 0; t.mock.method(Math, "random", () => roll);
  const has = async (place: string, over: Partial<WorldBookEntry>) => { book([{ constant: true, content: "常駐內容：碼頭邊有燈塔" }, { constant: true, content: "偶爾才有的鐘聲", ...over }]); const text = await PLACES[place](); assert.ok(text.includes("常駐內容"), place); return text.includes("偶爾才有的鐘聲"); };
  for (const place of Object.keys(PLACES)) {
    const always = place === "整理記憶" || place === "小應用全部放進來";
    roll = 0; assert.equal(await has(place, { useProbability: true, probability: 0 }), always, `${place}：0%`);
    roll = 0.4; assert.ok(await has(place, { useProbability: true, probability: 50 }), `${place}：抽中`);
    roll = 0.6; assert.equal(await has(place, { useProbability: true, probability: 50 }), always, `${place}：沒抽中`);
    roll = 0.99; for (const over of [{ probability: 0 }, { useProbability: false, probability: 0 }, { useProbability: true, probability: 100 }]) assert.ok(await has(place, over), `${place}：${JSON.stringify(over)}`);
  }
});

test("同一份請求裡同一條只抽一次：一起排日程、訪談的幾個人都有或都沒有", async t => {
  const first = loadCharacters().find(c => c.id === id)!, ids = [id, `${id}b`, `${id}c`];
  saveCharacters(ids.map((one, i) => ({ ...first, id: one, name: ["阿澈", "小北", "許和"][i] })));
  const week = getWeekStartIso(new Date(Date.now() + 7 * 86_400_000));
  for (const start of [0, 1]) {
    let n = start; const mock = t.mock.method(Math, "random", () => (n++ % 2 ? 0.9 : 0.1));
    const odds = { constant: true, useProbability: true, probability: 50 };
    book([{ ...odds, content: "{{char}}聽得到鐘聲" }]);
    const plan = planScheduleBatches(ids, week)[0]; n = start;
    const batch = JSON.stringify(buildBatchMessages(plan, week)).split("聽得到鐘聲").length - 1;
    const host = JSON.stringify((await previewInterviewMagazinePromptPayload({ characterIds: ids, theme: "碼頭", question: "碼頭", mode: "host" })).messages).split("聽得到鐘聲").length - 1;
    mock.mock.restore();
    assert.ok(batch === 0 || batch === 3, `日程 ${batch}`); assert.ok(host === 0 || host === 3, `訪談 ${host}`);
  }
});

test("他還不知道：每個入口都不送，常駐、關鍵字、連鎖帶出來的都一樣；取消就照一般條目", async () => {
  const secret = { hiddenFromChar: true, chainEverywhere: true, key: "碼頭", content: "其實碼頭下面埋著沉船", comment: "沉船祕密" };
  for (const constant of [false, true]) for (const [place, build] of Object.entries(PLACES)) {
    book([{ constant: true, content: "常駐內容：碼頭邊有燈塔", preventRecursion: false }, { ...secret, constant }]);
    const text = await build();
    assert.ok(text.includes("常駐內容"), `${place}：這個入口真的有送世界書`);
    assert.ok(!/沉船/.test(text), `${place} 漏了`);
  }
  for (const [place, build] of Object.entries(PLACES)) {
    book([{ constant: true, content: "常駐內容" }, { ...secret, hiddenFromChar: undefined, constant: true }]);
    assert.ok(/埋著沉船/.test(await build()), `${place}：揭露後要看得到`);
  }
});

test("整本只剩他還不知道的：書也不出現，書名不當提示", () => {
  book([{ hiddenFromChar: true, constant: true, content: "沉船" }, { disable: true, content: "停用的" }], "沉船的祕密");
  assert.equal(appWorldBooks(id, "letters").length, 0);
  assert.ok(!JSON.stringify(loadInterviewContext(id).worldBookSnapshot).includes("沉船"));
});

test("送世界書的檔案都查過：有讀世界書的，不是經過過濾，就是交給會過濾的組裝", () => {
  const root = resolve(__dirname, "../../lib");
  // 只管存檔、匯入匯出、清理，不送給角色；小助手是幫使用者改資料的，不是角色
  const storage = ["settings-storage.ts", "resource-hub-client.ts", "custom-app-registration.ts", "character-worldbook-transfer.ts", "mascot-tools.ts", "worldbook-delete-backup.ts"];
  const files = readdirSync(root, { recursive: true }).map(String).filter(f => /\.tsx?$/.test(f));
  const readers = files.filter(f => /\bloadWorldBooks\(/.test(readFileSync(join(root, f), "utf8")));
  assert.ok(readers.length > 20);
  for (const f of readers) {
    if (storage.includes(f)) continue;
    const src = readFileSync(join(root, f), "utf8");
    assert.ok(/filterActiveWorldBooks\(|assemble(Group)?PromptPayload\(|hiddenFromChar/.test(src), `lib/${f}`);
  }
  const assembler = readFileSync(join(root, "llm-prompt-assembler.ts"), "utf8");
  assert.equal(assembler.match(/filterActiveWorldBooks\((input|member)/g)?.length, 2);
  assert.equal(assembler.match(/input\.worldBooks/g)?.length, 1, "只在過濾那一行讀原始的書");
});

test("小應用讀不到他還不知道的；整批換掉、刪除、同名覆蓋都不會弄丟它", () => {
  book([{ uid: "a", content: "燈塔" }, { uid: "s", content: "沉船", hiddenFromChar: true }]);
  const read = readCustomAppWorld({ id: "wb" }) as { book: { entries: WorldBookEntry[]; entryCount: number } };
  assert.equal(read.book.entryCount, 1); assert.ok(!JSON.stringify(read).includes("沉船"));
  const app = { id: "x", name: "x" } as never, now = () => loadWorldBooks()[0].entries;
  assert.ok(!JSON.stringify(writeCustomAppWorld(app, { id: "wb", entries: [{ uid: "a", content: "新燈塔" }] })).includes("沉船"));
  writeCustomAppWorld(app, { id: "wb", operation: "deleteEntry", uid: "s" });
  writeCustomAppWorld(app, { id: "wb", entry: { uid: "s", content: "蓋掉" } });
  assert.deepEqual(now().map(e => [e.uid, e.content]), [["a", "新燈塔"], ["s", "沉船"]]);
});

const light = { constant: true, preventRecursion: false as const, content: "碼頭邊有燈塔" };
test("每個地方都有效：關著跟現在一樣，打開才在私聊、群聊、日記等帶出來", async () => {
  for (const place of ["私聊", "群聊", "日記", "信件等其他App", "整理記憶"]) {
    book([light, { key: "燈塔", content: "燈塔每晚九點亮" }]);
    assert.ok(!(await PLACES[place]()).includes("九點亮"), `${place} 關著`);
    book([light, { key: "燈塔", content: "燈塔每晚九點亮", chainEverywhere: true }]);
    const text = await PLACES[place]();
    assert.equal(text.split("九點亮").length - 1, 1, `${place} 開了只放一次`);
  }
});

test("連鎖有限制：停用不觸發、只多一層、最多幾條、最多幾字、已經有的不重複", () => {
  const on = { chainEverywhere: true, preventRecursion: false as const };
  const out = (entries: Partial<WorldBookEntry>[]) => { book([light, ...entries]); return buildAppWorldSetting(id, "letters", "", NAMES).split("\n\n"); };
  assert.equal(out([{ ...on, key: "燈塔", content: "停用的", disable: true }]).length, 1);
  assert.equal(out([{ ...on, key: "燈塔", content: "守燈人" }, { ...on, key: "守燈人", content: "第二層" }]).length, 2);
  assert.equal(out([{ ...on, key: "燈塔", content: "不給觸發", excludeRecursion: true }]).length, 1);
  assert.equal(out(Array.from({ length: 30 }, (_, i) => ({ ...on, key: "燈塔", content: `第${i}條` }))).length, 1 + WORLD_BOOK_CHAIN_LIMIT);
  const long = out([1, 2, 3].map(i => ({ ...on, key: "燈塔", content: `${i}`.repeat(1900) })));
  assert.ok(long.slice(1).join("").length <= WORLD_BOOK_CHAIN_EVERYWHERE_CHARS); assert.equal(long.length, 3);
  assert.equal(out([{ ...on, constant: true, content: "燈塔常駐" }]).filter(t => t === "燈塔常駐").length, 1);
});

test("匯出匯入、角色卡帶著走、舊資料沒有欄位", () => {
  book([{ uid: "1", key: "甲", content: "一", chainEverywhere: true, hiddenFromChar: true }, { uid: "2", key: "乙", content: "二" }]);
  const [src] = loadWorldBooks(), flags = (list: WorldBookEntry[]) => list.map(e => [e.chainEverywhere, e.hiddenFromChar]);
  const want = [[true, true], [undefined, undefined]];
  assert.deepEqual(flags(parseWorldBookFromJson(JSON.stringify(src))!.entries), want);
  assert.deepEqual(flags(parseWorldBookFromJson(JSON.stringify(toSillyTavernWorldBook(src)))!.entries), want);
  const b = loadBindingConfig(); saveBindingConfig({ ...b, characterBindings: [{ characterId: id, defaults: { worldBookIds: ["wb"] }, appOverrides: {} }] } as never);
  const card = collectCharacterWorldBooks(id);
  saveWorldBooks([]);
  restoreCharacterWorldBooks("new", readCardWorldBooks(JSON.stringify({ worldBooks: card })), createWorldBook);
  assert.equal(card.length, 1); assert.deepEqual(flags(loadWorldBooks()[0].entries), want);
  const plain = [{ id: "p", entries: [entry({ content: "x" })] }];
  assert.equal(filterActiveWorldBooks(plain, []), plain, "沒有要拿掉的就是原本那份");
});

test("改成他還不知道、又取消：都會說一聲，雲端先備好的才會重做；改別的不會", () => {
  book([{ uid: "0", content: "零" }]);
  let told = 0; const on = () => { told += 1; }; window.addEventListener(HIDDEN_ENTRIES_CHANGED_EVENT, on);
  book([{ uid: "1", content: "一" }]); assert.equal(told, 0);
  book([{ uid: "1", content: "一", hiddenFromChar: true }]); assert.equal(told, 1);
  book([{ uid: "1", content: "二", hiddenFromChar: true }]); assert.equal(told, 1);
  book([{ uid: "1", content: "二" }]); assert.equal(told, 2);
  window.removeEventListener(HIDDEN_ENTRIES_CHANGED_EVENT, on);
});
