// 中等問題續修：查手機解析不被正文的 #／[ ] 切斷、偷看在打開時才記、聊天補充塊帶使用者名字、
// 資產範例換掉 ¥ 與英文機構名、角色卡世界書同名比對看機率與插入角色。
import "./helpers/env";
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCheckPhoneChatUserLine,
  checkPhoneHeadingPattern,
  isCheckPhoneFieldKey,
  upgradeLegacyCheckPhoneAssetsExample,
} from "../../lib/checkphone-text-compat";
import {
  CHECKPHONE_PEEK_MERGE_MS,
  loadCheckPhoneProjectionEntries,
  recordCheckPhonePeek,
} from "../../lib/checkphone-storage";
import { planRestoreCharacterWorldBooks, type CardWorldBook } from "../../lib/character-worldbook-transfer";
import type { BindingConfig, WorldBookConfig, WorldBookEntry } from "../../lib/settings-types";

test("查手機欄位：內容標記、純數字、帶標點的 [..] 算正文；欄位與收尾標籤照舊", () => {
  for (const key of ["名稱", "訊息3正文", "評論2回覆物件", "Cake Day", "UP主", "/內心", "/NPC評論"]) {
    assert.equal(isCheckPhoneFieldKey(key), true, key);
  }
  for (const key of ["圖片", "語音", "表情", "貼圖", "1", "照片:窗外", "附圖：海邊", "笑", ""]) {
    assert.equal(isCheckPhoneFieldKey(key), false, key);
  }
});

test("查手機標題：#帖子1、## 訂單2、# 熱搜 算標題；#穿搭 #日常、#話題# 不算", () => {
  const re = checkPhoneHeadingPattern();
  for (const line of ["#帖子1", "# 熱搜", "## 訂單2", "#美食", "#首頁筆記3  "]) assert.ok(re.test(line), line);
  for (const line of ["#穿搭 #日常", "#今日話題#", "#a #b #c", "今天#開心"]) assert.equal(re.test(line), false, line);
  const single = checkPhoneHeadingPattern("m", true);
  assert.ok(single.test("# 收藏"));
  assert.equal(single.test("## 收藏1"), false);
  // 全文搜尋：正文裡的標籤行不會被當成下一段的起點
  const source = ["#首頁筆記1", "[標題]週末", "[正文]去海邊", "#海邊 #夏天", "還有一句", "#首頁筆記2", "[標題]下一篇"].join("\n");
  const headings = [...source.matchAll(checkPhoneHeadingPattern("gm"))].map((m) => m[0]);
  assert.deepEqual(headings, ["#首頁筆記1", "#首頁筆記2"]);
});

test("查手機聊天：有名字才補一句使用者是誰", () => {
  assert.equal(buildCheckPhoneChatUserLine(""), "");
  assert.equal(buildCheckPhoneChatUserLine("使用者"), "");
  assert.equal(buildCheckPhoneChatUserLine(undefined), "");
  const line = buildCheckPhoneChatUserLine(" 小安 ");
  assert.match(line, /使用者就是「小安」/);
  assert.match(line, /不要再寫一個和小安的補充會話/);
});

test("查手機資產：沒改過的範例行換掉 ¥ 與英文機構名，改過的不動、別的模板不動", () => {
  const legacy = [
    "<checkphone_assets_instruction>",
    "[機構]Aster Private",
    "[餘額]¥ 3,420",
    "[機構]Harbor Trust",
    "[餘額]¥ 86,000",
    "[金額]- ¥32",
    "- [餘額] 和 [金額] 保留貨幣符號。",
    "[機構]我自己寫的銀行",
    "</checkphone_assets_instruction>",
  ].join("\r\n");
  const upgraded = upgradeLegacyCheckPhoneAssetsExample(legacy);
  assert.doesNotMatch(upgraded, /¥ 3,420|Aster|Harbor/);
  assert.match(upgraded, /\[機構\]晨星銀行\r\n/);
  assert.match(upgraded, /幣別照角色所在地/);
  assert.match(upgraded, /\[機構\]我自己寫的銀行/);
  const other = "<checkphone_shopping_instruction>\n[機構]Aster Private";
  assert.equal(upgradeLegacyCheckPhoneAssetsExample(other), other);
});

test("查手機偷看：同一個 App 30 分鐘內只記一次，隔久了再記；時間是打開的時間", () => {
  const charId = "peek_char";
  const t0 = new Date("2026-12-20T10:00:00Z");
  assert.equal(recordCheckPhonePeek(charId, "notes", t0), true);
  assert.equal(recordCheckPhonePeek(charId, "notes", new Date(t0.getTime() + 5 * 60 * 1000)), false);
  assert.equal(recordCheckPhonePeek(charId, "email", new Date(t0.getTime() + 5 * 60 * 1000)), true, "別的 App 另記");
  assert.equal(recordCheckPhonePeek(charId, "notes", new Date(t0.getTime() + CHECKPHONE_PEEK_MERGE_MS + 1000)), true);
  const entries = loadCheckPhoneProjectionEntries(charId);
  assert.equal(entries.filter((e) => e.appId === "notes").length, 2);
  assert.equal(entries[0].timestamp, t0.toISOString());
  assert.match(entries[0].content, /\{\{user\}\}偷窺了\{\{char\}\}的手機/);
});

const entry = (patch: Partial<WorldBookEntry> = {}): WorldBookEntry => ({
  uid: "u1", key: "海", content: "海邊小鎮", comment: "", use_regex: false, disable: false, constant: false,
  position: 1, depth: 4, insertion_order: 100, ...patch,
});
const emptyConfig = (): BindingConfig => ({ globalDefaults: {}, appDefaults: {}, characterBindings: [] });
let seq = 0;
const makeBook = (name: string): WorldBookConfig => ({ id: `new_${++seq}`, name, entries: [], createdAt: 0, updatedAt: 0 } as unknown as WorldBookConfig);

test("角色卡世界書：同名但機率或插入角色不同時另存一本，不沿用", () => {
  const existing = [{ id: "old", name: "設定", entries: [entry({ probability: 100, useProbability: false, role: 0 })], createdAt: 0, updatedAt: 0 }] as unknown as WorldBookConfig[];
  const card = (patch: Partial<WorldBookEntry>): CardWorldBook[] => [{ name: "設定", entries: [entry(patch)], bind: { defaults: true, apps: [] } }];

  // 機率沒開、或寫 100：等於一定觸發，視為同一本
  for (const patch of [{}, { probability: 100, useProbability: true }, { probability: 30, useProbability: false }]) {
    const plan = planRestoreCharacterWorldBooks("c", card(patch), existing, emptyConfig(), makeBook);
    assert.equal(plan.result.reused, 1, JSON.stringify(patch));
    assert.deepEqual(plan.result.bookIds, ["old"]);
  }
  const lowProb = planRestoreCharacterWorldBooks("c", card({ probability: 30, useProbability: true }), existing, emptyConfig(), makeBook);
  assert.equal(lowProb.result.created, 1);
  assert.notEqual(lowProb.result.bookIds[0], "old");
  assert.equal(lowProb.books.length, 2, "既有那本不覆蓋");
  const otherRole = planRestoreCharacterWorldBooks("c", card({ role: 1 }), existing, emptyConfig(), makeBook);
  assert.equal(otherRole.result.created, 1);
});
