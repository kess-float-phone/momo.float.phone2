// 常駐認知：記號不會被抄成新的一條、她自己加的不動、改過的有新記憶才更新且不變回錯的、拿掉和換掉的都能復原（假模型）
import { newChar, setModel } from "./helpers/memory-kit";
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { cognitionEntryId, describeBlocks, editCognitionItem, loadCognitionState, loadProfile, rewriteCognition, saveCognitionBlock, saveProfile, stripMark, type CognitionItem } from "../../lib/memory-cognition";
import { addToCognitionBlock } from "../../lib/memory-digest";
import { loadReviseRecords } from "../../lib/memory-revise";
import { undoRevision } from "../../lib/memory-revise-runner";
import { loadMemoryEntriesByType, saveMemoryEntry } from "../../lib/memory-storage";
import type { CognitionBlockId } from "../../lib/memory-types";

let id = "", prompt = "";
beforeEach(() => { ({ id } = newChar()); });
const NOW = "2026-12-20T00:00:00.000Z";
const rewrite = async (output: unknown, memories = "- 我在陽台澆花") => { setModel(text => { prompt = text; return JSON.stringify(output); }); assert.ok((await rewriteCognition(id, "阿澈", memories)).success); };
const items = async (block: CognitionBlockId = "impression") => (await loadCognitionState(id))[block];
const texts = async (block: CognitionBlockId = "impression") => (await items(block)).map(item => item.text);
/** 直接照以前的樣子存：manual 沒有分自己加的還是改過的 */
const old = (block: CognitionBlockId, list: object[]) => saveMemoryEntry({ id: cognitionEntryId(id, block), characterId: id, sourceApp: "chat", type: "cognition", content: "", importance: 0.9, createdAt: NOW, updatedAt: NOW, metadata: { block, items: list } } as never);
const edited = (text: string, was?: string, editedAt = NOW): CognitionItem => ({ text, edited: true, editedAt, ...(was ? { was: [was] } : {}) });
const own = (text: string): CognitionItem => ({ text, manual: true });

test("記號：只拿掉前後的，句子裡的「手動」不動；送出去的記號都在前面，自己加的另外列", async () => {
    for (const text of ["怕打雷（手動）", "怕打雷(手動)", "[改過] 怕打雷", "怕打雷 （改過）（手動）", "【手動】怕打雷"]) assert.equal(stripMark(text), "怕打雷", text);
    for (const text of ["她喜歡手動咖啡機", "車子開手動", "她說（手動的比較香）很棒", "改過自新"]) assert.equal(stripMark(text), text);
    await saveCognitionBlock(id, "impression", [own("怕打雷"), edited("愛喝茶", "愛喝酒"), { text: "嘴硬心軟" }]);
    const listed = describeBlocks(await loadCognitionState(id));
    assert.match(listed, /最多 5 條）：\n {2}- \[改過\] 愛喝茶\n {2}- 嘴硬心軟\n {2}手動的（會一直留著，不用再輸出）：\n {2}- 怕打雷/);
    assert.doesNotMatch(listed, /怕打雷（|愛喝茶（/); assert.match(listed, /禁止再寫[^\n]*\n {2}- 愛喝酒/);
});

test("模型把記號抄回來：不會多一條，來源照樣對得上；側寫也一樣", async () => {
    await saveCognitionBlock(id, "impression", [own("怕打雷"), edited("愛喝茶"), own("她喜歡手動咖啡機")]);
    await saveProfile(id, { habits: "走樓梯" }, { by: "habits" });
    await rewrite({ impression: ["怕打雷（手動）", "[改過] 愛喝茶", "愛喝茶（改過）", "她喜歡手動咖啡機(手動)", { text: "嘴硬心軟（手動）", from: ["N1"] }], profile: { habits: "走樓梯（手動）", values: { text: "重視誠實（手動）", from: ["N1"] } } }, "- 她嘴上抱怨還是幫了忙");
    assert.deepEqual(await texts(), ["怕打雷", "她喜歡手動咖啡機", "愛喝茶", "嘴硬心軟"]);
    assert.deepEqual((await loadProfile(id)).profile, { habits: "走樓梯", values: "重視誠實" });
});

test("已經存進去的重複：一字不差的才拿掉，手動那條不動；復原放得回去，之後不會又拿掉", async () => {
    await old("impression", [{ text: "怕打雷", manual: true, since: NOW }, { text: "怕打雷（手動）", seen: 3 }, { text: "愛喝茶", manual: true }, { text: "很愛喝茶（手動）" }]);
    // 模型沒給這一塊也會清
    await rewrite({ user_now: [] });
    assert.deepEqual(await texts(), ["怕打雷", "愛喝茶", "很愛喝茶（手動）"]);
    const [record, ...more] = loadReviseRecords(id); assert.equal(more.length, 0); assert.equal(record.entry.content, "怕打雷（手動）"); assert.equal((await items())[0].since, NOW);
    assert.ok((await undoRevision(id, record.id)).success); assert.ok((await texts()).includes("怕打雷（手動）")); assert.equal(loadReviseRecords(id).length, 0);
    await rewrite({ impression: ["怕打雷", "愛喝茶"] });
    assert.ok((await texts()).includes("怕打雷（手動）")); assert.equal(loadReviseRecords(id).length, 0);
});

test("改字：改過的記下錯的原文，自己加的還是手動，沒改字不標；存完讀回來都在", async () => {
    const fixed = editCognitionItem({ text: "她在準備考式", since: NOW, seen: 2 }, "她在準備考試", NOW);
    assert.deepEqual(fixed, { text: "她在準備考試", since: NOW, seen: 2, edited: true, editedAt: NOW, was: ["她在準備考式"] });
    assert.deepEqual(editCognitionItem(fixed, "她考完試了", NOW).was, ["她在準備考式", "她在準備考試"]);
    assert.equal(editCognitionItem(own("怕打雷"), "很怕打雷", NOW).edited, undefined); assert.equal(editCognitionItem({ text: "a" }, "a", NOW).edited, undefined);
    await saveCognitionBlock(id, "user_now", [fixed, own("搬家中")]);
    const entry = (await loadMemoryEntriesByType(id, "cognition"))[0];
    // 備份就是整筆 JSON
    await saveMemoryEntry(JSON.parse(JSON.stringify(entry)));
    assert.deepEqual(await items("user_now"), [{ ...fixed, manual: false }, { text: "搬家中", manual: true }]);
});

test("以前存的手動：當成改過、沒有原文；字和時間都不變", async () => {
    await old("impression", [{ text: "怕打雷", manual: true, since: NOW, seen: 2 }]);
    assert.deepEqual(await items(), [{ text: "怕打雷", manual: false, edited: true, since: NOW, seen: 2 }]);
    await rewrite({ impression: ["不怕打雷", { text: "怕打雷和閃電", from: [] }] });
    assert.deepEqual(await texts(), ["怕打雷"]);
});

test("改過的錯字、錯的說法都變不回去；講別的事的新句子不受影響", async () => {
    await saveCognitionBlock(id, "user_now", [edited("她在準備考試", "她在準備考式"), edited("她住在高雄的套房", "她住在台北的套房"), edited("她不喜歡喝咖啡", "她喜歡喝咖啡")]);
    const wrong = ["她在準備考式", "在準備考式", "她住在台北的套房", "她目前住台北套房", "她很喜歡喝咖啡"];
    await rewrite({ user_now: wrong.map(text => ({ text, from: ["N1"] })) }, "- 她說她住在台北的套房、在準備考式、喜歡喝咖啡");
    assert.deepEqual(await texts("user_now"), ["她在準備考試", "她住在高雄的套房", "她不喜歡喝咖啡"]);
    await rewrite({ user_now: ["她在準備考試", "她住在高雄的套房", "她不喜歡喝咖啡", { text: "週末要去台北看展", from: ["N1"] }] }, "- 她說週末要去台北看展");
    assert.ok((await texts("user_now")).includes("週末要去台北看展"));
});




test("消化出來的領悟：同樣不帶記號、不寫回錯的；滿了先擠沒改過的，自己加的不動", () => {
    const list = [own("a"), edited("愛喝茶", "愛喝酒", "2026-12-02T00:00:00.000Z"), edited("怕打雷", undefined, "2026-12-01T00:00:00.000Z")];
    assert.equal(addToCognitionBlock(list, "愛喝茶（手動）", 6), null); assert.equal(addToCognitionBlock(list, "很愛喝酒", 6), null);
    assert.deepEqual(addToCognitionBlock([...list, { text: "c" }], "念舊", 4)!.map(item => item.text), ["a", "愛喝茶", "怕打雷", "念舊"]);
    assert.deepEqual(addToCognitionBlock(list, "念舊", 3)!.map(item => item.text), ["a", "愛喝茶", "念舊"]);
    assert.equal(addToCognitionBlock([own("a")], "念舊", 1), null);
});
