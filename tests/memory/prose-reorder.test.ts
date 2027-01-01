// 2027-01-01 內建文風重排：只有順序和標題不同，一條都沒少；她加的標題跟著原本那段；標題只在送出時加；線下、劇情、夢境最後那段有最要守的六條。
import { TURN_ANCHOR } from "../../lib/writing-habits";
import { newChar } from "./helpers/memory-kit";
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as chat from "../../lib/chat-storage";
import { HOUSE_PROSE_LEAD, houseProse, PROSE_DEFAULTS, saveProse, titledProse, type HouseProseKind } from "../../lib/house-prose";
import { tidyWording } from "../../lib/prompt-wording";
import { buildAllPacks } from "./helpers/all-packs";
import { beforeReorder, untitled } from "./helpers/prose-order";

const KINDS: HouseProseKind[] = ["base", "story", "dream", "first", "diary", "interview", "cocreate"];
const ORDER = ["文風", "貼著人寫", "角色帶著劇情走", "節奏", "像真的人", "合常理", "重要的時刻", "穿著", "台灣語感", "禁用套話", "禁用 AI 腔", "敘事與收尾", "比喻與重複", "私人書寫", "專訪", "一起寫作品"];
const heads = (text: string) => [...text.matchAll(/^(?:### )?【([^】]+)】/gm)].map(hit => hit[1]).filter(head => head !== "內建文風");
const times = (text: string, part: string) => text.split(part).length - 1;
afterEach(() => { const { houseProse: _off, houseProseText: _text, ...rest } = chat.loadChatAppSettings(); chat.saveChatAppSettings(rest); });

/** 2027-01-01 選「動作」少送的那兩個半句放回去，其他才跟重排前一字不差 */
const withThoughts = (text: string, noThoughts: boolean) => (noThoughts ? text.replace("確認答案。角色只知道", "確認答案。要寫到別人的心思，就換到那個人的視角、另起一段，讓人看得出是誰的感受；角色只知道").replace("新的東西：變化、對白", "新的東西：變化、念頭、對白") : text);
test("每種長文逐行對：換回原本的順序，跟重排前（main 3e26018a）一字不差", () => {
  newChar();
  const was = JSON.parse(readFileSync(new URL("./fixtures/prose-before-reorder.json", import.meta.url), "utf8")) as Record<string, string>;
  for (const kind of KINDS) for (const canReply of [true, false]) for (const noThoughts of [false, true]) {
    const now = houseProse(kind, [], { canReply, noThoughts }), text = withThoughts(beforeReorder(titledProse(now)), noThoughts), key = `${kind}・${canReply}・${noThoughts}`;
    assert.equal(`${text.length} ${createHash("sha256").update(text).digest("hex").slice(0, 24)}`, was[key], key);
    assert.deepEqual(heads(now), ORDER.filter(head => heads(now).includes(head)), key);
  }
  assert.equal(heads(houseProse("story")).length, 13);
});

test("搬的兩條：段落長短接在「重要的地方寫細」後面，加自稱在【禁用 AI 腔】最後，各一次", () => {
  newChar();
  for (const kind of KINDS) {
    const text = houseProse(kind);
    assert.match(text, /\n- 重要的地方寫細[^\n]*\n- 段落長短要有變化/, kind); assert.match(text, /\n- 禁止給角色加設定沒有的自稱[^\n]*\n【敘事與收尾】/, kind);
    for (const line of ["- 段落長短要有變化", "- 禁止給角色加設定沒有的自稱"]) assert.equal(times(text, line), 1, kind);
  }
});

test("她改過的：自己加的標題留在原本那段後面，每一行都還在；存著的字不動", () => {
  newChar();
  const common = PROSE_DEFAULTS.common.replace("【禁用套話】", "【我的習慣】\n- 我自己加的一。\n\n【禁用套話】"), fiction = `【開頭先看】\n- 我自己加的二。\n${PROSE_DEFAULTS.fiction}\n【最後看】\n- 我自己加的三。`;
  saveProse("common", common); saveProse("fiction", fiction);
  const text = houseProse("story"), list = heads(text);
  assert.equal(list[list.indexOf("文風") + 1], "我的習慣"); assert.equal(list[0], "開頭先看"); assert.equal(list[list.indexOf("節奏") + 1], "最後看");
  assert.deepEqual(text.split("\n").slice(1).sort(), `${common}\n${fiction}`.split("\n").filter(Boolean).sort());
  assert.ok(houseProse("cocreate").includes("【我的習慣】\n- 我自己加的一。"));
  assert.deepEqual(chat.loadChatAppSettings().houseProseText, { common, fiction });
  // 那一條要接的地方被她改掉了：留在原處，不會掉
  saveProse("common", PROSE_DEFAULTS.common.replace("- 重要的地方寫細", "- 我改過：重要的地方寫細")); assert.equal(times(houseProse("diary"), "- 段落長短要有變化"), 1);
});

test("標題只在送出時加：自己一行、前面「### 」，後面的字換行；再做一次不變；世界書裡的【標題】不碰", () => {
  newChar();
  const house = houseProse("story"), titled = titledProse(house), book = "【我的書】照這樣寫\n【節奏】慢一點";
  assert.doesNotMatch(Object.values(PROSE_DEFAULTS).join("\n") + house, /###/);
  assert.equal(titledProse(titled), titled); assert.equal(untitled(titled), house); assert.ok(titled.startsWith(`${HOUSE_PROSE_LEAD}\n### 【文風】\n寫得細膩`));
  assert.deepEqual(titled.split("\n").filter(line => /【[^】]+】/.test(line) && line.startsWith("###")).every(line => /^### 【[^】]+】$/.test(line)), true);
  const messages = [{ role: "system", content: `${book}\n\n${house}\n\n${book}` }]; tidyWording(messages as never, { char: "周遠", user: "小滿" });
  assert.equal(messages[0].content, `${book}\n\n${titled}\n\n${book}`);
});

test("真的送出的整包：有內建文風的標題都加了，每一種只送一次；線下、群聊線下、劇情、夢境最後那段只點最常犯的，完整的六條在內建文風", async () => {
  const packs = await buildAllPacks(), textOf = (name: string) => packs[name].map(m => String(m.content)).join("\n\n");
  let checked = 0;
  // 劇情、群聊借組裝那一層看的兩份還沒走到送出前最後一步，真的送出的是「劇情・」「群聊・」那幾份
  for (const name of Object.keys(packs).filter(item => !/^App・(?:story|group_chat)/.test(item))) {
    const text = textOf(name), from = text.indexOf(HOUSE_PROSE_LEAD);
    if (from >= 0) {
      const house = text.slice(from).split("\n\n")[0]; assert.doesNotMatch(house.slice(HOUSE_PROSE_LEAD.length), /^【/m, name); assert.deepEqual(heads(house), ORDER.filter(head => heads(house).includes(head)), name); assert.equal(times(text, HOUSE_PROSE_LEAD), 1, name);
      for (const part of ["每段一樣長", "給角色加設定沒有的自稱", "先否定再翻轉的句子", "用現成的身體反應起筆"]) assert.equal(times(text, part), 1, `${name} ${part}`);
    }
    if (!/^(?:群聊・offline|圍觀群・offline|私聊線下|劇情|夢境)/.test(name)) continue;
    checked += 1;
    const last = String(packs[name].filter(m => String(m.content).includes("下筆前核對角色設定")).at(-1)!.content), tail = last.slice(last.indexOf("下筆前核對角色設定"));
    const house = text.slice(from).split("\n\n")[0];
    for (const ban of ["- 先否定再翻轉的句子：不是……，而是……", "- 連著否定：沒有……沒有……", "- 拿倒是、反倒、偏偏、居然硬做轉折", "- 用現成的身體反應起筆或交代情緒", "- 替他解說心事或動機、替情緒下註解的旁白", "- 在段尾補一句點題、昇華、總結或預告"]) { assert.equal(times(house, ban), 1, `${name} ${ban}`); assert.equal(times(text, ban), 1, `${name} ${ban}`); }
    assert.equal(times(tail, TURN_ANCHOR), 1, name);
  }
  assert.ok(checked >= 26, String(checked));
});
