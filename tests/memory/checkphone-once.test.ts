// 查手機：按一次只算一次、壞回覆不連累別的應用、離開再回來接得上（假 API）
import { calls, newChar, setModel } from "./helpers/memory-kit";
import test from "node:test";
import assert from "node:assert/strict";
import { generateCheckPhoneAppBatch, generateCheckPhoneManifest, generateCheckPhoneNotes } from "../../lib/checkphone-engine";
import { CHECKPHONE_APP_SPECS, type CheckPhoneAppId } from "../../lib/checkphone-config";
import { beginCheckPhoneRefresh, endCheckPhoneRefresh, isCheckPhoneRefreshing, takeCheckPhoneFailure } from "../../lib/checkphone-refresh-tracker";
import { hasGenerationRunning } from "../../lib/generation-runs";

const NOTES = "#備忘錄1\n[標題]買牛奶\n[正文]記得買兩瓶\n[時間]今天 09:00\n[置頂]否";

test("批次被截斷：只送一次，寫完的留著，沒寫完的說得出是哪個", async () => {
    const { id } = newChar();
    setModel(() => ({ truncated: `好的：\n<<<APP:notes>>>\n${NOTES}\n<<<END_APP>>>\n<<<APP:email>>>\n#郵` }));
    const result = await generateCheckPhoneAppBatch(id, ["notes", "email", "steam"]);
    assert.equal(calls.length, 1); // 以前會自己再補跑一次
    assert.deepEqual(result.items.map(item => [item.appId, !!item.payload]), [["notes", true], ["email", false], ["steam", false]]);
    assert.match(result.items[1].error ?? "", /截斷/);
    assert.match(result.items[2].error ?? "", /缺少/);
});

const GARBAGE = [
    "我不能這樣寫", "{}", "[]", "null", "{\"profile\":", "<html><body>502</body></html>", "#", "[標題]", "```json\n{\"notes\":[null,1,\"x\"]}\n```",
    "{\"profile\":{\"name\":1,\"followerCount\":\"很多\"},\"posts\":{},\"threads\":[null,{\"messages\":[null,3]}],\"homePosts\":[null],\"messageOverview\":[]}",
    "#個人主頁\n[名稱]\n[粉絲]abc\n#帖子1\n[評論1作者]\n[評論1內容]", "#備忘錄1\n[標題",
];

test("23 個應用餵壞資料：不丟例外、不自己重送", async () => {
    const { id } = newChar();
    for (const appId of Object.keys(CHECKPHONE_APP_SPECS) as CheckPhoneAppId[]) {
        for (const raw of GARBAGE) {
            setModel(() => raw);
            const { items, error } = await generateCheckPhoneAppBatch(id, [appId]);
            assert.equal(calls.length, 1, `${appId}: ${raw}`);
            assert.ok(items.length === 1 || error, `${appId}: ${raw}`);
            if (items[0] && !items[0].payload) assert.ok(items[0].error);
        }
    }
});

test("一個應用壞掉不連累同一批的別的；錯誤、空白各只送一次", async () => {
    const { id } = newChar();
    const others = (Object.keys(CHECKPHONE_APP_SPECS) as CheckPhoneAppId[]).filter(appId => appId !== "notes");
    for (const appId of others) {
        setModel(() => `<<<APP:${appId}>>>\n${GARBAGE[9]}\n<<<END_APP>>>\n<<<APP:notes>>>\n${NOTES}\n<<<END_APP>>>`);
        const { items } = await generateCheckPhoneAppBatch(id, [appId, "notes"]);
        assert.ok(items.find(item => item.appId === "notes")?.payload, appId);
    }
    for (const bad of ["", { status: 429 }, { status: 500 }] as const) {
        setModel(() => bad);
        const one = await generateCheckPhoneNotes(id);
        assert.ok(!one.payload && one.error);
        assert.equal(calls.length, 1);
        setModel(() => bad);
        assert.ok((await generateCheckPhoneManifest(id)).error);
        assert.equal(calls.length, 1);
    }
});

test("更新中的狀態與失敗原因放在畫面外面，也擋得住自動重新整理", () => {
    beginCheckPhoneRefresh("c:notes");
    assert.equal(isCheckPhoneRefreshing("c:notes"), true);
    assert.equal(hasGenerationRunning(), true);
    endCheckPhoneRefresh("c:notes", "模型回了空白");
    assert.equal(hasGenerationRunning(), false);
    assert.equal(takeCheckPhoneFailure("c:notes"), "模型回了空白");
    assert.equal(takeCheckPhoneFailure("c:notes"), null);
});
